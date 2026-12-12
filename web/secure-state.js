// The /secure page's state machine (#54, v2.1; #59 redesign): four cards (Shortcut, Certificate, Camera, Motion), each an icon, a label and one button.
// A pure function: no DOM, no browser globals. The page (secure.html) reads the browser and its own saved progress, passes the facts in, and draws what comes back;
// tests/lib.test.mjs asserts every row. It imports this file and nothing of the app.
//
// Inputs (plain values):
//   shortcutState     'ready' | 'missing' | 'unknown'   'ready' only from a pong this page asked for, no older than SHORTCUT_FRESH_MS (shortcutStateOf decides); 'missing': a ping stayed silent; 'unknown': no fresh answer
//   shortcutAdded     "Install Shortcut" was tapped, so the next button asks the Shortcuts app (Run Shortcut) instead of adding it again
//   certTrusted       true | false | null               the https request to the box completed (true) or failed (false); null: not tried yet
//   certStep          'download' | 'install' | 'trust'  'download': the certificate run has not happened (Install Certificate: with the Shortcut ready one run of its `certificate` text downloads the profile and opens Settings at Profile Downloaded; without it, a plain link to the profile);
//                     'install': the Pi saw the profile download but no run came back (Trust Certificate opens Settings, text `settings`); 'trust': the run came back, so the profile is installed (Trust Certificate opens the trust page, text `trust`)
//   isSecureContext, hasMotionApi, hasRequestPermission, motionSeen, motionPermission ('granted'|'denied'|'prompt'|null), hasGetUserMedia, cameraState ('granted'|'denied'|'prompt'|null)
//   server       the Pi's answer from GET /state/v1/setup/status: { shortcut, profile, trusted } (booleans) or null when not known; profile and trusted win over the page's guesses; shortcut only picks the Shortcut button (Run Shortcut), never green (#60)
//   pollFailed        the status poll could not be reached (never red: the card to act on shows a spinner)
//   pingOut      the Shortcut ping is out (the Shortcuts app was opened and has not answered yet)
//   certWaiting  Trust Certificate was tapped: the page is polling the trust test until it passes
//   settling     just arrived on https from the hop: the lower cards spin for a moment while the permissions are re-read
//   cameraPhase  'idle' (nothing asked) | 'prompting' (a tap asked and the iPad's question is open) | 'gesture' (the call was refused at once) | 'done'   (nothing is asked by itself; the page asks only inside a tap on the Camera or the Motion button, and one tap asks both)
// Output: { shortcut, certificate, motion, camera, allSet, current }. A card is { state: 'red'|'orange'|'green'|'locked'|'working', buttonLabel, buttonEnabled, action, current }.
// red = unavailable or denied, orange = needed, green = done, locked = waiting for the top row (Shortcut and Certificate come first),
// working = something is in flight (a ping, the trust test, a permission question): the same button word with a spinner; there is no state word.
// current: exactly one card at a time is the one to act on or to wait for: the first of Shortcut, Certificate, Camera, Motion that is not finished (green, or red = ended for good); none when all are finished.
// dim (#62): an unfinished card that is not current: shown dimmed with its action word, its button disabled; no gold anywhere but the current card.
// action: { id, mode, text?, link? }; mode 'run' (open the Shortcut with the text `text`), 'link' (a plain link, `link` names it), 'ask' (a permission call, inside the tap), 'check' (test the certificate now), 'none'.
// #58 (5.29.0): there are no small links under the buttons and no reset control: the buttons do the checking. A tap on 'Shortcut Installed' runs the ping and re-verifies; the Pi's status and the 3 s https probe do the rest.
// #59 (5.30.0): a card is an icon, a label and ONE button, nothing else. The state is the button: its text is the action and implies the status (Install Shortcut / Shortcut Installed),
// a done step is green, a step that must wait shows its action on a dimmed disabled button, a working step is the same word with a spinner. There is no state word, instruction or hint in the model.
export const LABELS = { shortcut: 'Shortcut', certificate: 'Certificate', camera: 'Camera', motion: 'Motion' };
export const BTN = {
  shortcut: { todo: 'Install Shortcut', run: 'Run Shortcut', done: 'Shortcut Installed' },
  certificate: { todo: 'Install Certificate', trust: 'Trust Certificate', done: 'Certificate Trusted' },
  camera: { todo: 'Allow Camera', done: 'Camera Allowed', red: 'Camera Blocked', none: 'No Camera' },
  motion: { todo: 'Allow Motion', done: 'Motion Allowed', red: 'Motion Blocked', none: 'No Motion' }
};

