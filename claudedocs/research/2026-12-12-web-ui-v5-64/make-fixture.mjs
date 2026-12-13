// @pocTriage: (#109) a tiny library for the v5.64 proof: two movies (one with both score chips, one with a long title and two files) and a six-episode show with long episode titles and scores, so every new button, the chips and the cards have something real to sit on.
// Usage: node make-fixture.mjs <dataDir> <mediaDir> <sourceMp4>. Every path is a symlink to the one 120 s test file, so each path is its own title; nothing is copied.
import { mkdirSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
const [data = '/tmp/p109/data', media = '/tmp/p109/media', src = '/tmp/p105/media/Movies/Test/Test.mp4'] = process.argv.slice(2);
const P1 = 'Movies/Test/Test.mp4', P2 = 'Movies/Long/The Very Long Adventures of a Brave Little Toaster Part 1.mp4', P3 = 'Movies/Long/The Very Long Adventures of a Brave Little Toaster Part 2.mp4';
const EP = (n, t, score) => ({ path: `TV Shows/Test Show/Season 1/0${n} ${t}.mp4`, title: t, episode: n, durationMin: 2, bitrateMbps: 2.9, year: 2020, score, scoreSource: 'imdb', votes: 500 });
const eps = [EP(1, 'First One', 8.1), EP(2, 'Second One With A Much Longer Name Than The Others', 7.6), EP(3, 'Third', 7.9), EP(4, 'Fourth One', 8.4), EP(5, 'Fifth One That Also Runs Long', 7.2), EP(6, 'Sixth', 8.0)];
const lib = {
  version: 1, generated: '2026-12-12T00:00:00Z',
  movies: [
    { id: 'm-test-film', title: 'Test Film', year: 2020, files: [{ path: P1, durationMin: 2, bitrateMbps: 2.9 }], score: 7.5, scoreSource: 'imdb', votes: 1000, rt: 90, rating: 'G', color: '#6b4bd8' },
    { id: 'm-long', title: 'The Very Long Adventures of a Brave Little Toaster', year: 1987, files: [{ path: P2, durationMin: 2, bitrateMbps: 2.9 }, { path: P3, durationMin: 2, bitrateMbps: 2.9 }], score: 7.3, scoreSource: 'imdb', votes: 900, rt: 85, rating: 'PG', color: '#2e7d5b' }],
  shows: [{ id: 's-test-show', title: 'Test Show', color: '#2e5197', score: 8.2, scoreSource: 'imdb', votes: 800, rt: 95, rating: 'TV-Y', seasons: [{ number: 1, name: 'Season 1', episodes: eps }] }],
};
mkdirSync(data, { recursive: true }); writeFileSync(data + '/library.json', JSON.stringify(lib));
for (const p of [P1, P2, P3, ...eps.map((e) => e.path)]) { const to = media + '/' + p; mkdirSync(dirname(to), { recursive: true }); if (!existsSync(to)) symlinkSync(src, to); }
console.log('wrote', data + '/library.json', 'and', 3 + eps.length, 'media links');
