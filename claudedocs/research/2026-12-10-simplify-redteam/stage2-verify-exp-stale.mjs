// @pocTriage: (simplify-redteam stage 2 verifier) throwaway repro for the efficiency reviewer's guess: a touch whose target is removed mid-gesture leaves a stale pointer id in initGuard's touchState and every later tap is dropped.
// The app itself removes the touch target in a real flow: closeTileMenu() calls scrim.remove() inside the scrim's own pointerdown handler (web/app.js:1062, 1099).
import { launch, tapSel, wait, BASE, rect } from './common.mjs';
import { writeFileSync } from 'node:fs';
const INIT = `(() => { window.__E = [];
  const d = (t) => !t ? 'null' : t === document ? 'document' : t === window ? 'window' : (t.tagName || '').toLowerCase() + (t.className && typeof t.className === 'string' ? '.' + t.className.trim().split(/\\s+/).join('.') : '');
  for (const t of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click'])
    addEventListener(t, (e) => window.__E.push({ t, ty: e.pointerType || '', id: e.pointerId === undefined ? null : e.pointerId, tg: d(e.target), conn: e.target && e.target.isConnected, at: Math.round(performance.now()) }), true);
  const dd = (e) => window.__E.push({ t: 'doc-pointerup', id: e.pointerId, tg: d(e.target), at: Math.round(performance.now()) });
  document.addEventListener('pointerup', dd, true); document.addEventListener('pointercancel', (e) => window.__E.push({ t: 'doc-pointercancel', id: e.pointerId, tg: d(e.target), at: Math.round(performance.now()) }), true);
})();`;
const { b, page, v } = await launch('ipad', INIT);
const out = { engine: b.version(), steps: [] };
const log = (name, o) => { out.steps.push({ name, ...o }); console.log(name, JSON.stringify(o).slice(0, 600)); };
const seed = async () => page.evaluate(async () => {
  const dev = localStorage['km.v1.device']; const id = dev ? JSON.parse(dev) : null; const k = id ? 'km.v1.p.' + id + '.state' : 'km.v1.p.guest.state'; const st = JSON.parse(localStorage[k] || '{}');
  const lib = await (await fetch('/data/library.json')).json(); const now = Math.floor(Date.now() / 1000);
  [['movie', lib.movies[0]], ['movie', lib.movies[1]], ['show', lib.shows[0]], ['show', lib.shows[1]], ['show', lib.shows[2]]].forEach(([kind, r], i) => { st['recent:' + kind + ':' + r.id] = { v: { t: now - i * 60 }, at: Date.now() }; });
  localStorage[k] = JSON.stringify(st);
});
const dir = () => page.evaluate(() => document.querySelector('.seg-arrow').dataset.dir);
const events = (since) => page.evaluate((s) => window.__E.filter((e) => e.at >= s).map((e) => e.t + ':' + (e.tg || '') + (e.conn === false ? '(detached)' : '')), since);
const now = () => page.evaluate(() => Math.round(performance.now()));

await page.goto(BASE + '/'); await wait(page, 2500); await seed(); await page.reload(); await wait(page, 3500);
log('strip tiles', { n: await page.evaluate(() => document.querySelectorAll('#strip .mini').length) });

// 0. control: a plain tap on the sort arrow flips the direction
let d0 = await dir(); await tapSel(page, '.seg-arrow'); await wait(page, 700); log('control tap flips dir', { before: d0, after: await dir() });

// 1. long-press a recents tile with the mouse (pointerType mouse: initGuard ignores it) until the card opens
await page.evaluate(() => window.scrollTo(0, 0)); await wait(page, 600);
const mini = await rect(page, '#strip .mini', 1); out.mini = mini;
let t = await now();
await page.mouse.move(mini.x, mini.y); await page.mouse.down(); await wait(page, 800); await page.mouse.up(); await wait(page, 700);
log('long-press opened the tile menu', { open: await page.evaluate(() => !!document.querySelector('.tmenu.open')), scrimInDom: await page.evaluate(() => !!document.querySelector('.tscrim')) });

// 2. dismiss it with a TOUCH on the scrim: closeTileMenu() removes the scrim inside that touch's own pointerdown
t = await now();
await page.touchscreen.tap(60, v.height - 60); await wait(page, 900);
log('touch on the scrim', { menuGone: await page.evaluate(() => !document.querySelector('.tmenu.open')), scrimInDom: await page.evaluate(() => !!document.querySelector('.tscrim')), events: await events(t) });

log('where the click landed (click-through check)', { hash: await page.evaluate(() => location.hash), clicks: (await page.evaluate(() => window.__E.filter((e) => e.t === 'click').map((e) => e.tg))).slice(-3) });
await page.evaluate(() => { location.hash = '#/'; }); await wait(page, 1800);
// 3. does a later tap still work?
t = await now(); d0 = await dir(); await tapSel(page, '.seg-arrow'); await wait(page, 900);
log('tap sort arrow after the scrim dismissal', { before: d0, after: await dir(), flipped: (await dir()) !== d0, events: await events(t) });
// 4. a poster tap navigates?
t = await now(); const h0 = await page.evaluate(() => location.hash); await tapSel(page, '#grid .card', 3); await wait(page, 1200);
log('tap poster after the scrim dismissal', { hashBefore: h0, hashAfter: await page.evaluate(() => location.hash), events: await events(t) });

// 5. synthetic worst case: the touch target removed in its own pointerdown (capture, window) on a plain element, then a tap elsewhere
await page.goto(BASE + '/'); await wait(page, 3000);
await page.evaluate(() => { addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch' && e.target.closest && e.target.closest('#grid .card')) { const c = e.target.closest('.card'); window.__removed = c.getAttribute('href'); c.remove(); } }, true); });
t = await now(); const gridBefore = await page.evaluate(() => document.querySelectorAll('#grid .card').length);
await tapSel(page, '#grid .card', 5); await wait(page, 900);
log('touch whose target is removed in its pointerdown', { removed: await page.evaluate(() => window.__removed), gridBefore, gridAfter: await page.evaluate(() => document.querySelectorAll('#grid .card').length), events: await events(t) });
t = await now(); d0 = await dir(); await tapSel(page, '.seg-arrow'); await wait(page, 900);
log('tap sort arrow after the removed-target touch', { before: d0, after: await dir(), flipped: (await dir()) !== d0, events: await events(t) });
writeFileSync('/tmp/verify-km/exp-stale.json', JSON.stringify(out, null, 1));
await b.close();