const none = { id: 'none', mode: 'none' };
const card = (state, buttonLabel, buttonEnabled, action = none) => ({ state, buttonLabel, buttonEnabled, action, current: false, dim: false });
const busy = (c) => ({ ...c, state: 'working' });       // the same word, a spinner

export function secureState(i) {
  const secure = !!i.isSecureContext;
  const sv = i.server || {};
  // #60 (5.31.0): the Shortcut is 'ready' (green) ONLY from an answer this page asked for and got (shortcutState 'ready', which the page sets from a fresh pong; see shortcutStateOf). The Pi's shortcut fact is history
  // (any Shortcut run phones home, even a deleted one or an old name): it never makes the card green, it only chooses the button word.
  const trusted = i.certTrusted === true || sv.trusted === true, ready = i.shortcutState === 'ready';

  let shortcut;
  const ping = { id: 'ping', mode: 'run', text: 'ping' };
  const piSaw = sv.shortcut === true && i.shortcutState !== 'missing';   // the Pi has seen a Shortcut run, and no ping has just found nothing
  if (ready) shortcut = card('green', BTN.shortcut.done, true, ping);   // answered: still tappable: a tap runs the ping and re-verifies; no answer and the card drops to not installed
  else if (i.shortcutAdded || piSaw) shortcut = card('orange', BTN.shortcut.run, true, ping);   // Install tapped, or the Pi saw a run: a tap pings (a silent ping drops to Install Shortcut)
  else shortcut = card('orange', BTN.shortcut.todo, true, { id: 'add-shortcut', mode: 'link', link: 'shortcut-file' });
  if (i.pingOut) shortcut = busy(shortcut);

  let certificate;
  if (trusted) certificate = card('green', BTN.certificate.done, false);
  else {
    let step = i.certStep === 'install' || i.certStep === 'trust' ? i.certStep : 'download';
    if (sv.profile === true && step === 'download') step = 'install';      // the Pi saw the profile download: on to the Settings step by itself
    let a, label;
    if (step === 'download') { label = BTN.certificate.todo; a = ready ? { id: 'certificate', mode: 'run', text: 'certificate' } : { id: 'profile', mode: 'link', link: 'profile-file' }; }   // one run of the Shortcut's `certificate` text; the plain profile link is for a grown-up without a fresh Shortcut answer
    else if (!ready) { label = BTN.certificate.trust; a = { id: 'trust', mode: 'check' }; }
    else if (step === 'install') { label = BTN.certificate.trust; a = { id: 'install', mode: 'run', text: 'settings' }; }
    else { label = BTN.certificate.trust; a = { id: 'trust', mode: 'run', text: 'trust' }; }
    certificate = card('orange', label, true, a);
    if (i.certWaiting && (step === 'trust' || (step !== 'download' && !ready))) certificate = busy(certificate);   // only the trust step polls (without the Shortcut the one button is the check)
  }

  // a poll that cannot be reached is 'checking' on the card to act on (never red); a poll that works is silent: the ring says which card is next
  const top = [shortcut, certificate].find((c) => c.state !== 'green');
  if (top && top.state === 'orange' && i.pollFailed) Object.assign(top, busy(top));

  const open = ready && trusted;     // the lower row waits for the top row
  const cphase = i.cameraPhase || 'idle';
  let motion, camera;
  if (!open) { motion = card('locked', BTN.motion.todo, false); camera = card('locked', BTN.camera.todo, false); }
  else if (i.settling && secure) { motion = card('working', BTN.motion.todo, false); camera = card('working', BTN.camera.todo, false); }
  else {
    // Nothing is asked by itself. Each button is live whenever its step is open, and a tap on either one asks BOTH permissions inside that tap (the page, secure.html); each card follows its own answer. The first unfinished card is gold, the other dim but live.
    if (i.motionPermission === 'denied') motion = card('red', BTN.motion.red, false);
    else if (!secure) motion = card('locked', BTN.motion.todo, false);
    else if (!i.hasMotionApi) motion = card('red', BTN.motion.none, false);
    else if (i.motionSeen || i.motionPermission === 'granted') motion = card('green', BTN.motion.done, false);
    else if (!i.hasRequestPermission) motion = card('red', BTN.motion.none, false);   // an api, nothing to ask and no data: no sensor here (a computer)
    else motion = card('orange', BTN.motion.todo, true, { id: 'allow-motion', mode: 'ask' });   // #66: never dead while its step is open, whatever the camera is doing (the two asks are independent)
    if (i.cameraState === 'denied') camera = card('red', BTN.camera.red, false);
    else if (!secure) camera = card('locked', BTN.camera.todo, false);
    else if (!i.hasGetUserMedia) camera = card('red', BTN.camera.none, false);
    else if (i.cameraState === 'granted') camera = card('green', BTN.camera.done, false);
    else if (cphase === 'prompting') camera = card('working', BTN.camera.todo, true, { id: 'allow-camera', mode: 'ask' });   // a tap asked and the question is open: a spinner, the button stays live (a tap after 3 s asks again)
    else camera = card('orange', BTN.camera.todo, true, { id: 'allow-camera', mode: 'ask' });   // nothing asked yet, or the call was refused
  }
  const allSet = [shortcut, certificate, motion, camera].every((c) => c.state === 'green');
  const order = { shortcut, certificate, camera, motion };
  // #62 (5.33.0): ONE card is gold at a time: the first step, in the order Shortcut, Certificate, Camera, Motion, that is not finished. A step is finished when it is green or ended for good
  // (red: Camera Blocked, No Camera, Motion Blocked, No Motion), so a blocked sensor does not hold back the next. Every other unfinished step is dim: disabled, its action word kept, no gold.
  // The card's state (orange, working, locked) is unchanged: the page's automatic camera and motion flow still read it.
  const finished = (c) => c.state === 'green' || c.state === 'red';
  const KINDS = ['shortcut', 'certificate', 'camera', 'motion'];
  const current = KINDS.find((k) => !finished(order[k])) || null;
  for (const k of KINDS) {
    if (k === current) order[k].current = true;
    else if (!finished(order[k])) {
      // #66 (5.37.0): Camera and Motion are never dead while their step is open (Shortcut and Certificate green, page secure): dim, but the button asks. Only the top row, and the lower row before it opens, are disabled.
      const live = (k === 'camera' || k === 'motion') && open && order[k].buttonEnabled;
      Object.assign(order[k], live ? { dim: true } : { dim: true, buttonEnabled: false, action: none });
    }
  }
  return { shortcut, certificate, motion, camera, allSet, current };
}

