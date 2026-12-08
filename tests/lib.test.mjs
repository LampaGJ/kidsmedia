// @pocTriage: unit tests for the pure helpers in web/lib.js (progress, random pick, favourites, storage fallback).
// Run: node --test tests/lib.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeStore, toggleFavorite, favKey, pushRecent, progressOf, barRatio, BAR_MIN, pickRandomEpisode,
  nextUnwatched, epCode, metaLine, runtime, KEYS, RECENT_MAX,
} from '../web/lib.js';

const show = {
  id: 's-x', title: 'X',
  seasons: [
    { number: 1, name: 'Season 1', episodes: [{ path: 'a1', episode: 1 }, { path: 'a2', episode: 2 }, { path: 'a3', episode: 3 }] },
    { number: 2, name: 'Season 2', episodes: [{ path: 'b1', episode: 1 }, { path: 'b2', episode: 2, episodeEnd: 3 }] },
  ],
};

test('progress: played / total over all seasons', () => {
  assert.deepEqual(progressOf(show, {}), { done: 0, total: 5, ratio: 0 });
  const p = progressOf(show, { a1: 1, b2: 2, zzz: 3 });       // unknown paths do not count
  assert.equal(p.done, 2); assert.equal(p.ratio, 0.4);
  assert.equal(progressOf(show, { a1: 1, a2: 1, a3: 1, b1: 1, b2: 1 }).ratio, 1);
  assert.equal(progressOf({ seasons: [] }, {}).ratio, 0);
});

test('bar fill: 0 when nothing played, never below BAR_MIN once started, capped at 1', () => {
  assert.equal(barRatio({ done: 0, ratio: 0 }), 0);
  assert.equal(barRatio({ done: 1, ratio: 1 / 149 }), BAR_MIN);
  assert.equal(barRatio({ done: 2, ratio: 0.4 }), 0.4);
  assert.equal(barRatio({ done: 5, ratio: 1 }), 1);
});

test('random pick: uniform over all episodes, never the last one twice in a row', () => {
  const n = 5; const counts = Object.fromEntries(['a1', 'a2', 'a3', 'b1', 'b2'].map((k) => [k, 0]));
  let last = null;
  for (let i = 0; i < 5000; i++) {
    const ep = pickRandomEpisode(show, last);
    assert.notEqual(ep.path, last, 'repeat at step ' + i);
    counts[ep.path]++; last = ep.path;
  }
  for (const c of Object.values(counts)) assert.ok(c > 5000 / n * 0.8 && c < 5000 / n * 1.2, JSON.stringify(counts));
  // deterministic edges of rand(): 0 -> first candidate, 0.999999 -> last candidate
  assert.equal(pickRandomEpisode(show, null, () => 0).path, 'a1');
  assert.equal(pickRandomEpisode(show, null, () => 0.999999).path, 'b2');
  assert.equal(pickRandomEpisode(show, 'a1', () => 0).path, 'a2');
  // one-episode show may repeat; empty show returns null
  const one = { seasons: [{ episodes: [{ path: 'only' }] }] };
  assert.equal(pickRandomEpisode(one, 'only').path, 'only');
  assert.equal(pickRandomEpisode({ seasons: [] }, null), null);
});

test('next unwatched: first unplayed in show order, else the start', () => {
  assert.deepEqual(nextUnwatched(show, {}), { season: 0, ep: 0 });
  assert.deepEqual(nextUnwatched(show, { a1: 1, a2: 1 }), { season: 0, ep: 2 });
  assert.deepEqual(nextUnwatched(show, { a1: 1, a2: 1, a3: 1 }), { season: 1, ep: 0 });
  assert.deepEqual(nextUnwatched(show, { a1: 1, a2: 1, a3: 1, b1: 1, b2: 1 }), { season: 0, ep: 0 });
});

test('favourites toggle adds then removes, without mutating', () => {
  const k = favKey('show', 's-x'); const l0 = [];
  const l1 = toggleFavorite(l0, k); assert.deepEqual(l1, [k]); assert.deepEqual(l0, []);
  assert.deepEqual(toggleFavorite(l1, k), []);
  assert.deepEqual(toggleFavorite([k], favKey('movie', 'm-up')), [k, 'movie:m-up']);
});

