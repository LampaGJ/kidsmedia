// @pocTriage: spike. Loads the /secure page at the four device viewports in WebKit (Playwright) against the live dev server, saves screenshots, and drives the Check button three ways
// (the https call answered, refused, never answered) by intercepting the request. Also checks overflow, touch target sizes, smallest text and the download link. Local test copy only; no secrets.
// usage: node shots.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.route('https://kidsmedia.local/healthz', (r) => r.abort('failed'));          // default: not trusted
  await page.goto(base + '/secure'); await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const els = [...document.querySelectorAll('a, button')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height) }; });
    let small = 99; for (const e of document.body.querySelectorAll('*')) { if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) small = Math.min(small, parseFloat(getComputedStyle(e).fontSize)); }
    return { sw: document.documentElement.scrollWidth, vw: innerWidth, h1: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), small, targets: els, dl: document.querySelector('#dl').getAttribute('href'), proto: document.querySelector('#proto').textContent, motion: document.querySelector('#motion').textContent, title: document.title };
  });
  await page.screenshot({ path: `${out}/secure-${name}.png`, fullPage: true });
  const r = { ...m, errs: [] };
  await page.click('#check'); await page.waitForTimeout(600);
  r.refused = await page.evaluate(() => ({ state: document.querySelector('#result').dataset.state, text: document.querySelector('#result').textContent }));
  if (name === 'ipad-portrait') {
    await page.screenshot({ path: `${out}/secure-ipad-portrait-red.png`, fullPage: true });
    await page.unroute('https://kidsmedia.local/healthz'); await page.route('https://kidsmedia.local/healthz', (rt) => rt.fulfill({ status: 200, contentType: 'text/plain', body: 'ok\n' }));
    await page.click('#check'); await page.waitForTimeout(600);
    r.answered = await page.evaluate(() => ({ state: document.querySelector('#result').dataset.state, text: document.querySelector('#result').textContent }));
    await page.screenshot({ path: `${out}/secure-ipad-portrait-green.png`, fullPage: true });
    await page.unroute('https://kidsmedia.local/healthz'); await page.route('https://kidsmedia.local/healthz', () => {});   // never answered
    const t0 = Date.now(); await page.click('#check'); await page.waitForFunction(() => document.querySelector('#result').dataset.state === 'bad', null, { timeout: 15000 });
    r.hangMs = Date.now() - t0;
  }
  r.errs = errs; res[name] = r;
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/checks.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res));