// ---- running the Shortcut from the page (#54 v2). Proven live on iOS by the stopthemadness spike (/Users/graham/Projects/stopthemadness/claudedocs/research/2026-12-06-shortcuts-roundtrip/findings.md,
// diagnostics/out/spike/shortcuts/roundtrip.mjs): page JS navigates to shortcuts://x-callback-url/run-shortcut?..., Shortcuts opens x-success with ?result=<output> or x-error with ?errorMessage=&errorCode=.
export const SHORTCUT_NAME = 'KidsMediaSetup';

/** The iCloud share link of the KidsMediaSetup Shortcut, and the SHA-256 of the file it was shared from (web/ca/KidsMediaSetup.shortcut). An empty `url` means the Install Shortcut button downloads the file from the Pi, as always.
 *  To fill it: share the Shortcut from the Shortcuts app (Share, Copy iCloud Link), paste `https://www.icloud.com/shortcuts/<32 hex>` into `url` and the file's `shasum -a 256` into `sha256`.
 *  A shared copy never follows later edits, so the suite fails when the file changes and these two are not updated (share it again first). */
export const SHORTCUT_ICLOUD = { url: 'https://www.icloud.com/shortcuts/a960648be5fe4586895fa101d514c168', sha256: 'c174c1ac0cc81289ea46bede6ce8e278fa14b31fc7baa64bf9db76002a96f38f' };
/** Which way the Install Shortcut tap goes: 'icloud' only when a link is set AND the page found the internet reachable (its one probe at load); otherwise 'download'. */
export function installRoute({ url = '', online = false } = {}) {
  return typeof url === 'string' && url !== '' && online === true ? 'icloud' : 'download';
}

