// prints the key numbers of measure-<label>.json files side by side
import { readFileSync } from 'node:fs';
for (const label of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(new URL('./measure-' + label + '.json', import.meta.url)));
  console.log('########', label);
  for (const [k, v] of Object.entries(r.sizes)) {
    console.log('==', k, 'errors', v.errors.length);
    console.log(' dock home', v.homeDock.display, v.homeDock.inert, v.homeDock.w + 'x' + v.homeDock.h, 'tabs', v.homeDock.tabs.w + 'x' + v.homeDock.tabs.h, '| movie', v.movieDock.display, 'inert', v.movieDock.inert, v.movieDock.w + 'x' + v.movieDock.h, '| show', v.showDock.display, 'inert', v.showDock.inert, v.showDock.w + 'x' + v.showDock.h, '| home again', v.homeAgain.display, v.homeAgain.inert, v.homeAgain.w + 'x' + v.homeAgain.h, 'tabs', v.homeAgain.tabs.w + 'x' + v.homeAgain.tabs.h);
    for (const t of ['shows', 'movies']) console.log(' tab', t, JSON.stringify(v.tabs[t]));
    console.log(' movie buttons', v.movie.buttons.map((b) => b.cls.split(' ').slice(-1)[0] + '(' + (b.svg ? b.svg.g : '-') + '):' + b.w + 'x' + b.h).join(' '), '| overlaps', v.movie.overlaps.length, '| minTarget', v.movie.minTarget, '| row', v.movie.row.left + '-' + v.movie.row.right, 'h', v.movie.row.h);
    console.log(' chips', v.movie.chips.map((c) => c.text + ' h' + c.h + ' w' + c.w + ' ' + c.fontSize + ' pad ' + c.padding).join(' | '), '| text centre', v.movie.text && v.movie.text.centre, 'chip centres', v.movie.chips.map((c) => c.centre).join(','), 'OFFSET', v.movie.chipOffsets.join(','), '| facts', v.movie.facts.fontSize, 'lines', v.movie.facts.lines);
    console.log(' page bottom gap', v.movie.pageBottomGap, 'scrollH', v.movie.docScrollH, 'innerH', v.movie.innerH);
    const c = v.cardContrast; console.log(' cards', c.samples.length, 'ratios', c.samples.map((s) => s.ratio).join(','), 'min', c.min, 'mean', c.mean, 'fill', JSON.stringify(c.samples[0] && c.samples[0].cardPx), 'bg', JSON.stringify(c.samples[0] && c.samples[0].bgPx), 'shadow darker', c.samples.map((s) => s.shadowBelow.darker).join(','), 'text', JSON.stringify(v.cardText));
    for (const e of v.show.eps.slice(0, 2)) console.log(' card', e.card.w + 'x' + e.card.h, 'btns', e.btns.map((b) => (b.svg || '-') + ':' + b.w + 'x' + b.h + '@' + b.left + '-' + b.right).join(' '), 'overlaps', e.overlaps.length, 'outsideCard', JSON.stringify(e.outside), 'overText', JSON.stringify(e.textVsBtn), 'minTarget', e.minTarget);
  }
}
