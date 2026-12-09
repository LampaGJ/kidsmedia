// @pocTriage spike: drives the pull-to-refresh spinner with synthetic touch events in WebKit (Playwright) at two device viewports; saves frames (pull, threshold, release past it at 0/120/300 ms, release short at 0/120/300 ms) and prints measurements.
// WebKit (Playwright) has no Touch constructor, so the events are plain Events carrying touches lists. Local test copy only; the reload is stubbed so the spin can be seen; no secrets. usage: node pull.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries({ 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2] })) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(4200);
  await page.evaluate(() => {
    window.__fired = 0; window.__kmRefresh = () => { window.__fired++; };
    window.__mk = (type, x, y) => { const tg = document.querySelector('#grid a'); const t = { identifier: 1, target: tg, clientX: x, clientY: y, pageX: x, pageY: y + scrollY, screenX: x, screenY: y }; const L = type === 'touchend' ? [] : [t]; const ev = new Event(type, { bubbles: true, cancelable: true }); for (const [k, v] of [['touches', L], ['targetTouches', L], ['changedTouches', [t]]]) Object.defineProperty(ev, k, { value: v }); tg.dispatchEvent(ev); };
    window.__pull = async (to) => { const r = document.querySelector('#grid a').getBoundingClientRect(); const x = r.left + r.width / 2; window.__x = x; window.__mk('touchstart', x, 60); for (let dy = 0; dy <= to; dy += 10) { window.__mk('touchmove', x, 60 + dy); await new Promise((r) => setTimeout(r, 16)); } window.__to = to; };
    window.__rel = () => window.__mk('touchend', window.__x, 60 + window.__to);
    window.__state = () => { const p = document.querySelector('#ptr'), r = p.getBoundingClientRect(), c = getComputedStyle(p); return { op: +(+c.opacity).toFixed(3), rot: c.rotate, cls: p.className, rect: [r.left, r.top, r.width, r.height].map((v) => +v.toFixed(1)), anims: document.getAnimations().filter((a) => a.effect.target.id === 'ptr').map((a) => a.animationName || a.transitionProperty) }; };
  });
  const clip = { x: 0, y: 0, width: w, height: Math.min(h, 360) };
  const snap = async (k) => { writeFileSync(`${out}/pull-${name}-${k}.png`, await page.screenshot({ clip })); };
  res[name] = {};
  res[name].before = await page.evaluate(() => window.__state());
  await page.evaluate(() => window.__pull(20)); res[name].inDeadZone = await page.evaluate(() => window.__state());
  await page.evaluate(() => window.__mk('touchend', window.__x, 80));
  await page.waitForTimeout(500);
  await page.evaluate(() => window.__pull(90)); res[name].pull90 = await page.evaluate(() => window.__state()); await snap('1-pull-90');
  await page.evaluate(() => { for (let dy = 100; dy <= 170; dy += 10) window.__mk('touchmove', window.__x, 60 + dy); window.__to = 170; }); res[name].pull170 = await page.evaluate(() => window.__state()); await snap('2-threshold-170');
  const t0 = Date.now(); await page.evaluate(() => window.__rel());
  for (const [k, ms] of [['3-release-0ms', 0], ['4-release-120ms', 120], ['5-release-300ms', 300]]) { const wait = ms - (Date.now() - t0); if (wait > 0) await page.waitForTimeout(wait); await snap(k); res[name]['rel' + ms] = await page.evaluate(() => window.__state()); }
  res[name].fired = await page.evaluate(() => window.__fired);
  await page.waitForTimeout(1500);
  // a second pull while spinning does nothing
  await page.evaluate(() => window.__pull(200)); await page.evaluate(() => window.__rel()); res[name].firedAfterSecond = await page.evaluate(() => window.__fired);
  await ctx.close();
  // short release on a fresh page
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx2.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
  const p2 = await ctx2.newPage(); await p2.goto(base + '/?v=' + Math.random() + '&norec=2'); await p2.waitForTimeout(4200);
  await p2.evaluate(() => { window.__fired = 0; window.__kmRefresh = () => { window.__fired++; }; });
  await p2.evaluate(() => { window.__mk = (type, x, y) => { const tg = document.querySelector('#grid a'); const t = { identifier: 1, target: tg, clientX: x, clientY: y, pageX: x, pageY: y + scrollY, screenX: x, screenY: y }; const L = type === 'touchend' ? [] : [t]; const ev = new Event(type, { bubbles: true, cancelable: true }); for (const [k, v] of [['touches', L], ['targetTouches', L], ['changedTouches', [t]]]) Object.defineProperty(ev, k, { value: v }); tg.dispatchEvent(ev); }; });
  await p2.evaluate(async () => { const r = document.querySelector('#grid a').getBoundingClientRect(); window.__x = r.left + r.width / 2; window.__mk('touchstart', window.__x, 60); for (let dy = 0; dy <= 110; dy += 10) { window.__mk('touchmove', window.__x, 60 + dy); await new Promise((r) => setTimeout(r, 16)); } });
  const snap2 = async (k) => writeFileSync(`${out}/pull-${name}-${k}.png`, await p2.screenshot({ clip }));
  await snap2('6-short-110'); const t1 = Date.now(); await p2.evaluate(() => window.__mk('touchend', window.__x, 170));
  const st = () => p2.evaluate(() => { const p = document.querySelector('#ptr'), c = getComputedStyle(p); return { op: +(+c.opacity).toFixed(3), cls: p.className }; });
  res[name].short = {};
  for (const [k, ms] of [['7-short-0ms', 0], ['8-short-120ms', 120], ['9-short-300ms', 300]]) { const wait = ms - (Date.now() - t1); if (wait > 0) await p2.waitForTimeout(wait); await snap2(k); res[name].short[ms] = await st(); }
  res[name].shortFired = await p2.evaluate(() => window.__fired);
  await ctx2.close();
}
await browser.close();
console.log(JSON.stringify(res, null, 1));
