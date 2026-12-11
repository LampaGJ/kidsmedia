// @pocTriage: (simplify-redteam, stage 1, responsiveness) measures how fast each control of the web UI answers a touch, in Playwright WebKit with touch emulation, against a local dev server that serves the COMMITTED web/ (git archive of HEAD).
// Per control and run: (a) pointer/touch event -> first visible change of the control (a rAF probe on computed style, event.timeStamp as t0), (b) event -> the control's effect (state in the DOM, and visible progress >= 50 %),
// (c) tap swallowed (no effect inside the window), (d) the longest rAF gap in the second around the tap. quiet(context) on every context. No repo file is touched: variants are served through context.route() edits of the text.
// Usage: node responsiveness.mjs --base http://127.0.0.1:8297 --viewport ipad|iphone --variant base|spd1|wobble|nomash --runs 10 [--controls a,b] [--out results-<variant>-<viewport>.json]
//   experiments (own flags): --exp seq (second tap inside the mash window), --exp wobblecost (style-recalc cost of one --wx/--wy write), --exp layers (backdrop-filter inventory), --exp idle (main-thread blocks while idle)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const BASE = arg('base', 'http://127.0.0.1:8297'), VP = arg('viewport', 'ipad'), VARIANT = arg('variant', 'base'), RUNS = Number(arg('runs', 10)), EXP = arg('exp', 'controls');
const ONLY = arg('controls', '') ? arg('controls', '').split(',') : null;
const HERE = fileURLToPath(new URL('./', import.meta.url));
const OUT = arg('out', HERE + `results-${EXP === 'controls' ? '' : EXP + '-'}${VARIANT}-${VP}.json`);
const V = VP === 'iphone' ? { width: 390, height: 844, dpr: 3 } : { width: 1180, height: 820, dpr: 2 };
const PATH = 'Movies/Abominable/Abominable (1080p HD).mp4';
const med = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1); };
const worst = (a) => (a.length ? +Math.max(...a).toFixed(1) : null);

