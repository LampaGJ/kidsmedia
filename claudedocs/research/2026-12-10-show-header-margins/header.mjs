// @pocTriage: (#69) the show page's header area (the .showhead block) against the centres of the Back and Search buttons in WebKit at the four viewports: edges before and after, a long title wrapping inside the narrower header, overflow, and screenshots with a thin guide at each button centre. Usage: node header.mjs <base-url> <tag>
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
const longT = structuredClone(lib); { const s = longT.shows.find((x) => x.id === 's-bluey'); s.title = 'Bluey and the Extraordinarily Long Adventures of Everyone'; }
const M = () => {
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(2), r: +r.right.toFixed(2), t: +r.top.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
  const hd = document.querySelector('#show .showhead'), bk = document.querySelector('#show .round.back'), se = document.querySelector('#searchBtn'), hero = hd.querySelector('.hero'), info = hd.querySelector('.showinfo'), h1 = info.querySelector('h1'), list = document.querySelector('#show .tiles');
  const b = R(bk), s = R(se), hr = R(hd);
  return { vw: innerWidth, back: b, search: s, backCx: +((b.l + b.r) / 2).toFixed(2), searchCx: +((s.l + s.r) / 2).toFixed(2), header: hr, hero: R(hero), info: R(info), h1: R(h1), list: R(list), h1Lines: Math.round(h1.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight)),
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth, infoOverflow: info.scrollWidth - info.clientWidth, leftEdgeMinusBackCx: +(hr.l - (b.l + b.r) / 2).toFixed(2), rightEdgeMinusSearchCx: +(hr.r - (s.l + s.r) / 2).toFixed(2) };
};
async function open(ctx, library) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  if (library) await page.route('**/data/library.json*', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(library) }));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2500);
  const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
  if (st !== 200) throw new Error('seed merge ' + st);
  await page.reload(); await page.waitForTimeout(3500);
  await page.evaluate(() => { location.hash = '#/show/s-bluey'; }); await page.waitForTimeout(2400);
  return { page, errs };
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
  const { page, errs } = await open(ctx, null); const r = {};
  r.m = await page.evaluate(M);
  await page.evaluate((m) => { for (const x of [m.backCx, m.searchCx]) { const d = document.createElement('div'); d.className = 'guide75'; d.style.cssText = 'position:fixed;top:0;bottom:0;width:1px;background:#ff2d9a;z-index:99999;pointer-events:none;left:' + x + 'px'; document.body.append(d); } }, r.m);
  await page.screenshot({ path: OUT + tag + '-' + name + '.jpg', type: 'jpeg', quality: 55 });
  await ctx.close();
  const ctx2 = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx2);
  const p2 = await open(ctx2, longT); r.long = await p2.page.evaluate(M); errs.push(...p2.errs);
  res[name] = { ...r, errs }; await ctx2.close();
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k, 'backCx', v.m.backCx, 'searchCx', v.m.searchCx, '| header l,r', v.m.header.l, v.m.header.r, '| d', v.m.leftEdgeMinusBackCx, v.m.rightEdgeMinusSearchCx, '| list l,r', v.m.list.l, v.m.list.r, '| info w', v.m.info.w, '| long: lines', v.long.h1Lines, 'ovf', v.long.overflowX, v.long.infoOverflow, '| errs', v.errs.length);