test('recent: newest first, one per title, capped', () => {
  let l = [];
  l = pushRecent(l, { kind: 'show', id: 'a', ts: 1 }); l = pushRecent(l, { kind: 'movie', id: 'a', ts: 2 });
  l = pushRecent(l, { kind: 'show', id: 'a', ts: 3 });
  assert.deepEqual(l.map((r) => r.kind + r.ts), ['show3', 'movie2']);
  for (let i = 0; i < 40; i++) l = pushRecent(l, { kind: 'movie', id: 'm' + i, ts: i });
  assert.equal(l.length, RECENT_MAX); assert.equal(l[0].id, 'm39');
});

test('store: round-trips through storage, keys are namespaced and versioned', () => {
  const m = new Map();
  const ls = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v) };
  const s = makeStore(() => ls);
  assert.deepEqual(s.get(KEYS.favorites, []), []);
  s.set(KEYS.favorites, ['show:s-x']);
  assert.deepEqual(s.get(KEYS.favorites, []), ['show:s-x']);
  assert.ok([...m.keys()].every((k) => /^km\.v1\./.test(k)));
});

test('store: storage unavailable (getter throws, null, setItem throws) never throws and works in memory', () => {
  for (const g of [() => { throw new Error('SecurityError'); }, () => null,
    () => ({ getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('QuotaExceededError'); } })]) {
    const s = makeStore(g);
    assert.deepEqual(s.get(KEYS.played, {}), {});
    s.set(KEYS.played, { a1: 5 });
    assert.deepEqual(s.get(KEYS.played, {}), { a1: 5 });
  }
  const corrupt = makeStore(() => ({ getItem: () => '{not json', setItem() {} }));
  assert.deepEqual(corrupt.get(KEYS.favorites, ['d']), ['d']);
});

test('labels: episode code and meta line without dangling separators', () => {
  assert.equal(epCode(1, { episode: 1 }), 'S01E01');
  assert.equal(epCode(2, { episode: 5, episodeEnd: 6 }), 'S02E05-E06');
  assert.equal(epCode(null, { episode: 7 }), 'E07');
  assert.equal(epCode(1, { episode: null }), '');
  assert.equal(metaLine([runtime(22), 1991, 'TV-G']), '22 min - 1991 - TV-G');
  assert.equal(metaLine([runtime(22), undefined, 'TV-G']), '22 min - TV-G');
  assert.equal(metaLine([runtime(22), 1991, undefined]), '22 min - 1991');
  assert.equal(metaLine([undefined, null]), '');
});

// ------------------------------------------------------------ sort + filter --
import {
  nextSort, defaultSort, sortRows, episodeRows, filterSeasons, toggleSeason, showEpisodes, episodeGet, titleGet,
  scoreText, rtText,
} from '../web/lib.js';

const mk = (title, season, episode, year, score) => ({ title, episode, year, score });
const sshow = {
  seasons: [
    { number: 1, name: 'Season 1', episodes: [mk('Charlie', 1, 1, 1991, 7.5), mk('alpha', 1, 2, 1990, undefined), mk('Bravo', 1, 3, undefined, 9.1)] },
    { number: 2, name: 'Season 2', episodes: [mk('Delta', 2, 1, 1992, 7.5), mk('The Echo', 2, 2, 1992, 6.0), mk('Foxtrot', 2, 3, 1989, 8.0)] },
    { number: 3, name: 'Season 3', episodes: [mk('Golf', 3, 1, null, null)] },
  ],
};
const titles = (rows) => rows.map((r) => r.ep.title);

test('nextSort: new key starts at its default direction, same key flips', () => {
  assert.deepEqual(nextSort(null, 'score'), { key: 'score', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'order', dir: 'asc' }, 'year'), { key: 'year', dir: 'desc' });
  assert.deepEqual(nextSort({ key: 'year', dir: 'desc' }, 'year'), { key: 'year', dir: 'asc' });
  assert.deepEqual(nextSort({ key: 'year', dir: 'asc' }, 'year'), { key: 'year', dir: 'desc' });
  assert.deepEqual(defaultSort('title'), { key: 'title', dir: 'asc' });
});

