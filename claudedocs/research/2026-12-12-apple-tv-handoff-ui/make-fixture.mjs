// @pocTriage: (#105) a tiny library for the Apple TV hand-off proof: one movie and one two-episode show that all play copies of the same 120 s test file (made once into /tmp/p105/media from /tmp/p103/media), so "back to the previous page" has a real movie page and a real show page to land on. Deterministic: no clock, no random. Usage: node make-fixture.mjs <outDir>
import { mkdirSync, writeFileSync } from 'node:fs';
const out = process.argv[2] || '/tmp/p105/data';
const P = 'Movies/Test/Test.mp4', E1 = 'TV Shows/Test Show/Season 1/01 First One.mp4', E2 = 'TV Shows/Test Show/Season 1/02 Second One.mp4';   // three copies of one 120 s file, so each path is its own title
const lib = {
  version: 1, generated: '2026-12-12T00:00:00Z',
  movies: [{ id: 'm-test-film', title: 'Test Film', year: 2020, files: [{ path: P, durationMin: 2, bitrateMbps: 2.9 }], score: 7.5, scoreSource: 'imdb', votes: 1000, rt: 90, rating: 'G', color: '#6b4bd8' }],
  shows: [{ id: 's-test-show', title: 'Test Show', color: '#2e5197', seasons: [{ number: 1, name: 'Season 1', episodes: [
    { path: E1, title: 'First One', episode: 1, durationMin: 2, bitrateMbps: 2.9, year: 2020 },
    { path: E2, title: 'Second One', episode: 2, durationMin: 2, bitrateMbps: 2.9, year: 2020 }] }] }],
};
mkdirSync(out, { recursive: true }); writeFileSync(out + '/library.json', JSON.stringify(lib));
console.log('wrote', out + '/library.json');
