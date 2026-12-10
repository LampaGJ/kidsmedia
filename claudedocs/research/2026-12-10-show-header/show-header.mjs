// @pocTriage: (#81) the show page header in WebKit at the four sizes: the score line (star, font size), the controls row (seasons left, sort right, bottom against the poster's bottom), the Resume and Random row (widths, label, primary), the dice icon. Variants: a show with a resume (seeded state), without one (empty state), and one with 34 seasons. Usage: node show-header.mjs <base-url> <tag>   (writes results-<tag>.json and small screenshots)
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { quiet, quietStats } from '../_harness/quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base, tag] = process.argv.slice(2);
const OUT = fileURLToPath(new URL('./screenshots/', import.meta.url)); mkdirSync(OUT, { recursive: true });
const seed = JSON.parse(JSON.parse(readFileSync('/tmp/km-work/backup-pad.json', 'utf8')));
const SIZES = { 'iphone-portrait': [393, 852, 1], 'ipad-portrait': [834, 1194, 1], 'ipad-landscape': [1180, 820, 1], 'iphone-landscape': [844, 390, 1] };
const VARIANTS = [['resume', true, '#/show/s-bluey'], ['plain', false, '#/show/s-star-trek-the-next-generation'], ['long', false, '#/show/s-the-simpsons']];
const M = () => {
  const R = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { l: +r.left.toFixed(1), r: +r.right.toFixed(1), t: +r.top.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const sh = document.querySelector('#show .showhead'), q = (s) => sh.querySelector(s);
  const meta = q('.meta'), star = meta.querySelector('.score svg'), rnd = q('.rnd'), resume = q('.resume'), pills = q('.pills'), sort = q('.sortseg'), ctrl = q('.ctrl');
  const cs = (e, p) => (e ? getComputedStyle(e)[p] : null);
  const rows = [...document.querySelectorAll('#show .ep')];
  const epStar = rows.slice(0, 40).filter((li) => li.querySelector('.epmeta .score svg')).length;
  const epOver = Math.max(0, ...rows.slice(0, 40).map((li) => { const t = li.querySelector('.eptext'), tr = t.getBoundingClientRect(); return Math.max(0, ...[...li.querySelectorAll('.epmeta .nw, .epmeta .grp')].map((e) => +(e.getBoundingClientRect().right - tr.right + parseFloat(getComputedStyle(t).paddingRight)).toFixed(1))); }));
  const kids = [...q('.showinfo').children].filter((e) => !e.hidden && e.getBoundingClientRect().height > 0).map((e) => ({ cls: e.className || e.tagName, ...R(e) }));
  const overlaps = []; for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) { const a = kids[i], b = kids[j]; if (a.l < b.r - .5 && b.l < a.r - .5 && a.t < b.b - .5 && b.t < a.b - .5) overlaps.push(a.cls + ' x ' + b.cls); }
  const svgDice = rnd && rnd.querySelector('svg path');
  return {
    vw: innerWidth, vh: innerHeight, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    hero: R(q('.hero')), info: R(q('.showinfo')), h1: R(q('h1')), meta: R(meta), metaText: meta.textContent.replace(/\s+/g, ' ').trim(), metaFont: cs(meta, 'fontSize'),
    star: star ? { box: R(star), fill: cs(star, 'fill'), color: cs(star, 'color'), em: +(star.getBoundingClientRect().width / parseFloat(cs(meta, 'fontSize'))).toFixed(2), nowrapPair: cs(star.closest('.nw'), 'whiteSpace') } : null,
    srow: R(q('.srow')), resume: resume && !resume.closest('[hidden]') ? R(resume) : null,
    rnd: rnd ? { box: R(rnd), label: cs(rnd.querySelector('.bl'), 'display') !== 'none', labelW: R(rnd.querySelector('.bl')).w, primary: rnd.classList.contains('primary'), bg: cs(rnd, 'backgroundColor'), aria: rnd.getAttribute('aria-label') } : null,
    dice: svgDice ? { d: svgDice.getAttribute('d'), rule: cs(svgDice, 'fillRule'), fill: cs(rnd.querySelector('svg'), 'fill') } : null,
    ctrl: R(ctrl), pills: R(pills), pillsScroll: pills ? { sw: pills.scrollWidth, cw: pills.clientWidth, ox: cs(pills, 'overflowX'), wrap: cs(pills, 'flexWrap') } : null, sort: R(sort),
    ctrlBottomMinusPoster: ctrl ? +(ctrl.getBoundingClientRect().bottom - q('.hero').getBoundingClientRect().bottom).toFixed(2) : null,
    pillsBottomMinusPoster: pills ? +(pills.getBoundingClientRect().bottom - q('.hero').getBoundingClientRect().bottom).toFixed(2) : null,
    sortInView: sort ? sort.getBoundingClientRect().right <= innerWidth : null, kids, overlaps, epStar, epOver, epCount: rows.length,
    pillCount: q('.pills').querySelectorAll('.pill:not(.clear)').length,
    infoOverHero: +(q('.showinfo').scrollHeight - q('.hero').getBoundingClientRect().height).toFixed(1),
  };
};
async function open(ctx, seeded, hash) {
  const page = await ctx.newPage(); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|media|video|play\(\)|NotSupported|AbortError/i.test(m.text())) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(2200);
  if (seeded) {
    const st = await page.evaluate(async ([raw]) => { const id = JSON.parse(localStorage.getItem('km.v1.device')); const r = await fetch('/state/v1/profiles/' + id + '/merge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: JSON.parse(raw) }) }); return r.status; }, [seed.backup]);
    if (st !== 200) throw new Error('seed merge ' + st);
    await page.reload(); await page.waitForTimeout(3200);
  }
  await page.evaluate((u) => { location.hash = u; }, hash); await page.waitForTimeout(3600);
  return { page, errs };
}
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const res = {};
for (const [name, [w, h, dpr]] of Object.entries(SIZES)) {
  const r = { errs: [] };
  for (const [key, seeded, hash] of VARIANTS) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, isMobile: true, hasTouch: true }); await quiet(ctx);
    const { page, errs } = await open(ctx, seeded, hash);
    r[key] = await page.evaluate(M); r.quiet = await quietStats(page); if (!r.quiet.active) throw new Error('not quiet');
    if (key !== 'long' || name === 'iphone-portrait') await page.screenshot({ path: OUT + tag + '-' + key + '-' + name + '.jpg', type: 'jpeg', quality: 50 });
    if (key === 'resume') {   // the episode rows with the star, and the sort pop-out opened under the controls row
      await page.evaluate(() => { const t = document.querySelector('#show .tiles'); scrollTo(0, scrollY + t.getBoundingClientRect().top - 24); }); await page.waitForTimeout(500);
      await page.screenshot({ path: OUT + tag + '-rows-' + name + '.jpg', type: 'jpeg', quality: 45 });
      await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(300);
      await page.click('#show .sortseg.inline .seg-label'); await page.waitForTimeout(900);   // the sort pop-out opens under the controls row and stays on screen
      r.menu = await page.evaluate(() => { const m = document.querySelector('#show .sortseg.inline .smenu').getBoundingClientRect(), c = document.querySelector('#show .ctrl').getBoundingClientRect(); return { l: +m.left.toFixed(1), r: +m.right.toFixed(1), t: +m.top.toFixed(1), inView: m.left >= 0 && m.right <= innerWidth && m.bottom <= innerHeight, belowRow: +(m.top - c.bottom).toFixed(1) }; });
      if (name === 'iphone-portrait' || name === 'ipad-landscape') await page.screenshot({ path: OUT + tag + '-menu-' + name + '.jpg', type: 'jpeg', quality: 45 });
    }
    r.errs.push(...errs); await ctx.close();
  }
  res[name] = r;
}
await browser.close();
writeFileSync(fileURLToPath(new URL('./results-' + tag + '.json', import.meta.url)), JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) for (const key of ['resume', 'plain', 'long']) { const x = v[key]; console.log(k, key, '| meta', x.metaFont, JSON.stringify(x.metaText), 'star', x.star && x.star.em, '| rnd', x.rnd && x.rnd.box.w, x.rnd && x.rnd.label ? 'label' : 'icon', x.rnd && x.rnd.primary ? 'PRIMARY' : '', '| resume', x.resume && x.resume.w, '| ctrl-poster', x.ctrlBottomMinusPoster, 'pills-poster', x.pillsBottomMinusPoster, '| infoOverHero', x.infoOverHero, 'overflowX', x.overflowX, 'overlaps', x.overlaps.length); }
console.log('errs', Object.values(res).map((v) => v.errs.length), 'quiet', Object.values(res).every((v) => v.quiet.active));
