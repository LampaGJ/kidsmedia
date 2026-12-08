// @pocTriage: browser UI for the KidsMedia appliance (routing + rendering over library.json); not a data pipeline step.
// A poster grid, a detail page per movie or show, episode tiles. State (favourites, what was played) is kept in
// localStorage on this browser only: there are no accounts, so "per user" means per browser profile.
import {
  h, infuseUrl, mediaPath, fold, sortKey, runtime, isHeavy, epCode, metaLine,
  makeStore, KEYS, favKey, toggleFavorite, pushRecent, progressOf, barRatio, pickRandomEpisode, nextUnwatched, allEpisodes,
  defaultSort, nextSort, sortRows, titleGet, showEpisodes, toggleSeason, scoreText, rtText, episodeRows, nextScope, pressedTab, searchHits, hitMeta,
  GRID_SORTS, SHOW_SORTS, readSort, chooseSort, flipSort, artUrl,
} from './lib.js';

const $ = (s) => document.querySelector(s);
const store = makeStore();
const DEFAULT_C = '#6b4bd8';
const BIG_MOVIE = 'Extra big movie. It might get jumpy on Wi-Fi.';
const ICONS = {
  play: ['fill', 'M7 4.5v15l13-7.5z'],
  back: ['', 'M15 5l-7 7 7 7'],
  close: ['', 'M6 6l12 12M18 6L6 18'],
  screen: ['', 'M3 5h18v11H3zM8 20h8M12 16v4'],
  arrow: ['', 'M12 19V5M5 12l7-7 7 7'],
  caret: ['', 'M6 9l6 6 6-6'],
  heart: ['', 'M12 20.5s-8-4.9-8-11a4.5 4.5 0 018-2.8 4.5 4.5 0 018 2.8c0 6.1-8 11-8 11z'],
};
const icon = (name) => {
  const [cls, d] = ICONS[name];
  const s = h('span', { 'aria-hidden': 'true', style: 'display:contents' });
  s.innerHTML = `<svg viewBox="0 0 24 24" class="${cls}" width="32" height="32"><path d="${d}"/></svg>`;
  return s;
};

const S = { lib: null, v: '', movies: [], shows: [], items: [], byKey: new Map(), cards: new Map(), scope: 'all', cur: null, i: null, homeY: 0 };
const art = (p) => artUrl(p, S.v);        // library.json urls carry ?v=<file hash>; old ones get the library version
const setColor = (c) => document.body.style.setProperty('--c', c || DEFAULT_C);
const played = () => store.get(KEYS.played, {});
const favorites = () => store.get(KEYS.favorites, []);
const recent = () => store.get(KEYS.recent, []);
const sortOf = (view, allowed, dflt) => readSort(store.get(KEYS.sort, {}), view, allowed.map((x) => x[0]), dflt);
const saveSort = (view, sort) => store.set(KEYS.sort, { ...store.get(KEYS.sort, {}), [view]: sort });

/**
 * Segmented sort control: [ label v | arrow ] in one rounded pill. The label opens a springy menu of the keys; the
 * arrow flips ascending (arrow up) and descending (arrow down). It only holds the view state; onChange(sort) is told.
 * defs: [[key, label]]. Returns the element; el.paint(sort) re-draws it.
 */
