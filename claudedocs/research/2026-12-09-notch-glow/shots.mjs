// @pocTriage: spike. Screenshots of the notch with the newest tile's gold ring and glow at the four device viewports in WebKit (Playwright), the seeded recents profile, plus the
// taps-go-through and scrollWidth checks. Local test copy only; no secrets. usage: node shots.mjs <base url> <out dir> <tag> [size filter]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, tag, only] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  if (only && !name.includes(only)) continue;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(4500);
  const m = await page.evaluate(() => {
    const first = document.querySelector('#strip .mini.latest'), r = first.getBoundingClientRect(), g = document.querySelector('#nglow'), di = g.querySelector('i').getBoundingClientRect();
    const latest = document.querySelectorAll('#strip .mini.latest').length, minis = document.querySelectorAll('#strip .mini').length;
    // a tap on the glow just outside the tile goes through to what is under it (a poster or the notch), never to the overlay
    const probe = (x, y) => { const e = document.elementFromPoint(x, y); return e ? (e.id || e.className || e.tagName).toString().slice(0, 40) : null; };
    const outPts = [[r.left - 6, r.top + r.height / 2], [r.left + r.width / 2, r.top - 6], [r.right + 6, r.top + r.height / 2], [r.left + r.width / 2, r.bottom + 6], [r.left + r.width / 2, r.bottom + 20]];
    return { r: { l: r.left, t: r.top, w: r.width, h: r.height }, di: { l: di.left, t: di.top, w: di.width, h: di.height }, latest, minis, glowMode: g.dataset.on, sw: document.documentElement.scrollWidth, vw: innerWidth,
      probes: outPts.map(([x, y]) => probe(x, y)), centre: probe(r.left + r.width / 2, r.top + r.height / 2), band: getComputedStyle(document.querySelector('#topband')).zIndex, gz: getComputedStyle(g).zIndex, gpe: getComputedStyle(g).pointerEvents };
  });
  res[name] = { ...m, errs };
  await page.screenshot({ path: `${out}/${tag}-${name}.png`, clip: { x: 0, y: 0, width: w, height: name === 'iphone-portrait' ? 330 : 240 } });
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/${tag}-checks.json`, JSON.stringify(res, null, 1));
console.log(JSON.stringify(res));
