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

// ------------------------------------------------------------------ v1 store --
// One store per browser profile (there are no accounts). Keys are namespaced and versioned. When
// storage is unavailable (private mode, blocked) everything still works for the session, in memory.
export const KEYS = {
  favorites: 'km.v1.favorites',   // ["movie:m-up", "show:s-bluey"]
  played: 'km.v1.played',         // { "<file path>": <ms timestamp> }
  recent: 'km.v1.recent',         // [{ kind, id, ts }] newest first, one per title
  prefs: 'km.v1.prefs',           // { scope, ... }
  sort: 'km.v1.sort',             // { all|movies|shows|show: { key, dir } }
};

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

export const allEpisodes = (show) => show.seasons.flatMap((s) => s.episodes);

/** The episodes Random may pick from on a show page (#67): exactly the rows the page lists with `active` (a Set of season indexes) switched on, none on = the whole show. The sort never changes it. */
export const randomPool = (show, active) => filterSeasons(episodeRows(show), active).map((r) => r.ep);
/** What the show page's Random button says it does: 'Random, Season 1' / 'Random, Season 1 and Season 2' / 'Random, any season'; nothing to pick when the pool is empty. */
export function randomLabel(show, active) {
  if (!randomPool(show, active).length) return 'Random, nothing to pick';
  const names = active && active.size ? show.seasons.filter((_, i) => active.has(i)).map((s) => s.name) : [];
  return names.length ? 'Random, ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]) : 'Random, any season';
}
/** Uniform random episode of a show; never lastPath unless it is the only one. rand() in [0,1). With `active` (a Set of season indexes) only the pool of those seasons (#67). */
export function pickRandomEpisode(show, lastPath, rand = Math.random, active = null) {
  const all = active && active.size ? randomPool(show, active) : allEpisodes(show);
  const pool = all.length > 1 ? all.filter((e) => e.path !== lastPath) : all;
  if (!pool.length) return null;
  return pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
}

/** 'S01E02', 'S02E05-E06', 'E7' (no season), or '' */
export function epCode(season, ep) {
  if (ep.episode == null) return '';
  const e = 'E' + String(ep.episode).padStart(2, '0') + (ep.episodeEnd ? '-E' + String(ep.episodeEnd).padStart(2, '0') : '');
  return season != null ? 'S' + String(season).padStart(2, '0') + e : e;
}

/** The short tag under PLAY on a show page: the episode's code ('S01E04'), else its title when it has no number; '' when the path is not in the show. */
export function episodeTag(rec, path) {
  for (const se of rec.seasons) for (const ep of se.episodes) if (ep.path === path) return epCode(se.number, ep) || ep.title || '';
  return '';
}

// ------------------------------------------------------------- sort + filter --
// Sort keys: 'order' (season, then episode: 1-2-3), 'title' (A-Z), 'year', 'score', 'duration' (#85: runtime).
// Default direction per key: order, title and duration ascending (short first), year and score descending (newest / best first).
export const DEFAULT_DIR = { order: 'asc', title: 'asc', year: 'desc', score: 'desc', duration: 'asc' };
export const defaultSort = (key) => ({ key, dir: DEFAULT_DIR[key] || 'asc' });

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
 * Stable sort of rows. get = { order(r) -> [season, episode], title(r) -> string, year(r), score(r), duration(r) -> minutes, tie(r) -> tuple }.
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
/** (#85) A runtime in minutes, or null when it is unknown (not a number, or not above 0): sortRows puts null last in both directions. */
const minutesOrNull = (m) => (typeof m === 'number' && Number.isFinite(m) && m > 0 ? m : null);
/** (#85) The typical episode length of a show: the median of its episodes' runtimes (the mean of the two middle ones for an even count); null when no episode has one. */
export function medianDuration(show) {
  const v = (show.seasons || []).flatMap((s) => s.episodes.map((e) => minutesOrNull(e.durationMin))).filter((m) => m !== null).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}
/** (#85) What the Duration sort and its caption use for a home-list title: a show's median episode length, a movie's own runtime (its first file, the one its page lists first). */
export const durationOf = (rec) => (rec.seasons ? medianDuration(rec) : minutesOrNull(rec.files && rec.files[0] && rec.files[0].durationMin));
export const episodeGet = {
  order: (r) => [r.season, r.ep.episode],
  title: (r) => foldTitle(r.ep.title),
  year: (r) => r.ep.year,
  score: (r) => r.ep.score,
  duration: (r) => minutesOrNull(r.ep.durationMin),
  tie: (r) => [r.season, r.ep.episode, foldTitle(r.ep.title)],
};
export const titleGet = {                                  // movies and shows on the home grid
  order: (r) => [foldTitle(r.title)],
  title: (r) => foldTitle(r.title),
  year: (r) => r.year,
  score: (r) => r.score,
  duration: (r) => durationOf(r),
  tie: (r) => [foldTitle(r.title)],
};

/** Filter first, then sort. */
export const showEpisodes = (show, active, sort) => sortRows(filterSeasons(episodeRows(show), active), sort, episodeGet);

/** '★ 8.4' (one decimal), or '' when unknown. */
export const scoreText = (s) => (typeof s === 'number' && s >= 0 && s <= 10 ? '★ ' + s.toFixed(1) : '');
/** '🍅 92%', or '' when unknown. */
export const rtText = (p) => (typeof p === 'number' && p >= 0 && p <= 100 ? '🍅 ' + Math.round(p) + '%' : '');

/** (#76) The values that LEAD a show's facts line or an episode's, as plain text with no pill: [{ text: '9.2', label: 'Score 9.2 out of 10', lead: true }, ...].
 *  The score first, then Rotten Tomatoes, as bare numbers (the movie page's scoreText and rtText carry the glyphs). A value that is unknown is left out, so nothing stands in its place. The label is what a screen reader says. */
export const scoreParts = (score, rt) => [
  scoreText(score) && { text: score.toFixed(1), label: 'Score ' + score.toFixed(1) + ' out of 10', lead: true, star: true },   // #81: star: the show header and the episode rows draw a white filled star before this value (app.js factNodes)
  rtText(rt) && { text: Math.round(rt) + '%', label: 'Rotten Tomatoes ' + Math.round(rt) + ' percent', lead: true },
].filter(Boolean);

/** (#76) A facts line as groups of parts that never break apart. A part is a string, a number or { text, label, lead }. Empty parts drop out, so a missing
 *  score leaves no stray separator. A lead part (the score, Rotten Tomatoes) is grouped with the part after it, so a score never stands alone at the end of a
 *  line; every other part is a group of its own. The line wraps only BETWEEN groups, at the separator that ends each group. */
export function factGroups(parts) {
  const ps = parts.filter((x) => x !== null && x !== undefined && x !== '' && x !== 0 && x !== false && !(typeof x === 'object' && !x.text));
  const groups = [];
  for (let i = 0; i < ps.length; i++) {
    const g = [ps[i]];
    if (typeof ps[i] === 'object' && ps[i].lead && i + 1 < ps.length) g.push(ps[++i]);
    groups.push(g);
  }
  return groups;
}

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
export const GRID_SORTS = [['title', 'A-Z'], ['year', 'Year'], ['score', 'Score'], ['duration', 'Duration']];
export const SHOW_SORTS = [['order', 'Season/Episode'], ['title', 'A-Z'], ['year', 'Year'], ['score', 'Score'], ['duration', 'Duration']];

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
    resume: q.get('resume') === '1',                         // in-app only: pick up at the saved position when there is an unfinished one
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
/**
 * The player page's one-line title (#29): 'Show - Episode - S01E37', as parts the page lets shrink one by one. Only an episode's
 * code is kept whole (keep: true); a movie is its title (and the file name when the title has several files); a loose file is its name.
 */
export function playerTitleParts(m) {
  if (m.kind === 'show' && m.rec) return [{ t: m.rec.title }, { t: m.title }, m.code ? { t: m.code, keep: true } : null].filter((p) => p && p.t);
  return [{ t: m.title }, m.code ? { t: m.code } : null].filter((p) => p && p.t);
}
/** The same line as plain text, for the accessible name. */
export const playerTitleText = (m) => playerTitleParts(m).map((p) => p.t).join(' - ');
/**
 * The fullscreen routes an ELEMENT offers, in the order to try them: the standard one, then the WebKit element one (iPad). The target is
 * always the player's STAGE (the container of the media, camera and controls layers), never the <video>: a fullscreen video hides every
 * other element, our controls included (#73). webkitEnterFullscreen is not a route here on purpose: it is the video's own native iOS
 * player. Where there is no route (iPhone has no element fullscreen) the stage's CSS fill is the fullscreen.
 */
export function fullscreenRoutes(el) {
  const r = [];
  if (el && typeof el.requestFullscreen === 'function') r.push('requestFullscreen');
  if (el && typeof el.webkitRequestFullscreen === 'function') r.push('webkitRequestFullscreen');
  return r;
}
// ---- the player's custom controls (#73): pure helpers; app.js openPlayer only listens and calls them
/** The controls fade out this long after play starts or after the last touch (the issue says 3 s). */
export const CTL_HIDE_MS = 3000;
/** Left and right arrow keys seek this many seconds (for a grown-up with a keyboard). */
export const KEY_SEEK_S = 10;
/** The controls layer's state: shown or not, playing or not, and when the fade is due (ms on the page clock, null = never while this holds). */
export const ctlState = () => ({ shown: true, playing: false, hideAt: null });
/**
 * One step of that state. Events: 'play' (real playback began: shown, the 3 s clock starts), 'pause' (paused, ended or failed: shown, no clock, they stay),
 * 'tap' (any touch on the layer: shown, and while playing the clock restarts), 'hold' (a finger is on the seek bar: shown, no clock), 'fade' (the timer fired:
 * hide only if playing and due). Anything else leaves the state as it was.
 */
export function ctlStep(s, ev, now) {
  if (ev === 'play') return { shown: true, playing: true, hideAt: now + CTL_HIDE_MS };
  if (ev === 'pause') return { shown: true, playing: false, hideAt: null };
  if (ev === 'hold') return { shown: true, playing: s.playing, hideAt: null };
  if (ev === 'tap') return { shown: true, playing: s.playing, hideAt: s.playing ? now + CTL_HIDE_MS : null };
  if (ev === 'fade') return s.playing && s.hideAt != null && now >= s.hideAt ? { shown: false, playing: true, hideAt: null } : s;
  return s;
}
/** After a press that only brought the hidden controls back, the click that ends it is still swallowed for this long after the finger lifts (ms). */
export const REVEAL_CLICK_MS = 700;
/**
 * (#103) A press on the controls layer answers on the press itself, not on the release. shown: the controls are shown now; onLayer: the finger landed on the
 * blank layer, not on a control. True = this press brings the hidden controls back, plays the tap sound, and arms the click swallow below (the big Play button
 * sits under the screen centre and must not be pressed by the tap that revealed it). A press on a control, or on a shown layer, only restarts the clock.
 */
export const ctlReveals = (shown, onLayer) => shown === false && onLayer === true;
/** Whether a click ends a press that only revealed the controls: armed (ctlReveals said so for this press), releasedAt (ms, null while the finger is still down), now (ms). */
export const clickSwallowed = (armed, releasedAt, now, ms = REVEAL_CLICK_MS) => armed === true && (releasedAt == null || (Number.isFinite(releasedAt) && Number.isFinite(now) && now - releasedAt <= ms));
/** Where a finger is on the seek bar: 0 at its left edge, 1 at its right, clamped; 0 for a bar with no width or a bad number. */
export const seekFraction = (x, left, width) => (Number.isFinite(x) && Number.isFinite(left) && width > 0 ? Math.min(1, Math.max(0, (x - left) / width)) : 0);
/** The time a bar fraction means; null while the duration is unknown (metadata not in yet, or a live stream): no seek then. */
export const seekTime = (frac, duration) => (Number.isFinite(duration) && duration > 0 && Number.isFinite(frac) ? Math.min(duration, Math.max(0, frac) * duration) : null);
/** A key seek: t moved by dir (-1 or 1) times KEY_SEEK_S, kept inside 0 and the duration (when it is known). */
export const keySeek = (t, dir, duration) => {
  const next = Math.max(0, (Number.isFinite(t) ? t : 0) + dir * KEY_SEEK_S);
  return Number.isFinite(duration) && duration > 0 ? Math.min(duration, next) : next;
};
/** How much of the file is loaded ahead of the playing position, as a bar fraction: the end of the buffered range [start, end] that holds t. ranges = [[start, end], ...]. */
export function bufferedFraction(ranges, t, duration) {
  if (!(Number.isFinite(duration) && duration > 0)) return 0;
  for (const [a, b] of ranges || []) if (t >= a - 0.25 && t <= b) return Math.min(1, b / duration);
  return 0;
}

// ---- magic mode (#87): the wand in the player's controls. Pure rules; app.js only listens and calls them.
/** The child's picture is this share of the stage's height (#51 decided about 45 percent), at the bottom centre; the cutout controls move and size it from there. */
export const MAGIC_HEIGHT = 0.45;
/**
 * The picture's box on the stage in whole stage pixels: bottom centre, MAGIC_HEIGHT of the stage's height tall, as wide as the camera picture's aspect (width / height)
 * makes it. A picture wider than the stage is the width that is full and the height follows. With no aspect yet (the camera has not answered) the aspect is the way the
 * device is held, because a phone or an iPad camera hands over a picture turned like the screen. A stage with no size gives an empty box.
 */
export function cutoutBox(stageW, stageH, aspect) {
  if (!(stageW > 0 && stageH > 0 && Number.isFinite(stageW) && Number.isFinite(stageH))) return { left: 0, top: 0, width: 0, height: 0 };
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : stageW >= stageH ? 4 / 3 : 3 / 4;
  let height = stageH * MAGIC_HEIGHT, width = height * a;
  if (width > stageW) { width = stageW; height = width / a; }
  width = Math.round(width); height = Math.round(height);
  return { left: Math.round((stageW - width) / 2), top: stageH - height, width, height };
}
/** A box in stage pixels as the cutout slot's frame: fractions of the stage, in the bundle's own names, in the camera's own aspect (shape 'source'), the whole picture shown (fit 'contain'). */
export function cutoutFrame(box, stageW, stageH) {
  if (!(stageW > 0 && stageH > 0)) return { shape: 'source', fit: 'contain', x: 0, y: 0, width: 1, height: 1 };
  return { shape: 'source', fit: 'contain', x: box.left / stageW, y: box.top / stageH, width: Math.min(1, box.width / stageW), height: Math.min(1, box.height / stageH) };
}
/** The runtime's entry file from MANIFEST.json (foreign data, parsed here): its hashed name, else null. Anything else (a path, another folder, a missing name) is not loaded. */
export function magicEntryUrl(manifest, dir = '/vendor/magic/') {
  const f = manifest && typeof manifest === 'object' ? manifest.entryFile : null;
  return typeof f === 'string' && /^magic-[0-9a-f]{8}\.js$/.test(f) ? dir + f : null;
}
/** The stops, every one of them lets go of the camera: the wand tapped off is the 'tap' event; the others are the video ended, the player closed, the page hidden, the page leaving. */
export const MAGIC_STOPS = Object.freeze(['ended', 'close', 'hidden', 'pagehide']);
/**
 * The wand's state: 'off', 'starting' (the runtime and the camera are coming) or 'on'. Events: 'tap' (off starts it, on or starting stops it), 'ready' (the first picture is cut),
 * 'fail' (the camera was refused or is missing, or the runtime did not load: back to off, and the wand shakes once, no words), and MAGIC_STOPS (always off). Returns { state, shake }.
 * The camera never starts except from 'tap' on an off wand.
 */
