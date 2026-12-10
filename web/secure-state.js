// The /secure page's state machine (#54, v2.1): four cards (Shortcut, Certificate, Motion, Camera) in a 2x2 grid, each with its own state and its own bottom button.
// A pure function: no DOM, no browser globals. The page (secure.html) reads the browser and its own saved progress, passes the facts in, and draws what comes back;
// tests/lib.test.mjs asserts every row. It imports this file and nothing of the app.
//
// Inputs (plain values):
//   shortcutState     'ready' | 'missing' | 'unknown'   what the ping through the Shortcuts app said (unknown: not asked yet)
//   shortcutAdded     "Install Shortcut" was tapped, so the next button asks the Shortcuts app (Run Shortcut) instead of adding it again
//   certTrusted       true | false | null               the https request to the box completed (true) or failed (false); null: not tried yet
//   certStep          'download' | 'install' | 'trust'  'download': the profile has not been downloaded yet; the other two mean it was (one label, 'Open Settings to Trust', covers both; the step only picks which Shortcut mode opens Settings)
//   asked             the Shortcuts app was opened from this page before (so the "Safari will ask" line is only said the first time)
//   isSecureContext, hasMotionApi, hasRequestPermission, motionSeen, motionPermission ('granted'|'denied'|'prompt'|null), hasGetUserMedia, cameraState ('granted'|'denied'|'prompt'|null)
//   server       the Pi's answer from GET /state/v1/setup/status: { shortcut, profile, trusted } (booleans) or null when not known; the Pi's answer wins over the page's own guesses
//   polling      the status poll is running and answering; pollFailed: it could not be reached (never red: the current card reads 'Checking…')
//   pingOut      the Shortcut ping is out (the Shortcuts app was opened and has not answered yet)
//   certWaiting  Trust Profile was tapped: the page is polling the trust test until it passes
//   settling     just arrived on https from the hop: the lower cards read 'Checking…' for a moment while the permissions are re-read
//   cameraPhase  'idle' (nothing asked) | 'prompting' (the page asked and the iPad's question is open) | 'gesture' (the call was refused at once: it needs a tap) | 'done'
//   motionPhase  'idle' | 'wait' (the camera question comes first) | 'armed' (the next tap on the page asks, with no words about it: the Motion card is the current card and reads 'Waiting for a tap…') | 'missed' (a tap did not get an answer) | 'done'
// Output: { shortcut, certificate, motion, camera, allSet, current }. A card is { state: 'red'|'orange'|'green'|'locked'|'working', word, buttonLabel, buttonEnabled, instruction, action, current }.
// red = unavailable or denied, orange = needed, green = done, locked = waiting for the top row (Shortcut and Certificate come first),
// working = something is in flight (a ping, the trust test, a permission question): a spinner and a present-tense word; a valid button stays valid.
// current: exactly one card at a time is the one to act on or to wait for, in the order Shortcut, Certificate, Camera, Motion; none when all are green.
// action: { id, mode, text?, link? }; mode 'run' (open the Shortcut with the text `text`), 'link' (a plain link, `link` names it), 'ask' (a permission call, inside the tap), 'advance' (the ladder moves on), 'check' (test the certificate now), 'none'.
// #58 (5.29.0): there are no small links under the buttons and no reset control: the buttons do the checking. A tap on 'Shortcut Installed' runs the ping and re-verifies; the Pi's status and the 3 s https probe do the rest.
export const HINT_HTTPS = 'Opens by itself at https://kidsmedia.local once the certificate is trusted.';
export const HINT_CAMERA_DENIED = 'Settings > Safari > Camera, or the AA menu > Website Settings.';
export const HINT_MOTION_DENIED = 'Settings > Safari > Motion & Orientation Access, or close Safari and open this page again.';
export const HINT_NO_MOTION = 'This device has no motion sensor.';
export const HINT_NO_CAMERA = 'This browser cannot use the camera.';
export const NOTE_CAMERA_ASK = 'Only asks permission. Nothing is recorded.';
export const LINE_ALL_SET = 'Add this page to the Home Screen from https://kidsmedia.local so the app opens in secure mode.';
export const NOTE_SAFARI_OPEN = 'Safari will ask to open Shortcuts. Tap Open.';
export const LABEL_LOCKED = 'Finish the top row first';
export const LABEL_CERT_INSTALL = 'Install Certificate', LABEL_CERT_TRUST = 'Open Settings to Trust', LABEL_CERT_CHECK = 'Check Certificate';

