// @pocTriage: (#113) a small library for the detail-header proof: short and very long titles for movies and shows, a show with seven seasons (the season buttons overflow), and an episode whose three-part player title is long. Every media path is a symlink to the one 120 s test file; nothing is copied.
// Usage: node make-fixture.mjs <dataDir> <mediaDir> <sourceMp4>
import { mkdirSync, writeFileSync, symlinkSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
const [data = '/tmp/p113/data', media = '/tmp/p113/media', src = '/tmp/p105/media/Movies/Test/Test.mp4'] = process.argv.slice(2);
const files = [];
const EP = (show, s, n, t, score) => { const path = `TV Shows/${show}/Season ${s}/${String(n).padStart(2, '0')} ${t}.mp4`; files.push(path); return { path, title: t, episode: n, durationMin: 2, bitrateMbps: 2.9, year: 2020, score, scoreSource: 'imdb', votes: 500 }; };
const season = (show, s, titles) => ({ number: s, name: 'Season ' + s, episodes: titles.map((t, i) => EP(show, s, i + 1, t, 7 + ((i * 3 + s) % 20) / 10)) });
const MOV = (id, title, year, name, score, rt, rating, color, n = 1) => ({ id, title, year, files: Array.from({ length: n }, (_, i) => { const path = `Movies/${name}/${name} Part ${i + 1}.mp4`; files.push(path); return { path, durationMin: 2, bitrateMbps: 2.9 }; }), score, scoreSource: 'imdb', votes: 900, rt, rating, color });
const SHOW = (id, title, color, score, rt, rating, seasons) => ({ id, title, color, score, scoreSource: 'imdb', votes: 800, rt, rating, seasons });
const TEST = 'Test Show', TREK = 'Star Trek: The Next Generation', TMNT = 'Teenage Mutant Ninja Turtles: The Complete Original Series';
const lib = {
  version: 1, generated: '2026-12-12T00:00:00Z',
  movies: [
    MOV('m-test-film', 'Test Film', 2020, 'Test', 7.5, 90, 'G', '#6b4bd8'),
    MOV('m-long', 'The Very Long Adventures of a Brave Little Toaster', 1987, 'Toaster', 7.3, 85, 'PG', '#2e7d5b', 2),
    MOV('m-narnia', 'The Chronicles of Narnia: The Lion, the Witch and the Wardrobe', 2005, 'Narnia', 6.9, 76, 'PG', '#a0522d'),
  ],
  shows: [
    SHOW('s-test-show', TEST, '#2e5197', 8.2, 95, 'TV-Y', [season(TEST, 1, ['First One', 'Second One With A Much Longer Name Than The Others', 'Third', 'Fourth One', 'Fifth One That Also Runs Long', 'Sixth'])]),
    SHOW('s-trek', TREK, '#7a3b8f', 8.7, 98, 'TV-PG', [season(TREK, 1, ['Encounter at Farpoint', 'The Naked Now', 'Code of Honor']), season(TREK, 2, ['The Child', 'Where Silence Has Lease']), season(TREK, 3, ['Evolution', 'The Ensigns of Command'])]),
    SHOW('s-tmnt', TMNT, '#2a7a3b', 7.6, 80, 'TV-Y7', Array.from({ length: 7 }, (_, i) => season(TMNT, i + 1, i === 0 ? ['Turtle Tracks', 'Enter the Shredder', 'The Incredibly Long Episode Title That Keeps Going On and On Until the Very End of the Line'] : ['Another One', 'And Yet Another One']))),
  ],
};
mkdirSync(data, { recursive: true }); writeFileSync(data + '/library.json', JSON.stringify(lib));
for (const p of files) { const to = media + '/' + p; mkdirSync(dirname(to), { recursive: true }); if (!existsSync(to)) symlinkSync(src, to); }
console.log('wrote', data + '/library.json', 'and', files.length, 'media links');