export function magicStep(state, ev) {
  if (MAGIC_STOPS.includes(ev)) return { state: 'off', shake: false };
  if (ev === 'tap') return { state: state === 'off' ? 'starting' : 'off', shake: false };
  if (ev === 'ready') return { state: state === 'starting' ? 'on' : state, shake: false };
  if (ev === 'fail') return state === 'starting' ? { state: 'off', shake: true } : { state, shake: false };
  return { state, shake: false };
}
/** What the buttons show for a state: the wand looks pressed from the tap (the runtime is loading), the cutout controls button only once it runs. */
export const magicLook = (state) => ({ pressed: state === 'starting' || state === 'on', cutVisible: state === 'on' });
/** True when a step turned the camera off or never on: the state went from running or starting to off, so the stream must be stopped and the cutout disposed. */
export const magicReleases = (prev, next) => prev !== 'off' && next === 'off';
/** The segmentation rates, in the camera's frames per second, tried from the top; the movie's own frame rate is never part of this. */
export const MAGIC_RATES = Object.freeze([30, 24, 15, 10]);
/** How often the live stats are looked at, and how many late looks in a row lower the rate one step. */
export const MAGIC_RATE_WINDOW_MS = 2000, MAGIC_LATE_LOOKS = 2;
export const magicRateState = () => ({ rate: MAGIC_RATES[0], late: 0 });
/**
 * The performance fallback (plan task 8). One look at the live stats gives { frames cut since the last look, wallMs since the last look, cutMs spent cutting them }. A look is late when one cut
 * takes more than 80 percent of the frame time at the current rate, or fewer than 70 percent of the frames the rate asks for were cut. Two late looks in a row lower the camera's frame rate one step
 * (the segmenter runs once per camera frame, so this is the segmentation rate); it never goes up again in the same session and never below the last step. A look with no frames or no time counts for nothing.
 * Returns { rate, late, change } where change is true when the camera's frame rate must be patched to `rate`.
 */
export function magicRateStep(s, { frames, wallMs, cutMs }) {
  if (!(frames > 0 && wallMs > 0)) return { rate: s.rate, late: s.late, change: false };
  const late = cutMs / frames > 0.8 * (1000 / s.rate) || (frames * 1000) / wallMs < 0.7 * s.rate;
  if (!late) return { rate: s.rate, late: 0, change: false };
  if (s.late + 1 < MAGIC_LATE_LOOKS) return { rate: s.rate, late: s.late + 1, change: false };
  const i = MAGIC_RATES.indexOf(s.rate), next = i >= 0 && i < MAGIC_RATES.length - 1 ? MAGIC_RATES[i + 1] : s.rate;
  return { rate: next, late: 0, change: next !== s.rate };
}
/** The event the cutout controls' Save preset button raises on the window (#87); issue #89 listens and stores it. detail = { t, preset } */
export const MAGIC_SAVE_EVENT = 'km:magic-save';
/** The detail of that event: the movie's time snapped to 0.1 s (snapT) and the settings now (a plain copy: the slot's groups cutout, filters and frame, and the shared mask edge as segmenter). */
export function magicSaveDetail(t, slot, segmenter) {
  const copy = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));
  const g = slot || {};
  return { t: snapT(t), preset: { cutout: copy(g.cutout), filters: copy(g.filters), frame: copy(g.frame), segmenter: copy(segmenter) } };
}
/** Raise the save event on a target (the window); returns the event so a caller can see what went out. */
export function emitMagicSave(target, detail) {
  const ev = new CustomEvent(MAGIC_SAVE_EVENT, { detail });
  target.dispatchEvent(ev);
  return ev;
}

// ---- magic mode scenes (#89): the shared per-video list of { t, preset } keyframes (GET and PUT /state/v1/magic/presets?video=<library path>, docs/state-api.md). Pure rules; app.js reads, applies and sends.
/** At most this many keyframes per video: the service answers 400 beyond it. */
export const MAGIC_PRESET_CAP = 64;
/** A time on the page as a keyframe's t: seconds snapped DOWN to 0.1 s (so the keyframe is already at or before the playing time that saved it, and the same snapped time is the same keyframe), never below 0 or above the service's 86400 (a day), 0 for anything that is not a number. */
export const snapT = (t) => (Number.isFinite(t) && t > 0 ? Math.min(86400, Math.floor(t * 10 + 1e-9) / 10) : 0);
/** The address of one video's list: the same path string as pos:<path>, percent-encoded. */
export const magicPresetsUrl = (path) => '/state/v1/magic/presets?video=' + encodeURIComponent(path);
/** The latest keyframe at or before time t, or null (nothing before the first one, an empty list, no time). The list need not be sorted. */
export function presetAt(keyframes, t) {
  if (!Array.isArray(keyframes) || !Number.isFinite(t)) return null;
  let best = null;
  for (const k of keyframes) if (k.t <= t && (best === null || k.t > best.t)) best = k;
  return best;
}
/**
 * One look at the playing time: { kf, applied }. kf is the keyframe to put on the cutout now, or null when the answer has not changed since `applied` (the t of the keyframe on the cutout,
 * null for none) or there is none. applied is the t to remember. A seek backwards before the first keyframe answers null and forgets, so playing on past the first one applies it again.
 */
export function sceneStep(keyframes, t, applied) {
  const kf = presetAt(keyframes, t), at = kf ? kf.t : null;
  return { kf: at === applied ? null : kf, applied: at };
}
/**
 * Add or replace one keyframe in a sorted list: the same t replaces the older keyframe ('replaced', allowed at the cap); a new t is 'added' in sorted place; at the cap a new t is refused
 * ('full', the list unchanged: the 64 earliest-saved times stay, the child's Save shakes). Never changes its input.
 */
export function saveKeyframe(list, kf, cap = MAGIC_PRESET_CAP) {
  const at = list.findIndex((k) => k.t === kf.t);
  if (at >= 0) { const next = list.slice(); next[at] = kf; return { list: next, status: 'replaced' }; }
  if (list.length >= cap) return { list, status: 'full' };
  return { list: [...list, kf].sort((a, b) => a.t - b.t), status: 'added' };
}
/** The server's list with keyframes saved here and not yet sent laid over it (each through saveKeyframe: the same t is ours, a full list drops the late ones). */
export const mergeKeyframes = (base, out, cap = MAGIC_PRESET_CAP) => out.reduce((list, kf) => saveKeyframe(list, kf, cap).list, base);
/**
 * The boundary: keyframes read from the service are foreign data. parse(preset) is the bundle's own SettingsPreset parser and returns the parsed preset or null; a keyframe with a bad t, a repeated t
 * or a preset that does not parse is DROPPED, never repaired. The rest is sorted by t and cut to the cap. Anything that is not a list is an empty list.
 */
export function parseKeyframes(raw, parse, cap = MAGIC_PRESET_CAP) {
  if (!Array.isArray(raw)) return [];
  const out = [], seen = new Set();
  for (const k of raw) {
    if (!k || typeof k !== 'object' || typeof k.t !== 'number' || !Number.isFinite(k.t) || k.t < 0 || k.t > 86400 || seen.has(k.t)) continue;
    const preset = parse(k.preset);
    if (preset === null || preset === undefined) continue;
    seen.add(k.t); out.push({ t: k.t, preset });
  }
  return out.sort((a, b) => a.t - b.t).slice(0, cap);
}
/** The stored form of one Save: the event's { t, preset: { cutout, filters, frame, segmenter } } as a keyframe { t, preset: { label, values } } (cutout's SettingsPreset; the label is the time, m:ss). A group that is missing is left out. */
export function magicKeyframe(detail) {
  const t = snapT(detail && detail.t), p = detail && detail.preset ? detail.preset : {}, values = {};
  for (const g of ['cutout', 'filters', 'frame', 'segmenter']) if (p[g] != null) values[g] = p[g];
  return { t, preset: { label: clock(Math.floor(t)), values } };
}
/** What putting a preset on the live cutout patches, as cutout's own apply does: { slot } holds the groups cutout, filters and frame (replaced whole), { global } the shared mask edge; null for a part with nothing. */
export function scenePatches(preset) {
  const v = preset && preset.values ? preset.values : {}, slot = {};
  for (const g of ['cutout', 'filters', 'frame']) if (v[g]) slot[g] = v[g];
  return { slot: Object.keys(slot).length ? slot : null, global: v.segmenter ? { segmenter: v.segmenter } : null };
}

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

// ======================================================================= v2.7 profiles and sync --
// The Pi keeps the state per profile (/state/v1/, docs/state-api.md). localStorage stays the instant cache: the UI reads
// and writes it synchronously, every change also goes into an outbox, and a sync cycle POSTs the outbox to /merge and
// replaces the cache with what the server returns. Everything below is pure (or takes its io as an argument) so node
// can test it. The wiring (timers, events, fetch) is in app.js.
export const DEVICE_KEY = 'km.v1.device';            // the profile id the Pi gave this browser (mirrored from /state/v1/whoami)
export const GUEST = 'guest';                         // local-only namespace until the Pi has said who this device is: never pushed
export const pkey = (id, name) => `km.v1.p.${id}.${name}`;   // per-profile local keys: state, outbox, migrated, lastpick
export const KEY_RE = /^[a-z]+:[ -~]{1,200}$/;        // the server's key rule
export const ID_RE = /^[a-z0-9-]{1,24}$/;
export const SEND_BYTES = 40000;                      // the server's body cap is 64 KB; stay well under it
export const SEND_ENTRIES = 400;
export const CONTINUE_MAX = 20;

const isScalar = (x) => x === null || typeof x === 'boolean' || (typeof x === 'number' && Number.isFinite(x)) || (typeof x === 'string' && x.length <= 200);
/** A value the server accepts: null (tombstone), true, a number, a string up to 200, or an object of up to 8 scalars. */
export function validValue(v) {
  if (isScalar(v)) return true;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const ks = Object.keys(v);
  return ks.length <= 8 && ks.every((k) => isScalar(v[k]));
}
export const validEntry = (key, e) => KEY_RE.test(key) && !!e && Number.isFinite(e.at) && e.at >= 0 && validValue(e.v === undefined ? NaN : e.v);

/** JSON with sorted object keys: the same value always gives the same text. */
export function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
/** The winner of two entries for one key: the greater `at`, a tie goes to the greater canonical value. */
export function winner(a, b) {
  if (!a) return b; if (!b) return a;
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return canon(a.v) >= canon(b.v) ? a : b;
}
export function mergeMaps(base, add) {
  const out = { ...base };
  for (const [k, e] of Object.entries(add || {})) out[k] = winner(out[k], e);
  return out;
}
export const sameMaps = (a, b) => canon(a) === canon(b);
/** at for a new local change: the clock, but always above the previous at of this key, so two quick toggles cannot tie. */
export const monotonicAt = (prevAt, now) => Math.max(now, (Number.isFinite(prevAt) ? prevAt : 0) + 1);

// ---- keys
export const favEntryKey = (catKey) => 'fav:' + catKey;
export const recentEntryKey = (catKey) => 'recent:' + catKey;
export const sortEntryKey = (view) => 'pref:sort:' + view;
export const UI_KEY = 'pref:ui';
const hash16 = (s) => {                                // two FNV-1a passes: a stable 16-hex tag
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) { a = Math.imul(a ^ s.charCodeAt(i), 0x01000193) >>> 0; b = Math.imul(b ^ s.charCodeAt(i), 0x85ebca6b) >>> 0; }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
};
/** played:<file path>. A path with characters outside printable ASCII is percent-encoded; a path too long for a key is shortened with a hash. */
function pathKey(prefix, path) {
  const enc = Array.from(path).map((c) => (c >= ' ' && c <= '~' ? c : encodeURIComponent(c))).join('');
  return prefix + (enc.length <= 200 - prefix.length ? enc : enc.slice(0, 180 - prefix.length) + '~' + hash16(path));
}
export const playedEntryKey = (path) => pathKey('played:', path);
/** pos:<file path>, the playback position of a file: { t: seconds in, d: duration seconds }. Same path encoding as played:. */
export const posEntryKey = (path) => pathKey('pos:', path);

// ---- reading a state map: { "<key>": { v, at } }
export const liveValue = (state, key) => { const e = state[key]; return e && e.v !== null && e.v !== undefined ? e.v : undefined; };
export function favoritesOf(state) {
  return Object.keys(state).filter((k) => k.startsWith('fav:') && state[k].v === true)
    .sort((a, b) => state[a].at - state[b].at || (a < b ? -1 : 1)).map((k) => k.slice(4));
}
/** The Continue row: newest first by t, at most CONTINUE_MAX; [{ kind, id, ts (seconds) }]. */
export function recentOf(state, max = CONTINUE_MAX) {
  const rows = [];
  for (const k of Object.keys(state)) {
    const e = state[k];
    if (!k.startsWith('recent:') || !e.v || typeof e.v.t !== 'number') continue;
    const m = /^(movie|show):(.+)$/.exec(k.slice(7));
    if (m) rows.push({ kind: m[1], id: m[2], ts: e.v.t, p: typeof e.v.p === 'string' && e.v.p ? e.v.p : null, k });
  }
  rows.sort((a, b) => b.ts - a.ts || (a.k < b.k ? -1 : 1));
  return rows.slice(0, max).map(({ kind, id, ts, p }) => ({ kind, id, ts, p }));
}
export const sortsOf = (state) => {
  const out = {};
  for (const k of Object.keys(state)) if (k.startsWith('pref:sort:') && state[k].v && typeof state[k].v === 'object') out[k.slice(10)] = state[k].v;
  return out;
};
/** { <path>: at } for the given paths that are marked played. */
export function playedMap(state, paths) {
  const out = {};
  for (const p of paths) { const e = state[playedEntryKey(p)]; if (e && e.v === true) out[p] = e.at; }
  return out;
}

