// @pocTriage: (#113) measures the show and movie page headers and the player title in Playwright WebKit at 768x1024, 1024x768 and 390x844, for a short title and the longest titles of make-fixture.mjs. Every context is wrapped with quiet() (no sound); the iOS Simulator is not used. No box API is touched (the state service answers 503, so the app stays in its guest namespace).
// Usage: node measure.mjs <baseUrl> <label>   -> <label>.json and screenshots/<label>-<size>-<case>.jpg. ONLY=show-short,movie-short narrows the cases.
// The rules measured (issue #113): R1 no overlap of the back/search buttons with poster, title, facts or actions; R2 one left and one right edge; R3 no fact wraps inside itself, no pills; R4 the primary label is not clipped; R5 the season/sort row sits on the grid's margins directly above it; R6 gaps between consecutive items; the first episode row at 1024x768; the player title rows and the player's buttons.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8771', LABEL = process.argv[3] || 'after';
const HERE = fileURLToPath(new URL('./', import.meta.url)); mkdirSync(HERE + 'screenshots/', { recursive: true });
const SIZES = { '768x1024': [768, 1024], '1024x768': [1024, 768], '390x844': [390, 844] };
const UNIT = 16;   // the yardstick for rule 6: the page's spacing unit at its widest (--u is 12 to 16 px)
const TREK = 'Star Trek: The Next Generation', TMNT = 'Teenage Mutant Ninja Turtles: The Complete Original Series';
const AT = 1765540000000;
const P = { film: 'Movies/Test/Test Part 1.mp4', toaster2: 'Movies/Toaster/Toaster Part 2.mp4', narnia: 'Movies/Narnia/Narnia Part 1.mp4',
  test2: 'TV Shows/Test Show/Season 1/02 Second One With A Much Longer Name Than The Others.mp4',
  trek: `TV Shows/${TREK}/Season 2/01 The Child.mp4`, tmnt3: `TV Shows/${TMNT}/Season 1/03 The Incredibly Long Episode Title That Keeps Going On and On Until the Very End of the Line.mp4` };
const SEED = {}; Object.values(P).forEach((p, i) => { SEED['pos:' + p] = { v: { t: 61, d: 3600 }, at: AT + i }; });
SEED['pos:' + P.test2] = { v: { t: 45, d: 120 }, at: AT + 20 }; SEED['pos:' + P.trek] = { v: { t: 45, d: 120 }, at: AT + 21 }; SEED['pos:' + P.tmnt3] = { v: { t: 45, d: 120 }, at: AT + 22 };
// kind, route, seeded (a saved place: PLAY and Restart exist) and the player file to open for the title test
const CASES = {
  'show-short': { page: '#show', hash: '#/show/s-test-show', seed: true, play: P.test2 },
  'show-trek': { page: '#show', hash: '#/show/s-trek', seed: true, play: P.trek },
  'show-tmnt': { page: '#show', hash: '#/show/s-tmnt', seed: true, play: P.tmnt3 },
  'show-tmnt-fresh': { page: '#show', hash: '#/show/s-tmnt', seed: false },
  'movie-short': { page: '#movie', hash: '#/movie/m-test-film', seed: true, play: P.film },
  'movie-short-fresh': { page: '#movie', hash: '#/movie/m-test-film', seed: false },
  'movie-toaster': { page: '#movie', hash: '#/movie/m-long', seed: true, play: P.toaster2 },
  'movie-narnia': { page: '#movie', hash: '#/movie/m-narnia', seed: true, play: P.narnia },
};
const SHOT = new Set(['show-short', 'show-tmnt', 'movie-short', 'movie-narnia', 'movie-toaster', 'show-tmnt-fresh']);
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
const names = Object.keys(CASES).filter((n) => !ONLY || ONLY.includes(n));
const total = names.length * 3 + 3 * 4;
const p = progress('detail-headers-' + LABEL, { dir: '/tmp/p113/progress', total, everyMs: 3000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const stateKey = 'km.v1.p.guest.state';
async function session(sizeKey, seed, fn) {
  const [w, h] = SIZES[sizeKey];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  if (seed) await ctx.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, s); }, [stateKey, JSON.stringify(SEED)]);
  const page = await ctx.newPage();
  await page.route('**/state/v1/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  try { return await fn({ page, w, h, errs }); } finally { await ctx.close(); }
}

