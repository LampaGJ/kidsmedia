// @pocTriage: (#83 rule 4) one stubbed walk through /secure in WebKit at iPad landscape: nothing done -> Shortcut -> Certificate (the https hop) -> Camera -> Motion -> "All set", then the four failure paths (Camera blocked, Motion blocked, no camera, no motion sensor). One line per step: expected, got, ok. Quiet. Writes only walk-results.json here.
// The Pi is stubbed (status, profile, shortcut file, healthz), https://kidsmedia.local is proxied to the dev server so the real hop lands on the real page. Usage: node walk.mjs [http://127.0.0.1:8199]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';   // pollable heartbeat, kept out of the repo
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const DEV = process.argv[2] || 'http://127.0.0.1:8199';
const VP = { width: 1180, height: 820 };
const stubs = (o) => `(function(){
  const o = ${JSON.stringify(o)};
  try { Object.defineProperty(window, 'isSecureContext', { value: location.protocol === 'https:', configurable: true }); } catch (e) {}
  window.__calls = []; const ev = () => (window.event && window.event.type) || 'none';
  if (o.motion === 'norequest') { window.DeviceMotionEvent = window.DeviceMotionEvent || function () {}; DeviceMotionEvent.requestPermission = undefined; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }
  else { window.DeviceMotionEvent = window.DeviceMotionEvent || function () {}; DeviceMotionEvent.requestPermission = () => { __calls.push('motion:' + ev()); return new Promise((res) => setTimeout(() => res(o.motion === 'denied' ? 'denied' : 'granted'), 250)); }; if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = undefined; }   /* the child answers a moment later, as a real prompt does */
  const cam = { state: 'prompt', onchange: null }; let g = 0;
  try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) {}
  const err = (n) => Object.assign(new Error('x'), { name: n });
  const gum = o.cam === 'none' ? undefined : function () { g++; __calls.push('camera:' + ev());
    if (o.cam === 'hang-once' && g === 1) return new Promise(() => {});
    if (o.cam === 'denied') return new Promise((_, rej) => setTimeout(() => { cam.state = 'denied'; if (cam.onchange) cam.onchange(); rej(err('NotAllowedError')); }, 300));
    cam.state = 'granted'; return Promise.resolve({ getTracks: () => [{ stop: () => __calls.push('stop') }] }); };
  try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: gum, configurable: true, writable: true }); } catch (e) {}
  window.__toasts = [];
  document.addEventListener('DOMContentLoaded', () => { const t = document.getElementById('title'); new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.textContent !== 'Secure mode') window.__toasts.push(n.textContent); }))).observe(t, { childList: true }); });
})();`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const out = [], prog = progress('secure-walk', { dir: '/tmp/km83/progress', total: 20, everyN: 1 });
const line = (flow, step, expected, got, ok) => { out.push({ flow, step, expected, got, ok }); prog.tick(out.length, { failed: out.filter((x) => !x.ok).length }); console.log((ok ? 'ok   ' : 'FAIL ') + flow + ' | ' + step + ' | expected: ' + expected + ' | got: ' + got); };
async function open(o, startUrl) {
  const ctx = await b.newContext({ viewport: VP, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const pi = { shortcut: false, profile: false, trusted: false, at: null }, st = { trusted: false, reqs: [], errs: [] };
  await ctx.route('https://kidsmedia.local/**', async (r) => { const u = new URL(r.request().url()); const res = await fetch(DEV + u.pathname + u.search); r.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/plain', body: Buffer.from(await res.arrayBuffer()) }); });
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
const snap = (page) => page.evaluate(() => {
  const cards = ['shortcut', 'certificate', 'camera', 'motion'].map((k) => { const c = document.getElementById('c-' + k), btn = c.querySelector('.btn'), mk = [...btn.querySelectorAll('svg')].filter((s) => getComputedStyle(s).display !== 'none').map((s) => s.getAttribute('class').replace('mk ', ''));
    return { k, state: c.dataset.state, dim: c.dataset.dim === '1', gold: c.dataset.current === '1', word: btn.querySelector('.bt').textContent, mark: mk[0] || '-', live: btn.getAttribute('aria-disabled') !== 'true' }; });
  return { cards, title: document.getElementById('title').textContent, toasts: window.__toasts.slice(), calls: window.__calls.slice(), url: location.href, pend: sessionStorage.getItem('pendingPing') };
});
const fmt = (s, ks = ['shortcut', 'certificate', 'camera', 'motion']) => s.cards.filter((c) => ks.includes(c.k)).map((c) => `${c.k}:${c.word}[${c.mark}${c.gold ? ',gold' : ''}${c.dim ? ',dim' : ''}]`).join(' ');
const card = (s, k) => s.cards.find((c) => c.k === k);
const tapBtn = async (page, k) => { const r = await page.evaluate((k2) => { const b = document.querySelector('#c-' + k2 + ' .btn').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, k); await page.touchscreen.tap(r[0], r[1]); };
const ty = (calls, pre) => calls.filter((c) => c.startsWith(pre)).map((c) => c.split(':')[1]);
const away = (page, on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { get: () => h, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, on);
const golds = (s) => s.cards.filter((c) => c.gold).length;

// ---- A: the happy path
{
  const { ctx, page, pi, st } = await open({ cam: 'ok', motion: 'granted' }, DEV + '/secure'); const F = 'A happy';
  await page.waitForTimeout(1500); let s = await snap(page);
  line(F, '0 nothing done', 'Shortcut gold "Install Shortcut" (no mark); Certificate dim padlock; Camera and Motion padlocks; one gold card; title unchanged', fmt(s), card(s, 'shortcut').word === 'Install Shortcut' && card(s, 'shortcut').mark === '-' && card(s, 'shortcut').gold && golds(s) === 1 && ['certificate', 'camera', 'motion'].every((k) => card(s, k).mark === 'mk-locked' && !card(s, k).gold) && s.title === 'Secure mode' && s.toasts.length === 0);
  await tapBtn(page, 'camera'); await page.waitForTimeout(500); s = await snap(page);
  line(F, '0b tap a locked Camera', 'toast "Install the Shortcut first" once, no permission call', JSON.stringify(s.toasts) + ' calls ' + s.calls.length, s.toasts.length === 1 && /Install the Shortcut first/.test(s.toasts[0]) && s.calls.length === 0);
  await page.waitForTimeout(4200); await tapBtn(page, 'shortcut'); await page.waitForTimeout(2600); s = await snap(page);
  line(F, '1 tap Install Shortcut', 'the shortcut file is fetched once, the button becomes "Run Shortcut"', 'requests ' + st.reqs.join(',') + '; ' + card(s, 'shortcut').word, st.reqs.filter((x) => x === 'shortcut-file').length === 1 && card(s, 'shortcut').word === 'Run Shortcut');
  await tapBtn(page, 'shortcut'); await page.waitForTimeout(600); s = await snap(page);
  const spun = card(s, 'shortcut').mark === 'sp' && !!s.pend;
  await away(page, true); pi.at = 111; await page.waitForTimeout(400); await away(page, false); await page.waitForTimeout(2800); let s2 = await snap(page);   // Shortcuts opens (the page goes away), the Shortcut phones home, Safari comes back
  line(F, '2 tap Run Shortcut, the Pi confirms', 'spinner in the button while waiting (one ping noted), then green "Shortcut Installed" with the check, Certificate gold', 'waiting: ' + card(s, 'shortcut').word + '[' + card(s, 'shortcut').mark + '] pend=' + !!s.pend + '; after: ' + fmt(s2, ['shortcut', 'certificate']), spun && card(s2, 'shortcut').state === 'green' && card(s2, 'shortcut').mark === 'mk-green' && card(s2, 'certificate').gold && card(s2, 'certificate').word === 'Install Certificate' && golds(s2) === 1);
  await tapBtn(page, 'certificate'); await page.waitForTimeout(2800); s = await snap(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('km.secure.v2') || '{}'));
  line(F, '3 tap Install Certificate (the Shortcut is ready, so it runs the Shortcut with "profile"; no file link)', 'the step moves to install by itself and the button becomes "Trust Certificate"', 'step=' + saved.step + '; ' + card(s, 'certificate').word, saved.step === 'install' && card(s, 'certificate').word === 'Trust Certificate');
  await tapBtn(page, 'certificate'); await page.waitForTimeout(800); s = await snap(page);
  line(F, '4 tap Trust Certificate (opens Settings through the Shortcut)', 'the page stays, the button is still "Trust Certificate", still gold', fmt(s, ['certificate']), card(s, 'certificate').word === 'Trust Certificate' && card(s, 'certificate').gold && s.url.startsWith('http://'));
  await tapBtn(page, 'certificate'); await page.waitForTimeout(800); s = await snap(page);
  const spinning = card(s, 'certificate').mark === 'sp';
  st.trusted = true; await page.waitForURL(/kidsmedia\.local\/secure/, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(1200); s2 = await snap(page);
  line(F, '5 tap Trust Certificate (waits), the https probe passes', 'spinner while it waits; then the page hops to https://kidsmedia.local/secure with Shortcut and Certificate green', 'waiting: [' + card(s, 'certificate').mark + ']; now ' + s2.url.replace(/sct=\d+/, 'sct=N') + ' ' + fmt(s2, ['shortcut', 'certificate']), spinning && /^https:\/\/kidsmedia\.local\/secure/.test(s2.url) === false ? false : (spinning && card(s2, 'shortcut').mark === 'mk-green' && card(s2, 'certificate').mark === 'mk-green'));
  await page.waitForTimeout(4200); s = await snap(page);
  line(F, '6 arrived by the hop (v5.50.1: nothing is asked by itself)', 'no permission call at all after 4 s; Camera gold with a live "Allow Camera"; Motion dim but live "Allow Motion" (padlock)', fmt(s, ['camera', 'motion']) + ' calls ' + JSON.stringify(s.calls), s.calls.length === 0 && card(s, 'camera').gold && card(s, 'camera').live && card(s, 'camera').word === 'Allow Camera' && card(s, 'motion').live && card(s, 'motion').mark === 'mk-locked' && !card(s, 'motion').gold);
  await tapBtn(page, 'camera'); await page.waitForTimeout(1500); s = await snap(page);
  line(F, '7 tap Allow Camera', 'the camera is asked once, inside the tap (click or touchend); Camera green with the check; Motion not touched: still "Allow Motion", now gold; no toast', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + s.toasts.length, ty(s.calls, 'camera').length === 1 && ['touchend', 'click'].includes(ty(s.calls, 'camera')[0]) && ty(s.calls, 'motion').length === 0 && card(s, 'camera').mark === 'mk-green' && card(s, 'motion').word === 'Allow Motion' && card(s, 'motion').gold && card(s, 'motion').state === 'orange' && s.toasts.length === 0);
  await tapBtn(page, 'motion'); await page.waitForTimeout(1500); s = await snap(page);
  line(F, '8 tap Allow Motion', 'asked once inside the tap; Motion green with the check; Camera still green; the all-done toast fires once', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + JSON.stringify(s.toasts), ty(s.calls, 'motion').length === 1 && ['touchend', 'click'].includes(ty(s.calls, 'motion')[0]) && ty(s.calls, 'camera').length === 1 && card(s, 'camera').mark === 'mk-green' && card(s, 'motion').mark === 'mk-green' && s.toasts.length === 1 && /^All set/.test(s.toasts[0]) && golds(s) === 0);
  await page.waitForTimeout(6500); s = await snap(page);
  line(F, '9 the title returns, no second toast', 'title "Secure mode", still one toast, no page errors', s.title + ' ' + s.toasts.length + ' toast(s), errors ' + st.errs.length, s.title === 'Secure mode' && s.toasts.length === 1 && st.errs.length === 0);
  await ctx.close();
}
const hop = () => 'https://kidsmedia.local/secure#setup=1&sc=ready&sct=' + Date.now();
// ---- B: Motion first, by its own button (it is dim but live), then Camera
{
  const { ctx, page, st } = await open({ cam: 'ok', motion: 'granted' }, hop()); const F = 'B motion first';
  await page.waitForTimeout(2500); let s = await snap(page);
  line(F, '1 arrived by the hop', 'nothing asked; Camera gold, Motion dim but live', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.length, s.calls.length === 0 && card(s, 'camera').gold && card(s, 'motion').live);
  await tapBtn(page, 'motion'); await page.waitForTimeout(1500); s = await snap(page);
  line(F, '2 tap Allow Motion first', 'asked once inside the tap; Motion green; Camera not touched and still gold; no toast', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + s.toasts.length, ty(s.calls, 'motion').length === 1 && ['touchend', 'click'].includes(ty(s.calls, 'motion')[0]) && ty(s.calls, 'camera').length === 0 && card(s, 'motion').mark === 'mk-green' && card(s, 'camera').state === 'orange' && card(s, 'camera').gold && s.toasts.length === 0);
  await tapBtn(page, 'camera'); await page.waitForTimeout(1500); s = await snap(page);
  line(F, '3 tap Allow Camera', 'asked once inside the tap; both green; "All set" once', fmt(s, ['camera', 'motion']) + ' calls ' + s.calls.join(',') + ' toasts ' + s.toasts.length, ty(s.calls, 'camera').length === 1 && ty(s.calls, 'motion').length === 1 && card(s, 'camera').mark === 'mk-green' && s.toasts.length === 1 && /^All set/.test(s.toasts[0]));
  await ctx.close();
}
// ---- C: a tap that is not on a button asks nothing and changes nothing (the Back button's corner, an empty area, a card's body)
{
  const { ctx, page } = await open({ cam: 'ok', motion: 'granted' }, hop()); const F = 'C taps elsewhere';
  await page.waitForTimeout(2500); const s0 = await snap(page);
  await page.touchscreen.tap(600, 700); await page.waitForTimeout(400); await page.touchscreen.tap(300, 150); await page.waitForTimeout(400);
  const body = await page.evaluate(() => { const r = document.querySelector('#c-camera .n').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }); await page.touchscreen.tap(body[0], body[1]); await page.waitForTimeout(1500); const s = await snap(page);
  line(F, '1 tap an empty area, the header, a card title', 'no permission call; no card changes', 'calls ' + s.calls.length + '; ' + fmt(s, ['camera', 'motion']), s.calls.length === 0 && s.cards.every((c, i) => c.state === s0.cards[i].state && c.word === s0.cards[i].word));
  await ctx.close();
}
// ---- F: the failure paths, each arriving by the hop
{
  const { ctx, page } = await open({ cam: 'denied', motion: 'granted' }, hop()); const F = 'F1 camera blocked';
  await page.waitForTimeout(2200); await tapBtn(page, 'camera'); await page.waitForTimeout(1500); let s = await snap(page);
  line(F, 'tap Allow Camera, the child says no', 'Camera red "Camera Blocked" with the cross, not gold; one toast naming Settings, Safari, Camera; Motion is the gold card, untouched', fmt(s, ['camera', 'motion']) + ' ' + JSON.stringify(s.toasts), card(s, 'camera').state === 'red' && card(s, 'camera').mark === 'mk-red' && !card(s, 'camera').gold && s.toasts.length === 1 && /Camera is blocked: Settings, Safari, Camera/.test(s.toasts[0]) && card(s, 'motion').gold && ty(s.calls, 'motion').length === 0);
  await tapBtn(page, 'camera'); await page.waitForTimeout(500); const t1 = (await snap(page)).toasts.length; await tapBtn(page, 'motion'); await page.waitForTimeout(1800); s = await snap(page);
  line(F, 'tap the red button, then Motion', 'the red button only repeats the toast (no second camera call); Motion asks inside its tap and goes green; no "All set" with a blocked camera', 'toasts ' + t1 + ' after the red tap; ' + fmt(s, ['motion']) + ' calls ' + s.calls.join(','), t1 === 2 && ty(s.calls, 'camera').length === 1 && card(s, 'motion').mark === 'mk-green' && !s.toasts.some((x) => /^All set/.test(x)));
  await ctx.close();
}
{
  const { ctx, page } = await open({ cam: 'ok', motion: 'denied' }, hop()); const F = 'F2 motion blocked';
  await page.waitForTimeout(2200); await tapBtn(page, 'motion'); await page.waitForTimeout(1800); const s = await snap(page);
  line(F, 'tap Allow Motion, the child says no', 'Motion red "Motion Blocked" with the cross; one toast naming Settings, Safari, Motion & Orientation; Camera untouched and gold', fmt(s, ['camera', 'motion']) + ' ' + JSON.stringify(s.toasts), card(s, 'motion').state === 'red' && card(s, 'motion').mark === 'mk-red' && s.toasts.length === 1 && /Motion is blocked: Settings, Safari, Motion & Orientation/.test(s.toasts[0]) && card(s, 'camera').gold && card(s, 'camera').state === 'orange' && ty(s.calls, 'camera').length === 0);
  await ctx.close();
}
{
  const { ctx, page } = await open({ cam: 'none', motion: 'granted' }, hop()); const F = 'F3 no camera';
  await page.waitForTimeout(2200); const s = await snap(page);
  line(F, 'arrived on a device with no camera', 'Camera red "No Camera" with the cross; one toast "No camera on this device"; no call', fmt(s, ['camera']) + ' ' + JSON.stringify(s.toasts), card(s, 'camera').state === 'red' && card(s, 'camera').word === 'No Camera' && card(s, 'camera').mark === 'mk-red' && s.toasts.length === 1 && /No camera on this device/.test(s.toasts[0]) && s.calls.length === 0);
  await ctx.close();
}
{
  const { ctx, page } = await open({ cam: 'ok', motion: 'norequest' }, hop()); const F = 'F4 no motion sensor';
  await page.waitForTimeout(2200); const s = await snap(page);
  line(F, 'arrived on a device with nothing to ask for motion', 'Motion red "No Motion" with the cross; one toast "No motion sensor on this device"; Camera untouched', fmt(s, ['camera', 'motion']) + ' ' + JSON.stringify(s.toasts), card(s, 'motion').state === 'red' && card(s, 'motion').word === 'No Motion' && card(s, 'motion').mark === 'mk-red' && s.toasts.length === 1 && /No motion sensor on this device/.test(s.toasts[0]) && s.calls.length === 0);
  await ctx.close();
}
await b.close();
writeFileSync(fileURLToPath(new URL('./walk-results.json', import.meta.url)), JSON.stringify(out, null, 1));
console.log(out.filter((x) => !x.ok).length + ' of ' + out.length + ' steps failed');