// ---- sending
/** Split a map into bodies the server accepts (bytes and entry count), in key order so the split is stable. */
export function chunkEntries(map, maxBytes = SEND_BYTES, maxEntries = SEND_ENTRIES) {
  const chunks = []; let cur = {}, n = 0, bytes = 20;
  for (const k of Object.keys(map).sort()) {
    const size = JSON.stringify(k).length + JSON.stringify(map[k]).length + 2;
    if (n && (bytes + size > maxBytes || n >= maxEntries)) { chunks.push(cur); cur = {}; n = 0; bytes = 20; }
    cur[k] = map[k]; n++; bytes += size;
  }
  if (n) chunks.push(cur);
  return chunks;
}
/**
 * Apply a /merge response. `sent` is what the request carried, `outbox` is the outbox NOW (it may have grown while the
 * request was in flight). An outbox entry is cleared only when the very entry that was sent is still the outbox entry;
 * a newer change to the same key stays. The new state is the server's entries with the remaining outbox on top.
 * Server entries that break the key or value rules are ignored.
 */
export function applyMergeResponse(serverEntries, outbox, sent) {
  const rest = {};
  for (const [k, e] of Object.entries(outbox)) {
    const s = sent[k];
    if (!(s && s.at === e.at && canon(s.v) === canon(e.v))) rest[k] = e;
  }
  const clean = {};
  for (const [k, e] of Object.entries(serverEntries || {})) if (validEntry(k, e)) clean[k] = { v: e.v, at: e.at };
  return { state: mergeMaps(clean, rest), outbox: rest };
}
/** Retry delay in ms after `attempt` failures in a row: 2 s, 4 s, 8 s ... capped at 60 s, with +-20% jitter (rand in [0,1)). */
export function backoffMs(attempt, rand = Math.random) {
  const base = Math.min(60000, 2000 * 2 ** Math.max(0, attempt - 1));
  return Math.min(60000, Math.round(base * (0.8 + 0.4 * rand())));
}
/** green = synced, amber = changes waiting to be sent, grey = offline or never reached. */
export function syncStatus({ guest, pending, lastOk }) {
  if (guest) return 'offline';
  if (pending > 0) return 'pending';
  return lastOk === true ? 'synced' : 'offline';
}

// ---- identity: every device is a user, nobody chooses anything
export const validProfile = (p) => !!p && ID_RE.test(p.id || '') && typeof p.name === 'string' && p.name.length >= 1 && p.name.length <= 24 && /^#[0-9a-fA-F]{6}$/.test(p.color || '') && typeof p.emoji === 'string' && p.emoji.length > 0 && p.emoji.length <= 16;
/** The profile to run on at once, before the Pi has answered: the stored device id, else the local-only guest namespace. */
export const startProfile = (stored) => (typeof stored === 'string' && ID_RE.test(stored) && stored !== GUEST ? stored : GUEST);
/** The kind of device from the user agent: iPadOS Safari presents a Mac UA, a Mac with touch points is an iPad. */
export function deviceKind(ua, maxTouchPoints) {
  const u = String(ua || '');
  if (/iPad/.test(u) || (/Macintosh/.test(u) && Number(maxTouchPoints) > 1)) return 'iPad';
  if (/iPhone/.test(u)) return 'iPhone';
  if (/Macintosh/.test(u)) return 'Mac';
  if (/Android/.test(u)) return 'Android';
  if (/Windows/.test(u)) return 'Windows';
  return 'Device';
}
/**
 * The device fingerprint, one canonical ASCII string: `<kind>|<min>x<max>@<dpr>|c<cores>|t<touch>|d<depth>|<language>`.
 * The screen (not the window) sets min and max, so rotation, the keyboard and the home-screen window do not change it.
 * Nothing that moves with an OS update or with travel goes in (no time zone, no UA version). The same device gives the same
 * string in a Safari tab, in the home-screen app and on every address, which is the point. Missing parts become 0 or xx.
 */
export function deviceFingerprint({ ua, maxTouchPoints, screenWidth, screenHeight, dpr, cores, colorDepth, language } = {}) {
  const int = (x) => (Number.isFinite(Number(x)) && Number(x) > 0 ? Math.round(Number(x)) : 0);
  const w = int(screenWidth), h = int(screenHeight);
  const ratio = Number.isFinite(Number(dpr)) && Number(dpr) > 0 ? Math.round(Number(dpr) * 100) / 100 : 0;
  const lang = typeof language === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(language) ? language : 'xx';
  const touch = Number.isFinite(Number(maxTouchPoints)) && Number(maxTouchPoints) > 0 ? Math.round(Number(maxTouchPoints)) : 0;
  return `${deviceKind(ua, touch)}|${Math.min(w, h)}x${Math.max(w, h)}@${ratio}|c${int(cores)}|t${touch}|d${int(colorDepth)}|${lang}`;
}
/** A /state/v1/whoami answer as { id, via, created } when it is usable, else null. */
export function readIdentity(body) {
  const p = body && typeof body === 'object' ? body.profile : null;
  if (!validProfile(p) || p.id === GUEST) return null;
  return { id: p.id, via: typeof body.via === 'string' ? body.via : '', created: body.created === true };
}
/**
 * What an identity answer means. active = the profile id running now, stored = the id kept in localStorage, whoami =
 * readIdentity() of the answer or null when the call failed.
 *   id            the profile to use from now on
 *   switched      it differs from the one running now (the page swaps to it in place)
 *   migrateGuest  the running profile was the local-only guest: push its data into `id`, once
 * A failed call keeps the stored id, or the guest namespace when there is none.
 */
export function identityDecision({ active, stored, whoami }) {
  if (whoami) return { id: whoami.id, switched: whoami.id !== active, migrateGuest: active === GUEST };
  const id = startProfile(stored);
  return { id, switched: id !== active, migrateGuest: false };
}

/**
 * The old v1 stores of this origin as entries. favorites / sort / prefs carry no time (at = 1, so anything the server
 * already holds wins); played and recent carry their own timestamps (ms) and keep them. Invalid parts are skipped.
 */
export function migrationEntries(old, now = Date.now()) {
  const out = {}; const put = (k, v, at) => { const e = { v, at: Math.max(1, Math.round(at)) }; if (validEntry(k, e)) out[k] = e; };
  const o = old || {};
  if (Array.isArray(o.favorites)) for (const k of o.favorites) if (typeof k === 'string' && /^(movie|show):/.test(k)) put(favEntryKey(k), true, 1);
  if (o.played && typeof o.played === 'object' && !Array.isArray(o.played)) {
    for (const [p, ts] of Object.entries(o.played)) if (typeof p === 'string' && p) put(playedEntryKey(p), true, Number.isFinite(ts) && ts > 0 ? ts : 1);
  }
  if (Array.isArray(o.recent)) {
    for (const r of o.recent) {
      if (!r || !/^(movie|show)$/.test(r.kind) || typeof r.id !== 'string') continue;
      const ts = Number.isFinite(r.ts) && r.ts > 0 ? r.ts : 1;
      put(recentEntryKey(r.kind + ':' + r.id), { t: Math.max(1, Math.floor(ts / 1000)) }, ts);
    }
  }
  if (o.sort && typeof o.sort === 'object' && !Array.isArray(o.sort)) {
    for (const [view, s] of Object.entries(o.sort)) if (/^[a-z]+$/.test(view) && s && typeof s.key === 'string' && (s.dir === 'asc' || s.dir === 'desc')) put(sortEntryKey(view), { key: s.key, dir: s.dir }, 1);
  }
  if (o.prefs && typeof o.prefs === 'object' && !Array.isArray(o.prefs) && Object.keys(o.prefs).length && validValue(o.prefs)) put(UI_KEY, o.prefs, 1);
  return out;
}

/**
 * The per-profile state: instant cache + outbox in `store` (makeStore), changes via set(), one sync cycle via cycle().
 * io: { fetchFn(url, init) -> Response-like, now(), onChange(), onDirty() }. A guest never queues and never pushes.
 */
export function createProfileState({ store, id, io }) {
  const guest = id === GUEST;
  const kState = pkey(id, 'state'), kOut = pkey(id, 'outbox');
  const plain = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  let state = plain(store.get(kState, {})), outbox = guest ? {} : plain(store.get(kOut, {}));
  for (const m of [state, outbox]) for (const k of Object.keys(m)) if (!validEntry(k, m[k])) delete m[k];   // a damaged cache never crashes a cycle
  let busy = null, again = false, lastOk = null;
  const now = () => (io.now ? io.now() : Date.now());
  const save = () => { store.set(kState, state); if (!guest) store.set(kOut, outbox); };
  const api = {
    id, guest,
    state: () => state,
    pending: () => Object.keys(outbox).length,
    status: () => syncStatus({ guest, pending: Object.keys(outbox).length, lastOk }),
    get: (key) => liveValue(state, key),
    /** A local change (v null = remove). Returns the entry, or null when the key or value is not allowed. */
    set(key, v) {
      const e = { v, at: monotonicAt(state[key] && state[key].at, now()) };
      if (!validEntry(key, e)) return null;
      state = { ...state, [key]: e };
      if (!guest) outbox = { ...outbox, [key]: e };
      save(); if (io.onDirty) io.onDirty();
      return e;
    },
    /** Entries that carry their own at (the migration). The greater at wins, as on the server. */
    putMany(entries) {
      let n = 0;
      for (const [k, e] of Object.entries(entries)) {
        if (!validEntry(k, e) || winner(state[k], e) !== e) continue;
        state = { ...state, [k]: e }; if (!guest) outbox = { ...outbox, [k]: e }; n++;
      }
      if (n) { save(); if (io.onDirty) io.onDirty(); }
      return n;
    },
    /**
     * Another tab of this profile wrote the cache (the 'storage' event): take in what it knows without losing anything
     * either tab holds. State and outbox are merged (the greater at wins); a stale outbox entry is only sent again, which
     * the server's merge makes harmless.
     */
    adopt() {
      if (guest) return false;
      const before = state;
      state = mergeMaps(state, plain(store.get(kState, {})));
      outbox = mergeMaps(outbox, plain(store.get(kOut, {})));
      for (const m of [state, outbox]) for (const k of Object.keys(m)) if (!validEntry(k, m[k])) delete m[k];
      const changed = !sameMaps(before, state);
      if (changed && io.onChange) io.onChange();
      return changed;
    },
    /** One sync cycle: send the whole outbox (in chunks), take the merged state back. Never throws. */
    async cycle() {
      if (guest) return { ok: false, guest: true };
      if (busy) { again = true; return busy; }
      busy = (async () => {
        try {
          const sent = { ...outbox };
          const chunks = chunkEntries(sent);
          if (!chunks.length) chunks.push({});
          let changed = false;
          for (const c of chunks) {
            const res = await io.fetchFn(`/state/v1/profiles/${id}/merge`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries: c }), cache: 'no-store' });
            if (!res || !res.ok) throw new Error('status ' + (res && res.status));
            const body = await res.json();
            if (!body || typeof body.entries !== 'object' || body.entries === null) throw new Error('bad body');
            const before = state;
            const r = applyMergeResponse(body.entries, outbox, c);   // body.clamped is deliberately ignored
            state = r.state; outbox = r.outbox; save();
            if (!sameMaps(before, state)) changed = true;
          }
          lastOk = true;
          if (changed && io.onChange) io.onChange();
          return { ok: true, changed, pending: Object.keys(outbox).length };
        } catch (err) {
          lastOk = false;
          return { ok: false, error: String(err && err.message || err), pending: Object.keys(outbox).length };
        } finally {
          busy = null;
        }
      })();
      const out = await busy;
      if (again) { again = false; return api.cycle(); }
      return out;
    },
  };
  return api;
}

// ------------------------------------------------------------------ spoken search prompt --
export const VOICE_PREF = 'voicePrompt';               // a member of the profile's pref:ui object
/** The spoken prompt is on unless the profile switched it off (default on). */
export const voicePromptOn = (ui) => !(ui && typeof ui === 'object' && !Array.isArray(ui) && ui[VOICE_PREF] === false);
/** Play when the search bar opens, only while the pref is on and the field is empty (it always is at opening). */
export const shouldPlayPrompt = ({ ui, text = '' }) => voicePromptOn(ui) && String(text).trim() === '';
/** pref:ui with the voice switch set; other members are kept, and the result stays a small object of scalars. */
export const withVoicePref = (ui, on) => ({ ...(ui && typeof ui === 'object' && !Array.isArray(ui) ? ui : {}), [VOICE_PREF]: !!on });

