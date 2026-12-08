// @pocTriage: browser-side UI helpers (URL encoding, search folding, localStorage recents); not a data pipeline step.
// Pure helpers: no DOM state beyond the element builder.

/** Tiny element builder: h('div', {class:'x', onclick}, child, 'text'). */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}

/** Percent-encode one path segment, including the characters encodeURIComponent leaves (!'()*). */
const seg = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** 'Movies/Up/Up (1080p HD).mp4' -> '/media/Movies/Up/Up%20%281080p%20HD%29.mp4' (path only). */
export const mediaPath = (path) => '/media/' + path.split('/').map(seg).join('/');

/** Lower-case, accent-free text for matching. */
export const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Sort key that ignores leading articles. */
export const sortKey = (t) => fold(t).replace(/^(the|a|an)\s+/, '');

export function runtime(min) {
  if (!min) return '';
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
}

/** Stable hue 0-359 for a title (fallback tile colour). */
export function hue(title) {
  let n = 0;
  for (const c of title) n = (n * 31 + c.codePointAt(0)) >>> 0;
  return n % 360;
}

export function epLabel(ep) {
  if (ep.episode == null) return '';
  return ep.episodeEnd ? ep.episode + '-' + ep.episodeEnd : String(ep.episode);
}

// ------------------------------------------------------------------ v1 store --
// One store per browser profile (there are no accounts). Keys are namespaced and versioned. When
// storage is unavailable (private mode, blocked) everything still works for the session, in memory.
export const KEYS = {
  favorites: 'km.v1.favorites',   // ["movie:m-up", "show:s-bluey"]
  played: 'km.v1.played',         // { "<file path>": <ms timestamp> }
  recent: 'km.v1.recent',         // [{ kind, id, ts }] newest first, one per title
  lastPick: 'km.v1.lastpick',     // { "<show id>": "<file path>" } last random pick, to avoid a repeat
  prefs: 'km.v1.prefs',           // { scope, ... }
  sort: 'km.v1.sort',             // { all|movies|shows|show: { key, dir } }
};
export const RECENT_MAX = 20;

/** getStorage may throw or return null: both mean "unavailable". */
export function makeStore(getStorage = () => localStorage) {
  const mem = new Map();
  const st = () => { try { return getStorage() || null; } catch { return null; } };
  return {
    get(key, dflt) {
      try {
        const raw = st() ? st().getItem(key) : mem.get(key);
        return raw == null ? dflt : JSON.parse(raw);
      } catch { return mem.has(key) ? JSON.parse(mem.get(key)) : dflt; }
    },
    set(key, val) {
      const raw = JSON.stringify(val);
      mem.set(key, raw);                       // always keep a session copy
      try { if (st()) st().setItem(key, raw); } catch { /* quota or blocked: memory copy stays */ }
    },
  };
}

export const favKey = (kind, id) => kind + ':' + id;

