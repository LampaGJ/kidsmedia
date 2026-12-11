// @pocTriage: (simplify-redteam, issue #94) before/after timing of the three responses the owner felt as slow: the search bar opening, the sort menu opening and a poster tap landing on its page, in Playwright WebKit (iPad 1180x820 like results-c03-fast-ipad.json, touch emulation, quiet(context) inside launch()).
// For each response a rAF probe samples the visible signals every frame from the touch event (event.timeStamp = t0) and reports first motion (2% of the final change), 50% and 95% of the change, as medians over --runs runs.
//   base  = the stylesheet at HEAD (a80b4a8, build 5.55.0: --spd 2 on the motion tokens, --spd-fast 1 on the response tokens), served through context.route()
//   after = web/app.css as on disk (the per-element multiplier)
// The signals named like the old harness (sortOpen, searchOpen, nav) are defined as in responsiveness.mjs, so they compare with results-c03-fast-ipad.json (search 78/294, sort menu 309.5/527, poster page 312.5/380.5).
// Usage: node c94-timing.mjs [--runs 6] [--out results-94-multiplier.json]     BASE defaults to http://127.0.0.1:8199 (tools/dev-live.sh, web/ as on disk)
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch, rect, wait } from './stage2-verify-common.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const RUNS = Number(arg('runs', 6));
const HERE = fileURLToPath(new URL('./', import.meta.url));
const baseCss = execFileSync('git', ['-C', '/Volumes/Local Files/Projects/kidsmedia', 'show', 'a80b4a8:web/app.css'], { encoding: 'utf8', maxBuffer: 1 << 26 });
const med = (a) => { const v = a.filter((x) => typeof x === 'number'); if (!v.length) return null; const s = [...v].sort((x, y) => x - y), m = s.length >> 1; return +(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2).toFixed(1); };

// in the page: every frame, record the named signals; the first pointerdown/touchstart after arm() is t0
const INIT = `(() => {
  const P = window.__T = { armed: null };
  const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
  const op = (e) => (e ? parseFloat(getComputedStyle(e).opacity) : 0);
  const sc = (e) => { if (!e) return 1; const m = /matrix\\(([^)]+)\\)/.exec(getComputedStyle(e).transform); return m ? Number(m[1].split(',')[0]) : 1; };
  const ty = (e) => { if (!e) return 0; const m = /matrix\\(([^)]+)\\)/.exec(getComputedStyle(e).transform); return m ? Number(m[1].split(',')[5]) : 0; };
  const SIG = {
    search: () => ({ searchOpen: $('#finder') ? $('#finder').getBoundingClientRect().width : 0, input: op($('#finder > input')), clear: op($('#finder .s-x')) }),
    sort: () => { const its = $$('.sortseg .smitem'); const mo = op($('.sortseg .smenu')); return { sortOpen: its.length ? mo * its.reduce((a, e) => a + op(e), 0) / its.length : 0, menuFade: mo, menuScale: sc($('.sortseg .smenu')), row1: op(its[0]) }; },
    page: () => { const h = $$('main.page:not([hidden]) h1')[0], hero = $('main.page:not([hidden]) .hero'); return { nav: h ? op(h) : 0, h1Rise: h ? ty(h) : 0, hero: hero ? op(hero) : 0, heroScale: sc(hero) }; },
  };
  const loop = (ts) => { const a = P.armed; if (a) { if (a.t0 !== null && ts - a.t0 > a.dur) { a.done = true; P.armed = null; P.last = a; } else a.s.push({ t: ts, ...SIG[a.kind]() }); } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  for (const t of ['pointerdown', 'touchstart']) addEventListener(t, (e) => { const a = P.armed; if (a && a.t0 === null) a.t0 = e.timeStamp; }, { capture: true, passive: true });
  P.arm = (kind, dur) => { P.armed = { kind, dur, t0: null, s: [] }; return true; };
  P.take = () => { const a = P.armed || P.last; P.armed = null; P.last = null; return a; };
})();`;

function analyse(a) {
  const out = {}; if (!a || a.t0 === null) return out;
  const before = a.s.filter((f) => f.t < a.t0), after = a.s.filter((f) => f.t >= a.t0), z = before.length ? before[before.length - 1] : after[0];
  for (const k of Object.keys(z)) {
    if (k === 't') continue;
    const v0 = z[k], vEnd = after[after.length - 1][k], span = vEnd - v0;
    if (Math.abs(span) < 1e-6) { out[k] = { first: null, t50: null, t95: null, span: 0 }; continue; }
    const at = (frac) => { const f = after.find((x) => (x[k] - v0) / span >= frac); return f ? +(f.t - a.t0).toFixed(1) : null; };
    out[k] = { first: at(0.02), t50: at(0.5), t95: at(0.95), span: +span.toFixed(3) };
  }
  return out;
}