// ============================================================ sound effects and motion timing (v5.1, #32) --
// Eighteen short clips in web/audio/sfx/ (picked in claudedocs/research/2026-12-09-ui-sounds-and-motion/sounds/events.json), played through
// Web Audio after the first touch. Loudness is matched in the files, so the hierarchy is gain: quiet events at half. The switch and the
// volume are members of the profile's pref:ui object (like the spoken hint), so they follow the child's device.
export const SFX_FILES = {
  'tap-poster': 'tap-poster.m4a', 'long-press-start': 'long-press-start.m4a', 'long-press-menu-open': 'long-press-menu-open.m4a',
  'menu-choose': 'menu-choose.m4a', 'favorite-on': 'favorite-on.m4a', 'favorite-off': 'favorite-off.m4a', 'sort-change': 'sort-change.m4a',
  'search-open': 'search-open.m4a', 'search-close': 'search-close.m4a', 'search-key': 'search-key.m4a', 'footer-toggle': 'footer-toggle.m4a',
  'page-forward': 'page-forward.m4a', 'page-back': 'page-back.m4a', 'item-opened': 'item-opened.m4a', 'play-pressed': 'play-pressed.m4a',
  'fullscreen-enter': 'fullscreen-enter.m4a', 'error': 'error.m4a', 'recents-tap': 'recents-tap.m4a',
};
export const SFX_QUIET = ['search-key', 'recents-tap'];     // gain .5; every other clip 1
export const SFX_QUIET_GAIN = 0.5;
export const SFX_MIN_GAP_MS = { 'search-key': 30 };         // the same event twice inside this is dropped (default below)
export const SFX_DEFAULT_GAP_MS = 120;
export const SFX_PREF_ON = 'sfx', SFX_PREF_VOL = 'sfxVol';   // members of pref:ui
const uiObj = (ui) => (ui && typeof ui === 'object' && !Array.isArray(ui) ? ui : {});
/** Sound effects are on unless the profile switched them off (default on). */
export const sfxOn = (ui) => uiObj(ui)[SFX_PREF_ON] !== false;
/** The volume pref, 0 to 1 (default 1; anything else is 1). */
export const sfxVolume = (ui) => { const v = uiObj(ui)[SFX_PREF_VOL]; return typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1; };
/** pref:ui with the sound switch and/or volume set; the other members are kept and the result stays a small object of scalars. */
export const withSfxPref = (ui, { on, vol } = {}) => ({ ...uiObj(ui), ...(on === undefined ? {} : { [SFX_PREF_ON]: !!on }), ...(vol === undefined ? {} : { [SFX_PREF_VOL]: Math.min(1, Math.max(0, Number(vol) || 0)) }) });
/** The gain for one event: 0 for an unknown event or when the switch is off; the quiet events at half; times the volume pref. */
// Sound timing (v5.11, #43). WHEN each sound starts is a rule per event, not a habit:
//   ON POINTERDOWN (the press itself is the feedback, a control that is fixed on the screen or a hero button, and a finger that lands on it means to press it): the heart, the
//   sort arrow and a sort option, the footer toggle, the search button and its X, a long-press menu option, the Back button, the big Play buttons. These start 80 to 150 ms
//   earlier than a click, which fires only after the finger lifts.
//   ON CLICK (a swipe that starts on it must stay silent): poster cards, episode rows, recents tiles; and every sound that follows an action (page-forward, item-opened,
//   long-press-*, error, search-key, fullscreen-enter), which plays from the code that does the action.
// A press sound that already played from pointerdown is dropped when the click-time call for the same event arrives within DOWN_DEDUPE_MS.
export const DOWN_DEDUPE_MS = 900;
export const PRESS_DOWN = [
  ['.heart', 'heart'], ['.seg-arrow', 'sort-change'], ['.smitem:not(.sel)', 'sort-change'], ['#tabs button', 'footer-toggle'], ['#searchBtn', 'search-open'],
  ['#sx', 'search-close'], ['.tmitem', 'menu-choose'], ['.round.back', 'page-back'], ['a.resume, a.mplay, a.alt, a.restart, .bigplay', 'play-pressed'],
];
/** The sound event for a press on a PRESS_DOWN key. A heart sounds the state it is going TO: pressed now means it is being turned off. */
export const pressSoundEvent = (event, pressed) => (event === 'heart' ? (pressed ? 'favorite-off' : 'favorite-on') : event);
/** True when a click-time sound call for `event` must be dropped because pointerdown already played it (downAt = performance.now() of that play, or undefined). */
export const clickAfterDown = (downAt, now, ms = DOWN_DEDUPE_MS) => Number.isFinite(downAt) && now >= downAt && now - downAt < ms;
/** Milliseconds from the finger landing to the source starting; null when there was no recent landing (a sound that did not come from a touch). */
export const latencyMs = (down, start, max = 1500) => (Number.isFinite(down) && Number.isFinite(start) && start >= down && start - down <= max ? Math.round((start - down) * 10) / 10 : null);
// The shake sound (#38) is a POOL: one clip, picked at random, never the same one twice in a row. Files are web/audio/sfx/shake/<name> (17 clips, 246 KB in all,
// loaded lazily after the first touch, so they are NOT in SFX_FILES). shake-zany.m4a at the top of audio/sfx/ is a copy of shake-01 and is not used.
export const SHAKE_DIR = 'shake/';
export const SHAKE_POOL = ["shake-01.m4a","shake-02.m4a","shake-03.m4a","shake-04.m4a","shake-05.m4a","shake-06.m4a","shake-07.m4a","shake-08.m4a","shake-09.m4a","shake-10.m4a","shake-11.m4a","shake-12.m4a","shake-13.m4a","shake-14.m4a","shake-15.m4a","shake-16.m4a","shake-17.m4a"];
/** Which pool index to play: uniform over the pool but never `last` (null or undefined the first time); rand is Math.random or a stub in [0, 1). */
export function shakePick(pool, last, rand) {
  const n = pool.length;
  if (n <= 1) return 0;
  const skip = Number.isInteger(last) && last >= 0 && last < n;
  const k = Math.min(n - (skip ? 1 : 0) - 1, Math.floor(rand() * (n - (skip ? 1 : 0))));
  return skip && k >= last ? k + 1 : k;
}
export const sfxGain = (event, ui) => (!Object.hasOwn(SFX_FILES, event) || !sfxOn(ui) ? 0 : (SFX_QUIET.includes(event) ? SFX_QUIET_GAIN : 1) * sfxVolume(ui));
/** Whether any sound may play: the switch is on and the device does not ask for reduced motion. (The ringer switch is the OS's: Web Audio is muted by it on iOS.) */
export const sfxAllowed = ({ ui, reduced }) => sfxOn(ui) && !reduced;
/** Drop an event that played less than its gap ago (a double tap, a click after a press). */
export const sfxDue = (lastAt, event, now) => !(Number.isFinite(lastAt) && now - lastAt < (SFX_MIN_GAP_MS[event] ?? SFX_DEFAULT_GAP_MS));
/** True when both lists hold the same items in the same order (identity). A redraw that would put the same nodes where they already are must touch nothing:
 *  re-inserting a node restarts every CSS animation on it (#32 restart fix). */
export const sameSequence = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
/** The time a timer waits for a point inside a motion: base = that point at speed 1, in ms; spd = the --spd multiplier the animated element sees (app.js waitMotion reads it from the element). */
export const motionMs = (base, spd) => Math.round(base * (Number.isFinite(spd) && spd > 0 ? spd : 1));

// ====================================================================== recents strip --
// The row of mini tiles between the sort control and the search button: the newest play of each title, newest on the left,
// as tall as the sort control, only as many as fully fit, one tile per show or movie, tap opens, hold plays.
export const STRIP_GAP = 14;           // between tiles (v5.15, #47: was 8 px)
// The notch (v4.6, #28): the recents sit in a black 80% tab attached to the top edge between the sort and search buttons, wider at the
// top (the slanted ends), flat bottom with rounded corners, a Play button at its left end, then the tiles.
export const NOTCH_GAP = 24;           // v5.11.1 (#43): the most air between a corner button's round end and the notch's scoop (it was 6 px in 5.4.0)
export const NOTCH_BAND_MIN = 8;       // the thinnest black band along the top edge (the arcs run flat into its lower edge), ONE number: app.css --tb-min and index.html's inline .topband height carry the same 8 (a test holds the three equal). 8 px until 5.50.1; 4 px in 5.51.0 to 5.54.0 (#85, the owner asked for less) did not keep Safari's bar black on the owner's iPad (iOS 26's sampler: black 3 of 3 times at 6 px and above and 2 of 3 at 4 px), so it is 8 again (5.54.1). To try a thinner one: ?band=6 in a Safari tab, then change this number, --tb-min and the inline height together
// v5.18 (#50): the notch's two bottom corners have the corner buttons' own radius (half their height: --sb / 2 in CSS, notchRadius below), no longer a constant of their own (it was 26 px)
export const NOTCH_PAD = 16;           // inside the notch body, left and right (v5.4: the slanted ends are gone, the walls are the arcs around the buttons)
export const ROW_PAD = 8;              // the phone row's left padding
export const ROW_PAD_R = 16;           // ...and its right padding (v5.18, #50): the last recent stays clear of the bottom-right corner, which is now as round as the buttons
export const NOTCH_BELOW = 8;          // from the bottom of the tiles to the bottom of the notch (v5.21, #53: a floor; the notch is never shorter than the controls' bottom edge, see notchGeometry)
export const NOTCH_EXTRA = 0;          // v5.21 (#53): the notch hangs this much lower than the controls (8 px in 5.12 to 5.20, 40 in 5.4.0): none now, it ends level with them (the top padding went, so the body is 8 px shorter)
// v5.21 (#53): the most recent recents tile (the first, the one the Play triangle plays) has a gold ring and a two-layer glow. ONE source: CSS --latest-shadow is latestShadow() (a test holds them equal).
// The glow is a stack of box-shadows, each a gaussian (sigma = blur / 2), so it fades without an edge; reach = spread + blur px beyond the tile.
export const LATEST_RGB = '255,210,63';                // --sun, #ffd23f
export const LATEST_RING = 3;                          // px: the solid gold outline, round the tile, concentric with its corners (a box-shadow spread follows the border radius)
export const LATEST_GLOW = [                           // inner (tight, opaque), diffuse, wide and faint; every layer starts at the ring and fades outwards
  { blur: 6, spread: 4, alpha: 0.85 },                  // reaches 10 px: the tight glow, 5 to 7 px beyond the ring's outer edge before it is gone
  { blur: 22, spread: 8, alpha: 0.5 },                // reaches 30 px
  { blur: 30, spread: 6, alpha: 0.3 },                 // reaches 36 px: the faint tail
];
export const latestShadow = (rgb = LATEST_RGB) => [`0 0 0 ${LATEST_RING}px rgb(${rgb})`, ...LATEST_GLOW.map((l) => `0 0 ${l.blur}px ${l.spread}px rgba(${rgb},${l.alpha})`)].join(', ');
export const latestReach = (l) => l.spread + l.blur;   // how far a glow layer reaches beyond the tile's edge
/** Only the first recents tile is the latest (the newest play, the one the notch's Play triangle plays). */
export const isLatestTile = (i) => i === 0;
export const NOTCH_TOP_INSET = latestReach(LATEST_GLOW[0]);   // v5.21 (#53): 10 px, from the top strip's lower edge to the first tile: the tight glow's own reach (ring 3 px, then the glow fading out to 10), no more; it was 18 px of black (the tile row hung centred on the controls). The phone row keeps its 8 px
export const NOTCH_TILE_GROW = 0;      // ...and its tiles are as tall as the controls (80 px; they were 112 in 5.4.0), so the Play triangle, the tiles, the sort icon and the search glass share one centre line
/** (#78, 5.44.0) The Play triangle as it was drawn until 5.43.0: 'M7 4.5v15l13-7.5z' in a 24 box, 13 wide and 15 tall. */
export const PLAY_GLYPH = { x: 7, y: 4.5, w: 13, h: 15 };
/** (#78) ONE named value (owner, 2026-12-10): every Play triangle is drawn this share of its OWN width further LEFT inside its box, because the broad base at the left looks heavy. 0.2 of 13 units = 2.6 units. Change it here and nowhere else. */
export const PLAY_SHIFT = 0.2;
/** (#78) The growth (owner: "generally increasing their size within any container"): about 15 percent, in each container's own CSS. */
export const PLAY_GROW = 0.15;
/** The path of the Play icon in the icon table (app.js): 'M4.4 4.5v15l13-7.5z' at the default shift. */
export const playPath = (shift = PLAY_SHIFT) => 'M' + +(PLAY_GLYPH.x - shift * PLAY_GLYPH.w).toFixed(2) + ' ' + PLAY_GLYPH.y + 'v' + PLAY_GLYPH.h + 'l' + PLAY_GLYPH.w + '-' + PLAY_GLYPH.h / 2 + 'z';
export const NOTCH_PLAY = 72;          // the Play triangle's tap target (72 px wide, as tall as the tiles; no disc): invisible padding round the ink, so the target stays at least 44 px wide however close the glyph sits to the wall
// v5.15 (#47): the Play triangle sits close to the notch's wall and far from the first recent. Three spacings, measured from the triangle's INK (not its box), as tokens:
// v5.20 (#52): the owner found 5.15's 16 px too far left and asked for about 15% more to the right: 15% of the span from the wall to the first recent's left edge (NOTCH_PLAY_SPAN, 93 px: it does
// not change, so the recents stay where they are and the tile counts do not change), once, here. The triangle moves; the recents and the gaps between them do not.
export const NOTCH_PLAY_SPAN = 93;     // wall to the first recent's left edge = wall gap + triangle ink + triangle-to-recent gap (16 + 45 + 32 in 5.15 to 5.19; 30 + 36 + 27 now)
export const NOTCH_PLAY_SHIFT = Math.round(0.15 * NOTCH_PLAY_SPAN);   // 14 px
export const NOTCH_PLAY_WALL = 16 + NOTCH_PLAY_SHIFT;     // from the notch's wall to the triangle's left edge (39.5 px in 5.14, 16 in 5.15, 30 from 5.20 on: the left edge does not move in 5.25)
// v5.25 (#55): the owner asked for a smaller Play triangle ("reduce size of recent play button"): 20% smaller, once, here. The triangle's left edge stays NOTCH_PLAY_WALL from the wall, only its right
// side moves in; the recents stay where they are (the span above does not change), so the gap from the triangle to the first recent grows by the amount the triangle shrank.
export const NOTCH_PLAY_SHRINK = 0.2;
export const NOTCH_PLAY_ICON_BEFORE = 68;                                                  // the glyph's box in 5.12 to 5.24 (.stplay svg, px): a 36.8 x 42.5 px triangle plus its rounded 8.5 px stroke = 45 x 51 px of ink
export const NOTCH_PLAY_ICON_5_43 = Math.round(NOTCH_PLAY_ICON_BEFORE * (1 - NOTCH_PLAY_SHRINK));   // 54: the glyph's box in 5.25 to 5.43.0
// v5.44.0 (#78): the notch's triangle grows by PLAY_GROW like every other, but keeps the DRAWN position the owner approved (5.38.x, #65 and #71): its left edge stays NOTCH_PLAY_INK_KEPT px from the button's edge and only the right side
// moves out. The shift now lives inside the glyph (PLAY_SHIFT), so the glyph's box moves right by NOTCH_PLAY_TRANSLATE (.stplay svg translate) to put the drawn pixels back.
export const NOTCH_PLAY_ICON = Math.round(NOTCH_PLAY_ICON_5_43 * (1 + PLAY_GROW));   // 62: the glyph's box now (.stplay svg width and height in app.css); everything below follows from it
export const NOTCH_PLAY_INK_KEPT = 22.875;                                                  // the triangle's drawn left edge, px from the button's left edge, in 5.25 to 5.43.0 (6 + 3 + 1.5 + 12.375): it does not move
const PLAY_VIEWBOX = 24, PLAY_INK_UNITS = PLAY_GLYPH.w + 3, PLAY_INK_X0 = PLAY_GLYPH.x - PLAY_SHIFT * PLAY_GLYPH.w - 1.5;   // the ink: the (shifted) path's left edge less half the 3-unit stroke = 2.9 units (5.5 until 5.43.0), the path 13 wide, 15 tall, drawn with a 3 stroke
const PLAY_BTN_PAD = 6;                                                                    // the button's own side padding (the default 6 px): the glyph box is centred in the 60 px left between them, or starts at the left padding when it is wider (68 px: 6.0 measured from the button's edge; 54 px: 9.0)
const NOTCH_BOX_LEFT = PLAY_BTN_PAD + Math.max(0, (NOTCH_PLAY - 2 * PLAY_BTN_PAD - NOTCH_PLAY_ICON) / 2);   // 6: the 62 px box is wider than the 60 px between the button's paddings, so it starts at the left padding
export const NOTCH_PLAY_TRANSLATE = +(NOTCH_PLAY_INK_KEPT - NOTCH_BOX_LEFT - (PLAY_INK_X0 * NOTCH_PLAY_ICON) / PLAY_VIEWBOX).toFixed(2);   // 9.38 px: the glyph's box moves right (1.5 px until 5.43.0, which was its centroid's shift)
export const NOTCH_PLAY_INK = {                                                            // where the triangle's ink lies inside its 72 px button
  left: NOTCH_BOX_LEFT + NOTCH_PLAY_TRANSLATE + (PLAY_INK_X0 * NOTCH_PLAY_ICON) / PLAY_VIEWBOX,   // 22.87 (22.875 until 5.43.0: the same drawn edge)
  width: (PLAY_INK_UNITS * NOTCH_PLAY_ICON) / PLAY_VIEWBOX,                                // 45 at 68 px, 36 at 54, 41.33 at 62 (15% more)
  height: (15 + 3) * NOTCH_PLAY_ICON / PLAY_VIEWBOX,                                       // 51 at 68 px, 40.5 at 54, 46.5 at 62
};
export const NOTCH_PLAY_TILE = NOTCH_PLAY_SPAN - NOTCH_PLAY_WALL - NOTCH_PLAY_INK.width;   // from the triangle's right edge to the first recent (13.5 px in 5.14, 32 in 5.15, 18 in 5.20 to 5.24, 27 now: never less than STRIP_GAP, 14)
/**
 * The margins that put the Play button's ink `wall` px from the wall and `tile` px from the first recent, given the flex `gap` between the tiles and how far the row's own
 * padding already sits from the wall (`padFromWall`: 0 in the gap notch, whose box starts at the wall; 8 in the phone row). ml is negative: the button's transparent left slack reaches past the wall.
 */
