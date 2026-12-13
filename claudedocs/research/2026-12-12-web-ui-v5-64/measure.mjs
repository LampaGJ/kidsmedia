// @pocTriage: (#109) the numbers of the v5.64 build, measured the same way on the build before and the build after: card fill against page background (pixels, with the cards hidden for the background), the score chip against the facts text beside it, the footer toggle's box on every view, every button's tap target and overlaps, the selected tab's gradient and label contrast. Playwright WebKit, quiet() on every context, no iOS Simulator.
// Usage: node measure.mjs <baseUrl> <label> [outDir]   -> <outDir>/measure-<label>.json and screenshots/<label>-*.jpg
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet } from '../_harness/quiet.mjs';
import { progress } from '/Users/graham/.claude/lib/progress.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const BASE = process.argv[2] || 'http://127.0.0.1:8761', LABEL = process.argv[3] || 'after';
const HERE = fileURLToPath(new URL('./', import.meta.url)), OUT = process.argv[4] || HERE; mkdirSync(OUT + 'screenshots/', { recursive: true });
const SIZES = { '768x1024': [768, 1024], '1024x768': [1024, 768], '390x844': [390, 844] };
const p = progress('v564-measure-' + LABEL, { dir: '/tmp/p109/progress', total: 3 * 12, everyMs: 3000 });
let step = 0; const beat = (what) => p.tick(++step, { what });
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const R = { label: LABEL, base: BASE, sizes: {} };
const lum = ([r, g, bl]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(bl); };
const ratio = (a, c) => { const la = lum(a), lc = lum(c); return +((Math.max(la, lc) + 0.05) / (Math.min(la, lc) + 0.05)).toFixed(3); };
const rect = (r) => r && Object.fromEntries(['left', 'top', 'right', 'bottom', 'width', 'height'].map((k) => [k, +r[k].toFixed(2)]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function px(page, buf, pts) {   // the colour of each css pixel point in a screenshot (device scale 1)
  return page.evaluate(async ([b64, pts]) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    return pts.map(([a, bb]) => [...x.getImageData(Math.round(a), Math.round(bb), 1, 1).data].slice(0, 3));
  }, [buf.toString('base64'), pts]);
}
const colourOf = (page, css) => page.evaluate((s) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.fillStyle = '#000'; c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); }, css);
for (const [key, [w, h]] of Object.entries(SIZES)) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: true, isMobile: true }); await quiet(ctx);
  const page = await ctx.newPage(), out = (R.sizes[key] = {}), errs = [];
  page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
  const shot = (name) => page.screenshot({ path: OUT + 'screenshots/' + LABEL + '-' + key + '-' + name + '.jpg', type: 'jpeg', quality: 80, scale: 'css' });
  const dockInfo = () => page.evaluate(() => { const d = document.querySelector('#dock'), r = d.getBoundingClientRect(), cs = getComputedStyle(d), t = document.querySelector('#tabs').getBoundingClientRect(); return { display: cs.display, visibility: cs.visibility, inert: d.inert, w: +r.width.toFixed(2), h: +r.height.toFixed(2), tabs: { w: +t.width.toFixed(2), h: +t.height.toFixed(2), top: +t.top.toFixed(2) }, view: document.body.dataset.view }; });
  // ---- Home
  await page.goto(BASE + '/'); await page.waitForSelector('.card, .poster', { timeout: 15000 }); await page.waitForTimeout(3200);
  out.homeDock = await dockInfo(); await shot('home'); beat('home');
  // ---- the selected tab, both states
  out.tabs = {};
  for (const tab of ['movies', 'shows']) {
    await page.evaluate((t) => document.querySelector(`#tabs button[data-tab="${t}"]`).click(), tab); await page.waitForTimeout(1200);
    out.tabs[tab] = await page.evaluate((t) => {
      const sel = document.querySelector(`#tabs button[data-tab="${t}"]`), other = document.querySelector(`#tabs button[data-tab="${t === 'movies' ? 'shows' : 'movies'}"]`);
      const be = getComputedStyle(sel, '::before'), e = sel.querySelector('.e');
      return { pressed: sel.getAttribute('aria-pressed'), fillImage: be.backgroundImage, fillColor: be.backgroundColor, label: getComputedStyle(sel).color, labelEl: getComputedStyle(sel.querySelector('.lbl')).color, emojiFilter: getComputedStyle(e).filter, otherPressed: other.getAttribute('aria-pressed'), otherLabel: getComputedStyle(other).color };
    }, tab);
    await page.screenshot({ path: OUT + 'screenshots/' + LABEL + '-' + key + '-tab-' + tab + '.jpg', type: 'jpeg', quality: 85, scale: 'css', clip: { x: 0, y: h - 170, width: w, height: 170 } });
    beat('tab ' + tab);
  }
  // ---- movie page
  await page.goto(BASE + '/#/movie/m-test-film'); await page.waitForSelector('#movie .mrow', { timeout: 15000 }); await page.waitForTimeout(1500);
  out.movieDock = await dockInfo();
  out.movie = await page.evaluate(() => {
    const row = document.querySelector('#movie .mrow'), kids = [...row.children].filter((e) => !e.hidden && getComputedStyle(e).display !== 'none');
    const buttons = kids.map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, label: e.getAttribute('aria-label'), left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), svg: (() => { const s = e.querySelector('svg'); return s ? { g: s.dataset.g, w: +s.getBoundingClientRect().width.toFixed(1) } : null; })() }; });
    const overlaps = []; for (let i = 0; i < buttons.length; i++) for (let j = i + 1; j < buttons.length; j++) { const a = buttons[i], c = buttons[j]; if (a.left < c.right - 0.01 && c.left < a.right - 0.01 && a.top < c.bottom - 0.01 && c.top < a.bottom - 0.01) overlaps.push([a.cls, c.cls]); }
    const rr = row.getBoundingClientRect();
    const facts = document.querySelector('#movie .mfacts'), nw = facts.querySelector('.nw:last-child'), chips = [...facts.querySelectorAll('.chip')];
    let txt = null; if (nw && nw.firstChild && nw.firstChild.nodeType === 3) { const rg = document.createRange(); rg.selectNodeContents(nw.firstChild); const t = rg.getBoundingClientRect(); txt = { top: +t.top.toFixed(2), bottom: +t.bottom.toFixed(2), centre: +((t.top + t.bottom) / 2).toFixed(2), h: +t.height.toFixed(2), text: nw.firstChild.textContent }; }
    const cs = chips.map((c) => { const r = c.getBoundingClientRect(), s = getComputedStyle(c); return { text: c.textContent, top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), centre: +((r.top + r.bottom) / 2).toFixed(2), h: +r.height.toFixed(2), w: +r.width.toFixed(2), fontSize: s.fontSize, padding: s.padding, verticalAlign: s.verticalAlign }; });
    const fr = facts.getBoundingClientRect(), fcs = getComputedStyle(facts);
    return { row: { left: +rr.left.toFixed(2), right: +rr.right.toFixed(2), top: +rr.top.toFixed(2), bottom: +rr.bottom.toFixed(2), h: +rr.height.toFixed(2) }, buttons, overlaps, minTarget: Math.min(...buttons.map((x) => Math.min(x.w, x.h))), facts: { fontSize: fcs.fontSize, h: +fr.height.toFixed(2), top: +fr.top.toFixed(2), lines: Math.round(fr.height / parseFloat(fcs.lineHeight || fcs.fontSize)) }, text: txt, chips: cs, chipOffsets: cs.map((c) => txt ? +(c.centre - txt.centre).toFixed(2) : null), pageBottomGap: +(innerHeight - document.querySelector('#movie').getBoundingClientRect().bottom).toFixed(1), docScrollH: document.documentElement.scrollHeight, innerH: innerHeight };
  });
  await shot('movie'); beat('movie');
  await page.goto(BASE + '/#/movie/m-long'); await page.waitForSelector('#movie .mrow', { timeout: 15000 }); await page.waitForTimeout(1200); await shot('movie-long'); beat('movie-long');
  // ---- show page
  await page.goto(BASE + '/#/show/s-test-show'); await page.waitForSelector('#show .ep', { timeout: 15000 }); await page.waitForTimeout(1800);
  out.showDock = await dockInfo();
  out.show = await page.evaluate(() => {
    const eps = [...document.querySelectorAll('#show .ep')].slice(0, 6).map((ep) => {
      const l = ep.querySelector('.eplink').getBoundingClientRect(), tx = ep.querySelector('.eptext').getBoundingClientRect();
      const btns = [...ep.querySelectorAll('.epacts > *')].filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').map((e) => { const r = e.getBoundingClientRect(); return { cls: e.className, label: e.getAttribute('aria-label'), left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2), svg: (() => { const s = e.querySelector('svg'); return s ? s.dataset.g : null; })() }; });
      const overlaps = []; for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) { const a = btns[i], c = btns[j]; if (a.left < c.right - 0.01 && c.left < a.right - 0.01 && a.top < c.bottom - 0.01 && c.top < a.bottom - 0.01) overlaps.push([a.cls, c.cls]); }
      const outside = btns.filter((x) => x.left < l.left - 0.01 || x.right > l.right + 0.01 || x.top < l.top - 0.01 || x.bottom > l.bottom + 0.01).map((x) => x.cls);
      const title = ep.querySelector('.eptitle').getBoundingClientRect(), meta = ep.querySelector('.epmeta').getBoundingClientRect();
      const textVsBtn = btns.filter((x) => x.top < Math.max(title.bottom, meta.bottom) - 0.01 && x.left < Math.max(title.right, meta.right) && x.right > Math.min(title.left, meta.left)).map((x) => x.cls);
      const cs = getComputedStyle(ep.querySelector('.eplink'));
      return { card: { left: +l.left.toFixed(2), top: +l.top.toFixed(2), right: +l.right.toFixed(2), bottom: +l.bottom.toFixed(2), w: +l.width.toFixed(2), h: +l.height.toFixed(2) }, eptext: { left: +tx.left.toFixed(2), top: +tx.top.toFixed(2), bottom: +tx.bottom.toFixed(2) }, btns, overlaps, outside, textVsBtn, minTarget: btns.length ? Math.min(...btns.map((x) => Math.min(x.w, x.h))) : null, bg: cs.backgroundColor, bgImage: cs.backgroundImage, shadow: cs.boxShadow, radius: cs.borderTopLeftRadius, inView: l.top >= 0 && l.bottom <= innerHeight };
    });
    const t = (sel) => { const e = document.querySelector('#show .ep ' + sel); return e ? getComputedStyle(e).color : null; };
    return { eps, colours: { title: t('.eptitle'), meta: t('.epmeta'), cont: t('.contlabel'), score: t('.score') }, docScrollH: document.documentElement.scrollHeight, innerH: innerHeight };
  });
  // the pixels: the page with the cards, and the page with the cards hidden (the background behind them)
  const withCards = await page.screenshot({ type: 'png', scale: 'css' });
  await shot('show');
  await page.addStyleTag({ content: '#show .tiles { visibility: hidden !important; }' }); await page.waitForTimeout(250);
  const without = await page.screenshot({ type: 'png', scale: 'css' });
  const vis = out.show.eps.filter((e) => (e.eptext.top + e.eptext.bottom) / 2 < out.show.innerH - 12);
  const samples = [];
  for (const e of vis.slice(0, 4)) {
    const sx = e.card.left + 7, sy = (e.eptext.top + e.eptext.bottom) / 2, bx = (e.card.left + e.card.right) / 2, by = e.card.bottom + 6;
    const [cardPx, , belowWith] = await px(page, withCards, [[sx, sy], [sx, sy], [bx, by]]);
    const [bgPx, , belowWithout] = await px(page, without, [[sx, sy], [sx, sy], [bx, by]]);
    samples.push({ at: [Math.round(sx), Math.round(sy)], cardPx, bgPx, ratio: ratio(cardPx, bgPx), lumCard: +lum(cardPx).toFixed(4), lumBg: +lum(bgPx).toFixed(4), shadowBelow: { at: [Math.round(bx), Math.round(by)], with: belowWith, without: belowWithout, lumWith: +lum(belowWith).toFixed(4), lumWithout: +lum(belowWithout).toFixed(4), darker: +(1 - (lum(belowWith) + 0.05) / (lum(belowWithout) + 0.05)).toFixed(3) } });
  }
  out.cardContrast = { samples, min: Math.min(...samples.map((s) => s.ratio)), mean: +(samples.reduce((a, s) => a + s.ratio, 0) / samples.length).toFixed(3) };
  if (samples.length) {
    const fill = samples[0].cardPx, texts = {};
    for (const [k, css] of Object.entries(out.show.colours)) if (css) texts[k] = { css, ratioOnCard: ratio(await colourOf(page, css), fill) };
    out.cardText = texts;
  }
  beat('show');
  // ---- back on Home: the footer is as it was
  await page.goto(BASE + '/'); await page.waitForSelector('.card, .poster', { timeout: 15000 }); await page.waitForTimeout(3200);
  out.homeAgain = await dockInfo(); out.errors = errs; beat('home again');
  await ctx.close();
}
writeFileSync(OUT + 'measure-' + LABEL + '.json', JSON.stringify(R, null, 1)); p.done({ label: LABEL });
await b.close(); console.log('wrote measure-' + LABEL + '.json');
