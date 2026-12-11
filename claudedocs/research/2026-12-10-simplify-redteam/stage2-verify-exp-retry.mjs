// @pocTriage: (simplify-redteam stage 2 verifier) throwaway check: with app.js failing to load, does the watchdog's Try again button do anything, and does an anchor to ./ in its place reload the page.
import { webkit, quiet, BASE } from './common.mjs';
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const run = async (variant) => {
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true }); await quiet(ctx);
  await ctx.route(/\/app\.js/, (r) => r.abort());          // the module graph fails
  if (variant === 'anchor') await ctx.route(/\/(index\.html)?(\?.*)?$/, async (route) => { const res = await route.fetch(); let t = await res.text(); t = t.replace('<button id="retry" class="big">Try again</button>', '<a id="retry" class="big" href="./">Try again</a>'); await route.fulfill({ response: res, body: t }); });
  const page = await ctx.newPage();
  let loads = 0; page.on('load', () => loads++);
  await page.addInitScript(() => { try { sessionStorage.setItem('km.v1.heal', String(Date.now())); } catch (e) { /* none */ } });   // a heal was tried a moment ago: the watchdog goes straight to show()
  await page.goto(BASE + '/'); await page.waitForTimeout(2500);
  const shown = await page.evaluate(() => { const e = document.getElementById('error'), r = document.getElementById('retry'); return { errorVisible: !!e && !e.hidden, retryTag: r && r.tagName, boot: !!window.__kmBoot }; });
  await page.evaluate(() => { window.__still = 1; });
  const before = loads;
  const r = await page.evaluate(() => { const e = document.getElementById('retry').getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + e.height / 2 }; });
  await page.touchscreen.tap(r.x, r.y); await page.waitForTimeout(2500);
  const still = await page.evaluate(() => window.__still === 1).catch(() => 'navigated');
  console.log(variant, JSON.stringify({ shown, loadsBeforeTap: before, loadsAfterTap: loads, pageReloadedByTap: loads > before, flagSurvived: still }));
  await ctx.close();
};
await run('button'); await run('anchor');
await b.close();
