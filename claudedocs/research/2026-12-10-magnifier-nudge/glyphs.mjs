// @pocTriage: (#71, copy of the #65 driver) the magnifier ring centre against the search button's centre, closed and open, before and after the nudge. Original: (#65) the notch's Play triangle and the search magnifier: where each glyph's centre sits (triangle centroid, magnifier ring centre) against the controls' centre line (sort and search buttons), the poster row's centre and the button's own centre, at the four viewports in WebKit, with the recents profile seeded; saves a crop of the top band. usage: node glyphs.mjs <base url> <tag>. Local test copy; prints JSON; writes only into this folder.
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
async function seedAndLoad(page, url) {
  await page.goto(url); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); localStorage.removeItem('km.v1.p.' + id + '.state'); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(4500);
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
const r2 = (x) => Math.round(x * 100) / 100;
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await seedAndLoad(page, base + '/?v=' + Math.random() + '&norec=2');
  const m = await page.evaluate(() => {
    const R = (e) => e.getBoundingClientRect(), mid = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
    const sort = R(document.querySelector('#sortHost .sortseg')), sb = R(document.querySelector('#searchBtn')), pb = document.querySelector('.stplay'), minis = [...document.querySelectorAll('#strip .mini')].map(R);
    const psvg = R(pb.querySelector('svg')), ssvg = R(document.querySelector('#searchBtn svg')), pbr = R(pb);
    const ps = psvg.width / 24, ss = ssvg.width / 24;
    const playC = { x: psvg.left + 11.333 * ps, y: psvg.top + 12 * ps };            // the triangle M7 4.5v15l13-7.5z: centroid (11.333, 12) in a 24 box
    const ringC = { x: ssvg.left + (11 - 1.1) * ss, y: ssvg.top + (11 - 1.5) * ss };  // the lens: centre (11, 11) in the path, the viewBox starts at 1.1, 1.5
    const sbm = mid(sb), srm = mid(sort), rowY = minis.length ? mid(minis[0]).y : null;
    return { vw: innerWidth, mode: document.querySelector('#strip').dataset.mode, minis: minis.length, playBox: pb ? { w: pbr.width, h: pbr.height } : null, searchBtn: { w: sb.width, h: sb.height },
      controlsCy: srm.y, searchBtnCy: sbm.y, posterRowCy: rowY, playCentroid: playC, playTriangleInkH: 18 * ps, ringCentre: ringC, searchBtnCentre: sbm, ringDiameterOuter: (14 + 3.2) * ss, searchSvgBox: ssvg.width, searchTranslate: getComputedStyle(document.querySelector('#searchBtn svg')).translate,
      playToControlsLine: playC.y - srm.y, playToPosterRow: rowY == null ? null : playC.y - rowY, ringDx: ringC.x - sbm.x, ringDy: ringC.y - sbm.y, ringToControlsLine: ringC.y - srm.y };
  });
  await page.screenshot({ path: OUT + tag + '-' + name + '.jpg', type: 'jpeg', quality: 55, clip: { x: 0, y: 0, width: w, height: Math.min(h, 200) } });
  const crop = await page.evaluate(() => { const b = document.querySelector('#searchBtn').getBoundingClientRect(); return { x: Math.max(0, b.left - 8), y: Math.max(0, b.top - 8), width: b.width + 16, height: b.height + 16 }; });
  await page.screenshot({ path: OUT + tag + '-search-' + name + '.png', clip: crop });
  // the open state: the same glyph in the same 80 px button, now inside the open bar
  await page.evaluate(() => document.querySelector('#searchBtn').click()); await page.waitForTimeout(1400);
  const open = await page.evaluate(() => { const R = (e) => e.getBoundingClientRect(), b = R(document.querySelector('#searchBtn')), sv = R(document.querySelector('#searchBtn svg')), s = sv.width / 24; return { btnW: b.width, btnH: b.height, ringDx: sv.left + 9.9 * s - (b.left + b.width / 2), ringDy: sv.top + 9.5 * s - (b.top + b.height / 2), svg: sv.width, open: document.querySelector('#finder').dataset.open }; });
  await page.screenshot({ path: OUT + tag + '-open-' + name + '.jpg', type: 'jpeg', quality: 55, clip: { x: 0, y: 0, width: w, height: Math.min(h, 200) } });
  m.open = open;
  await page.evaluate(() => document.querySelector('#sx').click()); await page.waitForTimeout(900);
  res[name] = { ...m, errs: errs.length };
  await ctx.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./glyphs-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'mode', v.mode, 'minis', v.minis, 'play->controls', r2(v.playToControlsLine), 'play->posterRow', v.playToPosterRow == null ? null : r2(v.playToPosterRow), '| ring dx,dy from button centre', r2(v.ringDx), r2(v.ringDy), 'ring->controlsLine', r2(v.ringToControlsLine), 'svg', v.searchSvgBox, 'errs', v.errs, '| open ring dx,dy', v.open && r2(v.open.ringDx), v.open && r2(v.open.ringDy), 'open', v.open && v.open.open);
