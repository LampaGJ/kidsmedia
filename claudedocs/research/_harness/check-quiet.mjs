// @pocTriage: proves the shared quiet wrapper is installed and swallowing the app's real sounds: opens the app in WebKit, taps the footer toggle and a heart (both play UI sounds), then reads back how many speaker connections, plays and prompts the wrapper swallowed. Exits non-zero unless the wrapper is active AND at least one sound was swallowed. Usage: node check-quiet.mjs <base-url>
import { createRequire } from 'node:module';
import { quiet, quietStats } from './quiet.mjs';
const require = createRequire(import.meta.url);
const { webkit } = require('/Volumes/Local Files/Projects/cutout/node_modules/playwright-core');
const [base] = process.argv.slice(2);
const browser = await webkit.launch({ executablePath: process.env.HOME + '/Library/Caches/ms-playwright/webkit-2388/pw_run.sh' });
const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await quiet(ctx);
const page = await ctx.newPage();
await page.goto(base + '/?v=' + Math.random() + '&norec=2'); await page.waitForTimeout(3000);
const taps = async (sel) => { const c = await page.evaluate((s) => { const b = document.querySelector(s); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel); if (c) { await page.touchscreen.tap(c[0], c[1]); await page.waitForTimeout(700); } return !!c; };
const t1 = await taps('.toggle button:not([aria-pressed="true"])'); const t2 = await taps('.toggle button:not([aria-pressed="true"])');
await page.evaluate(() => { location.hash = '#/movie/m-up'; }); await page.waitForTimeout(1500); const t3 = await taps('#movie .heart');
const st = await quietStats(page);
console.log('tapped', t1, t2, t3, '| quiet stats', JSON.stringify(st));
await browser.close();
if (!st.active || st.blockedConnects + st.mutedPlays < 1) { console.error('FAIL: the wrapper is not active, or no sound was swallowed (nothing to prove)'); process.exit(1); }
console.log('OK: wrapper active; the real sounds went into the wrapper, not the speakers');
