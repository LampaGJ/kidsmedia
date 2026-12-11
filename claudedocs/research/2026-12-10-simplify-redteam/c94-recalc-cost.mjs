// @pocTriage: (simplify-redteam, issue #94) style-recalculation cost of the two ways to make --spd overridable on one element, on the 129-card home, in Playwright WebKit (quiet(context) runs inside launch()). Three stylesheets are served through context.route() and nothing in the repo is touched:
//   head = the stylesheet at HEAD (a80b4a8): tokens on :root with var(--spd) inside (the layout that cannot be overridden locally)
//   a    = HEAD with every scaled token moved to a `*, ::before, ::after` rule (option a)
//   b    = web/app.css as it is on disk: real tokens on :root, calc(var(--dur-x) * var(--spd)) at each use (option b)
// Per run: N writes of --spd on :root (every write changes the value of every dependent calc), each followed by a forced style flush (getComputedStyle of the last poster); then N writes of an unrelated custom property on :root (every element's inherited custom properties are re-resolved).
// Usage: node c94-recalc-cost.mjs [--runs 5] [--n 300] [--out results-94-recalc.json]     BASE defaults to http://127.0.0.1:8199 (tools/dev-live.sh)
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg('runs', 5)), N = Number(arg('n', 300));
const HERE = fileURLToPath(new URL('./', import.meta.url));
const REPO = '/Volumes/Local Files/Projects/kidsmedia';
const headCss = execFileSync('git', ['-C', REPO, 'show', 'a80b4a8:web/app.css'], { encoding: 'utf8', maxBuffer: 1 << 26 });
const lines = headCss.split('\n');
const isTok = (l) => /^  --(dur|stagger)-[a-z-]+:\s+calc\(/.test(l) || /^  --sdur: var\(--dur-search\);/.test(l);
const moved = lines.filter(isTok);
const rest = lines.filter((l) => !isTok(l));
const iEnd = rest.findIndex((l, i) => l === '}' && rest.slice(0, i).some((x) => x === ':root {'));
const aCss = [...rest.slice(0, iEnd + 1), '*, ::before, ::after {', ...moved, '}', ...rest.slice(iEnd + 1)].join('\n');
const bCss = readFileSync(REPO + '/web/app.css', 'utf8');
const VARIANTS = { head: headCss, a: aCss, b: bCss };
const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(3); };
const mean = (a) => +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(3);
const out = { at: new Date().toISOString(), runs: RUNS, n: N, movedTokens: moved.length, variants: {} };
for (let r = 0; r < RUNS; r++) {
  for (const name of r % 2 ? ['b', 'a', 'head'] : ['head', 'a', 'b']) {
    const { b, ctx, page } = await launch('ipad');
    await ctx.route(/\/app\.css/, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, body: VARIANTS[name], contentType: 'text/css' }); });
    await page.goto(BASE + '/'); await wait(page, 3500);
    const res = await page.evaluate((n) => {
      const root = document.documentElement, probe = document.querySelectorAll('#grid .card .poster'), last = probe[probe.length - 1];
      const flush = () => { void getComputedStyle(last).transitionDuration; void getComputedStyle(document.body).color; };
      const timeit = (fn) => { const ts = []; for (let i = 0; i < n + 30; i++) { const t = performance.now(); fn(i); flush(); ts.push(performance.now() - t); } return ts.slice(30); };
      const spd = timeit((i) => root.style.setProperty('--spd', i % 2 ? '2' : '2.001'));
      root.style.removeProperty('--spd');
      const prb = timeit((i) => root.style.setProperty('--probe', String(i)));
      root.style.removeProperty('--probe');
      return { spd, prb, cards: document.querySelectorAll('#grid .card').length, elements: document.querySelectorAll('*').length, ok: getComputedStyle(last).transitionDuration };
    }, N);
    const v = (out.variants[name] ||= { spdWrite_ms: [], probeWrite_ms: [], cards: res.cards, elements: res.elements, posterTransitionDuration: res.ok });
    v.spdWrite_ms.push(med(res.spd)); v.probeWrite_ms.push(med(res.prb));
    await b.close();
  }
}
for (const v of Object.values(out.variants)) { v.spdWrite_median_ms = med(v.spdWrite_ms); v.probeWrite_median_ms = med(v.probeWrite_ms); v.spdWrite_mean_ms = mean(v.spdWrite_ms); v.probeWrite_mean_ms = mean(v.probeWrite_ms); }
out.complete = true;
writeFileSync(arg('out', HERE + 'results-94-recalc.json'), JSON.stringify(out, null, 1) + '\n');
for (const [k, v] of Object.entries(out.variants)) console.log(k.padEnd(5), 'spd write', v.spdWrite_median_ms, 'ms  other-property write', v.probeWrite_median_ms, 'ms  (' + v.cards + ' cards, ' + v.elements + ' elements)');