test('sort: season/episode order, title A-Z ignoring The and case', () => {
  const rows = episodeRows(sshow);
  assert.deepEqual(titles(sortRows(rows, defaultSort('order'), episodeGet)), ['Charlie', 'alpha', 'Bravo', 'Delta', 'The Echo', 'Foxtrot', 'Golf']);
  assert.deepEqual(titles(sortRows(rows, defaultSort('title'), episodeGet)), ['alpha', 'Bravo', 'Charlie', 'Delta', 'The Echo', 'Foxtrot', 'Golf']);
  assert.deepEqual(titles(sortRows(rows, { key: 'title', dir: 'desc' }, episodeGet)), ['Golf', 'Foxtrot', 'The Echo', 'Delta', 'Charlie', 'Bravo', 'alpha']);
  assert.deepEqual(titles(sortRows(rows, { key: 'order', dir: 'desc' }, episodeGet)), ['Golf', 'Foxtrot', 'The Echo', 'Delta', 'Bravo', 'alpha', 'Charlie']);
});

test('sort: missing values always last, in both directions; ties by season then episode (stable)', () => {
  const rows = episodeRows(sshow);
  // score desc: 9.1, 8.0, then the two 7.5 (Charlie S1E1 before Delta S2E1), 6.0, then missing (alpha S1E2, Golf S3E1)
  assert.deepEqual(titles(sortRows(rows, defaultSort('score'), episodeGet)), ['Bravo', 'Foxtrot', 'Charlie', 'Delta', 'The Echo', 'alpha', 'Golf']);
  assert.deepEqual(titles(sortRows(rows, { key: 'score', dir: 'asc' }, episodeGet)), ['The Echo', 'Charlie', 'Delta', 'Foxtrot', 'Bravo', 'alpha', 'Golf']);
  // year desc: 1992 (Delta S2E1, Echo S2E2), 1991, 1990, 1989, missing (Bravo, Golf)
  assert.deepEqual(titles(sortRows(rows, defaultSort('year'), episodeGet)), ['Delta', 'The Echo', 'Charlie', 'alpha', 'Foxtrot', 'Bravo', 'Golf']);
  assert.deepEqual(titles(sortRows(rows, { key: 'year', dir: 'asc' }, episodeGet)), ['Foxtrot', 'alpha', 'Charlie', 'Delta', 'The Echo', 'Bravo', 'Golf']);
  // a score of 0 is a value, not missing
  const z = [{ ep: { title: 'z', score: 0 }, season: 1 }, { ep: { title: 'n' }, season: 1 }];
  assert.deepEqual(z.length && sortRows(z, defaultSort('score'), episodeGet).map((r) => r.ep.title), ['z', 'n']);
});

test('sort does not mutate its input and is stable for equal rows', () => {
  const rows = episodeRows(sshow); const copy = [...rows];
  sortRows(rows, defaultSort('score'), episodeGet);
  assert.deepEqual(rows, copy);
  const same = [1, 2, 3, 4].map((i) => ({ title: 'same', score: 5, tag: i }));
  assert.deepEqual(sortRows(same, defaultSort('score'), { ...titleGet }).map((r) => r.tag), [1, 2, 3, 4]);
});

test('filter: none active = all; several active = union; toggling twice undoes', () => {
  const rows = episodeRows(sshow);
  assert.equal(filterSeasons(rows, new Set()).length, 7);
  assert.equal(filterSeasons(rows, undefined).length, 7);
  assert.deepEqual(filterSeasons(rows, new Set([0])).map((r) => r.season), [1, 1, 1]);
  assert.deepEqual([...new Set(filterSeasons(rows, new Set([0, 2])).map((r) => r.season))], [1, 3]);
  let a = new Set(); a = toggleSeason(a, 1); a = toggleSeason(a, 2);
  assert.deepEqual([...a].sort(), [1, 2]);
  assert.deepEqual([...toggleSeason(a, 1)], [2]); assert.equal(a.size, 2, 'input not mutated');
  assert.equal(toggleSeason(new Set([1]), 1).size, 0);
});

test('filter then sort combine: only active seasons are ranked', () => {
  const r = showEpisodes(sshow, new Set([0, 1]), defaultSort('score'));
  assert.deepEqual(titles(r), ['Bravo', 'Foxtrot', 'Charlie', 'Delta', 'The Echo', 'alpha']);
  assert.deepEqual(titles(showEpisodes(sshow, new Set([2]), defaultSort('order'))), ['Golf']);
  assert.equal(showEpisodes(sshow, new Set(), defaultSort('order')).length, 7);
});

