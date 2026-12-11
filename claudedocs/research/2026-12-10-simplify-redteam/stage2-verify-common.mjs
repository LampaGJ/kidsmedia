import { createRequire } from 'node:module';
import { quiet } from '/Volumes/Local Files/Projects/kidsmedia/claudedocs/research/_harness/quiet.mjs';
const require = createRequire(import.meta.url);
export const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
export { quiet };
export const BASE = process.env.BASE || 'http://127.0.0.1:8397';
export const V = { ipad: { width: 1180, height: 820, dpr: 2 }, iphone: { width: 390, height: 844, dpr: 3 } };
export async function launch(vp = 'ipad', init = '') {
  const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
  const v = V[vp];
  const ctx = await b.newContext({ viewport: { width: v.width, height: v.height }, deviceScaleFactor: v.dpr, hasTouch: true, isMobile: true });
  await quiet(ctx);   // silence first, always
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('pageerror', String(e).slice(0, 200)));
  return { b, ctx, page, v };
}
export const rect = (page, sel, nth = 0) => page.evaluate(([s, n]) => { const es = [...document.querySelectorAll(s)].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }); const e = es[n]; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, [sel, nth]);
export const tapSel = async (page, sel, nth = 0) => { const r = await rect(page, sel, nth); if (!r) throw new Error('no ' + sel); await page.touchscreen.tap(r.x, r.y); };
export const wait = (page, ms) => page.waitForTimeout(ms);