/** Returns a new list with key added (if absent) or removed. */
export function toggleFavorite(list, key) {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

/** Newest first, one entry per title, capped. */
export function pushRecent(list, entry, max = RECENT_MAX) {
  return [entry, ...list.filter((r) => !(r.kind === entry.kind && r.id === entry.id))].slice(0, max);
}

export const allEpisodes = (show) => show.seasons.flatMap((s) => s.episodes);

/** {done, total, ratio} for a show; played is { path: ts }. */
export function progressOf(show, played) {
  const eps = allEpisodes(show);
  const done = eps.filter((e) => played[e.path]).length;
  return { done, total: eps.length, ratio: eps.length ? done / eps.length : 0 };
}

/** Width of the drawn fill: exact, except that any progress shows at least MIN so a single episode is visible. */
export const BAR_MIN = 0.06;
export const barRatio = ({ done, ratio }) => (done > 0 ? Math.min(1, Math.max(ratio, BAR_MIN)) : 0);

/** Uniform random episode of a show; never lastPath unless it is the only one. rand() in [0,1). */
export function pickRandomEpisode(show, lastPath, rand = Math.random) {
  const all = allEpisodes(show);
  const pool = all.length > 1 ? all.filter((e) => e.path !== lastPath) : all;
  if (!pool.length) return null;
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/** First episode (in show order) not yet played, as {season, ep} indexes; the first episode when all are played. */
export function nextUnwatched(show, played) {
  for (let si = 0; si < show.seasons.length; si++) {
    const eps = show.seasons[si].episodes;
    for (let ei = 0; ei < eps.length; ei++) if (!played[eps[ei].path]) return { season: si, ep: ei };
  }
  return { season: 0, ep: 0 };
}

/** 'S01E02', 'S02E05-E06', 'E7' (no season), or '' */
export function epCode(season, ep) {
  if (ep.episode == null) return '';
  const e = 'E' + String(ep.episode).padStart(2, '0') + (ep.episodeEnd ? '-E' + String(ep.episodeEnd).padStart(2, '0') : '');
  return season != null ? 'S' + String(season).padStart(2, '0') + e : e;
}

/** '22 min - 1991 - TV-G'; unknown parts are left out with no dangling separator. */
export const metaLine = (parts) => parts.filter((p) => p !== null && p !== undefined && p !== '' && p !== 0).join(' - ');

// ------------------------------------------------------------- sort + filter --
// Sort keys: 'order' (season, then episode: 1-2-3), 'title' (A-Z), 'year', 'score'.
// Default direction per key: order and title ascending, year and score descending (newest / best first).
export const SORT_KEYS = ['order', 'title', 'year', 'score'];
export const DEFAULT_DIR = { order: 'asc', title: 'asc', year: 'desc', score: 'desc' };
export const defaultSort = (key) => ({ key, dir: DEFAULT_DIR[key] || 'asc' });

/** Tap on a sort pill: a different key starts at its default direction; the same key flips direction. */
export function nextSort(cur, key) {
  if (!cur || cur.key !== key) return defaultSort(key);
  return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' };
}

const missing = (v) => v === null || v === undefined || v === '' || (typeof v === 'number' && Number.isNaN(v));
function cmpVal(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
/** Compare tuples element by element; a missing element sorts after a present one. */
function cmpTuple(a, b) {
  for (let i = 0; i < a.length; i++) {
    const ma = missing(a[i]), mb = missing(b[i]);
    if (ma && mb) continue;
    if (ma) return 1;
    if (mb) return -1;
    const c = cmpVal(a[i], b[i]);
    if (c) return c;
  }
  return 0;
}

/**
 * Stable sort of rows. get = { order(r) -> [season, episode], title(r) -> string, year(r), score(r), tie(r) -> tuple }.
 * Rows whose value for the chosen key is missing (null, undefined, '') always come last, in either direction.
 * Ties are broken by get.tie (season then episode for episodes, title for titles), then by the original position.
 * Returns a new array.
 */
export function sortRows(rows, { key, dir }, get) {
  const sign = dir === 'desc' ? -1 : 1;
  const dec = rows.map((r, i) => ({ r, i, v: key === 'order' ? get.order(r) : get[key](r), t: get.tie(r) }));
  dec.sort((x, y) => {
    let c = 0;
    if (key === 'order') c = sign * cmpTuple(x.v, y.v);
    else {
      const mx = missing(x.v), my = missing(y.v);
      if (mx !== my) return mx ? 1 : -1;               // missing last, whatever the direction
      if (!mx) c = sign * cmpVal(x.v, y.v);
    }
    return c || cmpTuple(x.t, y.t) || x.i - y.i;
  });
  return dec.map((d) => d.r);
}

/** Episode rows of a show: one flat list. */
export function episodeRows(show) {
  return show.seasons.flatMap((s, si) => s.episodes.map((ep) => ({ ep, season: s.number, seasonIdx: si })));
}

/** Season filter semantics: an empty set (nothing active) keeps every row; otherwise only rows of an active season. */
export function filterSeasons(rows, active) {
  return active && active.size ? rows.filter((r) => active.has(r.seasonIdx)) : rows;
}

/** Toggle a season index in/out of the active set; returns a new Set. */
export function toggleSeason(active, idx) {
  const n = new Set(active);
  if (n.has(idx)) n.delete(idx); else n.add(idx);
  return n;
}

export const foldTitle = (t) => sortKey(String(t || ''));
export const episodeGet = {
  order: (r) => [r.season, r.ep.episode],
  title: (r) => foldTitle(r.ep.title),
  year: (r) => r.ep.year,
  score: (r) => r.ep.score,
  tie: (r) => [r.season, r.ep.episode, foldTitle(r.ep.title)],
};
export const titleGet = {                                  // movies and shows on the home grid
  order: (r) => [foldTitle(r.title)],
  title: (r) => foldTitle(r.title),
  year: (r) => r.year,
  score: (r) => r.score,
  tie: (r) => [foldTitle(r.title)],
};

/** Filter first, then sort. */
export const showEpisodes = (show, active, sort) => sortRows(filterSeasons(episodeRows(show), active), sort, episodeGet);

/** '★ 8.4' (one decimal), or '' when unknown. */
export const scoreText = (s) => (typeof s === 'number' && s >= 0 && s <= 10 ? '★ ' + s.toFixed(1) : '');
/** '🍅 92%', or '' when unknown. */
export const rtText = (p) => (typeof p === 'number' && p >= 0 && p <= 100 ? '🍅 ' + Math.round(p) + '%' : '');

// ------------------------------------------------------------ footer tabs --
/**
 * Footer tab state. scope is 'all' (Home: neither tab selected), 'shows' or 'movies'.
 * On Home, tapping the selected tab again deselects it (back to Home). On a detail page the tap always leaves the
 * page for that tab's grid, even when that tab was the selected one before.
 */
export function nextScope(scope, tab, onDetail = false) {
  if (tab !== 'shows' && tab !== 'movies') return 'all';
  return !onDetail && scope === tab ? 'all' : tab;
}
/** Which footer tab shows as pressed: Home pressed none; a detail page presses the tab of its own kind. */
export function pressedTab(view, scope) {
  return view === 'movie' ? 'movies' : view === 'show' ? 'shows' : scope === 'shows' || scope === 'movies' ? scope : null;
}

// ------------------------------------------------------------ search results --
/** Titles whose folded name contains the folded query (case, accents and "The" ignored), at most `limit`. */
export function searchHits(items, text, limit = 12) {
  const t = fold(String(text || '').trim());
  return t ? items.filter((r) => fold(r.title).includes(t)).slice(0, limit) : [];
}
/** Second line of a result row: type and year ("TV - 1989", "Movie", "Movie - 2019"). */
export function hitMeta(rec) {
  return [rec.seasons ? 'TV' : 'Movie', rec.year || null].filter(Boolean).join(' - ');
}

// ------------------------------------------------------------ sort control + art urls --
/** Sort keys each screen offers, with the label the control shows. */
export const GRID_SORTS = [['title', 'A-Z'], ['year', 'Year'], ['score', 'Score']];
export const SHOW_SORTS = [['order', 'Season/Episode'], ['title', 'A-Z'], ['year', 'Year'], ['score', 'Score']];

/**
 * Read a stored sort for one view. km.v1.sort is { <view>: { key, dir } }. Anything that is not that shape, a key
 * this screen does not offer, or a bad direction falls back to the default for the screen, never an error.
 */
export function readSort(stored, view, allowed, dflt) {
  const raw = stored && typeof stored === 'object' ? stored[view] : null;
  if (!raw || typeof raw !== 'object' || !allowed.includes(raw.key)) return dflt;
  return { key: raw.key, dir: raw.dir === 'asc' || raw.dir === 'desc' ? raw.dir : DEFAULT_DIR[raw.key] };
}
/** Picking a key in the menu: the same key keeps its direction, another key starts at its default. */
export const chooseSort = (cur, key) => (cur && cur.key === key ? cur : defaultSort(key));
/** The arrow segment: flip ascending and descending, keep the key. */
export const flipSort = (cur) => ({ key: cur.key, dir: cur.dir === 'asc' ? 'desc' : 'asc' });

/**
 * Art url. library.json from build-site.py already carries ?v=<sha256 of the file>; an older library has none, so the
 * library's own version is appended then. Never two queries.
 */
export const artUrl = (p, fallbackV) => '/data/' + (p.includes('?') ? p : p + '?v=' + fallbackV);

// ------------------------------------------------------------ in-browser player --
/** The play route for a media file: '#/play/<encoded path>' (the whole path is one encoded segment). */
export const playHash = (path) => '#/play/' + encodeURIComponent(path);
/**
 * Split a play hash: '#/play/<path>[?<query>]'. The path is percent-encoded with its slashes kept ('Movies/Up/Up%20x.mp4')
 * or entirely encoded ('Movies%2FUp%2F...'); both decode to the same file path. A '?' inside a path MUST be written %3F,
 * so the first '?' is always the start of the query. Returns { path, query } or null.
 */
export function splitPlayHash(hash) {
  const m = /^#\/play\/([^?]+)(?:\?(.*))?$/.exec(hash || '');
  if (!m) return null;
  let path;
  try { path = decodeURIComponent(m[1]); } catch { return null; }
  if (!path || path.split('/').some((seg) => seg === '..')) return null;
  return { path, query: m[2] || '' };
}
/** '#/play/<path>[?...]' -> the path, or null when the hash is not a play route. */
export const parsePlayHash = (hash) => (splitPlayHash(hash) || {}).path ?? null;

/**
 * A callback target the page may follow: an absolute URL whose scheme is shortcuts: or whose origin is this page's
 * origin. Everything else (javascript:, data:, other sites, relative urls, junk) is ignored. Returns the target as
 * given (trimmed) or null.
 */
export function safeCallback(target, origin) {
  if (typeof target !== 'string') return null;
  const t = target.trim();
  if (!t || t.length > 4000) return null;
  let u;
  try { u = new URL(t); } catch { return null; }
  if (u.protocol === 'shortcuts:') return t;
  if ((u.protocol === 'http:' || u.protocol === 'https:') && origin && u.origin === origin) return t;
  return null;
}
/** t: a non-negative finite number of seconds from text, else null. */
export function parseOffset(text) {
  if (text === null || text === undefined || String(text).trim() === '') return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 && n < 1e6 ? n : null;
}
/**
 * Everything a play link can carry (the x-callback-url style contract used by the Shortcut):
 *   x-success, x-cancel, x-error  URL-encoded urls (only shortcuts: or same-origin are kept)
 *   t                             start offset in seconds
 *   autoplay                      '0' turns autoplay off (default on)
 *   title                         display title for a file that is not in the catalogue
 * Returns { path, xSuccess, xCancel, xError, t, autoplay, title } or null when the hash is not a play link.
 */
export function parsePlayLink(hash, origin) {
  const sp = splitPlayHash(hash);
  if (!sp) return null;
  const q = new URLSearchParams(sp.query);
  const title = (q.get('title') || '').trim().slice(0, 120);
  return {
    path: sp.path,
    xSuccess: safeCallback(q.get('x-success'), origin),
    xCancel: safeCallback(q.get('x-cancel'), origin),
    xError: safeCallback(q.get('x-error'), origin),
    t: parseOffset(q.get('t')),
    autoplay: q.get('autoplay') !== '0',
    title: title || null,
  };
}
/** target + errorMessage=<text> (before any #fragment). */
export function withErrorMessage(target, message) {
  const [base, ...frag] = target.split('#');
  return base + (base.includes('?') ? '&' : '?') + 'errorMessage=' + encodeURIComponent(message) + (frag.length ? '#' + frag.join('#') : '');
}
/** Short text for a MediaError code. */
export const mediaErrorText = (code) => ({ 1: 'Playback was stopped', 2: 'Network error', 3: 'The video could not be decoded', 4: 'This video format is not supported' }[code] || "This video won't play");
/** A file that is not in the catalogue: title from the link, else the file name without its extension. */
export const fileEntry = (path, title) => ({ kind: 'file', rec: null, title: title || path.split('/').pop().replace(/\.[^.]+$/, ''), code: '', poster: null });

/** The picture for an episode: its own still when it has one, else the show's poster. */
export const stillOf = (show, ep) => ep.still || show.posterHi || show.poster || null;

/**
 * path -> what the player needs (kind, owning record, title, episode code, poster). Movies with several files get the
 * file name as the code so the player says which one is playing.
 */
export function buildMediaIndex(movies, shows) {
  const m = new Map();
  for (const rec of movies) for (const [i, f] of rec.files.entries()) {
    m.set(f.path, { kind: 'movie', rec, title: rec.title, code: rec.files.length > 1 ? f.path.split('/').pop().replace(/\.[^.]+$/, '') : '',
      poster: rec.posterHi || rec.poster || null, durationMin: f.durationMin, n: i });
  }
  for (const rec of shows) for (const se of rec.seasons) for (const ep of se.episodes) {
    m.set(ep.path, { kind: 'show', rec, ep, title: ep.title, code: epCode(se.number, ep), poster: stillOf(rec, ep), durationMin: ep.durationMin });
  }
  return m;
}