// ---------------------------------------------------------------------------- in the page
const INIT = `(() => {
  const P = window.__P = { raf: [], lag: [], armed: null, ev: [], disp: [], audio: [], base: {}, entries: [], writes: 0 };
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const col = (str) => { const m = /rgba?\\(([^)]+)\\)/.exec(str || ''); if (!m) return 0; const c = m[1].split(',').map(Number), a = c.length > 3 ? c[3] : 1; return (c[0] + c[1] + c[2]) * a + a * 255; };
  const vec = (el) => { if (!el) return null; const cs = getComputedStyle(el), m = /matrix\\(([^)]+)\\)/.exec(cs.transform), v = m ? m[1].split(',').map(Number) : [1, 0, 0, 1, 0, 0];
    return { v: [v[0], v[3], v[4], v[5], parseFloat(cs.opacity), col(cs.backgroundColor)], s: cs.boxShadow + '|' + cs.filter + '|' + cs.rotate + '|' + cs.translate + '|' + cs.color }; };
  const vis = (e) => !!e && !e.hidden && getComputedStyle(e).visibility !== 'hidden';
  P.effects = {
    sortOpen: { state: () => !!$('.sortseg[data-open="true"]'), val: () => { const its = $$('.sortseg .smitem'); if (!its.length) return 0; const mo = parseFloat(getComputedStyle($('.sortseg .smenu')).opacity); return mo * its.reduce((a, e) => a + parseFloat(getComputedStyle(e).opacity), 0) / its.length; } },
    sortPick: { state: () => ($('#grid .card:not([hidden])') || {}).ariaLabel !== P.base.card, val: () => 0 },
    sortFlip: { state: () => $('.seg-arrow').dataset.dir !== P.base.dir, val: () => 0 },
    searchOpen: { state: () => $('#finder').dataset.open === 'true', val: () => $('#finder').getBoundingClientRect().width },
    tab: { state: () => document.body.dataset.scope !== P.base.scope, val: () => col(getComputedStyle($('#tabs button[data-tab="shows"]')).backgroundColor) + col(getComputedStyle($('#tabs button[data-tab="movies"]')).backgroundColor) },
    nav: { state: () => location.hash !== P.base.hash, val: () => { const h = $$('main.page:not([hidden]) h1')[0]; if (h) return parseFloat(getComputedStyle(h).opacity); return vis($('#home')) && !vis($('main.page:not([hidden])')) ? 1 : 0; } },
    heart: { state: () => $('main.page:not([hidden]) .heart').getAttribute('aria-pressed') !== P.base.pressed, val: () => col(getComputedStyle($('main.page:not([hidden]) .heart path')).fill) },
    recentPlay: { state: () => location.hash.startsWith('#/play/'), val: () => (vis($('#player')) ? 1 : 0) },
    lpMenu: { state: () => !!$('.tmenu.open'), val: () => { const its = $$('.tmenu .tmitem'); if (!its.length) return 0; return its.reduce((a, e) => a + parseFloat(getComputedStyle(e).opacity), 0) / its.length; } },
    bigplay: { state: () => { const v = $('.pstage video'); return !!v && !v.paused; }, val: () => ($('.bigplay') && $('.bigplay').dataset.state === 'playing' ? 1 : 0) },
    seek: { state: () => { const v = $('.pstage video'); return !!v && Math.abs(v.currentTime - P.base.ct) > 1; }, val: () => { const v = $('.pstage video'); return v ? v.currentTime : 0; } },
    wand: { state: () => $('.pwand').getAttribute('aria-pressed') !== P.base.pressed || $('.pwand').dataset.state !== P.base.ds, val: () => 0 },
    fs: { state: () => !!(document.fullscreenElement || document.webkitFullscreenElement) || $('.pfs').getAttribute('aria-pressed') !== P.base.pressed, val: () => 0 },
  };
  const snap = () => { const c = $('#grid .card:not([hidden])'), a = $('.seg-arrow'), hh = $('main.page:not([hidden]) .heart'), w = $('.pwand'), v = $('.pstage video');
    P.base = { card: c && c.ariaLabel, dir: a && a.dataset.dir, scope: document.body.dataset.scope, hash: location.hash, pressed: (hh && hh.getAttribute('aria-pressed')) || (w && w.getAttribute('aria-pressed')) || ($('.pfs') && $('.pfs').getAttribute('aria-pressed')), ds: w && w.dataset.state, ct: v ? v.currentTime : 0, open: $('.sortseg') && $('.sortseg').dataset.open }; };
  // the frame loop: always on, so a frame is drawn every vsync; every frame of an armed trial samples the watched element and the effect
  const loop = (ts) => {
    const now = performance.now(); P.raf.push(ts, now); if (P.raf.length > 24000) P.raf.splice(0, 8000);
    const a = P.armed; if (a && a.t0 !== null) {
      if (ts - a.t0 > a.dur) { a.done = true; P.armed = null; P.last = a; } else {
        const el = $(a.watch), e = P.effects[a.effect];
        let st = false, val = 0; try { st = e.state(); val = e.val(); } catch (x) { st = null; }
        a.series.push({ t: ts, n: now, w: vec(el), st, val });
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  // the main-thread lag sampler: a 10 ms timer; its lateness is how long the thread was busy
  let prev = performance.now(); const lagLoop = () => { const n = performance.now(); P.lag.push(n, n - prev - 10); prev = n; if (P.lag.length > 24000) P.lag.splice(0, 8000); setTimeout(lagLoop, 10); }; setTimeout(lagLoop, 10);
  // the first event of a gesture starts the clock; the capture listener on window runs before every other listener, the bubble one after them: the difference is what the page's handlers cost
  const startT = {};
  for (const t of ['pointerdown', 'touchstart', 'pointerup', 'touchend', 'click', 'mousedown']) {
    addEventListener(t, (e) => {
      const n = performance.now(); startT[t + e.pointerId] = n; const a = P.armed;
      if (a && a.t0 === null && (t === 'pointerdown' || t === 'touchstart')) { a.t0 = e.timeStamp; a.tl = n; snap(); a.w0 = vec($(a.watch)); a.base = P.base; }
      if (a && a.t0 !== null) a.ev.push({ type: t, ts: e.timeStamp, now: n, type2: e.pointerType || '', def: false });
    }, { capture: true, passive: true });
    addEventListener(t, (e) => {
      const n = performance.now(), a = P.armed;
      if (a && a.t0 !== null) { const r = a.ev.filter((x) => x.type === t).pop(); if (r) { r.end = n; r.def = e.defaultPrevented; } }
    }, { capture: false, passive: true });
  }
  // sound: every start() of an AudioBufferSourceNode is logged with its time
  try { const st = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...x) { const a = P.armed; if (a && a.t0 !== null) a.audio.push(performance.now()); P.audioN = (P.audioN || 0) + 1; return st.apply(this, x); }; } catch (e) { }
  try { const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) P.entries.push({ n: e.name, st: +e.startTime.toFixed(1), d: e.duration, pd: e.processingStart ? +(e.processingStart - e.startTime).toFixed(1) : null }); }); po.observe({ type: 'event', durationThreshold: 16, buffered: true }); P.eventTiming = true; } catch (e) { P.eventTiming = false; }
  try { const lo = new PerformanceObserver((l) => { for (const e of l.getEntries()) P.entries.push({ n: 'longtask', st: +e.startTime.toFixed(1), d: e.duration }); }); lo.observe({ type: 'longtask', buffered: true }); P.longtask = true; } catch (e) { P.longtask = false; }
  P.arm = (watch, effect, dur) => { snap(); P.armed = { watch, effect, dur, t0: null, series: [], ev: [], audio: [] }; return true; };
  P.take = () => { const a = P.armed || P.last; P.armed = null; P.last = null; if (!a) return null;
    const rafs = []; for (let i = 0; i < P.raf.length; i += 2) rafs.push(P.raf[i]); const lag = []; for (let i = 0; i < P.lag.length; i += 2) lag.push([P.lag[i], P.lag[i + 1]]);
    return { t0: a.t0, tl: a.tl, w0: a.w0, series: a.series, ev: a.ev, audio: a.audio, rafs: a.t0 === null ? [] : rafs.filter((x) => x > a.t0 - 600 && x < a.t0 + a.dur), lag: a.t0 === null ? [] : lag.filter((x) => x[0] > a.t0 - 600 && x[0] < a.t0 + a.dur), done: !!a.done }; };
  // the 60 Hz tilt sensor: --sensor starts DeviceOrientationEvents with a swaying beta and gamma
  P.sensor = (hz) => { let k = 0; clearInterval(P.sensorT); if (!hz) return; P.sensorT = setInterval(() => { k++; const ev = new Event('deviceorientation'); Object.defineProperty(ev, 'beta', { value: 40 + 18 * Math.sin(k / 23) }); Object.defineProperty(ev, 'gamma', { value: 14 * Math.cos(k / 31) }); Object.defineProperty(ev, 'alpha', { value: 0 }); dispatchEvent(ev); }, 1000 / hz); };
})();`;

