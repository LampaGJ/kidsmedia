// @pocTriage: (#112) the leak and tap-latency measurement for the player, in Playwright WebKit with quiet(context) on every context, the box API mocked (page.route), no iOS Simulator. probe.js is injected before the app loads and counts live listeners, intervals, timeouts, animation frames, resize observers and DOM nodes.
// Sections (ONLY=a,b reruns some): home (idle baseline), cycles (open and close the player 20 times: 10 movie, 10 episode, snapshot after each), send (5 send-to-Apple-TV cycles with the Apple TV endpoints mocked), under (work that runs under an open player: animation frames, timers, deviceorientation and devicemotion listeners, with the wobble preference on and synthetic sensor events at 60 Hz), latency (tap to first changed state while a video plays: play/pause, seek bar, Apple TV button, mute, 20 samples each; close from the cycles), tvfirst (the Apple TV popup on its first open in a player, with a slow Pi), playback (what a playing video writes: storage, fetch, DOM changes per second).
// Usage: node measure.mjs <baseUrl> <label>   (run from the repo root: heartbeat goes to reports/.progress/player-tighten-<label>.json; results to results/<label>.json). Magic mode is not cycled: Playwright WebKit cannot fake a camera.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8762', LABEL = process.argv[3] || 'run';
const HERE = fileURLToPath(new URL('./', import.meta.url)); mkdirSync(HERE + 'results/', { recursive: true });
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null, on = (n) => !ONLY || ONLY.includes(n);
const NCYC = +(process.env.NCYC || 20), NSEND = +(process.env.NSEND || 5), NLAT = +(process.env.NLAT || 20), NTV = +(process.env.NTV || 10);
const p = progress('player-tighten-' + LABEL, { total: 2 * NCYC + NSEND + 4 * NLAT + NTV + 6, everyMs: 4000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// page.waitForSelector returns an ElementHandle that keeps its element alive in the page until it is disposed, which would make every closed player look retained: wait with a function instead
const waitSel = (page, sel, { timeout = 15000 } = {}) => page.waitForFunction((s) => !!document.querySelector(s), sel, { timeout });
import { existsSync, readFileSync } from 'node:fs';
const R = { label: LABEL, base: BASE, viewport: '1024x768', webkit: 'playwright webkit-2388', notRun: { magic: 'Playwright WebKit cannot fake a camera: no magic on/off cycles' } };
if (process.env.MERGE && existsSync(HERE + 'results/' + LABEL + '.json')) Object.assign(R, JSON.parse(readFileSync(HERE + 'results/' + LABEL + '.json', 'utf8')));   // MERGE=1 reruns some sections into an existing results file
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const stateKey = 'km.v1.p.guest.state', AT = 1765540000000;
const D = (id, name, model, ready = true) => ({ id, name, model, address: '192.168.68.' + (20 + id.length), ready, reason: ready ? null : 'not_paired' });
const THREE = [D('A1', 'Living Room', 'Apple TV 4K'), D('B22', 'Bedroom', 'Apple TV HD'), D('C333', 'Den', 'Apple TV 4K', false)];
function newMock(getDelay = 0, playDelay = 0) {
  const m = { posts: 0, gets: 0, getDelay, playDelay };
  m.handler = async (route) => {
    const req = route.request(), u = new URL(req.url()), json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname.endsWith('/atv/devices')) { m.gets++; if (m.getDelay) await sleep(m.getDelay); return json({ ok: true, scanning: false, scanned_at: '2026-12-12T10:00:00Z', devices: THREE }); }
    if (u.pathname.endsWith('/atv/play')) { m.posts++; if (m.playDelay) await sleep(m.playDelay); return json({ ok: true, device: 'Living Room' }); }
    return route.continue();
  };
  return m;
}
async function session(fn, { seed = {}, delay = 0, playDelay = 0, realState = false } = {}) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  await ctx.addInitScript({ path: HERE + 'probe.js' });
  if (Object.keys(seed).length) await ctx.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, s); }, [stateKey, JSON.stringify(seed)]);
  const page = await ctx.newPage(), mock = newMock(delay, playDelay);
  if (!realState) await page.route('**/state/v1/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));   // no profile service: the app stays in its local guest namespace
  await page.route('**/state/v1/atv/**', mock.handler);
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  try { return await fn({ page, mock, ctx, errs }); } finally { await ctx.close(); }
}
const snap = async (page, gc = true) => { if (gc) await page.evaluate(() => window.__probe.gc()); return page.evaluate(() => window.__probe.snapshot()); };   // a forced collection first, so detached nodes that nothing holds are gone from the counts
const centre = (page, sel, nth = 0) => page.evaluate(([s, n]) => { const e = document.querySelectorAll(s)[n]; if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, [sel, nth]);
const tap = async (page, sel, nth = 0) => { const c = await centre(page, sel, nth); if (!c) throw new Error('no ' + sel); await page.touchscreen.tap(c[0], c[1]); };
const playing = (page) => page.waitForFunction(() => { const v = document.querySelector('#player video'); return v && !v.paused && v.currentTime > 0.6 && v.readyState >= 3; }, null, { timeout: 20000 });
const hiddenPlayer = (page) => page.waitForFunction(() => document.querySelector('#player').hidden === true, null, { timeout: 8000 });
const reveal = async (page) => { await page.touchscreen.tap(300, 300); await sleep(450); };   // a press on the blank layer shows the controls (they hide 3 s after the last touch)
const openMovie = async (page) => { await page.evaluate(() => { location.hash = '#/movie/m-test-film'; }); await waitSel(page, '#movie .mplay', { timeout: 15000 }); await sleep(500); await tap(page, '#movie .mplay'); await waitSel(page, '#player .pstage video', { timeout: 15000 }); await playing(page); };
const openEpisode = async (page, nth = 0) => { await page.evaluate(() => { location.hash = '#/show/s-test-show'; }); await waitSel(page, '#show .ep .eplink', { timeout: 15000 }); await sleep(900); await tap(page, '#show .ep .eplink', nth); await waitSel(page, '#player .pstage video', { timeout: 15000 }); await playing(page); };
const stats = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, c) => a - c), q = (f) => s[Math.min(s.length - 1, Math.floor(f * s.length))]; return { n: s.length, median: +q(0.5).toFixed(1), p95: +q(0.95).toFixed(1), max: +s[s.length - 1].toFixed(1), min: +s[0].toFixed(1) }; };
const series = (arr) => ({ listenersWindow: arr.map((s) => s.listeners.window), listenersDocument: arr.map((s) => s.listeners.document), listenersElement: arr.map((s) => s.listeners.element), listenersOther: arr.map((s) => s.listeners.other), listenersDetached: arr.map((s) => s.listeners.detached), intervals: arr.map((s) => s.intervals), timeouts: arr.map((s) => s.timeouts), rafs: arr.map((s) => s.rafs), resizeObservers: arr.map((s) => s.resizeObservers), nodes: arr.map((s) => s.nodes), videos: arr.map((s) => s.videos) });
const closeLat = async (page) => {   // arms the recorder, taps the player's close button, returns { toMutation, toFrame, delay } for the player's box becoming hidden
  await page.evaluate(() => window.__lat.arm({ watch: 'body', tests: { closed: "document.querySelector('#player').hidden === true" }, timeout: 3000 }));
  await tap(page, '#player .close'); await page.waitForFunction(() => window.__lat.done, null, { timeout: 5000 });
  const r = await page.evaluate(() => window.__lat.res); return r.tM.closed == null ? null : { toMutation: r.tM.closed - r.t0, toFrame: r.tF.closed - r.t0, delay: r.delay };
};