// ---- runs in the page: every number of rules 1 to 6 for the page at `sel` (#show or #movie)
const inPage = ([sel, unit]) => {
  const page = document.querySelector(sel), q = (s) => page.querySelector(s), qa = (s) => [...page.querySelectorAll(s)];
  const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(2), t: +r.top.toFixed(2), r: +r.right.toFixed(2), b: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) }; };
  const vis = (e) => e && !e.hidden && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden';
  const ov = (a, c) => a && c && a.l < c.r - 0.01 && c.l < a.r - 0.01 && a.t < c.b - 0.01 && c.t < a.b - 0.01;
  const cs = getComputedStyle(page), pr = page.getBoundingClientRect();
  const marginL = +(pr.left + parseFloat(cs.paddingLeft)).toFixed(2), marginR = +(pr.right - parseFloat(cs.paddingRight)).toFixed(2);
  const out = { vw: innerWidth, vh: innerHeight, marginL, marginR };
  const back = R(q('.round.back')), search = R(document.querySelector('#searchBtn'));
  const hero = R(q('.hero')), h1 = q('h1'), h1r = R(h1), meta = q('p.meta'), metar = R(meta), acts = q('.mrow'), actr = R(acts), ctrl = q('.ctrl'), ctrlr = R(ctrl), tiles = q('.tiles'), alts = q('.alts');
  const cards = qa('.tiles .eplink'), card0 = cards.length ? R(cards[0]) : null;
  const row1 = cards.map(R).filter((c) => Math.abs(c.t - card0.t) < 2);
  out.back = back; out.search = search; out.hero = hero; out.h1 = h1r; out.meta = metar; out.actions = actr; out.ctrl = ctrlr; out.alts = R(alts);
  out.firstCard = card0; out.gridRight = row1.length ? Math.max(...row1.map((c) => c.r)) : null; out.gridLeft = row1.length ? Math.min(...row1.map((c) => c.l)) : null; out.tilesBox = R(tiles);
  // R1
  const items = { poster: hero, title: h1r, facts: metar, actions: actr, controls: ctrlr };
  out.r1 = []; for (const [bn, bx] of [['back', back], ['search', search]]) for (const [n, r] of Object.entries(items)) if (ov(bx, r)) out.r1.push(bn + ' x ' + n);
  // R2: the left and right edges
  const lefts = { poster: hero && hero.l, controls: ctrlr && ctrlr.l, firstCard: card0 && card0.l, alts: alts && R(alts).l, actions: out.actions && actr.l };
  const rights = { controls: ctrlr && ctrlr.r, grid: out.gridRight, alts: alts && R(alts).r, actions: actr && actr.r };
  out.lefts = lefts; out.rights = rights;
  // R3
  const nws = meta ? [...meta.querySelectorAll('.fact, .nw')] : [];   // .fact: the header's pieces (the dash between facts is a hanging ::before, not text); .nw: the old pieces with their own trailing dash
  out.factPieces = nws.map((e) => e.textContent.trim());
  out.factsWrapInside = nws.filter((e) => e.getClientRects().length > 1).map((e) => e.textContent.trim());
  const tops = [...new Set(nws.map((e) => Math.round(e.getBoundingClientRect().top)))]; out.factLines = tops.length;
  out.factsDanglingDash = nws.filter((e, i) => /-\s*$/.test(e.textContent) && nws[i + 1] && nws[i + 1].getBoundingClientRect().top > e.getBoundingClientRect().top + 4).map((e) => e.textContent.trim());
  out.factsClip = meta ? getComputedStyle(meta).overflow : null;
  out.pills = meta ? meta.querySelectorAll('.chip').length : 0;
  out.factsText = meta ? meta.textContent.replace(/\s+/g, ' ').trim() : null;
  // R4
  const prim = [q('.mplay'), q('.resumebox:not([hidden]) .resume'), q('.resumebox[hidden] + .rnd')].find(vis) || null;
  out.primary = prim ? { cls: prim.className, rect: R(prim), text: prim.textContent.replace(/\s+/g, ' ').trim(), clipped: [] } : null;
  if (prim) for (const e of [prim, ...prim.querySelectorAll('b, .rsub, .rtext, .bl')]) {
    const rg = document.createRange(); rg.selectNodeContents(e); const tr = rg.getBoundingClientRect(), pb = prim.getBoundingClientRect(), s = getComputedStyle(e);
    const over = e.scrollWidth > e.clientWidth + 1 || (s.overflow !== 'visible' && e.scrollHeight > e.clientHeight + 1) || tr.right > pb.right + 0.5 || tr.left < pb.left - 0.5;
    const ell = s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1;
    if (over || ell) out.primary.clipped.push({ el: e.tagName + '.' + (e.className || ''), scrollW: e.scrollWidth, clientW: e.clientWidth, ellipsis: ell });
    if (e.tagName === 'SPAN' && e.classList.contains('rsub')) out.primary.sub = { text: e.textContent, lines: Math.round(e.getBoundingClientRect().height / parseFloat(s.lineHeight)) };
  }
  // the other buttons of the row: one shape and size, none faded, Restart present only with something to restart
  const btns = acts ? [...acts.children].filter((e) => e !== prim && !(e.classList && e.classList.contains('resumebox'))) : [];
  out.row = [...(acts ? acts.children : [])].map((e) => ({ cls: e.className.split(' ').filter(Boolean).join('.'), hidden: !!e.hidden || !e.getClientRects().length, w: +e.getBoundingClientRect().width.toFixed(1), h: +e.getBoundingClientRect().height.toFixed(1), opacity: getComputedStyle(e).opacity, disabled: e.getAttribute('aria-disabled') }));
  const iconRects = btns.filter(vis).map((e) => e.getBoundingClientRect()); out.iconSizes = iconRects.map((r) => [+r.width.toFixed(1), +r.height.toFixed(1)]);
  out.iconsSameSize = iconRects.length < 2 || iconRects.every((r) => Math.abs(r.width - iconRects[0].width) < 0.6 && Math.abs(r.height - iconRects[0].height) < 0.6);
  out.fadedVisible = [...(acts ? acts.querySelectorAll('*') : [])].filter((e) => e.matches && e.matches('.restart, .air, .atvpick, .tvrow') && vis(e) && (parseFloat(getComputedStyle(e).opacity) < 1)).length;
  out.restartPresent = vis(q('.restart:not(.rnd)')); out.restartFadedOrDisabledVisible = vis(q('.restart:not(.rnd)')) && q('.restart:not(.rnd)').getAttribute('aria-disabled') === 'true';
  // R5 + R6
  const stack = [['title', h1r], ['facts', metar], ['actions', actr], ['controls', ctrlr], ['firstRow', card0], ['alts', R(alts)]].filter((x) => x[1]).sort((a, c) => a[1].t - c[1].t);
  out.gaps = stack.slice(1).map((x, i) => ({ from: stack[i][0], to: x[0], px: +(x[1].t - stack[i][1].b).toFixed(1) }));
  const headerBottom = Math.max(hero ? hero.b : 0, actr ? actr.b : 0), next = ctrlr || card0 || R(alts);
  out.headerBottom = +headerBottom.toFixed(1); out.headerToNext = next ? +(next.t - headerBottom).toFixed(1) : null;
  out.slack = hero && h1r && actr ? +(hero.h - (actr.b - h1r.t)).toFixed(1) : null;   // poster height minus the info stack's height: whitespace beside the poster
  out.maxGap = Math.max(0, ...out.gaps.map((g) => g.px), out.headerToNext || 0);
  const probe = document.createElement('div'); probe.style.cssText = 'position:absolute;visibility:hidden;width:var(--u,16px)'; document.body.append(probe); out.unit = +probe.getBoundingClientRect().width.toFixed(2); probe.remove();   // the page's own spacing unit at this size (--u; 16 where a page has none)
  // title lines
  if (h1) { const rg = document.createRange(); rg.selectNodeContents(h1); out.titleLines = new Set([...rg.getClientRects()].filter((r) => r.height > 8 && r.width > 2 && !(r.height > 60 && r.width <= 70)).map((r) => Math.round(r.top / 8))).size; out.titleFont = getComputedStyle(h1).fontSize; out.titleText = h1.textContent; out.titleClamped = h1.scrollHeight > h1.clientHeight + 2; }
  out.spacingUnit = getComputedStyle(document.documentElement).getPropertyValue('--u').trim() || null;
  out.docScrollH = document.documentElement.scrollHeight;
  return out;
};