/** The shortcuts:// URL. URLSearchParams writes a space as '+', and the shortcuts:// scheme does NOT read '+' as a space ('Name+With+Spaces' silently matches nothing), so every '+' becomes '%20';
 *  a literal '+' in a value is already '%2B' by then, so that is safe. Same as the spike's buildShortcutUrl. */
export function buildShortcutUrl({ name = SHORTCUT_NAME, text, successUrl, errorUrl }) {
  const p = new URLSearchParams();
  p.set('name', name);
  p.set('input', 'text');
  if (text != null) p.set('text', String(text));
  if (successUrl) p.set('x-success', successUrl);
  if (errorUrl) p.set('x-error', errorUrl);
  return 'shortcuts://x-callback-url/run-shortcut?' + p.toString().replace(/\+/g, '%20');
}

/** The query Safari lands on when Shortcuts hands control back: ?result= (x-success) or ?errorMessage=&errorCode= (x-error). Same as the spike's parseReturn. */
export function parseReturn(search) {
  const p = new URLSearchParams(search || '');
  if (p.has('errorMessage')) return { ok: false, errorMessage: p.get('errorMessage'), errorCode: p.get('errorCode') };
  if (p.has('result')) return { ok: true, result: p.get('result') };
  return { ok: false, errorMessage: 'no result or errorMessage in callback' };
}
/** Whether the page was opened by a callback at all (a result or an error came back). */
export const hasCallback = (search) => { const p = new URLSearchParams(search || ''); return p.has('result') || p.has('errorMessage'); };

// (#64, 5.35.0: the page no longer decides absence by this 1.5 s of silence; it asks the Pi (shortcutRunDecision below). pingDecision still reads the callbacks: a pong and an error.)
export const PING_VISIBLE_MS = 1500;       // the page has been visible this long after coming back, with no callback: the Shortcut is not there
export const PING_STALE_MS = 10 * 60 * 1000;
/** Is the Shortcut there? A wrong or missing shortcut name silently does nothing and sends NO error callback (the spike), so absence is decided by silence:
 *  a ping was started (pendingAge ms ago, null when none), the page went away (wasHidden) and came back, and no callback arrived within PING_VISIBLE_MS of being visible.
 *  callback: the parsed return or null. Returns 'ready' | 'missing' | 'wait' | 'cancelled' | 'none'. */
export function pingDecision({ pendingAge = null, callback = null, wasHidden = false, visibleMs = 0 } = {}) {
  if (callback && callback.ok && callback.result === 'pong') return 'ready';
  if (callback && callback.ok === false && callback.errorMessage && callback.errorMessage !== 'no result or errorMessage in callback') return 'missing';   // Shortcuts answered with an error: not usable as it stands
  if (pendingAge == null) return 'none';
  if (pendingAge > PING_STALE_MS) return 'cancelled';
  if (!wasHidden) return 'wait';                  // still on the page: Safari's "Open in Shortcuts?" prompt may be up (or was cancelled: no event comes, the next tap starts a new ping)
  return visibleMs >= PING_VISIBLE_MS ? 'missing' : 'wait';
}

