// @pocTriage: (#89) magic mode scenes in the player, in Playwright WebKit (cutout's playwright-core) with a canvas stream standing in for the camera and a stubbed /state/v1/magic/presets route (an in-memory store that logs every request).
// quiet() on the context. The sequence: save at 10 s and at 40 s (the real Save preset button, two different looks), seek to 30 s (the first applies), 50 s (the second), 5 s (none), play through the 40 s mark (timeupdate applies it once),
// reload (both are read back and apply), a keyframe that does not parse is dropped, the Pi out of reach (the save waits and is sent on the next sync tick, the list is read first so the others are not wiped), a full list (the Save shakes, nothing sent).
// One small JPEG: the cutout controls open with a saved scene. Usage: node scenes.mjs [baseUrl] [tag]    (the base serves web/ and a media file: tools/dev-live.sh start serves :8199)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8199', TAG = process.argv[3] || 'final';
const HERE = fileURLToPath(new URL('./', import.meta.url)), OUT = HERE + 'screenshots/'; mkdirSync(OUT, { recursive: true });
const PATH = 'Movies/Abominable/Abominable (1080p HD).mp4', OTHER = 'Movies/Aladdin (1992)/Aladdin (1992) (1080p HD).mp4';
const [w, h, dpr] = [1180, 820, 1];
const STUB = `(() => {
  window.__gum = { calls: [], tracks: [] };
  const md = navigator.mediaDevices; if (!md) return;
  Object.defineProperty(Object.getPrototypeOf(md), 'getUserMedia', { configurable: true, writable: true, value: async (cons) => {
    __gum.calls.push({ constraints: JSON.parse(JSON.stringify(cons)) });
    const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d'); let n = 0;
    const draw = () => { g.fillStyle = '#4a6a8a'; g.fillRect(0, 0, 640, 480); const dx = 14 * Math.sin(n / 12);
      g.fillStyle = '#d83a56'; g.beginPath(); g.ellipse(320 + dx, 470, 190, 150, 0, 0, 7); g.fill();
      g.fillStyle = '#e8b48a'; g.fillRect(292 + dx, 250, 56, 70); g.beginPath(); g.ellipse(320 + dx, 215, 82, 100, 0, 0, 7); g.fill();
      g.fillStyle = '#3b2412'; g.beginPath(); g.ellipse(320 + dx, 150, 88, 52, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#222'; g.beginPath(); g.arc(292 + dx, 210, 8, 0, 7); g.arc(348 + dx, 210, 8, 0, 7); g.fill(); n++; };
    draw(); const tm = setInterval(draw, 33); const stream = c.captureStream(30);
    for (const t of stream.getTracks()) { const stop = t.stop.bind(t); t.stop = () => { clearInterval(tm); stop(); }; __gum.tracks.push(t); }
    return stream;
  } });
})();`;
// the stand-in for the Pi's route: per video path a list; modes: ok, down (the Pi is out of reach), and a log of every request
const store = new Map(), log = []; let mode = 'ok';
const sorted = (l) => l.slice().sort((a, b) => a.t - b.t);
const routeHandler = async (route) => {
  const req = route.request(), url = new URL(req.url()), video = url.searchParams.get('video'), method = req.method();
  let body = null; if (method === 'PUT') { try { body = JSON.parse(req.postData() || 'null'); } catch { body = 'not json'; } }
  log.push({ n: log.length, method, video, mode, keyframes: body && body.keyframes ? body.keyframes.map((k) => k.t) : null });
  if (mode === 'down') return route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"down"}' });
  if (method === 'PUT') {
    const ks = body && body.keyframes; if (!Array.isArray(ks) || ks.length > 64) return route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"shape"}' });
    store.set(video, sorted(ks));
  }
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ video, keyframes: store.get(video) || [] }) });
};
const R = { checks: {} }, errs = [];
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
await ctx.addInitScript(STUB); await ctx.route('**/state/v1/magic/presets**', routeHandler);
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|NotSupported|AbortError|503/i.test(m.text())) errs.push(m.text().slice(0, 200)); });
const telemetry = [];   // the MediaPipe code in the committed runtime posts a usage log to a Google address; the page cannot read the answer (CORS) and WebKit reports it as a page error. Not this build's: counted apart.
page.on('pageerror', (e) => { const m = String(e); if (/odml\.pa\.googleapis\.com/.test(m)) telemetry.push(m.slice(0, 160)); else errs.push('pageerror: ' + m.slice(0, 200)); });
const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);
const tapEl = async (sel) => { const r = await rect(sel); await page.touchscreen.tap(r.x + r.w / 2, r.y + r.h / 2); };
const showControls = async () => { await page.touchscreen.tap(w * 0.5, h * 0.22); await page.waitForTimeout(250); };
const state = () => page.evaluate(() => window.__kmMagic && window.__kmMagic.state);
const waitState = async (want, ms = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await state()) === want) return Date.now() - t0; await page.waitForTimeout(100); } return -1; };
const look = () => page.evaluate(() => { const s = document.querySelector('.pcamslot canvas'), g = __kmMagic.live.settings.slot(s).get(); return { x: +g.frame.x.toFixed(3), y: +g.frame.y.toFixed(3), w: +g.frame.width.toFixed(3), sepia: g.filters.sepia, gray: g.filters.grayscale, bright: g.filters.brightness }; });
const patchLook = (L) => page.evaluate((l) => { const s = document.querySelector('.pcamslot canvas'); __kmMagic.live.settings.slot(s).patch({ frame: { x: l.x, y: l.y, width: l.w, height: l.h }, filters: { sepia: l.sepia, grayscale: l.gray, brightness: l.bright } }); }, L);
const seek = async (t) => { await page.evaluate((x) => new Promise((res) => { const v = document.querySelector('.pstage video'); const done = () => { v.removeEventListener('seeked', done); setTimeout(res, 120); }; v.addEventListener('seeked', done); v.currentTime = x; setTimeout(res, 6000); }), t); await page.waitForTimeout(150); };
const now = () => page.evaluate(() => document.querySelector('.pstage video').currentTime);
const spy = () => page.evaluate(() => { window.__patches = []; const live = __kmMagic.live, so = live.settings.slot.bind(live.settings);
  live.settings.slot = (s) => { const st = so(s); return { get: st.get, subscribe: st.subscribe, patch: (p) => { window.__patches.push(Object.keys(p).join('+')); return st.patch(p); } }; }; });
