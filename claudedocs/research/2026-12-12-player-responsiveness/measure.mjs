// @pocTriage: (#103) how fast the player's controls answer a touch, where the bottom bar sits, whether the click gate drops a player tap, and which controls are visible but not ready, in Playwright WebKit.
// Every context is wrapped with quiet() (no sound). The iOS Simulator is not used. Usage: node measure.mjs <baseUrl> <tag: before|after> [outDir]
// Sections: lat (touch to controls), bar (the .pbar rect against the viewport), gate (palm and resting second finger against the click gate), ready (when each control stops moving and is hit-testable after the player opens),
// jank (frame times through fade cycles, with and without backdrop-filter), centre (a tap on the blank hidden layer must show the controls and not change play state). Heartbeat: <outDir>/../.progress via the progress helper.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8731', TAG = process.argv[3] || 'run';
const HERE = fileURLToPath(new URL('./', import.meta.url));
const OUT = process.argv[4] || HERE; mkdirSync(OUT + 'screenshots/', { recursive: true });
const SIZES = { 'ipad-portrait': [820, 1180, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-portrait': [393, 852, 3], 'iphone-landscape': [852, 393, 3] };
const PATH = 'Movies/Test/Test.mp4';
const TRIALS = Number(process.env.TRIALS || 4);
const p = progress('player-responsiveness-' + TAG, { dir: '/tmp/p103/progress', total: 40, everyMs: 3000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const R = { tag: TAG, base: BASE, trials: TRIALS, sizes: {} };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const pct = (a, q) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(1); };
const sum = (a) => ({ n: a.length, min: a.length ? +Math.min(...a).toFixed(1) : null, p50: pct(a, 0.5), max: a.length ? +Math.max(...a).toFixed(1) : null, all: a.map((x) => +x.toFixed(1)) });

async function openPlayer(page) {   // returns when the video plays (or has been told to)
  await page.goto(BASE + '/?norec=2'); await page.waitForTimeout(1800);
  await page.evaluate((pth) => { location.hash = '#/play/' + encodeURIComponent(pth); }, PATH);
  await page.waitForSelector('.pstage video', { timeout: 15000 });
  await page.waitForFunction(() => { const v = document.querySelector('.pstage video'); return v && v.readyState >= 3; }, null, { timeout: 20000 });
  await page.waitForTimeout(500);
}
const playing = (page) => page.evaluate(() => { const v = document.querySelector('.pstage video'); return !!v && !v.paused && !v.ended; });
async function ensurePlayingHidden(page, w, h) {   // playing, controls faded out
  if (!(await playing(page))) { await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(400); }
  if (!(await playing(page))) { await page.touchscreen.tap(w / 2, h / 2); await page.waitForTimeout(600); }
  await page.waitForFunction(() => document.querySelector('.pctl') && document.querySelector('.pctl').dataset.show === '0', null, { timeout: 12000 });
  await page.waitForTimeout(450);   // past the fade-out and the visibility delay
}
const INSTR = () => {
  const L = (window.__lat = { down: null, up: null, click: null, clickTarget: null, frames: [] });
  const t = (e) => performance.now();
  document.addEventListener('pointerdown', (e) => { if (L.down == null) L.down = t(e); }, true);
  document.addEventListener('pointerup', (e) => { if (L.up == null) L.up = t(e); }, true);
  document.addEventListener('click', (e) => { if (L.click == null) { L.click = t(e); L.clickTarget = e.target.className || e.target.tagName; } }, true);
  const loop = (ts) => {
    const ctl = document.querySelector('.pctl'), probe = document.querySelector('.pmute');
    if (ctl && probe) {
      const r = probe.getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      L.frames.push([ts, +getComputedStyle(ctl).opacity, getComputedStyle(probe).visibility === 'visible' && el && (el === probe || probe.contains(el)) ? 1 : 0]);
    }
    if (L.on !== false) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};
const analyse = (L) => {
  const d = L.down; if (d == null) return null;
  const f = L.frames.filter((x) => x[0] >= d - 1);
  const first = (fn) => { const x = f.find(fn); return x ? +(x[0] - d).toFixed(1) : null; };
  return {
    press_to_release_ms: L.up != null ? +(L.up - d).toFixed(1) : null, press_to_click_ms: L.click != null ? +(L.click - d).toFixed(1) : null, clickTarget: L.clickTarget,
    first_hit_testable_ms: first((x) => x[2] === 1), first_opacity_gt5_ms: first((x) => x[1] > 0.05), opacity_half_ms: first((x) => x[1] >= 0.5), opacity_full_ms: first((x) => x[1] >= 0.99),
    visible_and_hit_ms: first((x) => x[1] >= 0.5 && x[2] === 1),   // the headline: half opaque (clearly seen) and the control under a finger answers
    hit_while_opacity_lt_half_ms: (() => { const a = f.find((x) => x[2] === 1), c = f.find((x) => x[1] >= 0.5); return a && c ? +(c[0] - a[0]).toFixed(1) : null; })(),
  };
};
const rectOf = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), bottom: +r.bottom.toFixed(1), right: +r.right.toFixed(1) }; }, sel);