export function playLayout(padFromWall = 0, gap = STRIP_GAP, wall = NOTCH_PLAY_WALL, tile = NOTCH_PLAY_TILE) {
  const slackR = NOTCH_PLAY - NOTCH_PLAY_INK.left - NOTCH_PLAY_INK.width;
  return { ml: wall - NOTCH_PLAY_INK.left - padFromWall, mr: tile - slackR - gap, lead: wall + NOTCH_PLAY_INK.width + tile };
}
/**
 * Where the notch goes, from the sort control (sr) and the search button (br) rects: 'gap' is the tab between them, attached to the top
 * edge; 'row' is the full-width fallback under the controls. room is the width the tiles may use in each case.
 */
export function notchGeometry(sr, br) {
  const a = notchArc(sr, br), left = a.x1, right = a.x2, w = Math.max(0, right - left);
  const fixed = playLayout().lead + NOTCH_PAD, rowFixed = playLayout(ROW_PAD).lead + ROW_PAD_R;   // before the first recent, then the right padding
  const h = sr.bottom - sr.top, tileH = h + NOTCH_TILE_GROW, rb = notchRadius(sr, br);
  // v5.21 (#53): the tiles sit NOTCH_TOP_INSET under the top strip's lower edge (a.tb), not centred on the controls. The notch ends NOTCH_BELOW under the tiles, but never above the controls' bottom edge
  // (+ NOTCH_EXTRA): the bottom corners are as round as the buttons (#50) and the scoops end on the controls' centre line, so the body is at least a corner radius below it.
  const tileTop = a.tb + NOTCH_TOP_INSET, height = Math.max(tileTop + tileH + NOTCH_BELOW, sr.bottom + NOTCH_EXTRA, a.cy + rb);
  const padBottom = height - tileTop - tileH;
  return {
    left, width: w, height, tileH, rowTileH: h, arc: a, tileTop, padBottom,
    playDy: 0,      // #65 (5.38): the Play triangle sits on the poster row's centre. Until 5.37 it stayed on the controls' centre line (#44), which put it a.cy + tileH / 2 - (height - padBottom) (8 px on the iPad) lower than the posters
    gapRoom: Math.max(0, w - fixed),
    rowWidth: br.right - sr.left, rowRoom: Math.max(0, br.right - sr.left - rowFixed),
  };
}
/**
 * A polygon with its corners rounded: pts = [[x, y], ...] clockwise, radii = one radius per vertex (0 = sharp). Each rounded corner is a
 * fillet sampled in `steps` segments. Returns the new point list (used as a clip-path polygon in px).
 */
/**
 * The scoop geometry shared by the notch's width and its outline (v5.11.1, #43). A scoop is a concave quarter circle concentric with a corner button's round end (centre
 * (cxL, cy) for the sort control, (cxR, cy) for the search button), radius R = the button radius + gap. Its far end is the TOP of that circle, where the tangent is
 * horizontal: the curve runs flat into the black band along the top edge with no corner, so the band's lower edge is exactly at tb = cy - R. The gap is as large as
 * `gmax` while the top band stays at least `tbmin` thick; where the buttons sit lower (the iPad status bar), the band gets thicker instead of the gap larger.
 */
export function notchArc(sr, br, gmax = NOTCH_GAP, tbmin = NOTCH_BAND_MIN) {
  const cy = (sr.top + sr.bottom) / 2, rL = (sr.bottom - sr.top) / 2, rR = (br.bottom - br.top) / 2, r0 = Math.max(rL, rR);
  const gap = Math.max(0, Math.min(gmax, cy - r0 - tbmin));
  const R = r0 + gap, cxL = sr.right - rL, cxR = br.left + rR;
  return { cy, R, gap, tb: cy - R, cxL, cxR, x1: cxL + R, x2: cxR - R };
}
/**
 * The NOTCH PART's outline as ONE closed path in px, for a clip-path: path() (v5.14, #46 and the owner's decision of 2026-12-09: the thin black strip along the top edge is a separate, static
 * element in index.html and is never animated; only this part drops in and out). It is the body between the two corner buttons down to `bottom`, rounded bottom corners (`rb`), whose top
 * runs on UP to the viewport's top edge between the two circle centres, so it overlaps the strip and slides in from under it (the strip is painted above it: the join is invisible at 1x, 2x and
 * 3x). The two scoops are the arcs of notchArc, tangent to the strip's lower edge (y = tb) at the top of each circle, so the curve disappears into the strip. sr and br are the two buttons'
 * rects (they share a row). One subpath: no seam.
 */
export const notchRadius = (sr, br) => Math.max(sr.bottom - sr.top, br.bottom - br.top) / 2;   // the corner buttons' own radius: half their height (their CSS height is --sb, a fully rounded pill and a circle)
export function notchPath(vw, sr, br, bottom, rb = notchRadius(sr, br)) {
  const a = notchArc(sr, br), { cy, R, cxL, cxR, x1, x2 } = a, yB = Math.max(0, a.tb);
  const r = Math.min(rb, Math.max(0, (x2 - x1) / 2), Math.max(0, bottom - cy), Math.max(0, (bottom - yB) / 2));   // never more than half the visible notch (under the strip), and never reaching up into the arcs (they end at cy)
  const f = (n) => Number(n.toFixed(2));
  const d = [`M${f(cxL)} 0H${f(cxR)}V${f(yB)}`, `A${f(R)} ${f(R)} 0 0 0 ${f(x2)} ${f(cy)}`, `V${f(bottom - r)}`, `A${f(r)} ${f(r)} 0 0 1 ${f(x2 - r)} ${f(bottom)}`,
    `H${f(x1 + r)}`, `A${f(r)} ${f(r)} 0 0 1 ${f(x1)} ${f(bottom - r)}`, `V${f(cy)}`, `A${f(R)} ${f(R)} 0 0 0 ${f(cxL)} ${f(yB)}`, 'Z'].join('');
  return { d, R, cy, cxL, cxR, x1, x2, bandBottom: yB, gap: a.gap, r };
}
export const LONGPRESS_MS = 450;       // the hold that plays
export const LONGPRESS_SLOP = 8;       // finger movement (px) that turns a hold into nothing
/** Every recents tile is the vertical 2:3 poster of its movie or show (#30), h tall; the kind no longer changes the shape. */
export const tileWidth = (_kind, h) => (h * 2) / 3;
/** How many of these tiles (kinds, newest first) fit whole into `width`, in order: the prefix that fits, 0 when nothing does. */
export function stripFit(kinds, h, width, gap = STRIP_GAP) {
  if (!(h > 0) || !(width > 0)) return 0;
  let used = 0, n = 0;
  for (const k of kinds) {
    const w = tileWidth(k, h), next = used + (n ? gap : 0) + w;
    if (next > width + 1e-6) break;
    used = next; n++;
  }
  return n;
}
/**
 * Which notch the controls leave room for (#30), from the screen alone, never from how many recents there are, so the notch has the same
 * shape and place with 0, 1 or 8 of them and nothing jumps when they load: 'gap' (the tab between the sort control and the search
 * button) when its tile room holds at least 2 tiles, else 'row' (the full-width second row under the controls).
 */
export const notchMode = (h, gapRoom, gap = STRIP_GAP) => (stripFit(['movie', 'movie'], h, gapRoom, gap) >= 2 ? 'gap' : 'row');
/**
 * The TV / Movies toggle (#31): the two ovals overlap by TAB_OVERLAP of their own end padding p, so the space between the labels with
 * neither selected is (2 - TAB_OVERLAP) * p and the neighbouring label stands (1 - TAB_OVERLAP) * p clear of a selected oval. At 1 the
 * label gap would equal the padding exactly but the neighbouring label would touch the selected oval; 0.5 keeps 50% of p clear.
 * With the pill's inner width `inner` and the label widths l1, l2: inner = (l1 + 2p) + (l2 + 2p) - TAB_OVERLAP * p, so
 * p = (inner - l1 - l2) / (4 - TAB_OVERLAP), clamped to [min, max].
 */
export const TAB_OVERLAP = 0.5;
export function tabPad(inner, l1, l2, min = 22, max = 64) {
  const p = (inner - l1 - l2) / (4 - TAB_OVERLAP);
  return Number.isFinite(p) ? Math.min(max, Math.max(min, p)) : min;
}
/** The tiles of the strip from the profile's recent entries: titles the catalogue still has, one per title. */
export function stripRows(state, hasTitle, max = CONTINUE_MAX) {
  return recentOf(state, Infinity).filter((r) => hasTitle(r.kind + ':' + r.id)).slice(0, max);
}
export const tileLabel = (kind, title) => `${title}, tap to open, hold for ${kind === 'movie' ? 'play and restart' : 'play, restart and random'}`;
/**
 * The long-press as a pure reducer. state: { phase: 'idle'|'down'|'fired'|'moved', x, y, t }.
 * events: down{x,y,t}, move{x,y}, timer{t} (the 450 ms timeout fired), up{t}, cancel{}.
 * Returns { state, effect } where effect is 'start' (down), 'fire' (play it, the timer ran out), 'fire-swallow' (the release came
 * after 450 ms before the timer ran: play it and ignore the click that follows), 'abort' (the hold ended with nothing: ring and
 * shrink reset), 'swallow' (the click that follows this release must be ignored) or 'tap' (a plain tap: let the click through).
 */
export function pressReducer(state, ev) {
  const st = state || { phase: 'idle' };
  switch (ev.type) {
    case 'down': return { state: { phase: 'down', x: ev.x, y: ev.y, t: ev.t }, effect: 'start' };
    case 'move':
      if (st.phase === 'down' && Math.hypot(ev.x - st.x, ev.y - st.y) > LONGPRESS_SLOP) return { state: { ...st, phase: 'moved' }, effect: 'abort' };
      return { state: st, effect: null };
    case 'timer':
      if (st.phase === 'down' && ev.t - st.t >= LONGPRESS_MS) return { state: { ...st, phase: 'fired' }, effect: 'fire' };
      return { state: st, effect: null };
    case 'up':
      if (st.phase === 'fired') return { state: { phase: 'idle' }, effect: 'swallow' };
      if (st.phase === 'moved') return { state: { phase: 'idle' }, effect: 'swallow' };
      if (st.phase === 'down') return { state: { phase: 'idle' }, effect: ev.t - st.t >= LONGPRESS_MS ? 'fire-swallow' : 'tap' };
      return { state: { phase: 'idle' }, effect: null };
    case 'cancel': return { state: { phase: 'idle' }, effect: st.phase === 'down' || st.phase === 'moved' ? 'abort' : null };
    default: return { state: st, effect: null };
  }
}

// ====================================================================== poster captions --
// A caption under a poster never breaks inside a word. The longest word sets the size (20 px, or the page's default, when it
// fits; else the largest 0.5 px step that makes it fit, down to a floor of 16 px); the words then wrap to at most 2 lines and
// a longer title is cut after a whole word with an ellipsis. Pure: widths are measured by the page at the default size
// (`base`) in one batch and scale linearly with the font size.
export const CAP_FLOOR = 16;
export const CAP_STEP = 0.5;
export const CAP_LINES = 2;
/** Greedy line breaking between words only: returns the number of words on each line. A word wider than the box sits alone. */
export function wrapLines(widths, spaceW, boxW) {
  const lines = [];
  let used = 0, count = 0;
  for (const w of widths) {
    if (count && used + spaceW + w > boxW + 1e-6) { lines.push(count); used = 0; count = 0; }
    used += (count ? spaceW : 0) + w; count++;
  }
  if (count) lines.push(count);
  return lines;
}
/**
 * {size, shown, truncated, fits} for a caption. widths: each word's width at `base` px; spaceW and ellW likewise (the width
 * of a space and of the ellipsis). size is base unless the longest word is wider than boxW; then it is the largest multiple
 * of `step` that fits, never below `floor` (fits is false when even the floor is too wide: the word stays whole and is clipped
 * by the box rather than broken). shown is how many leading words to keep; the ellipsis follows the last kept word.
 */
export function fitCaption({ widths, spaceW, ellW, base, boxW, floor = CAP_FLOOR, step = CAP_STEP, maxLines = CAP_LINES }) {
  const n = widths.length;
  if (!n || !(boxW > 0) || !(base > 0)) return { size: base, shown: n, truncated: false, fits: true };
  const sizeFor = (wide) => (wide > boxW ? Math.min(base, Math.max(floor, Math.floor(((base * boxW) / wide) / step + 1e-9) * step)) : base);
  const widest = (ws, k) => Math.max(...ws) * k;
  let size = sizeFor(Math.max(...widths));
  const k = size / base, w = widths.map((x) => x * k), sp = spaceW * k, el = ellW * k;
  if (wrapLines(w, sp, boxW).length <= maxLines) return { size, shown: n, truncated: false, fits: widest(w, 1) <= boxW + 1e-6 };
  // keep as many words as fit in maxLines with the ellipsis on the last one; prefer a cut whose last word plus the ellipsis fits
  // the box at the floor, so the ellipsis is not clipped off a long last word (fall back to the longest cut if none does)
  let keep = 0, fallback = 0;
  for (let c = n - 1; c >= 1; c--) {
    const part = w.slice(0, c); part[c - 1] += el;                      // the ellipsis sticks to the last kept word
    if (wrapLines(part, sp, boxW).length > maxLines) continue;
    if (!fallback) fallback = c;
    const last = widths[c - 1] + ellW;
    if (Math.max(...widths.slice(0, c - 1), last) * (sizeFor(Math.max(...widths.slice(0, c - 1), last)) / base) <= boxW + 1e-6) { keep = c; break; }
  }
  keep = keep || fallback || 1;
  // the kept words plus the ellipsis must fit too: shrink (never below the floor) rather than let the last word overflow
  const kept = widths.slice(0, keep); kept[keep - 1] += ellW;
  size = Math.min(size, sizeFor(Math.max(...kept)));
  return { size, shown: keep, truncated: true, fits: (Math.max(...kept) * size) / base <= boxW + 1e-6 };
}