// ---------------------------------------------------------------------------- the browser
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: V.width, height: V.height }, deviceScaleFactor: V.dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
await ctx.addInitScript(INIT);
await ctx.addInitScript(`(() => { const md = navigator.mediaDevices; if (!md) return; Object.defineProperty(Object.getPrototypeOf(md), 'getUserMedia', { configurable: true, writable: true, value: async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); let n = 0; const draw = () => { g.fillStyle = '#4a6a8a'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#e8b48a'; g.beginPath(); g.ellipse(320 + 14 * Math.sin(n++ / 12), 215, 82, 100, 0, 0, 7); g.fill(); }; draw(); setInterval(draw, 33); return c.captureStream(30); } }); })();`);
if (VARIANT === 'spd1') await ctx.route(/\/app\.css/, async (route) => { const res = await route.fetch(), t = (await res.text()).replace('--spd: 2;', '--spd: 1;'); await route.fulfill({ response: res, body: t }); });
if (VARIANT === 'nomash') await ctx.route(/\/app\.js/, async (route) => { const res = await route.fetch(), t = (await res.text()).replace('if (!mashDue(lastNav, now)) { e.preventDefault(); e.stopImmediatePropagation(); return; }', ''); await route.fulfill({ response: res, body: t }); });
const page = await ctx.newPage();
const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
const R = { variant: VARIANT, viewport: VP, vp: V, runs: RUNS, exp: EXP, webkit: b.version(), at: new Date().toISOString(), measurements: [], notes: [] };
const rect = (sel, nth = 0) => page.evaluate(([s, n]) => { const es = [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); const e = es[n]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }, [sel, nth]);
const hash = (h) => page.evaluate((x) => { location.hash = x; }, h);
const settle = (ms) => page.waitForTimeout(ms);
const mark = (sel, nth) => page.evaluate(([s, n]) => { for (const e of document.querySelectorAll('[data-rprobe]')) e.removeAttribute('data-rprobe'); const es = [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); if (es[n]) es[n].setAttribute('data-rprobe', ''); return !!es[n]; }, [sel, nth]);
const tapAt = async (sel, nth = 0, frac = [0.5, 0.5]) => { const r = await rect(sel, nth); if (!r) throw new Error('no ' + sel); await page.touchscreen.tap(r.x - r.w / 2 + r.w * frac[0], r.y - r.h / 2 + r.h * frac[1]); };
const pressAt = async (sel, nth = 0, holdMs = 100) => { const r = await rect(sel, nth); if (!r) throw new Error('no ' + sel); await page.mouse.move(r.x, r.y); await page.mouse.down(); await settle(holdMs); await page.mouse.up(); };
const seed = async () => {   // recents for the strip, then reload
  await page.evaluate(async () => {
    const k = Object.keys(localStorage).find((x) => /^km\.v1\.p\..+\.state$/.test(x)); const st = JSON.parse(localStorage[k] || '{}');
    const lib = await (await fetch('/data/library.json')).json(); const now = Math.floor(Date.now() / 1000);
    [['movie', lib.movies[0]], ['movie', lib.movies[1]], ['show', lib.shows[0]], ['show', lib.shows[1]], ['show', lib.shows[2]]].forEach(([kind, r], i) => { st['recent:' + kind + ':' + r.id] = { v: { t: now - i * 60 }, at: Date.now() }; });
    if (window.__wob) st['pref:ui'] = { v: { wobble: 1 }, at: Date.now() };
    localStorage[k] = JSON.stringify(st);
  });
};
await page.goto(BASE + '/'); await settle(2500);
if (VARIANT === 'wobble') await page.evaluate(() => { window.__wob = true; });
await seed(); await page.reload(); await settle(3500);
if (VARIANT === 'wobble') { await page.evaluate(() => __P.sensor(60)); await settle(800); R.wobbleOn = await page.evaluate(() => ({ attr: document.documentElement.hasAttribute('data-wobble'), wx: document.querySelector('#grid').style.getPropertyValue('--wx'), sensorEvents: true })); }
R.env = await page.evaluate(() => ({ eventTiming: __P.eventTiming, longtask: __P.longtask, entryTypes: PerformanceObserver.supportedEntryTypes, cards: document.querySelectorAll('#grid .card').length, strip: document.querySelectorAll('#strip .mini').length, build: (document.querySelector('script[type=module][src]') || {}).src, spd: getComputedStyle(document.documentElement).getPropertyValue('--spd') }));
const home = async () => { await page.keyboard.press('Escape'); await hash('#/'); await settle(900); await page.evaluate(() => window.scrollTo(0, 0)); };
const showControls = async () => { await page.touchscreen.tap(V.width * 0.5, V.height * 0.22); await settle(350); };
const ensurePlayer = async () => { if (!(await page.evaluate(() => location.hash.startsWith('#/play/')))) { await hash('#/play/' + encodeURIComponent(PATH)); await settle(2800); } await showControls(); };

