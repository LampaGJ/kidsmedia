// @pocTriage: (#67) the show page's Random button in WebKit at the four viewports with touch taps: the action row with and without the big PLAY, the label naming the pool (none on, Season 1 on), and eight real rolls on Season 1 (each pick must be a Season 1 file, never the same twice in a row); saves screenshots. usage: node random.mjs <base url>. Local test copy; prints JSON; writes only into this folder.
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
async function seedAndLoad(page, url) {
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); localStorage.removeItem('km.v1.p.' + id + '.state'); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate((u) => { location.hash = u; }, url); await page.waitForTimeout(2200);
}
const row = (page) => page.evaluate(() => { const R = (e) => { const r = e.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), l: Math.round(r.left), t: Math.round(r.top) }; }; const rnd = document.querySelector('#show .rnd'), res = document.querySelector('#show .resumebox'), sr = document.querySelector('#show .srow'); const pills = [...document.querySelectorAll('#show .pills .pill:not(.clear)')];
  return { label: rnd.getAttribute('aria-label'), disabled: rnd.getAttribute('aria-disabled'), text: rnd.textContent.trim(), rnd: R(rnd), playShown: !res.hidden, play: res.hidden ? null : R(res), row: R(sr), pressed: pills.map((b) => b.getAttribute('aria-pressed')), rndInView: rnd.getBoundingClientRect().right <= innerWidth - 8, rowFits: sr.scrollWidth <= sr.clientWidth + 1, pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await seedAndLoad(page, '#/show/s-bluey');
  const r = { };
  r.none = await row(page); await page.screenshot({ path: OUT + 'bluey-all-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await page.evaluate(() => document.querySelector('#show .pills .pill:not(.clear)').click()); await page.waitForTimeout(700);
  r.season1 = await row(page); await page.screenshot({ path: OUT + 'bluey-season1-' + name + '.jpg', type: 'jpeg', quality: 55 });
  // eight real rolls on Season 1, by touch: each pick must be a Season 1 file, never the same twice in a row
  const picks = [];
  for (let i = 0; i < 8; i++) {
    const c = await page.evaluate(() => { const b = document.querySelector('#show .rnd').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
    await page.touchscreen.tap(c[0], c[1]); await page.waitForTimeout(900);
    picks.push(decodeURIComponent((await page.evaluate(() => location.hash)).replace('#/play/', '')));
    await page.goBack(); await page.waitForTimeout(1100);
  }
  r.picks = picks; r.allSeason1 = picks.every((p) => /\/Season 1\//.test(p)); r.noRepeat = picks.every((p, i) => i === 0 || p !== picks[i - 1]); r.distinct = new Set(picks).size;
  r.afterRolls = await row(page);
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx2);
  const p2 = await ctx2.newPage(); p2.on('pageerror', (e) => errs.push(String(e)));
  await p2.goto(base + '/#/show/s-doug?v=' + Math.random()); await p2.waitForTimeout(3500); await p2.evaluate(() => { location.hash = '#/show/s-doug'; }); await p2.waitForTimeout(2000);
  r.noPlay = await row(p2); await p2.screenshot({ path: OUT + 'doug-no-play-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await ctx2.close();
  res[name] = { ...r, errs };
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'none:', v.none.label, v.none.rnd.w + 'x' + v.none.rnd.h, 'play', v.none.playShown, '| s1:', v.season1.label, v.season1.pressed.join(''), '| rolls all S1', v.allSeason1, 'noRepeat', v.noRepeat, 'distinct', v.distinct, '| no-play:', v.noPlay.playShown, v.noPlay.rnd.w + 'x' + v.noPlay.rnd.h, 'fits', v.none.rowFits, v.noPlay.rowFits, 'inView', v.none.rndInView, v.season1.rndInView, v.noPlay.rndInView, 'errs', v.errs.length);
