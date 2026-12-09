// @pocTriage: spike. Measures the notch (height, tile top, band to tile gap), the first poster row's top, the playback bars, the tile counts and the four glyphs' centre line
// at the four device viewports in WebKit (Playwright) with the seeded recents profile. Local test copy only; no secrets; prints JSON.
// usage: node metrics.mjs <base url> <out json>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2);
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
// the ink centroid of the pixels matching `test` inside a rect, from a screenshot
async function ink(page, r, dpr, test) {
  const png = await page.screenshot({ clip: { x: Math.max(0, r.l), y: Math.max(0, r.t), width: r.w, height: r.h } });
  const txt = execFileSync('magick', ['png:-', 'txt:-'], { input: png, maxBuffer: 1 << 28 }).toString().split('\n').slice(1);
  let sy = 0, sx = 0, n = 0, y0 = 1e9, y1 = -1;
  for (const line of txt) { const m = /^(\d+),(\d+): \((\d+),(\d+),(\d+)/.exec(line); if (!m) continue; if (test(+m[3], +m[4], +m[5])) { sx += +m[1]; sy += +m[2]; n++; y0 = Math.min(y0, +m[2]); y1 = Math.max(y1, +m[2]); } }
  return n ? { cx: r.l + sx / n / dpr + 0.5 / dpr, cy: r.t + sy / n / dpr + 0.5 / dpr, top: r.t + y0 / dpr, bottom: r.t + (y1 + 1) / dpr } : null;
}
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(4500);
  const m = await page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const strip = document.querySelector('#strip'), play = document.querySelector('.stplay'), minis = [...document.querySelectorAll('#strip .mini')];
    const sort = document.querySelector('#sortHost .sortseg'), find = document.querySelector('#finder'), card = document.querySelector('#grid .card'), band = document.querySelector('#topband');
    const bars = [...document.querySelectorAll('#strip .mbar')].map(R);
    const sglyph = sort.querySelector('svg, .seg-icon, img, span');
    return { vw: innerWidth, sw: document.documentElement.scrollWidth, mode: strip.dataset.mode, count: minis.length, strip: R(strip), play: R(play), minis: minis.map(R), band: R(band),
      sort: R(sort), find: R(find), firstCard: card ? R(card) : null, homePadTop: getComputedStyle(document.querySelector('#home')).paddingTop, bars: bars.slice(0, 3), clip: strip.style.clipPath.slice(0, 60) };
  });
  const cl = (m.sort.t + m.sort.b) / 2;
  const tri = await ink(page, m.play, dpr, (r, g, b) => r > 200 && g > 150 && b < 140);
  res[name] = { ...m, centreLine: cl, triangleCy: tri && tri.cy, triangleResidual: tri && +(tri.cy - cl).toFixed(2), tileCentre: m.minis[0] ? (m.minis[0].t + m.minis[0].b) / 2 : null,
    notchH: m.strip.h, tileTopUnderBand: m.minis[0] ? +(m.minis[0].t - m.band.b).toFixed(1) : null, bandH: m.band.h, errs };
  await ctx.close();
}
await browser.close();
writeFileSync(out, JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, JSON.stringify({ mode: v.mode, count: v.count, notchH: v.notchH, stripT: v.strip.t, tileT: v.minis[0] && v.minis[0].t, bandB: v.band.b, tileTopUnderBand: v.tileTopUnderBand, firstCardTop: v.firstCard && v.firstCard.t, homePadTop: v.homePadTop, barTop: v.bars[0] && v.bars[0].t, barBottom: v.bars[0] && v.bars[0].b, triRes: v.triangleResidual, sw: v.sw, errs: v.errs.length }));
