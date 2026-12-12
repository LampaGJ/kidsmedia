// @pocTriage: (#103) prints the before and after numbers side by side from results-before.json and results-after.json. Usage: node summarise.mjs
import { readFileSync } from 'node:fs';
const L = (t) => JSON.parse(readFileSync(new URL(`./results-${t}.json`, import.meta.url)));
const B = L('before'), A = L('after');
const p50 = (o) => (o && o.p50 != null ? `${o.p50} (${o.min}..${o.max})` : 'n/a');
for (const [n, s] of Object.entries(A.sizes)) {
  const b = B.sizes[n];
  console.log(`== ${n} ${s.viewport.join('x')}`);
  for (const [k, lbl] of [['notFullscreen', 'not fullscreen'], ['fullscreenEmulated', 'fullscreen (emulated)'], ['withSafeArea34', 'safe area 34 px']]) {
    const x = b.bar[k], y = s.bar[k];
    console.log(`  bar bottom to viewport bottom, ${lbl}: ${x.gap_bar_to_viewport_bottom} -> ${y.gap_bar_to_viewport_bottom} px; timeline bottom: ${x.gap_scrub_to_viewport_bottom} -> ${y.gap_scrub_to_viewport_bottom} px`);
  }
  const g = s.bar.notFullscreen; console.log(`  picture ${g.picture.top}..${g.picture.bottom}, video element ${g.videoElement.top}..${g.videoElement.bottom}, bar ${g.pbar.top}..${g.pbar.bottom}`);
  if (s.lat) for (const kind of ['real', 'held']) for (const k of ['visible_and_hit_ms', 'first_hit_testable_ms', 'opacity_full_ms', 'press_to_click_ms']) console.log(`  ${kind} ${k}: ${p50(b.lat.summary[kind][k])} -> ${p50(s.lat.summary[kind][k])}`);
  for (const sel of Object.keys(s.ready)) console.log(`  not ready for ${sel}: ${b.ready[sel] && b.ready[sel].not_ready_for_ms} ms (shift ${b.ready[sel] && b.ready[sel].max_centre_shift_px} px, width ratio ${b.ready[sel] && b.ready[sel].min_width_ratio}) -> ${s.ready[sel] && s.ready[sel].not_ready_for_ms} ms (shift ${s.ready[sel] && s.ready[sel].max_centre_shift_px} px, width ratio ${s.ready[sel] && s.ready[sel].min_width_ratio})`);
  if (s.centre) console.log(`  blank-layer tap at the centre: controls shown ${b.centre.map((c) => c.controlsShown)} -> ${s.centre.map((c) => c.controlsShown)}; play state unchanged ${b.centre.map((c) => c.playStateUnchanged)} -> ${s.centre.map((c) => c.playStateUnchanged)}`);
  if (s.jank) for (const k of ['app', 'appAgain', 'noBlur']) console.log(`  frames ${k}: before p95 ${b.jank[k].p95} max ${b.jank[k].max} over20 ${b.jank[k].over_20ms} | after p95 ${s.jank[k].p95} max ${s.jank[k].max} over20 ${s.jank[k].over_20ms}`);
  if (s.gate) console.log('  gate before', JSON.stringify(b.gate), '\n  gate after ', JSON.stringify(s.gate));
  console.log('  errors', JSON.stringify(s.errors), 'quiet', JSON.stringify(s.quiet));
}