const openMenus = new Set();
function closeMenus(except) { for (const c of openMenus) if (c !== except) c.setOpen(false); }
function sortControl(defs, cur, onChange, cls = '') {
  const el = h('div', { class: 'sortseg ' + cls, 'data-open': 'false' });
  const label = h('button', { type: 'button', class: 'seg-label', 'aria-haspopup': 'menu', 'aria-expanded': 'false' });
  const arrow = h('button', { type: 'button', class: 'seg-arrow' }, icon('arrow'));
  const menu = h('div', { class: 'smenu', role: 'menu', 'aria-label': 'Sort by' },
    ...defs.map(([key, text]) => h('button', { type: 'button', role: 'menuitemradio', class: 'smitem', 'data-key': key,
      onclick: () => { onChange(chooseSort(cur, key)); setOpen(false); } }, text)));
  const setOpen = (o) => {
    el.dataset.open = String(o); label.setAttribute('aria-expanded', String(o));
    if (o) { closeMenus(ctl); openMenus.add(ctl); } else openMenus.delete(ctl);
  };
  const ctl = { el, setOpen };
  label.addEventListener('click', () => setOpen(el.dataset.open !== 'true'));
  arrow.addEventListener('click', () => onChange(flipSort(cur)));
  el.paint = (sort) => {
    cur = sort;
    const text = defs.find((d) => d[0] === sort.key)[1];
    label.replaceChildren(h('span', { class: 'seg-text' }, text.replace('/', '/\u200b')), icon('caret'));
    label.setAttribute('aria-label', 'Sort by ' + text + '. Tap to choose');
    arrow.dataset.dir = sort.dir;
    arrow.setAttribute('aria-label', sort.dir === 'asc' ? 'Going up. Tap to go down' : 'Going down. Tap to go up');
    for (const b of menu.children) b.setAttribute('aria-checked', String(b.dataset.key === sort.key));
  };
  el.append(label, h('span', { class: 'seg-bar', 'aria-hidden': 'true' }), arrow, menu);
  el.paint(cur);
  return el;
}
document.addEventListener('pointerdown', (e) => { for (const c of [...openMenus]) if (!c.el.contains(e.target)) c.setOpen(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });
const chips = (rec) => [scoreText(rec.score) && h('span', { class: 'chip' }, scoreText(rec.score)),
  rtText(rec.rt) && h('span', { class: 'chip rt' }, rtText(rec.rt))].filter(Boolean);

// ---------------------------------------------------------------- state --
function recordPlayed(rec, kind, path) {
  const p = played(); p[path] = Date.now(); store.set(KEYS.played, p);
  store.set(KEYS.recent, pushRecent(recent(), { kind, id: rec.id, ts: Date.now() }));
  updateBars();
}
function updateBars() {
  const p = played();
  for (const bar of document.querySelectorAll('.pbar[data-show]')) {
    const rec = S.byKey.get('show:' + bar.dataset.show);
    if (rec) bar.style.setProperty('--p', String(barRatio(progressOf(rec, p))));
  }
}

// ---------------------------------------------------------------- posters --
function poster(rec, { bar = false, hi = false } = {}) {
  const wrap = h('div', { class: 'poster', style: rec.color ? `--pc:${rec.color}` : null });
  if (rec.poster) {
    const img = h('img', { src: art(rec.poster), alt: '', decoding: 'async', draggable: 'false', loading: 'lazy' });
    img.addEventListener('load', () => img.classList.add('in'));
    img.addEventListener('error', () => img.replaceWith(h('div', { class: 'tile' }, rec.title)));
    wrap.append(img);
  } else wrap.append(h('div', { class: 'tile' }, rec.title));
  if (bar) wrap.append(h('span', { class: 'pbar', 'data-show': rec.id }));
  return wrap;
}

function hero(rec) {
  const box = h('div', { class: 'hero' });
  if (rec.poster) {
    box.append(h('img', { src: art(rec.poster), alt: '', draggable: 'false' }));
    if (rec.posterHi && rec.posterHi !== rec.poster) {
      const hi = h('img', { class: 'hi', alt: '', draggable: 'false', src: art(rec.posterHi) });
      hi.addEventListener('load', () => hi.classList.add('in'));
      box.append(hi);
    }
  } else box.append(h('div', { class: 'tile' }, rec.title));
  return box;
}

// ------------------------------------------------------------------- home --
const kindOf = (rec) => (rec.seasons ? 'show' : 'movie');

function buildGrid() {
  const grid = $('#grid');
  for (const it of S.items) {
    const kind = kindOf(it);
    const a = h('a', { class: 'card', href: `#/${kind}/${it.id}`, draggable: 'false' }, poster(it),
      h('span', { class: 't' }, it.title), h('span', { class: 'sub', hidden: true }));
    S.cards.set(kind + ':' + it.id, a);
    grid.append(a);
  }
}

/** Footer: Home has neither tab pressed; a detail page presses the tab of its own kind. */
function updateTabs() {
  const on = pressedTab(document.body.dataset.view, S.scope);
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === on));
}