const SCEN = {
  search: { dur: 2600, run: async (page, v) => { await page.evaluate(() => { location.hash = '#/'; window.scrollTo(0, 0); }); await wait(page, 1200); await page.evaluate(() => __T.arm('search', 2600)); await wait(page, 150); const r = await rect(page, '#searchBtn'); await page.touchscreen.tap(r.x, r.y); await wait(page, 2750); const t = await page.evaluate(() => __T.take()); const cs = await page.evaluate(() => { const g = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; }; return { finderTransition: g('#finder', 'transitionDuration'), inputTransition: g('#finder > input', 'transitionDuration') + ' / delay ' + g('#finder > input', 'transitionDelay') }; }); const rx = await rect(page, '#sx'); if (rx) await page.touchscreen.tap(rx.x, rx.y); await wait(page, 1800); return { m: analyse(t), cs }; } },
  sort: { dur: 2200, run: async (page) => { await page.evaluate(() => { location.hash = '#/'; window.scrollTo(0, 0); }); await wait(page, 1500); await page.evaluate(() => __T.arm('sort', 2200)); await wait(page, 150); const r = await rect(page, '.seg-label'); await page.touchscreen.tap(r.x, r.y); await wait(page, 2350); const t = await page.evaluate(() => __T.take()); const cs = await page.evaluate(() => { const g = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; }; return { smenuTransition: g('.sortseg .smenu', 'transitionDuration') + ' for ' + g('.sortseg .smenu', 'transitionProperty'), smitemAnimation: g('.sortseg .smitem', 'animationDuration') + ' / delay ' + g('.sortseg .smitem', 'animationDelay') }; }); await page.mouse.click(5, 815); await wait(page, 900); return { m: analyse(t), cs }; } },
  page: { dur: 2200, run: async (page) => { await page.evaluate(() => { location.hash = '#/'; window.scrollTo(0, 0); }); await wait(page, 1300); await page.evaluate(() => __T.arm('page', 2200)); await wait(page, 150); const r = await rect(page, '#grid .card', 3); await page.touchscreen.tap(r.x, r.y); await wait(page, 2350); const t = await page.evaluate(() => __T.take()); const cs = await page.evaluate(() => { const g = (s, p) => { const e = document.querySelector(s); return e ? getComputedStyle(e)[p] : null; }; return { heroAnimation: g('main.page:not([hidden]) .hero', 'animationDuration'), h1Animation: g('main.page:not([hidden]) h1', 'animationDuration') + ' / delay ' + g('main.page:not([hidden]) h1', 'animationDelay') }; }); await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 900); return { m: analyse(t), cs }; } },
};

const prog = progress('c94-timing', { total: 2 * 3 * Number(arg('runs', 6)), everyN: 1, dir: '/tmp/km94/progress' }); let done = 0;
const R = { at: new Date().toISOString(), runs: RUNS, viewport: '1180x820 dpr 2 (the harness of results-c03-fast-ipad.json)', variants: {} };
for (const variant of ['base', 'after']) {
  const { b, ctx, page } = await launch('ipad', INIT);
  R.engine = b.version();
  if (variant === 'base') await ctx.route(/\/app\.css/, async (route) => { const res = await route.fetch(); await route.fulfill({ response: res, body: baseCss, contentType: 'text/css' }); });
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await page.goto(BASE + '/'); await wait(page, 3500);
  const V = (R.variants[variant] = { raw: {}, summary: {}, computed: {}, pageErrors: errs });
  for (const [name, sc] of Object.entries(SCEN)) {
    V.raw[name] = [];
    for (let i = 0; i < RUNS; i++) { prog.tick(++done, { variant, scenario: name }); try { const r = await sc.run(page); V.raw[name].push(r.m); V.computed[name] = r.cs; } catch (e) { V.raw[name].push({ error: String(e).slice(0, 120) }); } }
    const sig = {}; for (const m of V.raw[name]) for (const [k, x] of Object.entries(m)) { if (!x || typeof x !== 'object') continue; (sig[k] ||= { first: [], t50: [], t95: [] }); sig[k].first.push(x.first); sig[k].t50.push(x.t50); sig[k].t95.push(x.t95); }
    V.summary[name] = Object.fromEntries(Object.entries(sig).map(([k, s]) => [k, { first_ms: med(s.first), t50_ms: med(s.t50), t95_ms: med(s.t95) }]));
  }
  await b.close();
}
R.baseline555 = { note: 'results-c03-fast-ipad.json, 50% / 95% visible', search: [78, 294], sortMenu: [309.5, 527], posterPage: [312.5, 380.5] };
R.complete = true; prog.done({ runs: RUNS });
writeFileSync(arg('out', HERE + 'results-94-multiplier.json'), JSON.stringify(R, null, 1) + '\n');
for (const v of ['base', 'after']) { console.log('== ' + v); for (const [n, s] of Object.entries(R.variants[v].summary)) for (const [k, x] of Object.entries(s)) console.log(n.padEnd(7), k.padEnd(11), 'first', String(x.first_ms).padStart(7), ' 50%', String(x.t50_ms).padStart(7), ' 95%', String(x.t95_ms).padStart(7)); console.log(JSON.stringify(R.variants[v].computed)); }
