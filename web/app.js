// @pocTriage: browser UI for the KidsMedia appliance (routing + rendering over library.json); not a data pipeline step.
// No script runs while a finger swipes: the coverflow tilt is a CSS scroll-driven animation (app.css).
// This file only (1) builds the cards, (2) when a swipe has SETTLED (scrollend) marks the centred card and
// loads its big poster plus one neighbour each side, and (3) routes between the three screens.
import { h, infuseUrl, mediaPath, fold, sortKey, runtime, isHeavy, epLabel, pref } from './lib.js';

const $ = (s) => document.querySelector(s);
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const DEFAULT_C = '#6b4bd8';
const BIG_MOVIE = 'Extra big movie. It might get jumpy on Wi-Fi.';
const BIG_EP = 'Extra big. It might get jumpy.';
const ICONS = {
  play: ['fill', 'M7 4.5v15l13-7.5z'],
  back: ['', 'M15 5l-7 7 7 7'],
  close: ['', 'M6 6l12 12M18 6L6 18'],
  screen: ['', 'M3 5h18v11H3zM8 20h8M12 16v4'],
};
const icon = (name) => {
  const [cls, d] = ICONS[name];
  const s = h('span', { 'aria-hidden': 'true', style: 'display:inline-flex' });
  s.innerHTML = `<svg viewBox="0 0 24 24" class="${cls}" width="32" height="32"><path d="${d}"/></svg>`;
  return s;
};

const S = { lib: null, v: '', movies: [], shows: [], byKey: new Map(), tab: 'movies', flows: {}, cur: null, hops: 0, pos: {} };
const setColor = (c) => document.body.style.setProperty('--c', c || DEFAULT_C);
const art = (p) => `/data/${p}?v=${S.v}`;

// ------------------------------------------------------------------ coverflow --
/** One snap row of 2:3 cards. items: [{title, sub?, poster, posterHi, color, badge?, href?}].
 *  o: {label, cls, onSettle(i,item), onPick(i,item)} */
function buildFlow(items, o) {
  const el = h('div', { class: 'flow' + (o.cls ? ' ' + o.cls : ''), role: 'region', 'aria-label': o.label });
  const nodes = items.map((it, i) => {
    const card = h('div', { class: 'cf-card' });
    if (!it.poster) card.append(h('div', { class: 'tile' }, it.title));
    const thumb = h('img', { alt: '', decoding: 'async', draggable: 'false' });
    const hi = it.posterHi && it.posterHi !== it.poster ? h('img', { class: 'hi', alt: '', decoding: 'async', draggable: 'false' }) : null;
    if (hi) hi.addEventListener('load', () => hi.classList.add('in'));
    card.append(...[it.poster ? thumb : null, hi, it.badge ? h('span', { class: 'badge' }, it.badge) : null].filter(Boolean));
    const title = h('span', { class: 'cf-title' }, it.title, it.sub ? h('small', {}, it.sub) : null);
    const attrs = { class: 'cf-item', style: it.color ? `--c:${it.color}` : null, 'aria-label': it.title };
    const n = it.href ? h('a', { ...attrs, href: it.href, draggable: 'false' }, card, title) : h('button', { ...attrs, type: 'button' }, card, title);
    n._thumb = thumb; n._hi = hi; n._it = it;
    return n;
  });
  el.append(...nodes);

  const step = () => (nodes.length > 1 ? nodes[1].offsetLeft - nodes[0].offsetLeft : 0) || 1;
  const index = () => Math.max(0, Math.min(nodes.length - 1, Math.round(el.scrollLeft / step())));
  let cur = -1;

  function load(c) {                         // thumbnails for +-6, big posters for the centre and +-1 only
    for (let i = Math.max(0, c - 6); i <= Math.min(nodes.length - 1, c + 6); i++) {
      const n = nodes[i];
      if (n._thumb && !n._thumb.src && n._it.poster) n._thumb.src = art(n._it.poster);
      if (n._hi && !n._hi.src && Math.abs(i - c) <= 1) n._hi.src = art(n._it.posterHi);
    }
  }
  function settle() {
    const i = index();
    if (cur >= 0 && nodes[cur]) nodes[cur].classList.remove('on');
    cur = i;
    if (nodes[i]) nodes[i].classList.add('on');
    load(i);
    if (o.onSettle) o.onSettle(i, items[i]);
  }
  function center(i, smooth) {
    const left = Math.max(0, Math.min(nodes.length - 1, i)) * step();
    if (smooth && !REDUCED) el.scrollTo({ left, behavior: 'smooth' });
    else { el.scrollTo({ left, behavior: 'instant' }); settle(); }
  }
  if ('onscrollend' in window) el.addEventListener('scrollend', settle);
  else {                                      // older Safari: settle after the scroll goes quiet
    let t = 0;
    el.addEventListener('scroll', () => { clearTimeout(t); t = setTimeout(settle, 140); }, { passive: true });
  }
  el.addEventListener('click', (e) => {
    const n = e.target.closest('.cf-item'); if (!n) return;
    const i = nodes.indexOf(n);
    if (i !== index()) { e.preventDefault(); center(i, true); return; }   // first tap brings a side card to the centre
    if (o.onPick) o.onPick(i, items[i], e);
  });
  return { el, nodes, items, index, center, settle };
}

