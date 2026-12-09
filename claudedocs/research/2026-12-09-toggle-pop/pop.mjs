// @pocTriage: spike. The footer toggle's first-load pop: per-frame scale / opacity / visibility from document start, animationstart counts, layout size (offsetWidth/Height, dock rect) during the pop, timing against the library's arrival,
// and ~10 frame crops; scenarios: first load, library delayed 1500 ms, library blocked (fail-safe), calm reload, plain reload, a tab switch afterwards. WebKit (Playwright) at iPad and iPhone viewports. Local test copy only; no secrets.
// usage: node pop.mjs <base url> <out dir> [only the scenario with this name]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, only] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'ipad-portrait': [834, 1194, 2], 'iphone-portrait': [393, 852, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const INIT = ([k, raw, spd]) => {
  try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {}
  if (spd) document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--spd', String(spd)));
  window.__t0 = performance.now(); window.__starts = []; window.__frames = [];
  addEventListener('animationstart', (e) => window.__starts.push({ n: e.animationName, c: String(e.target.className || e.target.id || e.target.tagName).slice(0, 30), t: Math.round(performance.now() - window.__t0) }), true);
  let last = '';
  const tick = () => {
    const tg = document.getElementById('tabs'), dock = document.getElementById('dock');
    if (tg) {
      const cs = getComputedStyle(tg), r = dock.getBoundingClientRect();
      const rec = { sc: cs.scale, op: +(+cs.opacity).toFixed(3), vis: cs.visibility, pop: document.documentElement.dataset.pop || '', ow: tg.offsetWidth, oh: tg.offsetHeight, dock: [r.left, r.top, r.width, r.height].map((v) => +v.toFixed(1)).join(',') };
      const s = JSON.stringify(rec); if (s !== last) { last = s; window.__frames.push({ t: Math.round(performance.now() - window.__t0), ...rec }); }
    }
    if (performance.now() - window.__t0 < 9000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};
const summarize = (frames) => {
  const first = (f) => frames.find(f), t = (x) => (x ? x.t : null);
  const visible = first((f) => f.vis === 'visible' && f.op > 0), popStart = first((f) => f.pop === 'go' || f.pop === 'plain');
  const sizes = new Set(frames.map((f) => f.ow + 'x' + f.oh)), docks = new Set(frames.map((f) => f.dock));
  const scales = frames.map((f) => (f.sc === 'none' ? 1 : parseFloat(f.sc))), ops = frames.map((f) => f.op);
  return { states: frames.length, popAttrAt: t(popStart), firstVisibleAt: t(visible), hiddenFrames: frames.filter((f) => f.vis === 'hidden').length, minScale: Math.min(...scales), maxScale: Math.max(...scales), finalScale: scales[scales.length - 1], finalOpacity: ops[ops.length - 1], offsetSizes: [...sizes], dockRects: [...docks].length, popAttr: frames[frames.length - 1] && frames[frames.length - 1].pop };
};
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  res[name] = {};
  const newCtx = () => browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  const run = async (key, { spd = 0, libDelay = 0, libBlock = false, libHang = false, calm = false, shots = false } = {}) => {
    const ctx = await newCtx(); await ctx.addInitScript(INIT, [seed.key, seed.backup, spd]);
    if (calm) await ctx.addInitScript(() => { try { if (!sessionStorage.getItem('__seen')) { sessionStorage.setItem('km.v1.calm', String(Date.now())); sessionStorage.setItem('__seen', '1'); } } catch (e) {} });
    const page = await ctx.newPage(); let libAt = null; const t0 = Date.now();
    await page.route(/library\.json/, async (r) => { if (libBlock) return r.abort(); if (libHang) return; if (libDelay) await new Promise((x) => setTimeout(x, libDelay)); libAt = Date.now() - t0; r.continue(); });
    await page.goto(base + '/?v=' + Math.random() + '&norec=2', { waitUntil: 'commit' });
    if (shots) { // frames of the pop, spaced 600 ms apart, from when the attribute flips
      await page.waitForFunction(() => document.documentElement.dataset.pop === 'go', null, { timeout: 15000 }).catch(() => {});
      for (let k = 0; k < 11; k++) { writeFileSync(`${out}/pop-${name}-${String(k).padStart(2, '0')}.png`, await page.screenshot({ clip: { x: 0, y: h - 140, width: w, height: 140 } })); await page.waitForTimeout(450); }
    }
    await page.waitForTimeout(shots ? 800 : 9200 - (Date.now() - t0) > 0 ? Math.min(6500, 9200 - (Date.now() - t0)) : 100);
    const d = await page.evaluate(() => ({ frames: window.__frames, starts: window.__starts }));
    res[name][key] = { ...summarize(d.frames), libraryAtMs: libAt, toggleAnimStarts: d.starts.filter((s) => /toggle|fade-in/.test(s.n) && /toggle/.test(s.c)).map((s) => s.n + '@' + s.t), togglePopStarts: d.starts.filter((s) => s.n === 'toggle-pop').length };
    if (key === 'plain-reload') { /* nothing more */ }
    return { ctx, page };
  };
  if (only === 'library-hangs') { const { ctx } = await run('library-hangs', { libHang: true }); await ctx.close(); continue; }
  { const { ctx } = await run('first-load-spd8', { spd: 8, shots: true }); await ctx.close(); }
  { const { ctx } = await run('first-load-shipped-speed'); await ctx.close(); }
  { const { ctx } = await run('library-delayed-1500ms', { libDelay: 1500 }); await ctx.close(); }
  { const { ctx } = await run('library-blocked', { libBlock: true }); await ctx.close(); }
  { const { ctx } = await run('calm-reload', { calm: true }); await ctx.close(); }
  { const { ctx, page } = await run('first-load-then-tab-switch');
    const before = await page.evaluate(() => window.__starts.length);
    await page.click('[data-tab=movies]'); await page.waitForTimeout(1500);
    const st = await page.evaluate((b) => window.__starts.slice(b).map((s) => s.n + ':' + s.c), before);
    res[name]['tab-switch-starts'] = { toggleLevelPops: st.filter((s) => /toggle-pop/.test(s)).length, others: st.slice(0, 6) };
    await page.reload({ waitUntil: 'commit' }); await page.waitForTimeout(6000);
    res[name]['plain-reload'] = await page.evaluate(() => ({ pop: document.documentElement.dataset.pop, popStarts: window.__starts.filter((s) => s.n === 'toggle-pop').length }));
    await ctx.close(); }
}
await browser.close();
writeFileSync(`${out}/pop${only ? '-' + only : ''}.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res, null, 1));
