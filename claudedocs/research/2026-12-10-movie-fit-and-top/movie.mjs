// @pocTriage: (#75) arrival scroll (every path lands at scrollY 0) and the movie page fitting the screen (scrollHeight against innerHeight, the poster/title/action boxes, before and after a viewport-height change of a Safari toolbar) in WebKit at the four viewports, for a one-file movie and a synthetic movie with four files (the library has none: all 116 movies have one file). Usage: node movie.mjs <base-url> <tag>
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
const TOOLBAR = 80;   // a Safari toolbar collapsing: the visible height grows by 50 to 100 px
const lib = JSON.parse(readFileSync('/tmp/km-work/lib75.json', 'utf8'));
const many = structuredClone(lib); { const m = many.movies.find((x) => x.id === 'm-aladdin'); const f = m.files[0]; m.files = [f, ...[2, 3, 4].map((n) => ({ ...f, path: f.path.replace(/\.[^.]+$/, ` - Extended Cut ${n}$&`) }))]; }
async function openPage(ctx, library) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  if (library) await page.route('**/data/library.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(library) }));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  return { page, errs };
}
const go = async (page, hash, ms = 1800) => { await page.evaluate((u) => { location.hash = u; }, hash); await page.waitForTimeout(ms); };
const back = async (page, ms = 1800) => { await page.goBack(); await page.waitForTimeout(ms); };
const Y = (page) => page.evaluate(() => Math.round(scrollY));
const boxes = (page, sel) => page.evaluate((s) => {
  const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const p = document.querySelector(s), de = document.documentElement;
  return { scrollHeight: de.scrollHeight, innerHeight: innerHeight, scrollY: Math.round(scrollY), fits: de.scrollHeight <= innerHeight, hero: R(p.querySelector('.hero')), title: R(p.querySelector('h1')), facts: R(p.querySelector('.meta')), actions: R(p.querySelector('.actions')),
    alts: [...p.querySelectorAll('.alt')].map(R), altListScrolls: (() => { const l = p.querySelector('.alts'); return l ? { sh: l.scrollHeight, ch: l.clientHeight, ov: getComputedStyle(l).overflowY } : null; })() };
}, sel);
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await openPage(ctx, null); const r = { arrivals: {} };
  // ---- Part A: where each arrival lands
  await page.waitForTimeout(1200); await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(500); r.arrivals.homeScrolledTo = await Y(page);
  await go(page, '#/movie/m-up'); r.arrivals.forwardToMovie = await Y(page);
  await back(page); r.arrivals.backHomeFromMovie = await Y(page);
  await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(300);
  await go(page, '#/show/s-bluey'); r.arrivals.forwardToShow = await Y(page);
  await page.evaluate(() => scrollTo(0, 700)); await page.waitForTimeout(400); r.arrivals.showScrolledTo = await Y(page);
  await back(page); r.arrivals.backHomeFromShow = await Y(page);
  await go(page, '#/show/s-bluey'); await page.evaluate(() => scrollTo(0, 700)); await page.waitForTimeout(400);
  const ep = await page.evaluate(() => document.querySelector('#show .ep').dataset.path);
  await go(page, '#/play/' + encodeURIComponent(ep), 2000); await back(page, 2200); r.arrivals.closePlayerToShow = await Y(page);
  await go(page, '#/movie/m-up'); await page.evaluate(() => scrollTo(0, 400)); await page.waitForTimeout(300); r.arrivals.movieScrolledTo = await Y(page);
  const mp = await page.evaluate(() => document.querySelector('#movie .mplay').getAttribute('href').replace('#/play/', ''));
  await go(page, '#/play/' + mp, 2000); await back(page, 2200); r.arrivals.closePlayerToMovie = await Y(page);
  // ---- Part B and C: the movie page's fit and its boxes
  await go(page, '#/'); await go(page, '#/movie/m-up', 2200);
  r.one = { top: await boxes(page, '#movie') };
  await page.screenshot({ path: OUT + tag + '-movie-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await page.evaluate(() => scrollTo(0, 120)); await page.waitForTimeout(300);
  await page.setViewportSize({ width: w, height: h + TOOLBAR }); await page.waitForTimeout(600);
  r.one.afterToolbar = await boxes(page, '#movie');
  r.one.units = await page.evaluate(() => { const u = (v) => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;visibility:hidden;height:' + v; document.body.append(d); const h = d.getBoundingClientRect().height; d.remove(); return h; }; return { svh: u('100svh'), dvh: u('100dvh'), lvh: u('100lvh'), innerHeight }; });
  await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(500);
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx2);
  const p2 = await openPage(ctx2, many); await go(p2.page, '#/movie/m-aladdin', 2400);
  r.many = { files: await p2.page.evaluate(() => document.querySelectorAll('#movie .alt').length + 1), top: await boxes(p2.page, '#movie') };
  await p2.page.screenshot({ path: OUT + tag + '-movie4-' + name + '.jpg', type: 'jpeg', quality: 55 });
  errs.push(...p2.errs);
  res[name] = { ...r, errs };
  await ctx2.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'arrivals', JSON.stringify(v.arrivals), '\n   one:', v.one.top.scrollHeight, 'vs', v.one.top.innerHeight, 'hero', JSON.stringify(v.one.top.hero), '| many:', v.many.files, 'files', v.many.top.scrollHeight, 'vs', v.many.top.innerHeight, '| errs', v.errs.length);