// ------------------------------------------------------------------- home --
function flowFor(tab) {
  if (S.flows[tab]) return S.flows[tab];
  const list = tab === 'movies' ? S.movies : S.shows;
  const kind = tab === 'movies' ? 'movie' : 'show';
  const f = buildFlow(list.map((r) => ({ ...r, href: `#/${kind}/${r.id}` })), {
    label: tab === 'movies' ? 'Movies' : 'TV shows',
    onSettle: (i, it) => { if (S.tab === tab) setColor(it.color); pref.set('pos.' + tab, String(i)); },
    onPick: (i) => { S.pos[tab] = i; },
  });
  S.flows[tab] = f;
  $(tab === 'movies' ? '#wrapMovies' : '#wrapShows').append(f.el);
  return f;
}

function showTab(tab, restore = true) {
  S.tab = tab; pref.set('tab', tab);
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === tab));
  $('#wrapMovies').hidden = tab !== 'movies';
  $('#wrapShows').hidden = tab !== 'shows';
  const f = flowFor(tab);
  const i = S.pos[tab] ?? Number(pref.get('pos.' + tab, '0'));
  if (restore) f.center(Number.isFinite(i) ? i : 0, false);
}

// ------------------------------------------------------------------ play --
function openPlayer(path, title) {
  const box = $('#player');
  const video = h('video', { controls: true, playsinline: true, autoplay: true, preload: 'metadata', src: mediaPath(path) });
  const msg = h('p', { class: 'perr', hidden: true }, "Oops! This one won't play here. Try the big Play button.");
  video.addEventListener('error', () => { msg.hidden = false; });
  const close = () => {
    video.pause(); video.removeAttribute('src'); video.load();
    box.hidden = true; box.replaceChildren();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.replaceChildren(h('div', { class: 'pbar' }, h('b', {}, title),
    h('button', { class: 'round', 'aria-label': 'Close the player', onclick: close }, icon('close'))), video, msg);
  box.hidden = false;
}

const backBtn = () => h('button', { class: 'round back', 'aria-label': 'Go back', onclick: goBack }, icon('back'));
function goBack() { if (S.hops > 0) { S.hops--; history.back(); } else location.hash = '#/'; }

function hero(rec) {
  const box = h('div', { class: 'hero' });
  if (rec.poster) {
    box.append(h('img', { src: art(rec.poster), alt: '' }));
    if (rec.posterHi && rec.posterHi !== rec.poster) {
      const hi = h('img', { class: 'hi', alt: '', src: art(rec.posterHi) });
      hi.addEventListener('load', () => hi.classList.add('in'));
      box.append(hi);
    }
  } else box.append(h('div', { class: 'tile' }, rec.title));
  return box;
}

// ------------------------------------------------------------------ movie --
function openMovie(rec) {
  const page = $('#movie');
  const [f0, ...more] = rec.files;
  const heavy = isHeavy(f0.bitrateMbps);
  page.replaceChildren(backBtn(), hero(rec), h('h1', {}, rec.title),
    h('p', { class: 'meta' }, [rec.year, runtime(f0.durationMin)].filter(Boolean).join(' · ')),
    h('a', { class: 'play', href: infuseUrl(f0.path) }, icon('play'), 'Play'),
    h('button', { class: 'alt', onclick: () => openPlayer(f0.path, rec.title) }, icon('screen'), 'Play here'),
    heavy ? h('p', { class: 'note' }, BIG_MOVIE) : null,
    ...more.map((f) => h('div', {},
      h('p', { class: 'fname' }, f.path.split('/').pop().replace(/\.[^.]+$/, '')),
      h('a', { class: 'alt', href: infuseUrl(f.path) }, icon('play'), 'Play this one'),
      isHeavy(f.bitrateMbps) ? h('p', { class: 'note' }, BIG_MOVIE) : null)));
}

// ------------------------------------------------------------------- show --
function openShow(rec, seasonIdx) {
  const page = $('#show');
  const list = h('ul', { class: 'eps' });
  const items = rec.seasons.map((s) => ({
    title: s.name, poster: rec.poster, posterHi: rec.posterHi, color: rec.color,
    badge: s.number === 0 ? '★' : s.number != null ? String(s.number) : '•',
  }));
  const flow = buildFlow(items, {
    label: 'Seasons', cls: 'seasons',
    onSettle: (i) => {
      renderEpisodes(rec, i, list);
      pref.set('season.' + rec.id, String(i));
      history.replaceState(null, '', `#/show/${rec.id}/${i}`); S.cur = location.hash;
    },
  });
  const total = rec.seasons.reduce((n, s) => n + s.episodes.length, 0);
  page.replaceChildren(backBtn(), h('div', { class: 'pagehead' }, h('h1', {}, rec.title),
    h('p', { class: 'meta' }, `${total} ${total === 1 ? 'show' : 'shows'}`)), flow.el, list);
  S.showFlow = flow;
  return flow;
}

function renderEpisodes(rec, idx, list) {
  const season = rec.seasons[idx];
  list.replaceChildren(...season.episodes.map((ep) => {
    const label = epLabel(ep);
    return h('li', { class: 'ep' },
      h('a', { class: 'epmain', href: infuseUrl(ep.path) },
        h('span', { class: 'num' }, label || '•'),
        h('span', { class: 'etext' }, h('b', {}, ep.title), h('small', {}, runtime(ep.durationMin)),
          isHeavy(ep.bitrateMbps) ? h('small', { class: 'warn' }, BIG_EP) : null),
        h('span', { class: 'go', 'aria-hidden': 'true' }, icon('play'))),
      h('button', { class: 'here', 'aria-label': 'Play here: ' + ep.title, onclick: () => openPlayer(ep.path, ep.title) }, icon('screen')));
  }));
}

// ----------------------------------------------------------------- search --
function initSearch() {
  const btn = $('#searchBtn'), box = $('#finder'), q = $('#q'), out = $('#found');
  const toggle = (open) => {
    box.hidden = !open; btn.setAttribute('aria-expanded', String(open));
    if (open) { q.value = ''; out.replaceChildren(); q.focus(); }
  };
  btn.addEventListener('click', () => toggle(box.hidden));
  box.addEventListener('submit', (e) => { e.preventDefault(); q.blur(); });
  box.addEventListener('click', (e) => { if (e.target.closest('a')) toggle(false); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !box.hidden) toggle(false); });
  q.addEventListener('input', () => {
    const t = fold(q.value.trim());
    const hits = !t ? [] : [...S.movies.map((r) => ({ ...r, kind: 'movie' })), ...S.shows.map((r) => ({ ...r, kind: 'show' }))]
      .filter((r) => fold(r.title).includes(t)).slice(0, 12);
    out.replaceChildren(...hits.map((r) => h('li', {}, h('a', { href: `#/${r.kind}/${r.id}` },
      r.title, r.kind === 'show' ? h('small', {}, 'TV') : null))));
  });
}

