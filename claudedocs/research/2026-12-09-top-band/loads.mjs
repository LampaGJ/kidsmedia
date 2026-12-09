// @pocTriage: spike. The colour of the top rows of the page for every kind of load (first paint with script and stylesheet blocked, first visit, normal reload, calm reload after a pull to refresh, back-forward restore),
// at the four device viewports in WebKit (Playwright), with the recents profile seeded so the notch exists. Local test copy only; no secrets; prints JSON, saves the first 40 css px of each.
// usage: node loads.mjs <base url> <out dir> <tag>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, tag] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const col = (png, x, dpr, n = 12) => { const o = []; for (let y = 0; y < n; y++) o.push(execFileSync('magick', ['png:-', '-crop', '1x1+' + Math.round(x * dpr) + '+' + Math.round((y + 0.5) * dpr), '+repage', '-format', '%[fx:round(255*r)],%[fx:round(255*g)],%[fx:round(255*b)]', 'info:'], { input: png }).toString()); return o; };
const black = (rows) => rows.map((r) => (r.split(',').reduce((a, b) => a + +b, 0) <= 9 ? '#' : '.')).join('');
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  res[name] = {};
  const newCtx = async () => { const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]); return ctx; };
  const shot = async (key, page) => { const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: 40 } }); writeFileSync(`${out}/${tag}-${name}-${key}.png`, png); res[name][key] = { left4: black(col(png, 4, dpr)), mid: black(col(png, w / 2, dpr)), right4: black(col(png, w - 4, dpr)) }; };
  const url = () => base + '/?v=' + Math.random() + '&norec=2';
  { const ctx = await newCtx(), page = await ctx.newPage(); await page.route(/\/(app|lib|sfx)\.js|app\.css/, (r) => r.abort()); await page.goto(url(), { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(400); await shot('1-first-paint-no-script-no-css', page); await ctx.close(); }
  { const ctx = await newCtx(), page = await ctx.newPage(); await page.goto(url(), { waitUntil: 'commit' }); await page.waitForTimeout(80); await shot('2-first-visit-80ms', page); await page.waitForTimeout(4500); await shot('3-first-visit-loaded', page);
    await page.reload({ waitUntil: 'commit' }); await page.waitForTimeout(80); await shot('4-normal-reload-80ms', page); await page.waitForTimeout(4500); await shot('5-normal-reload-loaded', page);
    await page.evaluate(() => sessionStorage.setItem('km.v1.calm', String(Date.now()))); await page.reload({ waitUntil: 'commit' }); await page.waitForTimeout(80); await shot('6-calm-reload-80ms', page); await page.waitForTimeout(3000); await shot('7-calm-reload-loaded', page);
    await page.goto('http://localhost:8099/demo.html', { waitUntil: 'load' }); await page.goBack({ waitUntil: 'commit' }); await page.waitForTimeout(150); await shot('8-back-forward-150ms', page); await page.waitForTimeout(3500); await shot('9-back-forward-loaded', page);
    await ctx.close(); }
}
await browser.close();
console.log(JSON.stringify(res, null, 1));
