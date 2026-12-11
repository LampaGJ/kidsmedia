// @pocTriage: builds flow-table.md from the three result files of this folder (walk-results.json, taps-before.json, taps-after.json): the page-tap count before and after, and the flow table (one row per walk step). No clock, no model: the same inputs give the same bytes.
// Usage: node make-table.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const here = (f) => fileURLToPath(new URL('./' + f, import.meta.url));
const J = (f) => JSON.parse(readFileSync(here(f), 'utf8'));
const walk = J('walk-results.json'), before = J('taps-before.json'), after = J('taps-after.json');
const cell = (t) => String(t).replace(/\|/g, '/').replace(/\s+/g, ' ');
const words = (d) => d.steps.filter((t) => t.tap).map((t) => t.word);
const bw = words(before), aw = words(after);
const L = [];
L.push('# /secure flow table and page-tap count (#84, option B items 1 and 2)', '');
L.push('Every number here comes from WebKit (Playwright) with STUBBED browser facts and a stubbed Pi: a stub is NOT a device. What only a real iPad can show is listed at the end.', '');
L.push('## Page taps from "nothing done" to all four cards green', '');
L.push('Driver: `taps.mjs` taps the gold card\'s button, plays what the outside world does (the Shortcuts app, Settings, the Pi), and repeats. Before = the page committed at 5.56.0 (`BEFORE=1`); after = this change.', '');
L.push('| # | before (5.56.0) | after (this change) |', '|---|---|---|');
for (let i = 0; i < Math.max(bw.length, aw.length); i++) L.push(`| ${i + 1} | ${bw[i] || ''} | ${aw[i] || ''} |`);
L.push(`| **page taps** | **${before.pageTaps}** | **${after.pageTaps}** |`, '');
L.push(`Taps this lane removed: **Run Shortcut** (the page runs the Shortcut itself once when it comes back after Install Shortcut: the scripted open is the ${after.steps.filter((t) => !t.tap).map((t) => t.note).join('; ')}) and **Allow Motion** (one tap on Camera or Motion asks both). The issue counts the two Trust Certificate taps (Settings, then the trust page) as one, so its "6 page taps" are 5 here and 4 after this lane; the Shortcut lane and the Certificate follow-up are expected to take it to 3.`, '');
L.push('## The flow table (`walk.mjs`)', '', '| flow | step | expected | got | ok |', '|---|---|---|---|---|');
for (const r of walk) L.push(`| ${cell(r.flow)} | ${cell(r.step)} | ${cell(r.expected)} | ${cell(r.got)} | ${r.ok ? 'ok' : 'FAIL'} |`);
L.push('', `${walk.filter((r) => r.ok).length} of ${walk.length} steps ok.`, '');
L.push('## What only a real iPad can show', '');
L.push('- Whether Safari allows the scripted `shortcuts://` open that no tap made (it may block it, ask "Open in Shortcuts?", or open at once). The harness cannot tell: a stub page stays put whichever it is. If it is blocked, the card still reads "Run Shortcut" (with its spinner) and the button works as before (flow H1).');
L.push('- Whether one tap really shows both system prompts in turn (motion, then camera), or iOS refuses the second call made in the same gesture (flow G5 shows the fallback: the camera card stays live and a second tap asks only the camera).');
L.push('- Whether a granted motion survives a blocked camera on a real device (flows G1 and G2 show the page keeps each card\'s own answer).');
L.push('');
writeFileSync(here('flow-table.md'), L.join('\n'));
console.log('flow-table.md: ' + before.pageTaps + ' -> ' + after.pageTaps + ' page taps, ' + walk.length + ' steps');
