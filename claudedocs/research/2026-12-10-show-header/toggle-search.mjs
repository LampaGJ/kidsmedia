// @pocTriage: (#82) the TV Shows / Movies toggle's selected tab, the sort pop-out against the toggle's glass, and the open search field's outline, in WebKit at the four sizes. The outline is read two ways: the computed box-shadow, and real pixels (a PNG strip of the ring read back through a canvas) along the top, bottom, left and right edges. Usage: node toggle-search.mjs <base-url> <tag>   (writes results-toggle-<tag>.json and a few small screenshots)
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base, tag] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const SIZES = { 'iphone-portrait': [393, 852, 1], 'ipad-portrait': [834, 1194, 1], 'ipad-landscape': [1180, 820, 1], 'iphone-landscape': [844, 390, 1] };
const glass = () => { const g = (e) => { const c = getComputedStyle(e); return { bgImage: c.backgroundImage, bgColor: c.backgroundColor, backdrop: c.backdropFilter || c.webkitBackdropFilter, shadow: c.boxShadow }; }; return g; };
const TOGGLE = () => {
  const tabs = document.querySelector('#tabs'), on = tabs.querySelector('button[aria-pressed="true"]'), off = tabs.querySelector('button[aria-pressed="false"]');
  const c = getComputedStyle(on), b = getComputedStyle(on, '::before'), cs = (e) => getComputedStyle(e);
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  return { selTab: on.dataset.tab, selBg: c.backgroundColor, selBgImage: c.backgroundImage, selFill: b.backgroundColor, selFillOpacity: b.opacity, selFillImage: b.backgroundImage, selText: c.color, lblText: cs(on.querySelector('.lbl')).color, otherText: cs(off).color, otherFill: getComputedStyle(off, '::before').opacity, box: R(on), toggleBox: R(tabs), z: c.zIndex };
};
const GLASS = (sel) => { const t = document.querySelector('#tabs'), m = document.querySelector(sel); const g = (e) => { const c = getComputedStyle(e); return { bgImage: c.backgroundImage, bgColor: c.backgroundColor, backdrop: c.backdropFilter || c.webkitBackdropFilter, shadow: c.boxShadow }; }; const r = m.getBoundingClientRect(); return { menu: g(m), toggle: g(t), box: { l: +r.left.toFixed(1), r: +r.right.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) } }; };
const SEARCH = () => {
  const bar = document.querySelector('#finder'), c = getComputedStyle(bar), r = bar.getBoundingClientRect(), ring = 5;
  const cs = (e) => getComputedStyle(e);
  return { open: bar.dataset.open, shadow: c.boxShadow, outline: [c.outlineStyle, c.outlineWidth], inputOutline: cs(bar.querySelector('input')).outlineStyle, bg: c.backgroundColor, bgImage: c.backgroundImage, borderW: c.borderTopWidth, hasBefore: cs(bar, '::before').content, hasAfter: cs(bar, '::after').content, animation: c.animationName, filter: c.filter,
    box: { l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }, vw: document.documentElement.clientWidth, vh: innerHeight, ring };
};
// read pixels of a screenshot strip through a canvas in the page
const PIX = async ([b64, pts]) => { const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); const bm = await createImageBitmap(new Blob([bin], { type: 'image/png' })); const cv = new OffscreenCanvas(bm.width, bm.height), cx = cv.getContext('2d'); cx.drawImage(bm, 0, 0); return pts.map(([x, y]) => Array.from(cx.getImageData(x, y, 1, 1).data.slice(0, 3))); };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(3000);
  const r = { errs };
  // the toggle: tap TV Shows, then Movies
  for (const tab of ['shows', 'movies']) {
    await page.click('#tabs button[data-tab="' + tab + '"]'); await page.waitForTimeout(1600);
    r['toggle-' + tab] = await page.evaluate(TOGGLE);
  }
  await page.click('#tabs button[data-tab="shows"]'); await page.waitForTimeout(1600);
  await page.screenshot({ path: OUT + tag + '-toggle-' + name + '.jpg', type: 'jpeg', quality: 45, clip: { x: 0, y: h - Math.min(h, 140), width: w, height: Math.min(h, 140) } });
  // the sort pop-out of the home screen (open), against the toggle's glass
  await page.click('#sortHost .seg-label'); await page.waitForTimeout(1200);
  r.popHome = await page.evaluate(GLASS, '#sortHost .smenu');
  await page.click('#sortHost .seg-label'); await page.waitForTimeout(600);
  // the show page's inline pop-out
  await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(3200);
  await page.click('#show .sortseg.inline .seg-label'); await page.waitForTimeout(1200);
  r.popShow = await page.evaluate(GLASS, '#show .sortseg.inline .smenu');
  await page.click('#show .sortseg.inline .seg-label'); await page.waitForTimeout(500);
  await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1800);
  // the open search field
  r.closed = await page.evaluate(SEARCH);
  await page.click('#searchBtn'); await page.waitForTimeout(3200);
  await page.fill('#q', 'blu'); await page.waitForTimeout(1500);
  r.search = await page.evaluate(SEARCH);
  const b = r.search.box, ring = r.search.ring;
  r.search.margins = { left: +(b.l - ring).toFixed(2), right: +(r.search.vw - b.r - ring).toFixed(2), top: +(b.t - ring).toFixed(2) };
  // pixels along the ring: the middle of its 5 px band, on the top, bottom, left and right edges (and a point just under the bottom band, inside the drop shadow)
  const pad = 40, x0 = Math.max(0, Math.floor(b.l) - pad), y0 = Math.max(0, Math.floor(b.t) - pad), cw = Math.min(w - x0, Math.ceil(b.w) + 2 * pad), ch = Math.ceil(b.h) + 2 * pad;
  const png = await page.screenshot({ clip: { x: x0, y: y0, width: cw, height: ch }, type: 'png' });
  const at = (x, y) => [Math.round(x - x0), Math.round(y - y0)];
  const midX = (b.l + b.r) / 2, midY = (b.t + b.b) / 2;
  const pts = { top: [0.25, 0.5, 0.75].map((f) => at(b.l + f * b.w, b.t - ring / 2)), bottom: [0.25, 0.5, 0.75].map((f) => at(b.l + f * b.w, b.b + ring / 2)), left: [at(b.l - ring / 2, midY)], right: [at(b.r + ring / 2, midY)], bottomJustBelow: [at(midX, b.b + ring + 6)] };
  const flat = Object.entries(pts).flatMap(([k, v]) => v.map((p) => [k, p]));
  const vals = await page.evaluate(PIX, [png.toString('base64'), flat.map(([, p]) => p)]);
  r.pixels = {}; flat.forEach(([k], i) => { (r.pixels[k] ||= []).push(vals[i]); });
  if (name === 'iphone-portrait' || name === 'ipad-landscape') await page.screenshot({ path: OUT + tag + '-search-' + name + '.jpg', type: 'jpeg', quality: 45, clip: { x: 0, y: 0, width: w, height: Math.min(h, 220) } });
  r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
  res[name] = r; await ctx.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-toggle-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, '| tab', v['toggle-shows'].selBg, 'fill', v['toggle-shows'].selFill, 'text', v['toggle-shows'].selText, '| pop=toggle', v.popHome.menu.bgImage === v.popHome.toggle.bgImage && v.popHome.menu.backdrop === v.popHome.toggle.backdrop && v.popHome.menu.shadow === v.popHome.toggle.shadow, v.popShow.menu.bgImage === v.popShow.toggle.bgImage, '| search shadow', v.search.shadow, '| margins', JSON.stringify(v.search.margins), '| px', JSON.stringify(v.pixels), '| errs', v.errs.length);