test('home grid sort: Title default, Year and Score with missing last', () => {
  const items = [{ title: 'The Zed', year: 2001, score: 6 }, { title: 'Alpha', year: 1999 }, { title: 'Mid', score: 8.2 }, { title: 'A Beta', year: 2001, score: 6 }];
  assert.deepEqual(sortRows(items, defaultSort('title'), titleGet).map((r) => r.title), ['Alpha', 'A Beta', 'Mid', 'The Zed']);
  assert.deepEqual(sortRows(items, defaultSort('year'), titleGet).map((r) => r.title), ['A Beta', 'The Zed', 'Alpha', 'Mid']);
  assert.deepEqual(sortRows(items, defaultSort('score'), titleGet).map((r) => r.title), ['Mid', 'A Beta', 'The Zed', 'Alpha']);
});

test('performance: a 255-episode show filters and sorts fast', () => {
  const eps = Array.from({ length: 255 }, (_, i) => ({ title: 'Ep ' + ((i * 37) % 255), episode: (i % 25) + 1, year: 1989 + (i % 30), score: i % 7 ? 5 + (i % 50) / 10 : undefined }));
  const big = { seasons: Array.from({ length: 10 }, (_, s) => ({ number: s + 1, episodes: eps.slice(s * 25, s * 25 + 25 + (s === 9 ? 5 : 0)) })) };
  assert.equal(episodeRows(big).length, 255);
  const t0 = performance.now();
  for (let i = 0; i < 200; i++) for (const k of ['order', 'title', 'year', 'score']) showEpisodes(big, new Set([1, 3, 5]), defaultSort(k));
  const ms = performance.now() - t0;
  assert.ok(ms < 1500, `800 filter+sort passes took ${ms.toFixed(0)} ms`);
});

test('score labels', () => {
  assert.equal(scoreText(8.4), '★ 8.4'); assert.equal(scoreText(9), '★ 9.0'); assert.equal(scoreText(undefined), ''); assert.equal(scoreText(11), '');
  assert.equal(rtText(92), '🍅 92%'); assert.equal(rtText(null), ''); assert.equal(rtText(0), '🍅 0%');
});

// ------------------------------------------------------------ footer tabs + search rows --
import { nextScope, pressedTab, searchHits, hitMeta } from '../web/lib.js';

test('footer: Home is the state with neither tab; tapping the selected tab again returns Home', () => {
  assert.equal(nextScope('all', 'shows'), 'shows');
  assert.equal(nextScope('shows', 'shows'), 'all');
  assert.equal(nextScope('shows', 'movies'), 'movies');
  assert.equal(nextScope('movies', 'movies'), 'all');
  assert.equal(nextScope('all', 'junk'), 'all');
});

test('footer on a detail page: a tab tap always opens that tab grid', () => {
  assert.equal(nextScope('shows', 'shows', true), 'shows');
  assert.equal(nextScope('all', 'movies', true), 'movies');
  assert.equal(pressedTab('home', 'all'), null);
  assert.equal(pressedTab('home', 'movies'), 'movies');
  assert.equal(pressedTab('show', 'all'), 'shows');
  assert.equal(pressedTab('movie', 'shows'), 'movies');
});

test('search rows: matches fold case, accents and The; limited; meta line is type and year', () => {
  const items = [{ title: 'The Lion King', year: 2019 }, { title: 'Bluey', seasons: [], year: 2018 }, { title: 'Blue Planet' }, { title: 'Pokémon' }];
  assert.deepEqual(searchHits(items, 'LION').map((r) => r.title), ['The Lion King']);
  assert.deepEqual(searchHits(items, 'blu').map((r) => r.title), ['Bluey', 'Blue Planet']);
  assert.deepEqual(searchHits(items, 'pokemon').map((r) => r.title), ['Pokémon']);
  assert.deepEqual(searchHits(items, '   '), []);
  assert.deepEqual(searchHits(items, 'zzz'), []);
  assert.equal(searchHits(Array.from({ length: 30 }, (_, i) => ({ title: 'Ab ' + i })), 'ab').length, 12);
  assert.equal(searchHits(Array.from({ length: 30 }, (_, i) => ({ title: 'Ab ' + i })), 'ab', 5).length, 5);
  assert.equal(hitMeta(items[1]), 'TV - 2018');
  assert.equal(hitMeta(items[0]), 'Movie - 2019');
  assert.equal(hitMeta(items[2]), 'Movie');
});

