// @pocTriage: (#98) the LIVE /secure page on the Pi with the REAL recorded iCloud link, in Playwright WebKit (quiet on every context). Three cases: icloud.com reachable (real network), icloud.com blocked, icloud.com check unanswered at the tap. A stub is not a device: this WebKit never loads a navigation to www.icloud.com (as with a universal link on macOS), so the tap's destination is read from the Navigation API's navigate event.
// Usage: BASE=http://kidsmedia.local node claudedocs/research/2026-12-11-install-shortcut-offer/check-live-route.mjs
import { launch, wait } from '../2026-12-10-simplify-redteam/stage2-verify-common.mjs';
import { writeFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://kidsmedia.local';
const WANT = 'https://www.icloud.com/shortcuts/a960648be5fe4586895fa101d514c168';
const CASES = [
  { name: 'online', route: null, waitMs: 3500 },
  { name: 'icloud_blocked', route: (r) => r.abort(), waitMs: 3500 },
  { name: 'tap_before_probe_answers', route: () => new Promise(() => {}), waitMs: 0 },
];
const out = {};
for (const c of CASES) {
  const { b, page } = await launch('ipad');
  if (c.route) await page.route('https://www.icloud.com/', c.route);
  await page.addInitScript("window.__nav = []; if (window.navigation) navigation.addEventListener('navigate', (e) => { window.__nav.push(e.destination.url); });");
  await page.goto(BASE + '/secure', { waitUntil: 'load' });
  if (c.waitMs) await wait(page, c.waitMs); else await wait(page, 200);
  const card = await page.evaluate(() => { const btn = document.querySelector('.card .btn'); return btn ? { word: btn.textContent.trim(), href: btn.getAttribute('href') } : null; });
  const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await page.evaluate(() => document.querySelector('.card .btn').click());
  await wait(page, 800);
  const d = await dl;
  const nav = await page.evaluate(() => (window.__nav || []).filter((u) => /icloud\.com/.test(u)));
  out[c.name] = { card, icloudNavigations: nav, download: d ? d.suggestedFilename() : null, ok: c.name === 'online' ? (nav[0] === WANT && !d) : (!nav.length && !!d) };
  await b.close();
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(new URL('./results-live-route.json', import.meta.url), JSON.stringify({ base: BASE, at: new Date().toISOString(), want: WANT, ...out, complete: true }, null, 1));
