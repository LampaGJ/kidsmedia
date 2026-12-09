// @pocTriage: spike. Samples the footer toggle's geometry on every animation frame during the first 2.5 s of a load (pill, two buttons, two labels, two emoji, the --tp value) and the layout-shift entries,
// in WebKit (Playwright) at the four device viewports; prints each distinct change with its time. Local test copy only; no secrets.
// usage: node toggle-shift.mjs <base url> <out json>
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { webkit } = require('/private/tmp/eng-draft-443/node_modules/playwright-core');
const [base, out, delay] = process.argv.slice(2);
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 3], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 3] };
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true });
  await ctx.addInitScript(([k, raw]) => {
    try { localStorage.setItem('km.v1.device', JSON.stringify('ipad')); localStorage.setItem(k, raw); } catch (e) {}
    window.__samples = []; window.__shifts = []; const t0 = performance.now();
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__shifts.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4) }); }).observe({ type: 'layout-shift', buffered: true }); } catch (e) { window.__shifts.push('unsupported'); }
    const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => +v.toFixed(2)); };
    let last = '';
    const tick = () => {
      const tabs = document.getElementById('tabs'), b = tabs ? [...tabs.querySelectorAll('button')] : [];
      const rec = { tabs: R(tabs), b0: R(b[0]), b1: R(b[1]), l0: R(b[0] && b[0].querySelector('.lbl')), l1: R(b[1] && b[1].querySelector('.lbl')), e0: R(b[0] && b[0].querySelector('.e')), e1: R(b[1] && b[1].querySelector('.e')), tp: tabs ? getComputedStyle(tabs).getPropertyValue('--tp').trim() : null, pressed: b.map((x) => x.getAttribute('aria-pressed')).join(''), op: tabs ? getComputedStyle(tabs).opacity : null };
      const s = JSON.stringify(rec);
      if (s !== last) { last = s; window.__samples.push({ t: Math.round(performance.now() - t0), ...rec }); }
      if (performance.now() - t0 < 2800) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [seed.key, seed.backup]);
  const page = await ctx.newPage();
  if (delay) await page.route(/\/data\/library\.json|library\.json/, async (r) => { await new Promise((x) => setTimeout(x, +delay)); r.continue(); });
  await page.goto(base + '/?v=' + Math.random() + '&norec=2');
  await page.waitForTimeout(3300);
  res[name] = await page.evaluate(() => ({ samples: window.__samples, shifts: window.__shifts }));
  await ctx.close();
}
await browser.close();
writeFileSync(out, JSON.stringify(res));
for (const [k, v] of Object.entries(res)) {
  console.log(k, 'distinct states', v.samples.length, 'layout-shifts', JSON.stringify(v.shifts));
  let prev = null;
  for (const s of v.samples) { const d = prev ? Object.keys(s).filter((x) => x !== 't' && JSON.stringify(s[x]) !== JSON.stringify(prev[x])) : ['first']; console.log('  t=' + s.t, d.join(','), 'tp=' + s.tp, 'b0=' + JSON.stringify(s.b0), 'l0=' + JSON.stringify(s.l0), 'e0=' + JSON.stringify(s.e0)); prev = s; }
}
