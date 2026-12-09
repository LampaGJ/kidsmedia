// @pocTriage spike: frames of the notch drop-in (slowed 10x through --spd) at the four device viewports in WebKit (Playwright), with 3x zoom crops of the strip / notch join on both sides; the strip must never move.
// Local test copy only; no secrets. usage: node drop.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, only] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const info = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  if (only && name !== only) continue;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('--spd', '10')); window.__starts = []; addEventListener('animationstart', (e) => window.__starts.push(e.animationName + '@' + e.target.className), true); }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  await page.goto(base + '/?v=' + Math.random() + '&norec=2');
  await page.waitForFunction(() => document.querySelector('#strip') && document.querySelector('#strip').classList.contains('arrive'), null, { timeout: 15000 }).catch(() => {});
  const g = await page.evaluate(() => { const s = document.querySelector('#sortHost .sortseg').getBoundingClientRect(), b = document.querySelector('#finder').getBoundingClientRect(), t = document.querySelector('#topband').getBoundingClientRect(); return { cxL: s.right - (s.bottom - s.top) / 2, cxR: b.left + (b.bottom - b.top) / 2, band: t.height, mode: document.querySelector('#strip').dataset.mode }; });
  info[name] = { ...g, frames: [] };
  for (let k = 0; k < 12; k++) {
    const t = await page.evaluate(() => ({ tr: getComputedStyle(document.querySelector('#strip')).transform, band: document.querySelector('#topband').getBoundingClientRect().top + '/' + getComputedStyle(document.querySelector('#topband')).transform }));
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: 150 } }); writeFileSync(`${out}/drop-${name}-${String(k).padStart(2, '0')}.png`, png);
    info[name].frames.push(t);
    if (g.mode === 'gap') for (const [side, cx] of [['L', g.cxL], ['R', g.cxR]]) { const x = Math.max(0, Math.round((cx - 60) * dpr)), cw = Math.round(120 * dpr); execFileSync('magick', ['png:-', '-crop', `${cw}x${Math.round(60 * dpr)}+${x}+0`, '+repage', '-filter', 'point', '-resize', '300%', `${out}/zoom-${name}-${String(k).padStart(2, '0')}-${side}.png`], { input: png }); }
    await page.waitForTimeout(900);
  }
  info[name].starts = await page.evaluate(() => window.__starts.filter((s) => /notch|drop-in/.test(s)).length + ' of notch-drop/drop-in; ' + window.__starts.filter((s) => /notch-drop/.test(s)).length + ' notch-drop');
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(info));
