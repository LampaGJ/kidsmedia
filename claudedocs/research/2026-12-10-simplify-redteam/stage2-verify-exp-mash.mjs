// @pocTriage: (simplify-redteam stage 2 verifier) throwaway measurement script, reads the running app in Playwright WebKit and writes its own result json; becomes evidence in the research folder, not a pipeline step.
// Stage 2 verifier, experiment (a): the mash lock (web/app.js 1634-1643). Two taps a gap apart; was the second click swallowed?
// quiet(context) is called inside launch() right after the context is created.
import { launch, tapSel, wait, BASE } from './common.mjs';
import { writeFileSync } from 'node:fs';
const INIT = `(() => { window.__C = []; const d = (e) => { const t = e.target; return (t.tagName || '').toLowerCase() + (t.className && t.className.baseVal === undefined && t.className ? '.' + String(t.className).trim().split(/\\s+/).join('.') : ''); };
  addEventListener('click', (e) => window.__C.push({ k: 'cap', t: d(e), at: performance.now() }), true);
  addEventListener('click', (e) => window.__C.push({ k: 'bub', t: d(e), at: performance.now(), dp: e.defaultPrevented }), false); })();`;
const { b, ctx, page } = await launch('ipad', INIT);
const FIX = process.env.FIX === '1';
if (FIX) await ctx.route(/\/app\.js/, async (route) => { const res = await route.fetch(); let t = await res.text(); const old = "    if (!tapAllowed(ts)) { e.preventDefault(); e.stopImmediatePropagation(); return; }\n    const now = performance.now();"; if (!t.includes(old)) throw new Error('anchor missing'); t = t.replace(old, "    if (!tapAllowed(ts)) { e.preventDefault(); e.stopImmediatePropagation(); return; }\n    if (t.closest('.seg-label, .seg-arrow, .smitem, #tabs button, #searchBtn, #sx, .heart, .pill')) return;\n    const now = performance.now();"); await route.fulfill({ response: res, body: t }); });
const out = { engine: b.version(), cases: [] };
const reset = async (hash = '#/') => { await page.goto(BASE + '/'); await wait(page, 2500); if (hash !== '#/') { await page.evaluate((h) => { location.hash = h; }, hash); await wait(page, 2200); } await page.evaluate(() => { window.__C = []; }); };
const CASES = [
  ['sort arrow twice', '#/', '.seg-arrow', '.seg-arrow'],
  ['tab Shows then tab Movies', '#/', '#tabs button[data-tab="shows"]', '#tabs button[data-tab="movies"]'],
  ['sort label then row', '#/', '.seg-label', '.smitem:not(.sel)'],
  ['heart twice', '#/show/s-bluey', '.heart', '.heart'],
  ['search button then close x', '#/', '#searchBtn', '#sx'],
  ['NAV back then poster', '#/show/s-bluey', '.round.back', '#grid .card'],
  ['NAV poster then back', '#/', '#grid .card', '.round.back'],
];
const GAPS = process.env.GAPS ? process.env.GAPS.split(',').map(Number) : [100, 250, 340, 400, 600];
const RUNS = Number(process.env.RUNS || 3);
for (const [name, hash, a, bsel] of CASES) {
  for (const gap of GAPS) {
    let swallowed = 0;
    for (let i = 0; i < RUNS; i++) {
      await reset(hash);
      await tapSel(page, a); await wait(page, Math.max(1, gap - 20));
      await tapSel(page, bsel, 0);
      await wait(page, 700);
      const C = await page.evaluate(() => window.__C);
      const caps = C.filter((c) => c.k === 'cap'), bubs = C.filter((c) => c.k === 'bub');
      if (caps.length >= 2 && bubs.length < caps.length) swallowed++;
      if (i === 0) out.cases.push({ name, gap, sample: { caps: caps.map((c) => c.t + '@' + c.at.toFixed(0)), bubs: bubs.map((c) => c.t + (c.dp ? '(dp)' : '')), gapMeasured: caps.length > 1 ? +(caps[1].at - caps[0].at).toFixed(0) : null } });
    }
    out.cases.push({ name, gap, runs: RUNS, secondClickSwallowed: swallowed });
    console.log(name, gap, swallowed + '/' + RUNS);
  }
}
writeFileSync(FIX ? '/tmp/verify-km/exp-mash-fix.json' : '/tmp/verify-km/exp-mash.json', JSON.stringify(out, null, 1));
await b.close();