// ------------------------------------------------------------ sort control + art urls --
import { readSort, chooseSort, flipSort, artUrl, GRID_SORTS, SHOW_SORTS, DEFAULT_DIR } from '../web/lib.js';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

test('direction defaults: A-Z up, Year and Score down, Season/Episode up', () => {
  assert.equal(DEFAULT_DIR.title, 'asc'); assert.equal(DEFAULT_DIR.year, 'desc');
  assert.equal(DEFAULT_DIR.score, 'desc'); assert.equal(DEFAULT_DIR.order, 'asc');
  assert.deepEqual(chooseSort({ key: 'title', dir: 'asc' }, 'year'), { key: 'year', dir: 'desc' });
  assert.deepEqual(chooseSort({ key: 'year', dir: 'asc' }, 'score'), { key: 'score', dir: 'desc' });
  assert.deepEqual(chooseSort({ key: 'year', dir: 'asc' }, 'year'), { key: 'year', dir: 'asc' }, 'same key keeps its direction');
  assert.deepEqual(flipSort({ key: 'title', dir: 'asc' }), { key: 'title', dir: 'desc' });
  assert.deepEqual(flipSort(flipSort({ key: 'score', dir: 'desc' })), { key: 'score', dir: 'desc' });
  assert.deepEqual(GRID_SORTS.map((x) => x[1]), ['A-Z', 'Year', 'Score']);
  assert.deepEqual(SHOW_SORTS.map((x) => x[1]), ['Season/Episode', 'A-Z', 'Year', 'Score']);
});

test('stored sort: the old shape still reads; junk falls back to the default', () => {
  const keys = GRID_SORTS.map((x) => x[0]), d = { key: 'title', dir: 'asc' };
  assert.deepEqual(readSort({ all: { key: 'year', dir: 'asc' } }, 'all', keys, d), { key: 'year', dir: 'asc' });     // v2.2 shape
  assert.deepEqual(readSort({ shows: { key: 'score', dir: 'desc' } }, 'shows', keys, d), { key: 'score', dir: 'desc' });
  assert.deepEqual(readSort({ all: { key: 'order', dir: 'asc' } }, 'all', keys, d), d, 'a key this screen does not offer');
  assert.deepEqual(readSort({ all: { key: 'year', dir: 'sideways' } }, 'all', keys, d), { key: 'year', dir: 'desc' }, 'bad direction -> key default');
  assert.deepEqual(readSort({ all: { key: 'year' } }, 'all', keys, d), { key: 'year', dir: 'desc' });
  for (const junk of [null, undefined, 5, 'x', [], { all: null }, { all: 3 }, { movies: { key: 'year', dir: 'asc' } }])
    assert.deepEqual(readSort(junk, 'all', keys, d), d);
  assert.deepEqual(readSort({ show: { key: 'order', dir: 'desc' } }, 'show', SHOW_SORTS.map((x) => x[0]), { key: 'order', dir: 'asc' }), { key: 'order', dir: 'desc' });
});

test('art urls: a versioned url is used as is, an old one gets the library version, never two queries', () => {
  assert.equal(artUrl('art/s-bluey.jpg?v=b01a575a', 'GEN'), '/data/art/s-bluey.jpg?v=b01a575a');
  assert.equal(artUrl('art/x.jpg', 'GEN'), '/data/art/x.jpg?v=GEN');
  assert.equal((artUrl('art/hi/x.jpg?v=0123abcd', 'GEN').match(/\?/g) || []).length, 1);
});

test('built library: every poster url carries ?v= equal to the first 8 hex of the file sha256', { skip: !existsSync('/tmp/kidsmedia-web-build/library.json') }, () => {
  const root = '/tmp/kidsmedia-web-build/', lib = JSON.parse(readFileSync(root + 'library.json', 'utf8'));
  let n = 0;
  for (const r of [...lib.movies, ...lib.shows]) for (const k of ['poster', 'posterHi']) {
    if (!r[k]) continue;
    const [path, v] = r[k].split('?v=');
    assert.equal(v, createHash('sha256').update(readFileSync(root + path)).digest('hex').slice(0, 8), r.id + ' ' + k);
    n++;
  }
  assert.ok(n > 200, 'checked ' + n);
});

