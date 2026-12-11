// @pocTriage: (simplify-redteam stage 5) the mash-lock experiment of stage2-verify-exp-mash.mjs as a repeatable check for commit 1: two taps a gap apart in Playwright WebKit; was the second click swallowed by the capture guard in web/app.js (initGuard)?
// A copy of stage2-verify-exp-mash.mjs with: the import from ./stage2-verify-common.mjs (quiet(context) runs inside launch()), the FIX route removed (the fix is in web/app.js now), one more case (#searchBtn twice, which must stay locked), pollable progress, and OUT for the result path.
// Usage: BASE=http://127.0.0.1:8199 GAPS=100,250,400 RUNS=2 node claudedocs/research/2026-12-10-simplify-redteam/mash-check.mjs
// Expect after commit 1: the five toggle pairs swallow 0 of RUNS at every gap; the navigation pairs (back then poster, poster then back) and searchBtn twice swallow RUNS of RUNS at 100 and 250 ms and 0 at 400 ms.
import { launch, tapSel, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const INIT = `(() => { window.__C = []; const d = (e) => { const t = e.target; return (t.tagName || '').toLowerCase() + (t.className && t.className.baseVal === undefined && t.className ? '.' + String(t.className).trim().split(/\\s+/).join('.') : ''); };
  addEventListener('click', (e) => window.__C.push({ k: 'cap', t: d(e), at: performance.now() }), true);
  addEventListener('click', (e) => window.__C.push({ k: 'bub', t: d(e), at: performance.now(), dp: e.defaultPrevented }), false); })();`;
const { b, page } = await launch('ipad', INIT);
const out = { engine: b.version(), cases: [] };
const reset = async (hash = '#/') => { await page.goto(BASE + '/'); await wait(page, 2500); if (hash !== '#/') { await page.evaluate((h) => { location.hash = h; }, hash); await wait(page, 2200); } await page.evaluate(() => { window.__C = []; }); };
const CASES = [
  ['sort arrow twice', '#/', '.seg-arrow', '.seg-arrow', 'toggle'],
  ['tab Shows then tab Movies', '#/', '#tabs button[data-tab="shows"]', '#tabs button[data-tab="movies"]', 'toggle'],
  ['sort label then row', '#/', '.seg-label', '.smitem:not(.sel)', 'toggle'],
  ['heart twice', '#/show/s-bluey', '.heart', '.heart', 'toggle'],
  ['search button then close x', '#/', '#searchBtn', '#sx', 'toggle'],
  ['NAV back then poster', '#/show/s-bluey', '.round.back', '#grid .card', 'nav'],
  ['NAV poster then back', '#/', '#grid .card', '.round.back', 'nav'],
  ['search button twice', '#/', '#searchBtn', '#searchBtn', 'nav'],
];
const GAPS = process.env.GAPS ? process.env.GAPS.split(',').map(Number) : [100, 250, 340, 400, 600];
const RUNS = Number(process.env.RUNS || 3);
const p = progress('mash-check', { dir: '/tmp/verify-km/.progress', total: CASES.length * GAPS.length * RUNS, everyN: 1 });
let done = 0, bad = 0;
for (const [name, hash, a, bsel, kind] of CASES) {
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
      p.tick(++done, { found: bad });
    }
    const want = kind === 'toggle' ? 0 : gap < 400 ? RUNS : 0;
    const ok = swallowed === want;
    if (!ok) bad++;
    out.cases.push({ name, kind, gap, runs: RUNS, secondClickSwallowed: swallowed, expected: want, ok });
    console.log(ok ? 'ok  ' : 'BAD ', name, gap, swallowed + '/' + RUNS);
  }
}
out.bad = bad;
const OUT = process.env.OUT || '/tmp/verify-km/mash-check.json';
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out, null, 1));
p.done({ bad });
await b.close();
process.exit(bad ? 1 : 0);
