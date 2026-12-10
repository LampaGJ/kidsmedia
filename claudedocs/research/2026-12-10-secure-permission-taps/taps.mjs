// @pocTriage: (#66) /secure: the Camera and Motion buttons on a real device. WebKit with touch taps and stubs: a getUserMedia that never settles, a requestPermission that rejects once; each check is recorded pass or fail; run against 5.35.0 (results-before.jsonl) to show the failure, then against the fix (results.jsonl). Writes only into this folder.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core/');
const { webkit } = require('./index.js');
const URL0 = process.argv[2] || 'http://127.0.0.1:8199/secure';
const OUT = fileURLToPath(new URL('./screenshots/' + (process.env.SUB || ''), import.meta.url)); mkdirSync(OUT, { recursive: true });
const SIZES = { 'iphone': { width: 393, height: 852, deviceScaleFactor: 3 }, 'ipad-portrait': { width: 834, height: 1194, deviceScaleFactor: 2 }, 'ipad-landscape': { width: 1180, height: 820, deviceScaleFactor: 2 }, 'iphone-landscape': { width: 844, height: 390, deviceScaleFactor: 3 } };
const stubs = (o) => `
  (function(){
    const o = ${JSON.stringify(o)};
    try { Object.defineProperty(window, 'isSecureContext', { value: !!o.secure, configurable: true }); } catch(e){}
    window.__calls = []; const ev = () => (window.event && window.event.type) || 'none';
    // motion: requestPermission records the event it is called from; 'reject-once' rejects the first call (a refused gesture) and grants after
    let mcalls = 0;
    window.DeviceMotionEvent = window.DeviceMotionEvent || function(){};
    DeviceMotionEvent.requestPermission = () => { mcalls++; __calls.push('motion:' + ev() + '@' + Date.now()); if (o.motion === 'reject-once' && mcalls === 1) return Promise.reject(new Error('not allowed')); if (o.motion === 'hang') return new Promise(() => {}); return Promise.resolve(o.motion === 'denied' ? 'denied' : 'granted'); };
    const cam = { state: o.cam || 'prompt', onchange: null };
    try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) {}
    const stream = () => ({ getTracks: () => [{ stop: () => __calls.push('stop') }] });
    let gcalls = 0;
    const gum = function () {
      gcalls++; __calls.push('camera:' + ev() + '@' + Date.now());
      const err = (n) => Object.assign(new Error('x'), { name: n });
      if (o.camMode === 'hang') return new Promise(() => {});                                                            // iOS: no prompt, never settles
      if (o.camMode === 'hang-once' && gcalls === 1) return new Promise(() => {});
      if (o.camMode === 'denied') return new Promise((_, rej) => setTimeout(() => { cam.state = 'denied'; if (cam.onchange) cam.onchange(); rej(err('NotAllowedError')); }, 300));
      cam.state = 'granted'; return Promise.resolve(stream());
    };
    try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: gum, configurable: true, writable: true }); } catch (e) {}
    if (o.storage) for (const [k, v] of Object.entries(o.storage)) { try { (k === 'pendingPing' ? sessionStorage : localStorage).setItem(k, v); } catch(e){} }
  })();`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const results = [];
