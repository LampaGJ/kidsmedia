// @pocTriage: (simplify-redteam stage 5, commit 5) reads the computed durations behind the sort menu, the search bar and a title page after the --spd-fast change, to show which of them now run at normal speed. quiet(context) runs inside launch().
// Usage: node claudedocs/research/2026-12-10-simplify-redteam/c5-why-check.mjs    BASE defaults to http://127.0.0.1:8199
import { launch, tapSel, wait } from './stage2-verify-common.mjs';
const BASE = process.env.BASE || 'http://127.0.0.1:8199';
const { b, page } = await launch('ipad');
await page.goto(BASE + '/'); await wait(page, 3000);
const cs = (sel, props) => page.evaluate(([s, p]) => { const e = document.querySelector(s); if (!e) return null; const c = getComputedStyle(e); return Object.fromEntries(p.map((k) => [k, c[k]])); }, [sel, props]);
const out = { rootSpd: await page.evaluate(() => [getComputedStyle(document.documentElement).getPropertyValue('--spd'), getComputedStyle(document.documentElement).getPropertyValue('--spd-fast')]) };
await tapSel(page, '.seg-label'); await wait(page, 1500);
out.smenu = await cs('.sortseg .smenu', ['transitionDuration']);
out.smitem = await cs('.sortseg .smitem', ['animationDuration', 'animationDelay']);
await page.mouse.click(5, 815); await wait(page, 800);
await tapSel(page, '#searchBtn'); await wait(page, 1500);
out.sbar = await cs('#finder', ['transitionDuration']);
out.sinput = await cs('#finder > input', ['transitionDuration', 'transitionDelay']);
await tapSel(page, '#sx'); await wait(page, 1500);
await tapSel(page, '#grid .card', 3); await wait(page, 1500);
out.hero = await cs('main.page:not([hidden]) .hero', ['animationDuration']);
out.h1 = await cs('main.page:not([hidden]) h1', ['animationDuration', 'animationDelay']);
console.log(JSON.stringify(out)); await b.close();
