// @pocTriage: (simplify-redteam stage 5, commit 2) scratch WebKit check of the two input-path changes that Playwright can reach: (1) O01, the click of the tap that dismisses the tile menu must not open the poster under it; (2) the palm veto wiring, with a SYNTHETIC touchstart whose touch lists carry radius 60 (WebKit has no Touch constructor and Playwright's real contact radius cannot exceed 46, so the real palm path stays an iPad check).
// Usage: node c2-check.mjs [control]   control: serve app.js of b458c72 (before commit 2) instead of the working file, to show the click-through that O01 removes. BASE defaults to the dev server on :8199. Silent: launch() calls quiet(context).
import { launch, tapSel, wait, rect } from './stage2-verify-common.mjs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const CONTROL = process.argv[2] === 'control';
const { b, ctx, page, v } = await launch('ipad');
if (CONTROL) {
  const old = execFileSync('git', ['show', 'b458c72:web/app.js'], { maxBuffer: 64 * 1024 * 1024, cwd: fileURLToPath(new URL('../../../', import.meta.url)) }).toString();
  await ctx.route(/\/app\.js/, (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: old }));
}
const out = { engine: b.version(), control: CONTROL };
await page.goto(BASE + '/'); await wait(page, 2500);
await page.evaluate(async () => {
  const k = Object.keys(localStorage).find((x) => /^km\.v1\.p\..+\.state$/.test(x)) || 'km.v1.p.guest.state'; const st = JSON.parse(localStorage[k] || '{}');
  const lib = await (await fetch('/data/library.json')).json(); const now = Math.floor(Date.now() / 1000);
  [['movie', lib.movies[0]], ['movie', lib.movies[1]], ['show', lib.shows[0]], ['show', lib.shows[1]], ['show', lib.shows[2]]].forEach(([kind, r], i) => { st['recent:' + kind + ':' + r.id] = { v: { t: now - i * 60 }, at: Date.now() }; });
  localStorage[k] = JSON.stringify(st);
});
await page.reload(); await wait(page, 3500);
out.strip = await page.evaluate(() => document.querySelectorAll('#strip .mini').length);
// O01: long-press a recents tile (mouse hold: initGuard ignores a mouse), then touch outside at (60, v.height - 60) over a poster
await page.evaluate(() => window.scrollTo(0, 0)); await wait(page, 600);
const mini = await rect(page, '#strip .mini', 1);
await page.mouse.move(mini.x, mini.y); await page.mouse.down(); await wait(page, 800); await page.mouse.up(); await wait(page, 700);
out.menuOpen = await page.evaluate(() => !!document.querySelector('.tmenu.open'));
const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 30) : null; }, [60, v.height - 60]);
const h0 = await page.evaluate(() => location.hash);
await page.touchscreen.tap(60, v.height - 60); await wait(page, 1200);
out.dismiss = { under, menuGone: await page.evaluate(() => !document.querySelector('.tmenu.open')), hashBefore: h0, hashAfter: await page.evaluate(() => location.hash) };
out.dismiss.clickedThrough = out.dismiss.hashAfter !== out.dismiss.hashBefore;
// a tap right after, outside the 400 ms window, still works
await wait(page, 600);
await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 1500);
const h1 = await page.evaluate(() => location.hash); await tapSel(page, '#grid .card', 3); await wait(page, 1200);
out.laterTapOpens = (await page.evaluate(() => location.hash)) !== h1;
// palm wiring: a synthetic touchstart with radius 60 (first finger), then a programmatic click on a poster: dropped; a real tap afterwards: works
await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 1800);
const h2 = await page.evaluate(() => location.hash);
const palmClick = await page.evaluate(() => {
  const card = document.querySelector('#grid .card'), t = { identifier: 77, target: card, clientX: 100, clientY: 300, radiusX: 60, radiusY: 60 };   // WebKit has no Touch constructor: a plain Event carries the lists the listener reads
  const ts = new Event('touchstart', { bubbles: true, cancelable: true });
  for (const k of ['touches', 'targetTouches', 'changedTouches']) Object.defineProperty(ts, k, { value: [t] });
  card.dispatchEvent(ts);
  const ev = new MouseEvent('click', { bubbles: true, cancelable: true }); card.dispatchEvent(ev); return { defaultPrevented: ev.defaultPrevented };
});
await wait(page, 900);
out.palm = { hashBefore: h2, hashAfterPalmClick: await page.evaluate(() => location.hash), clickPrevented: palmClick.defaultPrevented };
out.palm.vetoed = out.palm.hashAfterPalmClick === h2 && out.palm.clickPrevented;
if (!CONTROL) { await tapSel(page, '#grid .card', 2); await wait(page, 1200); out.palm.realTapAfterwardsOpens = (await page.evaluate(() => location.hash)) !== h2; }
out.pass = CONTROL ? out.dismiss.clickedThrough === true : (out.menuOpen && out.dismiss.menuGone && !out.dismiss.clickedThrough && out.laterTapOpens && out.palm.vetoed && out.palm.realTapAfterwardsOpens);
console.log(JSON.stringify(out));
await b.close();
process.exit(out.pass ? 0 : 1);
