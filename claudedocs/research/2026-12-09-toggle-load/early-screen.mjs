// @pocTriage: spike. What is on screen between the first paint and the library's arrival (library delayed 2 s): visible text, hidden state of #empty and #error, screenshot at 700 ms. Local test copy only.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await browser.newContext({ viewport: { width: 834, height: 1194 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.route(/library\.json/, async (r) => { await new Promise((x) => setTimeout(x, 2000)); r.continue(); });
await page.goto('http://localhost:8099/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(700);
const o = await page.evaluate(() => ({ empty: document.getElementById('empty').hidden, error: document.getElementById('error').hidden, loading: !!document.getElementById('loading'), grid: document.querySelectorAll('#grid .card').length, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 120) }));
writeFileSync(process.argv[2], await page.screenshot());
await page.waitForTimeout(2600);
o.after = await page.evaluate(() => ({ empty: document.getElementById('empty').hidden, error: document.getElementById('error').hidden, grid: document.querySelectorAll('#grid .card').length }));
console.log(JSON.stringify(o));
await browser.close();
