// @pocTriage: (#109) proof of the v5.64 entry points in Playwright WebKit with a MOCKED box API (page.route); no Apple TV is touched. The Apple TV button on a movie page and on an episode card opens the popup without opening the player, sends the film at the page's saved place, keeps the page, says "Playing on <name>", closes after a beat; a refusal keeps the popup open; the footer toggle is Home-only; the icons at 38 and 40 px. Every context is wrapped with quiet() (no sound); the iOS Simulator is not used.
// Usage: node proof.mjs <baseUrl> [outDir]. ONLY=entry,dock,icons reruns some sections. Heartbeat: /tmp/p109/progress.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8761';
const HERE = fileURLToPath(new URL('./', import.meta.url)), OUT = process.argv[3] || HERE; mkdirSync(OUT + 'screenshots/', { recursive: true });
const SIZES = { '768x1024': [768, 1024], '1024x768': [1024, 768], '390x844': [390, 844] };
const P_FILM = 'Movies/Test/Test.mp4', P_LONG2 = 'Movies/Long/The Very Long Adventures of a Brave Little Toaster Part 2.mp4', P_EP2 = 'TV Shows/Test Show/Season 1/02 Second One With A Much Longer Name Than The Others.mp4', P_EP1 = 'TV Shows/Test Show/Season 1/01 First One.mp4';
const p = progress('v564-proof', { dir: '/tmp/p109/progress', total: 40, everyMs: 3000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null, on = (n) => !ONLY || ONLY.includes(n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = { base: BASE, checks: [], data: {} };
const check = (name, ok, detail) => { R.checks.push({ name, ok: !!ok, detail: detail === undefined ? null : detail }); if (!ok) console.log('FAIL', name, JSON.stringify(detail)); return !!ok; };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const D = (id, name, model, ready = true) => ({ id, name, model, address: '192.168.68.' + (20 + id.length), ready, reason: ready ? null : 'not_paired' });
const THREE = [D('A1', 'Living Room', 'Apple TV 4K'), D('B22', 'Bedroom', 'Apple TV HD'), D('C333', 'Den', 'Apple TV 4K', false)];
function newMock() {
  const m = { cache: THREE, found: null, scanPolls: 0, play: { ok: true, device: 'Living Room' }, playDelay: 0, log: [], scanning: false, pollsLeft: 0 };
  m.handler = async (route) => {
    const req = route.request(), u = new URL(req.url()), t = +performance.now().toFixed(1), json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (u.pathname.endsWith('/atv/devices')) {
      const refresh = u.searchParams.get('refresh') === '1';
      if (refresh) { m.scanning = true; m.pollsLeft = m.scanPolls; } else if (m.scanning && m.pollsLeft-- <= 0) { m.scanning = false; if (m.found) m.cache = m.found; }
      m.log.push({ t, method: 'GET', url: u.pathname + u.search, scanning: m.scanning, n: m.cache.length });
      return json({ ok: true, scanning: m.scanning, scanned_at: '2026-12-12T10:00:00Z', devices: m.cache });
    }
    if (u.pathname.endsWith('/atv/play')) { const body = JSON.parse(req.postData() || '{}'); m.log.push({ t, method: 'POST', url: u.pathname, body }); if (m.playDelay) await sleep(m.playDelay); return json(m.play); }
    return route.continue();
  };
  return m;
}
const stateKey = 'km.v1.p.guest.state';
const AT = 1765540000000;   // a fixed time: the seed is data, not a clock. A file counts as unfinished from 10 s in until 60 s from its end (lib.js POS_STARTED_S, POS_FINISH_TAIL_S), so the films are given an hour's length
const SEED = { ['pos:' + P_FILM]: { v: { t: 61, d: 3600 }, at: AT + 1 }, ['pos:' + P_LONG2]: { v: { t: 77, d: 3600 }, at: AT + 2 }, ['pos:' + P_EP2]: { v: { t: 45, d: 120 }, at: AT + 3 }, ['pos:' + P_EP1]: { v: { t: 3, d: 120 }, at: AT + 4 } };
async function session(sizeKey, fn, seed = true) {
  const [w, h] = SIZES[sizeKey];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  if (seed) await ctx.addInitScript(([k, s]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, s); }, [stateKey, JSON.stringify(SEED)]);
  await ctx.addInitScript(() => { window.__starts = 0; if (typeof AudioBufferSourceNode !== 'undefined') { const st = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (...a) { window.__starts++; return st.apply(this, a); }; } });   // counts the app's own clips (Web Audio); quiet() keeps them off the speakers
  const page = await ctx.newPage(), mock = newMock();
  await page.route('**/state/v1/**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));   // no profile service: the app stays in its local guest namespace, so this proof reads and writes no shared dev state
  await page.route('**/state/v1/atv/**', mock.handler);
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  try { return await fn({ page, mock, w, h, ctx, errs }); } finally { await ctx.close(); }
}
const rectOf = (page, sel, nth = 0) => page.evaluate(([s, n]) => { const e = document.querySelectorAll(s)[n]; if (!e) return null; const r = e.getBoundingClientRect(); return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) }; }, [sel, nth]);
const tapEl = async (page, sel, nth = 0) => { const r = await rectOf(page, sel, nth); if (!r) throw new Error('no ' + sel); await page.touchscreen.tap(r.left + r.width / 2, r.top + r.height / 2); };
const popup = (page) => page.evaluate(() => { const e = document.querySelector('#patv-page'); if (!e) return null; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return { hidden: e.hidden, side: e.dataset.side, left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1), backdrop: cs.backdropFilter || cs.webkitBackdropFilter || 'none', bg: cs.backgroundColor, rows: [...e.querySelectorAll('.patv-row')].map((x) => ({ id: x.dataset.id, state: x.dataset.state, disabled: x.disabled, h: +x.getBoundingClientRect().height.toFixed(1), name: x.querySelector('.patv-name').textContent, ok: (x.querySelector('.patv-ok') || {}).textContent || '', fail: (x.querySelector('.patv-fail') || {}).textContent || '' })), msg: e.querySelector('.patv-msg').textContent.trim() }; });
const popOpen = async (page) => { const q = await popup(page); return !!q && !q.hidden; };
const state = (page) => page.evaluate(() => ({ hash: location.hash, videos: document.querySelectorAll('video').length, playerShown: !!document.querySelector('#player .pstage video'), scrollY: Math.round(scrollY), view: document.body.dataset.view }));
const shot = (page, name) => page.screenshot({ path: OUT + 'screenshots/' + name + '.jpg', type: 'jpeg', quality: 82, scale: 'css' });
const posts = (mock) => mock.log.filter((x) => x.method === 'POST');
const insideViewport = (q, w, h) => q.left >= 0 && q.right <= w && q.top >= 0 && q.bottom <= h;
const overlap = (a, c) => a.left < c.right - 0.01 && c.left < a.right - 0.01 && a.top < c.bottom - 0.01 && c.top < a.bottom - 0.01;

