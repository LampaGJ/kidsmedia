// @pocTriage: (#103) a tap on the blank, hidden controls layer at the screen centre (where the big Play button sits): the controls must show, the play state must not change, and the next deliberate tap on the Play button must still work.
// Playwright WebKit, quiet() on the context. Usage: node centre-check.mjs <baseUrl> <tag> [outDir]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8731', TAG = process.argv[3] || 'run';
const OUT = process.argv[4] || fileURLToPath(new URL('./', import.meta.url));
const SIZES = { 'ipad-landscape': [1180, 820, 2], 'iphone-portrait': [393, 852, 3] };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const R = { tag: TAG, base: BASE, sizes: {} };
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__c = []; document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button, .pctl'); window.__c.push(b ? (b.classList.contains('bigplay') ? 'bigplay' : b.className) : e.target.tagName); }, true); });
  await page.goto(BASE + '/?norec=2'); await page.waitForTimeout(1800);
  await page.evaluate(() => { location.hash = '#/play/' + encodeURIComponent('Movies/Test/Test.mp4'); });
  await page.waitForFunction(() => { const v = document.querySelector('.pstage video'); return v && v.readyState >= 3; }, null, { timeout: 20000 }); await page.waitForTimeout(500);
  const st = () => page.evaluate(() => ({ paused: document.querySelector('.pstage video').paused, show: document.querySelector('.pctl').dataset.show }));
  const hidden = async () => { if ((await st()).paused) { await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(400); } await page.waitForFunction(() => document.querySelector('.pctl').dataset.show === '0', null, { timeout: 12000 }); await page.waitForTimeout(450); await page.evaluate(() => { window.__c.length = 0; }); };
  const S = (R.sizes[name] = {});
  // 1. a real tap at the centre while hidden
  await hidden(); const s0 = await st(); await page.touchscreen.tap(Math.round(w / 2), Math.round(h / 2)); await page.waitForTimeout(500);
  const s1 = await st(), clicks1 = await page.evaluate(() => [...window.__c]);
  S.realTapHidden = { before: s0, after: s1, clickLandedOn: clicks1, controlsShown: s1.show === '1', playStateUnchanged: s0.paused === s1.paused };
  // 2. the next deliberate tap on the Play button works (it pauses)
  await page.evaluate(() => { window.__c.length = 0; }); await page.touchscreen.tap(Math.round(w / 2), Math.round(h / 2)); await page.waitForTimeout(400);
  const s2 = await st(); S.secondTapOnPlayButton = { after: s2, clickLandedOn: await page.evaluate(() => [...window.__c]), paused: s2.paused, ok: s2.paused === true };
  // 3. a held press (a pointer press of 120 ms, then release and click on whatever is under the finger) at the centre while hidden
  await hidden(); const h0 = await st();
  await page.evaluate(async ([x, y]) => {
    const tgt = document.elementFromPoint(x, y), o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 52, pointerType: 'touch', isPrimary: true, width: 40, height: 40, button: 0 };
    tgt.dispatchEvent(new PointerEvent('pointerdown', { ...o, buttons: 1 })); await new Promise((r) => setTimeout(r, 120));
    const up = document.elementFromPoint(x, y); up.dispatchEvent(new PointerEvent('pointerup', { ...o, buttons: 0 }));
    up.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0 }));
  }, [Math.round(w / 2), Math.round(h / 2)]);
  await page.waitForTimeout(400); const h1 = await st();
  S.heldPressHidden = { before: h0, after: h1, clickLandedOn: await page.evaluate(() => [...window.__c]), controlsShown: h1.show === '1', playStateUnchanged: h0.paused === h1.paused };
  await ctx.close();
}
await b.close();
writeFileSync(OUT + `centre-${TAG}.json`, JSON.stringify(R, null, 1)); console.log(JSON.stringify(R));
