// @pocTriage: (#87) the wand, the camera layer and the cutout controls in the player, in Playwright WebKit (cutout's playwright-core) with a canvas stream standing in for the camera. quiet() on every context.
// Per size (iPad landscape, iPhone portrait): wand off, wand on, cutout controls open (a small JPEG each); the request log (nothing under /vendor/magic/ before the first tap, then what loads);
// the camera request (audio false, video only) and whether a user activation was live when it was made; the two buttons' sizes and places; every stop path (wand off, hidden, pagehide, ended,
// close) checked against the stream's tracks; a refused camera; the Save preset event; the performance fallback fed late stats. Usage: node magic.mjs [baseUrl] [tag]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8399', TAG = process.argv[3] || 'run';
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const SIZES = { 'ipad-landscape': [1180, 820, 1], 'iphone-portrait': [393, 852, 2] };
const PATH = 'Movies/Abominable/Abominable (1080p HD).mp4';
const STUB = `(() => {
  window.__gum = { calls: [], tracks: [] };
  const md = navigator.mediaDevices; if (!md) return;
  Object.defineProperty(Object.getPrototypeOf(md), 'getUserMedia', { configurable: true, writable: true, value: async (cons) => {
    __gum.calls.push({ at: Math.round(performance.now()), constraints: JSON.parse(JSON.stringify(cons)), activation: navigator.userActivation ? navigator.userActivation.isActive : null });
    if (window.__gumRefuse) throw new DOMException('Permission denied', 'NotAllowedError');
    const portrait = innerHeight > innerWidth, c = document.createElement('canvas'); c.width = portrait ? 480 : 640; c.height = portrait ? 640 : 480; const g = c.getContext('2d'); let n = 0;   // a phone held upright hands over an upright picture
    const draw = () => { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#4a6a8a'; g.fillRect(0, 0, c.width, c.height); if (portrait) g.translate(-80, 80); const dx = 14 * Math.sin(n / 12);
      g.fillStyle = '#d83a56'; g.beginPath(); g.ellipse(320 + dx, 470, 190, 150, 0, 0, 7); g.fill();
      g.fillStyle = '#e8b48a'; g.fillRect(292 + dx, 250, 56, 70); g.beginPath(); g.ellipse(320 + dx, 215, 82, 100, 0, 0, 7); g.fill();
      g.fillStyle = '#3b2412'; g.beginPath(); g.ellipse(320 + dx, 150, 88, 52, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#222'; g.beginPath(); g.arc(292 + dx, 210, 8, 0, 7); g.arc(348 + dx, 210, 8, 0, 7); g.fill();
      g.strokeStyle = '#a33'; g.lineWidth = 6; g.beginPath(); g.arc(320 + dx, 238, 30, 0.2, Math.PI - 0.2); g.stroke(); n++; };
    draw(); const tm = setInterval(draw, 33);
    const stream = c.captureStream(30);
    for (const t of stream.getTracks()) { const stop = t.stop.bind(t); t.stop = () => { clearInterval(tm); stop(); }; __gum.tracks.push(t); }
    return stream;
  } });
})();`;
const results = {};
const errs = [];
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const R = { requests: {}, checks: {} };
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
  await ctx.addInitScript(STUB);
  const page = await ctx.newPage();
  const reqs = []; page.on('request', (r) => reqs.push({ i: reqs.length, url: new URL(r.url()).pathname }));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|NotSupported|AbortError/i.test(m.text())) errs.push(name + ': ' + m.text().slice(0, 200)); });
  page.on('pageerror', (e) => errs.push(name + ' pageerror: ' + String(e).slice(0, 200)));
  const shot = (n) => page.screenshot({ path: OUT + TAG + '-' + n + '-' + name + '.jpg', type: 'jpeg', quality: 38 });
  const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; }, sel);
  const tapEl = async (sel) => { const r = await rect(sel); await page.touchscreen.tap(r.x + r.w / 2, r.y + r.h / 2); };
  const showControls = async () => { await page.touchscreen.tap(w * 0.5, h * 0.22); await page.waitForTimeout(250); };
  const state = () => page.evaluate(() => window.__kmMagic && window.__kmMagic.state);
  const waitState = async (want, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await state()) === want) return Date.now() - t0; await page.waitForTimeout(100); } return -1; };
  const released = (since) => page.evaluate((s) => ({ tracks: __gum.tracks.slice(s).map((t) => t.readyState), state: __kmMagic.state, live: __kmMagic.live === null, camHidden: document.querySelector('.pcam') ? document.querySelector('.pcam').hidden : null,
    panelGone: !document.querySelector('cutout-controls'), slotGone: !document.querySelector('.pcamslot'), pressed: document.querySelector('.pwand') ? document.querySelector('.pwand').getAttribute('aria-pressed') : null, cutHidden: document.querySelector('.pcutbtn') ? document.querySelector('.pcutbtn').hidden : null }), since);
  const turnOn = async () => { const since = await page.evaluate(() => __gum.tracks.length); await showControls(); await tapEl('.pwand'); const ms = await waitState('on'); return { since, ms }; };

  await page.goto(BASE + '/?norec=2'); await page.waitForTimeout(2500);
  await page.evaluate((p) => { location.hash = '#/play/' + encodeURIComponent(p); }, PATH); await page.waitForTimeout(2500);
  await showControls();
  // ---- 1. wand off
  R.wandOff = { wand: await rect('.pwand'), cutBtn: await rect('.pcutbtn'), cutHidden: await page.evaluate(() => document.querySelector('.pcutbtn').hidden), pcamHidden: await page.evaluate(() => document.querySelector('.pcam').hidden), pressed: await page.evaluate(() => document.querySelector('.pwand').getAttribute('aria-pressed')) };
  await shot('1-wand-off');
  R.requests.beforeTap = reqs.filter((r) => r.url.startsWith('/vendor/magic/')).map((r) => r.url);
  R.gumBeforeTap = await page.evaluate(() => __gum.calls.length);
  // ---- 2. wand on
  const mark = reqs.length;
  const t0 = Date.now(); let on = await turnOn();
  R.wandOnMs = on.ms; R.requests.afterTap = reqs.slice(mark).filter((r) => r.url.startsWith('/vendor/magic/')).map((r) => r.url);
  R.gum = await page.evaluate(() => ({ calls: __gum.calls, tracks: __gum.tracks.map((t) => t.kind + ':' + t.readyState) }));
  await page.waitForTimeout(1200); await showControls();
  const info = await page.evaluate(() => {
    const live = __kmMagic.live, sink = document.querySelector('.pcamslot canvas'), cam = document.querySelector('.pcam').getBoundingClientRect(), cr = sink.getBoundingClientRect();
    const f = live.settings.slot(sink).get().frame;
    return { mode: 'live', stats: { frames: live.stats.frames, path: live.stats.path, w: live.stats.width, h: live.stats.height, avgMs: +(live.stats.sumMs / Math.max(1, live.stats.frames)).toFixed(2) }, aspect: +live.aspect.toFixed(3),
      cam: { x: cam.left, y: cam.top, w: cam.width, h: cam.height }, canvas: { x: cr.left, y: cr.top, w: cr.width, h: cr.height }, frame: f,
      framePx: { x: +(f.x * cam.width).toFixed(1), y: +(f.y * cam.height).toFixed(1), w: +(f.width * cam.width).toFixed(1), h: +(f.height * cam.height).toFixed(1) } };
  });
  R.live = info; R.wandOn = { wand: await rect('.pwand'), cutBtn: await rect('.pcutbtn'), pressed: await page.evaluate(() => document.querySelector('.pwand').getAttribute('aria-pressed')), cutHidden: await page.evaluate(() => document.querySelector('.pcutbtn').hidden),
    pcamPointer: await page.evaluate(() => getComputedStyle(document.querySelector('.pcam')).pointerEvents), z: await page.evaluate(() => ['.pmedia', '.pcam', '.pctl'].map((s) => getComputedStyle(document.querySelector(s)).zIndex)) };
  R.wandOn.cutLeftOfWand = R.wandOn.cutBtn.x + R.wandOn.cutBtn.w <= R.wandOn.wand.x + 0.5; R.wandOn.gap = +(R.wandOn.wand.x - (R.wandOn.cutBtn.x + R.wandOn.cutBtn.w)).toFixed(1);
  await shot('2-wand-on');
  // the placement itself, with the cut-out off (the camera picture with its background shows where the frame sits): a measurement aid
  await page.evaluate(() => { const s = document.querySelector('.pcamslot canvas'); __kmMagic.live.settings.slot(s).patch({ cutout: { enabled: false } }); }); await page.waitForTimeout(500);
  await shot('2b-placement-uncut');
  await page.evaluate(() => { const s = document.querySelector('.pcamslot canvas'); __kmMagic.live.settings.slot(s).patch({ cutout: { enabled: true } }); });
  // ---- 3. cutout controls open
  await showControls(); await tapEl('.pcutbtn'); await page.waitForTimeout(900);
  R.panel = await page.evaluate(() => {
    const host = document.querySelector('cutout-controls'), root = host && host.shadowRoot, panel = root && root.querySelector('.panel'); if (!panel) return null;
    const r = panel.getBoundingClientRect(), small = [];
    for (const e of root.querySelectorAll('button, .segment, .tab, .range, select, input')) { const q = e.getBoundingClientRect(); if (q.height > 0 && q.height < 63.5) small.push((e.className || e.tagName) + ':' + Math.round(q.height)); }
    const save = root.querySelector('[data-action="savePreset"]');
    return { open: !panel.hidden, placement: panel.dataset.placement, rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, belowTarget: [...new Set(small)].slice(0, 12), save: !!save, saveH: save ? Math.round(save.getBoundingClientRect().height) : null, saveText: save ? save.textContent : null,
      share: +((r.width * r.height) / (innerWidth * innerHeight)).toFixed(3) };
  });
  await shot('3-controls-open');
  // Save preset: a real tap on the panel's button; the window event carries the settings
  await page.evaluate(() => { window.__saved = []; addEventListener('km:magic-save', (e) => window.__saved.push(e.detail)); });
  const sb = await page.evaluate(() => { const b = document.querySelector('cutout-controls').shadowRoot.querySelector('[data-action="savePreset"]'); b.scrollIntoView({ block: 'nearest' }); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.touchscreen.tap(sb.x, sb.y); await page.waitForTimeout(300);
  R.save = await page.evaluate(() => ({ events: __saved.length, keys: __saved[0] ? Object.keys(__saved[0]) : null, presetGroups: __saved[0] ? Object.keys(__saved[0].preset) : null, t: __saved[0] && __saved[0].t, shape: __saved[0] && __saved[0].preset.frame && __saved[0].preset.frame.shape }));
  // ---- performance fallback: the real loop ran (frames flow); then late stats are fed to the same sampler
  R.rate = await page.evaluate(() => {
    const patches = []; const live = __kmMagic.live, o = live.settings.patch.bind(live.settings); live.settings.patch = (p) => { patches.push(JSON.stringify(p)); return o(p); };
    const out = { start: __kmMagic.rate };
    __kmMagic.sample({ frames: 100, sumMs: 500 }, 10000);                    // the baseline look
    __kmMagic.sample({ frames: 120, sumMs: 500 + 20 * 40 }, 12000);          // 20 frames in 2 s, 40 ms each: late
    out.afterOneLate = __kmMagic.rate; __kmMagic.sample({ frames: 140, sumMs: 500 + 40 * 40 }, 14000);   // late again: one step down
    out.afterTwoLate = __kmMagic.rate; out.patches = patches.slice(); live.settings.patch = o; return out;
  });
  // close the panel with a press outside it, then the stop paths
  await page.touchscreen.tap(w * 0.04, h * 0.62); await page.waitForTimeout(500);   // outside the panel at both sizes (a side sheet at the right, or a sheet across the top)
  R.panelAfterOutsideTap = await page.evaluate(() => { const r = document.querySelector('cutout-controls').shadowRoot.querySelector('.panel'); return r ? r.hidden : null; });

  const paths = {};
  // a. wand off
  { const since = on.since; await showControls(); await tapEl('.pwand'); await page.waitForTimeout(500); paths['wand-off'] = await released(since); }
  // b. hidden
  { on = await turnOn(); await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); delete document.hidden; }); await page.waitForTimeout(400); paths.hidden = await released(on.since); }
  // c. pagehide
  { on = await turnOn(); await page.evaluate(() => window.dispatchEvent(new Event('pagehide'))); await page.waitForTimeout(400); paths.pagehide = await released(on.since); }
  // d. the video ends (a real seek to the last second; the event if the seek is refused)
  { on = await turnOn(); const how = await page.evaluate(async () => { const v = document.querySelector('.pstage video'); try { v.currentTime = Math.max(0, v.duration - 1.2); } catch { /* */ } await new Promise((r) => setTimeout(r, 400)); return Number.isFinite(v.duration) ? 'seek' : 'event'; });
    for (let i = 0; i < 40 && (await state()) !== 'off'; i++) await page.waitForTimeout(250);
    if ((await state()) !== 'off') { await page.evaluate(() => document.querySelector('.pstage video').dispatchEvent(new Event('ended'))); await page.waitForTimeout(300); R.endedBy = 'event'; } else R.endedBy = how === 'seek' ? 'real end' : 'event';
    paths.ended = await released(on.since); }
  // e. the player closes
  { on = await turnOn(); await showControls(); await tapEl('.player .round.close'); await page.waitForTimeout(900); paths.close = await released(on.since); R.playerGone = await page.evaluate(() => document.getElementById('player').hidden); }
  R.stopPaths = paths;
  // ---- a refused camera: the wand goes back off, shakes, nothing is held
  await page.evaluate((p) => { location.hash = '#/play/' + encodeURIComponent(p); }, PATH); await page.waitForTimeout(2200);
  await page.evaluate(() => { window.__gumRefuse = true; }); await showControls();
  const since = await page.evaluate(() => __gum.tracks.length), calls0 = await page.evaluate(() => __gum.calls.length);
  await tapEl('.pwand'); let shook = false, pressedMid = null; for (let i = 0; i < 30; i++) { await page.waitForTimeout(60); const q = await page.evaluate(() => ({ nope: document.querySelector('.pwand').classList.contains('nope'), st: __kmMagic.state })); if (i === 0) pressedMid = q.st; if (q.nope) shook = true; }
  await page.waitForTimeout(1500);
  R.refused = { startedAs: pressedMid, shook, ...(await released(since)), gumCalls: (await page.evaluate(() => __gum.calls.length)) - calls0, shakeCss: await page.evaluate(() => getComputedStyle(document.querySelector('.pwand')).animationName) };
  R.quiet = await quietStats(page);
  results[name] = R;
  await ctx.close();
}
await b.close();
results.errors = errs;
writeFileSync(fileURLToPath(new URL('./results-' + TAG + '.json', import.meta.url)), JSON.stringify(results, null, 1));
for (const [n, r] of Object.entries(results)) {
  if (n === 'errors') { console.log('errors', r.length, r.slice(0, 5)); continue; }
  console.log(n, 'beforeTap', r.requests.beforeTap.length, 'afterTap', r.requests.afterTap.join(' | '), '| gum', JSON.stringify(r.gum.calls.map((c) => ({ c: c.constraints, act: c.activation }))), '| onMs', r.wandOnMs);
  console.log('  live', JSON.stringify(r.live.stats), 'aspect', r.live.aspect, 'framePx', JSON.stringify(r.live.framePx), 'cam', JSON.stringify(r.live.cam));
  console.log('  wand', JSON.stringify(r.wandOn.wand), 'cut', JSON.stringify(r.wandOn.cutBtn), 'gap', r.wandOn.gap, 'z', r.wandOn.z, 'pcam pe', r.wandOn.pcamPointer);
  console.log('  panel', JSON.stringify(r.panel), 'save', JSON.stringify(r.save), 'rate', JSON.stringify(r.rate));
  for (const [k, v] of Object.entries(r.stopPaths)) console.log('  stop', k, JSON.stringify(v));
  console.log('  refused', JSON.stringify(r.refused), 'quiet', JSON.stringify(r.quiet));
}
