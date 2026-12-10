// @pocTriage: (#70) the sort button's polish: the arrow's vertical offset from the button's centre line (box, ink and arrowhead centre), the arrow segment's paddings and the icon-to-bar and bar-to-arrow ink distances, the star's fill, the glyph/divider/text colours, and the pop-out's background against the TV Shows/Movies toggle's (computed styles), in WebKit at the four sizes, for the Home corner control (title and score, both directions, closed and open) and the show page's inline control. Usage: node sort.mjs <base-url> <tag>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base, tag] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 2], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 2] };
// Everything measured inside the page. `seg` is a .sortseg; the arrow glyph's ink comes from its path's own box (fill bbox, user units) widened by half the stroke, mapped through the svg's rect (a descending arrow is rotated 180 degrees about the svg's centre).
const M = (selector) => {
  const seg = document.querySelector(selector); if (!seg) return null;
  const cs = (e) => getComputedStyle(e), R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
  const label = seg.querySelector('.seg-label'), arrow = seg.querySelector('.seg-arrow'), bar = seg.querySelector('.seg-bar'), lsvg = label.querySelector('svg'), asvg = arrow.querySelector('svg');
  const sr = seg.getBoundingClientRect(), mid = sr.top + sr.height / 2;
  const ink = (svg, flip) => {
    const r = svg.getBoundingClientRect(), k = r.width / 24, p = svg.querySelector('path'), bb = p.getBBox(), sw = parseFloat(cs(svg).strokeWidth) / 2;
    const x0 = bb.x - sw, x1 = bb.x + bb.width + sw, y0 = bb.y - sw, y1 = bb.y + bb.height + sw;
    return flip ? { l: r.right - x1 * k, r: r.right - x0 * k, t: r.bottom - y1 * k, b: r.bottom - y0 * k, k } : { l: r.left + x0 * k, r: r.left + x1 * k, t: r.top + y0 * k, b: r.top + y1 * k, k };
  };
  const desc = arrow.dataset.dir === 'desc', li = ink(lsvg, false), ai = ink(asvg, desc), ar = asvg.getBoundingClientRect(), br = bar.getBoundingClientRect();
  const headY = desc ? ar.bottom - 8.5 * ai.k : ar.top + 8.5 * ai.k;   // the arrowhead is the chevron between y 5 and 12 of the 24 box: its centre is y 8.5 (15.5 turned over)
  const f = (n) => +n.toFixed(2);
  const out = {
    seg: R(seg), dir: arrow.dataset.dir, mode: seg.querySelector('.seg-label svg').dataset.g,
    pad: { labelL: cs(label).paddingLeft, labelR: cs(label).paddingRight, arrowL: cs(arrow).paddingLeft, arrowR: cs(arrow).paddingRight }, cells: { label: R(label).w, arrow: R(arrow).w },
    arrowOffset: { box: f(ar.top + ar.height / 2 - mid), ink: f((ai.t + ai.b) / 2 - mid), head: f(headY - mid), translate: cs(asvg).translate }, labelOffset: { box: f(lsvg.getBoundingClientRect().top + lsvg.getBoundingClientRect().height / 2 - mid), ink: f((li.t + li.b) / 2 - mid) },
    gaps: { iconToBar: f(br.left - li.r), barToArrow: f(ai.l - br.right), outerLeft: f(li.l - sr.left), outerRight: f(sr.right - ai.r) },
    colors: { seg: cs(seg).color, bg: cs(seg).backgroundColor, label: cs(lsvg).color, arrow: cs(asvg).color, labelStroke: cs(lsvg).stroke, bar: cs(bar).backgroundColor, starFill: cs(lsvg).fill, labelFillOpacity: cs(lsvg).fillOpacity },
  };
  const menu = seg.querySelector('.smenu'), toggle = document.querySelector('.toggle'), items = [...menu.querySelectorAll('.smitem')], sel = menu.querySelector('.smitem.sel');
  const pick = (e) => { const s = cs(e); return { bgImage: s.backgroundImage, bgColor: s.backgroundColor, backdrop: s.backdropFilter || s.webkitBackdropFilter, shadow: s.boxShadow }; };
  out.menu = { open: seg.dataset.open, box: R(menu), radius: cs(menu).borderRadius, item: items.map((i) => R(i).h), itemGap: items.length > 1 ? f(R(items[1]).t - R(items[0]).b) : null, ...pick(menu), toggle: pick(toggle), text: cs(items[0]).color,
    sel: sel ? { bg: cs(sel).backgroundColor, color: cs(sel).color, svgColors: [...sel.querySelectorAll('svg')].map((s) => cs(s).color), name: sel.textContent.trim() } : null,
    svgs: items.map((i) => { const s = i.querySelector('svg'); return { g: s.dataset.g, color: cs(s).color, fill: cs(s).fill, stroke: cs(s).stroke }; }) };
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
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await open(ctx); const r = { home: {}, show: {} };
  const shot = async (key, sel, withMenu) => {   // a small clip around the control, and under it the pop-out when it is open
    const b = await page.evaluate((s) => { const q = document.querySelector(s), a = q.getBoundingClientRect(), m = q.querySelector('.smenu').getBoundingClientRect(), open = q.dataset.open === 'true'; return { l: a.left, t: a.top, r: Math.max(a.right, open ? m.right : 0), b: open ? m.bottom : a.bottom }; }, sel);
    const pad = 22, x = Math.max(0, b.l - pad), y = Math.max(0, b.t - pad);
    await page.screenshot({ path: OUT + tag + '-' + key + '-' + name + '.jpg', type: 'jpeg', quality: 70, clip: { x, y, width: Math.min(w - x, b.r - b.l + 2 * pad), height: Math.min(h - y, b.b - b.t + 2 * pad) } });
  };
  const HOME = '#sortHost .sortseg', SETTLE = 1500;   // the arrow turns with a spring: measure only once it has stopped
  const pickKey = async (sel, key) => { await page.click(sel + ' .seg-label'); await page.waitForTimeout(900); await page.click(sel + ' .smitem[data-key="' + key + '"]'); await page.waitForTimeout(SETTLE); };
  // every closed state of the two modes the grid offers a symbol for (book and star), both directions; the dir is read from the DOM, not assumed
  for (const key of ['title', 'score']) {
    await pickKey(HOME, key);
    const first = await page.evaluate(M, HOME); r.home[key + '-' + first.dir] = first; await shot('closed-' + key + '-' + first.dir, HOME);
    await page.click(HOME + ' .seg-arrow'); await page.waitForTimeout(SETTLE);
    const second = await page.evaluate(M, HOME); r.home[key + '-' + second.dir] = second; await shot('closed-' + key + '-' + second.dir, HOME);
    await page.click(HOME + ' .seg-label'); await page.waitForTimeout(1100);
    r.home['open-' + key] = await page.evaluate(M, HOME); await shot('open-' + key, HOME);
    await page.click(HOME + ' .seg-label'); await page.waitForTimeout(600);
  }
  // the show page's inline control (the list icon: the show's own order)
  await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(2400);
  const SHOW = '#show .sortseg.inline';
  await page.evaluate((s) => { const q = document.querySelector(s); scrollTo(0, scrollY + q.getBoundingClientRect().top - 200); }, SHOW); await page.waitForTimeout(600);
  const s1 = await page.evaluate(M, SHOW); r.show[s1.dir] = s1; await shot('show-closed-' + s1.dir, SHOW);
  await page.click(SHOW + ' .seg-arrow'); await page.waitForTimeout(SETTLE);
  const s2 = await page.evaluate(M, SHOW); r.show[s2.dir] = s2; await shot('show-closed-' + s2.dir, SHOW);
  await page.click(SHOW + ' .seg-label'); await page.waitForTimeout(1100);
  r.show.open = await page.evaluate(M, SHOW); await shot('show-open', SHOW);
  r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
  res[name] = { ...r, errs }; await ctx.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
const o = (x) => x && x.arrowOffset;
for (const [k, v] of Object.entries(res)) console.log(k, '| seg', v.home['title-asc'].seg.w + 'x' + v.home['title-asc'].seg.h, '| head asc', o(v.home['title-asc']).head, 'desc', o(v.home['title-desc']).head, '| box', o(v.home['title-asc']).box, o(v.home['title-desc']).box, '| gaps(title asc)', JSON.stringify(v.home['title-asc'].gaps), '| gaps(score asc)', JSON.stringify(v.home['score-asc'].gaps), '| pad', JSON.stringify(v.home['title-asc'].pad), '| errs', v.errs.length);
