// @pocTriage: (#112) prints the before and after results of measure.mjs side by side, one line per number. Usage: node summarise.mjs   (reads results/before.json and results/after.json)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('./', import.meta.url));
const B = JSON.parse(readFileSync(HERE + 'results/before.json', 'utf8')), A = JSON.parse(readFileSync(HERE + 'results/after.json', 'utf8'));
const line = (name, b, a) => console.log(name.padEnd(66), String(b).padStart(24), String(a).padStart(24));
const st = (s) => (s ? `${s.median} / ${s.p95}` : 'n/a');
console.log('measure'.padEnd(66), 'before 5.64.0'.padStart(24), 'after 5.65.0'.padStart(24));
const first = (r) => r.cycles.series, last = (arr) => arr[arr.length - 1];
// cycles 1 to 10 open a movie page's film, cycles 11 to 20 an episode of the show page (a longer page, so more nodes and element listeners): each half is read on its own
const half = (r, k) => { const v = first(r)[k]; return `${v[0]}->${v[9]} | ${v[10]}->${v[19]}`; };
for (const k of ['listenersWindow', 'listenersDocument', 'listenersOther', 'listenersElement', 'listenersDetached', 'intervals', 'timeouts', 'rafs', 'resizeObservers', 'nodes', 'videos']) {
  line('20 cycles (movie 1-10 | episode 11-20), ' + k, half(B, k), half(A, k));
}
for (const k of ['listenersWindow', 'listenersDocument', 'listenersOther', 'listenersElement', 'listenersDetached', 'resizeObservers', 'nodes', 'timeouts', 'intervals']) {
  line('5 send-to-TV cycles, ' + k + ' (first -> last)', `${B.send.series[k][0]} -> ${last(B.send.series[k])}`, `${A.send.series[k][0]} -> ${last(A.send.series[k])}`);
}
for (let i = 0; i < B.under.windows.length; i++) {
  const bw = B.under.windows[i], aw = A.under.windows[i], f = (w) => `raf ${Object.values(w.perSecond.raf).reduce((s, v) => s + v, 0)}/s, ${w.orientationListeners.length} sensor listeners`;
  line('under: ' + bw.name, f(bw), f(aw));
}
for (const k of Object.keys(B.latency.samples)) line('tap to state change (median / p95 ms), ' + k, st(B.latency.samples[k].toMutation), st(A.latency.samples[k].toMutation));
for (const k of Object.keys(B.latency.samples)) line('tap to next frame (median / p95 ms), ' + k, st(B.latency.samples[k].toFrame), st(A.latency.samples[k].toFrame));
line('close button to player hidden, 20 cycles (median / p95 ms)', st(B.cycles.closeLatencyMs), st(A.cycles.closeLatencyMs));
line('Apple TV popup, first open, slow Pi 900 ms: popup opens (ms)', st(B.tvFirst.popupOpensAtMs), st(A.tvFirst.popupOpensAtMs));
line('Apple TV popup, first open, slow Pi 900 ms: rows visible (ms)', st(B.tvFirst.rowsVisibleAtMs), st(A.tvFirst.rowsVisibleAtMs));
if (B.playback && A.playback) {
  line('32 s of playback: fetches to the box while playing', B.playback.whilePlaying.fetches, A.playback.whilePlaying.fetches);
  line('32 s of playback: localStorage writes while playing', B.playback.whilePlaying.storageWrites, A.playback.whilePlaying.storageWrites);
  line('32 s of playback: DOM change records in the player per second', B.playback.domMutationRecordsInPlayerPerSecond, A.playback.domMutationRecordsInPlayerPerSecond);
}
