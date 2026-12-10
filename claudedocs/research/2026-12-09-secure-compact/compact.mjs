// @pocTriage: (#58, from 2026-12-09-secure-no-tap-text/notap.mjs) /secure compact-card check at the four sizes: the measured gap between each card's last text line and its button, the button baseline per row, no small links, the Shortcut button states. Throwaway verification driver, no data step.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire('/private/tmp/eng-draft-443/');
const { webkit } = require('playwright-core');
const URL0 = process.argv[2] || 'http://127.0.0.1:8199/secure';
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
async function run(name, o, { trusted = false, path = '', after, wait = 700, sizes } = {}) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  for (const [sz, vp] of Object.entries(SIZES)) {
    if (sizes && !sizes.includes(sz)) continue;
    const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor, hasTouch: true, isMobile: true });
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
      const lastTextBottom = (c) => { for (const sel of ['.ins', '.w']) { const e = c.querySelector(sel); if (e && e.textContent.trim()) { const r = document.createRange(); r.selectNodeContents(e); const rs = [...r.getClientRects()]; return Math.max(...rs.map((x) => x.bottom)); } } return null; };
      const per = cards.map((c) => { const b = c.querySelector('.btn'); const vis = !b.hidden && b.offsetParent; const lt = lastTextBottom(c); const bt = vis ? b.getBoundingClientRect().top : null; const cr = c.getBoundingClientRect(); const inner = [...c.children].filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect()); const top = Math.min(...inner.map((x) => x.top)), bot = Math.max(...inner.map((x) => x.bottom)); return { k: c.dataset.k, state: c.dataset.state, word: c.querySelector('.w').textContent, ins: c.querySelector('.ins').textContent.slice(0, 60), btn: vis ? b.textContent : null, disabled: b.getAttribute('aria-disabled') === 'true', gap: vis && lt != null ? Math.round((bt - lt) * 10) / 10 : null, h: Math.round(cr.height * 10) / 10, top: Math.round(cr.top), btnTop: bt == null ? null : Math.round(bt * 10) / 10, slack: Math.round((cr.height - (bot - top)) * 10) / 10 }; });
      const rows = {}; for (const p of per) (rows[p.top] = rows[p.top] || []).push(p);
      const text = document.body.innerText;
      return {
        per, rows: Object.values(rows).map((r) => ({ tops: r.map((x) => x.btnTop), spread: (() => { const t = r.map((x) => x.btnTop).filter((x) => x != null); return t.length ? Math.round((Math.max(...t) - Math.min(...t)) * 10) / 10 : 0; })(), hs: r.map((x) => x.h) })),
        smallLinks: ['Recheck', 'Already installed', 'Back a step', 'Check again', 'Start over'].filter((w) => text.includes(w)), smallEls: document.querySelectorAll('.small, .sec, .foot, #over').length,
        tapAnywhere: /tap anywhere/i.test(text), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, scrolls: document.documentElement.scrollHeight > innerHeight + 1, pageH: document.documentElement.scrollHeight, viewH: innerHeight,
        cardsBottom: Math.round(Math.max(...cards.map((c) => c.getBoundingClientRect().bottom))), cols: new Set(cards.map((c) => Math.round(c.getBoundingClientRect().left))).size,
        minText: Math.min(...[...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.offsetParent).map((e) => parseFloat(getComputedStyle(e).fontSize))),
        minTarget: Math.min(...[...document.querySelectorAll('.btn, .back')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))),
        pending: sessionStorage.getItem('pendingPing'), calls: window.__calls, taps: document.body.dataset.motionTaps || '0'
      };
    });
    await page.screenshot({ path: OUT + name + '-' + sz + '.jpg', type: 'jpeg', quality: 60 });
    results.push({ name, sz, errs: errs.length, ...info, polls: pollCount, extra });
    await ctx.close();
  }
}
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const SETUP = '#setup=1&sc=ready';
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
const PI = [{ at: 0, s: { shortcut: true, profile: false, trusted: false } }];
await run('A-fresh', { secure: false, motion: 'granted' });
await run('B-shortcut-detected', { secure: false, motion: 'granted', storage: SC({ sc: 'ready' }) });
await run('C-cert-downloaded', { secure: false, motion: 'granted', storage: SC({ sc: 'ready', step: 'install' }) });
await run('D-shortcut-tap-pings', { secure: false, motion: 'granted', storage: SC({ sc: 'ready' }) }, { sizes: ['iphone', 'ipad-landscape'], after: async (p) => { await p.evaluate(() => document.querySelector('#c-shortcut .btn').click()); await p.waitForTimeout(400); return { state: await p.evaluate(() => document.querySelector('#c-shortcut').dataset.state + '|' + document.querySelector('#c-shortcut .w').textContent + '|' + document.querySelector('#c-shortcut .btn').textContent) }; } });
await run('E-no-answer-drops', { secure: false, motion: 'granted', status: PI, storage: { pendingPing: JSON.stringify({ t: Date.now(), hidden: true }), ...SC({ sc: 'ready', added: true }) } }, { wait: 2600 });
await run('F-motion-armed', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('G-all-green', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); await p.waitForTimeout(1300); } });
await run('H-camera-fallback', { secure: true, motion: 'granted', camMode: 'noprompt', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('R-reset-flag', { secure: false, motion: 'granted', storage: SC({ sc: 'ready', step: 'trust', added: true }) }, { path: '#reset=1', sizes: ['iphone'] });
await b.close();
for (const r of results) console.log(JSON.stringify(r));
