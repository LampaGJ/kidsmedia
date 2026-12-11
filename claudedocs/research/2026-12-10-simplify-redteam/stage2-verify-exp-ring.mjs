// @pocTriage: (simplify-redteam stage 2 verifier) throwaway check: does the keyboard focus outline draw, given :root --ring: #fff and @property --ring { syntax: "<angle>" }.
import { webkit, quiet, BASE } from './common.mjs';
const b = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } }); await quiet(ctx);   // a plain desktop-style context: Tab moves focus and :focus-visible matches
const page = await ctx.newPage();
await page.goto(BASE + '/'); await page.waitForTimeout(3000);
const read = () => page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body) return null; const cs = getComputedStyle(e); return { el: e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).trim().split(/\s+/).join('.') : '') + (e.id ? '#' + e.id : ''), focusVisible: e.matches(':focus-visible'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, outlineColor: cs.outlineColor, outlineOffset: cs.outlineOffset, ringOnEl: cs.getPropertyValue('--ring'), ringOnRoot: getComputedStyle(document.documentElement).getPropertyValue('--ring') }; });
const out = [];
for (let i = 0; i < 5; i++) { await page.keyboard.press('Tab'); await page.waitForTimeout(150); out.push(await read()); }
// the rule the registered property would break, and the three that use the fallback colour
out.push(await page.evaluate(() => { const d = document.createElement('div'); d.tabIndex = 0; d.id = 'probe'; document.body.append(d); d.focus(); const cs = getComputedStyle(d); return { probe: 'div focused after Tab key', focusVisible: d.matches(':focus-visible'), outlineStyle: cs.outlineStyle, outlineWidth: cs.outlineWidth, outlineColor: cs.outlineColor, ring: cs.getPropertyValue('--ring') }; }));
console.log(JSON.stringify(out, null, 1));
await b.close();
