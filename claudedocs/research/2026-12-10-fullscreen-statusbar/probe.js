// Fullscreen and status bar probe (issue #95). Throwaway: it reads facts and runs two fullscreen requests on a tap. It changes nothing in the app.
const $ = (id) => document.getElementById(id);
const stage = $('stage');
const out = $('out');
const log = [];

function insets() {
  const p = $('insets');
  const cs = getComputedStyle(p);
  return { top: cs.paddingTop, right: cs.paddingRight, bottom: cs.paddingBottom, left: cs.paddingLeft };
}
function mode() {
  for (const m of ['fullscreen', 'standalone', 'minimal-ui', 'browser']) {
    if (matchMedia(`(display-mode: ${m})`).matches) return m;
  }
  return 'none matched';
}
function fsEl() {
  const e = document.fullscreenElement || document.webkitFullscreenElement;
  return e ? (e.id || e.tagName) : 'none';
}
function facts() {
  const vv = window.visualViewport;
  const i = insets();
  return {
    'display-mode': mode(),
    'navigator.standalone': String(navigator.standalone),
    'fullscreenEnabled': String(document.fullscreenEnabled),
    'webkitFullscreenEnabled': String(document.webkitFullscreenEnabled),
    'fullscreenElement now': fsEl(),
    'innerWidth x innerHeight': `${innerWidth} x ${innerHeight}`,
    'screen.width x screen.height': `${screen.width} x ${screen.height}`,
    'visualViewport': vv ? `${Math.round(vv.width)} x ${Math.round(vv.height)}` : 'n/a',
    'height gap (screen - inner)': String(screen.height - innerHeight),
    'safe-area top / bottom': `${i.top} / ${i.bottom}`,
    'userAgent': navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 90),
  };
}
function render() {
  const f = facts();
  out.textContent = Object.entries(f).map(([k, v]) => `${k}: ${v}`).join('\n')
    + (log.length ? '\n\n' + log.slice(-6).join('\n') : '');
}
function note(s) { log.push(`${new Date().toLocaleTimeString()}  ${s}`); render(); }

async function ask(name, el) {
  const fn = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!fn) { note(`${name}: no requestFullscreen on this element`); return; }
  try {
    const r = fn.call(el);
    if (r && r.then) await r;
    note(`${name}: accepted (fullscreenElement = ${fsEl()})`);
  } catch (e) {
    note(`${name}: refused (${e && e.name ? e.name : 'error'}: ${e && e.message ? e.message : ''})`);
  }
}
function leave() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen;
  if (fn) { try { const r = fn.call(document); if (r && r.catch) r.catch(() => {}); } catch { /* already out */ } }
}

$('b-stage').addEventListener('click', () => ask('stage', stage));
$('b-page').addEventListener('click', () => ask('page', document.documentElement));
$('b-exit').addEventListener('click', leave);
$('overlay').addEventListener('click', () => note('overlay button tapped: the layer on top of the stage works'));
for (const ev of ['resize', 'orientationchange', 'fullscreenchange', 'webkitfullscreenchange']) {
  addEventListener(ev, () => setTimeout(() => note(`${ev}: inner ${innerWidth} x ${innerHeight}, fullscreenElement ${fsEl()}`), 150));
  document.addEventListener(ev, () => setTimeout(() => note(`${ev}: inner ${innerWidth} x ${innerHeight}, fullscreenElement ${fsEl()}`), 150));
}
render();