function applyScope() {
  document.body.dataset.scope = S.scope;
  updateTabs();
  let shown = 0;
  for (const it of S.items) {
    const kind = kindOf(it);
    const ok = S.scope === 'all' || (S.scope === 'movies') === (kind === 'movie');
    S.cards.get(kind + ':' + it.id).hidden = !ok; if (ok) shown++;
  }
  const empty = $('#empty'); empty.hidden = shown > 0; empty.textContent = 'Nothing here yet';
  applySort();
  renderRows();
}

/** Sort the main grid (Title, Year or Score), remembered per view. The corner control is built once and re-painted. */
let gridSort = null;
function applySort() {
  const view = S.scope, sort = sortOf(view, GRID_SORTS, defaultSort('title'));
  if (!gridSort) {
    gridSort = sortControl(GRID_SORTS, sort, (next) => { saveSort(S.scope, next); applySort(); }, 'corner');
    $('#sortHost').append(gridSort);
  }
  gridSort.paint(sort);
  const sorted = sortRows(S.items, sort, titleGet);
  $('#grid').replaceChildren(...sorted.map((it) => {
    const a = S.cards.get(kindOf(it) + ':' + it.id), sub = a.querySelector('.sub');
    const text = sort.key === 'year' ? (it.year ? String(it.year) : '') : sort.key === 'score' ? [scoreText(it.score), rtText(it.rt)].filter(Boolean).join('  ') : '';
    sub.textContent = text; sub.hidden = !text;
    return a;
  }));
}

function setScope(scope) {
  S.scope = scope;            // not stored: the box always starts on Home
  applyScope(); scrollTo(0, 0);
}

/** A small tile for the Continue and Favorites rows. Only the Continue row passes bar = true. */
function smallCard(rec, href, sub, extra, bar = false) {
  return h('a', { class: 'card small', href, draggable: 'false', ...extra }, poster(rec, { bar: bar && kindOf(rec) === 'show' }),
    h('span', { class: 't' }, rec.title), sub ? h('span', { class: 'sub' }, sub) : null);
}

function renderRows() {
  const all = S.scope === 'all' && S.lib;
  const p = played();
  const rec = recent().filter((r) => S.byKey.has(r.kind + ':' + r.id));
  $('#recentRow').replaceChildren(...rec.map((r) => {
    const it = S.byKey.get(r.kind + ':' + r.id);
    const sub = r.kind === 'show' ? (({ done, total }) => `${done} of ${total}`)(progressOf(it, p)) : '';
    return smallCard(it, r.kind === 'show' ? `#/show/${it.id}/next` : `#/movie/${it.id}`, sub, undefined, true);   // the progress bar lives only here
  }));
  $('#recent').hidden = !all || !rec.length;

  const last = store.get(KEYS.lastPick, {});
  const favs = favorites().filter((k) => S.byKey.has(k));
  $('#favRow').replaceChildren(...favs.map((k) => {
    const it = S.byKey.get(k);
    if (kindOf(it) === 'movie') return smallCard(it, `#/movie/${it.id}`, '');
    // A favourite show launches a random episode straight from the tap: the link is a real Infuse link,
    // so the browser follows it inside the tap itself. The next pick is made after the tap.
    const ep = pickRandomEpisode(it, last[it.id]);
    const a = smallCard(it, infuseUrl(ep.path), 'Surprise me!', { 'data-path': ep.path });
    a.addEventListener('click', () => {
      recordPlayed(it, 'show', a.dataset.path);
      store.set(KEYS.lastPick, { ...store.get(KEYS.lastPick, {}), [it.id]: a.dataset.path });
      setTimeout(renderRows, 0);
    });
    return a;
  }));
  $('#favs').hidden = !all || !favs.length;
  updateBars();
}

/** The facts line as nowrap pieces, each carrying its trailing ' -', so a narrow tile wraps between pieces and
 *  never starts a line with a dash. Same text as metaLine(). */
function metaSpans(parts) {
  const ps = parts.filter((x) => x !== null && x !== undefined && x !== '' && x !== 0);
  return h('span', { class: 'epmeta' }, ps.flatMap((x, i) => [h('span', { class: 'nw' }, i < ps.length - 1 ? x + ' -' : String(x)), i < ps.length - 1 ? ' ' : null]));
}