// ---------------------------------------------------------------------------- the controls
// kind: tap = one touchscreen tap (touch events, 5 ms contact); press = a held pointer (100 ms) to see the pressed look; hold = long press. watch = the element whose computed style is probed.
const C = [
  { id: 'sort-button', setup: async () => { await home(); await settle(1300); }, target: '.seg-label', watch: '.seg-label', effect: 'sortOpen', kind: 'tap', dur: 2600, after: async () => { await page.mouse.click(5, V.height - 5); await settle(700); } },
  { id: 'sort-row', setup: async () => { await home(); await tapAt('.seg-label'); await settle(2000); }, target: '.smitem:not(.sel)', watch: '.smitem:not(.sel)', effect: 'sortPick', kind: 'tap', dur: 1800, after: async () => { await settle(500); } },
  { id: 'sort-direction', setup: async () => { await home(); await settle(800); }, target: '.seg-arrow', watch: '.seg-arrow', effect: 'sortFlip', kind: 'tap', dur: 1500 },
  { id: 'search-button', setup: async () => { await home(); await settle(800); }, target: '#searchBtn', watch: '#searchBtn', effect: 'searchOpen', kind: 'tap', dur: 2600, after: async () => { await tapAt('#sx'); await settle(2000); } },
  { id: 'tab-toggle', setup: async () => { await home(); await settle(700); }, target: '#tabs button[data-tab="shows"]', watch: '#tabs button[data-tab="shows"]', effect: 'tab', kind: 'tap', dur: 1800 },
  { id: 'poster-tile', setup: async () => { await home(); await settle(700); }, target: '#grid .card', nth: 3, watch: '[data-rprobe] .poster', mk: true, effect: 'nav', kind: 'tap', dur: 2400, after: async () => { await home(); } },
  { id: 'heart', setup: async () => { await hash('#/show/s-bluey'); await settle(2600); }, target: '.heart', watch: '.heart', effect: 'heart', kind: 'tap', dur: 1800 },
  { id: 'back-button', setup: async () => { await hash('#/show/s-bluey'); await settle(2600); }, target: '.round.back', watch: '.round.back svg', effect: 'nav', kind: 'tap', dur: 2000 },
  { id: 'recents-tile-tap', setup: async () => { await home(); await settle(1500); }, target: '#strip .mini', nth: 1, watch: '[data-rprobe]', mk: true, effect: 'nav', kind: 'tap', dur: 2400, after: async () => { await home(); await settle(800); } },
  { id: 'recents-play-triangle', setup: async () => { await home(); await settle(1500); }, target: '#strip .stplay', watch: '#strip .stplay', effect: 'recentPlay', kind: 'tap', dur: 2000, after: async () => { await home(); await settle(800); } },
  { id: 'recents-long-press', setup: async () => { await home(); await settle(1500); }, target: '#strip .mini', nth: 1, watch: '[data-rprobe]', mk: true, effect: 'lpMenu', kind: 'hold', hold: 800, dur: 2600, after: async () => { await page.keyboard.press('Escape'); await page.mouse.click(V.width / 2, V.height * 0.8); await settle(900); } },
  { id: 'player-bigplay', setup: async () => { await hash('#/play/' + encodeURIComponent(PATH)); await settle(2800); await page.evaluate(() => { const v = document.querySelector('.pstage video'); v.pause(); }); await showControls(); }, target: '.bigplay', watch: '.bigplay', effect: 'bigplay', kind: 'tap', dur: 1800 },
  { id: 'player-seek', setup: async () => { await ensurePlayer(); }, target: '.pscrub', frac: (i) => [i % 2 ? 0.25 : 0.7, 0.5], watch: '.pscrub', effect: 'seek', kind: 'tap', dur: 1800 },
  { id: 'player-wand', setup: async () => { await ensurePlayer(); }, target: '.pwand', watch: '.pwand', effect: 'wand', kind: 'tap', dur: 1800, after: async () => { await settle(1500); await showControls(); await tapAt('.pwand'); await settle(1500); } },
  { id: 'player-fullscreen', setup: async () => { await ensurePlayer(); }, target: '.pfs', watch: '.pfs', effect: 'fs', kind: 'tap', dur: 1800 },
];