// ---- runs in the page: the player title and the player's button positions
const inPlayer = () => {
  const h1 = document.querySelector('.ptitle'); if (!h1) return null;
  const R = (e) => { const r = e.getBoundingClientRect(); return [+r.left.toFixed(1), +r.top.toFixed(1), +r.width.toFixed(1), +r.height.toFixed(1)]; };
  const names = h1.querySelector('.pnames') || h1, rg = document.createRange(); rg.selectNodeContents(names);   // the rows of the names; the episode code sits beside them
  const nb = names.getBoundingClientRect();   // only the rows inside the box count: a clamped box still has rects for the rows it hides
  const rows = new Set([...rg.getClientRects()].filter((r) => r.width > 1 && r.height > 8 && r.top >= nb.top - 2 && r.bottom <= nb.bottom + 2).map((r) => Math.round(r.top / 6))).size;
  const keep = h1.querySelector('.pt.keep'), kr = keep ? keep.getClientRects().length : 0, hb = h1.getBoundingClientRect();
  const pbtns = [...document.querySelectorAll('.pctl .round.close, .pctl .pbtn, .pctl .pscrub, .pctl .pclk, .pctl .bigplay')].map((e) => [e.className.split(' ').slice(0, 2).join('.'), ...R(e)]);
  const cs = getComputedStyle(h1);
  return { text: h1.textContent, rows, codeText: keep ? keep.textContent : null, codePieces: kr, codeClipped: keep ? keep.scrollWidth > keep.clientWidth + 1 : null,
    titleBox: [hb.left, hb.top, hb.width, hb.height].map((x) => +x.toFixed(1)), inViewport: hb.top >= 0 && hb.bottom <= innerHeight && hb.right <= innerWidth,
    ellipsisSomewhere: [...h1.querySelectorAll('*'), h1].some((e) => (getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) || (getComputedStyle(e).webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 2)),
    fontSize: cs.fontSize, buttons: pbtns };
};

