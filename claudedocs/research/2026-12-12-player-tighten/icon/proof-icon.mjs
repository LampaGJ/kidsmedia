// @pocTriage: (#112) proof screenshots of the new Apple TV badge at its three real places (the movie page row, an episode card's corner, the player's button row), portrait 768x1024 and landscape 1024x768, device pixel ratio 2 like the iPad, in Playwright WebKit with quiet(context) on every context and the box state service answered 503 (no profile service: the app stays in its local guest namespace). Also records each button's box and the glyph's drawn size. Usage: node proof-icon.mjs <baseUrl> [outDir]
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8762';
const HERE = fileURLToPath(new URL('./', import.meta.url)), OUT = process.argv[3] || HERE + '../screenshots/'; mkdirSync(OUT, { recursive: true });
const SIZES = { '768x1024': [768, 1024], '1024x768': [1024, 768] };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const R = {};
for (const [key, [w, h]] of Object.entries(SIZES)) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.route('**/state/v1/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
  const box = (sel, nth = 0) => page.evaluate(([s, n]) => { const e = document.querySelectorAll(s)[n]; if (!e) return null; const r = e.getBoundingClientRect(), g = e.querySelector('svg[data-g="appletv"]'), gr = g && g.getBoundingClientRect(); return { btn: [r.left, r.top, r.width, r.height].map((v) => +v.toFixed(1)), glyph: gr && [gr.width, gr.height].map((v) => +v.toFixed(1)) }; }, [sel, nth]);
  const shot = (name, clip) => page.screenshot({ path: OUT + 'icon-' + name + '-' + key + '.png', clip });
  // movie page row
  await page.goto(BASE + '/#/movie/m-test-film'); await page.waitForSelector('#movie .mrow .atvpick', { timeout: 15000 }); await page.waitForTimeout(1500);
  R['movie-' + key] = await box('#movie .mrow .atvpick'); const mr = await page.evaluate(() => { const r = document.querySelector('#movie .mrow').getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: r.width + 16, height: r.height + 16 }; });
  await shot('movie-row', mr);
  // an episode card
  await page.goto(BASE + '/#/show/s-test-show'); await page.waitForSelector('#show .ep .eptv', { timeout: 15000 }); await page.waitForTimeout(1500);
  R['card-' + key] = await box('#show .ep .eptv'); const cr = await page.evaluate(() => { const r = document.querySelector('#show .ep').getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: Math.min(innerWidth, r.width + 16), height: r.height + 16 }; });
  await shot('episode-card', cr);
  // the player
  await page.goto(BASE + '/#/movie/m-test-film'); await page.waitForSelector('#movie .mplay', { timeout: 15000 }); await page.waitForTimeout(800);
  const m = await page.evaluate(() => { const r = document.querySelector('#movie .mplay').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.touchscreen.tap(m[0], m[1]); await page.waitForSelector('#player .pstage video', { timeout: 15000 }); await page.waitForTimeout(1800);
  R['player-' + key] = await box('#player .ptv'); const pr = await page.evaluate(() => { const r = document.querySelector('#player .pbtns').getBoundingClientRect(); return { x: Math.max(0, r.left - 8), y: Math.max(0, r.top - 8), width: Math.min(innerWidth, r.width + 16), height: r.height + 16 }; });
  await shot('player-buttons', pr); await page.screenshot({ path: OUT + 'icon-player-full-' + key + '.jpg', type: 'jpeg', quality: 80 });
  R['quiet-' + key] = await quietStats(page);
  await ctx.close();
}
writeFileSync(HERE + 'proof-icon-results.json', JSON.stringify(R, null, 1) + '\n'); console.log(JSON.stringify(R));
await b.close();
