// @pocTriage: (#83, owner 2026-12-10: "clicking buttons should not unset other buttons") the invariant, in WebKit with stubs: for each of the four buttons and each reachable combination of the other three cards (green, orange, locked, plus blocked), tap the button, then fire what a permission prompt, the Shortcuts hop or the Settings trip raise (visibilitychange hidden, visible, pageshow), and assert that the other three cards' state and button word are unchanged. Quiet. Writes invariant-results.json here.
// A tap changes only its own card (and an own-state change may move the gold ring, which is not compared). Usage: node invariant.mjs [dev url] ; ONLY=regex limits the cases.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const DEV = process.argv[2] || 'http://127.0.0.1:8199', HTTPS = 'https://kidsmedia.local/secure';
const KS = ['shortcut', 'certificate', 'camera', 'motion'];
// BEFORE=1 serves the page as committed at HEAD (git show HEAD:web/secure.html) in place of the working copy: the same matrix against the code before the fix. It writes invariant-results-before.json.
import { execFileSync } from 'node:child_process';
const BEFORE_HTML = process.env.BEFORE ? execFileSync('git', ['-C', fileURLToPath(new URL('../../../', import.meta.url)), 'show', 'HEAD:web/secure.html'], { encoding: 'utf8' }) : null;
const stubs = (o) => `(function(){
  const o = ${JSON.stringify(o)};
  try { Object.defineProperty(window, 'isSecureContext', { value: location.protocol === 'https:', configurable: true }); } catch (e) {}
  window.__calls = []; const ev = () => (window.event && window.event.type) || 'none';
  window.DeviceMotionEvent = window.DeviceMotionEvent || function () {};
  if (o.motion === 'norequest') { DeviceMotionEvent.requestPermission = undefined; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }
  else { DeviceMotionEvent.requestPermission = () => { __calls.push('motion:' + ev()); return new Promise((res) => setTimeout(() => res('granted'), 250)); }; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }
  if (o.motionEvents) addEventListener('DOMContentLoaded', () => setTimeout(() => window.dispatchEvent(Object.assign(new Event('devicemotion'), { acceleration: { x: 1, y: 0, z: 0 } })), 250));
  const cam = { state: o.cam0 || 'prompt', onchange: null };
  try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) {}
  const gum = function () { __calls.push('camera:' + ev()); return new Promise((res) => setTimeout(() => { if (o.camAfter !== 'stays-prompt') cam.state = 'granted'; res({ getTracks: () => [{ stop: () => {} }] }); }, 250)); };   // camAfter 'stays-prompt': a status object that never says granted after the stream (what some iOS builds do)
  try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: gum, configurable: true, writable: true }); } catch (e) {}
  if (o.storage) for (const [k, v] of Object.entries(o.storage)) { try { localStorage.setItem(k, v); } catch (e) {} }
  if (o.pending) { try { sessionStorage.setItem('pendingPing', JSON.stringify({ t: Date.now() - 3000, hidden: false, base: null, bs: 1 })); } catch (e) {} }   // an earlier tap on the Shortcut's button whose "Open in Shortcuts?" question was cancelled: the page never went away, so the ping is still waiting
})();`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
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
  // P: the Shortcut was tapped earlier and its question cancelled, so a ping is still waiting (the card spins). A tap elsewhere, and the prompt or Settings trip it raises, must not let that old ping mark the Shortcut missing and lock the row below.
  // H: arrived by the hop (#setup=1): nothing may be asked by itself, and the first tap anywhere may not ask either
  { id: 'H g,g,o,o hop', url: HTTPS + '#setup=1&sc=ready&sct=' + Date.now(), o: { storage: {} }, want: 'green,green,orange,orange' },
  { id: 'P1 g(ping),g,o,o', url: HTTPS, o: { storage: FRESH(), pending: true }, want: 'working,green,orange,orange', long: true, allow: ['shortcut:working->green'] }
];
const results = [];
const prog = progress('secure-invariant', { dir: '/tmp/km83/progress', total: TUPLES.length * KS.length + 1, everyN: 1 });
async function open(t) {
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const pi = { at: null }, errs = [];
  if (BEFORE_HTML) await ctx.route(/\/secure(\?|#|$)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: BEFORE_HTML }));
  await ctx.route('https://kidsmedia.local/**', async (r) => { const u = new URL(r.request().url()); if (BEFORE_HTML && u.pathname === '/secure') return r.fallback(); const res = await fetch(DEV + u.pathname + u.search); r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/plain', body: Buffer.from(await res.arrayBuffer()) }); });
  await ctx.route('https://kidsmedia.local/healthz', (r) => r.abort());
  await ctx.route('**/state/v1/setup/**', (r) => { const u = new URL(r.request().url()); if (u.pathname.endsWith('/status')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, shortcut: false, profile: false, trusted: false, at: { shortcut: pi.at } }) }); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await ctx.route('**/ca/KidsMediaSetup.shortcut', (r) => r.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=x.shortcut' }, body: 'x' }));
  await ctx.addInitScript(stubs(t.o));
  const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(t.url, { waitUntil: 'load' }); await page.waitForTimeout(1700);
  return { ctx, page, pi, errs };
}
const calls = (page) => page.evaluate(() => window.__calls.slice());
const snap = (page) => page.evaluate((ks) => ks.map((k) => { const c = document.getElementById('c-' + k); return { k, state: c.dataset.state, word: c.querySelector('.bt').textContent }; }), KS);
const states = (s) => s.map((c) => c.state).join(',');
const tapBtn = async (page, k) => { const r = await page.evaluate((k2) => { const b = document.querySelector('#c-' + k2 + ' .btn').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, k); await page.touchscreen.tap(r[0], r[1]); };
const away = (page, on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { get: () => h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, on);
const back = async (page) => { await away(page, false); await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); };
// the trip: a prompt, the Shortcuts app or Settings takes the page away and brings it back
async function trip(page, pi, k, long) { await page.waitForTimeout(700); await away(page, true); if (k === 'shortcut') pi.at = (pi.at || 0) + 1; await page.waitForTimeout(300); await back(page); await page.waitForTimeout(long ? 5600 : 2600); }
for (const t of TUPLES) for (const k of KS) {
  const name = t.id + ' tap ' + k; if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) continue;
  const { ctx, page, pi, errs } = await open(t);
  const before = await snap(page); const start = states(before); const askedAlone = await calls(page);   // anything asked before the first tap was asked by the page itself
  await tapBtn(page, k); await trip(page, pi, k, t.long);
  const after = await snap(page); const asked = await calls(page);
  // a tap asks its own permission only, inside the tap (click or touchend), and only the Camera and Motion buttons ask
  const askOk = askedAlone.length === 0 && asked.every((c) => c.startsWith(k + ':') && /:(click|touchend)$/.test(c)) && (k === 'camera' || k === 'motion' || asked.length === 0);
  const changed = KS.filter((o) => o !== k).filter((o, i) => { const a = before.find((c) => c.k === o), z = after.find((c) => c.k === o); return (a.state !== z.state && !(t.allow || []).includes(o + ':' + a.state + '->' + z.state)) || (a.word !== z.word && !(t.allow || []).length); }).map((o) => { const a = before.find((c) => c.k === o), z = after.find((c) => c.k === o); return `${o}: ${a.state} "${a.word}" -> ${z.state} "${z.word}"`; });
  const ok = start === t.want && changed.length === 0 && errs.length === 0 && askOk;
  results.push({ name, want: t.want, start, asked, askedAlone, askOk, own: `${before.find((c) => c.k === k).state} -> ${after.find((c) => c.k === k).state}`, changed, errs: errs.length, ok });
  console.log((ok ? 'ok   ' : 'FAIL ') + name + ' | start ' + start + (start === t.want ? '' : ' (WANTED ' + t.want + ')') + ' | own ' + results.at(-1).own + (changed.length ? ' | OTHERS CHANGED: ' + changed.join('; ') : '') + (askOk ? '' : ' | ASKED: by itself ' + JSON.stringify(askedAlone) + ', after the tap ' + JSON.stringify(asked)));
  await ctx.close(); prog.tick(results.length, { failed: results.filter((r) => !r.ok).length });
}
// a sequence: the camera is allowed on a device whose status object never says granted afterwards, then another button is tapped: the camera must stay green
if (!process.env.ONLY || /seq/.test(process.env.ONLY)) {
  const t = { id: 'S1 g,g,o,o + camera status stays prompt', url: HTTPS, o: { storage: FRESH(), camAfter: 'stays-prompt' } };
  const { ctx, page, pi } = await open(t);
  await tapBtn(page, 'camera'); await page.waitForTimeout(900); const a = await snap(page); await tapBtn(page, 'motion'); await trip(page, pi, 'motion'); const z = await snap(page);
  const ok = states(a).split(',')[2] === 'green' && states(z).split(',')[2] === 'green' && states(z).split(',')[3] === 'green';
  results.push({ name: 'seq camera then motion, camera status stays prompt', start: states(await Promise.resolve(a)), after: states(z), ok });
  console.log((ok ? 'ok   ' : 'FAIL ') + 'seq camera then motion (the status object keeps saying prompt) | after the camera tap ' + states(a) + ' | after the motion tap and the trip ' + states(z));
  await ctx.close();
}
await b.close(); prog.done({ failed: results.filter((r) => !r.ok).length });
writeFileSync(fileURLToPath(new URL(process.env.BEFORE ? './invariant-results-before.json' : './invariant-results.json', import.meta.url)), JSON.stringify(results, null, 1));
console.log(results.filter((r) => !r.ok).length + ' of ' + results.length + ' cases failed');
