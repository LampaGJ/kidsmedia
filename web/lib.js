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

/** Absolute URL of a media file, as Infuse must fetch it. */
export const mediaUrl = (path, origin = location.origin) => origin + mediaPath(path);

/** Firecore x-callback-url play link. Both url and filename are percent-encoded values. */
export function infuseUrl(path, origin = location.origin) {
  const name = path.split('/').pop();
  return 'infuse://x-callback-url/play?url=' + encodeURIComponent(mediaUrl(path, origin)) +
    '&filename=' + encodeURIComponent(name);
}

/** Lower-case, accent-free text for matching. */
export const fold = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Sort key that ignores leading articles. */
export const sortKey = (t) => fold(t).replace(/^(the|a|an)\s+/, '');

export function runtime(min) {
  if (!min) return '';
  return min < 60 ? min + ' min' : Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
}

export const HIGH_BITRATE_MBPS = 12;
export const isHeavy = (mbps) => mbps > HIGH_BITRATE_MBPS;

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