// ============================================================ entry: the movie page and an episode card, three sizes
for (const key of on('entry') ? Object.keys(SIZES) : []) {
  const [w, h] = SIZES[key], out = (R.data['entry-' + key] = {});
  // ---- movie page
  await session(key, async ({ page, mock, errs, ctx }) => {
    await page.goto(BASE + '/#/movie/m-test-film'); await page.waitForSelector('#movie .mrow .atvpick', { timeout: 15000 }); await page.waitForTimeout(1500);
    const kids = await page.evaluate(() => [...document.querySelectorAll('#movie .mrow > *')].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className.split(' ').pop(), g: (e.querySelector('svg') || {}).dataset ? e.querySelector('svg').dataset.g : null, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; }));
    out.row = kids.map((k) => ({ cls: k.cls, g: k.g, w: +k.w.toFixed(1), h: +k.h.toFixed(1) }));
    check(key + ' movie row order: Play, Restart, Apple TV, AirPlay', ['mplay', 'restart', 'atvpick', 'airbtn'].every((c, i) => kids[i] && kids[i].cls === c) || ['mplay', 'restart', 'tvrow', 'airbtn'].every((c, i) => kids[i] && kids[i].cls === c), kids.map((k) => k.cls));
    check(key + ' movie row glyphs: appletv before airplayaudio', kids[2].g === 'appletv' && kids[3].g === 'airplayaudio', kids.map((k) => k.g));
    check(key + ' movie row targets >= 44 px', kids.every((k) => k.w >= 44 && k.h >= 44), kids.map((k) => [k.w, k.h]));
    check(key + ' movie row: nothing overlaps', kids.every((a, i) => kids.every((c, j) => j <= i || !overlap(a, c))));
    const rowR = await rectOf(page, '#movie .mrow'); check(key + ' movie row: every button inside the row', kids.every((k) => k.left >= rowR.left - 0.5 && k.right <= rowR.right + 0.5));
    const s0 = await state(page), btn0 = await rectOf(page, '#movie .atvpick');
    // saved place 61.4 s of 120: unfinished -> the Apple TV starts at 61
    mock.log = [];
    await page.touchscreen.tap(btn0.left + btn0.width / 2, btn0.top + btn0.height / 2); await page.waitForTimeout(500);
    const s1 = await state(page), q = await popup(page);
    check(key + ' movie: the popup is open', q && !q.hidden, q && q.hidden);
    check(key + ' movie: the player did not open (hash unchanged, no <video>)', s1.hash === s0.hash && s1.videos === s0.videos && !s1.playerShown, [s0, s1]);
    check(key + ' movie: popup is solid (no backdrop blur), inside the viewport', q.backdrop === 'none' && insideViewport(q, w, h), [q.backdrop, q.left, q.top, q.right, q.bottom]);
    check(key + ' movie: popup hangs from the button (' + q.side + ')', q.side === 'below' ? Math.abs(q.top - btn0.bottom - 12) <= 2 : Math.abs(btn0.top - q.bottom - 12) <= 2, [q.side, q.top, q.bottom, btn0.top, btn0.bottom]);
    await page.waitForTimeout(600);
    const q2 = await popup(page);
    check(key + ' movie: rows are at least 44 px (72 px)', q2.rows.length === 3 && q2.rows.every((r) => r.h >= 44), q2.rows.map((r) => r.h));
    out.moviePopup = { side: q.side, rect: [q.left, q.top, q.right, q.bottom], rows: q2.rows.map((r) => r.h) };
    const gets = mock.log.filter((x) => x.method === 'GET'); check(key + ' movie: one scan, asked for by the press', gets.filter((x) => x.url.includes('refresh=1')).length === 1 && !gets[0].url.includes('refresh'), gets.map((x) => x.url));
    await shot(page, 'popup-movie-' + key);
    const qBefore = { blockedConnects: await page.evaluate(() => window.__starts) };
    await tapEl(page, '#patv-page .patv-row[data-id="A1"]'); await page.waitForTimeout(500);
    const q3 = await popup(page), sent = q3.rows.find((r) => r.id === 'A1');
    check(key + ' movie: the row says Playing on Living Room', sent && sent.ok === 'Playing on Living Room' && sent.state === 'sent', sent);
    const body = (posts(mock)[0] || {}).body; check(key + ' movie: POST body is { id, path, position } at the saved place (61)', body && body.id === 'A1' && body.path === P_FILM && body.position === 61 && Object.keys(body).sort().join() === 'id,path,position', body);
    check(key + ' movie: exactly one POST', posts(mock).length === 1, posts(mock).length);
    const qAfter = { blockedConnects: await page.evaluate(() => window.__starts) }; out.clipsStarted = [qBefore.blockedConnects, qAfter.blockedConnects];
    check(key + ' movie: the success clip of the app started (a Web Audio source started; quiet() kept it off the speakers)', qAfter.blockedConnects > qBefore.blockedConnects, [qBefore.blockedConnects, qAfter.blockedConnects]);
    await shot(page, 'popup-movie-sent-' + key);
    await tapEl(page, '#patv-page .patv-row[data-id="B22"]').catch(() => {}); await page.waitForTimeout(100);
    check(key + ' movie: a second tap during the beat sends nothing', posts(mock).length === 1, posts(mock).length);
    await page.waitForTimeout(1900);
    const q4 = await popup(page), s2 = await state(page), btn1 = await rectOf(page, '#movie .atvpick');
    check(key + ' movie: the popup closed after a beat; the page stayed (same hash, no <video>, same scroll, button in place)', q4.hidden && s2.hash === s0.hash && s2.videos === s0.videos && s2.scrollY === s0.scrollY && JSON.stringify(btn0) === JSON.stringify(btn1), [q4.hidden, s2, btn0, btn1]);
    check(key + ' movie: no page errors', errs.length === 0, errs);
    // ---- a refusal keeps the popup open with the box's own line
    mock.play = { ok: false, error: 'infuse_missing', message: '' }; mock.log = [];
    await page.touchscreen.tap(btn0.left + btn0.width / 2, btn0.top + btn0.height / 2); await page.waitForTimeout(800);
    await tapEl(page, '#patv-page .patv-row[data-id="A1"]'); await page.waitForTimeout(700);
    const q5 = await popup(page), row = q5.rows.find((r) => r.id === 'A1'), s3 = await state(page);
    check(key + ' movie: a refusal keeps the popup open with its line, the page as it was', !q5.hidden && /Infuse is not on that Apple TV/.test(row.fail) && row.state === 'failed' && s3.hash === s0.hash && s3.videos === s0.videos && !s3.playerShown, [q5.hidden, row, s3]);
    await shot(page, 'popup-movie-refused-' + key);
    await sleep(2200); check(key + ' movie: the refusal popup is still open 2 s later (no beat close)', await popOpen(page));
    // ---- an outside tap closes it and goes no further
    await page.touchscreen.tap(w / 2, 30); await page.waitForTimeout(300);
    check(key + ' movie: a tap outside closes it, the player does not open', !(await popOpen(page)) && (await state(page)).hash === s0.hash && !(await state(page)).playerShown);
  });
  beat('movie ' + key);
  // ---- episode card
  await session(key, async ({ page, mock, errs }) => {
    await page.goto(BASE + '/#/show/s-test-show'); await page.waitForSelector('#show .ep .atvpick', { timeout: 15000 }); await page.waitForTimeout(1800);
    const info = await page.evaluate(() => [...document.querySelectorAll('#show .ep')].slice(0, 6).map((ep) => { const l = ep.querySelector('.eplink').getBoundingClientRect(), bs = [...ep.querySelectorAll('.epacts > *')].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return { g: e.querySelector('svg').dataset.g, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height }; }); return { card: { left: l.left, right: l.right, top: l.top, bottom: l.bottom }, bs }; }));
    check(key + ' cards: Apple TV then AirPlay in the corner, each >= 44 px, no overlap, inside the card', info.every((c) => c.bs.length === 2 && c.bs[0].g === 'appletv' && c.bs[1].g === 'airplayaudio' && c.bs.every((x) => x.w >= 44 && x.h >= 44 && x.left >= c.card.left && x.right <= c.card.right && x.top >= c.card.top && x.bottom <= c.card.bottom) && !overlap(c.bs[0], c.bs[1])), info[0]);
    out.cardButtons = info[0].bs.map((x) => ({ g: x.g, w: +x.w.toFixed(1), h: +x.h.toFixed(1), fromCardRight: +(info[0].card.right - x.right).toFixed(1), fromCardBottom: +(info[0].card.bottom - x.bottom).toFixed(1) }));
    // scroll the second card into the middle so its button is on screen at every size
    await page.evaluate(() => document.querySelectorAll('#show .ep')[1].scrollIntoView({ block: 'center' })); await page.waitForTimeout(500);
    const s0 = await state(page), b1 = await rectOf(page, '#show .ep:nth-child(2) .atvpick');
    mock.log = [];
    await page.touchscreen.tap(b1.left + b1.width / 2, b1.top + b1.height / 2); await page.waitForTimeout(900);
    const s1 = await state(page), q = await popup(page);
    check(key + ' card: the popup is open; the player did not open (hash unchanged, no <video>)', q && !q.hidden && s1.hash === s0.hash && s1.videos === s0.videos && !s1.playerShown, [q && q.hidden, s0, s1]);
    check(key + ' card: popup solid, inside the viewport, rows >= 44 px', q.backdrop === 'none' && insideViewport(q, w, h) && q.rows.length === 3 && q.rows.every((r) => r.h >= 44), [q.backdrop, q.left, q.top, q.right, q.bottom, q.rows.map((r) => r.h)]);
    out.cardPopup = { side: q.side, rect: [q.left, q.top, q.right, q.bottom] };
    await shot(page, 'popup-card-' + key);
    await tapEl(page, '#patv-page .patv-row[data-id="B22"]'); await page.waitForTimeout(500);
    const body = (posts(mock)[0] || {}).body; check(key + ' card: POST body has this episode\'s path and its saved place (45)', body && body.id === 'B22' && body.path === P_EP2 && body.position === 45, body);
    const q3 = await popup(page); check(key + ' card: the row says Playing on Bedroom', q3.rows.find((r) => r.id === 'B22').ok === 'Playing on Bedroom', q3.rows);
    await shot(page, 'popup-card-sent-' + key);
    await page.waitForTimeout(2200);
    const s2 = await state(page), b2 = await rectOf(page, '#show .ep:nth-child(2) .atvpick');
    check(key + ' card: closed after a beat, page unchanged (hash, no <video>, scroll, button in place)', !(await popOpen(page)) && s2.hash === s0.hash && s2.videos === s0.videos && s2.scrollY === s0.scrollY && JSON.stringify(b1) === JSON.stringify(b2), [s0, s2, b1, b2]);
    // the first episode: saved at 3 s (under the 5 s start rule) -> 0
    await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400);
    mock.log = []; await page.evaluate(() => document.querySelectorAll('#show .ep')[0].scrollIntoView({ block: 'center' })); await page.waitForTimeout(400);
    const b0 = await rectOf(page, '#show .ep:nth-child(1) .atvpick'); await page.touchscreen.tap(b0.left + b0.width / 2, b0.top + b0.height / 2); await page.waitForTimeout(800);
    await tapEl(page, '#patv-page .patv-row[data-id="A1"]'); await page.waitForTimeout(400);
    const body0 = (posts(mock)[0] || {}).body; check(key + ' card: a place under 5 s starts at 0', body0 && body0.path === P_EP1 && body0.position === 0, body0);
    // an outside tap on another card's link while open: closes, does not play
    await page.waitForTimeout(2100);
    await page.evaluate(() => document.querySelectorAll('#show .ep')[1].scrollIntoView({ block: 'center' })); await page.waitForTimeout(400);
    const b1b = await rectOf(page, '#show .ep:nth-child(2) .atvpick'); await page.touchscreen.tap(b1b.left + b1b.width / 2, b1b.top + b1b.height / 2); await page.waitForTimeout(700);
    const pt = await page.evaluate(() => { const sc = document.querySelector('.patv-scrim.onpage'); for (let y = 40; y < innerHeight; y += 24) for (let x = 12; x < innerWidth; x += 24) { if (document.elementFromPoint(x, y) !== sc) continue; sc.style.pointerEvents = 'none'; const el = document.elementFromPoint(x, y); sc.style.pointerEvents = ''; if (el && el.closest('.eplink')) return [x, y]; } return null; });   // a point over a card's link that the scrim covers (not under the popup)
    check(key + ' card: found a card link under the scrim to tap', !!pt, pt); await page.touchscreen.tap(pt[0], pt[1]); await page.waitForTimeout(500);
    const s4 = await state(page); check(key + ' card: a tap on a card while the popup is open only closes it (no player)', !(await popOpen(page)) && !s4.playerShown && s4.videos === s0.videos && s4.hash === s0.hash, s4);
    check(key + ' card: no page errors', errs.length === 0, errs);
  });
  beat('card ' + key);
}
// ---- a movie with several files: the Apple TV button sends the file Play would play (the unfinished one), at its place; one with nothing saved starts at 0
if (on('entry')) await session('768x1024', async ({ page, mock }) => {
  await page.goto(BASE + '/#/movie/m-long'); await page.waitForSelector('#movie .mrow .atvpick', { timeout: 15000 }); await page.waitForTimeout(1500);
  await tapEl(page, '#movie .atvpick'); await page.waitForTimeout(900); await tapEl(page, '#patv-page .patv-row[data-id="A1"]'); await page.waitForTimeout(500);
  const body = (posts(mock)[0] || {}).body; check('two-file movie: sends the unfinished file (part 2) at its place (77)', body && body.path === P_LONG2 && body.position === 77, body);
});
if (on('entry')) await session('768x1024', async ({ page, mock }) => {
  await page.goto(BASE + '/#/movie/m-long'); await page.waitForSelector('#movie .mrow .atvpick', { timeout: 15000 }); await page.waitForTimeout(1500);
  await shot(page, 'movie-long-768x1024');
  await tapEl(page, '#movie .atvpick'); await page.waitForTimeout(900); await tapEl(page, '#patv-page .patv-row[data-id="A1"]'); await page.waitForTimeout(500);
  const body = (posts(mock)[0] || {}).body; check('no saved place at all: position 0 and the first file', body && body.position === 0 && /Part 1/.test(body.path), body);
}, false);
beat('entry done');

