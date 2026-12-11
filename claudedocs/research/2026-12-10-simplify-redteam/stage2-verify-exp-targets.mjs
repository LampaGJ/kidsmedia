// @pocTriage: (simplify-redteam stage 2 verifier) throwaway enumeration: which elements does the mash lock selector match in each view of the live app.
import { launch, tapSel, wait, BASE } from './common.mjs';
const { b, page } = await launch('ipad');
const SEL = 'a[href], button, [role="button"], .card, .ep';
const list = () => page.evaluate((sel) => {
  const seen = new Map();
  for (const e of document.querySelectorAll(sel)) {
    if (e.closest('.player, .gu, input')) continue;
    const r = e.getBoundingClientRect(); const live = r.width > 0 && r.height > 0 && !e.closest('[hidden]');
    const sig = e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className ? '.' + String(e.className).trim().split(/\s+/).join('.') : '') + (e.getAttribute('role') ? '[role=' + e.getAttribute('role') + ']' : '') + (e.getAttribute('href') ? '[href=' + e.getAttribute('href').slice(0, 8) + ']' : '');
    const k = sig + (live ? ' LIVE' : ' hidden');
    seen.set(k, (seen.get(k) || 0) + 1);
  }
  return [...seen.entries()].map(([k, n]) => k + ' x' + n);
}, SEL);
const out = {};
await page.goto(BASE + '/'); await wait(page, 3000);
out.home = await list();
await tapSel(page, '.seg-label'); await wait(page, 1200); out.homeSortOpen = await list(); await page.keyboard.press('Escape'); await wait(page, 600);
await page.evaluate((h) => { location.hash = h; }, '#/show/s-bluey'); await wait(page, 2500); out.show = await list();
await page.evaluate((h) => { location.hash = h; }, '#/movie/m-abominable'); await wait(page, 2500); out.movie = await list();
await page.evaluate((h) => { location.hash = '#/'; }, ''); await wait(page, 1200);
await tapSel(page, '#searchBtn'); await wait(page, 1500); await page.keyboard.type('bl'); await wait(page, 1500); out.search = await list();
console.log(JSON.stringify(out, null, 1));
await b.close();
