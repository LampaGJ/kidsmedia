// @pocTriage: (#112) lists every element that can act as a close or back control while a video plays, in each state the player has (paused, playing with the controls shown, controls hidden, Apple TV popup open, full screen as far as Playwright's WebKit can do it; magic on needs a camera and is not reachable), and whether the page under the player (the show or movie page's round back button) can show through or sit above the player's close button. Playwright WebKit, quiet(context), the box API mocked. Usage: node close-controls.mjs <baseUrl> [label]   -> results/close-controls-<label>.json and screenshots/close-<state>-<size>.jpg
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const prog = progress('player-tighten-close-controls', { total: 4, everyMs: 4000 }); let nStep = 0;
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8762', LABEL = process.argv[3] || 'run';
const HERE = fileURLToPath(new URL('./', import.meta.url)); mkdirSync(HERE + 'results/', { recursive: true }); mkdirSync(HERE + 'screenshots/', { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const D = (id, name, model) => ({ id, name, model, address: '192.168.68.2' + id.length, ready: true, reason: null });
const R = { label: LABEL, base: BASE, states: {}, notes: {} };
// what in the document could close, leave or go back: by role, label, class and glyph. Every element is described with whether the eye sees it and a finger reaches it.
const LIST = () => {
  const vw = innerWidth, vh = innerHeight;
  const cands = new Set([...document.querySelectorAll('button, a[href], [role="button"], [tabindex]:not([tabindex="-1"]), summary, input[type="button"]')]
    .filter((e) => /close|back|exit|leave|done|dismiss|shrink|full ?screen/i.test((e.getAttribute('aria-label') || '') + ' ' + e.className + ' ' + (e.querySelector('svg') ? e.querySelector('svg').dataset.g || '' : '') + ' ' + (e.title || ''))));
  const out = [];
  for (const e of cands) {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const inView = r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh;
    const top = inView ? document.elementFromPoint(Math.min(vw - 1, Math.max(0, cx)), Math.min(vh - 1, Math.max(0, cy))) : null;
    const chain = []; for (let n = e; n && n !== document.body; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden' || +c.opacity === 0 || n.hidden || n.inert) chain.push((n.id ? '#' + n.id : n.tagName.toLowerCase() + (n.className ? '.' + String(n.className).split(' ')[0] : '')) + (n.hidden ? ' [hidden]' : '') + (n.inert ? ' [inert]' : '') + (c.display === 'none' ? ' [display:none]' : '') + (c.visibility === 'hidden' ? ' [visibility:hidden]' : '') + (+c.opacity === 0 ? ' [opacity:0]' : '')); }
    const hit = !!top && (top === e || e.contains(top));
    out.push({ tag: e.tagName.toLowerCase(), cls: String(e.className), label: e.getAttribute('aria-label'), glyph: e.querySelector('svg') ? e.querySelector('svg').dataset.g || null : null, inPlayer: !!e.closest('#player'), rect: [r.left, r.top, r.width, r.height].map((v) => Math.round(v)), pointerEvents: cs.pointerEvents, hiddenBy: chain, seen: inView && !chain.length, hittable: inView && hit && cs.pointerEvents !== 'none', topAtCentre: top ? (top.tagName.toLowerCase() + (top.className && typeof top.className === 'string' ? '.' + top.className.split(' ')[0] : '') + (top.closest('#player') ? ' (in #player)' : ' (page)')) : null });
  }
  const pl = document.querySelector('#player'), pcs = getComputedStyle(pl), st = pl.querySelector('.pstage');
  const v = pl.querySelector('video');
  const under = [...document.querySelectorAll('main.page:not([hidden]), main#home:not([hidden])')].map((m) => ({ id: m.id, hidden: m.hidden, inert: m.inert, visibility: getComputedStyle(m).visibility, zIndex: getComputedStyle(m).zIndex, backBtn: (() => { const x = m.querySelector('.round.back'); if (!x) return null; const r = x.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { rect: [r.left, r.top, r.width, r.height].map((q) => Math.round(q)), visibility: getComputedStyle(x).visibility, topAtCentre: t ? t.tagName.toLowerCase() + '.' + String(t.className).split(' ')[0] + (t.closest('#player') ? ' (in #player)' : ' (page)') : null, covered: !!t && !x.contains(t) }; })() }));
  return {
    closeLike: out, seenAndHittable: out.filter((o) => o.seen && o.hittable).map((o) => (o.inPlayer ? 'player: ' : 'page: ') + (o.label || o.cls)),
    seenInPlayer: out.filter((o) => o.seen && o.inPlayer).map((o) => o.label || o.cls),
    player: { position: pcs.position, zIndex: pcs.zIndex, background: pcs.backgroundColor, stageBackground: st ? getComputedStyle(st).backgroundColor : null, rect: (() => { const r = pl.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((q) => Math.round(q)); })(), inertAncestors: !!pl.closest('[inert]') },
    underPlayer: under,
    video: v ? { controls: v.controls, controlslist: v.getAttribute('controlslist'), disablePictureInPicture: v.disablePictureInPicture, playsinline: v.hasAttribute('playsinline'), paused: v.paused, webkitDisplayingFullscreen: v.webkitDisplayingFullscreen, webkitPresentationMode: v.webkitPresentationMode || null } : null,
    fullscreen: { fullscreenEnabled: document.fullscreenEnabled, webkitFullscreenEnabled: document.webkitFullscreenEnabled || null, fullscreenElement: !!(document.fullscreenElement || document.webkitFullscreenElement) },
    bodyClass: document.body.className, ctlShown: (document.querySelector('#player .pctl') || {}).dataset ? document.querySelector('#player .pctl').dataset.show : null,
  };
};
for (const [sizeKey, [w, h]] of Object.entries({ '1024x768': [1024, 768], '768x1024': [768, 1024] })) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage();
  await page.route('**/state/v1/**', (r) => r.fulfill({ status: 503, contentType: 'application/json', body: '{"ok":false}' }));
  await page.route('**/state/v1/atv/**', (r) => { const u = r.request().url(); if (u.includes('/atv/devices')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, scanning: false, scanned_at: '2026-12-12T10:00:00Z', devices: [D('A1', 'Living Room', 'Apple TV 4K'), D('B22', 'Bedroom', 'Apple TV HD')] }) }); return r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
  const rec = (name) => page.evaluate(LIST).then((x) => { R.states[name + '-' + sizeKey] = x; return x; });
  const shot = (name) => page.screenshot({ path: HERE + 'screenshots/close-' + LABEL + '-' + name + '-' + sizeKey + '.jpg', type: 'jpeg', quality: 78 });
  for (const kind of ['movie', 'show']) {   // the player over a movie page, and over an episode's show page: each has its own round back button underneath
    await page.goto(BASE + '/#/' + (kind === 'movie' ? 'movie/m-test-film' : 'show/s-test-show')); await page.waitForSelector(kind === 'movie' ? '#movie .mplay' : '#show .ep .eplink', { timeout: 15000 }); await sleep(1200);
    const c = await page.evaluate((k) => { const e = document.querySelector(k === 'movie' ? '#movie .mplay' : '#show .ep .eplink'), r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, kind);
    await rec('page-before-play-' + kind);
    await page.touchscreen.tap(c[0], c[1]); await page.waitForSelector('#player .pstage video', { timeout: 15000 });
    await page.waitForFunction(() => { const v = document.querySelector('#player video'); return v && !v.paused && v.currentTime > 0.6; }, null, { timeout: 20000 });
    await sleep(500);
    await rec('playing-controls-shown-' + kind); if (kind === 'movie') await shot('playing-controls-shown');
    await sleep(3600); await rec('playing-controls-hidden-' + kind); if (kind === 'movie') await shot('playing-controls-hidden');
    await page.touchscreen.tap(300, 300); await sleep(500);
    await page.evaluate(() => document.querySelector('#player video').pause()); await sleep(400);
    await rec('paused-' + kind); if (kind === 'movie') await shot('paused');
    await page.evaluate(() => document.querySelector('#player video').play().catch(() => {})); await sleep(400);
    const tv = await page.evaluate(() => { const r = document.querySelector('#player .ptv').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
    await page.touchscreen.tap(tv[0], tv[1]); await page.waitForSelector('#patv .patv-row', { timeout: 6000 }); await sleep(500);
    await rec('apple-tv-popup-open-' + kind); if (kind === 'movie') await shot('apple-tv-popup');
    await page.touchscreen.tap(tv[0], tv[1]); await sleep(300);
    // full screen: Playwright's WebKit has no element fullscreen (document.fullscreenEnabled is false), so the button is not drawn; the call is tried anyway
    const fs = await page.evaluate(async () => { const st = document.querySelector('#player .pstage'); const routes = ['requestFullscreen', 'webkitRequestFullscreen', 'webkitRequestFullScreen'].filter((n) => typeof st[n] === 'function'); let res = 'no route'; for (const n of routes) { try { const p = st[n](); if (p && p.then) await Promise.race([p, new Promise((r) => setTimeout(r, 800))]); res = n + ' called'; break; } catch (e) { res = n + ' threw ' + e.name; } } return { routes, res, fullscreenElement: !!(document.fullscreenElement || document.webkitFullscreenElement), pfsHidden: document.querySelector('#player .pfs').hidden }; });
    R.notes['fullscreen-' + kind + '-' + sizeKey] = fs; await rec('after-fullscreen-request-' + kind);
    await page.touchscreen.tap(300, 300); await sleep(300);
    await page.evaluate(() => document.querySelector('#player .close').click()); await page.waitForFunction(() => document.querySelector('#player').hidden === true, null, { timeout: 6000 }); await sleep(600);
  }
  R['quiet-' + sizeKey] = await quietStats(page); prog.tick(++nStep * 2, { size: sizeKey });
  await ctx.close();
}
// the magic panel: what the vendored bundle adds when magic runs (it cannot run without a camera): any close or back control in its own source
import { readdirSync, readFileSync } from 'node:fs';
try {
  const dir = fileURLToPath(new URL('../../../web/vendor/magic/', import.meta.url)); const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  R.notes.magicBundle = { files: files.length, closeLikeStrings: files.map((f) => { const s = readFileSync(dir + f, 'utf8'); const m = s.match(/aria-label=["'][^"']*(close|back|exit|dismiss)[^"']*["']|class=["'][^"']*(close|dismiss)[^"']*["']|>(Close|Done|Back|Exit)</gi); return m ? { file: f, matches: [...new Set(m)].slice(0, 6) } : null; }).filter(Boolean), note: 'magic mode needs a camera (getUserMedia); Playwright WebKit cannot fake one, so the panel itself was not rendered. This is a text search of the vendored source only.' };
} catch (e) { R.notes.magicBundle = { error: String(e).slice(0, 120) }; }
// roll up
R.summary = Object.fromEntries(Object.entries(R.states).map(([k, v]) => [k, { seenAndHittable: v.seenAndHittable, seenInPlayer: v.seenInPlayer }]));
writeFileSync(HERE + 'results/close-controls-' + LABEL + '.json', JSON.stringify(R, null, 1) + '\n');
console.log(JSON.stringify(R.summary, null, 1)); console.log(JSON.stringify(R.notes, null, 1).slice(0, 1500));
await b.close();
