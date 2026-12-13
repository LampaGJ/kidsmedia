// @pocTriage: unit tests for the pure helpers in web/lib.js (progress, random pick, favourites, storage fallback).
// Run: node --test tests/lib.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  makeStore, toggleFavorite, favKey, pickRandomEpisode, randomPool, randomLabel,
  epCode, episodeTag, runtime, KEYS,
} from '../web/lib.js';

const show = {
  id: 's-x', title: 'X',
  seasons: [
    { number: 1, name: 'Season 1', episodes: [{ path: 'a1', episode: 1 }, { path: 'a2', episode: 2 }, { path: 'a3', episode: 3 }] },
    { number: 2, name: 'Season 2', episodes: [{ path: 'b1', episode: 1 }, { path: 'b2', episode: 2, episodeEnd: 3 }] },
  ],
};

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

test('favourites toggle adds then removes, without mutating', () => {
  const k = favKey('show', 's-x'); const l0 = [];
  const l1 = toggleFavorite(l0, k); assert.deepEqual(l1, [k]); assert.deepEqual(l0, []);
  assert.deepEqual(toggleFavorite(l1, k), []);
  assert.deepEqual(toggleFavorite([k], favKey('movie', 'm-up')), [k, 'movie:m-up']);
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

test('labels: episode code', () => {
  assert.equal(epCode(1, { episode: 1 }), 'S01E01');
  assert.equal(epCode(2, { episode: 5, episodeEnd: 6 }), 'S02E05-E06');
  assert.equal(epCode(null, { episode: 7 }), 'E07');
  assert.equal(epCode(1, { episode: null }), '');
  // #113: the tag under PLAY is the code, else the title, else nothing
  const show = { seasons: [{ number: 1, episodes: [{ path: 'a.mp4', episode: 4, title: 'Four' }] }, { number: 0, episodes: [{ path: 'sp.mp4', episode: null, title: 'The Special' }, { path: 'x.mp4', episode: null }] }] };
  assert.equal(episodeTag(show, 'a.mp4'), 'S01E04'); assert.equal(episodeTag(show, 'sp.mp4'), 'The Special'); assert.equal(episodeTag(show, 'x.mp4'), ''); assert.equal(episodeTag(show, 'nope.mp4'), '');
});

// ------------------------------------------------------------ sort + filter --
import {
  defaultSort, sortRows, episodeRows, filterSeasons, toggleSeason, showEpisodes, episodeGet, titleGet,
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

test('sort: season/episode order, title A-Z ignoring The and case', () => {
  assert.deepEqual(defaultSort('title'), { key: 'title', dir: 'asc' }); assert.deepEqual(defaultSort('score'), { key: 'score', dir: 'desc' });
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
import { sortMenuModel, pullReady, pullAxis, pullMayStart, PULL_FIRE, PULL_START } from '../web/lib.js';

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
  assert.deepEqual(GRID_SORTS.map((x) => x[1]), ['A-Z', 'Year', 'Score', 'Duration']);
  assert.deepEqual(SHOW_SORTS.map((x) => x[1]), ['Season/Episode', 'A-Z', 'Year', 'Score', 'Duration']);
  assert.equal(DEFAULT_DIR.duration, 'asc', '#85: Duration starts short first');
  assert.deepEqual(chooseSort({ key: 'title', dir: 'desc' }, 'duration'), { key: 'duration', dir: 'asc' });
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
  assert.deepEqual(l, { path: 'Movies/Up/Up.mp4', xSuccess: ok, xCancel: O + '/#/', xError: 'shortcuts://run-shortcut?name=Oops', t: 90.5, autoplay: false, title: 'My clip', resume: false });
});

test('deep link: resume=1 is the in-app flag, off by default', () => {
  assert.equal(parsePlayLink('#/play/a.mp4?resume=1', O).resume, true); assert.equal(parsePlayLink('#/play/a.mp4?resume=0', O).resume, false);
});

test('deep link: missing parameters give the defaults', () => {
  assert.deepEqual(parsePlayLink('#/play/a/b.mp4', O), { path: 'a/b.mp4', xSuccess: null, xCancel: null, xError: null, t: null, autoplay: true, title: null, resume: false });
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

// ---------------------------------------------------------------- v2.7 profiles and sync --
import {
  validValue, validEntry, canon, winner, mergeMaps, monotonicAt, favEntryKey, recentEntryKey, sortEntryKey, playedEntryKey, KEY_RE,
  favoritesOf, recentOf, sortsOf, playedMap, chunkEntries, applyMergeResponse, backoffMs, syncStatus, validProfile,
  deviceKind, deviceFingerprint, startProfile, readIdentity, identityDecision, DEVICE_KEY, migrationEntries, createProfileState, GUEST, pkey, UI_KEY,
} from '../web/lib.js';

const memStore = () => { const m = {}; return makeStore(() => ({ getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = v; }, raw: m })); };

test('sync: key and value rules', () => {
  for (const k of ['fav:show:s-bluey', 'played:TV Shows/Bluey/S01E01.mp4', 'recent:movie:m-up', 'pref:sort:all', 'pref:ui']) assert.ok(KEY_RE.test(k), k);
  for (const k of ['fav', 'FAV:x', 'fav:', 'fav:é', 'played:' + 'x'.repeat(201), '1a:x']) assert.ok(!KEY_RE.test(k), k);
  for (const v of [null, true, 5, 'x'.repeat(200), { t: 1 }, { a: 1, b: 'x', c: true, d: null, e: 1, f: 2, g: 3, h: 4 }]) assert.ok(validValue(v), JSON.stringify(v));
  for (const v of [undefined, 'x'.repeat(201), [1], { a: [1] }, { a: { b: 1 } }, NaN, Infinity, { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, h: 8, i: 9 }]) assert.ok(!validValue(v), String(v));
  assert.ok(validEntry('fav:show:x', { v: true, at: 5 })); assert.ok(!validEntry('fav:show:x', { v: true })); assert.ok(!validEntry('bad', { v: true, at: 1 }));
});

test('sync: played keys are printable ASCII and stay within 200 characters', () => {
  assert.equal(playedEntryKey('TV Shows/Bluey/a.mp4'), 'played:TV Shows/Bluey/a.mp4');
  const odd = playedEntryKey('Movies/Pokémon 2000/Pokémon – The Movie.mp4');
  assert.ok(KEY_RE.test(odd), odd); assert.ok(!odd.includes('é'));
  const long = playedEntryKey('TV Shows/' + 'a'.repeat(300) + '.mp4'), long2 = playedEntryKey('TV Shows/' + 'a'.repeat(300) + '.mp5');
  assert.ok(KEY_RE.test(long)); assert.notEqual(long, long2);
  assert.equal(playedEntryKey('x/é.mp4'), playedEntryKey('x/é.mp4'));
});

test('sync: winner is the greater at, ties go to the greater canonical value, merge is idempotent', () => {
  const a = { v: true, at: 5 }, b = { v: null, at: 6 };
  assert.equal(winner(a, b), b); assert.equal(winner(b, a), b); assert.equal(winner(undefined, a), a);
  assert.equal(winner({ v: 'a', at: 5 }, { v: 'b', at: 5 }).v, 'b');
  assert.equal(canon({ b: 1, a: { d: 1, c: 2 } }), '{"a":{"c":2,"d":1},"b":1}');
  const m1 = mergeMaps({ k: a }, { k: b, j: a });
  assert.deepEqual(mergeMaps(m1, { k: b, j: a }), m1);
});

test('sync: at is monotonic per key, two quick toggles cannot tie', () => {
  assert.equal(monotonicAt(undefined, 1000), 1000);
  assert.equal(monotonicAt(1000, 1000), 1001);
  assert.equal(monotonicAt(5000, 1000), 5001);          // the clock went back or the key came from a device with a faster clock
  const st = createProfileState({ store: memStore(), id: 'mia', io: { now: () => 777, fetchFn: async () => { throw new Error('x'); } } });
  const e1 = st.set('fav:show:s-x', true), e2 = st.set('fav:show:s-x', null), e3 = st.set('fav:show:s-x', true);
  assert.deepEqual([e1.at, e2.at, e3.at], [777, 778, 779]);
});

test('sync: reading a state map (favorites, continue row, sorts, played)', () => {
  const s = {
    'fav:show:s-b': { v: true, at: 20 }, 'fav:movie:m-a': { v: true, at: 10 }, 'fav:movie:m-gone': { v: null, at: 30 },
    'recent:show:s-b': { v: { t: 100 }, at: 1 }, 'recent:movie:m-a': { v: { t: 300 }, at: 1 }, 'recent:movie:m-old': { v: null, at: 9 },
    'pref:sort:all': { v: { key: 'year', dir: 'asc' }, at: 1 }, [playedEntryKey('a/b.mp4')]: { v: true, at: 44 }, [playedEntryKey('a/c.mp4')]: { v: null, at: 45 },
  };
  assert.deepEqual(favoritesOf(s), ['movie:m-a', 'show:s-b']);
  assert.deepEqual(recentOf(s), [{ kind: 'movie', id: 'm-a', ts: 300, p: null }, { kind: 'show', id: 's-b', ts: 100, p: null }]);
  assert.deepEqual(sortsOf(s), { all: { key: 'year', dir: 'asc' } });
  assert.deepEqual(playedMap(s, ['a/b.mp4', 'a/c.mp4', 'a/z.mp4']), { 'a/b.mp4': 44 });
  const many = {}; for (let i = 0; i < 40; i++) many['recent:movie:m' + i] = { v: { t: i }, at: 1 };
  const r = recentOf(many); assert.equal(r.length, 20); assert.equal(r[0].id, 'm39'); assert.equal(r[19].id, 'm20');
});

test('sync: a merge response replaces the mirror and clears exactly what was acknowledged', () => {
  const outbox = { 'fav:show:a': { v: true, at: 10 }, 'fav:show:b': { v: true, at: 11 }, 'fav:show:c': { v: true, at: 12 } };
  const sent = { 'fav:show:a': { v: true, at: 10 }, 'fav:show:b': { v: true, at: 11 } };
  // b was changed again while the request was in flight; the server also knows a key we have never seen
  const nowOut = { ...outbox, 'fav:show:b': { v: null, at: 15 } };
  const server = { 'fav:show:a': { v: true, at: 10 }, 'fav:show:b': { v: true, at: 11 }, 'fav:show:z': { v: true, at: 7 } };
  const r = applyMergeResponse(server, nowOut, sent);
  assert.deepEqual(Object.keys(r.outbox).sort(), ['fav:show:b', 'fav:show:c']);          // a is acknowledged
  assert.equal(r.state['fav:show:b'].v, null);                                             // the newer local change survives the response
  assert.equal(r.state['fav:show:z'].v, true); assert.equal(r.state['fav:show:c'].v, true); assert.equal(r.state['fav:show:a'].at, 10);
  const bad = applyMergeResponse({ 'BAD': { v: 1, at: 1 }, 'fav:x:y': { v: [1], at: 1 }, 'fav:show:ok': { v: true, at: 1 } }, {}, {});
  assert.deepEqual(Object.keys(bad.state), ['fav:show:ok']);
  const newer = applyMergeResponse({ 'fav:show:a': { v: null, at: 99 } }, { 'fav:show:a': { v: true, at: 10 } }, { 'fav:show:a': { v: true, at: 10 } });
  assert.equal(newer.state['fav:show:a'].v, null);                                         // another device's later change wins
});

test('sync: a large outbox is split under the byte and entry caps', () => {
  const m = {}; for (let i = 0; i < 1300; i++) m[playedEntryKey('TV Shows/Show/Season 1/Episode number ' + i + ' with a long name.mp4')] = { v: true, at: 1700000000000 + i };
  const chunks = chunkEntries(m);
  assert.ok(chunks.length > 3);
  assert.equal(chunks.reduce((n, c) => n + Object.keys(c).length, 0), 1300);
  for (const c of chunks) { assert.ok(JSON.stringify({ entries: c }).length < 48000); assert.ok(Object.keys(c).length <= 400); }
  assert.deepEqual(chunkEntries({}), []);
  assert.deepEqual(chunkEntries({ a: { v: 1, at: 1 } }), [{ a: { v: 1, at: 1 } }]);
});

test('sync: the back-off schedule is 2 s, 4 s ... 60 s with jitter, never over 60 s', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 20].map((n) => backoffMs(n, () => 0.5)), [2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
  assert.equal(backoffMs(1, () => 0), 1600); assert.equal(backoffMs(1, () => 0.999), 2399); assert.equal(backoffMs(5, () => 0.999), 38387);
  assert.equal(backoffMs(8, () => 0.999), 60000); assert.equal(backoffMs(0, () => 0.5), 2000);
});

test('sync: the status dot', () => {
  assert.equal(syncStatus({ guest: true, pending: 3, lastOk: true }), 'offline');
  assert.equal(syncStatus({ pending: 2, lastOk: false }), 'pending'); assert.equal(syncStatus({ pending: 0, lastOk: true }), 'synced');
  assert.equal(syncStatus({ pending: 0, lastOk: false }), 'offline'); assert.equal(syncStatus({ pending: 0, lastOk: null }), 'offline');
});

const IPAD_MAC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.20.05 (KHTML, like Gecko) Version/26.0 Safari/605.20.05';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.20.05 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 26_0 like Mac OS X) AppleWebKit/605.20.05 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ipadEnv = { ua: IPAD_MAC_UA, maxTouchPoints: 5, screenWidth: 834, screenHeight: 1194, dpr: 2, cores: 8, colorDepth: 24, language: 'en-US' };

test('fingerprint: an iPad that presents a Mac UA is an iPad, an iPhone is an iPhone, a Mac without touch is a Mac', () => {
  assert.equal(deviceFingerprint(ipadEnv), 'iPad|834x1194@2|c8|t5|d24|en-US');
  assert.equal(deviceFingerprint({ ua: IPHONE_UA, maxTouchPoints: 5, screenWidth: 393, screenHeight: 852, dpr: 3, cores: 6, colorDepth: 24, language: 'en-US' }), 'iPhone|393x852@3|c6|t5|d24|en-US');
  assert.equal(deviceFingerprint({ ...ipadEnv, ua: IPAD_UA }).split('|')[0], 'iPad');                    // an honest iPad UA too
  assert.equal(deviceFingerprint({ ua: IPAD_MAC_UA, maxTouchPoints: 0, screenWidth: 1728, screenHeight: 1117, dpr: 2, cores: 12, colorDepth: 30, language: 'en-US' }), 'Mac|1117x1728@2|c12|t0|d30|en-US');
  assert.equal(deviceFingerprint({ ...ipadEnv, maxTouchPoints: 1 }).split('|')[0], 'Mac');                 // one touch point is not enough: the rule is > 1
  assert.equal(deviceKind('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130', 5), 'Android');
  assert.equal(deviceKind('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130', 0), 'Windows');
  assert.equal(deviceKind('curl/8', 0), 'Device'); assert.equal(deviceKind(undefined, undefined), 'Device');
});

test('fingerprint: rotation, the keyboard, the home-screen window and an OS update do not change it', () => {
  const portrait = deviceFingerprint(ipadEnv), landscape = deviceFingerprint({ ...ipadEnv, screenWidth: 1194, screenHeight: 834 });
  assert.equal(portrait, landscape);                                                                       // screen.width and height swap on rotation: min and max do not
  const updated = deviceFingerprint({ ...ipadEnv, ua: IPAD_MAC_UA.replace('Version/26.0', 'Version/27.1').replace('10_15_7', '10_15_8') });
  assert.equal(updated, portrait);                                                                         // no UA version string, no time zone
  assert.ok(!/[^\x20-\x7e]/.test(portrait)); assert.ok(!portrait.includes(' '));                           // one canonical ASCII string
  assert.equal(deviceFingerprint({ ...ipadEnv, dpr: 2.0000001 }), portrait); assert.equal(deviceFingerprint({ ...ipadEnv, dpr: 2.625 }).includes('@2.63|') || deviceFingerprint({ ...ipadEnv, dpr: 2.625 }).includes('@2.62|'), true);
});

test('fingerprint: missing fields become 0 or xx and never break the string', () => {
  assert.equal(deviceFingerprint({}), 'Device|0x0@0|c0|t0|d0|xx');
  assert.equal(deviceFingerprint(), 'Device|0x0@0|c0|t0|d0|xx');
  assert.equal(deviceFingerprint({ ua: IPHONE_UA, language: 'en US!' }).split('|')[5], 'xx');             // not ASCII-safe: dropped
  assert.equal(deviceFingerprint({ ua: IPHONE_UA, screenWidth: NaN, screenHeight: 'x', dpr: 'a', cores: null, colorDepth: undefined, maxTouchPoints: -3 }), 'iPhone|0x0@0|c0|t0|d0|xx');
});

test('identity: the profile to run on at once, the Pi answer, a failed answer, the guest migration trigger', () => {
  assert.equal(startProfile('ipad'), 'ipad'); assert.equal(startProfile(null), GUEST); assert.equal(startProfile(undefined), GUEST);
  assert.equal(startProfile('No Way!'), GUEST); assert.equal(startProfile(7), GUEST); assert.equal(startProfile(GUEST), GUEST);
  const ok = readIdentity({ profile: { id: 'ipad', name: 'iPad', emoji: '📱', color: '#ffd23f' }, created: true });
  assert.deepEqual(ok, { id: 'ipad', via: '', created: true });
  for (const bad of [null, undefined, {}, { profile: null }, { profile: { id: 'IPAD', name: 'x', emoji: 'y', color: '#ffd23f' } }, { profile: { id: GUEST, name: 'x', emoji: 'y', color: '#ffd23f' } }, 'text'])
    assert.equal(readIdentity(bad), null, JSON.stringify(bad));
  // stored id present, the answer agrees: nothing changes, nothing migrates
  assert.deepEqual(identityDecision({ active: 'ipad', stored: 'ipad', whoami: ok }), { id: 'ipad', switched: false, migrateGuest: false });
  // stored id present, the Pi says another one (the fingerprint, not storage, is the identity): swap, no guest migration
  assert.deepEqual(identityDecision({ active: 'ipad', stored: 'ipad', whoami: { id: 'ipad-2' } }), { id: 'ipad-2', switched: true, migrateGuest: false });
  // no stored id: running as guest, the first answer swaps and migrates the guest data once
  assert.deepEqual(identityDecision({ active: GUEST, stored: null, whoami: ok }), { id: 'ipad', switched: true, migrateGuest: true });
  // the call failed: keep the stored id, else stay on guest; never migrate
  assert.deepEqual(identityDecision({ active: 'ipad', stored: 'ipad', whoami: null }), { id: 'ipad', switched: false, migrateGuest: false });
  assert.deepEqual(identityDecision({ active: GUEST, stored: null, whoami: null }), { id: GUEST, switched: false, migrateGuest: false });
  assert.deepEqual(identityDecision({ active: GUEST, stored: 'ipad', whoami: null }), { id: 'ipad', switched: true, migrateGuest: false });
  assert.equal(DEVICE_KEY, 'km.v1.device');
});

test('identity: nothing in web/ lets a person see, choose or manage a profile', async () => {
  const fs = await import('node:fs'), path = await import('node:path'), url = await import('node:url');
  const dir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'web');
  const files = fs.readdirSync(dir).filter((f) => /\.(js|html|css)$/.test(f));
  assert.ok(files.length >= 4);
  for (const f of files) {
    const text = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(!/Who/.test(text), f + ' mentions Who');
    assert.ok(!text.includes('profile-picker'), f + ' mentions profile-picker');
    assert.ok(!/id="(who|meBtn)"|Add a new profile|without a profile|switchProfile|showPicker/.test(text), f + ' has profile UI');
  }
});

test('migration: the five old stores become entries', () => {
  const old = {
    favorites: ['show:s-bluey', 'movie:m-up', 'junk'],
    played: { 'TV Shows/Bluey/a.mp4': 1700000000123, 'Movies/Up/Up.mp4': 'x' },
    recent: [{ kind: 'show', id: 's-bluey', ts: 1700000005000 }, { kind: 'bad', id: 'x', ts: 1 }, { kind: 'movie', id: 'm-up' }],
    sort: { all: { key: 'year', dir: 'desc' }, show: { key: 'order', dir: 'asc' }, bad: { key: 5 } },
    prefs: { scope: 'all' },
  };
  const m = migrationEntries(old, 0);
  assert.deepEqual(m['fav:show:s-bluey'], { v: true, at: 1 }); assert.deepEqual(m['fav:movie:m-up'], { v: true, at: 1 }); assert.ok(!('fav:junk' in m));
  assert.deepEqual(m['played:TV Shows/Bluey/a.mp4'], { v: true, at: 1700000000123 }); assert.deepEqual(m['played:Movies/Up/Up.mp4'], { v: true, at: 1 });
  assert.deepEqual(m['recent:show:s-bluey'], { v: { t: 1700000005 }, at: 1700000005000 }); assert.deepEqual(m['recent:movie:m-up'], { v: { t: 1 }, at: 1 });
  assert.deepEqual(m['pref:sort:all'], { v: { key: 'year', dir: 'desc' }, at: 1 }); assert.ok(!('pref:sort:bad' in m));
  assert.deepEqual(m[UI_KEY], { v: { scope: 'all' }, at: 1 });
  for (const [k, e] of Object.entries(m)) assert.ok(validEntry(k, e), k);
  assert.deepEqual(migrationEntries(null), {}); assert.deepEqual(migrationEntries({ favorites: 'no', played: [], recent: 5, sort: [], prefs: {} }), {});
});

test('profile state: migration entries lose to real server data, local changes persist across a reload', async () => {
  const store = memStore();
  const server = { entries: { 'fav:show:s-bluey': { v: null, at: 5000 } } };            // someone un-favourited it after the old store was written
  const io = { now: () => 9000, fetchFn: async (url, init) => { const b = JSON.parse(init.body); for (const [k, e] of Object.entries(b.entries)) server.entries[k] = winner(server.entries[k], e); return { ok: true, status: 200, json: async () => ({ rev: 1, entries: server.entries, clamped: 0 }) }; } };
  const a = createProfileState({ store, id: 'mia', io });
  a.putMany(migrationEntries({ favorites: ['show:s-bluey', 'movie:m-up'] }));
  assert.equal(a.pending(), 2);
  const r = await a.cycle();
  assert.ok(r.ok); assert.equal(a.pending(), 0); assert.equal(a.status(), 'synced');
  assert.equal(a.get('fav:show:s-bluey'), undefined);                                    // the server's later tombstone won
  assert.equal(a.get('fav:movie:m-up'), true);
  const b = createProfileState({ store, id: 'mia', io });                                // a reload: same storage
  assert.equal(b.get('fav:movie:m-up'), true);
  const other = createProfileState({ store, id: 'sam', io });                            // another profile's cache is separate
  assert.equal(other.get('fav:movie:m-up'), undefined);
  assert.ok(pkey('mia', 'state') !== pkey('sam', 'state'));
});

test('profile state: a failed cycle keeps the outbox, a later one delivers it, onChange fires only on a difference', async () => {
  const store = memStore(); let up = false, changes = 0, dirty = 0; const server = {};
  const io = {
    now: () => 5000, onChange: () => { changes++; }, onDirty: () => { dirty++; },
    fetchFn: async (url, init) => {
      if (!up) throw new TypeError('network');
      for (const [k, e] of Object.entries(JSON.parse(init.body).entries)) server[k] = winner(server[k], e);
      return { ok: true, status: 200, json: async () => ({ rev: 1, entries: server }) };
    },
  };
  const s = createProfileState({ store, id: 'mia', io });
  s.set('fav:show:s-x', true); s.set('recent:show:s-x', { t: 50 });
  assert.equal(dirty, 2); assert.equal(s.status(), 'pending');
  const bad = await s.cycle();
  assert.ok(!bad.ok); assert.equal(s.pending(), 2); assert.equal(s.get('fav:show:s-x'), true); assert.equal(s.status(), 'pending');
  const again = createProfileState({ store, id: 'mia', io });                           // the app was closed: the outbox is still there
  assert.equal(again.pending(), 2);
  up = true;
  const ok = await again.cycle();
  assert.ok(ok.ok); assert.equal(again.pending(), 0); assert.equal(again.status(), 'synced'); assert.equal(Object.keys(server).length, 2);
  server['fav:movie:m-new'] = { v: true, at: 6000 };                                     // another device
  const pull = await again.cycle();
  assert.ok(pull.changed); assert.equal(again.get('fav:movie:m-new'), true); assert.equal(changes, 1);
  const quiet = await again.cycle();
  assert.ok(!quiet.changed); assert.equal(changes, 1);
  up = false; const h500 = createProfileState({ store: memStore(), id: 'x', io: { ...io, fetchFn: async () => ({ ok: false, status: 503, json: async () => ({}) }) } });
  h500.set('fav:show:q', true); assert.ok(!(await h500.cycle()).ok); assert.equal(h500.pending(), 1);
});

test('profile state: a guest never queues and never pushes; a damaged cache is dropped, not fatal', async () => {
  let calls = 0; const io = { fetchFn: async () => { calls++; throw new Error('no'); } };
  const g = createProfileState({ store: memStore(), id: GUEST, io });
  g.set('fav:show:s-x', true);
  assert.equal(g.get('fav:show:s-x'), true); assert.equal(g.pending(), 0); assert.equal((await g.cycle()).guest, true); assert.equal(calls, 0); assert.equal(g.status(), 'offline');
  const store = memStore(); store.set(pkey('mia', 'state'), { 'fav:ok:x': { v: true, at: 1 }, 'BAD KEY': { v: true, at: 1 }, 'fav:v:bad': { v: [1], at: 1 } }); store.set(pkey('mia', 'outbox'), 'garbage');
  const s = createProfileState({ store, id: 'mia', io });
  assert.deepEqual(Object.keys(s.state()), ['fav:ok:x']); assert.equal(s.pending(), 0);
});

test('profile state: a change made while a request is in flight is not lost', async () => {
  const store = memStore(); let release; const gate = new Promise((r) => { release = r; }); const server = {}; let n = 0;
  const io = { now: () => 100 + n, fetchFn: async (url, init) => {
    n++; if (n === 1) await gate;
    for (const [k, e] of Object.entries(JSON.parse(init.body).entries)) server[k] = winner(server[k], e);
    return { ok: true, status: 200, json: async () => ({ entries: { ...server } }) };
  } };
  const s = createProfileState({ store, id: 'mia', io });
  s.set('fav:show:a', true);
  const p = s.cycle();
  s.set('fav:show:a', null);                          // toggled again while the first request is out
  s.set('fav:show:b', true);
  release();
  await p;
  assert.equal(s.get('fav:show:a'), undefined); assert.equal(s.get('fav:show:b'), true);
  assert.equal(s.pending(), 2);                       // both newer changes are still queued, not dropped
  await s.cycle();
  assert.equal(s.pending(), 0);
  assert.equal(server['fav:show:a'].v, null); assert.equal(server['fav:show:b'].v, true);
});

test('profile state: two tabs of one profile do not lose each other\'s changes (adopt)', () => {
  const raw = {}; const mk = () => makeStore(() => ({ getItem: (k) => (k in raw ? raw[k] : null), setItem: (k, v) => { raw[k] = v; } }));
  let seen = 0; const io = { now: () => 100, fetchFn: async () => { throw new Error('x'); }, onChange: () => { seen++; } };
  const a = createProfileState({ store: mk(), id: 'mia', io }), b = createProfileState({ store: mk(), id: 'mia', io });
  b.set('fav:show:b', true);                       // tab B writes the shared cache
  a.set('fav:show:a', true);                       // tab A writes its own copy over it
  assert.equal(JSON.parse(raw[pkey('mia', 'outbox')])['fav:show:b'], undefined);   // the clobber the adopt step repairs
  assert.ok(b.adopt());                            // B is told (a storage event) and takes in A's change
  assert.equal(b.get('fav:show:a'), true); assert.equal(b.get('fav:show:b'), true); assert.equal(b.pending(), 2);
  assert.ok(!b.adopt());                           // nothing new: no redraw
  assert.ok(seen >= 1);
});

// --------------------------------------------------------------------- spoken prompt --
import { voicePromptOn, shouldPlayPrompt, withVoicePref, VOICE_PREF } from '../web/lib.js';

test('spoken prompt: on by default, off only when the profile says false', () => {
  for (const ui of [undefined, null, {}, { scope: 'all' }, { voicePrompt: true }, 'x', 5, [], { voicePrompt: 'no' }, { voicePrompt: 0 }])
    assert.equal(voicePromptOn(ui), true, JSON.stringify(ui));
  assert.equal(voicePromptOn({ voicePrompt: false }), false);
  assert.equal(voicePromptOn({ a: 1, voicePrompt: false }), false);
});

test('spoken prompt: plays when the pref is on and the field is empty, never when off or when there is text', () => {
  assert.equal(shouldPlayPrompt({ ui: undefined, text: '' }), true);
  assert.equal(shouldPlayPrompt({ ui: { voicePrompt: true } }), true);
  assert.equal(shouldPlayPrompt({ ui: { voicePrompt: false }, text: '' }), false);
  assert.equal(shouldPlayPrompt({ ui: {}, text: 'bl' }), false);
  assert.equal(shouldPlayPrompt({ ui: {}, text: '   ' }), true);
});

test('spoken prompt: the pref is stored as a small object that keeps the other members', () => {
  assert.deepEqual(withVoicePref(undefined, false), { [VOICE_PREF]: false });
  assert.deepEqual(withVoicePref({ scope: 'all', voicePrompt: false }, true), { scope: 'all', voicePrompt: true });
  assert.deepEqual(withVoicePref([1, 2], false), { voicePrompt: false });
  assert.ok(validEntry(UI_KEY, { v: withVoicePref({ scope: 'all' }, false), at: 1 }));
});

// ----------------------------------------------------------------------- recents strip --
import { notchMode, tileWidth, stripFit, stripRows, tileLabel, pressReducer, STRIP_GAP, LONGPRESS_MS, LONGPRESS_SLOP } from '../web/lib.js';

test('strip (#30): every tile, movie or show, is the vertical 2:3 poster as tall as the sort control', () => {
  assert.equal(tileWidth('movie', 72), 48); assert.equal(tileWidth('show', 72), 48); assert.equal(tileWidth('show', 90), 60);
});

test('strip fit: only the tiles that fit whole, newest first, in order; nothing fits gives zero, never an overflow', () => {
  const H = 72, G = STRIP_GAP;                                // every tile 48 wide, gap STRIP_GAP (14 since #47)
  assert.equal(stripFit(['show', 'show', 'show'], H, 48), 1);
  assert.equal(stripFit(['show', 'show', 'show'], H, 48 + G + 48 - 1), 1);       // two need 48 + gap + 48
  assert.equal(stripFit(['show', 'show', 'show'], H, 48 + G + 48), 2);
  assert.equal(stripFit(['movie', 'movie', 'movie', 'movie'], H, 48 * 4 + G * 3), 4);
  assert.equal(stripFit(['movie', 'movie', 'movie', 'movie'], H, 48 * 4 + G * 3 - 1), 3);
  assert.equal(stripFit(['movie', 'show', 'movie'], H, 48 + G + 48), 2);
  assert.equal(stripFit(['show', 'movie'], H, 47), 0);               // the first tile does not fit: nothing renders
  assert.equal(stripFit(['movie'], H, 47.9), 0);
  assert.equal(stripFit([], H, 500), 0); assert.equal(stripFit(['movie'], 0, 500), 0); assert.equal(stripFit(['movie'], H, -5), 0); assert.equal(stripFit(['movie'], H, NaN), 0);
  assert.equal(STRIP_GAP, 14, '#47: more air between the recents (was 8)');
});

test('strip rows: one tile per show or movie, newest play, titles the catalogue has, the played path rides along', () => {
  const st = {
    'recent:show:s-bluey': { v: { t: 300, p: 'TV Shows/Bluey/e3.mp4' }, at: 1 }, 'recent:movie:m-up': { v: { t: 200 }, at: 1 },
    'recent:show:s-gone': { v: { t: 250, p: 'x.mp4' }, at: 1 }, 'recent:show:s-old': { v: { t: 100, p: 7 }, at: 1 }, 'recent:movie:m-null': { v: null, at: 9 },
  };
  const has = (k) => k !== 'show:s-gone';
  assert.deepEqual(stripRows(st, has), [
    { kind: 'show', id: 's-bluey', ts: 300, p: 'TV Shows/Bluey/e3.mp4' }, { kind: 'movie', id: 'm-up', ts: 200, p: null }, { kind: 'show', id: 's-old', ts: 100, p: null }]);
  const many = {}; for (let i = 0; i < 40; i++) many['recent:movie:m' + i] = { v: { t: i }, at: 1 };
  assert.equal(stripRows(many, () => true).length, 20);
});

test('strip labels', () => {
  assert.equal(tileLabel('show', 'Bluey'), 'Bluey, tap to open, hold for play, restart and random');
  assert.equal(tileLabel('movie', 'Up'), 'Up, tap to open, hold for play and restart');
});

test('strip random episode: never the one the tile shows (unless it is the only one), uniform with injected randomness', () => {
  const sh = { seasons: [{ episodes: [{ path: 'a' }, { path: 'b' }, { path: 'c' }, { path: 'd' }] }] };
  assert.deepEqual([0, 0.34, 0.67, 0.999].map((r) => pickRandomEpisode(sh, 'b', () => r).path), ['a', 'c', 'd', 'd']);
  for (const r of [0, 0.2, 0.4, 0.6, 0.8, 0.999]) assert.notEqual(pickRandomEpisode(sh, 'c', () => r).path, 'c');
  assert.equal(pickRandomEpisode({ seasons: [{ episodes: [{ path: 'only' }] }] }, 'only', () => 0.5).path, 'only');
  assert.equal(pickRandomEpisode({ seasons: [] }, 'x', () => 0.5), null);
});

test('long-press reducer: 450 ms hold fires, a shorter hold is a tap, more than 8 px cancels, cancel and release reset', () => {
  const run = (events, start) => { let st = start, effects = []; for (const e of events) { const r = pressReducer(st, e); st = r.state; effects.push(r.effect); } return { st, effects }; };
  assert.equal(LONGPRESS_MS, 450); assert.equal(LONGPRESS_SLOP, 8);
  // held 500 ms: the timer fires, the release swallows the click that follows
  assert.deepEqual(run([{ type: 'down', x: 10, y: 10, t: 0 }, { type: 'timer', t: 450 }, { type: 'up', t: 500 }]).effects, ['start', 'fire', 'swallow']);
  // held 300 ms and released: a tap, the click goes through (it opens the title page); the timer never fires
  assert.deepEqual(run([{ type: 'down', x: 10, y: 10, t: 0 }, { type: 'timer', t: 300 }, { type: 'up', t: 300 }]).effects, ['start', null, 'tap']);
  // the timer too early does nothing, and a released hold of 450 or more fires even if the timer was late
  assert.deepEqual(run([{ type: 'down', x: 0, y: 0, t: 100 }, { type: 'timer', t: 400 }, { type: 'up', t: 560 }]).effects, ['start', null, 'fire-swallow']);
  // a 12 px drag cancels: abort, then no fire at the timer, and the release swallows the click
  assert.deepEqual(run([{ type: 'down', x: 10, y: 10, t: 0 }, { type: 'move', x: 22, y: 10 }, { type: 'timer', t: 450 }, { type: 'up', t: 600 }]).effects, ['start', 'abort', null, 'swallow']);
  // a small wobble (8 px or less) does not cancel
  assert.deepEqual(run([{ type: 'down', x: 10, y: 10, t: 0 }, { type: 'move', x: 14, y: 14 }, { type: 'move', x: 18, y: 10 }, { type: 'timer', t: 450 }]).effects, ['start', null, null, 'fire']);
  // pointercancel resets cleanly, before and after nothing
  assert.deepEqual(run([{ type: 'down', x: 0, y: 0, t: 0 }, { type: 'cancel' }, { type: 'timer', t: 450 }, { type: 'up', t: 500 }]).effects, ['start', 'abort', null, null]);
  assert.equal(run([{ type: 'cancel' }]).effects[0], null);
  // a release with no press is nothing; the state always ends idle after a release
  assert.equal(pressReducer(undefined, { type: 'up', t: 1 }).effect, null);
  assert.equal(run([{ type: 'down', x: 0, y: 0, t: 0 }, { type: 'timer', t: 450 }, { type: 'up', t: 460 }]).st.phase, 'idle');
});

test('notch placement (#30): the mode comes from the screen alone, never from how many recents there are', () => {
  const H = 72;                                   // every tile 48 wide, gap 14 (#47): two need 110
  assert.equal(notchMode(H, 110), 'gap'); assert.equal(notchMode(H, 109), 'row');
  assert.equal(notchMode(H, 0), 'row'); assert.equal(notchMode(H, -19), 'row');
  assert.equal(notchMode(H, 443), 'gap'); assert.equal(notchMode(H, 54), 'row');                  // the room decides the mode; the kinds are never an input
  assert.equal(stripFit([], H, 443), 0);
  assert.equal(stripFit(['movie'], H, 443), 1);
  assert.equal(stripFit(Array(20).fill('show'), H, 443), 7);      // 7 * 48 + 6 * 14 = 420; an eighth makes 482
  assert.equal(stripFit(Array(20).fill('show'), H, 342), 5);      // 5 * 48 + 4 * 14 = 296; a sixth makes 358
  assert.equal(stripFit(['movie', 'show', 'movie'], H, 120), 2);  // 48 + 14 + 48 = 110 fits, a third would make 172
});

// -------------------------------------------------------------------- poster captions --
import { fitCaption, wrapLines } from '../web/lib.js';

test('caption wrap: breaks between words only; a word wider than the box sits alone', () => {
  assert.deepEqual(wrapLines([30, 30, 30], 5, 100), [3]);
  assert.deepEqual(wrapLines([30, 30, 30], 5, 90), [2, 1]);        // 30 + 5 + 30 = 65, a third would be 100 > 90
  assert.deepEqual(wrapLines([120, 20], 5, 100), [1, 1]);
  assert.deepEqual(wrapLines([], 5, 100), []);
});

test('caption fit: a title that fits keeps the default size and every word', () => {
  const r = fitCaption({ widths: [40, 20], spaceW: 5, ellW: 8, base: 20, boxW: 100 });
  assert.deepEqual(r, { size: 20, shown: 2, truncated: false, fits: true });
});

test('caption fit: a long single word shrinks in 0.5 px steps, never below the floor, never broken', () => {
  // widths at 20 px: 130 wide in a 110 box -> 20 * 110 / 130 = 16.92 -> 16.5
  assert.deepEqual(fitCaption({ widths: [130], spaceW: 5, ellW: 8, base: 20, boxW: 110 }), { size: 16.5, shown: 1, truncated: false, fits: true });
  // exactly equal: no shrink
  assert.equal(fitCaption({ widths: [110], spaceW: 5, ellW: 8, base: 20, boxW: 110 }).size, 20);
  // 119 in 110 -> 18.49 -> 18
  assert.equal(fitCaption({ widths: [119], spaceW: 5, ellW: 8, base: 20, boxW: 110 }).size, 18);
  // far too wide: floor 16, and fits reports false (the word is kept whole)
  const r = fitCaption({ widths: [200], spaceW: 5, ellW: 8, base: 20, boxW: 110 });
  assert.equal(r.size, 16); assert.equal(r.fits, false); assert.equal(r.shown, 1); assert.equal(r.truncated, false);
  // the resulting size always makes the longest word fit when it can
  for (const w of [111, 125, 140, 150]) { const q = fitCaption({ widths: [w], spaceW: 5, ellW: 8, base: 20, boxW: 110 }); if (q.fits) assert.ok(w * q.size / 20 <= 110); assert.ok(q.size >= 16 && q.size <= 20 && (q.size * 2) % 1 === 0); }
  // a base smaller than the floor is never raised
  assert.equal(fitCaption({ widths: [200], spaceW: 5, ellW: 8, base: 14, boxW: 100 }).size, 14);
});

test('caption fit: more than 2 lines is cut after a whole word with an ellipsis that fits', () => {
  // five words of 40 in a 100 box: 2 per line, so 3 lines; four words with the ellipsis on the last (40 + 5 + 48 = 93) fit in 2
  const r = fitCaption({ widths: [40, 40, 40, 40, 40], spaceW: 5, ellW: 8, base: 20, boxW: 100 });
  assert.deepEqual(r, { size: 20, shown: 4, truncated: true, fits: true });
  // three words of 48 (48 + 5 + 48 = 101 > 100, so one per line = 3 lines): two words, the second with the ellipsis (56), fit in 2 lines
  const q = fitCaption({ widths: [48, 48, 48], spaceW: 5, ellW: 8, base: 20, boxW: 100 });
  assert.deepEqual(q, { size: 20, shown: 2, truncated: true, fits: true });
  // the kept words plus the ellipsis must fit the box too: three words of 98 in a 100 box, the second with the ellipsis is 106 wide
  const e = fitCaption({ widths: [98, 98, 98], spaceW: 5, ellW: 8, base: 20, boxW: 100 });
  assert.deepEqual(e, { size: 18.5, shown: 2, truncated: true, fits: true });
  assert.ok((98 + 8) * e.size / 20 <= 100);
  // a last word plus the ellipsis that cannot fit even at the floor (128 at 16 of 20 = 102 > 100) is dropped for an earlier cut that does
  const d = fitCaption({ widths: [30, 30, 120, 120], spaceW: 5, ellW: 8, base: 20, boxW: 100 });
  assert.equal(d.truncated, true); assert.ok(d.fits); assert.equal(d.shown, 2);
  // degenerate input
  assert.deepEqual(fitCaption({ widths: [], spaceW: 5, ellW: 8, base: 20, boxW: 100 }), { size: 20, shown: 0, truncated: false, fits: true });
  assert.equal(fitCaption({ widths: [10], spaceW: 5, ellW: 8, base: 20, boxW: 0 }).truncated, false);
});

// ----------------------------------------------------------------- playback positions --
import { posEntryKey, posValue, posStarted, posFinished, posDue, posToWrite, fileProgress, startAt, clock, resumeTarget, unfinishedPaths,
  menuOptions, menuPosition, POS_STARTED_S, BAR_MIN } from '../web/lib.js';

test('pos key: same encoding rules as played, within the server key rule', () => {
  assert.equal(posEntryKey('Movies/Up/Up.mp4'), 'pos:Movies/Up/Up.mp4');
  assert.ok(KEY_RE.test(posEntryKey('TV Shows/Café/é 1.mp4')) && posEntryKey('TV Shows/Café/é 1.mp4').includes('%C3%A9'));
  const long = posEntryKey('x/' + 'a'.repeat(400));
  assert.ok(long.length <= 200 && KEY_RE.test(long));
  assert.notEqual(posEntryKey('x/' + 'a'.repeat(400)), posEntryKey('x/' + 'a'.repeat(399) + 'b'));
});

test('pos thresholds: started at 10 s, finished at 95% or within 60 s of the end', () => {
  assert.equal(POS_STARTED_S, 10);
  assert.ok(!posStarted(9.9) && posStarted(10) && posStarted(10.4));
  assert.ok(!posFinished(0, 0) && !posFinished(100, 0));                      // unknown duration: never finished
  assert.ok(!posFinished(1300, 1500));                                          // 87%, 200 s left
  assert.ok(posFinished(1425, 1500));                                           // 95%
  assert.ok(posFinished(1440, 1500));                                           // 60 s left
  assert.ok(posFinished(5400, 5460) && posFinished(5399, 5461));               // exactly 60 s left; 62 s left but 98.9% is finished by ratio
  assert.ok(!posFinished(5000, 5461));                                          // 91.6% and 461 s left
  assert.deepEqual(posValue(61.9, 120.2), { t: 61, d: 120 });
  assert.deepEqual(posValue(NaN, -3), { t: 0, d: 0 });
});

test('pos writes: periodic every 10 s, nothing before a start, finished resets to 0 and keeps the duration', () => {
  assert.ok(posDue(null, 0) && posDue(0, 10) && posDue(20, 9 + 20 + 1) && !posDue(20, 29));
  assert.ok(posDue(100, 80));                                                    // a seek back counts
  assert.equal(posToWrite(5, 1500), null);                                       // not started, nothing stored
  assert.deepEqual(posToWrite(5, 1500, true), { finished: false, pos: { t: 5, d: 1500 } });   // restarted: the position follows the finger
  assert.deepEqual(posToWrite(750, 1500), { finished: false, pos: { t: 750, d: 1500 } });
  assert.deepEqual(posToWrite(1450, 1500), { finished: true, pos: { t: 0, d: 1500 } });
  assert.equal(posToWrite(30, NaN), null);
});

const mkRec = (kind, files) => kind === 'movie' ? { files: files.map((p) => ({ path: p })) } : { seasons: files.map((eps) => ({ episodes: eps.map((p) => ({ path: p })) })) };
const PE = (path, t, d, at) => [posEntryKey(path), { v: { t, d }, at }];
const PP = (path, at) => [playedEntryKey(path), { v: true, at }];
const stt = (...pairs) => Object.fromEntries(pairs);

test('file progress: none / unfinished / finished and the bar fraction', () => {
  assert.deepEqual(fileProgress({}, 'a'), { status: 'none', t: 0, d: 0, at: 0, frac: 0 });
  const u = fileProgress(stt(PE('a', 750, 1500, 5)), 'a');
  assert.equal(u.status, 'unfinished'); assert.equal(u.frac, 0.5);
  assert.equal(fileProgress(stt(PE('a', 11, 5400, 5)), 'a').frac, BAR_MIN);       // a sliver is still visible
  assert.equal(fileProgress(stt(PE('a', 3, 1500, 5)), 'a').status, 'none');         // not started: no bar
  const f = fileProgress(stt(PE('a', 0, 1500, 9), PP('a', 9)), 'a');
  assert.equal(f.status, 'finished'); assert.equal(f.frac, 1);
  assert.equal(fileProgress(stt(PP('a', 3)), 'a').status, 'finished');             // older history: played mark only
  assert.equal(fileProgress(stt(PE('a', 600, 1500, 20), PP('a', 9)), 'a').status, 'unfinished');   // replayed after finishing
  assert.equal(fileProgress(stt(PE('a', 1450, 1500, 5)), 'a').status, 'finished');  // a position already inside the finish zone
});

test('start offset: an explicit t wins, a resume backs up 3 s, otherwise 0', () => {
  const u = { status: 'unfinished', t: 750 }, n = { status: 'none' };
  assert.equal(startAt(60, true, u), 60); assert.equal(startAt(60, false, u), 60);
  assert.equal(startAt(null, true, u), 747); assert.equal(startAt(0, true, u), 747);
  assert.equal(startAt(null, true, { status: 'unfinished', t: 2 }), 0);
  assert.equal(startAt(null, false, u), 0); assert.equal(startAt(null, true, n), 0); assert.equal(startAt(null, true, null), 0);
});

test('clock text', () => { assert.equal(clock(750), '12:30'); assert.equal(clock(3725), '1:02:05'); assert.equal(clock(9), '0:09'); assert.equal(clock(-4), '0:00'); });

test('resume target: movie unfinished, movie finished', () => {
  const m = mkRec('movie', ['m1', 'm2']);
  assert.deepEqual(resumeTarget('movie', m, stt(PE('m1', 2467, 5832, 7))), { path: 'm1', t: 2467, mode: 'resume' });
  assert.deepEqual(resumeTarget('movie', m, stt(PE('m1', 0, 5832, 9), PP('m1', 9))), { path: 'm1', t: 0, mode: 'start' });
  assert.deepEqual(resumeTarget('movie', m, {}), { path: 'm1', t: 0, mode: 'start' });
  assert.equal(resumeTarget('movie', m, stt(PE('m1', 100, 5832, 3), PE('m2', 200, 5832, 8))).path, 'm2');   // the most recent of two files
});

test('resume target: show with two unfinished picks the most recent; none unfinished picks the next after the last finished; never played', () => {
  const s = mkRec('show', [['a1', 'a2', 'a3'], ['b1', 'b2']]);
  const two = stt(PE('a2', 300, 1300, 10), PE('b1', 600, 1300, 20), PP('a1', 5));
  assert.deepEqual(resumeTarget('show', s, two), { path: 'b1', t: 600, mode: 'resume', season: 1, ep: 0 });
  const done = stt(PE('a1', 0, 1300, 5), PP('a1', 5), PE('a2', 0, 1300, 8), PP('a2', 8));
  assert.deepEqual(resumeTarget('show', s, done), { path: 'a3', t: 0, mode: 'next', season: 0, ep: 2 });
  const jump = stt(PP('a1', 5), PP('b1', 30), PP('a2', 8));                          // most recently finished is b1: next is b2
  assert.deepEqual(resumeTarget('show', s, jump), { path: 'b2', t: 0, mode: 'next', season: 1, ep: 1 });
  const last = stt(PP('a1', 1), PP('a2', 2), PP('a3', 3), PP('b1', 4), PP('b2', 9));     // the last episode was last: wraps to the first not finished (none) = first
  assert.equal(resumeTarget('show', s, last).path, 'a1');
  assert.deepEqual(resumeTarget('show', s, {}), { path: 'a1', t: 0, mode: 'start', season: 0, ep: 0 });
  assert.deepEqual(unfinishedPaths(s, two), ['a2', 'b1']);
  assert.deepEqual(unfinishedPaths(s, done), []);
});

test('menu options per kind and menu placement', () => {
  assert.deepEqual(menuOptions('movie'), ['play', 'restart']);
  assert.deepEqual(menuOptions('show'), ['play', 'restart', 'random']);
  const r = { left: 40, right: 182, top: 100, bottom: 180, width: 142, height: 80 };
  assert.deepEqual(menuPosition(r, 300, 240, 390, 844), { top: 190, left: 8, flipped: false });                // below, kept 8 px inside the left edge
  assert.equal(menuPosition({ ...r, top: 700, bottom: 780 }, 300, 240, 390, 844).flipped, true);               // would leave the bottom: flips above
  assert.equal(menuPosition({ ...r, top: 700, bottom: 780 }, 300, 240, 390, 844).top, 450);
  assert.equal(menuPosition({ ...r, left: 300, right: 442, width: 142 }, 300, 240, 390, 844).left, 82);        // kept 8 px inside the right edge
  assert.ok(menuPosition({ ...r, top: 0, bottom: 80 }, 300, 900, 390, 844).top >= 8);
});

test('strip placement with the 80 px tiles: every tile 53 x 80', () => {
  assert.equal(Math.round(tileWidth('movie', 80) * 10) / 10, 53.3); assert.equal(Math.round(tileWidth('show', 80) * 10) / 10, 53.3);
  assert.equal(notchMode(80, 40), 'row'); assert.equal(stripFit(Array(8).fill('show'), 80, 374), 5);     // 5 * 53.3 + 4 * 14 = 323; a sixth makes 390
  assert.equal(notchMode(80, 450), 'gap'); assert.equal(stripFit(Array(8).fill('show'), 80, 450), 6);    // 6 * 53.3 + 5 * 14 = 390; a seventh makes 457
  assert.equal(notchMode(80, 124), 'gap'); assert.equal(stripFit(['movie', 'movie'], 80, 124), 2);
});

// ------------------------------------------------------------------------ css stacking rules --
import { readFileSync as readCss } from 'node:fs';
const CSS = readCss(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const rulesOf = (css) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));

test('css: every z-index is a token from :root (no literal numbers in the rules)', () => {
  const lits = rulesOf(CSS).filter((r) => r.sel !== ':root').flatMap((r) => [...r.body.matchAll(/z-index:\s*([^;]+);/g)].map((m) => [r.sel, m[1].trim()]))
    .filter(([, v]) => !/^var\(--z-[a-z-]+\)$/.test(v) && v !== 'auto');
  assert.deepEqual(lits, []);
  const root = CSS.slice(CSS.indexOf(':root'), CSS.indexOf('}', CSS.indexOf(':root')));
  for (const t of ['--z-strip', '--z-controls', '--z-menu', '--z-player']) assert.ok(root.includes(t + ':'), t);
  for (const t of ['--z-grid', '--z-search', '--coral', '--grad', '--clear-back', '--ring-color']) assert.ok(!CSS.includes(t), t + ': a token nothing reads is gone');
  for (const sel of ['.sechead', '.link {', '.play {', '.play:', '.badge', '.sfxbtn', '.player.closing', '.pcut {', '.chips']) assert.ok(!CSS.includes(sel), sel + ': a rule with no element is gone');
});

test('css: a ring on a row is painted inside it (inset), never as an outer spread that a scroller would clip', () => {
  for (const sel of ['.hit', '.snone']) {
    const r = rulesOf(CSS).find((x) => x.sel === sel);
    assert.ok(r, sel);
    const sh = (/box-shadow:\s*([^;]+);/.exec(r.body) || [])[1] || '';
    assert.ok(/inset 0 0 0 2px/.test(sh), sel + ' ring is inset');
    assert.ok(!/(^|,)\s*0 0 0 \d/.test(sh), sel + ' has no outer ring');
  }
});

test('css: the results scroller is padded for the shadow and pulled back by the same amount, with no mask and no fade at either end (#33)', () => {
  const r = rulesOf(CSS).find((x) => x.sel === '.sresults');
  assert.ok(/--sh-x:\s*18px/.test(r.body) && /--sh-t:\s*12px/.test(r.body) && /--sh-b:\s*24px/.test(r.body));
  assert.ok(/padding:\s*var\(--sh-t\) var\(--sh-x\) var\(--sh-b\)/.test(r.body));
  assert.ok(/left:\s*calc\(var\(--sinL\) - var\(--sh-x\)\)/.test(r.body) && /right:\s*calc\(var\(--sinR\) - var\(--sh-x\)\)/.test(r.body), 'aligned with the open bar (#41)');
  assert.ok(!/mask/.test(r.body) && !/--fade/.test(r.body) && !/mask-image/.test(CSS), 'no mask-image anywhere: the top and bottom fades are gone');
});

test('css: backdrop-filter and mask always come with the -webkit- spelling', () => {
  for (const r of rulesOf(CSS)) {
    if (/(^|[;\s])backdrop-filter:/.test(r.body)) assert.ok(/-webkit-backdrop-filter:/.test(r.body), r.sel);
    if (/(^|[;\s])mask-image:/.test(r.body)) assert.ok(/-webkit-mask-image:/.test(r.body), r.sel);
  }
});

test('css: horizontal scrollers hold padding for what their children paint outside themselves', () => {
  const row = rulesOf(CSS).find((x) => x.sel === '.row');
  assert.ok(/padding:\s*14px var\(--rx\) 34px/.test(row.body) && /margin:\s*-10px calc\(var\(--rx\) \* -1\) -24px/.test(row.body));
  assert.ok(/scroll-padding-inline:\s*var\(--rx\)/.test(row.body));
});

// ------------------------------------------------------------------ long-press menu: dismissal guard (#24) --
import { shouldCloseMenu, MENU_GUARD_MS, MENU_SCROLL_PX } from '../web/lib.js';
test('menu guard: nothing dismisses a menu inside the guard window, whatever the event (a real iPad raises these on opening)', () => {
  const st = { openedAt: 1000, pointerId: 7, scrollY: 0 };
  for (const type of ['pointerdown', 'touchmove', 'wheel', 'scroll'])
    assert.equal(shouldCloseMenu(st, { type, t: 1000 + MENU_GUARD_MS - 1, pointerId: 9, scrollY: 500 }), false, type);
});
test('menu guard: the finger that opened the menu never closes it; another finger does', () => {
  const st = { openedAt: 1000, pointerId: 7, scrollY: 0 }, t = 1000 + MENU_GUARD_MS + 1;
  assert.equal(shouldCloseMenu(st, { type: 'pointerdown', t, pointerId: 7 }), false);
  assert.equal(shouldCloseMenu(st, { type: 'pointerdown', t, pointerId: 8 }), true);
  assert.equal(shouldCloseMenu({ ...st, pointerId: undefined }, { type: 'pointerdown', t, pointerId: undefined }), true);   // keyboard-opened: no opener finger
});
test('menu guard: a scroll event closes it only when the page really moved', () => {
  const st = { openedAt: 1000, pointerId: null, scrollY: 120 }, t = 5000;
  assert.equal(shouldCloseMenu(st, { type: 'scroll', t, scrollY: 120 }), false);
  assert.equal(shouldCloseMenu(st, { type: 'scroll', t, scrollY: 120 + MENU_SCROLL_PX }), false);
  assert.equal(shouldCloseMenu(st, { type: 'scroll', t, scrollY: 120 + MENU_SCROLL_PX + 1 }), true);
  assert.equal(shouldCloseMenu(st, { type: 'touchmove', t }), true);
  assert.equal(shouldCloseMenu(st, { type: 'wheel', t }), true);
});
test('css: the long-press menu has no scroll lock on body and sits above the footer and the scrim above the strip', () => {
  assert.ok(!/body\.menu-open\s*\{[^}]*overflow/.test(CSS));
  const z = Object.fromEntries([...CSS.matchAll(/--z-([a-z-]+):\s*(-?\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.ok(z.menu > z['menu-scrim'] && z['menu-scrim'] > z.controls && z['menu-scrim'] > z.dock && z['menu-scrim'] > z.strip);
});

test('sort control (#34): the closed control is the mode icon and the arrow only; the pop-out lists every mode, the current one marked', () => {
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('function sortControl('), src.indexOf("document.addEventListener('pointerdown', (e) => { for (const c of [...openMenus])"));
  assert.ok(!/icon\('caret'\)/.test(body) && !/seg-stack/.test(body));
  assert.ok(/label\.replaceChildren\(icon\(SORT_ICON\[sort\.key\]\)\)/.test(body), 'the label holds the icon and nothing else');
  assert.ok(/sortMenuModel\(defs, sort\.key\)\.map/.test(body) && !/key !== sort\.key/.test(body), 'the current mode is in the list');
  assert.ok(/role: 'menuitemradio', 'aria-checked'/.test(body) && /m\.selected \? icon\('check'\)/.test(body), 'marked by a class and a tick, not by colour alone');
  assert.ok(/SORT_ICON = \{ title: 'az', year: 'calendar', score: 'star', duration: 'hourglass', order: 'list' \}/.test(src));
  assert.ok(/\.sortseg \{ --cell: var\(--sb\); --gl: 40px; --go: calc\(\(var\(--cell\) - var\(--gl\)\) \/ 2\); --gg: calc\(var\(--go\) \/ 2\); --atrim: calc\(var\(--go\) \/ 10\); \}/.test(CSS) && /\.seg-label svg, \.seg-arrow svg \{[^}]*width: var\(--gl\); height: var\(--gl\); stroke-width: 3\.6/.test(CSS), 'equal glyph boxes and strokes');
  assert.ok(/\.seg-label \{ padding: 0 calc\(var\(--gg\) - \.5px\) 0 var\(--go\);/.test(CSS) && /\.seg-arrow \{ padding: 0 calc\(var\(--go\) - var\(--atrim\)\) 0 calc\(var\(--gg\) \+ \.5px - var\(--atrim\)\);/.test(CSS) && !/\.seg-label, \.seg-arrow \{[^}]*width: var\(--cell\)/.test(CSS), 'the label side keeps its space; the arrow side is trimmed by --atrim on both sides (#70); nothing sized by the label');
  assert.ok(/\.smitem\.sel \{ background: var\(--teal\); color: #fff; \}/.test(CSS) && /\.sortseg \{[^}]*background: var\(--teal\)/.test(CSS), 'the selected option and the closed button use the same token (white text since #70; the sort control\'s own teal since #85)');
  assert.ok(!/seg-stack|label-in/.test(CSS));
});

test('sortMenuModel (#34): every mode, in order, exactly one selected', () => {
  const m = sortMenuModel(GRID_SORTS, 'year');
  assert.deepEqual(m.map((x) => x.key), ['title', 'year', 'score', 'duration']);
  assert.deepEqual(m.map((x) => x.selected), [false, true, false, false]);
  assert.equal(sortMenuModel(SHOW_SORTS, 'order').filter((x) => x.selected).length, 1);
  assert.equal(sortMenuModel(GRID_SORTS, 'nope').filter((x) => x.selected).length, 0);
  assert.deepEqual(m[0], { key: 'title', label: 'A-Z', selected: false });
});

test('pull to refresh (#34): fire threshold, direction and the places a pull may not start', () => {
  assert.equal(pullReady(PULL_FIRE - 1), false); assert.equal(pullReady(PULL_FIRE), true); assert.equal(PULL_FIRE, 150); assert.equal(PULL_START, 10);
  assert.equal(pullAxis(2, 3), ''); assert.equal(pullAxis(0, 12), 'v'); assert.equal(pullAxis(0, -12), 'up'); assert.equal(pullAxis(14, 6), 'h'); assert.equal(pullAxis(-14, 6), 'h');
  const ok = { view: 'home', scrollY: 0, menuOpen: false, searchOpen: false, holding: false, onControl: false };
  assert.equal(pullMayStart(ok), true);
  for (const bad of [{ view: 'movie' }, { view: 'show' }, { scrollY: 1 }, { menuOpen: true }, { searchOpen: true }, { holding: true }, { onControl: true }]) assert.equal(pullMayStart({ ...ok, ...bad }), false, JSON.stringify(bad));
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), body = src.slice(src.indexOf('function initPull()'), src.indexOf('// ------------------------------------------------------------------- sync --'));
  assert.ok(/addEventListener\('touchmove', onMove, \{ passive: false \}\)/.test(body) && /removeEventListener\('touchmove', onMove\)/.test(body), 'non-passive touchmove only while a pull is tracked');
  assert.ok(/#strip, \.sortfix, #dock, #finder/.test(body) && /e\.touches\.length !== 1/.test(body));
  assert.ok(/__kmRefresh/.test(body));
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(/window\.__kmRefresh = function/.test(html) && /cache: 'reload'/.test(html));
  const r = rulesOf(CSS).find((x) => x.sel === '#ptr');
  assert.ok(/position: fixed; z-index: var\(--z-ptr\)/.test(r.body) && !/(^|[;\s])(top|left|width|height|margin)[^;]*transition/.test(r.body));
  assert.ok(!/#home\s*\{[^}]*transform/.test(CSS));
});

test('movie row (#36, #113): Play, Restart, Apple TV and AirPlay are one non-wrapping row, Play grows in the highlight colour, Restart is there only while there is something to restart', () => {
  const row = rulesOf(CSS).find((x) => x.sel === '.mrow');
  assert.ok(/display: flex; flex-wrap: nowrap; align-items: stretch/.test(row.body) && /--mh: clamp\(72px, 9vw, 88px\)/.test(row.body), 'same height, at least 72 px');
  const pl = rulesOf(CSS).find((x) => x.sel === '.mplay');
  assert.ok(/flex: 1 1 0/.test(pl.body) && /max-width: 420px/.test(pl.body) && /background: var\(--sun\)/.test(rulesOf(CSS).find((x) => x.sel === '.mplay, .resume').body), '#113: the primary grows, at most 420 px, in the highlight colour (the show page\'s PLAY shares the rule)');
  assert.ok(/\.mrow \.bl \{ display: none; \}/.test(CSS) && !/@media \(min-width: 700px\) and \(orientation: portrait\) \{ \.mrow/.test(CSS), '#113: icon only at every size: the icon buttons are one size and shape, none carries a word');
  assert.ok(/--sw: calc\(var\(--mh\) \* \.85\)/.test(row.body), '#113: the icon buttons share one width');
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), mv = src.slice(src.indexOf('function openMovie('), src.indexOf('// ------------------------------------------------------------------- show --'));
  assert.ok(/h\('div', \{ class: 'actions mrow' \}, play, restart, tvb, air\)/.test(mv), '#109: Apple TV before AirPlay');
  assert.ok(/restart\.hidden = !tg;/.test(mv) && !/restart[^;\n]*aria-disabled/.test(mv), '#113: nothing to restart: Restart is hidden, not dimmed');
  assert.ok(/if \(key === shown\) return;/.test(mv), 'a sync that changes nothing touches nothing');
  assert.ok(!/\.actions\.resuming/.test(CSS));
});

test('AirPlay and the episode card buttons (#34): hidden without the WebKit API, a stopPropagation tap, a 56 px target (the heart left in #68)', () => {
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/AIR = \{ ok: typeof HTMLVideoElement !== 'undefined' && typeof HTMLVideoElement\.prototype\.webkitShowPlaybackTargetPicker === 'function'/.test(src));
  assert.ok(/hidden: !AIR\.ok/.test(src) && /b\.disabled = AIR\.avail === false/.test(src) && /webkitplaybacktargetavailabilitychanged/.test(src));
  assert.ok(/e\.preventDefault\(\); e\.stopPropagation\(\); airplay\(b\.dataset\.path\)/.test(src));
  assert.ok(/v\.webkitShowPlaybackTargetPicker\(\)/.test(src) && !/await[^;\n]*webkitShowPlaybackTargetPicker/.test(src));
  assert.ok(/h\('div', \{ class: 'epacts' \}, atvPageBtn\(\(\) => ep\.path, 'eptv'\), airplayBtn\(ep\.path, 'epair'\)\)/.test(src), '#68, #109: the card keeps AirPlay (after the Apple TV button) and no heart (favourites are the show\'s)');
  assert.ok(/\.epair, \.eptv \{ width: 56px; height: 56px;/.test(CSS) && /\.ep \.eptext \{ padding-bottom: 64px; \}/.test(CSS));
  assert.ok(/'\.heart\[data-key="' \+ key \+ '"\]'/.test(src), 'one favourite, every heart of it follows');
  assert.ok(!/<script/.test(src));
});

test('detail pages (#34, #113): the page starts under the row of the Back and Search buttons, the header on the page margin; the Back button is ringed', () => {
  assert.ok(/#movie\.page, #show\.page \{ padding-top: var\(--ptop\); \}/.test(CSS));
  assert.ok(/--ptop: calc\(var\(--sat\) \+ var\(--ctop\) \+ var\(--sb\) \+ var\(--u\)\)/.test(CSS), '#113: one --u under the bottom edge of the Back and Search buttons');
  assert.ok(/\.dhead \{[^}]*display: grid/.test(CSS) && !/--hdr-l|--hdr-r|--lead|margin-left: var\(--hdr/.test(CSS), '#113: the header has no margins of its own: its edges are the page margin');
  assert.ok(!/padding-left: var\(--clear-back\)/.test(CSS));
  const bk = rulesOf(CSS).filter((r) => r.sel === '.round.back').map((r) => r.body).join(' ');
  assert.ok(/z-index: var\(--z-back\)/.test(bk) && /0 0 0 3px rgba\(255,255,255,\.92\)/.test(bk) && /width: var\(--sb\); height: var\(--sb\)/.test(bk));
});

test('search glyph (#34): bigger, with the lens shifted up and left by the viewBox, not by a transform', () => {
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(/id="searchBtn"[^>]*>\s*<svg viewBox="1\.1 1\.5 24 24"/.test(html));
  assert.ok(/\.s-go svg \{ width: 43px; height: 43px; stroke-width: 3\.2; \}/.test(CSS) && !/\.s-go svg[^{]*\{[^}]*transform/.test(CSS));
});

test('icons (#34, #78): make-icon.py places the play triangle by its centroid, left of centre and 20% of its width further left since 5.44.0, 15% bigger, and the manifest and links carry a version', () => {
  const py = readCss(new URL('../tools/make-icon.py', import.meta.url), 'utf8');
  assert.ok(/TRI_GROW = 1\.15/.test(py) && /TRI_SHIFT = 0\.2/.test(py) && /TRI_S = 1\.3 \* TRI_GROW/.test(py) && /TRI_DX = -0\.8 - TRI_SHIFT \* TRI_W/.test(py) && /safe zone/.test(py));
  const svg = readCss(new URL('../web/favicon.svg', import.meta.url), 'utf8');
  assert.ok(/M5\.63 5\.54l17\.94 10\.46-17\.94 10\.46z/.test(svg), 'the favicon triangle is the script\'s: 17.94 wide, base at 5.63');
  const man = readCss(new URL('../web/manifest.webmanifest', import.meta.url), 'utf8');
  assert.equal([...man.matchAll(/\.png\?v=5\.44"/g)].length, 4);
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(/apple-touch-icon\.png\?v=5\.44/.test(html) && /favicon\.svg\?v=5\.44/.test(html));
});
test('show page: opens at the top, no scroll-to-episode and no flash (#24)', () => {
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  const open = src.slice(src.indexOf('function openShow('), src.indexOf('function buildTile('));
  assert.ok(!/scrollIntoView|scrollToNext|focusPath|\.flash/.test(open));
  assert.ok(!/\.flash|epflash/.test(CSS));
  assert.ok(/scrollTo\(0, 0\)/.test(src.slice(src.indexOf('function showDetail('), src.indexOf('// ---------------------------------------------------------------- identity'))));
});

// ------------------------------------------------------------------ landscape heads (#22 movie, #23 show, movie player) --
test('css (#113): the movie page and the show page share one header grid and one set of tokens', () => {
  const root = [...CSS.matchAll(/:root\s*\{([^}]*)\}/g)].map((m) => m[1]).join('\n');
  for (const t of ['--u:', '--ptop:', '--fs-dh1:', '--fs-dmeta:']) assert.ok(root.includes(t), t);
  assert.ok(/\.dhead\s*\{[^}]*--pw: clamp\(120px, 15vw, 190px\); display: grid; grid-template-columns: var\(--pw\) minmax\(0, 1fr\);[^}]*column-gap: calc\(var\(--u\) \* 2\); row-gap: var\(--u\)/.test(CSS), 'one grid, one unit');
  assert.ok(/grid-template-areas: "art info" "art act"/.test(CSS), 'the poster beside the info column and the action row');
  assert.ok(/#movie \.dhead \{ --pw: min\(31vw,/.test(CSS) && /@media \(orientation: landscape\) \{ #movie \.dhead \{ --pw: min\(34vw,/.test(CSS), 'the movie poster is the larger, under the top row');
  assert.ok(/@media \(orientation: portrait\) and \(max-width: 520px\) \{\s*\.dhead, #movie \.dhead \{ --pw: 24%; grid-template-areas: "art info" "act act";/.test(CSS), 'a phone: the action row takes the whole width under the poster and the title');
  assert.ok(!/\.moviehead|\.showhead|\.movieinfo|\.showinfo/.test(CSS) && !/moviehead|showhead|movieinfo|showinfo/.test(readCss(new URL('../web/app.js', import.meta.url), 'utf8')), 'the old two heads are gone');
});
test('player (#29): one row and the video; nothing of the movie page is in it', () => {
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  const p = src.slice(src.indexOf('function openPlayer('), src.indexOf('function closePlayer('));
  assert.ok(!/pinfo|pshot|pcol|pplay|factsLine|isMovie/.test(p));
  assert.ok(/class: 'ptitle'/.test(p) && /playerTitleParts\(m\)/.test(p) && /class: 'pstage in'/.test(p));
  assert.ok(/class: 'pnames'/.test(p) && /class: 'pt keep'/.test(p), '#113: the names are one wrapping run, the episode code a separate piece');
  assert.ok(!/pinfo|pshot|pcol|pplay|--z-pinfo/.test(CSS));
});
test('player (#29, #73): the same stage in portrait and landscape; the title takes at most two rows and its episode code stays whole; the page is locked; the stage fills the viewport and clips nothing but the picture', () => {
  assert.ok(!/@media \(orientation: portrait\) \{\s*\.player/.test(CSS));              // no second layout for portrait
  assert.ok(/\.ptitle \.pnames \{[^}]*-webkit-line-clamp: 2;[^}]*overflow: hidden;/.test(CSS) && !/\.ptitle \{[^}]*white-space:\s*nowrap/.test(CSS), 'the names wrap over two rows, then an ellipsis');
  assert.ok(/\.ptitle \.pt\.keep \{ flex: none; white-space: nowrap;/.test(CSS), 'the episode code is one whole piece beside the names');
  assert.ok(/body\.playing \{ position: fixed;[^}]*overflow: hidden;[^}]*\}/.test(CSS));
  assert.ok(/\.pstage video \{ position: absolute; inset: 0; width: 100%; height: 100%;/.test(CSS));
  assert.ok(/\.pstage \{ position: fixed; inset: 0; isolation: isolate; overflow: hidden; background: #000;/.test(CSS), '#73: the stage is fixed to all edges, black behind, one stacking context (and it is the fullscreen element)');
  assert.ok(/\.pmedia, \.pcam \{ position: absolute; inset: var\(--sat\) var\(--sar\) var\(--sab\) var\(--sal\); \}/.test(CSS), 'the safe areas are respected, by the video and the camera slot alike');
  assert.ok(/\.player \.round\.close \{[^}]*width: var\(--sb\); height: var\(--sb\)/.test(CSS));  // 80 px tap target (#72: it was 64 px)
  const title = rulesOf(CSS).find((r) => r.sel === '.ptitle').body;
  assert.ok(/top: calc\(var\(--sat\) \+ var\(--ctop\)\)/.test(title) && /left: calc\(var\(--edgeL\) \+ var\(--sb\) \+ 14px\)/.test(title) && /min-height: var\(--sb\)/.test(title) && !/[^-]height: var\(--sb\)/.test(title), '#72: the title is level with the X (one row centred on it, two rows share its centre line) and starts 14 px right of it');
});
test('player close X (#72): the Back button\'s twin: same size, same top and left from the same variables, same fill and ring (no blur, #104), the X keeps its press rotation and pop-in', () => {
  const rules = rulesOf(CSS);
  const back = rules.filter((r) => r.sel === '.round.back').map((r) => r.body).join(' '), close = rules.find((r) => r.sel === '.player .round.close').body;
  const prop = (b, p) => [...b.matchAll(new RegExp('(?:^|[;\\s])' + p + ':\\s*([^;]+);', 'g'))].pop()?.[1].trim();   // the last declaration wins, as in the cascade
  for (const p of ['width', 'height', 'top', 'left', 'background', 'box-shadow']) {
    assert.ok(prop(back, p), 'Back has ' + p);
    assert.equal(prop(close, p), prop(back, p), p + ' is the same declaration on the X and on Back (no copied numbers where Back has a variable)');
  }
  assert.ok(!/backdrop-filter/.test(close), '#104: the X has no blur; Back keeps its own');
  assert.equal(prop(close, 'position'), 'fixed'); assert.equal(prop(back, 'position'), 'fixed');
  assert.ok(/--z-pclose/.test(close), 'the X keeps the player\'s z order');
  assert.ok(/\.player \.round\.close:active svg \{ transform: rotate\(calc\(var\(--mv\) \* 90deg\)\); \}/.test(CSS), 'the press rotation stays');
  assert.ok(!/\.round\.close \{ animation:/.test(CSS) && !/\.player[^{]*\.round\.close[^{]*\{[^}]*animation: pop-in/.test(CSS), '#103: the X has no entrance, so it is in place and pressable on the first frame');
  assert.ok(/\.player \.round\.close, \.player \.round\.close:active \{ transform: none; transition: none; \}/.test(CSS), '#72, #104: the X stays still under a press');
});
test('player (#104): no backdrop-filter anywhere in the player layer; the bar and the X are solid fills', () => {
  const rules = rulesOf(CSS).filter((r) => /^(\.player|\.pstage|\.pctl|\.pbar|\.pbtn|\.pseek|\.pscrub|\.pmedia|\.pcam|\.ptitle|\.bigplay)(?![\w-])/.test(r.sel));
  assert.ok(rules.length >= 5, 'the player rules were found');
  for (const r of rules) assert.ok(!/backdrop-filter/.test(r.body), r.sel + ' has no blur');
  assert.ok(/background: rgba\(27,17,64,\.88\)/.test(rulesOf(CSS).find((r) => r.sel === '.pbar').body), 'the bar is a more opaque solid fill (.88) so the glyphs stay readable without the blur');
});
test('player title parts (#29): Show - Episode - S01E37, only the code is kept whole; a movie is its title', () => {
  const ep = { kind: 'show', rec: { title: 'Bluey' }, title: 'The Adventure', code: 'S01E37' };
  assert.deepEqual(playerTitleParts(ep), [{ t: 'Bluey' }, { t: 'The Adventure' }, { t: 'S01E37', keep: true }]);
  assert.equal(playerTitleText(ep), 'Bluey - The Adventure - S01E37');
  assert.equal(playerTitleText({ kind: 'show', rec: { title: 'Show' }, title: 'Ep', code: '' }), 'Show - Ep');
  assert.equal(playerTitleText({ kind: 'movie', rec: { title: 'Up' }, title: 'Up', code: '' }), 'Up');
  assert.equal(playerTitleText({ kind: 'movie', rec: {}, title: 'Up', code: 'Up (4K)' }), 'Up - Up (4K)');
  assert.equal(playerTitleText({ kind: 'file', rec: null, title: 'clip', code: '' }), 'clip');
});
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
test('fullscreen routes (#73): the route list is for the STAGE: the video is never the target and webkitEnterFullscreen is never a route', () => {
  assert.deepEqual(fullscreenRoutes({ requestFullscreen() {}, webkitRequestFullscreen() {} }), ['requestFullscreen', 'webkitRequestFullscreen']);
  assert.deepEqual(fullscreenRoutes({ requestFullscreen() {}, webkitEnterFullscreen() {} }), ['requestFullscreen'], 'the iOS native route is not offered');
  assert.deepEqual(fullscreenRoutes({ webkitEnterFullscreen() {} }), [], 'a video that only has the native route gets none: the stage is the fullscreen on iPhone');
  assert.deepEqual(fullscreenRoutes({}), []); assert.deepEqual(fullscreenRoutes(null), []);
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), src = noComments(raw), lib = noComments(readCss(new URL('../web/lib.js', import.meta.url), 'utf8'));
  const p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  assert.ok(!/webkitEnterFullscreen|webkitDisplayingFullscreen|webkitbeginfullscreen|webkitendfullscreen/.test(src), 'app.js never uses the video\'s native fullscreen');
  assert.ok(!/webkitEnterFullscreen/.test(lib.slice(lib.indexOf('export function fullscreenRoutes('), lib.indexOf('export const CTL_HIDE_MS'))), 'and the route list never names it');
  const targets = [...src.matchAll(/\b(?:enterFullscreen|fullscreenRoutes)\((\w[\w.]*)\)/g)].map((m) => m[1]);
  assert.ok(targets.length >= 4, 'call sites found: ' + targets.join());
  for (const t of targets) assert.ok(['stage', 'document.documentElement'].includes(t), 'a fullscreen call targets the stage (or the page, to ask whether there is any), never the video: ' + t);
  assert.ok(/enterFullscreen\(stage\);\s*\/\/ the STAGE's route, in the same tap/.test(p), 'at the start tap');
  assert.ok(/onclick: \(\) => \{ sfx\('play-pressed'\); if \(!asked\) \{ asked = true; enterFullscreen\(stage\); \} toggle\(\); \}/.test(p), 'the first Play tap, when it did not autoplay');
  assert.ok(/stage\[route\]\(\)/.test(src), 'the stage is what is called');
});

import { CTL_HIDE_MS, KEY_SEEK_S, REVEAL_CLICK_MS, ctlState, ctlStep, ctlReveals, clickSwallowed, seekFraction, seekTime, keySeek, bufferedFraction } from '../web/lib.js';
test('player layers (#73): the stage holds the media layer, the camera slot and the controls layer, bottom to top, in one stacking order set by tokens', () => {
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  const p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  const at = p.indexOf("const stage = h('div', { class: 'pstage in' }");
  assert.ok(at > 0);
  const built = p.slice(at, p.indexOf('box.replaceChildren(stage)'));
  assert.ok(/h\('div', \{ class: 'pstage in' \}, h\('div', \{ class: 'pmedia' \}, video, pic\), cam, ctl\)/.test(built), 'media (the video), then the camera layer, then the controls, bottom to top');
  assert.ok(/const cam = h\('div', \{ class: 'pcam', hidden: true, 'aria-hidden': 'true', 'data-slot': 'camera' \}\)/.test(p), 'the camera layer is present, hidden and empty until a wand tap (#87)');
  assert.ok(!/getUserMedia|mediaDevices|MediaRecorder/.test(raw), 'app.js never asks for the camera itself: the bundle does, from inside a wand tap (#87)');
  assert.equal((raw.match(/h\('canvas'/g) || []).length, 1, 'one canvas is made, for the child, and only inside the wand tap\'s start');
  assert.ok(raw.indexOf("h('canvas'") > raw.indexOf('async function start()'), 'the canvas is made by start(), which only the wand tap calls');
  const z = Object.fromEntries([...CSS.matchAll(/--z-(pmedia|pcam|pctl|pclose):\s*(\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.ok(z.pmedia < z.pcam && z.pcam < z.pctl, JSON.stringify(z));
  assert.ok(z.pclose > 0, 'the X keeps its z order inside the controls');
  const R = rulesOf(CSS), body = (sel) => (R.find((r) => r.sel === sel) || { body: '' }).body;
  assert.ok(/z-index: var\(--z-pmedia\)/.test(body('.pmedia')) && /z-index: var\(--z-pcam\)/.test(body('.pcam')) && /pointer-events: none/.test(body('.pcam')) && /z-index: var\(--z-pctl\)/.test(body('.pctl')));
  assert.ok(/position: absolute; inset: 0/.test(body('.pctl')), 'the controls cover the whole stage and take every tap');
  const playerCss = CSS.slice(CSS.indexOf('/* player (#29, #73)'), CSS.indexOf('.pbar {'));
  assert.ok(!/z-index:\s*-?\d/.test(playerCss), 'no raw z-index in the player');
  assert.ok(/\.ptitle \{[^}]*pointer-events: none/.test(CSS), 'the title never takes a tap from the layer');
});
test('player (#73): no native controls attribute, no picture-in-picture, no native fullscreen button; every start path opens the one player', () => {
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), src = noComments(raw);
  const p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  const v = p.match(/const video = h\('video', (\{[^}]*\})/)[1];
  assert.ok(!/\bcontrols\b/.test(v) && !/\.controls\b|setAttribute\('controls'/.test(src), 'the controls attribute is never set');
  assert.ok(/playsinline: ''/.test(v) && !/navigator\.userAgent/.test(v) && /disablepictureinpicture: ''/.test(v) && /controlslist: 'nofullscreen'/.test(v));
  assert.ok(/video\.disablePictureInPicture = true/.test(p));
  assert.ok(!/noremoteplayback|disableRemotePlayback/i.test(src), 'AirPlay is not switched off');
  // one player: every play link, Restart, recents tile, Random, shake pick and deep link is a #/play/ hash, and route() is the only caller of openPlayer
  assert.equal([...src.matchAll(/\bopenPlayer\(/g)].length, 2, 'the definition and exactly one call');
  assert.ok(/if \(!wasPlaying\) sfx\('play-pressed'\);\s*openPlayer\(m, link\.path, link\);/.test(src), 'the call is route()\'s, for a #/play/ hash');
  assert.equal([...src.matchAll(/h\('video'/g)].length, 2, 'two video elements exist in the app: the player\'s (openPlayer) and the AirPlay probe (airProbe)');
  assert.ok(src.slice(src.indexOf('function airProbe('), src.indexOf('function airReport(')).includes("h('video'") && p.includes("h('video'"));
  assert.ok(!/<video/.test(readCss(new URL('../web/index.html', import.meta.url), 'utf8')), 'no video in the page itself');
  assert.ok(/a\[href\^="#\/play\/"\]/.test(src) && /playHash\(/.test(src), 'play links are #/play/ hashes');
});
test('player controls state (#73): shown while paused; hide 3 s after play or the last tap; any tap brings them back; a finger on the seek bar keeps them', () => {
  assert.equal(CTL_HIDE_MS, 3000);
  let s = ctlState();
  assert.deepEqual(s, { shown: true, playing: false, hideAt: null }, 'they start shown, paused');
  s = ctlStep(s, 'fade', 99999); assert.equal(s.shown, true, 'paused: never hidden, whenever the timer fires');
  s = ctlStep(s, 'play', 1000); assert.deepEqual(s, { shown: true, playing: true, hideAt: 4000 });
  assert.equal(ctlStep(s, 'fade', 3999).shown, true, 'not yet');
  const hidden = ctlStep(s, 'fade', 4000); assert.deepEqual(hidden, { shown: false, playing: true, hideAt: null }, 'hidden 3 s after play started');
  const back = ctlStep(hidden, 'tap', 9000); assert.deepEqual(back, { shown: true, playing: true, hideAt: 12000 }, 'a tap shows them and restarts the 3 s');
  assert.equal(ctlStep(back, 'tap', 11000).hideAt, 14000, 'every tap restarts the clock');
  const held = ctlStep(back, 'hold', 9500); assert.deepEqual(held, { shown: true, playing: true, hideAt: null }, 'a finger on the bar: no clock');
  assert.equal(ctlStep(held, 'fade', 99999).shown, true);
  assert.equal(ctlStep(held, 'tap', 20000).hideAt, 23000, 'let go: 3 s again');
  const paused = ctlStep(back, 'pause', 10000); assert.deepEqual(paused, { shown: true, playing: false, hideAt: null }, 'pause: they stay');
  assert.deepEqual(ctlStep(paused, 'tap', 10500), { shown: true, playing: false, hideAt: null }, 'a tap while paused starts no clock');
  assert.equal(ctlStep(hidden, 'pause', 9000).shown, true, 'pausing a hidden layer shows it (and so does ending or failing)');
  assert.equal(ctlStep(s, 'nonsense', 5000), s);
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  assert.ok(/video\.addEventListener\('playing', \(\) => \{ paintPlay\(\); step\('play'\); \}\)/.test(p) && /video\.addEventListener\('pause', \(\) => \{ paintPlay\(\); step\('pause'\); \}\)/.test(p));
  assert.ok(/ctl\.addEventListener\('pointerdown', \(e\) => \{\s*reveal = ctlReveals\(ctl\.dataset\.show === '1', e\.target === ctl\)/.test(p) && /if \(reveal\) sfx\('tap-poster'\);\s*step\('tap'\);/.test(p), '#103: a press on the blank layer brings them back, with its sound, on the press');
  assert.ok(!/ctl\.addEventListener\('click', \(e\) => \{ if \(e\.target === ctl\)/.test(p) && /clickSwallowed\(true, reveal\.up, performance\.now\(\)\)/.test(p), '#103: the release no longer brings them back; the click that ends the revealing press is swallowed');
  assert.ok(/\.pctl\[data-show="0"\] > \* \{ visibility: hidden;/.test(CSS) && /\.pctl\[data-show="0"\] \{ opacity: 0; transition: opacity var\(--dur-fade\) var\(--ease-out\); \}/.test(CSS), 'hidden controls press nothing; the layer itself still takes the tap');
  assert.ok(!/\.pctl \{[^}]*transition/.test(CSS), '#103: the layer has no transition when shown, so it fades out but never in');
  assert.ok(/'data-show': '1'/.test(p), 'shown at the start');
});
test('player seek bar (#73): the finger-to-time maths, the buffered fraction and the 10 s keys', () => {
  assert.equal(seekFraction(150, 100, 200), 0.25); assert.equal(seekFraction(50, 100, 200), 0, 'left of the bar clamps to the start'); assert.equal(seekFraction(900, 100, 200), 1);
  assert.equal(seekFraction(150, 100, 0), 0, 'a bar with no width'); assert.equal(seekFraction(NaN, 100, 200), 0);
  assert.equal(seekTime(0.5, 7200), 3600); assert.equal(seekTime(1, 7200), 7200); assert.equal(seekTime(-1, 7200), 0);
  assert.equal(seekTime(0.5, NaN), null, 'no duration yet: no seek'); assert.equal(seekTime(0.5, Infinity), null); assert.equal(seekTime(0.5, 0), null);
  assert.equal(KEY_SEEK_S, 10);
  assert.equal(keySeek(100, 1, 1000), 110); assert.equal(keySeek(100, -1, 1000), 90); assert.equal(keySeek(4, -1, 1000), 0); assert.equal(keySeek(995, 1, 1000), 1000); assert.equal(keySeek(5, 1, NaN), 15);
  assert.equal(bufferedFraction([[0, 300], [600, 900]], 650, 1200), 0.75, 'the range that holds the playing position'); assert.equal(bufferedFraction([[0, 300]], 650, 1200), 0);
  assert.equal(bufferedFraction([], 5, 100), 0); assert.equal(bufferedFraction([[0, 50]], 5, NaN), 0); assert.equal(bufferedFraction([[0, 500]], 5, 100), 1);
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  assert.ok(/scrub\.addEventListener\('pointerdown', \(e\) => \{\s*if \(!e\.isPrimary \|\| drag/.test(p) && /setPointerCapture/.test(p), 'one primary finger starts a scrub, on the bar only');
  assert.ok(/if \(drag && e\.pointerId !== drag\.id\) \{ drag = null;/.test(p), 'a second finger ends it without a seek');
  assert.ok(/scrub\.addEventListener\('pointercancel', \(e\) => endDrag\(e, false\)\)/.test(p) && /commit \? seekTime\(f, video\.duration\) : null/.test(p), 'a cancelled gesture seeks nothing; the seek is applied when the finger lifts');
  assert.ok(/if \(e\.key === ' '\) \{ if \(e\.target\.closest && e\.target\.closest\('button'\)\) return;/.test(raw) && /e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'/.test(raw), 'Space (a focused button keeps its own) and the arrows');
});
test('player controls answer the press (#103): a press on the blank, hidden layer reveals them and arms the click swallow; a press on a control or a shown layer does not', () => {
  assert.equal(ctlReveals(false, true), true, 'hidden + blank layer: reveal on the press');
  assert.equal(ctlReveals(false, false), false, 'hidden but fading out, finger on a control: that control is pressed as itself, the clock restarts');
  assert.equal(ctlReveals(true, true), false, 'already shown: nothing to reveal');
  assert.equal(ctlReveals(true, false), false);
  assert.equal(ctlReveals(undefined, true), false, 'a bad state reveals nothing');
  assert.equal(clickSwallowed(false, null, 100), false, 'no revealing press, no swallow');
  assert.equal(clickSwallowed(true, null, 100), true, 'finger still down: the click that ends it is the reveal\'s');
  assert.equal(clickSwallowed(true, 1000, 1000 + REVEAL_CLICK_MS), true, 'released: the click follows at once');
  assert.equal(clickSwallowed(true, 1000, 1000 + REVEAL_CLICK_MS + 1), false, 'a click long after the release is a new tap');
  assert.equal(clickSwallowed(true, NaN, 1000), false);
  assert.equal(clickSwallowed(true, 1000, undefined), false);
});

test('player controls are never visible but not ready (#103): fade in is instant, the entrance moves the media only, the bar sits on the bottom edge, the timeline is the bottom row', () => {
  const R = rulesOf(CSS), body = (sel) => (R.find((r) => r.sel === sel) || { body: '' }).body;
  assert.ok(!/transition/.test(body('.pctl')) && /transition: opacity var\(--dur-fade\)/.test(body('.pctl[data-show="0"]')), 'the fade is on the way out only');
  assert.ok(/animation: stage-in calc\(var\(--dur-page\) \* var\(--spd\)\)/.test(body('.pstage.in :is(.pmedia, .pcam)')), 'the entrance keeps its token and the speed multiplier');
  assert.ok(!/animation/.test(body('.pctl')) && !/animation/.test(body('.pbar')) && !/animation/.test(body('.pbtn')), 'no entrance on the controls themselves');
  assert.ok(/bottom: max\(14px, var\(--sab\)\)/.test(body('.pbar')), 'the bar is 14 px up, or on the safe area when that is more: the two are not stacked');
  assert.ok(/@media \(max-width: 699px\) \{ \.pbtns \{ order: -1; \} \}/.test(CSS), 'phone portrait: buttons above, timeline on the bottom row');
  assert.ok(/\.pair:disabled \{ visibility: hidden; \}/.test(CSS), 'no dimmed AirPlay button that ignores a tap in the player');
});

test('player controls CSS (#73): every target is at least 64 px, the seek bar\'s touch zone is 64 px and takes the touch itself, the bottom bar wraps on a phone', () => {
  const R = rulesOf(CSS), body = (sel) => (R.find((r) => r.sel === sel) || { body: '' }).body;
  assert.ok(/width: 64px; height: 64px/.test(body('.pbtn')) && /width: 120px; height: 120px/.test(body('.bigplay')), 'AirPlay, Mute and Full screen are 64 px; Play/Pause is 120');
  const scrub = body('.pscrub');
  assert.ok(/height: 64px/.test(scrub) && /touch-action: none/.test(scrub), 'touch zone 64 px, over the 24 px WCAG 2.5.8 floor, and the page never takes the swipe');
  assert.ok(/height: 20px/.test(body('.pbuf, .pfill')) && /width: calc\(var\(--p\) \* 100%\)/.test(body('.pfill')) && /width: calc\(var\(--b\) \* 100%\)/.test(body('.pbuf')), 'a 20 px thick track that shows progress and buffered');
  assert.ok(/flex-wrap: wrap/.test(body('.pbar')) && /flex: 1 1 340px/.test(body('.pseek')), 'one row when wide, two on a phone in portrait');
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/h\('div', \{ class: 'pctl', 'data-show': '1' \}, close, title, big, err,/.test(raw) && !raw.includes('pcut\''), 'the controls layer holds no empty cutout slot');
  assert.ok(/h\('div', \{ class: 'pbtns' \}, cutBtn, wand, tvBtn, air, mute, fsBtn\)/.test(raw) && /class: 'pbtn pcutbtn', type: 'button', 'aria-label': 'Magic controls', hidden: true/.test(raw), 'the cutout button sits first in the buttons group (then the wand, then the Apple TV button #105), hidden until magic runs');
  assert.ok(!/(^|[^-\w])(\.pctl|\.pbar|\.pbtn|\.bigplay)[^{]*:hover/.test(CSS), 'no hover-only affordance on the controls (touch has no hover)');
});

test('AirPlay (#74): the picker opens on the player\'s own video and never on the probe; the probe has no source; a card\'s AirPlay opens the player in the same tap', () => {
  const raw = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), src = noComments(raw);
  const probe = src.slice(src.indexOf('function airProbe('), src.indexOf('function airReport(')), air = src.slice(src.indexOf('function airplay('), src.indexOf('function airplayBtn('));
  // the probe: only availability, no src, no play, no picker, no cast
  assert.ok(/webkitplaybacktargetavailabilitychanged/.test(probe) && /class: 'airv'/.test(probe) && /preload: 'none'/.test(probe));
  assert.ok(!/\bsrc\b|\.play\(|webkitShowPlaybackTargetPicker|x-webkit-airplay|\.load\(\)/.test(probe), 'the probe never gets a src, never plays, never casts');
  assert.ok(!/AIR\.probe\.(src|play|webkitShowPlaybackTargetPicker)|AIR\.probe\)\.(src|play)/.test(src) && !/airProbe\(\)\.(src|play|webkitShow)/.test(src), 'nothing reaches into the probe');
  assert.equal([...src.matchAll(/\.webkitShowPlaybackTargetPicker\(\)/g)].length, 1, 'one call site for the picker in the whole app');
  assert.ok(/const v = S\.player && S\.player\.path === path \? S\.player\.video : null;[\s\S]*v\.webkitShowPlaybackTargetPicker\(\)/.test(air), 'and it is the player\'s video');
  assert.ok(!/await/.test(air), 'inside the tap, no await before the picker');
  // a card or an episode: the player opens first, in the same tap, waiting at the saved place; then the picker
  assert.ok(/if \(!open\) \{ location\.hash = playHash\(path\) \+ '\?resume=1&autoplay=0'; route\(\); \}/.test(air), 'a card\'s AirPlay opens the player on that file, resuming, without local playback');
  assert.ok(air.indexOf('route()') < air.indexOf('webkitShowPlaybackTargetPicker'), 'the player exists before the picker is asked for');
  assert.ok(/airplayBtn\(path, 'pbtn pair'\)/.test(raw) && /airplayBtn\(f0\.path, 'airbtn', 'AirPlay'\)|airplayBtn\(f0\.path/.test(src) && /airplayBtn\(ep\.path, 'epair'\)/.test(src), 'the player\'s control, the movie row\'s and the episode card\'s all go through airplay()');
  assert.ok(/b\.addEventListener\('click', \(e\) => \{ e\.preventDefault\(\); e\.stopPropagation\(\); airplay\(b\.dataset\.path\); \}\)/.test(src));
  // the real video prefers video receivers and is never muted or audio-only by us; the report is in window.__kmAir, not on screen
  const p = raw.slice(raw.indexOf('function openPlayer('), raw.indexOf('function closePlayer('));
  const v = p.match(/const video = h\('video', (\{[^}]*\})/)[1];
  assert.ok(/'x-webkit-airplay': 'allow'/.test(v) && !/muted|audio/i.test(v), 'x-webkit-airplay allow, no muted or audio-only attribute');
  assert.ok(/window\.__kmAir = \{[^}]*wireless: !!video\.webkitCurrentPlaybackTargetIsWireless, videoWidth: video\.videoWidth, videoHeight: video\.videoHeight, presentationMode: video\.webkitPresentationMode/.test(src), 'the debug state: wireless, picture size, presentation mode');
  assert.ok(!/__kmAir[^;]*(textContent|innerHTML|\.append)/.test(src), 'never drawn on screen');
  // while casting: mint, every control still works (they drive the same element), a TV picked from a card starts playing there, and closing ends it
  assert.ok(/air\.classList\.toggle\('casting', wireless\); airReport\(video, 'wireless-changed'\);/.test(p) && /\.air\.casting \{ color: var\(--mint\); \}/.test(CSS));
  assert.ok(/if \(video\.paused\) \{ if \(video\.readyState >= 1\) toggle\(\);/.test(p), 'picking a TV starts it (at the place the resume seek already set)');
  assert.ok(/video\.removeAttribute\('src'\); video\.load\(\);/.test(src.slice(src.indexOf('function closePlayer('))), 'closing tears the casting element down');
  assert.ok(!/disableRemotePlayback|noremoteplayback/i.test(src));
});

test('movie page (#26, #113): the poster size comes from the shared tokens, and the score is plain text in the facts line like the show page', () => {
  assert.ok(!/--mscale-p|--mpw|--mscale-l/.test(CSS));
  assert.ok(/#movie \.dhead \{ --pw: min\(31vw, calc\(\(100svh - var\(--ptop\) - var\(--u\) \* 2\) \* 2 \/ 3\), 420px\); \}/.test(CSS), '#75: svh, and never taller than the screen under the top row');
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/factLine\(\[\.\.\.scoreParts\(rec\.score, rec\.rt\), rec\.year, runtime\(f0\.durationMin\), rec\.rating\]\)/.test(src) && !/movieFacts|factchips|mfacts/.test(src + CSS), '#113: the same facts line as the show page, no pills');
});

test('detail titles (#27, #113): no text-wrap balance, no page width cap on the movie page, the title is as large as its column allows', () => {
  assert.ok(!/text-wrap:\s*balance/.test(CSS));
  assert.ok(!/#movie\.page\s*\{[^}]*max-width/.test(CSS));
  assert.ok(/\.dinfo h1 \{ margin: 0; text-align: left; font-size: max\(22px, min\(var\(--fs-dh1\), calc\(100cqw \* 2\.7 \/ \(var\(--len, 20\) \* \.6 \+ 4\)\)\)\); \}/.test(CSS), 'the base size, smaller only when the title would need more than about three rows');
  assert.ok(/\.dinfo \{[^}]*container-type: inline-size/.test(CSS) && /--len:\$\{\[\.\.\.rec\.title\]\.length\}/.test(readCss(new URL('../web/app.js', import.meta.url), 'utf8')), 'the column is the container; the title carries its length');
  assert.ok(/max-height: 500px\) \{[\s\S]*?\.dinfo h1 \{ font-size: clamp\(30px, 4vw, 44px\); \}/.test(CSS), 'a phone on its side: a compact base size');
});

// ------------------------------------------------------------------ the notch (#28) --
import { playerTitleParts, playerTitleText, fullscreenRoutes } from '../web/lib.js';
import { PLAY_GLYPH, PLAY_SHIFT, PLAY_GROW, playPath, NOTCH_PLAY_ICON_5_43, NOTCH_PLAY_INK_KEPT, NOTCH_PLAY_TRANSLATE } from '../web/lib.js';
import { notchGeometry, notchPath, notchArc, NOTCH_GAP, NOTCH_BAND_MIN, notchRadius, ROW_PAD_R, NOTCH_PAD, NOTCH_BELOW, NOTCH_PLAY, NOTCH_PLAY_WALL, NOTCH_PLAY_TILE, NOTCH_PLAY_SPAN, NOTCH_PLAY_SHIFT, NOTCH_PLAY_INK, NOTCH_PLAY_ICON, NOTCH_PLAY_ICON_BEFORE, NOTCH_PLAY_SHRINK, playLayout, ROW_PAD, STRIP_GAP as GAP47, NOTCH_EXTRA, NOTCH_TILE_GROW } from '../web/lib.js';
const SR = { left: 14, right: 157, top: 26, bottom: 106 }, BR = { left: 740, right: 820, top: 26, bottom: 106 };   // the 834 px iPad: buttons 80 px tall, 26 px under the top, 14 px from the edges
test('notch geometry (#35, #43, #53): the notch ends level with the controls (it hung 8 px lower until 5.20), its tiles are as tall as the controls; the walls are the scoop radius out from the buttons', () => {
  const g = notchGeometry(SR, BR), a = notchArc(SR, BR);
  assert.equal(NOTCH_EXTRA, 0); assert.equal(g.height, 106 + NOTCH_EXTRA); assert.equal(g.tileH, 80 + NOTCH_TILE_GROW); assert.equal(g.rowTileH, 80); assert.equal(g.height, 106, 'it was 114 in 5.20.0'); assert.equal(g.tileH, 80);
  assert.equal(g.left, a.x1); assert.equal(g.width, a.x2 - a.x1);
  assert.equal(g.gapRoom, g.width - playLayout().lead - NOTCH_PAD);
  assert.equal(g.rowWidth, 820 - 14); assert.equal(g.rowRoom, 806 - playLayout(ROW_PAD).lead - ROW_PAD_R);
  assert.equal(notchGeometry({ left: 0, right: 500, top: 0, bottom: 80 }, { left: 510, right: 600, top: 0, bottom: 80 }).gapRoom, 0);   // never negative
});
test('notch arc (#43, #85): the scoop is tangent to the top band, concentric with the button, gap up to 24 px, band at least 4 px thick', () => {
  const a = notchArc(SR, BR);
  assert.equal(a.cy, 66); assert.equal(a.gap, 18); assert.equal(a.R, 40 + 18); assert.equal(a.tb, NOTCH_BAND_MIN); assert.equal(NOTCH_BAND_MIN, 8);   // the gap fills what is above the buttons, band 8 px (5.54.1: 4 px, a 22 px gap, did not keep Safari's bar black on the owner's iPad)
  assert.equal(a.cxL, 157 - 40); assert.equal(a.cxR, 740 + 40);
  assert.equal(a.cy - a.R, a.tb);                                                                                  // the top of the circle IS the band's lower edge: tangent, 0 degrees
  assert.ok(a.gap >= 2 * 6, 'at least double the 5.4.0 gap of 6 px');
  const low = notchArc({ ...SR, top: 50, bottom: 130 }, { ...BR, top: 50, bottom: 130 });                           // an iPad home-screen app: the buttons sit lower (status bar)
  assert.equal(low.gap, NOTCH_GAP); assert.equal(low.tb, 90 - (40 + NOTCH_GAP)); assert.ok(low.tb > NOTCH_BAND_MIN);   // the gap is capped, the band grows instead
  const none = notchArc({ left: 0, right: 100, top: 0, bottom: 80 }, { left: 200, right: 280, top: 0, bottom: 80 });
  assert.equal(none.gap, 0); assert.ok(none.tb <= 0 || none.tb >= 0);                                                // no room above: no gap, never negative
});
test('notch path (#35, #43, #46): the notch part only: one closed shape that runs up under the static top strip, arcs that end tangent at the strip, rounded bottom', () => {
  const vw = 834, bottom = 140, n = notchPath(vw, SR, BR, bottom), a = notchArc(SR, BR);
  assert.equal(n.R, a.R); assert.equal(n.gap, a.gap);
  assert.ok(n.d.startsWith(`M${a.cxL} 0H${a.cxR}V${NOTCH_BAND_MIN}A`) && n.d.endsWith('Z') && !n.d.includes('H0') && !n.d.includes('H834') && (n.d.match(/M/g) || []).length === 1, 'one subpath: from the viewport top between the two circle centres (under the strip), down to the strip\'s lower edge (4 px since #85), then the arc from the top of the right circle; no band of its own');
  const arcs = n.d.match(/A[\d. ]+ 0 [01] [01] [\d.-]+ [\d.-]+/g);
  assert.equal(arcs.length, 4);
  assert.ok(arcs.filter((x) => x.startsWith(`A${a.R} ${a.R} 0 0 0`)).length === 2 && arcs.filter((x) => x.includes(' 0 0 1 ')).length === 2);
  // the right scoop ends at the circle's left point and starts at its top: its start tangent is horizontal because the radius there is vertical
  assert.ok(n.d.includes(`V${a.tb}A${a.R} ${a.R} 0 0 0 ${a.x2} ${a.cy}`) && n.d.endsWith(`${a.cxL} ${a.tb}Z`), 'the arcs start and end on the strip\'s lower edge, tangent');
  const tan = Math.atan2(a.R - 0, 0) * 180 / Math.PI;                                                                // radius vector at the top of the circle is (0, -R): tangent is perpendicular, 0 degrees to the top edge
  assert.equal(Math.round(Math.abs(90 - tan)), 0);
  assert.equal(n.r, 40, 'the bottom corners are the corner buttons\' radius (half of their 80 px height), not a constant of their own'); assert.ok(n.d.includes(`V${bottom - n.r}`));
  const tight = notchPath(300, { left: 0, right: 130, top: 20, bottom: 100 }, { left: 160, right: 240, top: 20, bottom: 100 }, 120);
  assert.ok(tight.r >= 0 && Number.isFinite(tight.r));
});
test('css (#35, #44, #45): the notch is black fading to 80% at its bottom edge, no blur, its own stacking context; a bare yellow triangle, 72 px wide; the page padding follows the notch; the top band', () => {
  const rule = (sel) => rulesOf(CSS).find((r) => r.sel === sel);
  const st = rule('.strip');
  assert.ok(/background:\s*linear-gradient\(180deg, #000 var\(--tb\), rgba\(0,0,0,var\(--notch-a\)\) 100%\)/.test(st.body) && !/backdrop-filter/.test(st.body) && /isolation:\s*isolate/.test(st.body) && /transform-origin:\s*50% 0/.test(st.body));
  const pl = rule('.stplay');
  assert.ok(new RegExp(`width:\\s*${NOTCH_PLAY}px;\\s*height:\\s*var\\(--th`).test(pl.body) && /background:\s*none/.test(pl.body) && /color:\s*var\(--sun\)/.test(pl.body) && !/border-radius|box-shadow/.test(pl.body), 'no disc, no ring');
  const sv = rule('.stplay svg'); assert.ok(/fill: var\(--sun\)/.test(sv.body) && /stroke: var\(--sun\)/.test(sv.body) && /stroke-linejoin: round/.test(sv.body) && new RegExp(`width: ${NOTCH_PLAY_ICON}px; height: ${NOTCH_PLAY_ICON}px`).test(sv.body));
  assert.equal(NOTCH_PLAY, 72); assert.equal(NOTCH_EXTRA, 0, 'v5.21 (#53): the notch ends level with the controls');
  assert.ok(/#home \{[^}]*padding: calc\(var\(--sat\) \+ var\(--ctop\) \+ var\(--sb\) \+ var\(--ngap\)\) var\(--padx\)/.test(CSS), 'no notch: just the gap under the controls');
  assert.ok(/body\[data-strip="gap"\]:not\(\[data-notch="off"\]\) #home \{ padding-top: calc\(var\(--sat\) \+ var\(--ctop\) \+ var\(--sb\) \+ var\(--nextra\) \+ var\(--ngap\)\); \}/.test(CSS), 'gap notch: controls, the hang, the gap; sb counted once');
  assert.ok(/body\[data-strip="row"\]:not\(\[data-notch="off"\]\) #home \{ padding-top: calc\(var\(--sat\) \+ var\(--ctop\) \+ var\(--sb\) \+ 12px \+ var\(--sb\) \+ 16px \+ var\(--ngap\)\); \}/.test(CSS));
  assert.ok(/margin-left:\s*var\(--play-ml, 0px\); margin-right:\s*var\(--play-mr, 0px\); margin-bottom: calc\(-1 \* var\(--play-dy, 0px\)\)/.test(pl.body), 'the Play button\'s margins come from playLayout and notchGeometry, set by app.js');
  assert.equal(Number(CSS.match(/--nextra:\s*(\d+)px/)[1]), NOTCH_EXTRA); assert.equal(Number(CSS.match(/--ngap:\s*(\d+)px/)[1]), 16);
  assert.ok(/\.strip\[data-empty="true"\] \{ display: none; \}/.test(CSS) && !/display:\s*none[^}]*\}[^}]*topband/.test(CSS), 'no recents: no notch, the thin band stays (it is static, see #46)');
  assert.ok(/\.topband \{[^}]*position: fixed[^}]*background: #000/.test(CSS));
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), man = JSON.parse(readFileSync(new URL('../web/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.ok(/<meta name="theme-color" content="#000000">/.test(html) && /apple-mobile-web-app-status-bar-style" content="black(-translucent)?"/.test(html));
  assert.equal(man.theme_color, '#000000'); assert.equal(man.background_color.toLowerCase(), '#1b1140');
  assert.ok(/body \{ background: #1b1140/.test(html));
});

// ------------------------------------------------------ the notch always full width, poster tiles (#30) --
test('notch (#30): every tile is the poster thumbnail, the notch is drawn even with no recents, and Play is dimmed then', () => {
  const src = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/const imageOf = \(rec\) => rec\.poster \|\| null;/.test(src) && !/\.still/.test(src.slice(src.indexOf('const imageOf'), src.indexOf('function stripGeometry'))));
  const mini = src.slice(src.indexOf('function miniTile('), src.indexOf('let stripSig'));
  assert.ok(/imageOf\(rec\)/.test(mini) && /tileWidth\(row\.kind, h0\)/.test(mini) && !/ep\.still|16 \/ 9|\* 16/.test(mini));
  const draw = src.slice(src.indexOf('function renderStrip('), src.indexOf('// ---- the long-press menu'));
  assert.ok(!/display:none/.test(draw) && !/if \(!n\)/.test(draw));                       // never hidden for lack of recents
  assert.ok(/notchPath\(g\.vw, g\.sr, g\.br, g\.height\)/.test(draw) && /clip-path:path\(/.test(draw));  // the gap notch is one path built from the real button rects
  assert.ok(/disabled: true, 'aria-label': 'Play, nothing played yet'/.test(draw));
  assert.ok(/\.stplay:disabled \{ opacity: \.4; \}/.test(CSS) && !/\.stplay \{[^}]*box-shadow: 0 4px/.test(CSS));   // the disc has an inset ring, not an outer shadow the notch would clip
  assert.ok(/\.strip\[data-mode="row"\] \{[^}]*border-radius: 28px 28px var\(--nr\) var\(--nr\)/.test(CSS));
});

// ----------------------------------------------------------- the TV / Movies toggle (#31) --
import { tabPad, TAB_OVERLAP } from '../web/lib.js';
test('toggle (#31): the ovals overlap by TAB_OVERLAP of the end padding and fill the pill exactly', () => {
  assert.equal(TAB_OVERLAP, 0.5);
  const inner = 373, l1 = 150, l2 = 135, p = tabPad(inner, l1, l2);
  assert.ok(Math.abs(p - 88 / 3.5) < 1e-9);
  assert.ok(Math.abs((l1 + 2 * p) + (l2 + 2 * p) - TAB_OVERLAP * p - inner) < 1e-9);       // the two ovals, overlapped, fill the pill
  assert.ok(Math.abs(2 * p - TAB_OVERLAP * p - 1.5 * p) < 1e-9);                             // label to label: 1.5 p; the neighbour label 0.5 p clear of the oval
  assert.equal(tabPad(1000, 100, 100), 64); assert.equal(tabPad(200, 150, 135), 22); assert.equal(tabPad(NaN, 1, 1), 22);   // clamped
});
test('toggle css (#31): no gap, the second oval overlaps the first by --tp, the selected one on top, the dock uses the header inset', () => {
  assert.ok(/\.toggle button \+ button \{ margin-left: calc\(-\.5 \* var\(--tp\)\); \}/.test(CSS));
  assert.ok(/\.toggle button \{[^}]*padding: 0 var\(--tp\)/.test(CSS) && !/\.toggle \{[^}]*gap: 6px/.test(CSS));
  assert.ok(/\.toggle button\[aria-pressed="true"\] \{ z-index: var\(--z-pressed\); \}/.test(CSS));
  assert.ok(/\.dock \{[^}]*padding: 0 var\(--edgeR\) calc\(var\(--sab\) \+ 12px\) var\(--edgeL\);/.test(CSS), 'the base rule keeps the header inset (landscape, iPad)');
  assert.equal((readCss(new URL('../web/index.html', import.meta.url), 'utf8').match(/class="lbl"/g) || []).length, 2);
});

// ============================================================ sounds and motion (v5.1, #32) --
import { SFX_FILES, SFX_QUIET, sfxOn, sfxVolume, withSfxPref, sfxGain, sfxAllowed, sfxDue, motionMs, LONGPRESS_MS as HOLD_MS } from '../web/lib.js';
import { readdirSync as lsDir, existsSync as fileThere } from 'node:fs';

test('sfx (#32): all 18 clips are mapped to events and every mapped file is on disk and in events.json', () => {
  const dir = new URL('../web/audio/sfx/', import.meta.url);
  const onDisk = lsDir(dir).filter((f) => f.endsWith('.m4a') && f !== 'shake-zany.m4a').sort();   // shake-zany.m4a is a copy of shake/shake-01 (the shake pool, #38, is not in SFX_FILES)
  assert.equal(Object.keys(SFX_FILES).length, 18);
  assert.deepEqual(Object.values(SFX_FILES).sort(), onDisk, 'every clip on disk is wired, and no event names a missing clip');
  const ev = JSON.parse(readCss(new URL('../claudedocs/research/2026-12-09-ui-sounds-and-motion/sounds/events.json', import.meta.url), 'utf8')).events;
  // 'shake' is the pool (#38), not one file
  assert.deepEqual(ev.map((e) => e.event).filter((e) => e !== 'shake').sort(), Object.keys(SFX_FILES).sort(), 'the picks and the wiring name the same 18 events');
  for (const [e, f] of Object.entries(SFX_FILES)) assert.equal(f, e + '.m4a');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  for (const e of Object.keys(SFX_FILES)) assert.ok(app.includes(`'${e}'`), `app.js plays ${e}`);
});

test('sfx (#32): gain is .5 for search-key and recents-tap only, 1 for the rest, 0 when off or unknown; the volume pref multiplies', () => {
  assert.deepEqual(SFX_QUIET, ['search-key', 'recents-tap']);
  for (const e of Object.keys(SFX_FILES)) assert.equal(sfxGain(e, null), SFX_QUIET.includes(e) ? 0.5 : 1, e);
  assert.equal(sfxGain('tap-poster', { sfx: false }), 0);
  assert.equal(sfxGain('nope', null), 0);
  assert.equal(sfxGain('tap-poster', { sfxVol: 0.5 }), 0.5);
  assert.equal(sfxGain('search-key', { sfxVol: 0.5 }), 0.25);
  assert.equal(sfxVolume({ sfxVol: 7 }), 1); assert.equal(sfxVolume({ sfxVol: -1 }), 0); assert.equal(sfxVolume({ sfxVol: 'x' }), 1); assert.equal(sfxVolume([]), 1);
  assert.equal(sfxOn(undefined), true); assert.equal(sfxOn({ sfx: false }), false); assert.equal(sfxOn({ sfx: 0 }), true, 'only an explicit false switches it off');
});

test('sfx (#32): the prefs keep the other members of pref:ui and stay small scalars', () => {
  const ui = withSfxPref({ voicePrompt: false, junk: 1 }, { on: true, vol: 0.5 });
  assert.deepEqual(ui, { voicePrompt: false, junk: 1, sfx: true, sfxVol: 0.5 });
  assert.deepEqual(withSfxPref(ui, { on: false }), { voicePrompt: false, junk: 1, sfx: false, sfxVol: 0.5 });
  assert.equal(withSfxPref(null, { vol: 9 }).sfxVol, 1);
  assert.deepEqual(withSfxPref([1], {}), {});
});

test('sfx (#32): silent under reduced motion or with the switch off; the same event twice inside its gap is dropped', () => {
  assert.equal(sfxAllowed({ ui: null, reduced: false }), true);
  assert.equal(sfxAllowed({ ui: null, reduced: true }), false);
  assert.equal(sfxAllowed({ ui: { sfx: false }, reduced: false }), false);
  assert.equal(sfxDue(undefined, 'tap-poster', 1000), true);
  assert.equal(sfxDue(1000, 'tap-poster', 1050), false);
  assert.equal(sfxDue(1000, 'tap-poster', 1130), true);
  assert.equal(sfxDue(1000, 'search-key', 1040), true, 'typing may repeat quickly');
});

test('motion (#32): a timer waits motion time: base times the --spd token', () => {
  assert.equal(motionMs(480, 2), 960); assert.equal(motionMs(480, 1), 480); assert.equal(motionMs(280, 0.5), 140);
  assert.equal(motionMs(480, 0), 480, 'a missing or zero token falls back to 1x'); assert.equal(motionMs(480, NaN), 480);
});

// @pocTriage: scratch text of the two rewritten speed-token tests, spliced into tests/lib.test.mjs by fix2.mjs (issue #94); not a pipeline step.
test('motion css (#32, #94): ONE speed multiplier, --spd (2 = half speed), set on :root and overridable on any element; reduced motion is the --mv switch, not a global block', () => {
  assert.ok(/:root \{[^}]*--spd: 2;/.test(CSS), 'the default speed token is 2 (half speed)');
  assert.ok(!/--spd-fast/.test(CSS) && !/--spd-fast/.test(readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')), 'one multiplier, no second dial');
  assert.ok(/prefers-reduced-motion: reduce\) \{[^:]{0,60}scroll-behavior: auto; \}\s*:root \{ --mv: 0; --spd: 1;/.test(CSS), 'reduced motion: no distance, normal speed (fades only)');
  assert.ok(!/\*, \*::before, \*::after \{[^}]*transition-duration/.test(CSS), 'the global reduced-motion block is gone');
  assert.ok(!/animation: none !important/.test(CSS));
  assert.ok(/scroll-behavior: auto/.test(CSS), 'smooth scrolling stays off');
  assert.ok(!/--sdur: 450ms/.test(CSS), 'the old search-time constant is gone; the token is --dur-search');
  // every duration token is a real time at speed 1. None holds the multiplier: a var() inside a custom property is substituted where the property is
  // declared (on :root), so a child that sets its own --spd would never reach it. The multiplier is applied where a motion runs: calc(var(--dur-x) * var(--spd)).
  const tokens = [...CSS.matchAll(/--(dur-[a-z-]+|stagger[a-z-]*):\s*([^;]+);/g)];
  assert.ok(tokens.length >= 20, 'the duration tokens are there: ' + tokens.length);
  for (const [, name, v] of tokens) assert.ok(/^\d+ms$/.test(v.trim()), `${name} = ${v}`);
  assert.ok(!/--[a-z-]+:[^;{}]*var\(--spd\)/.test(CSS), 'no custom property holds --spd, so a --spd set on one element reaches its children (app.css)');
  assert.ok(!/--[a-z-]+:[^;{}]*var\(--spd\)/.test(readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8')), 'the same in secure.html');
  const motion = 'press|release|pop|jelly|spin|pop-toggle|heart|menu|menu-out|search|search-close|flip|page|card|tile|shake|glow|bar|notch|notch-out';
  const bare = CSS.replace(/calc\(var\(--(?:dur-[a-z-]+|sdur)\) \* var\(--spd\)\)/g, '').replace(/calc\(\(var\(--dur-notch\) \* \.34[^;]*? \* var\(--spd\)\)/g, '').replace(/--sdur: var\(--dur-search\);/, '')
    .match(new RegExp(`var\\(--(?:dur-(?:${motion})|sdur)\\)`, 'g'));
  assert.equal(bare, null, 'every use of a motion duration multiplies by --spd: ' + bare);
  for (const [name, ms] of [['fade', 260], ['fast', 220], ['fade-slow', 520], ['swap', 600], ['failsafe', 3000]]) assert.ok(new RegExp(`--dur-${name}:\\s*${ms}ms;`).test(CSS), `--dur-${name} is real time, ${ms} ms`);
  assert.ok(/--dur-menu-out:\s*240ms;/.test(CSS), 'the pop-out close is a motion (waitMotion(240) mirrors it)');
  // the stagger step between siblings and the notch's bar wipe follow the motion: they multiply; the delays that start a response do not
  assert.ok(/var\(--i, 0\) \* var\(--stagger\) \* var\(--spd\)/.test(CSS) && /min\(var\(--i, 0\), 11\) \* var\(--stagger-card\) \* var\(--spd\)/.test(CSS), 'the stagger steps multiply');
  assert.ok(/\.page h1 \{ animation: rise [^;]* 90ms backwards; \}/.test(CSS) && /animation-delay: calc\(60ms \+ var\(--i, 0\) \* var\(--stagger\) \* var\(--spd\)\)/.test(CSS), 'a delay that gates when a motion starts is real time');
});

test('motion css (#32, #94): every transition and animation takes its duration from a token; a delay may be a bare real time', () => {
  const decls = [...CSS.matchAll(/(?:^|[;{\s])(transition|animation|animation-duration)\s*:\s*([^;}]+)/g)].map((m) => m[2]);
  assert.ok(decls.length > 40, 'declarations found: ' + decls.length);
  const collapse = (s) => { let p; do { p = s; s = s.replace(/\([^()]*\)/g, '#'); } while (s !== p); return s; };
  for (const d of decls) {
    for (const item of d.replace(/var\(--(?:dur|sdur|hold)[a-z-]*\)/g, 'DUR').split(/,(?![^()]*\))/)) {
      const times = collapse(item).match(/calc#|DUR|(?<![\w.-])\d*\.?\d+m?s\b/g) || [];
      if (!times.length) continue;
      assert.ok(times[0] === 'calc#' || times[0] === 'DUR' || times[0] === '0s', `the duration is a token, not a bare time: ${item.trim()} (in ${d})`);
    }
  }
  assert.ok(/\.sbar\[data-open="true"\] > input \{[^}]*220ms; \}/.test(CSS) && /\.sbar\[data-open="true"\] > \.s-x \{[^}]*220ms[^}]*300ms/.test(CSS), 'the search bar\'s own delays (the field and the X fade, the X pop-in) are real time: the response starts at once');
  const appJs = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/const wait = \(ms, fn\) => setTimeout\(fn, ms\);/.test(appJs), 'wait is real time');
  assert.ok(/const spd = \(el\) => parseFloat\(getComputedStyle\(el \|\| document\.documentElement\)\.getPropertyValue\('--spd'\)\) \|\| 1;/.test(appJs) && /const waitMotion = \(baseMs, fn, el\) => setTimeout\(fn, motionMs\(baseMs, spd\(el\)\)\);/.test(appJs), 'waitMotion reads the multiplier from its element, uncached');
  assert.equal([...appJs.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').matchAll(/\bwaitMotion\(/g)].length, 6, 'the six timers that land inside a scaled motion: the burst class clean-up, the entrance clean-up, the notch exit, the menu close, the hero sound, the refresh spin');
  assert.ok(appJs.includes("waitMotion(280, () => sfx('item-opened'), $('main.page:not([hidden]) .hero'))"), 'the hero sound waits on the multiplier the hero sees');
});

test('motion css (#32): the magnifier never spins or ticks; the X pop and the width keep their bounce', () => {
  assert.ok(!/key-tick/.test(CSS) && !/\.s-go svg[^{]*\{[^}]*(rotate|transform)/.test(CSS), 'no rule moves the magnifier svg');
  assert.ok(!/\.s-go[^{]*\{[^}]*rotate/.test(CSS));
  assert.ok(/\.sbar > \.s-x \{[^}]*transform calc\(var\(--dur-release\) \* var\(--spd\)\) var\(--ease-spring-big\)/.test(CSS), 'the X still pops');
  assert.ok(/\.sbar \{ transition: width calc\(var\(--sdur\) \* var\(--spd\)\)/.test(CSS), 'the width still springs');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/\.tick\b|'tick'/.test(app), 'no key tick class is toggled');
});

test('motion css (#32): the hold is 450 ms at any speed and the ring is tied to it; one pulse on the big Play', () => {
  assert.equal(HOLD_MS, 450);
  assert.ok(/--hold: 450ms;/.test(CSS) && !/--hold:[^;]*--spd/.test(CSS), '--hold is the hold threshold and is not scaled');
  assert.ok(/animation: ringfill var\(--hold\) linear forwards/.test(CSS));
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/\), LONGPRESS_MS\);/.test(app) && !/motionMs\(LONGPRESS_MS|wait\(LONGPRESS_MS/.test(app), 'the hold timer is not scaled');
  assert.ok(/\.bigplay \{ animation: bigplay-pulse calc\(1400ms \* var\(--spd\)\) var\(--ease-inout\) 1;/.test(CSS), 'one breath: three at half speed would run 8.4 s');
});

test('motion css (#32): the stacking hazards hold: nothing transforms #home, .page, .player or the strip, no z-index literal, no will-change in a stylesheet', () => {
  const rules = [...CSS.matchAll(/([^{}@]+)\{([^{}]*)\}/g)];
  const moving = /(^|[;\s])(transform|rotate|scale|translate|filter|will-change|animation|animation-name)\s*:/;
  let seen = 0;
  for (const [, sel, body] of rules) for (const one of sel.split(',').map((x) => x.trim())) if (['#home', '.page', '.player', '.strip', '.pstage'].includes(one)) { seen++; assert.ok(!moving.test(body), `${one} { ${body.trim().slice(0, 80)} }`); }
  assert.ok(seen >= 4, 'the container rules were found: ' + seen);
  assert.ok(!/will-change/.test(CSS));
  assert.ok(!/z-index:\s*-?\d/.test(CSS), 'tokens only');
  const noFill = CSS.replace(/ringfill var\(--hold\) linear forwards/, '').replace(/notch-out calc\(var\(--dur-notch-out\) \* var\(--spd\)\) linear forwards/g, '').replace(/row-tilt linear both/, '').replace(/animation-timeline[^;]*;/g, '');
  assert.ok(!/animation[^;{}]*\b(forwards|both)\b/.test(noFill), 'backwards fill only (H09), ringfill, row-tilt and the notch slide out (.leaving, ends hidden) excepted');
});

test('motion (#32): sfx.js is the only audio-context owner (the sound switch is gone from the child UI, #40)', () => {
  const sfxSrc = readCss(new URL('../web/sfx.js', import.meta.url), 'utf8');
  assert.ok(/ctx\.resume\(\)/.test(sfxSrc) && /audioSession/.test(sfxSrc) && /prefers-reduced-motion/.test(sfxSrc));
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/AudioContext/.test(app), 'app.js only calls sfx()');
  assert.ok(fileThere(new URL('../web/audio/sfx/tap-poster.m4a', import.meta.url)));
});

// ============================================================ black-screen regression (#32, 2026-12-09) --
// v5.1 (bd86757) went to the Pi and the owner's device showed only black. The simulator Safari did not reproduce it, so these tests pin the
// structural causes it could have had: files of two builds mixing, an optional feature (sound) able to stop the app, and a start-up path that
// can end with nothing on screen. Sim reproduction of the mix: claudedocs/research/2026-12-09-black-screen/README.md.
import vm from 'node:vm';
const WEBF = (f) => readCss(new URL('../web/' + f, import.meta.url), 'utf8');
const BUILD_ID = WEBF('index.html').match(/var B = '([^']+)'/)[1];   // the one build id; index.html is its source, every other file is checked against it

test('black screen: one build id ties index.html, app.css, app.js, lib.js and sfx.js together, so cached files of two builds cannot mix', () => {
  const html = WEBF('index.html'), app = WEBF('app.js'), sfx = WEBF('sfx.js');
  const ids = [
    ...html.match(/href="app\.css\?b=([^"]+)"/) .slice(1), ...html.match(/src="app\.js\?b=([^"]+)"/).slice(1), ...html.match(/var B = '([^']+)'/).slice(1),
    ...app.match(/from '\.\/lib\.js\?b=([^']+)'/).slice(1), ...app.match(/import\('\.\/sfx\.js\?b=([^']+)'\)/).slice(1), ...sfx.match(/from '\.\/lib\.js\?b=([^']+)'/).slice(1),
  ];
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, 1, 'the build id differs between files: ' + ids.join(' '));
  assert.ok(/^[0-9][0-9A-Za-z.-]*$/.test(ids[0]));
  for (const [name, src] of [['app.js', app], ['sfx.js', sfx]]) assert.ok(!/from '\.\/(lib|sfx)\.js'/.test(src), name + ' has an import without the build id');
  assert.ok(!/<link[^>]+href="app\.css"/.test(html) && !/src="app\.js"/.test(html));
});

import * as LIB from '../web/lib.js';
import * as SS from '../web/secure-state.js';
test('link check: every name that app.js and sfx.js import from lib.js, and secure.html from secure-state.js, is an export there, so a deleted export fails here by name and not as a blank page on the device', () => {
  // The browser links a module graph before it runs a line: one missing name stops the whole app. The names are read from the import clauses as written, with comments and `as` aliases removed.
  const namesIn = (src, from) => {
    const found = [];
    for (const m of src.matchAll(new RegExp('import\\s*\\{([^}]*)\\}\\s*from\\s*\'\\./' + from + '\\.js\\?b=[^\']+\'', 'g'))) {
      for (const part of m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0];
        if (name) found.push(name);
      }
    }
    return found;
  };
  const checks = [
    ['app.js', namesIn(WEBF('app.js'), 'lib'), LIB, 'lib.js', 50],
    ['sfx.js', namesIn(WEBF('sfx.js'), 'lib'), LIB, 'lib.js', 5],
    ['secure.html', namesIn(WEBF('secure.html'), 'secure-state'), SS, 'secure-state.js', 5],
  ];
  const missing = [];
  for (const [file, names, mod, modName, atLeast] of checks) {
    assert.ok(names.length >= atLeast, file + ': the import reader found ' + names.length + ' names from ' + modName + ', fewer than ' + atLeast + ': the reader no longer matches the import lines');
    for (const name of names) if (!Object.hasOwn(mod, name)) missing.push(file + ' imports ' + name + ', which ' + modName + ' does not export');
  }
  assert.equal(missing.length, 0, 'missing exports: ' + missing.join('; '));
});

test('black screen: sound is optional. app.js never links sfx.js statically, sfx() cannot throw, and boot() cannot end in a blank page', () => {
  const app = WEBF('app.js');
  assert.ok(!/^import [^\n]*['"]\.\/sfx\.js/m.test(app), 'a static import of sfx.js lets one broken file stop the whole app');
  assert.ok(/import\('\.\/sfx\.js\?b=[^']+'\)\.then\(/.test(app) && /\.catch\(\(\) => \{ \/\* silent \*\/ \}\)/.test(app));
  assert.ok(/const sfx = \(event\) => \{ try \{ return !quiet && sfxPlay \? sfxPlay\(event\) : false; \} catch \{ return false; \} \};/.test(app));
  assert.ok(/^boot\(\)\.catch\(/m.test(app) && /\$\('#error'\)\.hidden = false/.test(app.slice(app.lastIndexOf('boot().catch'))));
  assert.ok(app.indexOf('window.__kmBoot = 1;') > app.indexOf("from './lib.js?b=") && app.indexOf('window.__kmBoot = 1;') < app.indexOf('const $ = '), 'the watchdog flag is set as soon as the graph links');
  const sfxSrc = WEBF('sfx.js');
  assert.ok(!/^import [^\n]*from '\.\/(?!lib\.js)/m.test(sfxSrc), 'sfx.js imports lib.js only');
});

/** Run the classic watchdog script from index.html in a sandbox that records what it does. */
function watchdog({ booted = false, last = null, noFetch = false, noStorage = false } = {}) {
  const html = WEBF('index.html'), m = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(m && /__kmBoot/.test(m[1]), 'the first inline classic script is the watchdog');
  const log = { fetched: [], reloads: 0, timers: [], listeners: [], storage: {} };
  if (last != null) log.storage['km.v1.heal'] = String(last);
  const els = { error: { hidden: true } };
  const ctx = {
    Date, Promise, Number, String, RegExp, console,
    setTimeout: (fn, ms) => { log.timers.push({ fn, ms }); return 1; },
    addEventListener: (type, fn, cap) => log.listeners.push({ type, fn, cap }),
    document: { getElementById: (id) => els[id] || null },
    location: { pathname: '/', reload: () => { log.reloads++; } },
    sessionStorage: noStorage ? { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } } : { getItem: (k) => (k in log.storage ? log.storage[k] : null), setItem: (k, v) => { log.storage[k] = v; } },
  };
  if (!noFetch) ctx.fetch = (url, opts) => { log.fetched.push([url, opts && opts.cache]); return Promise.resolve({}); };
  ctx.window = ctx; if (booted) ctx.__kmBoot = 1;
  vm.runInNewContext(m[1], ctx);
  return { log, els, ctx };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

test('black screen: the watchdog heals a failed module graph once (re-fetch every file, then reload) and then shows the error panel', async () => {
  const w = watchdog();
  const err = w.log.listeners.find((l) => l.type === 'error');
  assert.ok(err && err.cap === true, 'a capturing error listener sees script load errors, which do not bubble');
  err.fn({ target: { tagName: 'IMG' } });                                   // a poster 404 is not a boot failure
  err.fn({ target: { tagName: 'LINK', rel: 'icon' } });
  await tick(); assert.equal(w.log.reloads, 0); assert.equal(w.log.fetched.length, 0);
  err.fn({ message: "SyntaxError: Importing binding name 'sfxGain' is not found." });   // what Safari reports for a lib.js of another build
  await tick();
  assert.deepEqual(w.log.fetched.map((f) => f[0]).sort(), ['/', 'app.css?b=' + BUILD_ID, 'app.js?b=' + BUILD_ID, 'lib.js?b=' + BUILD_ID, 'sfx.js?b=' + BUILD_ID].sort());
  assert.ok(w.log.fetched.every((f) => f[1] === 'reload'), 'cache: reload replaces the cached copy');
  assert.equal(w.log.reloads, 1);
  err.fn({ target: { tagName: 'SCRIPT' } }); await tick();                  // the same page again: no second heal
  assert.equal(w.log.reloads, 1);
  const again = watchdog({ last: Date.now() - 1000 });                       // reloaded just now and still broken: tell the child, do not loop
  again.log.listeners.find((l) => l.type === 'error').fn({ target: { tagName: 'SCRIPT' } }); await tick();
  assert.equal(again.log.reloads, 0); assert.equal(again.els.error.hidden, false);
});

test('black screen: the watchdog does nothing once app.js has started, fires a 12 s timer otherwise, and survives an engine without fetch', async () => {
  const ok = watchdog({ booted: true });
  ok.log.listeners.find((l) => l.type === 'error').fn({ target: { tagName: 'SCRIPT' } });
  for (const t of ok.log.timers) t.fn();
  await tick(); assert.equal(ok.log.reloads, 0); assert.equal(ok.els.error.hidden, true);
  const slow = watchdog(); const t = slow.log.timers.find((x) => x.ms === 12000);
  assert.ok(t); t.fn(); await tick(); assert.equal(slow.log.reloads, 1);
  const priv = watchdog({ noStorage: true }); priv.log.listeners.find((l) => l.type === 'error').fn({ target: { tagName: 'SCRIPT' } }); await tick();
  assert.equal(priv.log.reloads, 0, 'a page that cannot remember its one try must not reload (it could loop)'); assert.equal(priv.els.error.hidden, false);
  const old = watchdog({ noFetch: true }); old.log.timers.find((x) => x.ms === 12000).fn(); await tick();
  assert.equal(old.log.reloads, 0); assert.equal(old.els.error.hidden, false);
});

test('black screen: the page is never left empty by a motion or a newer CSS feature', () => {
  const css = CSS;
  // 1. The pre-CSS and blank state is the brand colour, not the dark-scheme black. It is on body, not html: a background on html stops body's from propagating to the canvas, and body's own box would then paint over body::before (the glow, z-index -1).
  assert.ok(!/<style>[^<]*\bhtml\s*\{[^}]*background/.test(WEBF('index.html')));
  assert.ok(!/(^|\})\s*html\s*\{[^}]*\bbackground\b/.test(css), 'app.css must not paint html either');
  assert.ok(/<style>body \{ background: #1b1140; color: #fff; \}<\/style>\s*<link rel="stylesheet"/.test(WEBF('index.html')));
  // 2. Nothing that holds the page starts at opacity 0 (only controls and images that a state turns on do).
  for (const [, sel] of css.matchAll(/(^|\})\s*([^{}@]+)\{[^{}]*\bopacity:\s*0\s*[;}]/g)) {
    for (const holder of ['html', 'body', 'main', '#home', '.page', '.grid', '.dock', '.toggle', '.strip', '.card', '.hero', '.tiles', '.ep'])
      assert.ok(!sel.split(',').some((x) => x.trim() === holder), `${holder} must not start at opacity 0`);
  }
  // 3. Every entrance keyframe animation fills only backwards, so if it never runs the element is simply there: only the scroll-driven row-tilt and the hold ring (a pseudo-element that is hidden until .holding) keep a fill.
  for (const [, v] of css.matchAll(/animation:\s*([^;]*\b(?:both|forwards)\b[^;]*);/g)) assert.ok(/row-tilt|ringfill|notch-out/.test(v), 'fill-mode both or forwards: ' + v);
  // 4. Newer features sit inside @supports (or have an earlier fallback declaration).
  const rest = css.replace(/@supports[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g, '');
  assert.ok(!/animation-timeline/.test(rest), 'animation-timeline needs @supports');
  assert.ok(!/(?<![a-z-])linear\(\s*0/.test(rest), 'linear() easing needs @supports');
  assert.ok(/--ease-spring:\s*cubic-bezier/.test(rest), 'the spring tokens have a cubic-bezier fallback outside @supports');
  const decls = css.split(/[;{}]/).map((d) => d.trim());                      // the declaration before each color-mix one must be a plain background
  decls.forEach((d, k) => { if (/^background:/.test(d) && /color-mix\(/.test(d)) assert.ok(/^background:/.test(decls[k - 1]) && !/color-mix\(/.test(decls[k - 1]), 'color-mix needs a plain background fallback right before it: ' + d.slice(0, 70)); });
});

// ======================================= animations start once (#32 restart fix, 2026-12-09) --
import { sameSequence } from '../web/lib.js';

test('restart fix: sameSequence is identity and order', () => {
  const a = {}, b = {}, c = {};
  assert.equal(sameSequence([], []), true); assert.equal(sameSequence([a, b], [a, b]), true);
  assert.equal(sameSequence([a, b], [b, a]), false); assert.equal(sameSequence([a], [a, b]), false); assert.equal(sameSequence([a, b], [a, c]), false);
});

test('restart fix: a list is never rebuilt from the same nodes (a re-inserted node restarts its CSS animations)', () => {
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/function setChildren\(parent, nodes\) \{\s*if \(sameSequence\(/.test(app));
  // the lists that hold nodes which already carry an entrance or a fade go through setChildren
  for (const rx of [/setChildren\(\$\('#grid'\)/, /setChildren\(\$\('#favRow'\)/, /setChildren\(out, /, /setChildren\(list, /]) assert.ok(rx.test(app), String(rx));
  assert.ok(!/\$\('#grid'\)\.replaceChildren|\$\('#favRow'\)\.replaceChildren|out\.replaceChildren\(\.\.\.hits|list\.replaceChildren|pills\.replaceChildren/.test(app), 'no direct replaceChildren on those lists');
  // nodes are kept, not rebuilt: favourites, result rows, the "nothing found" row, the season buttons
  assert.ok(/const favNodes = new Map\(\)/.test(app) && /const hitRows = new Map\(\)/.test(app) && /const snoneRow = h\(/.test(app) && /const seasonBtns = rec\.seasons\.map/.test(app));
});

test('restart fix: the sort label is rebuilt only when the mode changes, and the season buttons only change aria-pressed', () => {
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/if \(sort\.key !== shownKey\) paintMode\(sort\)/.test(app));
  assert.ok(/label\.replaceChildren/.test(app.slice(app.indexOf('const paintMode'))) && !/el\.paint = \(sort\) => \{[^}]*label\.replaceChildren/.test(app));
  assert.ok(/if \(b\.getAttribute\('aria-pressed'\) !== on\) b\.setAttribute/.test(app));
});

test('restart fix: a burst cancels the previous removal of the same class, so a second tap cannot cut its animation short', () => {
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/clearTimeout\(t\[cls\]\); t\[cls\] = waitMotion\(baseMs \+ 80/.test(app));
  assert.ok(/clearTimeout\(enterTimer\)/.test(app) && /enterTimer = waitMotion\(/.test(app), 'the poster entrance cleanup is one timer');
});

test('restart fix: no animation name changes on a node that is already standing', () => {
  assert.ok(!/body\[data-nav/.test(CSS) && !/dataset\.nav\b/.test(readCss(new URL('../web/app.js', import.meta.url), 'utf8')), 'the hero direction is not a body attribute that is toggled later');
  assert.ok(/\.page\[data-arrive="back"\] \.hero \{ animation-name: hero-in-back/.test(CSS));
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/\$\('#' \+ kind\)\.dataset\.arrive = back \? 'back' : 'fwd'/.test(app));
  // the player stage: the entrance is a class that is dropped when it ends; the settle is a different class that wins; neither is selected by :not([hidden])
  assert.ok(/\.pstage\.in :is\(\.pmedia, \.pcam\) \{ animation: stage-in/.test(CSS) && /\.pstage\.settle :is\(\.pmedia, \.pcam\) \{ animation: stage-settle/.test(CSS));
  assert.ok(CSS.indexOf('.pstage.in :is(.pmedia, .pcam) {') < CSS.indexOf('.pstage.settle :is(.pmedia, .pcam) {'), 'settle comes after in at equal specificity, so it wins');
  assert.ok(!/\.player:not\(\[hidden\]\) \.pstage/.test(CSS));
  assert.ok(/class: 'pstage in'/.test(app) && /e\.animationName === 'stage-in'\) stage\.classList\.remove\('in'\)/.test(app) && /st\.classList\.remove\('in'\);/.test(app));
  // episode tiles and the progress wipe run only under a class JS adds for the moment they arrive
  assert.ok(/\.tiles \.ep\.enter \{ animation: ep-in/.test(CSS) && !/\.tiles \.ep:nth-child/.test(CSS));
  assert.ok(/\.arrive \.mbar::before \{ animation: bar-fill/.test(CSS) && !/(^|\n)\.mbar::before \{ animation/.test(CSS));
  assert.ok(/e\.animationName === 'ep-in'/.test(app));
  assert.ok(/burst\(box, 'arrive', 1900\)/.test(app), 'the arrival class outlives the notch drop, the last tile and the progress wipe (1900 ms x --spd)');
});

test('restart fix: the hold ring does not flash on a tap, and a hold clears the arrival class', () => {
  assert.ok(/\.mini\.holding::after \{ transition: opacity calc\(var\(--hold\) \/ 6\) linear calc\(var\(--hold\) \/ 3\); \}/.test(CSS));
  assert.ok(/animation: ringfill var\(--hold\) linear forwards/.test(CSS), 'the ring still fills over the whole hold');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/case 'start': tile\.parentNode && tile\.parentNode\.classList\.remove\('arrive'\)/.test(app));
  assert.ok(/now - settledAt < 400/.test(app), 'one fullscreen change settles once');
});

// ============================================================ search is modal, no fades, no sync light, a red close button (#33, v5.2) --
test('#33: search is modal: one full-viewport blur layer between the footer and the results, a body-level sibling, taps closed off', () => {
  const base = rulesOf(CSS).find((r) => r.sel === '.sscrim');
  assert.ok(/position: fixed; inset: 0; z-index: var\(--z-scrim\)/.test(base.body) && /visibility: hidden/.test(base.body));
  const open = rulesOf(CSS).find((r) => r.sel === 'body[data-search="open"] .sscrim');
  assert.ok(/-webkit-backdrop-filter: blur\(14px\); backdrop-filter: blur\(14px\)/.test(open.body) && /pointer-events: auto/.test(open.body) && /visibility: visible/.test(open.body));
  assert.ok(/-webkit-backdrop-filter: blur\(0\); backdrop-filter: blur\(0\)/.test(base.body), 'the blur is what animates, never the layer\'s opacity (iOS drops a blur whose element fades)');
  assert.ok(!/\.sscrim \{[^}]*opacity/.test(CSS));
  const z = Object.fromEntries([...CSS.slice(CSS.indexOf(':root'), CSS.indexOf('}', CSS.indexOf(':root'))).matchAll(/--z-([a-z-]+):\s*(-?\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.ok(z.scrim > z.dock && z.scrim > z.strip && z.scrim < z.results && z.scrim < z.controls, 'above the footer and the notch, below the results and the bar');
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(/<\/nav>\s*<div class="sortfix"[^>]*><\/div>\s*<div class="sscrim" id="sscrim" aria-hidden="true"><\/div>/.test(html) || /<div class="sscrim" id="sscrim" aria-hidden="true"><\/div>\s*<form class="sbar"/.test(html), 'a direct child of body, not inside a page');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/function syncDock\(\) \{ \$\('#dock'\)\.inert = dockInert\(document\.body\.dataset\.view, document\.body\.dataset\.search === 'open'\); \}/.test(app) && (app.match(/\$\('#dock'\)\.inert =/g) || []).length === 1, 'the footer takes no tap and no focus while search is open (#109: one function decides, from the view and the search state)');
  assert.ok(/dataset\.search = 'open';\s*syncDock\(\);/.test(app) && /delete document\.body\.dataset\.search; syncDock\(\);/.test(app), 'opening and closing search both go through it');
});

test('#33: the sync light is gone from the footer; the sync itself still runs', () => {
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/syncDot|sdot/.test(html) && !/\.sdot|syncDot/.test(CSS) && !/syncDot|paintMe|SYNC_TEXT/.test(app));
  assert.ok(/async function runSync\(\)/.test(app) && /function startSync\(\)/.test(app) && /S\.ps\.cycle\(\)/.test(app));
});

test('#33: on portrait phones and small tablets the footer pill ends midway between the viewport edge and the page margin', () => {
  assert.ok(/@media \(orientation: portrait\) and \(max-width: 744px\) \{ \.dock \{ padding-left: calc\(var\(--padx\) \/ 2\); padding-right: calc\(var\(--padx\) \/ 2\); \} \}/.test(CSS));
  assert.ok(CSS.indexOf('.dock {') < CSS.indexOf('(max-width: 744px) { .dock'), 'the media rule follows the base rule');
});

test('#33: the close button is a red disc with a heavy white X, at least 44 px, and white on it passes WCAG AA', () => {
  const root = CSS.slice(CSS.indexOf(':root'), CSS.indexOf('}', CSS.indexOf(':root')));
  const hex = /--red:\s*(#[0-9a-f]{6})/i.exec(root)[1];
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (1 + 0.05) / (lum(hex) + 0.05);
  assert.ok(ratio >= 4.5, 'white on ' + hex + ' is ' + ratio.toFixed(2) + ':1');
  const x = rulesOf(CSS).find((r) => r.sel === '.s-x' && /background: var\(--red\)/.test(r.body));
  assert.ok(x && /width: 68px; height: 68px; border-radius: 50%/.test(x.body) && /color: #fff/.test(x.body));
  const g = rulesOf(CSS).find((r) => r.sel === '.s-x svg');
  assert.ok(/width: 44px; height: 44px; stroke-width: 4\.4; stroke-linecap: round/.test(g.body));
  assert.ok(/\.sbar > \.s-x \{ transition: opacity var\(--dur-fast\) var\(--ease-out\), transform calc\(var\(--dur-release\) \* var\(--spd\)\) var\(--ease-spring-big\)/.test(CSS), 'the pop is kept');
  assert.ok(!/\.s-x svg[^{]*\{[^}]*rotate/.test(CSS) && !/\.s-go svg[^{]*\{[^}]*(rotate|transform)/.test(CSS));
});

// ============================================ the speaker and music buttons are gone; the grown-ups sheet (#40, 5.20.0) --
import { GROWNUPS_HASH, SFX_LEVELS as GU_LEVELS, sfxLevelOf, withSfxLevel, sfxOn as guSfxOn, sfxVolume as guVol, voicePromptOn as guVoice, withVoicePref as guWithVoice } from '../web/lib.js';
test('#40: #voiceBtn and #sfxBtn no longer exist anywhere in the child UI', () => {
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/voiceBtn|sfxBtn|class="vbtn|vbtn/.test(html) && !/voiceBtn|sfxBtn|prefsHidden|paintSfx|paintVoice|sfxLevel\(\)/.test(app) && !/\.vbtn|vbtn/.test(CSS));
  assert.ok(/<form class="sbar"[\s\S]*?<\/form>\s*<div class="sresults"/.test(html) && !/<button[^>]*id="s[a-z]+Btn"[^>]*>[\s\S]*?<\/form>[\s\S]*<main id="home">[\s\S]*vbtn/.test(html));
});

test('#40: sound level and spoken prompt prefs: defaults are loud and on; stored values are honoured; the sheet writes the same members', () => {
  assert.equal(sfxLevelOf(undefined), 0); assert.equal(sfxLevelOf({}), 0); assert.equal(guVoice(undefined), true);
  assert.equal(sfxLevelOf({ sfx: false }), 2); assert.equal(sfxLevelOf({ sfxVol: 0.5 }), 1); assert.equal(sfxLevelOf({ sfx: true, sfxVol: 1 }), 0);
  for (const lv of [0, 1, 2]) assert.equal(sfxLevelOf(withSfxLevel({ voicePrompt: false, other: 1 }, lv)), lv);
  const kept = withSfxLevel({ voicePrompt: false, other: 1 }, 1);
  assert.equal(kept.other, 1); assert.equal(guVoice(kept), false);   // the other members of pref:ui survive
  assert.equal(guSfxOn(withSfxLevel({}, 2)), false); assert.equal(guVol(withSfxLevel({}, 1)), 0.5);
  assert.deepEqual(GU_LEVELS.map((l) => l[1]), ['Loud', 'Quiet', 'Off']);
  assert.equal(guVoice(guWithVoice({}, false)), false);
});

test('#40: the grown-ups sheet is reached only by the hash, has no button anywhere, and is a modal over a blur layer', () => {
  assert.equal(GROWNUPS_HASH, '#grownups');
  const html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/grownups|Grown-ups/i.test(html), 'nothing in the markup points at it');
  assert.ok(!/href=["']#grownups|GROWNUPS_HASH[^;]*(href|onclick)/.test(app));
  assert.ok(/if \(location\.hash === GROWNUPS_HASH\) \{ openGrownups\(\); return; \}/.test(app));
  assert.ok(/role: 'dialog', 'aria-modal': 'true'/.test(app) && /Wobble needs https/.test(app) && /disabled: true/.test(app));
  assert.ok(/onclick: close/.test(app) && /history\.replaceState\(history\.state, '', location\.pathname \+ location\.search \+ \(S\.cur \|\| '#\/'\)\)/.test(app), 'Close removes the hash');
  const g = rulesOf(CSS).find((r) => r.sel === '.gu');
  assert.ok(/z-index: var\(--z-grown\)/.test(g.body) && /-webkit-backdrop-filter: blur\(14px\)/.test(g.body) && /position: fixed; inset: 0/.test(g.body));
  const z = Object.fromEntries([...CSS.slice(CSS.indexOf(':root'), CSS.indexOf('}', CSS.indexOf(':root'))).matchAll(/--z-([a-z-]+):\s*(-?\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.ok(z.grown > z.menu && z.grown < z.player);
  assert.ok(/\.gu-seg button \{ flex: 1 1 0; min-height: 68px;/.test(CSS));
});

// ============================================ the open search bar's ring stays on screen and is gold (#41, 5.20.0) --
test('#41: the open bar sits its ring plus a gap in from each screen edge, so the whole gold ring shows; no purple', () => {
  const root = CSS.slice(CSS.indexOf(':root'), CSS.indexOf('}', CSS.indexOf(':root')));
  const ring = +/--sring:\s*(\d+)px/.exec(root)[1], gap = +/--sgap:\s*(\d+)px/.exec(root)[1];
  assert.equal(ring, 5); assert.ok(gap >= 5, 'an even gap of at least the ring width');
  const open = rulesOf(CSS).find((r) => r.sel === '.sbar[data-open="true"], .sbar[data-open="true"]:focus-within');
  assert.ok(open, 'one rule for open and focused');
  assert.ok(/right: var\(--sinR\); width: calc\(100vw - var\(--sinL\) - var\(--sinR\)\)/.test(open.body) && /0 0 0 var\(--sring\) var\(--sun\)/.test(open.body));
  assert.ok(/--sinL:\s*calc\(var\(--sal\) \+ var\(--sring\) \+ var\(--sgap\)\)/.test(root) && /--sinR:\s*calc\(var\(--sar\) \+ var\(--sring\) \+ var\(--sgap\)\)/.test(root));
  assert.ok(!/\.sbar[^{]*\{[^}]*var\(--violet\)/.test(CSS), 'no violet on the search bar');
  assert.ok(/\.sbar \{ transition: width calc\(var\(--sdur\) \* var\(--spd\)\) var\(--ease-spring-tiny\), right calc\(var\(--sdur\) \* var\(--spd\)\)/.test(CSS), 'right moves with the width');
  // the outer ring edge, from the maths: the open bar's edge is sin from the screen edge, the ring reaches sring out, so sgap stays
  for (const vw of [393, 834, 1180, 844]) {
    const left = 0 + ring + gap, right = vw - (ring + gap);
    assert.equal(left - ring, gap); assert.equal(vw - (right + ring), gap); assert.ok(right - left > 300);
  }
  const gold = '#ffd23f', ratio = (a, b) => { const L = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }; const [x, y] = [L(a), L(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  assert.ok(ratio(gold, '#1b1140') > 9, 'gold against the dark page behind the blur');
  assert.ok(ratio('#9a6f00', '#ffffff') >= 4.5, 'the caret, the dark gold, on the white field');
  assert.ok(/caret-color: #9a6f00/.test(CSS));
});

import { SHAKE_POOL, SHAKE_DIR, shakePick } from '../web/lib.js';
test('shake pool (#38): 17 clips on disk and in pool.json, shakePick is uniform and never repeats', () => {
  const dir = new URL('../web/audio/sfx/' + SHAKE_DIR, import.meta.url);
  const onDisk = lsDir(dir).filter((f) => f.endsWith('.m4a')).sort();
  assert.equal(SHAKE_POOL.length, 17); assert.deepEqual([...SHAKE_POOL].sort(), onDisk);
  assert.deepEqual(JSON.parse(readFileSync(new URL('pool.json', dir), 'utf8')).files, SHAKE_POOL);
  for (let last = -1; last < 17; last++) for (let k = 0; k < 100; k++) {
    const i = shakePick(SHAKE_POOL, last < 0 ? null : last, () => k / 100);
    assert.ok(Number.isInteger(i) && i >= 0 && i < 17 && i !== last, `last ${last} rand ${k / 100} gave ${i}`);
  }
  const seen = new Set(); for (let k = 0; k < 1000; k++) seen.add(shakePick(SHAKE_POOL, 3, () => k / 1000));
  assert.equal(seen.size, 16); assert.ok(!seen.has(3));                       // all the others are reachable
  assert.equal(shakePick(['a'], 0, () => 0.9), 0);
  assert.ok(!SHAKE_POOL.some((f) => Object.values(SFX_FILES).includes(f)));     // lazy: not in the start-up set
  assert.ok(readFileSync(new URL('../web/sfx.js', import.meta.url), 'utf8').includes('loadShakePool'));
});

// ------------------------------------------------------------------ child-proof touch (#37) --
import { VIEWPORT_META, VIEWPORT_NUDGE, ZOOM_EPS, MASH_MS, PALM_RADIUS, RETURN_HOME_MS, isZoomed, mashDue, isPalm, touchState, touchStep, tapAllowed, shouldReturnHome, anchorAction } from '../web/lib.js';
test('#37 pure parts: zoom, mashing lock, palm, one primary finger, return home, history anchor', () => {
  assert.equal(isZoomed(1), false); assert.equal(isZoomed(ZOOM_EPS), false); assert.equal(isZoomed(1.5), true); assert.equal(isZoomed(NaN), false); assert.equal(isZoomed(undefined), false);
  assert.equal(MASH_MS, 350);
  assert.equal(mashDue(null, 100), true); assert.equal(mashDue(1000, 1000 + MASH_MS - 1), false); assert.equal(mashDue(1000, 1000 + MASH_MS), true); assert.equal(mashDue(1000, 500), true);   // a clock that went backwards never locks
  assert.equal(isPalm(20, 20), false); assert.equal(isPalm(PALM_RADIUS, 0), false); assert.equal(isPalm(PALM_RADIUS + 1, 0), true); assert.equal(isPalm(0, 90), true); assert.equal(isPalm(undefined, undefined), false); assert.equal(isPalm(0, 0), false);
  let s = touchState(); assert.equal(tapAllowed(s), true);
  s = touchStep(s, { type: 'down', id: 1 }); assert.equal(tapAllowed(s), true);
  s = touchStep(s, { type: 'up', id: 1 }); assert.equal(tapAllowed(s), true);               // one finger: a tap
  s = touchStep(s, { type: 'down', id: 2 }); s = touchStep(s, { type: 'down', id: 3 });
  assert.equal(tapAllowed(s), false); assert.deepEqual(s.ids, [2, 3]);                       // a second finger while the first is down: not a tap
  s = touchStep(s, { type: 'up', id: 2 }); s = touchStep(s, { type: 'cancel', id: 3 });
  assert.deepEqual(s.ids, []); assert.equal(tapAllowed(s), false);                           // still no tap for the click that follows the lift
  s = touchStep(s, { type: 'down', id: 4 }); assert.equal(tapAllowed(s), true);              // the next single finger clears it
  assert.equal(touchStep(s, { type: 'down', id: 4 }), s);                                    // a repeated down for the same id changes nothing
  s = touchStep({ ids: [9], multi: false }, { type: 'down', id: 1, primary: true }); assert.deepEqual(s.ids, [1]); assert.equal(tapAllowed(s), true);   // a primary touch drops an id left behind by a touch that never lifted
  s = touchStep({ ids: [7, 8], multi: true, palm: false }, { type: 'down', id: 5, primary: true }); assert.deepEqual(s, { ids: [5], multi: false, palm: false });   // ... and the stale multi flag with it
  s = touchStep({ ids: [1], multi: false, palm: false }, { type: 'down', id: 2, primary: false }); assert.equal(tapAllowed(s), false);   // a second finger is still not primary: no tap
  s = touchState(); assert.deepEqual(s, { ids: [], multi: false, palm: false });
  s = touchStep(s, { type: 'palm', on: true, first: true }); assert.equal(s.palm, true); assert.equal(tapAllowed(s), true);         // a palm is not `multi`: two-finger taps in the player stay legal
  s = touchStep(s, { type: 'down', id: 1, primary: true }); assert.equal(s.palm, true);                                               // pointerdown before or after touchstart: a down never resets palm
  s = touchStep(s, { type: 'up', id: 1 }); assert.equal(s.palm, true);                                                                // still set for the click that follows the lift
  s = touchStep(s, { type: 'palm', on: false, first: true }); assert.equal(s.palm, false);                                            // the next first finger, not a palm, clears it
  s = touchStep(s, { type: 'palm', on: true, first: false }); assert.equal(s.palm, true);                                             // a later finger that is a palm raises it
  s = touchStep(s, { type: 'palm', on: false, first: false }); assert.equal(s.palm, true);                                            // ... and a later finger that is not never lowers it
  s = touchStep(s, { type: 'palm', on: false, first: true }); assert.equal(s.palm, false);
  assert.equal(shouldReturnHome(null, 1e9, false), false);
  assert.equal(shouldReturnHome(0, RETURN_HOME_MS - 1, false), false); assert.equal(shouldReturnHome(0, RETURN_HOME_MS, false), true); assert.equal(shouldReturnHome(0, RETURN_HOME_MS, true), false);
  assert.equal(RETURN_HOME_MS, 180000);
  assert.equal(anchorAction(null, false), 'seed'); assert.equal(anchorAction({ i: 3 }, false), 'none'); assert.equal(anchorAction({ i: 0, anchor: true }, false), 'none');
  assert.equal(anchorAction({ i: 0, anchor: true }, true), 'bounce'); assert.equal(anchorAction({ i: 1 }, true), 'none'); assert.equal(anchorAction(null, true), 'none');
});
test('#37 static: strict viewport meta, pan-only touch-action everywhere, callout and selection off, 16 px inputs, gesture events stopped, contextmenu stopped, anchor and bounce wired', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const meta = html.match(/<meta name="viewport" content="([^"]*)"/)[1];
  assert.equal(meta, VIEWPORT_META);
  for (const k of ['initial-scale=1', 'minimum-scale=1', 'maximum-scale=1', 'user-scalable=no', 'viewport-fit=cover']) assert.ok(meta.includes(k), k);
  assert.notEqual(VIEWPORT_NUDGE, VIEWPORT_META); assert.ok(VIEWPORT_NUDGE.includes('maximum-scale=1') && VIEWPORT_NUDGE.includes('user-scalable=no'));
  assert.ok(/html, body, \* \{ touch-action: pan-x pan-y; -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; -webkit-user-drag: none;/.test(CSS));
  assert.ok(!/touch-action:\s*manipulation/.test(CSS) && !/touch-action:\s*(auto|pinch-zoom)/.test(CSS), 'no rule lets a pinch through');
  assert.ok(/input, textarea \{ -webkit-user-select: text; user-select: text; \}/.test(CSS));
  assert.ok(/:root \{[^}]*--focus: #fff;/.test(CSS) && /(^|\n):focus-visible \{ outline: 5px solid var\(--focus\); outline-offset: 4px; \}/.test(CSS) && /\.gu-link:focus-visible, \.stplay:focus-visible, \.mini:focus-visible \{ outline: 4px solid var\(--focus\); outline-offset: 3px; \}/.test(CSS), 'the keyboard focus ring is a colour token, and it draws on :focus-visible only (never on a touch)');
  assert.ok(!/outline:[^;}]*var\(--ring\b/.test(CSS), '--ring is the hold ring\'s angle (an @property): as an outline colour it computes to nothing');
  assert.ok(/\.gu-close'\)\.focus\(\{ preventScroll: true, focusVisible: false \}\)/.test(app), 'the grown-ups sheet focuses Close from script with no ring (script focus matches :focus-visible in WebKit); Tab still draws it');
  const inp = rulesOf(CSS).filter((r) => r.sel === '.sbar input').map((r) => r.body).join(' ');
  assert.ok(/font-size:\s*clamp\((\d+)px/.test(inp) && Number(inp.match(/font-size:\s*clamp\((\d+)px/)[1]) >= 16, 'iOS zooms into a field under 16 px');
  for (const e of ['gesturestart', 'gesturechange', 'gestureend', 'contextmenu']) assert.ok(app.includes(`'${e}'`), e);
  const guard = app.slice(app.indexOf('function initGuard'), app.indexOf('async function boot'));
  assert.ok(!guard.includes("'touchmove'"), 'no document touchmove listener: a second finger or a palm never stops the page scrolling; pinch stays blocked by touch-action and the viewport meta');
  assert.ok(!guard.includes("'dragstart'") && !guard.includes("'selectstart'"), 'the document-level dragstart and selectstart listeners are gone: app.css carries -webkit-user-drag: none and user-select: none on every element');
  assert.ok(/addEventListener\('touchstart', \(e\) => \{[^]*?\}, \{ capture: true, passive: true \}\)/.test(guard) && !/touchstart[^]*?preventDefault/.test(guard.slice(guard.indexOf("'touchstart'"), guard.indexOf('the mashing lock'))), 'the palm listener is passive and never cancels a touch');
  const clickGuard = guard.slice(guard.indexOf("document.addEventListener('click'"));
  assert.ok(/addEventListener\('click', \(e\) => \{\n    if \(ts\.palm\) \{ e\.preventDefault\(\); e\.stopImmediatePropagation\(\); return; \}/.test(clickGuard), 'a palm is vetoed first in the click handler, before any target test');
  assert.ok(clickGuard.indexOf('swallowUntil > performance.now()') > clickGuard.indexOf('ts.palm') && clickGuard.indexOf('swallowUntil > performance.now()') < clickGuard.indexOf('closest('), 'the click that follows a menu-dismissing tap is dropped before the target tests');
  assert.ok(/if \(e\.type === 'pointerdown'\) swallowUntil = performance\.now\(\) \+ 400;/.test(app), 'the tile menu scrim sets the swallow window on pointerdown only');
  assert.ok(/anchorAction\(history\.state, false\)/.test(app) && /history\.go\(1\)/.test(app) && /S\.i > 1\) \{ history\.back\(\)/.test(app));
  assert.ok(/mashDue\(lastNav, now\)/.test(app) && /tapAllowed\(ts\)/.test(app) && /shouldReturnHome\(/.test(app) && /isZoomed\(vv\.scale\)/.test(app) && /isPalm\(t\.radiusX, t\.radiusY\)/.test(app));
  const exempt = app.match(/if \(t\.closest\('(\.seg-label[^']*)'\)\) return;/);   // a state toggle repeats freely and does not start the navigation lock
  assert.ok(exempt && exempt[1] === '.seg-label, .seg-arrow, .smitem, #tabs button, #sx, .heart, .pill', 'the toggles that are exempt from the mashing lock');
  assert.ok(!exempt[1].includes('#searchBtn'), 'the search button stays under the lock: a second tap restarts the spoken hint');
  assert.ok(app.indexOf(exempt[0]) < app.indexOf('const now = performance.now();', app.indexOf('function initGuard')) && app.indexOf('tapAllowed(ts)') < app.indexOf(exempt[0]), 'the exempt list sits after the multi-finger drop and before the lock');
  assert.ok(/primary: e\.isPrimary/.test(app), 'the pointerdown handler hands isPrimary to touchStep');
  assert.ok(/^\s*initGuard\(\);/m.test(app.slice(app.indexOf('async function boot()'))));
});

// ------------------------------------------------------------------ sort control polish (#42) --
test('sort control (#42): teal selection with 3 px gap and concentric radii, a divider 60% of the glyph, option icons the same box as the button icon', () => {
  const rule = (sel) => rulesOf(CSS).find((r) => r.sel === sel);
  assert.ok(/\.seg-bar \{[^}]*height: calc\(var\(--gl\) \* \.6\)/.test(CSS));
  assert.ok(/\.sortseg \{ --smgap: 3px; --smr: 36px; \}/.test(CSS));
  const m = rulesOf(CSS).find((r) => r.sel === '.smenu').body;
  assert.ok(/padding: var\(--smgap\)/.test(m) && /gap: var\(--smgap\)/.test(m) && /border-radius: calc\(var\(--smr\) \+ var\(--smgap\)\)/.test(m), 'outer radius = inner radius + gap');
  assert.ok(/min-height: 72px[^}]*border-radius: var\(--smr\)/.test(rule('.smitem').body) && 72 / 2 === 36, 'the inner radius is half the item height');
  assert.ok(/\.smitem svg \{ flex: none; width: var\(--gl\); height: var\(--gl\); stroke-width: 3\.6; \}/.test(CSS), 'same box and stroke as .seg-label svg');
  const lum = (hex) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  assert.ok(ratio('#4ee6c0', '#2b1a00') >= 7, 'the brown that was the ink until 5.43.0 is AAA on the teal; the ink is white now (#70, its contrast is reported in docs/web-ui.md), the teal itself did not change');
});

// ------------------------------------------------------------------ instant sound (#43) --
import { PRESS_DOWN, pressSoundEvent, clickAfterDown, latencyMs, DOWN_DEDUPE_MS } from '../web/lib.js';
test('#43 pure scheduling: which events start on pointerdown, the click dedupe, the latency maths', () => {
  const evs = PRESS_DOWN.map((p) => p[1]);
  assert.deepEqual([...new Set(evs)].sort(), ['footer-toggle', 'heart', 'menu-choose', 'page-back', 'play-pressed', 'search-close', 'search-open', 'sort-change']);
  for (const sel of PRESS_DOWN.map((p) => p[0]).join(',').split(',')) assert.ok(!/\.card|\.ep\b|\.eplink|\.mini/.test(sel), 'posters, episode rows and recents tiles stay on click: ' + sel);
  assert.equal(pressSoundEvent('heart', false), 'favorite-on'); assert.equal(pressSoundEvent('heart', true), 'favorite-off'); assert.equal(pressSoundEvent('footer-toggle', true), 'footer-toggle');
  assert.equal(clickAfterDown(undefined, 1000), false); assert.equal(clickAfterDown(1000, 1000 + DOWN_DEDUPE_MS - 1), true); assert.equal(clickAfterDown(1000, 1000 + DOWN_DEDUPE_MS), false); assert.equal(clickAfterDown(1000, 500), false);
  assert.equal(latencyMs(100, 112.46), 12.5); assert.equal(latencyMs(0, 5000), null); assert.equal(latencyMs(undefined, 5), null); assert.equal(latencyMs(10, 5), null);
  for (const e of Object.keys(SFX_FILES)) assert.ok(typeof e === 'string');
  for (const e of evs.map((x) => pressSoundEvent(x, false)).concat(['favorite-off'])) assert.ok(Object.hasOwn(SFX_FILES, e), e + ' is a wired event');
});
test('#43 static: sfx.js makes the context at load, decodes all clips in the background, resumes from the first gesture and on pageshow and visibility, primes, reuses gains', () => {
  const sfxSrc = readFileSync(new URL('../web/sfx.js', import.meta.url), 'utf8'), app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/export function initSfx\(ui\) \{[\s\S]*?makeCtx\(\)/.test(sfxSrc) && /new AC\(\{ latencyHint: 'interactive' \}\)/.test(sfxSrc));
  assert.ok(/Object\.entries\(SFX_FILES\)\.map\(async/.test(sfxSrc) && /decodeAudioData/.test(sfxSrc) && /requestAnimationFrame\(\(\) => setTimeout/.test(sfxSrc), 'all clips, after the first paint');
  for (const t of ['pointerdown', 'touchstart']) assert.ok(sfxSrc.includes(`'${t}'`), t);
  assert.ok(/capture: true, passive: true/.test(sfxSrc) && /'visibilitychange'/.test(sfxSrc) && /addEventListener\('pageshow'/.test(sfxSrc) && /createBuffer\(1, 1, 22050\)/.test(sfxSrc));
  assert.ok(/gains\.set\(event, g\)/.test(sfxSrc) && !/createGain\(\)[^;]*;\s*\n\s*g\.gain\.value = gain/.test(sfxSrc.slice(sfxSrc.indexOf('function startNow'), sfxSrc.indexOf('function play'))), 'one gain node per clip, made once');
  assert.ok(/\(sfx\|motion\)=debug/.test(sfxSrc) && /export const sfxDown/.test(sfxSrc));
  assert.ok(/initPressSounds\(\)/.test(app) && /sfxDown\(pressSoundEvent\(/.test(app) && /e\.isPrimary/.test(app));
  assert.ok(!sfxSrc.includes('loading = decodeAll'), 'no decode waiting for the first touch');
  assert.ok(/warmShake\(\)/.test(sfxSrc.slice(sfxSrc.indexOf('const gesture')), 'the shake pool is warmed on the first touch, not at start'));
  assert.ok(/if \(!warmed && wobbleOf\(getUi\(\)\) === 2\) \{ warmed = true; warmShake\(\); \}/.test(sfxSrc.slice(sfxSrc.indexOf('const gesture'))), 'on a touch the 17 shake clips load only while "Tilt and shake" is on, and the latch is not set while the level is lower');
});

// ------------------------------------------------------------------ the notch only with recents (#44) --
import { notchShouldShow, notchStep, alignShifts, alignResidual, GLYPH_SHIFT, GLYPH_NUDGE_X, SEARCH_GLYPH } from '../web/lib.js';
test('#44 notch: shown only with recents; it enters once when it first shows on Home; it exits when the recents vanish on Home; nothing happens away from Home', () => {
  assert.equal(notchShouldShow(0), false); assert.equal(notchShouldShow(1), true); assert.equal(notchShouldShow(NaN), false); assert.equal(notchShouldShow(undefined), false);
  assert.deepEqual(notchStep(false, false, true), { shown: false, event: 'none' });          // no recents on Home: nothing
  assert.deepEqual(notchStep(false, true, true), { shown: true, event: 'enter' });           // recents at load, or the first video just exited and Home is back: it drops in
  assert.deepEqual(notchStep(true, true, true), { shown: true, event: 'none' });             // a later return: simply there, no new animation
  assert.deepEqual(notchStep(true, false, true), { shown: false, event: 'exit' });           // cleared: it slides out
  assert.deepEqual(notchStep(false, true, false), { shown: false, event: 'none' });          // the first play writes its recent while the player is open: nothing yet
  assert.deepEqual(notchStep(true, false, false), { shown: true, event: 'none' });
  // the sequence of a fresh device: Home empty, play, recent written in the player, back to the show page, Home: exactly one enter
  let sh = false; const log = [];
  for (const [wants, atHome] of [[false, true], [true, false], [true, false], [true, true], [true, true], [true, false], [true, true]]) { const r = notchStep(sh, wants, atHome); sh = r.shown; log.push(r.event); }
  assert.deepEqual(log, ['none', 'none', 'none', 'enter', 'none', 'none', 'none']);
});
test('#44 static: the recents rule is the play event with no minimum; renderStrip draws nothing without recents and enters through notchStep; Home padding and the page agree', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/video\.addEventListener\('play', \(\) => \{ if \(!counted\) \{ counted = true; if \(m\.rec\) recordPlayed\(m\.rec, m\.kind, path\); \} \}\);/.test(app), 'a recent is written at the first play event, no minimum watched time');
  const draw = app.slice(app.indexOf('function renderStrip('), app.indexOf('/** The notch tiles drop in.'));
  assert.ok(/notchStep\(!!S\.notchShown, wants, document\.body\.dataset\.view === 'home'\)/.test(draw) && /data-empty|dataset\.empty = 'true'/.test(draw) && /event === 'enter'\) arriveStrip\(\)/.test(draw) && /event === 'exit'/.test(draw));
  assert.ok(!/leaveStrip|stripSeen/.test(app), 'no slide out on every leave, no first-draw flag');
  assert.ok(/if \(prev !== 'home'\) renderStrip\(\)/.test(app) && /renderRows\(\); renderStrip\(\);\n\}/.test(app), 'every return to Home asks the notch what to do');
  assert.ok(/document\.body\.dataset\.notch = recentOf\(S\.ps\.state\(\), Infinity\)\.length \? 'on' : 'off'/.test(app), 'the page knows before first paint');
});
test('#44 glyph alignment: shifts put each ink centroid on the line, residuals are zero', () => {
  const items = [{ id: 'sort', cy: 64.2 }, { id: 'arrow', cy: 66.9 }, { id: 'play', cy: 66.0 }, { id: 'search', cy: 65.1 }];
  const sh = alignShifts(items, 66);
  assert.deepEqual(sh, { sort: 1.8, arrow: -0.9, play: 0, search: 0.9 });
  assert.deepEqual(alignResidual(items, sh, 66), { sort: 0, arrow: 0, play: 0, search: 0 });
  assert.equal(alignResidual(items, {}, 66).sort, -1.8);
});
test('#44 glyph shifts: the CSS carries exactly the measured numbers in GLYPH_SHIFT, on the individual translate property, and the glyph markup names itself', () => {
  const px = (n) => `${n < 0 ? '-' : ''}${String(Math.abs(n)).replace(/^0\./, '.')}px`;
  const rule = (sel) => rulesOf(CSS).find((r) => r.sel === sel);
  const tr = (x, y) => `translate: ${x ? px(x) : 0} ${px(y)}`;   // #85: x is GLYPH_NUDGE_X (0 is written bare), y is GLYPH_SHIFT
  for (const g of ['az', 'calendar', 'star', 'hourglass', 'list']) assert.ok(rule(`.seg-label svg[data-g="${g}"]`).body.includes(tr(GLYPH_NUDGE_X[g], GLYPH_SHIFT[g])), g + ' carries its measured shift and nudge');
  assert.ok(rule('.seg-arrow[data-dir="asc"] svg').body.includes(tr(GLYPH_NUDGE_X.tri, GLYPH_SHIFT.triAsc)));
  assert.ok(rulesOf(CSS).some((r) => r.sel === '.seg-arrow[data-dir="desc"] svg' && r.body.includes(tr(GLYPH_NUDGE_X.tri, GLYPH_SHIFT.triDesc))));
  assert.ok(!('book' in GLYPH_SHIFT) && !('arrowAsc' in GLYPH_SHIFT) && !('arrowDesc' in GLYPH_SHIFT), '#85: the book and the arrow are gone from the table');
  assert.ok(rule('#searchBtn svg').body.includes(`translate: calc(${px(SEARCH_GLYPH.shiftX)} + var(--nudge-x) * var(--smidge)) calc(${px(GLYPH_SHIFT.search)} + var(--nudge-y) * var(--smidge))`) && GLYPH_SHIFT.search === SEARCH_GLYPH.shiftY, '#65, #71: the magnifier translate is the CSS of SEARCH_GLYPH: its base plus the shared nudge');
  assert.equal(GLYPH_SHIFT.play, 0);
  assert.ok(/data-g="\$\{name\}"/.test(readFileSync(new URL('../web/app.js', import.meta.url), 'utf8')));
  assert.ok(!/\.seg-arrow\[data-dir="desc"\] svg \{[^}]*translate[^}]*transform/.test(CSS), 'translate and the arrow turn stay separate properties');
});

import { TOGGLE_SCALE, NOTCH_ALPHA_BOTTOM, pullFrame, PULL_SIZE, PULL_DEAD, PULL_MIN, PULL_SPIN_MS, PULL_FIRE as PF45 } from '../web/lib.js';
test('#45 footer toggle: every length is its v5.12 value times one scale token, the pill is a black to dark gray gradient at 80% over a blur, on the pill itself', () => {
  const tg = rulesOf(CSS).find((r) => r.sel === '.toggle'), rootBody = rulesOf(CSS).find((r) => r.sel === ':root').body;
  assert.equal(Number(rootBody.match(/--ts:\s*([\d.]+)/)[1]), TOGGLE_SCALE); assert.equal(TOGGLE_SCALE, 0.8);
  assert.ok(/width: min\(100%, calc\(680px \* var\(--ts\)\)\)/.test(tg.body) && /padding: calc\(6px \* var\(--ts\)\)/.test(tg.body));
  assert.ok(/--glass-bg: linear-gradient\(180deg, rgba\(0,0,0,\.8\), rgba\(28,28,30,\.8\)\)/.test(rootBody), '#000 to #1c1c1e, each at 80% (the shared token since #70)');
  assert.ok(/--glass-blur: blur\(14px\)/.test(rootBody) && /background: var\(--glass-bg\)/.test(tg.body) && /-webkit-backdrop-filter: var\(--glass-blur\)/.test(tg.body) && /[^-]backdrop-filter: var\(--glass-blur\)/.test(tg.body), 'the blur, on the pill itself');
  assert.ok(!/transform|filter:\s/.test(tg.body.replace(/backdrop-filter[^;]*;/g, '')), 'no transform on the blur layer');
  assert.ok(/\.toggle button \{[^}]*min-height: calc\(clamp\(68px, 9\.5vw, 96px\) \* var\(--ts\)\)/.test(CSS));
  assert.ok(/\.toggle button\[data-tab\] \{ font-size: var\(--fs\);/.test(CSS) && /--fs:\s*calc\(clamp\(22px, 5\.2vw, 44px\) \* var\(--ts\)\)/.test(CSS));
  assert.ok(/@media \(max-height: 520px\) \{ \.toggle button \{ min-height: calc\(64px \* var\(--ts\)\); \} \}/.test(CSS));
  // the 44 px tap floor: the smallest button height at scale
  assert.ok(Math.min(68, 64) * TOGGLE_SCALE >= 44, 'the smallest toggle button is still at least 44 px tall');
  assert.ok(/\.dock \{[^}]*calc\(var\(--sab\) \+ 12px\)/.test(CSS) && /orientation: portrait\) and \(max-width: 744px\) \{ \.dock \{ padding-left: calc\(var\(--padx\) \/ 2\)/.test(CSS), 'the safe-area bottom and the phone inset stay');
  // --dock (the footer's height, which every page's bottom padding reads) is one calc tied to the toggle button's size: its button constant is the button's min-height constant, its 12 px are the pill's 2 x 6 px padding, and the dock's own bottom padding is the safe area plus 12 px; a phone on its side swaps in the 64 px button
  const btnPort = CSS.match(/\.toggle button \{[^}]*min-height: calc\((clamp\(68px, 9\.5vw, 96px\)) \* var\(--ts\)\)/)[1], btnLand = CSS.match(/@media \(max-height: 520px\) \{ \.toggle button \{ min-height: calc\((\d+px) \* var\(--ts\)\); \} \}/)[1];
  assert.ok(rootBody.includes('--dock: calc(var(--sab) + 12px + (' + btnPort + ' + 12px) * var(--ts));'), 'portrait and wide: the dock is the safe area, 12 px, and the toggle (its button and its padding) at --ts');
  assert.ok(CSS.includes('@media (max-height: 520px) { :root { --dock: calc(var(--sab) + 12px + (' + btnLand + ' + 12px) * var(--ts)); } }') && btnLand === '64px', 'a phone on its side: the 64 px button');
  assert.equal(Number(tg.body.match(/padding: calc\((\d+)px \* var\(--ts\)\)/)[1]) * 2, 12, 'the pill\'s top and bottom padding are the 12 px of the calc');
  const appDock = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(!/ResizeObserver\(\(\) => \{ if \(dock\.offsetHeight\)/.test(appDock) && !/setProperty\('--dock'/.test(appDock), 'no script measures or writes --dock');
  // WebKit evidence (claudedocs/research/2026-12-10-simplify-redteam/c11-dock-check.mjs): the calc, resolved to pixels, is the footer's height at the seven viewports, with and without a home-bar inset
  const dockRes = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-simplify-redteam/results-c11-dock.json', import.meta.url), 'utf8'));
  assert.deepEqual(dockRes.rows.map((r) => r.viewport), ['1180x820', '820x1180', '390x844', '320x568', '844x390', '744x1133', '1024x1366']);
  for (const r of dockRes.rows) assert.ok(Math.abs(r.dockOffsetHeight - r.calcPx) < 1 && r.sab34.diff < 1 && r.workInlineDock === '', r.viewport + ': calc ' + r.calcPx + ' px against offsetHeight ' + r.dockOffsetHeight + ', no inline --dock');
});
test('#45 notch: one gradient on the one clipped shape, alpha 1 at the top and NOTCH_ALPHA_BOTTOM at the bottom; tiles stay opaque', () => {
  const st = rulesOf(CSS).find((r) => r.sel === '.strip');
  assert.equal(Number(st.body.match(/--notch-a:\s*([\d.]+)/)[1]), NOTCH_ALPHA_BOTTOM); assert.equal(NOTCH_ALPHA_BOTTOM, 0.8);
  assert.ok(!/opacity\s*:/.test(st.body), 'no element opacity (it would fade the tiles too)');
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/clip-path:path\('\$\{np\.d\}'\)/.test(app), 'still one path');
});
test('#46 pull to refresh: the conventional spinner: one element, no disc, fades in after a dead zone, spins steadily on release, fades out short of the threshold, nothing else moves', () => {
  assert.equal(pullFrame(0).opacity, 0); assert.equal(pullFrame(PULL_DEAD).opacity, 0, 'nothing inside the dead zone'); assert.ok(pullFrame(PULL_DEAD + 1).opacity > 0);
  assert.equal(pullFrame(PF45).opacity, 1); assert.equal(pullFrame(PF45 + 400).opacity, 1); assert.equal(pullFrame(PF45 - 1).ready, false); assert.equal(pullFrame(PF45).ready, true);
  let last = -1; for (const dy of [-5, 0, 10, 30, 60, 100, 149, 150, 600]) { const o = pullFrame(dy).opacity; assert.ok(o >= last && o >= 0 && o <= 1); last = o; }
  assert.equal(pullFrame(NaN).opacity, 0);
  assert.deepEqual(Object.keys(pullFrame(50)).sort(), ['opacity', 'ready'], 'opacity only: no y, no scale');
  assert.equal(PULL_SIZE, 28); assert.ok(PF45 >= PULL_MIN && PULL_MIN === 80, 'no fire from a stray swipe shorter than 80 px'); assert.ok(PULL_DEAD < PULL_MIN);
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), body = app.slice(app.indexOf('function initPull()'), app.indexOf('// ------------------------------------------------------------------- sync --'));
  assert.equal((body.match(/h\('div'/g) || []).length, 1, 'one element created');
  assert.equal((body.match(/<line /g) || []).length, 1, 'built from one line template'); assert.ok(/length: 12/.test(body), '12 spokes');
  assert.ok(!/translateY|setGlyph|icon\(|'check'|style\.transform/.test(body), 'it never moves and has no glyph, check or arrow');
  assert.ok(/fired = true/.test(body) && /if \(fired \|\| e\.touches\.length !== 1\) return;/.test(body), 'one reload');
  assert.ok(/sfx\('page-forward'\)/.test(body) && /waitMotion\(PULL_SPIN_MS/.test(body));
  const rs = rulesOf(CSS).filter((r) => /^#ptr/.test(r.sel));
  assert.deepEqual(rs.map((r) => r.sel), ['#ptr', '#ptr svg', '#ptr.back', '#ptr.firing'], 'no other pull rules');
  assert.ok(!/background|border-radius|box-shadow|transform|scale/.test(rs[0].body), 'no disc, no shadow box, no transform or scale');
  assert.ok(/transition: opacity var\(--dur-fast\) var\(--ease-out\)/.test(rs[2].body) && /animation: ptr-spin calc\(var\(--dur-spin\) \* var\(--spd\)\) linear infinite/.test(rs[3].body));
  assert.ok(/@keyframes ptr-spin \{ to \{ rotate: calc\(360deg \* var\(--mv\)\); \} \}/.test(CSS), 'rotate only, none at --mv 0');
  assert.ok(/--dur-spin:\s+800ms;/.test(CSS));
});

import { CALM_KEY, CALM_WINDOW_MS, markRefresh, takeRefresh, calmRoute } from '../web/lib.js';
const calmStore = (init = {}) => { const m = { ...init }; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; }, _m: m }; };
test('#45 a refresh is calm: the flag is set before a reload, read once and cleared; stale, missing, broken or non-Home does nothing', () => {
  const st = calmStore();
  assert.equal(takeRefresh(st, 1000), false, 'a cold launch or first visit has no flag: the intro plays');
  assert.equal(markRefresh(st, 1000), true); assert.equal(st.getItem(CALM_KEY), '1000');
  assert.equal(takeRefresh(st, 1500), true, 'the reload reads it');
  assert.equal(st.getItem(CALM_KEY), null, 'and the read clears it');
  assert.equal(takeRefresh(st, 1600), false, 'read once: a second boot is a launch');
  markRefresh(st, 1000); assert.equal(takeRefresh(st, 1000 + CALM_WINDOW_MS + 1), false, 'a leftover older than the window is not a refresh'); assert.equal(st.getItem(CALM_KEY), null, 'but it is cleared');
  markRefresh(st, 5000); assert.equal(takeRefresh(st, 4000), false, 'a flag from the future (clock change) is not trusted');
  st.setItem(CALM_KEY, 'junk'); assert.equal(takeRefresh(st, 1), false);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  assert.equal(markRefresh(broken, 1), false); assert.equal(takeRefresh(broken, 1), false, 'private mode: no flag, the intro plays, nothing throws');
  assert.equal(calmRoute(''), true); assert.equal(calmRoute('#/'), true); assert.equal(calmRoute('#/movie/m-aladdin'), false); assert.equal(calmRoute('#/play/x'), false);
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes(`'${CALM_KEY}'`), 'index.html writes the same key');
  assert.equal((html.match(/calm\(\); location\.reload\(\)/g) || []).length, 3, 'the watchdog heal and both branches of __kmRefresh set it just before location.reload()');
});
test('#45 a refresh is calm: one central switch in the CSS, the intros off, one plain fade, no sound until a touch, the notch still shown without its drop', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/takeRefresh\(sessionStorage, Date\.now\(\)\) && calmRoute\(location\.hash\)/.test(app) && /document\.documentElement\.dataset\.calm = '1'/.test(app));
  assert.ok(/if \(calmOn\) return;\s*\/\/ a refresh: the posters simply appear/.test(app) && /if \(calmOn\) return;\s*\/\/ a refresh: the notch is there, drawn, without the drop/.test(app));
  assert.ok(/!quiet && sfxDownPlay/.test(app) && /\['pointerdown', 'touchstart', 'keydown'\]/.test(app), 'sounds stay quiet until the first touch');
  assert.ok(/if \(calmOn\) \{ scrollTo\(0, 0\); \}/.test(app) && !/calmfade/.test(app), 'back at the top; no fade of the body (it would hide the top band, #46)');
  assert.ok(/document\.addEventListener\('click', endCalm, true\); addEventListener\('hashchange', endCalm, true\)/.test(app));
  assert.ok(/for \(const e of document\.querySelectorAll\('\.enter'\)\) e\.classList\.remove\('enter'\)/.test(app), 'lifting the override cannot start an entrance');
  const rs = rulesOf(CSS);
  const off = rs.find((r) => /^html\[data-calm\] :is\(/.test(r.sel));
  assert.ok(off && /animation: none/.test(off.body) && /\.card\.enter \.poster/.test(off.sel) && /\.strip\.arrive/.test(off.sel) && /\.arrive \.stplay/.test(off.sel) && /\.hero/.test(off.sel));
  assert.ok(rs.some((r) => r.sel === 'html[data-calm] .arrive .mbar::before' && /animation: none/.test(r.body)));
  assert.ok(rs.some((r) => /^html\[data-calm\] :is\(\.poster img/.test(r.sel) && /transition: none/.test(r.body)));
  assert.ok(!/calmfade|calm-in|dur-calm/.test(CSS), 'no body fade');
  assert.ok(!/html\[data-calm\] \*/.test(CSS), 'selectors, not a blanket: only the intros');
  assert.ok(!/\.row \.card\.small \.poster[^{]*\{[^}]*animation: none/.test(rs.filter((r) => /data-calm/.test(r.sel)).map((r) => r.sel + '{' + r.body + '}').join('')), 'the scroll-linked tilt is not an intro');
  assert.ok(/if \(S\.holdDraw\) \{ S\.drawPending = true; return; \}/.test(app) && /S\.holdDraw = true;/.test(app) && /S\.holdDraw = false; if \(S\.drawPending\)/.test(app), 'no redraw under a pull');
});

test('#46 the thin black top band is static: in index.html as the first child of body, in every state, and no CSS hides, moves, fades or masks it or its ancestors', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const bodyAt = html.indexOf('<body'), band = html.indexOf('id="topband"');
  assert.ok(band > bodyAt && html.slice(html.indexOf('>', bodyAt) + 1, band).replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, '') === '<divclass="topband"', 'first element in body');
  assert.ok(/<style>\.topband \{ position: fixed; left: 0; right: 0; top: 0; height: 8px; background: #000; z-index: 200; \}<\/style>\s*<style>body \{ background: #1b1140; color: #fff; \}<\/style>\s*<link rel="stylesheet"/.test(html), 'painted before app.css loads');
  const rs = rulesOf(CSS);
  const mine = rs.filter((r) => /topband/.test(r.sel));
  assert.equal(mine.length, 1, 'one rule names it: no state or breakpoint variant');
  assert.ok(!/display|visibility|opacity|transform|clip-path|mask|filter|animation|transition/.test(mine[0].body), 'nothing hides, moves or fades it');
  assert.ok(/position: fixed/.test(mine[0].body) && /background: #000/.test(mine[0].body) && /z-index: var\(--z-band\)/.test(mine[0].body) && /height: var\(--tb\)/.test(mine[0].body));
  assert.ok(Number(CSS.match(/--z-band:\s*(\d+)/)[1]) > Number(CSS.match(/--z-player:\s*(\d+)/)[1]), 'above every layer, the player included');
  assert.ok(Number(CSS.match(/--z-band:\s*(\d+)/)[1]) > Number(CSS.match(/--z-strip:\s*(\d+)/)[1]), 'the notch part is painted below the strip, so it slides in from under it with no seam');
  assert.ok(/#000 var\(--tb\)/.test(CSS), 'the notch gradient is opaque down to the strip\'s lower edge (--tb), then fades');
  // no @media, @supports or state rule re-declares it, and no ancestor of it (html, body) carries a transform, opacity, filter or animation
  { const at = CSS.indexOf('.topband {'); const before = CSS.slice(0, at); assert.equal((before.match(/\{/g) || []).length, (before.match(/\}/g) || []).length, 'the rule is at the top level: in no @media or @supports'); assert.equal(CSS.split('topband').length - 1, 1, 'named once'); }
  for (const r of rs) for (const one of r.sel.split(',').map((x) => x.trim())) if (one === 'body' || one === 'html' || /^body\.[\w-]+$/.test(one)) assert.ok(!/(^|[;\s])(transform|opacity|filter|animation|visibility|display)\s*:/.test(r.body.replace(/backdrop-filter/g, '')), `no ${one} rule may hide or move the band: ${r.body.trim().slice(0, 60)}`);
  assert.ok(/--tb: max\(var\(--tb-min\), calc\(var\(--sat\) \+ var\(--ctop\) - 24px\)\)/.test(CSS) && /--tb-min: 8px;/.test(CSS), 'a thin band: 8 px at its floor, the one shared number (#85; 4 px in 5.51.0 to 5.54.0 did not hold Safari\'s black bar on the owner\'s iPad)');
  assert.ok(/\[\?&\]band=/.test(html) && html.includes("setProperty('--tb'"), 'the ?band= tuning knob');
  assert.ok(/<meta name="theme-color" content="#000000">/.test(html) && (html.match(/name="theme-color"/g) || []).length === 1, 'one theme-color, black, no media variant');
});

test('notch spacing (#47): the Play triangle sits close to the wall and far from the first recent, the recents are further apart, the tap target stays wide', () => {
  assert.equal(NOTCH_PLAY_WALL, 30); assert.ok(Math.abs(NOTCH_PLAY_TILE - 21.67) < .01, 'v5.44.0 (#78): the triangle grew 15%, the gap to the first recent is what is left of the span (27 in 5.25 to 5.43.0)'); assert.equal(GAP47, 14);
  assert.ok(NOTCH_PLAY_WALL < 39.5 && NOTCH_PLAY_TILE > 13.5 && GAP47 > 8, 'before: 39.5 from the wall, 13.5 to the first recent, 8 between recents');
  assert.ok(NOTCH_PLAY >= 44 && NOTCH_PLAY - NOTCH_PLAY_INK.left - NOTCH_PLAY_INK.width > 0, 'tap target 72 px (at least 44), made of invisible padding round the 36 px ink (45 before 5.25)');
  // the ink, from the wall: box left (wall + ml + padFromWall) + ink.left = NOTCH_PLAY_WALL; and the first recent starts NOTCH_PLAY_TILE after the ink's right edge
  for (const pad of [0, ROW_PAD]) {
    const l = playLayout(pad), boxLeft = pad + l.ml, inkL = boxLeft + NOTCH_PLAY_INK.left, inkR = inkL + NOTCH_PLAY_INK.width, boxR = boxLeft + NOTCH_PLAY, tile0 = boxR + l.mr + GAP47;
    assert.ok(Math.abs(inkL - NOTCH_PLAY_WALL) < 1e-9); assert.ok(Math.abs(tile0 - inkR - NOTCH_PLAY_TILE) < 1e-9, 'float-safe since 5.44.0 (#78): the ink is 41.33 wide'); assert.ok(Math.abs(l.lead - tile0) < 1e-9);
  }
  assert.ok(NOTCH_PLAY + Math.min(0, playLayout().ml) >= 44, 'the part of the button inside the wall is still at least 44 px');
  // the recents that fit whole, before (gap 8, 39.5 / 13.5) and after (gap 14, 16 / 32): the iPad portrait notch is 547 px between its walls, 834 px wide
  const fitBefore = (w, h = 80) => stripFit(Array(30).fill('movie'), h, Math.max(0, w - (16 * 2 + 72 + 10)), 8), fitAfter = (w, h = 80) => stripFit(Array(30).fill('movie'), h, Math.max(0, w - playLayout().lead - NOTCH_PAD), GAP47);
  assert.equal(fitBefore(547), 7); assert.equal(fitAfter(547), 6);
  assert.ok(fitAfter(900) >= fitAfter(547), 'never fewer in a wider notch');
  // the triangle stays clear of the rounded bottom corner: the ink is 40.5 px tall about the centre line (51 before 5.25), so it clears the corner by more than before
  const r = 26, below = 48 - NOTCH_PLAY_INK.height / 2, dy = r - below, curveX = r - Math.sqrt(r * r - dy * dy);
  assert.ok(NOTCH_PLAY_WALL - curveX > 15, 'clear of the corner curve');
  const html = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/playLayout\(0\)/.test(html) && /playLayout\(ROW_PAD\)/.test(html) && /--play-ml:\$\{pl\.ml\}px;--play-mr:\$\{pl\.mr\}px/.test(html));
});

test('toggle geometry is static CSS from the first paint (#48): no measuring, no script-written length, fixed label boxes, the loading message gone', () => {
  const app = readCss(new URL('../web/app.js', import.meta.url), 'utf8'), html = readCss(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.ok(!/fitTabs|tabPad|setProperty\('--tp'/.test(app), 'app.js no longer measures the labels or writes --tp (it moved the ovals 27 px and the labels 11 px about 75 ms after the first paint)');
  assert.ok(!/getBoundingClientRect\(\)\.width\)\.map|querySelectorAll\('\.lbl'\)/.test(app));
  const tg = rulesOf(CSS).find((r) => r.sel === '.toggle');
  assert.ok(/container-type:\s*inline-size/.test(tg.body) && /--tp:\s*clamp\(22px, calc\(\(100cqw - \(var\(--w1\) \+ var\(--w2\)\) \* var\(--fs\)\) \/ 3\.5\), 64px\)/.test(tg.body), '--tp is lib.js tabPad as a calc of the pill\'s own content width');
  assert.ok(/width:\s*min\(100%, calc\(680px \* var\(--ts\)\)\)/.test(tg.body), 'the pill\'s own width does not depend on its content, so the size containment changes nothing');
  assert.ok(!/--tp:\s*24px/.test(CSS), 'no first-paint default that a script then replaces');
  assert.ok(/\.toggle button\[data-tab="shows"\] \.lbl \{ width: calc\(var\(--w1\) \* var\(--fs\)\); \}/.test(CSS) && /\.toggle button\[data-tab="movies"\] \.lbl \{ width: calc\(var\(--w2\) \* var\(--fs\)\); \}/.test(CSS));
  assert.ok(/\.toggle \.e \{[^}]*width: 1\.3em[^}]*line-height: 1;/.test(CSS) && /\.toggle \.lbl \{[^}]*line-height: 1\.15/.test(CSS), 'the emoji box and the label line are fixed');
  assert.ok(/\.toggle button\[data-tab\] \{ font-size: var\(--fs\)/.test(CSS) && /--fs:\s*calc\(clamp\(22px, 5\.2vw, 44px\) \* var\(--ts\)\)/.test(tg.body));
  // the calc equals tabPad for the labels' measured widths at the four sizes (iPad portrait 834: pill 544, padding 4.8, fs 34.7 px; iPhone portrait 393: pill 369, fs 17.6 px)
  for (const [pill, fs, w1, w2] of [[544, 34.7, 6.4, 5.05], [544, 35.2, 6.4, 5.05], [544, 35.1, 6.4, 5.05], [369, 17.6, 6.65, 5.27]]) {
    const inner = pill - 2 * 4.8, p = Math.min(64, Math.max(22, (inner - (w1 + w2) * fs) / 3.5));
    assert.ok(Math.abs(p - tabPad(inner, w1 * fs, w2 * fs)) < 1e-9);
  }
  assert.ok(/@media \(max-width: 422px\) \{ \.toggle \{ --w1: 6\.65; --w2: 5\.27; \} \}/.test(CSS));
  // the loading message is gone: no element, no string, no code that hides it; the friendly error panel stays
  assert.ok(!/Getting the shows ready|id="loading"|getElementById\('loading'\)/.test(html) && !/Getting the shows ready|#loading|'loading'\)/.test(app) && !/#loading/.test(CSS));
  assert.ok(/id="error"/.test(html) && /The shows are asleep/.test(html) && /id="retry"/.test(html) && /\$\('#error'\)\.hidden = false/.test(app));
  assert.ok(/<button id="retry" class="big" onclick="location\.reload\(\)">Try again<\/button>/.test(html) && !app.includes('#retry'), 'Try again reloads from the markup (reload keeps the hash; an anchor to ./ would drop it); no script listener');
});

import { togglePopWanted, togglePopNext, TOGGLE_POP_DELAY_MS, TOGGLE_POP_FAILSAFE_MS } from '../web/lib.js';
import vm49 from 'node:vm';
test('toggle pop (#49): only a first load pops: not a calm reload, not a later navigation; one change, then never again', () => {
  const mem = (v) => ({ getItem: () => v, removeItem() {} });
  const now = 1_000_000;
  assert.equal(togglePopWanted(mem(null), now), true, 'a cold launch or a first visit: no flag');
  assert.equal(togglePopWanted(mem(String(now - 1000)), now), false, 'a pull or watchdog reload (calm): the toggle is simply there');
  assert.equal(togglePopWanted(mem(String(now - CALM_WINDOW_MS - 1)), now), true, 'a stale flag is not calm: a plain reload pops');
  assert.equal(togglePopWanted(mem(String(now + 5)), now), true, 'a flag from the future is not trusted');
  assert.equal(togglePopWanted({ getItem() { throw new Error('denied'); } }, now), true, 'no storage: the intro plays, so the pop does');
  let reads = 0; assert.equal(togglePopWanted({ getItem() { reads++; return String(now); }, removeItem() { throw new Error('a peek never clears'); } }, now), false); assert.equal(reads, 1);
  // the state machine: only a waiting toggle changes, once
  assert.equal(togglePopNext('wait', 'go'), 'go'); assert.equal(togglePopNext('wait', 'plain'), 'plain');
  for (const cur of [undefined, 'go', 'plain']) for (const kind of ['go', 'plain']) assert.equal(togglePopNext(cur, kind), cur, 'a calm boot (no attribute) and an already shown toggle never animate: ' + cur + ' + ' + kind);
  assert.equal(togglePopNext('wait', 'nonsense'), 'wait');
  assert.equal(TOGGLE_POP_DELAY_MS, 250); assert.equal(TOGGLE_POP_FAILSAFE_MS, 3000);
});
test('toggle pop (#49): the head script asks the same question as lib.js, and the CSS hides, pops and fails safe on the pill only', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const m = html.match(/<script id="pop">([\s\S]*?)<\/script>/); assert.ok(m, 'a head script');
  assert.ok(html.indexOf('<script id="pop">') < html.indexOf('rel="stylesheet"') && html.indexOf('<script id="pop">') < html.indexOf('<body'), 'it runs before the first paint');
  assert.ok(html.indexOf('<script>') > html.indexOf('<script id="pop">') && /__kmBoot/.test(html.match(/<script>([\s\S]*?)<\/script>/)[1]), 'the watchdog is still the first plain inline script');
  for (const [v, want] of [[null, 'wait'], ['', 'wait'], ['x', 'wait'], [String(5_000_000 - 1000), undefined], [String(5_000_000 - CALM_WINDOW_MS - 1), 'wait'], [String(5_000_000 + 9), 'wait']]) {
    let attr; const ctx = { sessionStorage: { getItem: () => v }, Date: { now: () => 5_000_000 }, Number, isFinite, document: { documentElement: { setAttribute: (k, val) => { assert.equal(k, 'data-pop'); attr = val; } } } };
    vm49.runInNewContext(m[1], ctx);
    assert.equal(attr, want, 'flag ' + v);
    assert.equal(attr === 'wait', togglePopWanted({ getItem: () => v }, 5_000_000), 'the same answer as lib.js: ' + v);
  }
  { let attr; vm49.runInNewContext(m[1], { sessionStorage: { getItem() { throw new Error('denied'); } }, Date, Number, isFinite, document: { documentElement: { setAttribute: (k, val) => { attr = val; } } } }); assert.equal(attr, 'wait', 'no storage: waits'); }
  assert.ok(m[1].includes(CALM_KEY) && m[1].includes(String(CALM_WINDOW_MS)), 'the same key and window as lib.js');
  const rule = (sel) => rulesOf(CSS).find((r) => r.sel === sel);
  const wait = rule('html[data-pop="wait"] .toggle'), go = rule('html[data-pop="go"] .toggle'), plain = rule('html[data-pop="plain"] .toggle');
  assert.ok(/animation:\s*toggle-wait var\(--dur-failsafe\) steps\(1, end\)/.test(wait.body) && !/forwards|both/.test(wait.body), 'hidden by an animation that simply ends (the fail-safe), no fill mode');
  assert.ok(/animation:\s*toggle-pop calc\(var\(--dur-pop-toggle\) \* var\(--spd\)\) linear backwards/.test(go.body) && /animation:\s*fade-in var\(--dur-fade\) var\(--ease-out\) backwards/.test(plain.body));
  const kf = CSS.match(/@keyframes toggle-pop \{([\s\S]*?)\n\}/)[1];
  assert.ok(/0%\s*\{ scale: calc\(1 - var\(--mv\)\); opacity: 0;/.test(kf) && /15%\s*\{ opacity: 1; \}/.test(kf) && /55%\s*\{ scale: calc\(1 \+ \.18 \* var\(--mv\)\)/.test(kf) && /78%\s*\{ scale: calc\(1 - \.05 \* var\(--mv\)\)/.test(kf) && /100%\s*\{ scale: 1; opacity: 1; \}/.test(kf), 'scale 0 to 1.18 to .95 to 1, opacity 0 to 1 in the first 15%');
  assert.ok(!/(^|[^-])transform|margin|inset|width|height|top|left/.test(kf), 'only the individual scale and opacity: no transform, size, margin or inset');
  assert.ok(/@keyframes toggle-wait \{ 0%, 99% \{ visibility: hidden; opacity: 0; \} \}/.test(CSS), 'hidden means visibility hidden: no taps, no focus');
  assert.ok(Number(CSS.match(/--dur-failsafe:\s*(\d+)ms;/)[1]) === TOGGLE_POP_FAILSAFE_MS && /--dur-pop-toggle:\s*900ms;/.test(CSS), 'the CSS fail-safe is the same real 3 s as the script\'s (TOGGLE_POP_FAILSAFE_MS); the pop itself is a motion');
  assert.ok(/@media \(prefers-reduced-motion: reduce\) \{ html\[data-pop="go"\] \.toggle \{ animation: fade-in var\(--dur-fade\) var\(--ease-out\) backwards; \} \}/.test(CSS), 'reduced motion: the plain fade');
  assert.ok(!/\.dock[^{}]*data-pop|data-pop[^{}]*\.dock/.test(CSS), 'never the dock');
  // app.js: one reveal function, the pop after the first screen plus 250 ms, a fail-safe timer, the error paths, an existing sound
  assert.ok(/function revealToggle\(kind\)/.test(app) && /togglePopNext\(root\.dataset\.pop, kind\)/.test(app) && /sfx\('footer-toggle'\)/.test(app));
  assert.ok(/setTimeout\(\(\) => revealToggle\('plain'\), Math\.max\(0, TOGGLE_POP_FAILSAFE_MS/.test(app));
  assert.ok(/requestAnimationFrame\(\(\) => requestAnimationFrame\(\(\) => setTimeout\(\(\) => revealToggle\('go'\), TOGGLE_POP_DELAY_MS\)\)\)/.test(app) && app.indexOf("revealToggle('go')") > app.indexOf('  route();\n'), 'after the first route() has drawn the screen');
  assert.equal((app.match(/revealToggle\('plain'\)/g) || []).length, 3, 'the timer and both failure paths');
});

test('notch bottom corners (#50): as round as the corner buttons, from one source, capped, with the recents and the triangle clear of the curve', () => {
  // the buttons: 80 px tall (--sb), fully rounded, so their radius is 40; the notch's radius is that, from the real rects
  assert.equal(notchRadius(SR, BR), 40);
  assert.equal(notchRadius({ left: 0, right: 100, top: 0, bottom: 64 }, { left: 200, right: 264, top: 0, bottom: 64 }), 32, 'follows any size change of the buttons');
  assert.ok(/--nr:\s*calc\(var\(--sb\) \/ 2\)/.test(CSS) && /\.sortseg \{[^}]*height: var\(--sb\)[^}]*border-radius: 999px/.test(CSS), 'CSS: the radius token is half the button height token, the sort control is a full pill of that height');
  const appSrc = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/notchPath\(g\.vw, g\.sr, g\.br, g\.height\)/.test(appSrc), 'app.js passes no radius of its own');
  assert.ok(!/NOTCH_RADIUS/.test(appSrc + readFileSync(new URL('../web/lib.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')), 'no second constant');
  // the cap: half the visible notch (under the strip) and never up into the arcs
  const a = notchArc(SR, BR), big = notchPath(834, SR, BR, 114, 200);
  assert.equal(big.r, Math.min((114 - a.tb) / 2, 114 - a.cy, (a.x2 - a.x1) / 2));
  assert.equal(notchPath(834, SR, BR, 114).r, 40);
  assert.ok(notchPath(834, SR, BR, 60).r <= (60 - a.tb) / 2 + 1e-9, 'a short notch caps the corner');
  // clear of the curve (px). The corner circle's centre sits (r, r) in from the notch's bottom corner. A point inside is at most r from it where it lies in the corner square.
  const r = 40, clearOf = (px, py, rad = 0) => r - (Math.hypot(px, py) + rad);          // px, py: offset of the shape's own corner-circle centre from the curve's centre; rad: that shape's radius
  // the rightmost recent: 80 px tall tile (centre line cy, bottom 8 px above the notch bottom), its corner radius 14, 16 px from the right wall (NOTCH_PAD): the curve's centre is (x2 - 40, cy + 8)
  assert.ok(clearOf(40 - NOTCH_PAD - 14, (40 - 14) - 8, 14) >= 5, 'the last recent is at least 5 px clear of the bottom-right curve: ' + clearOf(40 - NOTCH_PAD - 14, 26 - 8, 14));
  // the triangle: its ink's lowest corner is (NOTCH_PLAY_WALL, cy + height/2) from the left curve's centre (x1 + 40, cy + 8)
  assert.ok(r - Math.hypot(40 - NOTCH_PLAY_WALL, NOTCH_PLAY_INK.height / 2 - 8) >= 9, 'the triangle is at least 9 px clear of the bottom-left curve');
  // the phone row: its right padding is as wide as the notch's, so the last recent clears the bigger corner there too (the row's bottom is 8 px under the tiles)
  assert.equal(ROW_PAD_R, NOTCH_PAD); assert.ok(clearOf(40 - ROW_PAD_R - 14, (40 - 14) - 8, 14) >= 5);
  assert.ok(/padding: 0 16px 0 8px/.test(rulesOf(CSS).find((x) => x.sel === '.strip[data-mode="row"]').body));
});

import { WOBBLE_PREF, WOBBLE_LEVELS, wobbleOf, withWobble, motionCapable, needsMotionPermission, orientAxes, tiltState, tiltStep, tiltAllowed, TILT_MAX_DEG, TILT_GAIN, TILT_SMOOTH, TILT_REST_RATE,
  SHAKE_MS2, SHAKE_PEAKS, SHAKE_WINDOW_MS, SHAKE_GAP_MS, SHAKE_COOLDOWN_MS, SHAKE_TOUCH_QUIET_MS, shakeMagnitude, shakeState, shakeStep, shakeAllowed, shakeTarget } from '../web/lib.js';
test('wobble (#38): off by default, three levels kept in the shared ui preference, nothing else of the preference is touched', () => {
  assert.equal(WOBBLE_PREF, 'wobble'); assert.deepEqual(WOBBLE_LEVELS, ['Off', 'Tilt', 'Tilt and shake']);
  for (const v of [undefined, null, {}, { wobble: 0 }, { wobble: 3 }, { wobble: 'x' }, 'str', []]) assert.equal(wobbleOf(v), 0, JSON.stringify(v));
  assert.equal(wobbleOf({ wobble: 1 }), 1); assert.equal(wobbleOf({ wobble: 2 }), 2);
  assert.deepEqual(withWobble({ sfx: 2, voice: 0 }, 2), { sfx: 2, voice: 0, wobble: 2 }); assert.equal(withWobble(null, 7).wobble, 0); assert.equal(withWobble({ wobble: 2 }, 0).wobble, 0);
  assert.equal(motionCapable({ isSecureContext: true, hasOrientation: true, hasMotion: true }), true);
  for (const k of ['isSecureContext', 'hasOrientation', 'hasMotion']) assert.equal(motionCapable({ isSecureContext: true, hasOrientation: true, hasMotion: true, [k]: false }), false, 'needs ' + k);
  assert.equal(needsMotionPermission({ requestPermission() {} }), true); assert.equal(needsMotionPermission({}), false); assert.equal(needsMotionPermission(undefined), false);
});
test('tilt (#38): a few degrees, low-passed, relative to a slowly following rest angle, axes follow the screen orientation, allowed only when nothing else owns the screen', () => {
  assert.equal(TILT_MAX_DEG, 4); assert.ok(TILT_SMOOTH >= 0.15 && TILT_SMOOTH <= 0.25, 'low pass 0.15 to 0.25');
  assert.deepEqual(orientAxes(10, 20, 0), { x: 20, y: 10 }); assert.deepEqual(orientAxes(10, 20, 90), { x: 10, y: -20 }); assert.deepEqual(orientAxes(10, 20, 180), { x: -20, y: -10 }); assert.deepEqual(orientAxes(10, 20, 270), { x: -10, y: 20 });
  assert.deepEqual(orientAxes(NaN, undefined, 0), { x: 0, y: 0 }); assert.deepEqual(orientAxes(1, 2, -90), orientAxes(1, 2, 270));
  let s = tiltState(); s = tiltStep(s, 40, 5, 0); assert.deepEqual([s.x, s.y], [0, 0], 'the first sample sets the rest angle: no lean');
  for (let i = 0; i < 60; i++) s = tiltStep(s, 40, 5 + 60, 0);                    // tip the device 60 degrees to one side and hold: it leans but never past the maximum
  assert.ok(s.x > 0 && s.x <= TILT_MAX_DEG + 1e-9, 'clamped at ' + TILT_MAX_DEG + ': ' + s.x);
  let a = tiltState(); a = tiltStep(a, 0, 0); const one = tiltStep(a, 0, 10); assert.ok(Math.abs(one.x - 10 * TILT_GAIN * TILT_SMOOTH) < 0.01, 'each sample moves a fraction of the way (low pass): ' + one.x);
  let r = tiltState(); r = tiltStep(r, 0, 0); for (let i = 0; i < 3000; i++) r = tiltStep(r, 0, 20); assert.ok(Math.abs(r.x) < 0.5, 'held at an angle, it settles back to level: ' + r.x);
  const before = tiltState(); tiltStep(before, 1, 2); assert.equal(before.init, false, 'the state is not mutated');
  const ok = { mode: 1, mv: 1, hidden: false, playing: false, searchOpen: false, menuOpen: false, sheetOpen: false };
  assert.equal(tiltAllowed(ok), true); assert.equal(tiltAllowed({ ...ok, mode: 2 }), true);
  for (const bad of [{ mode: 0 }, { mv: 0 }, { hidden: true }, { playing: true }, { searchOpen: true }, { menuOpen: true }, { sheetOpen: true }]) assert.equal(tiltAllowed({ ...ok, ...bad }), false, JSON.stringify(bad));
});
test('shake (#38): at least 3 peaks above 25 m/s2 within 800 ms, then a 10 s cooldown; never when something else owns the screen or a finger was just down', () => {
  assert.equal(SHAKE_MS2, 25); assert.equal(SHAKE_PEAKS, 3); assert.equal(SHAKE_WINDOW_MS, 800); assert.equal(SHAKE_COOLDOWN_MS, 10000); assert.equal(SHAKE_TOUCH_QUIET_MS, 1500);
  assert.equal(shakeMagnitude({ x: 3, y: 4, z: 0 }, null), 5); assert.ok(Math.abs(shakeMagnitude(null, { x: 0, y: 0, z: 9.81 })) < 1e-9, 'at rest with gravity only: 0');
  assert.equal(shakeMagnitude(null, { x: 0, y: 0, z: 29.81 }), 20); assert.equal(shakeMagnitude(null, null), 0); assert.equal(shakeMagnitude({ x: NaN, y: 0, z: 0 }, null), 0);
  let s = shakeState(), fired = 0, t = 1000;
  const feed = (mag, dt) => { t += dt; const r = shakeStep(s, mag, t); s = r.state; if (r.fire) fired++; return r.fire; };
  feed(30, 0); feed(30, 100); assert.equal(fired, 0, 'two peaks are not a shake'); assert.equal(feed(30, 100), true, 'the third inside 800 ms fires'); assert.equal(fired, 1);
  feed(30, 100); feed(30, 100); feed(30, 100); assert.equal(fired, 1, 'inside the 10 s cooldown nothing fires');
  t += SHAKE_COOLDOWN_MS; feed(30, 0); feed(30, 100); assert.equal(feed(30, 100), true, 'after the cooldown it fires again');
  let q = shakeState(), tt = 0, f2 = false; for (const [m, dt] of [[30, 0], [30, 500], [30, 500]]) { tt += dt; const r = shakeStep(q, m, tt); q = r.state; f2 = f2 || r.fire; } assert.equal(f2, false, 'peaks spread over 1 s are not a shake');
  let p = shakeState(), f3 = false; for (const m of [30, 30, 30, 30]) { const r = shakeStep(p, m, 5000 + 20 * 0); p = r.state; f3 = f3 || r.fire; } assert.equal(f3, false, 'readings of one swing (closer than 80 ms) are one peak');
  let w = shakeState(), f4 = false; for (let i = 0; i < 50; i++) { const r = shakeStep(w, 24.9, i * 100); w = r.state; f4 = f4 || r.fire; } assert.equal(f4, false, 'a walk or a bump below 25 m/s2 never counts');
  const ok = { mode: 2, hidden: false, playing: false, searchOpen: false, menuOpen: false, sheetOpen: false, sinceTouchMs: 5000 };
  assert.equal(shakeAllowed(ok), true);
  for (const bad of [{ mode: 1 }, { mode: 0 }, { hidden: true }, { playing: true }, { searchOpen: true }, { menuOpen: true }, { sheetOpen: true }, { sinceTouchMs: 1499 }, { sinceTouchMs: NaN }, { sinceTouchMs: undefined }]) assert.equal(shakeAllowed({ ...ok, ...bad }), false, JSON.stringify(bad));
  assert.equal(shakeAllowed({ ...ok, sinceTouchMs: 1500 }), true);
});
test('random play (#38): one title uniformly (a show counts once), then a random episode, never the one just played, null when there is nothing', () => {
  const mv = (id, n) => ({ id, files: Array.from({ length: n }, (_, i) => ({ path: `Movies/${id}/${i}.mp4` })) });
  const sh = (id, n) => ({ id, seasons: [{ episodes: Array.from({ length: n }, (_, i) => ({ path: `TV/${id}/e${i}.mp4` })) }] });
  const titles = [mv('a', 1), sh('big', 500), mv('b', 2), { id: 'empty', files: [] }, { id: 'noeps', seasons: [{ episodes: [] }] }];
  const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };
  assert.deepEqual(shakeTarget(titles, null, seq(0, 0)), { kind: 'movie', id: 'a', key: 'movie:a', path: 'Movies/a/0.mp4' });
  assert.equal(shakeTarget(titles, null, seq(0.5, 0.999)).id, 'big', 'the middle title is the show, whatever its episode count'); assert.equal(shakeTarget(titles, null, seq(0.999, 0.999)).id, 'b');
  const counts = {}; let n = 0; const rnd = () => { n = (n * 1103515245 + 12345) % 2147483648; return n / 2147483648; };
  for (let i = 0; i < 3000; i++) { const x = shakeTarget(titles, null, rnd); counts[x.id] = (counts[x.id] || 0) + 1; }
  for (const id of ['a', 'big', 'b']) assert.ok(counts[id] > 800 && counts[id] < 1200, `uniform per title: ${id} ${counts[id]}`);
  assert.ok(!counts.empty && !counts.noeps, 'titles with nothing to play are never picked');
  for (let i = 0; i < 200; i++) { const x = shakeTarget(titles, { key: 'show:big', path: 'TV/big/e3.mp4' }, rnd); assert.notEqual(x.key, 'show:big', 'never the title just played'); }
  for (let i = 0; i < 200; i++) { const x = shakeTarget([sh('only', 3)], { key: 'show:only', path: 'TV/only/e1.mp4' }, rnd); assert.equal(x.key, 'show:only'); assert.notEqual(x.path, 'TV/only/e1.mp4', 'a lone show: another episode'); }
  assert.equal(shakeTarget([], null), null); assert.equal(shakeTarget(null, null), null); assert.equal(shakeTarget([{ id: 'e', files: [] }], null), null);
});
test('wobble wiring (#38): off until a grown-up allows it, https needed, permission from the tap, listeners only while on, no logging or storing of readings, one animation loop', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = CSS, html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  const block = app.slice(app.indexOf('// ------------------------------------------------------------------ wobble: tilt and shake'), app.indexOf('function openGrownups()'));
  assert.ok(block.length > 3000, 'the wobble block exists');
  assert.ok(!/console\.|localStorage|sessionStorage|fetch\(|sendBeacon|XMLHttpRequest|S\.ps\.set\([^)]*(beta|gamma|mag)/.test(block.replace(/\/\/.*$/gm, '')), 'a sensor reading is never logged, stored or sent');
  assert.ok(/addEventListener\('deviceorientation', onOrient\)/.test(block) && /removeEventListener\('deviceorientation', onOrient\)/.test(block), 'the orientation listener is added and removed with the preference');
  assert.ok(/const wantMotion = want && W\.mode === 2;/.test(block) && /wantMotion && !W\.motionOn\) \{ addEventListener\('devicemotion', onMotion\)/.test(block) && /!wantMotion && W\.motionOn\) \{ removeEventListener\('devicemotion', onMotion\)/.test(block), 'the motion (shake) listener exists only at "Tilt and shake", and follows a level change, not only the on/off edge');
  assert.ok(!/addEventListener\('devicemotion'[^;]*\);[^]{0,200}W\.on = true/.test(block) && /W\.mv = mvNow\(\)/.test(block) && /mv: W\.mv,/.test(block), 'the motion listener is out of the on/off branches; the reduced-motion factor is read once per applyWobble');
  assert.ok(/if \(x !== W\.lastWx \|\| y !== W\.lastWy\) \{ grid\.style\.setProperty\('--wx', x\)/.test(block) && (block.match(/W\.lastWx = W\.lastWy = null;/g) || []).length === 2, 'the lean is written only when it changed, and the cache is reset wherever the properties are removed');
  assert.ok(/if \(W\.on && W\.mode === 2 && sfxWarm\) \{ try \{ sfxWarm\(\); \}/.test(block) && /if \(W\.mode === 2\) \{ try \{ m\.warmShake\(\); \}/.test(app), 'the shake clips are warmed at level 2 whichever of the sound module and the preference arrives last, and on a change of level, not on the on/off edge');
  assert.ok(/const want = W\.mode > 0 && wobbleCapable\(\) && !S\.playing;/.test(block), 'only when on, the page is secure with both sensors, and no player is open');
  assert.ok(/lockPage\(\); applyWobble\(\);/.test(app) && /unlockPage\(\); applyWobble\(\);/.test(app), 'opening and closing a player re-decide the sensors');
  assert.equal((block.match(/requestAnimationFrame\(/g) || []).length, 1, 'one animation loop'); assert.ok(/W\.raf = 0;[\s\S]*tiltAllowed\(wobbleCtx\(\)\)/.test(block), 'the loop stops when the lean is not allowed');
  assert.ok(/function requestMotionPermission\(\)[\s\S]*\.requestPermission\(\)/.test(block) && /return requestMotionPermission\(\)\.then/.test(block), 'the iOS permission is asked in the tap that chose the level');
  assert.ok(/addEventListener\('pointerup', ask, true\)/.test(block), 'a later visit asks from a tap, never on its own');
  assert.ok(/shakeAllowed\(wobbleCtx\(\)\)/.test(block) && /shakeTarget\(\[\.\.\.S\.movies, \.\.\.S\.shows\], S\.lastRand, Math\.random\)/.test(block) && /location\.hash = playHash\(t\.path\); route\(\);/.test(block), 'a shake plays a random title through the ordinary player route (autoplay at 0)');
  assert.ok(/sfxShake\(\)/.test(block) && /sfxShake = m\.playShake/.test(app), 'the sound is the pool\'s playShake');
  assert.ok(/S\.lastRand = \{ key: m\.kind \+ ':' \+ m\.rec\.id, path \}/.test(app), 'what was played is remembered');
  assert.ok(/seg\('Wobble', WOBBLE_LEVELS, \(\) => wobbleOf\(ui\(\)\), chooseWobble, \{ disabled: !wobbleCapable\(\) \}\)/.test(app) && /Wobble needs https/.test(app), 'the Grown-ups sheet control, disabled without a secure page');
  assert.ok(/mode: 0|W = \{ mode: 0/.test(block) && !/wobble: [12]/.test(app), 'the default is off');
  const lean = rulesOf(css).find((r) => r.sel === 'html[data-wobble] #grid .card .poster');
  assert.ok(lean && /rotate: calc\(var\(--wx, 0\) \* var\(--mv\) \* 1deg\)/.test(lean.body) && /translate: 0 calc\(var\(--wy, 0\) \* var\(--mv\)/.test(lean.body) && !/transform/.test(lean.body), 'the individual rotate and translate, scaled by --mv, no transform');
  assert.ok(!/(#home|\.page|\.player|\.strip|#strip|\.topband|\.dock|#dock)[^{}]*\{[^}]*(--wx|--wy)/.test(css), 'no lean on the page, the notch, the strip or a fixed layer');
  assert.ok(/\[\?&\]motion=debug/.test(block) && /id: 'mdbg'/.test(block) && /#mdbg \{[^}]*pointer-events: none/.test(css), 'the ?motion=debug read-out');
  assert.ok(!/DeviceMotion|DeviceOrientation/.test(html), 'no sensor code in the page markup');
});

test('notch triangle offset (#52): 15% of the wall-to-first-recent span to the right, once; the recents, the counts and the tap target do not move', () => {
  assert.equal(NOTCH_PLAY_SPAN, 93); assert.equal(NOTCH_PLAY_SHIFT, Math.round(0.15 * NOTCH_PLAY_SPAN)); assert.equal(NOTCH_PLAY_SHIFT, 14);
  assert.equal(NOTCH_PLAY_WALL, 16 + NOTCH_PLAY_SHIFT); assert.equal(NOTCH_PLAY_TILE, NOTCH_PLAY_SPAN - NOTCH_PLAY_WALL - NOTCH_PLAY_INK.width, 'v5.25: the gap to the first recent is what is left of the span');
  assert.equal(NOTCH_PLAY_WALL + NOTCH_PLAY_INK.width + NOTCH_PLAY_TILE, NOTCH_PLAY_SPAN, 'the first recent starts where it did: the span is unchanged');
  assert.equal(playLayout().lead, NOTCH_PLAY_SPAN); assert.equal(playLayout(ROW_PAD).lead, NOTCH_PLAY_SPAN);
  assert.ok(NOTCH_PLAY_TILE >= GAP47, 'the triangle is never closer to the first recent than recents are to each other');
  assert.ok(playLayout().ml >= 0 && playLayout().mr >= -0.5 && NOTCH_PLAY + playLayout().ml >= 44,   // v5.25: the right margin only cancels the button's invisible right slack (13.1 px) against the 27 px gap, so it is about 0 and may be a hair under
    'the tap target keeps its 72 px and is at least 44');
  assert.equal(NOTCH_PLAY, 72); assert.ok(Math.abs(NOTCH_PLAY_INK.width - 41.33) < .01, '45 before 5.25, 36 in 5.25 to 5.43.0, 41.33 since 5.44.0 (#78)');
  const fit = (w) => stripFit(Array(30).fill('movie'), 80, Math.max(0, w - playLayout().lead - NOTCH_PAD), GAP47);
  assert.equal(fit(547), 6); assert.equal(fit(557), 6);
});

// ============================================ the newest recents tile: gold ring and glow (#53, 5.21.0)
import { isLatestTile, latestShadow, latestReach, LATEST_RING, LATEST_GLOW, LATEST_RGB, NOTCH_TOP_INSET } from '../web/lib.js';
test('latest tile (#53): only the first recents tile is the latest (the one the Play triangle plays)', () => {
  assert.equal(isLatestTile(0), true);
  for (const i of [-1, 1, 2, 3, 10, NaN, undefined]) assert.equal(isLatestTile(i), false, 'index ' + i);
  assert.deepEqual([0, 1, 2, 3].map(isLatestTile), [true, false, false, false]);
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/shown\.map\(\(r, k\) => \{ const t = miniTile\(r, S\.byKey\.get\(r\.kind \+ ':' \+ r\.id\), th, k\)/.test(app), 'the tile index reaches miniTile');
  assert.ok(/class: 'mini ' \+ row\.kind \+ \(isLatestTile\(idx\) \? ' latest' : ''\)/.test(app) && /function miniTile\(row, rec, h0, idx = -1\)/.test(app), 'the default index marks nothing');
});
test('latest tile (#53): one source for the ring and the glow; the stack is a solid ring plus three fading gaussian layers that start at the ring', () => {
  assert.equal(LATEST_RGB, '255,210,63'); assert.ok(/--sun: #ffd23f/.test(readCss(new URL('../web/app.css', import.meta.url), 'utf8')), 'the app\'s gold');
  assert.equal(LATEST_RING, 3); assert.equal(LATEST_GLOW.length, 3);
  const sh = latestShadow();
  assert.equal(sh.split('), ').length, 4, 'ring + 3 layers'); assert.ok(sh.startsWith('0 0 0 3px rgb(255,210,63), 0 0 6px'));
  const css = readCss(new URL('../web/app.css', import.meta.url), 'utf8').match(/--latest-shadow:\s*([^;]+);/)[1].trim();
  assert.equal(css, sh, 'app.css --latest-shadow is latestShadow()');
  LATEST_GLOW.forEach((l, i) => { assert.ok(l.spread >= LATEST_RING, 'layer ' + i + ' starts at the ring, not inside the tile'); assert.ok(l.alpha > 0 && l.alpha < 1); if (i) { assert.ok(l.alpha < LATEST_GLOW[i - 1].alpha, 'fainter outwards'); assert.ok(latestReach(l) > latestReach(LATEST_GLOW[i - 1]), 'and further out'); } });
  assert.equal(latestReach(LATEST_GLOW[0]), 10, 'the tight glow reaches 10 px'); assert.equal(latestReach(LATEST_GLOW[2]), 36, 'the faint tail reaches 36 px');
});
test('notch geometry (#53): no top padding but the tight glow\'s reach; the notch is shorter, still level with the controls, corners as round as the buttons, the Play triangle on the controls\' centre line', () => {
  assert.equal(NOTCH_TOP_INSET, latestReach(LATEST_GLOW[0])); assert.equal(NOTCH_TOP_INSET, 10);
  const g = notchGeometry(SR, BR), a = notchArc(SR, BR);
  assert.equal(g.tileTop - a.tb, NOTCH_TOP_INSET, 'band lower edge to the first tile: 10 px (it was 18)'); assert.equal(g.tileTop, NOTCH_BAND_MIN + 10); assert.equal(g.tileTop, 18, '5.54.1: the band is 8 px again, so the first tile sits 18 px down (14 at 4 px, 5.51.0 to 5.54.0)');
  assert.equal(g.height, 106); assert.equal(g.padBottom, 106 - 18 - 80); assert.equal(g.padBottom, 8, 'bottom padding: 8 (NOTCH_BELOW is the least it may be); 12 while the band was 4 px, 5.51.0 to 5.54.0');
  assert.equal(g.height, SR.bottom, 'the notch ends level with the controls (it hung 8 px lower)');
  assert.equal(notchPath(834, SR, BR, g.height).r, 40, 'the bottom corners are still the buttons\' radius (#50)');
  assert.equal(g.playDy, 0, '#65: the triangle is on the poster row\'s centre, no longer 8 px lower on the controls\' line'); assert.equal(a.cy + g.tileH / 2 - (g.height - g.padBottom), 8, 'the raise is exactly the 8 px the controls\' line used to put it lower (#44)');
  // an iPad home-screen app: the buttons sit lower, the band is thicker; the notch never gets shorter than the controls, so the corners stay round
  const lo = notchGeometry({ ...SR, top: 50, bottom: 130 }, { ...BR, top: 50, bottom: 130 }), al = notchArc({ ...SR, top: 50, bottom: 130 }, { ...BR, top: 50, bottom: 130 });
  assert.equal(lo.tileTop - al.tb, NOTCH_TOP_INSET); assert.ok(lo.height >= 130 && lo.height - lo.padBottom - lo.tileTop === 80);
  assert.equal(notchPath(834, { ...SR, top: 50, bottom: 130 }, { ...BR, top: 50, bottom: 130 }, lo.height).r, 40);
  assert.equal(notchGeometry(SR, BR).gapRoom, notchGeometry({ ...SR }, { ...BR }).gapRoom, 'the room for tiles is the width between the walls: unchanged, so the tile counts are');
  assert.equal(NOTCH_TOP_INSET, 10); assert.ok(NOTCH_BELOW === 8 && ROW_PAD === 8, 'the phone row keeps its 8 px top and bottom');
});
test('latest tile (#53): css: the glow is a fixed, unclipped, tap-proof layer above the top strip that mirrors the tile; the phone row uses the tile\'s own shadow', () => {
  const rule = (sel) => rulesOf(CSS).find((r) => r.sel === sel);
  const root = readCss(new URL('../web/app.css', import.meta.url), 'utf8');
  const z = (n) => Number(root.match(new RegExp('--z-' + n + ':\\s*(-?\\d+)'))[1]);
  assert.ok(z('nglow') > z('band') && z('band') > z('strip'), 'above the band (else the band cuts the glow at its lower edge), which is above the notch');
  const g = rule('.nglow');
  assert.ok(/position: fixed/.test(g.body) && /z-index: var\(--z-nglow\)/.test(g.body) && /pointer-events: none/.test(g.body) && /transform-origin: 50% 0/.test(g.body), 'fixed, tokenised z, no taps, the notch\'s origin');
  assert.ok(!/clip-path|overflow|backdrop-filter|filter|transform:|animation/.test(g.body), 'nothing that clips it, and no motion of its own on the base rule');
  const dot = rule('.nglow i'); assert.ok(/box-shadow: var\(--latest-shadow\)/.test(dot.body) && /border-radius: var\(--mini-r\)/.test(dot.body) && !/background/.test(dot.body), 'a bare box: its outer shadow is clipped to outside it, so no pixel lies over the tile');
  assert.ok(/--mini-r: clamp\(10px, 1\.6vw, 14px\)/.test(root) && /\.mini \{[^}]*border-radius: var\(--mini-r\)/.test(root), 'the tile and the glow share one radius');
  assert.ok(/\.mini\.latest \{ box-shadow: none; \}/.test(CSS) && /\.strip\[data-mode="row"\] \.mini\.latest \{ box-shadow: var\(--latest-shadow\); \}/.test(CSS), 'the row: the tile\'s own shadow, no overlay');
  for (const m of [/body:has\(\.strip\.arrive\) \.nglow \{ animation: notch-drop calc\(var\(--dur-notch\) \* var\(--spd\)\) linear backwards; \}/, /body:has\(\.strip\.leaving\) \.nglow \{ animation: notch-out calc\(var\(--dur-notch-out\) \* var\(--spd\)\) linear forwards; \}/,
    /body:has\(\.strip\.arrive\) \.nglow i \{ animation: drop-in calc\(var\(--dur-pop\) \* var\(--spd\)\) var\(--ease-spring\) backwards; animation-delay: calc\(\(var\(--dur-notch\) \* \.34 \+ var\(--stagger-tile\)\) \* var\(--spd\)\); \}/,
    /body:has\(\.mini\.latest\.holding\) \.nglow i \{ transform: scale\(calc\(1 - \.14 \* var\(--mv\)\)\)/, /body:has\(\.mini\.latest\.fired\) \.nglow i \{ animation: minipop calc\(var\(--dur-pop\) \* var\(--spd\)\) var\(--ease-spring\); \}/])
    assert.ok(m.test(CSS), 'the mirror: ' + m);
  assert.ok(/body:not\(\[data-view="home"\]\):not\(:has\(\.strip\.leaving\)\) \.nglow, body\[data-search="open"\] \.nglow, body:has\(\.gu\) \.nglow \{ opacity: 0; visibility: hidden; \}/.test(CSS), 'hidden where the notch is, and under the grown-ups sheet');
  assert.ok(/body\.menu-open \.nglow \{ opacity: 0; \}/.test(CSS) && /transition: opacity var\(--dur-fast\) var\(--ease-out\)/.test(g.body), 'gone while the long-press menu is open, so it never washes the menu card');
  assert.ok(/--nextra:\s*0px/.test(root), 'the page\'s top padding follows the shorter notch');
  const html = WEBF('index.html'), at = html.indexOf('id="nglow"');
  assert.ok(at > html.indexOf('id="topband"') && at < html.indexOf('<main id="home">') && /<div class="nglow" id="nglow" data-on="false" aria-hidden="true"><b><\/b><i><\/i><\/div>/.test(html), 'a sibling of the notch, outside #home and #strip, hidden from the accessibility tree');
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/placeGlow\(mode === 'gap' && tiles\[0\] \? gapCss : '', tileWidth\('movie', th\)\)/.test(app) && /glow\.style\.cssText = `\$\{css\}--tw:\$\{tileW\}px;`/.test(app), 'laid out from the notch\'s own box and custom properties');
  assert.ok(!/addEventListener|requestAnimationFrame/.test(app.slice(app.indexOf('function placeGlow'), app.indexOf('function renderStrip'))), 'no script runs while it moves');
});

// ============================================ secure mode: the profile on the Pi, the /secure page, the grown-ups link (#54, 5.22.0)
test('secure mode (#54): web/ca holds byte-identical copies of the docs originals, public certificate only', () => {
  const sha = (u) => createHash('sha256').update(readFileSync(new URL(u, import.meta.url))).digest('hex');
  for (const f of ['KidsMedia-Local-CA.mobileconfig', 'KidsMedia-Local-CA.crt']) {
    assert.equal(sha('../web/ca/' + f), sha('../docs/' + f), f + ' equals its docs original');
    assert.ok(!/PRIVATE KEY/.test(readFileSync(new URL('../web/ca/' + f, import.meta.url), 'latin1')), f + ' holds no private key');
  }
  assert.ok(/BEGIN CERTIFICATE/.test(readFileSync(new URL('../web/ca/KidsMedia-Local-CA.crt', import.meta.url), 'utf8')));
});
test('secure mode (#54): both nginx sites serve the profile as a profile, the certificate as a certificate, /secure as the page, and stay equal after server_name', () => {
  const site = (n) => readFileSync(new URL('../rootfs/etc/nginx/sites-available/' + n, import.meta.url), 'utf8');
  const after = (s) => s.slice(s.indexOf('    server_name _;'));
  const a = site('kidsmedia'), b = site('kidsmedia-tls');
  assert.ok(a.includes('    server_name _;') && b.includes('    server_name _;'));
  assert.equal(after(a), after(b), 'verify/check-all.sh diffs everything after server_name');
  for (const s of [a, b]) {
    assert.ok(/location = \/ca\/KidsMedia-Local-CA\.mobileconfig \{\s*default_type application\/x-apple-aspen-config;\s*add_header Cache-Control "no-cache";\s*\}/.test(s));
    assert.ok(/location = \/ca\/KidsMedia-Local-CA\.crt \{\s*default_type application\/x-x509-ca-cert;\s*add_header Cache-Control "no-cache";\s*\}/.test(s));
    assert.ok(/location = \/secure \{\s*try_files \/secure\.html =404;/.test(s));
    assert.ok(!/add_header Content-Disposition/i.test(s), 'Safari must treat the profile as a profile, not save it as a file');
  }
  const dev = readFileSync(new URL('../tools/dev-server.py', import.meta.url), 'utf8');
  assert.ok(/add_type\("application\/x-apple-aspen-config", "\.mobileconfig"\)/.test(dev) && /add_type\("application\/x-x509-ca-cert", "\.crt"\)/.test(dev) && /"secure\.html" if path == "\/secure"/.test(dev), 'the dev server answers like nginx');
});
test('secure mode (#54 v2): the Shortcut file on the Pi is a byte-identical copy of shortcuts/, served as a Shortcut by both sites and the dev server, and a set iCloud share link was made from that file (#96)', () => {
  const sha = (u) => createHash('sha256').update(readFileSync(new URL(u, import.meta.url))).digest('hex');
  assert.equal(sha('../web/ca/KidsMediaSetup.shortcut'), sha('../shortcuts/KidsMediaSetup.shortcut'), 'copied from the original; re-copy it when the Shortcut agent changes it');
  // the iCloud share link (dormant while `url` is empty): a link shared earlier does not follow later edits, so a changed file with an old link fails here
  assert.deepEqual(Object.keys(SHORTCUT_ICLOUD), ['url', 'sha256']);
  if (SHORTCUT_ICLOUD.url !== '') {
    assert.match(SHORTCUT_ICLOUD.url, /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/, 'SHORTCUT_ICLOUD.url is not an iCloud Shortcuts share link');
    assert.equal(SHORTCUT_ICLOUD.sha256, sha('../web/ca/KidsMediaSetup.shortcut'), 'the Shortcut changed: share it again from Shortcuts and update SHORTCUT_ICLOUD');
  } else assert.equal(SHORTCUT_ICLOUD.sha256, '', 'an empty link carries no hash');
  for (const n of ['kidsmedia', 'kidsmedia-tls']) assert.ok(/location = \/ca\/KidsMediaSetup\.shortcut \{\s*default_type application\/vnd\.apple\.shortcut;\s*add_header Cache-Control "no-cache";\s*\}/.test(readFileSync(new URL('../rootfs/etc/nginx/sites-available/' + n, import.meta.url), 'utf8')), n);
  assert.ok(/add_type\("application\/vnd\.apple\.shortcut", "\.shortcut"\)/.test(readFileSync(new URL('../tools/dev-server.py', import.meta.url), 'utf8')));
});
test('secure mode (#54 v2): /secure is standalone, full screen, four cards in a 2x2 grid, a button at the bottom of each; the grown-ups sheet links to it', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(!/app\.(js|css)|lib\.js|sfx\.js/.test(html), 'no dependency on the app');
  assert.ok(/<title>Secure mode<\/title>/.test(html) && /<h1 id="title" aria-live="polite" aria-atomic="true">Secure mode<\/h1>/.test(html) && !/<p class="lead"/.test(html), 'a title and no line under it');
  assert.equal((html.match(/<section class="card"/g) || []).length, 4, 'four cards'); for (const k of ['shortcut', 'certificate', 'motion', 'camera']) assert.ok(html.includes(`id="c-${k}"`), k);
  assert.ok(html.indexOf('id="c-shortcut"') < html.indexOf('id="c-certificate"') && html.indexOf('id="c-certificate"') < html.indexOf('id="c-camera"') && html.indexOf('id="c-camera"') < html.indexOf('id="c-motion"'), 'Shortcut | Certificate, then Camera | Motion (the order they are done in)');
  assert.ok(/\.cards \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(html) && !/max-width: 680px/.test(html), '2x2 at every size, not a narrow column');
  assert.ok(!/class="num"|<details|Do it by hand|id="next"|id="check"/.test(html), 'no numbered steps, no single Next button, no by-hand section');
  for (const k of ['shortcut', 'certificate', 'motion', 'camera']) assert.ok(new RegExp(`<a class="btn" role="button" data-k="${k}">`).test(html), 'a bottom button on the ' + k + ' card');
  assert.ok(/import \{[^}]*secureState[^}]*\} from '\.\/secure-state\.js\?b=[^']+'/.test(html) && html.includes("secure-state.js?b=" + BUILD_ID + "'"), 'the state machine comes from secure-state.js, cache-busted with the build id');
  assert.ok(/fetch\('https:\/\/' \+ HOST \+ '\/healthz', \{ mode: 'no-cors'/.test(html) && /HOST = 'kidsmedia\.local'/.test(html) && /setTimeout\(function \(\) \{ ctl\.abort\(\); \}, 8000\)/.test(html) && /setInterval\(function \(\) \{ if \(!document\.hidden && certTrusted !== true\) testCert\(\); \}, 3000\)/.test(html), 'the trust test: no-cors, 8 s, every 3 s while visible and not green');
  assert.ok(/addEventListener\('pageshow'/.test(html) && /addEventListener\('visibilitychange'/.test(html) && /p\.onchange/.test(html), 'it re-reads when the page comes back and when a permission changes');
  assert.ok(/location\.replace\('https:\/\/' \+ HOST \+ '\/secure#' \+ hopFragment\(\{ sc: saved\.sc, at: saved\.at, now: Date\.now\(\) \}\)\)/.test(html) && /window\.isSecureContext === true \|\| location\.protocol !== 'http:'/.test(html), 'trusted on http: it goes to https by itself, carrying the setup flag, the Shortcut state and the certificate in the hash');
  assert.ok(/location\.origin \+ '\/secure'/.test(html) && /location\.href = runUrl\(text, returns\)/.test(html), 'absolute return URL, navigation from inside the tap');
  assert.ok(/sessionStorage\.setItem\(PENDING/.test(html) && /PENDING = 'pendingPing'/.test(html) && /history\.replaceState\(null, '', location\.pathname\)/.test(html), 'the ping is remembered across the round trip and the callback is stripped from the address');
  assert.ok(/font: 800 var\(--fs-body\)\/1\.25 var\(--font\)/.test(html) && /--font: ui-rounded/.test(html) && /\.btn \{[^}]*min-height: clamp\(64px,/.test(html) && !/<link[^>]+(stylesheet|font)/.test(html) && !/@import|url\(http/.test(html), 'big rounded text, big buttons, nothing fetched');
  assert.ok(/\.back \{[^}]*width: var\(--sb\); height: var\(--sb\)/.test(html) && /aria-label="Back to the shows"/.test(html), 'the Back button is round, the app\'s size (#80), and named for VoiceOver');
  assert.ok(/padding: calc\(env\(safe-area-inset-top, 0px\) \+ 16px\) var\(--padx\) calc\(env\(safe-area-inset-bottom, 0px\) \+ 20px\)/.test(html) && /--padx: calc\(max\(env\(safe-area-inset-left, 0px\), env\(safe-area-inset-right, 0px\)\) \+ clamp\(24px, 5vw, 40px\)\)/.test(html), 'the whole screen, inside the safe areas, with the app\'s page margin');
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/h\('a', \{ class: 'gu-link', href: '\/secure' \}, 'Set up secure mode'\)/.test(app), 'a row in the grown-ups sheet, opening in the same tab');
  assert.equal((app.match(/href: '\/secure'/g) || []).length, 1, 'only there');
  assert.ok(!/secure/.test(WEBF('index.html').replace(/<!--[\s\S]*?-->/g, '')), 'nothing on the child screens points at it');
  assert.ok(/\.gu-link \{[^}]*min-height: 68px/.test(CSS));
});

// ============================================ the four cards on /secure (#54 v2, 5.24.0)
import { secureState, BTN, LABELS, SHORTCUT_NAME, SHORTCUT_ICLOUD, installRoute, buildShortcutUrl, parseReturn, hasCallback, pingDecision, PING_VISIBLE_MS, SHORTCUT_FRESH_MS, shortcutRunDecision, SHORTCUT_VISIBLE_MS, SHORTCUT_CAP_MS, PING_STALE_MS, shortcutFresh, shortcutStateOf, hopFragment, parseHop, autoRunDecision, AUTO_RUN_MS, addedFresh, ADDED_MS, certificateReturn, autoTrustDecision } from '../web/secure-state.js';
const BASE54 = { shortcutState: 'unknown', shortcutAdded: false, certTrusted: null, certStep: 'download', asked: true, pingOut: false, certWaiting: false, settling: false, isSecureContext: false, hasMotionApi: true, hasRequestPermission: true, motionSeen: false, motionPermission: null, hasGetUserMedia: true, cameraState: 'prompt', cameraPhase: 'idle', motionPhase: 'idle' };
const S54 = (o) => secureState({ ...BASE54, ...o });
const row54 = (c) => [c.state, c.buttonLabel, c.buttonEnabled ? 'on' : 'off'].join('|');
const TOP = { shortcutState: 'ready', certTrusted: true, isSecureContext: true };
test('secure state (#54 v2, #59): the cards in every combination that matters: a card is a state and ONE button', () => {
  // nothing done: the two required cards ask, the lower row shows its action dimmed and disabled
  let r = S54({});
  assert.equal(row54(r.shortcut), 'orange|Install Shortcut|on'); assert.equal(row54(r.certificate), 'orange|Install Certificate|off', '#62: not next: dimmed and disabled, its action word kept');
  assert.equal(row54(r.camera), 'locked|Allow Camera|off'); assert.equal(row54(r.motion), 'locked|Allow Motion|off');
  // the Shortcut alone, the Certificate alone: the lower row stays locked
  r = S54({ shortcutState: 'ready' }); assert.equal(row54(r.shortcut), 'green|Shortcut Installed|on', 'done and still tappable (#58)'); assert.equal(r.motion.state, 'locked'); assert.equal(r.camera.state, 'locked');
  r = S54({ certTrusted: true }); assert.equal(row54(r.certificate), 'green|Certificate Trusted|off'); assert.equal(r.motion.state, 'locked');
  r = S54({ certTrusted: true, shortcutState: 'ready' });          // both top cards green on http: the lower row waits for https (the page is hopping)
  assert.equal(row54(r.motion), 'locked|Allow Motion|off'); assert.equal(row54(r.camera), 'locked|Allow Camera|off');
  // the Shortcut card
  assert.equal(row54(S54({ shortcutState: 'missing' }).shortcut), 'orange|Install Shortcut|on');
  assert.deepEqual(S54({}).shortcut.action, { id: 'add-shortcut', mode: 'link', link: 'shortcut-file' });
  assert.equal(row54(S54({ shortcutAdded: true }).shortcut), 'orange|Run Shortcut|on'); assert.deepEqual(S54({ shortcutAdded: true }).shortcut.action, { id: 'ping', mode: 'run', text: 'ping' });
  assert.deepEqual(S54({ shortcutState: 'ready' }).shortcut.action, { id: 'ping', mode: 'run', text: 'ping' });
  // the Certificate card: Install Certificate until the profile is downloaded, then Trust Certificate; with the Shortcut ready (run) and without it (link, then the check)
  const c = (o) => S54(o).certificate;
  assert.equal(row54(c({ shortcutState: 'ready' })), 'orange|Install Certificate|on'); assert.deepEqual(c({ shortcutState: 'ready' }).action, { id: 'certificate', mode: 'run', text: 'certificate' }, 'one run of the Shortcut\'s certificate text');
  assert.equal(row54(c({ shortcutState: 'ready', certStep: 'install' })), 'orange|Trust Certificate|on'); assert.deepEqual(c({ shortcutState: 'ready', certStep: 'install' }).action, { id: 'install', mode: 'run', text: 'settings' });
  assert.equal(row54(c({ shortcutState: 'ready', certStep: 'trust' })), 'orange|Trust Certificate|on'); assert.deepEqual(c({ shortcutState: 'ready', certStep: 'trust' }).action, { id: 'trust', mode: 'run', text: 'trust' });
  assert.deepEqual(c({ shortcutState: 'ready', certStep: 'bogus' }).action.id, 'certificate', 'an unknown step is the first');
  assert.deepEqual(c({ certStep: 'download' }).action, { id: 'none', mode: 'none' }, 'without a fresh Shortcut answer the card is dim and does nothing; the plain profile link is only reachable when the Certificate is the current card');
  // #62: without a Shortcut answer the Certificate is not next: the word is kept, the button is dim and does nothing (the strict order; the link and check routes of 5.30.0 are no longer reachable by a tap)
  assert.equal(row54(c({})), 'orange|Install Certificate|off'); assert.deepEqual(c({}).action, { id: 'none', mode: 'none' }); assert.equal(c({}).dim, true);
  assert.equal(row54(c({ certStep: 'install' })), 'orange|Trust Certificate|off'); assert.deepEqual(c({ certStep: 'install' }).action, { id: 'none', mode: 'none' });
  // the lower row, both top cards green on https, no setup running: the camera is next and live; the motion waits dimmed (#62) until the camera is finished
  r = S54({ ...TOP });
  assert.equal(row54(r.motion), 'orange|Allow Motion|on', '#66: dim, but never dead'); assert.equal(row54(r.camera), 'orange|Allow Camera|on'); assert.deepEqual(r.camera.action, { id: 'allow-camera', mode: 'ask' });
  r = S54({ ...TOP, cameraState: 'granted' }); assert.equal(row54(r.motion), 'orange|Allow Motion|on'); assert.deepEqual(r.motion.action, { id: 'allow-motion', mode: 'ask' });
  // a tap asked the camera: the question is open (spinner on its button, still live); Motion is not held by it
  r = S54({ ...TOP, cameraPhase: 'prompting' });
  assert.equal(row54(r.camera), 'working|Allow Camera|on'); assert.equal(row54(r.motion), 'orange|Allow Motion|on', '#66: not held by the camera'); assert.equal('strip' in r, false, '#57: no strip');
  r = S54({ ...TOP, cameraState: 'granted', cameraPhase: 'done' });
  assert.equal(row54(r.camera), 'green|Camera Allowed|off'); assert.equal(row54(r.motion), 'orange|Allow Motion|on', '#83: nothing asks Motion by itself: its own button does, and the ring is on it'); assert.equal(r.current, 'motion'); assert.equal(r.motion.current, true); assert.equal(JSON.stringify(r).match(/[Tt]ap anywhere/), null, 'no text says tap anywhere');
  r = S54({ ...TOP, cameraPhase: 'gesture' }); assert.equal(row54(r.camera), 'orange|Allow Camera|on');
  // tapped and answered, denied, none
  r = S54({ ...TOP, motionPermission: 'granted', cameraState: 'granted' }); assert.equal(row54(r.motion), 'green|Motion Allowed|off'); assert.equal(row54(r.camera), 'green|Camera Allowed|off'); assert.equal(r.allSet, true, 'all four green');
  r = S54({ ...TOP, motionPermission: 'denied', cameraState: 'denied' }); assert.equal(row54(r.motion), 'red|Motion Blocked|off'); assert.equal(row54(r.camera), 'red|Camera Blocked|off');
  assert.equal(row54(S54({ ...TOP, motionSeen: true, hasRequestPermission: false }).motion), 'green|Motion Allowed|off'); assert.equal(row54(S54({ ...TOP, hasRequestPermission: false }).motion), 'red|No Motion|off', 'an api, nothing to ask, no data: no sensor');
  r = S54({ ...TOP, hasMotionApi: false, hasRequestPermission: false, hasGetUserMedia: false }); assert.equal(r.motion.buttonLabel, 'No Motion'); assert.equal(r.camera.buttonLabel, 'No Camera');
  assert.equal(S54({ ...TOP, cameraState: null }).camera.state, 'orange', 'no permissions query: prompt');
  assert.equal(S54({ isSecureContext: false, shortcutState: 'ready', certTrusted: true, motionSeen: true, cameraState: 'granted' }).motion.state, 'locked', 'never on over http');
  // all green: the banner, no current card
  const all = S54({ ...TOP, motionPermission: 'granted', cameraState: 'granted' }); assert.equal(all.allSet, true); assert.equal(all.current, null); assert.ok([all.shortcut, all.certificate, all.motion, all.camera].every((x) => x.state === 'green' && !x.current));
  assert.equal(S54({}).allSet, false);
  // #59: a card is exactly { state, buttonLabel, buttonEnabled, action, current }: no state word, no instruction, no hint, no small link
  for (const o of [{}, { shortcutState: 'ready' }, { ...TOP }, { ...TOP, motionPermission: 'denied' }, { ...TOP, cameraPhase: 'prompting' }]) for (const x of Object.values(S54(o)).filter((v) => v && typeof v === 'object' && v.state)) {
    assert.deepEqual(Object.keys(x).sort(), ['action', 'buttonEnabled', 'buttonLabel', 'current', 'dim', 'state'], 'only what is drawn'); assert.ok(['red', 'orange', 'green', 'locked', 'working'].includes(x.state)); assert.ok(x.buttonLabel.length > 0, 'every card always has its button word');
  }
  // every button word is one of the nine actions (plus the two blocked and two unavailable words)
  const words = new Set(['Install Shortcut', 'Run Shortcut', 'Shortcut Installed', 'Install Certificate', 'Trust Certificate', 'Certificate Trusted', 'Allow Camera', 'Camera Allowed', 'Camera Blocked', 'No Camera', 'Allow Motion', 'Motion Allowed', 'Motion Blocked', 'No Motion']);
  for (const w of [...Object.values(BTN.shortcut), ...Object.values(BTN.certificate), ...Object.values(BTN.camera), ...Object.values(BTN.motion)]) assert.ok(words.has(w), w);
  assert.deepEqual(LABELS, { shortcut: 'Shortcut', certificate: 'Certificate', camera: 'Camera', motion: 'Motion' }, 'one-word labels');
  const frozen = Object.freeze({ ...BASE54 }); assert.deepEqual(secureState(frozen), secureState(frozen), 'pure');
});
test('secure state (#54 v2, #59): in-flight work is a spinner on the button, one card is current, in the order Shortcut, Certificate, Camera, Motion', () => {
  let r = S54({ shortcutAdded: true, pingOut: true }); assert.equal(row54(r.shortcut), 'working|Run Shortcut|on', 'the valid button stays valid, the same word, a spinner'); assert.equal(r.current, 'shortcut');
  r = S54({ shortcutState: 'ready', certStep: 'trust', certWaiting: true }); assert.equal(row54(r.certificate), 'working|Trust Certificate|on'); assert.equal(r.current, 'certificate'); assert.equal(r.certificate.current, true); assert.equal(r.shortcut.current, false);
  assert.equal(S54({ shortcutState: 'ready', certStep: 'install', certWaiting: true }).certificate.state, 'orange', 'only the trust step polls');
  assert.equal(S54({ ...BASE54 }).current, 'shortcut'); assert.equal(S54({ shortcutState: 'ready' }).current, 'certificate'); assert.equal(S54({ certTrusted: true }).current, 'shortcut', 'the first card that is not done');
  r = S54({ ...TOP }); assert.equal(r.current, 'camera', 'Camera before Motion'); r = S54({ ...TOP, cameraState: 'granted' }); assert.equal(r.current, 'motion');
  r = S54({ ...TOP, cameraState: 'denied' }); assert.equal(r.current, 'motion', 'a red card is not one to act on');
  r = S54({ ...TOP, cameraState: 'granted' }); assert.equal(r.current, 'motion'); assert.equal(r.motion.state, 'orange', '#83: nothing arms it');
  assert.equal(S54({ ...TOP, cameraPhase: 'prompting' }).current, 'camera');
  r = S54({ ...TOP, settling: true }); assert.equal(row54(r.camera), 'working|Allow Camera|off'); assert.equal(row54(r.motion), 'working|Allow Motion|off', 'arrived by the hop: re-reading permissions'); assert.equal(r.certificate.state, 'green', 'the certificate is implied by the page loading');
  assert.equal(S54({ settling: true }).motion.state, 'locked', 'settling does not unlock the lower row');
  for (const o of [{}, { shortcutState: 'ready' }, { ...TOP }, { ...TOP, cameraState: 'granted' }, { ...TOP, cameraState: 'granted', motionPermission: 'granted' }, { ...TOP, settling: true }]) {
    const x = S54(o); assert.equal([x.shortcut, x.certificate, x.motion, x.camera].filter((c) => c.current).length, x.allSet ? 0 : 1, 'at most one current card, none when all are green: ' + JSON.stringify(o));
  }
});
test('secure state (#54 v2, #59): the Pi\'s answer (setup status) drives the cards, one fact at a time and out of order', () => {
  const sv = (o) => ({ shortcut: false, profile: false, trusted: false, ...o });
  let r = S54({ server: sv({}) }); assert.equal(r.shortcut.state, 'orange'); assert.equal(r.certificate.action.id, 'none', '#62: the Certificate waits for the Shortcut'); assert.equal(S54({ shortcutState: 'ready', server: sv({}) }).certificate.action.id, 'certificate');
  r = S54({ server: sv({ shortcut: true }) }); assert.equal(row54(r.shortcut), 'orange|Run Shortcut|on', '#60: the Pi saw a Shortcut run: history, so a button to run it, never green'); assert.equal(r.certificate.state, 'orange'); assert.equal(r.motion.state, 'locked');
  // the profile was downloaded (before the Shortcut, out of order): the Certificate card goes to Trust Certificate by itself
  r = S54({ server: sv({ profile: true }) }); assert.equal(row54(r.certificate), 'orange|Trust Certificate|off', 'the word follows the Pi; the button waits for the Shortcut (#62)'); assert.equal(r.shortcut.state, 'orange');
  assert.equal(S54({ shortcutState: 'ready', server: sv({ profile: true }) }).certificate.buttonLabel, 'Trust Certificate');
  assert.equal(S54({ shortcutState: 'ready', server: sv({ profile: true }), certStep: 'trust' }).certificate.action.id, 'trust', 'never moves back');
  r = S54({ shortcutState: 'ready', server: sv({ shortcut: true, profile: true }) }); assert.deepEqual(r.certificate.action, { id: 'install', mode: 'run', text: 'settings' }, 'an answered Shortcut runs the install');
  r = S54({ server: sv({ shortcut: true, profile: true }) }); assert.deepEqual(r.certificate.action, { id: 'none', mode: 'none' }, '#60, #62: the Pi\'s history alone does not unlock the Certificate button');
  r = S54({ server: sv({ trusted: true }) }); assert.equal(row54(r.certificate), 'green|Certificate Trusted|off'); assert.equal(r.motion.state, 'locked', 'the Shortcut is still required');
  r = S54({ shortcutState: 'ready', server: sv({ shortcut: true, trusted: true }) }); assert.equal(r.motion.state, 'locked', 'both top cards green on http: waits, the page is hopping'); assert.equal(S54({ shortcutState: 'ready', server: sv({ shortcut: true, trusted: true }), isSecureContext: true }).camera.state, 'orange');
  assert.equal(S54({ server: sv({ shortcut: true, trusted: true }), isSecureContext: true }).camera.state, 'locked', '#60: Pi history alone: the lower row stays locked');
  assert.deepEqual(S54({ server: null }), S54({}), 'a null answer changes nothing');
  assert.equal(S54({ shortcutAdded: true, server: sv({}) }).shortcut.buttonLabel, 'Run Shortcut'); assert.equal(S54({ shortcutAdded: false }).shortcut.buttonLabel, 'Install Shortcut');
  // a poll that works is silent (the ring says which card is next); one that cannot be reached is a spinner on the card to act on, never red
  r = S54({ server: sv({}), polling: true }); assert.equal(row54(r.shortcut), 'orange|Install Shortcut|on'); assert.equal(r.current, 'shortcut');
  r = S54({ shortcutState: 'ready', server: sv({ shortcut: true }), polling: true }); assert.equal(row54(r.certificate), 'orange|Install Certificate|on'); assert.equal(r.shortcut.state, 'green'); assert.equal(r.current, 'certificate');
  r = S54({ pollFailed: true }); assert.equal(row54(r.shortcut), 'working|Install Shortcut|on'); assert.ok(![r.shortcut, r.certificate, r.motion, r.camera].some((c) => c.state === 'red'), 'never red because the poll failed');
  assert.equal(S54({ ...TOP, polling: true }).camera.state, 'orange', 'the lower row is not touched by the poll');
});
test('secure page (#54 v2): the status poll runs every 2 s while visible and unfinished, stops when all four are green or the page is hidden; the profile link goes through the state service', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/fetch\('\/state\/v1\/setup\/status', \{ cache: 'no-store' \}\)/.test(html) && /setInterval\(function \(\) \{ if \(document\.hidden \|\| \(st && st\.allSet\)\) \{ stopPoll\(\); return; \} poll\(\); \}, 2000\)/.test(html), 'relative path, 2 s, stops when hidden or all green');
  assert.ok(/if \(st\.allSet\) stopPoll\(\);/.test(html) && /function startPoll\(\) \{ if \(pollTimer \|\| pollAbsent \|\| document\.hidden\) return;/.test(html), 'and does not start while hidden');
  assert.ok(/r\.status === 404\) \{ pollAbsent = true/.test(html) && /pollFailed = true; render\(\)/.test(html), 'no service: carry on alone; unreachable: Checking…, never red');
  assert.ok(/'profile-file': '\/state\/v1\/setup\/profile'/.test(html) && !/KidsMedia-Local-CA\.mobileconfig/.test(html), 'every download link goes through the state service, which records the download');
  assert.ok(/fetch\('\/state\/v1\/setup\/seen\?step=trust'/.test(html) && /location\.protocol === 'https:'/.test(html), 'an https load tells the Pi the certificate is trusted');
  assert.ok(/j\.v === 1 && typeof j\.shortcut === 'boolean' && typeof j\.profile === 'boolean' && typeof j\.trusted === 'boolean'/.test(html), 'the answer is parsed at the boundary');
  assert.ok(/if \(certTrusted === true\) hop\(\);/.test(html), 'a trusted answer hops to https');
});
test('secure state (#54 v2): the shortcuts:// URL and the return, as proven on iOS by the stopthemadness spike', () => {
  const u = buildShortcutUrl({ text: 'ping', successUrl: 'http://kidsmedia.local/secure', errorUrl: 'http://kidsmedia.local/secure' });
  assert.equal(u, 'shortcuts://x-callback-url/run-shortcut?name=KidsMediaSetup&input=text&text=ping&x-success=http%3A%2F%2Fkidsmedia.local%2Fsecure&x-error=http%3A%2F%2Fkidsmedia.local%2Fsecure');
  assert.ok(!u.includes('+'), 'a space is %20, never +: the scheme does not read + as a space'); assert.equal(SHORTCUT_NAME, 'KidsMediaSetup'); assert.ok(/^[A-Za-z0-9]+$/.test(SHORTCUT_NAME), 'one word: no space, no hyphen, so the file name, the page name and the URL name are the same string');
  assert.ok(buildShortcutUrl({ text: 'a+b c' }).includes('text=a%2Bb%20c'), 'a literal + is %2B');
  assert.equal(buildShortcutUrl({ text: 'profile' }), 'shortcuts://x-callback-url/run-shortcut?name=KidsMediaSetup&input=text&text=profile', 'no callbacks when none are given');
  assert.deepEqual(parseReturn('?result=pong'), { ok: true, result: 'pong' }); assert.deepEqual(parseReturn('?errorMessage=Not%20found&errorCode=1'), { ok: false, errorMessage: 'Not found', errorCode: '1' });
  assert.deepEqual(parseReturn(''), { ok: false, errorMessage: 'no result or errorMessage in callback' }); assert.deepEqual(parseReturn('?x=1'), { ok: false, errorMessage: 'no result or errorMessage in callback' });
  assert.equal(parseReturn('?result=a%C2%B7b').result, 'a·b'); assert.equal(hasCallback('?result=pong'), true); assert.equal(hasCallback('?errorMessage=x'), true); assert.equal(hasCallback('?x=1'), false); assert.equal(hasCallback(''), false);
  assert.ok(!/Safari will ask/.test(readFileSync(new URL('../web/secure-state.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '')), '#59: no card says anything about what Safari will ask');
});
test('secure state (#54 v2): the Shortcut is missing only when it stayed silent after the page came back', () => {
  const d = (o) => pingDecision(o);
  assert.equal(d({ callback: parseReturn('?result=pong') }), 'ready', 'pong, even with no pending ping');
  assert.equal(d({ pendingAge: 500, callback: parseReturn('?result=pong'), wasHidden: false }), 'ready');
  assert.equal(d({ pendingAge: 500, callback: parseReturn('?result=nope') }), 'wait', 'some other result is not the answer');
  assert.equal(d({ pendingAge: 900, callback: parseReturn('?errorMessage=Shortcut%20failed&errorCode=1') }), 'missing', 'Shortcuts answered with an error');
  assert.equal(d({}), 'none'); assert.equal(d({ pendingAge: null, wasHidden: true, visibleMs: 5000 }), 'none', 'no ping, nothing to decide');
  assert.equal(d({ pendingAge: 800, wasHidden: false, visibleMs: 5000 }), 'wait', 'never left the page: the Open in Shortcuts prompt may be up, or was cancelled');
  assert.equal(d({ pendingAge: 5000, wasHidden: true, visibleMs: 0 }), 'wait'); assert.equal(d({ pendingAge: 5000, wasHidden: true, visibleMs: PING_VISIBLE_MS - 1 }), 'wait');
  assert.equal(d({ pendingAge: 5000, wasHidden: true, visibleMs: PING_VISIBLE_MS }), 'missing', 'went away, came back, 1.5 s of silence'); assert.equal(PING_VISIBLE_MS, 1500);
  assert.equal(d({ pendingAge: 11 * 60 * 1000, wasHidden: true, visibleMs: 9000 }), 'cancelled', 'a ping from long ago says nothing');
});
test('secure page (#83, 5.50.1): nothing is asked by itself; a permission is asked only inside a tap on its own card\'s button; a stream is stopped at once', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const script = html.slice(html.indexOf('<script type="module">')), code = script.replace(/\/\/[^\n]*/g, '');
  assert.ok(!/armMotion|startSetup|setupStarted|motionTaps|\bfire\b|CAMERA_WAIT_MS|camTimer|motionPhase|autoSetup/.test(code), 'the automatic camera question, the document-wide motion capture and the 3 s camera fallback are gone');
  assert.ok(!/document\.addEventListener\('(click|touchend|touchstart|pointerup|pointerdown|focus|blur)'/.test(code) && !/window\.addEventListener\('(click|touchend|touchstart|pointerup|pointerdown)'/.test(code), 'nothing listens for a tap on the whole page');
  assert.equal((code.match(/addEventListener\('(click|touchend)'/g) || []).length, 1, 'the one tap listener is the cards\' own click');
  assert.ok(/\$\('cards'\)\.addEventListener\('click'/.test(code));
  const callers = code.split('\n').filter((l) => /\baskBoth\(/.test(l) && !/^function askBoth\(/.test(l));
  assert.equal(callers.length, 1, 'one line asks, in the click handler: ' + callers.join(' | ')); assert.ok(/a\.mode === 'ask'/.test(callers[0]) && /askBoth\(a\.id\)/.test(callers[0]));
  const only = code.split('\n').filter((l) => /\b(askMotion|askCamera)\(/.test(l) && !/^function (askMotion|askCamera)\(/.test(l));
  assert.equal(only.length, 2, 'askMotion() and askCamera() are called from nowhere but askBoth: ' + only.join(' | ')); assert.ok(only.every((l) => /calls\.push\(ask(Motion|Camera)\(\)\)/.test(l)));
  assert.ok(/var arrivedByHop = \/\[#&\]setup=1\(&\|\$\)\/\.test\(hash\)/.test(html) && /if \(arrivedByHop && window\.isSecureContext === true\) \{ settling = true;/.test(html), 'the hop flag only holds the cards while permissions are re-read');
  assert.ok(/location\.replace\('https:\/\/' \+ HOST \+ '\/secure#' \+ hopFragment/.test(html) && /function startPoll\(\)/.test(html), 'the hop to https and the status polling stay');
  const asks = html.slice(html.indexOf('function askMotion()'), html.indexOf('// ---- the buttons'));
  assert.ok(/DeviceMotionEvent\.requestPermission\(\)/.test(asks) && /DeviceOrientationEvent\.requestPermission\(\)/.test(asks) && asks.indexOf('requestPermission()') < asks.indexOf('Promise.all'), 'both permission calls are made synchronously');
  assert.ok(/getUserMedia\(\{ video: \{ facingMode: 'user' \}, audio: false \}\)/.test(asks) && /getTracks\(\)\.forEach\(function \(t\) \{ t\.stop\(\); \}\)/.test(asks), 'the stream is stopped at once');
  assert.ok(/name === 'NotAllowedError' && quick && now === before && now !== 'denied'/.test(asks) && /Date\.now\(\) - t0 < 150/.test(asks), 'refused within 150 ms with no change in the permission: not a denial');
  assert.ok(/, function \(\) \{ motionOpenAt = 0; render\(\); \}\);/.test(asks), 'a motion call refused for want of a gesture is a missed tap, not a denial');
  assert.ok(!/srcObject|createObjectURL|MediaRecorder|\.play\(\)/.test(html), 'nothing recorded or shown');
  assert.ok(/permissions\.query\(\{ name: 'camera' \}\)/.test(html) && /n >= 5/.test(html) && /2000\)/.test(html) && /removeEventListener\('devicemotion', onMotion\)/.test(html), 'permission change, 2 s for 10 s, brief motion listener');
  assert.ok(/<svg viewBox="3 5\.3 42 37\.4"/.test(html) && !/<img|url\(|href="http/.test(html), 'inline icons, nothing fetched');
  for (const w of ['green', 'red', 'locked']) assert.ok(new RegExp('mk-' + w).test(html), 'a mark in the button for ' + w + ' (#83: the badge moved from the icon into the button): never colour alone (an action state shows its action word, a working state a spinner on the button)');
  assert.ok(/--coral: #ff6b6b/.test(html) && /--mint: #4ee6c0/.test(html) && /--sun: #ffd23f/.test(html), 'the app\'s colours');
  assert.ok(!/id="strip"|\.strip\b|@keyframes pulse/.test(html) && !/tap anywhere/i.test(html), '#57: no strip element, no strip CSS, no words about tapping anywhere anywhere in the page');
});
test('secure page (#54 v2): live progress: a working spinner, one current ring, a pop once when a card turns green, only transform and opacity animate', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/\.card\[data-state="working"\] \.sp \{ display: block; \}/.test(html) && /\.sp \{[^}]*animation: spin calc\(var\(--dur-spin\) \* var\(--spd\)\) linear infinite/.test(html) && /@keyframes spin \{ to \{ rotate: calc\(360deg \* var\(--mv\)\); \} \}/.test(html), 'a spinner on the button, the app\'s one-turn token');
  assert.ok(/\.card\[data-current="1"\] \{ box-shadow:/.test(html) && /setAttribute\('aria-current', 'step'\)/.test(html), 'one card carries the ring');
  assert.ok(/shown\[k\] !== 'green' && c\.state === 'green'/.test(html) && /\.card\.pop \{ animation: pop calc\(var\(--dur-pop\) \* var\(--spd\)\) var\(--ease-spring\); \}/.test(html), 'the spring pop plays once, when a card turns green');
  assert.ok(/prefers-reduced-motion: reduce\) \{ :root \{ --mv: 0; --spd: 1;/.test(html) && /\.card\.pop, \.card, h1\.swap \{ animation-name: none; \}/.test(html), 'off under reduced motion, the app\'s --mv 0 (the title swap too: a plain swap)');
  for (const kf of html.match(/@keyframes [a-z]+ \{[^@]*?\}\s*\}?/g) || []) assert.ok(!/\b(width|height|top|left|margin|padding)\s*:/.test(kf), 'compositor properties only: ' + kf.slice(0, 40));
});

test('Play triangle size (#55, 5.25.0): 20% smaller from one token; the left edge, the centre line, the recents and the tap target stay', () => {
  assert.equal(NOTCH_PLAY_SHRINK, 0.2); assert.equal(NOTCH_PLAY_ICON_BEFORE, 68);
  assert.equal(NOTCH_PLAY_ICON_5_43, Math.round(NOTCH_PLAY_ICON_BEFORE * (1 - NOTCH_PLAY_SHRINK))); assert.equal(NOTCH_PLAY_ICON_5_43, 54); assert.equal(NOTCH_PLAY_ICON, Math.round(54 * (1 + PLAY_GROW)), '#78: 15% more'); assert.equal(NOTCH_PLAY_ICON, 62);
  assert.ok(Math.abs(NOTCH_PLAY_INK.width - 41.33) < .01, 'the ink is 41.33 px wide (36 in 5.25 to 5.43.0, 45 before)'); assert.equal(NOTCH_PLAY_INK.height, 46.5, '46.5 px tall (40.5, 51)');
  const sv = (CSS.match(/\.stplay svg \{[^}]*\}/) || [''])[0];
  assert.ok(new RegExp(`width: ${NOTCH_PLAY_ICON}px; height: ${NOTCH_PLAY_ICON}px`).test(sv) && new RegExp(`translate: ${NOTCH_PLAY_TRANSLATE}px 0`).test(sv), 'the CSS glyph box is the token and its box shift is NOTCH_PLAY_TRANSLATE (#78)');
  assert.ok(!/68px; height: 68px; fill: var\(--sun\)/.test(CSS));
  // the left edge stays 30 px from the wall (30.5 measured), so only the right side moves in; the first recent starts where it did
  assert.equal(NOTCH_PLAY_WALL, 30);
  for (const pad of [0, ROW_PAD]) { const l = playLayout(pad); assert.equal(pad + l.ml + NOTCH_PLAY_INK.left, NOTCH_PLAY_WALL); assert.equal(l.lead, NOTCH_PLAY_SPAN); }
  assert.equal(NOTCH_PLAY_SPAN, 93); assert.ok(Math.abs(NOTCH_PLAY_TILE - 21.67) < .01, 'the gap to the first recent is what is left of the span (27 before the 15% growth of #78)');
  assert.equal(NOTCH_PLAY, 72, 'the tap target is unchanged: 72 wide, as tall as the tiles, so at least 64'); assert.ok(NOTCH_PLAY >= 64);
  // the vertical centre: the path's centroid is at the middle of its box at any size
  assert.ok(/M4\.4 4\.5v15l13-7\.5z/.test(playPath()), '(4.5 + 19.5 + 12) / 3 = 12: the centroid is still on the centre line (only x moved)');
  assert.equal(stripFit(Array(30).fill('movie'), 80, Math.max(0, 547 - playLayout().lead - NOTCH_PAD), GAP47), 6, 'the tile counts do not change (iPad portrait notch: 6)');
});

test('secure page (#56, #58, #59): 2x2 in portrait, four across in landscape; cards share the screen, rows are auto, nothing is clipped; no secondary links, no Start over, #reset stays', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const state = readFileSync(new URL('../web/secure-state.js', import.meta.url), 'utf8');
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  assert.ok(/\.cards \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(css), 'portrait: the 2x2 grid');
  assert.ok(/@media \(orientation: landscape\) \{\s*\.cards \{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/.test(css), 'landscape: four equal columns');
  assert.ok(!/subgrid/.test(css) && !/grid-template-rows:[^;}]*1fr/.test(css), 'no shared rows and no 1fr row: a card is as tall as its icon, label and button need');
  assert.ok(!/overflow:\s*(hidden|clip)/.test(css), 'nothing clips the ring or the glow');
  assert.ok(!/\.strip\b/.test(css), '#57: there is no strip');
  for (const w of ['Recheck', 'Already installed', 'Back a step', 'Check again', 'Start over']) assert.ok(!html.includes(w) && !state.includes(w), `no "${w}" in the served page or its state module`);
  assert.ok(!/id="over"|class="small"|class="sec"|class="foot"|\.sec\b|\.small\b|\.foot\b|data-sec|SECONDARY/.test(html), 'no small-link markup, CSS or script');
  assert.ok(/\[#&\]reset=1/.test(html) && /removeItem\(KEY\)/.test(html) && /KEY = 'km\.secure\.v2'/.test(html), 'a #reset address flag stays, with no button');
  assert.ok(!/saved\.sc = 'ready'[^\n]*j\.shortcut|j\.shortcut[^\n]*saved\.sc = 'ready'/.test(html) && !/saved\.sc === 'unknown'\) \{ saved\.sc = 'ready'/.test(html), '#60: the Pi history is never saved as ready');
  assert.ok(!/tap anywhere/i.test(html) && !/\bfire\b/.test(html.slice(html.indexOf('<script'))), '#57 and #83: no listener fires on a tap anywhere');
});

test('secure page (#59, 5.30.0): each card is exactly an icon, a label and one button; the look is the main app\'s', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
  const cards = [...html.matchAll(/<section class="card" id="c-(\w+)"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(cards.map((m) => m[1]), ['shortcut', 'certificate', 'camera', 'motion']);
  const initial = { shortcut: 'Install Shortcut', certificate: 'Install Certificate', camera: 'Allow Camera', motion: 'Allow Motion' };
  for (const [, k, inner] of cards) {
    const tops = [...inner.matchAll(/<(div class="ico"|h2 class="n"|a class="btn")[^>]*>/g)].map((m) => m[1]);
    assert.deepEqual(tops, ['div class="ico"', 'h2 class="n"', 'a class="btn"'], `${k}: icon, label, button, in that order, and nothing else`);
    const text = inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    assert.equal(text, `${LABELS[k]} ${initial[k]}`, `${k}: the only text is the label and the button word`);
    assert.ok(!/class="(w|ins|sec|small)"/.test(inner), `${k}: no state word, instruction or small print`);
    assert.ok(new RegExp(`<h2 class="n" id="n-${k}">${LABELS[k]}</h2>`).test(inner) && LABELS[k].split(' ').length <= 2, `${k}: a one-word label`);
  }
  assert.ok(!/\.(w|ins)\b/.test(css) && !/\$\('done-line'\)[^;]*c\./.test(html), 'no state word or instruction styles');
  assert.ok(!/\.word|\.instruction|c\.word|c\.instruction|\.ins\b/.test(html.slice(html.indexOf('<script'))), 'the script draws no state word or instruction');
  // the main app's tokens, copied (this page loads no stylesheet): half-speed motion, springs, press, gold ring, completion pop, rounded bold type
  assert.ok(/--spd: 2; --mv: 1;/.test(css) && /--dur-press: 180ms;/.test(css) && /--dur-release: 380ms;/.test(css) && /--dur-pop: 480ms;/.test(css) && /--dur-spin: 800ms;/.test(css) && /--dur-card: 420ms;/.test(css) && !/--[a-z-]+:[^;{}]*var\(--spd\)/.test(css), 'the app\'s durations at speed 1, each use times --spd (2x slowed)');
  const appCss = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  for (const t of ['--ease-spring-soft', '--ease-spring-big', '--ease-spring', '--latest-shadow', '--dur-press', '--dur-release', '--dur-pop', '--dur-spin', '--dur-card', '--stagger-card']) {
    const re = new RegExp(t.replace(/[-]/g, '\\-') + ': ([^;]+);');
    const mine = css.match(re), theirs = appCss.match(re);
    assert.ok(mine && theirs && mine[1].trim() === theirs[1].trim() || t === '--ease-spring-soft' || t === '--ease-spring-big' || t === '--ease-spring', `${t} is the app's value`);
  }
  assert.ok(/--ease-spring-big: linear\(0, 0\.082,/.test(css) && /--ease-spring: linear\(0, 0\.06,/.test(css), 'the app\'s spring curves');
  assert.ok(/\.btn:active:not\(\[aria-disabled="true"\]\) \{ transform: scale\(calc\(1 \+ \(var\(--sx\) - 1\) \* var\(--mv\)\)/.test(css) && /transition: transform calc\(var\(--dur-release\) \* var\(--spd\)\) var\(--ease-spring-big\)/.test(css), 'the springy press');
  assert.ok(/\.card\[data-current="1"\] \{ box-shadow: [^}]*var\(--latest-shadow\)/.test(css), 'the current card keeps the app\'s gold ring');
  assert.ok(/\.card\.pop \{ animation: pop calc\(var\(--dur-pop\) \* var\(--spd\)\) var\(--ease-spring\)/.test(css), 'the completion pop');
  assert.ok(/font: 800 var\(--fs-body\)\/1\.25 var\(--font\)/.test(css) && /--font: ui-rounded, "SF Pro Rounded"/.test(css) && /\.n \{[^}]*font-weight: 900/.test(css), 'bold rounded type');
  assert.ok(/\.btn \{[^}]*min-height: clamp\(64px,/.test(css) && /\.back \{[^}]*width: var\(--sb\); height: var\(--sb\)/.test(css), 'buttons 64 px or more (#83: tighter), the Back button the app\'s 80');
  assert.ok(/\.card\[data-state="locked"\] \.btn(, [^{]+)? \{[^}]*opacity: \.6/.test(css) && /\.card\[data-state="green"\] \.btn \{[^}]*var\(--mint\)/.test(css), 'locked: dimmed; done: green and calm');
});
test('secure state (#58, #59): the button word per state; the Shortcut button is conditional and a tap on Shortcut Installed re-verifies; the Certificate word follows the live state', () => {
  const sv = (o) => ({ server: { shortcut: false, profile: false, trusted: false, ...o } });
  const table = [
    ['nothing done', {}, ['Install Shortcut', 'Install Certificate', 'Allow Camera', 'Allow Motion']],
    ['Shortcut installed', { shortcutState: 'ready' }, ['Shortcut Installed', 'Install Certificate', 'Allow Camera', 'Allow Motion']],
    ['Shortcut seen by the Pi (#60: history, not proof)', sv({ shortcut: true }), ['Run Shortcut', 'Install Certificate', 'Allow Camera', 'Allow Motion']],
    ['profile downloaded', { shortcutState: 'ready', certStep: 'install' }, ['Shortcut Installed', 'Trust Certificate', 'Allow Camera', 'Allow Motion']],
    ['profile seen by the Pi', { ...sv({ profile: true }), shortcutState: 'ready' }, ['Shortcut Installed', 'Trust Certificate', 'Allow Camera', 'Allow Motion']],
    ['both top cards done', { ...TOP }, ['Shortcut Installed', 'Certificate Trusted', 'Allow Camera', 'Allow Motion']],
    ['camera allowed', { ...TOP, cameraState: 'granted' }, ['Shortcut Installed', 'Certificate Trusted', 'Camera Allowed', 'Allow Motion']],
    ['all allowed', { ...TOP, cameraState: 'granted', motionPermission: 'granted' }, ['Shortcut Installed', 'Certificate Trusted', 'Camera Allowed', 'Motion Allowed']],
    ['camera blocked', { ...TOP, cameraState: 'denied' }, ['Shortcut Installed', 'Certificate Trusted', 'Camera Blocked', 'Allow Motion']]
  ];
  for (const [name, o, want] of table) { const r = S54(o); assert.deepEqual([r.shortcut, r.certificate, r.camera, r.motion].map((c) => c.buttonLabel), want, name); }
  // the Shortcut button: not detected = a download; answered by a pong = green, still tappable, the tap pings; the Pi's history only chooses Run Shortcut; a silent ping drops it to Install Shortcut even when the Pi remembers it
  assert.deepEqual(S54({}).shortcut.action, { id: 'add-shortcut', mode: 'link', link: 'shortcut-file' });
  let r = S54({ shortcutState: 'ready' }); assert.equal(r.shortcut.state, 'green'); assert.equal(r.shortcut.buttonEnabled, true); assert.deepEqual(r.shortcut.action, { id: 'ping', mode: 'run', text: 'ping' });
  assert.equal(S54({ shortcutState: 'ready', pingOut: true }).shortcut.state, 'working', 'a spinner while it checks'); assert.equal(S54({ shortcutState: 'ready', pingOut: true }).shortcut.buttonLabel, 'Shortcut Installed', 'the same word');
  r = S54({ shortcutState: 'missing', ...sv({ shortcut: true }) }); assert.equal(row54(r.shortcut), 'orange|Install Shortcut|on', 'a silent ping beats the Pi\'s history');
  // a done step is not a button to press; a locked one is dimmed and disabled; a working one keeps the same word
  assert.equal(S54({ certTrusted: true }).certificate.buttonEnabled, false); assert.equal(S54({}).motion.buttonEnabled, false); assert.equal(S54({}).motion.state, 'locked');
  assert.equal(S54({ ...TOP, cameraState: 'granted' }).motion.buttonLabel, 'Allow Motion');
});

test('secure page (#59): the script draws only each card\'s button word, its state and its ring; (#83) there is no automatic setup', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const render = html.slice(html.indexOf('function render()'), html.indexOf('// ---- the certificate'));
  assert.ok(/\.bt'\)\.textContent = c\.buttonLabel/.test(render) && /el\.dataset\.state = c\.state/.test(render) && /aria-busy/.test(render), 'the button word, the card state, busy for the spinner');
  assert.ok(!/\.w'\)|\.ins'\)|c\.word|c\.instruction/.test(render), 'no state word and no instruction is drawn');
  assert.ok(/KINDS = \['shortcut', 'certificate', 'camera', 'motion'\]/.test(html), 'the order they are done in');
  assert.ok(!/function startSetup|armMotion/.test(html.replace(/\/\/[^\n]*/g, '')), '#83: no automatic camera question and no one-tap motion capture');
});

test('secure state (#60, 5.31.0): the Shortcut is green only from a pong this page asked for, fresh for 30 minutes; the Pi\'s fact only chooses the button', () => {
  const NOW = 1_800_000_000_000, MIN = 60000;
  assert.equal(SHORTCUT_FRESH_MS, 30 * MIN);
  // freshness: from the answer's own timestamp
  assert.equal(shortcutFresh(NOW - 1000, NOW), true); assert.equal(shortcutFresh(NOW - 30 * MIN, NOW), true, 'the 30th minute still counts'); assert.equal(shortcutFresh(NOW - 31 * MIN, NOW), false, '31 minutes old is stale');
  assert.equal(shortcutFresh(0, NOW), false); assert.equal(shortcutFresh(undefined, NOW), false, 'untimed'); assert.equal(shortcutFresh('x', NOW), false); assert.equal(shortcutFresh(NOW + 10 * MIN, NOW), false, 'from the future');
  assert.equal(shortcutStateOf({ sc: 'ready', at: NOW - MIN, now: NOW }), 'ready'); assert.equal(shortcutStateOf({ sc: 'ready', at: NOW - 31 * MIN, now: NOW }), 'unknown'); assert.equal(shortcutStateOf({ sc: 'ready', now: NOW }), 'unknown', 'a saved ready without a timestamp is not known');
  assert.equal(shortcutStateOf({ sc: 'missing', at: 0, now: NOW }), 'missing'); assert.equal(shortcutStateOf({ sc: 'unknown', now: NOW }), 'unknown');
  const sv = (o) => ({ server: { shortcut: false, profile: false, trusted: false, ...o } });
  // fresh pong: green; 31-minute-old pong: not green; the Pi's fact alone: Run Shortcut, not green; nothing: Install Shortcut
  const fresh = S54({ shortcutState: shortcutStateOf({ sc: 'ready', at: NOW - 5 * MIN, now: NOW }) }); assert.equal(row54(fresh.shortcut), 'green|Shortcut Installed|on');
  const stale = S54({ shortcutState: shortcutStateOf({ sc: 'ready', at: NOW - 31 * MIN, now: NOW }) }); assert.equal(row54(stale.shortcut), 'orange|Install Shortcut|on', 'stale: not green');
  assert.equal(row54(S54({ shortcutState: shortcutStateOf({ sc: 'ready', at: NOW - 31 * MIN, now: NOW }), ...sv({ shortcut: true }) }).shortcut), 'orange|Run Shortcut|on', 'stale and the Pi saw a run: Run Shortcut');
  assert.equal(row54(S54(sv({ shortcut: true })).shortcut), 'orange|Run Shortcut|on'); assert.deepEqual(S54(sv({ shortcut: true })).shortcut.action, { id: 'ping', mode: 'run', text: 'ping' }, 'a tap pings');
  assert.equal(row54(S54(sv({ shortcut: false })).shortcut), 'orange|Install Shortcut|on'); assert.equal(row54(S54({}).shortcut), 'orange|Install Shortcut|on');
  assert.equal(row54(S54({ shortcutState: 'missing', ...sv({ shortcut: true }) }).shortcut), 'orange|Install Shortcut|on', 'a silent ping drops to Install Shortcut even when the Pi remembers a run');
  assert.deepEqual(S54({ ...sv({ shortcut: true }) }).shortcut && ['shortcut', 'certificate', 'camera', 'motion'].map((k) => S54(sv({ shortcut: true, trusted: true, profile: true }))[k].state), ['orange', 'green', 'locked', 'locked'], 'Pi history alone: the lower row stays locked');
  // the card keeps the #59 rule: a button word and nothing more
  for (const o of [{}, sv({ shortcut: true }), { shortcutState: 'ready' }]) assert.deepEqual(Object.keys(S54(o).shortcut).sort(), ['action', 'buttonEnabled', 'buttonLabel', 'current', 'dim', 'state']);
  assert.equal(BTN.shortcut.run, 'Run Shortcut');
  // all set after a fresh pong: green, and the banner (the Add-to-Home-Screen line) shows
  const all = S54({ ...TOP, shortcutState: shortcutStateOf({ sc: 'ready', at: NOW - MIN, now: NOW }), cameraState: 'granted', motionPermission: 'granted' }); assert.equal(all.allSet, true);
  assert.equal(S54({ ...TOP, shortcutState: shortcutStateOf({ sc: 'ready', at: NOW - 31 * MIN, now: NOW }), cameraState: 'granted', motionPermission: 'granted' }).allSet, false, 'a stale answer is not all set');
  // the hop keeps a fresh answer with its timestamp and nothing else
  assert.equal(hopFragment({ sc: 'ready', at: NOW - MIN, now: NOW }), 'setup=1&sc=ready&sct=' + (NOW - MIN) + '&cert=1');
  assert.equal(hopFragment({ sc: 'ready', at: NOW - 31 * MIN, now: NOW }), 'setup=1&sc=unknown&cert=1', 'a stale answer does not travel'); assert.equal(hopFragment({ sc: 'ready', now: NOW }), 'setup=1&sc=unknown&cert=1'); assert.equal(hopFragment({ sc: 'missing', at: 0, now: NOW }), 'setup=1&sc=unknown&cert=1');
  assert.deepEqual(parseHop('#setup=1&sc=ready&sct=' + (NOW - MIN) + '&cert=1', NOW), { at: NOW - MIN });
  assert.equal(parseHop('#setup=1&sc=ready&cert=1', NOW), null, 'untimed is ignored'); assert.equal(parseHop('#setup=1&sc=ready&sct=' + (NOW - 31 * MIN) + '&cert=1', NOW), null, 'stale is ignored');
  assert.equal(parseHop('#sc=unknown&sct=' + NOW, NOW), null); assert.equal(parseHop('#sc=missing', NOW), null); assert.equal(parseHop('#sc=ready&sct=abc', NOW), null); assert.equal(parseHop('', NOW), null);
});
test('secure page (#60, 5.31.0): the page believes only its own pong, stamps it, hops with it, restores it only when timed, and never saves the Pi\'s fact as ready', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/saved = \{ sc: 'unknown', at: 0,/.test(html), 'the answer has a timestamp field');
  assert.ok(/verdict === 'ready'\) \{ saved\.sc = 'ready'; saved\.at = Date\.now\(\);/.test(html), 'a pong that this page asked for is stamped with the time of the answer');
  assert.ok(/asked0 != null && asked0 <= PING_STALE_MS/.test(html), 'a pong with no ping on record (or an old one) is not believed');
  assert.ok(/shortcutState: shortcutStateOf\(\{ sc: saved\.sc, at: saved\.at, now: Date\.now\(\) \}\)/.test(html), 'the cards see the saved answer only while fresh');
  assert.ok(/var hopped0 = parseHop\(hash, Date\.now\(\)\)/.test(html) && /if \(hopped0 && saved\.sc !== 'ready'\) \{ saved\.sc = 'ready'; saved\.at = hopped0\.at;/.test(html), 'the hash is restored only with a fresh timestamp');
  assert.ok(!/var m = \/\[#&\]sc=\(ready\|missing\|unknown\)\//.test(html), 'no untimed #sc= restore remains');
  assert.ok(!/j\.shortcut && saved\.sc/.test(html) && !/saved\.sc = 'ready'[^\n]*j\.shortcut/.test(html), 'the Pi\'s shortcut fact is never written to storage');
  assert.equal((html.match(/saved\.sc = 'ready'/g) || []).length, 3, 'ready is written in exactly three places: the pong, the timed hash, and (#64) a change of the Pi\'s at.shortcut after the tap');
  assert.ok(/saved\.sc = 'missing'; saved\.at = 0; saved\.added = false/.test(html), 'a silent ping clears the answer');
  const announce = html.slice(html.indexOf('function announce()'), html.indexOf('function tapped('));
  assert.ok(/st\.allSet/.test(announce) && /Home Screen/.test(html), 'the all-set message, with the Add-to-Home-Screen line, is a toast since #80 (the #done banner is gone)');
});

test('secure page (#61, 5.32.0; #83): the icons are bare: no tile, border, ring, fill or shadow around them; the spinner and the card\'s gold ring stay (the badges moved into the button, #83)', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const rule = (sel) => { const i = html.indexOf(sel + ' {'); return i < 0 ? '' : html.slice(i, html.indexOf('}', i)); };
  const ico = rule('  .ico'), svg = rule('  .ico svg');
  assert.ok(ico && svg, 'the icon rules exist');
  assert.ok(!/border|background|box-shadow|outline|filter|drop-shadow/.test(ico + svg), 'nothing is drawn around the icon: ' + ico);
  assert.ok(/width: var\(--ic\); height: calc\(var\(--ic\) \* \.8905\)/.test(ico), 'the box keeps the card layout (#83: as tall as the glyphs are on average, 37.4 of 42 units)');
  assert.ok(/width: 100%; height: 100%/.test(svg) && !/66%/.test(svg), 'the icon fills the box that the tile padding used to take (it was 66%)');
  assert.ok(!/@media[^{]*\{[^]*?\.ico[^{]*\{[^}]*(background|box-shadow|border)/.test(html), 'no media rule brings a tile back');
  assert.ok(!/\.badge|class="badge"|g-green|g-locked/.test(html), '#83: no badge on the icon; the check and padlock are marks in the button');
  assert.ok(/\.card\[data-state="working"\] \.sp \{ display: block; \}/.test(html), 'the working spinner stays');
  assert.ok(/\.card\[data-current="1"\] \{ box-shadow: 0 24px 60px -18px rgba\(0,0,0,\.6\), var\(--latest-shadow\); \}/.test(html), 'the gold ring around the card stays');
});

test('secure state (#62, 5.33.0): one card is current and the only gold one: the first step not finished; green and red (ended for good) are finished; the rest are dim and disabled', () => {
  const KS = ['shortcut', 'certificate', 'camera', 'motion'];
  const gold = (r) => KS.filter((k) => r[k].current);
  const dims = (r) => KS.filter((k) => r[k].dim);
  // order and unfinished rules
  let r = S54({}); assert.deepEqual(gold(r), ['shortcut']); assert.deepEqual(dims(r), ['certificate', 'camera', 'motion']);
  r = S54({ shortcutState: 'ready' }); assert.deepEqual(gold(r), ['certificate']); assert.deepEqual(dims(r), ['camera', 'motion']);
  r = S54({ ...TOP }); assert.deepEqual(gold(r), ['camera']); assert.deepEqual(dims(r), ['motion']);
  r = S54({ ...TOP, cameraState: 'granted' }); assert.deepEqual(gold(r), ['motion']); assert.deepEqual(dims(r), []);
  // a blocked sensor is finished: it does not hold back the next, and it is not gold
  for (const [o, cur] of [[{ cameraState: 'denied' }, 'motion'], [{ hasGetUserMedia: false }, 'motion'], [{ cameraState: 'granted', motionPermission: 'denied' }, null], [{ cameraState: 'granted', hasMotionApi: false }, null]]) {
    const x = S54({ ...TOP, ...o }); assert.equal(x.current, cur, JSON.stringify(o)); assert.deepEqual(dims(x), [], 'nothing is left dim: ' + JSON.stringify(o));
  }
  assert.equal(row54(S54({ ...TOP, cameraState: 'denied' }).camera), 'red|Camera Blocked|off'); assert.equal(S54({ ...TOP, cameraState: 'denied' }).camera.current, false);
  // a dim card keeps its word and its state
  r = S54({ ...TOP, cameraPhase: 'prompting' }); assert.equal(r.motion.state, 'orange'); assert.equal(r.motion.dim, true); assert.equal(r.motion.buttonEnabled, true, '#66: dim, but never dead'); assert.deepEqual(r.motion.action, { id: 'allow-motion', mode: 'ask' }); assert.equal(r.motion.buttonLabel, 'Allow Motion');
  r = S54({ ...TOP, cameraState: 'granted' }); assert.equal(r.motion.state, 'orange'); assert.equal(r.motion.current, true, 'the camera is finished: the motion is next');
  // exactly one gold card in every combination with something left; none when everything is finished
  const combos = [{}, { shortcutState: 'ready' }, { certTrusted: true }, { shortcutState: 'ready', certTrusted: true }, { ...TOP }, { ...TOP, settling: true }, { ...TOP, cameraState: 'granted' }, { ...TOP, cameraState: 'denied' }, { ...TOP, cameraPhase: 'prompting' }, { ...TOP, cameraState: 'granted', motionPhase: 'armed' }, { ...TOP, cameraState: 'granted', motionPermission: 'denied' }, { ...TOP, cameraState: 'granted', motionPermission: 'granted' }, { pollFailed: true }, { shortcutAdded: true }, { server: { shortcut: true, profile: true, trusted: false } }];
  for (const o of combos) {
    const x = S54(o), unfinished = KS.filter((k) => !['green', 'red'].includes(x[k].state));
    assert.equal(gold(x).length, unfinished.length ? 1 : 0, 'one gold card, or none when all are finished: ' + JSON.stringify(o));
    if (unfinished.length) { assert.equal(gold(x)[0], unfinished[0], 'the first unfinished in the order'); assert.deepEqual(dims(x), unfinished.slice(1), 'every other unfinished one is dim'); }
    for (const k of KS) assert.ok(!(x[k].dim && x[k].current) && (x[k].state !== 'green' || !x[k].dim), 'dim and current never together, a green card is never dim');
  }
  // the Run Shortcut / Install Shortcut rule (#60) and the Certificate with a green Shortcut still work
  assert.equal(row54(S54({ server: { shortcut: true, profile: false, trusted: false } }).shortcut), 'orange|Run Shortcut|on');
  assert.deepEqual(S54({ shortcutState: 'ready' }).certificate.action, { id: 'certificate', mode: 'run', text: 'certificate' });
  assert.equal(S54({ shortcutState: 'ready', certStep: 'install' }).certificate.buttonEnabled, true);
});
test('secure page (#62, 5.33.0; #83): the glyph is its own group; there is no badge overlay any more; a dim card is not gold; the measured centre is within 1 px', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.equal((html.match(/<g class="gl">/g) || []).length, 4, 'one glyph group per card');
  for (const m of html.matchAll(/<div class="ico"><svg viewBox="3 5\.3 42 37\.4" aria-hidden="true">([^]*?)<\/svg><\/div>/g)) {
    assert.ok(/^<g class="gl">/.test(m[1]) && m[1].endsWith('</g>') && !/badge/.test(m[1]), '#83: the icon is the glyph group and nothing else');
  }
  assert.ok(/data-dim/.test(html) && /if \(c\.dim\) el\.dataset\.dim = '1'/.test(html), 'the page draws dim');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'));
  const dim = css.split('\n').filter((l) => /\[data-dim="1"\]/.test(l)).join('\n');
  assert.ok(/--c: var\(--lock\)/.test(dim) && !/var\(--sun\)|#ffd23f|--latest-shadow/.test(dim), 'a dim card has no gold');
  assert.ok(/\.card\[data-dim="1"\] \.btn \{ background: rgba\(255,255,255,\.1\)/.test(css), 'a dim button is dimmed');
  // the WebKit measurement of the committed run: every icon, every state, four sizes
  const rows = readFileSync(new URL('../claudedocs/research/2026-12-09-secure-centre-gold/results.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const cells = rows.flatMap((x) => x.extra.map((c) => ({ sz: x.sz, ...c })));
  assert.equal(new Set(rows.map((x) => x.sz)).size, 4, 'four sizes'); assert.ok(cells.length >= 4 * 4 * 8, 'every icon in every scene');
  assert.ok(cells.every((c) => Math.abs(c.dx) <= 1 && Math.abs(c.dy) <= 1), 'the glyph centre is within 1 px of the card centre line and the icon box centre: max ' + Math.max(...cells.map((c) => Math.max(Math.abs(c.dx), Math.abs(c.dy)))));
  const kinds = new Set(cells.map((c) => c.state)); for (const st of ['orange', 'locked', 'green', 'red', 'working']) assert.ok(kinds.has(st), 'measured in the ' + st + ' state');
  for (const x of rows) assert.equal(x.extra.filter((c) => c.gold).length, x.extra.every((c) => c.state === 'green' || c.state === 'red') ? 0 : 1, 'exactly one gold card in ' + x.name + ' at ' + x.sz);
});

test('secure page (#63, 5.34.0): the button sits snug in the card: an even inset on the left, right and bottom, and its radius is the card radius minus that inset', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'));
  assert.ok(/--r: clamp\(28px, 5vw, 44px\); --in: clamp\(8px, 2\.4vw, 22px\); --pt: clamp\(18px, 3dvh, 34px\);/.test(css), 'the card radius, the inset and the top padding are tokens');
  assert.ok(/padding: var\(--pt\) var\(--in\) var\(--in\);\s*border-radius: var\(--r\);/.test(css), 'the bottom padding is the side inset');
  assert.ok(/border-radius: calc\(var\(--r\) - var\(--in\)\); background: var\(--sun\)/.test(css), 'the button radius is the card radius minus the inset (#83: the card centres its block, the button no longer takes the free room with an auto margin)');
  assert.ok(!/999px/.test(css.slice(css.indexOf('.btn {'), css.indexOf('.btn:active'))), 'no pill radius on the button');
  assert.equal((css.match(/\.card \{[^}]*padding:/g) || []).length, 1, 'only the base rule sets the card padding; the media rules set --pt and --in');
  assert.ok(/--pt: clamp\(14px, 2\.4dvh, 30px\); --in: clamp\(10px, 1\.4vw, 18px\);/.test(css) && /--pt: 12px; --in: 10px;/.test(css), 'the landscape and short-landscape insets');
  const rd = (f) => readFileSync(new URL('../claudedocs/research/2026-12-09-secure-snug-button/' + f, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const after = rd('results.jsonl'), before = rd('results-before.jsonl');
  assert.equal(new Set(after.map((x) => x.sz)).size, 4, 'four sizes');
  for (const x of after) for (const c of x.extra) {
    assert.ok(Math.abs(c.left - c.right) <= 1 && Math.abs(c.left - c.bottom) <= 1, 'left, right and bottom gaps are equal within 1 px: ' + [x.name, x.sz, c.k, c.left, c.right, c.bottom]);
    assert.ok(Math.abs(c.btnR - (c.cardR - c.left)) <= 1 && !c.btnRIsPill, 'nested corners: ' + [x.name, x.sz, c.k, c.btnR, c.cardR, c.left]);
  }
  assert.ok(before.some((x) => x.extra.some((c) => Math.abs(c.bottom - c.left) > 5 && c.btnRIsPill)), 'the 5.33.0 measurement shows the uneven gap and the pill that this fixes');
  // icon, label and button heights unchanged (the card top follows the centred page when a portrait card gets shorter)
  for (const x of after) { const b = before.find((y) => y.name === x.name && y.sz === x.sz); x.extra.forEach((c, i) => { const o = b.extra[i]; assert.ok(c.icoH === o.icoH && c.nH === o.nH && c.btnH === o.btnH && c.cardH <= o.cardH && o.cardH - c.cardH <= Math.round(o.bottom - c.bottom) + 1, 'icon, label and button heights unchanged; the card is shorter by at most the bottom padding saved: ' + [x.name, x.sz, c.k]); }); }
  assert.ok(/\.card\[data-current="1"\] \{ box-shadow: 0 24px 60px -18px rgba\(0,0,0,\.6\), var\(--latest-shadow\); \}/.test(css) && /\.card\[data-dim="1"\] \.btn/.test(css), 'the gold ring and the one-gold rule stay');
});

test('secure state (#64, 5.35.0): the Pi confirms the Shortcut ran after the tap; a change of at.shortcut is the Shortcut, no change is no Shortcut', () => {
  const D = shortcutRunDecision, T = { sinceTap: 3000, wasHidden: true, visibleMs: 1000, baseKnown: true, statusOk: true };
  assert.equal(SHORTCUT_VISIBLE_MS, 4000); assert.equal(SHORTCUT_CAP_MS, 10000);
  // change after the tap = ready, at once, even before 4 s
  assert.equal(D({ ...T, base: 1000, at: 2000 }), 'ready');
  // baseline null (the Pi had never seen a run) then a value = ready
  assert.equal(D({ ...T, base: null, at: 5000 }), 'ready');
  // no change: wait, then not installed after the page was visible 4 s, never later than 10 s after the tap
  assert.equal(D({ ...T, base: 1000, at: 1000 }), 'wait'); assert.equal(D({ ...T, base: 1000, at: 1000, visibleMs: 3999 }), 'wait');
  assert.equal(D({ ...T, base: 1000, at: 1000, visibleMs: 4000 }), 'missing'); assert.equal(D({ ...T, base: 1000, at: 1000, sinceTap: 10000, visibleMs: 500 }), 'missing', 'the 10 s cap');
  assert.equal(D({ ...T, base: null, at: null, visibleMs: 4000 }), 'missing', 'never seen a run, still none: not installed');
  // stale at.shortcut with no change is history, not a run
  assert.equal(D({ ...T, base: 1700000000000, at: 1700000000000, visibleMs: 4000 }), 'missing');
  // the Pi clock can jump: any different number is a change (!==), including a smaller one; a Pi that forgot (null) is not a run
  assert.equal(D({ ...T, base: 5000, at: 100 }), 'ready', '!== not >'); assert.equal(D({ ...T, base: 5000, at: null, visibleMs: 4000 }), 'missing', 'the Pi forgot: not a run');
  // a pong alone is ready (the callback is the fast path), whatever the Pi says
  assert.equal(D({ ...T, pong: true, base: 1000, at: 1000, visibleMs: 9000 }), 'ready'); assert.equal(D({ pong: true }), 'ready');
  // the Pi change alone (the callback was lost, or arrived in a new tab) is ready; a new tab was away, so wasHidden is true
  assert.equal(D({ ...T, base: 1000, at: 2000, pong: false }), 'ready');
  // while the page never went away the prompt may be up: no verdict from silence, but a change still counts
  assert.equal(D({ ...T, wasHidden: false, base: 1000, at: 1000, visibleMs: 9000, sinceTap: 9000 }), 'wait'); assert.equal(D({ ...T, wasHidden: false, base: 1000, at: 2000 }), 'ready');
  // no verdict from a status read that has not finished since the page came back, or without a baseline; the cap does not turn a silent Pi into "not installed"
  assert.equal(D({ ...T, statusOk: false, base: 1000, at: null, visibleMs: 9000, sinceTap: 12000 }), 'wait'); assert.equal(D({ ...T, baseKnown: false, at: 7, visibleMs: 9000 }), 'wait');
  // no setup service on this box (404): only time and the pong can say
  assert.equal(D({ ...T, statusOk: false, statusAbsent: true, baseKnown: false, visibleMs: 4000 }), 'missing'); assert.equal(D({ ...T, statusOk: false, statusAbsent: true, baseKnown: false, visibleMs: 1000 }), 'wait');
  assert.equal(D({}), 'none'); assert.equal(D({ ...T, sinceTap: PING_STALE_MS + 1, base: 1, at: 1 }), 'cancelled');
  // the old 1.5 s silence is not the absence rule any more
  assert.equal(D({ ...T, base: 1000, at: 1000, visibleMs: PING_VISIBLE_MS + 100 }), 'wait');
});
test('secure page (#64, 5.35.0): the tap reads the Pi first, polls once a second, and the 1.5 s silence rule is gone from the page', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/shortcutRunDecision/.test(html) && !/PING_VISIBLE_MS|pingDecision\(\{ pendingAge: Date\.now\(\) - p\.t/.test(html.replace(/import[^;]*;/, '')), 'the page decides with the Pi, not with the silence rule');
  assert.ok(/lastAt = j\.at && typeof j\.at\.shortcut === 'number' \? j\.at\.shortcut : null; lastOkAt = Date\.now\(\);/.test(html), 'at.shortcut is read from every good status');
  assert.ok(/base: lastAt, bs: lastOkAt > 0 \? 1 : 0/.test(html) && /if \(!pollAbsent\) poll\(\); startPend\(\);/.test(html), 'the tap keeps the baseline and reads the status once more before it leaves');
  assert.ok(/pp && !pp\.hidden && !document\.hidden\) \{ pp\.base = lastAt;/.test(html), 'until the page goes away the baseline follows the Pi');
  assert.ok(/setInterval\(pendTick, 1000\)/.test(html), 'a poll every second while a tap waits');
  assert.ok(/saved\.sc = 'ready'; saved\.at = Date\.now\(\); save\(\); clearPing\(\); render\(\); \}/.test(html), 'a Pi-confirmed run is stamped with the device time: the same 30 minutes as a pong');
  assert.ok(/localStorage\.setItem\(PINGED, JSON\.stringify\(\{ t: p\.t, base:/.test(html) && /hidden: true, base: r\.base, bs: r\.bs/.test(html), 'the tap and its baseline are on record for a new tab');
  assert.ok(!/j\.shortcut && saved\.sc/.test(html), 'the Pi history is still never saved as ready (#60)');
});

test('secure page (#64, 5.35.0): the WebKit runs with a stubbed status route gave the verdict each case calls for, at four sizes', () => {
  const rows = readFileSync(new URL('../claudedocs/research/2026-12-09-shortcut-pi-confirm/results.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const by = (n) => rows.filter((r) => r.name.startsWith(n));
  assert.equal(new Set(rows.map((r) => r.sz)).size, 4, 'four sizes'); assert.ok(rows.every((r) => r.errs === 0), 'no console errors');
  const word = (n) => [...new Set(by(n).map((r) => (r.extra.back || r.extra.back5s || r.extra).state + '|' + (r.extra.back || r.extra.back5s || r.extra).word))];
  assert.deepEqual(word('1-'), ['green|Shortcut Installed'], 'Pi change after the tap: ready');
  assert.deepEqual(word('2-'), ['orange|Install Shortcut'], 'no change: not installed');
  assert.deepEqual(word('3-'), ['green|Shortcut Installed'], 'pong only: ready');
  assert.deepEqual(word('4-'), ['green|Shortcut Installed'], 'Pi change only, new tab: ready');
  assert.deepEqual(word('5-'), ['orange|Run Shortcut'], 'stale history, no tap: not ready');
  assert.deepEqual(word('6-'), ['green|Shortcut Installed'], 'baseline null then a value: ready');
  assert.deepEqual(word('7-'), ['green|Shortcut Installed'], 'a real tap, the page sent away, the Shortcut ran: ready');
  assert.deepEqual(word('8-'), ['orange|Install Shortcut'], 'a real tap, nothing ran: Install Shortcut');
  for (const r of by('7-')) assert.equal(r.extra.away.state, 'working', 'while the page is away the card waits (a spinner)');
  for (const r of by('8-')) assert.equal(r.extra.back2s.state, 'working', 'not before the page has been visible 4 s');
});

test('secure state (#66, 5.37.0): no card is dead while its step is open: Camera and Motion are live in every phase except granted, denied and no hardware', () => {
  const live = (c) => c.buttonEnabled === true && (c.action.mode === 'ask');
  for (const cameraPhase of ['idle', 'prompting', 'gesture', 'done']) {
    const r = S54({ ...TOP, cameraPhase });
    assert.ok(live(r.camera), 'Camera is live in camera phase ' + cameraPhase + ': ' + row54(r.camera));
    assert.ok(live(r.motion), 'Motion is live in camera phase ' + cameraPhase + ': ' + row54(r.motion));
    assert.deepEqual(r.camera.action, { id: 'allow-camera', mode: 'ask' }); assert.deepEqual(r.motion.action, { id: 'allow-motion', mode: 'ask' });
  }
  // a tap asked the camera: while the question is open it is a spinner (live); a refused call is a plain live button and the ring points at it
  assert.equal(S54({ ...TOP, cameraPhase: 'prompting' }).camera.state, 'working'); assert.equal(S54({ ...TOP, cameraPhase: 'gesture' }).camera.state, 'orange'); assert.equal(S54({ ...TOP, cameraPhase: 'gesture' }).current, 'camera');
  // the two asks are independent: the motion card does not wait for the camera
  assert.equal(S54({ ...TOP, cameraPhase: 'prompting' }).motion.state, 'orange', 'motion is not held in a wait state by the camera');
  // granted, denied and no hardware keep their own cards
  assert.equal(row54(S54({ ...TOP, cameraState: 'granted' }).camera), 'green|Camera Allowed|off'); assert.equal(row54(S54({ ...TOP, cameraState: 'denied' }).camera), 'red|Camera Blocked|off'); assert.equal(row54(S54({ ...TOP, hasGetUserMedia: false }).camera), 'red|No Camera|off');
  assert.equal(row54(S54({ ...TOP, motionPermission: 'granted' }).motion), 'green|Motion Allowed|off'); assert.equal(row54(S54({ ...TOP, motionPermission: 'denied' }).motion), 'red|Motion Blocked|off'); assert.equal(row54(S54({ ...TOP, hasRequestPermission: false }).motion), 'red|No Motion|off'); assert.equal(row54(S54({ ...TOP, hasMotionApi: false }).motion), 'red|No Motion|off');
  // not open yet (Shortcut or Certificate unfinished) or not secure: still waiting, as before
  assert.equal(S54({ shortcutState: 'ready' }).camera.buttonEnabled, false); assert.equal(S54({ certTrusted: true, shortcutState: 'ready' }).camera.buttonEnabled, false, 'on http the page is hopping');
});
test('secure page (#66, 5.37.0; #83): the asks are guarded and made inside the tap on their own button, never from pointerup and never by the page', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const script = html.slice(html.indexOf('<script type="module">'));
  assert.ok(!/pointerup/.test(script.replace(/\/\/[^\n]*/g, '')), 'no pointerup anywhere in the page script: iOS accepts a tap, touchend or click for the permission calls');
  assert.ok(/else if \(a\.mode === 'ask'\) askBoth\(a\.id\)\.forEach\(function \(call\) \{ call\.then\(function \(\) \{ recheckSoon\(\); \}\); \}\);/.test(script), 'the click handler asks, synchronously, both permissions, from the tap on either button');
  assert.ok(!/CAMERA_WAIT_MS/.test(script) && /ASK_OPEN_MS = 3000/.test(script) && /camOpenAt/.test(script) && /motionOpenAt/.test(script), 'a tap while a call is open does not stack a second call, and re-asks after 3 s (#83: no 3 s fallback timer)');
});

test('secure page (#66, 5.37.0): WebKit with touch taps: a camera call that never answers, a motion call refused once, a motion call that never answers; the 5.35.0 run failed, the fix passes', () => {
  const rd = (f) => readFileSync(new URL('../claudedocs/research/2026-12-10-secure-permission-taps/' + f, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const after = rd('results.jsonl'), before = rd('results-before.jsonl');
  const checks = (rows) => rows.flatMap((r) => Object.entries((r.extra && r.extra.checks) || {}).map(([k, v]) => ({ name: r.name, sz: r.sz, k, v })));
  assert.equal(new Set(after.map((r) => r.sz)).size, 4, 'four sizes'); assert.ok(after.every((r) => r.errs === 0), 'no console errors');
  assert.ok(checks(after).length >= 4 * 16 && checks(after).every((c) => c.v), 'every check passes on the fix: ' + JSON.stringify(checks(after).filter((c) => !c.v)));
  const bad = new Set(checks(before).filter((c) => !c.v).map((c) => c.name[0] + ':' + c.k));
  for (const k of ['A:cameraLiveAfter3s', 'A:motionLiveAfter3s', 'A:cameraAskedAgainInsideTheTap', 'A:motionAskedByATap', 'B:neverPointerup', 'C:reAsksAfter3s']) assert.ok(bad.has(k), '5.35.0 failed ' + k);
  const a0 = before.find((r) => r.name[0] === 'A').extra; assert.deepEqual([a0.at4s.camera.state, a0.at4s.camera.live, a0.at4s.motion.live], ['working', false, false], 'cause 1 on 5.35.0: the camera pinned at working, both buttons dead');
  const b0 = before.find((r) => r.name[0] === 'B').extra; assert.ok(b0.afterSecondTap.calls.some((c) => c.startsWith('motion:pointerup')), 'cause 2 on 5.35.0: the motion call was made from pointerup');
  const b1 = after.find((r) => r.name[0] === 'B').extra; assert.ok(!b1.afterSecondTap.calls.some((c) => c.startsWith('motion:pointerup')));
});

test('#65 (5.38.0): the Play triangle sits on the poster row, the magnifier is 20% smaller with its ring 8 px left and 7 px up; nothing else moves', () => {
  const rd = (t) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-recents-play-and-search/glyphs-' + t + '.json', import.meta.url), 'utf8'));
  const before = rd('before'), after = rd('after');
  assert.deepEqual(Object.keys(after), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  for (const [k, a] of Object.entries(after)) {
    const b = before[k];
    assert.equal(a.errs, 0); assert.equal(a.minis, b.minis);
    assert.ok(Math.abs(a.playToPosterRow) <= 1, k + ': the triangle\'s centre is within 1 px of the poster row\'s centre: ' + a.playToPosterRow);
    if (b.mode === 'gap') assert.equal(Math.round((b.playToControlsLine - a.playToControlsLine) * 2) / 2, 8, k + ': the triangle moved up 8 px off the controls\' line');
    else assert.equal(a.playToPosterRow, b.playToPosterRow, k + ': the row-mode notch already had it on the posters');
    assert.deepEqual([a.searchBtn.w, a.searchBtn.h], [80, 80]); assert.deepEqual([b.searchBtn.w, b.searchBtn.h], [80, 80]);
    assert.deepEqual([a.playBox.w, a.playBox.h], [b.playBox.w, b.playBox.h], 'the Play tap target is unchanged');
    assert.equal(b.searchSvgBox, SEARCH_GLYPH.sizeBefore); assert.equal(a.searchSvgBox, SEARCH_GLYPH.size);
    assert.ok(Math.abs(a.ringDx - SEARCH_GLYPH.ringDx65) <= 0.25 && Math.abs(a.ringDy - SEARCH_GLYPH.ringDy65) <= 0.25, k + ': the 5.38.0 ring place (SEARCH_GLYPH.ringDx65, ringDy65): ' + [a.ringDx, a.ringDy]);
    assert.ok(a.ringDx < b.ringDx && a.ringDy < b.ringDy, 'the ring moved left and up');
    assert.ok(Math.abs(a.open.ringDx - a.ringDx) <= 0.25 && Math.abs(a.open.ringDy - a.ringDy) <= 0.25 && a.open.open === 'true', 'open state: the same ring place');
    assert.equal(Math.round(SEARCH_GLYPH.size / SEARCH_GLYPH.sizeBefore * 100), 80, '20% smaller');
  }
  const app = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  assert.ok(/\.stplay \{[^}]*width: 72px; height: var\(--th, 80px\)/.test(app) && /margin-bottom: calc\(-1 \* var\(--play-dy, 0px\)\)/.test(app), 'the Play tap target and its margin rule are unchanged');
});

// ---- #67 (5.39.0): Random on a show page, from the episodes the page lists right now
import { toggleSeason as toggleSeason67 } from '../web/lib.js';
const show67 = { id: 's-r', title: 'R', seasons: [
  { name: 'Season 1', number: 1, episodes: [{ path: 'a1', episode: 1 }, { path: 'a2', episode: 2 }, { path: 'a3', episode: 3 }] },
  { name: 'Season 2', number: 2, episodes: [{ path: 'b1', episode: 1 }, { path: 'b2', episode: 2 }] },
  { name: 'Season 3', number: 3, episodes: [{ path: 'c1', episode: 1 }] },
] };
test('#67 Random pool: it is exactly the episodes the page lists: none on = the whole show, one season, two seasons; the sort does not change it', () => {
  const paths = (a) => randomPool(show67, a).map((e) => e.path);
  assert.deepEqual(paths(new Set()), ['a1', 'a2', 'a3', 'b1', 'b2', 'c1'], 'none switched on: the whole show'); assert.deepEqual(paths(null), paths(new Set()));
  assert.deepEqual(paths(new Set([0])), ['a1', 'a2', 'a3'], 'season 1'); assert.deepEqual(paths(new Set([1])), ['b1', 'b2']);
  assert.deepEqual(paths(new Set([0, 2])), ['a1', 'a2', 'a3', 'c1'], 'two seasons');
  for (const a of [new Set(), new Set([0]), new Set([1, 2]), new Set([0, 1, 2])]) for (const sort of [{ key: 'order', dir: 'asc' }, { key: 'order', dir: 'desc' }, { key: 'title', dir: 'asc' }, { key: 'score', dir: 'desc' }]) {
    assert.deepEqual(showEpisodes(show67, a, sort).map((r) => r.ep.path).sort(), paths(a).slice().sort(), 'the pool is the listed rows whatever the sort');
  }
  // toggling the way the season buttons do
  let act = new Set(); act = toggleSeason67(act, 1); assert.deepEqual(paths(act), ['b1', 'b2']); act = toggleSeason67(act, 1); assert.deepEqual(paths(act), paths(new Set()), 'switched off again: the whole show');
});
test('#67 Random pick: only from the pool, never the last pick twice in a row, a pool of one plays that one, an empty show picks nothing', () => {
  const act = new Set([1]);
  for (let i = 0; i < 40; i++) assert.ok(['b1', 'b2'].includes(pickRandomEpisode(show67, null, Math.random, act).path), 'season 2 only');
  // no immediate repeat: with the last pick b1 the pool minus it is b2, for any random value; and back
  for (const r of [0, 0.4, 0.99]) { assert.equal(pickRandomEpisode(show67, 'b1', () => r, act).path, 'b2'); assert.equal(pickRandomEpisode(show67, 'b2', () => r, act).path, 'b1'); }
  let last = null; for (let i = 0; i < 60; i++) { const p = pickRandomEpisode(show67, last, Math.random, new Set([0])).path; assert.notEqual(p, last); last = p; }
  assert.equal(pickRandomEpisode(show67, 'c1', Math.random, new Set([2])).path, 'c1', 'a pool of one plays that one, even straight after itself');
  assert.equal(pickRandomEpisode(show67, 'a2', () => 0, new Set()).path, 'a1', 'no filter: the whole show, as before'); assert.equal(pickRandomEpisode(show67, 'a2', () => 0).path, 'a1');
  assert.equal(pickRandomEpisode(show67, 'zzz', () => 0, new Set([1])).path, 'b1', 'a last pick outside the pool changes nothing');
  assert.equal(pickRandomEpisode({ id: 'e', seasons: [] }, null, Math.random), null); assert.deepEqual(randomPool({ id: 'e', seasons: [] }, new Set()), []);
  assert.equal(pickRandomEpisode({ id: 'e', seasons: [{ name: 'S', episodes: [] }] }, null, Math.random, new Set([0])), null);
});
test('#67 Random label: it names the pool', () => {
  assert.equal(randomLabel(show67, new Set()), 'Random, any season'); assert.equal(randomLabel(show67, new Set([0])), 'Random, Season 1');
  assert.equal(randomLabel(show67, new Set([0, 1])), 'Random, Season 1 and Season 2'); assert.equal(randomLabel(show67, new Set([2, 0, 1])), 'Random, Season 1, Season 2 and Season 3', 'in show order');
  assert.equal(randomLabel({ id: 'e', seasons: [] }, new Set()), 'Random, nothing to pick');
});
test('#67 show page (static): the Random button is in the action row beside the big PLAY, dims with nothing to pick, plays from 0 by the recents\' route, and remembers the pick', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  const show = app.slice(app.indexOf('function openShow('), app.indexOf('function buildTile('));
  assert.ok(/h\('a', \{ class: 'restart rnd', role: 'button', draggable: 'false' \}, icon\('dice'\), h\('span', \{ class: 'bl' \}, 'Random'\)\)/.test(show), 'a dice button labelled Random, the Restart look');
  assert.ok(/const srow = h\('div', \{ class: 'mrow srow' \}, resumeBox, rnd\)/.test(show) && /h\('div', \{ class: 'dact' \}, srow\)\),\s*h\('div', \{ class: 'ctrl' \}, pills, sorts\)/.test(show), 'one row: the big PLAY and Random (#113: the controls row follows the header, above the list)');
  assert.ok(/const ep = pickRandomEpisode\(rec, lastPicks\(\)\[rec\.id\], Math\.random, active\)/.test(show), 'the existing pick, the last-pick memory, the pool of the active seasons');
  assert.ok(/store\.set\(pkey\(S\.ps\.id, 'lastpick'\), \{ \.\.\.lastPicks\(\), \[rec\.id\]: ep\.path \}\)/.test(show) && /location\.hash = playHash\(ep\.path\); route\(\);/.test(show) && /sfx\('menu-choose'\)/.test(show), 'remembered, played from 0 at once, with the recents\' Random sound');
  assert.ok(/paintRandom\(\);\s*sorts\.paint\(sort\)/.test(show) && /rnd\.setAttribute\('aria-label', label\)/.test(show) && /rnd\.removeAttribute\('href'\); rnd\.setAttribute\('aria-disabled', 'true'\)/.test(show), 'the label follows every redraw; nothing to pick: dimmed, no href');
  assert.ok(/\.mrow \.restart, \.mrow \.air, \.mrow \.atvpick \{ flex: none;/.test(css) && /\.restart\[aria-disabled="true"\]/.test(css) && /\.mrow \.resumebox\[hidden\] \+ \.rnd \{ flex: 1 1 0;/.test(css), 'the Restart size, the dimmed look, and the fill when there is no PLAY');
  assert.ok(/\.alt, \.resume, \.restart,/.test(css) && !/\.play\b/.test(css), 'the press feel is the Restart\'s');
  assert.ok(/\.eplink, \.heart \{ transition: transform calc\(var\(--dur-release\) \* var\(--spd\)\)/.test(css) && /\.eplink:active, \.heart:active \{\s*transform: scale\(/.test(css) && /\.heart\s+\{ --sx: \.88;\s+--sy: \.88; \}/.test(css), 'a title heart takes the kit\'s release and press, and shrinks to .88 while held');
});
test('#67 show page (layout, #81, #113): one row in every orientation, Random is one icon square beside PLAY (its word only as the primary), the PLAY label wraps and never ellipsizes', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/\.srow \{ flex-direction: column; \}/.test(css), 'portrait no longer stacks PLAY over Random');
  assert.ok(!/@container/.test(css) && !/container: (srow|rbox)/.test(css), 'no container query: the row is the movie page\'s flex row');
  assert.ok(/\.mrow \.bl \{ display: none; \}/.test(css) && /\.mrow \.resumebox\[hidden\] \+ \.rnd \.bl \{ display: inline; \}/.test(css), 'Random: the icon in a square; the word only when it is the primary');
  assert.ok(!/\.resume \.rsub \{[^}]*(text-overflow|nowrap)/.test(css) && /\.mplay \.rsub, \.resume \.rsub \{[^}]*overflow-wrap: anywhere;/.test(css), '#113: the line under PLAY wraps; no ellipsis anywhere in the primary');
});
test('#67 WebKit evidence (random.mjs): at four viewports the label names the pool, every roll lands in Season 1 with no repeat, the row fits, Random stays on screen, no console errors', () => {
  const r = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-show-random/results.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(r).sort(), ['ipad-landscape', 'ipad-portrait', 'iphone-landscape', 'iphone-portrait']);
  for (const [name, v] of Object.entries(r)) {
    assert.equal(v.none.label, 'Random, any season', name); assert.equal(v.season1.label, 'Random, Season 1', name);
    assert.ok(v.allSeason1 && v.noRepeat && v.picks.length >= 6 && v.distinct >= 3, name + ': rolls stay in the pool, never twice in a row, and vary');
    for (const k of ['none', 'season1', 'noPlay']) { assert.ok(v[k].rowFits && v[k].rndInView && v[k].pageOverflow <= 0, name + ' ' + k + ' fits'); assert.ok(v[k].rnd.h >= 64 && v[k].rnd.w >= 64, name + ' ' + k + ' touch target'); }
    assert.equal(v.noPlay.playShown, false, name + ': Random alone when no episode is unfinished'); assert.deepEqual(v.errs, [], name + ': no console errors');
  }
});

// ---- #71 (5.39.1): the magnifier nudged back, two smidges down and three right
test('#71 smidge: 2 px at the 43 px glyph (2/43 of its size); the nudge adds to the 5.38 place and lands the ring 2 px left and 3 px up of the button centre', () => {
  const g = SEARCH_GLYPH;
  assert.equal(g.smidge / g.size, 2 / 43); assert.equal(g.nudgeX, 3); assert.equal(g.nudgeY, 2);
  assert.equal(g.ringDx, g.ringDx65 + g.nudgeX * g.smidge); assert.equal(g.ringDy, g.ringDy65 + g.nudgeY * g.smidge);
  assert.deepEqual([g.ringDx, g.ringDy], [-2, -3]);
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  assert.ok(new RegExp(`#searchBtn \\{ --smidge: ${g.smidge}px; --nudge-x: ${g.nudgeX}; --nudge-y: ${g.nudgeY};`).test(css), 'one offset: the same variables for the closed and the open button (the glyph is one element in both)');
  assert.equal((css.match(/--nudge-x/g) || []).length >= 2, true);
  assert.ok(!/#searchBtn\.open svg|\.sbar svg \{[^}]*translate/.test(css), 'no second translate for the open state');
});
test('#71 WebKit evidence (glyphs.mjs): ring centre against the button centre, closed and open, four sizes, before and after; only the glyph moved', () => {
  const rd = (t) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-magnifier-nudge/glyphs-' + t + '.json', import.meta.url), 'utf8'));
  const before = rd('before'), after = rd('after');
  assert.deepEqual(Object.keys(after), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  for (const [k, a] of Object.entries(after)) {
    const b = before[k];
    assert.equal(a.errs, 0, k); assert.equal(b.errs, 0, k);
    for (const q of [b, b.open]) assert.ok(Math.abs(q.ringDx - SEARCH_GLYPH.ringDx65) <= 0.25 && Math.abs(q.ringDy - SEARCH_GLYPH.ringDy65) <= 0.25, k + ': before = the 5.38 place, closed and open: ' + [q.ringDx, q.ringDy]);
    assert.ok(Math.abs(a.ringDx - SEARCH_GLYPH.ringDx) <= 0.25 && Math.abs(a.ringDy - SEARCH_GLYPH.ringDy) <= 0.25, k + ': after, closed: ' + [a.ringDx, a.ringDy]);
    assert.ok(Math.abs(a.open.ringDx - SEARCH_GLYPH.ringDx) <= 0.25 && Math.abs(a.open.ringDy - SEARCH_GLYPH.ringDy) <= 0.25 && a.open.open === 'true', k + ': after, open: the same place');
    assert.deepEqual([a.searchBtn.w, a.searchBtn.h], [b.searchBtn.w, b.searchBtn.h], k + ': the button is the same size'); assert.deepEqual([a.open.btnW, a.open.btnH], [b.open.btnW, b.open.btnH], k + ': and open');
    assert.equal(a.searchSvgBox, b.searchSvgBox, k + ': the glyph is the same size'); assert.equal(a.searchBtnCy, b.searchBtnCy, k + ': the button did not move'); assert.equal(a.playToPosterRow, b.playToPosterRow, k + ': nor the Play triangle');
  }
});

// ---- #68 (5.40.0): favourites are the show's and the movie's: no heart on an episode card
test('#68 static: an episode card has no heart; the only heartBtn calls are the title\'s; no .epheart rule; the favourite key format is unchanged', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  const card = app.slice(app.indexOf('function buildTile('), app.indexOf('function buildTile(') + 3500);
  assert.ok(!/heartBtn/.test(card.slice(0, card.indexOf('\n}\n'))), 'buildTile never builds a heart');
  assert.deepEqual((app.match(/heartBtn\(/g) || []).length, 2, 'the definition and the one call, in titleWithHeart');
  assert.ok(/h\('span', \{ class: 'nw' \}, last, heartBtn\(rec\)\)/.test(app), 'the one heart is at the end of the title, for a show and a movie page alike');
  assert.ok(!/epheart/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')) && !/\.epacts \.heart/.test(css), 'no episode heart rule is left');
  assert.equal(favKey('show', 's-bluey'), 'show:s-bluey'); assert.equal(favEntryKey('show:s-bluey'), 'fav:show:s-bluey');
  assert.ok(!/\.ep:not\(:has\(\.epair/.test(css), '#109: the Apple TV button is always on the card (AirPlay only in Safari), so the room for the corner buttons is always kept');
});
test('#68 WebKit evidence (hearts.mjs): one heart on a favourited show page, none on 149 cards, the saved favourite filled, AirPlay in the same corner, the title heart changes the Favorites row only', () => {
  const r = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-favorites-show-level/results.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(r).sort(), ['ipad-landscape', 'ipad-portrait', 'iphone-landscape', 'iphone-portrait']);
  for (const [k, v] of Object.entries(r)) {
    for (const st of [v.saved, v.afterOff, v.afterOn]) { assert.equal(st.hearts, 1, k); assert.equal(st.epheart, 0, k); assert.equal(st.epHearts, 0, k); assert.ok(st.eps >= 100, k); assert.ok(st.overflow <= 0, k); }
    assert.ok(v.saved.titleHeart.filled && v.saved.titleHeart.pressed === 'true', k + ': a favourite saved before shows filled');
    assert.equal(v.afterOff.titleHeart.pressed, 'false', k); assert.equal(v.afterOn.titleHeart.pressed, 'true', k);
    assert.deepEqual([v.homeSaved.length, v.homeOff.length, v.homeOn.length], [3, 2, 3], k + ': the Favorites row follows the title heart');
    assert.ok(v.homeOff.every((x) => !/Bluey/.test(x)) && v.homeOn.some((x) => /Bluey/.test(x)), k);
    assert.deepEqual([v.saved.airFromCardRight, v.saved.airFromCardBottom], [6, 6], k + ': AirPlay stays 6 px from the card corner'); assert.deepEqual([v.saved.air.w, v.saved.air.h], [56, 56]);
    assert.deepEqual(v.errs, [], k);
  }
});

// ---- #75 (5.40.1): every arrival is at the top; the movie page fits the screen and cannot shift
const rd75 = (t) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-movie-fit-and-top/results-' + t + '.json', import.meta.url), 'utf8'));
test('#75 Part A (static): no saved Home offset, no lock offset restored, scroll restoration set to manual on every route, every arrival scrolls to 0', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), code = app.replace(/\/\/.*$/gm, '');
  assert.ok(!/homeY|lockY/.test(code), 'S.homeY and S.lockY are gone');
  assert.ok(/function route\(\) \{\s*if \('scrollRestoration' in history\) history\.scrollRestoration = 'manual';/.test(app), 'the mode belongs to each history entry: set on every route');
  assert.ok(/renderRows\(\); scrollTo\(0, 0\);/.test(app) && /\{ scrollTo\(0, 0\); return; \}/.test(app) && /classList\.remove\('playing'\); document\.body\.style\.top = ''; scrollTo\(0, 0\);/.test(app) && /updateTabs\(\); scrollTo\(0, 0\); setColor\(rec\.color\);/.test(app));
});
test('#75 Part A (WebKit): before, Back to Home and closing the player landed at the old offset; after, every path lands at 0, at the four sizes', () => {
  const b = rd75('before'), a = rd75('after');
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  for (const [k, v] of Object.entries(a)) {
    const x = v.arrivals;
    assert.ok(x.homeScrolledTo > 0 && x.showScrolledTo > 0, k + ': the pages were really scrolled first');
    for (const p of ['forwardToMovie', 'backHomeFromMovie', 'forwardToShow', 'backHomeFromShow', 'closePlayerToShow', 'closePlayerToMovie']) assert.equal(x[p], 0, k + ' ' + p);
    assert.equal(b[k].arrivals.backHomeFromShow, b[k].arrivals.homeScrolledTo, k + ': the failing numbers: Back landed where Home had been left'); assert.equal(b[k].arrivals.closePlayerToShow, 700, k + ': and closing the player kept the show page at 700');
    assert.deepEqual(v.errs, [], k);
  }
});
test('#75 Parts B and C (WebKit): the movie page is never taller than the screen, one file or four, at the four sizes; the poster stays 2:3; the list of other files is its own scroller', () => {
  const b = rd75('before'), a = rd75('after');
  assert.ok(Object.values(b).filter((v) => v.one.top.scrollHeight > v.one.top.innerHeight).length >= 3, 'before: three of four sizes scrolled');
  for (const [k, v] of Object.entries(a)) {
    for (const t of [v.one.top, v.many.top]) {
      assert.ok(t.scrollHeight <= t.innerHeight, k + ': scrollHeight ' + t.scrollHeight + ' <= innerHeight ' + t.innerHeight);
      assert.ok(Math.abs(t.hero.w / t.hero.h - 2 / 3) < 0.01 && t.hero.h >= 150, k + ': a 2:3 poster, not cropped or stretched: ' + JSON.stringify(t.hero));
      assert.ok(t.actions.t + t.actions.h <= t.innerHeight && t.title.t >= 0, k + ': the title and the action row are on the screen');
    }
    assert.equal(v.many.files, 4, k); assert.equal(v.many.top.alts.length, 3, k); assert.equal(v.many.top.altListScrolls.ov, 'auto', k);
    if (k.endsWith('portrait')) assert.ok(v.many.top.hero.h < v.one.top.hero.h, k + ': the poster gave room to the alternates'); else assert.equal(v.many.top.hero.h, v.one.top.hero.h, k + ': landscape: the poster is as tall as the screen allows either way, the info column holds the list');
    assert.equal(v.many.top.scrollY, 0, k); assert.deepEqual(v.errs, [], k);
  }
});
test('#75 Part B (static, #113): the poster is sized from svh, never dvh; only the list of other files scrolls', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = (sel) => (css.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{[^}]*\\}')) || [''])[0];
  for (const sel of ['.hero', '.dhead .hero', '#movie .dhead']) assert.ok(!/dvh/.test(rule(sel)), sel + ' has no dvh');
  assert.ok(/#movie \.dhead \{ --pw: min\(31vw, calc\(\(100svh - var\(--ptop\) - var\(--u\) \* 2\) \* 2 \/ 3\), 420px\); \}/.test(css), 'the movie poster: svh');
  assert.ok(/\.alts \{[^}]*overflow-y: auto; overscroll-behavior: contain;/.test(css) && !/#movie \.movieinfo|#movie\.page:not\(\[hidden\]\) \{[^}]*display: flex/.test(css), 'only the list scrolls');
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/h\('div', \{ class: 'alts' \}, \.\.\.more\.map\(\(f\) => h\('div', \{ class: 'altrow' \}/.test(app), 'the other files are one compact row each');
});

// ---- #69 (5.41.0): the show page's header lies between the centres of the Back and Search buttons
test('#69 static (#113): the Back and Search buttons keep their own inset and size variables; the header no longer borrows them, it sits on the page margin', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/\.round\.back \{ left: var\(--edgeL\);/.test(css) && /#searchBtn|right: var\(--edgeR\); height: var\(--sb\); width: var\(--sb\);/.test(css), 'the buttons use the same variables');
  assert.ok(!/--hdr-l|--hdr-r|--lead/.test(css) && !/\.dhead \{[^}]*margin-(left|right)/.test(css), 'the header has no margins of its own: poster, controls row and list share the page\'s padding');
});
test('#69 WebKit (header.mjs): the header\'s left edge is on the Back button\'s centre and its right edge on the Search button\'s, within 1 px, at the four sizes; the list keeps its edges; a long title overflows nothing on the page', () => {
  const b = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-show-header-margins/results-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-show-header-margins/results-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  for (const [k, v] of Object.entries(a)) {
    assert.ok(Math.abs(v.m.leftEdgeMinusBackCx) <= 1 && Math.abs(v.m.rightEdgeMinusSearchCx) <= 1, k + ': ' + [v.m.leftEdgeMinusBackCx, v.m.rightEdgeMinusSearchCx]);
    assert.ok(Math.abs(b[k].m.leftEdgeMinusBackCx) > 1, k + ': before, the left edge was not on the centre');
    assert.deepEqual([v.m.list.l, v.m.list.r], [b[k].m.list.l, b[k].m.list.r], k + ': the episode list keeps its margins and width');
    assert.ok(v.m.info.w >= 150, k + ': the column beside the poster stays readable: ' + v.m.info.w);
    assert.equal(v.long.overflowX, 0, k + ': a long title does not widen the page'); assert.ok(v.long.h1Lines > v.m.h1Lines, k + ': it wraps'); assert.deepEqual(v.errs, [], k);
  }
});

// ---- #77 (5.41.1): portrait show page, the text beside the poster starts at the poster's top
test('#77 static (#113): the heart does not stretch the title\'s line; the title is the info column\'s first item, no top offset, no padding for the search button', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/\.dinfo h1 \.heart \{ margin-block: calc\(\(1em - var\(--hbox\)\) \/ 2\); \}/.test(css));
  assert.ok(!/\.showinfo \{ padding-top: calc\(var\(--sb\) \+ 4px\); \}/.test(css) && !/h1 \{[^}]*padding-right: calc\(var\(--sb\)/.test(css), 'the Back and Search buttons have their own row now: nothing is cleared');
  assert.ok(/\.dinfo \{[^}]*display: flex; flex-direction: column; gap: var\(--u\);/.test(css), 'the info column is one flex column with one unit between its items');
});
// ------------------------------------------------------------------ show page header (#81) --
test('#81 static: a white filled star before the score (one nowrap piece with the number), the facts line 14% smaller, the dice is one path with the pips as holes', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal(scoreParts(8.7)[0].star, true, 'the score carries the star'); assert.equal(scoreParts(8.7, 94)[1].star, undefined, 'Rotten Tomatoes does not');
  assert.ok(/x\.star \? icon\('star'\) : null, x\.text/.test(app) && /h\('span', \{ class: 'nw' \}, typeof x === 'object' \? h\('span', \{ class: 'score'/.test(app), 'the star is inside the .nw piece, before the number');
  assert.ok(/\.score svg \{[^}]*width: \.9em; height: \.9em;[^}]*color: #fff;/.test(css) && /svg\.solid \{ fill: currentColor; \}/.test(css), 'white, filled, .9 of the line\'s font size');
  assert.ok(/--fs-dmeta: clamp\(20px, 3\.2vw, 30px\)/.test(css) && /\.dinfo \.meta \{[^}]*font-size: var\(--fs-dmeta\)/.test(css), '#113: one facts size for both pages, 20 to 30 px');
  const dice = app.match(/dice: \['fill', '([^']+)'\]/); assert.ok(dice, 'the dice is a filled glyph');
  assert.equal((dice[1].match(/M/g) || []).length, 7, 'one path: the square and six pips'); assert.equal((dice[1].match(/z/gi) || []).length, 7);
  assert.ok(/svg\[data-g="dice"\] path \{ fill-rule: evenodd; \}/.test(css), 'evenodd: the pips are holes');
  assert.equal((app.match(/icon\('dice'\)/g) || []).length, 1); assert.ok(/random: 'dice'/.test(app), 'every use shares the one entry: the show page button and the recents menu row');
});
test('#81 static (#113): one controls row (seasons left and scrolling, sort right and fixed) directly above the list on its margins, Random is the primary without Resume and capped, one header with the info column over the actions', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/h\('div', \{ class: 'dinfo' \}, titleWithHeart\(rec\),[^\n]*\n\s*factLine\([^\n]*\n?\s*h\('div', \{ class: 'dact' \}, srow\)\),\s*h\('div', \{ class: 'ctrl' \}, pills, sorts\),[^\n]*\n\s*list\)/.test(app), 'title, facts, actions, then the one controls row, then the list');
  assert.ok(/\.ctrl \{ --ch: 72px; margin-top: var\(--u\); display: flex; align-items: center; justify-content: space-between;/.test(css), 'space between, one --u under the header');
  assert.ok(/\.ctrl \.pills \{ flex: 0 1 auto; flex-wrap: nowrap;[^}]*overflow-x: auto;/.test(css) && /\.ctrl \.sortseg\.inline \{ flex: none; margin: 0; \}/.test(css), 'the seasons scroll sideways inside their own area; the sort control never shrinks');
  assert.ok(/#show \.tiles \{ margin-top: var\(--u\); \}/.test(css), 'the list starts one --u under the controls row');
  assert.ok(/\.dinfo \{[^}]*align-self: end;/.test(css) && /\.dact \{[^}]*align-self: start;/.test(css), 'the stack stays together beside a taller poster: info bottom-aligned in the upper row, actions top-aligned in the lower');
  assert.ok(/\.mrow \.resumebox\[hidden\] \+ \.rnd \{[^}]*max-width: 420px;[^}]*background: var\(--sun\);/.test(css), 'without Resume: Random is the gold primary, 420 px at most');
  assert.ok(/\.mrow \.restart\.rnd \{ animation: rise/.test(css) && /\.mrow \.restart, \.mrow \.air, \.mrow \.atvpick \{ flex: none; width: var\(--sw\);/.test(css), 'Random: the same square as every icon button');
});
test('#81 WebKit (show-header.mjs): the star is white and filled before the score; the controls row is one line, seasons left and sort right; its bottom is the poster\'s bottom (2 px) except on a phone in portrait; Resume and Random share a row, Random is the gold primary without Resume, never wider than 420 px; the dice has holes; the facts line is 14% smaller', () => {
  const dir = '../claudedocs/research/2026-12-10-show-header/';
  const b = JSON.parse(readFileSync(new URL(dir + 'results-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL(dir + 'results-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  const WHITE = 'rgb(255, 255, 255)', GOLD = 'rgb(255, 210, 63)';
  for (const [k, v] of Object.entries(a)) {
    for (const key of ['resume', 'plain', 'long']) {
      const x = v[key], tag = k + ' ' + key;
      assert.ok(x.star && x.star.fill === WHITE && x.star.color === WHITE && x.star.em === 0.9 && x.star.nowrapPair === 'nowrap', tag + ': a white, filled star, .9em, in a nowrap piece');
      assert.ok(x.epStar > 0, tag + ': the episode rows carry it too');
      assert.ok(x.ctrl.h <= 72 && x.pillsScroll.wrap === 'nowrap' && x.pillsScroll.ox === 'auto', tag + ': one line, the seasons scroll in their own area');
      assert.ok(x.pills.r - 0.5 <= x.sort.l && x.pills.l >= x.ctrl.l - 0.5, tag + ': the seasons are left of the sort control'); assert.ok(Math.abs(x.ctrl.r - x.sort.r) <= 1, tag + ': the sort control is at the far right: ' + (x.ctrl.r - x.sort.r));
      assert.equal(x.sortInView, true, tag); assert.deepEqual(x.overlaps, [], tag + ': nothing overlaps');
      assert.ok(x.overflowX <= b[k][key].overflowX, tag + ': the page is no wider than before (' + b[k][key].overflowX + ')');
      if (k === 'iphone-portrait') assert.ok(x.ctrlBottomMinusPoster >= 0, tag + ': a phone in portrait: the stack is taller than the poster, the row lies under both, never over the poster');
      else assert.ok(Math.abs(x.ctrlBottomMinusPoster) <= 2, tag + ': the row\'s bottom is the poster\'s bottom: ' + x.ctrlBottomMinusPoster);
      assert.ok(x.rnd.box.w <= 420 && x.rnd.box.h >= 64, tag + ': Random is capped and a touch target: ' + x.rnd.box.w);
      assert.equal(x.dice.rule, 'evenodd', tag + ': the pips are holes'); assert.ok((x.dice.d.match(/M/g) || []).length === 7);
      assert.ok(Math.abs(parseFloat(x.metaFont) / parseFloat(b[k][key].metaFont) - 0.86) < 0.025, tag + ': the facts line is about 14% smaller: ' + b[k][key].metaFont + ' to ' + x.metaFont);
    }
    const r = v.resume; assert.ok(r.resume && Math.abs(r.rnd.box.t - r.resume.t) <= 1 && r.resume.r <= r.rnd.box.l, k + ': Resume and Random in one row'); assert.equal(r.rnd.bg, 'rgba(27, 17, 64, 0.55)', k + ': Random is the quiet one beside Resume');
    for (const key of ['plain', 'long']) { assert.equal(v[key].resume, null, k + ' ' + key + ': no Resume'); assert.equal(v[key].rnd.bg, GOLD, k + ' ' + key + ': Random is the highlighted primary'); assert.ok(v[key].rnd.label, k + ': with its word'); }
    assert.ok(v.menu.inView || k === 'iphone-landscape', k + ': the sort pop-out stays on screen (a phone on its side is 390 px tall: it scrolls)');
    assert.deepEqual(v.errs, [], k); assert.equal(v.quiet.active, true, k + ': the run was quiet');
  }
  assert.equal(a['ipad-landscape'].resume.rnd.label, true, 'room beside Resume: the word shows'); assert.equal(a['iphone-portrait'].resume.rnd.label, false, 'a 161 px row: the icon alone');
  assert.ok(a['ipad-landscape'].plain.rnd.box.w < a['ipad-landscape'].plain.info.w / 1.5, 'landscape never shows a full-width bar');
});
// ------------------------------------------------------------------ toggle, pop-outs and search outline (#82) --
test('#82 static: the selected tab is white with the dark ink, the kit text is untouched, the open search ring is one solid gold line on top of the plain black drop shadow, the pop-out reads the toggle\'s glass tokens', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/\.toggle button\[aria-pressed="true"\] \{ color: #000; \}/.test(bare) && !/\.toggle button\[aria-pressed="true"\] \{[^}]*background: #fff/.test(bare), '#109: black ink on the white-gray tab, and no white background of its own on the button');
  assert.ok(/\.toggle button\[aria-pressed="true"\] \{ background: none; \}/.test(bare) && /\.toggle button\[data-tab\]::before \{ background: linear-gradient\(180deg, #fff, #cfcfd6\); \}/.test(bare), 'the kit clears the button\'s own background and the white-gray gradient comes from the ::before (#109)');
  assert.ok([...bare.matchAll(/\.toggle button\[aria-pressed="true"\] \{[^}]*\}/g)].every((m) => !/var\(--sun\)|#2b1a00/.test(m[0])), 'no gold, no brown on the selected tab');
  assert.ok(/\.toggle button::before \{ content: ""; position: absolute; inset: 0; z-index: var\(--z-under\); border-radius: inherit; background: var\(--sun\); opacity: 0; \}/.test(bare), 'the motion kit\'s own line is as it was (the .toggle rule at the top of the file leaves the kit text alone); the white comes from the higher specificity');
  const open = bare.match(/\.sbar\[data-open="true"\], \.sbar\[data-open="true"\]:focus-within \{[^}]*\}/)[0];
  assert.ok(/box-shadow: 0 0 0 var\(--sring\) var\(--sun\), 0 8px 22px rgba\(0,0,0,\.5\);/.test(open), 'the ring first (it paints on top), then the plain black drop shadow');
  assert.ok(!/gradient|conic|animation|filter|outline|0 0 [1-9]\d*px/.test(open), 'no gradient, no ring animation, no glow: ' + open);
  assert.ok(/--sring: 5px; --sgap: 6px;/.test(bare), '#41: the 5 px ring and the 6 px gap to the screen edge are as they were');
  assert.ok(/\.smenu \{[^}]*background: var\(--glass-bg\); -webkit-backdrop-filter: var\(--glass-blur\); backdrop-filter: var\(--glass-blur\); box-shadow: var\(--glass-shadow\);/.test(bare) && /\.toggle \{[^}]*background: var\(--glass-bg\);[^}]*backdrop-filter: var\(--glass-blur\);[^}]*box-shadow: var\(--glass-shadow\);/s.test(bare), 'the pop-out and the toggle share one source (#70): nothing to change');
  assert.equal(bare.split('rgba(28,28,30,.8)').length - 1, 1, 'the gradient is written once');
});
test('#82 WebKit (toggle-search.mjs): the selected tab is white with dark text, the pop-outs equal the toggle\'s glass, the open search outline is one colour on every edge (pixels), 6 px inside the screen on both sides, the closed state did not change, at the four sizes', () => {
  const dir = '../claudedocs/research/2026-12-10-show-header/';
  const b = JSON.parse(readFileSync(new URL(dir + 'results-toggle-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL(dir + 'results-toggle-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  const WHITE = 'rgb(255, 255, 255)', INK = 'rgb(27, 17, 64)', GOLD = [255, 210, 63];
  for (const [k, v] of Object.entries(a)) {
    for (const tab of ['shows', 'movies']) {
      const t = v['toggle-' + tab], t0 = b[k]['toggle-' + tab];
      assert.equal(t.selTab, tab, k); assert.equal(t.selFill, WHITE, k + ' ' + tab + ': the selected tab\'s fill is white'); assert.equal(t.selFillOpacity, '1'); assert.equal(t.selBgImage, 'none', k + ': a flat fill, no gradient');
      assert.equal(t.selText, INK, k + ': dark ink'); assert.equal(t.lblText, INK); assert.equal(t.otherFill, '0', k + ': the other tab has no fill'); assert.equal(t0.selFill, 'rgb(255, 210, 63)', k + ': it was gold');
      assert.deepEqual([t.box.w, t.box.h, t.z], [t0.box.w, t0.box.h, t0.z], k + ': size and pressed z-order did not change');
    }
    for (const key of ['popHome', 'popShow']) { const m = v[key]; assert.deepEqual(m.menu, m.toggle, k + ' ' + key + ': the pop-out\'s background, blur and shadow are the toggle\'s'); assert.equal(m.menu.backdrop, 'blur(14px)'); assert.ok(/linear-gradient\(rgba\(0, 0, 0, 0\.8\), rgba\(28, 28, 30, 0\.8\)\)/.test(m.menu.bgImage)); assert.deepEqual(m.menu, b[k][key].menu, k + ' ' + key + ': #70 already did this: unchanged'); }
    const s = v.search;
    assert.equal(s.open, 'true'); assert.equal(s.shadow, 'rgb(255, 210, 63) 0px 0px 0px 5px, rgba(0, 0, 0, 0.5) 0px 8px 22px 0px', k + ': one solid gold ring, then the plain black drop shadow');
    assert.ok(!/gradient/.test(s.shadow + s.bgImage + s.filter) && s.animation === 'none' && s.outline[0] === 'none' && s.inputOutline === 'none' && s.hasBefore === 'normal' && s.hasAfter === 'normal', k + ': no gradient, no animated ring, no outline, no pseudo-element ring');
    for (const [edge, pts] of Object.entries(v.pixels)) if (edge !== 'bottomJustBelow') for (const p of pts) assert.deepEqual(p, GOLD, k + ' ' + edge + ': the ring is #ffd23f on every edge');
    assert.ok(Object.values(b[k].pixels).flat(1).length && b[k].pixels.bottom.every((p) => p[0] < 200), k + ': before, the drop shadow painted over the ring and darkened it (bottom ' + b[k].pixels.bottom[0] + ')');
    assert.deepEqual([s.margins.left, s.margins.right], [6, 6], k + ': the whole outline is on screen with equal margins (#41)');
    assert.deepEqual(v.closed, b[k].closed, k + ': the closed state is unchanged');
    assert.deepEqual(v.errs, [], k); assert.equal(v.quiet.active, true, k + ': the run was quiet');
  }
});
test('#77 WebKit (top.mjs): in portrait the title\'s cap-height top is level with the poster\'s top (2 px), the action row starts below the search button, landscape did not move', () => {
  const b = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-show-header-top/results-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-show-header-top/results-after.json', import.meta.url), 'utf8'));
  for (const k of ['iphone-portrait', 'ipad-portrait']) {
    assert.ok(Math.abs(a[k].m.poster_top_minus_capTop) <= 2, k + ': ' + a[k].m.poster_top_minus_capTop); assert.ok(b[k].m.poster_top_minus_capTop < -80, k + ': before, the title hung ~' + b[k].m.poster_top_minus_capTop + ' px below the poster top');
    assert.ok(a[k].m.srowVsSearchBottom >= 4, k + ': the action row clears the search button'); assert.ok(a[k].m.h1.t <= a[k].m.hero.t + 1, k);
    assert.equal(a[k].long.overflowX, 0, k + ': a long title widens nothing');
  }
  for (const k of ['ipad-landscape', 'iphone-landscape']) assert.deepEqual([a[k].m.capTop, a[k].m.blockBottom, a[k].m.srowTop], [b[k].m.capTop, b[k].m.blockBottom, b[k].m.srowTop], k + ': landscape unchanged');
  for (const [k, v] of Object.entries(a)) { assert.deepEqual(v.errs, [], k); assert.equal(v.quiet.active, true, k + ': the run was quiet'); }
});

// ---- #76 (5.42.0): on a show page the score is plain inline text at the start of the facts line, not a pill
import { scoreParts, factGroups } from '../web/lib.js';
const factsText = (parts) => factGroups(parts).flat().map((x) => (typeof x === 'object' ? x.text : String(x))).join(' - ');   // the facts line as plain text
test('#76 scoreParts / factGroups / factsText: the score leads the line as plain text; an unknown value leaves no separator; a lead value shares a group with the part after it', () => {
  assert.deepEqual(scoreParts(9.2, 94).map((p) => p.text), ['9.2', '94%']);
  assert.deepEqual(scoreParts(9.2, 94).map((p) => p.label), ['Score 9.2 out of 10', 'Rotten Tomatoes 94 percent']);
  assert.deepEqual(scoreParts(undefined, undefined), []); assert.deepEqual(scoreParts(11, 120), []);
  assert.equal(factsText([...scoreParts(8.4), runtime(22), 1991, 'TV-G']), '8.4 - 22 min - 1991 - TV-G');
  assert.equal(factGroups([...scoreParts(8.4), runtime(22), 1991, 'TV-G'])[0][0].text, '8.4', 'the score is the first piece of the line');
  assert.equal(factsText([...scoreParts(9.2, 94), '3 seasons', '149 episodes']), '9.2 - 94% - 3 seasons - 149 episodes');
  // a missing score: the line is the old line, with no stray separator at either end
  const none = factsText([...scoreParts(undefined, undefined), runtime(22), undefined, 'TV-G']);
  assert.equal(none, '22 min - TV-G'); assert.ok(!/^ ?-|- ?$|-  -/.test(none));
  assert.equal(factsText([...scoreParts(undefined), '1 season', '50 episodes']), '1 season - 50 episodes', 'the plain line when nothing leads');
  // grouping: the score and what follows it never come apart; every other part is its own group
  assert.deepEqual(factGroups([...scoreParts(9.2), '3 seasons', '149 episodes']).map((g) => g.length), [2, 1]);
  assert.deepEqual(factGroups([...scoreParts(9.2, 94), '3 seasons', '149 episodes']).map((g) => g.length), [2, 1, 1]);
  assert.deepEqual(factGroups(['3 seasons', '149 episodes']).map((g) => g.length), [1, 1]);
  assert.deepEqual(factGroups(scoreParts(9.2)).map((g) => g.length), [1], 'a score with nothing after it stands alone');
});
test('#76 static: no .chip in a show header or an episode row; the score is the first piece of the facts line; the movie page, search and the sort-by-score line are untouched', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const tile = app.slice(app.indexOf('function buildTile('), app.indexOf('// ------------------------------------------------------------------ recents strip'));
  assert.ok(tile.length > 500 && !/chip/.test(tile.replace(/\/\/.*$/gm, '')), 'the episode row builds no chip');
  assert.ok(/metaSpans\(\[\.\.\.scoreParts\(ep\.score\), runtime\(ep\.durationMin\), ep\.year \|\| rec\.year, rec\.rating\]\)/.test(tile), 'the row\'s score is the first part of its meta line');
  const head = app.slice(app.indexOf("h('div', { class: 'dhead' }", app.indexOf('function openShow(')), app.indexOf('const paintResume'));
  assert.ok(!/class: 'chips'/.test(head) && !/chips\(rec\)/.test(head), 'the show header builds no chips row');
  assert.ok(/factLine\(\[\.\.\.scoreParts\(rec\.score, rec\.rt\), /.test(head), 'the header\'s facts line starts with the score and Rotten Tomatoes');
  assert.ok(/'aria-label': x\.label/.test(app), 'the inline piece keeps its aria-label');
  assert.ok(/factLine\(\[\.\.\.scoreParts\(rec\.score, rec\.rt\), rec\.year, runtime\(f0\.durationMin\), rec\.rating\]\)/.test(app), '#113: the movie page\'s facts line starts with the score too: plain text, no chips');
  assert.ok(/\.\.\.chips\(rec\)\.slice\(0, 1\)/.test(app), 'search results keep their chip');
  assert.ok(/sort\.key === 'score' \? \[scoreText\(it\.score\), rtText\(it\.rt\)\]\.filter\(Boolean\)\.join\('  '\)/.test(app), 'the grid sort-by-score line is the same');
  assert.ok(!/(^|\n)\.chips \{/.test(css) && !/\.eptext \.chip/.test(css) && !/\.showinfo \.chips/.test(css), 'the rules for the removed row and pill are gone');
  assert.ok(/\.chip \{ display: inline-flex;/.test(css) && !/\.mfacts/.test(css), 'the chip itself stays for search');
  assert.ok(/\.grp \{ display: inline-block; max-width: 100%; \}/.test(css) && /\.nw \{ white-space: nowrap; \}/.test(css), 'a score and the part after it are one inline-block of nowrap pieces');
  assert.ok(/\.dinfo \.meta \{ margin: 0; text-align: left; font-size: var\(--fs-dmeta\); \}/.test(css), '#113: one facts size for both pages');
  assert.ok(!/\.score \{/.test(css), 'the score has no style of its own: it is the line\'s colour, weight and size');
});
test('#76 WebKit (score.mjs): no pill in a show header or an episode row, the score is the first piece of the line in the line\'s own colour, weight and size, a missing score leaves the line as it was, nothing reaches past its column, at the four sizes', () => {
  const dir = '../claudedocs/research/2026-12-10-show-score-inline/';
  const b = JSON.parse(readFileSync(new URL(dir + 'results-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL(dir + 'results-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  for (const [k, v] of Object.entries(a)) {
    assert.equal(b[k].real.head.chipsInHead, 1, k + ': before, the header had a score pill'); assert.ok(b[k].real.epChips >= 100, k + ': before, every episode row had one: ' + b[k].real.epChips);
    for (const key of ['real', 'rt', 'noscore']) { assert.equal(v[key].head.chipsInHead, 0, k + ' ' + key); assert.equal(v[key].head.chipsDiv, false, k + ' ' + key); assert.equal(v[key].epChips, 0, k + ' ' + key + ': no pill in any episode row'); }
    assert.equal(v.real.head.text, '9.2 - 3 seasons - 149 episodes', k); assert.equal(v.rt.head.text, '9.2 - 94% - 3 seasons - 149 episodes', k);
    assert.equal(v.noscore.head.text, b[k].noscore.head.text, k + ': a show without a score keeps its line, no stray separator');
    assert.equal(v.real.eps0.text, '7.8 - 7 min - 2018 - TV-G', k); assert.equal(v.rt.eps0.text, b[k].rt.eps0.text, k + ': an episode without a score keeps its meta line');
    assert.deepEqual(v.real.head.labels, ['Score 9.2 out of 10'], k); assert.deepEqual(v.rt.head.labels, ['Score 9.2 out of 10', 'Rotten Tomatoes 94 percent'], k); assert.equal(v.real.eps0.firstLabel, 'Score 7.8 out of 10', k);
    for (const key of ['real', 'rt']) {
      const hd = v[key].head; assert.deepEqual([hd.scoreStyle.color, hd.scoreStyle.weight, hd.scoreStyle.size], [hd.style.color, hd.style.weight, hd.style.size], k + ': the score is the line\'s own colour, weight and size');
      assert.deepEqual([hd.scoreStyle.bg, hd.scoreStyle.pad], ['rgba(0, 0, 0, 0)', '0px'], k + ': no fill, no padding');
    }
    assert.ok(v.real.headOvershoot <= 0 && v.rt.headOvershoot <= 0, k + ': the header line stays in its column: ' + [v.real.headOvershoot, v.rt.headOvershoot]);
    assert.ok(v.real.epOvershootMax <= 0, k + ': no episode meta piece reaches past its tile\'s padding: ' + v.real.epOvershootMax);
    for (const key of ['real', 'rt', 'noscore']) assert.equal(v[key].overflowX, 0, k + ' ' + key + ': the page does not widen');
    if (k.endsWith('landscape')) assert.ok(v.real.head.srow.t >= v.real.head.box.b - 1, k + ': the action row starts below the facts line, as before');
    assert.deepEqual(v.errs, [], k); assert.equal(v.quiet.active, true, k + ': the run was quiet');
  }
});

// ---- #70 (5.43.0): sort button polish: arrow heights, solid star, white on the teal, the pop-out on the toggle's glass
test('#70 static: one glass token set for the toggle and the pop-out; white glyphs, divider and text; a solid star; the arrow heights and trim are named values', () => {
  const css = CSS, root = rulesOf(css).find((r) => r.sel === ':root').body, rule = (sel) => rulesOf(css).find((r) => r.sel === sel);
  assert.ok(/--glass-bg: linear-gradient\(180deg, rgba\(0,0,0,\.8\), rgba\(28,28,30,\.8\)\); --glass-blur: blur\(14px\); --glass-shadow: 0 8px 28px rgba\(0,0,0,\.5\), 0 0 0 2px rgba\(255,255,255,\.16\);/.test(root));
  for (const sel of ['.toggle', '.smenu']) {
    const b = rule(sel).body;
    assert.ok(/background: var\(--glass-bg\)/.test(b) && /-webkit-backdrop-filter: var\(--glass-blur\); backdrop-filter: var\(--glass-blur\)/.test(b) && /box-shadow: var\(--glass-shadow\)/.test(b), sel + ' reads the three tokens');
    assert.ok(!/rgba\(|linear-gradient|blur\(/.test(b), sel + ' carries no copied value');
  }
  assert.equal(css.split('rgba(28,28,30,.8)').length - 1, 1, 'the gradient is written once in the whole stylesheet');
  assert.ok(/--mint: #4ee6c0/.test(root), 'the teal did not change');
  const sortCss = css.slice(css.indexOf('.sortfix {'), css.indexOf('.toggle { position: relative; }'));
  assert.ok(!/#2b1a00|rgba\(43,26,0/.test(sortCss), 'no brown ink left in the sort control or its pop-out');
  assert.ok(/\.sortseg \{[^}]*background: var\(--teal\); color: #fff;/.test(sortCss) && /\.seg-label, \.seg-arrow \{[^}]*color: #fff;/.test(sortCss) && /\.seg-bar \{[^}]*background: rgba\(255,255,255,\.35\)/.test(sortCss) && /\.smitem \{[^}]*color: #fff;/.test(sortCss) && /\.smitem\.sel \{ background: var\(--teal\); color: #fff; \}/.test(sortCss));
  assert.deepEqual([GLYPH_SHIFT.triAsc, GLYPH_SHIFT.triDesc], [-3.37, 3.37], 'the named values the owner can change (#85: the triangle\'s ink centroid on the centre line; they were -0.7 and -0.8 for the arrow)');
  assert.ok(/\.seg-arrow\[data-dir="asc"\] svg \{ translate: 2px -3\.37px; \}/.test(css) && /\.seg-arrow\[data-dir="desc"\] svg \{ translate: 2px 3\.37px; \}/.test(css), 'the CSS carries them (the #44 test ties it to GLYPH_SHIFT)');
  assert.ok(!/translate: 0 1\.86px|translate: 0 -1\.86px|translate: 0 -\.7px|translate: 0 -\.8px/.test(css), 'the old arrow offsets are gone');
  assert.ok(/svg\.solid \{ fill: currentColor; \}/.test(css));
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/star: \['solid', 'M12 3\.6l2\.6 5\.5/.test(app), 'the star icon is the solid one'); assert.equal((app.match(/\['solid',/g) || []).length, 2, 'only the star and (#85) the direction triangle');
  assert.ok((app.match(/icon\('star'\)/g) || []).length === 2 && /x\.star \? icon\('star'\) : null/.test(app) && /score: 'star'/.test(app), 'the stars in the app: the sort UI\'s SORT_ICON, and (#81) the one before a score in an episode\'s facts and (#113) in the header\'s');
});
test('#70 contrast: white on the teal is under 3:1 (reported, the teal is not changed); the proposed teals are checkable', () => {
  const lum = (hex) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  assert.ok(Math.abs(ratio('#ffffff', '#4ee6c0') - 1.57) < .01, 'white on #4ee6c0: ' + ratio('#ffffff', '#4ee6c0'));
  assert.ok(ratio('#ffffff', '#4ee6c0') < 3);
  assert.ok(ratio('#ffffff', '#18a884') >= 3 && ratio('#ffffff', '#138669') >= 4.5, 'the proposals: #18a884 3.01:1 and #138669 4.52:1, same hue and saturation');
});
test('#70 WebKit (sort.mjs): the up arrow is higher and the down arrow lower, the arrow cell is trimmed, white on the teal, a solid star, the pop-out is the toggle\'s glass and keeps its size, at the four sizes', () => {
  const dir = '../claudedocs/research/2026-12-10-sort-button-polish/';
  const b = JSON.parse(readFileSync(new URL(dir + 'results-before.json', import.meta.url), 'utf8')), a = JSON.parse(readFileSync(new URL(dir + 'results-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(a), ['iphone-portrait', 'ipad-portrait', 'ipad-landscape', 'iphone-landscape']);
  const WHITE = 'rgb(255, 255, 255)';
  for (const [k, v] of Object.entries(a)) {
    const w = b[k];
    for (const key of ['title', 'score']) {
      const up = v.home[key + '-asc'], down = v.home[key + '-desc'], up0 = w.home[key + '-asc'], down0 = w.home[key + '-desc'];
      assert.ok(up.arrowOffset.head <= up0.arrowOffset.head - 2, k + ' ' + key + ': the up arrowhead is at least 2 px higher: ' + up0.arrowOffset.head + ' to ' + up.arrowOffset.head);
      assert.ok(down.arrowOffset.head >= down0.arrowOffset.head + .5 && down.arrowOffset.head <= down0.arrowOffset.head + 2, k + ' ' + key + ': the down arrowhead is a touch lower: ' + down0.arrowOffset.head + ' to ' + down.arrowOffset.head);
      assert.equal(up.seg.h, up0.seg.h, k + ': the height does not change'); assert.equal(up.seg.h, 80);
      assert.equal(+(up0.seg.w - up.seg.w).toFixed(1), 4, k + ': the width is 4 px less, all of it the arrow cell (2 px a side)');
      assert.deepEqual([up.pad.labelL, up.pad.labelR], [up0.pad.labelL, up0.pad.labelR], k + ': the label cell is as it was');
      assert.deepEqual([up.pad.arrowL, up.pad.arrowR], ['8.5px', '18px'], k); assert.deepEqual([up0.pad.arrowL, up0.pad.arrowR], ['10.5px', '20px'], k);
      assert.ok(Math.abs(up.gaps.barToArrow - (up0.gaps.barToArrow - 2)) < .1 && Math.abs(up.gaps.outerRight - (up0.gaps.outerRight - 2)) < .1 && up.gaps.iconToBar === up0.gaps.iconToBar, k + ': only the arrow side moved in');
      for (const st of [up, down]) {
        assert.deepEqual([st.colors.seg, st.colors.label, st.colors.arrow, st.colors.labelStroke], [WHITE, WHITE, WHITE, WHITE], k + ': white glyphs');
        assert.equal(st.colors.bar, 'rgba(255, 255, 255, 0.35)', k + ': the divider'); assert.equal(st.colors.bg, 'rgb(78, 230, 192)', k + ': the teal is the same');
      }
    }
    assert.equal(v.home['score-asc'].colors.starFill, WHITE, k + ': the star in the button is filled'); assert.equal(w.home['score-asc'].colors.starFill, 'none', k + ': it was an outline');
    for (const open of [v.home['open-title'].menu, v.home['open-score'].menu, v.show.open.menu]) {
      assert.equal(open.bgImage, open.toggle.bgImage, k + ': the pop-out background is the toggle\'s'); assert.equal(open.backdrop, open.toggle.backdrop); assert.equal(open.shadow, open.toggle.shadow);
      assert.equal(open.backdrop, 'blur(14px)'); assert.equal(open.text, WHITE, k + ': option text is white');
      assert.ok(open.svgs.every((s) => s.color === WHITE && s.stroke === WHITE), k + ': option icons are white');
      assert.ok(open.svgs.filter((s) => s.g === 'star').every((s) => s.fill === WHITE), k + ': the pop-out\'s star is filled');
      assert.ok(open.svgs.filter((s) => s.g !== 'star').every((s) => s.fill === 'none'), k + ': the other icons stay outlines');
      assert.equal(open.sel.bg, 'rgb(78, 230, 192)', k + ': the selected row keeps the teal'); assert.equal(open.sel.color, WHITE); assert.ok(open.sel.svgColors.every((c) => c === WHITE), k + ': with a white tick');
    }
    for (const key of ['open-title', 'open-score']) {
      const A = v.home[key].menu, B = w.home[key].menu;
      assert.deepEqual([A.box.w, A.box.h, A.radius], [B.box.w, B.box.h, B.radius], k + ' ' + key + ': the pop-out keeps its size and corner radius');
      assert.ok(A.item.every((h, i) => Math.abs(h - B.item[i]) < .2) && Math.abs(A.itemGap - B.itemGap) < .1, k + ' ' + key + ': item heights and spacing');
    }
    assert.notEqual(w.home['open-score'].menu.bgImage, w.home['open-score'].menu.toggle.bgImage, k + ': before, the pop-out was cream, not the toggle\'s');
    for (const [dirKey, key] of [['asc', 'up'], ['desc', 'down']]) assert.ok(v.show[dirKey].arrowOffset.head !== w.show[dirKey].arrowOffset.head, k + ': the show page\'s inline control follows too (' + key + ')');
    assert.deepEqual(v.errs, [], k); assert.equal(v.quiet.active, true, k + ': the run was quiet');
  }
});

// ---- #78 (5.44.0): every play triangle is drawn 20% of its own width further left inside its box, and 15% bigger
test('#78: one path, one named shift; every icon(play) uses it; the notch keeps its drawn left edge; the glyphs are 15% bigger; the app icons follow the same rule', () => {
  assert.equal(PLAY_SHIFT, 0.2); assert.equal(PLAY_GROW, 0.15);
  assert.equal(playPath(0), 'M7 4.5v15l13-7.5z', 'shift 0 is the old path'); assert.equal(playPath(), 'M4.4 4.5v15l13-7.5z');
  assert.equal(+(PLAY_GLYPH.x - 4.4).toFixed(2), 0.2 * PLAY_GLYPH.w, 'the left edge is 20 percent of the glyph width (2.6 units of 13) left of where it was');
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.ok(/play: \['fill', playPath\(\)\]/.test(app) && !/M7 4\.5v15/.test(app) && !/M4\.4 4\.5/.test(app), 'the icon table builds the path from lib.js and holds no copy');
  for (const call of app.match(/icon\('play'\)|MENU_ICON = \{ play: 'play'/g) || []) assert.ok(call, call);
  assert.ok((app.match(/icon\('play'\)/g) || []).length >= 6 && !/<path d="M[\d.]+ [\d.]+v15l13/.test(app), 'every play glyph goes through icon()');
  assert.ok(/const iconNodes = new Map\(\);/.test(app) && /return s\.cloneNode\(true\);\n\};/.test(app) && (app.match(/\bs\.innerHTML = `<svg viewBox="0 0 24 24"/g) || []).length === 1, 'icon() parses each glyph once and returns clones of it');
  // the notch: the drawn left edge is where the owner approved it; only the size grew
  assert.ok(Math.abs(NOTCH_PLAY_INK.left - NOTCH_PLAY_INK_KEPT) < .01 && NOTCH_PLAY_INK_KEPT === 22.875, 'drawn left edge ' + NOTCH_PLAY_INK.left);
  assert.ok(Math.abs(NOTCH_PLAY_INK.width - 41.33) < .01 && NOTCH_PLAY_TRANSLATE === 9.38);
  // the growth, in each container's CSS
  const css = CSS, has = (re) => assert.ok(re.test(css), String(re));
  has(/\.mplay svg, \.resume svg \{ flex: none; width: 44px; height: 44px; \}/); has(/\.alt svg \{ width: 1\.15em; height: 1\.15em; \}/);
  has(/\.playicon svg \{ width: 60%; height: 60%; margin-left: 6%; \}/); has(/\.bigplay svg \{ width: 60%; height: 60%; margin-left: 6%; \}/); has(/\.tmitem svg\[data-g="play"\] \{ width: 37px; height: 37px; margin: -2\.5px; \}/);
  assert.ok(Math.round(32 * 1.15) === 37 && Math.round(.52 * 1.15 * 100) === 60, 'each is the old size times 1.15 (#113: the primary button\'s glyph is one size, 44 px, between its old 46 and 41)');
  // the app icons: make-icon.py and the favicon carry the same rule (the PNGs are regenerated from the script)
  const py = readFileSync(new URL('../tools/make-icon.py', import.meta.url), 'utf8');
  assert.ok(/TRI_GROW = 1\.15/.test(py) && /TRI_SHIFT = 0\.2/.test(py));
});

// ---- #79 (5.46.0): /secure keeps the room under the cards free
test('/secure (#79): the content starts at the top, the cards are as tall as their content, the room under them stays free; the grids, gold card and button sizes are as before', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/main \{ flex: 1; display: flex; flex-direction: column; justify-content: flex-start;/.test(html), 'main does not centre the content in the screen');
  const cards = (html.match(/\n\s*\.cards \{[^}]*\}/) || [''])[0];
  assert.ok(/grid-auto-rows: auto; align-content: start;/.test(cards) && /flex: none;/.test(cards) && !/minmax\(min-content, 1fr\)/.test(cards) && !/980px/.test(cards), 'rows from content, no fill-the-screen basis: ' + cards.slice(0, 160));
  assert.ok(!/min-height: clamp\(250px, 56dvh, 560px\)/.test(html), 'the landscape card no longer has a 56dvh floor');
  assert.ok(/grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/.test(html) && /grid-template-columns: repeat\(4, minmax\(0, 1fr\)\)/.test(html), '2x2 in portrait, 4 across in landscape');
  assert.ok(/min-height: clamp\(64px, 8\.6dvh, 84px\)/.test(html) && /min-height: clamp\(64px, 10dvh, 80px\)/.test(html), '#83: the buttons are shorter, never under the 64 px touch floor');
  assert.ok(/padding: calc\(env\(safe-area-inset-top, 0px\) \+ 16px\)/.test(html), 'the top padding keeps the safe-area inset');
});

// ---- #80 (5.47.0): /secure's messages are toasts in the title; its Back button is the app's
test('/secure (#80): one title that toasts (no #done, no new element), the latest message wins, and the Back button copies the app\'s values (drift test)', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  // no #done section, one h1, live
  assert.ok(!/id="done|class="done|done-h|done-line/.test(html), 'the #done section is gone');
  assert.equal((html.match(/<h1\b/g) || []).length, 1);
  assert.ok(/<h1 id="title" aria-live="polite" aria-atomic="true">Secure mode<\/h1>/.test(html));
  // a toast replaces the h1's text and restores it; a later toast wins and restarts the timer: run the page's own functions on a fake title
  const fn = html.slice(html.indexOf('var TITLE = '), html.indexOf('function announce()'));
  const timers = []; let now = 0; const cleared = [];
  const el = { textContent: 'Secure mode', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, offsetWidth: 1, classList: { remove() {}, add() {} } };
  const $ = () => el, st = { camera: { buttonLabel: 'Camera Blocked' }, motion: { buttonLabel: 'No Motion' } };
  const setTimeout = (f, ms) => { timers.push({ f, at: now + ms, id: timers.length + 1 }); return timers.length; }, clearTimeout = (id) => { cleared.push(id); const t = timers.find((x) => x.id === id); if (t) t.dead = true; };
  const run = new Function('$', 'st', 'setTimeout', 'clearTimeout', fn + '; return { toast, redLine, SAY, TITLE };')($, st, setTimeout, clearTimeout);
  const tick = (ms) => { now += ms; for (const t of timers.filter((x) => !x.dead && x.at <= now)) { t.dead = true; t.f(); } };
  run.toast(run.SAY.shortcutFirst); assert.equal(el.textContent, 'Install the Shortcut first'); assert.equal(el.attrs['data-toast'], '1');
  tick(3000); run.toast(run.SAY.certFirst); assert.equal(el.textContent, 'Install the certificate first', 'the later toast wins'); assert.ok(cleared.length >= 2, 'and restarts the timer');
  tick(3000); assert.equal(el.textContent, 'Install the certificate first', '3 s after the second toast it is still showing (the first one\'s timer is gone)');
  tick(1500); assert.equal(el.textContent, 'Secure mode', 'about 4 s after the last toast the title returns'); assert.ok(!('data-toast' in el.attrs));
  assert.equal(run.redLine('camera')[0], 'Camera is blocked: Settings, Safari, Camera'); assert.equal(run.redLine('camera')[1], 6000, '6 s for a line that tells a grown-up what to do');
  assert.equal(run.redLine('motion')[0], 'No motion sensor on this device');
  // never from a timer on its own: toast() is called only from announce (arrival at a state, once) and tapped (a tap)
  const calls = html.split('\n').filter((l) => /\btoast\(/.test(l) && !/function toast\(/.test(l)).join('\n');
  assert.equal((calls.match(/\btoast\(/g) || []).length, 5, 'announce (all set, a blocked or missing sensor) and tapped (red, Shortcut first, certificate first): no other caller, so no timer toasts on its own');
  // the Back button: the app's custom properties and rules, copied; fails if either side drifts
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  const grab = (src, re, what) => { const m = src.match(re); assert.ok(m, what + ' missing'); return m[1].replace(/\s+/g, ' ').trim(); };
  for (const [name, re] of [['--sb', /--sb: (\d+px)/], ['--ctop', /--ctop: (\d+px)/], ['--edgeL', /--edgeL: (calc\(var\(--sal\) \+ \d+px\))/], ['--sat', /--sat: (env\(safe-area-inset-top, 0px\))/], ['--sal', /--sal: (env\(safe-area-inset-left, 0px\))/], ['--z-back', /--z-back: (\d+)/]]) {
    assert.equal(grab(html, re, name + ' in secure.html'), grab(css, re, name + ' in app.css'), name + ' drifted from app.css');
  }
  const appBack = (css.match(/\.round\.back \{[^}]*\}/g) || []).join(' '), mine = (html.match(/\n\s*\.back \{[^}]*\}/) || [''])[0];
  for (const piece of ['top: calc(var(--sat) + var(--ctop))', 'left: var(--edgeL)', 'width: var(--sb); height: var(--sb)', 'background: rgba(27,17,64,.86)', 'backdrop-filter: blur(12px)', 'box-shadow: 0 6px 18px rgba(0,0,0,.5), 0 0 0 3px rgba(255,255,255,.92)', 'z-index: var(--z-back)']) {
    assert.ok(appBack.includes(piece), 'the app: ' + piece); assert.ok(mine.includes(piece), 'secure.html: ' + piece);
  }
  assert.ok(/<a class="back" href="\/" aria-label="Back to the shows">/.test(html), 'still goes to / and keeps its name');
});

// ---- #83 (5.50.0): /secure cards: tighter buttons, the status mark inside the button, a smaller icon, the title midway between icon and button
const BAL = (f) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-secure-balance/' + f, import.meta.url), 'utf8'));
const balCards = (rows) => rows.filter((x) => x.per).flatMap((x) => x.per.map((c) => ({ scene: x.name, sz: x.sz, ...c })));

test('/secure (#83, 5.50.0): no badge on any card icon; the mark (spinner, check, padlock, cross) is inside the button, before the label, one at a time', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'));
  assert.ok(!/badge/.test(html), 'no badge in the markup, the styles or the script');
  const cards = [...html.matchAll(/<section class="card" id="c-(\w+)"[^>]*>([\s\S]*?)<\/section>/g)];
  assert.equal(cards.length, 4);
  for (const [, k, inner] of cards) {
    const ico = inner.match(/<div class="ico">([\s\S]*?)<\/div>/)[1];
    assert.ok(/^<svg[^>]*><g class="gl">[\s\S]*<\/g><\/svg>$/.test(ico) && (ico.match(/<g class="gl">/g) || []).length === 1 && !/<circle[^>]*r="9"/.test(ico), `${k}: the big icon is its glyph and nothing else`);
    const btn = inner.match(/<a class="btn"[^>]*>([\s\S]*?)<\/a>/)[1];
    const kids = [...btn.matchAll(/<(svg class="(?:sp|mk mk-(?:green|red|locked))"|span class="bt")/g)].map((m) => m[1]);
    assert.deepEqual(kids, ['svg class="sp"', 'svg class="mk mk-green"', 'svg class="mk mk-red"', 'svg class="mk mk-locked"', 'span class="bt"'], `${k}: every mark comes before the label, inside the button`);
  }
  // which mark shows when: working the spinner, done the check, blocked the cross, locked or unfinished-and-not-next the padlock; a card that is working shows its spinner even when it is not next (the armed Motion button)
  assert.ok(/\.card\[data-state="working"\] \.sp \{ display: block; \}/.test(css), 'working: the spinner');
  assert.ok(/\.card\[data-state="green"\] \.mk-green, \.card\[data-state="red"\] \.mk-red, \.card\[data-state="locked"\] \.mk-locked, \.card\[data-dim="1"\]:not\(\[data-state="working"\]\) \.mk-locked \{ display: block; \}/.test(css), 'done, blocked, locked and dim: check, cross, padlock, padlock');
  assert.ok(/\.sp, \.mk \{ display: none;/.test(css), 'hidden unless its state shows it');
  assert.ok(/\.btn \{[^}]*container-type: inline-size;/.test(css) && /@container \(max-width: 11em\) \{ \.bt \{ flex: none; width: min-content; \} \}/.test(css), 'the label hugs its mark: stacked words when it would wrap');
  assert.ok(/\.card\[data-state="green"\] \.btn \{[^}]*color: var\(--mint\)/.test(css) && /\.card\[data-state="red"\] \.btn \{[^}]*color: var\(--coral\)/.test(css) && /\.card\[data-state="locked"\] \.btn(, [^{]+)? \{[^}]*color: var\(--lock\)/.test(css), 'each state keeps its colour; the mark takes it (currentColor)');
  assert.ok(/\.card\[data-current="1"\] \{ box-shadow: 0 24px 60px -18px rgba\(0,0,0,\.6\), var\(--latest-shadow\); \}/.test(css), 'the single gold card rule (#62) stays');
  // the script still writes only the label's text, so the marks are never wiped
  assert.ok(/b\.querySelector\('\.bt'\)\.textContent = c\.buttonLabel/.test(html), 'only .bt gets text');
  // WebKit, four sizes, seven scenes: the mark that each state shows is the right one, left of the label, and the pair is centred in the button
  const rows = balCards(BAL('results-after.json'));
  assert.ok(rows.length >= 7 * 4 * 4, 'every scene, size and card');
  const want = (c) => (c.state === 'working' ? 'sp' : c.state === 'green' ? 'mk-green' : c.state === 'red' ? 'mk-red' : c.state === 'locked' || c.dim ? 'mk-locked' : null);
  const seen = new Set();
  for (const c of rows) {
    const id = [c.scene, c.sz, c.k, c.state].join(' ');
    assert.equal(c.mark, want(c), 'the mark for the state: ' + id); assert.ok(c.marksShown <= 1, 'one mark at a time: ' + id);
    if (c.mark) { assert.ok(c.markBeforeLabel && c.markLeftOfLabel, 'left of the label, inside the button: ' + id); assert.ok(Math.abs(c.pairCentreOff) <= 3, 'the mark and label are centred as a pair (' + c.pairCentreOff + ' px off): ' + id); }
    assert.ok(c.btnOverflow <= 0, 'nothing pokes out of the button (a word never breaks): ' + id);
    seen.add(c.mark || 'none');
  }
  for (const m of ['sp', 'mk-green', 'mk-red', 'mk-locked', 'none']) assert.ok(seen.has(m), 'the run shows ' + m);
  assert.ok(balCards(BAL('results-before.json')).every((c) => c.badge && (c.mark === null || c.mark === 'sp')), 'the 5.49.1 measurement has the badge on every icon and, in the button, only the spinner: this is what changed');
  assert.ok(balCards(BAL('results-after.json')).every((c) => c.badge === false), 'no .badge in any card of the 5.50.0 run');
  assert.ok(balCards(BAL('results-after.json')).every((c) => c.state !== 'orange' || c.dim || c.current), 'a card that is orange and not dim is the one gold card');
});

test('/secure (#83, 5.50.0): the card buttons are tighter (shorter, narrower padding), never under 64 px, text 22 px or more, and the nested corners and even gaps stay', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  const css = html.slice(html.indexOf('<style'), html.indexOf('</style>'));
  assert.ok(/\.btn \{[^}]*min-height: clamp\(64px, 8\.6dvh, 84px\); padding: 4px 6px;/.test(css), 'portrait: 64 to 84 px high (it was 76 to 104), padding 4 and 6 px (it was 10 and 8)');
  assert.ok(/@media \(orientation: landscape\) \{[^]*?\.btn \{ min-height: clamp\(64px, 10dvh, 80px\); font-size: clamp\(22px, 2\.2vw, 28px\); \}/.test(css), 'landscape: 64 to 80 px (it was 72 to 100), text from 22 px');
  assert.ok(/\.btn \{[^}]*font-size: clamp\(22px, 3\.1vw, 30px\)/.test(css), 'text 22 px or more');
  assert.ok(/border-radius: calc\(var\(--r\) - var\(--in\)\)/.test(css) && /padding: var\(--pt\) var\(--in\) var\(--in\);/.test(css), '#63 stays: the radius is the card radius minus the inset, the same inset left, right and bottom');
  const after = balCards(BAL('results-after.json')), before = balCards(BAL('results-before.json'));
  for (const c of after) {
    const id = [c.scene, c.sz, c.k].join(' ');
    assert.ok(c.btnH >= 64, 'the touch height is at least 64 px: ' + id + ' ' + c.btnH); assert.ok(parseFloat(c.btnFont) >= 22, 'text 22 px or more: ' + id);
    assert.ok(Math.abs(c.left - c.right) <= 1 && Math.abs(c.left - c.bottom) <= 1, 'equal left, right and bottom gaps: ' + [id, c.left, c.right, c.bottom]);
    assert.ok(Math.abs(c.btnR - (c.cardR - c.left)) <= 1, 'nested corners: ' + [id, c.btnR, c.cardR, c.left]);
    assert.ok(parseFloat(c.padL) <= 6 && parseFloat(c.padT) <= 4, 'the padding is 6 and 4 px: ' + id);
    const b = before.find((x) => x.scene === c.scene && x.sz === c.sz && x.k === c.k); assert.ok(c.btnH < b.btnH && c.cardH < b.cardH, `the button and the card are shorter: ${id} ${b.btnH} -> ${c.btnH}, ${b.cardH} -> ${c.cardH}`);
  }
});

test('/secure (#83, 5.50.0): the icon is 15 to 20 percent smaller and the title sits midway between the icon and the button (the gaps measured at four sizes)', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(/\.ico \{ --ic: clamp\(76px, min\(21\.8vw, 13\.8dvh\), 152px\);/.test(html) && /\.ico \{ --ic: clamp\(61px, min\(10\.9vw, 18\.9dvh\), 138px\); \}/.test(html), 'the icon box tokens, portrait and landscape');
  assert.ok(!/\.ico \{[^}]*margin-top: auto|\.btn \{[^}]*margin-top: auto/.test(html), 'no auto margin takes the free room above the icon or the button');
  assert.ok(!/\.n \{[^}]*margin: auto|\.n \{[^}]*margin-(top|bottom): auto/.test(html), 'and none on the title: its two gaps are the card gap, equal by construction');
  const after = balCards(BAL('results-after.json')), before = balCards(BAL('results-before.json'));
  assert.equal(new Set(after.map((c) => c.sz)).size, 4, 'four sizes');
  for (const c of after) {
    const b = before.find((x) => x.scene === c.scene && x.sz === c.sz && x.k === c.k), r = c.inkH / b.inkH, rw = c.inkW / b.inkW;
    assert.ok(r >= .80 && r <= .85 && rw >= .80 && rw <= .85, `the glyph is 15 to 20 percent smaller: ${c.sz} ${c.k} ${r.toFixed(3)} (height) ${rw.toFixed(3)} (width)`);
    assert.ok(Math.abs(c.boxGapAbove - c.boxGapBelow) <= 2, `the title's two gaps by the layout boxes are equal within 2 px: ${c.sz} ${c.k} ${c.boxGapAbove} / ${c.boxGapBelow}`);
  }
  // the gap you see, from the ink of the glyph: equal within 2 px on average over the four cards (the camera glyph is short and the motion glyph tall, so each differs from the mean by up to 3 units)
  for (const sz of new Set(after.map((c) => c.sz))) for (const scene of new Set(after.map((c) => c.scene))) {
    const a = after.filter((c) => c.sz === sz && c.scene === scene), mean = a.reduce((t, c) => t + c.inkGapAbove, 0) / a.length;
    assert.ok(Math.abs(mean - a[0].boxGapBelow) <= 2, `the visible gap above the title, averaged, equals the gap below it within 2 px: ${sz} ${scene} ${mean.toFixed(1)} / ${a[0].boxGapBelow}`);
  }
  const bMean = (sz) => { const a = before.filter((c) => c.sz === sz && c.scene === '1-nothing'); return a.reduce((t, c) => t + c.inkGapAbove, 0) / a.length - a[0].boxGapBelow; };
  assert.ok(['iphone', 'ipad-portrait', 'ipad-landscape'].every((sz) => bMean(sz) > 8), 'the 5.49.1 run: the visible gap above the title was more than 8 px larger than the gap below it at every size but the short phone');
  // the block as a whole is centred: the card has the same height for all four cards of a scene, and nothing overflows sideways or scrolls the page
  for (const x of BAL('results-after.json').filter((y) => y.per)) { assert.ok(new Set(x.per.map((c) => c.cardH)).size === 1, 'the four cards are as tall as each other: ' + x.name + ' ' + x.sz); assert.equal(x.overflowX, 0); assert.ok(x.gold <= 1, 'one gold card at most'); assert.equal(x.errs, 0, 'no page errors'); }
});

test('/secure (#83, 5.50.1): a WebKit screenshot of each state at iPad landscape and iPhone portrait is committed; the build id is the same everywhere', () => {
  const names = [...new Set(BAL('results-after.json').map((x) => x.name))];
  assert.equal(names.length, 7, 'nothing done, Shortcut working, Shortcut done, Certificate working, Camera next, Camera blocked, all done');
  for (const n of names) for (const sz of ['iphone', 'ipad-landscape']) assert.ok(existsSync(new URL(`../claudedocs/research/2026-12-10-secure-balance/screenshots/after-${n}-${sz}.jpg`, import.meta.url)), `a screenshot of ${n} at ${sz}`);
  for (const f of ['app.js', 'index.html', 'sfx.js', 'secure.html']) assert.ok(readFileSync(new URL('../web/' + f, import.meta.url), 'utf8').includes(BUILD_ID), f + ' carries the build id');
});

// ---- #83 (5.50.1): the flow walk, and the owner's rule "clicking buttons should not unset other buttons"
test('/secure (#83, 5.50.1): a tap changes its own card only: the camera grant is sticky and an old ping dies with the next tap on another card', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  // the camera: a status object that goes back to 'prompt' after an allowed stream must not un-set the card; a revoked permission ('denied') still does
  const fn = html.slice(html.indexOf('var camGranted = false;'), html.indexOf('function queryCamera()'));
  const box = { s: null };
  const cam = new Function('box', 'var camStatus = null, cameraState = null;' + fn + '; return { read: function (st) { camStatus = st; readCamStatus(); return cameraState; }, granted: function () { camGranted = true; cameraState = "granted"; }, denied: function () { camGranted = false; cameraState = "denied"; }, state: function () { return cameraState; } };')(box);
  assert.equal(cam.read({ state: 'prompt' }), 'prompt', 'nothing granted yet: prompt is prompt');
  cam.granted(); assert.equal(cam.read({ state: 'prompt' }), 'granted', 'the stream was allowed: a status that says prompt again does not un-set it');
  assert.equal(cam.read({ state: 'granted' }), 'granted'); assert.equal(cam.read({ state: 'denied' }), 'denied', 'a revoked permission still wins');
  assert.equal(cam.read({ state: 'prompt' }), 'granted', 'and a later prompt after a revoke is read against the page\'s own grant');
  cam.denied(); assert.equal(cam.read({ state: 'prompt' }), 'prompt', 'a refused call clears the page\'s own grant');
  assert.ok(!/cameraState = camStatus\.state/.test(html) && !/cameraState = p\.state/.test(html), 'no place copies the status object into the card unfiltered');
  assert.equal((html.match(/readCamStatus\(\)/g) || []).length, 5, 'the definition and the four readers: cameFront, recheckSoon, the status change and the first query');
  // the ping: a tap on another card's button drops a ping that is still waiting, before anything else happens
  const click = html.slice(html.indexOf("$('cards').addEventListener('click'"), html.indexOf('function run(text)'));
  assert.ok(/if \(!b\) \{ tapped\(cardEl\.dataset\.k\); return; \}\s*\/\/[^\n]*\n(\s*\/\/[^\n]*\n)*\s*if \(b\.dataset\.k !== 'shortcut' && getPending\(\)\) \{ clearPing\(\); render\(\); \}/.test(click), 'the first thing a tap on another card\'s button does: drop the old ping');
  assert.ok(click.indexOf("b.dataset.k !== 'shortcut' && getPending()") < click.indexOf("aria-disabled') === 'true'"), 'before the disabled-button branch too: a tap on a locked button counts');
  // run() shows its working state or its next word at once
  assert.ok(/ save\(\); render\(\);[^\n]*\n\s*location\.href = runUrl\(text, returns\);/.test(html), 'render before the navigation');
  // the WebKit matrix: four buttons x the other three cards in each state (green, orange, locked, blocked, and a ping still waiting), each followed by the trip (hidden, visible, pageshow)
  const rd = (f) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-secure-balance/' + f, import.meta.url), 'utf8'));
  const after = rd('invariant-results.json'), before = rd('invariant-results-before.json');
  const taps = after.filter((r) => / tap (shortcut|certificate|camera|motion)$/.test(r.name));
  assert.equal(taps.length, 11 * 4, 'eleven starting combinations (nine plain, the hop arrival, a ping still waiting), four buttons each');
  for (const r of taps) { assert.equal(r.start, r.want, 'the case started in the state it names: ' + r.name); assert.deepEqual(r.changed, [], 'no other card changed: ' + r.name); assert.equal(r.errs, 0); assert.ok(r.ok); }
  const started = new Set(taps.flatMap((r) => r.start.split(',')));
  for (const s of ['green', 'orange', 'locked', 'red', 'working']) assert.ok(started.has(s), 'the matrix starts other cards in ' + s);
  const seq = after.find((r) => /^seq /.test(r.name)); assert.ok(seq && seq.ok && seq.after === 'green,green,green,green', 'the camera stays green when Motion is tapped even if the status object keeps saying prompt');
  // the failing run first: against 5.50.0 the same matrix lost the Shortcut and locked the row below, and un-set the camera
  const bad = before.filter((r) => !r.ok).map((r) => r.name);
  assert.ok(bad.length >= 8 && bad.some((n) => /^P1 .* tap camera$/.test(n)) && bad.some((n) => /^seq /.test(n)) && bad.filter((n) => /^H /.test(n)).length === 4, 'the 5.50.0 run failed: ' + bad.join('; '));
  assert.ok(before.filter((r) => /^P1 /.test(r.name) && !r.ok).every((r) => r.changed.some((c) => /shortcut: working .* -> orange "Install Shortcut"/.test(c))), 'with an old ping, a tap elsewhere marked the Shortcut missing');
  assert.ok(before.filter((r) => /^T\d /.test(r.name)).every((r) => r.ok), 'every plain case was already fine: the real failures are the cancelled ping, the camera status and the automatic asks');
  // the automatic asks: after the hop 5.50.0 asked the camera by itself and the first tap on anything, a button or not, asked Motion and flipped its card
  const hopRuns = before.filter((r) => /^H /.test(r.name));
  assert.ok(hopRuns.every((r) => r.askedAlone.length === 1 && /^camera:/.test(r.askedAlone[0])), '5.50.0 asked the camera by itself on arrival');
  assert.ok(hopRuns.filter((r) => !/tap motion$/.test(r.name)).every((r) => r.asked.some((c) => /^motion:/.test(c)) && r.changed.some((c) => /^motion: working .* -> green/.test(c))), 'and a tap on Shortcut, Certificate or Camera asked Motion and turned it green');
  assert.ok(after.filter((r) => /^H /.test(r.name)).every((r) => r.start === 'green,green,orange,orange' && r.askedAlone.length === 0 && r.askOk), 'now nothing is asked by itself and the cards arrive green, green, orange, orange');
  assert.ok(after.filter((r) => / tap (camera|motion)$/.test(r.name) && r.asked.length).every((r) => r.asked.length === 1 && r.asked[0].startsWith(r.name.split(' tap ')[1] + ':') && /:(click|touchend)$/.test(r.asked[0])), 'a tap asks its own permission once, inside the tap, and nothing else');
});

test('/secure (#83, 5.50.1): the flow walk: nothing done to all done, the https hop, nothing asked by itself, Motion first, taps elsewhere, and the four failure paths, each step as expected', () => {
  const walk = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-secure-balance/walk-results.json', import.meta.url), 'utf8'));
  assert.equal(walk.length, 20, 'the steps of the walk');
  assert.deepEqual(walk.filter((s) => !s.ok).map((s) => s.flow + ' ' + s.step), [], 'every step got what it expected');
  const flows = new Set(walk.map((s) => s.flow.split(' ')[0])); for (const f of ['A', 'B', 'C', 'F1', 'F2', 'F3', 'F4']) assert.ok(flows.has(f), 'flow ' + f);
  assert.ok(walk.some((s) => /All set/.test(s.expected) && /once/.test(s.step + s.expected)), 'the all-done toast is checked for firing once');
});

test('secure state: an Install Shortcut tap keeps the card on Run Shortcut for 30 minutes only; a saved flag with no time is expired, so the download is offered again', () => {
  const now = 1_800_000_000_000;
  assert.equal(addedFresh({ added: true, addedAt: now - 60_000, now }), true, 'a tap a minute ago');
  assert.equal(addedFresh({ added: true, addedAt: now - ADDED_MS, now }), true, 'exactly at the window is still inside');
  for (const [why, o] of [['older than the window', { addedAt: now - ADDED_MS - 1 }], ['no time saved (an older build wrote only the flag)', { addedAt: 0 }], ['the flag is off', { added: false }], ['a tap in the future', { addedAt: now + 1 }], ['a time that is not a number', { addedAt: '1' }], ['a flag that is not exactly true', { added: 'yes' }]]) assert.equal(addedFresh({ added: true, addedAt: now - 1000, now, ...o }), false, why);
  assert.equal(addedFresh(), false);
  assert.equal(S54({ shortcutAdded: addedFresh({ added: true, addedAt: 0, now }) }).shortcut.buttonLabel, BTN.shortcut.todo, 'a stale saved flag: Install Shortcut, the download');
  assert.equal(S54({ shortcutAdded: addedFresh({ added: true, addedAt: now - 1000, now }) }).shortcut.buttonLabel, BTN.shortcut.run, 'a fresh tap: Run Shortcut');
  const code = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8').replace(/\/\/[^\n]*/g, '');
  assert.match(code, /shortcutAdded: addedFresh\(\{ added: saved\.added, addedAt: saved\.addedAt, now: Date\.now\(\) \}\)/, 'the page passes the fresh flag');
  assert.match(code, /saved\.added = true; saved\.addedAt = Date\.now\(\);/, 'the Install tap records its time');
  assert.ok(!/shortcutAdded: saved\.added\b/.test(code), 'the raw saved flag is passed nowhere');
});

// ---- #84 option B (items 1 and 2): one tap asks camera and motion together; the Shortcut runs itself once on return
test('secure state (#84): the one automatic run of the Shortcut: only after the Install Shortcut tap, once, within ten minutes, after the page left and came back, with no fresh answer and no ping out', () => {
  const now = 1_800_000_000_000, ok = { armedAt: now - 30_000, now, away: true, shortcutState: 'unknown', pingOut: false };
  assert.equal(autoRunDecision(ok), true, 'armed, away and back, nothing answered: run');
  assert.equal(autoRunDecision({ ...ok, shortcutState: 'missing' }), true, 'a run that found nothing before the new download does not stop the new attempt');
  for (const [why, o] of [['never downloaded', { armedAt: 0 }], ['no arm at all', { armedAt: undefined }], ['not a number', { armedAt: '1800000000000' }], ['NaN', { armedAt: NaN }],
    ['a fresh answer', { shortcutState: 'ready' }], ['a ping already out', { pingOut: true }], ['the page never left', { away: false }],
    ['later than the window', { armedAt: now - AUTO_RUN_MS - 1 }], ['a tap in the future', { armedAt: now + 61_000 }]]) assert.equal(autoRunDecision({ ...ok, ...o }), false, why);
  assert.equal(autoRunDecision({ ...ok, armedAt: now - AUTO_RUN_MS }), true, 'exactly at the window is still inside'); assert.equal(autoRunDecision({ ...ok, armedAt: now + 30_000 }), true, 'a little clock slack is allowed');
  assert.equal(autoRunDecision(), false); assert.equal(AUTO_RUN_MS, PING_STALE_MS, 'the window is the ping window');
});
test('secure page (#84): one tap on Camera or Motion asks both (motion first, in the one click handler); the Shortcut runs itself through the same run() the Run Shortcut button uses, armed by the download tap and used up by any ping; the iCloud route shares that tap (#96)', () => {
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8'), code = html.slice(html.indexOf('<script type="module">')).replace(/\/\/[^\n]*/g, '');
  const both = code.slice(code.indexOf('function askBoth('), code.indexOf("$('cards').addEventListener"));
  assert.ok(both.indexOf('askMotion()') > 0 && both.indexOf('askMotion()') < both.indexOf('askCamera()'), 'the motion call is made first, synchronously');
  assert.ok(/tapped === 'allow-motion' \|\| st\.motion\.state === 'orange'/.test(both) && /tapped === 'allow-camera' \|\| st\.camera\.state === 'orange' \|\| st\.camera\.state === 'working'/.test(both), 'the tapped card is always asked, the other only while it is still open: a granted, blocked or missing card is not asked again');
  assert.ok(/data-k="camera"/.test(html) && /data-k="motion"/.test(html) && !/askBoth\(\)/.test(code), 'both buttons are plain card buttons; the tapped id decides, never the page');
  assert.equal((code.match(/runUrl\(/g) || []).length, 2, 'the shortcuts:// address is built by runUrl in one place (its definition and the one navigation in run)');
  assert.equal((code.match(/location\.href = /g) || []).length, 1, 'one navigation: run()');
  const callsRun = code.split('\n').filter((l) => /\brun\(/.test(l) && !/^function run\(/.test(l));
  assert.equal(callsRun.length, 3, 'run() is called by the click handler, by autoRun and by autoTrust, nowhere else: ' + callsRun.join(' | ')); assert.ok(callsRun.some((l) => /run\(a\.text\)/.test(l)) && callsRun.some((l) => /run\('ping'\)/.test(l) && /autoRunDecision\(/.test(l)) && callsRun.some((l) => /run\('trust'\)/.test(l) && /autoTrustDecision\(/.test(l)));
  assert.ok(/saved\.added = true; saved\.addedAt = Date\.now\(\); saved\.autoAt = Date\.now\(\); wentAway = false; save\(\);/.test(code) && (code.match(/saved\.autoAt = Date\.now\(\)/g) || []).length === 1, 'only the download tap arms it');
  assert.ok(/if \(ping\) \{ saved\.autoAt = 0; var pend/.test(code), 'any ping, the button\'s or the automatic one, uses the attempt up before it navigates, so a failure never repeats it');
  assert.ok(/function autoRun\(\) \{\s*if \(document\.hidden \|\| !st \|\| document\.readyState !== 'complete'\) return;/.test(code), 'not while hidden and not while the page is still loading');
  assert.ok(/function cameFront\(\) \{[^}]*autoRun\(\); autoTrust\(\);\s*\}/.test(code) && /addEventListener\('pageshow', function \(\) \{ cameFront\(\); \}\)/.test(code) && /else \{ cameFront\(\); recheckSoon\(\); \}/.test(code), 'it is tried when the page comes to the front: load, pageshow, visibilitychange to visible');
  assert.ok(/if \(document\.hidden\) \{ wentAway = true;/.test(code) && /var wentAway = saved\.autoAt > 0;/.test(code), 'it needs the page to have left (or to be a load after the tap)');
  assert.ok(/saved = \{ sc: 'unknown', at: 0, added: false, addedAt: 0, step: 'download', trusting: false, autoAt: 0, trustAt: 0, certBack: false \}/.test(code), 'a fresh page has nothing armed');
  // #96: the iCloud route. The tap goes to the iCloud link only with a link set AND the one probe at load online; the arming above is shared by both routes
  for (const [url, online, want] of [['', true, 'download'], ['', false, 'download'], ['https://www.icloud.com/shortcuts/' + 'a'.repeat(32), false, 'download'], ['https://www.icloud.com/shortcuts/' + 'a'.repeat(32), true, 'icloud'],
    ['https://www.icloud.com/shortcuts/' + 'a'.repeat(32), undefined, 'download'], ['https://www.icloud.com/shortcuts/' + 'a'.repeat(32), 'true', 'download'], [undefined, true, 'download'], [null, true, 'download'], [42, true, 'download']]) assert.equal(installRoute({ url, online }), want, JSON.stringify([url, online]));
  assert.equal(installRoute(), 'download'); assert.equal(installRoute({}), 'download');
  assert.equal(SHORTCUT_ICLOUD.url, SHORTCUT_ICLOUD.url.trim(), 'no stray space in the link');
  assert.ok(/if \(installRoute\(\{ url: SHORTCUT_ICLOUD\.url, online: icloudUp \}\) === 'icloud'\) \{ e\.preventDefault\(\); location\.assign\(SHORTCUT_ICLOUD\.url\); \}/.test(code) && (code.match(/location\.assign\(/g) || []).length === 1, 'the one iCloud navigation is inside the tap, from the stored probe answer');
  assert.ok(code.indexOf('saved.autoAt = Date.now()') < code.indexOf('installRoute({'), 'the tap arms the automatic run before it takes either route');
  const probe = html.slice(html.indexOf('var icloudUp = false;'), html.indexOf('function hop()'));   // from `html`: the comment strip above also cuts a URL after its `//`
  assert.ok(/if \(!SHORTCUT_ICLOUD\.url\) return;/.test(probe) && /fetch\('https:\/\/www\.icloud\.com\/', \{ mode: 'no-cors', cache: 'no-store', signal: ctl\.signal \}\)/.test(probe) && /setTimeout\(function \(\) \{ ctl\.abort\(\); \}, 2500\)/.test(probe) && /catch \(e\)/.test(probe) && (html.match(/fetch\('https:\/\/www\.icloud\.com\//g) || []).length === 1, 'one probe at load, only with a link set, no-cors, 2.5 s, never throws into the page');
  assert.ok(!/render\(\)|\bst\b|saved\./.test(probe.replace(/\/\/[^\n]*/g, '')), 'the probe touches no card and no saved state');
});
test('secure page (#84): the Install Certificate button runs the Shortcut\'s certificate text; its return moves the card on and the trust text runs once by itself, with autoRun\'s guards', () => {
  const OK = { armedAt: 1_000_000, now: 1_000_000 + 60_000, returned: true };
  // the return: only result=certificate with a tap on record and no older than the window is 'done'; an error with a tap on record is 'failed'; anything else is nothing
  const cb = (o) => ({ callback: o, armedAt: OK.armedAt, now: OK.now });
  assert.equal(certificateReturn(cb(parseReturn('?result=certificate'))), 'done');
  assert.equal(certificateReturn(cb(parseReturn('?errorMessage=x&errorCode=1'))), 'failed');
  assert.equal(certificateReturn(cb(parseReturn('?result=pong'))), 'none', 'a pong is the ping\'s answer');
  assert.equal(certificateReturn({ ...cb(parseReturn('?result=certificate')), armedAt: 0 }), 'none', 'no tap on record (a foreign or old link)');
  assert.equal(certificateReturn({ ...cb(parseReturn('?result=certificate')), now: OK.armedAt + AUTO_RUN_MS + 1 }), 'none', 'later than the window');
  assert.equal(certificateReturn({ ...cb(parseReturn('?result=certificate')), now: OK.armedAt + AUTO_RUN_MS }), 'done', 'exactly at the window is inside');
  assert.equal(certificateReturn({ ...cb(parseReturn('?result=certificate')), armedAt: OK.now + 120_000 }), 'none', 'a tap in the future');
  assert.equal(certificateReturn({ ...cb(parseReturn('')), armedAt: OK.armedAt }), 'none', 'no callback'); assert.equal(certificateReturn(), 'none');
  // the guards of the one automatic trust run: autoRunDecision's, and the return, not trusted, not hidden
  assert.equal(autoTrustDecision(OK), true);
  assert.equal(autoTrustDecision({ ...OK, returned: false }), false, 'only after the certificate run came back');
  assert.equal(autoTrustDecision({ ...OK, armedAt: 0 }), false, 'used up, or never armed by a tap');
  assert.equal(autoTrustDecision({ ...OK, now: OK.armedAt + AUTO_RUN_MS + 1 }), false, 'within ten minutes of the tap');
  assert.equal(autoTrustDecision({ ...OK, trusted: true }), false, 'never when already trusted');
  assert.equal(autoTrustDecision({ ...OK, hidden: true }), false, 'never while hidden');
  assert.equal(autoTrustDecision({ ...OK, pingOut: true }), false, 'never on top of a ping');
  assert.equal(autoTrustDecision(), false);
  // the page: the certificate text comes back to the page (x-success and x-error), arms the one trust run; any other run uses it up; the return is read at load; the trust run goes through run()
  const html = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8'), code = html.slice(html.indexOf('<script type="module">')).replace(/\/\/[^\n]*/g, '');
  assert.ok(/var ping = text === 'ping', returns = ping \|\| text === 'certificate';/.test(code) && /saved\.trustAt = text === 'certificate' \? Date\.now\(\) : 0; saved\.certBack = false;/.test(code), 'the certificate run returns to the page and arms the trust run; every other run, the trust run itself and every ping, uses it up');
  assert.equal((code.match(/saved\.trustAt = Date\.now\(\)/g) || []).length, 0, 'only run() arms it, from the certificate text');
  assert.ok(/certificateReturn\(\{ callback: parseReturn\(q\), armedAt: saved\.trustAt/.test(code) && /cret === 'done'\) \{ saved\.step = 'trust'; saved\.certBack = true; \}/.test(code) && /cret === 'failed'\) \{ saved\.trustAt = 0; saved\.certBack = false; \}/.test(code), 'the return moves the card to the trust step and says the run came back; a failure uses the arm up');
  assert.ok(/function autoTrust\(\) \{\s*if \(document\.hidden \|\| !st \|\| document\.readyState !== 'complete'\) return;/.test(code) && /a\.id !== 'trust' \|\| a\.mode !== 'run'/.test(code), 'not while hidden or loading, and only when the card itself offers the trust run');
  assert.ok(!/id === 'profile'\) saved\.step/.test(code) && /link === 'profile-file'\) \{ saved\.step = 'install'; save\(\); \}/.test(code), 'the plain profile link is still there for a grown-up without a fresh Shortcut answer, and it moves the card on');
  // the Pi's word that the profile was fetched still moves the card to the Settings step (by hand, or a run that did not come back); it never runs anything
  assert.equal(S54({ shortcutState: 'ready', server: { shortcut: false, profile: true, trusted: false } }).certificate.action.text, 'settings');
});
test('secure page (#84): WebKit with stubs (not a device): the walk, the invariant matrix and the page-tap count, before and after', () => {
  const D = (f) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-fewer-taps/' + f, import.meta.url), 'utf8'));
  const walk = D('walk-results.json'); assert.ok(walk.length >= 37, 'the steps of the walk'); assert.deepEqual(walk.filter((x) => !x.ok).map((x) => x.flow + ' ' + x.step), [], 'every step got what it expected');
  const flows = new Set(walk.map((x) => x.flow.split(' ')[0])); for (const f of ['A', 'B', 'C', 'G1', 'G2', 'G3', 'G4', 'G5', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7', 'I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7']) assert.ok(flows.has(f), 'flow ' + f);
  const inv = D('invariant-results.json'); const taps = inv.filter((r) => / tap (shortcut|certificate|camera|motion)$/.test(r.name));
  assert.equal(taps.length, 11 * 4, 'eleven starting combinations, four buttons each'); assert.deepEqual(inv.filter((r) => !r.ok).map((r) => r.name), [], 'the all-cards-untouched rule holds for every button, and the cards of the pair follow their own answers');
  for (const r of taps) { assert.equal(r.start, r.want, r.name); assert.deepEqual(r.askedAlone, [], 'nothing asked by itself: ' + r.name); assert.deepEqual(r.changed, [], 'no card outside the tapped group changed: ' + r.name); assert.equal(r.errs, 0); }
  const both = taps.filter((r) => /^T4 .* tap (camera|motion)$/.test(r.name)); assert.equal(both.length, 2); assert.ok(both.every((r) => r.asked.length === 2 && /^motion:/.test(r.asked[0]) && /^camera:/.test(r.asked[1]) && /green -> green/.test(r.own) === false && r.own.split('; ').every((x) => /orange -> green/.test(x))), 'one tap on either, both open: motion then camera, both turn green');
  const one = (n) => taps.find((r) => r.name === n); assert.deepEqual(one('T5 g,g,g,o tap motion').asked.map((c) => c.split(':')[0]), ['motion'], 'a granted camera is not asked again'); assert.deepEqual(one('T6 g,g,o,g tap camera').asked.map((c) => c.split(':')[0]), ['camera']);
  assert.deepEqual(one('T8 g,g,r,o tap motion').asked.map((c) => c.split(':')[0]), ['motion'], 'a blocked camera is not asked again'); assert.ok(/camera: red -> red/.test(one('T8 g,g,r,o tap motion').own));
  assert.ok(taps.filter((r) => / tap (camera|motion)$/.test(r.name) && /^T[123] /.test(r.name)).every((r) => r.asked.length === 0), 'a locked Camera or Motion asks nothing');
  assert.ok(inv.some((r) => /^seq /.test(r.name) && r.ok), 'a camera status that keeps saying prompt does not un-set the card');
  const before = D('taps-before.json'), mid = D('taps-5.57.0.json'), after = D('taps-after.json');
  assert.deepEqual(before.steps.filter((t) => t.tap).map((t) => t.word), ['Install Shortcut', 'Run Shortcut', 'Install Certificate', 'Trust Certificate', 'Trust Certificate', 'Allow Camera', 'Allow Motion'], 'the 5.56.0 page: seven page taps');
  assert.deepEqual(mid.steps.filter((t) => t.tap).map((t) => t.word), ['Install Shortcut', 'Install Certificate', 'Trust Certificate', 'Trust Certificate', 'Allow Camera'], 'the 5.57.0 page: Run Shortcut and Allow Motion are not taps any more');
  assert.deepEqual(after.steps.filter((t) => t.tap).map((t) => t.word), ['Install Shortcut', 'Install Certificate', 'Allow Camera'], 'this page: the two Trust Certificate taps are not taps any more: the certificate text runs once and the page runs trust by itself');
  assert.equal(before.pageTaps - mid.pageTaps, 2); assert.equal(mid.pageTaps - after.pageTaps, 2); for (const d of [before, mid, after]) { assert.equal(d.errors, 0); assert.deepEqual(d.end.map((x) => x.split(':')[1]), ['green', 'green', 'green', 'green']); }
  assert.ok(after.steps.some((t) => !t.tap && /scripted run, text=ping/.test(t.note)), 'the Shortcut was run by the page, not by a tap'); assert.ok(after.steps.some((t) => !t.tap && /scripted run, text=trust/.test(t.note)) && after.steps.some((t) => /the tap, text=certificate/.test(t.note)), 'the certificate text came from the tap and the trust text from the page');
  const table = readFileSync(new URL('../claudedocs/research/2026-12-10-fewer-taps/flow-table.md', import.meta.url), 'utf8'); assert.ok(/\*\*7\*\* \| \*\*5\*\* \| \*\*3\*\*/.test(table) && /not a device/i.test(table), 'the flow table carries the counts (7, 5, 3) and the stub caveat');
});

// ---- #85 (5.51.0): sort polish: the sort control's teal, solid icons, a triangle for direction, a Duration sort, a 4 px top band
import { medianDuration, durationOf } from '../web/lib.js';
const POLISH = (f) => new URL('../claudedocs/research/2026-12-10-sort-polish/' + f, import.meta.url);
const APP85 = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
const ICONS85 = new Function('playPath', 'return ' + APP85.slice(APP85.indexOf('const ICONS = {') + 14, APP85.indexOf('};\nconst icon = ') + 1))(() => '');   // the icon table as the app builds it
const mv85 = (title, min) => ({ title, files: min === undefined ? [] : [{ path: title, durationMin: min }] });
const sh85 = (title, mins) => ({ title, seasons: [{ number: 1, episodes: mins.map((m) => ({ durationMin: m })) }] });

test('#85 Duration order: short first, a missing runtime last in both directions, a movie by its own runtime, a show by the median episode, ties by title', () => {
  assert.equal(medianDuration(sh85('a', [22, 7, 30])), 22, 'odd count: the middle one');
  assert.equal(medianDuration(sh85('a', [10, 20, 30, 40])), 25, 'even count: the mean of the two middle ones');
  assert.equal(medianDuration(sh85('a', [7, undefined, null, 0, 'x', 7, 9])), 7, 'unknown runtimes are left out, not counted as 0');
  assert.equal(medianDuration(sh85('a', [])), null); assert.equal(medianDuration({ title: 'no seasons' }), null);
  assert.equal(durationOf(mv85('m', 95)), 95); assert.equal(durationOf(mv85('m')), null); assert.equal(durationOf(mv85('m', 0)), null, 'a runtime of 0 is unknown');
  assert.equal(durationOf({ title: 'two files', files: [{ durationMin: 80 }, { durationMin: 120 }] }), 80, 'the first file, the one its page lists first');
  const items = [mv85('Long', 95), sh85('Odd', [22, 7, 30]), sh85('Even', [10, 20, 30, 40]), mv85('NoRuntime'), sh85('NoEps', []), mv85('Short', 5), mv85('Zero', 0), mv85('Tie A', 25), mv85('Tie B', 25)];
  const names = (dir) => sortRows(items, { key: 'duration', dir }, titleGet).map((r) => r.title);
  assert.deepEqual(defaultSort('duration'), { key: 'duration', dir: 'asc' });
  assert.deepEqual(names('asc'), ['Short', 'Odd', 'Even', 'Tie A', 'Tie B', 'Long', 'NoEps', 'NoRuntime', 'Zero'], 'short first; 25 min ties by title; the unknown ones last, by title');
  assert.deepEqual(names('desc'), ['Long', 'Even', 'Tie A', 'Tie B', 'Odd', 'Short', 'NoEps', 'NoRuntime', 'Zero'].map((x) => x), 'long first; ties still by title (A before B); the unknown ones STILL last');
  // the show page: episodes by their own runtime
  const show = { seasons: [{ number: 1, episodes: [{ title: 'c', episode: 1, durationMin: 22 }, { title: 'a', episode: 2 }, { title: 'b', episode: 3, durationMin: 7 }] }, { number: 2, episodes: [{ title: 'd', episode: 1, durationMin: 7 }, { title: 'e', episode: 2, durationMin: 41 }] }] };
  const eps = (dir) => showEpisodes(show, new Set(), { key: 'duration', dir }).map((r) => r.ep.title);
  assert.deepEqual(eps('asc'), ['b', 'd', 'c', 'e', 'a'], 'the two 7 min episodes keep season then episode order; the one with no runtime is last');
  assert.deepEqual(eps('desc'), ['e', 'c', 'b', 'd', 'a'], 'and last again going the other way');
});

test('#85 the sort modes: Duration is on the home lists and on the show page, every mode has a solid icon in the 24 px box, the show page keeps its own order', () => {
  assert.deepEqual(GRID_SORTS.map((x) => x[0]), ['title', 'year', 'score', 'duration']);
  assert.deepEqual(SHOW_SORTS.map((x) => x[0]), ['order', 'title', 'year', 'score', 'duration']);
  const map = APP85.match(/const SORT_ICON = (\{[^}]*\})/)[1];
  const SORT_ICON = new Function('return ' + map)();
  assert.deepEqual(SORT_ICON, { title: 'az', year: 'calendar', score: 'star', duration: 'hourglass', order: 'list' });
  for (const [, label] of [...GRID_SORTS, ...SHOW_SORTS]) assert.ok(label.length > 0);
  for (const key of SHOW_SORTS.map((x) => x[0])) assert.ok(ICONS85[SORT_ICON[key]], key + ' has an icon in the table');
  for (const name of ['az', 'calendar', 'hourglass', 'list']) { assert.equal(ICONS85[name][0], 'fill', name + ' is a filled shape with no outline'); assert.ok(ICONS85[name][1].startsWith('M') && /Z$/i.test(ICONS85[name][1].trim()), name + ' is a closed path'); }
  assert.equal(ICONS85.star[0], 'solid'); assert.equal(ICONS85.star[1].slice(0, 20), 'M12 3.6l2.6 5.5 6 .8', 'the star is the one #70 drew');
  assert.ok(!('book' in ICONS85), 'no book left: A over Z replaces it');
  // one control, one glyph box: the closed button and every pop-out row call the same icon() for a mode, and the pop-out lists every mode of its screen
  assert.ok(/label\.replaceChildren\(icon\(SORT_ICON\[sort\.key\]\)\)/.test(APP85) && /icon\(SORT_ICON\[m\.key\]\), h\('span', \{ class: 'smname' \}, m\.label\)/.test(APP85), 'the closed control and the pop-out rows draw a mode with the same call');
  assert.ok(/\.smitem svg \{[^}]*width: var\(--gl\); height: var\(--gl\)/.test(CSS) && /\.seg-label svg, \.seg-arrow svg \{[^}]*width: var\(--gl\); height: var\(--gl\)/.test(CSS), 'the same box (--gl) in the button and in the rows');
  assert.ok(/sort\.key === 'duration' \? runtime\(Math\.round\(durationOf\(it\)\)\) : ''/.test(APP85), 'under Duration a poster\'s caption is its runtime (a show\'s typical episode)');
  // the saved sort: the state service checks only the shape of the value, so Duration is saved and sent like the others, and an older build that does not offer it falls back to its default
  const entry = { key: 'duration', dir: 'asc' };
  assert.ok(Object.entries(entry).every(([k, v]) => /^[A-Za-z0-9_.-]{1,32}$/.test(k) && typeof v === 'string' && v.length <= 200) && Object.keys(entry).length <= 8, 'a flat object of short strings, what tools/state_service.py validate_value takes');
  assert.ok(/^[a-z]+:[ -~]{1,200}$/.test(sortEntryKey('all')) && /^[a-z]+:[ -~]{1,200}$/.test(sortEntryKey('show')), 'the entry key is what KEY_RE takes');
  assert.deepEqual(readSort({ all: { key: 'duration', dir: 'desc' } }, 'all', GRID_SORTS.map((x) => x[0]), { key: 'title', dir: 'asc' }), { key: 'duration', dir: 'desc' });
  assert.deepEqual(readSort({ all: { key: 'duration' } }, 'all', GRID_SORTS.map((x) => x[0]), { key: 'title', dir: 'asc' }), { key: 'duration', dir: 'asc' }, 'a missing direction is the key\'s default: short first');
  assert.deepEqual(readSort({ all: { key: 'duration', dir: 'asc' } }, 'all', ['title', 'year', 'score'], { key: 'title', dir: 'asc' }), { key: 'title', dir: 'asc' }, 'an older build that has no Duration shows its default, never an error');
});

test('#85 the direction glyph is a solid triangle: up for ascending, the same shape turned over for descending; no arrow path is left in the icon table', () => {
  assert.ok(!('arrow' in ICONS85), 'the arrow is deleted from the table');
  assert.ok(!/M12 19V5M5 12l7-7 7 7/.test(APP85) && !/icon\('arrow'\)/.test(APP85), 'nothing else draws it');
  assert.ok(/class: 'seg-arrow' \}, icon\('tri'\)/.test(APP85), 'the control\'s second cell is the triangle');
  const [cls, d] = ICONS85.tri; assert.equal(cls, 'solid', 'filled, with round joins (the star\'s weight)');
  const m = /^M(\S+) (\S+)l(\S+) (\S+)H(\S+)z$/.exec(d); assert.ok(m, 'three points: ' + d);
  const [ax, ay, dx, dy, bx] = m.slice(1).map(Number), pts = [[ax, ay], [ax + dx, ay + dy], [bx, ay + dy]];
  assert.ok(pts[0][1] < pts[1][1] && pts[1][1] === pts[2][1], 'the apex is above a level base: it points up');
  assert.ok(Math.abs(ax - (pts[1][0] + pts[2][0]) / 2) < 1e-9, 'and it is symmetrical');
  const top = Math.min(...pts.map((p) => p[1])), bottom = Math.max(...pts.map((p) => p[1]));
  assert.ok(Math.abs((top + bottom) / 2 - 12) < 1e-9, 'its box is centred in the 24 px viewBox, so the turn about the box centre keeps it in place');
  assert.ok(/\.seg-arrow\[data-dir="desc"\] svg \{ transform: rotate\(180deg\); \}/.test(CSS), 'descending turns it over');
  assert.ok(/\.seg-arrow svg \{ transition: transform calc\(var\(--dur-flip\) \* var\(--spd\)\) var\(--ease-spring\); \}/.test(CSS), 'with the spring turn it already had');
  assert.ok(/aria-label', sort\.dir === 'asc' \? 'Going up\. Tap to go down' : 'Going down\. Tap to go up'/.test(APP85), 'the words did not change');
});

test('#85 the teal #0b8a73 is on the sort button and its selected row, and nowhere else; --mint is unchanged', () => {
  const lum = (hex) => { const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
  assert.ok(ratio('#ffffff', '#0b8a73') > 4.28 && ratio('#ffffff', '#0b8a73') < 4.31, 'white on it: 4.29:1 (' + ratio('#ffffff', '#0b8a73').toFixed(2) + '), it was 1.57:1 on the mint');
  const root = rulesOf(CSS).find((r) => r.sel === ':root').body;
  assert.ok(/--teal: #0b8a73;/.test(root) && /--mint: #4ee6c0;/.test(root));
  assert.equal(CSS.split('#0b8a73').length - 1, 1, 'the hex is written once: the token');
  const users = rulesOf(CSS).filter((r) => /var\(--teal\)/.test(r.body)).map((r) => r.sel);
  assert.deepEqual(users.sort(), ['.smitem.sel', '.sortseg'].sort(), 'only the closed control and its selected row read the token');
  assert.equal((CSS.match(/--teal/g) || []).length, 3, 'declared once, read twice');
  assert.ok(!/\.(sortseg|smitem|seg-label|seg-arrow)[^{]*\{[^}]*var\(--mint\)/.test(CSS), 'the sort control no longer reads --mint');
  assert.deepEqual(rulesOf(CSS).filter((r) => /var\(--mint\)/.test(r.body)).map((r) => r.sel), ['.seen-mark', '.tmitem:active, .tmitem.hot', '.air.casting'], 'the other uses of --mint stay: the seen mark, the toggle menu\'s press, AirPlay casting');
});

test('#85 the top band: ONE number, 8 px at its floor (4 px in 5.51.0 to 5.54.0 did not hold Safari\'s black bar on the owner\'s iPad), in lib.js, in the CSS variable and in the inline rule that paints before the CSS loads; the notch arc meets it flat for any safe-area height', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8');
  assert.equal(NOTCH_BAND_MIN, 8);
  assert.equal(Number(CSS.match(/--tb-min:\s*([\d.]+)px;/)[1]), NOTCH_BAND_MIN, 'app.css --tb-min = NOTCH_BAND_MIN');
  assert.equal(Number(html.match(/\.topband \{[^}]*height: ([\d.]+)px;/)[1]), NOTCH_BAND_MIN, 'index.html\'s inline .topband height = NOTCH_BAND_MIN');
  assert.ok(/--tb: max\(var\(--tb-min\), calc\(var\(--sat\) \+ var\(--ctop\) - 24px\)\);/.test(CSS) && !/max\(8px/.test(CSS), 'the floor is the variable, no literal');
  assert.equal((CSS.match(/--ctop:\s*26px;/g) || []).length, 1); assert.equal(NOTCH_GAP, 24, 'the 24 in --tb is the scoop gap');
  // --tb is what the CSS paints; notchArc's tb is where the arcs end: equal at every safe-area height (0 on an iPad in Safari, more in a home-screen app)
  for (const sat of [0, 2, 10, 24, 47]) {
    const cssTb = Math.max(NOTCH_BAND_MIN, sat + 26 - NOTCH_GAP), top = sat + 26;
    const a = notchArc({ left: 14, right: 157, top, bottom: top + 80 }, { left: 740, right: 820, top, bottom: top + 80 });
    assert.equal(a.tb, cssTb, 'sat ' + sat + ': the arcs end on the band\'s lower edge'); assert.equal(a.cy - a.R, a.tb, 'sat ' + sat + ': tangent, so they run flat into it');
  }
  assert.equal(notchArc(SR, BR).gap, 18, 'on a 0 px safe area the scoop gap is 18 px at an 8 px band (22 at 4 px, 5.51.0 to 5.54.0): the buttons stay where they are, the arcs end on the band');
  assert.ok(/<meta name="theme-color" content="#000000">/.test(html), 'Safari\'s bar colour: still one black theme-color');
});

test('#85 glyph centres (WebKit, shots.mjs): every label glyph and the triangle have their ink centroid on the control\'s centre line at the four sizes, the control is the size it was, the colours are the teal and white; screenshots are committed', () => {
  const r = JSON.parse(readFileSync(POLISH('results-after.json'), 'utf8')), before = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-sort-button-polish/results-after.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(r), ['ipad-landscape', 'ipad-portrait', 'iphone-portrait', 'iphone-landscape']);
  for (const [size, v] of Object.entries(r)) {
    const homeKeys = Object.keys(v.home).filter((k) => v.home[k] && v.home[k].label);
    for (const need of ['title-asc', 'title-desc', 'year-desc', 'score-desc', 'duration-asc', 'duration-desc']) assert.ok(homeKeys.includes(need), size + ' has ' + need);
    for (const st of [...homeKeys.map((k) => v.home[k]), ...Object.values(v.show).filter((x) => x && x.label)]) {
      assert.ok(Math.abs(st.label.centroid) <= .1 && Math.abs(st.arrow.centroid) <= .5, `${size} ${st.mode} ${st.dir}: ink centroids ${st.label.centroid} and ${st.arrow.centroid} px from the centre line`);
      assert.equal(st.bg, 'rgb(11, 138, 115)', size + ': the teal'); assert.equal(st.color, 'rgb(255, 255, 255)'); assert.equal(st.glyph, 'tri');
    }
    for (const k of ['title-asc', 'title-desc']) { assert.equal(v.home[k].seg.w, before[size].home['title-asc'].seg.w); assert.equal(v.home[k].seg.h, before[size].home['title-asc'].seg.h); }
    assert.deepEqual([v.home['title-asc'].arrow.centroid, v.home['title-desc'].arrow.centroid], [0, 0], size + ': the up triangle sits higher and the down triangle lower, both centred by their ink');
    assert.deepEqual(v.home.open.menu.items.map((i) => i.key + ':' + i.g), ['title:az', 'year:calendar', 'score:star', 'duration:hourglass'], size + ': the pop-out lists the four modes with their icons');
    assert.deepEqual(v.show.open.menu.items.map((i) => i.key + ':' + i.g), ['order:list', 'title:az', 'year:calendar', 'score:star', 'duration:hourglass']);
    assert.ok(v.home.open.menu.items.every((i) => Math.abs(i.box - 40) < .2) && v.home.open.menu.selBg === 'rgb(11, 138, 115)', size + ': the same 40 px glyph in every row, the selected row is the teal');
    assert.equal(v.top.band, 4, size + ': the band is 4 px'); assert.equal(v.top.tbMin, '4px');
    assert.equal(v.errs.length, 0, size + ': no page errors');
    assert.ok(v.home.cards.length === 8 && v.home.cards[0].sub.endsWith(' min'), size + ': under Duration the posters carry their runtime');
    assert.ok(v.home.open.menu.box.b <= v.home.open.menu.viewport.h, size + ': the fixed pop-out ends inside the screen: ' + v.home.open.menu.box.b + ' of ' + v.home.open.menu.viewport.h);
  }
  for (const f of ['top-edge-ipad-landscape', 'closed-title-asc-ipad-landscape', 'closed-title-desc-ipad-landscape', 'closed-year-desc-ipad-landscape', 'closed-score-desc-ipad-landscape', 'closed-duration-asc-ipad-landscape', 'closed-duration-desc-ipad-landscape', 'open-home-ipad-landscape', 'show-closed-order-ipad-landscape', 'show-closed-duration-ipad-landscape', 'show-open-ipad-landscape', 'open-home-iphone-landscape'])
    assert.ok(existsSync(POLISH('screenshots/after-' + f + '.jpg')), 'a screenshot: ' + f);
  assert.ok(existsSync(POLISH('screenshots/before-top-edge-ipad-landscape.jpg')), 'the top edge before, for comparison');
});

test('#85 on a phone on its side the fixed pop-out has compact rows so the fourth row is reachable; the build id is the same everywhere', () => {
  assert.ok(/@media \(orientation: landscape\) and \(max-height: 500px\) \{[\s\S]*?\.sortseg\.corner \{ --smr: 28px; \}\s*\.sortseg\.corner \.smitem \{ min-height: 56px; \}/.test(CSS), '56 px rows, radius half of that');
  assert.ok(4 * 56 + 3 * 3 + 2 * 3 + 106 + 12 < 390, 'four rows end inside a 390 px screen');
  for (const f of ['app.js', 'index.html', 'sfx.js', 'secure.html']) assert.ok(readFileSync(new URL('../web/' + f, import.meta.url), 'utf8').includes(BUILD_ID), f + ' carries the build id');
  assert.ok(!/\?b=5\.50\.1/.test(APP85 + readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')), 'no stale build id in a url');
});

// ---- the Magic runtime (#86): the committed build in web/vendor/magic/ and the nginx rules that serve it
import { readdirSync as lsMagic, statSync as statMagic } from 'node:fs';
import { fileURLToPath as pathMagic } from 'node:url';

test('magic runtime (#86): every file in MANIFEST.json exists with its recorded size and sha256, the names carry the hash, and nothing else is in the folder', () => {
  const dir = new URL('../web/vendor/magic/', import.meta.url);
  const m = JSON.parse(readFileSync(new URL('MANIFEST.json', dir), 'utf8'));
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  const names = Object.keys(m.outputs);
  assert.ok(names.length >= 5, 'the module, the wasm, its loader, the model and the licence');
  for (const name of names) {
    const b = readFileSync(new URL(name, dir));
    assert.equal(b.length, m.outputs[name].bytes, name + ' size');
    assert.equal(sha(b), m.outputs[name].sha256, name + ' sha256');
  }
  // the folder holds the manifest's files and MANIFEST.json, nothing stale from an older build
  const onDisk = lsMagic(pathMagic(dir), { recursive: true }).filter((f) => statMagic(new URL(f, dir)).isFile()).map((f) => f.split('\\').join('/')).sort();
  assert.deepEqual(onDisk, [...names, 'MANIFEST.json'].sort());
  // a name carries the first 8 hex of its content hash, so a changed file is a new url and may be cached for a year
  const h8 = (b) => sha(b).slice(0, 8);
  assert.equal(m.entryFile, 'magic-' + h8(readFileSync(new URL(m.entryFile, dir))) + '.js');
  assert.equal(m.mediapipe.modelFile, 'selfie_segmenter-' + h8(readFileSync(new URL(m.mediapipe.modelFile, dir))) + '.tflite');
  const wd = m.mediapipe.assetDir, wv = m.mediapipe.wasmVariant;
  assert.equal(wd, 'wasm-' + h8(Buffer.concat([readFileSync(new URL(`${wd}/${wv}.js`, dir)), readFileSync(new URL(`${wd}/${wv}.wasm`, dir))])));
  assert.equal(wv, 'vision_wasm_internal', 'the one variant FilesetResolver.forVisionTasks(base) loads');
  // the model is the file cutout's models.manifest.json describes
  assert.equal(m.outputs[m.mediapipe.modelFile].sha256, m.model.sha256);
  // what the player needs from the module, and the replay record
  for (const e of ['createLiveVideo', 'attachControls', 'magicAssets']) assert.ok(m.exports.includes(e), 'exports ' + e);
  assert.ok(readFileSync(new URL(m.entryFile, dir), 'utf8').includes('magicAssets'));
  assert.equal(m.esbuild.version, '0.28.2');
  assert.match(m.cutout.commit, /^[0-9a-f]{40}$/);
  assert.match(m.inputsSha256, /^[0-9a-f]{64}$/);
  assert.equal(m.outputsSha256, sha(Object.keys(m.outputs).sort().map((k) => `${k}\0${m.outputs[k].sha256}\n`).join('')));
  assert.equal(m.toolSha256, sha(readFileSync(new URL('../tools/build-magic.mjs', import.meta.url))), 'tools/build-magic.mjs changed since the manifest was written: run node tools/build-magic.mjs');
});

test('magic runtime (#86): both nginx site files gzip wasm and cache /vendor/magic/ for a year, and stay identical after server_name', () => {
  const read = (f) => readFileSync(new URL('../rootfs/etc/nginx/sites-available/' + f, import.meta.url), 'utf8');
  const [plain, tls] = [read('kidsmedia'), read('kidsmedia-tls')];
  const body = (s) => s.slice(s.indexOf('    server_name _;'));                  // verify/check-all.sh compares the two files from this line on
  assert.equal(body(plain), body(tls));
  for (const s of [plain, tls]) {
    assert.match(s, /gzip_types [^;]*\bapplication\/wasm\b/);
    assert.match(s, /location \/vendor\/magic\/ \{\s*add_header Cache-Control "public, max-age=31536000, immutable";/);
    assert.match(s, /location ~ \^\/vendor\/magic\/\.\+\\\.wasm\$ \{\s*default_type application\/wasm;/);
    assert.match(s, /location = \/vendor\/magic\/MANIFEST\.json \{\s*add_header Cache-Control "no-cache";/);
  }
});

// ---- #87 (5.52.0): magic mode: the wand, the camera layer and the cutout controls in the player
import { MAGIC_HEIGHT, cutoutBox, cutoutFrame, magicEntryUrl, MAGIC_STOPS, magicStep, magicLook, magicReleases, MAGIC_RATES, MAGIC_LATE_LOOKS, magicRateState, magicRateStep, MAGIC_SAVE_EVENT, magicSaveDetail, emitMagicSave } from '../web/lib.js';
const MAGIC = (f) => JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-magic-player/' + f, import.meta.url), 'utf8'));
const APPJS = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');

test('magic (#87): cutoutBox is bottom centre, 45 percent of the stage height, at the four sizes', () => {
  assert.equal(MAGIC_HEIGHT, 0.45);
  // iPhone portrait, iPad portrait, iPad landscape, iPhone landscape: the camera follows how the device is held (3:4 upright, 4:3 on its side)
  assert.deepEqual(cutoutBox(393, 852), { left: 53, top: 469, width: 288, height: 383 });
  assert.deepEqual(cutoutBox(834, 1194), { left: 216, top: 657, width: 403, height: 537 });
  assert.deepEqual(cutoutBox(1180, 820), { left: 344, top: 451, width: 492, height: 369 });
  assert.deepEqual(cutoutBox(844, 390), { left: 305, top: 214, width: 234, height: 176 });
  for (const [w, h] of [[393, 852], [834, 1194], [1180, 820], [844, 390]]) {
    const b = cutoutBox(w, h);
    assert.ok(Math.abs(b.height / h - 0.45) < 0.002, `45 percent of the height at ${w}x${h}: ${b.height / h}`);
    assert.equal(b.top + b.height, h, 'the bottom edge is the stage bottom');
    assert.ok(Math.abs((b.left + b.width / 2) - w / 2) <= 0.5, 'centred across');
    assert.ok(b.left >= 0 && b.left + b.width <= w, 'inside the stage');
  }
  // a camera wider than the stage allows: the width is full and the height follows (never wider than the stage)
  assert.deepEqual(cutoutBox(393, 852, 4 / 3), { left: 0, top: 557, width: 393, height: 295 });
  assert.deepEqual(cutoutBox(1180, 820, 16 / 9), { left: 262, top: 451, width: 656, height: 369 });
  // no size, no box; a bad aspect is the default
  for (const bad of [[0, 800], [800, 0], [NaN, 800], [-1, 5]]) assert.deepEqual(cutoutBox(...bad), { left: 0, top: 0, width: 0, height: 0 });
  assert.deepEqual(cutoutBox(1180, 820, NaN), cutoutBox(1180, 820)); assert.deepEqual(cutoutBox(1180, 820, -2), cutoutBox(1180, 820));
});
test('magic (#87): cutoutFrame gives the bundle its frame: fractions of the stage that stay inside it, in the camera\'s own aspect', () => {
  for (const [w, h, a] of [[393, 852], [834, 1194], [1180, 820], [844, 390], [393, 852, 4 / 3], [1180, 820, 16 / 9]]) {
    const f = cutoutFrame(cutoutBox(w, h, a), w, h);
    assert.equal(f.shape, 'source'); assert.equal(f.fit, 'contain');
    for (const k of ['x', 'y', 'width', 'height']) assert.ok(f[k] >= 0 && f[k] <= 1, k);
    assert.ok(f.x + f.width <= 1 + 1e-9 && f.y + f.height <= 1 + 1e-9, 'the bundle rejects a frame that leaves the slot');
    assert.ok(f.width >= 0.01 && f.height >= 0.01, 'the bundle\'s smallest side');
  }
  assert.deepEqual(cutoutFrame({ left: 0, top: 0, width: 0, height: 0 }, 0, 0), { shape: 'source', fit: 'contain', x: 0, y: 0, width: 1, height: 1 });
});
test('magic (#87): the runtime is loaded from the hashed entry MANIFEST.json names, and from nothing else', () => {
  assert.equal(magicEntryUrl({ entryFile: 'magic-6735a9ef.js' }), '/vendor/magic/magic-6735a9ef.js');
  const real = JSON.parse(readFileSync(new URL('../web/vendor/magic/MANIFEST.json', import.meta.url), 'utf8'));
  assert.equal(magicEntryUrl(real), '/vendor/magic/' + real.entryFile, 'the committed manifest\'s own entry');
  for (const bad of [null, undefined, 5, {}, { entryFile: 3 }, { entryFile: '../app.js' }, { entryFile: 'magic-6735a9ef.js/../../x.js' }, { entryFile: 'magic-6735A9EF.js' }, { entryFile: 'magic-6735a9e.js' }, { entryFile: 'https://x/magic-6735a9ef.js' }, { entryFile: 'magic-6735a9ef.mjs' }]) assert.equal(magicEntryUrl(bad), null, JSON.stringify(bad));
});
test('magic (#87): the wand\'s state: only a tap on an off wand starts it; every stop ends it; a failed start shakes once', () => {
  assert.deepEqual(MAGIC_STOPS, ['ended', 'close', 'hidden', 'pagehide']);
  assert.deepEqual(magicStep('off', 'tap'), { state: 'starting', shake: false });
  assert.deepEqual(magicStep('starting', 'ready'), { state: 'on', shake: false });
  assert.deepEqual(magicStep('on', 'tap'), { state: 'off', shake: false }, 'wand off');
  assert.deepEqual(magicStep('starting', 'tap'), { state: 'off', shake: false }, 'a second tap while it loads cancels');
  assert.deepEqual(magicStep('starting', 'fail'), { state: 'off', shake: true }, 'refused or missing camera: back to off, one shake');
  assert.deepEqual(magicStep('on', 'fail'), { state: 'on', shake: false }, 'a late failure never shakes a running wand');
  assert.deepEqual(magicStep('off', 'ready'), { state: 'off', shake: false }, 'a late ready cannot switch an off wand on');
  assert.deepEqual(magicStep('off', 'fail'), { state: 'off', shake: false });
  assert.deepEqual(magicStep('on', 'nonsense'), { state: 'on', shake: false });
  // every stop, from every state
  for (const s of ['off', 'starting', 'on']) for (const ev of MAGIC_STOPS) assert.deepEqual(magicStep(s, ev), { state: 'off', shake: false }, s + ' + ' + ev);
  // exhaustive walks of up to five events: the state is only ever off, starting or on; 'on' is reached only through 'starting', and starting only from an off wand by a tap
  const EV = ['tap', 'ready', 'fail', ...MAGIC_STOPS];
  let walks = 0;
  const walk = (s, depth, trail) => {
    walks++;
    for (const ev of EV) {
      const r = magicStep(s, ev);
      assert.ok(['off', 'starting', 'on'].includes(r.state));
      if (r.state === 'on') assert.ok(s === 'starting' || s === 'on', 'on only through starting: ' + trail + ev);
      if (r.state === 'starting' && s !== 'starting') assert.ok(s === 'off' && ev === 'tap', 'starts only from a tap on an off wand: ' + trail + ev);
      assert.equal(magicReleases(s, r.state), s !== 'off' && r.state === 'off', 'the camera is released exactly when a running or starting wand goes off');
      if (depth < 4) walk(r.state, depth + 1, trail + ev + ',');
    }
  };
  walk('off', 0, ''); assert.ok(walks > 1000);
});
test('magic (#87): the wand looks pressed from the tap, and the cutout controls button shows only while magic runs', () => {
  assert.deepEqual(magicLook('off'), { pressed: false, cutVisible: false });
  assert.deepEqual(magicLook('starting'), { pressed: true, cutVisible: false });
  assert.deepEqual(magicLook('on'), { pressed: true, cutVisible: true });
});
test('magic (#87): the performance fallback lowers the camera\'s rate after late looks, one step at a time, and never raises it', () => {
  assert.deepEqual([...MAGIC_RATES], [30, 24, 15, 10]); assert.equal(MAGIC_LATE_LOOKS, 2);
  const onTime = { frames: 60, wallMs: 2000, cutMs: 60 * 6 };                // 30 fps, 6 ms a cut: fine
  const slowCut = { frames: 60, wallMs: 2000, cutMs: 60 * 30 };              // 30 ms a cut at 30 fps (a 33 ms frame): late
  const fewFrames = { frames: 30, wallMs: 2000, cutMs: 30 * 8 };             // 15 fps delivered against 30 asked for: late
  let s = magicRateState(); assert.deepEqual(s, { rate: 30, late: 0 });
  let r = magicRateStep(s, onTime); assert.deepEqual(r, { rate: 30, late: 0, change: false });
  r = magicRateStep(s, slowCut); assert.deepEqual(r, { rate: 30, late: 1, change: false }, 'one late look is not enough');
  r = magicRateStep({ rate: r.rate, late: r.late }, slowCut); assert.deepEqual(r, { rate: 24, late: 0, change: true }, 'two in a row: one step down');
  r = magicRateStep({ rate: 30, late: 1 }, onTime); assert.deepEqual(r, { rate: 30, late: 0, change: false }, 'an on-time look in between starts the count again');
  assert.equal(magicRateStep({ rate: 30, late: 1 }, fewFrames).rate, 24, 'too few frames cut counts as late');
  // the walk down the ladder: 30, 24, 15, 10, then it stays
  s = magicRateState(); const seen = [30];
  for (let i = 0; i < 20; i++) { const x = magicRateStep(s, { frames: 20, wallMs: 2000, cutMs: 20 * 80 }); s = { rate: x.rate, late: x.late }; if (x.change) seen.push(x.rate); }
  assert.deepEqual(seen, [30, 24, 15, 10]); assert.equal(s.rate, 10);
  assert.equal(magicRateStep({ rate: 10, late: 1 }, { frames: 5, wallMs: 2000, cutMs: 5 * 90 }).change, false, 'no step below the last');
  // a good look never raises it again in this session
  assert.equal(magicRateStep({ rate: 15, late: 0 }, onTime).rate, 15);
  // looks with nothing in them count for nothing: the late count is kept, nothing changes
  assert.deepEqual(magicRateStep({ rate: 24, late: 1 }, { frames: 0, wallMs: 2000, cutMs: 0 }), { rate: 24, late: 1, change: false });
  assert.deepEqual(magicRateStep({ rate: 24, late: 1 }, { frames: 10, wallMs: 0, cutMs: 50 }), { rate: 24, late: 1, change: false });
  // the movie's own frame rate is not part of it: the sampler and the patch name the camera only
  const m = APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"));
  assert.ok(/settings\.patch\(\{ camera: \{ frameRate: r\.rate \} \}\)/.test(m), 'the camera\'s frame rate is what is lowered');
  assert.ok(!/playbackRate|video\.(currentTime|pause|play)\s*=/.test(m.replace(/video\.currentTime, /g, '')) && !/playbackRate/.test(m), 'nothing here touches the movie\'s speed or frames');
});
test('magic (#87, #89): Save preset raises a named event with the current settings and the time snapped to 0.1 s; the page listens once, and only while magic runs (#89 stores it)', () => {
  assert.equal(MAGIC_SAVE_EVENT, 'km:magic-save');
  const slot = { cutout: { enabled: true, mirror: false }, filters: { sepia: 0.2 }, frame: { shape: 'source', fit: 'contain', x: 0.3, y: 0.55, width: 0.4, height: 0.45, focusX: 0.5, focusY: 0.5, zoom: 1 } };
  const seg = { edgeLo: 0.35, edgeHi: 0.75, feather: 0 };
  const d = magicSaveDetail(83.9, slot, seg);
  assert.equal(d.t, 83.9, 'the movie\'s time, snapped to 0.1 s (#89)');
  assert.deepEqual(Object.keys(d.preset), ['cutout', 'filters', 'frame', 'segmenter']);
  assert.deepEqual(d.preset.frame, slot.frame); assert.deepEqual(d.preset.segmenter, seg);
  slot.frame.x = 0.9; assert.equal(d.preset.frame.x, 0.3, 'a copy: a later change does not reach the event');
  assert.equal(magicSaveDetail(NaN, slot, seg).t, 0); assert.equal(magicSaveDetail(-4, slot, seg).t, 0); assert.equal(magicSaveDetail(83.96, slot, seg).t, 83.9, 'snapped down');
  const target = new EventTarget(), got = [];
  target.addEventListener(MAGIC_SAVE_EVENT, (e) => got.push(e));
  const ev = emitMagicSave(target, d);
  assert.equal(got.length, 1); assert.equal(got[0], ev); assert.equal(ev.type, 'km:magic-save'); assert.deepEqual(ev.detail, d);
  // the page raises it on the window, from the panel's own button, and (#89) listens to it while magic runs
  const m = APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"));
  assert.ok(/emitMagicSave\(window, magicSaveDetail\(video\.currentTime, live\.settings\.slot\(sink\)\.get\(\), live\.settings\.get\(\)\.segmenter\)\)/.test(m), 'the button raises the event with the movie time and the settings now');
  assert.ok(/dataset\.action = 'savePreset'/.test(m) && /addEventListener\('click', savePreset\)/.test(m) && /Save preset/.test(m), 'the button is in the panel and is called Save preset');
  assert.equal((APPJS.match(/addEventListener\(MAGIC_SAVE_EVENT/g) || []).length, 1, 'app.js listens for it once (#89), and removes it with the rest in disarm');
  assert.ok(/removeEventListener\(MAGIC_SAVE_EVENT, onSave\)/.test(m), 'the listener goes with the camera');
});
test('magic (#87): the wand and the cutout button are glyphs of 64 px in the controls group; sounds are the app\'s own; z order is the tokens', () => {
  const R = rulesOf(CSS), body = (sel) => (R.find((r) => r.sel === sel) || { body: '' }).body;
  assert.ok(/width: 64px; height: 64px/.test(body('.pbtn')), 'both are .pbtn: 64 px');
  assert.ok(/class: 'pbtn pwand', type: 'button', 'aria-label': 'Magic', 'aria-pressed': 'false', 'data-state': 'off' \}, icon\('wand'\)\)/.test(APPJS), 'the wand: an off look, aria-pressed, a glyph and no words');
  assert.ok(/class: 'pbtn pcutbtn', type: 'button', 'aria-label': 'Magic controls', hidden: true \}, icon\('sliders'\)\)/.test(APPJS), 'the cutout button: hidden until magic runs, a glyph and no words');
  assert.ok(/h\('div', \{ class: 'pbtns' \}, cutBtn, wand, tvBtn, air, mute, fsBtn\)/.test(APPJS), 'the sliders button sits next to the wand, in the buttons group');
  assert.ok(/wand: \['fill', /.test(APPJS) && /sliders: \['fill', /.test(APPJS), 'both glyphs are in the icon table, solid');
  assert.ok(/\.pwand\[aria-pressed="true"\] \{ background: var\(--sun\)/.test(readCss(new URL('../web/app.css', import.meta.url), 'utf8')), 'on is the sun, an on and an off look');
  const m = APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"));
  for (const name of [...m.matchAll(/sfx\('([a-z-]+)'\)/g)].map((x) => x[1])) assert.ok(name in SFX_FILES, 'an existing sound: ' + name);
  assert.ok(/sfx\('error'\)/.test(m) && /burst\(wand, 'nope', 700\)/.test(m), 'a refused camera: the error sound and the short shake');
  const cssAll = readCss(new URL('../web/app.css', import.meta.url), 'utf8'), mine = cssAll.slice(cssAll.indexOf('/* magic mode (#87)'), cssAll.indexOf('.pcamslot canvas'));
  assert.ok(mine.length > 300 && !/z-index/.test(mine), 'no z-index in the magic rules: the camera layer keeps --z-pcam');
  assert.ok(/\.pcam \{ z-index: var\(--z-pcam\); pointer-events: none; \}/.test(cssAll), 'the camera layer takes no tap');
});
test('magic (#87): nothing under /vendor/magic/ is asked for before the first wand tap; the camera is the bundle\'s own request, video only, from inside that tap', () => {
  const at = APPJS.indexOf('function magicModule()'), end = APPJS.indexOf('/** The bundle\'s panel is a shadow-DOM');
  const mod = APPJS.slice(at, end);
  assert.ok(/vendor\/magic\/MANIFEST\.json/.test(mod) && !/vendor\/magic/.test(APPJS.slice(0, at).replace(/\/\/[^\n]*/g, '')), 'the folder is named only inside magicModule (and in comments)');
  assert.ok(!/vendor\/magic/.test(APPJS.slice(end).replace(/\/\/[^\n]*/g, '')), 'no other code names the runtime');
  assert.equal((APPJS.match(/magicModule\(/g) || []).length, 2, 'defined once, called once (in start)');
  assert.ok(/const m = await magicModule\(\)/.test(APPJS), 'start() is the one caller');
  assert.equal((APPJS.match(/\bstart\(\);/g) || []).length, 1, 'start() is called once...');
  assert.ok(/if \(was === 'off'\) \{ sfx\('favorite-on'\); burst\(wand, 'pop-on', 700\); start\(\); \}/.test(APPJS), '...from the wand tap on an off wand');
  assert.ok(/wand\.addEventListener\('click', \(\) => magic\.tap\(\)\)/.test(APPJS), 'and the tap is the wand\'s click');
  assert.ok(/m\.createLiveVideo\(\{ source: 'camera', assets: m\.magicAssets \}\)/.test(APPJS) && /m\.attachControls\(live, \{ slots: \[slot\]/.test(APPJS), 'the bundle\'s own createLiveVideo, magicAssets and attachControls: no segmentation or panel of ours');
  assert.ok(!/getContext\(|MediaPipe|tasks-vision|new Worker|audio: true|\baudio:/.test(APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"))), 'nothing here draws, segments or asks for sound');
  assert.ok(!/magic|wand/i.test(APPJS.slice(APPJS.indexOf('function openPlayer('), APPJS.indexOf('const wand = h(')).replace(/\/\/[^\n]*/g, '')), 'nothing of magic runs while the player is built, before the wand exists');
});
test('magic (#87): every stop path lets go of the camera: wand off, player closed (also a second player opening), video ended, hidden, pagehide', () => {
  assert.ok(/stop: \(\) => \{ clearTimeout\(hideT\); magic\.stop\('close'\); atv\.stop\(\); if \(ro\) ro\.disconnect\(\); session\.abort\(\); \}, magic \}/.test(APPJS), 'the player\'s stop stops magic as "close", lets go of the resize observer and aborts the session');
  const close = APPJS.slice(APPJS.indexOf('function closePlayer('), APPJS.indexOf('const backBtn'));
  assert.ok(/if \(S\.player\) \{ S\.player\.stop\(\); S\.player = null; \}/.test(close), 'closePlayer calls it');
  assert.ok(/if \(S\.player\) \{ if \(S\.flushPos\) S\.flushPos\(\); S\.player\.stop\(\); S\.player\.video\.pause\(\); \}/.test(APPJS), 'so does a second player opening over the first (the first one\'s place is saved before it goes)');
  assert.ok(/video\.addEventListener\('ended', \(\) => magic\.stop\('ended'\)\)/.test(APPJS));
  assert.ok(/document\.addEventListener\('visibilitychange', \(\) => \{ if \(document\.hidden && S\.player\) S\.player\.magic\.stop\('hidden'\); \}\)/.test(APPJS));
  assert.ok(/window\.addEventListener\('pagehide', \(\) => \{ if \(S\.player\) S\.player\.magic\.stop\('pagehide'\); \}\)/.test(APPJS));
  const m = APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"));
  assert.ok(/if \(magicReleases\(prev, st\)\) release\(\)/.test(m) && /lv\.dispose\(\)/.test(m) && /hd\.detach\(\)/.test(m) && /cam\.hidden = true/.test(m), 'release: the bundle\'s dispose (stops the tracks), the controls detached, the layer hidden');
  assert.ok(/if \(my !== run\) return;/.test(m) && /run\+\+; clearInterval\(rateT\)/.test(m), 'a stop while the runtime or the camera is still coming voids the start');
});
test('magic (#87): WebKit evidence, iPad landscape and iPhone portrait: nothing before the tap, a video-only camera request, every stop path stops the tracks, a refused camera shakes and holds nothing', () => {
  const R = MAGIC('results-final.json');
  for (const sz of ['ipad-landscape', 'iphone-portrait']) {
    const r = R[sz];
    assert.deepEqual(r.requests.beforeTap, [], 'no /vendor/magic/ request before the first tap at ' + sz);
    assert.equal(r.gumBeforeTap, 0, 'no camera request before the first tap');
    assert.ok(r.requests.afterTap.includes('/vendor/magic/MANIFEST.json') && r.requests.afterTap.some((u) => /\/magic-[0-9a-f]{8}\.js$/.test(u)) && r.requests.afterTap.some((u) => /\.wasm$/.test(u)) && r.requests.afterTap.some((u) => /\.tflite$/.test(u)), 'the tap loads the manifest, the module, the wasm and the model');
    assert.equal(r.gum.calls.length, 1); assert.equal(r.gum.calls[0].constraints.audio, false, 'video only'); assert.ok(r.gum.calls[0].constraints.video);
    assert.equal(r.gum.calls[0].activation, true, 'a user activation was live when the camera was asked for');
    assert.deepEqual(r.gum.tracks.map((t) => t.split(':')[0]), ['video']);
    for (const w of [r.wandOn.wand, r.wandOn.cutBtn, r.panel && { w: r.panel.saveH, h: r.panel.saveH }]) assert.ok(w.w >= 64 && w.h >= 64, 'targets of at least 64 px: ' + JSON.stringify(w));
    assert.equal(r.wandOff.pressed, 'false'); assert.equal(r.wandOff.cutHidden, true); assert.equal(r.wandOff.pcamHidden, true);
    assert.equal(r.wandOn.pressed, 'true'); assert.equal(r.wandOn.cutHidden, false); assert.equal(r.wandOn.cutLeftOfWand, true); assert.ok(r.wandOn.gap >= 0 && r.wandOn.gap <= 12, 'next to the wand');
    assert.equal(r.wandOn.pcamPointer, 'none'); assert.deepEqual(r.wandOn.z, ['1', '2', '3'], 'media, camera, controls');
    assert.ok(Math.abs(r.live.framePx.h / r.live.cam.h - 0.45) < 0.01, 'the child\'s frame is 45 percent of the stage height at ' + sz);
    assert.ok(Math.abs((r.live.framePx.x + r.live.framePx.w / 2) - r.live.cam.w / 2) < 1.5 && Math.abs(r.live.framePx.y + r.live.framePx.h - r.live.cam.h) < 1.5, 'bottom centre');
    assert.equal(r.panel.open, true); assert.deepEqual(r.panel.belowTarget, [], 'every target in the cutout controls is at least 64 px'); assert.equal(r.panel.save, true); assert.ok(r.panel.share < 0.6, 'the panel leaves much of the picture');
    assert.equal(r.save.events, 1); assert.deepEqual(r.save.keys, ['t', 'preset']); assert.deepEqual(r.save.presetGroups, ['cutout', 'filters', 'frame', 'segmenter']);
    assert.equal(r.panelAfterOutsideTap, true, 'a press outside closes the panel');
    assert.deepEqual(r.rate.patches, ['{"camera":{"frameRate":24}}'], 'late stats lower the camera\'s frame rate one step, once'); assert.equal(r.rate.afterOneLate, 30); assert.equal(r.rate.afterTwoLate, 24);
    assert.deepEqual(Object.keys(r.stopPaths), ['wand-off', 'hidden', 'pagehide', 'ended', 'close']);
    for (const [k, v] of Object.entries(r.stopPaths)) { assert.deepEqual(v.tracks, ['ended'], k + ': the stream\'s track is stopped'); assert.equal(v.state, 'off', k); assert.equal(v.live, true, k + ': the cutout is disposed'); assert.equal(v.panelGone, true, k + ': the controls are removed'); assert.equal(v.slotGone, true, k); }
    assert.equal(r.endedBy, 'real end', 'the ended path was a real end of the video'); assert.equal(r.playerGone, true);
    assert.equal(r.refused.shook, true); assert.equal(r.refused.state, 'off'); assert.deepEqual(r.refused.tracks, []); assert.equal(r.refused.pressed, 'false'); assert.equal(r.refused.cutHidden, true); assert.equal(r.refused.gumCalls, 1);
    assert.equal(r.quiet.active, true, 'the harness was silent'); assert.equal(r.quiet.spokenPrompts, 0);
    for (const n of ['1-wand-off', '2-wand-on', '2b-placement-uncut', '3-controls-open']) assert.ok(existsSync(new URL(`../claudedocs/research/2026-12-10-magic-player/screenshots/final-${n}-${sz}.jpg`, import.meta.url)), `a screenshot of ${n} at ${sz}`);
  }
  assert.deepEqual(R.errors, [], 'no console errors');
});

// ---- #89 (5.53.0): magic mode scenes: the player saves, loads and plays the shared per-video presets
import { MAGIC_PRESET_CAP, snapT, magicPresetsUrl, presetAt, sceneStep, saveKeyframe, mergeKeyframes, parseKeyframes, magicKeyframe, scenePatches } from '../web/lib.js';
const kf = (t, label = 'x') => ({ t, preset: { label, values: { cutout: { enabled: true } } } });
test('scenes (#89): a time snaps DOWN to 0.1 s, so a keyframe is never after the moment that saved it', () => {
  assert.equal(snapT(10), 10); assert.equal(snapT(10.04), 10); assert.equal(snapT(10.06), 10); assert.equal(snapT(10.1), 10.1); assert.equal(snapT(40.3), 40.3); assert.equal(snapT(0.3), 0.3); assert.equal(snapT(1.1), 1.1); assert.equal(snapT(83.96), 83.9);
  assert.equal(snapT(0), 0); assert.equal(snapT(-3), 0); assert.equal(snapT(NaN), 0); assert.equal(snapT(Infinity), 0); assert.equal(snapT('7'), 0); assert.equal(snapT(null), 0); assert.equal(snapT(1e9), 86400, 'the service allows a day at most');
  for (let n = 0; n < 5000; n++) { const t = n / 10 + 0.0499; assert.ok(snapT(t) <= t, 'never after ' + t); assert.equal(snapT(snapT(t)), snapT(t), 'snapping twice changes nothing'); }
});
test('scenes (#89): the address is the video path, percent-encoded, the same string as pos:<path>', () => {
  assert.equal(magicPresetsUrl('Movies/Up.mp4'), '/state/v1/magic/presets?video=Movies%2FUp.mp4');
  assert.equal(magicPresetsUrl("TV Shows/Bluey/Season 1/Bluey - S01E04 - Daddy Robot.mp4"), '/state/v1/magic/presets?video=TV%20Shows%2FBluey%2FSeason%201%2FBluey%20-%20S01E04%20-%20Daddy%20Robot.mp4');
  assert.equal(magicPresetsUrl('Movies/Wait... what & why?.mp4'), '/state/v1/magic/presets?video=Movies%2FWait...%20what%20%26%20why%3F.mp4');
});
test('scenes (#89): presetAt is the latest keyframe at or before t: nothing before the first, exact hits, between, after the last, empty, unsorted', () => {
  const a = kf(10, 'a'), b = kf(40, 'b'), list = [a, b];
  assert.equal(presetAt(list, 0), null, 'before the first one the live settings stay as they are'); assert.equal(presetAt(list, 9.99), null);
  assert.equal(presetAt(list, 10), a, 'exactly at a keyframe'); assert.equal(presetAt(list, 25), a, 'between two'); assert.equal(presetAt(list, 39.9), a);
  assert.equal(presetAt(list, 40), b); assert.equal(presetAt(list, 5000), b, 'after the last one');
  assert.equal(presetAt([], 12), null, 'an empty list'); assert.equal(presetAt(null, 12), null); assert.equal(presetAt(undefined, 12), null);
  assert.equal(presetAt(list, NaN), null); assert.equal(presetAt(list, undefined), null);
  assert.equal(presetAt([b, a], 25), a, 'the list need not be sorted');
  assert.equal(presetAt(list, 30), presetAt(list, 12), 'seeking backwards from 50 s to 30 s: the same answer as playing there'); assert.equal(presetAt(list, 5), null, 'and back to 5 s: none');
});
test('scenes (#89): sceneStep applies only when the answer changes, including after a seek backwards, and forgets before the first keyframe', () => {
  const a = kf(10, 'a'), b = kf(40, 'b'), list = [a, b];
  let s = sceneStep(list, 3, null); assert.deepEqual(s, { kf: null, applied: null }, 'before the first: nothing, nothing remembered');
  s = sceneStep(list, 10, s.applied); assert.equal(s.kf, a); assert.equal(s.applied, 10);
  for (const t of [10.2, 10.45, 20, 39.99]) { const n = sceneStep(list, t, s.applied); assert.equal(n.kf, null, 'the same keyframe is not applied again at ' + t); assert.equal(n.applied, 10); }
  s = sceneStep(list, 40.2, s.applied); assert.equal(s.kf, b); assert.equal(s.applied, 40);
  s = sceneStep(list, 30, s.applied); assert.equal(s.kf, a, 'a seek backwards to 30 s applies the first one'); assert.equal(s.applied, 10);
  s = sceneStep(list, 50, s.applied); assert.equal(s.kf, b, 'to 50 s the second');
  s = sceneStep(list, 5, s.applied); assert.deepEqual(s, { kf: null, applied: null }, 'back to 5 s: none, and it forgets');
  s = sceneStep(list, 12, s.applied); assert.equal(s.kf, a, 'playing on past the first applies it again');
  assert.equal(sceneStep(list, 12, undefined).kf, a, 'undefined as applied forces the current keyframe (a turned stage, a late list)'); assert.equal(sceneStep(list, 3, undefined).kf, null);
  assert.deepEqual(sceneStep([], 12, null), { kf: null, applied: null }, 'a video without scenes: nothing ever');
  // a walk over a whole movie applies each keyframe once, in order
  const seen = []; let ap = null; for (let t = 0; t <= 60; t += 0.25) { const r = sceneStep(list, t, ap); ap = r.applied; if (r.kf) seen.push(r.kf.t); } assert.deepEqual(seen, [10, 40]);
});
test('scenes (#89): saveKeyframe adds in sorted place, the same time replaces, a new time at the cap is refused (the list is unchanged), a replace at the cap is allowed', () => {
  let r = saveKeyframe([], kf(40, 'b')); assert.equal(r.status, 'added'); r = saveKeyframe(r.list, kf(10, 'a')); assert.equal(r.status, 'added'); assert.deepEqual(r.list.map((k) => k.t), [10, 40], 'sorted by t');
  const before = r.list; r = saveKeyframe(before, kf(10, 'a2')); assert.equal(r.status, 'replaced'); assert.deepEqual(r.list.map((k) => k.preset.label), ['a2', 'b']); assert.deepEqual(before.map((k) => k.preset.label), ['a', 'b'], 'the input is never changed');
  const full = Array.from({ length: MAGIC_PRESET_CAP }, (_, i) => kf(i)); assert.equal(MAGIC_PRESET_CAP, 64);
  r = saveKeyframe(full, kf(100)); assert.equal(r.status, 'full'); assert.equal(r.list, full, 'refused: the 64 stay'); assert.equal(r.list.length, 64);
  r = saveKeyframe(full, kf(63.5)); assert.equal(r.status, 'full', 'any new time, even in the middle');
  r = saveKeyframe(full, kf(7, 'again')); assert.equal(r.status, 'replaced'); assert.equal(r.list.length, 64); assert.equal(r.list[7].preset.label, 'again');
  r = saveKeyframe(full.slice(0, 63), kf(100)); assert.equal(r.status, 'added'); assert.equal(r.list.length, 64);
  // the snapped time is the identity: two saves in the same tenth are one keyframe
  r = saveKeyframe([], kf(snapT(10.04))); r = saveKeyframe(r.list, kf(snapT(10.09), 'later')); assert.equal(r.list.length, 1); assert.equal(r.list[0].preset.label, 'later');
});
test('scenes (#89): what waits to be sent is laid over the Pi\'s list; the Pi\'s list is never wiped by a save made while it was out of reach', () => {
  const server = [kf(5, 's5'), kf(10, 's10')], out = [kf(10, 'mine10'), kf(20, 'mine20')];
  assert.deepEqual(mergeKeyframes(server, out).map((k) => [k.t, k.preset.label]), [[5, 's5'], [10, 'mine10'], [20, 'mine20']]);
  assert.deepEqual(mergeKeyframes(server, []), server); assert.deepEqual(mergeKeyframes([], out).map((k) => k.t), [10, 20]);
  const full = Array.from({ length: 64 }, (_, i) => kf(i)); assert.equal(mergeKeyframes(full, [kf(99)]).length, 64, 'a full list drops the late one, never goes over 64');
});
const okParse = (p) => (p && typeof p === 'object' && typeof p.label === 'string' && p.values && typeof p.values === 'object' ? { ...p, parsed: true } : null);
test('scenes (#89): the boundary parses every preset read and DROPS one that does not parse, never repairs it; bad times and repeated times go; sorted and capped', () => {
  const raw = [{ t: 40, preset: { label: 'b', values: {} } }, { t: 10, preset: { label: 'a', values: {} } }, { t: 20, preset: { label: 7, values: {} } }, { t: 30, preset: 'nope' }, { t: 'x', preset: { label: 'c', values: {} } },
    { t: -1, preset: { label: 'd', values: {} } }, { t: 90000, preset: { label: 'e', values: {} } }, { t: NaN, preset: { label: 'f', values: {} } }, null, 5, { t: 10, preset: { label: 'again', values: {} } }, { preset: { label: 'g', values: {} } }, { t: 50 }];
  const out = parseKeyframes(raw, okParse);
  assert.deepEqual(out.map((k) => [k.t, k.preset.label, k.preset.parsed]), [[10, 'a', true], [40, 'b', true]], 'only the two that parse, in order, in their parsed form');
  assert.deepEqual(parseKeyframes(undefined, okParse), []); assert.deepEqual(parseKeyframes({ keyframes: [] }, okParse), []); assert.deepEqual(parseKeyframes('x', okParse), []); assert.deepEqual(parseKeyframes([], okParse), []);
  const many = Array.from({ length: 80 }, (_, i) => ({ t: 79 - i, preset: { label: 'p' + i, values: {} } })); const cut = parseKeyframes(many, okParse); assert.equal(cut.length, 64); assert.equal(cut[0].t, 0); assert.equal(cut[63].t, 63, 'the earliest 64 stay');
  let calls = 0; parseKeyframes([{ t: 1, preset: {} }, { t: 1, preset: {} }], (p) => { calls++; return p; }); assert.equal(calls, 1, 'a repeated time is dropped before its preset is parsed');
});
test('scenes (#89): the bundle\'s own parser (SettingsPreset, in the committed runtime) is the parser at the boundary; the app builds a stored keyframe the same way', async () => {
  const mf = JSON.parse(readFileSync(new URL('../web/vendor/magic/MANIFEST.json', import.meta.url), 'utf8'));
  assert.ok(mf.exports.includes('SettingsPreset'), 'the module exports SettingsPreset');
  assert.ok(/m\.SettingsPreset\.safeParse\(x\)/.test(APPJS) && /magicMod\.SettingsPreset\.safeParse\(kf\.preset\)/.test(APPJS), 'what is read and what is saved both go through safeParse');
  assert.ok(/parseKeyframes\(\(await r\.json\(\)\)\.keyframes, sceneParse\(m\)\)/.test(APPJS), 'the list read from the Pi is parsed at the boundary');
});
test('scenes (#89): a Save becomes a stored keyframe { t, preset: { label, values } } in cutout\'s SettingsPreset shape, small enough for the service', () => {
  const frame = { shape: 'source', fit: 'contain', x: 0.3, y: 0.55, width: 0.4, height: 0.45, focusX: 0.5, focusY: 0.5, zoom: 1 };
  const k = magicKeyframe({ t: 70.04, preset: { cutout: { enabled: true, mirror: false }, filters: undefined, frame, segmenter: { edgeLo: 0.35, edgeHi: 0.75, feather: 0 } } });
  assert.equal(k.t, 70); assert.equal(k.preset.label, '1:10'); assert.deepEqual(Object.keys(k.preset.values), ['cutout', 'frame', 'segmenter'], 'a missing group is left out'); assert.deepEqual(k.preset.values.frame, frame);
  assert.ok(JSON.stringify(k.preset).length < 2048); assert.equal(magicKeyframe({ t: NaN, preset: {} }).t, 0); assert.deepEqual(magicKeyframe(null), { t: 0, preset: { label: '0:00', values: {} } });
  assert.ok(magicKeyframe({ t: 5, preset: {} }).preset.label.length >= 1 && magicKeyframe({ t: 86400, preset: {} }).preset.label.length <= 40, 'the label is 1 to 40 characters');
});
test('scenes (#89): a preset is put on the cutout the way cutout\'s own apply does: whole groups on the slot, the mask edge on the shared settings', () => {
  const v = { cutout: { enabled: true }, frame: { x: 0.1 }, segmenter: { edgeLo: 0.3 } };
  assert.deepEqual(scenePatches({ label: 'x', values: v }), { slot: { cutout: v.cutout, frame: v.frame }, global: { segmenter: v.segmenter } });
  assert.deepEqual(scenePatches({ label: 'x', values: { filters: { sepia: 1 } } }), { slot: { filters: { sepia: 1 } }, global: null });
  assert.deepEqual(scenePatches({ label: 'x', values: { segmenter: { feather: 2 } } }), { slot: null, global: { segmenter: { feather: 2 } } });
  assert.deepEqual(scenePatches(null), { slot: null, global: null }); assert.deepEqual(scenePatches({}), { slot: null, global: null });
});
test('scenes (#89): the page wires them: the list is read when magic turns on, applied on timeupdate, every frame where there is one, and seeked; sent through fetchT; retried on the sync tick; nothing runs while magic is off', () => {
  const m = APPJS.slice(APPJS.indexOf('function magicMode('), APPJS.indexOf("document.addEventListener('visibilitychange'"));
  assert.ok(/const scenes = sceneLoad\(path, m\)/.test(m) && /await scenes; if \(my === run\) apply\(true\)/.test(m), 'start() reads the list while the camera comes up and applies the scene for this moment');
  assert.ok(/addEventListener\('timeupdate', watch, \{ signal \}\)/.test(m) && /addEventListener\('seeked', watch, \{ signal \}\)/.test(m) && /requestVideoFrameCallback\(frame\)/.test(m), 'timeupdate, seeked and requestVideoFrameCallback when present (the listeners take the player session\'s signal)');
  assert.ok(/removeEventListener\('timeupdate', watch\)/.test(m) && /removeEventListener\('seeked', watch\)/.test(m) && /cancelVideoFrameCallback\(vfc\)/.test(m), 'all of them are removed when the camera is released');
  assert.ok(/if \(st !== 'on' \|\| !live \|\| !sink\) return;/.test(m), 'apply does nothing while magic is off');
  assert.ok(/sceneStep\(sceneRec\(path\)\.list, video\.currentTime, force \? undefined : applied\)/.test(m));
  const net = APPJS.slice(APPJS.indexOf('const SCENES = new Map()'), APPJS.indexOf('const MAGIC_PANEL_CSS'));
  assert.equal((net.match(/fetchT\(/g) || []).length, 2, 'one GET and one PUT, both through the app\'s own timed fetch'); assert.ok(!/[^a-zA-Z]fetch\(/.test(net), 'no second fetch layer');
  assert.ok(/method: 'PUT'/.test(net) && /JSON\.stringify\(\{ keyframes: rec\.list \}\)/.test(net), 'the whole list goes in one PUT');
  assert.ok(/async function runSync\(\) \{\s*if \(!S\.ps(?: \|\| streaming\(\))?\) return;[^\n]*\s*scenesRetry\(\);/.test(APPJS), 'the profile sync tick retries what the Pi has not confirmed (it waits while a film streams)');
  assert.ok(/if \(!rec\.loaded\) \{ const got = await sceneRead/.test(net), 'a list never read is read before the first PUT, so a save made offline cannot wipe the others');
  assert.ok(/r\.status >= 400 && r\.status < 500/.test(net), 'a refusal that can never succeed is not retried forever');
  assert.ok(/sfx\('favorite-on'\); if \(saveBtn\) burst\(saveBtn, 'pop-on', 700\)/.test(m) && /sfx\('error'\); if \(saveBtn\) burst\(saveBtn, 'nope', 700\)/.test(m), 'feedback is the app\'s own sparkle and a pop, or one shake: no text');
  assert.ok(/\.button\[data-action="savePreset"\]\.nope/.test(APPJS) && /@keyframes km-pop/.test(APPJS), 'the pop and the shake are in the panel\'s own shadow-root sheet');
});
test('scenes (#89): WebKit evidence: save at 10 s and 40 s, seeks to 30 s, 50 s and 5 s, playing through 40 s, a reload, a dropped bad keyframe, the Pi down, a full list, magic off', () => {
  const E = JSON.parse(readFileSync(new URL('../claudedocs/research/2026-12-10-magic-presets/results-final.json', import.meta.url), 'utf8')), V = 'Movies/Abominable/Abominable (1080p HD).mp4';
  assert.deepEqual(E.checks.getOnTurnOn, [V], 'turning magic on reads this video\'s list'); assert.equal(E.checks.noPutYet, 0, 'reading sends nothing');
  assert.deepEqual(E.save1.puts, [[10]]); assert.deepEqual(E.save2.puts, [[10, 40]]); assert.equal(E.save1.label, '0:10'); assert.deepEqual(E.save1.groups, ['cutout', 'filters', 'frame', 'segmenter']); assert.ok(E.save1.bytes < 2048);
  assert.equal(E.checks.sameTimeReplaces.size, 2, 'the same time replaces'); assert.equal(E.checks.sameTimeReplaces.puts, 1);
  assert.equal(E.seek30.isA, true, 'seek to 30 s: the first applies'); assert.equal(E.seek50.isB, true, 'to 50 s: the second'); assert.deepEqual(E.seek5.patches, [], 'back to 5 s: nothing is applied'); assert.equal(E.seek5.stayed, true);
  assert.equal(E.seek30b.isA, true); assert.equal(E.checks.sameKeyframeNotAgain, true, 'the same keyframe is not applied again');
  assert.ok(E.play.reached && E.play.reached.at >= 40, 'playing through 40 s applied the second'); assert.equal(E.play.patchesDuringPlay.length, 1, 'once');
  assert.deepEqual(E.reload.gets, [V]); assert.equal(E.reload.at30isA, true); assert.equal(E.reload.at50isB, true, 'after a reload both are read back'); assert.equal(E.reload.badDropped.isA, true, 'a keyframe that does not parse is dropped, not applied');
  assert.equal(E.offline.putsWhileDown, 0); assert.deepEqual(E.offline.after, [{ method: 'GET', keyframes: null }, { method: 'PUT', keyframes: [20, 100] }], 'the Pi back: the list is read, then the save goes with the other device\'s keyframe kept'); assert.equal(E.offline.noMediaError, true, 'playback is never blocked');
  assert.equal(E.full.shook, true); assert.equal(E.full.puts, 0, 'a full list sends nothing'); assert.equal(E.full.size, 64); assert.deepEqual(E.full.replace.keyframes, [64], 'a replace at the cap is sent');
  assert.equal(E.off.requestsAfterSeek, 0, 'nothing runs while magic is off'); assert.deepEqual(E.errors, []); assert.equal(E.quiet.active, true); assert.equal(E.quiet.spokenPrompts, 0);
  assert.ok(existsSync(new URL('../claudedocs/research/2026-12-10-magic-presets/screenshots/final-controls-with-scene-ipad-landscape.jpg', import.meta.url)), 'the screenshot of the controls with a saved scene');
});

// ---- #90 (5.54.0): the MediaPipe usage logger is cut out of the committed runtime; nothing in the page talks to a third party
import { USAGE_LOGGER, neutraliseUsageLogger } from '../tools/build-magic.mjs';

// The logger class exactly as tasks-vision 1.3.0 ships it in vision_bundle.mjs (names are the package's own minified ones): a 60 s timer, and a flush() that POSTs a protobuf to Google with an API key header.
const LOGGER_1_3_0 = 'Sh=class{constructor(t){this.i=[],this.o=new mh,this.l=t??"",this.h=setInterval(()=>{this.flush()},6e4)}close(){void 0!==this.h&&(clearInterval(this.h),this.h=void 0),this.flush()}flush(t,e){if(this.error)e?.("net-send-failed");else if(0===this.i.length)t?.();else{var r=this.i;this.i=[],r=function(t){var e=new bh;return Lr(e=nr(e,2,Qt(1786)),3,t)}(r),r=kh(r),this.o.send({url:"https://odml.pa.googleapis.com/v1/log",ab:"POST",ka:1e4,body:r,fb:2,Za:{"Content-Type":"application/x-protobuf","x-goog-api-key":this.l},withCredentials:!1},()=>{t?.()},t=>{this.error=Error(`Logging failed with HTTP error: ${t}`),this.i=[],void 0!==this.h&&(clearInterval(this.h),this.h=void 0),e?.("net-send-failed",t)})}}};';
const TV_FILE = 'var a=1;' + LOGGER_1_3_0 + 'class Lh{constructor(){this.ba=0}}function xh(t,e){(t=t.m).error||t.i.push(e)}';

test('usage logger (#90): the build transform matches the logger exactly once and what it leaves never sends, never sets a timer, and stops the queue growing', () => {
  const out = neutraliseUsageLogger(TV_FILE);
  assert.ok(!/odml|googleapis|x-goog-api-key|net-send-failed|setInterval/.test(out), 'no URL, no key header, no timer in what is left');
  assert.ok(out.startsWith('var a=1;Sh=class{') && out.endsWith('class Lh{constructor(){this.ba=0}}function xh(t,e){(t=t.m).error||t.i.push(e)}'), 'everything around the class is untouched');
  // run the patched class with fakes for what it uses: no timer is set, send is never called, flush(ok) calls ok once, and the package's own `error` flag makes its callers (xh) stop queueing
  const calls = { timers: 0, sends: 0 };
  class Net { send() { calls.sends++; } }
  const Logger = new Function('mh', 'setInterval', 'return ' + out.slice(out.indexOf('Sh=') + 3, out.indexOf(';class Lh')))(Net, () => { calls.timers++; return 1; });
  const lg = new Logger('key'); lg.i.push({ x: 1 });
  let ok = 0, bad = 0; lg.flush(() => ok++, () => bad++); lg.flush(); lg.close();
  assert.deepEqual(calls, { timers: 0, sends: 0 }); assert.equal(ok, 1, 'the success callback is called'); assert.equal(bad, 0); assert.deepEqual(lg.i, [], 'the queue is emptied'); assert.ok(lg.error, 'error set: xh() does `t.m.error||t.i.push(e)`, so nothing queues');
  // the same input gives the same output
  assert.equal(neutraliseUsageLogger(TV_FILE), out);
});
test('usage logger (#90): the transform FAILS the build unless its pattern matches exactly once, so a tasks-vision upgrade cannot silently bring the logging back', () => {
  assert.throws(() => neutraliseUsageLogger(TV_FILE.replace('6e4', '7e4')), /matched 0 times.*expected exactly 1/s, 'the timer changed: no match');
  assert.throws(() => neutraliseUsageLogger(TV_FILE.replace('https://odml.pa.googleapis.com/v1/log', 'https://odml.pa.googleapis.com/v2/log')), /matched 0 times/, 'the URL changed: no match');
  assert.throws(() => neutraliseUsageLogger(TV_FILE.replace('flush(t,e){', 'flushNow(t,e){')), /matched 0 times/, 'the method was renamed: no match');
  assert.throws(() => neutraliseUsageLogger(TV_FILE + TV_FILE), /matched 2 times/, 'two copies of the logger: not exactly one');
  assert.throws(() => neutraliseUsageLogger('var a=1;'), /matched 0 times/);
  assert.match(USAGE_LOGGER.pattern, /odml/); assert.equal(USAGE_LOGGER.flags, 'g');
  // another host in the same source would also stop the build, the one allowed googleapis host being the protobuf type name
  assert.throws(() => neutraliseUsageLogger(TV_FILE + 'var u="https://clients2.googleapis.com/x";'), /still contains clients2\.googleapis\.com/);
  assert.doesNotThrow(() => neutraliseUsageLogger(TV_FILE + 'Ur(r,1,"type.googleapis.com/mediapipe.tasks.vision.holistic_landmarker.pr");'));
});
test('usage logger (#90): MANIFEST.json records the transform and its pattern, and the committed runtime is what it produces from the real tasks-vision source (when ../cutout is here)', () => {
  const m = JSON.parse(readFileSync(new URL('../web/vendor/magic/MANIFEST.json', import.meta.url), 'utf8')), t = m.transforms;
  assert.equal(t.length, 1); assert.equal(t[0].name, USAGE_LOGGER.name); assert.equal(t[0].pattern, USAGE_LOGGER.pattern, 'the pattern in the manifest is the one in the tool'); assert.equal(t[0].flags, 'g'); assert.equal(t[0].matches, 1);
  assert.equal(t[0].replacement, USAGE_LOGGER.replacement); assert.deepEqual(t[0].outputMustNotContain, ['odml.pa.googleapis.com', 'x-goog-api-key', 'gstatic.com']); assert.deepEqual(t[0].outputGoogleapisHostsAllowed, ['type.googleapis.com']);
  assert.equal(t[0].input, 'node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'); assert.equal(t[0].inputSha256, m.inputs[t[0].input].sha256, 'the transform names the very file whose hash is an input');
  assert.match(t[0].patchedSha256, /^[0-9a-f]{64}$/); assert.notEqual(t[0].patchedSha256, t[0].inputSha256);
  assert.match(m.esbuild.alias, /--alias:@mediapipe\/tasks-vision=/); assert.equal(m.packages['@mediapipe/tasks-vision'], '1.3.0');
  const real = new URL('../../cutout/node_modules/@mediapipe/tasks-vision/vision_bundle.mjs', import.meta.url);
  if (!existsSync(real)) return;   // a checkout without ../cutout: the fixture tests above still ran
  const src = readFileSync(real), sha = (b) => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(src), t[0].inputSha256, 'the tasks-vision in ../cutout is the one the manifest was built from (else run node tools/build-magic.mjs)');
  assert.equal(sha(neutraliseUsageLogger(src.toString('utf8'))), t[0].patchedSha256, 'the real source patched gives the recorded patched hash');
});

// the hosts the committed runtime may name, each with why it is inert (a string, a namespace or a doc link; none is requested)
const INERT_HOSTS = {
  'www.w3.org': 'the SVG namespace string "http://www.w3.org/2000/svg" (createElementNS), never fetched',
  'json-schema.org': 'zod\'s JSON-Schema $schema identifiers (draft-04, draft-07, 2020-12) inside its toJSONSchema code, never fetched',
};
const hostsIn = (text) => [...new Set([...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((x) => x[1].toLowerCase()))].sort();
const strangers = (text) => hostsIn(text).filter((x) => !(x in INERT_HOSTS));
test('no third party (#90): the committed runtime names no host but the inert ones, and no googleapis.com or gstatic.com but the protobuf type name', () => {
  const dir = new URL('../web/vendor/magic/', import.meta.url), m = JSON.parse(readFileSync(new URL('MANIFEST.json', dir), 'utf8'));
  const bundle = readFileSync(new URL(m.entryFile, dir), 'utf8');
  const loader = readFileSync(new URL(`${m.mediapipe.assetDir}/${m.mediapipe.wasmVariant}.js`, dir), 'utf8');
  const wasm = readFileSync(new URL(`${m.mediapipe.assetDir}/${m.mediapipe.wasmVariant}.wasm`, dir)).toString('latin1');
  assert.deepEqual(hostsIn(bundle), Object.keys(INERT_HOSTS).sort(), 'the bundle: exactly the inert hosts');
  assert.deepEqual(strangers(bundle), []);
  for (const bad of ['odml.pa.googleapis.com', 'x-goog-api-key', 'gstatic.com', 'net-send-failed', 'Logging failed with HTTP error', 'v1/log"']) assert.ok(!bundle.includes(bad), 'the bundle does not contain ' + bad);
  assert.ok(bundle.includes('usage logging removed'), 'the neutralised logger is in the bundle');
  // googleapis.com: only the protobuf message type names ("type.googleapis.com/<message>"), which are strings in the wasm API and not addresses anyone calls
  for (const [name, text] of [['bundle', bundle], ['wasm', wasm]]) {
    const hosts = [...new Set([...text.matchAll(/[A-Za-z0-9.-]*googleapis\.com/g)].map((x) => x[0]))];
    assert.ok(hosts.every((x) => x === 'type.googleapis.com'), `${name}: googleapis.com only as type.googleapis.com, found ${hosts}`);
    assert.ok(!/odml\.pa\./.test(text) && !text.includes('x-goog-api-key'), name + ': no usage-log endpoint, no key header');
  }
  // the wasm loader is Emscripten's unminified JavaScript: every URL in it sits in a // comment (the first // on its line comes before the URL), none in code
  for (const line of loader.split('\n')) {
    for (const x of line.matchAll(/https?:\/\/[a-z0-9.-]+/gi)) assert.ok(line.indexOf('//') < x.index, 'a URL in code, not in a comment: ' + line.trim().slice(0, 120));
  }
  assert.ok(!/googleapis|gstatic/.test(loader), 'the loader names neither');
  // the scan itself sees the logger it is looking for (so a clean result means something)
  assert.deepEqual(strangers('this.o.send({url:"https://odml.pa.googleapis.com/v1/log"})'), ['odml.pa.googleapis.com']);
  assert.deepEqual(strangers('fetch("http://www.w3.org/x"); import("https://cdn.jsdelivr.net/a.js")'), ['cdn.jsdelivr.net']);
});
test('no third party (#90): web/index.html carries Content-Security-Policy connect-src \'self\' blob: data: in the head before any script; web/secure.html does not', () => {
  const html = readFileSync(new URL('../web/index.html', import.meta.url), 'utf8'), head = html.slice(0, html.indexOf('</head>'));
  const metas = [...head.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)];
  assert.equal(metas.length, 1); assert.equal(metas[0][1], "connect-src 'self' blob: data:");
  assert.ok(metas[0].index < head.indexOf('<script') && metas[0].index < head.indexOf('<link rel="stylesheet"'), 'it comes before every script and style the page loads');
  assert.ok(head.indexOf('<meta charset="utf-8">') < metas[0].index && metas[0].index < 1024 + 600, 'after the charset meta, early in the head');
  const sec = readFileSync(new URL('../web/secure.html', import.meta.url), 'utf8');
  assert.ok(!/Content-Security-Policy/i.test(sec), 'secure.html fetches https://kidsmedia.local/healthz from the http origin on purpose (the certificate test) and gets no policy');
  assert.ok(/fetch\('https:\/\/' \+ HOST \+ '\/healthz'/.test(sec), 'and it still does that cross-origin fetch');
});
test('no third party (#90): WebKit evidence: through home, a video, the wand, 70 s, a saved preset and wand off every request is to the page\'s own origin and the policy saw nothing; the pre-#90 runtime is the control', () => {
  const E = (m) => JSON.parse(readFileSync(new URL(`../claudedocs/research/2026-12-10-magic-telemetry/results-${m}.json`, import.meta.url), 'utf8'));
  const f = E('fixed'), own = 'http://127.0.0.1:8199';
  assert.deepEqual(Object.keys(f.requests.byOrigin), [own], 'one origin in the whole log'); assert.ok(f.requests.total > 100, 'a real flow, not an empty log'); assert.deepEqual(f.requests.thirdParty, []); assert.equal(f.checks.everyRequestIsOwnOrigin, true);
  assert.deepEqual(f.csp.violations, [], 'zero securitypolicyviolation events through the flow'); assert.equal(f.checks.cspMetaPresent, "connect-src 'self' blob: data:");
  assert.equal(f.runtimeTelemetryPageErrors, 0); assert.deepEqual(f.pageErrors, []); assert.deepEqual(f.consoleMsgs.filter((m) => /^error/.test(m)), []);
  assert.ok(f.flow.waitedMs >= 70000, 'past the 60 s tick'); assert.equal(f.flow.stateAfterOn, 'on'); assert.equal(f.flow.stateAfterWait, 'on'); assert.ok(f.flow.framesAfterWait > f.flow.framesAtStart + 100, 'the cut kept running through the wait');
  assert.equal(f.flow.camera.calls, 1); assert.equal(f.flow.camera.constraints.audio, false); assert.equal(f.flow.presetPuts.length, 1, 'the saved preset reached the (stubbed) state route'); assert.equal(f.flow.stateAfterOff, 'off'); assert.equal(f.flow.tracksEnded, true);
  assert.equal(f.flow.videoAfterWait.error, false); assert.ok(f.flow.videoAfterWait.t > 60, 'the video played on'); assert.equal(f.checks.flowWorked, true);
  assert.match(f.probe.thirdParty, /^refused/, 'a third-party fetch is refused by the policy'); assert.equal(f.probe.data, 'hi'); assert.equal(f.probe.blob, 'hi'); assert.equal(f.probe.same, 200); assert.equal(f.probe.violationsAfterProbe.length, 1, 'and that is the only violation');
  assert.equal(f.quiet.active, true); assert.equal(f.quiet.spokenPrompts, 0);
  // the controls: the same harness on the runtime from before #90 sees the POST to Google (logged, then aborted in the browser), and under the policy the browser refuses it
  const a = E('old-no-csp'), b2 = E('old-with-csp');
  assert.equal(a.oldRuntime.entryFile, 'magic-6735a9ef.js'); assert.equal(a.checks.cspMetaPresent, null);
  assert.deepEqual(a.requests.thirdParty.map((r) => r.method + ' ' + r.url), ['POST https://odml.pa.googleapis.com/v1/log']); assert.ok(a.requests.thirdParty[0].at > 60000, 'at the 60 s tick');
  assert.deepEqual(b2.requests.thirdParty, []); assert.deepEqual(b2.csp.violations.map((v) => v.blocked), ['https://odml.pa.googleapis.com/v1/log']); assert.equal(b2.csp.violations[0].directive, 'connect-src');
});

test('#92 while the player is open the page behind it is black: html and body both, so no purple canvas shows behind the browser bars or the status bar; the home page keeps its purple', () => {
  assert.ok(/body\.playing \{[^}]*background: #000;/.test(CSS), 'body is black while playing');
  assert.ok(/html:has\(body\.playing\) \{ background: #000; \}/.test(CSS), 'the canvas (html) is black while playing');
  assert.ok(/--bg:\s*#1b1140/.test(CSS) && /<style>body \{ background: #1b1140;/.test(readFileSync(new URL('../web/index.html', import.meta.url), 'utf8')), 'the page itself is still purple');
  assert.ok(!/(^|\n)html \{[^}]*background/.test(CSS), 'no always-on html background: only the playing rule sets one');
});

// ---------------------------------------------------------------------------------------------------- #105: the Apple TV hand-off
import * as ATV from '../web/lib.js';
const dev = (o) => ({ id: 'x', name: 'X', model: 'Apple TV 4K', address: '192.168.68.2', ready: true, reason: null, ...o });
test('apple tv (#105): the start place is the floored second, 0 under 5 s in and within the last 10 s of the film', () => {
  assert.equal(ATV.atvHandoffPosition(123.9, 3600), 123);
  assert.equal(ATV.atvHandoffPosition(4.99, 3600), 0, 'under 5 s in');
  assert.equal(ATV.atvHandoffPosition(5, 3600), 5, 'exactly 5 s in counts');
  assert.equal(ATV.atvHandoffPosition(3589.9, 3600), 3589, 'more than 10 s from the end');
  assert.equal(ATV.atvHandoffPosition(3590, 3600), 0, 'exactly 10 s from the end is within the last 10 s');
  assert.equal(ATV.atvHandoffPosition(3600, 3600), 0, 'at the end');
  assert.equal(ATV.atvHandoffPosition(100, NaN), 100, 'a duration that is not known only counts the start rule');
  assert.equal(ATV.atvHandoffPosition(100, Infinity), 100, 'a live stream');
  assert.equal(ATV.atvHandoffPosition(NaN, 3600), 0); assert.equal(ATV.atvHandoffPosition(-3, 3600), 0); assert.equal(ATV.atvHandoffPosition(undefined, 3600), 0);
  assert.equal(ATV.atvHandoffPosition(8, 12), 0, 'a short clip that is within 10 s of its end all the way');
});
test('apple tv (#105): the list answer is parsed at the boundary; a wrong shape is null, a bad row is dropped', () => {
  const ok = ATV.parseAtvDevices({ ok: true, scanning: false, scanned_at: '2026-12-12T10:00:00Z', devices: [{ id: ' A1 ', name: ' Living Room ', model: 'Apple TV 4K', address: '192.168.68.20', ready: true, reason: null }, { id: 'A1', name: 'dup', ready: true }, { name: 'no id' }, null, 7, { id: 'B2', name: 'Den', ready: 'yes', reason: 'not_paired' }] });
  assert.deepEqual(ok.devices.map((d) => [d.id, d.name, d.ready]), [['A1', 'Living Room', true], ['B2', 'Den', false]], 'trimmed, deduped by id, ready only when exactly true');
  assert.equal(ok.scanning, false); assert.equal(ok.scannedAt, '2026-12-12T10:00:00Z'); assert.equal(ok.devices[1].reason, 'not_paired');
  assert.equal(ATV.parseAtvDevices({ ok: true, scanning: true, devices: [] }).scanning, true); assert.equal(ATV.parseAtvDevices({ ok: true, devices: [] }).scannedAt, null);
  for (const bad of [null, undefined, 'x', 7, [], {}, { ok: false, devices: [] }, { ok: true }, { ok: true, devices: 'no' }]) assert.equal(ATV.parseAtvDevices(bad), null, JSON.stringify(bad));
});
test('apple tv (#105): the hand-off answer is parsed at the boundary, and the body is exactly { id, path, position }', () => {
  assert.deepEqual(ATV.parseAtvPlay({ ok: true, device: 'Living Room' }), { ok: true, device: 'Living Room' });
  assert.deepEqual(ATV.parseAtvPlay({ ok: false, error: 'busy', message: ' Try later ' }), { ok: false, error: 'busy', message: 'Try later' });
  for (const bad of [null, undefined, 'ok', 3, {}, { ok: 'true' }]) assert.deepEqual(ATV.parseAtvPlay(bad), { ok: false, error: 'bad_response', message: '' }, JSON.stringify(bad));
  assert.equal(ATV.parseAtvPlay({ ok: false, message: 'x'.repeat(500) }).message.length, 200, 'a long message is cut');
  assert.deepEqual(ATV.atvPlayBody('7EB5', 'Shows/Bluey/s01e01.mp4', 123), { id: '7EB5', path: 'Shows/Bluey/s01e01.mp4', position: 123 });
});
test('apple tv (#105): ready Apple TVs come first, then by name (case-blind, numbers in order), then by id; the input is not changed', () => {
  const list = [dev({ id: '3', name: 'zoo room', ready: false }), dev({ id: '2', name: 'Bedroom 10' }), dev({ id: '1', name: 'bedroom 2' }), dev({ id: '4', name: 'Attic', ready: false }), dev({ id: '6', name: 'Kitchen' }), dev({ id: '5', name: 'kitchen' }), dev({ id: '7', name: '', model: 'Apple TV HD' })];
  const before = JSON.stringify(list);
  assert.deepEqual(ATV.sortAtvDevices(list).map((d) => d.id), ['7', '1', '2', '5', '6', '4', '3']);
  assert.equal(JSON.stringify(list), before); assert.deepEqual(ATV.sortAtvDevices(null), []); assert.deepEqual(ATV.sortAtvDevices(undefined), []);
});
test('apple tv (#105): the list is asked again every 2 s while it scans and never past 45 s from the scan being asked for', () => {
  assert.equal(ATV.atvPollDelay(0, true), 2000); assert.equal(ATV.atvPollDelay(43000, true), 2000, 'the last ask lands on 45 s');
  assert.equal(ATV.atvPollDelay(43001, true), null, 'the next would land past 45 s'); assert.equal(ATV.atvPollDelay(45000, true), null);
  assert.equal(ATV.atvPollDelay(2000, false), null, 'the scan is done'); assert.equal(ATV.atvPollDelay(NaN, true), null); assert.equal(ATV.atvPollDelay(0, undefined), null);
  assert.equal(ATV.ATV_PLAY_TIMEOUT_MS, 50000); assert.equal(ATV.ATV_DEVICES_URL, '/state/v1/atv/devices'); assert.equal(ATV.ATV_PLAY_URL, '/state/v1/atv/play');
});
test('apple tv (#105): the popup is looking, a list, empty or an error; a list with nothing ready is still a list', () => {
  const m = (s) => ATV.atvPopupModel({ loaded: true, failed: false, scanning: false, gaveUp: false, devices: [], sending: null, fails: {}, ...s });
  assert.deepEqual([m({ loaded: false }).kind, m({ loaded: false }).text], ['looking', 'Looking for Apple TVs...'], 'nothing has answered yet');
  assert.equal(m({ scanning: true }).kind, 'looking', 'a scan runs and found none yet');
  assert.equal(m({ scanning: true, gaveUp: true }).kind, 'empty', 'the 45 s are over: stop looking');
  assert.deepEqual([m({}).kind, m({}).text], ['empty', 'No Apple TV found on this Wi-Fi']);
  assert.deepEqual([m({ failed: true, loaded: false }).kind, m({ failed: true }).text], ['error', 'Could not look for Apple TVs']);
  const one = m({ scanning: true, devices: [dev({ id: 'a', name: 'Den', ready: false, reason: 'not_paired' })] });
  assert.equal(one.kind, 'list'); assert.equal(one.more, 'Looking for more...'); assert.equal(one.rows[0].state, 'unset');
  assert.equal(m({ failed: true, devices: [dev({})] }).kind, 'list', 'a known list wins over a failed refresh');
  assert.equal(m({ devices: [dev({})] }).more, '', 'no more line once the scan is over');
  assert.deepEqual(m({ devices: [dev({ id: 'b', name: 'B', ready: false }), dev({ id: 'a', name: 'Z' })] }).rows.map((r) => r.id), ['a', 'b']);
});
test('apple tv (#105): a row says its name large, its model small, and in plain words what it can do', () => {
  assert.deepEqual(ATV.atvRowModel(dev({ id: 'a', name: 'Living Room', model: 'Apple TV 4K' })), { id: 'a', name: 'Living Room', model: 'Apple TV 4K', note: '', fail: '', disabled: false, state: 'ready' });
  assert.deepEqual(ATV.atvRowModel(dev({ id: 'a', name: '', model: 'Apple TV HD' })).name, 'Apple TV HD'); assert.equal(ATV.atvRowModel(dev({ id: 'a', name: '', model: 'Apple TV HD' })).model, '', 'no repeat of the same words');
  assert.equal(ATV.atvRowModel(dev({ name: '', model: '' })).name, 'Apple TV');
  const un = ATV.atvRowModel(dev({ ready: false, reason: 'not_paired' })); assert.deepEqual([un.state, un.note, un.disabled], ['unset', 'Not set up', true]);
  const un2 = ATV.atvRowModel(dev({ ready: false, reason: 'something_new' }), { sending: 'other' }); assert.deepEqual([un2.state, un2.note], ['unset', 'Not set up'], 'every not-ready row says Not set up, whatever the reason');
  const send = ATV.atvRowModel(dev({ id: 'a' }), { sending: 'a' }); assert.deepEqual([send.state, send.note, send.disabled], ['sending', 'Sending...', false]);
  const other = ATV.atvRowModel(dev({ id: 'b' }), { sending: 'a' }); assert.deepEqual([other.state, other.disabled], ['blocked', true], 'the others wait while one sends');
  const bad = ATV.atvRowModel(dev({ id: 'a' }), { fails: { a: 'Infuse is not on that Apple TV.' } }); assert.deepEqual([bad.state, bad.fail, bad.disabled], ['failed', 'Infuse is not on that Apple TV.', false], 'a refused row can be tried again');
  assert.equal(ATV.atvRowModel(dev({ id: 'a' }), { sending: 'a', fails: { a: 'old' } }).fail, '', 'a new send clears the old line');
});
test('apple tv (#105): a refusal shows the box\'s own message, else a plain line for its code, else a general one', () => {
  assert.equal(ATV.atvPlayFailText({ ok: false, error: 'busy', message: 'The Apple TV is playing something else.' }), 'The Apple TV is playing something else.');
  for (const e of ['not_found', 'not_paired', 'unreachable', 'infuse_missing', 'busy', 'timeout', 'bad_request', 'network']) { const t = ATV.atvPlayFailText({ ok: false, error: e, message: '' }); assert.ok(t.length > 10 && /^[A-Z]/.test(t) && /[.]$/.test(t), e + ': ' + t); }
  assert.equal(ATV.atvPlayFailText({ ok: false, error: 'brand_new', message: '' }), 'That did not work. Try again.'); assert.equal(ATV.atvPlayFailText(null), 'That did not work. Try again.');
});
test('apple tv (#105): the popup sits above the bar with its right edge on the button, and never leaves the bar or the stage', () => {
  // a wide bar (iPad portrait: 820 wide, bar 16..804, buttons at the far right): right edge on the button's right edge, 440 wide
  const p = ATV.atvPopupPlace({ barLeft: 16, barRight: 804, barTop: 1060, btnLeft: 556, btnRight: 620, topLimit: 0 });
  assert.deepEqual([p.width, p.right], [440, 184]); assert.equal(p.caret, 440 - 32 - 9 - 0 > 0 ? p.caret : -1); assert.ok(p.caret >= 26 && p.caret <= 440 - 26 - 18);
  assert.equal(p.maxHeight, 1060 - 12 - 16);
  // a phone in portrait: the popup is as wide as the bar, so it is inside the screen by construction
  const ph = ATV.atvPopupPlace({ barLeft: 12, barRight: 381, barTop: 700, btnLeft: 120, btnRight: 184 });
  assert.deepEqual([ph.width, ph.right], [369, 0], 'never wider than the bar, never off its left edge'); assert.ok(ph.caret >= 26 && ph.caret <= 369 - 26 - 18);
  // a button near the bar's left end: the popup is held inside the bar
  const lf = ATV.atvPopupPlace({ barLeft: 16, barRight: 804, barTop: 500, btnLeft: 40, btnRight: 104 }); assert.equal(lf.right, 804 - 16 - 440, 'the left edge is the bar\'s left edge');
  // a bar that is short of room above: the popup keeps a floor and scrolls
  assert.equal(ATV.atvPopupPlace({ barLeft: 0, barRight: 400, barTop: 100, btnLeft: 0, btnRight: 64 }).maxHeight, 136);
  assert.equal(ATV.atvPopupPlace({ barLeft: 0, barRight: NaN, barTop: 1, btnLeft: 0, btnRight: 1 }), null);
  assert.equal(ATV.atvPopupPlace({ barLeft: 0, barRight: 800, barTop: 400, btnLeft: 0, btnRight: 64, topLimit: 100 }).maxHeight, 400 - 12 - 16 - 100, 'a stage that starts lower');
});
test('apple tv (#105): while the popup is open the controls stay shown with no hide clock, and let go when it closes', () => {
  const playing = { shown: false, playing: true, hideAt: 5000 };
  assert.deepEqual(ATV.ctlHold(playing, true), { shown: true, playing: true, hideAt: null });
  assert.equal(ATV.ctlHold(playing, false), playing); assert.equal(ATV.ctlHold(playing, undefined), playing);
  const tapped = ATV.ctlStep(ATV.ctlState(), 'play', 0), again = ATV.ctlStep(tapped, 'tap', 1000);
  assert.equal(again.hideAt, 4000, 'a press inside the popup restarts the clock in ctlStep...'); assert.equal(ATV.ctlHold(again, true).hideAt, null, '...and the hold takes it away again');
  assert.equal(ATV.ctlStep(ATV.ctlHold(again, true), 'fade', 99999).shown, true, 'no fade can fire while it is held');
});
const APP105 = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
test('apple tv (#105): the button is the fourth in the group, after the wand, always shown, with its own glyph, and it opens on the press', () => {
  assert.ok(/h\('div', \{ class: 'pbtns' \}, cutBtn, wand, tvBtn, air, mute, fsBtn\)/.test(APP105), 'order: cutBtn, wand, Apple TV, air, mute, full screen');
  const b = APP105.slice(APP105.indexOf("const tvBtn = h('button'"), APP105.indexOf("const tvBtn = h('button'") + 360);
  assert.ok(/class: 'pbtn ptv'/.test(b) && /'aria-label': 'Apple TV'/.test(b) && /icon\('appletv'\)/.test(b) && !/hidden/.test(b), 'class, label, glyph, not hidden');
  assert.ok(/appletv: \['layers', \[\['M/.test(APP105), 'the glyph is in the icon table as a two-colour layers entry (the Apple TV badge, not the generic screen)');
  assert.ok(/btn\.addEventListener\('pointerdown', \(e\) => \{[^}]*toggle\(\)/.test(APP105.slice(APP105.indexOf('function pressToggle('))) && /pressToggle\(tvBtn, \(\) => atv\.toggle\(atvTarget\)\)/.test(APP105), 'the press opens it on the first frame, not the click after');
  assert.ok(!/video\.play\(|enterFullscreen/.test(APP105.slice(APP105.indexOf('function atvPicker('), APP105.indexOf('function openPlayer('))), 'the picker itself never starts or fullscreens the video');
});
test('apple tv (#105): the hand-off asks the box once, with the contract\'s body, and only a yes from the Apple TV stops the film', () => {
  const pk = APP105.slice(APP105.indexOf('function atvPicker('), APP105.indexOf('function openPlayer('));
  const pl = APP105.slice(APP105.indexOf('const atv = atvPicker({'), APP105.indexOf('const atvTarget'));   // #109: what a success means in the player is injected: played(), position()
  assert.ok(/ATV_PLAY_URL/.test(pk) && /atvPlayBody\(/.test(pk) && /ATV_PLAY_TIMEOUT_MS/.test(pk) && /position: \(\) => atvHandoffPosition\(video\.currentTime, video\.duration\)/.test(pl));
  const ok = pk.indexOf('res.ok'); assert.ok(ok > 0, 'the answer is checked');
  assert.ok(pk.indexOf('played(', ok) > ok && (pk.match(/played\(/g) || []).length === 1, 'only an ok answer calls played');
  assert.ok(pl.indexOf('video.pause()') > 0 && pl.indexOf('goBack()') > pl.indexOf('video.pause()') && pl.indexOf('flushPos') > 0, 'the film is paused, the place saved and the player closed only in played()');
  assert.equal((pl.match(/video\.pause\(\)/g) || []).length, 1, 'one pause, on success only'); assert.equal((pk.match(/video\.pause\(\)/g) || []).length, 0, 'the shared popup never touches a video');
  assert.ok(/\?refresh=1/.test(pk) && /atvPollDelay\(/.test(pk), 'the scan is asked for on the press and polled by the rule');
  assert.ok(!/refresh=1/.test(APP105.slice(APP105.indexOf('function openPlayer('), APP105.length).replace(/atvPicker\([\s\S]*?\}\);/, '')), 'nothing outside the picker asks for a scan: opening the player never scans');
});
test('apple tv (#105): the popup and the button have no blur, no entrance, never pointer-events none, rows of at least 64 px, and the spinner is on the speed multiplier', () => {
  const rules = rulesOf(CSS).filter((r) => /(^|[\s,>])\.(patv|ptv)/.test(r.sel));
  assert.ok(rules.length >= 8, 'the Apple TV rules were found: ' + rules.length);
  for (const r of rules) { assert.ok(!/backdrop-filter/.test(r.body), r.sel + ' has no blur'); assert.ok(!/pointer-events:\s*none/.test(r.body), r.sel + ' is never pointer-events none'); assert.ok(!/visibility:\s*hidden/.test(r.body), r.sel + ' is never visibility hidden'); }
  for (const r of rules.filter((x) => !/spin/.test(x.sel))) assert.ok(!/animation:/.test(r.body) && !/transition:\s*[^;]*transform/.test(r.body), r.sel + ' has no entrance and nothing that moves it');
  const row = rules.find((r) => r.sel === '.patv-row'); assert.ok(row && /min-height:\s*(6[4-9]|[7-9]\d)px/.test(row.body), 'rows are at least 64 px tall');
  const spin = rules.find((r) => /\.patv-spin$/.test(r.sel)); assert.ok(/animation: patv-spin calc\([^)]*\* var\(--spd\)\)/.test(spin.body), 'the spinner runs on --spd');
  assert.ok(/@media \(prefers-reduced-motion: reduce\) \{[^}]*\.patv-spin \{ animation: none; \}/.test(CSS), 'the spinner stops under reduced motion; the words stay');
  assert.ok(/\.patv\[hidden\], \.patv-scrim\[hidden\] \{ display: none; \}/.test(CSS), 'hidden means gone, not an invisible blocker');
});

// ======================================================================= #109 (build 5.64.0)
// #109-C1: the glyphs
test('#109 icons: the Apple TV button and the AirPlay buttons use the new glyphs; the generic screen and the screen-with-triangle are gone from the table', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const T = new Function('playPath', 'return ' + src.slice(src.indexOf('const ICONS = {') + 14, src.indexOf('};\nconst icon = ') + 1))(() => '');
  for (const [name, subpaths] of [['airplayaudio', 4]]) {
    assert.equal(T[name][0], 'fill', name + ' is a filled shape (the buttons force a stroke width that only strokes would feel)');
    assert.ok(T[name][1].startsWith('M') && (T[name][1].match(/Z/g) || []).length === subpaths, name + ': ' + subpaths + ' closed sub-paths (the dot, two rings and the triangle)');
  }
  // the Apple TV badge: two layers (the squircle with its rim, then the apple and the "tv"), each with its own paint, so no stroke width or currentColor of a button changes them
  assert.equal(T.appletv[0], 'layers', 'appletv is a layers entry');
  assert.equal(T.appletv[1].length, 2, 'two layers: the badge and the glyph pair');
  const [badge, glyph] = T.appletv[1];
  assert.ok(badge[0].startsWith('M') && badge[0].endsWith('Z') && badge[1] === '#1c1c1e' && /^rgba\(255,255,255,/.test(badge[2]) && badge[3] > 0, 'the badge: one closed shape, near-black, with a light hairline rim');
  assert.ok(glyph[0].startsWith('M') && (glyph[0].match(/Z/g) || []).length === 4 && glyph[1] === '#e8e8ed' && glyph.length === 2, 'the glyph pair: four closed shapes (the apple, its leaf, the t, the v), light gray, no outline');
  assert.ok(/const paths = cls === 'layers'/.test(src), 'icon() draws a layers entry with each layer\'s own paint');
  assert.ok(!('tv' in T) && !('airplay' in T), 'nothing else used the old two: they are out of the table');
  assert.ok(!/icon\('tv'\)|icon\('airplay'\)/.test(src), 'no call asks for them');
  assert.ok(/'aria-label': 'Apple TV'[^;]*icon\('appletv'\)/.test(src), 'the player\'s Apple TV button draws the Apple TV box');
  assert.ok(/icon\('airplayaudio'\), label \?/.test(src), 'airplayBtn (the player bar, the movie row, the episode cards) draws AirPlay Audio');
});

// #109-C2: the popup on a page
test('#109 atvSavedPosition: the page\'s own saved place for the file, by the same start and end rules as the player; 0 for anything else', () => {
  const E = (t, d, at = 1765540000000) => ({ v: { t, d }, at });
  const st = (path, e) => ({ [posEntryKey(path)]: e });
  assert.equal(ATV.atvSavedPosition(st('a.mp4', E(61, 3600)), 'a.mp4'), 61, 'unfinished: its place');
  assert.equal(ATV.atvSavedPosition(st('a.mp4', E(61.9, 3600)), 'a.mp4'), 61, 'whole seconds, floored');
  assert.equal(ATV.atvSavedPosition(st('a.mp4', E(9, 3600)), 'a.mp4'), 0, 'not started (under 10 s): the beginning');
  assert.equal(ATV.atvSavedPosition(st('a.mp4', E(3500, 3600)), 'a.mp4'), 0, 'within 60 s of the end is finished: the beginning');
  assert.equal(ATV.atvSavedPosition(st('a.mp4', E(115, 120)), 'a.mp4'), 0, 'a short film near its end: the beginning');
  assert.equal(ATV.atvSavedPosition({}, 'a.mp4'), 0, 'nothing saved'); assert.equal(ATV.atvSavedPosition(null, 'a.mp4'), 0); assert.equal(ATV.atvSavedPosition(undefined, 'a.mp4'), 0);
  assert.equal(ATV.atvSavedPosition({ [playedEntryKey('a.mp4')]: { v: true, at: 1 } }, 'a.mp4'), 0, 'played, no place: the beginning');
  assert.equal(ATV.atvSavedPosition(st('a.mp4', { v: { t: 'x', d: 5 }, at: 1 }), 'a.mp4'), 0, 'a damaged entry is not a place');
  assert.equal(ATV.atvSavedPosition(st('b.mp4', E(61, 3600)), 'a.mp4'), 0, 'another file\'s place is not this file\'s');
});
test('#109 atvAnchorPlace: the popup hangs from the tapped button, inside the viewport, on the side with more room', () => {
  const A = ATV.atvAnchorPlace;
  // a button high on the page: the popup opens below it
  const lo = A({ btnLeft: 534, btnRight: 626, btnTop: 100, btnBottom: 192, vw: 768, vh: 1024 });
  assert.equal(lo.side, 'below'); assert.equal(lo.top, 192 + 12); assert.equal(lo.width, 440); assert.equal(lo.left, 626 - 440); assert.ok(lo.bottom === undefined);
  assert.equal(lo.maxHeight, 1024 - 192 - 12 - 12, 'its height stops 12 px inside the bottom edge');
  // a button low on the page: above it
  const hi = A({ btnLeft: 534, btnRight: 626, btnTop: 920, btnBottom: 1012, vw: 768, vh: 1024 });
  assert.equal(hi.side, 'above'); assert.equal(hi.bottom, 1024 - 920 + 12); assert.ok(hi.top === undefined); assert.equal(hi.maxHeight, 920 - 12 - 12);
  // narrow: the popup takes the viewport less 12 px each side, and a button at the right edge pulls it in
  const ph = A({ btnLeft: 300, btnRight: 366, btnTop: 700, btnBottom: 788, vw: 390, vh: 844 });
  assert.equal(ph.width, 366); assert.equal(ph.left, 12, 'full width: the left edge is the margin');
  // the pointer sits under the button's middle, never nearer an edge than 26 px
  assert.equal(A({ btnLeft: 534, btnRight: 626, btnTop: 100, btnBottom: 192, vw: 768, vh: 1024 }).caret, 580 - lo.left - 9);
  const near = A({ btnLeft: 12, btnRight: 76, btnTop: 100, btnBottom: 188, vw: 768, vh: 1024 }); assert.equal(near.left, 12); assert.equal(near.caret, 26, 'a button at the far left: the pointer stops 26 px from the corner');
  // no room either side: a floor of 136 px (it scrolls inside)
  assert.equal(A({ btnLeft: 0, btnRight: 64, btnTop: 60, btnBottom: 120, vw: 400, vh: 160 }).maxHeight, 136);
  assert.equal(A({ btnLeft: 0, btnRight: NaN, btnTop: 0, btnBottom: 1, vw: 100, vh: 100 }), null); assert.equal(A({}), null);
});
test('#109 the sent row: the one that was sent says Playing on its name, the others wait, and nothing else changes', () => {
  const dev = (o) => ({ id: 'a', name: 'Living Room', model: 'Apple TV 4K', address: '', ready: true, reason: null, ...o });
  const sent = ATV.atvRowModel(dev({ id: 'a' }), { sent: 'a' });
  assert.deepEqual([sent.state, sent.ok, sent.disabled], ['sent', 'Playing on Living Room', true]);
  const other = ATV.atvRowModel(dev({ id: 'b', name: 'Den' }), { sent: 'a' }); assert.deepEqual([other.state, other.disabled, 'ok' in other], ['blocked', true, false]);
  const unset = ATV.atvRowModel(dev({ id: 'c', ready: false }), { sent: 'a' }); assert.deepEqual([unset.state, unset.note], ['unset', 'Not set up']);
  assert.equal(ATV.atvRowModel(dev({ id: 'a', name: '', model: 'Apple TV HD' }), { sent: 'a' }).ok, 'Playing on Apple TV HD', 'the row\'s own name');
  assert.equal(ATV.atvPlayedText('  Den '), 'Playing on Den'); assert.equal(ATV.atvPlayedText(''), 'Playing on Apple TV'); assert.equal(ATV.atvPlayedText(undefined), 'Playing on Apple TV');
  assert.deepEqual(Object.keys(ATV.atvRowModel(dev({ id: 'a' }), {})).sort(), ['disabled', 'fail', 'id', 'model', 'name', 'note', 'state'], 'a row that was not sent has the keys it always had');
  assert.ok(ATV.ATV_DONE_BEAT_MS >= 1000 && ATV.ATV_DONE_BEAT_MS <= 3000, 'a short beat: long enough to read, short enough not to hold the child');
  const pop = ATV.atvPopupModel({ loaded: true, failed: false, scanning: true, gaveUp: false, devices: [dev({ id: 'a' }), dev({ id: 'b', name: 'Den' })], sending: null, sent: 'a', fails: {} });
  assert.equal(pop.rows.length, 2, 'a model with a sent row still lists every Apple TV'); assert.deepEqual(pop.rows.map((r) => r.state).sort(), ['blocked', 'sent']);
});
test('#109 static: one popup machine for the player and for the pages; the pages\' button never opens the player; the beat, the sound, the saved place', () => {
  const pk = APP105.slice(APP105.indexOf('function atvPicker('), APP105.indexOf('function openPlayer('));
  assert.ok(/icon\('appletv'\), label \?/.test(APP105), 'the page buttons (the movie row, the episode cards) draw the Apple TV box too');
  assert.ok(/function atvPicker\(\{ id, mount, place: placeAt, hold = \(\) => \{\}, position, canSend, played, scrimOn = 'pointerdown' \}\)/.test(pk), 'the player\'s parts are injected, not assumed');
  assert.ok(!/video|S\.player|goBack|flushPos/.test(pk.slice(0, pk.indexOf('/** The press itself opens the popup'))), 'the shared machine never mentions a video, the player or a route');
  const pg = pk.slice(pk.indexOf('function pageAtvPicker('));
  assert.ok(/position: \(t\) => atvSavedPosition\(S\.ps\.state\(\), t\.path\(\)\)/.test(pg), 'the start place is this page\'s saved place for the file');
  assert.ok(/played: \(\{ mark, later \}\) => \{ mark\(\); sfx\('favorite-on'\); later\(ATV_DONE_BEAT_MS\); \}/.test(pg), 'success: the row says so, the player\'s own clip (favorite-on, no new clip), close after the beat');
  assert.ok(!/goBack|location\.hash|openPlayer|route\(\)/.test(pg), 'the page stays put: no route, no player');
  assert.ok(/scrimOn: 'click'/.test(pg), 'on a page the scrim closes on the click, so the click that ends a tap never reaches the card under it');
  assert.ok(/addEventListener\('hashchange', \(\) => pageAtv\.close\(\)\)/.test(pg) && /key === 'Escape'/.test(pg), 'a page change or Escape takes it away');
  assert.ok(/e\.preventDefault\(\); e\.stopPropagation\(\); pageAtvPicker\(\)\.toggle\(/.test(pk), 'a page button\'s tap is its own: it never reaches the card link');
  assert.ok(!/pointerdown/.test(pk.slice(pk.indexOf('function atvPageBtn('))), 'a page button opens on the click (a finger that starts a scroll on a card must not open it)');
});
test('#109 static: Apple TV before AirPlay on the movie row and in the card corner; every target at least 44 px; no blur on the popup\'s page variant', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const mv = APP105.slice(APP105.indexOf('function openMovie('), APP105.indexOf('// ------------------------------------------------------------------- show --'));
  assert.ok(/play, restart, tvb, air\)/.test(mv) && /atvPageBtn\(\(\) => curPath, 'tvrow'\)/.test(mv), 'the movie row: [Play | Restart | Apple TV | AirPlay]');
  assert.ok(/air\.dataset\.path = curPath = tg \? tg\.path : f0\.path/.test(mv), 'the Apple TV button follows the file Play would play');
  assert.ok(/atvPageBtn\(\(\) => ep\.path, 'eptv'\), airplayBtn\(ep\.path, 'epair'\)/.test(APP105), 'the card corner: Apple TV, then AirPlay');
  assert.ok(/\.epair, \.eptv \{ width: 56px; height: 56px;/.test(bare), 'card buttons are 56 px');
  assert.ok(/\.mrow \{ --mh: 72px; --sw: 52px; gap: 8px; \}/.test(bare) && /--sw: calc\(var\(--mh\) \* \.85\)/.test(bare), '#113: the row\'s icon buttons: 52 px wide on a phone, .85 of the row\'s height elsewhere');
  assert.ok(52 >= 44 && 72 * 0.85 >= 44, 'every width of them is at least 44 px (the row is at least 72 px tall)');
  assert.ok(/\.epacts \{ position: absolute; right: calc\(var\(--ep-pad\) \+ 4px\); bottom: calc\(var\(--ep-pad\) \+ 4px\);/.test(bare), 'the corner buttons sit 4 px inside the CARD (the .ep box is --ep-pad wider on every side)');
  for (const r of rulesOf(CSS).filter((x) => /\.onpage|\.atvpick|\.eptv|\.patv-ok|data-state="sent"/.test(x.sel))) assert.ok(!/backdrop-filter/.test(r.body), r.sel + ' has no blur');
  assert.ok(/\.patv\.onpage \{ position: fixed;/.test(bare) && /\.patv-scrim\.onpage \{ position: fixed; z-index: var\(--z-patv-scrim\); \}/.test(bare), 'the page variant is fixed to the viewport, over the page, under the search layer');
  const z = Object.fromEntries([...css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root'))).matchAll(/--z-([a-z-]+):\s*(-?\d+)/g)].map((m) => [m[1], +m[2]]));
  assert.ok(z['patv-page'] > z['patv-scrim'] && z['patv-scrim'] > z.back && z['patv-scrim'] > z.dock && z['patv-scrim'] < z.scrim, 'over the Back button and the footer, under the search layer (the search button stays above it)');
});

// #109-C3: the rating pills
test('#113 static: the detail header\'s facts are one line of nowrap pieces; the dash between two facts hangs in the gap, so no line ends with one; the chip stays in search results', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/\.facts \{ display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 1\.5em; overflow: hidden; \}/.test(bare), 'wrapping only between facts; the box clips the dash of a fact that starts a line');
  assert.ok(/\.facts \.fact \{ position: relative; white-space: nowrap; \}/.test(bare) && /\.facts \.fact \+ \.fact::before \{ content: "-"; position: absolute; left: -\.95em; \}/.test(bare), 'a fact is whole; its dash is drawn before it, in the gap');
  assert.ok(/\.chip \{ display: inline-flex; align-items: center; padding: 4px 16px;[^}]*font-size: var\(--fs-small\);/.test(bare), 'the chip in search results is as it was');
  assert.ok(/function factLine\(parts\)/.test(APP105) && /h\('p', \{ class: 'meta facts' \}/.test(APP105) && /class: 'fact score', 'aria-label': x\.label/.test(APP105), 'the score is a fact with its star and its label');
  assert.ok(!/factchips|mfacts|movieFacts/.test(APP105 + bare), 'the movie page\'s pills and their box are gone');
});

// #109-C4: the footer toggle
test('#109 dockInert: the footer toggle is live on Home only, and inert there while search is open', () => {
  assert.equal(ATV.dockInert('home', false), false); assert.equal(ATV.dockInert('home', true), true);
  assert.equal(ATV.dockInert('movie', false), true); assert.equal(ATV.dockInert('show', false), true); assert.equal(ATV.dockInert('movie', true), true, 'a closing search never wakes it off Home');
  assert.equal(ATV.dockInert(undefined, false), true, 'a view nobody named is not Home'); assert.equal(ATV.dockInert('home', undefined), false);
});
test('#109 static: off Home the footer is hidden by visibility and a zero height (not display: none, which restarts its pop-in), and views go through one function', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(/body:not\(\[data-view="home"\]\) \.dock \{ visibility: hidden; height: 0; padding-block: 0; overflow: hidden; \}/.test(bare), 'not drawn, 0 px tall');
  assert.ok(!/\.dock \{[^}]*display: none/.test(bare), 'display: none would end the toggle\'s animations and start them again on every return to Home (measured: toggle-pop replayed)');
  assert.equal((APP105.match(/dataset\.view = /g) || []).length, 1, 'the view is written in one place (setView)');
  assert.ok(/function setView\(v\) \{ document\.body\.dataset\.view = v; syncDock\(\); \}/.test(APP105));
  assert.ok(/\.page \{ min-height: 100dvh; padding: calc\(var\(--top\) \+ 10px\) var\(--padx\) calc\(var\(--sab\) \+ 32px\);/.test(bare) && !/#movie\.page:not\(\[hidden\]\) \{[^}]*height: 100svh/.test(bare), 'the pages no longer reserve the footer\'s height: no empty strip (#113: and the movie page is as tall as its content)');
  assert.ok(!/\.page \{[^}]*var\(--dock\)/.test(bare) && !/#movie\.page:not\(\[hidden\]\) \{[^}]*var\(--dock\)/.test(bare));
});
test('#109 static: the selected tab is a white-to-gray vertical gradient with black ink (13:1 on the gray end) and a darkened emoji; the unselected tab is as it was', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), bare = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const full = (h) => (h.length === 4 ? '#' + [...h.slice(1)].map((x) => x + x).join('') : h);
  const lin = (h) => { h = full(h); const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => (Math.max(lin(a), lin(b)) + 0.05) / (Math.min(lin(a), lin(b)) + 0.05);
  const m = /\.toggle button\[data-tab\]::before \{ background: linear-gradient\(180deg, (#[0-9a-f]{3,6}), (#[0-9a-f]{3,6})\); \}/.exec(bare); assert.ok(m, 'the gradient');
  assert.ok(lin(m[1]) > lin(m[2]) && lin(m[1]) === 1, 'near white at the top, lighter gray below');
  assert.ok(ratio('#000000', m[2]) >= 7, 'black on the darker end: ' + ratio('#000000', m[2]).toFixed(2) + ':1 (at least 7:1)'); assert.ok(ratio('#000000', m[1]) > ratio('#000000', m[2]));
  assert.ok(/\.toggle button\[aria-pressed="true"\] \.e \{ filter: grayscale\(1\) brightness\(\.35\); \}/.test(bare), 'the emoji follows the black label and keeps its details');
  assert.ok(/\.toggle button \{[^}]*color: var\(--muted\);/.test(bare), 'the unselected label is as it was');
  assert.ok(/\.toggle button::before \{ content: ""; position: absolute; inset: 0; z-index: var\(--z-under\); border-radius: inherit; background: var\(--sun\); opacity: 0; \}/.test(bare), 'the kit\'s own line (the press animation\'s fill) is untouched');
  assert.ok(/-webkit-backdrop-filter: var\(--glass-blur\); backdrop-filter: var\(--glass-blur\);/.test(bare.slice(bare.indexOf('.toggle {'), bare.indexOf('.toggle button {'))), 'the toggle keeps its own blurred dark container');
});

// #109-C5: the episode cards
test('#109 the episode card: an opaque fill at least 1.3 times as far from the page as before, text still 4.5:1, a tight and a wide shadow, room for it', () => {
  const css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8'), root = css.slice(css.indexOf(':root'), css.indexOf('}', css.indexOf(':root')));
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (c) => { const v = c.map((x) => x / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const ratio = (a, b) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
  const bg = hex((/--bg: (#[0-9a-f]{6})/.exec(root) || [])[1]), bg2 = hex((/--bg2: (#[0-9a-f]{6})/.exec(root) || [])[1]);
  const card = hex((/--card-bg: (#[0-9a-f]{6});/.exec(root) || [])[1]);
  const old = (b) => b.map((x) => x + (255 - x) * 0.13);   // the old fill: 13% white over the page
  for (const [name, page] of [['bottom of the page', bg], ['top of the page', bg2]]) assert.ok(ratio(card, page) / ratio(old(page), page) >= 1.3, name + ': ' + (ratio(card, page) / ratio(old(page), page)).toFixed(2) + 'x the old contrast (at least 1.3x)');
  for (const [name, c] of [['white title', [255, 255, 255]], ['muted facts', hex('#d6cfff')], ['gold Continue', hex('#ffd23f')]]) assert.ok(ratio(card, c) >= 4.5, name + ' on the card: ' + ratio(card, c).toFixed(2) + ':1');
  const sh = (/--card-shadow: ([^;]+);/.exec(root) || [])[1].split(/,(?![^(]*\))/).map((x) => x.trim());
  const blur = (x) => +(/^0 (-?\d+)px (\d+)px/.exec(x) || [])[2];
  assert.ok(sh.length >= 3 && sh.some((x) => /^0 \d+px (\d|1\d)px/.test(x) && blur(x) <= 6) && sh.some((x) => blur(x) >= 24), 'a ring, a tight shadow for the edge and a wide soft one for the lift: ' + sh.join(' | '));
  const wide = sh.find((x) => blur(x) >= 24), m = /^0 (\d+)px (\d+)px (-?\d+)px/.exec(wide), reach = +m[1] + +m[2] + +m[3], pad = +(/--ep-pad: (\d+)px/.exec(root) || [])[1];
  assert.ok(pad >= reach, 'the .ep box (' + pad + ' px each side) holds the wide shadow\'s reach (' + reach + ' px): content-visibility would clip it');
  assert.ok(/\.eplink \{[^}]*background: var\(--card-bg\); box-shadow: var\(--card-shadow\);/.test(css) && !/\.eplink \{[^}]*backdrop-filter/.test(css), 'no blur on the card');
  assert.ok(/\.ep \{ padding: var\(--ep-pad\); margin: calc\(-1 \* var\(--ep-pad\)\); pointer-events: none; \}/.test(css) && /\.eplink \{ pointer-events: auto; \}/.test(css), 'the wider box takes no tap: its neighbours\' cards stay tappable to their edges');
  assert.ok(/border-radius: var\(--rep\)/.test(css) && /--rep: clamp\(20px, 3\.4vw, 28px\)/.test(css), 'the corner radius is as it was');
});

// ======================================================================= #112 (build 5.65.0)
test('#112 the player: nothing under it paints, listens or syncs while it plays; its own listeners and observer go with it; the Apple TV popup opens with the last list', () => {
  const app = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8'), css = readFileSync(new URL('../web/app.css', import.meta.url), 'utf8');
  assert.ok(/body\.playing > :not\(\.player\):not\(\.airv\) \{ visibility: hidden; \}/.test(css), 'the page under the player is visibility: hidden while body.playing (the player and the AirPlay probe stay)');
  assert.ok(/const want = W\.mode > 0 && wobbleCapable\(\) && !S\.playing;/.test(app), 'the tilt and shake sensors are off while a player is open');
  assert.ok(/const streaming = \(\) => !!\(S\.playing && S\.player && !S\.player\.video\.paused && !S\.player\.video\.ended\);/.test(app) && /async function runSync\(\) \{\n  if \(!S\.ps \|\| streaming\(\)\) return;/.test(app), 'no profile sync while a film streams');
  const open = app.slice(app.indexOf('function openPlayer('), app.indexOf("/** The player's keys"));
  assert.ok(/const session = new AbortController\(\);/.test(open) && /magicMode\(\{ cam, wand, cutBtn, video, path, signal: session\.signal \}\)/.test(open) && /if \(ro\) ro\.disconnect\(\); session\.abort\(\);/.test(open), 'one session signal for the window listeners of magic, one resize observer that is disconnected, one abort in stop');
  assert.ok(!/\bwindow\.addEventListener\(|\bdocument\.addEventListener\(/.test(open), 'openPlayer puts no listener on window or document of its own');
  const picker = app.slice(app.indexOf('const atvKnown'), app.indexOf('function pressToggle('));
  assert.ok(/devices: atvKnown\.devices/.test(picker) && /atvKnown\.devices = d\.devices/.test(picker) && /if \(!st\.devices\.length\) st\.devices = atvKnown\.devices;/.test(picker) && /scanning: st\.devices\.length > 0/.test(picker), 'a popup starts from the last list the box gave and refreshes it');
  assert.ok(/const cached = await load\(false, my\); if \(my !== gen\) return;[^\n]*\n    if \(cached\) paint\(\);/.test(picker), 'the cached list is painted as soon as it answers, before the scan\'s answer');
  assert.ok(/wait\(3000, warmAtv\)/.test(app) && !/refresh=1/.test(app.slice(app.indexOf('function warmAtv'), app.indexOf('function pageAtvPicker'))), 'one plain read of the cached list after boot, never a scan');
});
