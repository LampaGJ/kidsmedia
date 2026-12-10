// @pocTriage: (#78) every place the Play triangle (icon('play')) is drawn, in WebKit at the four sizes: the glyph's box (svg) and ink (path box widened by half the stroke) against its container, the ink's left edge, its centre and centroid against the container's centre, and how far the ink reaches into the container (safe padding). Places: show page PLAY row, movie page PLAY, "Play this one", the episode card's overlay, the recents notch's triangle, the recents long-press menu's Play row, the player's big play. Usage: node play.mjs <base-url> <tag>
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
const lib = JSON.parse(readFileSync('/tmp/km-work/lib75.json', 'utf8'));
const many = structuredClone(lib); { const m = many.movies.find((x) => x.id === 'm-aladdin'); const f = m.files[0]; m.files = [f, ...[2, 3, 4].map((n) => ({ ...f, path: f.path.replace(/\.[^.]+$/, ` - Extended Cut ${n}$&`) }))]; }
// where each glyph is: [name, svg selector, container selector]
const PLACES = [['show-play', '#show .resume svg', '.resume'], ['movie-play', '#movie .mplay svg', '.mplay'], ['play-this-one', '#movie .alt svg', '.alt'], ['card-overlay', '#show .ep .playicon svg', '.playicon'],
  ['notch', '#strip .stplay svg, .stplay svg', '.stplay'], ['menu-row', '.tmenu .tmitem[data-opt="play"] svg', '.tmitem'], ['player-big', '.player .bigplay svg', '.bigplay']];
