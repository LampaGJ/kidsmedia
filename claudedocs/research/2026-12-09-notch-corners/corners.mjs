// @pocTriage: spike. The notch's bottom corner radius against the corner buttons' radius at the four device viewports in WebKit (Playwright): the radius read from the notch's clip-path (or the row's computed border-radius),
// the buttons' height / 2, the leftmost and rightmost recent and the Play triangle against the curve (px), and 3x zoom crops of each bottom corner next to the neighbouring button. Local test copy only; no secrets.
// usage: node corners.mjs <base url> <out dir> <tag>
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, tag] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => { try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {} }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(5000);
  const m = await page.evaluate(() => {
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
    const strip = document.querySelector('#strip'), cs = getComputedStyle(strip), sort = document.querySelector('#sortHost .sortseg'), bar = document.querySelector('#finder');
    const minis = [...strip.querySelectorAll('.mini')].map(R), play = strip.querySelector('.stplay');
    const clip = strip.style.clipPath || cs.clipPath || '';
    const arcs = [...clip.matchAll(/A\s*([\d.]+)\s+([\d.]+)\s+0\s+0\s+1\s+([\d.-]+)\s+([\d.-]+)/g)].map((x) => ({ r: +x[1], to: [+x[3], +x[4]] }));
    return { mode: strip.dataset.mode, clip: clip.slice(0, 400), bottomCornerRadii: arcs.map((a) => a.r), rowRadius: cs.borderBottomLeftRadius + ' / ' + cs.borderBottomRightRadius, rowRadiusTop: cs.borderTopLeftRadius, strip: R(strip), sort: R(sort), bar: R(bar), minis, play: R(play), sortRadiusComputed: getComputedStyle(sort).borderTopLeftRadius, barRadiusComputed: getComputedStyle(bar).borderTopLeftRadius };
  });
  res[name] = { ...m, buttonRadius: Math.min(m.sort.h, m.sort.w) / 2 };
  // crops: left and right bottom corners with the neighbouring button, 3x
  const full = await page.screenshot({ clip: { x: 0, y: 0, width: w, height: Math.min(h, 260) } });
  writeFileSync(`${out}/${tag}-${name}-full.png`, full);
  const S = dpr;
  const leftX = m.mode === 'gap' ? m.sort.l : m.strip.l, rightX = m.mode === 'gap' ? m.bar.r : m.strip.r;
  const cropW = m.mode === 'gap' ? 190 : 120, y0 = Math.max(0, m.sort.t - 6), cropH = Math.round((m.mode === 'gap' ? m.strip.b : m.strip.b) - y0 + 8);
  const lx = Math.max(0, Math.round(leftX * S)), rx = Math.max(0, Math.round((rightX - cropW) * S));
  try {
    for (const [side, x] of [['L', lx], ['R', rx]]) {
      const big = await page.screenshot({ clip: { x: x / S, y: y0, width: cropW, height: cropH } });
      execFileSync('magick', ['png:-', '-filter', 'point', '-resize', String(Math.round(300 / S)) + '%', `${out}/${tag}-${name}-${side}-3x.png`], { input: big });
    }
  } catch (e) { res[name].cropError = String(e).slice(0, 120); }
  await ctx.close();
}
await browser.close();
writeFileSync(`${out}/${tag}.json`, JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, v.mode, 'button radius', v.buttonRadius, '(computed ' + v.sortRadiusComputed + ' / ' + v.barRadiusComputed + ')', 'notch bottom radii', JSON.stringify(v.bottomCornerRadii), 'row', v.rowRadius, 'notch h', Math.round(v.strip.h));
