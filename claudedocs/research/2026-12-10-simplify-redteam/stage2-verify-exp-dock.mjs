// @pocTriage: (simplify-redteam stage 2 verifier) throwaway check of bare-html-css#6: does calc(var(--sab) + 12px + (clamp(68px, 9.5vw, 96px) + 12px) * .8) equal the footer's measured height (--dock written by the ResizeObserver) at the real viewports?
import { launch, wait, BASE } from './common.mjs';
const { b, page } = await launch('ipad');
const read = () => page.evaluate(() => { const d = document.querySelector('#dock'), vw = innerWidth; const cs = getComputedStyle(d); const btn = document.querySelector('#tabs button'); return { vw, vh: innerHeight, dockOffsetHeight: d.offsetHeight, dockVar: document.documentElement.style.getPropertyValue('--dock'), paddingBottom: cs.paddingBottom, paddingTop: cs.paddingTop, tabsHeight: document.querySelector('#tabs').offsetHeight, btnMinH: getComputedStyle(btn).minHeight, btnH: btn.offsetHeight, ts: getComputedStyle(document.querySelector('#tabs')).getPropertyValue('--ts'), formulaPortrait: 12 + (Math.min(96, Math.max(68, 0.095 * vw)) + 12) * 0.8 }; });
await page.goto(BASE + '/'); await wait(page, 3000);
const out = [];
for (const [w, h] of [[1180, 820], [820, 1180], [390, 844], [844, 390], [320, 568]]) { await page.setViewportSize({ width: w, height: h }); await wait(page, 900); out.push(await read()); }
console.log(JSON.stringify(out, null, 0).replace(/\},\{/g, '},\n{'));
await b.close();
