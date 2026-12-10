// @pocTriage: (#77) the show page's header in portrait: the poster's top against the title's cap-height top (from the canvas font metrics of the title's own font), the block's bottom against the poster's bottom, the title clear of the search button, before and after; landscape measured for the report. Usage: node top.mjs <base-url> <tag>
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
const longT = structuredClone(lib); { const s = longT.shows.find((x) => x.id === 's-bluey'); s.title = 'Bluey and the Extraordinarily Long Adventures of Everyone'; }
const M = () => {
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
  const hd = document.querySelector('#show .showhead'), hero = hd.querySelector('.hero'), info = hd.querySelector('.showinfo'), h1 = info.querySelector('h1'), se = document.querySelector('#searchBtn');
  const cs = getComputedStyle(h1), c = document.createElement('canvas').getContext('2d'); c.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
  const m = c.measureText('B'), lh = parseFloat(cs.lineHeight), fs = parseFloat(cs.fontSize);
  const tw = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT); let tn; while ((tn = tw.nextNode()) && !tn.textContent.trim());
  const tr = document.createRange(); tr.setStart(tn, 0); tr.setEnd(tn, 1); const glyphBox = tr.getBoundingClientRect();   // the first letter's font box (ascent + descent), wherever the line box put it
  const capTopReal = glyphBox.top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent);
  const capOff = capTopReal - h1.getBoundingClientRect().top;
  const hr = R(h1), kids = [...info.children].filter((e) => !e.hidden && e.getBoundingClientRect().height > 0), last = kids[kids.length - 1];
  const text = h1.firstChild; const rg = document.createRange(); rg.selectNodeContents(h1); const lines = [...rg.getClientRects()].length;
  return { vw: innerWidth, hero: R(hero), info: R(info), h1: hr, fontSize: fs, lineHeight: lh, capOffsetInLine: +capOff.toFixed(2), capTop: +capTopReal.toFixed(2), poster_top_minus_capTop: +(R(hero).t - capTopReal).toFixed(2),
    blockBottom: R(last).b, posterBottom: R(hero).b, blockBottomMinusPosterBottom: +(R(last).b - R(hero).b).toFixed(2), search: R(se), h1PaddingRight: cs.paddingRight, h1Right: hr.r, h1RightToSearchLeft: +(R(se).l - hr.r).toFixed(2),
    srowTop: R(info.querySelector('.srow')).t, srowVsSearchBottom: +(R(info.querySelector('.srow')).t - R(se).b).toFixed(2), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, h1Rects: lines };
};
async function open(ctx, library) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  if (library) await page.route('**/data/library.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(library) }));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(2400);
  return { page, errs };
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await open(ctx, null); const r = {};
  r.m = await page.evaluate(M); r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
  await page.screenshot({ path: OUT + tag + '-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx2);
  const p2 = await open(ctx2, longT); r.long = await p2.page.evaluate(M); errs.push(...p2.errs);
  res[name] = { ...r, errs }; await ctx2.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'poster top', v.m.hero.t, 'capTop', v.m.capTop, 'delta', v.m.poster_top_minus_capTop, '| block bottom - poster bottom', v.m.blockBottomMinusPosterBottom, '| h1 right to search left', v.m.h1RightToSearchLeft, '| srow vs search bottom', v.m.srowVsSearchBottom, '| long: h1 right to search left', v.long.h1RightToSearchLeft, 'ovfX', v.long.overflowX, '| quiet', JSON.stringify(v.quiet), '| errs', v.errs.length);
