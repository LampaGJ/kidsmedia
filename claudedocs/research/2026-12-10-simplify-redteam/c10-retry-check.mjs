// @pocTriage: (simplify-redteam stage 5, commit 10) scratch WebKit check of C10: with app.js failing to load, the watchdog shows the #error panel; the Try again button (a <button> with onclick="location.reload()") reloads the page and the deep-link hash survives (an <a href="./"> would drop it). Prints one JSON line, exit 0 when the tap reloaded and the hash is unchanged.
// Usage: node c10-retry-check.mjs        BASE defaults to the dev server on :8199. Silent: launch() calls quiet(context).
import { launch, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const { b, ctx, page } = await launch('ipad');
await ctx.route(/\/app\.js/, (r) => r.abort());   // the module graph fails
await page.addInitScript(() => { try { sessionStorage.setItem('km.v1.heal', String(Date.now())); } catch (e) { /* none */ } });   // a heal was tried a moment ago: the watchdog goes straight to the error panel
let loads = 0; page.on('load', () => loads++);
await page.goto(BASE + '/#/show/some-show'); await wait(page, 2500);
const shown = await page.evaluate(() => { const e = document.getElementById('error'), r = document.getElementById('retry'); return { errorVisible: !!e && !e.hidden, retryTag: r && r.tagName, onclick: r && r.getAttribute('onclick'), boot: !!window.__kmBoot, hash: location.hash }; });
await page.evaluate(() => { window.__still = 1; });
const before = loads;
const r = await page.evaluate(() => { const e = document.getElementById('retry').getBoundingClientRect(); return { x: e.left + e.width / 2, y: e.top + e.height / 2 }; });
await page.touchscreen.tap(r.x, r.y); await wait(page, 2500);
const out = { engine: b.version(), shown, loadsBeforeTap: before, loadsAfterTap: loads, pageReloadedByTap: loads > before, flagSurvived: await page.evaluate(() => window.__still === 1).catch(() => 'navigated'), hashAfter: await page.evaluate(() => location.hash) };
out.pass = shown.errorVisible && shown.retryTag === 'BUTTON' && out.pageReloadedByTap && out.flagSurvived === false && out.hashAfter === '#/show/some-show';
console.log(JSON.stringify(out));
await b.close();
process.exit(out.pass ? 0 : 1);
