// @pocTriage: (simplify-redteam stage 2 verifier) throwaway cost probe: (1) how many requests and bytes the first touch of a visit makes for the 17 shake clips with wobble off; (2) how long applyScope's pieces and fitCaptions take per tab tap, and how often fitCaptions' signature early-out hits. Variants are context.route() text edits of the served app.js; no repo file is touched.
import { launch, tapSel, wait, BASE } from './common.mjs';
import { writeFileSync } from 'node:fs';
const WRAP = ['applyScope', 'applySort', 'enterCards', 'renderRows', 'renderStrip', 'fitCaptions'];
const { b, ctx, page } = await launch('ipad', `window.__T = {}; window.__sig = [];`);
await ctx.route(/\/app\.js/, async (route) => {
  const res = await route.fetch(); let t = await res.text();
  for (const f of WRAP) t = t.replace(new RegExp('\\nfunction ' + f + '\\('), `\nfunction ${f}(...a) { const __s = performance.now(); try { return __${f}(...a); } finally { (window.__T.${f} ||= []).push(+(performance.now() - __s).toFixed(2)); } }\nfunction __${f}(`);
  t = t.replace("if (sig === capSig) return;", "window.__sig.push(sig === capSig); if (sig === capSig) return;");
  await route.fulfill({ response: res, body: t });
});
const reqs = [];
page.on('response', async (r) => { const u = r.url(); if (/\/audio\//.test(u)) reqs.push({ u: u.split('/audio/')[1], status: r.status() }); });
await page.goto(BASE + '/'); await wait(page, 3500);
const before = reqs.length;
const shakeBefore = reqs.filter((r) => /shake/.test(r.u)).length;
await page.touchscreen.tap(600, 400);   // the first touch of the visit (a blank spot)
await wait(page, 2500);
const out = { engine: b.version(), requestsBeforeFirstTouch: before, shakeBeforeFirstTouch: shakeBefore, requestsAfterFirstTouch: reqs.length, shakeAfterFirstTouch: reqs.filter((r) => /shake/.test(r.u)).length, wobbleDefault: await page.evaluate(() => document.documentElement.hasAttribute('data-wobble')) };
const bytes = await page.evaluate(async () => { let n = 0; for (const e of performance.getEntriesByType('resource')) if (/shake-\d+/.test(e.name)) n += e.transferSize || e.encodedBodySize || 0; return n; });
out.shakeBytes = bytes;
console.log(JSON.stringify(out));
// per-tap cost
const taps = [['#tabs button[data-tab="shows"]', 'tab shows'], ['#tabs button[data-tab="movies"]', 'tab movies'], ['#tabs button[data-tab="movies"]', 'tab back to all'], ['.seg-arrow', 'sort flip']];
out.taps = [];
for (let round = 0; round < 3; round++) for (const [sel, name] of taps) {
  await page.evaluate(() => { window.__T = {}; window.__sig = []; });
  await tapSel(page, sel); await wait(page, 1500);
  const T = await page.evaluate(() => ({ T: window.__T, sig: window.__sig }));
  out.taps.push({ name, round, ms: Object.fromEntries(Object.entries(T.T).map(([k, v]) => [k, v.reduce((a, x) => a + x, 0).toFixed(1) + ' (' + v.length + ' calls)'])), earlyOutHits: T.sig.filter(Boolean).length, fitCaptionsRuns: T.sig.length });
  await wait(page, 500);
}
for (const t of out.taps) console.log(t.name, t.round, JSON.stringify(t.ms), 'sigHit', t.earlyOutHits + '/' + t.fitCaptionsRuns);
writeFileSync('/tmp/verify-km/exp-cost.json', JSON.stringify(out, null, 1));
await b.close();