const G = ([svgSel, ctrSel]) => {
  const svg = document.querySelector(svgSel); if (!svg) return null;
  const ctr = svg.closest(ctrSel), cs = getComputedStyle(svg), r = svg.getBoundingClientRect(), c = ctr.getBoundingClientRect(), p = svg.querySelector('path'), bb = p.getBBox(), k = Math.min(r.width, r.height) / 24, ox = r.left + (r.width - 24 * k) / 2, oy = r.top + (r.height - 24 * k) / 2;   // the 24 box is drawn 'meet': centred in an svg box that is not square
  const sw = cs.stroke === 'none' ? 0 : parseFloat(cs.strokeWidth) / 2, f = (n) => +n.toFixed(2);
  const L = ox + (bb.x - sw) * k, R = ox + (bb.x + bb.width + sw) * k, T = oy + (bb.y - sw) * k, B = oy + (bb.y + bb.height + sw) * k;
  const cx = c.left + c.width / 2, cy = c.top + c.height / 2, cent = { x: ox + (bb.x + bb.width / 3) * k, y: oy + (bb.y + bb.height / 2) * k };
  const round = getComputedStyle(ctr).borderRadius, circle = Math.abs(c.width - c.height) < 1 && parseFloat(round) >= c.width / 2 - 1;
  // how far the ink's farthest corner is from the container's centre, as a share of the circle's radius (circles), or the room left to the container's edges (boxes)
  const corners = [[L, T], [L, B], [R, (T + B) / 2]], far = Math.max(...corners.map(([x, y]) => Math.hypot(x - cx, y - cy)));
  return { d: p.getAttribute('d'), svgBox: { w: f(r.width), h: f(r.height) }, ctr: { w: f(c.width), h: f(c.height), circle }, ink: { w: f(R - L), h: f(B - T), leftFromCtr: f(L - c.left), rightToCtrEdge: f(c.right - R), topToCtrEdge: f(T - c.top), bottomToCtrEdge: f(c.bottom - B) },
    inkCentreDx: f((L + R) / 2 - cx), inkCentreDy: f((T + B) / 2 - cy), centroidDx: f(cent.x - cx), centroidDy: f(cent.y - cy), svgToCtrWidth: f(Math.min(r.width, r.height) / c.width), farToRadius: circle ? f(far / (c.width / 2)) : null,
    translate: cs.translate, margin: cs.marginLeft + ' ' + cs.marginRight, strokeW: cs.stroke === 'none' ? 0 : f(parseFloat(cs.strokeWidth) * k), glyphBox: f(24 * k), vw: innerWidth };
};
async function open(ctx, library) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  if (library) await page.route('**/data/library.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(library) }));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  return { page, errs };
}
const go = async (page, hash, ms = 2000) => { await page.evaluate((u) => { location.hash = u; }, hash); await page.waitForTimeout(ms); };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await open(ctx, null); const r = {};
  const take = async (key, [nm, svgSel, ctrSel]) => {
    r[key] = await page.evaluate(G, [svgSel, ctrSel]); if (!r[key]) return;
    const b = await page.evaluate(([s, c]) => { const q = document.querySelector(s).closest(c).getBoundingClientRect(); return { l: q.left, t: q.top, w: q.width, h: q.height }; }, [svgSel, ctrSel]);
    const pad = 14, x = Math.max(0, b.l - pad), y = Math.max(0, b.t - pad);
    await page.screenshot({ path: OUT + tag + '-' + nm + '-' + name + '.jpg', type: 'jpeg', quality: 72, clip: { x, y, width: Math.min(w - x, b.w + 2 * pad), height: Math.min(h - y, b.h + 2 * pad) } });
  };
  const P = Object.fromEntries(PLACES.map((p) => [p[0], p]));
  // home: the notch triangle and the long-press menu (Shift+Enter on the first recents tile is the keyboard route to it)
  await take('notch', P.notch);
  const tile = await page.$('#strip .mini'); if (tile) { await tile.focus(); await page.keyboard.press('Shift+Enter'); await page.waitForTimeout(900); await take('menu-row', P['menu-row']); await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
  // the show page: the PLAY row and an episode card's overlay; then its player
  await go(page, '#/show/s-bluey', 2400); await take('show-play', P['show-play']);
  await page.evaluate(() => { const t = document.querySelector('#show .ep'); scrollTo(0, scrollY + t.getBoundingClientRect().top - 120); }); await page.waitForTimeout(500);
  await take('card-overlay', P['card-overlay']); await page.evaluate(() => scrollTo(0, 0));
  const ep = await page.evaluate(() => document.querySelector('#show .ep').dataset.path);
  await go(page, '#/play/' + encodeURIComponent(ep), 2200);
  await page.evaluate(() => { const b = document.querySelector('.player .bigplay'); if (b) b.hidden = false; }); await page.waitForTimeout(400);   // shown only when the browser refuses to autoplay; the harness shows it so it can be measured
  await take('player-big', P['player-big']);
  await go(page, '#/', 1200); await go(page, '#/movie/m-up', 2400); await take('movie-play', P['movie-play']);
  r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx2);
  const p2 = await open(ctx2, many); await go(p2.page, '#/movie/m-aladdin', 2600);
  const rr = await p2.page.evaluate(G, [P['play-this-one'][1], P['play-this-one'][2]]); r['play-this-one'] = rr;
  { const b = await p2.page.evaluate(() => { const q = document.querySelector('#movie .alt').getBoundingClientRect(); return { l: q.left, t: q.top, w: q.width, h: q.height }; }); await p2.page.screenshot({ path: OUT + tag + '-play-this-one-' + name + '.jpg', type: 'jpeg', quality: 72, clip: { x: Math.max(0, b.l - 14), y: Math.max(0, b.t - 14), width: Math.min(w, b.w + 28), height: b.h + 28 } }); }
  errs.push(...p2.errs); res[name] = { ...r, errs }; await ctx2.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) { console.log(k, 'errs', v.errs.length); for (const [pk, pv] of Object.entries(v)) if (pv && pv.svgBox) console.log('  ', pk.padEnd(14), 'svg', pv.svgBox.w + 'x' + pv.svgBox.h, 'ctr', pv.ctr.w + 'x' + pv.ctr.h, 'ink', pv.ink.w + 'x' + pv.ink.h, 'inkLeft', pv.ink.leftFromCtr, 'inkCentreDx', pv.inkCentreDx, 'centroidDx', pv.centroidDx, 'far/r', pv.farToRadius, 'd', pv.d); }