const FEED = (s) => s;
function metrics(d, ctl) {
  const out = { swallowed: false };
  if (!d || d.t0 === null) { out.noEvent = true; return out; }
  const w0 = d.w0; const s = d.series; out.n = s.length;
  const dt = (t) => +(t - d.t0).toFixed(1);
  // (a) the first visible change of the control
  const vecDiff = (w) => { if (!w || !w0) return { any: 0, vis: false }; let any = 0, visb = false;
    const dv = w.v.map((x, i) => Math.abs(x - w0.v[i])); any = Math.max(...dv);
    visb = dv[0] >= 0.01 || dv[1] >= 0.01 || dv[2] >= 0.5 || dv[3] >= 0.5 || dv[4] >= 0.04 || dv[5] >= 12 || (w.s !== w0.s);
    return { any: any + (w.s !== w0.s ? 1 : 0), vis: visb }; };
  let tAny = null, tVis = null, peak = 0;
  for (const f of s) { const df = vecDiff(f.w); if (tAny === null && df.any > 1e-4) tAny = f.t; if (tVis === null && df.vis) tVis = f.t; peak = Math.max(peak, df.any); }
  out.pressAny = tAny === null ? null : dt(tAny); out.pressVisible = tVis === null ? null : dt(tVis);
  const pu0 = d.ev.find((e) => e.type === 'pointerup'); const sc = (w) => { if (!w || !w0) return 0; const dv = w.v.map((x, i) => Math.abs(x - w0.v[i])); return dv[0] + dv[1] + dv[4] + dv[2] / 100 + dv[3] / 100 + dv[5] / 765 + (w.s !== w0.s ? 0.2 : 0); };
  const held = s.filter((f) => !pu0 || f.t <= pu0.ts), mx = Math.max(0, ...held.map((f) => sc(f.w))); const f50p = mx > 0.005 ? held.find((f) => sc(f.w) >= mx / 2) : null; out.press50 = f50p ? dt(f50p.t) : null; out.pressPeak = +mx.toFixed(3);
  // (b) the effect: state in the DOM, and 50 % / 95 % of the visible excursion
  const t1 = s.find((f) => f.st === true); out.effectState = t1 ? dt(t1.t) : null;
  const v0 = s.length ? s[0].val : 0, vEnd = s.length ? s[s.length - 1].val : 0, span = vEnd - v0;
  if (t1 && Math.abs(span) > 1e-6) { const f50 = s.find((f) => (f.val - v0) / span >= 0.5), f95 = s.find((f) => (f.val - v0) / span >= 0.95); out.effect50 = f50 ? dt(f50.t) : null; out.effect95 = f95 ? dt(f95.t) : null; }
  out.swallowed = !t1;
  // event chain: pointerdown -> click, and what the handlers cost
  const evs = d.ev, byT = (t) => evs.find((e) => e.type === t);
  const pd = byT('pointerdown'), cl = byT('click'), pu = byT('pointerup');
  out.downToClick = pd && cl ? +(cl.ts - pd.ts).toFixed(1) : null;
  out.clickPrevented = !!(cl && cl.def);
  out.clickAfterEvent = cl ? +(cl.now - d.t0).toFixed(1) : null;
  const cost = (e) => (e && e.end ? +(e.end - e.now).toFixed(2) : null);
  out.handlerCost = { pointerdown: cost(pd), pointerup: cost(pu), click: cost(cl) };
  out.inputDelay = +(d.tl - d.t0).toFixed(1);
  // sound: first source start after the event
  out.sfxStart = d.audio.length ? +(d.audio[0] - d.t0).toFixed(1) : null;
  // (d) the longest rAF gap in the second around the tap (500 ms before .. 500 ms after the event) and the lag sampler
  const win = d.rafs.filter((x) => x >= d.t0 - 500 && x <= d.t0 + 500); let g = 0; for (let i = 1; i < win.length; i++) g = Math.max(g, win[i] - win[i - 1]);
  out.maxFrameGap = +g.toFixed(1); out.frames = win.length;
  const lag = d.lag.filter((x) => x[0] >= d.t0 - 500 && x[0] <= d.t0 + 500).map((x) => x[1]); out.maxLag = lag.length ? +Math.max(...lag).toFixed(1) : null;
  const gaps = []; for (let i = 1; i < d.rafs.length; i++) gaps.push(d.rafs[i] - d.rafs[i - 1]); out.medianFrame = med(gaps);
  return out;
}

