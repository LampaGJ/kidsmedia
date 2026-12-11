// @pocTriage: shared WebKit rig for the fewer-taps harnesses (walk.mjs, invariant.mjs, taps.mjs): stubbed browser facts (a stub is NOT a device), a stubbed Pi, the https hop proxied to the dev server, every context quiet. BEFORE=<rev> serves the page as committed at that revision (BEFORE=1: HEAD).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
export const DEV = process.env.DEV || 'http://127.0.0.1:8199';
export const KS = ['shortcut', 'certificate', 'camera', 'motion'];
const gitShow = (f) => process.env.BEFORE ? execFileSync('git', ['-C', fileURLToPath(new URL('../../../', import.meta.url)), 'show', (process.env.BEFORE === '1' ? 'HEAD' : process.env.BEFORE) + ':web/' + f], { encoding: 'utf8' }) : null;
export const BEFORE_HTML = gitShow('secure.html'), BEFORE_STATE = gitShow('secure-state.js');   // the page AND its state machine of that revision, so an old page is never run on a newer state machine
export const launch = () => webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
// o.motion: 'granted' | 'denied' | 'norequest'; o.cam: 'ok' | 'denied' | 'none' | 'gesture-once' (the first call is refused at once with nothing shown, as an iOS that wants a tap of its own does); o.cam0 and o.camAfter as in the earlier invariant; o.storage: localStorage items set before the page runs, on the first load of an origin only
export const stubs = (o) => `(function(){
  const o = ${JSON.stringify(o)};
  try { Object.defineProperty(window, 'isSecureContext', { value: location.protocol === 'https:', configurable: true }); } catch (e) {}
  window.__calls = []; window.__nav = []; const ev = () => (window.event && window.event.type) || 'none';
  if (window.navigation) navigation.addEventListener('navigate', (e) => { if (/^shortcuts:/.test(e.destination.url)) window.__nav.push(e.destination.url); });   // every scripted open of the Shortcuts app
  window.DeviceMotionEvent = window.DeviceMotionEvent || function () {};
  if (o.motion === 'norequest') { DeviceMotionEvent.requestPermission = undefined; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }
  else { DeviceMotionEvent.requestPermission = () => { __calls.push('motion:' + ev()); return new Promise((res) => setTimeout(() => res(o.motion === 'denied' ? 'denied' : 'granted'), 250)); }; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }
  const cam = { state: o.cam0 || 'prompt', onchange: null }; let g = 0;
  try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) {}
  const err = (n) => Object.assign(new Error('x'), { name: n });
  const gum = o.cam === 'none' ? undefined : function () { g++; __calls.push('camera:' + ev());
    if (o.cam === 'gesture-once' && g === 1) return Promise.reject(err('NotAllowedError'));
    if (o.cam === 'denied') return new Promise((_, rej) => setTimeout(() => { cam.state = 'denied'; if (cam.onchange) cam.onchange(); rej(err('NotAllowedError')); }, 300));
    return new Promise((res) => setTimeout(() => { if (o.camAfter !== 'stays-prompt') cam.state = 'granted'; res({ getTracks: () => [{ stop: () => __calls.push('stop') }] }); }, 250)); };
  try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: gum, configurable: true, writable: true }); } catch (e) {}
  if (o.motionEvents) addEventListener('DOMContentLoaded', () => setTimeout(() => window.dispatchEvent(Object.assign(new Event('devicemotion'), { acceleration: { x: 1, y: 0, z: 0 } })), 250));
  if (o.storage) for (const [k, v] of Object.entries(o.storage)) { try { if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } catch (e) {} }   // only the first load of an origin starts from it: a later load (the callback page) keeps what the page saved
  if (o.pending) { try { sessionStorage.setItem('pendingPing', JSON.stringify({ t: Date.now() - 3000, hidden: false, base: null, bs: 1 })); } catch (e) {} }
  window.__toasts = [];
  document.addEventListener('DOMContentLoaded', () => { const t = document.getElementById('title'); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.textContent !== 'Secure mode') window.__toasts.push(n.textContent); }))).observe(t, { childList: true }); });
})();`;
/** A fresh context with the Pi stubbed (status, profile, shortcut file, healthz) and https://kidsmedia.local proxied to the dev server so the real hop lands on the real page. */
export async function open(b, o, startUrl) {
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const pi = { shortcut: false, profile: false, trusted: false, at: null }, st = { trusted: false, reqs: [], errs: [] };
  if (BEFORE_STATE) await ctx.route(/\/secure-state\.js(\?|$)/, (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: BEFORE_STATE }));
  if (BEFORE_HTML) await ctx.route(/\/secure(\?|#|$)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: BEFORE_HTML }));
  await ctx.route('https://kidsmedia.local/**', async (r) => { const u = new URL(r.request().url()); if (BEFORE_HTML && u.pathname === '/secure') return r.fallback(); const res = await fetch(DEV + u.pathname + u.search); r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/plain', body: Buffer.from(await res.arrayBuffer()) }); });
  await ctx.route('https://kidsmedia.local/healthz', (r) => st.trusted ? r.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } }) : r.abort());
  await ctx.route('**/state/v1/setup/**', (r) => { const u = new URL(r.request().url());
    if (u.pathname.endsWith('/status')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, shortcut: pi.shortcut, profile: pi.profile, trusted: pi.trusted || st.trusted, at: { shortcut: pi.at } }) });
    if (u.pathname.endsWith('/profile')) { st.reqs.push('profile'); pi.profile = true; return r.fulfill({ status: 200, headers: { 'content-type': 'application/x-apple-aspen-config', 'content-disposition': 'attachment; filename=KidsMedia.mobileconfig' }, body: 'x' }); }
    return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
  await ctx.route('**/ca/KidsMediaSetup.shortcut', (r) => { st.reqs.push('shortcut-file'); r.fulfill({ status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=KidsMediaSetup.shortcut' }, body: 'x' }); });
  await ctx.addInitScript(stubs(o));
  const page = await ctx.newPage(); page.on('pageerror', (e) => st.errs.push(String(e)));
  await page.goto(startUrl, { waitUntil: 'load' });
  return { ctx, page, pi, st };
}
export const snap = (page) => page.evaluate(() => {
  const cards = ['shortcut', 'certificate', 'camera', 'motion'].map((k) => { const c = document.getElementById('c-' + k), btn = c.querySelector('.btn'), mk = [...btn.querySelectorAll('svg')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.getAttribute('class').replace('mk ', ''));
    return { k, state: c.dataset.state, dim: c.dataset.dim === '1', gold: c.dataset.current === '1', word: btn.querySelector('.bt').textContent, mark: mk[0] || '-', live: btn.getAttribute('aria-disabled') !== 'true' }; });
  return { cards, title: document.getElementById('title').textContent, toasts: window.__toasts.slice(), calls: window.__calls.filter((c) => /^(motion|camera):/.test(c)), stops: window.__calls.filter((c) => c === 'stop').length, nav: window.__nav.slice(), url: location.href, pend: sessionStorage.getItem('pendingPing'), saved: JSON.parse(localStorage.getItem('km.secure.v2') || '{}') };
});
export const fmt = (s, ks = KS) => s.cards.filter((c) => ks.includes(c.k)).map((c) => `${c.k}:${c.word}[${c.mark}${c.gold ? ',gold' : ''}${c.dim ? ',dim' : ''}]`).join(' ');
export const card = (s, k) => s.cards.find((c) => c.k === k);
export const tapBtn = async (page, k) => { const r = await page.evaluate((k2) => { const b = document.querySelector('#c-' + k2 + ' .btn').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, k); await page.touchscreen.tap(r[0], r[1]); };
export const ty = (calls, pre) => calls.filter((c) => c.startsWith(pre)).map((c) => c.split(':')[1]);
export const away = (page, on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { get: () => h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, on);
export const back = async (page) => { await away(page, false); await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); };
export const golds = (s) => s.cards.filter((c) => c.gold).length;
export const runUrlOf = (u) => { const p = new URL(u); return { host: p.host, name: p.searchParams.get('name'), input: p.searchParams.get('input'), text: p.searchParams.get('text'), xs: p.searchParams.get('x-success'), xe: p.searchParams.get('x-error') }; };
