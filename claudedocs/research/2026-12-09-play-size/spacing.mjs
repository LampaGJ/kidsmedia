// @pocTriage spike (#55, copied from 2026-12-09-notch-spacing, plus a 3x crop of the notch's left end per size): measures the notch's inner spacing (wall to the Play triangle's ink, triangle ink to the first tile, between tiles), how many whole tiles show, and the triangle's centroid against the controls' centre line,
// at the four device viewports in WebKit (Playwright), with the Simulator's recents profile seeded. Local test copy only; no secrets; prints JSON, saves a crop of the notch per size.
// usage: node spacing.mjs <base url> <out dir> <tag>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, tag] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
// the Pi's whoami gives each browser a profile id (d-...) derived from its fingerprint, so the Simulator's recents profile is merged into the state service under whatever id the page got, then the page is reloaded
async function seedAndLoad(page, url) {
  await page.goto(url); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); localStorage.removeItem('km.v1.p.' + id + '.state'); return r.status; }, [seed.backup]);   // the recents go to the Pi's state service (the app pulls it at load)
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(4500);
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  await seedAndLoad(page, base + '/?v=' + Math.random() + '&norec=2');
  const m = await page.evaluate(async () => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const strip = document.querySelector('#strip'), play = document.querySelector('.stplay'), minis = [...document.querySelectorAll('#strip .mini')];
    const sort = document.querySelector('#sortHost .sortseg'), bar = document.querySelector('#finder');
    const b = new URL([...document.scripts].find((s) => /app\.js/.test(s.src)).src).searchParams.get('b');
    const lib = await import('/lib.js?b=' + b);
    const arc = lib.notchArc(sort.getBoundingClientRect(), bar.getBoundingClientRect());
    const sr = R(sort), cs = getComputedStyle(strip);
    const geo = lib.notchGeometry(R(sort) && { left: sr.l, right: sr.r, top: sr.t, bottom: sr.b }, { left: R(bar).l, right: R(bar).r, top: R(bar).t, bottom: R(bar).b });
    const kinds = Array(40).fill('movie'), th0 = geo.tileH, mode0 = lib.notchMode(th0, geo.gapRoom);
    const capAfter = lib.stripFit(kinds, mode0 === 'gap' ? th0 : geo.rowTileH, mode0 === 'gap' ? geo.gapRoom : geo.rowRoom);
    // before (5.14.0): gap 8, 16 + 72 + 10 fixed on the left and 16 on the right in the gap notch, 8 + 72 + 10 and 8 in the row
    const roomB = mode0 === 'gap' ? Math.max(0, geo.width - (16 * 2 + 72 + 10)) : Math.max(0, geo.rowWidth - (8 * 2 + 72 + 10));
    const capBefore = lib.stripFit(kinds, mode0 === 'gap' ? th0 : geo.rowTileH, roomB, 8);
    return { cap: { mode: mode0, before: capBefore, after: capAfter, roomBefore: Math.round(roomB), roomAfter: Math.round(mode0 === 'gap' ? geo.gapRoom : geo.rowRoom) }, vw: innerWidth, mode: strip.dataset.mode, count: minis.length, stripPad: [cs.paddingLeft, cs.paddingRight], gapProp: cs.columnGap, wallX: arc.x1, wallXR: arc.x2, play: R(play), svg: R(play.querySelector('svg')), minis: minis.map(R), sort: sr, centreLine: (sr.t + sr.b) / 2, mode2: document.body.dataset.strip, notchH: R(strip).h };
  });
  // the triangle's ink from pixels: the yellow pixels inside the play button's box
  const pr = m.play; const clip = { x: Math.max(0, pr.l), y: Math.max(0, pr.t), width: pr.w, height: pr.h };
  const png = await page.screenshot({ clip });
  const txt = execFileSync('magick', ['png:-', 'txt:-'], { input: png, maxBuffer: 1 << 28 }).toString().split('\n').slice(1);
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, sy = 0, sx = 0, n = 0;
  for (const line of txt) { const mm = /^(\d+),(\d+): \((\d+),(\d+),(\d+)/.exec(line); if (!mm) continue; const r = +mm[3], g = +mm[4], bl = +mm[5]; if (r > 200 && g > 150 && bl < 140) { const x = +mm[1], y = +mm[2]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); sx += x; sy += y; n++; } }
  const ink = n ? { l: pr.l + x0 / dpr, r: pr.l + (x1 + 1) / dpr, t: pr.t + y0 / dpr, b: pr.t + (y1 + 1) / dpr, cx: pr.l + sx / n / dpr + 0.5 / dpr, cy: pr.t + sy / n / dpr + 0.5 / dpr } : null;
  const gaps = { wallToInk: ink ? +(ink.l - m.wallX).toFixed(1) : null, inkToFirstTile: ink && m.minis[0] ? +(m.minis[0].l - ink.r).toFixed(1) : null, tileToTile: m.minis.slice(1).map((r, i) => +(r.l - m.minis[i].r).toFixed(1)), lastTileToRightWall: m.minis.length ? +(m.wallXR - m.minis[m.minis.length - 1].r).toFixed(1) : null, centroidResidual: ink ? +(ink.cy - m.centreLine).toFixed(2) : null, tapW: pr.w, tapH: pr.h };
  res[name] = { ...m, ink, gaps };
  writeFileSync(`${out}/${tag}-${name}.png`, await page.screenshot({ clip: { x: 0, y: 0, width: w, height: Math.min(h, 160) } }));
  await ctx.close();
  const ctx3 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });   // the 3x crop of the notch's left end
  const p3 = await ctx3.newPage(); await seedAndLoad(p3, base + '/?v=' + Math.random() + '&norec=2');
  const pb = await p3.evaluate(() => { const r = document.querySelector('.stplay').getBoundingClientRect(); const s = document.querySelector('#strip').getBoundingClientRect(); return { x: Math.max(0, r.left - 70), t: Math.max(0, Math.min(r.top, s.top) - 6), b: Math.max(r.bottom, s.bottom) + 6 }; });
  writeFileSync(`${out}/${tag}-3x-left-${name}.png`, await p3.screenshot({ clip: { x: pb.x, y: pb.t, width: 300, height: Math.min(h - pb.t, pb.b - pb.t) } }));
  await ctx3.close();
}
await browser.close();
console.log(JSON.stringify(res));