async function runControl(ctl, p, runs = RUNS) {
  const rows = [];
  for (let i = 0; i < runs; i++) {
    let m;
    try {
      await ctl.setup(i);
      if (ctl.mk) await mark(ctl.target, ctl.nth || 0);
      await page.evaluate(([w, e, d]) => __P.arm(w, e, d), [ctl.watch, ctl.effect, ctl.dur]);
      await settle(120);
      if (ctl.kind === 'tap') await tapAt(ctl.target, ctl.nth || 0, ctl.frac ? ctl.frac(i) : [0.5, 0.5]);
      else if (ctl.kind === 'press') await pressAt(ctl.target, ctl.nth || 0, 100);
      else if (ctl.kind === 'hold') await pressAt(ctl.target, ctl.nth || 0, ctl.hold);
      await settle(ctl.dur + 150);
      m = metrics(await page.evaluate(() => __P.take()), ctl);
    } catch (e) { m = { error: String(e).slice(0, 160) }; }
    rows.push(m);
    try { if (ctl.after) await ctl.after(); } catch { /* the next setup resets */ }
    p.tick(++p.n, { control: ctl.id });
  }
  return rows;
}
const pick = (rows, k, sub) => rows.map((r) => (sub ? (r[k] || {})[sub] : r[k])).filter((x) => typeof x === 'number');
function summarise(ctl, rows) {
  const rec = (metric, arr) => ({ control: ctl.id, metric, median_ms: med(arr), worst_ms: worst(arr), runs: arr.length });
  const out = [];
  out.push(rec('press: event to first visible change (any change)', pick(rows, 'pressAny')));
  out.push(rec('press: event to visible change (>=1% scale, 0.5 px, 4% opacity or colour)', pick(rows, 'pressVisible')));
  out.push(rec('press: event to 50% of the pressed look (held 100 ms)', pick(rows, 'press50')));
  out.push(rec('effect: event to DOM state change', pick(rows, 'effectState')));
  out.push(rec('effect: event to 50% of the visible change', pick(rows, 'effect50')));
  out.push(rec('effect: event to 95% of the visible change', pick(rows, 'effect95')));
  out.push(rec('pointerdown to click', pick(rows, 'downToClick')));
  out.push(rec('handler cost on pointerdown (all listeners)', pick(rows, 'handlerCost', 'pointerdown')));
  out.push(rec('handler cost on click (all listeners)', pick(rows, 'handlerCost', 'click')));
  out.push(rec('sound: event to AudioBufferSource.start', pick(rows, 'sfxStart')));
  out.push(rec('longest rAF gap in the second around the tap', pick(rows, 'maxFrameGap')));
  out.push(rec('longest 10 ms-timer lateness in the second around the tap', pick(rows, 'maxLag')));
  const sw = rows.filter((r) => r.swallowed).length, errn = rows.filter((r) => r.error).length;
  out.push({ control: ctl.id, metric: 'swallowed (no effect inside the window)', median_ms: null, worst_ms: null, runs: rows.length, swallowed: sw, errors: errn, clickPrevented: rows.filter((r) => r.clickPrevented).length, medianFrame: med(pick(rows, 'medianFrame')) });
  return out;
}

