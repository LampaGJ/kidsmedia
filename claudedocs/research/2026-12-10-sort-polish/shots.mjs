// @pocTriage: (#85, 5.51.0) the sort control after the polish: the closed control in each mode and direction, the open pop-out (home and show page), the glyph centres (box, ink bbox and ink centroid, rasterized from the real svg), the colours, and the top edge at iPad landscape (the 4 px band, the notch arcs and the corner buttons in one picture), in WebKit. Usage: node shots.mjs <base-url> <tag> [top]   ("top" = only the top edge, used for the before picture)
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base, tag, only] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'ipad-landscape': [1180, 820, 2], 'ipad-portrait': [834, 1194, 2], 'iphone-portrait': [393, 852, 2], 'iphone-landscape': [844, 390, 2] };
const SETTLE = 1500;
// In the page: the control's colours and the glyph centres. Each svg is rasterized on its own (the element's markup, its computed fill, stroke and stroke width) at 8x on a canvas, so the ink bbox and the alpha-weighted centroid are the drawn pixels, not the path's box.
const M = async (selector) => {
  const seg = document.querySelector(selector); if (!seg) return null;
  const cs = (e) => getComputedStyle(e), f = (n) => +n.toFixed(2);
  const label = seg.querySelector('.seg-label'), arrow = seg.querySelector('.seg-arrow'), bar = seg.querySelector('.seg-bar');
  const sr = seg.getBoundingClientRect(), mid = sr.top + sr.height / 2;
  const ink = async (svg) => {
    const c = cs(svg), r = svg.getBoundingClientRect(), K = 8;   // K raster px per css px of the glyph's box
    const S = Math.round(r.width * K);
    const markup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${S}" height="${S}"><g fill="${c.fill}" stroke="${c.stroke}" stroke-width="${c.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" fill-rule="${c.fillRule}">${svg.innerHTML}</g></svg>`.replace(/rgb\(255, 255, 255\)/g, '#fff');
    const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup); await img.decode();
    const cv = document.createElement('canvas'); cv.width = cv.height = S; const g = cv.getContext('2d'); g.drawImage(img, 0, 0, S, S);
    const d = g.getImageData(0, 0, S, S).data; let sum = 0, sx = 0, sy = 0, x0 = S, x1 = -1, y0 = S, y1 = -1;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = d[(y * S + x) * 4 + 3]; if (a > 8) { sum += a; sx += a * x; sy += a * y; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    const k = r.width / S;     // css px per raster px (unrotated frame, from the box's top-left)
    return { cx: sx / sum * k, cy: sy / sum * k, bx0: x0 * k, bx1: (x1 + 1) * k, by0: y0 * k, by1: (y1 + 1) * k, box: r.width, ink: sum > 0 };
  };
  const place = async (svg, desc) => {      // on-screen offsets from the control's centre line (positive = lower), the translate included, a 180 degree turn applied
    const r = svg.getBoundingClientRect(), i = await ink(svg), H = r.height;
    const yc = desc ? H - i.cy : i.cy, y0 = desc ? H - i.by1 : i.by0, y1 = desc ? H - i.by0 : i.by1;
    return { boxCentre: f(r.top + H / 2 - mid), centroid: f(r.top + yc - mid), bboxCentre: f(r.top + (y0 + y1) / 2 - mid), inkH: f(y1 - y0), inkW: f(i.bx1 - i.bx0), l: f(r.left + i.bx0), r: f(r.left + i.bx1), translate: cs(svg).translate };
  };
  const lsvg = label.querySelector('svg'), asvg = arrow.querySelector('svg'), desc = arrow.dataset.dir === 'desc';
  const li = await place(lsvg, false), ai = await place(asvg, desc), br = bar.getBoundingClientRect(), lr = lsvg.getBoundingClientRect(), ar = asvg.getBoundingClientRect();
  const out = { seg: { w: f(sr.width), h: f(sr.height) }, dir: arrow.dataset.dir, mode: lsvg.dataset.g, glyph: arrow.querySelector('svg').dataset.g, label: li, arrow: ai,
    gaps: { iconInkToBar: f(br.left - li.r), barToTriangleInk: f(ai.l - br.right), outerLeft: f(li.l - sr.left), outerRight: f(sr.right - ai.r), boxToBar: f(br.left - lr.right), barToBox: f(ar.left - br.right) }, bg: cs(seg).backgroundColor, color: cs(seg).color, fill: cs(lsvg).fill, arrowFill: cs(asvg).fill, arrowStroke: cs(asvg).stroke, labelStroke: cs(lsvg).stroke };
  const menu = seg.querySelector('.smenu'), mr = menu.getBoundingClientRect(), sel = menu.querySelector('.smitem.sel');
  out.menu = { open: seg.dataset.open, box: { l: f(mr.left), r: f(mr.right), t: f(mr.top), b: f(mr.bottom) }, viewport: { w: innerWidth, h: innerHeight }, selBg: sel ? cs(sel).backgroundColor : null, items: [...menu.querySelectorAll('.smitem')].map((i) => ({ key: i.dataset.key, g: i.querySelector('svg').dataset.g, name: i.textContent.trim(), sel: i.classList.contains('sel'), box: f(i.querySelector('svg').getBoundingClientRect().width) })) };
  return out;
};
async function open(ctx) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  return { page, errs };
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  if (only === 'top' && name !== 'ipad-landscape') continue;
  if (process.env.SIZE && process.env.SIZE !== name) continue;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await open(ctx); const r = { home: {}, show: {}, top: null };
  const shot = async (key, sel) => {   // a small clip around the control, and under it the pop-out when it is open
    const b = await page.evaluate((s) => { const q = document.querySelector(s), a = q.getBoundingClientRect(), m = q.querySelector('.smenu').getBoundingClientRect(), open = q.dataset.open === 'true'; return { l: a.left, t: a.top, r: Math.max(a.right, open ? m.right : 0), b: open ? m.bottom : a.bottom, l2: open ? Math.min(a.left, m.left) : a.left }; }, sel);
    const pad = 22, x = Math.max(0, b.l2 - pad), y = Math.max(0, b.t - pad);
    await page.screenshot({ path: OUT + tag + '-' + key + '-' + name + '.jpg', type: 'jpeg', quality: 70, clip: { x, y, width: Math.min(w - x, b.r - b.l2 + 2 * pad), height: Math.min(h - y, b.b - b.t + 2 * pad) } });
  };
  // the top edge: the band, the notch arcs and the corner buttons in one picture (full width, the top 190 px)
  r.top = await page.evaluate(() => { const t = document.querySelector('#topband').getBoundingClientRect(), cs = getComputedStyle(document.documentElement); return { band: t.height, tb: cs.getPropertyValue('--tb').trim(), tbMin: cs.getPropertyValue('--tb-min').trim(), ctop: cs.getPropertyValue('--ctop').trim() }; });
  if (name === 'ipad-landscape') await page.screenshot({ path: OUT + tag + '-top-edge-' + name + '.jpg', type: 'jpeg', quality: 70, clip: { x: 0, y: 0, width: w, height: 190 } });
  if (only !== 'top') {
    const HOME = '#sortHost .sortseg';
    const pickKey = async (sel, key) => { await page.click(sel + ' .seg-label'); await page.waitForTimeout(900); await page.click(sel + ' .smitem[data-key="' + key + '"]'); await page.waitForTimeout(SETTLE); };
    // home: every mode closed in its default direction, then the other direction for A-Z and Duration, then the open pop-out
    for (const key of ['title', 'year', 'score', 'duration']) {
      await pickKey(HOME, key);
      const a = await page.evaluate(M, HOME); r.home[key + '-' + a.dir] = a; await shot('closed-' + key + '-' + a.dir, HOME);
      if (key === 'title' || key === 'duration') { await page.click(HOME + ' .seg-arrow'); await page.waitForTimeout(SETTLE); const b = await page.evaluate(M, HOME); r.home[key + '-' + b.dir] = b; await shot('closed-' + key + '-' + b.dir, HOME); await page.click(HOME + ' .seg-arrow'); await page.waitForTimeout(SETTLE); }
    }
    await page.click(HOME + ' .seg-label'); await page.waitForTimeout(1100);
    r.home.open = await page.evaluate(M, HOME); await shot('open-home', HOME);
    await page.click(HOME + ' .seg-label'); await page.waitForTimeout(600);
    // what the grid shows under Duration: the first posters' captions and order
    await pickKey(HOME, 'duration');
    r.home.cards = await page.evaluate(() => [...document.querySelectorAll('#grid .card')].slice(0, 8).map((c) => ({ t: c.getAttribute('aria-label') || c.textContent.trim().slice(0, 40), sub: (c.querySelector('.sub') || {}).textContent || '' })));
    // the show page's inline control
    await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(2400);
    const SHOW = '#show .sortseg.inline';
    await page.evaluate((s) => { const q = document.querySelector(s); scrollTo(0, scrollY + q.getBoundingClientRect().top - 200); }, SHOW); await page.waitForTimeout(600);
    const s1 = await page.evaluate(M, SHOW); r.show[s1.dir + '-' + s1.mode] = s1; await shot('show-closed-order', SHOW);
    await pickKey(SHOW, 'duration');
    const s2 = await page.evaluate(M, SHOW); r.show[s2.dir + '-' + s2.mode] = s2; await shot('show-closed-duration', SHOW);
    r.show.eps = await page.evaluate(() => [...document.querySelectorAll('#show .tiles li')].slice(0, 6).map((li) => li.textContent.replace(/\s+/g, ' ').trim().slice(0, 60)));
    await page.click(SHOW + ' .seg-label'); await page.waitForTimeout(1100);
    r.show.open = await page.evaluate(M, SHOW); await shot('show-open', SHOW);
  }
  r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
  res[name] = { ...r, errs }; await ctx.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, '| top', JSON.stringify(v.top), '| errs', v.errs.length);