// ------------------------------------------------------------------ play --
function openPlayer(path, title, onPlay) {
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
  box.replaceChildren(h('div', { class: 'pbar-top' }, h('b', {}, title),
    h('button', { class: 'round', 'aria-label': 'Close the player', onclick: close }, icon('close'))), video, msg);
  box.hidden = false;
  if (onPlay) onPlay();
}

const backBtn = () => h('button', { class: 'round back', 'aria-label': 'Go back', onclick: goBack }, icon('back'));
function goBack() { if (S.i > 0) history.back(); else location.hash = '#/'; }

function heartBtn(rec) {
  const key = favKey(kindOf(rec), rec.id);
  const b = h('button', { class: 'round heart', 'aria-label': 'Favorite', 'aria-pressed': String(favorites().includes(key)) }, icon('heart'));
  b.addEventListener('click', () => {
    const next = toggleFavorite(favorites(), key); store.set(KEYS.favorites, next);
    b.setAttribute('aria-pressed', String(next.includes(key)));
  });
  return b;
}

// ------------------------------------------------------------------ movie --
function openMovie(rec) {
  const page = $('#movie');
  const [f0, ...more] = rec.files;
  const mark = (f) => () => recordPlayed(rec, 'movie', f.path);
  page.replaceChildren(...[backBtn(), heartBtn(rec), hero(rec), h('h1', {}, rec.title),
    h('p', { class: 'meta' }, metaLine([rec.year, runtime(f0.durationMin), rec.rating])),
    chips(rec).length ? h('div', { class: 'chips center' }, chips(rec)) : null,
    h('a', { class: 'play', href: infuseUrl(f0.path), onclick: mark(f0) }, icon('play'), 'Play'),
    h('button', { class: 'alt', onclick: () => openPlayer(f0.path, rec.title, mark(f0)) }, icon('screen'), 'Play here'),
    isHeavy(f0.bitrateMbps) ? h('p', { class: 'note' }, BIG_MOVIE) : null,
    ...more.map((f) => h('div', {},
      h('p', { class: 'fname' }, f.path.split('/').pop().replace(/\.[^.]+$/, '')),
      h('a', { class: 'alt', href: infuseUrl(f.path), onclick: mark(f) }, icon('play'), 'Play this one'),
      isHeavy(f.bitrateMbps) ? h('p', { class: 'note' }, BIG_MOVIE) : null))].filter(Boolean));
}

// ------------------------------------------------------------------- show --
// One full episode list. The season buttons are multi-select filters (none active = every season), the sort row
// orders what is left (filter first, then sort). The tiles are built once per show and only re-ordered.
function openShow(rec, firstSeason, scrollToNext) {
  const page = $('#show');
  const list = h('ul', { class: 'tiles' });
  const n = rec.seasons.length;
  const eps = allEpisodes(rec).length;
  let active = firstSeason != null ? new Set([firstSeason]) : new Set();
  let sort = sortOf('show', SHOW_SORTS, defaultSort('order'));
  const tiles = new Map();                                   // episode path -> <li>
  for (const r of episodeRows(rec)) tiles.set(r.ep.path, buildTile(rec, r));

  const pills = h('div', { class: 'pills', role: 'group', 'aria-label': 'Seasons: tap to show only these' });
  const all = h('button', { class: 'pill clear', onclick: () => { active = new Set(); redraw(); } }, 'Show all');
  const sorts = sortControl(SHOW_SORTS, sort, (next) => { sort = next; saveSort('show', sort); redraw(); }, 'inline');
  function redraw() {
    pills.replaceChildren(...rec.seasons.map((s, i) => h('button', {
      class: 'pill', 'aria-label': s.name, 'aria-pressed': String(active.has(i)),
      onclick: () => { active = toggleSeason(active, i); redraw(); },
    }, s.number === 0 ? '★' : s.number != null ? String(s.number) : s.name)), ...(active.size ? [all] : []));
    sorts.paint(sort);
    list.replaceChildren(...showEpisodes(rec, active, sort).map((r) => tiles.get(r.ep.path)));
  }
  page.replaceChildren(backBtn(), heartBtn(rec),
    h('div', { class: 'showhead' }, hero(rec),
      h('div', {}, h('h1', {}, rec.title),
        h('p', { class: 'meta' }, `${n} ${n === 1 ? 'season' : 'seasons'} - ${eps} ${eps === 1 ? 'episode' : 'episodes'}`),
        h('div', { class: 'chips' }, chips(rec)), pills, sorts)),
    list);
  redraw();
  updateBars();
  if (scrollToNext) {
    const nx = nextUnwatched(rec, played());
    const li = tiles.get(rec.seasons[nx.season].episodes[nx.ep].path);
    requestAnimationFrame(() => requestAnimationFrame(() => li.scrollIntoView({ block: 'center' })));
  }
}

