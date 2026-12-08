// @pocTriage: browser UI for the KidsMedia appliance (routing + rendering over library.json); not a data pipeline step.
// A poster grid, a detail page per movie or show, episode tiles. State (favourites, what was played, sorts) belongs to a
// PROFILE and lives on the Pi (/state/v1/); localStorage is the instant cache and an outbox feeds the sync (lib.js).
import {
  h, mediaPath, fold, sortKey, runtime, epCode, metaLine,
  makeStore, KEYS, favKey, toggleFavorite, progressOf, barRatio, pickRandomEpisode, nextUnwatched, allEpisodes,
  defaultSort, nextSort, sortRows, titleGet, showEpisodes, toggleSeason, scoreText, rtText, episodeRows, nextScope, pressedTab, searchHits, hitMeta,
  GRID_SORTS, SHOW_SORTS, readSort, chooseSort, flipSort, artUrl, playHash, parsePlayHash, parsePlayLink, withErrorMessage, mediaErrorText, fileEntry, stillOf, buildMediaIndex,
  PROFILE_KEY, PROFILES_CACHE, GUEST, pkey, favEntryKey, recentEntryKey, sortEntryKey, playedEntryKey, favoritesOf, recentOf, sortsOf, playedMap,
  voicePromptOn, shouldPlayPrompt, withVoicePref, UI_KEY, backoffMs, slugId, cleanName, validProfile, pickerDecision, migrationEntries, createProfileState,
} from './lib.js';

const $ = (s) => document.querySelector(s);
const store = makeStore();
const DEFAULT_C = '#6b4bd8';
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

