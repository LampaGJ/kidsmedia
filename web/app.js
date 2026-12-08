// @pocTriage: browser UI for the KidsMedia appliance (routing + rendering over library.json); not a data pipeline step.
import {
  h, infuseUrl, mediaPath, fold, sortKey, runtime, isHeavy, hue, epLabel,
  loadRecent, pushRecent, clearRecent, pref,
} from './lib.js';

const $ = (s) => document.querySelector(s);
const HEAVY_NOTE = 'High quality file; may stutter on Wi-Fi';
const ICONS = {
  play: 'M8 5v14l11-7z',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  screen: 'M3 5h18v11H3zM8 20h8M12 16v4',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5',
};
const icon = (name, fill) => {
  const s = h('span', { class: 'ico', 'aria-hidden': 'true' });
  s.innerHTML = '<svg viewBox="0 0 24 24"' + (fill ? ' fill="currentColor"' : ' fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"') +
    '><path d="' + ICONS[name] + '"/></svg>';
  return s;
};

const S = { lib: null, v: '', items: [], byKey: new Map(), cards: new Map(), q: '', tab: pref.get('tab', 'all'), hops: 0, cur: null, scroll: 0 };

// ---------------------------------------------------------------- posters --
function poster(rec, lazy = true) {
  const wrap = h('div', { class: 'poster' });
  const tile = () => h('div', { class: 'tile', style: `--h:${hue(rec.title)}` }, h('span', {}, rec.title));
  if (rec.poster) {
    const img = h('img', { src: `/data/${rec.poster}?v=${S.v}`, alt: '', width: 300, height: 450, decoding: 'async', loading: lazy ? 'lazy' : null });
    img.addEventListener('load', () => img.classList.add('in'));
    img.addEventListener('error', () => img.replaceWith(tile()));
    wrap.append(img);
  } else wrap.append(tile());
  return wrap;
}

// ------------------------------------------------------------------- home --
function buildHome() {
  const grid = $('#grid');
  for (const it of S.items) {
    const a = h('a', { class: 'card', href: `#/${it.kind}/${it.id}` }, poster(it),
      it.kind === 'show' ? h('span', { class: 'badge' }, 'TV') : null,
      h('span', { class: 't' }, it.title));
    S.cards.set(it.id, a);
    grid.append(a);
  }
}

function applyFilter() {
  const q = fold(S.q.trim());
  let shown = 0;
  for (const it of S.items) {
    const ok = (S.tab === 'all' || (S.tab === 'movies') === (it.kind === 'movie')) &&
      (!q || it.folded.includes(q));
    S.cards.get(it.id).hidden = !ok;
    if (ok) shown++;
  }
  const empty = $('#empty');
  empty.hidden = shown > 0;
  empty.textContent = q ? `Nothing called "${S.q.trim()}" yet` : 'Nothing here yet';
  for (const b of document.querySelectorAll('#tabs button')) b.setAttribute('aria-pressed', String(b.dataset.tab === S.tab));
  renderRecent(!q);
}

function renderRecent(allowed) {
  const row = $('#recentRow');
  const list = loadRecent().filter((r) => S.byKey.has(r.kind + ':' + r.id) &&
    (S.tab === 'all' || (S.tab === 'movies') === (r.kind === 'movie')));
  row.replaceChildren(...list.map((r) => {
    const rec = S.byKey.get(r.kind + ':' + r.id);
    const href = r.kind === 'show' ? `#/show/${r.id}/${r.season || 0}` : `#/movie/${r.id}`;
    return h('a', { class: 'card small', href }, poster(rec), h('span', { class: 't' }, rec.title),
      r.sub ? h('span', { class: 'sub' }, r.sub) : null);
  }));
  $('#recent').hidden = !allowed || !list.length;
}

// ------------------------------------------------------------------ play --
function playLink(path, cls, label, onPlay) {
  return h('a', { class: cls, href: infuseUrl(path), onclick: onPlay }, icon('play', true), label);
}