function buildTile(rec, { ep, season }) {
  const p = played();
  const art2 = rec.posterHi || rec.poster;
  const code = epCode(season, ep);
  const title = code ? `${ep.title} (${code})` : ep.title;
  const li = h('li', { class: 'ep' });
  const link = h('a', { class: 'eplink', href: infuseUrl(ep.path), draggable: 'false' },
    h('div', { class: 'shot' }, art2 ? h('img', { src: art(art2), alt: '', draggable: 'false', decoding: 'async', loading: 'lazy' }) : null,
      h('span', { class: 'playicon', 'aria-hidden': 'true' }, icon('play')),
      p[ep.path] ? h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓') : null),
    h('div', { class: 'eptext' }, h('b', { class: 'eptitle' }, title),
      scoreText(ep.score) ? h('span', { class: 'chip', 'aria-label': 'Score ' + ep.score.toFixed(1) + ' out of 10' }, scoreText(ep.score)) : null,
      metaSpans([runtime(ep.durationMin), ep.year || rec.year, rec.rating]),
      isHeavy(ep.bitrateMbps) ? h('span', { class: 'bignote' }, 'Extra big file') : null));
  link.addEventListener('click', () => {
    recordPlayed(rec, 'show', ep.path);
    if (!li.querySelector('.seen-mark')) li.querySelector('.shot').append(h('span', { class: 'seen-mark' }, '✓'));
  });
  li.append(link, h('button', { class: 'here', 'aria-label': 'Play here: ' + ep.title,
    onclick: () => openPlayer(ep.path, ep.title, () => recordPlayed(rec, 'show', ep.path)) }, icon('screen')));
  return li;
}

// ----------------------------------------------------------------- search --
// One fixed element (#finder). Closed it is the round corner button; open, CSS grows it leftward to the full width
// (the magnifier is its first child, so it rides the left edge). Results are rows: poster, title, type and year.
let closeSearch = () => {};

/** One result row: the whole row is the link. */
function hitRow(rec) {
  const thumb = h('span', { class: 'thumb', style: rec.color ? `--pc:${rec.color}` : null });
  if (rec.poster) {
    const img = h('img', { src: art(rec.poster), alt: '', decoding: 'async', draggable: 'false', loading: 'lazy' });
    img.addEventListener('load', () => img.classList.add('in'));
    img.addEventListener('error', () => img.remove());
    thumb.append(img);
  }
  return h('li', {}, h('a', { class: 'hit', href: `#/${kindOf(rec)}/${rec.id}` }, thumb,
    h('span', { class: 'htext' }, h('b', { class: 'ht' }, rec.title),
      h('span', { class: 'hm' }, hitMeta(rec), ...chips(rec).slice(0, 1)))));
}

function initSearch() {
  const bar = $('#finder'), btn = $('#searchBtn'), q = $('#q'), out = $('#found'), res = $('#sresults'), x = $('#sx');
  const inner = [q, x];
  const isOpen = () => bar.dataset.open === 'true';
  const results = () => {
    const text = q.value.trim(), hits = searchHits(S.items, text);
    out.replaceChildren(...(hits.length ? hits.map(hitRow) : text ? [h('li', { class: 'snone' }, 'Hmm, nothing found. Try another name!')] : []));
    res.hidden = !isOpen() || !out.children.length;
    res.scrollTop = 0;
  };
  const open = () => {
    if (isOpen()) return;
    closeMenus();
    q.value = ''; out.replaceChildren(); res.hidden = true;
    for (const el of inner) el.inert = false;       // before focus(): an inert box cannot take focus, and iOS wants it inside the tap
    bar.dataset.open = 'true'; document.body.dataset.search = 'open';
    btn.setAttribute('aria-expanded', 'true');
    q.focus({ preventScroll: true });
  };
  closeSearch = () => {
    if (!isOpen()) return;
    bar.dataset.open = 'false'; delete document.body.dataset.search;
    btn.setAttribute('aria-expanded', 'false');
    q.blur(); q.value = ''; out.replaceChildren(); res.hidden = true;
    for (const el of inner) el.inert = true;
  };

  btn.addEventListener('click', () => { if (!isOpen()) open(); else q.focus({ preventScroll: true }); });
  x.addEventListener('click', () => closeSearch());
  x.addEventListener('pointerdown', (e) => e.preventDefault());   // keep the keyboard up
  $('#sscrim').addEventListener('click', () => closeSearch());
  bar.addEventListener('submit', (e) => { e.preventDefault(); q.blur(); });
  res.addEventListener('click', (e) => { if (e.target.closest('a')) closeSearch(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSearch(); });
  q.addEventListener('input', results);
}

// ----------------------------------------------------------------- router --
// Hash routes: #/ (home), #/movie/<id>, #/show/<id>[/<season index>|/next]. Every navigation is a real history
// entry, so the browser Back button, the iOS edge swipe and the on-screen Back button all agree. history.state
// carries a depth counter: Back goes back when there is somewhere to go, else home.
function route() {
  const st = history.state;
  if (st && typeof st.i === 'number') S.i = st.i;
  else { S.i = S.i == null ? 0 : S.i + 1; history.replaceState({ i: S.i }, '', location.href); }
  if (location.hash === S.cur) return;
  const prev = document.body.dataset.view;
  S.cur = location.hash;
  const [kind, id, n] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const rec = (kind === 'movie' || kind === 'show') ? S.byKey.get(kind + ':' + id) : null;
  const view = rec ? kind : 'home';
  if (prev === 'home' && view !== 'home') S.homeY = scrollY;
  document.body.dataset.view = view;
  for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== view;
  closeSearch(); updateTabs(); closeMenus();
  if (view === 'home') { setColor(); renderRows(); scrollTo(0, prev === 'home' ? 0 : S.homeY); return; }
  scrollTo(0, 0); setColor(rec.color);
  if (view === 'movie') openMovie(rec);
  else {
    const next = n === 'next';
    const i = n != null && !next && Number.isFinite(Number(n)) ? Math.min(Math.max(Number(n), 0), rec.seasons.length - 1) : null;
    openShow(rec, i, next);
  }
}

// ------------------------------------------------------------------- boot --
async function boot() {
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const onDetail = document.body.dataset.view !== 'home';
    S.homeY = 0;
    setScope(nextScope(S.scope, b.dataset.tab, onDetail));
    if (onDetail) location.hash = '#/';
  });
  $('#clearRecent').addEventListener('click', () => { store.set(KEYS.recent, []); renderRows(); });
  $('#retry').addEventListener('click', () => location.reload());
  addEventListener('hashchange', route);
  addEventListener('popstate', route);
  addEventListener('pageshow', () => { if (S.lib) renderRows(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lib) { renderRows(); updateBars(); } });
  const dock = $('#dock');                    // keep the bottom padding equal to the real footer height, so nothing hides behind it
  new ResizeObserver(() => { if (dock.offsetHeight) document.documentElement.style.setProperty('--dock', dock.offsetHeight + 'px'); }).observe(dock);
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
  S.movies = [...lib.movies]; S.shows = [...lib.shows];
  S.items = [...S.movies, ...S.shows].sort(by);
  for (const m of S.movies) S.byKey.set('movie:' + m.id, m);
  for (const s of S.shows) S.byKey.set('show:' + s.id, s);
  S.scope = 'all';                            // launch on Home: neither tab selected
  $('#loading').hidden = true;
  buildGrid();
  applyScope();
  initSearch();
  route();
}
boot();