// ------------------------------------------------------------ in-browser player --
import { playHash, parsePlayHash, stillOf, buildMediaIndex } from '../web/lib.js';

test('play route: any file path survives the round trip, and other hashes are not play routes', () => {
  for (const p of ['Movies/Up/Up (1080p HD).mp4', "TV Shows/Batman_ The Animated Series/Season 1/01 On Leather Wings.m4v",
    "Movies/Mr. Peabody & Sherman/Mr. Peabody & Sherman (720p).mp4", 'TV Shows/DOUG/Season 1/DOUG - S01E01 - 100%?#.mp4']) {
    const h = playHash(p);
    assert.ok(h.startsWith('#/play/') && !h.slice(7).includes('/'), h);
    assert.equal(parsePlayHash(h), p);
  }
  assert.equal(parsePlayHash('#/show/s-x'), null);
  assert.equal(parsePlayHash('#/play/'), null);
  assert.equal(parsePlayHash('#/play/%E0%A4%A'), null, 'bad escape does not throw');
  assert.equal(parsePlayHash(undefined), null);
});

test('episode picture: its own still, else the big poster, else the card poster', () => {
  const s = { poster: 'art/p.jpg?v=1', posterHi: 'art/hi/p.jpg?v=2' };
  assert.equal(stillOf(s, { still: 'art/ep/e.jpg?v=3' }), 'art/ep/e.jpg?v=3');
  assert.equal(stillOf(s, {}), 'art/hi/p.jpg?v=2');
  assert.equal(stillOf({ poster: 'art/p.jpg?v=1' }, {}), 'art/p.jpg?v=1');
  assert.equal(stillOf({}, {}), null);
});

test('media index: every movie file and every episode is playable by path', () => {
  const movies = [{ id: 'm-a', title: 'A', poster: 'p', files: [{ path: 'Movies/A/A.mp4', durationMin: 90 }] },
    { id: 'm-b', title: 'B', files: [{ path: 'Movies/B/B (1080p).mp4' }, { path: 'Movies/B/B (720p).mp4' }] }];
  const idx = buildMediaIndex(movies, [show]);
  const eps = show.seasons.flatMap((s) => s.episodes);
  assert.equal(idx.size, 3 + eps.length);
  assert.equal(idx.get('Movies/A/A.mp4').code, '');
  assert.equal(idx.get('Movies/B/B (720p).mp4').code, 'B (720p)');
  const e = eps[0], got = idx.get(e.path);
  assert.equal(got.kind, 'show'); assert.equal(got.title, e.title); assert.match(got.code, /^S\d\dE\d\d/);
});

// ------------------------------------------------------------ deep links and callbacks --
import { splitPlayHash, safeCallback, parseOffset, parsePlayLink, withErrorMessage, mediaErrorText, fileEntry } from '../web/lib.js';

const O = 'http://192.168.68.54';
const enc = encodeURIComponent;

test('deep link: path with slashes kept or fully encoded decodes the same; ? must be %3F', () => {
  const want = 'Movies/Up/Up (1080p HD).mp4';
  assert.equal(splitPlayHash('#/play/Movies/Up/Up%20(1080p%20HD).mp4').path, want);
  assert.equal(splitPlayHash('#/play/Movies%2FUp%2FUp%20(1080p%20HD).mp4').path, want);
  const q = splitPlayHash('#/play/TV%20Shows/Odd/What%3F.mp4?t=5');
  assert.equal(q.path, 'TV Shows/Odd/What?.mp4'); assert.equal(q.query, 't=5');
  assert.equal(parsePlayHash('#/play/a/b.mp4?x-success=z'), 'a/b.mp4');
  for (const bad of ['#/play/', '#/play/?t=1', '#/movie/x', '', undefined, '#/play/%E0%A4%A', '#/play/a/../../etc/passwd'])
    assert.equal(splitPlayHash(bad), null, String(bad));
});

