// @pocTriage: (#68) favourites live at show level: on a favourited show page in WebKit at the four viewports, exactly one .heart (the title's) and no .epheart, no heart on any episode card, the saved favourite still filled, the AirPlay button in the card's corner, and a touch tap on the title heart changes the Favorites row and nothing on the cards. Usage: node hearts.mjs <base-url>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 2], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 2] };
const entries = JSON.parse(seed.backup); entries['fav:show:s-bluey'] = { v: true, at: 1796850000000 };   // a favourite saved before this change: the same key format
async function seedAndLoad(page, url) {
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [JSON.stringify(entries)]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate((u) => { location.hash = u; }, url); await page.waitForTimeout(2200);
}
const probe = (page) => page.evaluate(() => {
  const R = (e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, l: Math.round(r.left * 10) / 10, t: Math.round(r.top * 10) / 10, r: Math.round(r.right * 10) / 10, b: Math.round(r.bottom * 10) / 10 }; };
  const page = document.querySelector('#show'), hearts = [...page.querySelectorAll('.heart')], th = page.querySelector('h1 .heart');
  const eps = [...page.querySelectorAll('.ep')], first = eps.find((e) => e.getBoundingClientRect().height > 0), air = first && first.querySelector('.epair');
  const fillOf = (b) => getComputedStyle(b.querySelector('svg')).fill;
  return { hearts: hearts.length, epheart: page.querySelectorAll('.epheart').length, epHearts: page.querySelectorAll('.ep .heart').length, eps: eps.length,
    titleHeart: th ? { pressed: th.getAttribute('aria-pressed'), label: th.getAttribute('aria-label'), filled: fillOf(th) !== 'none', box: R(th) } : null,
    airHidden: air ? air.hidden : null, air: air && !air.hidden ? R(air) : null, card: first ? R(first) : null,
    airFromCardRight: air && !air.hidden ? Math.round((R(first).r - R(air).r) * 10) / 10 : null, airFromCardBottom: air && !air.hidden ? Math.round((R(first).b - R(air).b) * 10) / 10 : null,
    eptextPadBottom: first ? getComputedStyle(first.querySelector('.eptext')).paddingBottom : null,
    favRow: [...document.querySelectorAll('#favRow > *')].map((a) => a.getAttribute('aria-label')), overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
});
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await seedAndLoad(page, '#/show/s-bluey');
  const r = {};
  r.saved = await probe(page);
  await page.screenshot({ path: OUT + 'show-favorited-' + name + '.jpg', type: 'jpeg', quality: 55 });
  const card = page.locator('#show .ep').first(); await card.scrollIntoViewIfNeeded(); await page.waitForTimeout(500);
  await card.screenshot({ path: OUT + 'card-' + name + '.jpg', type: 'jpeg', quality: 60 });
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500);
  const c = await page.evaluate(() => { const b = document.querySelector('#show h1 .heart').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
  const home = async () => { await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1500); const f = await page.evaluate(() => [...document.querySelectorAll('#favRow > *')].map((a) => a.getAttribute('aria-label'))); await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(1500); return f; };
  r.homeSaved = await home();
  const tap = async () => { const c2 = await page.evaluate(() => { window.scrollTo(0, 0); const b = document.querySelector('#show h1 .heart').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }); await page.waitForTimeout(400); await page.touchscreen.tap(c2[0], c2[1]); await page.waitForTimeout(900); };
  await tap(); r.afterOff = await probe(page); r.homeOff = await home();
  await tap(); r.afterOn = await probe(page); r.homeOn = await home();
  res[name] = { ...r, errs };
  await ctx.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'hearts', v.saved.hearts, 'epheart', v.saved.epheart, 'epHearts', v.saved.epHearts, 'eps', v.saved.eps, '| saved filled', v.saved.titleHeart && v.saved.titleHeart.filled, v.saved.titleHeart && v.saved.titleHeart.pressed, '| air', v.saved.airFromCardRight, v.saved.airFromCardBottom, 'pad', v.saved.eptextPadBottom, '| Favorites row at home: saved', v.homeSaved.length, 'after heart off', v.homeOff.length, 'after on', v.homeOn.length, '| off:', v.afterOff.titleHeart.pressed, 'epHearts', v.afterOff.epHearts, '| errs', v.errs.length);
