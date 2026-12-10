// @pocTriage: (#83) /secure card balance at four sizes: the title's two gaps (icon to title, title to button; by the layout boxes and by the visible ink), the glyph size, the button height, where the status mark sits inside the button, and a small JPEG per state at iPad landscape and iPhone portrait. Quiet. WebKit via cutout's playwright-core.
// Usage: node balance.mjs <url> <tag>        BEFORE=1 serves `git show HEAD:web/secure.html` instead of the working copy (the 5.49.1 page) so the same numbers exist for before and after.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const URL0 = process.argv[2] || 'http://127.0.0.1:8199/secure', TAG = process.argv[3] || 'after';
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const BEFORE_HTML = process.env.BEFORE ? execFileSync('git', ['-C', REPO, 'show', 'HEAD:web/secure.html'], { encoding: 'utf8' }) : null;
const SIZES = { 'iphone': { width: 393, height: 852, deviceScaleFactor: 2 }, 'ipad-portrait': { width: 834, height: 1194, deviceScaleFactor: 1 }, 'ipad-landscape': { width: 1180, height: 820, deviceScaleFactor: 1 }, 'iphone-landscape': { width: 844, height: 390, deviceScaleFactor: 2 } };
const SHOT = new Set(['iphone', 'ipad-landscape']);
const stubs = (o) => `
  (function(){
    const o = ${JSON.stringify(o)};
    try { Object.defineProperty(window, 'isSecureContext', { value: !!o.secure, configurable: true }); } catch(e){}
    window.__calls = [];
    if (o.motion) { window.DeviceMotionEvent = window.DeviceMotionEvent || function(){}; DeviceMotionEvent.requestPermission = () => { __calls.push('motion@' + Date.now()); return Promise.resolve(o.motion); }; }
    const cam = { state: o.cam || 'prompt', onchange: null };
    try { Object.defineProperty(Object.getPrototypeOf(navigator.permissions), 'query', { value: () => Promise.resolve(cam), configurable: true, writable: true }); } catch (e) {}
    const stream = () => ({ getTracks: () => [{ stop: () => __calls.push('stop') }] });
    try { Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { value: function () { __calls.push('camera@' + Date.now()); cam.state = 'granted'; return Promise.resolve(stream()); }, configurable: true, writable: true }); } catch (e) {}
    if (o.storage) for (const [k, v] of Object.entries(o.storage)) { try { (k === 'pendingPing' ? sessionStorage : localStorage).setItem(k, v); } catch(e){} }
  })();`;
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const results = [];
async function run(name, o, { trusted = false, path = '', after, wait = 2400 } = {}) {
  if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) return;
  for (const [sz, vp] of Object.entries(SIZES)) {
    const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor, hasTouch: true, isMobile: true }); await quiet(ctx);
    const page = await ctx.newPage(); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error' && !/healthz|Failed to load resource|kidsmedia\.local/.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.route('https://kidsmedia.local/healthz', (r) => trusted ? r.fulfill({ status: 200, body: 'ok', headers: { 'access-control-allow-origin': '*' } }) : r.abort());
    await page.route('https://kidsmedia.local/secure**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>https stub</title>' }));
    await page.route('**/state/v1/setup/**', (r) => { const u = new URL(r.request().url()); if (u.pathname.endsWith('/status')) return r.fulfill({ status: 404, body: '' }); return r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }); });
    if (BEFORE_HTML) await page.route(/\/secure(\?|#|$)/, (r) => r.fulfill({ status: 200, contentType: 'text/html', body: BEFORE_HTML }));
    await page.addInitScript(stubs(o));
    await page.goto(URL0 + path, { waitUntil: 'load' }); await page.waitForTimeout(wait);
    if (after) await after(page);
    if (page.url().startsWith('https://kidsmedia.local')) { results.push({ name, sz, navigatedTo: page.url() }); await ctx.close(); continue; }
    const m = await page.evaluate(() => {
      const f1 = (x) => +x.toFixed(1), cards = [...document.querySelectorAll('.card')];
      const per = cards.map((c) => {
        const ico = c.querySelector('.ico'), n = c.querySelector('.n'), btn = c.querySelector('.btn'), gl = c.querySelector('.gl'), bt = btn.querySelector('.bt');
        const ir = ico.getBoundingClientRect(), nr = n.getBoundingClientRect(), br = btn.getBoundingClientRect(), cr = c.getBoundingClientRect(), g = gl.getBoundingClientRect();
        const sv = ico.querySelector('svg'), vb = sv.viewBox.baseVal, scale = ir.width / vb.width, half = 1.5 * scale;        // the svg stroke is 3 units; the box of a group leaves it out
        const visible = [...btn.querySelectorAll('svg')].filter((s) => getComputedStyle(s).display !== 'none'), kids = [...btn.children];
        const mk = visible[0], mr = mk ? mk.getBoundingClientRect() : null, tr = bt.getBoundingClientRect();
        const lines = Math.round(tr.height / parseFloat(getComputedStyle(bt).lineHeight));
        const cs = getComputedStyle(btn);
        return { k: c.dataset.k, state: c.dataset.state, dim: c.dataset.dim === '1', current: c.dataset.current === '1', word: bt.textContent,
          mark: mk ? mk.getAttribute('class').replace('mk ', '') : null, marksShown: visible.length, markBeforeLabel: mk ? kids.indexOf(mk) < kids.indexOf(bt) : null, markPx: mr ? f1(mr.width) : null, markLeftOfLabel: mr ? mr.right <= tr.left + 0.5 : null,
          pairCentreOff: mr ? f1(((mr.left + tr.right) / 2) - (br.left + br.width / 2)) : f1((tr.left + tr.width / 2) - (br.left + br.width / 2)),
          boxGapAbove: f1(nr.top - ir.bottom), boxGapBelow: f1(br.top - nr.bottom), inkGapAbove: f1(nr.top - (g.bottom + half)), inkTopGap: f1(g.top - half - cr.top), inkW: f1(g.width + 2 * half), inkH: f1(g.height + 2 * half),
          icoPx: f1(ir.width), cardH: f1(cr.height), cardW: f1(cr.width), btnH: f1(br.height), btnW: f1(br.width), padL: cs.paddingLeft, padT: cs.paddingTop, btnFont: cs.fontSize, labelLines: lines, btnOverflow: btn.scrollWidth - btn.clientWidth,
          left: f1(br.left - cr.left), right: f1(cr.right - br.right), bottom: f1(cr.bottom - br.bottom), btnR: parseFloat(cs.borderTopLeftRadius), cardR: parseFloat(getComputedStyle(c).borderTopLeftRadius), badge: !!c.querySelector('.badge') };
      });
      return { viewH: innerHeight, pageH: document.documentElement.scrollHeight, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, gold: cards.filter((c) => c.dataset.current === '1').length, states: cards.map((c) => c.dataset.state).join(','), per };
    });
    if (SHOT.has(sz)) await page.screenshot({ path: OUT + TAG + '-' + name + '-' + sz + '.jpg', type: 'jpeg', quality: 45 });
    results.push({ name, sz, errs: errs.length, ...m }); await ctx.close();
  }
}
const tap = async (p) => { await p.touchscreen.tap(6, 6); await p.waitForTimeout(500); };
const MIN = 60000, NOW = () => Date.now();
const SC = (o) => ({ 'km.secure.v2': JSON.stringify(o) });
const FRESH = (extra = {}) => SC({ sc: 'ready', at: NOW() - 1 * MIN, ...extra });
await run('1-nothing', { secure: false, motion: 'granted' });
await run('2-shortcut-working', { secure: false, motion: 'granted', storage: { pendingPing: JSON.stringify({ t: NOW(), hidden: false, base: null, bs: 0 }) } });
await run('3-shortcut-done', { secure: false, motion: 'granted', storage: FRESH() });
await run('4-cert-working', { secure: false, motion: 'granted', storage: FRESH({ step: 'trust', trusting: true }) });
await run('5-camera-next', { secure: true, motion: 'granted', cam: 'prompt', storage: FRESH() }, { trusted: true });
await run('6-camera-blocked', { secure: true, motion: 'granted', cam: 'denied', storage: FRESH() }, { trusted: true });
await run('7-all-done', { secure: true, motion: 'granted', storage: FRESH() }, { trusted: true, path: '#setup=1', after: async (p) => { await tap(p); await p.waitForTimeout(1500); } });
await b.close();
writeFileSync(fileURLToPath(new URL('./results-' + TAG + '.json', import.meta.url)), JSON.stringify(results, null, 1));
for (const r of results) { if (!r.per) { console.log(r.name, r.sz, 'navigated', r.navigatedTo); continue; } console.log(r.name.padEnd(20), r.sz.padEnd(17), 'errs', r.errs, 'gold', r.gold, r.states, '| gaps box', r.per.map((c) => c.boxGapAbove + '/' + c.boxGapBelow).join(' '), '| ink', r.per.map((c) => c.inkGapAbove).join(' '), '| ico', r.per[0].icoPx, 'ink', r.per.map((c) => c.inkH).join('/'), 'btnH', r.per[0].btnH, 'cardH', r.per[0].cardH, 'marks', r.per.map((c) => c.mark || '-').join(',')); }