// ================================================================ home: the idle baseline
if (on('home')) {
  await session(async ({ page, errs }) => {
    await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(3000);
    R.home = await snap(page); R.home.errors = errs; beat('home');
  });
}

// ================================================================ cycles: open and close the player 20 times
if (on('cycles')) {
  await session(async ({ page, errs }) => {
    await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(2500);
    const out = { movie: [], episode: [], closeLatency: [], base: await snap(page) };
    for (const kind of ['movie', 'episode']) {
      for (let i = 0; i < NCYC / 2; i++) {
        if (kind === 'movie') await openMovie(page); else await openEpisode(page, i % 3);
        await sleep(900); await reveal(page);
        const lat = await closeLat(page); if (lat) out.closeLatency.push(lat.toMutation);
        await hiddenPlayer(page); await sleep(1200);
        out[kind].push(await snap(page)); beat('cycle ' + kind + ' ' + i);
      }
    }
    const all = [...out.movie, ...out.episode], first = all[0], last = all[all.length - 1];
    out.series = series(all); out.closeLatencyMs = stats(out.closeLatency);
    out.delta = { firstToLast: Object.fromEntries(['window', 'document', 'element', 'other', 'detached'].map((k) => [k, last.listeners[k] - first.listeners[k]]).concat([['intervals', last.intervals - first.intervals], ['timeouts', last.timeouts - first.timeouts], ['rafs', last.rafs - first.rafs], ['resizeObservers', last.resizeObservers - first.resizeObservers], ['nodes', last.nodes - first.nodes], ['videos', last.videos - first.videos]])) };
    out.first = first; out.last = last; out.errors = errs; out.quiet = await quietStats(page);
    delete out.movie; delete out.episode;   // the per-cycle series above carries the numbers; first and last carry the site breakdown
    R.cycles = out;
  });
}

