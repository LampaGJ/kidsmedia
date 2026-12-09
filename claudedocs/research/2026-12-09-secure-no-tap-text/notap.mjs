// @pocTriage: (#57, copied from 2026-12-09-secure-landscape/landscape.mjs: every /secure state at the four sizes, asserting that no text says 'tap anywhere' and that the one-shot tap listener still asks for motion exactly once) throwaway verification driver for #54 v2 (the four-tile chain on /secure). Drives Playwright WebKit with stubs; no network beyond the local dev server; deterministic.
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
    const info = await page.evaluate(() => ({
      cards: [...document.querySelectorAll('.card')].map((c) => c.dataset.state + ':' + c.querySelector('.w').textContent + ' [' + c.querySelector('.btn').textContent + (c.querySelector('.btn').getAttribute('aria-disabled') === 'true' ? ' (off)' : '') + ']'),
      ins: [...document.querySelectorAll('.ins')].map((e) => e.textContent.slice(0, 48)),
      current: [...document.querySelectorAll('.card[data-current]')].map((c) => c.dataset.k), spinning: [...document.querySelectorAll('.card[data-state="working"]')].map((c) => c.dataset.k), banner: !document.getElementById('done').hidden,
      doneShown: !document.getElementById('done').hidden,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      clipped: [...document.querySelectorAll('.card, .card *')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.className || e.tagName),
      tapText: (() => { const hits = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.parentElement && !/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName) && /tap anywhere/i.test(n.textContent)) hits.push(n.textContent.trim().slice(0, 60)); } for (const e of document.querySelectorAll('body *')) for (const a of e.attributes) if (/tap anywhere/i.test(a.value)) hits.push(a.name + '=' + a.value.slice(0, 40)); return hits; })(),
      stripEl: !!document.getElementById('strip') || !!document.querySelector('.strip'),
      motionWord: document.querySelector('#c-motion .w').textContent, motionIns: document.querySelector('#c-motion .ins').textContent, motionCurrent: document.querySelector('#c-motion').dataset.current === '1', motionState: document.querySelector('#c-motion').dataset.state,
      innerTextHit: /tap anywhere/i.test(document.body.innerText),
      rowTops: [...new Set([...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().top)))].length,
      cardWs: [...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().width * 10) / 10),
      cardHs: [...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().height)),
      btnBottoms: [...document.querySelectorAll('.card .btn')].filter((b) => !b.hidden).map((b) => Math.round(b.getBoundingClientRect().bottom * 10) / 10),
      iconW: Math.round(document.querySelector('.card svg').getBoundingClientRect().width),
      scrolls: document.documentElement.scrollHeight > innerHeight + 1,
      cols: new Set([...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().left))).size,
      cardW: Math.round(document.querySelector('.card').getBoundingClientRect().width), pageW: document.documentElement.clientWidth, pageH: document.documentElement.scrollHeight, viewH: innerHeight,
      minText: Math.min(...[...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.offsetParent && getComputedStyle(e).display !== 'none').map((e) => parseFloat(getComputedStyle(e).fontSize))),
      minTarget: Math.min(...[...document.querySelectorAll('.btn, .small, .back')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))),
      calls: window.__calls, taps: document.body.dataset.motionTaps || '0', cam: document.body.dataset.camera || '', url: location.href
    }));
        await page.screenshot({ path: OUT + 'chain-' + name + '-' + sz + '.jpg', type: 'jpeg', quality: 60 });
    results.push({ name, sz, errs: errs.length, ...info, polls: pollCount, seen, extra });
    await ctx.close();
  }
}
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const SETUP = '#setup=1&sc=ready';
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
await run('1-start-locked', { secure: false, motion: 'granted' });
await run('2d-ping-out-working', { secure: false, storage: { pendingPing: JSON.stringify({ t: Date.now(), hidden: false }), ...SC({ sc: 'unknown', added: true }) } });
await run('2e-trust-polling-working', { secure: false, storage: SC({ sc: 'ready', step: 'trust', trusting: true }) });
await run('4a-camera-asking-working', { secure: true, motion: 'granted', camMode: 'slow', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, wait: 1200 });
await run('4b-motion-armed', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('5-camera-fallback-motion-armed', { secure: true, motion: 'granted', camMode: 'noprompt', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('6a-camera-denied', { secure: true, motion: 'granted', camMode: 'denied', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, wait: 1900 });
await run('6b-motion-denied', { secure: true, motion: 'denied', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); } });
await run('6c-motion-tap-missed', { secure: true, motion: 'reject', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); } });
await run('4c-all-green', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); await p.waitForTimeout(1300); } });
// the listener: three taps on empty margin, requestPermission is called once and the listener fires once
await run('L-listener-once', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, sizes: ['iphone', 'ipad-landscape'], after: async (p) => { const before = await p.evaluate(() => window.__calls.filter((c) => c.startsWith('motion')).length); await tap(p); await tap(p); await tap(p); return { motionCallsBefore: before, motionCallsAfter: await p.evaluate(() => window.__calls.filter((c) => c.startsWith('motion')).length), taps: await p.evaluate(() => document.body.dataset.motionTaps) }; } });
// a plain visit (no setup flag) arms nothing: a tap asks for nothing
await run('P-plain-visit-no-listener', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, sizes: ['iphone'], after: async (p) => { await tap(p); await tap(p); return { motionCalls: await p.evaluate(() => window.__calls.filter((c) => c.startsWith('motion')).length) }; } });
await b.close();
for (const r of results) console.log(JSON.stringify(r));
