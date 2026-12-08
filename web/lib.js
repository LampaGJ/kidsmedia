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

/** Recently played, newest first, max 12. Survives private-mode / blocked storage. */
const KEY = 'km.recent';
export function loadRecent() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
export function pushRecent(entry) {
  const list = [entry, ...loadRecent().filter((r) => r.id !== entry.id)].slice(0, 12);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* storage blocked */ }
  return list;
}
export function clearRecent() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
export const pref = {
  get: (k, d) => { try { return localStorage.getItem('km.' + k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('km.' + k, v); } catch { /* ignore */ } },
};
