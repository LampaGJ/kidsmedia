// @pocTriage: WebKit smoke test for the committed Magic runtime (issue #86). Serves web/ from a throwaway local server (gzip like nginx, gzip level 5), opens a blank page in Playwright WebKit
// (cutout's playwright-core, quiet() on the context), then (1) import('/vendor/magic/magic-<hash8>.js') and checks the exports against MANIFEST.json, and (2) with a canvas stream standing in for the
// camera (no camera, no microphone), runs createLiveVideo({ source: 'camera', assets: magicAssets }) until a frame is cut, which proves the wasm, its loader and the model load from the hashed names.
// Prints one JSON object; writes smoke-results.json beside this file. Usage: node smoke.mjs
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const WEB = fileURLToPath(new URL('../../../web/', import.meta.url));
const OUTJSON = fileURLToPath(new URL('./smoke-results.json', import.meta.url));
const manifest = JSON.parse(readFileSync(join(WEB, 'vendor/magic/MANIFEST.json'), 'utf8'));
const MIME = { '.js': 'application/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.tflite': 'application/octet-stream', '.txt': 'text/plain', '.html': 'text/html' };
const GZ = new Set(['.js', '.wasm', '.json', '.txt']);                     // the types nginx gzips (gzip_types), so the wire bytes below are what the Pi would send

const log = [];                                                            // one row per request the server answered
const gzCache = new Map();
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x'); const path = decodeURIComponent(url.pathname);
  if (path === '/') { const b = Buffer.from('<!doctype html><title>magic smoke</title><body>blank</body>'); res.writeHead(200, { 'content-type': 'text/html', 'content-length': b.length }); res.end(b); log.push({ path, status: 200, wire: b.length }); return; }
  const file = normalize(join(WEB, path));
  if (!file.startsWith(WEB) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); log.push({ path, status: 404, wire: 0 }); return; }
  const ext = extname(file), raw = statSync(file).size, gz = GZ.has(ext) && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const head = { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' };
  if (gz) { if (!gzCache.has(file)) gzCache.set(file, gzipSync(readFileSync(file), { level: 5 })); const z = gzCache.get(file); res.writeHead(200, { ...head, 'content-encoding': 'gzip', 'content-length': z.length }); res.end(z); log.push({ path, status: 200, raw, wire: z.length }); return; }
  res.writeHead(200, { ...head, 'content-length': raw }); createReadStream(file).pipe(res); log.push({ path, status: 200, raw, wire: raw });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await browser.newContext({ viewport: { width: 834, height: 1194 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
await quiet(ctx);
const page = await ctx.newPage();
const consoleMsgs = []; page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) consoleMsgs.push(m.type() + ': ' + m.text().slice(0, 300)); });
page.on('pageerror', (e) => consoleMsgs.push('pageerror: ' + String(e).slice(0, 300)));
await page.goto(base + '/');
const results = { webkit: browser.version(), manifestEntry: manifest.entryFile };

// 1. the module alone: import, exports, time, bytes
const mark1 = log.length;
results.module = await page.evaluate(async (file) => {
  const t0 = performance.now();
  const m = await import('/vendor/magic/' + file);
  const ms = performance.now() - t0;
  window.__m = m;
  return { importMs: +ms.toFixed(1), exports: Object.keys(m).sort(), createLiveVideo: typeof m.createLiveVideo, attachControls: typeof m.attachControls, magicAssets: m.magicAssets };
}, manifest.entryFile);
results.module.exportsMatchManifest = JSON.stringify(results.module.exports) === JSON.stringify(manifest.exports);
results.module.fetched = log.slice(mark1).map(({ path, status, raw, wire }) => ({ path, status, raw, wire }));
results.module.wireBytes = results.module.fetched.reduce((n, r) => n + r.wire, 0);

// 2. no camera: a canvas stream stands in for it, so the segmenter loads (wasm loader, wasm, model) and cuts frames
const mark2 = log.length;
results.live = await page.evaluate(async () => {
  const m = window.__m;
  const asked = [];
  const c = document.createElement('canvas'); c.width = 640; c.height = 480; const g = c.getContext('2d');
  let n = 0; const draw = () => { g.fillStyle = '#356'; g.fillRect(0, 0, 640, 480); g.fillStyle = '#eb5'; g.beginPath(); g.arc(320 + 120 * Math.sin(n / 10), 240, 110, 0, 7); g.fill(); n++; requestAnimationFrame(draw); }; draw();
  const stream = c.captureStream(30);
  Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices), 'getUserMedia', { configurable: true, writable: true, value: async (cons) => { asked.push(JSON.stringify(cons)); return stream; } });
  const sink = document.createElement('canvas'); sink.style.cssText = 'width:300px;height:300px'; document.body.append(sink);
  const t0 = performance.now();
  const live = m.createLiveVideo({ source: 'camera', assets: m.magicAssets });
  live.register(sink);
  const mode = await Promise.race([live.whenReady(), new Promise((r) => setTimeout(() => r('timeout'), 45000))]);
  const readyMs = performance.now() - t0;
  const t1 = performance.now(); while (live.stats.frames < 10 && performance.now() - t1 < 15000) await new Promise((r) => setTimeout(r, 100));
  const { frames, lastMs, sumMs, path, error, width, height } = live.stats;
  const out = { mode, readyMs: +readyMs.toFixed(0), frames, lastMs: +lastMs.toFixed(2), avgMs: frames ? +(sumMs / frames).toFixed(2) : null, path, error, width, height, getUserMediaCalls: asked };
  live.dispose?.();
  return out;
});
results.live.fetched = log.slice(mark2).map(({ path, status, raw, wire }) => ({ path, status, raw, wire }));
results.live.wireBytes = results.live.fetched.reduce((n, r) => n + r.wire, 0);
results.totalWireBytes = results.module.wireBytes + results.live.wireBytes;
results.quiet = await quietStats(page);
results.consoleMessages = consoleMsgs.slice(0, 12);
await browser.close(); server.close();
writeFileSync(OUTJSON, JSON.stringify(results, null, 2) + '\n');
console.log(JSON.stringify(results, null, 2));
const ok = results.module.exportsMatchManifest && results.module.createLiveVideo === 'function' && results.live.mode === 'live' && results.live.frames > 0;
console.log(ok ? 'SMOKE OK' : 'SMOKE: module loaded; see results for the live part');
process.exit(results.module.exportsMatchManifest && results.module.createLiveVideo === 'function' ? 0 : 1);
