// @pocTriage: spike. Measures the gold ring and glow of the newest recents tile from a screenshot: a probe tile with the real --latest-shadow on a solid backdrop (black, white and the page purple),
// alpha of gold at each distance from the tile edge (from the channel where gold and backdrop differ most), banding steps, saved zoom crops. Local test copy only; no secrets.
// usage: node profile.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const BACK = { black: '#000000', white: '#ffffff', purple: '#3a2488', yellowish: '#f4e9a8' };
const GOLD = [255, 210, 63];
const res = {};
for (const [bn, bg] of Object.entries(BACK)) {
  const dpr = 3, ctx = await browser.newContext({ viewport: { width: 300, height: 260 }, deviceScaleFactor: dpr });
  const page = await ctx.newPage();
  await page.goto(base + '/harness.html?v=' + Math.random()); await page.addStyleTag({ url: base + '/app.css?v=' + Math.random() }); await page.waitForTimeout(800);
  await page.evaluate((bg) => {
    document.body.innerHTML = ''; document.documentElement.style.background = bg; document.body.style.cssText = `margin:0;background:${bg}`;
    const d = document.createElement('div'); d.style.cssText = 'position:fixed;left:120px;top:60px;width:53.328125px;height:80px;border-radius:var(--mini-r);box-shadow:var(--latest-shadow);background:#666';
    document.body.appendChild(d);
  }, bg);
  const png = await page.screenshot();
  writeFileSync(`${out}/profile-${bn}.png`, png);
  // the row through the tile's vertical middle, going left from the tile's left edge (x = 120 css px)
  const y = Math.round((60 + 40) * dpr), x0 = 120 * dpr;
  const rowTxt = execFileSync('magick', [`png:-`, '-crop', `${x0 + 1}x1+0+${y}`, '+repage', 'txt:-'], { input: png, maxBuffer: 1 << 26 }).toString().split('\n').slice(1);
  const px = rowTxt.map((l) => { const m = /^(\d+),0: \((\d+),(\d+),(\d+)/.exec(l); return m ? [+m[1], +m[2], +m[3], +m[4]] : null; }).filter(Boolean).sort((a, b) => a[0] - b[0]);
  const bgc = [parseInt(bg.slice(1, 3), 16), parseInt(bg.slice(3, 5), 16), parseInt(bg.slice(5, 7), 16)];
  const ch = [0, 1, 2].reduce((best, c) => (Math.abs(GOLD[c] - bgc[c]) > Math.abs(GOLD[best] - bgc[best]) ? c : best), 0);
  const alphaAt = (d) => { const xi = x0 - 1 - Math.round(d * dpr), p = px.find((q) => q[0] === xi); return p ? +((p[1 + ch] - bgc[ch]) / (GOLD[ch] - bgc[ch])).toFixed(3) : null; };   // d css px left of the tile's edge
  const prof = {}; for (const d of [0, 1, 2, 2.9, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 36, 40]) prof[d] = alphaAt(d);
  // ring width: the run of solid gold (alpha > .98) from the tile edge
  let ringPx = 0; for (let i = 0; i < 60; i++) { const a = alphaAt(i / dpr); if (a !== null && a > 0.98) ringPx = i + 1; else if (i > 3) break; }
  // banding: the biggest one-device-pixel step of the channel, and the longest flat run of equal values (a band) in the glow region (3 px out to 36 px out)
  const vals = []; for (let i = Math.round(3 * dpr); i < Math.round(36 * dpr); i++) { const p = px.find((q) => q[0] === x0 - 1 - i); if (p) vals.push(p[1 + ch]); }
  let maxStep = 0, flat = 0, run = 1, mono = true; for (let i = 1; i < vals.length; i++) { const dlt = Math.abs(vals[i] - vals[i - 1]); maxStep = Math.max(maxStep, dlt); if (vals[i] === vals[i - 1]) { run++; flat = Math.max(flat, run); } else run = 1; const sgn = GOLD[ch] > bgc[ch] ? 1 : -1; if ((vals[i] - vals[i - 1]) * sgn > 0) mono = false; }
  res[bn] = { channel: 'RGB'[ch], ringDevicepx: ringPx, ringCssPx: +(ringPx / dpr).toFixed(2), alpha: prof, maxStepPerDevicePx: maxStep, longestFlatRunDevicePx: flat, monotonicFalloff: mono };
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/profile.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res));
