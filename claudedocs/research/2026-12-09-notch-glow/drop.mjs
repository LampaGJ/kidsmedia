// @pocTriage: spike. The notch's drop-in with the newest tile's glow: (1) a per-frame sample (requestAnimationFrame) of the first tile's rect and the glow's rect through the whole arrival at 1x speed, the largest
// difference in px; (2) a slowed run (--spd 20) with screenshots through the arrival, saved as a frame strip. WebKit (Playwright), the seeded recents profile, a local test copy only; no secrets.
// usage: node drop.mjs <base url> <out dir> [size filter]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, only] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'ipad-portrait': [834, 1194, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  if (only && !name.includes(only)) continue;
  for (const spd of [1, 20]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
    await ctx.addInitScript(([k, raw, spd]) => {
      try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {}
      window.__f = []; window.__t0 = null;
      document.addEventListener('DOMContentLoaded', () => { if (spd !== 1) document.documentElement.style.setProperty('--spd', String(spd)); });
      const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
      const tick = (t) => {
        const tile = document.querySelector('#strip .mini.latest'), di = document.querySelector('#nglow i'), strip = document.querySelector('#strip');
        if (tile && di && strip && strip.classList.contains('arrive')) { if (window.__t0 === null) window.__t0 = t; window.__f.push({ t: t - window.__t0, tile: R(tile), glow: R(di), op: getComputedStyle(tile).opacity, gop: getComputedStyle(di).opacity }); }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, [seed.key, seed.backup, spd]);
    const page = await ctx.newPage();
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.goto(base + '/?v=' + Math.random() + '&norec=2');
    if (spd === 1) await page.waitForTimeout(6000);
    else {
      // frames through the slowed arrival: wait for it to start, then shoot as fast as the screenshots go
      await page.waitForFunction(() => window.__t0 !== null, null, { timeout: 20000 });
      const frames = [];
      for (let i = 0; i < 14; i++) { const t = await page.evaluate(() => performance.now() - window.__t0 - 0); const f = `${out}/drop-${name}-${String(i).padStart(2, '0')}.png`; await page.screenshot({ path: f, clip: { x: 0, y: 0, width: w, height: 200 } }); frames.push({ f, ms: Math.round(t / spd) }); await page.waitForTimeout(2100); }
      res[name + '-frames'] = frames;
    }
    const f = await page.evaluate(() => window.__f);
    let maxD = 0, worst = null; for (const q of f) { if (!q.tile || !q.glow) continue; const d = Math.max(...q.tile.map((v, i) => Math.abs(v - q.glow[i]))); if (d > maxD) { maxD = d; worst = q; } }
    const ds = f.filter((q) => q.tile && q.glow).map((q) => Math.max(...q.tile.map((v, i) => Math.abs(v - q.glow[i]))));
    res[`${name}-spd${spd}`] = { frames: f.length, maxDiffPx: +maxD.toFixed(3), over025: ds.filter((d) => d > 0.25).length, over05: ds.filter((d) => d > 0.5).length, over1: ds.filter((d) => d > 1).length, worst, errs };
    await ctx.close();
  }
}
await browser.close();
writeFileSync(`${out}/drop-checks.json`, JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) if (!k.endsWith('-frames')) console.log(k, v.frames, 'maxDiffPx', v.maxDiffPx, 'frames over .25/.5/1 px:', v.over025, v.over05, v.over1, 'errs', v.errs.length);