for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const S = (R.sizes[name] = { viewport: [w, h], dpr });
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.addInitScript(INSTR);
  await openPlayer(page); beat(name + ' open');
  // ---- ready: when each control stops moving and answers a touch (sampled from the first frame after the hash change; re-open to start from zero)
  {
    await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1200);
    const rd = await page.evaluate(async (pth) => {
      const SELS = ['.round.close', '.bigplay', '.pmute', '.pscrub', '.pwand'];
      const eff = (el) => { let o = 1; for (let e = el; e && e !== document.documentElement; e = e.parentElement) o *= +getComputedStyle(e).opacity; return o; };
      const frames = []; const t0 = performance.now(); let on = true;
      const loop = (ts) => {
        const row = { t: ts - t0 };
        for (const s of SELS) { const el = document.querySelector(s); if (!el) { row[s] = null; continue; } const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); row[s] = [r.left + r.width / 2, r.top + r.height / 2, r.width, +eff(el).toFixed(3), getComputedStyle(el).visibility === 'visible' && hit && (hit === el || el.contains(hit)) ? 1 : 0]; }
        frames.push(row); if (on) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      location.hash = '#/play/' + encodeURIComponent(pth);
      await new Promise((r) => setTimeout(r, 2600)); on = false;
      const out = {};
      for (const s of SELS) {
        const rows = frames.filter((f) => f[s]); if (!rows.length) { out[s] = null; continue; }
        const fin = rows[rows.length - 1][s];
        let ready = null;   // the first time after which every frame is settled, opaque and hit-testable
        for (let i = rows.length - 1; i >= 0; i--) { const v = rows[i][s]; const ok = Math.abs(v[0] - fin[0]) < 1 && Math.abs(v[1] - fin[1]) < 1 && Math.abs(v[2] - fin[2]) < 1 && v[3] >= 0.99 && v[4] === 1; if (!ok) break; ready = rows[i].t; }
        const firstSeen = rows[0].t; let maxMove = 0, minScale = 1; for (const r of rows) { maxMove = Math.max(maxMove, Math.hypot(r[s][0] - fin[0], r[s][1] - fin[1])); minScale = Math.min(minScale, r[s][2] / fin[2]); }
        out[s] = { appears_ms: +firstSeen.toFixed(0), ready_ms: ready == null ? null : +ready.toFixed(0), not_ready_for_ms: ready == null ? null : +(ready - firstSeen).toFixed(0), max_centre_shift_px: +maxMove.toFixed(1), min_width_ratio: +minScale.toFixed(2) };
      }
      return out;
    }, PATH);
    S.ready = rd; beat(name + ' ready');
    await page.waitForFunction(() => { const v = document.querySelector('.pstage video'); return v && v.readyState >= 3; }, null, { timeout: 20000 }); await page.waitForTimeout(400);
  }
  // ---- bar: controls shown (video paused), the bar's bottom edge against the viewport, and the picture's own rect
  {
    await page.evaluate(() => document.querySelector('.pstage video').pause()); await page.waitForTimeout(500);
    const geo = async () => page.evaluate(() => {
      const v = document.querySelector('.pstage video'), r = v.getBoundingClientRect(), ar = v.videoWidth / v.videoHeight, k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight), pw = v.videoWidth * k, ph = v.videoHeight * k;
      const q = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: +b.top.toFixed(1), bottom: +b.bottom.toFixed(1), left: +b.left.toFixed(1), right: +b.right.toFixed(1), h: +b.height.toFixed(1) }; };
      const bar = q('.pbar'), seek = q('.pscrub');
      return { innerWidth, innerHeight, videoElement: { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) }, picture: { top: +(r.top + (r.height - ph) / 2).toFixed(1), bottom: +(r.top + (r.height + ph) / 2).toFixed(1), left: +(r.left + (r.width - pw) / 2).toFixed(1), right: +(r.left + (r.width + pw) / 2).toFixed(1), aspect: +ar.toFixed(3) },
        pbar: bar, pscrub: seek, ptop: q('.pstage') && q('.pstage').top, stage: q('.pstage'), gap_bar_to_viewport_bottom: +(innerHeight - bar.bottom).toFixed(1), gap_scrub_to_viewport_bottom: +(innerHeight - seek.bottom).toFixed(1),
        bar_overlaps_picture_px: +Math.max(0, Math.min(bar.bottom, r.top + (r.height + ph) / 2) - Math.max(bar.top, r.top + (r.height - ph) / 2)).toFixed(1), fullscreenElement: !!document.fullscreenElement || !!document.webkitFullscreenElement, fullscreenEnabled: !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) };
    });
    S.bar = { notFullscreen: await geo() };
    await page.screenshot({ path: `${OUT}screenshots/${TAG}-${name}.jpg`, type: 'jpeg', quality: 60 });
    // a safe area: the phone's home indicator (34 px) and a landscape notch, set on the same variables the CSS reads
    await page.evaluate(() => { const s = document.documentElement.style; s.setProperty('--sab', '34px'); s.setProperty('--sal', '47px'); s.setProperty('--sar', '47px'); }); await page.waitForTimeout(150);
    S.bar.withSafeArea34 = await geo();
    await page.evaluate(() => { const s = document.documentElement.style; s.removeProperty('--sab'); s.removeProperty('--sal'); s.removeProperty('--sar'); });
    // real fullscreen on the stage, when this WebKit allows it
    let fs = 'not requested';
    try { const r = await rectOf(page, '.pfs'); if (r && r.w > 0) { await page.touchscreen.tap(r.x + r.w / 2, r.y + r.h / 2); await page.waitForTimeout(900); fs = 'requested'; } else fs = 'no fullscreen button on this size (iPhone has none)'; } catch (e) { fs = 'error ' + String(e).slice(0, 80); }
    S.bar.fullscreenRequest = fs; S.bar.fullscreen = await geo();
    // Playwright's WebKit has no element fullscreen (document.fullscreenEnabled is false), so the fullscreen case is the UA stylesheet's :fullscreen declarations applied to the stage (emulated)
    const fsStyle = await page.addStyleTag({ content: '.pstage { position: fixed !important; inset: 0 !important; width: 100% !important; height: 100% !important; margin: 0 !important; max-width: none !important; max-height: none !important; box-sizing: border-box !important; }' });
    S.bar.fullscreenEmulated = await geo(); await fsStyle.evaluate((e) => e.remove());
    await page.evaluate(() => { if (document.fullscreenElement) document.exitFullscreen(); if (document.webkitFullscreenElement) document.webkitExitFullscreen(); }).catch(() => {}); await page.waitForTimeout(500);
    beat(name + ' bar');
  }
  // ---- lat: touch to controls, real taps (touchscreen.tap: press and release a few ms apart) and held presses (a pointer press, 120 ms hold, release, click)
  if (name === 'ipad-landscape' || name === 'iphone-portrait') {
    S.lat = { real: [], held: [] };
    await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {}));
    for (let i = 0; i < TRIALS; i++) {
      await ensurePlayingHidden(page, w, h);
      await page.evaluate(() => { window.__lat.down = window.__lat.up = window.__lat.click = null; window.__lat.frames.length = 0; });
      const x = Math.round(w * 0.5), y = Math.round(h * 0.3);   // blank layer: not the Play button, the bar, the close button
      await page.touchscreen.tap(x, y); await page.waitForTimeout(900);
      S.lat.real.push(await page.evaluate(() => JSON.parse(JSON.stringify(window.__lat))).then(analyse)); beat(name + ' lat real ' + i);
    }
    for (let i = 0; i < TRIALS; i++) {
      await ensurePlayingHidden(page, w, h);
      await page.evaluate(() => { window.__lat.down = window.__lat.up = window.__lat.click = null; window.__lat.frames.length = 0; });
      const x = Math.round(w * 0.5), y = Math.round(h * 0.3);
      await page.evaluate(async ([x, y]) => {
        const tgt = document.elementFromPoint(x, y), o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 41, pointerType: 'touch', isPrimary: true, width: 40, height: 40, pressure: 0.5, button: 0, buttons: 1 };
        tgt.dispatchEvent(new PointerEvent('pointerdown', o)); await new Promise((r) => setTimeout(r, 120));
        tgt.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0, pressure: 0 }));
        const up = document.elementFromPoint(x, y); up.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0 }));
      }, [x, y]);
      await page.waitForTimeout(900);
      S.lat.held.push(await page.evaluate(() => JSON.parse(JSON.stringify(window.__lat))).then(analyse)); beat(name + ' lat held ' + i);
    }
    const col = (arr, k) => arr.map((a) => a && a[k]).filter((v) => v != null);
    S.lat.summary = {};
    for (const kind of ['real', 'held']) for (const k of ['visible_and_hit_ms', 'first_hit_testable_ms', 'first_opacity_gt5_ms', 'opacity_full_ms', 'press_to_release_ms', 'press_to_click_ms', 'hit_while_opacity_lt_half_ms']) (S.lat.summary[kind] ||= {})[k] = sum(col(S.lat[kind], k));
    // ---- centre: a tap on the blank, hidden layer at the screen's centre (where the big Play button sits) shows the controls and leaves play state unchanged
    S.centre = [];
    for (let i = 0; i < 2; i++) {
      await ensurePlayingHidden(page, w, h);
      await page.evaluate(() => { window.__lat.down = window.__lat.up = window.__lat.click = null; window.__lat.frames.length = 0; });
      const before = await page.evaluate(() => ({ paused: document.querySelector('.pstage video').paused, show: document.querySelector('.pctl').dataset.show }));
      await page.touchscreen.tap(Math.round(w / 2), Math.round(h / 2)); await page.waitForTimeout(700);
      const after = await page.evaluate(() => ({ paused: document.querySelector('.pstage video').paused, show: document.querySelector('.pctl').dataset.show, clickTarget: window.__lat.clickTarget }));
      S.centre.push({ before, after, controlsShown: after.show === '1', playStateUnchanged: before.paused === after.paused });
    }
    beat(name + ' centre');
  }
  // ---- jank: frame times through fade cycles over the playing video, with the blur surfaces and without them (injected override)
  if (name === 'ipad-landscape' || name === 'iphone-portrait') {
    await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(500);
    await ensurePlayingHidden(page, w, h);
    const cycle = (label) => page.evaluate(async (label) => {
      const ctl = document.querySelector('.pctl'), dts = []; let last = null, on = true, shows = 0;
      const loop = (ts) => { if (last != null) dts.push(ts - last); last = ts; if (on) requestAnimationFrame(loop); };
      requestAnimationFrame(loop);
      for (let i = 0; i < 8; i++) { ctl.dataset.show = i % 2 ? '0' : '1'; shows++; await new Promise((r) => setTimeout(r, 700)); }
      on = false; ctl.dataset.show = '0';
      const s = [...dts].sort((a, b) => a - b), q = (p) => +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1);
      return { label, frames: dts.length, p50: q(0.5), p95: q(0.95), p99: q(0.99), max: +s[s.length - 1].toFixed(1), over_20ms: dts.filter((d) => d > 20).length, over_30ms: dts.filter((d) => d > 30).length };
    }, label);
    S.jank = { app: await cycle('app css'), appAgain: null, noBlur: null };
    await page.waitForTimeout(300); S.jank.appAgain = await cycle('app css, second run');
    await page.addStyleTag({ content: '.pbar, .player .round.close { -webkit-backdrop-filter: none !important; backdrop-filter: none !important; }' }); await page.waitForTimeout(200);
    S.jank.noBlur = await cycle('backdrop-filter off on .pbar and the close button');
    beat(name + ' jank');
  }
  // ---- gate: the global click gate (app.js initGuard) against a palm and a resting second finger, on a player control (mute)
  if (name === 'ipad-landscape') {
    await page.evaluate(() => document.querySelector('.pstage video').pause()); await page.waitForTimeout(400);
    S.gate = await page.evaluate(async () => {
      const mute = document.querySelector('.pmute'), r = mute.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, out = {};
      const touch = (id, rad) => ({ identifier: id, target: mute, clientX: x, clientY: y, radiusX: rad, radiusY: rad, force: 0.5 });   // WebKit has no Touch constructor: a plain object with the fields the gate reads
      const clickDelivered = () => { const v = document.querySelector('.pstage video'), was = v.muted; mute.click(); const changed = v.muted !== was; if (changed) v.muted = was; return changed; };
      const fire = (type, ts, ch) => { const e = new Event(type, { bubbles: true, cancelable: true, composed: true }); Object.defineProperties(e, { touches: { value: ts }, targetTouches: { value: ts }, changedTouches: { value: ch } }); mute.dispatchEvent(e); };
      const pd = (id, primary) => mute.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true, pointerId: id, pointerType: 'touch', isPrimary: primary, clientX: x, clientY: y }));
      const pu = (id) => mute.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, composed: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y }));
      for (const rad of [12, 25, 40, 46, 47, 60, 90]) {   // one finger of this contact radius (CSS px), then the click
        const t = touch(1, rad); fire('touchstart', [t], [t]); pd(1, true);
        out['radius_' + rad] = clickDelivered(); pu(1); fire('touchend', [], [t]);
      }
      { const t1 = touch(1, 14), t2 = touch(2, 14); fire('touchstart', [t1], [t1]); pd(1, true); fire('touchstart', [t1, t2], [t2]); pd(2, false);   // a resting second finger
        out.resting_second_finger_player_control = clickDelivered(); pu(2); pu(1); fire('touchend', [], [t1, t2]); }
      return out;
    });
    beat(name + ' gate');
  }
  S.errors = errs; S.quiet = await quietStats(page);
  await ctx.close(); writeFileSync(OUT + `results-${TAG}.json`, JSON.stringify(R, null, 1));
}
await b.close();
writeFileSync(OUT + `results-${TAG}.json`, JSON.stringify(R, null, 1));
p.done({ out: OUT + `results-${TAG}.json` });
console.log('wrote ' + OUT + `results-${TAG}.json`);
