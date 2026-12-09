// @pocTriage spike: measures what colour the very top rows of the page are, at load (JS blocked), after load, with and without recents, on a detail page, with search open and scrolled,
// at the four device viewports, in WebKit (Playwright). Local test copy only; no secrets; writes JSON to stdout and screenshots to the folder given.
// usage: node band.mjs <base url> <out dir> <tag>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, tag] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SIZES = { 'iphone-portrait': [393, 852, 3, true], 'ipad-portrait': [834, 1194, 2, true], 'ipad-landscape': [1180, 820, 2, true], 'iphone-landscape': [844, 390, 3, true] };
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));      // a profile with recents (the Simulator's), key + raw state
const rows = (png, x, dpr) => {
  // the colour of the first 12 CSS px at css column x, one value per css px: r,g,b of the device pixel in the middle of each css px
  const o = [];
  for (let y = 0; y < 12; y++) {
    const px = Math.round(x * dpr), py = Math.round((y + 0.5) * dpr);
    const t = execFileSync('magick', ['png:-', '-crop', '1x1+' + px + '+' + py, '+repage', '-format', '%[fx:round(255*r)],%[fx:round(255*g)],%[fx:round(255*b)]', 'info:'], { input: png }).toString();
    o.push(t);
  }
  return o;
};
const res = {};
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });   // the installed WebKit build; the library's own default build is not downloaded
for (const [name, [w, h, dpr, mobile]] of Object.entries(SIZES)) {
  res[name] = {};
  const mk = async (recents, blockJs) => {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: mobile, hasTouch: true });
    if (recents) await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
    const page = await ctx.newPage();
    if (blockJs) await page.route(/\/(app|lib|sfx)\.js/, (r) => r.abort());
    return { ctx, page };
  };
  const snap = async (key, page, extra = {}) => {
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: 40 } });
    writeFileSync(`${out}/${tag}-${name}-${key}.png`, png);
    const meta = await page.evaluate(() => { const b = document.querySelector('#topband'); const cs = b && getComputedStyle(b); return { band: b ? { display: cs.display, vis: cs.visibility, h: cs.height, parent: b.parentElement.tagName + '#' + b.parentElement.id, bg: cs.backgroundColor, z: cs.zIndex, rect: (() => { const r = b.getBoundingClientRect(); return [r.top, r.height]; })() } : null, view: document.body.dataset.view, notch: document.body.dataset.notch, theme: [...document.querySelectorAll('meta[name=theme-color]')].map((m) => m.content + '|' + (m.media || '')) }; });
    res[name][key] = { ...meta, left4: rows(png, 4, dpr), mid: rows(png, w * 0.5, dpr), ...extra };
  };
  { const { ctx, page } = await mk(false, true); await page.goto(base + '/?v=' + Math.random(), { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(600); await snap('1-static-before-js', page); await ctx.close(); }
  { const { ctx, page } = await mk(false, false); await page.goto(base + '/?v=' + Math.random() + '&norec=1'); await page.waitForTimeout(3500); await snap('2-home-no-recents', page); await page.evaluate(() => scrollTo(0, 500)); await page.waitForTimeout(500); await snap('3-home-no-recents-scrolled', page); await ctx.close(); }
  { const { ctx, page } = await mk(true, false); await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(4000); await snap('4-home-recents', page);
    await page.evaluate(() => { location.hash = '#/movie/m-aladdin'; }); await page.waitForTimeout(1800); await snap('5-detail-movie', page);
    await page.evaluate(() => { location.hash = '#/'; }); await page.waitForTimeout(1500); await page.evaluate(() => document.querySelector('#searchBtn').click()); await page.waitForTimeout(1600); await snap('6-search-open', page); await ctx.close(); }
}
await browser.close();
console.log(JSON.stringify(res));