if (EXP === 'controls') {
  const list = C.filter((c) => !ONLY || ONLY.includes(c.id)).filter((c) => !(VP === 'iphone' && ['player-fullscreen'].includes(c.id)));
  const p = progress(`resp-${VARIANT}-${VP}`, { total: list.length * (RUNS + Number(arg('pruns', 5))), everyN: 5, dir: '/tmp/km-resp-work/progress' }); p.n = 0;
  R.raw = {};
  for (const ctl of list) {
    const rows = await runControl(ctl, p); R.raw[ctl.id] = rows; R.measurements.push(...summarise(ctl, rows));
    if (ctl.kind === 'tap' && !['player-wand', 'player-fullscreen', 'player-bigplay'].includes(ctl.id) && arg('press', '1') === '1') {
      const pc = { ...ctl, id: ctl.id + ' [held 100 ms]', kind: 'press' }; const pr = await runControl(pc, p, Number(arg('pruns', 5))); R.raw[pc.id] = pr;
      const sm = summarise(pc, pr).filter((m) => /press:|swallowed/.test(m.metric)); R.measurements.push(...sm);
    }
    writeFileSync(OUT, JSON.stringify(R, null, 1));
  }
  p.done({ out: OUT });
}

if (EXP === 'seq') {   // a second tap inside the mashing window (MASH_MS 350): the first tap opens the sort menu, the second picks a row; and tab -> tab
  const rows = [];
  const intervals = (arg('intervals', '60,150,250,340,380,450,600,900')).split(',').map(Number);
  const p = progress(`resp-seq-${VARIANT}-${VP}`, { total: intervals.length * 2 * RUNS, everyN: 5, dir: '/tmp/km-resp-work/progress' }); p.n = 0;
  for (const dly of intervals) {
    for (const pair of ['sort-label->row', 'tab->tab']) {
      let swallowed = 0, total = 0;
      for (let i = 0; i < RUNS; i++) {
        await home(); await settle(1200);
        const before = await page.evaluate(() => ({ card: document.querySelector('#grid .card:not([hidden])').ariaLabel, scope: document.body.dataset.scope, open: document.querySelector('.sortseg').dataset.open }));
        if (pair === 'sort-label->row') { await tapAt('.seg-label'); await settle(dly); await tapAt('.smitem:not(.sel)'); await settle(1500); }
        else { await tapAt('#tabs button[data-tab="shows"]'); await settle(dly); await tapAt('#tabs button[data-tab="movies"]'); await settle(1200); }
        const after = await page.evaluate(() => ({ card: document.querySelector('#grid .card:not([hidden])').ariaLabel, scope: document.body.dataset.scope, open: document.querySelector('.sortseg').dataset.open }));
        total++;
        const second = pair === 'sort-label->row' ? after.card !== before.card : after.scope === 'movies';
        if (!second) swallowed++;
        p.tick(++p.n, { dly, pair });
      }
      rows.push({ pair, gapMs: dly, runs: total, secondTapSwallowed: swallowed });
    }
  }
  R.seq = rows; writeFileSync(OUT, JSON.stringify(R, null, 1));
}

