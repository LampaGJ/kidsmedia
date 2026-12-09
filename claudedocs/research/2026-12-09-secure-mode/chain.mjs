// @pocTriage: throwaway verification driver for #54 v2 (the four-tile chain on /secure). Drives Playwright WebKit with stubs; no network beyond the local dev server; deterministic.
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
      cols: new Set([...document.querySelectorAll('.card')].map((c) => Math.round(c.getBoundingClientRect().left))).size,
      cardW: Math.round(document.querySelector('.card').getBoundingClientRect().width), pageW: document.documentElement.clientWidth, pageH: document.documentElement.scrollHeight, viewH: innerHeight,
      minText: Math.min(...[...document.querySelectorAll('body *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.offsetParent && getComputedStyle(e).display !== 'none').map((e) => parseFloat(getComputedStyle(e).fontSize))),
      minTarget: Math.min(...[...document.querySelectorAll('.btn, .small, .back')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().height))),
      calls: window.__calls, strip: !document.getElementById('strip').hidden, taps: document.body.dataset.motionTaps || '0', cam: document.body.dataset.camera || '', url: location.href
    }));
        await page.screenshot({ path: OUT + 'chain-' + name + '-' + sz + '.jpg', type: 'jpeg', quality: 60 });
    results.push({ name, sz, errs: errs.length, ...info, polls: pollCount, seen, extra });
    await ctx.close();
  }
}
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const SETUP = '#setup=1&sc=ready';
const tap = async (p) => { await p.touchscreen.tap(6, 6);   // empty page margin: a tap anywhere
  await p.waitForTimeout(500); };
// 1 start: both required cards orange, the lower row locked (a caption, no buttons)
await run('1-start', { secure: false, motion: 'granted' });
await run('1b-shortcut-not-found', { secure: false, storage: SC({ sc: 'missing', added: false }) });
await run('1c-check-shortcut', { secure: false, storage: SC({ sc: 'unknown', added: true }) });
// 2 shortcut done (also through a callback: ?result=pong with a ping pending), then the certificate ladder
await run('2-shortcut-done', { secure: false, storage: SC({ sc: 'ready', step: 'download' }) });
await run('2b-pong-callback', { secure: false, storage: { pendingPing: JSON.stringify({ t: Date.now(), hidden: true }) } }, { path: '?result=pong' });
for (const step of ['install', 'trust']) await run('2c-cert-' + step, { secure: false, storage: SC({ sc: 'ready', step }) });
// 2d in flight: the ping is out; Trust Profile was tapped and the trust test is polling
await run('2d-ping-out', { secure: false, storage: { pendingPing: JSON.stringify({ t: Date.now(), hidden: false }), ...SC({ sc: 'unknown', added: true }) } });
await run('2e-trust-polling', { secure: false, storage: SC({ sc: 'ready', step: 'trust', trusting: true }) });
// 3 both top cards done on http: the page goes to https by itself, with the setup flag
await run('3-hop', { secure: false, storage: SC({ sc: 'ready', step: 'trust' }) }, { trusted: true });
// P a plain https visit (no flag) never asks: zero permission calls even after a tap
await run('P-plain-visit', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, after: async (p) => { await tap(p); } });
// 3c arrival on https: the finished cards show at once, the lower two read Checking... for a moment
await run('3c-arrival-settling', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, wait: 150 });
// 4 arrival with the flag: the camera question while it is pending, then it resolves; motion waits for a tap anywhere
await run('4a-camera-asking', { secure: true, motion: 'granted', camMode: 'slow', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, wait: 1200 });
await run('4b-camera-on-motion-armed', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('4c-motion-tapped-all-green', { secure: true, motion: 'granted', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); await tap(p); await p.waitForTimeout(1300); } });
// 5 camera refused at once: its button appears; the motion strip still arms
await run('5-camera-noprompt-fallback', { secure: true, motion: 'granted', camMode: 'noprompt', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP });
await run('5b-fallback-button-tapped', { secure: true, motion: 'granted', camMode: 'noprompt-once', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await p.waitForTimeout(500); await tap(p); await p.waitForTimeout(400); await p.click('#c-camera .btn'); await p.waitForTimeout(700); } });
// 6 camera denied; motion denied; motion tap missed (the call refused)
await run('6a-camera-denied', { secure: true, motion: 'granted', camMode: 'denied', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, wait: 1900 });
await run('6b-motion-denied', { secure: true, motion: 'denied', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); } });
await run('6c-motion-tap-missed', { secure: true, motion: 'reject', storage: SC({ sc: 'ready' }) }, { trusted: true, path: SETUP, after: async (p) => { await tap(p); } });
// 7 the Pi's answer drives the cards, live and out of order (the page is never reloaded or tapped)
const FLIP = (arr) => arr.map(([at, s]) => ({ at, s }));
await run('7a-pi-shortcut-seen', { secure: false, status: FLIP([[0, {}], [1800, { shortcut: true }]]) }, { wait: 4200, sizes: ['iphone', 'ipad-portrait'] });
await run('7b-pi-profile-first', { secure: false, status: FLIP([[0, {}], [1800, { profile: true }]]), storage: SC({ sc: 'ready' }) }, { wait: 4200, sizes: ['iphone', 'ipad-portrait'] });
await run('7c-pi-trusted-hop', { secure: false, status: FLIP([[0, { shortcut: true }], [1800, { shortcut: true, profile: true, trusted: true }]]) }, { wait: 4200, sizes: ['iphone', 'ipad-portrait'] });
await run('7d-pi-unreachable', { secure: false, statusFail: true }, { wait: 2500 });
await run('7e-pi-waiting', { secure: false, status: FLIP([[0, {}]]) }, { wait: 2500 });
// 8 the poll stops when the page is hidden, resumes when shown, and stops when all four are green
await run('8a-poll-hidden', { secure: false, status: FLIP([[0, {}]]) }, { sizes: ['iphone'], wait: 2500, after: async (p) => {
  const c1 = await p.evaluate(() => +document.body.dataset.polls);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(5000); const c2 = await p.evaluate(() => +document.body.dataset.polls);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(2500); const c3 = await p.evaluate(() => +document.body.dataset.polls);
  return { whileVisible: c1, hiddenFor5s: c2 - c1, afterShown: c3 - c2 }; } });
await run('8b-poll-stops-all-green', { secure: true, motion: 'granted', status: FLIP([[0, { shortcut: true, trusted: true }]]) }, { trusted: true, path: SETUP, sizes: ['iphone'], wait: 1500, after: async (p) => {
  await p.touchscreen.tap(60, 520); await p.waitForTimeout(1500);
  const c1 = await p.evaluate(() => +document.body.dataset.polls); await p.waitForTimeout(5000); const c2 = await p.evaluate(() => +document.body.dataset.polls);
  return { allSet: await p.evaluate(() => document.body.dataset.allset), pollsAtGreen: c1, pollsAfter5s: c2 - c1 }; } });
await b.close();
for (const r of results) console.log(JSON.stringify(r));
