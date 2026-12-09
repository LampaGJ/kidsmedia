// @pocTriage: spike. Checks that the newest tile's glow follows the tile through the hold (shrink and shake) and the pop: the two rects are compared every frame while the classes the press code sets are applied by hand.
// WebKit (Playwright), seeded recents profile, a local test copy only; no secrets. usage: node hold.mjs <base url>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await browser.newContext({ viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
const page = await ctx.newPage();
await page.goto(base() + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(4500);
function base() { return process.argv[2]; }
const run = (cls, ms) => page.evaluate(([cls, ms]) => new Promise((res) => {
  const tile = document.querySelector('#strip .mini.latest'), di = document.querySelector('#nglow i'), out = []; tile.classList.add(...cls);
  const t0 = performance.now(), R = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; };
  const tick = () => { out.push(Math.max(...R(tile).map((v, i) => Math.abs(v - R(di)[i])))); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else { tile.classList.remove(...cls); res({ frames: out.length, maxDiff: +Math.max(...out).toFixed(3), endScale: +(R(tile)[2] / 53.328125).toFixed(3) }); } };
  requestAnimationFrame(tick);
}), [cls, ms]);
console.log('holding', JSON.stringify(await run(['holding'], 900)));
await page.waitForTimeout(800);
console.log('fired', JSON.stringify(await run(['fired'], 900)));
await browser.close();
