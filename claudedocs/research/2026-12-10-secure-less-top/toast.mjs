// @pocTriage: (#80, from secure.mjs of #79) the /secure title toast and Back button at four sizes, and the show page's Back box to compare. Original: (#79, from 2026-12-09-secure-bare-icons/bare.mjs) /secure layout at the four sizes for nothing done, Shortcut done and all done: the top padding (where the first card row starts), the card height, and the free height under the cards. Quiet. Usage: node secure.mjs <url> <tag> [extra: ONLY=regex]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const URL0 = process.argv[2] || 'http://127.0.0.1:8199/secure', TAG = process.argv[3] || 'after';
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const SIZES = { 'iphone': { width: 393, height: 852, deviceScaleFactor: 3 }, 'ipad-portrait': { width: 834, height: 1194, deviceScaleFactor: 2 }, 'ipad-landscape': { width: 1180, height: 820, deviceScaleFactor: 2 }, 'iphone-landscape': { width: 844, height: 390, deviceScaleFactor: 3 } };
const stubs = (o) => `
  (function(){
    const o = ${JSON.stringify(o)};
    try { Object.defineProperty(window, 'isSecureContext', { value: !!o.secure, configurable: true }); } catch(e){}
    window.__calls = [];
    if (o.motion) { window.DeviceMotionEvent = window.DeviceMotionEvent || function(){}; DeviceMotionEvent.requestPermission = () => { __calls.push('motion@' + Date.now()); return o.motion === 'reject' ? Promise.reject(Object.assign(new Error('x'), { name: 'NotAllowedError' })) : Promise.resolve(o.motion); }; }
    const cam = { state: o.cam || 'prompt', onchange: null };
    try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) { window.__calls.push('permissions-stub-failed'); }
    const stream = () => ({ getTracks: () => [{ stop: () => __calls.push('stop') }, { stop: () => __calls.push('stop') }] });
    const gum = function () {
      __calls.push('camera@' + Date.now());
      const err = (n) => Object.assign(new Error('x'), { name: n });
      if (o.camMode === 'noprompt-once' && !window.__rej) { window.__rej = 1; return Promise.reject(err('NotAllowedError')); }
      if (o.camMode === 'noprompt') return Promise.reject(err('NotAllowedError'));                                       // refused at once, nothing shown
      if (o.camMode === 'denied') return new Promise((_, rej) => setTimeout(() => { cam.state = 'denied'; if (cam.onchange) cam.onchange(); rej(err('NotAllowedError')); }, 400));   // the child said no
      if (o.camMode === 'slow') return new Promise((res) => setTimeout(() => { cam.state = 'granted'; res(stream()); }, 1500));
      cam.state = 'granted'; return Promise.resolve(stream());
    };
    try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: gum, configurable: true, writable: true }); } catch (e) { window.__calls.push('gum-stub-failed'); }
    if (o.storage) for (const [k, v] of Object.entries(o.storage)) { try { (k === 'pendingPing' ? sessionStorage : localStorage).setItem(k, v); } catch(e){} }
  })();`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const results = [];
