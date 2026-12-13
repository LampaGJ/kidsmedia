// @pocTriage: (#112) the page under the player is hidden while a film plays: it must come back exactly as it was. For the movie page (at the top) and the show page (scrolled down), on the 5.64.0 and the 5.65.0 build: the page's pixels before the player opens against after it closes (ImageMagick compare -metric AE; 0 = identical), the scroll position before, while (the body's locked top) and after, and, while the player plays, the visibility of the page's round back button and what is at its centre. Playwright WebKit, quiet(context). Usage: node verify-covered.mjs <baseUrl> <label>   -> results/covered-<label>.json
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8762', LABEL = process.argv[3] || 'run';
const HERE = fileURLToPath(new URL('./', import.meta.url)); mkdirSync(HERE + 'results/', { recursive: true }); mkdirSync('/tmp/p112/cov/', { recursive: true });
const prog = progress('player-tighten-covered-' + LABEL, { total: 2, everyMs: 3000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: 768, height: 1024 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
const page = await ctx.newPage(); await page.route('**/state/v1/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
const R = { label: LABEL, base: BASE, cases: {} };
const wf = (fn, arg) => page.waitForFunction(fn, arg, { timeout: 20000 });
for (const [name, hash, playSel, scrollTo] of [['movie-top', '#/movie/m-test-film', '#movie .mplay', 0], ['show-scrolled', '#/show/s-test-show', '#show .ep .eplink', 300]]) {
  await page.goto(BASE + '/' + hash); await wf((s) => !!document.querySelector(s), playSel); await sleep(1500);
  await page.evaluate((y) => window.scrollTo(0, y), scrollTo); await sleep(500);
  const a = '/tmp/p112/cov/' + LABEL + '-' + name + '-a.png', c = '/tmp/p112/cov/' + LABEL + '-' + name + '-b.png';
  const y0 = await page.evaluate(() => Math.round(scrollY)); await page.screenshot({ path: a });
  const pt = await page.evaluate((s) => { const e = document.querySelector(s); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, playSel);
  await page.touchscreen.tap(pt[0], pt[1]); await wf(() => { const v = document.querySelector('#player video'); return v && !v.paused && v.currentTime > 0.6; }, null); await sleep(600);
  const during = await page.evaluate(() => { const bb = document.querySelector('main:not([hidden]) .round.back'), r = bb.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { bodyTop: document.body.style.top, bodyClass: document.body.className, backVisibility: getComputedStyle(bb).visibility, pageVisibility: getComputedStyle(document.querySelector('main:not([hidden])')).visibility, topAtBackCentre: t ? (t.closest('#player') ? 'in #player' : 'page') : null, scrollY: Math.round(scrollY) }; });
  await page.touchscreen.tap(300, 300); await sleep(450);
  await page.evaluate(() => document.querySelector('#player .close').click()); await wf(() => document.querySelector('#player').hidden === true, null); await sleep(1500);
  const y1 = await page.evaluate(() => Math.round(scrollY)); await page.screenshot({ path: c });
  let ae = null; try { execFileSync('magick', ['compare', '-metric', 'AE', a, c, 'null:']); ae = 0; } catch (e) { ae = Number(String(e.stderr || '').trim().split(' ')[0]); }
  R.cases[name] = { scrollBefore: y0, scrollAfterClose: y1, whilePlaying: during, differingPixelsBeforeVsAfterClose: ae };
  prog.tick(Object.keys(R.cases).length, { name });
}
writeFileSync(HERE + 'results/covered-' + LABEL + '.json', JSON.stringify(R, null, 1) + '\n'); console.log(JSON.stringify(R, null, 1));
await b.close();