// ================================================================ send: 5 send-to-Apple-TV cycles
if (on('send')) {
  await session(async ({ page, mock, errs }) => {
    await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(2500);
    const snaps = []; const base = await snap(page);
    for (let i = 0; i < NSEND; i++) {
      await openMovie(page); await sleep(700); await reveal(page);
      await tap(page, '#player .ptv'); await waitSel(page, '#player .patv-row:not([disabled])', { timeout: 8000 });
      await tap(page, '#player .patv-row:not([disabled])');
      await hiddenPlayer(page); await sleep(1500);
      snaps.push(await snap(page)); beat('send ' + i);
    }
    const first = snaps[0], last = snaps[snaps.length - 1];
    R.send = { cycles: NSEND, posts: mock.posts, gets: mock.gets, series: series(snaps), base, first, last, errors: errs,
      delta: Object.fromEntries(['window', 'document', 'element', 'other', 'detached'].map((k) => [k, last.listeners[k] - first.listeners[k]]).concat([['intervals', last.intervals - first.intervals], ['timeouts', last.timeouts - first.timeouts], ['rafs', last.rafs - first.rafs], ['resizeObservers', last.resizeObservers - first.resizeObservers], ['nodes', last.nodes - first.nodes]])) };
  }, { delay: 150, playDelay: 150 });
}

// ================================================================ under: what runs beneath an open player (wobble on, sensors at 60 Hz)
if (on('under')) {
  const seed = { 'pref:ui': { v: { wobble: 2 }, at: AT } };
  const fireDelta = (a, c) => { const o = {}; for (const k of ['raf', 'interval', 'timeout']) { o[k] = {}; for (const s of new Set([...Object.keys(a[k]), ...Object.keys(c[k])])) { const d = (c[k][s] || 0) - (a[k][s] || 0); if (d) o[k][s] = d; } } o.fetch = c.fetch - a.fetch; o.storageSet = c.storageSet - a.storageSet; return o; };
  await session(async ({ page, errs }) => {
    await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(2000);
    const caps = await page.evaluate(() => ({ secure: isSecureContext, orient: 'DeviceOrientationEvent' in window, motion: 'DeviceMotionEvent' in window }));
    // desktop WebKit has no constructor for the two sensor events: plain events carrying the same fields are dispatched
    const sensors = (ms) => page.evaluate((dur) => new Promise((res) => {   // 60 Hz synthetic readings for dur ms, with the original timers (not counted)
      const t0 = performance.now(), O = window.__probe.orig; let i = 0;
      const id = O.setInterval.call(window, () => { i++; const a = (performance.now() - t0) / 1000; const eo = new Event('deviceorientation'); Object.assign(eo, { alpha: 0, beta: 20 + 10 * Math.sin(a * 3), gamma: 10 * Math.cos(a * 2) }); window.dispatchEvent(eo); const em = new Event('devicemotion'); Object.assign(em, { acceleration: { x: 0, y: 0, z: 0 }, accelerationIncludingGravity: { x: 0.1, y: 0.2, z: 9.8 } }); window.dispatchEvent(em); }, 16);
      O.setTimeout.call(window, () => { window.__probe.orig.clearInterval.call(window, id); res(i); }, dur);
    }), ms);
    const win = async (name, ms, events) => { const a = await page.evaluate(() => window.__probe.firesNow()); const s0 = await snap(page); const n = events ? await sensors(ms) : (await sleep(ms), 0); const c = await page.evaluate(() => window.__probe.firesNow()); const s1 = await snap(page); return { name, ms, sensorEvents: n, perSecond: Object.fromEntries(Object.entries(fireDelta(a, c)).map(([k, v]) => [k, typeof v === 'number' ? +(v / (ms / 1000)).toFixed(1) : Object.fromEntries(Object.entries(v).map(([s, d]) => [s, +(d / (ms / 1000)).toFixed(1)]))])), orientationListeners: Object.entries(s1.listenersNonElementBySite).filter(([k]) => /deviceorientation|devicemotion/.test(k)).map(([k, v]) => k + ' x' + v), rafsPending: s1.rafs }; };
    const out = { caps, windows: [] };
    out.windows.push(await win('home, idle (no sensor events)', 2500, false));
    out.windows.push(await win('home, sensor events at 60 Hz', 2500, true));
    await openMovie(page); await sleep(1200);
    out.windows.push(await win('player open and playing, idle', 3000, false));
    out.windows.push(await win('player open and playing, sensor events at 60 Hz', 3000, true));
    await reveal(page); await closeLat(page); await hiddenPlayer(page); await sleep(1000);
    out.windows.push(await win('home again after close, sensor events at 60 Hz', 2500, true));
    out.errors = errs; R.under = out; beat('under');
  }, { seed });
}