// ---- #60 (5.31.0): when is the Shortcut proven? Only by a pong this page asked for, and only for 30 minutes after the answer.
export const SHORTCUT_FRESH_MS = 30 * 60 * 1000;
/** Is an answer made at `at` (ms since the epoch) still fresh at `now`? An untimed, non-numeric, stale or future (beyond a minute of clock slack) value is not. */
export function shortcutFresh(at, now) {
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0 || typeof now !== 'number') return false;
  const age = now - at;
  return age >= -60000 && age <= SHORTCUT_FRESH_MS;
}
/** The shortcutState the cards see, from what was saved: a saved 'ready' counts only while fresh; anything else saved as ready is 'unknown'. */
export function shortcutStateOf({ sc, at, now }) {
  if (sc === 'ready') return shortcutFresh(at, now) ? 'ready' : 'unknown';
  return sc === 'missing' ? 'missing' : 'unknown';
}
/** The address fragment of the hop to https: the answer travels WITH its timestamp (sc=ready&sct=<ms>), only while fresh; the https page has its own storage and starts with nothing. */
export function hopFragment({ sc, at, now }) {
  return 'setup=1&' + (shortcutStateOf({ sc, at, now }) === 'ready' ? 'sc=ready&sct=' + Math.round(at) : 'sc=unknown') + '&cert=1';
}
/** What an arrival's fragment says about the Shortcut: { at } only for sc=ready with a fresh sct; an untimed, stale or malformed value is null (ignored). */
export function parseHop(hash, now) {
  const m = /[#&]sc=ready(?:&|$)/.test(hash || '') && /[#&]sct=(\d{1,16})(?:&|$)/.exec(hash || '');
  if (!m) return null;
  const at = Number(m[1]);
  return shortcutFresh(at, now) ? { at } : null;
}

// ---- the Shortcut runs itself once when the page comes back after the download.
export const AUTO_RUN_MS = 10 * 60 * 1000;   // the window after the Install Shortcut tap in which a return may run the Shortcut by itself
export const ADDED_MS = 30 * 60 * 1000;   // how long an Install Shortcut tap keeps the card on Run Shortcut when neither the Pi nor a fresh answer backs it
/** Does the Install Shortcut tap still count (the card reads Run Shortcut)? Only when it was made (addedAt, a time) no more than ADDED_MS ago. An older tap, or a saved flag with no time, proves nothing about a Shortcut that may since have been deleted, so the card goes back to Install Shortcut and offers the download. */
export function addedFresh({ added = false, addedAt = 0, now = 0 } = {}) {
  return added === true && typeof addedAt === 'number' && Number.isFinite(addedAt) && addedAt > 0 && typeof now === 'number' && now >= addedAt && now - addedAt <= ADDED_MS;
}
/** Should the page run the Shortcut by itself now (the same run as the Run Shortcut button)? Only when ALL hold:
 *  armedAt: the time of the Install Shortcut tap, still unused (0 or missing: the Shortcut was never downloaded, or this install attempt already ran once, whatever came of it), no older than AUTO_RUN_MS;
 *  away: the page left the front after that tap (or was loaded fresh after it) and is back now; shortcutState is not 'ready' (a fresh answer needs no run); no ping is already out. */
export function autoRunDecision({ armedAt = 0, now = 0, away = false, shortcutState = 'unknown', pingOut = false } = {}) {
  if (typeof armedAt !== 'number' || !Number.isFinite(armedAt) || armedAt <= 0 || typeof now !== 'number') return false;
  const age = now - armedAt;
  if (age < -60000 || age > AUTO_RUN_MS) return false;
  return away === true && shortcutState !== 'ready' && !pingOut;
}

// ---- the certificate run: one run of the Shortcut's `certificate` text downloads the profile and opens Settings, and its x-success brings the page back with ?result=certificate.
/** What a callback means for the certificate run. certArmedAt: the time of the Install Certificate tap, still unused (0 or missing: no run on record, or it was used up).
 *  'done': result=certificate and a tap on record no older than AUTO_RUN_MS. 'failed': Shortcuts answered with an error and a tap is on record. 'none': anything else (a pong, no tap on record, a stale or foreign callback). */
export function certificateReturn({ callback = null, armedAt = 0, now = 0 } = {}) {
  if (!callback || typeof armedAt !== 'number' || !Number.isFinite(armedAt) || armedAt <= 0 || typeof now !== 'number') return 'none';
  const age = now - armedAt;
  if (age < -60000 || age > AUTO_RUN_MS) return 'none';
  if (callback.ok && callback.result === 'certificate') return 'done';
  if (callback.ok === false && callback.errorMessage && callback.errorMessage !== 'no result or errorMessage in callback') return 'failed';
  return 'none';
}
/** Should the page run the `trust` text by itself now? The same guards as autoRunDecision (the tap on record and unused, no older than AUTO_RUN_MS, the page back, no ping out), and also: the certificate run came back (`returned`,
 *  from certificateReturn 'done'), the certificate is not already trusted, and the page is not hidden. Any run of another text, any ping and any failure uses the arm up before this is asked. */
export function autoTrustDecision({ armedAt = 0, now = 0, returned = false, trusted = false, hidden = false, pingOut = false } = {}) {
  if (returned !== true || trusted === true || hidden === true) return false;
  return autoRunDecision({ armedAt, now, away: true, shortcutState: 'unknown', pingOut });
}

// ---- #64 (5.35.0): the Pi confirms the Shortcut ran. A run of the Shortcut phones home first (GET /state/v1/setup/status then has a new at.shortcut), so "ran after the tap" is evidence
// and "did not run" is evidence of no Shortcut. The page reads the status before the tap (the baseline), fires shortcuts://, polls once a second, and decides here.
export const SHORTCUT_VISIBLE_MS = 4000;    // visible this long after coming back with no change on the Pi: not installed
export const SHORTCUT_CAP_MS = 10000;       // ... and never later than this long after the tap
/** The Shortcut after a tap on Run Shortcut. Returns 'ready' | 'missing' | 'wait' | 'cancelled' | 'none'.
 *  sinceTap: ms since the tap (null: no tap pending). wasHidden: the page went away after the tap (Shortcuts opened). visibleMs: ms visible since the page came back.
 *  pong: the callback answered. baseKnown/base: at.shortcut read before the tap (null: the Pi had never seen a run). at/statusOk: at.shortcut from a status read that finished since the page came back.
 *  statusAbsent: this box has no setup service (404): the Pi cannot tell, so time decides alone.
 *  A change is !== (the Pi has no battery clock, its time can jump), and only a number counts (a Pi that forgot, null, is not a run). History from before the tap never counts: it is the baseline. */
export function shortcutRunDecision({ sinceTap = null, wasHidden = false, visibleMs = 0, pong = false, baseKnown = false, base = null, at = null, statusOk = false, statusAbsent = false } = {}) {
  if (pong) return 'ready';
  if (sinceTap == null) return 'none';
  if (sinceTap > PING_STALE_MS) return 'cancelled';
  if (baseKnown && statusOk && typeof at === 'number' && at !== base) return 'ready';
  if (!wasHidden) return 'wait';                              // still on the page: the "Open in Shortcuts?" prompt may be up, or was cancelled (the next tap starts a new run)
  if (!statusOk && !statusAbsent) return 'wait';              // the Pi has not answered since we came back: no verdict from silence we cannot trust
  if (statusOk && !baseKnown) return 'wait';                  // no baseline: a value on the Pi proves nothing
  return visibleMs >= SHORTCUT_VISIBLE_MS || sinceTap >= SHORTCUT_CAP_MS ? 'missing' : 'wait';
}
