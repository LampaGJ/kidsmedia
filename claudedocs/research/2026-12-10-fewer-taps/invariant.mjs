// @pocTriage: (#84; the rule of #83 kept) in WebKit with STUBS (a stub is NOT a device): for each of the four buttons and each reachable combination of the other cards, tap the button, then play the trip a prompt, Shortcuts or Settings raises (visibilitychange hidden, visible, pageshow), and assert: (1) the cards OUTSIDE the tapped group are unchanged in state and word (the group of Camera and Motion is {camera, motion}, because one tap asks both; the group of every other button is itself); (2) a tap on Camera or Motion asks exactly the permissions still open, motion first, inside the tap, and each card follows its own answer; (3) nothing is asked by itself; (4) the scripted opens of the Shortcuts app are the tap's own, or the one automatic run after Install Shortcut (the one automatic trust run needs a ?result=certificate load, which this matrix never makes: the walk covers it). Quiet. Writes invariant-results.json here (invariant-results-before.json with BEFORE=1, run against HEAD's page).
// Usage: node invariant.mjs ; ONLY=regex limits the cases.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
import { launch, open, tapBtn, away, back, runUrlOf, DEV, KS, BEFORE_HTML } from './common.mjs';
const HTTPS = 'https://kidsmedia.local/secure';
const b = await launch();
const FRESH = () => ({ 'km.secure.v2': JSON.stringify({ sc: 'ready', at: Date.now() - 60000 }) });
const TUPLES = [
  { id: 'T1 o,o,l,l', url: DEV + '/secure', o: { storage: {} }, want: 'orange,orange,locked,locked' },
  { id: 'T2 g,o,l,l', url: DEV + '/secure', o: { storage: FRESH() }, want: 'green,orange,locked,locked' },
  { id: 'T3 o,g,l,l', url: HTTPS, o: { storage: {} }, want: 'orange,green,locked,locked' },
  { id: 'T4 g,g,o,o', url: HTTPS, o: { storage: FRESH() }, want: 'green,green,orange,orange' },
  { id: 'T5 g,g,g,o', url: HTTPS, o: { storage: FRESH(), cam0: 'granted' }, want: 'green,green,green,orange' },
  { id: 'T6 g,g,o,g', url: HTTPS, o: { storage: FRESH(), motionEvents: true }, want: 'green,green,orange,green' },
  { id: 'T7 g,g,g,g', url: HTTPS, o: { storage: FRESH(), cam0: 'granted', motionEvents: true }, want: 'green,green,green,green' },
  { id: 'T8 g,g,r,o', url: HTTPS, o: { storage: FRESH(), cam0: 'denied' }, want: 'green,green,red,orange' },
  { id: 'T9 g,g,o,r', url: HTTPS, o: { storage: FRESH(), motion: 'norequest' }, want: 'green,green,orange,red' },
  { id: 'H g,g,o,o hop', url: HTTPS + '#setup=1&sc=ready&sct=' + Date.now(), o: { storage: {} }, want: 'green,green,orange,orange' },
  { id: 'P1 g(ping),g,o,o', url: HTTPS, o: { storage: FRESH(), pending: true }, want: 'working,green,orange,orange', long: true, allow: ['shortcut:working->green'] }
];
const results = [];
const prog = progress('secure-fewer-taps-invariant', { dir: '/tmp/km84/progress', total: TUPLES.length * KS.length + 1, everyN: 1 });
const snapK = (page) => page.evaluate((ks) => ({ cards: ks.map((k) => { const c = document.getElementById('c-' + k); return { k, state: c.dataset.state, word: c.querySelector('.bt').textContent, live: c.querySelector('.btn').getAttribute('aria-disabled') !== 'true' }; }), calls: window.__calls.filter((c) => /^(motion|camera):/.test(c)), nav: window.__nav.slice() }), KS);
const states = (s) => s.cards.map((c) => c.state).join(',');
const GROUP = { shortcut: ['shortcut'], certificate: ['certificate'], camera: ['camera', 'motion'], motion: ['camera', 'motion'] };
async function trip(page, pi, k, long) { await page.waitForTimeout(700); await away(page, true); if (k === 'shortcut') pi.at = (pi.at || 0) + 1; await page.waitForTimeout(300); await back(page); await page.waitForTimeout(long ? 5600 : 2600); }
for (const t of TUPLES) for (const k of KS) {
  const name = t.id + ' tap ' + k; if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) continue;
  const { ctx, page, pi, st } = await open(b, t.o, t.url); await page.waitForTimeout(1700);
  const before = await snapK(page); const start = states(before); const askedAlone = before.calls;   // anything asked before the first tap was asked by the page itself
  const tapped = before.cards.find((c) => c.k === k); await tapBtn(page, k); await trip(page, pi, k, t.long);
  const after = await snapK(page); const asked = after.calls;
  const was = (x) => before.cards.find((c) => c.k === x), now = (x) => after.cards.find((c) => c.k === x);
  // which permissions a tap on Camera or Motion should ask: only a live tapped card asks at all; then the tapped card, and the other when it is still open (orange)
  const wantAsk = (k === 'camera' || k === 'motion') && tapped.live ? ['motion', 'camera'].filter((x) => x === k || was(x).state === 'orange') : [];
  const askedKs = asked.map((c) => c.split(':')[0]), askedEv = asked.map((c) => c.split(':')[1]);
  const askOk = askedAlone.length === 0 && JSON.stringify(askedKs) === JSON.stringify(wantAsk) && askedEv.every((e) => e === 'click' || e === 'touchend');
  const outside = KS.filter((o) => !GROUP[k].includes(o)).filter((o) => { const a = was(o), z = now(o); return (a.state !== z.state && !(t.allow || []).includes(o + ':' + a.state + '->' + z.state)) || (a.word !== z.word && !(t.allow || []).length); }).map((o) => `${o}: ${was(o).state} "${was(o).word}" -> ${now(o).state} "${now(o).word}"`);
  const follows = (k !== 'camera' && k !== 'motion') || (wantAsk.every((x) => now(x).state === 'green') && GROUP[k].filter((x) => !wantAsk.includes(x)).every((x) => now(x).state === was(x).state));   // the pair: an asked card turns green (the stub allows); an unasked one is as it was. A Shortcut or Certificate tap has its own card change, which the walk checks
  const navTexts = after.nav.map((u) => runUrlOf(u).text);
  const navOk = (k === 'camera' || k === 'motion') ? navTexts.length === 0 : navTexts.length <= 1 && navTexts.every((x) => (k === 'shortcut' ? x === 'ping' : ['certificate', 'profile', 'settings', 'trust'].includes(x)));
  const ok = start === t.want && outside.length === 0 && st.errs.length === 0 && askOk && follows && navOk;
  results.push({ name, want: t.want, start, asked, askedAlone, wantAsk, askOk, follows, navTexts, navOk, own: GROUP[k].map((x) => `${x}: ${was(x).state} -> ${now(x).state}`).join('; '), changed: outside, errs: st.errs.length, ok });
  console.log((ok ? 'ok   ' : 'FAIL ') + name + ' | start ' + start + (start === t.want ? '' : ' (WANTED ' + t.want + ')') + ' | ' + results.at(-1).own + (outside.length ? ' | OTHERS CHANGED: ' + outside.join('; ') : '') + ' | asked ' + JSON.stringify(asked) + (askOk ? '' : ' (WANTED ' + JSON.stringify(wantAsk) + ' or asked alone ' + JSON.stringify(askedAlone) + ')') + (follows ? '' : ' | CARDS DID NOT FOLLOW') + ' | opens ' + JSON.stringify(navTexts));
  await ctx.close(); prog.tick(results.length, { failed: results.filter((r) => !r.ok).length });
}
// a sequence: the camera is allowed on a device whose status object never says granted afterwards, then another button is tapped: the camera must stay green
if (!process.env.ONLY || /seq/.test(process.env.ONLY)) {
  const { ctx, page, pi } = await open(b, { storage: FRESH(), camAfter: 'stays-prompt' }, HTTPS); await page.waitForTimeout(1700);
  await tapBtn(page, 'camera'); await page.waitForTimeout(900); const a = await snapK(page); await tapBtn(page, 'motion'); await trip(page, pi, 'motion'); const z = await snapK(page);
  const ok = states(a) === 'green,green,green,green' && states(z) === 'green,green,green,green';
  results.push({ name: 'seq camera (asks both) then a tap elsewhere, camera status stays prompt', start: states(a), after: states(z), ok });
  console.log((ok ? 'ok   ' : 'FAIL ') + 'seq: after the one tap ' + states(a) + ' | after a second tap and the trip ' + states(z));
  await ctx.close();
}
await b.close(); prog.done({ failed: results.filter((r) => !r.ok).length });
writeFileSync(fileURLToPath(new URL(BEFORE_HTML ? './invariant-results-before.json' : './invariant-results.json', import.meta.url)), JSON.stringify(results, null, 1));
console.log(results.filter((r) => !r.ok).length + ' of ' + results.length + ' cases failed');