if (EXP === 'wobblecost') {   // the cost of one wobble frame: write --wx/--wy on #grid and force the style + layout flush, with and without html[data-wobble]
  await home(); await settle(800);
  const res = await page.evaluate(() => {
    const grid = document.querySelector('#grid'), root = document.documentElement, N = 300, out = {};
    const run = (label) => { const ts = []; for (let i = 0; i < N; i++) { const a = performance.now(); grid.style.setProperty('--wx', (Math.sin(i / 7) * 5).toFixed(2)); grid.style.setProperty('--wy', (Math.cos(i / 5) * 5).toFixed(2)); void document.body.offsetHeight; getComputedStyle(grid.firstElementChild.firstElementChild).rotate; ts.push(performance.now() - a); } ts.sort((x, y) => x - y); out[label] = { median: +ts[N >> 1].toFixed(3), p95: +ts[Math.floor(N * 0.95)].toFixed(3), max: +ts[N - 1].toFixed(3) }; };
    out.cards = grid.querySelectorAll('.card').length; out.shown = grid.querySelectorAll('.card:not([hidden])').length; out.elements = grid.querySelectorAll('*').length;
    root.removeAttribute('data-wobble'); run('withoutAttr_customPropWriteOnly');
    root.setAttribute('data-wobble', ''); run('withAttr_rotateTranslateOnEveryPoster');
    root.removeAttribute('data-wobble'); grid.style.removeProperty('--wx'); grid.style.removeProperty('--wy');
    return out;
  });
  R.wobblecost = res; writeFileSync(OUT, JSON.stringify(R, null, 1));
}

if (EXP === 'layers') {   // backdrop-filter and blur inventory per view
  const inv = () => page.evaluate(() => { const out = []; for (const e of document.querySelectorAll('body *')) { const cs = getComputedStyle(e), bf = cs.backdropFilter || cs.webkitBackdropFilter, f = cs.filter; const has = (bf && bf !== 'none') || (f && f !== 'none' && /blur/.test(f)); if (!has) continue; const r = e.getBoundingClientRect(); const shown = r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0; out.push({ el: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + '.' + String(e.className).split(' ').join('.'), bf, f, shown, area: Math.round(r.width * r.height) }); } return out; });
  const view = {};
  await home(); await settle(1200); view.home = await inv();
  await tapAt('.seg-label'); await settle(1800); view.sortOpen = await inv(); await page.mouse.click(5, V.height - 5); await settle(900);
  await tapAt('#searchBtn'); await settle(2200); view.searchOpen = await inv(); await tapAt('#sx'); await settle(2000);
  await hash('#/show/s-bluey'); await settle(2600); view.show = await inv();
  await hash('#/play/' + encodeURIComponent(PATH)); await settle(2800); await showControls(); view.player = await inv();
  R.layers = Object.fromEntries(Object.entries(view).map(([k, v]) => [k, { total: v.length, shown: v.filter((x) => x.shown).length, shownAreaPx: v.filter((x) => x.shown).reduce((a, x) => a + x.area, 0), items: v.filter((x) => x.shown).map((x) => x.el + ' ' + x.area + 'px2 ' + (x.bf !== 'none' ? x.bf : x.f)) }]));
  writeFileSync(OUT, JSON.stringify(R, null, 1));
}

if (EXP === 'idle') {   // main-thread blocks with nothing touched: 6 s on Home, with the sensor on in the wobble variant
  await home(); await settle(1500);
  await page.evaluate(() => __P.arm('body', 'nav', 6000)); await page.evaluate(() => { const a = __P.armed; a.t0 = performance.now(); a.tl = a.t0; });
  await settle(6300);
  const d = await page.evaluate(() => __P.take());
  const gaps = []; for (let i = 1; i < d.rafs.length; i++) gaps.push(d.rafs[i] - d.rafs[i - 1]);
  const lag = d.lag.map((x) => x[1]);
  R.idle = { frames: d.rafs.length, medianFrame: med(gaps), p95Frame: [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)], maxFrame: worst(gaps), framesOver25: gaps.filter((g) => g > 25).length, maxLag: worst(lag), lagOver16: lag.filter((x) => x > 16).length, samples: lag.length };
  writeFileSync(OUT, JSON.stringify(R, null, 1));
}

R.pageErrors = errs; R.complete = true; writeFileSync(OUT, JSON.stringify(R, null, 1) + '\n');
await b.close();
console.log('done ' + OUT);