// ================================================================ latency: tap to the first changed state, while a video plays
if (on('latency')) {
  await session(async ({ page, errs }) => {
    await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(2000);
    await openMovie(page); await sleep(1500);
    const out = { samples: {}, delayMs: {}, errors: errs };
    const keepPlaying = async () => { await page.evaluate(() => { const v = document.querySelector('#player video'); if (v.paused) v.play().catch(() => {}); }); await playing(page); };
    const run = async (name, setup, spec, doTap) => {
      const xs = [], fr = [], dl = [], bad = [];
      for (let i = 0; i < NLAT; i++) {
        await keepPlaying(); await reveal(page); if (setup) await setup(i);
        await page.evaluate((s) => window.__lat.arm(s), spec(i)); await doTap(i);
        await page.waitForFunction(() => window.__lat.done, null, { timeout: 5000 });
        const r = await page.evaluate(() => window.__lat.res);
        if (r.tM.feedback == null) bad.push({ i, already: r.already, timedOut: r.timedOut }); else { xs.push(r.tM.feedback - r.t0); fr.push(r.tF.feedback - r.t0); dl.push(r.delay); }
        beat('lat ' + name + ' ' + i); await sleep(150);
      }
      out.samples[name] = { toMutation: stats(xs), toFrame: stats(fr), eventDelay: stats(dl), failed: bad };
    };
    await run('playPause', null, () => ({ watch: '#player', tests: { feedback: "document.querySelector('.bigplay').dataset.state === 'paused'" } }), () => tap(page, '#player .bigplay'));
    await run('seekBar', null, (i) => ({ watch: '#player', tests: { feedback: `Math.abs(parseFloat(document.querySelector('.pscrub').style.getPropertyValue('--p')) - ${0.3 + 0.4 * (i % 2)}) < 0.06` } }), async (i) => { const c = await page.evaluate(() => { const r = document.querySelector('.pscrub').getBoundingClientRect(); return [r.left, r.width, r.top + r.height / 2]; }); await page.touchscreen.tap(c[0] + c[1] * (0.3 + 0.4 * (i % 2)), c[2]); });
    await run('appleTvButton', async () => { await page.evaluate(() => { const b = document.querySelector('#player .ptv'); if (b.getAttribute('aria-expanded') === 'true') b.click(); }); await sleep(200); }, () => ({ watch: '#player', tests: { feedback: "document.querySelector('#player .ptv').getAttribute('aria-expanded') === 'true' && !document.querySelector('#patv').hidden" } }), async () => { await tap(page, '#player .ptv'); await sleep(350); await tap(page, '#player .ptv'); });
    await run('mute', null, () => ({ watch: '#player', tests: { feedback: `document.querySelector('.pmute').getAttribute('aria-pressed') !== window.__lastMute` } }), async () => { await page.evaluate(() => { window.__lastMute = document.querySelector('.pmute').getAttribute('aria-pressed'); }); await tap(page, '#player .pmute'); });
    R.latency = out;
  });
}