async function run(name, o, { trusted = false, path = '', after, wait = 2400, sizes } = {}) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  for (const [sz, vp] of Object.entries(SIZES)) {
    if (sizes && !sizes.includes(sz)) continue;
    const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor, hasTouch: true, isMobile: true }); await quiet(ctx);
    const page = await ctx.newPage(); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/healthz|Failed to load resource|kidsmedia\.local/.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.route('https://kidsmedia.local/healthz', (r) => trusted ? r.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } }) : r.abort());
    await page.route('https://kidsmedia.local/secure**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>https stub</title>' }));
    let pollCount = 0; const seen = [], t0 = Date.now();
    await page.route('**/state/v1/setup/**', (r) => {   // the Pi's setup service, stubbed: status flips over time (o.status = [{ at: ms, s: { shortcut, profile, trusted } }]); no list: 404 (this box has no such service)
      const u = new URL(r.request().url());
      if (u.pathname.endsWith('/status')) { pollCount++; if (o.statusFail) return r.abort(); if (!o.status) return r.fulfill({ status: 404, body: '' }); const el = Date.now() - t0; let cur = o.status[0]; for (const e of o.status) if (el >= e.at) cur = e; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, shortcut: false, profile: false, trusted: false, ...cur.s }) }); }
      seen.push(u.pathname + u.search); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    });
    await page.addInitScript(stubs(o));
    await page.goto(URL0 + path, { waitUntil: 'load' }); await page.waitForTimeout(wait);
    let extra; if (after) extra = await after(page);
    if (page.url().startsWith('https://kidsmedia.local')) { results.push({ name, sz, navigatedTo: page.url() }); await ctx.close(); continue; }
    const info = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.card')];
      const per = cards.map((c) => {
        const texts = []; const w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const t = n.textContent.trim(); if (t) texts.push((n.parentElement.className || n.parentElement.tagName) + '=' + t); }
        const b = c.querySelector('.btn'), ico = c.querySelector('.ico'), n = c.querySelector('.n'), r = c.getBoundingClientRect(), br = b.getBoundingClientRect(), ir = ico.getBoundingClientRect();
        return { k: c.dataset.k, state: c.dataset.state, label: n.textContent, btn: b.querySelector('.bt').textContent, disabled: b.getAttribute('aria-disabled') === 'true', busy: b.getAttribute('aria-busy') === 'true', spinner: getComputedStyle(b.querySelector('.sp')).display !== 'none', texts, kids: [...c.children].map((e) => e.className || e.tagName), current: c.dataset.current === '1',
          w: Math.round(r.width), h: Math.round(r.height), btnH: Math.round(br.height), btnW: Math.round(br.width), icoW: Math.round(ir.width), labelPx: parseFloat(getComputedStyle(n).fontSize), btnPx: parseFloat(getComputedStyle(b).fontSize), top: Math.round(r.top), bottom: Math.round(r.bottom), btnWraps: br.height > parseFloat(getComputedStyle(b).fontSize) * 1.8 };
      });
      const text = document.body.innerText;
      return {
        per, bad: ['Recheck', 'Already installed', 'Back a step', 'Check again', 'Start over', 'Waiting for', 'Missing', 'Not trusted', 'Locked', 'Finish the top', 'Tap anywhere'].filter((x) => text.includes(x)),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrolls: document.documentElement.scrollHeight > innerHeight + 1, pageH: document.documentElement.scrollHeight, viewH: innerHeight, cardsBottom: Math.round(Math.max(...cards.map((c) => c.getBoundingClientRect().bottom))), cardsTop: Math.round(Math.min(...cards.map((c) => c.getBoundingClientRect().top))),
        h1Px: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), cols: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size,
        minText: Math.min(...[...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.offsetParent).map((e) => parseFloat(getComputedStyle(e).fontSize))),
        minTarget: Math.min(...[...document.querySelectorAll('.btn, .back')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))),
        pending: sessionStorage.getItem('pendingPing'), calls: window.__calls, taps: document.body.dataset.motionTaps || '0'
      };
    });
    await page.screenshot({ path: OUT + name + '-' + sz + '.jpg', type: 'jpeg', quality: 62 });
    results.push({ name, sz, errs: errs.length, ...info, polls: pollCount, extra });
    await ctx.close();
  }
}