const none = { id: 'none', mode: 'none' };
const card = (state, word, buttonLabel, buttonEnabled, instruction, action = none) => ({ state, word, buttonLabel, buttonEnabled, instruction, action, current: false });
const busy = (c, word, line) => ({ ...c, state: 'working', word, instruction: line === undefined ? c.instruction : line });
const first = (asked, line, action) => (action.mode === 'run' && !asked ? NOTE_SAFARI_OPEN + ' ' + line : line);

export function secureState(i) {
  const secure = !!i.isSecureContext, asked = !!i.asked;
  const sv = i.server || {};
  const trusted = i.certTrusted === true || sv.trusted === true, ready = i.shortcutState === 'ready' || (sv.shortcut === true && i.shortcutState !== 'missing');   // the Pi saw it: that wins, unless a ping just found nothing (the Pi's answer is history, the ping is live)

  let shortcut;
  const ping = { id: 'ping', mode: 'run', text: 'ping' };
  if (ready) shortcut = card('green', 'Ready', 'Shortcut Installed', true, '', ping);   // #58: detected, still tappable: a tap runs the ping and re-verifies; no answer and the card drops to not installed
  else if (!i.shortcutAdded) shortcut = card('orange', 'Missing', 'Install Shortcut', true,
    i.shortcutState === 'missing' ? 'Not found here. Tap Install, then Add Shortcut.' : 'Tap Install, then Add Shortcut.',
    { id: 'add-shortcut', mode: 'link', link: 'shortcut-file' });
  else shortcut = card('orange', 'Missing', 'Run Shortcut', true, first(asked, 'Tap Run Shortcut. It tells this page it is there.', ping), ping);

  if (i.pingOut) shortcut = busy(shortcut, 'Checking…', 'Waiting for the Shortcuts app...');

  let certificate;
  if (trusted) certificate = card('green', 'Trusted', 'Certificate Trusted', false, '', none);
  else {
    let step = i.certStep === 'install' || i.certStep === 'trust' ? i.certStep : 'download';
    if (sv.profile === true && step === 'download') step = 'install';      // the Pi saw the profile download: on to the Settings step by itself
    let a, label, line;
    if (step === 'download') { label = LABEL_CERT_INSTALL; line = 'Tap Allow, then Close.'; a = ready ? { id: 'profile', mode: 'run', text: 'profile' } : { id: 'profile', mode: 'link', link: 'profile-file' }; }
    else if (!ready) { label = LABEL_CERT_CHECK; line = 'Settings > Profile Downloaded > Install. Then Trust Settings > KidsMedia Local CA > on.'; a = { id: 'trust', mode: 'check' }; }
    else if (step === 'install') { label = LABEL_CERT_TRUST; line = 'Tap Install, enter your passcode, Install, Done.'; a = { id: 'install', mode: 'run', text: 'settings' }; }
    else { label = LABEL_CERT_TRUST; line = 'Trust Settings > KidsMedia Local CA > on.'; a = { id: 'trust', mode: 'run', text: 'trust' }; }
    certificate = card('orange', 'Not trusted', label, true, first(asked, line, a), a);
    if (i.certWaiting && (step === 'trust' || (step !== 'download' && !ready))) certificate = busy(certificate, 'Checking…');   // only the trust step polls (without the Shortcut the one button is the check)
  }

  // while the setup polls, the card to act on reads 'Waiting for you…'; a poll that cannot be reached reads 'Checking…' (never red)
  const top = [shortcut, certificate].find((c) => c.state !== 'green');
  if (top && top.state === 'orange' && i.pollFailed) Object.assign(top, busy(top, 'Checking…'));
  else if (top && top.state === 'orange' && i.polling) Object.assign(top, busy(top, 'Waiting for you…'));

  const open = ready && trusted;     // the lower row waits for the top row
  const locked = () => card('locked', 'Locked', '', false, LABEL_LOCKED);   // a caption, no button
  const status = (state, word, line) => card(state, word, '', false, line);   // status only: icon, word, one line
  const cphase = i.cameraPhase || 'idle', mphase = i.motionPhase || 'idle';
  let motion, camera;
  if (!open) { motion = locked(); camera = locked(); }
  else if (i.settling && secure) { motion = status('working', 'Checking…', ''); camera = status('working', 'Checking…', ''); }
  else {
    // the normal path has no button: the camera question is asked by the page itself and the motion question by the first tap on the page (the setup arrival, #54 v2.2; #57: no instruction text, the card's word is the cue).
    // A button appears only when that did not work (the camera call needs a tap on this iOS, or the motion tap was missed) or on a plain visit with nothing asked yet.
    if (i.motionPermission === 'denied') motion = status('red', 'Denied', HINT_MOTION_DENIED);
    else if (!secure) motion = status('red', 'Needs https', HINT_HTTPS);
    else if (!i.hasMotionApi) motion = status('red', 'None', HINT_NO_MOTION);
    else if (i.motionSeen || i.motionPermission === 'granted') motion = status('green', 'On', '');
    else if (!i.hasRequestPermission) motion = status('red', 'None', HINT_NO_MOTION);   // an api, nothing to ask and no data: no sensor here (a computer)
    else if (mphase === 'wait') motion = status('orange', 'Off', 'Asks right after the camera.');
    else if (mphase === 'armed') motion = status('working', 'Waiting for a tap…', '');   // #57: no instruction line and no strip: the ring and this word are the cue; the listener is armed all the same
    else motion = card('orange', 'Off', 'Allow Motion', true, mphase === 'missed' ? 'That tap did not reach the iPad. Tap Allow Motion.' : 'Tap Allow Motion, then Allow.', { id: 'allow-motion', mode: 'ask' });
    if (i.cameraState === 'denied') camera = status('red', 'Denied', HINT_CAMERA_DENIED);
    else if (!secure) camera = status('red', 'Needs https', HINT_HTTPS);
    else if (!i.hasGetUserMedia) camera = status('red', 'None', HINT_NO_CAMERA);
    else if (i.cameraState === 'granted') camera = status('green', 'On', '');
    else if (cphase === 'prompting') camera = status('working', 'Waiting for the prompt…', 'Tap Allow on the iPad. ' + NOTE_CAMERA_ASK);
    else camera = card('orange', 'Off', 'Allow Camera', true, 'Tap Allow Camera, then Allow. ' + NOTE_CAMERA_ASK, { id: 'allow-camera', mode: 'ask' });   // a plain visit, or the call needed a tap
  }
  const allSet = [shortcut, certificate, motion, camera].every((c) => c.state === 'green');
  const order = { shortcut, certificate, camera, motion };
  const current = allSet ? null : (['shortcut', 'certificate', 'camera', 'motion'].find((k) => order[k].state === 'orange' || order[k].state === 'working') || null);
  if (current) order[current].current = true;
  return { shortcut, certificate, motion, camera, allSet, current };
}

// ---- running the Shortcut from the page (#54 v2). Proven live on iOS by the stopthemadness spike (/Users/graham/Projects/stopthemadness/claudedocs/research/2026-12-06-shortcuts-roundtrip/findings.md,
// diagnostics/out/spike/shortcuts/roundtrip.mjs): page JS navigates to shortcuts://x-callback-url/run-shortcut?..., Shortcuts opens x-success with ?result=<output> or x-error with ?errorMessage=&errorCode=.
export const SHORTCUT_NAME = 'KidsMediaSetup';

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
