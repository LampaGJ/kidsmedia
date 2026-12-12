// @pocTriage: (#105) proof of the Apple TV button, its popup and the hand-off in Playwright WebKit with a MOCKED box API (page.route); the real box side (Part A) is not needed and no Apple TV is touched. Every context is wrapped with quiet() (no sound), the iOS Simulator is not used.
// Usage: node proof.mjs <baseUrl> [outDir]. Sections: geometry (4 sizes: popup inside the viewport, rows >= 64 px, the bar against the #103 numbers), states (looking, list, more, empty, error, not set up, sending, refusal at 2 sizes, with screenshots),
// flow (open from the cache at once, one scan only on the press, 2 s polling, the 45 s stop, the controls held, outside tap and second tap close), handoff (position rule, success closes onto the movie page and the show page, refusal keeps the film playing, timeout 35 s).
// Heartbeat: /tmp/p105/progress via the progress helper.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8757';
const HERE = fileURLToPath(new URL('./', import.meta.url)), OUT = process.argv[3] || HERE; mkdirSync(OUT + 'screenshots/', { recursive: true });
const SIZES = { 'ipad-portrait': [820, 1180, 2], 'ipad-landscape': [1180, 820, 2], 'iphone-portrait': [393, 852, 3], 'iphone-landscape': [852, 393, 3] };
const SHOT_SIZES = ['ipad-portrait', 'iphone-portrait'];
const MOVIE = 'Movies/Test/Test.mp4';
const p = progress('apple-tv-handoff-ui', { dir: '/tmp/p105/progress', total: 60, everyMs: 3000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null, on = (n) => !ONLY || ONLY.includes(n);   // ONLY=handoff,flow reruns just those sections
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const R = { base: BASE, sizes: {}, checks: [], notes: [] };
const check = (name, ok, detail) => { R.checks.push({ name, ok: !!ok, detail: detail === undefined ? null : detail }); if (!ok) console.log('FAIL', name, JSON.stringify(detail)); return !!ok; };
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const D = (id, name, model, ready = true) => ({ id, name, model, address: '192.168.68.' + (20 + id.length), ready, reason: ready ? null : 'not_paired' });
const THREE = [D('A1', 'Living Room', 'Apple TV 4K'), D('B22', 'Bedroom', 'Apple TV HD'), D('C333', 'Den', 'Apple TV 4K', false)];
const SIX = [...THREE, D('D4444', 'Kitchen', 'Apple TV 4K'), D('E55555', 'Playroom', 'Apple TV 4K'), D('F666666', 'Garage', 'Apple TV HD', false)];

// ---- the mocked box: the contract of issue #105
function newMock() {
  const m = { cache: [], found: null, scanPolls: 0, hold: false, down: false, play: { ok: true, device: 'Living Room' }, playDelay: 0, log: [], scanning: false, pollsLeft: 0 };
  m.reset = () => { m.log = []; m.scanning = false; };
  m.handler = async (route) => {
    const req = route.request(), u = new URL(req.url()), t = +performance.now().toFixed(1), json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (m.down) { m.log.push({ t, method: req.method(), url: u.pathname + u.search, down: true }); return route.abort('connectionrefused'); }
    if (u.pathname.endsWith('/atv/devices')) {
      const refresh = u.searchParams.get('refresh') === '1';
      if (refresh) { m.scanning = true; m.pollsLeft = m.scanPolls; }
      else if (m.scanning && !m.hold && m.pollsLeft-- <= 0) { m.scanning = false; if (m.found) m.cache = m.found; }
      m.log.push({ t, method: 'GET', url: u.pathname + u.search, scanning: m.scanning, n: m.cache.length });
      return json({ ok: true, scanning: m.scanning, scanned_at: '2026-12-12T10:00:00Z', devices: m.cache });
    }
    if (u.pathname.endsWith('/atv/play')) {
      const body = JSON.parse(req.postData() || '{}'); m.log.push({ t, method: 'POST', url: u.pathname, body });
      if (m.playDelay) await sleep(m.playDelay);
      return json(m.play);
    }
    return route.continue();
  };
  return m;
}
async function session(sizeKey, fn) {
  const [w, h, dpr] = SIZES[sizeKey];
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage(), mock = newMock(); await page.route('**/state/v1/atv/**', mock.handler);
  const errs = []; page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  try { return await fn({ page, mock, w, h, ctx, errs }); } finally { await ctx.close(); }
}
const playing = (page) => page.evaluate(() => { const v = document.querySelector('.pstage video'); return !!v && !v.paused && !v.ended; });
async function openFrom(page, hash, mock) {   // a detail page, then its own play link: the way a child starts a film, so "back" has a page to return to
  await page.goto(BASE + '/#' + hash); await page.waitForSelector('a[href*="#/play/"]', { timeout: 15000 }); await page.waitForTimeout(1200);
  const c = await page.evaluate(() => { const a = document.querySelector('a[href*="#/play/"]'); const r = a.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
  await page.touchscreen.tap(c[0], c[1]);
  await page.waitForSelector('.pstage video', { timeout: 15000 });
  await page.waitForFunction(() => { const v = document.querySelector('.pstage video'); return v && v.readyState >= 3; }, null, { timeout: 20000 });
  await page.waitForTimeout(400);
  if (!(await playing(page))) { await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(500); }
  if (mock) mock.reset();
}
const centre = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
async function tap(page, sel) { const c = await centre(page, sel); if (!c) throw new Error('no ' + sel); await page.touchscreen.tap(c[0], c[1]); }
const rect = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); const o = {}; for (const k of ['left', 'top', 'right', 'bottom', 'width', 'height']) o[k] = +r[k].toFixed(1); return o; }, sel);
const reveal = async (page, w) => { if ((await page.evaluate(() => document.querySelector('.pctl').dataset.show)) === '0') { await page.touchscreen.tap(w / 2, 150); await page.waitForTimeout(300); } };   // the first press on a hidden layer only brings the controls back (#103)
const showControls = async (page) => { await page.evaluate(() => document.querySelector('.pstage video').pause()); await page.waitForTimeout(250); };
const popupOpen = (page) => page.evaluate(() => { const e = document.querySelector('.patv'); return !!e && !e.hidden; });
const texts = (page) => page.evaluate(() => { const e = document.querySelector('.patv'); if (!e || e.hidden) return null; return { msg: document.querySelector('.patv-msg').textContent.trim(), more: document.querySelector('.patv-more').textContent.trim(), spin: document.querySelectorAll('.patv-spin').length, rows: [...document.querySelectorAll('.patv-row')].map((r) => ({ id: r.dataset.id, state: r.dataset.state, disabled: r.disabled, name: r.querySelector('.patv-name').textContent, model: (r.querySelector('.patv-model') || {}).textContent || '', note: (r.querySelector('.patv-note') || {}).textContent || '', fail: (r.querySelector('.patv-fail') || {}).textContent || '' })) }; });
const shot = (page, name) => page.screenshot({ path: OUT + 'screenshots/' + name + '.jpg', type: 'jpeg', quality: 78, scale: 'css' });
const pos = (page) => page.evaluate(() => { const v = document.querySelector('.pstage video'); return v ? { t: +v.currentTime.toFixed(2), paused: v.paused } : null; });

// ================================================================== geometry + states, per size
for (const key of on('geometry') ? Object.keys(SIZES) : []) {
  beat('geometry ' + key);
  R.sizes[key] = await session(key, async ({ page, mock, w, h, errs }) => {
    const out = { viewport: [w, h] };
    await openFrom(page, '/movie/m-test-film', mock); await showControls(page);
    out.fsHidden = await page.evaluate(() => document.querySelector('.pfs').hidden);
    out.buttons = await page.evaluate(() => [...document.querySelectorAll('.pbtns > *')].map((e) => ({ cls: e.className.replace('pbtn ', ''), hidden: e.hidden || getComputedStyle(e).visibility === 'hidden' || getComputedStyle(e).display === 'none', w: Math.round(e.getBoundingClientRect().width), label: e.getAttribute('aria-label') })));
    out.barClosed = await rect(page, '.pbar'); out.btn = await rect(page, '.ptv'); out.pbtns = await rect(page, '.pbtns');
    out.firstFrameBars = null;
    // open it with a list of three, then six (scrolls)
    for (const [label, list] of [['three', THREE], ['six', SIX]]) {
      mock.cache = list; mock.found = list; mock.scanPolls = 0; mock.reset();
      await tap(page, '.ptv'); await page.waitForTimeout(500);
      const g = await page.evaluate(() => {
        const q = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
        const rows = [...document.querySelectorAll('.patv-row')].map((e) => +e.getBoundingClientRect().height.toFixed(1)), pop = document.querySelector('.patv'), list = document.querySelector('.patv-list');
        return { pop: q('.patv'), bar: q('.pbar'), btn: q('.ptv'), rows, minRow: rows.length ? Math.min(...rows) : null, scrolls: list.scrollHeight > list.clientHeight + 1, listScrollH: list.scrollHeight, listClientH: list.clientHeight, innerWidth, innerHeight, maxHeightStyle: pop.style.maxHeight, caret: pop.style.getPropertyValue('--caret'), show: document.querySelector('.pctl').dataset.show };
      });
      g.inside = g.pop.left >= 0 && g.pop.right <= g.innerWidth && g.pop.top >= 0 && g.pop.bottom <= g.innerHeight; g.aboveBar = g.pop.bottom <= g.bar.top; g.rightEdgeToButton = +(g.pop.right - g.btn.right).toFixed(1);
      out['open_' + label] = g;
      check(`${key} ${label}: popup inside the viewport`, g.inside, g.pop); check(`${key} ${label}: popup above the bar`, g.aboveBar, [g.pop.bottom, g.bar.top]);
      check(`${key} ${label}: every row at least 64 px`, g.minRow >= 64, g.rows);
      check(`${key} ${label}: the bar is the same box with the popup open`, JSON.stringify(g.bar) === JSON.stringify({ left: out.barClosed.left, top: out.barClosed.top, right: out.barClosed.right, bottom: out.barClosed.bottom, w: out.barClosed.width, h: out.barClosed.height }), [g.bar, out.barClosed]);
      if (label === 'three' && SHOT_SIZES.concat(['ipad-landscape', 'iphone-landscape']).includes(key)) { await shot(page, `list-${key}`); }
      if (label === 'six' && key === 'iphone-landscape') await shot(page, `list-six-scrolls-${key}`);
      await tap(page, '.ptv'); await page.waitForTimeout(250);   // the button again closes
      check(`${key} ${label}: the button again closes it`, !(await popupOpen(page)));
    }
    out.barAfterClose = await rect(page, '.pbar'); check(`${key}: the bar is unchanged after the popup closed`, JSON.stringify(out.barAfterClose) === JSON.stringify(out.barClosed), [out.barAfterClose, out.barClosed]);
    out.gapToBottom = +(h - out.barClosed.bottom).toFixed(1);
    // the #103 numbers (build 5.61.0, 4 buttons): the bar's left, right, top, bottom and height, from results-after.json
    try {
      const old = JSON.parse(readFileSync(HERE + '../2026-12-12-player-responsiveness/results-after.json', 'utf8')).sizes[key].bar.notFullscreen.pbar;
      out.bar103 = old; out.barVs103 = { left: +(out.barClosed.left - old.left).toFixed(1), right: +(out.barClosed.right - old.right).toFixed(1), top: +(out.barClosed.top - old.top).toFixed(1), bottom: +(out.barClosed.bottom - old.bottom).toFixed(1), h: +(out.barClosed.height - old.h).toFixed(1) };
      check(`${key}: the bar's box and bottom edge are the #103 numbers`, Object.values(out.barVs103).every((x) => Math.abs(x) <= 0.5), out.barVs103);
    } catch (e) { out.bar103 = 'unreadable: ' + e.message; check(`${key}: #103 numbers readable`, false, e.message); }
    // five buttons on a narrow phone: magic's own button shown too (the worst case): does the group stay inside the bar?
    await page.evaluate(() => { document.querySelector('.pcutbtn').hidden = false; });
    out.fiveButtons = await page.evaluate(() => { const bar = document.querySelector('.pbar').getBoundingClientRect(), g = document.querySelector('.pbtns').getBoundingClientRect(), first = [...document.querySelectorAll('.pbtns > *')].find((e) => !e.hidden && getComputedStyle(e).display !== 'none').getBoundingClientRect(), last = [...document.querySelectorAll('.pbtns > *')].filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').pop().getBoundingClientRect(); return { barLeft: bar.left, barRight: bar.right, firstLeft: +first.left.toFixed(1), lastRight: +last.right.toFixed(1), insideBar: first.left >= bar.left && last.right <= bar.right, barH: +bar.height.toFixed(1) }; });
    check(`${key}: with magic's button shown too, all buttons stay inside the bar`, out.fiveButtons.insideBar, out.fiveButtons);
    await page.evaluate(() => { document.querySelector('.pcutbtn').hidden = true; });
    out.pageErrors = errs; check(`${key}: no page errors`, errs.length === 0, errs);
    return out;
  });
}

// ================================================================== states with screenshots at two sizes
for (const key of on('states') ? SHOT_SIZES : []) {
  beat('states ' + key);
  const st = {};
  await session(key, async ({ page, mock }) => {
    await openFrom(page, '/movie/m-test-film', mock); await showControls(page);
    const open = async () => { await tap(page, '.ptv'); await page.waitForTimeout(350); };
    const close = async () => { if (await popupOpen(page)) { await tap(page, '.ptv'); await page.waitForTimeout(200); } };
    // looking: nothing cached, the scan is still running
    Object.assign(mock, { cache: [], found: null, hold: true, scanPolls: 99 }); mock.reset(); await open(); st.looking = await texts(page); await shot(page, `state-looking-${key}`);
    check(`${key} looking: the words and a spinner`, st.looking.msg === 'Looking for Apple TVs...' && st.looking.spin === 1 && st.looking.rows.length === 0, st.looking); await close();
    // list, with the scan still running: more line
    Object.assign(mock, { cache: THREE, hold: true }); mock.reset(); await open(); st.more = await texts(page); await shot(page, `state-list-scanning-${key}`);
    check(`${key} list while scanning: ready ones first by name (Bedroom, Living Room), then Den greyed, and Looking for more...`, st.more.rows.map((r) => r.id).join() === 'B22,A1,C333' && st.more.more === 'Looking for more...' && st.more.rows[2].disabled && st.more.rows[2].note === 'Not set up', st.more); await close();
    // list, finished
    Object.assign(mock, { cache: THREE, hold: false, scanPolls: 0 }); mock.reset(); await open(); await page.waitForTimeout(2600); st.list = await texts(page); await shot(page, `state-list-${key}`);
    check(`${key} list: Living Room and Bedroom ready, Den Not set up and disabled, the model small`, st.list.rows.length === 3 && !st.list.rows[0].disabled && st.list.rows.find((r) => r.id === 'A1').model === 'Apple TV 4K' && st.list.rows[2].state === 'unset' && st.list.more === '', st.list); await close();
    // empty
    Object.assign(mock, { cache: [], found: [], hold: false, scanPolls: 0 }); mock.reset(); await open(); await page.waitForTimeout(2600); st.empty = await texts(page); await shot(page, `state-empty-${key}`);
    check(`${key} empty: No Apple TV found on this Wi-Fi`, st.empty.msg === 'No Apple TV found on this Wi-Fi' && st.empty.spin === 0, st.empty); await close();
    // error: the box does not answer
    mock.down = true; mock.reset(); await open(); await page.waitForTimeout(700); st.error = await texts(page); await shot(page, `state-error-${key}`);
    check(`${key} error: Could not look for Apple TVs`, st.error.msg === 'Could not look for Apple TVs', st.error); await close(); mock.down = false;
    // sending: the others disabled, the row says Sending...
    Object.assign(mock, { cache: THREE, found: THREE, hold: false, scanPolls: 0, play: { ok: true, device: 'Living Room' }, playDelay: 4000 }); mock.reset(); await open(); await page.waitForTimeout(500); await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(300);
    await tap(page, '.patv-row[data-id="A1"]'); await page.waitForTimeout(500); st.sending = await texts(page); await shot(page, `state-sending-${key}`);
    check(`${key} sending: Sending... on the row, the others disabled, the film plays on`, st.sending.rows.find((r) => r.id === 'A1').note === 'Sending...' && st.sending.rows.find((r) => r.id === 'B22').disabled && (await playing(page)), st.sending);
    // success arrives later: the player closes. (Covered in the handoff section; here just wait it out)
    await page.waitForFunction(() => document.querySelector('#player').hidden, null, { timeout: 8000 }).catch(() => {});
  });
  await session(key, async ({ page, mock }) => {
    await openFrom(page, '/movie/m-test-film', mock); await showControls(page);
    Object.assign(mock, { cache: THREE, found: THREE, hold: false, scanPolls: 0, playDelay: 0, play: { ok: false, error: 'infuse_missing', message: 'Infuse is not on the Living Room Apple TV. Install it from the App Store.' } }); mock.reset();
    await tap(page, '.ptv'); await page.waitForTimeout(600); await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); await page.waitForTimeout(400);
    await tap(page, '.patv-row[data-id="A1"]'); await page.waitForTimeout(700); st.refusal = await texts(page); await shot(page, `state-refused-${key}`);
    check(`${key} refusal: the box's message is on the row, the popup stays, the film plays on`, st.refusal.rows.find((r) => r.id === 'A1').fail.startsWith('Infuse is not on') && st.refusal.rows.find((r) => r.id === 'A1').state === 'failed' && !st.refusal.rows.find((r) => r.id === 'A1').disabled && (await playing(page)) && (await popupOpen(page)), st.refusal);
  });
  (R.sizes[key] ||= {}).states = st;
}

// ================================================================== flow: the press, the cache, one scan, the polls, the hold, the closes
beat('flow');
if (on('flow')) R.flow = await session('ipad-portrait', async ({ page, mock }) => {
  const out = {};
  await openFrom(page, '/movie/m-test-film', mock);
  await page.waitForTimeout(1500);
  out.requestsWhileOpeningPlayer = mock.log.length; check('opening the player never asks the box for anything', mock.log.length === 0, mock.log);
  // the instrument: when the finger lands, when the popup is there, when the first row answers a hit test
  await page.evaluate(() => {
    const L = (window.__atvLat = { down: null, popup: null, row: null, rowRects: [] });
    document.addEventListener('pointerdown', (e) => { if (L.down == null && e.target.closest && e.target.closest('.ptv')) L.down = performance.now(); }, true);
    const loop = () => {
      const pop = document.querySelector('.patv'), row = document.querySelector('.patv-row');
      if (L.down != null && pop && !pop.hidden && L.popup == null) L.popup = performance.now();
      if (L.down != null && row && L.row == null) { const r = row.getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); if (el && row.contains(el) && getComputedStyle(row).visibility === 'visible' && getComputedStyle(row).pointerEvents !== 'none') L.row = performance.now(); }
      if (L.row != null) { const r = document.querySelector('.patv-row').getBoundingClientRect(); L.rowRects.push([+r.left.toFixed(1), +r.top.toFixed(1)]); }
      if (L.rowRects.length < 40) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  Object.assign(mock, { cache: THREE, found: [...THREE, D('G7', 'Guest Room', 'Apple TV 4K')], scanPolls: 2, hold: false }); mock.reset();
  await tap(page, '.ptv'); await page.waitForTimeout(900);
  const lat = await page.evaluate(() => window.__atvLat);
  out.latency = { popup_ms: lat.popup != null ? +(lat.popup - lat.down).toFixed(1) : null, first_row_hit_ms: lat.row != null ? +(lat.row - lat.down).toFixed(1) : null, row_moved_px: lat.rowRects.length ? +Math.max(...lat.rowRects.map((r) => Math.hypot(r[0] - lat.rowRects[0][0], r[1] - lat.rowRects[0][1]))).toFixed(2) : null, frames: lat.rowRects.length };
  check('the popup is there on the press (within 2 frames) and the first row answers a hit test at once, and does not move', out.latency.popup_ms != null && out.latency.popup_ms < 34 && out.latency.first_row_hit_ms != null && out.latency.first_row_hit_ms < 150 && out.latency.row_moved_px === 0, out.latency);
  await page.waitForTimeout(7600);
  out.log = mock.log.map((e) => ({ ...e, t: +(e.t - mock.log[0].t).toFixed(0) }));
  const gets = mock.log.filter((e) => e.method === 'GET');
  check('first the cached list (no refresh), then exactly one refresh=1', gets[0].url === '/state/v1/atv/devices' && gets[1].url === '/state/v1/atv/devices?refresh=1' && gets.filter((g) => g.url.includes('refresh=1')).length === 1, gets.map((g) => g.url));
  const polls = gets.slice(2); out.pollGapsMs = polls.slice(1).map((g, i) => Math.round(g.t - polls[i].t));
  check('polls every 2 s while it scans (two still scanning, the third done), then no more asks', polls.length === 3 && polls.at(-1).scanning === false && out.pollGapsMs.every((x) => x > 1700 && x < 2500), { polls: polls.length, gaps: out.pollGapsMs });
  out.listAfter = await texts(page); check('the scan found a fourth Apple TV and it joined the list, ready ones by name', out.listAfter.rows.map((r) => r.id).join() === 'B22,G7,A1,C333', out.listAfter.rows.map((r) => r.name));
  // the controls stay shown while it is open (video is playing: they would fade after 3 s)
  await page.waitForTimeout(1500); out.showWhileOpen = await page.evaluate(() => document.querySelector('.pctl').dataset.show);
  check('controls stay shown 8 s after the press while the popup is open and the film plays', out.showWhileOpen === '1' && (await playing(page)), out.showWhileOpen);
  // a press on a row area that is NOT a button (the popup's padding) keeps it open and the hold
  const popBox = await rect(page, '.patv'); await page.touchscreen.tap(popBox.left + popBox.width / 2, popBox.top + 3); await page.waitForTimeout(300); check('a press on the popup itself (its padding) keeps it open', await popupOpen(page), popBox);
  // tap outside (the picture) closes and goes no further: the film keeps playing, the big Play does not toggle
  const wasPlaying = await playing(page); await page.touchscreen.tap(popBox.left + 10, 300); await page.waitForTimeout(400);
  out.afterOutside = { open: await popupOpen(page), playing: await playing(page) }; check('a tap outside closes it and does not pause the film', !out.afterOutside.open && out.afterOutside.playing === wasPlaying && wasPlaying, out.afterOutside);
  // after it closes, the controls fade 3 s later again
  await page.waitForTimeout(3800); out.showAfterClose = await page.evaluate(() => document.querySelector('.pctl').dataset.show); check('after it closes the controls fade again as before', out.showAfterClose === '0', out.showAfterClose);
  // the stop: 45 s from the scan being asked for, then it shows what it has (the box never finishes)
  Object.assign(mock, { cache: [], found: null, hold: true, scanPolls: 99 }); mock.reset();
  await page.touchscreen.tap(50, 600); await page.waitForTimeout(300); await tap(page, '.ptv'); const t0 = performance.now();
  await page.waitForTimeout(46500); const g2 = mock.log.filter((e) => e.method === 'GET'); out.capped = { gets: g2.length, lastAskAtMs: Math.round(g2.at(-1).t - g2[1].t), view: await texts(page) };
  await page.waitForTimeout(3000); out.cappedLater = mock.log.filter((e) => e.method === 'GET').length;
  check('the polling stops by 45 s and nothing is asked after that', out.capped.lastAskAtMs <= 45500 && out.cappedLater === out.capped.gets && out.capped.gets >= 22, out.capped);
  check('after the 45 s with nothing found it says so in plain words (not a spinner forever)', out.capped.view.msg === 'No Apple TV found on this Wi-Fi' && out.capped.view.spin === 0, out.capped.view);
  return out;
});

// ================================================================== hand-off: the position rule, the success path from a movie page and a show page, a timeout
beat('handoff');
R.handoff = {};
if (on('handoff')) await session('ipad-portrait', async ({ page, mock }) => {
  const out = R.handoff.position = {};
  await openFrom(page, '/movie/m-test-film', mock); await showControls(page);
  Object.assign(mock, { cache: THREE, found: THREE, scanPolls: 0, hold: false, playDelay: 0, play: { ok: false, error: 'busy', message: 'Busy.' } });
  const seekTo = async (t) => { await page.evaluate((x) => { const v = document.querySelector('.pstage video'); v.pause(); v.currentTime = x; }, t); await page.waitForFunction(() => !document.querySelector('.pstage video').seeking, null, { timeout: 5000 }); await page.waitForTimeout(200); };
  const send = async () => { mock.reset(); await tap(page, '.ptv'); await page.waitForTimeout(500); await tap(page, '.patv-row[data-id="A1"]'); await page.waitForTimeout(500); const body = (mock.log.find((e) => e.method === 'POST') || {}).body; await tap(page, '.ptv'); await page.waitForTimeout(200); return body; };
  for (const [t, label] of [[37.6, 'mid'], [3.2, 'under 5 s in'], [115.0, 'within the last 10 s'], [30, 'plain 30']]) {
    await seekTo(t); const now = (await pos(page)).t; const body = await send(); out[label] = { currentTime: now, body };
    const want = now < 5 || 120 - now <= 10 ? 0 : Math.floor(now);
    check(`position rule at ${label}: the body is { id, path, position } with position ${want}`, body && body.id === 'A1' && body.path === MOVIE && body.position === want && Object.keys(body).sort().join() === 'id,path,position', body);
  }
});
for (const [what, hash, selector] of on('handoff') ? [['movie', '/movie/m-test-film', '#/movie/m-test-film'], ['show', '/show/s-test-show', '#/show/s-test-show']] : []) {
  await session('ipad-portrait', async ({ page, mock, w }) => {
    const out = R.handoff[what] = {};
    await openFrom(page, hash, mock);
    await page.waitForTimeout(1500);
    Object.assign(mock, { cache: THREE, found: THREE, scanPolls: 0, hold: false, playDelay: 700, play: { ok: true, device: 'Living Room' } });
    const vh = await page.evaluateHandle(() => document.querySelector('.pstage video')); const path = what === 'movie' ? MOVIE : 'TV Shows/Test Show/Season 1/01 First One.mp4';   // the media path the web app uses, as the library has it
    await page.evaluate(() => { const v = document.querySelector('.pstage video'); v.currentTime = 41; }); await page.waitForTimeout(1500);
    await page.evaluate(() => { window.__starts = []; for (const C of [window.AudioBufferSourceNode]) { if (!C) continue; const st = C.prototype.start; C.prototype.start = function (...a) { window.__starts.push(+performance.now().toFixed(0)); return st.apply(this, a); }; } });   // every Web Audio clip that starts, to see the success sound
    const q0 = await quietStats(page); const t41 = (await pos(page)).t; out.beforeSend = { hash: await page.evaluate(() => location.hash), t: t41, playing: await playing(page) };
    await reveal(page, w); await tap(page, '.ptv'); await page.waitForTimeout(500); mock.reset();
    await tap(page, '.patv-row[data-id="A1"]');
    await page.waitForTimeout(350); out.whileSending = { video: await vh.evaluate((v) => ({ paused: v.paused })), playerHidden: await page.evaluate(() => document.querySelector('#player').hidden), row: (await texts(page)).rows.find((r) => r.id === 'A1').note };
    out.startsWhileSending = await page.evaluate(() => window.__starts.length);
    check(`${what}: while it sends the film still plays and the player is still open`, out.whileSending.video.paused === false && out.whileSending.playerHidden === false && out.whileSending.row === 'Sending...', out.whileSending);
    await page.waitForFunction(() => document.querySelector('#player').hidden, null, { timeout: 6000 }); await page.waitForTimeout(900);
    const post = mock.log.find((e) => e.method === 'POST');
    out.after = { hash: await page.evaluate(() => location.hash), playerHidden: await page.evaluate(() => document.querySelector('#player').hidden), playerEmpty: await page.evaluate(() => document.querySelector('#player').children.length === 0), bodyPlaying: await page.evaluate(() => document.body.classList.contains('playing')),
      video: await vh.evaluate((v) => ({ paused: v.paused, closed: v.dataset.closed || null })), detailVisible: await page.evaluate(() => !!document.querySelector('main.page:not([hidden])')), body: post && post.body };
    out.savedPlace = await page.evaluate(() => { const hits = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i), v = localStorage.getItem(k); if (/Test|First One/.test(v) && /"t"/.test(v)) hits.push([k.slice(0, 40), v.slice(0, 400)]); } return hits; });
    const q1 = await quietStats(page); out.startsAfterSuccess = await page.evaluate(() => window.__starts); out.sound = { webAudioConnectsSwallowedBefore: q0.blockedConnects, after: q1.blockedConnects, mutedPlays: q1.mutedPlays, spokenPrompts: q1.spokenPrompts, active: q1.active };
    check(`${what}: on success the film is paused, the player is gone, the page behind it is the ${what} page`, out.after.video.paused && out.after.playerHidden && out.after.playerEmpty && !out.after.bodyPlaying && out.after.hash === selector && out.after.detailVisible, out.after);
    check(`${what}: the body carries this path and the place (41 s)`, out.after.body && out.after.body.path === path && out.after.body.position >= 41 && out.after.body.position <= 44, out.after.body);
    check(`${what}: the place was saved on this device before the player closed`, out.savedPlace.length > 0, out.savedPlace);
    check(`${what}: at the hand-off the app's own clips start (favorite-on, then the page-back of the route), swallowed by the test wrapper, no spoken prompt`, out.sound.active && out.sound.spokenPrompts === 0 && out.startsAfterSuccess.length - out.startsWhileSending >= 2, { sound: out.sound, before: out.startsWhileSending, starts: out.startsAfterSuccess });
  });
}
// a box that never answers: the client gives up at 50 s, the film plays on, the row says so
beat('timeout');
if (on('timeout')) R.handoff.timeout = await session('iphone-portrait', async ({ page, mock }) => {
  const out = {}; await openFrom(page, '/movie/m-test-film', mock);
  Object.assign(mock, { cache: THREE, found: THREE, scanPolls: 0, hold: false, playDelay: 60000, play: { ok: true, device: 'Living Room' } });
  await showControls(page); await tap(page, '.ptv'); await page.waitForTimeout(500); await page.evaluate(() => document.querySelector('.pstage video').play().catch(() => {})); mock.reset();
  await tap(page, '.patv-row[data-id="A1"]'); const t0 = performance.now();
  await page.waitForFunction(() => { const r = document.querySelector('.patv-row[data-id="A1"]'); return r && r.dataset.state === 'failed'; }, null, { timeout: 60000 }); out.failedAfterMs = Math.round(performance.now() - t0);
  out.view = await texts(page); out.playing = await playing(page); out.playerOpen = !(await page.evaluate(() => document.querySelector('#player').hidden));
  check('a box that never answers: failed at about 50 s, popup still open, film still playing, player still open', out.failedAfterMs >= 49500 && out.failedAfterMs <= 52500 && out.view.rows.find((r) => r.id === 'A1').fail === 'The Apple TV took too long to answer.' && out.playing && out.playerOpen, out);
  await shot(page, 'state-timeout-iphone-portrait');
  return out;
});

R.summary = { checks: R.checks.length, failed: R.checks.filter((c) => !c.ok).map((c) => c.name) };
writeFileSync(OUT + 'results.json', JSON.stringify(R, null, 1));
p.done({ checks: R.checks.length, failed: R.summary.failed.length });
console.log(`checks ${R.summary.checks}, failed ${R.summary.failed.length}`); for (const f of R.summary.failed) console.log('  FAILED:', f);
await b.close();
process.exit(R.summary.failed.length ? 1 : 0);