// ============================================================ the footer toggle: Home only
for (const key of on('dock') ? Object.keys(SIZES) : []) {
  const out = (R.data['dock-' + key] = {});
  await session(key, async ({ page }) => {
    const info = () => page.evaluate(() => { const d = document.querySelector('#dock'), r = d.getBoundingClientRect(), cs = getComputedStyle(d), t = document.querySelector('#tabs').getBoundingClientRect(); return { view: document.body.dataset.view, inert: d.inert, visibility: cs.visibility, w: +r.width.toFixed(2), h: +r.height.toFixed(2), tabs: [+t.width.toFixed(2), +t.height.toFixed(2), +t.top.toFixed(2)], anims: d.getAnimations({ subtree: true }).map((a) => a.animationName), canFocus: (() => { const bt = document.querySelector('#tabs button'); bt.focus(); return document.activeElement === bt; })(), docH: document.documentElement.scrollHeight, innerH: innerHeight }; });
    await page.goto(BASE + '/'); await page.waitForSelector('.card, .poster'); await page.waitForTimeout(3500);
    const home = out.home = await info(); check(key + ' dock: Home is drawn and live', home.view === 'home' && !home.inert && home.visibility === 'visible' && home.h > 40, home);
    await page.evaluate(() => { document.activeElement && document.activeElement.blur(); });
    await page.evaluate(() => document.querySelector('#tabs button[data-tab="movies"]').click()); await page.waitForTimeout(1500);   // a selected tab, to prove its animations do not replay either
    const homeSel = out.homeSelected = await info();
    for (const [name, hash] of [['movie', '#/movie/m-test-film'], ['show', '#/show/s-test-show']]) {
      await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(1600);
      const d = out[name] = await info();
      check(key + ' dock on the ' + name + ' page: 0 px tall, hidden, inert, cannot take focus', d.view === name && d.h === 0 && d.inert && d.visibility === 'hidden' && !d.canFocus, d);
      // search open and closed does not wake it
      await page.evaluate(() => document.querySelector('#searchBtn').click()); await page.waitForTimeout(500);
      await page.evaluate(() => document.querySelector('#sx').click()); await page.waitForTimeout(500);
      const d2 = await info(); check(key + ' dock on the ' + name + ' page after search opened and closed: still inert and 0 px', d2.inert && d2.h === 0, d2);
      out[name + 'PageBottom'] = await page.evaluate(() => { const m = document.querySelector('main.page:not([hidden])'); const r = m.getBoundingClientRect(); return { top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1), padBottom: getComputedStyle(m).paddingBottom, innerH: innerHeight }; });
    }
    await page.evaluate(() => { location.hash = ''; }); await page.waitForTimeout(300);
    const early = await info(); await page.waitForTimeout(1500);
    const back = out.homeAgain = await info();
    check(key + ' dock back on Home: same box as before (w, h, toggle size and place), live again', back.view === 'home' && !back.inert && back.visibility === 'visible' && back.w === homeSel.w && back.h === homeSel.h && JSON.stringify(back.tabs) === JSON.stringify(homeSel.tabs), [homeSel, back]);
    check(key + ' dock back on Home: the pop-in (toggle-pop, #49) does not replay 0.3 s after the return', !early.anims.includes('toggle-pop'), early.anims);
    // search on Home: inert while open, live after
    await page.evaluate(() => document.querySelector('#searchBtn').click()); await page.waitForTimeout(500);
    const so = await info(); await page.evaluate(() => document.querySelector('#sx').click()); await page.waitForTimeout(500); const sc = await info();
    check(key + ' dock on Home: inert while search is open, live after it closes', so.inert && !sc.inert, [so.inert, sc.inert]);
    // a deep link straight to a detail page, then Home: the toggle is there, whole, not stuck hidden
    await page.goto(BASE + '/#/movie/m-test-film'); await page.waitForSelector('#movie .mrow'); await page.waitForTimeout(2500);
    await page.evaluate(() => { location.hash = ''; }); await page.waitForTimeout(1500);
    const deep = out.deepLinkThenHome = await info(); const op = await page.evaluate(() => getComputedStyle(document.querySelector('#tabs')).opacity);
    check(key + ' dock: opening on a movie page, then Home, shows the toggle whole', deep.view === 'home' && !deep.inert && deep.visibility === 'visible' && deep.h > 40 && op === '1', [deep, op]);
    await shot(page, 'home-after-deeplink-' + key);
  });
  beat('dock ' + key);
}