async function run(name, o, { trusted = false, path = '', after, wait = 2400 } = {}) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  for (const [sz, vp] of Object.entries(SIZES)) {
    const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
    const page = await ctx.newPage(); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/healthz|Failed to load resource|kidsmedia\.local/.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.route('https://kidsmedia.local/healthz', (r) => trusted ? r.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } }) : r.abort());
    await page.route('https://kidsmedia.local/secure**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>https stub</title>' }));
    await page.route('**/state/v1/setup/**', (r) => { const u = new URL(r.request().url()); if (u.pathname.endsWith('/status')) return r.fulfill({ status: 404, body: '' }); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
    await page.addInitScript(stubs(o));
    await page.goto(URL0 + path, { waitUntil: 'load' }); await page.waitForTimeout(wait);
    if (after) await after(page);
    if (page.url().startsWith('https://kidsmedia.local')) { results.push({ name, sz, navigatedTo: page.url() }); await ctx.close(); continue; }
    const m = await page.evaluate(() => {
      const r = (e) => { const q = e.getBoundingClientRect(); return { x: +q.left.toFixed(1), y: +q.top.toFixed(1), w: +q.width.toFixed(1), h: +q.height.toFixed(1) }; }, cards = [...document.querySelectorAll('.card')], h1 = document.querySelector('h1');
      return { title: h1.textContent, toast: h1.hasAttribute('data-toast'), fontPx: parseFloat(getComputedStyle(h1).fontSize), h1: r(h1), header: r(document.querySelector('header')), back: r(document.querySelector('.back')), cardsTop: +Math.min(...cards.map((c) => c.getBoundingClientRect().top)).toFixed(1),
        cardsBottom: +Math.max(...cards.map((c) => c.getBoundingClientRect().bottom)).toFixed(1), viewH: innerHeight, pageH: document.documentElement.scrollHeight, doneEls: document.querySelectorAll('#done').length, h1s: document.querySelectorAll('h1').length, states: cards.map((c) => c.dataset.state).join(','), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    });
    await page.screenshot({ path: OUT + TAG + '-' + name + '-' + sz + '.jpg', type: 'jpeg', quality: 55 });
    results.push({ name, sz, errs: errs.length, ...m }); await ctx.close();
  }
}
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
const MIN = 60000, NOW = () => Date.now();
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const tapCard = (k) => async (p) => { await p.evaluate((kk) => document.querySelector('#c-' + kk + ' .btn').click(), k); await p.waitForTimeout(500); };
await run('1-normal', { secure: false, motion: 'granted' }, { wait: 2500 });
await run('2-tap-locked', { secure: false, motion: 'granted' }, { wait: 2500, after: tapCard('certificate') });
await run('3-all-done', { secure: true, motion: 'granted', storage: SC({ sc: 'ready', at: NOW() - 1 * MIN }) }, { trusted: true, path: '#setup=1', after: async (p) => { await tap(p); await p.waitForTimeout(1200); } });
await run('4-camera-blocked', { secure: true, motion: 'granted', cam: 'denied', storage: SC({ sc: 'ready', at: NOW() - 1 * MIN }) }, { trusted: true, path: '#setup=1', wait: 2400 });
await run('5-no-motion', { secure: true, cam: 'granted', storage: SC({ sc: 'ready', at: NOW() - 1 * MIN }) }, { trusted: true, path: '#setup=1', wait: 2400 });
// the show page's Back box, for comparison
for (const [sz, vp] of Object.entries(SIZES)) {
  const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage(); await page.goto(URL0.replace(/\/secure$/, '/') + '?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2200);
  await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(2400);
  const back = await page.evaluate(() => { const q = document.querySelector('.round.back').getBoundingClientRect(); return { x: +q.left.toFixed(1), y: +q.top.toFixed(1), w: +q.width.toFixed(1), h: +q.height.toFixed(1) }; });
  results.push({ name: 'show-page', sz, back }); await ctx.close();
}
await b.close();
writeFileSync(fileURLToPath(new URL('./results-' + TAG + '.json', import.meta.url)), JSON.stringify(results, null, 1));
for (const r of results) console.log(r.name.padEnd(17), r.sz.padEnd(17), 'errs', r.errs ?? '', r.toast === undefined ? '' : ('toast=' + r.toast + ' "' + r.title + '" font ' + r.fontPx), 'back', JSON.stringify(r.back), r.h1 ? 'h1 ' + JSON.stringify(r.h1) : '', r.header ? 'headerH ' + r.header.h : '', 'cardsTop', r.cardsTop ?? '', 'pageH/viewH', r.pageH ?? '', r.viewH ?? '', 'done', r.doneEls ?? '', 'h1s', r.h1s ?? '', r.overflowX ?? '');