// ----------------------------------------------------------------- router --
function route() {
  if (location.hash === S.cur) return;
  if (S.cur !== null) S.hops++;
  S.cur = location.hash;
  const [kind, id, n] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const rec = (kind === 'movie' || kind === 'show') ? S.byKey.get(kind + ':' + id) : null;
  const views = { home: $('#home'), movie: $('#movie'), show: $('#show') };
  const view = rec ? kind : 'home';
  document.body.dataset.view = view;
  for (const [k, el] of Object.entries(views)) el.hidden = k !== view;
  if (!$('#finder').hidden) { $('#finder').hidden = true; $('#searchBtn').setAttribute('aria-expanded', 'false'); }
  scrollTo(0, 0);
  if (view === 'movie') { setColor(rec.color); openMovie(rec); }
  else if (view === 'show') {
    setColor(rec.color);
    const saved = Number(pref.get('season.' + rec.id, '0'));
    const i = Math.min(Math.max(n != null ? Number(n) : saved, 0), rec.seasons.length - 1) || 0;
    openShow(rec, i).center(i, false);
  } else showTab(S.tab);
}

// ------------------------------------------------------------------- boot --
async function boot() {
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (b) showTab(b.dataset.tab);
  });
  $('#retry').addEventListener('click', () => location.reload());
  addEventListener('hashchange', route);
  addEventListener('popstate', route);
  addEventListener('keydown', (e) => {         // keyboard: arrows move the centred card
    const f = S.flows[S.tab];
    if (document.body.dataset.view !== 'home' || !f || e.target.closest('input')) return;
    if (e.key === 'ArrowRight') f.center(f.index() + 1, true);
    if (e.key === 'ArrowLeft') f.center(f.index() - 1, true);
  });
  let lib;
  try {
    const r = await fetch('/data/library.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    lib = await r.json();
  } catch {
    $('#loading').hidden = true; $('#error').hidden = false; return;
  }
  S.lib = lib; S.v = encodeURIComponent(lib.generated);
  const by = (a, b) => (sortKey(a.title) < sortKey(b.title) ? -1 : 1);
  S.movies = [...lib.movies].sort(by); S.shows = [...lib.shows].sort(by);
  for (const m of S.movies) S.byKey.set('movie:' + m.id, m);
  for (const s of S.shows) S.byKey.set('show:' + s.id, s);
  const t = pref.get('tab', 'movies');
  S.tab = t === 'shows' ? 'shows' : 'movies';
  $('#loading').hidden = true;
  initSearch();
  route();
}
boot();
