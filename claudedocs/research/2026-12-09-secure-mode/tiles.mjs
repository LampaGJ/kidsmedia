// @pocTriage: spike. Drives /secure's three-up status row in WebKit (Playwright) at the four device viewports with STUBBED browser facts (isSecureContext, DeviceMotionEvent.requestPermission, permissions.query,
// getUserMedia): the owner's three states, then the taps (orange motion and camera turn green, camera tracks are stopped, a red tap shows its sentence). Stubs are not a real iPad. Local test copy only; no secrets.
// usage: node tiles.mjs <base url> <out dir>
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const STUB = (mode) => `(() => {
  const mode = ${JSON.stringify(mode)};
  window.__stopped = 0; window.__gum = 0;
  Object.defineProperty(window, 'isSecureContext', { value: mode !== 'http', configurable: true });
  const perm = (mode === 'granted') ? 'granted' : 'prompt';
  const mk = () => { const f = function () {}; f.requestPermission = () => Promise.resolve(perm === 'granted' ? 'granted' : (window.__grant ? 'granted' : 'prompt')); return f; };
  window.DeviceMotionEvent = mk(); window.DeviceOrientationEvent = mk();
  window.DeviceMotionEvent.requestPermission = () => { window.__motionAsked = (window.__motionAsked || 0) + 1; window.__grant = true; return Promise.resolve('granted'); };
  Object.defineProperty(navigator, 'permissions', { value: { query: () => Promise.resolve({ state: window.__camGranted || mode === 'granted' ? 'granted' : 'prompt', onchange: null }) }, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => { window.__gum++; const tr = { stop() { window.__stopped++; } }; return Promise.resolve({ getTracks: () => [tr, tr] }); } }, configurable: true });
})();`;
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  res[name] = {};
  for (const mode of ['http', 'https', 'granted']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
    await ctx.addInitScript(STUB(mode));
    const page = await ctx.newPage();
    const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
    await page.route('https://kidsmedia.local/healthz', (r) => r.abort('failed'));
    await page.goto(base + '/secure'); await page.waitForTimeout(1500);
    const read = () => page.evaluate(() => ({ tiles: [...document.querySelectorAll('.tile')].map((t) => [t.dataset.state, t.querySelector('.w').textContent]), note: document.querySelector('#note').textContent }));
    const m = await page.evaluate(() => {
      let small = 99; for (const e of document.body.querySelectorAll('*')) { if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) small = Math.min(small, parseFloat(getComputedStyle(e).fontSize)); }
      const tiles = [...document.querySelectorAll('.tile')].map((t) => { const r = t.getBoundingClientRect(), w = t.querySelector('.w'); return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), wordFits: w.scrollWidth <= w.clientWidth + 1, ww: w.scrollWidth, cw: w.clientWidth, icon: Math.round(t.querySelector('svg').getBoundingClientRect().width) }; });
      return { sw: document.documentElement.scrollWidth, vw: innerWidth, small, tiles, h1: parseFloat(getComputedStyle(document.querySelector('h1')).fontSize), lead: !!document.querySelector('.lead'), sameRow: new Set(tiles.map((t) => t.top)).size === 1, minTarget: Math.min(...[...document.querySelectorAll('a, button')].map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.width, r.height); })) };
    });
    if (mode === 'granted') { await page.click('#t-motion'); await page.waitForTimeout(500); }   // iOS tells a page about motion only after the tap
    const r = { ...m, state: await read() };
    await page.screenshot({ path: `${out}/tiles-${name}-${mode}.jpg`, type: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: w, height: Math.min(h, 520) } });
    if (mode === 'http') {
      await page.click('#t-camera'); r.redTapNote = (await read()).note;
      await page.click('#t-shield'); r.redTapNote2 = (await read()).note;
      if (name === 'ipad-portrait') await page.screenshot({ path: `${out}/tiles-${name}-http-hint.jpg`, type: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: w, height: 520 } });
    }
    if (mode === 'https') {
      r.noteWhileOrange = (await read()).note;
      await page.click('#t-motion'); await page.waitForTimeout(400); r.afterMotion = (await read()).tiles; r.motionAsked = await page.evaluate(() => window.__motionAsked);
      await page.evaluate(() => { window.__camGranted = false; });
      await page.click('#t-camera'); await page.waitForTimeout(400); r.afterCamera = await read(); r.gum = await page.evaluate(() => [window.__gum, window.__stopped]);
      await page.click('#check'); await page.waitForTimeout(500); r.checkState = await page.evaluate(() => document.querySelector('#result').dataset.state);
      if (name === 'ipad-portrait') await page.screenshot({ path: `${out}/tiles-${name}-after-taps.jpg`, type: 'jpeg', quality: 82, clip: { x: 0, y: 0, width: w, height: 520 } });
    }
    r.errs = errs; res[name][mode] = r;
    await ctx.close();
  }
}
await browser.close();
writeFileSync(`${out}/tiles-checks.json`, JSON.stringify(res, null, 1));
for (const [n, v] of Object.entries(res)) for (const [md, r] of Object.entries(v)) console.log(n, md, JSON.stringify(r.state.tiles), 'sw', r.sw, r.vw, 'small', r.small, 'minTarget', Math.round(r.minTarget), 'fits', r.tiles.map((t) => t.wordFits).join(), 'ww/cw', r.tiles.map((t) => t.ww + '/' + t.cw).join(' '), 'icon', r.tiles[0].icon, 'sameRow', r.sameRow, 'lead', r.lead, 'errs', r.errs.length);
console.log(JSON.stringify({ http: res['ipad-portrait'].http.redTapNote + ' | ' + res['ipad-portrait'].http.redTapNote2, https: [res['ipad-portrait'].https.noteWhileOrange, res['ipad-portrait'].https.afterMotion, res['ipad-portrait'].https.motionAsked, res['ipad-portrait'].https.afterCamera, res['ipad-portrait'].https.gum, res['ipad-portrait'].https.checkState] }));