function openPlayer(path, title) {
  const box = $('#player');
  const video = h('video', { controls: true, playsinline: true, autoplay: true, preload: 'metadata', src: mediaPath(path) });
  const msg = h('p', { class: 'perr', hidden: true }, "This one won't play here. Try Infuse.");
  video.addEventListener('error', () => { msg.hidden = false; });
  const close = () => {
    video.pause(); video.removeAttribute('src'); video.load();
    box.hidden = true; box.replaceChildren();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  box.replaceChildren(h('div', { class: 'pbar' }, h('b', {}, title),
    h('button', { class: 'x', 'aria-label': 'Close player', onclick: close }, icon('close'))), video, msg);
  box.hidden = false;
}

const remember = (rec, extra) => { pushRecent({ id: rec.id, kind: rec.kind, ...extra }); };

// ------------------------------------------------------------ movie sheet --
function openMovie(rec) {
  const sheet = $('#sheet');
  const files = rec.files;
  const multi = files.length > 1;
  const f0 = files[0];
  const body = h('div', { class: 'card-body' },
    h('h1', {}, rec.title),
    h('p', { class: 'meta' }, [rec.year, runtime(f0.durationMin)].filter(Boolean).join(' · ')),
    ...files.map((f, i) => h('div', { class: 'file' },
      multi ? h('p', { class: 'fname' }, f.path.split('/').pop().replace(/\.[^.]+$/, '')) : null,
      playLink(f.path, 'btn primary', 'Play', () => remember(rec, { poster: rec.poster, sub: '' })),
      h('button', { class: 'btn ghost', onclick: () => openPlayer(f.path, rec.title) }, icon('screen'), 'Play in browser'),
      isHeavy(f.bitrateMbps) ? h('p', { class: 'note' }, HEAVY_NOTE) : null)));
  sheet.replaceChildren(
    h('div', { class: 'backdrop', onclick: closeSheet }),
    h('div', { class: 'panel', role: 'dialog', 'aria-label': rec.title },
      h('button', { class: 'x', 'aria-label': 'Close', onclick: closeSheet }, icon('close')),
      poster(rec, false), body));
  sheet.hidden = false;
  document.body.classList.add('lock');
}

function closeSheet() {
  if (S.hops > 0) { S.hops--; history.back(); } else location.hash = '#/';
}
function hideSheet() {
  $('#sheet').hidden = true; $('#sheet').replaceChildren();
  document.body.classList.remove('lock');
}

// -------------------------------------------------------------- show page --
function openShow(rec, seasonIdx) {
  const page = $('#show');
  const idx = Math.min(Math.max(seasonIdx, 0), rec.seasons.length - 1);
  const season = rec.seasons[idx];
  const total = rec.seasons.reduce((n, s) => n + s.episodes.length, 0);
  const seasonChips = rec.seasons.length > 1 ? h('nav', { class: 'chips seasons', 'aria-label': 'Seasons' },
    rec.seasons.map((s, i) => h('button', {
      'aria-pressed': String(i === idx),
      onclick: () => { history.replaceState(null, '', `#/show/${rec.id}/${i}`); S.cur = location.hash; openShow(rec, i); },
    }, s.name))) : null;
  page.replaceChildren(
    h('div', { class: 'bar' }, h('button', { class: 'back', onclick: backHome }, icon('back'), 'Back')),
    h('div', { class: 'showhead' }, poster(rec, false),
      h('div', {}, h('h1', {}, rec.title),
        h('p', { class: 'meta' }, `${rec.seasons.length} season${rec.seasons.length > 1 ? 's' : ''} · ${total} episode${total > 1 ? 's' : ''}`))),
    seasonChips,
    h('ul', { class: 'eps' }, season.episodes.map((ep) => {
      const label = epLabel(ep);
      const main = h('a', {
        class: 'epmain', href: infuseUrl(ep.path),
        onclick: () => remember(rec, { season: idx, sub: `${season.name}${label ? ' · E' + label : ''} · ${ep.title}` }),
      }, h('span', { class: 'num' }, label || '•'),
        h('span', { class: 'meta' }, h('b', {}, ep.title), h('small', {}, runtime(ep.durationMin)),
          isHeavy(ep.bitrateMbps) ? h('small', { class: 'note' }, HEAVY_NOTE) : null),
        h('span', { class: 'go' }, icon('play', true)));
      return h('li', { class: 'ep' }, main,
        h('button', { class: 'alt', 'aria-label': 'Play in browser', onclick: () => openPlayer(ep.path, ep.title) }, icon('screen')));
    })));
}

function backHome() {
  if (S.hops > 0) { S.hops--; history.back(); } else location.hash = '#/';
}

// ----------------------------------------------------------------- router --
function route() {
  if (location.hash === S.cur) return;
  if (S.cur !== null) S.hops++;
  S.cur = location.hash;
  const [kind, id, n] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const rec = (kind === 'movie' || kind === 'show') ? S.byKey.get(kind + ':' + id) : null;
  const home = $('#home'), show = $('#show');
  hideSheet();
  if (kind === 'show' && rec) {
    if (!home.hidden) S.scroll = scrollY;
    const last = loadRecent().find((r) => r.id === id);
    document.body.dataset.view = 'show';
    home.hidden = true; show.hidden = false;
    openShow(rec, n != null ? Number(n) : (last && last.season) || 0);
    scrollTo(0, 0);
    return;
  }
  const wasShow = !show.hidden;
  document.body.dataset.view = 'home';
  show.hidden = true; show.replaceChildren(); home.hidden = false;
  renderRecent(!S.q.trim());
  if (wasShow) scrollTo(0, S.scroll);
  if (kind === 'movie' && rec) openMovie(rec);
}

// ------------------------------------------------------------------- boot --
async function boot() {
  $('#q').addEventListener('input', (e) => { S.q = e.target.value; applyFilter(); });
  $('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    S.tab = b.dataset.tab; pref.set('tab', S.tab); applyFilter();
  });
  $('#clearRecent').addEventListener('click', () => { clearRecent(); renderRecent(true); });
  $('#retry').addEventListener('click', () => location.reload());
  addEventListener('hashchange', route);
  addEventListener('popstate', route);

  let lib;
  try {
    const r = await fetch('/data/library.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    lib = await r.json();
  } catch {
    $('#loading').hidden = true; $('#error').hidden = false; return;
  }
  S.lib = lib; S.v = encodeURIComponent(lib.generated);
  S.items = [...lib.movies.map((m) => ({ ...m, kind: 'movie' })), ...lib.shows.map((s) => ({ ...s, kind: 'show' }))]
    .sort((a, b) => (sortKey(a.title) < sortKey(b.title) ? -1 : 1));
  for (const it of S.items) { it.folded = fold(it.title) + (it.year ? ' ' + it.year : ''); S.byKey.set(it.kind + ':' + it.id, it); }
  $('#loading').hidden = true;
  buildHome();
  applyFilter();
  route();
}
boot();
