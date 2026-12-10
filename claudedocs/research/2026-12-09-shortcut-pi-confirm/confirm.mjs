// @pocTriage: (#64) /secure: the Pi confirms the Shortcut ran after a tap (status at.shortcut changes) and no change means not installed; WebKit with a stubbed status route (s.atSc is at.shortcut): Pi change after the tap, no change, pong only, Pi change only in a new tab, stale history with no tap, baseline null then a value, and a real tap with the page sent away and brought back. Writes only into this folder.
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire('/private/tmp/eng-draft-443/');
const { webkit } = require('playwright-core');
const URL0 = process.argv[2] || 'http://127.0.0.1:8199/secure';
const OUT = fileURLToPath(new URL('./screenshots/' + (process.env.SUB || ''), import.meta.url)); mkdirSync(OUT, { recursive: true });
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
async function run(name, o, { trusted = false, path = '', after, wait = 2400, sizes } = {}) {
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
      if (u.pathname.endsWith('/status')) { pollCount++; if (o.statusFail) return r.abort(); if (!o.status) return r.fulfill({ status: 404, body: '' }); const el = Date.now() - t0; let cur = o.status[0]; for (const e of o.status) if (el >= e.at) cur = e; return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ v: 1, shortcut: false, profile: false, trusted: false, ...cur.s, at: { shortcut: cur.s.atSc ?? null, profile: null, trusted: null } }) }); }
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
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
const NOW = () => Date.now();
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const ST = (shortcut, atSc) => ({ shortcut, profile: false, trusted: false, atSc });
const state = (p) => p.evaluate(() => { const c = document.querySelector('#c-shortcut'); return { state: c.dataset.state, word: c.querySelector('.bt').textContent, busy: c.querySelector('.btn').getAttribute('aria-busy'), sc: (JSON.parse(localStorage.getItem('km.secure.v2') || '{}')).sc, pending: sessionStorage.getItem('pendingPing'), noted: localStorage.getItem('km.secure.pingAt'), polls: document.body.dataset.polls }; });
const hide = (p, h) => p.evaluate((h2) => { Object.defineProperty(document, 'hidden', { value: h2, configurable: true }); Object.defineProperty(document, 'visibilityState', { value: h2 ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, h);
const pend = (o = {}) => ({ pendingPing: JSON.stringify({ t: NOW() - 3000, hidden: true, base: 1000, bs: 1, ...o }) });
await run('1-pi-change-after-tap-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 2000) }], storage: pend() }, { wait: 2500, after: state });
await run('2-no-change-not-installed', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 1000) }], storage: { ...pend(), ...SC({ added: true }) } }, { wait: 6500, after: state });
await run('3-pong-only-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 1000) }], storage: pend() }, { path: '?result=pong', wait: 2500, after: state });
await run('4-pi-change-only-new-tab-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 2000) }], storage: { 'km.secure.pingAt': JSON.stringify({ t: NOW() - 3000, base: 1000, bs: 1 }) } }, { wait: 2500, after: state });
await run('5-stale-history-no-tap-not-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 1700000000000) }] }, { wait: 2500, after: state });
await run('6-baseline-null-then-value-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 5000) }], storage: pend({ base: null }) }, { wait: 2500, after: state });
await run('7-tap-then-the-shortcut-runs-ready', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 1000) }, { at: 3300, s: ST(true, 3000) }] }, { wait: 1800, after: async (p) => { const o = { before: await state(p) }; await p.evaluate(() => document.querySelector('#c-shortcut .btn').click()); await p.waitForTimeout(300); await hide(p, true); await p.waitForTimeout(2400); o.away = await state(p); await hide(p, false); await p.waitForTimeout(1600); o.back = await state(p); return o; } });
await run('8-tap-and-nothing-runs-install-shortcut', { secure: false, motion: 'granted', status: [{ at: 0, s: ST(true, 1000) }] }, { wait: 1800, after: async (p) => { const o = { before: await state(p) }; await p.evaluate(() => document.querySelector('#c-shortcut .btn').click()); await p.waitForTimeout(300); await hide(p, true); await p.waitForTimeout(1500); await hide(p, false); await p.waitForTimeout(2000); o.back2s = await state(p); await p.waitForTimeout(3000); o.back5s = await state(p); return o; } });
await b.close();
import { writeFileSync } from 'node:fs';
writeFileSync(fileURLToPath(new URL('./results.jsonl', import.meta.url)), results.map((r) => JSON.stringify(r)).join('\n') + '\n');
for (const r of results) console.log(JSON.stringify({ name: r.name, sz: r.sz, errs: r.errs, extra: r.extra }));
