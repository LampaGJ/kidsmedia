// @pocTriage: (simplify-redteam stage 5, commit 9) scratch WebKit check of C23: the base keyboard focus ring draws under Tab (keyboard) and never after a touch or a mouse hold, including the programmatic .focus() on the tile menu's first row. Prints one JSON object, exit 0 when every check holds.
// Usage: node c23-focus-check.mjs        BASE defaults to the dev server on :8199. Silent: quiet(context) runs right after every context is created.
import { webkit, quiet, tapSel, wait, rect } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const out = { engine: b.version(), checks: {} };
const read = (page) => page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); return { el: e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).trim().split(/\s+/).join('.') : ''), focusVisible: e.matches(':focus-visible'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, outlineColor: cs.outlineColor }; });

// 1. keyboard: a plain (non-touch) context. Alt+Tab (the macOS 'all controls' Tab) moves focus; the first stops are the grid's posters, whose ring is the base rule.
{
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE + '/'); await wait(page, 2500);
  out.tab = [];
  for (let i = 0; i < 4; i++) { await page.keyboard.press('Alt+Tab'); await wait(page, 150); out.tab.push(await read(page)); }
  out.checks.tabRingDraws = out.tab.every((r) => r && r.focusVisible && r.outlineStyle === 'solid' && r.outlineWidth === '5px' && r.outlineColor === 'rgb(255, 255, 255)');
  // the Back button on a show page: Tab until it is focused
  await page.evaluate(async () => { const lib = await (await fetch('/data/library.json')).json(); location.hash = '#/show/' + lib.shows[0].id; }); await wait(page, 1800);
  let back = null;
  for (let i = 0; i < 12 && !back; i++) { await page.keyboard.press('Alt+Tab'); await wait(page, 100); const r = await read(page); if (r && /round\.back/.test(r.el)) back = r; }
  out.backByTab = back;
  out.checks.backRingDraws = !!back && back.focusVisible && back.outlineStyle === 'solid' && back.outlineWidth === '5px';
  await ctx.close();
}

// 2. touch: seeded recents, a touch tap, then programmatic focus (the tile menu's first row and plain buttons) must not match :focus-visible.
{
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.goto(BASE + '/'); await wait(page, 2500);
  await page.evaluate(async () => {
    const k = Object.keys(localStorage).find((x) => /^km\.v1\.p\..+\.state$/.test(x)) || 'km.v1.p.guest.state'; const st = JSON.parse(localStorage[k] || '{}');
    const lib = await (await fetch('/data/library.json')).json(); const now = Math.floor(Date.now() / 1000);
    [['movie', lib.movies[0]], ['movie', lib.movies[1]], ['show', lib.shows[0]], ['show', lib.shows[1]], ['show', lib.shows[2]]].forEach(([kind, r], i) => { st['recent:' + kind + ':' + r.id] = { v: { t: now - i * 60 }, at: Date.now() }; });
    localStorage[k] = JSON.stringify(st);
  });
  await page.reload(); await wait(page, 3500);
  await page.evaluate(() => window.scrollTo(0, 0)); await wait(page, 600);
  await page.touchscreen.tap(5, 400); await wait(page, 300);   // a touch, on the page margin
  const mini = await rect(page, '#strip .mini', 1);
  out.minis = await page.evaluate(() => document.querySelectorAll('#strip .mini').length);
  await page.mouse.move(mini.x, mini.y); await page.mouse.down(); await wait(page, 800); await page.mouse.up(); await wait(page, 800);   // the hold opens the menu, which focuses its first row (app.js openTileMenu)
  out.menu = { open: await page.evaluate(() => !!document.querySelector('.tmenu.open')), active: await read(page) };
  // the first row has its own ring (.tmitem:focus-visible, violet, unchanged by the base rule): record it, and require it is not the white base ring
  out.checks.menuFirstRowNotWhite = !!out.menu.active && /tmitem/.test(out.menu.active.el) && out.menu.active.outlineColor !== 'rgb(255, 255, 255)';
  await page.touchscreen.tap(60, 780); await wait(page, 900);   // dismiss
  // a real touch tap on a poster, the heart and the Back button: whatever holds focus afterwards shows no ring
  await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 1200);
  await tapSel(page, '#grid .card', 2); await wait(page, 1500);
  out.afterTap = [];
  for (const sel of ['.heart', '.round.back']) { await wait(page, 700); await tapSel(page, sel); await wait(page, 500); out.afterTap.push({ sel, active: await read(page), hash: await page.evaluate(() => location.hash) }); }
  out.checks.touchTapNoRing = out.afterTap.every((r) => !r.active || (r.active.focusVisible === false && r.active.outlineStyle === 'none'));
  // the grown-ups sheet focuses its Close button from script (a hash opens it): no ring, though script focus matches :focus-visible in WebKit
  await page.evaluate(() => { location.hash = '#grownups'; }); await wait(page, 1200);
  out.sheet = await read(page);
  out.checks.sheetCloseNoRing = !!out.sheet && /gu-close/.test(out.sheet.el) && out.sheet.focusVisible === false && out.sheet.outlineStyle === 'none';
  await ctx.close();
}
out.pass = Object.values(out.checks).every(Boolean);
console.log(JSON.stringify(out));
await b.close();
process.exit(out.pass ? 0 : 1);