test('deep link: all parameters, valid', () => {
  const ok = 'shortcuts://x-callback-url/run-shortcut?name=Done';
  const l = parsePlayLink(`#/play/Movies/Up/Up.mp4?x-success=${enc(ok)}&x-cancel=${enc(O + '/#/')}&x-error=${enc('shortcuts://run-shortcut?name=Oops')}&t=90.5&autoplay=0&title=${enc('My clip')}`, O);
  assert.deepEqual(l, { path: 'Movies/Up/Up.mp4', xSuccess: ok, xCancel: O + '/#/', xError: 'shortcuts://run-shortcut?name=Oops', t: 90.5, autoplay: false, title: 'My clip' });
});

test('deep link: missing parameters give the defaults', () => {
  assert.deepEqual(parsePlayLink('#/play/a/b.mp4', O), { path: 'a/b.mp4', xSuccess: null, xCancel: null, xError: null, t: null, autoplay: true, title: null });
  assert.equal(parsePlayLink('#/play/a/b.mp4?autoplay=1', O).autoplay, true);
  assert.equal(parsePlayLink('#/play/a/b.mp4?autoplay=yes', O).autoplay, true);
  assert.equal(parsePlayLink('#/show/s-x', O), null);
});

test('callback safety: only shortcuts: and same origin; everything else is ignored', () => {
  assert.equal(safeCallback('shortcuts://x-callback-url/run-shortcut?name=A%20B', O), 'shortcuts://x-callback-url/run-shortcut?name=A%20B');
  assert.equal(safeCallback(O + '/#/show/s-bluey', O), O + '/#/show/s-bluey');
  assert.equal(safeCallback(O + '/done?x=1', O), O + '/done?x=1');
  for (const hostile of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,<script>1</script>',
    'https://evil.example/', 'http://evil.example/', O.replace('http', 'https') + '/', 'http://192.168.68.54.evil.example/', 'http://192.168.68.54:8080/',
    '//evil.example/', '/relative/path', 'relative', '#/play/x', 'file:///etc/passwd', 'infuse://x', 'vbscript:x', '', '   ', null, undefined, 42, {}])
    assert.equal(safeCallback(hostile, O), null, String(hostile));
});

test('deep link: hostile callbacks inside a link are dropped, the rest survives', () => {
  const l = parsePlayLink(`#/play/a.mp4?x-success=${enc('javascript:alert(1)')}&x-cancel=${enc('https://evil.example/')}&x-error=${enc('data:text/html,x')}&t=3`, O);
  assert.equal(l.xSuccess, null); assert.equal(l.xCancel, null); assert.equal(l.xError, null); assert.equal(l.t, 3);
});

test('deep link: t as text or junk is ignored; malformed encoding does not throw', () => {
  for (const t of ['abc', '', '-5', 'NaN', 'Infinity', '1e9', '12abc', ' '])
    assert.equal(parseOffset(t), null, t);
  assert.equal(parseOffset('0'), 0); assert.equal(parseOffset('7'), 7); assert.equal(parseOffset('1.25'), 1.25); assert.equal(parseOffset(null), null);
  assert.equal(parsePlayLink('#/play/a.mp4?t=abc&x-success=%E0%A4%A&title=%', O).t, null);
  assert.equal(parsePlayLink('#/play/a.mp4?x-success=%E0%A4%A', O).xSuccess, null);
  assert.equal(parsePlayLink('#/play/a.mp4?title=' + 'x'.repeat(500), O).title.length, 120);
});

test('error callback text: errorMessage is appended before any fragment', () => {
  assert.equal(withErrorMessage('shortcuts://x-callback-url/run-shortcut?name=Oops', 'Network error'), 'shortcuts://x-callback-url/run-shortcut?name=Oops&errorMessage=Network%20error');
  assert.equal(withErrorMessage('shortcuts://run', 'a&b'), 'shortcuts://run?errorMessage=a%26b');
  assert.equal(withErrorMessage(O + '/p?x=1#frag', 'm'), O + '/p?x=1&errorMessage=m#frag');
  assert.equal(mediaErrorText(4), 'This video format is not supported'); assert.equal(mediaErrorText(99), "This video won't play");
});

test('uncatalogued file: the title from the link, else the file name', () => {
  assert.deepEqual(fileEntry('Movies/X/Some Clip.mp4', null), { kind: 'file', rec: null, title: 'Some Clip', code: '', poster: null });
  assert.equal(fileEntry('a/b.mp4', 'Named').title, 'Named');
});