// ====================================================================== playback positions (v4.0) --
// The player records where each file stopped as the state entry pos:<file path> = { t, d } (whole seconds in, whole seconds long).
export const POS_STARTED_S = 10;      // started: at least this many seconds in
export const POS_FINISH_RATIO = 0.95; // finished: this far through ...
export const POS_FINISH_TAIL_S = 60;  // ... or this close to the end
export const POS_EVERY_S = 10;        // written every this many seconds of playing time
export const RESUME_BACK_S = 3;       // a resume starts this much before the stop point
export const BAR_MIN = 0.06;          // a started item always shows at least this much bar
const secs = (x) => (Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
export const posValue = (t, d) => ({ t: secs(t), d: secs(d) });
export const posStarted = (t) => secs(t) >= POS_STARTED_S;
export const posFinished = (t, d) => { const T = secs(t), D = secs(d); return D > 0 && (T >= POS_FINISH_RATIO * D || D - T <= POS_FINISH_TAIL_S); };
/** Is it time for the next periodic write? lastT is the position at the last write (null: none yet). */
export const posDue = (lastT, t, every = POS_EVERY_S) => lastT === null || lastT === undefined || Math.abs(t - lastT) >= every;
/**
 * What to write for a file the player is leaving or pausing: null (nothing), or { finished, pos }.
 * Finished: the played mark is written too and the position resets to 0 with the duration kept (so a finished file is never
 * offered as unfinished and its duration stays known). Not started and nothing stored: nothing is written.
 */
export function posToWrite(t, d, hadPos = false) {
  if (!(secs(d) > 0)) return null;
  if (posFinished(t, d)) return { finished: true, pos: posValue(0, d) };
  if (!posStarted(t) && !hadPos) return null;
  return { finished: false, pos: posValue(t, d) };
}
const livePos = (state, path) => {
  const e = state[posEntryKey(path)];
  return e && e.v && typeof e.v === 'object' && Number.isFinite(e.v.t) && Number.isFinite(e.v.d) ? { t: e.v.t, d: e.v.d, at: e.at } : null;
};
/**
 * The state of one file: { status: 'none'|'unfinished'|'finished', t, d, at, frac }.
 * unfinished = started and not finished (by its position). finished = the played mark is set (or the position says so).
 * A played mark with no position counts as finished (older history). frac is the bar fill, 0 to 1.
 */
export function fileProgress(state, path) {
  const pos = livePos(state, path), pl = state[playedEntryKey(path)];
  const played = !!pl && pl.v === true;
  if (pos && posStarted(pos.t) && !posFinished(pos.t, pos.d)) {
    return { status: 'unfinished', t: pos.t, d: pos.d, at: pos.at, frac: Math.min(1, Math.max(BAR_MIN, pos.d > 0 ? pos.t / pos.d : 0)) };
  }
  if (played || (pos && posFinished(pos.t, pos.d) && posStarted(pos.t))) return { status: 'finished', t: 0, d: pos ? pos.d : 0, at: pos ? pos.at : pl.at, frac: 1 };
  return { status: 'none', t: pos ? pos.t : 0, d: pos ? pos.d : 0, at: pos ? pos.at : 0, frac: 0 };
}
/** Where the player starts: an explicit t wins; else the saved position minus RESUME_BACK_S when resuming an unfinished file. */
export function startAt(linkT, resume, prog) {
  if (linkT !== null && linkT !== undefined && linkT > 0) return linkT;
  if (resume && prog && prog.status === 'unfinished') return Math.max(0, prog.t - RESUME_BACK_S);
  return 0;
}
/** 750 -> '12:30', 3725 -> '1:02:05'. */
export function clock(sec) {
  const n = secs(sec), h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = n % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
}
const movieFiles = (rec) => rec.files.map((f) => f.path);
/**
 * Resume target: { path, t, mode: 'resume'|'next'|'start', season, ep } (season and ep index a show episode).
 *  movie: its unfinished file (the most recent when several), else its first file from 0.
 *  show:  the unfinished episode whose position was written last, at its t; else the episode after the most recently
 *         finished one (the first not yet played when that was the last), from 0; else episode one from 0.
 */
export function resumeTarget(kind, rec, state) {
  if (kind === 'movie') {
    let best = null;
    for (const p of movieFiles(rec)) { const pr = fileProgress(state, p); if (pr.status === 'unfinished' && (!best || pr.at > best.at)) best = { path: p, t: pr.t, at: pr.at }; }
    return best ? { path: best.path, t: best.t, mode: 'resume' } : { path: rec.files[0].path, t: 0, mode: 'start' };
  }
  let best = null, lastDone = null;
  rec.seasons.forEach((se, si) => se.episodes.forEach((ep, ei) => {
    const pr = fileProgress(state, ep.path);
    if (pr.status === 'unfinished' && (!best || pr.at > best.at)) best = { path: ep.path, t: pr.t, at: pr.at, season: si, ep: ei };
    const pl = state[playedEntryKey(ep.path)];
    if (pr.status === 'finished' && pl && pl.v === true && (!lastDone || pl.at > lastDone.at)) lastDone = { at: pl.at, season: si, ep: ei };
  }));
  if (best) return { path: best.path, t: best.t, mode: 'resume', season: best.season, ep: best.ep };
  const order = rec.seasons.flatMap((se, si) => se.episodes.map((ep, ei) => ({ path: ep.path, season: si, ep: ei })));
  if (lastDone) {
    const i = order.findIndex((o) => o.season === lastDone.season && o.ep === lastDone.ep);
    const nx = order[i + 1] || order.find((o) => fileProgress(state, o.path).status !== 'finished') || order[0];
    return { path: nx.path, t: 0, mode: 'next', season: nx.season, ep: nx.ep };
  }
  return { path: order[0].path, t: 0, mode: 'start', season: order[0].season, ep: order[0].ep };
}
/** The paths of a title with an unfinished position. */
export const unfinishedPaths = (rec, state) =>
  (rec.files ? movieFiles(rec) : allEpisodes(rec).map((e) => e.path)).filter((p) => fileProgress(state, p).status === 'unfinished');
/** The rows of the long-press menu, in order: Random exists only for a TV tile. */
export const menuOptions = (kind) => (kind === 'show' ? ['play', 'restart', 'random'] : ['play', 'restart']);
export const MENU_LABEL = { play: 'Play', restart: 'Restart', random: 'Random' };
/** A just-opened menu ignores "dismiss" signals for this long: on a real iPad the finger is still down, and the opening itself
 *  (the scroll lock, the new layer under the finger, the release) can raise scroll, pointer and touch events that are not a dismissal. */
export const MENU_GUARD_MS = 600;
export const MENU_SCROLL_PX = 6;
/** Should this event close the open long-press menu? st = { openedAt, pointerId, scrollY } (taken when it opened);
 *  ev = { type: 'pointerdown' | 'touchmove' | 'wheel' | 'scroll', t, pointerId, scrollY }. Inside the guard window: never. The finger
 *  that opened the menu never closes it. A scroll closes it only when the page actually moved. */
export function shouldCloseMenu(st, ev) {
  if (ev.t - st.openedAt < MENU_GUARD_MS) return false;
  if (ev.type === 'pointerdown' && st.pointerId != null && ev.pointerId === st.pointerId) return false;
  if (ev.type === 'scroll') return Math.abs(ev.scrollY - st.scrollY) > MENU_SCROLL_PX;
  return true;
}
/** Where a menu of height mh anchored to a tile (rect) goes: below, flipping above when it would leave the viewport; 8 px inside the edges. */
export function menuPosition(rect, mw, mh, vw, vh, edge = 8, gap = 10) {
  let top = rect.bottom + gap;
  if (top + mh > vh - edge) top = rect.top - gap - mh;
  top = Math.min(Math.max(top, edge), Math.max(edge, vh - edge - mh));
  const left = Math.min(Math.max(rect.left + rect.width / 2 - mw / 2, edge), Math.max(edge, vw - edge - mw));
  return { top, left, flipped: rect.bottom + gap + mh > vh - edge };
}

// ------------------------------------------------------------ sort control menu and pull to refresh (v5.3, #34) --
/**
 * The sort pop-out: every mode, in order, each with its key and label, and the current one marked. (Before v5.3 the current mode was left
 * out of the list; the closed control now shows only its icon, so the list is where the names are, the chosen one included.)
 */
export const sortMenuModel = (defs, curKey) => defs.map(([key, label]) => ({ key, label, selected: key === curKey }));

/**
 * Pull to refresh. The reload fires when the FINGER has gone PULL_FIRE px, which the indicator shows by turning "ready" a little before the
 * release. A touch that has moved PULL_START px has chosen its direction (pullAxis).
 */
export const PULL_FIRE = 150, PULL_START = 10;
export const pullReady = (dy) => dy >= PULL_FIRE;
/** Which way a touch is going once it has moved PULL_START px: 'v' (down: a pull), 'h' (a swipe: leave it alone), 'up' (scrolling), '' (not decided yet). */
export const pullAxis = (dx, dy) => {
  if (Math.hypot(dx, dy) < PULL_START) return '';
  if (Math.abs(dx) > Math.abs(dy)) return 'h';
  return dy > 0 ? 'v' : 'up';
};
// ---- pull to refresh, the conventional one (v5.14, #46): a small thin grey-white 12-spoke spinner, no disc, no colour, no text. It does not move and does not scale: it appears centred under the top chrome once the pull passes a
// small dead zone, its opacity grows with the pull, released past the threshold it spins steadily (linear) until the reload, released short it fades out. Nothing else on the page moves.
export const PULL_SIZE = 28;          // the spinner's size, px
export const PULL_DEAD = 24;          // px of pull before anything shows
export const PULL_MIN = 80;           // no pull may fire from less than this (a stray swipe); PULL_FIRE is above it
export const PULL_SPIN_MS = 500;      // how long the spinner is seen spinning before the reload is asked for, at speed 1
/** The spinner for a pull of dy px: { opacity, ready }. opacity runs from 0 at PULL_DEAD to 1 at PULL_FIRE (rounded to 0.001); ready = the threshold is reached. */
export function pullFrame(dy) {
  const o = Number.isFinite(dy) ? Math.min(1, Math.max(0, (dy - PULL_DEAD) / (PULL_FIRE - PULL_DEAD))) : 0;
  return { opacity: Math.round(o * 1000) / 1000, ready: pullReady(dy) };
}
/** May a pull start here? Only on the Home view, scrolled to the very top, with nothing else going on; never from a control or the notch. */
export const pullMayStart = ({ view, scrollY, menuOpen, searchOpen, holding, onControl }) =>
  view === 'home' && scrollY <= 0 && !menuOpen && !searchOpen && !holding && !onControl;

// ------------------------------------------------------------ the grown-ups sheet (v5.3.1, #40) --
/** The one way in: type or bookmark `<origin>/#grownups`. No button anywhere shows it. */
export const GROWNUPS_HASH = '#grownups';
/** Sound level of the profile's pref:ui: 0 loud, 1 quiet, 2 off. (Missing prefs: loud, the default.) */
export const SFX_LEVELS = [[1, 'Loud'], [0.5, 'Quiet'], [0, 'Off']];
export const sfxLevelOf = (ui) => (!sfxOn(ui) ? 2 : sfxVolume(ui) < 1 ? 1 : 0);
export const withSfxLevel = (ui, level) => (level === 2 ? withSfxPref(ui, { on: false }) : withSfxPref(ui, { on: true, vol: SFX_LEVELS[level] ? SFX_LEVELS[level][0] : 1 }));

// ====================================================================== child-proof touch (v5.6, #37) --
// Small hands: a second finger, a palm, a pinch, a mash of taps, a long press, an edge swipe back, a long time away. Every decision is a pure function here;
// app.js initGuard() only listens and calls them. The honest limit: a web page cannot stop the system gestures (the home-bar swipe, the app switcher, the
// notification shade). Guided Access (Settings, Accessibility) is the real mitigation; this layer removes everything a page CAN remove.
/** The strictest viewport iOS will take: no scaling asked for. (iOS 10 and later ignores user-scalable=no for pinch; touch-action and the gesture events do that work.) */
export const VIEWPORT_META = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
/** The same viewport with a different initial-scale: swapping it in and back out makes iOS re-lay out at scale 1, the way a programmatic zoom reset works. */
export const VIEWPORT_NUDGE = 'width=device-width, initial-scale=1.0001, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
export const ZOOM_EPS = 1.02;             // visualViewport.scale above this is a zoomed-in page (1.0 plus a little for rounding)
export const MASH_MS = 350;               // after one navigation tap is accepted, the next is dropped for this long
export const PALM_RADIUS = 46;            // a touch contact radius (px) above this is a palm or a fist, not a finger (a finger is about 10 to 25)
export const RETURN_HOME_MS = 180000;     // away from the page this long (hidden, locked, another app): coming back lands on Home
/** Is the page pinched in? scale is visualViewport.scale (1 when it is not there). */
export const isZoomed = (scale) => Number.isFinite(scale) && scale > ZOOM_EPS;
/** The mashing lock: true when a navigation tap may go through, false when it lands within MASH_MS of the last accepted one. last is null before the first. */
export const mashDue = (last, now, ms = MASH_MS) => last == null || !Number.isFinite(last) || now - last >= ms || now < last;
/** A contact that big is a palm or a fist: radiusX and radiusY come from a Touch (0 where the browser reports nothing, which is never a palm). */
export const isPalm = (rx, ry, max = PALM_RADIUS) => (Number.isFinite(rx) && rx > max) || (Number.isFinite(ry) && ry > max);
/**
 * The one-primary-finger rule. The first finger down is the primary; a second one down while it is still down marks the whole gesture `multi`, and a multi
 * gesture never counts as a tap (its click is dropped). `multi` is kept after the fingers lift so the click that follows can still see it, and clears when
 * the next first finger lands. ev = { type: 'down' | 'up' | 'cancel', id, primary? }. A down with `primary` (PointerEvent.isPrimary) starts the state afresh: a primary touch
 * begins only when no other touch is active, so an id still in `ids` is stale (a touch that never reached pointerup) and would otherwise make every later tap `multi`.
 * `palm` is separate from `multi`: ev = { type: 'palm', on, first } comes from touchstart (on: a changed touch is a palm; first: every touch now down is new, so this is
 * a first finger). A first finger sets `palm` to `on`, any later finger only raises it, and nothing else touches it, so the order of pointerdown and touchstart does not matter.
 * While `palm` is set the click that follows is dropped, wherever it lands.
 */
export const touchState = () => ({ ids: [], multi: false, palm: false });
export function touchStep(s, ev) {
  if (ev.type === 'palm') return { ids: s.ids, multi: s.multi, palm: ev.first ? !!ev.on : s.palm || !!ev.on };
  if (ev.type === 'down') {
    if (ev.primary) return { ids: [ev.id], multi: false, palm: s.palm };
    if (s.ids.includes(ev.id)) return s;
    return s.ids.length === 0 ? { ids: [ev.id], multi: false, palm: s.palm } : { ids: [...s.ids, ev.id], multi: true, palm: s.palm };
  }
  return { ids: s.ids.filter((i) => i !== ev.id), multi: s.multi, palm: s.palm };
}
export const tapAllowed = (s) => !s.multi;
/** Coming back to the page after hiddenAt (ms, null when it was not hidden): go Home when it was away RETURN_HOME_MS or longer and is not already there. */
export const shouldReturnHome = (hiddenAt, now, onHome, ms = RETURN_HOME_MS) => hiddenAt != null && Number.isFinite(hiddenAt) && now - hiddenAt >= ms && !onHome;
/**
 * The history anchor. A page opened from a link has nothing before it in history, so an edge swipe back on Home would leave the app (in Safari: to the previous
 * site). At start the first entry is marked { i: 0, anchor: true } and the page's own entry is pushed after it as { i: 1 }. 'seed' = do that; 'bounce' = the user
 * has just gone back onto the anchor: go forward again, stay put; 'none' = nothing to do.
 */
export function anchorAction(state, isPopstate) {
  if (state && state.anchor === true) return isPopstate ? 'bounce' : 'none';
  if (!isPopstate && !(state && typeof state.i === 'number')) return 'seed';
  return 'none';
}

// ====================================================================== the notch only exists with recents (v5.12, #44) --
// "Recents" is what writes one: the first `play` event of a video in the player (app.js recordPlayed), with no minimum watched time, from any start (a tap, a resume, the random
// button, a shake); so the notch shows exactly when the profile has one entry whose title the catalogue still has (stripRows). With none there is no notch, no body, no arcs.
export const notchShouldShow = (nRecents) => Number.isFinite(nRecents) && nRecents > 0;
/**
 * What the notch does when the recents change or a route returns. `shown` is what the Home screen last drew, `wants` is notchShouldShow now, `atHome` whether the Home screen is
 * the visible view. Away from Home nothing is drawn and nothing changes (`shown` is kept), so the first play's recent, written while the player is open, makes the notch DROP IN
 * when the app next returns to Home; recents that were already there at load enter once, at the first Home draw; later returns find it drawn and do nothing; recents that
 * vanish while on Home make it slide out. event: 'enter' | 'exit' | 'none'.
 */
export function notchStep(shown, wants, atHome) {
  if (!atHome) return { shown, event: 'none' };
  if (wants && !shown) return { shown: true, event: 'enter' };
  if (!wants && shown) return { shown: false, event: 'exit' };
  return { shown: wants, event: 'none' };
}
// ====================================================================== top-row glyph alignment (v5.12, #44) --
/**
 * One optical centre line for the glyphs of the top row (sort icon, arrow, Play triangle, magnifying glass). Each item is { id, cy } where cy is the glyph's INK centroid
 * (page px, measured from rendered pixels: for the magnifier the heavy lens pulls it up and left of its box, for the triangle it sits nearer the base); the shift that puts
 * the centroid on `line` is line - cy. Returns { id: shift } rounded to 0.01 px.
 */
export function alignShifts(items, line) {
  const out = {};
  for (const { id, cy } of items) out[id] = Math.round((line - cy) * 100) / 100;
  return out;
}
/** The residual of each glyph after its shift is applied (page px: cy + shift - line), for the check script and its test. */
export function alignResidual(items, shifts, line) {
  const out = {};
  for (const { id, cy } of items) out[id] = Math.round((cy + (shifts[id] ?? 0) - line) * 100) / 100;
  return out;
}
/**
 * The vertical shifts (px, positive = down) that put each top-row glyph's ink centroid on the row's centre line, measured from rendered pixels by
 * claudedocs/research/2026-12-09-glyph-align (align.mjs renders, align.py measures, alignShifts computes). The CSS carries the same numbers (a test compares them).
 * The magnifier's 3.05 px is the up-shift #34 gave it, taken back on the vertical axis only: the row line is now the one rule; its left shift stays.
 */
/** (#85, 5.51.0) The sort control's glyphs are re-measured: az (the A over the Z), calendar, star, hourglass and list are each moved so their ink centroid sits on the centre line (the star's -1.18 is unchanged); triAsc and triDesc: the direction triangle's centroid, which lies 3.37 px below the middle of its box when it points up and as far above it when it points down, is put on the line too, so the up triangle sits higher and the down triangle lower (the direction the owner asked for in #70). The values were measured by claudedocs/research/2026-12-10-sort-polish/shots.mjs (each svg rasterized at 8x). Until 5.50.1 this table held book, arrowAsc (-0.7) and arrowDesc (-0.8). */
export const GLYPH_SHIFT = { az: -1.42, calendar: 0.63, star: -1.18, hourglass: 0.06, list: 0.06, triAsc: -3.37, triDesc: 3.37, search: -2.02, play: 0 };   // search: the vertical part of the magnifier's BASE translate (5.38, #65); #71's nudge is added on top, see SEARCH_GLYPH
/** (#85) The horizontal nudge (px, positive = right) that makes the ink of every label glyph sit about 15 px from the divider, as the direction triangle does: A-Z and the hourglass are narrow, so their ink was 19.1 and 18.0 px from the divider (the triangle's 13.1); the star was 12.1. The ink-to-divider gap and the ink-to-round-end space always add up to the same number, so one rule evens both. */
export const GLYPH_NUDGE_X = { az: 4, calendar: 0, star: -3, hourglass: 3, list: 0, tri: 2 };
/**
 * The magnifier (v5.38, #65: "reduce size of magnifying glass symbol and move up and to the left"). It is 20% smaller, once (54 to 43 px, the stroke scales with the viewBox), and its RING (the heavy end;
 * the handle weighs less) sits `ringDx`, `ringDy` px from the middle of its 80 px button: 8 left and 7 up (4.7 and 3.1 in 5.37). The CSS translate is the difference between that and where the viewBox
 * leaves the ring (measured in WebKit by claudedocs/research/2026-12-10-recents-play-and-search/glyphs.mjs); the button, its tap target and the open bar do not change.
 */
export const SEARCH_GLYPH = { size: 43, sizeBefore: 54, ringDx: -2, ringDy: -3, ringDx65: -8, ringDy65: -7, shiftX: -4.24, shiftY: -2.02, smidge: 2, nudgeX: 3, nudgeY: 2 };
// #71 (5.39.1): "now the magnifying glass is too far up and to the left. two smidges down and three to the right for it". A smidge is 2 px at the 43 px glyph (2/43 of its size); the nudge is added to the
// base translate (shiftX, shiftY) by one CSS offset shared by the closed and the open button. Ring from the button's centre now: ringDx65 + 3 smidges = -2, ringDy65 + 2 smidges = -3. To nudge again, change one number.

// ====================================================================== footer toggle 20% smaller, notch fading to 80% (v5.13, #45) --
/** The TV Shows / Movies toggle is drawn at this fraction of its v5.12 size: CSS `--ts` (in :root) scales its height, label, emoji, padding and width cap together (a test compares them). */
export const TOGGLE_SCALE = 0.8;
/** The notch is fully opaque (alpha 1) at its top, where it joins the black top band, and this opaque at its bottom edge (CSS `--notch-a`, a test compares them). */
export const NOTCH_ALPHA_BOTTOM = 0.8;

// ====================================================================== a refresh is calm (v5.13, #45) --
// A pull to refresh (or the boot watchdog's reload) is not a launch: the page must come back still, fully drawn, with no intro and no sound. The flag lives in sessionStorage, which a
// reload keeps and a cold launch from the icon or a first visit does not. It is set just before location.reload(), read once at boot and cleared by the read.
export const CALM_KEY = 'km.v1.calm';          // the same literal is written by index.html (the watchdog and window.__kmRefresh), which cannot import this file
export const CALM_WINDOW_MS = 60000;           // a flag older than this is a stale leftover (the reload never happened), not a refresh
/** Set the flag (the time) before a reload. store = sessionStorage. true when it was written. */
export function markRefresh(store, now) {
  try { store.setItem(CALM_KEY, String(now)); return true; } catch { return false; }
}
/** Read the flag once and clear it: true only when it was set within CALM_WINDOW_MS before `now`. A second call returns false. */
export function takeRefresh(store, now) {
  let v = null;
  try { v = store.getItem(CALM_KEY); store.removeItem(CALM_KEY); } catch { return false; }
  const t = Number(v);
  return v != null && v !== '' && Number.isFinite(t) && now - t >= 0 && now - t <= CALM_WINDOW_MS;
}
// The footer toggle's pop-in (v5.17, #49): only on a first load. index.html's head script asks this same question (a peek at the calm flag, never clearing it) before the first paint and sets html[data-pop="wait"].
export const TOGGLE_POP_DELAY_MS = 250;        // after the first screen is on, the toggle pops (real time, not scaled by --spd: it is a pause, not an animation)
export const TOGGLE_POP_FAILSAFE_MS = 3000;    // after the first paint, the toggle is never hidden longer than this
export function togglePopWanted(store, now) {
  try {
    const v = store.getItem(CALM_KEY), t = Number(v);
    return !(v != null && v !== '' && Number.isFinite(t) && now - t >= 0 && now - t <= CALM_WINDOW_MS);   // a pull or watchdog reload (calm) comes back with the toggle simply there
  } catch { return true; }                      // no storage: the intro plays, so the pop does too
}
/** The attribute after a reveal is asked for: only a waiting toggle changes ('go' = the pop, 'plain' = the fail-safe fade); once shown it never animates again (tab switches, pages, bfcache). */
export const togglePopNext = (current, kind) => (current === 'wait' && (kind === 'go' || kind === 'plain') ? kind : current);
/** Calm applies only when the reload lands on Home: a detail page has its own entrance and its elements keep their animation rules. */
export const calmRoute = (hash) => !hash || hash === '#' || hash === '#/' ;

// ====================================================================== wobble: tilt and shake (v5.14, #38) --
// The device's motion sensors make the posters lean a few degrees as the iPad is tilted (tilt) and play a surprise when it is shaken (shake). Both are OFF until a grown-up turns them on in the
// #grownups sheet, because iOS asks for permission (from a tap) and serves the sensors only to a secure page (https, or localhost). Every decision here is a pure function; app.js listens,
// calls them and writes two CSS variables. Readings are never logged, stored or sent anywhere: they live in two small state objects that are replaced on every sample.
export const WOBBLE_PREF = 'wobble';                                   // member of pref:ui: 0 off, 1 tilt, 2 tilt and shake
export const WOBBLE_LEVELS = ['Off', 'Tilt', 'Tilt and shake'];
export const wobbleOf = (ui) => { const v = uiObj(ui)[WOBBLE_PREF]; return v === 1 || v === 2 ? v : 0; };
export const withWobble = (ui, level) => ({ ...uiObj(ui), [WOBBLE_PREF]: level === 1 || level === 2 ? level : 0 });
/** Can this page get motion readings at all? A secure context and the two event types. (iOS additionally wants a permission, see needsMotionPermission.) */
export const motionCapable = ({ isSecureContext, hasOrientation, hasMotion }) => !!isSecureContext && !!hasOrientation && !!hasMotion;
/** iOS 13+ puts the permission on a static requestPermission() of the event constructor; other engines have none and need none. */
export const needsMotionPermission = (Ctor) => !!Ctor && typeof Ctor.requestPermission === 'function';

// ---- tilt
export const TILT_MAX_DEG = 4;            // the posters lean at most this far
export const TILT_GAIN = 0.15;            // degrees of lean per degree the device is tilted (a 27 degree tilt reaches the maximum)
export const TILT_SMOOTH = 0.2;           // low pass: each sample moves the output this fraction of the way (0.15 to 0.25 is calm without lag)
export const TILT_REST_RATE = 0.004;      // the resting angle follows the device this slowly, so a device held at an angle settles to level in a few seconds and only changes lean
/** Device angles to screen axes. beta is front-back tilt, gamma left-right (both degrees, in the device frame); angle is screen.orientation.angle (0, 90, 180, 270). Returns { x, y }: x positive = leaning right on screen, y positive = top away. */
export function orientAxes(beta, gamma, angle = 0) {
  const b = Number.isFinite(beta) ? beta : 0, g = Number.isFinite(gamma) ? gamma : 0;
  switch (((Math.round(angle / 90) % 4) + 4) % 4) {
    case 1: return { x: b, y: -g };
    case 2: return { x: -g, y: -b };
    case 3: return { x: -b, y: g };
    default: return { x: g, y: b };
  }
}
export const tiltState = () => ({ init: false, rx: 0, ry: 0, x: 0, y: 0 });
/** One sample. The lean is the device's angle relative to a slowly following rest angle, scaled, clamped to TILT_MAX_DEG, then low-passed. The first sample sets the rest angle (lean 0). Returns a new state; s is not changed. */
export function tiltStep(s, beta, gamma, angle = 0) {
  const a = orientAxes(beta, gamma, angle);
  if (!s.init) return { init: true, rx: a.x, ry: a.y, x: 0, y: 0 };
  const rx = s.rx + (a.x - s.rx) * TILT_REST_RATE, ry = s.ry + (a.y - s.ry) * TILT_REST_RATE;
  const cl = (v) => Math.max(-TILT_MAX_DEG, Math.min(TILT_MAX_DEG, v));
  const tx = cl((a.x - rx) * TILT_GAIN), ty = cl((a.y - ry) * TILT_GAIN);
  return { init: true, rx, ry, x: s.x + (tx - s.x) * TILT_SMOOTH, y: s.y + (ty - s.y) * TILT_SMOOTH };
}
/** Is the lean allowed right now? mode is wobbleOf (1 or 2 means tilt); mv is the motion scale (0 = reduced motion). */
export const tiltAllowed = ({ mode, mv, hidden, playing, searchOpen, menuOpen, sheetOpen }) => mode >= 1 && mv > 0 && !hidden && !playing && !searchOpen && !menuOpen && !sheetOpen;

// ---- shake
export const SHAKE_MS2 = 25;              // a peak is a reading of at least this much acceleration (m/s2, gravity removed): a hard shake, well above carrying or tapping
export const SHAKE_PEAKS = 3;             // this many peaks...
export const SHAKE_WINDOW_MS = 800;       // ...within this long make a shake
export const SHAKE_GAP_MS = 80;           // readings closer than this belong to the same swing: one peak
export const SHAKE_COOLDOWN_MS = 10000;   // after a shake fires, the next one is ignored for this long
export const SHAKE_TOUCH_QUIET_MS = 1500; // never within this long of a touch: a child holding and jostling the iPad is not shaking it on purpose
/** The acceleration of one devicemotion event, in m/s2 with gravity removed: the length of `acceleration` when the device gives it, else |length of accelerationIncludingGravity - 9.81|, else 0. */
export function shakeMagnitude(accel, accelG) {
  const len = (a) => (a && [a.x, a.y, a.z].every((v) => typeof v === 'number' && Number.isFinite(v)) ? Math.hypot(a.x, a.y, a.z) : null);
  const a = len(accel); if (a !== null) return a;
  const g = len(accelG); return g !== null ? Math.abs(g - 9.81) : 0;
}
export const shakeState = () => ({ peaks: [], lastPeak: -Infinity, lastFire: -Infinity });
/** One reading (mag in m/s2 at time now in ms). Returns { state, fire }. fire is true once per shake, when the third peak lands inside the window and the cooldown is over; the peaks are then forgotten. */
export function shakeStep(s, mag, now) {
  let peaks = s.peaks.filter((t) => now - t <= SHAKE_WINDOW_MS), lastPeak = s.lastPeak;
  if (Number.isFinite(mag) && mag >= SHAKE_MS2 && now - lastPeak >= SHAKE_GAP_MS) { peaks = [...peaks, now]; lastPeak = now; }
  if (peaks.length >= SHAKE_PEAKS) {
    if (now - s.lastFire >= SHAKE_COOLDOWN_MS) return { state: { peaks: [], lastPeak, lastFire: now }, fire: true };
    return { state: { peaks: [], lastPeak, lastFire: s.lastFire }, fire: false };          // inside the cooldown: the swing is spent, nothing fires
  }
  return { state: { peaks, lastPeak, lastFire: s.lastFire }, fire: false };
}
/** May a shake act right now? Only in mode 2, never while a video plays, search, a menu or the grown-ups sheet is open, the page is hidden, or a finger touched within SHAKE_TOUCH_QUIET_MS (sinceTouchMs). */
export const shakeAllowed = ({ mode, hidden, playing, searchOpen, menuOpen, sheetOpen, sinceTouchMs }) =>
  mode === 2 && !hidden && !playing && !searchOpen && !menuOpen && !sheetOpen && Number.isFinite(sinceTouchMs) && sinceTouchMs >= SHAKE_TOUCH_QUIET_MS;

// ---- what a shake plays
/**
 * Pick the surprise: one title uniformly at random out of every movie and show (a show is one title, however many episodes it has, so a show with 500 episodes is not 500 times as likely), never the title that
 * was picked or played last when there is another; then, for a show, a random episode that is not the one played last, for a movie one of its files. last = { key, path } or null. rand is Math.random.
 * Returns { kind, id, key, path } or null when there is nothing to play.
 */
export function shakeTarget(titles, last, rand = Math.random) {
  const ok = (titles || []).filter((t) => (t.files ? t.files.length : t.seasons && allEpisodes(t).length) > 0);
  const key = (t) => (t.files ? 'movie:' : 'show:') + t.id;
  const pool = ok.length > 1 ? ok.filter((t) => !last || key(t) !== last.key) : ok;
  if (!pool.length) return null;
  const t = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
  let path;
  if (t.files) path = t.files[Math.min(t.files.length - 1, Math.floor(rand() * t.files.length))].path;
  else { const ep = pickRandomEpisode(t, last ? last.path : null, rand); path = ep && ep.path; }
  return path ? { kind: t.files ? 'movie' : 'show', id: t.id, key: key(t), path } : null;
}

// ---- the Apple TV hand-off (#105): the popup in the player and the pure rules under it. The contract is in the issue: the box serves the cached list at once, ?refresh=1 starts a background scan, and /play launches Infuse on the Apple TV.
export const ATV_DEVICES_URL = '/state/v1/atv/devices';
export const ATV_PLAY_URL = '/state/v1/atv/play';
export const ATV_POLL_MS = 2000;            // while a scan runs the page asks again this often...
export const ATV_SCAN_MAX_MS = 45000;       // ...for at most this long from the moment the scan was asked for, then it stops asking and shows what it has
export const ATV_GET_TIMEOUT_MS = 8000;     // one list request
export const ATV_PLAY_TIMEOUT_MS = 50000;   // the hand-off request: the box waits for the Apple TV to answer
export const ATV_START_S = 5;               // under this far in, the Apple TV starts at the beginning
export const ATV_END_S = 10;                // within this long of the end, it starts at the beginning too (a film that is about to finish does not resume on its last seconds)
/** The place the Apple TV starts at, in whole seconds: where this device is (floored), except 0 under ATV_START_S in or within ATV_END_S of the end (a duration that is not known only counts the start rule). */
export function atvHandoffPosition(t, d) {
  if (!Number.isFinite(t) || t < ATV_START_S) return 0;
  if (Number.isFinite(d) && d > 0 && d - t <= ATV_END_S) return 0;
  return Math.floor(t);
}
const atvStr = (v) => (typeof v === 'string' ? v.trim() : '');
/** The list answer, parsed at the boundary: { scanning, scannedAt, devices: [{ id, name, model, address, ready, reason }] }, or null when it is not the contract's shape. A device without an id is dropped, a repeated id keeps its first row, and only ready === true is ready. */
export function parseAtvDevices(j) {
  if (!j || typeof j !== 'object' || j.ok !== true || !Array.isArray(j.devices)) return null;
  const seen = new Set(), devices = [];
  for (const d of j.devices) {
    const id = d && typeof d === 'object' ? atvStr(d.id) : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    devices.push({ id, name: atvStr(d.name), model: atvStr(d.model), address: atvStr(d.address), ready: d.ready === true, reason: typeof d.reason === 'string' ? d.reason : null });
  }
  return { scanning: j.scanning === true, scannedAt: typeof j.scanned_at === 'string' ? j.scanned_at : null, devices };
}
/** The hand-off answer, parsed at the boundary: { ok: true, device } or { ok: false, error, message }; anything that is not the contract's shape is { ok: false, error: 'bad_response', message: '' }. */
export function parseAtvPlay(j) {
  if (!j || typeof j !== 'object') return { ok: false, error: 'bad_response', message: '' };
  if (j.ok === true) return { ok: true, device: atvStr(j.device) };
  return { ok: false, error: atvStr(j.error) || 'bad_response', message: atvStr(j.message).slice(0, 200) };
}
/** The body of the hand-off request: the device id, the media path the web app uses, and the start place in whole seconds. */
export const atvPlayBody = (id, path, position) => ({ id, path, position });
const atvName = (d) => d.name || d.model || 'Apple TV';
/** Ready Apple TVs first, then by name (a fixed English, case-blind, number-aware order), then by id; a new array. */
export const sortAtvDevices = (list) => [...(Array.isArray(list) ? list : [])].sort((a, b) =>
  (b.ready ? 1 : 0) - (a.ready ? 1 : 0) || atvName(a).localeCompare(atvName(b), 'en', { sensitivity: 'base', numeric: true }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
/** How long to wait before asking the list again, or null to stop: only while the box says it is scanning, and never past ATV_SCAN_MAX_MS since the scan was asked for. */
export const atvPollDelay = (elapsedMs, scanning) => (scanning === true && Number.isFinite(elapsedMs) && elapsedMs + ATV_POLL_MS <= ATV_SCAN_MAX_MS ? ATV_POLL_MS : null);
export const ATV_TEXT = { looking: 'Looking for Apple TVs...', empty: 'No Apple TV found on this Wi-Fi', error: 'Could not look for Apple TVs', more: 'Looking for more...', unset: 'Not set up', sending: 'Sending...' };
const ATV_FAIL = {
  not_found: 'That Apple TV was not found. Try again.', not_paired: 'This Apple TV is not set up yet.', unreachable: 'Could not reach that Apple TV.',
  infuse_missing: 'Infuse is not on that Apple TV.', busy: 'The Apple TV is busy. Try again in a moment.', timeout: 'The Apple TV took too long to answer.',
  bad_request: 'That did not work. Try again.', network: 'Could not reach the box. Try again.',
};
/** The plain words for a refused hand-off: the box's own message when it sent one, else the line for its error code, else a general one. */
export const atvPlayFailText = (res) => (res && atvStr(res.message)) || (res && ATV_FAIL[res.error]) || 'That did not work. Try again.';
/** One Apple TV row: its name (the model when it has no name), the small model line (only when the name is something else), a short note (Not set up, Sending...), the box's refusal text, and the state. s = { sending: id or null, fails: { id: text } }. */
export function atvRowModel(d, s = {}) {
  const sending = s.sending || null, fail = (s.fails && s.fails[d.id]) || '';
  const row = { id: d.id, name: atvName(d), model: d.name && d.model ? d.model : '', note: '', fail: '', disabled: false, state: 'ready' };
  if (s.sent) return s.sent === d.id ? { ...row, ok: atvPlayedText(row.name), disabled: true, state: 'sent' } : { ...row, disabled: true, state: d.ready ? 'blocked' : 'unset', note: d.ready ? '' : ATV_TEXT.unset };   // #109: on a page the popup stays a beat after the Apple TV took the film: that row says so, the others wait
  if (!d.ready) return { ...row, note: ATV_TEXT.unset, disabled: true, state: 'unset' };
  if (sending === d.id) return { ...row, note: ATV_TEXT.sending, state: 'sending' };
  if (sending) return { ...row, disabled: true, state: 'blocked' };
  if (fail) return { ...row, fail, state: 'failed' };
  return row;
}
/**
 * What the popup shows. s = { loaded, failed, scanning, gaveUp, devices, sending, fails }. kind: 'list' (any known Apple TV, ready ones first, with the Looking-for-more line while the scan runs),
 * else 'error' (the list could not be had and nothing is known), else 'looking' (nothing answered yet, or the scan runs and found none), else 'empty' (a finished scan found none).
 */
export function atvPopupModel(s) {
  const devices = sortAtvDevices(s.devices), scanning = s.scanning === true && s.gaveUp !== true;
  const kind = devices.length ? 'list' : s.failed ? 'error' : !s.loaded || scanning ? 'looking' : 'empty';
  return { kind, text: kind === 'list' ? '' : ATV_TEXT[kind], rows: kind === 'list' ? devices.map((d) => atvRowModel(d, s)) : [], more: kind === 'list' && scanning ? ATV_TEXT.more : '' };
}
export const ATV_POP_MAX_W = 440, ATV_POP_GAP = 12, ATV_POP_TOP = 16, ATV_POP_MIN_H = 136, ATV_CARET = 18, ATV_CARET_EDGE = 26;
/**
 * Where the popup sits, in the bar's own box (the popup is a child of the bar, above it): its right edge lines up with the button's, its width is at most ATV_POP_MAX_W and never wider than the bar,
 * it never leaves the bar's left or right edge, and its height stops ATV_POP_TOP under the top limit (the stage). caret = how far the little pointer is from the popup's right edge, under the button's middle.
 * All numbers are viewport pixels in, whole pixels out; null when an input is not a number.
 */
export function atvPopupPlace({ barLeft, barRight, barTop, btnLeft, btnRight, topLimit = 0 }) {
  if (![barLeft, barRight, barTop, btnLeft, btnRight, topLimit].every(Number.isFinite)) return null;
  const barW = barRight - barLeft, width = Math.max(0, Math.min(ATV_POP_MAX_W, barW));
  const right = Math.min(Math.max(0, barRight - btnRight), Math.max(0, barW - width)), popRight = barRight - right;
  const caret = Math.min(Math.max(popRight - (btnLeft + btnRight) / 2 - ATV_CARET / 2, ATV_CARET_EDGE), Math.max(ATV_CARET_EDGE, width - ATV_CARET_EDGE - ATV_CARET));
  return { width: Math.floor(width), right: Math.round(right), caret: Math.round(caret), maxHeight: Math.max(ATV_POP_MIN_H, Math.floor(barTop - ATV_POP_GAP - ATV_POP_TOP - topLimit)) };
}
export const ATV_DONE_BEAT_MS = 1600;   // #109: on a page (no player to close) the popup stays this long after the Apple TV took the film, so the row's "Playing on ..." is read
/** The words on a row once the Apple TV took the film. */
export const atvPlayedText = (name) => 'Playing on ' + (typeof name === 'string' && name.trim() ? name.trim() : 'Apple TV');
/** Where a page's own saved place for a file starts the Apple TV, in whole seconds (#109): the unfinished file's saved t by the same start and end rules as the player (atvHandoffPosition); 0 when nothing is saved, the file is finished, or the entry is not a position. */
export function atvSavedPosition(state, path) {
  const p = state && typeof state === 'object' ? fileProgress(state, path) : null;
  return p && p.status === 'unfinished' ? atvHandoffPosition(p.t, p.d) : 0;
}
export const ATV_ANCHOR_EDGE = 12;
/**
 * Where the popup sits when it hangs from a button on a page (the movie page's row, an episode card), in fixed viewport pixels (#109). It is at most ATV_POP_MAX_W wide and ATV_ANCHOR_EDGE inside the viewport's
 * left and right edges, its right edge lines up with the button's (moved in when that would leave the viewport), and it opens on the side with more room: 'below' (top = the button's bottom + ATV_POP_GAP) when
 * there is at least as much room under the button as over it, else 'above' (bottom = the viewport's bottom edge up to the button's top - ATV_POP_GAP). Its height stops ATV_ANCHOR_EDGE inside the viewport
 * (never under ATV_POP_MIN_H). caret = how far the little pointer is from the popup's left edge, under the button's middle. Pixels out, rounded; null when an input is not a number.
 */
export function atvAnchorPlace({ btnLeft, btnRight, btnTop, btnBottom, vw, vh }) {
  if (![btnLeft, btnRight, btnTop, btnBottom, vw, vh].every(Number.isFinite)) return null;
  const width = Math.floor(Math.max(0, Math.min(ATV_POP_MAX_W, vw - 2 * ATV_ANCHOR_EDGE)));
  const left = Math.max(ATV_ANCHOR_EDGE, Math.min(btnRight - width, vw - ATV_ANCHOR_EDGE - width));
  const roomBelow = vh - btnBottom - ATV_POP_GAP - ATV_ANCHOR_EDGE, roomAbove = btnTop - ATV_POP_GAP - ATV_ANCHOR_EDGE;
  const side = roomBelow >= roomAbove ? 'below' : 'above';
  const caret = Math.min(Math.max((btnLeft + btnRight) / 2 - left - ATV_CARET / 2, ATV_CARET_EDGE), Math.max(ATV_CARET_EDGE, width - ATV_CARET_EDGE - ATV_CARET));
  const out = { side, width, left: Math.round(left), caret: Math.round(caret), maxHeight: Math.max(ATV_POP_MIN_H, Math.floor(side === 'below' ? roomBelow : roomAbove)) };
  if (side === 'below') out.top = Math.round(btnBottom + ATV_POP_GAP); else out.bottom = Math.round(vh - btnTop + ATV_POP_GAP);
  return out;
}
/** Is the footer toggle (#dock) switched off, for no tap and no focus? Off the main view (a movie page, a show page) always; on Home only while search is open (#109). */
export const dockInert = (view, searchOpen) => view !== 'home' || searchOpen === true;
/** While the Apple TV popup is open the controls layer stays: shown, and no hide clock runs. The page steps through ctlStep as always and then passes the result through this. */
export const ctlHold = (s, held) => (held === true ? { ...s, shown: true, hideAt: null } : s);