const S = { ps: null, profiles: [], media: new Map(), under: null, playing: false, cb: null, lib: null, v: '', movies: [], shows: [], items: [], byKey: new Map(), cards: new Map(), scope: 'all', cur: null, i: null, homeY: 0 };
const art = (p) => artUrl(p, S.v);        // library.json urls carry ?v=<file hash>; old ones get the library version
const setColor = (c) => document.body.style.setProperty('--c', c || DEFAULT_C);
// Reads are synchronous on the profile's cached state (S.ps); every write is also queued for the Pi.
let pmemo = { state: null, n: -1, map: null };
const played = () => {                                    // { path: at } for every file of the catalogue marked played
  const st = S.ps.state();
  if (pmemo.state !== st || pmemo.n !== S.media.size) pmemo = { state: st, n: S.media.size, map: playedMap(st, S.media.keys()) };
  return pmemo.map;
};
const favorites = () => favoritesOf(S.ps.state());
const recent = () => recentOf(S.ps.state());
const sortOf = (view, allowed, dflt) => readSort(sortsOf(S.ps.state()), view, allowed.map((x) => x[0]), dflt);
const saveSort = (view, sort) => { S.ps.set(sortEntryKey(view), { key: sort.key, dir: sort.dir }); };
const lastPicks = () => store.get(pkey(S.ps.id, 'lastpick'), {});     // the last random pick per show stays on this device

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
  S.ps.set(playedEntryKey(path), true);
  S.ps.set(recentEntryKey(kind + ':' + rec.id), { t: Math.floor(Date.now() / 1000) });
  const li = document.querySelector(`.ep[data-path="${CSS.escape(path)}"] .shot`);
  if (li && !li.querySelector('.seen-mark')) li.append(h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓'));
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
  for (const b of document.querySelectorAll('#tabs button[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === on));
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

  const last = lastPicks();
  const favs = favorites().filter((k) => S.byKey.has(k));
  $('#favRow').replaceChildren(...favs.map((k) => {
    const it = S.byKey.get(k);
    if (kindOf(it) === 'movie') return smallCard(it, `#/movie/${it.id}`, '');
    // A favourite show plays a random episode in the browser straight from the tap (the play link is handled
    // inside the tap, see boot). The next pick is made after the tap.
    const ep = pickRandomEpisode(it, last[it.id]);
    const a = smallCard(it, playHash(ep.path), 'Surprise me!', { 'data-path': ep.path });
    a.addEventListener('click', () => {
      store.set(pkey(S.ps.id, 'lastpick'), { ...lastPicks(), [it.id]: a.dataset.path });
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
// The one way to play: a full-screen overlay with an HTML5 video. It is a history route (#/play/<path>), so Back and
// the iOS edge swipe close it. The video src is the relative /media/ url (nginx serves Range). Tapping a play link
// opens it synchronously inside the tap (see boot), which is what lets iOS start the video with sound.
const SAD = "Oops, this one won't play here.";
/** Follow a callback target once (success, cancel or error). Only targets parsePlayLink already vetted get here. */
function follow(target) {
  if (!S.cb || S.cb.done || !target) return false;
  S.cb.done = true; location.href = target;
  return true;
}
function openPlayer(m, path, link) {
  stopPrompt();
  const box = $('#player');
  const video = h('video', { controls: true, playsinline: true, preload: 'metadata', 'aria-label': m.title });
  if (link.autoplay) video.autoplay = true;
  // The picture (the episode still or the poster) is drawn over the video until it is really playing; the native poster
  // attribute is not drawn reliably before the first frame, which can be black.
  const pic = m.poster ? h('img', { class: 'pposter', src: art(m.poster), alt: '', draggable: 'false' }) : null;
  const err = h('p', { class: 'perr', hidden: true }, SAD);
  const big = h('button', { class: 'bigplay', hidden: true, 'aria-label': 'Play', onclick: () => { big.hidden = true; video.play().catch(fail); } }, icon('play'));
  const fail = () => {                                       // a real media error: tell the Shortcut if it asked, else say so
    if (video.dataset.closed) return;                        // tearing the player down can raise an 'empty src' error: not a failure
    big.hidden = true;
    const code = video.error ? video.error.code : 0;
    if (link.xError && follow(withErrorMessage(link.xError, mediaErrorText(code)))) return;
    err.hidden = false;
  };
  let counted = false;
  video.addEventListener('play', () => { if (!counted) { counted = true; if (m.rec) recordPlayed(m.rec, m.kind, path); } });
  video.addEventListener('playing', () => { big.hidden = true; err.hidden = true; if (pic) pic.hidden = true; });
  video.addEventListener('error', fail);
  video.addEventListener('ended', () => { if (link.xSuccess) follow(link.xSuccess); });
  if (link.t) video.addEventListener('loadedmetadata', () => { try { video.currentTime = Math.min(link.t, video.duration || link.t); } catch { /* not seekable yet */ } }, { once: true });
  box.replaceChildren(
    h('button', { class: 'round close', 'aria-label': 'Close the player', onclick: goBack }, icon('close')),
    h('div', { class: 'ptitle' }, h('b', {}, m.title), m.code ? h('span', {}, m.code) : null),
    h('div', { class: 'pstage' }, video, pic, big, err));
  box.hidden = false; S.playing = true; S.cb = { link, done: false };
  video.src = mediaPath(path);
  if (!link.autoplay) { big.hidden = false; return; }          // autoplay=0: wait for the big Play button
  const pr = video.play();
  if (pr && pr.catch) pr.catch((e) => { if (e && e.name === 'NotAllowedError') big.hidden = false; else if (!e || e.name !== 'AbortError') fail(); });
}
function closePlayer() {
  const box = $('#player');
  const video = box.querySelector('video');
  if (video) { video.dataset.closed = '1'; video.pause(); video.removeAttribute('src'); video.load(); }     // release the connection
  box.hidden = true; box.replaceChildren(); S.playing = false;
}

const backBtn = () => h('button', { class: 'round back', 'aria-label': 'Go back', onclick: goBack }, icon('back'));
function goBack() {
  if (S.i > 0) { history.back(); return; }
  const m = S.playing && S.media.get(parsePlayHash(location.hash));
  location.hash = m && m.rec ? `#/${m.kind}/${m.rec.id}` : '#/';
}

function heartBtn(rec) {
  const key = favKey(kindOf(rec), rec.id);
  const label = (on) => (on ? 'Remove from favorites' : 'Add to favorites');
  const on0 = favorites().includes(key);
  const b = h('button', { class: 'heart', type: 'button', 'data-key': key, 'aria-label': label(on0), 'aria-pressed': String(on0) }, icon('heart'));
  b.addEventListener('click', () => {
    const next = toggleFavorite(favorites(), key), on = next.includes(key);
    S.ps.set(favEntryKey(key), on ? true : null);
    b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', label(on));
    b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop');       // a quick springy pop (off under reduced motion, in CSS)
  });
  return b;
}
/** The title with the heart at its end: the last word and the button share a nowrap span, so the heart never sits alone on a line. */
function titleWithHeart(rec) {
  const words = rec.title.split(/\s+/).filter(Boolean), last = words.pop() || rec.title;
  return h('h1', {}, ...(words.length ? [words.join(' ') + ' '] : []), h('span', { class: 'nw' }, last, heartBtn(rec)));
}

// ------------------------------------------------------------------ movie --
function openMovie(rec) {
  const page = $('#movie');
  const [f0, ...more] = rec.files;
  page.replaceChildren(...[backBtn(), hero(rec), titleWithHeart(rec),
    h('p', { class: 'meta' }, metaLine([rec.year, runtime(f0.durationMin), rec.rating])),
    chips(rec).length ? h('div', { class: 'chips center' }, chips(rec)) : null,
    h('a', { class: 'play', href: playHash(f0.path) }, icon('play'), 'Play'),
    ...more.map((f) => h('div', {},
      h('p', { class: 'fname' }, f.path.split('/').pop().replace(/\.[^.]+$/, '')),
      h('a', { class: 'alt', href: playHash(f.path) }, icon('play'), 'Play this one')))].filter(Boolean));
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
  page.replaceChildren(backBtn(),
    h('div', { class: 'showhead' }, hero(rec),
      h('div', {}, titleWithHeart(rec),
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
  const pic = stillOf(rec, ep);                              // its own still, else the show's poster, always cropped to 16:9
  const code = epCode(season, ep);
  const title = code ? `${ep.title} (${code})` : ep.title;
  const li = h('li', { class: 'ep', 'data-path': ep.path });
  li.append(h('a', { class: 'eplink', href: playHash(ep.path), draggable: 'false' },
    h('div', { class: ep.still ? 'shot still' : 'shot', style: rec.color ? `--c:${rec.color}` : null },
      pic ? h('img', { src: art(pic), alt: '', draggable: 'false', decoding: 'async', loading: 'lazy' }) : null,
      h('span', { class: 'playicon', 'aria-hidden': 'true' }, icon('play')),
      p[ep.path] ? h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓') : null),
    h('div', { class: 'eptext' }, h('b', { class: 'eptitle' }, title),
      scoreText(ep.score) ? h('span', { class: 'chip', 'aria-label': 'Score ' + ep.score.toFixed(1) + ' out of 10' }, scoreText(ep.score)) : null,
      metaSpans([runtime(ep.durationMin), ep.year || rec.year, rec.rating]))));
  return li;
}

// ----------------------------------------------------------------- spoken prompt --
// 'Type letters or tap microphone to ask', rendered once with macOS say + afconvert (web/audio/, tools/make-prompt-audio.sh).
// One persistent <audio>, created lazily inside the first tap that opens the search (iOS only starts sound inside a gesture),
// then reused: a second tap restarts it, so two plays never overlap. A failure (blocked, missing file) is swallowed.
let promptAudio = null;
const voiceOn = () => voicePromptOn(S.ps && S.ps.get(UI_KEY));
function playPrompt() {                                   // call synchronously from the tap handler
  if (!shouldPlayPrompt({ ui: S.ps && S.ps.get(UI_KEY), text: '' })) return;
  try {
    if (!promptAudio) {
      promptAudio = document.createElement('audio');
      promptAudio.id = 'promptAudio'; promptAudio.preload = 'auto'; promptAudio.hidden = true;
      promptAudio.src = 'audio/search-prompt.m4a';
      document.body.append(promptAudio);
    }
    try { promptAudio.currentTime = 0; } catch { /* metadata not loaded yet: it starts at 0 anyway */ }
    const p = promptAudio.play();
    if (p && p.catch) p.catch((e) => console.debug('spoken prompt not played:', e && e.name));
  } catch (e) { console.debug('spoken prompt failed:', e && e.name); }
}
function stopPrompt() {
  if (!promptAudio) return;
  try { promptAudio.pause(); promptAudio.currentTime = 0; } catch { /* nothing to stop */ }
}
function paintVoice() {
  const b = $('#voiceBtn'), on = voiceOn();
  b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', 'Spoken hint: ' + (on ? 'on' : 'off'));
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
    if (q.value !== '') stopPrompt();                           // typing ends the spoken hint
    $('#voiceBtn').hidden = !isOpen() || q.value !== '';       // the switch shows only while the field is empty
  };
  const open = () => {
    if (isOpen()) return;
    closeMenus();
    q.value = ''; out.replaceChildren(); res.hidden = true;
    playPrompt();                                   // inside the tap, before anything else can await
    paintVoice(); $('#voiceBtn').hidden = false;
    for (const el of inner) el.inert = false;       // before focus(): an inert box cannot take focus, and iOS wants it inside the tap
    bar.dataset.open = 'true'; document.body.dataset.search = 'open';
    btn.setAttribute('aria-expanded', 'true');
    q.focus({ preventScroll: true });
  };
  closeSearch = () => {
    if (!isOpen()) return;
    stopPrompt(); $('#voiceBtn').hidden = true;
    bar.dataset.open = 'false'; delete document.body.dataset.search;
    btn.setAttribute('aria-expanded', 'false');
    q.blur(); q.value = ''; out.replaceChildren(); res.hidden = true;
    for (const el of inner) el.inert = true;
  };

  btn.addEventListener('click', () => { if (!isOpen()) open(); else { if (q.value === '') playPrompt(); q.focus({ preventScroll: true }); } });   // a second tap restarts the hint
  x.addEventListener('click', () => closeSearch());
  x.addEventListener('pointerdown', (e) => e.preventDefault());   // keep the keyboard up
  $('#sscrim').addEventListener('click', () => closeSearch());
  bar.addEventListener('submit', (e) => { e.preventDefault(); q.blur(); });
  res.addEventListener('click', (e) => { if (e.target.closest('a')) closeSearch(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSearch(); });
  q.addEventListener('input', results);
  $('#voiceBtn').addEventListener('click', () => {
    const on = !voiceOn();
    S.ps.set(UI_KEY, withVoicePref(S.ps.get(UI_KEY), on)); if (!on) stopPrompt();
    paintVoice();
  });
  $('#voiceBtn').addEventListener('pointerdown', (e) => e.preventDefault());   // keep the keyboard up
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
  const wasPlaying = S.playing;
  S.cur = location.hash;
  closeSearch(); closeMenus();
  const link = parsePlayLink(location.hash, location.origin);
  if (link !== null) {                                       // the player, drawn over the page of the title it belongs to
    const m = S.media.get(link.path) || fileEntry(link.path, link.title);   // a file outside the catalogue still plays
    if (m.rec) { if (S.under !== m.kind + ':' + m.rec.id) showDetail(m.kind, m.rec, null); }   // a reload or a deep link: draw that page underneath
    else if (document.body.dataset.view !== 'home') showHomeView();
    openPlayer(m, link.path, link);
    return;
  }
  if (wasPlaying) {
    const cb = S.cb; closePlayer();
    if (cb && !cb.done && cb.link.xCancel) { S.cb = cb; follow(cb.link.xCancel); return; }   // closed with the button or Back: tell the Shortcut
    S.cb = null;
  }
  const [kind, id, n] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const rec = (kind === 'movie' || kind === 'show') ? S.byKey.get(kind + ':' + id) : null;
  if (wasPlaying && rec && S.under === kind + ':' + id) return;   // Back from the player: the page underneath is untouched
  const prev = document.body.dataset.view;
  if (!rec) {
    document.body.dataset.view = 'home'; S.under = null;
    for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== 'home';
    updateTabs(); setColor(); renderRows(); scrollTo(0, prev === 'home' ? 0 : S.homeY);
    return;
  }
  if (prev === 'home') S.homeY = scrollY;
  const next = n === 'next';
  const i = n != null && !next && Number.isFinite(Number(n)) && kind === 'show' ? Math.min(Math.max(Number(n), 0), rec.seasons.length - 1) : null;
  showDetail(kind, rec, i, next);
}

/** Make Home the visible page (used under the player for a file that has no title page). */
function showHomeView() {
  document.body.dataset.view = 'home'; S.under = null;
  for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== 'home';
  updateTabs(); setColor(); renderRows();
}

/** Draw a movie or show page and make it the visible one. */
function showDetail(kind, rec, seasonIdx, scrollToNext) {
  document.body.dataset.view = kind; S.under = kind + ':' + rec.id;
  for (const [k, el] of Object.entries({ home: $('#home'), movie: $('#movie'), show: $('#show') })) el.hidden = k !== kind;
  updateTabs(); scrollTo(0, 0); setColor(rec.color);
  if (kind === 'movie') openMovie(rec); else openShow(rec, seasonIdx, scrollToNext);
}

// --------------------------------------------------------------- profiles --
// Who is watching: a profile lives on the Pi, the id of the active one is remembered per origin. The picker is a full
// screen of big round avatars. Without the server (offline first load) the child gets a friendly card, with a
// local-only 'guest' profile as the way in.
const EMOJIS = ['🦊', '🐼', '🐸', '🦁', '🐙', '🦄', '🐯', '🐵', '🐰', '🐧', '🐶', '🐱'];
const COLORS = ['#ffd23f', '#ff6b6b', '#4ee6c0', '#9b6bff', '#4dabf7', '#ff9f43', '#f78fb3', '#7bd389'];
const GUEST_PROFILE = { id: GUEST, name: 'Guest', emoji: '🙂', color: '#9aa0a6' };

/** fetch with a time limit; a hung connection must never hang the app. */
async function fetchT(url, init = {}, ms = 8000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); } finally { clearTimeout(t); }
}
/** The server's profile list, or null when it cannot be reached. */
async function fetchProfiles() {
  try {
    const r = await fetchT('/state/v1/profiles', { cache: 'no-store' }, 6000);
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j.profiles) ? j.profiles.filter(validProfile) : null;
  } catch { return null; }
}
const guestSession = () => { try { return sessionStorage.getItem('km.v1.guest') === '1'; } catch { return false; } };
const profileOf = (id) => (id === GUEST ? GUEST_PROFILE : S.profiles.find((p) => p.id === id)) || null;

function avatar(p, cls = '') {
  return h('span', { class: 'av ' + cls, style: `--pc:${p.color}`, 'aria-hidden': 'true' }, h('span', { class: 'ave' }, p.emoji));
}

/** The full-screen picker. Resolves with a profile id, or null when cancelled (only when `cancelable`). */
function showPicker({ cancelable, current }) {
  return new Promise((resolve) => {
    const box = $('#who');
    const done = (id) => { box.hidden = true; box.replaceChildren(); document.body.classList.remove('whoopen'); resolve(id); };
    const grid = () => {
      const tiles = S.profiles.map((p) => h('button', { class: 'wtile', 'aria-label': p.name, 'aria-current': String(p.id === current), onclick: () => done(p.id) },
        avatar(p, 'big'), h('span', { class: 'wname' }, p.name)));
      tiles.push(h('button', { class: 'wtile add', 'aria-label': 'Add a new profile', onclick: addForm },
        h('span', { class: 'av big plus', 'aria-hidden': 'true' }, h('span', { class: 'ave' }, '+')), h('span', { class: 'wname' }, 'New')));
      box.replaceChildren(...[cancelable ? h('button', { class: 'round wclose', 'aria-label': 'Close', onclick: () => done(null) }, icon('close')) : null,
        h('h1', {}, "Who's watching?"), h('div', { class: 'wgrid' }, tiles)].filter(Boolean));
      box.scrollTop = 0;
    };
    const addForm = () => {
      let emoji = EMOJIS[0], color = COLORS[0];
      const name = h('input', { id: 'wname', type: 'text', maxlength: '24', placeholder: 'Your name', autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': 'Your name' });
      const prev = h('span', { class: 'wprev' });
      const msg = h('p', { class: 'wmsg', role: 'status' });
      const paintPrev = () => prev.replaceChildren(avatar({ emoji, color }, 'big'));
      const pick = (list, get, set, label) => h('div', { class: label === 'emoji' ? 'wpick emo' : 'wpick col', role: 'radiogroup', 'aria-label': label === 'emoji' ? 'Pick a picture' : 'Pick a colour' },
        ...list.map((x) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(get() === x), 'aria-label': label === 'emoji' ? x : 'Colour ' + x, style: label === 'emoji' ? null : `--pc:${x}`,
          onclick: (e) => { set(x); for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-checked', String(b === e.currentTarget)); paintPrev(); } }, label === 'emoji' ? x : '')));
      const save = h('button', { class: 'big', type: 'submit' }, 'Save');
      const form = h('form', { class: 'wform', onsubmit: async (e) => {
        e.preventDefault();
        const nm = cleanName(name.value), id = slugId(nm, S.profiles.map((p) => p.id));
        if (!nm || !id) { msg.textContent = 'Type a name with letters or numbers'; name.focus(); return; }
        save.disabled = true; msg.textContent = '';
        try {
          const rec = { name: nm, emoji, color };
          const r = await fetchT('/state/v1/profiles/' + id, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rec) });
          if (!r.ok) throw new Error(r.status);
          S.profiles = [...S.profiles.filter((p) => p.id !== id), { id, ...rec }];
          store.set(PROFILES_CACHE, S.profiles);
          done(id);
        } catch { save.disabled = false; msg.textContent = "Can't save right now. Try again!"; }
      } }, prev, name, pick(EMOJIS, () => emoji, (x) => { emoji = x; }, 'emoji'), pick(COLORS, () => color, (x) => { color = x; }, 'color'), msg,
        h('div', { class: 'wbtns' }, save, h('button', { class: 'link big2', type: 'button', onclick: grid }, 'Back')));
      box.replaceChildren(h('h1', {}, 'New profile'), form);
      paintPrev(); box.scrollTop = 0;
    };
    box.hidden = false; document.body.classList.add('whoopen');
    grid();
  });
}

/** The 'Can't reach KidsMedia' card. Resolves 'retry' or 'guest'. */
function showUnreachable() {
  return new Promise((resolve) => {
    const box = $('#who');
    const go = (v) => { box.hidden = true; box.replaceChildren(); document.body.classList.remove('whoopen'); resolve(v); };
    box.replaceChildren(h('div', { class: 'wcard' }, h('div', { class: 'wsad', 'aria-hidden': 'true' }, '😴'),
      h('h1', {}, "Can't reach KidsMedia"), h('p', {}, 'Is the box on? Is this the right Wi-Fi?'),
      h('button', { class: 'big', onclick: () => go('retry') }, 'Try again'),
      h('button', { class: 'link big2', onclick: () => go('guest') }, 'Use without a profile')));
    box.hidden = false; document.body.classList.add('whoopen');
  });
}

/** Decide who is watching: the stored profile, a pick, or a guest. Resolves with the profile id. */
async function chooseProfile() {
  let active = store.get(PROFILE_KEY, null);
  if (typeof active !== 'string') active = null;
  if (!active && guestSession()) return GUEST;
  const cached = store.get(PROFILES_CACHE, null);
  S.profiles = Array.isArray(cached) ? cached.filter(validProfile) : [];
  for (;;) {
    // With a remembered profile the app starts at once and the list is refreshed behind it; without one the list is awaited.
    const fetched = active ? null : await fetchProfiles();
    if (fetched) { S.profiles = fetched; store.set(PROFILES_CACHE, fetched); }
    const d = pickerDecision({ active, fetched, cached: S.profiles });
    if (d === 'enter') { refreshProfilesLater(active); return active; }
    if (d === 'pick') {
      const id = await showPicker({ cancelable: false, current: null });
      store.set(PROFILE_KEY, id); return id;
    }
    if ((await showUnreachable()) === 'guest') { try { sessionStorage.setItem('km.v1.guest', '1'); } catch { /* memory only */ } return GUEST; }
  }
}
/** Behind a running app: re-read the list; if the server does not know the stored id (a wiped Pi), ask who is watching. */
async function refreshProfilesLater(active) {
  if (active === GUEST) return;
  const list = await fetchProfiles();
  if (!list) return;
  S.profiles = list; store.set(PROFILES_CACHE, list); paintMe();
  if (pickerDecision({ active, fetched: list, cached: list }) === 'pick') await switchProfile(false);
}
/** Open the picker over the running app; a different choice reloads the page on that profile (the safest way to swap every cache). */
async function switchProfile(cancelable = true) {
  const now = S.ps ? S.ps.id : null;
  const list = await fetchProfiles(); if (list) { S.profiles = list; store.set(PROFILES_CACHE, list); }
  const id = await showPicker({ cancelable, current: now });
  if (!id || id === now) return;
  store.set(PROFILE_KEY, id); try { sessionStorage.removeItem('km.v1.guest'); } catch { /* ignore */ }
  history.replaceState(null, '', location.pathname + location.search); location.reload();
}

// ------------------------------------------------------------------- sync --
const SYNC = { fails: 0, timer: null, deb: null };
const SYNC_TEXT = { synced: 'saved on the box', pending: 'waiting to save', offline: 'not connected' };
function paintMe() {
  const b = $('#meBtn'); if (!b || !S.ps) return;
  const p = profileOf(S.ps.id) || { name: S.ps.id, emoji: (S.ps.id[0] || '?').toUpperCase(), color: GUEST_PROFILE.color };
  const st = S.ps.status();
  b.style.setProperty('--pc', p.color);
  b.querySelector('.ave').textContent = p.emoji;
  b.dataset.sync = st;
  b.setAttribute('aria-label', `${p.name}. ${SYNC_TEXT[st]}. Tap to change who is watching`);
}
async function runSync() {
  if (!S.ps || S.ps.guest) return;
  clearTimeout(SYNC.timer);
  const r = await S.ps.cycle();
  if (r.ok) SYNC.fails = 0;
  else { SYNC.fails++; SYNC.timer = setTimeout(() => { if (!document.hidden) runSync(); }, backoffMs(SYNC.fails)); }
  paintMe();
}
function startSync() {
  const kick = () => { clearTimeout(SYNC.deb); SYNC.deb = setTimeout(runSync, 800); paintMe(); };
  SYNC.kick = kick;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) runSync(); });
  addEventListener('storage', (e) => { if (e.key && e.key.startsWith('km.v1.p.' + S.ps.id + '.') && S.ps.adopt()) { /* onChange redraws */ } else if (e.key && e.key.startsWith('km.v1.p.' + S.ps.id + '.outbox')) kick(); });
  addEventListener('online', runSync);
  addEventListener('offline', paintMe);
  setInterval(() => { if (!document.hidden && SYNC.fails === 0) runSync(); }, 30000);
  runSync();
}
/** The server brought something new: redraw what depends on the profile state. */
function refreshFromState() {
  paintMe();
  if (!S.lib) return;
  renderRows(); updateBars();
  if (gridSort && document.body.dataset.view === 'home') applySort();
  const p = played();
  for (const b of document.querySelectorAll('.heart[data-key]')) { const on = favorites().includes(b.dataset.key); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', on ? 'Remove from favorites' : 'Add to favorites'); }
  for (const shot of document.querySelectorAll('.ep[data-path] .shot')) {
    const on = !!p[shot.closest('.ep').dataset.path], mark = shot.querySelector('.seen-mark');
    if (on && !mark) shot.append(h('span', { class: 'seen-mark', 'aria-label': 'Watched' }, '✓')); else if (!on && mark) mark.remove();
  }
}
/** One time: the old per-browser stores become entries of the first profile chosen on this origin. They stay in place as a backup. */
function migrateOnce(id) {
  const flag = pkey(id, 'migrated'), origin = 'km.v1.migrated-origin';
  if (store.get(flag, false)) return;
  store.set(flag, true);
  if (store.get(origin, null)) return;                       // another profile already took the old data: a new child starts clean
  store.set(origin, id);
  const old = { favorites: store.get(KEYS.favorites, null), played: store.get(KEYS.played, null), recent: store.get(KEYS.recent, null), sort: store.get(KEYS.sort, null), prefs: store.get(KEYS.prefs, null) };
  S.ps.putMany(migrationEntries(old));
}

// ------------------------------------------------------------------- boot --
async function boot() {
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    const onDetail = document.body.dataset.view !== 'home';
    S.homeY = 0;
    setScope(nextScope(S.scope, b.dataset.tab, onDetail));
    if (onDetail) location.hash = '#/';
  });
  // Play links open the player synchronously inside the tap, so iOS lets the video start with sound.
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="#/play/"]');
    if (!a || e.defaultPrevented) return;
    e.preventDefault(); location.hash = a.getAttribute('href'); route();
  });
  $('#clearRecent').addEventListener('click', () => { for (const r of recentOf(S.ps.state(), Infinity)) S.ps.set(recentEntryKey(r.kind + ':' + r.id), null); renderRows(); });
  $('#retry').addEventListener('click', () => location.reload());
  addEventListener('hashchange', route);
  addEventListener('popstate', route);
  addEventListener('pageshow', () => { if (S.lib) renderRows(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.lib) { renderRows(); updateBars(); } });
  const dock = $('#dock');                    // keep the bottom padding equal to the real footer height, so nothing hides behind it
  new ResizeObserver(() => { if (dock.offsetHeight) document.documentElement.style.setProperty('--dock', dock.offsetHeight + 'px'); }).observe(dock);
  const libP = (async () => {
    try { const r = await fetch('/data/library.json', { cache: 'no-cache' }); if (!r.ok) throw new Error(r.status); return await r.json(); } catch { return null; }
  })();
  const id = await chooseProfile();
  S.ps = createProfileState({ store, id, io: { fetchFn: (u, i) => fetchT(u, i, 10000), onChange: refreshFromState, onDirty: () => { if (SYNC.kick) SYNC.kick(); } } });
  migrateOnce(id);
  $('#meBtn').addEventListener('click', () => switchProfile(true));
  const lib = await libP;
  if (!lib) { $('#loading').hidden = true; $('#error').hidden = false; paintMe(); startSync(); return; }
  S.lib = lib; S.v = encodeURIComponent(lib.generated);
  const by = (a, b) => (sortKey(a.title) < sortKey(b.title) ? -1 : 1);
  S.movies = [...lib.movies]; S.shows = [...lib.shows];
  S.media = buildMediaIndex(S.movies, S.shows);
  S.items = [...S.movies, ...S.shows].sort(by);
  for (const m of S.movies) S.byKey.set('movie:' + m.id, m);
  for (const s of S.shows) S.byKey.set('show:' + s.id, s);
  S.scope = 'all';                            // launch on Home: neither tab selected
  $('#loading').hidden = true;
  buildGrid();
  applyScope();
  initSearch();
  route();
  paintMe(); startSync();
}
boot();