const R = { base: BASE, label: LABEL, unit: UNIT, pages: {}, player: {}, errors: [] };
for (const key of Object.keys(SIZES)) {
  for (const seed of [true, false]) {
    const todo = names.filter((n) => CASES[n].seed === seed); if (!todo.length) continue;
    await session(key, seed, async ({ page, errs }) => {
      for (const n of todo) {
        const c = CASES[n];
        await page.goto(BASE + '/' + c.hash); await page.waitForSelector(c.page + ' h1', { timeout: 20000 }); await page.waitForTimeout(1300);
        const data = await page.evaluate(inPage, [c.page, UNIT]); R.pages[key + ' ' + n] = data;
        if (SHOT.has(n)) await page.screenshot({ path: HERE + `screenshots/${LABEL}-${key}-${n}.jpg`, type: 'jpeg', quality: 80, scale: 'css' });
        beat(key + ' ' + n);
      }
      R.errors.push(...errs.map((e) => key + ': ' + e));
    });
  }
  // the player title: a short title (one row) and the long ones; the controls must not move
  await session(key, false, async ({ page, errs }) => {
    for (const [n, path] of [['short', P.film], ['trek', `TV Shows/${TREK}/Season 2/01 The Child.mp4`], ['tmnt-long', P.tmnt3], ['narnia', P.narnia], ['test-ep2', P.test2]]) {
      await page.goto(BASE + '/#/play/' + encodeURIComponent(path)); await page.waitForSelector('.ptitle', { timeout: 20000 }); await page.waitForTimeout(2500);
      R.player[key + ' ' + n] = await page.evaluate(inPlayer);
      if (n === 'tmnt-long' || n === 'short') await page.screenshot({ path: HERE + `screenshots/${LABEL}-${key}-player-${n}.jpg`, type: 'jpeg', quality: 80, scale: 'css' });
      await page.goto(BASE + '/#/'); await page.waitForTimeout(300);
      beat('player ' + key + ' ' + n);
    }
    R.errors.push(...errs.map((e) => key + ' player: ' + e));
  });
}
await b.close();
R.complete = true;
writeFileSync(HERE + LABEL + '.json', JSON.stringify(R, null, 1) + '\n');
p.done({ cases: Object.keys(R.pages).length, player: Object.keys(R.player).length });
console.log('wrote', HERE + LABEL + '.json', Object.keys(R.pages).length, 'page cases', Object.keys(R.player).length, 'player cases', R.errors.length, 'page errors');
