// @pocTriage: (simplify-redteam stage 5, commit 4) WebKit check that a held title heart shows its pressed look: opens the first poster, waits out the heart's entrance, presses the mouse on the heart for 150 ms (moves off before release so no click toggles a favourite), reads the computed transform mid-press and again after release. quiet(context) runs inside launch().
// Usage: node claudedocs/research/2026-12-10-simplify-redteam/c5-heart-check.mjs    BASE defaults to http://127.0.0.1:8199
import { launch, tapSel, wait, rect } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const { b, page } = await launch('ipad');
const errors = []; page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
await page.goto(BASE + '/'); await wait(page, 3000);
await tapSel(page, '#grid .card');
await wait(page, 3000);   // the heart's entrance (pop-in) is 330 ms + 480 ms at --spd 2, plus the page enter
const heart = await rect(page, '.page h1 .heart');
const tf = () => page.evaluate(() => getComputedStyle(document.querySelector('.page h1 .heart')).transform);
const out = { view: await page.evaluate(() => document.body.dataset.view), before: await tf() };
await page.mouse.move(heart.x, heart.y); await page.mouse.down(); await wait(page, 150);
out.held = await tf();
await page.mouse.move(heart.x + 300, heart.y + 300); await page.mouse.up(); await wait(page, 1500);
out.after = await tf(); out.errors = errors;
out.pass = out.before === 'none' && out.held !== 'none' && out.after === 'none' && !errors.length;
console.log(JSON.stringify(out)); await b.close(); process.exit(out.pass ? 0 : 1);
