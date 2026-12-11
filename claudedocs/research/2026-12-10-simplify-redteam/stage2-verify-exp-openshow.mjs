// @pocTriage: (simplify-redteam stage 2 verifier) throwaway probe of efficiency#3: how long openShow() runs synchronously inside the route change for the biggest show in the library, and how long until the next two frames. Variant by context.route() text edit; no repo file is touched.
import { launch, wait, BASE } from './common.mjs';
const { b, ctx, page } = await launch('ipad', 'window.__O = [];');
await ctx.route(/\/app\.js/, async (route) => {
  const res = await route.fetch(); let t = await res.text();
  for (const f of ['openShow', 'buildTile', 'showDetail']) t = t.replace(new RegExp('\\nfunction ' + f + '\\('), `\nfunction ${f}(...a) { const __s = performance.now(); try { return __${f}(...a); } finally { window.__O.push(['${f}', performance.now() - __s]); } }\nfunction __${f}(`);
  await route.fulfill({ response: res, body: t });
});
await page.goto(BASE + '/'); await wait(page, 3000);
const lib = await page.evaluate(async () => (await (await fetch('/data/library.json')).json()).shows.map((s) => ({ id: s.id, n: s.seasons.reduce((a, x) => a + x.episodes.length, 0) })).sort((a, b) => b.n - a.n));
const big = lib[0], mid = lib[Math.floor(lib.length / 2)];
const out = { engine: b.version(), shows: lib.length, biggest: big, median: mid, runs: [] };
for (const sh of [big, mid]) for (let i = 0; i < 5; i++) {
  await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 1500);
  const r = await page.evaluate(async (id) => {
    window.__O = []; const t0 = performance.now(); location.hash = '#/show/' + id;
    await new Promise((res) => { const iv = setInterval(() => { if (document.querySelectorAll('#show li.ep').length) { clearInterval(iv); res(); } }, 1); });
    const tDom = performance.now() - t0;
    await new Promise((r2) => requestAnimationFrame(() => requestAnimationFrame(r2)));
    const tFrame = performance.now() - t0;
    const o = {}; for (const [k, v] of window.__O) { (o[k] ||= []).push(v); }
    return { tDom, tFrame, openShowMs: (o.openShow || [0]).reduce((a, x) => a + x, 0), buildTileMs: (o.buildTile || []).reduce((a, x) => a + x, 0), tiles: (o.buildTile || []).length, showDetailMs: (o.showDetail || [0])[0] };
  }, sh.id);
  out.runs.push({ show: sh.id, episodes: sh.n, ...Object.fromEntries(Object.entries(r).map(([k, v]) => [k, +v.toFixed(1)])) });
}
console.log(JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{'));
await b.close();