const patches = () => page.evaluate(() => window.__patches.splice(0));
const same = (a, b2) => JSON.stringify(a) === JSON.stringify(b2);
const LOOK_A = { x: 0.08, y: 0.12, w: 0.3, h: 0.4, sepia: 0.8, gray: 0, bright: 1 }, LOOK_B = { x: 0.6, y: 0.1, w: 0.32, h: 0.45, sepia: 0, gray: 0.9, bright: 1.4 };
const NEITHER = { x: 0.4, y: 0.4, w: 0.2, h: 0.2, sepia: 0.1, gray: 0.1, bright: 1 };
const tagA = { x: 0.08, y: 0.12, w: 0.3, sepia: 0.8, gray: 0, bright: 1 }, tagB = { x: 0.6, y: 0.1, w: 0.32, sepia: 0, gray: 0.9, bright: 1.4 };
const turnOn = async () => { await showControls(); await tapEl('.pwand'); return waitState('on'); };
const openPlayer = async (p) => { await page.evaluate((x) => { location.hash = '#/play/' + encodeURIComponent(x); }, p); await page.waitForTimeout(2500); await page.evaluate(() => document.querySelector('.pstage video').pause()); };
const saveTap = async () => { const sb = await page.evaluate(() => { const bt = document.querySelector('cutout-controls').shadowRoot.querySelector('[data-action="savePreset"]'); bt.scrollIntoView({ block: 'nearest' }); const r = bt.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); await page.touchscreen.tap(sb.x, sb.y); await page.waitForTimeout(700); };
const putsSince = (m) => log.slice(m).filter((r) => r.method === 'PUT');

await page.goto(BASE + '/?norec=2'); await page.waitForTimeout(2500);
await openPlayer(PATH);
// ---- 1. magic on: the list for this video is read (empty), nothing is applied
let mark = log.length; R.onMs = await turnOn(); await page.waitForTimeout(800);
R.checks.getOnTurnOn = log.slice(mark).filter((r) => r.method === 'GET').map((r) => r.video); R.checks.noPutYet = putsSince(0).length;
await spy(); R.checks.lookAtStart = await look();
// ---- 2. save at 10 s (look A) and at 40 s (look B) with the real Save preset button
await showControls(); await tapEl('.pcutbtn'); await page.waitForTimeout(900);
await seek(10); R.checks.t10 = await now(); await patchLook(LOOK_A); await page.waitForTimeout(200); mark = log.length; await saveTap();
const k0 = (store.get(PATH) || [])[0];
R.save1 = { puts: putsSince(mark).map((r) => r.keyframes), stored: (store.get(PATH) || []).map((k) => k.t), label: k0 && k0.preset.label, groups: k0 && Object.keys(k0.preset.values), bytes: k0 && JSON.stringify(k0.preset).length };
await seek(40); R.checks.t40 = await now(); await patchLook(LOOK_B); await page.waitForTimeout(200); mark = log.length; await saveTap();
R.save2 = { puts: putsSince(mark).map((r) => r.keyframes), stored: (store.get(PATH) || []).map((k) => k.t) };
await patchLook({ ...LOOK_B, sepia: 0.3 }); mark = log.length; await saveTap();
R.checks.sameTimeReplaces = { after: store.get(PATH).map((k) => [k.t, k.preset.values.filters.sepia]), size: store.get(PATH).length, puts: putsSince(mark).length };
await patchLook(LOOK_B); await saveTap();   // back to the real look B at the same time: replaces again
R.checks.sameTimeReplacesAgain = { size: store.get(PATH).length, sepia: store.get(PATH)[1].preset.values.filters.sepia };
await patches();
// ---- 3. the seeks: 30 s (A), 50 s (B), 5 s (none: nothing patched, the look stays)
await patchLook(NEITHER); await patches();   // a look that is neither: the seeks must move it
await seek(30); R.seek30 = { look: await look(), patches: await patches() }; R.seek30.isA = same(R.seek30.look, tagA);
await seek(50); R.seek50 = { look: await look(), patches: await patches() }; R.seek50.isB = same(R.seek50.look, tagB);
await patchLook(NEITHER); await patches();
await seek(5); R.seek5 = { look: await look(), patches: await patches() }; R.seek5.stayed = same(R.seek5.look, { x: 0.4, y: 0.4, w: 0.2, sepia: 0.1, gray: 0.1, bright: 1 });   // nothing is applied before the first keyframe: the look set by hand stays
await seek(30); R.seek30b = { look: await look(), patches: await patches() }; R.seek30b.isA = same(R.seek30b.look, tagA);
await seek(30.4); R.checks.sameKeyframeNotAgain = (await patches()).length === 0;
// ---- 4. playing through the 40 s mark applies the second keyframe (timeupdate, and the every-frame callback where there is one)
await seek(38.5); await patches();
await page.evaluate(() => { const v = document.querySelector('.pstage video'); v.muted = true; v.play(); });
const t0 = Date.now(); let got = null; while (Date.now() - t0 < 12000) { const t = await now(); const l = await look(); if (t >= 40.0 && same(l, tagB)) { got = { at: +t.toFixed(2), look: l }; break; } await page.waitForTimeout(100); }
await page.evaluate(() => document.querySelector('.pstage video').pause());
R.play = { reached: got, patchesDuringPlay: await patches(), rVFC: await page.evaluate(() => typeof document.querySelector('.pstage video').requestVideoFrameCallback) };
// ---- the screenshot: the cutout controls open at 30 s with a saved scene
await seek(30); await page.evaluate(() => { const s = document.querySelector('.pcamslot canvas'); __kmMagic.live.settings.slot(s).patch({ cutout: { enabled: false } }); }); await page.waitForTimeout(600);   // the stand-in picture is a drawing the model cuts badly: the cut-out is switched off for the picture, so the scene's place and tone show
await page.screenshot({ path: OUT + TAG + '-controls-with-scene-ipad-landscape.jpg', type: 'jpeg', quality: 40 });
// ---- 5. reload: both come back from the (stubbed) Pi and apply
R.storedBeforeReload = (store.get(PATH) || []).map((k) => k.t);
store.set(PATH, sorted([...store.get(PATH), { t: 20, preset: { foo: { bar: 1 } } }]));   // a keyframe the shape check would pass and the bundle's parser must refuse
mark = log.length; await page.reload(); await page.waitForTimeout(2500); await openPlayer(PATH);
R.onMs2 = await turnOn(); await page.waitForTimeout(900); await spy();
R.reload = { gets: log.slice(mark).filter((r) => r.method === 'GET').map((r) => r.video), listSize: store.get(PATH).length };
await seek(30); R.reload.at30 = await look(); R.reload.at30isA = same(R.reload.at30, tagA);
await seek(50); R.reload.at50 = await look(); R.reload.at50isB = same(R.reload.at50, tagB);
await seek(5); await patches(); await seek(22); const l22 = await look(); R.reload.badDropped = { at22: l22, isA: same(l22, tagA), patches: await patches() };   // 22 s answers with 10 s's look: the broken one at 20 s was dropped, not applied
// ---- 6. the Pi out of reach: a save waits (nothing lost, nothing wiped) and goes on the next sync tick; the list is read before the first PUT
store.set(OTHER, [{ t: 100, preset: { label: 'other device', values: { cutout: { enabled: true }, filters: { sepia: 0.5 } } } }]);   // an earlier save from another device
await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1200);
mode = 'down'; await openPlayer(OTHER); R.onMs3 = await turnOn(); await page.waitForTimeout(600);   // the read fails: the list is unknown
await showControls(); await tapEl('.pcutbtn'); await page.waitForTimeout(800); await seek(20); await patchLook(LOOK_A); mark = log.length; await saveTap();
R.offline = { putsWhileDown: putsSince(mark).filter((r) => r.mode === 'ok').length, requestsWhileDown: log.slice(mark).map((r) => r.method + ':' + r.mode), stored: (store.get(OTHER) || []).map((k) => k.t) };
mode = 'ok'; mark = log.length; await page.evaluate(() => window.dispatchEvent(new Event('online'))); await page.waitForTimeout(2500);   // the sync tick: runSync calls scenesRetry
R.offline.after = log.slice(mark).map((r) => ({ method: r.method, keyframes: r.keyframes })); R.offline.storedAfter = (store.get(OTHER) || []).map((k) => k.t);
R.offline.noMediaError = await page.evaluate(() => !document.querySelector('.pstage video').error);
// ---- 7. a full list: a new time shakes the Save and sends nothing; a replace is allowed
const FULL = OTHER; store.set(FULL, Array.from({ length: 64 }, (_, i) => ({ t: i * 10, preset: { label: 'k' + i, values: { cutout: { enabled: true } } } })));
await showControls(); await tapEl('.pwand'); await page.waitForTimeout(700);   // off, then on again below: the list is read again on every turn on
await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1200);
R.full = {};
await openPlayer(FULL); R.full.playerOpen = await page.evaluate(() => !!document.querySelector('.pstage video'));
await turnOn(); await page.waitForTimeout(700); await showControls(); await tapEl('.pcutbtn'); await page.waitForTimeout(800); await seek(5); await patchLook(LOOK_B); mark = log.length;
const sb2 = await page.evaluate(() => { const bt = document.querySelector('cutout-controls').shadowRoot.querySelector('[data-action="savePreset"]'); bt.scrollIntoView({ block: 'nearest' }); const r = bt.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
await page.touchscreen.tap(sb2.x, sb2.y); await page.waitForTimeout(150);
R.full.shook = await page.evaluate(() => document.querySelector('cutout-controls').shadowRoot.querySelector('[data-action="savePreset"]').classList.contains('nope'));
await page.waitForTimeout(900);
R.full.puts = putsSince(mark).length; R.full.size = store.get(FULL).length;
await seek(10); await patchLook(LOOK_A); mark = log.length; await page.touchscreen.tap(sb2.x, sb2.y); await page.waitForTimeout(700);
R.full.replace = { puts: putsSince(mark).length, size: store.get(FULL).length, keyframes: putsSince(mark).map((r) => r.keyframes && r.keyframes.length) };
// ---- 8. magic off: nothing runs (no requests for scenes, no patches from seeks)
await showControls(); await tapEl('.pwand'); await page.waitForTimeout(600); mark = log.length;
R.off = { state: await state() }; await seek(33); await page.waitForTimeout(500); R.off.requestsAfterSeek = log.slice(mark).length;
R.errors = errs; R.runtimeTelemetryPageErrors = telemetry.length; R.quiet = await quietStats(page); R.requestCount = { GET: log.filter((r) => r.method === 'GET').length, PUT: log.filter((r) => r.method === 'PUT').length };
await ctx.close(); await b.close();
writeFileSync(HERE + 'results-' + TAG + '.json', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R));
