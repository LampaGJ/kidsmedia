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