// ================================================================ tvfirst: the Apple TV popup on its first open in a player, with a slow Pi (900 ms)
if (on('tvfirst')) {
  const xs = { feedback: [], spinner: [], rows: [] }, fails = [];
  for (let i = 0; i < NTV; i++) {
    await session(async ({ page }) => {
      await page.goto(BASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(1500);
      if (i > 0 && process.env.WARM) { /* a page that has already listed the Apple TVs once: nothing to do here, the app decides */ }
      await openMovie(page); await sleep(900); await reveal(page);
      await page.evaluate(() => window.__lat.arm({ watch: '#player', tests: { feedback: "!document.querySelector('#patv').hidden", rows: "document.querySelectorAll('#patv .patv-row').length > 0" }, timeout: 6000 }));
      await tap(page, '#player .ptv'); await page.waitForFunction(() => window.__lat.done, null, { timeout: 8000 });
      const r = await page.evaluate(() => window.__lat.res);
      if (r.tM.feedback == null) fails.push(i); else { xs.feedback.push(r.tM.feedback - r.t0); xs.rows.push(r.tM.rows == null ? NaN : r.tM.rows - r.t0); }
      beat('tvfirst ' + i);
    }, { delay: 900 });
  }
  R.tvFirst = { slowPiMs: 900, sessions: NTV, popupOpensAtMs: stats(xs.feedback), rowsVisibleAtMs: stats(xs.rows.filter(Number.isFinite)), rowsNeverShown: xs.rows.filter((v) => !Number.isFinite(v)).length, failed: fails };
}

// ================================================================ playback: what a playing video writes and sends (a real profile service answers, so the sync path is the real one; PBASE = a server started WITHOUT --no-state)
if (on('playback') && process.env.PBASE) {
  const SECS = 32;
  await session(async ({ page, errs }) => {
    await page.goto(process.env.PBASE + '/'); await waitSel(page, '#grid .card', { timeout: 15000 }); await sleep(4000);   // the profile is identified and the first sync has run
    await page.evaluate(() => { location.hash = '#/movie/m-test-film'; }); await waitSel(page, '#movie .mplay', { timeout: 15000 }); await sleep(600); await tap(page, '#movie .mplay'); await waitSel(page, '#player .pstage video', { timeout: 15000 }); await playing(page); await sleep(500);
    await page.evaluate(() => { window.__tu = { mut: 0, byType: {} }; const v = document.querySelector('#player video'); for (const t of ['timeupdate', 'progress']) v.addEventListener(t, () => { window.__tu.byType[t] = (window.__tu.byType[t] || 0) + 1; }); new MutationObserver((rs) => { window.__tu.mut += rs.length; }).observe(document.querySelector('#player'), { attributes: true, subtree: true, childList: true, characterData: true }); });
    const a = await page.evaluate(() => window.__probe.firesNow()); await sleep(SECS * 1000); const c = await page.evaluate(() => window.__probe.firesNow()), tu = await page.evaluate(() => window.__tu);
    const during = { storageWrites: c.storageSet - a.storageSet, fetches: c.fetch - a.fetch, fetchUrls: Object.fromEntries(Object.entries(c.fetchUrls).map(([k, v]) => [k, v - (a.fetchUrls[k] || 0)]).filter(([, v]) => v)) };
    await reveal(page); const b0 = await page.evaluate(() => window.__probe.firesNow()); await closeLat(page); await hiddenPlayer(page); await sleep(3000); const b1 = await page.evaluate(() => window.__probe.firesNow());
    R.playback = { seconds: SECS, mediaEvents: tu.byType, domMutationRecordsInPlayerPerSecond: +(tu.mut / SECS).toFixed(1), whilePlaying: during, afterClose3s: { storageWrites: b1.storageSet - b0.storageSet, fetches: b1.fetch - b0.fetch, fetchUrls: Object.fromEntries(Object.entries(b1.fetchUrls).map(([k, v]) => [k, v - (b0.fetchUrls[k] || 0)]).filter(([, v]) => v)) }, errors: errs };
    beat('playback');
  }, { realState: true });
}
writeFileSync(HERE + 'results/' + LABEL + '.json', JSON.stringify(R, null, 1) + '\n');
p.done({ label: LABEL, complete: true });
console.log('wrote results/' + LABEL + '.json');
await b.close();
