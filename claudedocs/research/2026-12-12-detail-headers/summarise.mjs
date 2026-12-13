// @pocTriage: (#113) prints one line per rule per case from before.json / after.json and judges each against the issue's seven rules. Usage: node summarise.mjs before|after [--fails]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('./', import.meta.url)), label = process.argv[2] || 'after', failsOnly = process.argv.includes('--fails');
const R = JSON.parse(readFileSync(HERE + label + '.json', 'utf8'));
const eq = (xs) => xs.length > 0 && Math.max(...xs) - Math.min(...xs) < 0.51;
const rows = [], tally = {};
const rec = (rule, id, ok, detail) => { (tally[rule] = tally[rule] || { pass: 0, fail: 0 })[ok ? 'pass' : 'fail']++; rows.push({ rule, id, ok, detail }); };
for (const [id, d] of Object.entries(R.pages)) {
  const show = id.includes(' show-'), size = id.split(' ')[0], fresh = id.endsWith('-fresh');
  rec('R1 no overlap', id, d.r1.length === 0, d.r1.join('; ') || 'none');
  const L = [d.lefts.poster, d.lefts.controls, d.lefts.firstCard, d.lefts.alts].filter((x) => x != null), Rr = [d.rights.controls, d.rights.grid, d.rights.alts, d.rights.actions].filter((x) => x != null);
  const left = [d.lefts.poster, ...(show ? [d.lefts.controls, d.lefts.firstCard] : [])]   /* a movie's other files sit in the info column under the actions: their left edge is the actions' */, right = show ? [d.rights.controls, d.rights.grid] : [d.rights.actions, ...[d.rights.alts].filter((x) => x != null)];
  rec('R2 one left edge', id, eq([...left, d.marginL]), `margin ${d.marginL}, ${JSON.stringify(d.lefts)}`);
  rec('R2 one right edge', id, eq([...right, d.marginR]), `margin ${d.marginR}, ${JSON.stringify(d.rights)}`);
  if (!show && d.alts) rec('R2 movie other files: left = actions left, right = page margin', id, Math.abs(d.lefts.alts - d.lefts.actions) < 0.51 && Math.abs(d.rights.alts - d.marginR) < 0.51, `alts ${d.lefts.alts}-${d.rights.alts}, actions ${d.lefts.actions}, margin ${d.marginR}`);
  rec('R3 facts whole, plain text', id, d.factsWrapInside.length === 0 && d.pills === 0 && d.factsDanglingDash.length === 0, `lines ${d.factLines}, inside ${JSON.stringify(d.factsWrapInside)}, dangling dash ${JSON.stringify(d.factsDanglingDash)}, pills ${d.pills}`);
  if (d.primary) rec('R4 primary label whole', id, d.primary.clipped.length === 0, `${d.primary.cls.split(' ')[0]} "${d.primary.text}" ${d.primary.rect.w}x${d.primary.rect.h} sub ${JSON.stringify(d.primary.sub || null)} ${JSON.stringify(d.primary.clipped)}`);
  else rec('R4 primary label whole', id, false, 'no primary button visible');
  rec('R4 icon buttons one size, none faded', id, d.iconsSameSize && d.fadedVisible === 0 && !d.restartFadedOrDisabledVisible, `sizes ${JSON.stringify(d.iconSizes)}, faded ${d.fadedVisible}, restart ${d.restartPresent ? 'shown' : 'absent'}${d.restartFadedOrDisabledVisible ? ' (disabled)' : ''}`);
  if (fresh && !show) rec('R4 Restart hidden when nothing to restart', id, !d.restartPresent, `restartPresent ${d.restartPresent}`);
  if (show) rec('R5 controls row above the grid on its margins', id, d.ctrl && d.firstCard && Math.abs(d.ctrl.l - d.firstCard.l) < 0.51 && Math.abs(d.ctrl.r - d.gridRight) < 0.51 && d.ctrl.t > d.hero.b - 0.5, `ctrl ${d.ctrl && d.ctrl.l}-${d.ctrl && d.ctrl.r} top ${d.ctrl && d.ctrl.t}, grid ${d.firstCard && d.firstCard.l}-${d.gridRight}, poster bottom ${d.hero.b}`);
  rec('R6 gaps <= 2 units', id, d.maxGap <= 2 * (d.unit || R.unit) + 0.01, `unit ${d.unit}, max ${d.maxGap.toFixed(1)}; ${d.gaps.map((g) => g.from + '>' + g.to + ' ' + g.px).join(', ')}; header-to-next ${d.headerToNext}; slack beside poster ${d.slack}`);
  if (size === '1024x768' && show) rec('first episode row visible at 1024x768', id, d.firstCard && d.firstCard.t < d.vh - 60, `card top ${d.firstCard && d.firstCard.t} of ${d.vh}; visible ${d.firstCard ? Math.max(0, Math.min(d.firstCard.b, d.vh) - d.firstCard.t).toFixed(0) : 0} px`);
  rec('title lines (info: <= 3)', id, d.titleLines <= 3, `${d.titleLines} lines at ${d.titleFont}`);
}
const sizes = Object.keys(R.player).map((k) => k.split(' ')[0]);
for (const size of [...new Set(sizes)]) {
  const base = R.player[size + ' short'];
  for (const [id, d] of Object.entries(R.player)) {
    if (!id.startsWith(size + ' ')) continue;
    rec('P1 player title: 2 rows, no 1-row ellipsis', id, d.rows <= 2 && d.inViewport && !(d.rows === 1 && d.ellipsisSomewhere), `${d.rows} rows at ${d.fontSize}, box ${JSON.stringify(d.titleBox)}, ellipsis ${d.ellipsisSomewhere}: ${d.text}`);
    if (d.codeText) rec('P2 episode code whole', id, d.codePieces === 1 && !d.codeClipped, `"${d.codeText}" pieces ${d.codePieces} clipped ${d.codeClipped}`);
    const near = (a, c) => a.length === c.length && a.every((x, i) => (typeof x === 'number' ? Math.abs(x - c[i]) <= 0.6 : x === c[i])), same = d.buttons.length === base.buttons.length && d.buttons.every((x, i) => near(x, base.buttons[i]));   // 0.6 px: the big play button is still settling from its pop when the page is read
    rec('P3 player buttons do not move', id, same, same ? `${d.buttons.length} controls identical to the 1-row title` : 'moved: ' + d.buttons.filter((x, i) => !near(x, base.buttons[i])).map((x) => x[0]).join(','));
  }
}
for (const r of rows) if (!failsOnly || !r.ok) console.log((r.ok ? 'ok   ' : 'FAIL ') + r.rule.padEnd(40) + ' ' + r.id.padEnd(28) + ' ' + r.detail);
console.log('\n' + Object.entries(tally).map(([k, v]) => `${k}: ${v.pass}/${v.pass + v.fail}`).join('\n'));