const MIN = 60000, NOW = () => Date.now();
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const FRESH = SC({ sc: 'ready', at: NOW() - 1 * MIN });
const info = (p) => p.evaluate(() => { const g = (k) => { const c = document.querySelector('#c-' + k), b = c.querySelector('.btn'); return { state: c.dataset.state, word: b.textContent.trim(), live: b.getAttribute('aria-disabled') !== 'true', current: c.dataset.current === '1' }; }; return { camera: g('camera'), motion: g('motion'), calls: window.__calls.slice(), taps: document.body.dataset.motionTaps || '0' }; });
const centre = async (p, k) => { const r = await p.evaluate((k2) => { const b = document.querySelector('#c-' + k2 + ' .btn').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, k); await p.touchscreen.tap(r[0], r[1]); await p.waitForTimeout(600); };
const n = (calls, pre) => calls.filter((c) => c.startsWith(pre)).length;
const ty = (calls, pre) => calls.filter((c) => c.startsWith(pre)).map((c) => c.split(':')[1].split('@')[0]);
const SETUP = { trusted: true, path: '#setup=1' };
// A: the camera question never answers (iOS without a tap). After 3 s both buttons must be live; a touch tap on Camera asks again inside the tap; a touch tap on Motion asks.
await run('A-camera-never-answers', { secure: true, motion: 'granted', camMode: 'hang', storage: FRESH }, { ...SETUP, wait: 4300, after: async (p) => {
  const o = { at4s: await info(p) }; await centre(p, 'camera'); o.afterCameraTap = await info(p); await centre(p, 'motion'); o.afterMotionTap = await info(p);
  const c = o.afterMotionTap.calls;
  o.checks = { cameraLiveAfter3s: o.at4s.camera.live, motionLiveAfter3s: o.at4s.motion.live, cameraNeedsTapRing: o.at4s.camera.current && o.at4s.camera.state === 'orange', cameraAskedAgainInsideTheTap: n(o.afterCameraTap.calls, 'camera') >= 2 && ty(o.afterCameraTap.calls, 'camera').slice(1).some((t) => t === 'touchend' || t === 'click'), motionAskedByATap: n(c, 'motion') >= 1 && ty(c, 'motion').every((t) => t === 'touchend' || t === 'click') };
  return o; } });
// B: the motion call refuses the first time (a gesture iOS did not accept): the card stays live and the next tap works; the call is made from touchend or click, never pointerup
await run('B-motion-refused-once', { secure: true, motion: 'reject-once', camMode: 'ok', storage: FRESH }, { ...SETUP, wait: 1800, after: async (p) => {
  const o = { start: await info(p) }; await p.touchscreen.tap(6, 6); await p.waitForTimeout(700); o.afterFirstTap = await info(p); await centre(p, 'motion'); await p.waitForTimeout(500); o.afterSecondTap = await info(p);
  const c = o.afterSecondTap.calls;
  o.checks = { firstCallFromTouchendOrClick: ty(c, 'motion').length >= 1 && ty(c, 'motion')[0] !== 'pointerup', neverPointerup: !ty(c, 'motion').includes('pointerup'), liveAfterRefusal: o.afterFirstTap.motion.live, nextTapWorks: o.afterSecondTap.motion.state === 'green' };
  return o; } });
// C: the motion call hangs: a later tap, more than 3 s on, asks again rather than being swallowed
await run('C-motion-never-answers', { secure: true, motion: 'hang', camMode: 'ok', storage: FRESH }, { ...SETUP, wait: 1800, after: async (p) => {
  const o = {}; await p.touchscreen.tap(6, 6); await p.waitForTimeout(600); o.first = n((await info(p)).calls, 'motion'); await centre(p, 'motion'); o.within3s = n((await info(p)).calls, 'motion'); await p.waitForTimeout(3200); await centre(p, 'motion'); o.after3s = n((await info(p)).calls, 'motion');
  o.checks = { oneCallFirst: o.first === 1, noStackWithin3s: o.within3s === 1, reAsksAfter3s: o.after3s >= 2 }; return o; } });
// D: granted, denied and no hardware keep their own cards
await run('D-camera-granted-motion-granted', { secure: true, motion: 'granted', camMode: 'ok', storage: FRESH }, { ...SETUP, wait: 1800, after: async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(900); const o = await info(p); o.checks = { cameraGreen: o.camera.state === 'green', motionGreen: o.motion.state === 'green', cardsDone: !o.camera.live && !o.motion.live }; return o; } });
await run('E-camera-denied', { secure: true, motion: 'granted', camMode: 'denied', storage: FRESH }, { ...SETUP, wait: 2200, after: async (p) => { const o = await info(p); o.checks = { cameraBlocked: o.camera.state === 'red' && o.camera.word === 'Camera Blocked' && !o.camera.live, motionLive: o.motion.live }; return o; } });
await b.close();
import { writeFileSync } from 'node:fs';
writeFileSync(fileURLToPath(new URL('./results' + (process.env.SUB ? '-' + process.env.SUB.replace('/', '') : '') + '.jsonl', import.meta.url)), results.map((r) => JSON.stringify(r)).join('\n') + '\n');
for (const r of results) { const ck = (r.extra && r.extra.checks) || {}; console.log(JSON.stringify({ name: r.name, sz: r.sz, errs: r.errs, failed: Object.keys(ck).filter((k) => !ck[k]), passed: Object.keys(ck).filter((k) => ck[k]) })); }
