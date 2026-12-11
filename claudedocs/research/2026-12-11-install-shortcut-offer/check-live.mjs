// @pocTriage: why an iPad might not be OFFERED the Shortcut download. Loads the LIVE /secure page from the Pi in Playwright WebKit (quiet on every context) in two storage states and prints the Shortcut button's word, its href and what a tap does.
// Usage: BASE=http://kidsmedia.local node claudedocs/research/2026-12-11-install-shortcut-offer/check-live.mjs
// State A: no saved state (a fresh browser). State B: the saved flag `added` is true with no time (what builds before 5.59.0 left behind after an Install Shortcut tap, with the Shortcut since deleted). State C: an Install Shortcut tap made just now (addedAt: now). A stub is not a device: WebKit here cannot show the iOS hand-off to Shortcuts.
import { launch, wait } from '../2026-12-10-simplify-redteam/stage2-verify-common.mjs';
import { writeFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://kidsmedia.local';
const KEY = 'km.secure.v2';
const out = {};
const base = { sc: 'unknown', at: 0, step: 'download', trusting: false, autoAt: 0, trustAt: 0, certBack: false };
for (const [name, seed] of [['A_fresh', null], ['B_added_true_no_time', { ...base, added: true }], ['C_added_just_now', { ...base, added: true, addedAt: 'NOW' }]]) {
  const { b, page } = await launch('ipad');
  if (seed) await page.addInitScript(([k, v]) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem(k, JSON.stringify(v.addedAt === 'NOW' ? { ...v, addedAt: Date.now() } : v)); sessionStorage.setItem('seeded', '1'); } }, [KEY, seed]);
  await page.goto(BASE + '/secure', { waitUntil: 'load' });
  await wait(page, 2500);
  const card = await page.evaluate(() => { const c = document.querySelector('.card'); const btn = c && c.querySelector('.btn'); return btn ? { word: btn.textContent.trim(), href: btn.getAttribute('href'), disabled: btn.getAttribute('aria-disabled') } : null; });
  let tap = 'not tapped';
  if (card && card.href && /KidsMediaSetup\.shortcut$/.test(card.href)) {
    const dl = page.waitForEvent('download', { timeout: 6000 }).catch(() => null);
    await page.evaluate(() => document.querySelector('.card .btn').click());
    const d = await dl;
    tap = d ? { download: d.suggestedFilename(), url: d.url() } : 'no download event within 6 s';
  }
  out[name] = { card, tap };
  await b.close();
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(new URL('./results-live.json', import.meta.url), JSON.stringify({ base: BASE, at: new Date().toISOString(), ...out, complete: true }, null, 1));
