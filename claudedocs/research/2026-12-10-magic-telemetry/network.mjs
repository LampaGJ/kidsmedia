// @pocTriage: (#90) logs EVERY request the page makes through the whole magic flow, in Playwright WebKit (cutout's playwright-core), and asserts that each one is to the page's own origin (or blob: / data:).
// Flow: home, open a video, wand on (a canvas stream stands in for the camera), wait 70 s of REAL time so the 60 s MediaPipe logger tick would fire, open the cutout controls, save a preset (the /state presets route is an in-memory stub),
// wand off. quiet() on the context. Also reads every securitypolicyviolation event (web/index.html carries connect-src 'self' blob: data:).
// Modes: fixed (default: the committed build)  |  old-no-csp (CONTROL: the pre-#90 runtime from git, CSP meta stripped: proves this harness sees the Google request)  |  old-with-csp (CONTROL: the pre-#90 runtime under the CSP: proves the backstop blocks it).
// Third-party requests are logged and then aborted in the browser (nothing leaves this Mac), in every mode.
// Usage: node network.mjs [baseUrl] [mode] [oldRef]     (the base serves web/ and a media file: tools/dev-live.sh start serves :8199). Writes results-<mode>.json and requests-<mode>.json beside this file.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8199', MODE = process.argv[3] || 'fixed', OLD_REF = process.argv[4] || 'bdfd70b';
if (!['fixed', 'old-no-csp', 'old-with-csp'].includes(MODE)) throw new Error('mode ' + MODE);
const HERE = fileURLToPath(new URL('./', import.meta.url)), ORIGIN = new URL(BASE).origin;
const PATH = 'Movies/Abominable/Abominable (1080p HD).mp4';
const WAIT_MS = 70000, [w, h] = [1180, 820];
const OLD = MODE.startsWith('old');
const gitShow = (p) => execFileSync('git', ['-C', fileURLToPath(new URL('../../../', import.meta.url)), 'show', `${OLD_REF}:${p}`], { maxBuffer: 64 * 1024 * 1024 });
const STUB = `(() => {
  window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ blocked: e.blockedURI, directive: e.violatedDirective, effective: e.effectiveDirective }));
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
const store = new Map(), stubLog = [];
const stubRoute = async (route) => {
  const req = route.request(), url = new URL(req.url()), video = url.searchParams.get('video'), method = req.method();
  let body = null; if (method === 'PUT') { try { body = JSON.parse(req.postData() || 'null'); } catch { body = null; } if (body && Array.isArray(body.keyframes)) store.set(video, body.keyframes); }
  stubLog.push({ method, video, keyframes: body && body.keyframes ? body.keyframes.map((k) => k.t) : null });
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ video, keyframes: store.get(video) || [] }) });
};

const R = { mode: MODE, base: BASE, flow: {}, checks: {} }, requests = [], byReq = new Map();
const t0 = Date.now();
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
R.webkit = b.version();
const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
await ctx.addInitScript(STUB);
// every request of every page and worker of the context, with its answer
ctx.on('request', (r) => { const e = { n: requests.length, at: Date.now() - t0, method: r.method(), url: r.url(), type: r.resourceType(), status: null, failed: null }; requests.push(e); byReq.set(r, e); });
ctx.on('response', (r) => { const e = byReq.get(r.request()); if (e) e.status = r.status(); });
ctx.on('requestfailed', (r) => { const e = byReq.get(r); if (e) e.failed = String(r.failure() && r.failure().errorText || 'failed'); });
await ctx.route('**/state/v1/magic/presets**', stubRoute);
// nothing leaves this Mac: a request to any other origin is logged by the request event above and then refused here
await ctx.route((u) => /^https?:$/.test(u.protocol) && u.origin !== ORIGIN, (route) => route.abort('blockedbyclient'));
if (OLD) {   // the runtime as it was at OLD_REF, served at the paths the old manifest names (the wasm folder name is unchanged)
  const man = gitShow('web/vendor/magic/MANIFEST.json'), entry = JSON.parse(man.toString()).entryFile, mod = gitShow('web/vendor/magic/' + entry);
  R.oldRuntime = { ref: OLD_REF, entryFile: entry, bytes: mod.length };
  await ctx.route('**/vendor/magic/MANIFEST.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: man }));
  await ctx.route('**/vendor/magic/' + entry, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: mod }));
}
if (MODE === 'old-no-csp') {   // strip the meta tag from the page
  await ctx.route((u) => u.origin === ORIGIN && u.pathname === '/', async (route) => {
    const res = await route.fetch(), html = (await res.text()).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/i, '');
    await route.fulfill({ response: res, body: html });
  });
}
const page = await ctx.newPage();
const consoleMsgs = [], pageErrors = [];
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleMsgs.push(m.type() + ': ' + m.text().slice(0, 240)); });
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 240)));
const rect = (sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, sel);
const tapEl = async (sel) => { const r = await rect(sel); await page.touchscreen.tap(r.x + r.w / 2, r.y + r.h / 2); };
const showControls = async () => { await page.touchscreen.tap(w * 0.5, h * 0.22); await page.waitForTimeout(250); };
const state = () => page.evaluate(() => window.__kmMagic && window.__kmMagic.state);
const waitState = async (want, ms = 60000) => { const t = Date.now(); while (Date.now() - t < ms) { if ((await state()) === want) return Date.now() - t; await page.waitForTimeout(100); } return -1; };
const frames = () => page.evaluate(() => (window.__kmMagic && window.__kmMagic.live && window.__kmMagic.live.stats ? window.__kmMagic.live.stats.frames : null));
const videoNow = () => page.evaluate(() => { const v = document.querySelector('.pstage video'); return v ? { t: +v.currentTime.toFixed(2), paused: v.paused, ready: v.readyState, error: !!v.error } : null; });
const patchLook = () => page.evaluate(() => { const s = document.querySelector('.pcamslot canvas'); __kmMagic.live.settings.slot(s).patch({ frame: { x: 0.08, y: 0.12, width: 0.3, height: 0.4 }, filters: { sepia: 0.8, grayscale: 0, brightness: 1 } }); });
const saveTap = async () => { const sb = await page.evaluate(() => { const bt = document.querySelector('cutout-controls').shadowRoot.querySelector('[data-action="savePreset"]'); bt.scrollIntoView({ block: 'nearest' }); const r = bt.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }); await page.touchscreen.tap(sb.x, sb.y); await page.waitForTimeout(900); };

// ---- home
await page.goto(BASE + '/?norec=2'); await page.waitForTimeout(2500);
R.build = await page.evaluate(() => (document.querySelector('script[type=module][src]') || {}).src || '');
R.flow.requestsAtHome = requests.length;
// ---- open a video, let it play (the quiet wrapper mutes it)
await page.evaluate((x) => { location.hash = '#/play/' + encodeURIComponent(x); }, PATH); await page.waitForTimeout(2500);
await page.evaluate(() => { const v = document.querySelector('.pstage video'); v.muted = true; return v.play().catch(() => 0); });
R.flow.videoAtOpen = await videoNow(); R.flow.requestsAtPlayer = requests.length;
// ---- wand on
await showControls(); await tapEl('.pwand'); R.flow.wandOnMs = await waitState('on'); R.flow.stateAfterOn = await state();
await page.waitForTimeout(1500);
R.flow.camera = await page.evaluate(() => ({ calls: __gum.calls.length, constraints: __gum.calls[0] && __gum.calls[0].constraints }));
R.flow.framesAtStart = await frames(); R.flow.requestsAtOn = requests.length;
// ---- wait 70 s of real time: the logger (60 s) would have fired once, at about 60 s after the runtime was created
const p = progress('magic-telemetry-' + MODE, { total: WAIT_MS / 1000, everyN: 1 }); const w0 = Date.now();
while (Date.now() - w0 < WAIT_MS) { await page.waitForTimeout(5000); p.tick(Math.min(WAIT_MS / 1000, Math.round((Date.now() - w0) / 1000)), { requests: requests.length }); }
R.flow.waitedMs = Date.now() - w0; R.flow.framesAfterWait = await frames(); R.flow.stateAfterWait = await state(); R.flow.videoAfterWait = await videoNow(); R.flow.requestsAfterWait = requests.length;
// ---- the controls, a saved preset (a PUT to the stubbed route), then wand off
await showControls(); await tapEl('.pcutbtn'); await page.waitForTimeout(900); await patchLook(); await page.waitForTimeout(200);
await saveTap(); R.flow.presetPuts = stubLog.filter((r) => r.method === 'PUT').map((r) => r.keyframes); R.flow.presetGets = stubLog.filter((r) => r.method === 'GET').length;
await showControls(); await tapEl('.pwand'); R.flow.wandOffMs = await waitState('off', 20000); R.flow.stateAfterOff = await state();
await page.waitForTimeout(500);
R.flow.tracksEnded = await page.evaluate(() => __gum.tracks.length > 0 && __gum.tracks.every((t) => t.readyState === 'ended'));
R.flow.requestsAtEnd = requests.length;
// ---- the verdicts for the flow (taken BEFORE the probes below)
const origin = (u) => { try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:' ? x.origin : x.protocol; } catch { return 'unparsed'; } };
const own = (u) => { const o = origin(u); return o === ORIGIN || o === 'blob:' || o === 'data:'; };
const counts = (key) => { const m = {}; for (const r of requests) { const k = key(r); m[k] = (m[k] || 0) + 1; } return Object.fromEntries(Object.entries(m).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))); };
R.requests = { total: requests.length, byOrigin: counts((r) => origin(r.url)), byType: counts((r) => r.type), byStatus: counts((r) => String(r.status)), thirdParty: requests.filter((r) => !own(r.url)).map((r) => ({ method: r.method, url: r.url, at: r.at, failed: r.failed })) };
R.checks.everyRequestIsOwnOrigin = R.requests.thirdParty.length === 0;
R.csp = { violations: await page.evaluate(() => window.__csp.slice()) };
R.pageErrors = pageErrors; R.runtimeTelemetryPageErrors = pageErrors.filter((m) => /odml\.pa\.googleapis\.com/.test(m)).length;
R.consoleMsgs = consoleMsgs.filter((m) => !/Failed to load resource|NotSupported|AbortError/i.test(m)); R.consoleMsgsAll = consoleMsgs.length;
R.checks.cspMetaPresent = await page.evaluate(() => { const m = document.querySelector('meta[http-equiv="Content-Security-Policy"]'); return m ? m.content : null; });
R.checks.flowWorked = R.flow.stateAfterOn === 'on' && R.flow.camera.calls >= 1 && R.flow.framesAfterWait > R.flow.framesAtStart && R.flow.presetPuts.length === 1 && R.flow.stateAfterOff === 'off' && R.flow.tracksEnded === true;
// ---- probes (not part of the flow): a third-party fetch must be refused by the policy, blob: and data: must still work
if (MODE !== 'old-no-csp') {
  const before = R.csp.violations.length;
  R.probe = await page.evaluate(async () => {
    const out = {};
    try { await fetch('https://example.invalid/probe', { method: 'POST', body: 'x' }); out.thirdParty = 'sent'; } catch (e) { out.thirdParty = 'refused: ' + String(e).slice(0, 80); }
    try { out.data = (await (await fetch('data:text/plain,hi')).text()); } catch (e) { out.data = 'failed: ' + String(e).slice(0, 80); }
    try { out.blob = (await (await fetch(URL.createObjectURL(new Blob(['hi'])))).text()); } catch (e) { out.blob = 'failed: ' + String(e).slice(0, 80); }
    try { out.same = (await fetch('/healthz')).status; } catch (e) { out.same = 'failed: ' + String(e).slice(0, 80); }
    return out;
  });
  await page.waitForTimeout(300);
  R.probe.violationsAfterProbe = (await page.evaluate(() => window.__csp.slice())).slice(before);
}
R.quiet = await quietStats(page);
R.ms = Date.now() - t0;
p.done({ requests: requests.length, thirdParty: R.requests.thirdParty.length });
await b.close();
writeFileSync(HERE + `results-${MODE}.json`, JSON.stringify(R, null, 1) + '\n');
// the log, one line per distinct method + url (query kept), with how many times it was made and the answers seen
const uniq = new Map(); for (const r of requests) { const k = r.method + ' ' + r.url; const u = uniq.get(k) || { method: r.method, url: r.url, type: r.type, count: 0, statuses: {} }; u.count++; u.statuses[String(r.failed ? 'failed' : r.status)] = (u.statuses[String(r.failed ? 'failed' : r.status)] || 0) + 1; uniq.set(k, u); }
writeFileSync(HERE + `requests-${MODE}.json`, JSON.stringify([...uniq.values()], null, 1) + '\n');
console.log(JSON.stringify({ mode: MODE, total: R.requests.total, byOrigin: R.requests.byOrigin, thirdParty: R.requests.thirdParty, cspViolations: R.csp.violations.length, runtimeTelemetryPageErrors: R.runtimeTelemetryPageErrors, flowWorked: R.checks.flowWorked, probe: R.probe, pageErrors: pageErrors.length, consoleMsgs: R.consoleMsgs.length, s: Math.round(R.ms / 1000) }, null, 1));
