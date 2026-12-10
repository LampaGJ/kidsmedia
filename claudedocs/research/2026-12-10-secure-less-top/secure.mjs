// @pocTriage: (#79, from 2026-12-09-secure-bare-icons/bare.mjs) /secure layout at the four sizes for nothing done, Shortcut done and all done: the top padding (where the first card row starts), the card height, and the free height under the cards. Quiet. Usage: node secure.mjs <url> <tag> [extra: ONLY=regex]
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
      const r = (e) => { const q = e.getBoundingClientRect(); return { x: +q.left.toFixed(1), y: +q.top.toFixed(1), w: +q.width.toFixed(1), h: +q.height.toFixed(1) }; }, cards = [...document.querySelectorAll('.card')], cs = getComputedStyle(document.body);
      const bottom = Math.max(...cards.map((c) => c.getBoundingClientRect().bottom)), top = Math.min(...cards.map((c) => c.getBoundingClientRect().top));
      return { viewH: innerHeight, pageH: document.documentElement.scrollHeight, scrolls: document.documentElement.scrollHeight > innerHeight + 1, bodyPadTop: cs.paddingTop, cardsTop: +top.toFixed(1), cardsBottom: +bottom.toFixed(1), freeBelowViewport: +(innerHeight - bottom).toFixed(1), freeBelowPage: +(document.documentElement.scrollHeight - bottom).toFixed(1),
        h1: r(document.querySelector('h1')), back: r(document.querySelector('.back')), cardH: cards.map((c) => +c.getBoundingClientRect().height.toFixed(1)), btnH: cards.map((c) => +c.querySelector('.btn').getBoundingClientRect().height.toFixed(1)), btnPx: parseFloat(getComputedStyle(cards[0].querySelector('.btn')).fontSize),
        icoPx: +cards[0].querySelector('.ico').getBoundingClientRect().width.toFixed(1), cols: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size, gold: cards.filter((c) => c.dataset.current === '1').length, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        states: cards.map((c) => c.dataset.state).join(','), gapX: +(cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().right).toFixed(1), gapY: cards.length > 2 && cards[2].getBoundingClientRect().top > cards[0].getBoundingClientRect().bottom ? +(cards[2].getBoundingClientRect().top - cards[0].getBoundingClientRect().bottom).toFixed(1) : null };
    });
    await page.screenshot({ path: OUT + TAG + '-' + name + '-' + sz + '.jpg', type: 'jpeg', quality: 55 });
    results.push({ name, sz, errs: errs.length, ...m }); await ctx.close();
  }
}
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
const MIN = 60000, NOW = () => Date.now();
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
await run('1-nothing', { secure: false, motion: 'granted' }, { wait: 2500 });
await run('2-shortcut', { secure: false, motion: 'granted', storage: SC({ sc: 'ready', at: NOW() - 1 * MIN }) }, { wait: 2500 });
await run('3-all-done', { secure: true, motion: 'granted', storage: SC({ sc: 'ready', at: NOW() - 1 * MIN }) }, { trusted: true, path: '#setup=1', after: async (p) => { await tap(p); await p.waitForTimeout(1500); } });
await b.close();
writeFileSync(fileURLToPath(new URL('./results-' + TAG + '.json', import.meta.url)), JSON.stringify(results, null, 1));
for (const r of results) console.log(r.name.padEnd(12), r.sz.padEnd(17), 'errs', r.errs, r.states, 'padTop', r.bodyPadTop, 'cardsTop', r.cardsTop, 'cardH', r.cardH.join('/'), 'btnH', Math.min(...r.btnH), 'free(view)', r.freeBelowViewport, 'free(page)', r.freeBelowPage, 'scrolls', r.scrolls, 'gold', r.gold, 'cols', r.cols, 'gap', r.gapX, r.gapY, 'back', r.back.y, 'h1', r.h1.y);