// ============================================================ the icons at 38 and 40 px, rendered
if (on('icons')) {
  const app = readFileSync(new URL('../../../web/app.js', import.meta.url), 'utf8');
  const g = (n) => (new RegExp("  " + n + ": \\['(?:fill|solid|)', '([^']+)'\\]").exec(app) || [])[1];
  const paths = { appletv: g('appletv'), airplayaudio: g('airplayaudio') }; check('icon paths found', paths.appletv && paths.airplayaudio, Object.keys(paths));
  const old = { tv: 'M5.1 3.4H18.9A3.1 3.1 0 0 1 22 6.5V14.5A3.1 3.1 0 0 1 18.9 17.6H5.1A3.1 3.1 0 0 1 2 14.5V6.5A3.1 3.1 0 0 1 5.1 3.4ZM7.8 19.4H16.2A1.1 1.1 0 0 1 16.2 21.6H7.8A1.1 1.1 0 0 1 7.8 19.4Z', airplay: 'M5 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-1M12 15l5 6H7z' };
  const cell = (label, d, px, stroke) => `<div class="c"><svg viewBox="0 0 24 24" width="${px}" height="${px}" style="${stroke ? 'fill:none;stroke:#fff;stroke-width:3;stroke-linecap:round;stroke-linejoin:round' : 'fill:#fff;stroke:none'}"><path d="${d}"/></svg><small>${label} ${px}px</small></div>`;
  const html = `<style>body{margin:0;background:#1b1140;color:#d6cfff;font:12px system-ui;padding:20px}.r{display:flex;gap:28px;align-items:end;margin-bottom:26px}.c{text-align:center}.bg2{background:rgba(27,17,64,.55);box-shadow:inset 0 0 0 3px rgba(255,255,255,.3);border-radius:32px;padding:20px;display:inline-block}small{display:block;margin-top:6px}</style>
  <div class="r">${[38, 40, 64].map((px) => cell('appletv', paths.appletv, px)).join('')}${[38, 40, 64].map((px) => cell('airplayaudio', paths.airplayaudio, px)).join('')}</div>
  <div class="r">${[38, 40, 64].map((px) => cell('OLD tv', old.tv, px)).join('')}${[38, 40, 64].map((px) => cell('OLD airplay', old.airplay, px, true)).join('')}</div>
  <div class="r"><div class="bg2">${cell('appletv', paths.appletv, 40)}</div><div class="bg2">${cell('airplayaudio', paths.airplayaudio, 40)}</div><div class="bg2" style="background:#fff;box-shadow:none;color:#000">${cell('appletv on white', paths.appletv, 40).replace('fill:#fff', 'fill:#000')}</div></div>`;
  for (const dpr of [1, 3]) { const ctx = await b.newContext({ viewport: { width: 760, height: 330 }, deviceScaleFactor: dpr }); await quiet(ctx); const pg = await ctx.newPage(); await pg.setContent(html); await pg.screenshot({ path: OUT + 'screenshots/icons-dpr' + dpr + '.png' }); await ctx.close(); }
  beat('icons');
}
R.pass = R.checks.every((c) => c.ok); R.counts = { checks: R.checks.length, passed: R.checks.filter((c) => c.ok).length };
writeFileSync(OUT + 'results.json', JSON.stringify(R, null, 1)); p.done(R.counts); await b.close();
console.log(R.counts.passed + '/' + R.counts.checks + ' checks pass'); process.exit(R.pass ? 0 : 1);
