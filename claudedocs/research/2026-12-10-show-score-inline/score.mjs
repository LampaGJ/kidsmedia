// @pocTriage: (#76) the show page's score and Rotten Tomatoes values: pills before, plain inline text at the start of the facts line after. Measures the header's facts line and the episode rows' meta lines (text, first piece, chips left, line count, computed colour/weight/size against the line's own, overflow) in WebKit at the four sizes, for three libraries: the real one (score only), one with a Rotten Tomatoes value and a very long facts line, and a show with no score. Usage: node score.mjs <base-url> <tag>
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base, tag] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 2], 'ipad-portrait': [834, 1194, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-landscape': [844, 390, 2] };
const lib = JSON.parse(readFileSync('/tmp/km-work/lib75.json', 'utf8'));
// a show with a Rotten Tomatoes value and a long facts line (many seasons and episodes), and its first episode without a score
const withRt = structuredClone(lib); { const s = withRt.shows.find((x) => x.id === 's-bluey'); s.rt = 94; delete s.seasons[0].episodes[0].score; }
const M = () => {
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(1), r: +r.right.toFixed(1), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const lines = (el) => { const c = el.cloneNode(false); c.textContent = 'x'; el.after(c); const one = c.getBoundingClientRect().height; c.remove(); return Math.round(el.getBoundingClientRect().height / one); };   // block height over the height of a one-line copy
  const style = (e) => { const c = getComputedStyle(e); return { color: c.color, weight: c.fontWeight, size: c.fontSize, bg: c.backgroundColor, pad: c.padding }; };
  const sh = document.querySelector('#show .showhead'), meta = sh.querySelector('.meta'), ep = [...document.querySelectorAll('#show .ep')];
  const over = (root, limit) => Math.max(0, ...[...root.querySelectorAll('.nw, .grp')].map((e) => +(e.getBoundingClientRect().right - limit).toFixed(1)));   // how far any piece reaches past the right limit
  const epOver = (li) => { const t = li.querySelector('.eptext'), m = li.querySelector('.epmeta'), tr = t.getBoundingClientRect(); return over(m, tr.right - parseFloat(getComputedStyle(t).paddingRight)); };
  const epInfo = (li) => { const m = li.querySelector('.epmeta'); return { text: m.textContent.replace(/\s+/g, ' ').trim(), first: m.firstElementChild && m.firstElementChild.textContent, firstLabel: m.querySelector('[aria-label]') && m.querySelector('[aria-label]').getAttribute('aria-label'), lines: lines(m), box: R(m), style: style(m), chips: li.querySelectorAll('.chip').length, title: li.querySelector('.eptitle').textContent, overshoot: epOver(li) }; };
  const scoreEl = meta.querySelector('[aria-label]');
  return { vw: innerWidth, head: { text: meta.textContent.replace(/\s+/g, ' ').trim(), box: R(meta), lines: lines(meta), style: style(meta), chipsInHead: sh.querySelectorAll('.chip').length, chipsDiv: !!sh.querySelector('.chips'),
      pieces: [...meta.children].map((c) => c.textContent), labels: [...meta.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')), scoreStyle: scoreEl ? style(scoreEl) : null, hero: R(sh.querySelector('.hero')), info: R(sh.querySelector('.showinfo')), srow: R(sh.querySelector('.srow')), h1: R(sh.querySelector('h1')) },
    eps: ep.slice(0, 3).map(epInfo), epChips: document.querySelectorAll('#show .ep .chip').length, eps0: epInfo(ep[0]),
    epOvershootMax: Math.max(...ep.slice(0, 40).map(epOver)), headOvershoot: over(meta, meta.getBoundingClientRect().right), overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth };
};
async function open(ctx, library, hash) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  if (library) await page.route('**/data/library.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(library) }));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate((u) => { location.hash = u; }, hash); await page.waitForTimeout(2400);
  return { page, errs };
}
const shots = async (page, name, key) => {
  await page.screenshot({ path: OUT + tag + '-' + key + '-head-' + name + '.jpg', type: 'jpeg', quality: 55 });
  if (key !== 'real') return;
  await page.evaluate(() => { const t = document.querySelector('#show .tiles'); scrollTo(0, scrollY + t.getBoundingClientRect().top - 24); }); await page.waitForTimeout(500);
  await page.screenshot({ path: OUT + tag + '-' + key + '-rows-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300);
};
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const r = { errs: [] };
  for (const [key, library, hash] of [['real', null, '#/show/s-bluey'], ['rt', withRt, '#/show/s-bluey'], ['noscore', null, '#/show/s-wile-e-coyote-and-road-runner']]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
    const { page, errs } = await open(ctx, library, hash);
    r[key] = await page.evaluate(M); r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
    await shots(page, name, key); r.errs.push(...errs); await ctx.close();
  }
  res[name] = r;
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, '| real head:', JSON.stringify(v.real.head.text), 'lines', v.real.head.lines, 'chips', v.real.head.chipsInHead, '| rt head:', JSON.stringify(v.rt.head.text), 'lines', v.rt.head.lines, '| noscore:', JSON.stringify(v.noscore.head.text), '| ep0:', JSON.stringify(v.real.eps0.text), 'chips', v.real.epChips, '| rt ep0 (no score):', JSON.stringify(v.rt.eps0.text), '| head overshoot', v.real.headOvershoot, v.rt.headOvershoot, 'ep overshoot', v.real.epOvershootMax, '| ovfX', v.real.overflowX, v.rt.overflowX, '| errs', v.errs.length);
