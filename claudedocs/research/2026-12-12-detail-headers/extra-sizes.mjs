// @pocTriage: (#113) a quick look at four sizes beyond the three of measure.mjs (a phone on its side, a small and a large iPad in both turns): screenshots plus the overlap and edge checks. Playwright WebKit, every context wrapped with quiet(); no iOS Simulator. Usage: node extra-sizes.mjs <baseUrl>
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8771', HERE = fileURLToPath(new URL('./', import.meta.url)); mkdirSync(HERE + 'screenshots/', { recursive: true });
const SIZES = { '844x390': [844, 390], '834x1194': [834, 1194], '1194x834': [1194, 834], '1366x1024': [1366, 1024] };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const out = {};
for (const [key, [w, h]] of Object.entries(SIZES)) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.route('**/state/v1/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
  for (const [n, hash, sel] of [['show-trek', '#/show/s-trek', '#show'], ['movie-narnia', '#/movie/m-narnia', '#movie']]) {
    await page.goto(BASE + '/' + hash); await page.waitForSelector(sel + ' h1', { timeout: 20000 }); await page.waitForTimeout(1200);
    out[key + ' ' + n] = await page.evaluate((s) => {
      const q = (x) => document.querySelector(s + ' ' + x), R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1) }; };
      const ov = (a, c) => a && c && a.l < c.r && c.l < a.r && a.t < c.b && c.t < a.b;
      const back = R(q('.round.back')), search = R(document.querySelector('#searchBtn')), items = [R(q('.hero')), R(q('h1')), R(q('p.meta')), R(q('.mrow')), R(q('.ctrl'))];
      const page = document.querySelector(s), cs = getComputedStyle(page), pr = page.getBoundingClientRect(), card = R(q('.tiles .eplink'));
      return { overlap: items.some((i) => ov(back, i) || ov(search, i)), poster: R(q('.hero')), margin: [+(pr.left + parseFloat(cs.paddingLeft)).toFixed(1), +(pr.right - parseFloat(cs.paddingRight)).toFixed(1)], ctrl: R(q('.ctrl')), card, firstCardTop: card && card.t, docW: document.documentElement.scrollWidth, vw: innerWidth };
    }, sel);
    await page.screenshot({ path: HERE + `screenshots/extra-${key}-${n}.jpg`, type: 'jpeg', quality: 75, scale: 'css' });
  }
  await ctx.close();
}
await b.close();
writeFileSync(HERE + 'extra-sizes.json', JSON.stringify(out, null, 1) + '\n');
for (const [k, v] of Object.entries(out)) console.log(k, 'overlap', v.overlap, 'poster.l', v.poster.l, 'margin', v.margin.join('-'), 'ctrl', v.ctrl && v.ctrl.l + '-' + v.ctrl.r, 'first card top', v.firstCardTop, 'page wider than the screen', v.docW > v.vw);
