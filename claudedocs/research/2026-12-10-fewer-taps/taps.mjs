// @pocTriage: (#84, option B) counts the PAGE taps from "nothing done" to "all four green" on /secure by driving the page the way a person does: tap the gold card's button, then play what the outside world does (the Shortcuts app, Settings, the Pi), repeat. Same driver, same stubs; BEFORE=1 serves HEAD's page. STUBS ARE NOT A DEVICE. Quiet. Writes taps-after.json (or taps-before.json with BEFORE=1) here.
// Usage: node taps.mjs   |   BEFORE=1 node taps.mjs
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { launch, open, snap, tapBtn, away, back, card, DEV, BEFORE_HTML, runUrlOf } from './common.mjs';
const b = await launch();
const { ctx, page, pi, st } = await open(b, { cam: 'ok', motion: 'granted' }, DEV + '/secure');
const taps = []; let seenNav = 0;
const trip = async () => { await away(page, true); await page.waitForTimeout(300); await back(page); await page.waitForTimeout(2800); };
async function outside() {   // what happens outside the page for every scripted open of the Shortcuts app since the last look
  for (let guard = 0; guard < 6; guard++) {
    const s = await snap(page); if (s.nav.length <= seenNav) return;
    const u = runUrlOf(s.nav[seenNav]); seenNav++;
    if (u.text === 'ping') pi.at = (pi.at || 0) + 1; else if (u.text === 'profile') pi.profile = true; else if (u.text === 'trust') st.trusted = true;
    taps.push({ note: 'the Shortcuts app opened by a scripted run, text=' + u.text, tap: false });
    await trip(); if (st.trusted) await page.waitForURL(/kidsmedia\.local\/secure/, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(1500);
  }
}
for (let i = 0; i < 14; i++) {
  await page.waitForTimeout(500); const s = await snap(page);
  if (s.cards.every((c) => c.state === 'green')) break;
  const g = s.cards.find((c) => c.gold); if (!g) break;
  taps.push({ card: g.k, word: g.word, tap: true }); await tapBtn(page, g.k); await page.waitForTimeout(700);
  if (g.word === 'Install Shortcut') { await trip(); }   // the download hands over to Shortcuts (Add Shortcut) and the child comes back
  else if (g.k === 'camera' || g.k === 'motion') await page.waitForTimeout(1200);
  await outside();
}
const end = await snap(page);
const out = { mode: BEFORE_HTML ? 'before (HEAD page)' : 'after (working page)', pageTaps: taps.filter((t) => t.tap).length, steps: taps, end: end.cards.map((c) => c.k + ':' + c.state + ':' + c.word), errors: st.errs.length, calls: end.calls };
await ctx.close(); await b.close();
writeFileSync(fileURLToPath(new URL(BEFORE_HTML ? './taps-before.json' : './taps-after.json', import.meta.url)), JSON.stringify(out, null, 1));
console.log(out.mode + ': ' + out.pageTaps + ' page taps: ' + taps.filter((t) => t.tap).map((t) => t.word).join(' > ') + ' | end ' + out.end.join(' '));
