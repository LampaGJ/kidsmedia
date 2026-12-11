# @pocTriage: (simplify-redteam stage 2 verifier) throwaway: apply one proposed edit to a scratch copy of HEAD (never the repo) and run the suite there, to see exactly which tests break.
import os, re, shutil, subprocess, sys

BASE = '/tmp/verify-km/base'
def fresh(name):
    d = '/tmp/verify-km/s-' + name
    if os.path.exists(d): shutil.rmtree(d)
    shutil.copytree(BASE, d, symlinks=True)
    return d
def rd(d, f): return open(os.path.join(d, f)).read()
def wr(d, f, s): open(os.path.join(d, f), 'w').write(s)
def sub(d, f, old, new, count=1):
    s = rd(d, f)
    assert old in s, (f, old[:60])
    wr(d, f, s.replace(old, new, count))
def regex_sub(d, f, pat, new, flags=0):
    s = rd(d, f); n = re.subn(pat, new, s, flags=flags)
    assert n[1] >= 1, (f, pat[:60]); wr(d, f, n[0])
def run(d):
    r = subprocess.run(['node', '--test', 'tests/lib.test.mjs'], cwd=d, capture_output=True, text=True)
    out = r.stdout + r.stderr
    fails = re.findall(r'^\s*✖ (.+?) \(', out, flags=re.M)
    tot = re.search(r'ℹ tests (\d+)', out), re.search(r'ℹ pass (\d+)', out), re.search(r'ℹ fail (\d+)', out)
    # find the assertion line in tests for each failure
    lines = re.findall(r'tests/lib\.test\.mjs:(\d+):\d+', out)
    return [t.group(1) if t else '?' for t in tot], fails, sorted(set(int(x) for x in lines))

def e_mash(d):   # simplification/altitude/responsiveness: exempt state toggles from the lock
    sub(d, 'web/app.js', "    if (!tapAllowed(ts)) { e.preventDefault(); e.stopImmediatePropagation(); return; }\n    const now = performance.now();",
        "    if (!tapAllowed(ts)) { e.preventDefault(); e.stopImmediatePropagation(); return; }\n    if (t.closest('.seg-label, .seg-arrow, .smitem, #tabs button, #searchBtn, #sx, .heart, .pill')) return;   // a state toggle repeats freely; only a navigation waits\n    const now = performance.now();")
def e_touchmove(d):   # bare-html#1: delete the non-passive touchmove
    sub(d, 'web/app.js', "  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });       // two fingers never scroll or zoom\n", "")
def e_palm(d):   # ruling 1: palm touchstart passive, veto at the click: touchStep learns 'palm'
    sub(d, 'web/app.js', "document.addEventListener('touchstart', (e) => { for (const t of e.changedTouches) if (isPalm(t.radiusX, t.radiusY)) { e.preventDefault(); return; } }, { capture: true, passive: false });",
        "document.addEventListener('touchstart', (e) => { for (const t of e.changedTouches) if (isPalm(t.radiusX, t.radiusY)) { ts = touchStep(ts, { type: 'palm' }); return; } }, { capture: true, passive: true });")
    sub(d, 'web/lib.js', "  return { ids: s.ids.filter((i) => i !== ev.id), multi: s.multi };\n}", "  if (ev.type === 'palm') return { ids: s.ids, multi: true };\n  return { ids: s.ids.filter((i) => i !== ev.id), multi: s.multi };\n}")
def e_imports(d):   # nine unused names
    for n in ['fold', 'metaLine', 'nextSort', 'pullOffset', 'PULL_FIRE', 'stripPlacement', 'withSfxPref', 'sfxOn', 'sfxVolume']:
        s = rd(d, 'web/app.js'); head, rest = s.split("\n// ", 1) if False else (s[:s.index('const $ = ')], s[s.index('const $ = '):])
        head2 = re.sub(r'(?<![\w$])' + n + r',\s*', '', head, count=1) if re.search(r'(?<![\w$])' + n + r',\s*', head) else re.sub(r',\s*' + n + r'(?![\w$])', '', head, count=1)
        assert head2 != head, n; wr(d, 'web/app.js', head2 + rest)
def e_merge_imports(d):   # four lib.js imports -> one
    s = rd(d, 'web/app.js'); head = s[:s.index('const $ = ')]
    stmts = re.findall(r"import \{([^}]*)\} from '\./lib\.js\?b=5\.54\.2';", head)
    assert len(stmts) == 4, len(stmts)
    names = ',\n  '.join(x.strip().rstrip(',') for st in stmts for x in [st.replace('\n', ' ')] if x.strip())
    first = re.search(r"import \{[^}]*\} from '\./lib\.js\?b=5\.54\.2';", head)
    new_head = head.replace(first.group(0), "import {\n  " + names + ",\n} from './lib.js?b=5.54.2';", 1)
    cnt = 0
    def drop(m):
        nonlocal cnt; cnt += 1
        return m.group(0) if cnt == 1 else ''
    new_head = re.sub(r"import \{[^}]*\} from '\./lib\.js\?b=5\.54\.2';\n?", drop, new_head)
    wr(d, 'web/app.js', new_head + s[s.index('const $ = '):])
def e_epLabel_strip(d):   # epLabel and STRIP_PAD (zero test refs)
    s = rd(d, 'web/lib.js')
    i = s.index('export const epLabel') if 'export const epLabel' in s else s.index('export function epLabel')
    lines = s.split('\n')
    # drop the comment above and the definition: find by line numbers from the reviewers (44-48, 980-982)
    wr(d, 'web/lib.js', '\n'.join(l for k, l in enumerate(lines, 1) if not (44 <= k <= 48 or 980 <= k <= 982)))
def e_deadcss(d):   # dead rules above the kit
    s = rd(d, 'web/app.css'); lines = s.split('\n')
    drop = set(list(range(191, 194)) + list(range(215, 221)) + [302] + list(range(446, 451)))
    wr(d, 'web/app.css', '\n'.join(l for k, l in enumerate(lines, 1) if k not in drop))
def e_stripkey(d):
    sub(d, 'web/app.js', "  try { localStorage.setItem(stripKey(), mode); } catch { /* private mode: the width guess next time */ }\n", "")
def e_pcut(d):
    sub(d, 'web/app.js', "  const cut = h('div', { class: 'pcut', hidden: true, 'data-slot': 'cutout-controls' });   // the later 'open cutout controls' button (#51): empty and hidden for now\n", "")
    sub(d, 'web/app.js', "close, title, cut, big, err,", "close, title, big, err,")
    regex_sub(d, 'web/app.css', r"^\.pcut \{[^\n]*\n", "", re.M)
def e_playsinline(d):
    sub(d, 'web/app.js', "playsinline: playsInline(navigator.userAgent)", "playsinline: ''")
def e_ring(d):
    sub(d, 'web/app.css', "--violet: #9b6bff; --ring: #fff;", "--violet: #9b6bff; --focus: #fff;")
    sub(d, 'web/app.css', ":focus-visible { outline: 5px solid var(--ring); outline-offset: 4px; }", ":focus-visible { outline: 5px solid var(--focus); outline-offset: 4px; }")
def e_vars(d):
    s = rd(d, 'web/app.css')
    for v in ['--coral: #ff6b6b; ', '--z-grid', '--z-search', '--clear-back']:
        pass

def e_icons(d):   # one ICONS table, screen and caret gone
    s = rd(d, 'web/app.js')
    m = re.search(r"// The controls layer's glyphs \(#73\)[^\n]*\nObject\.assign\(ICONS, \{\n(.*?)\n\}\);\n", s, flags=re.S)
    assert m, 'assign block'
    body = m.group(1)
    s = s.replace(m.group(0), '')
    s = s.replace("};\nconst icon = ", body + "\n};\nconst icon = ", 1)
    s = re.sub(r"  screen: \[[^\n]*\n", "", s, count=1); s = re.sub(r"  caret: \[[^\n]*\n", "", s, count=1)
    wr(d, 'web/app.js', s)
def e_heart_after_kit(d):
    wr(d, 'web/app.css', rd(d, 'web/app.css') + ".heart:active { transform: scale(.88); transition: transform var(--dur-press) var(--ease-press); }\n")
def e_spd_fast(d):
    s = rd(d, 'web/app.css')
    for tok in ['--dur-menu', '--dur-fade', '--dur-search', '--dur-search-close', '--dur-page']:
        s2 = re.sub(r"(" + re.escape(tok) + r":\s*calc\(\d+ms \* )var\(--spd\)\)", r"\1var(--spd-fast))", s, count=1)
        assert s2 != s, tok; s = s2
    s = s.replace("--spd: 2;", "--spd: 2; --spd-fast: 1;", 1)
    wr(d, 'web/app.css', s)
def e_onepertitle(d):
    pass

def e_delete_hue(d):
    s = rd(d, 'web/lib.js'); lines = s.split('\n')
    # hue is at lib.js:37-42 per the reviewers
    wr(d, 'web/lib.js', '\n'.join(l for k, l in enumerate(lines, 1) if not (37 <= k <= 42)))
def e_secure_vars(d):
    s = rd(d, 'web/secure.html')
    s = s.replace(' --muted: #d6cfff;', '', 1).replace(' --violet: #9b6bff;', '', 1)
    s = re.sub(r" --fs-h1: [^;]*;", "", s, count=1); s = re.sub(r" --fs-big: [^;]*;", "", s, count=1)
    wr(d, 'web/secure.html', s)
def e_dup_toggle(d):
    sub(d, 'web/app.css', ".toggle button[aria-pressed=\"true\"] { background: #fff; color: var(--bg); }", ".toggle button[aria-pressed=\"true\"] { color: var(--bg); }")

def e_retry(d):
    sub(d, 'web/index.html', '<button id="retry" class="big">Try again</button>', '<a id="retry" class="big" href="./">Try again</a>')
    sub(d, 'web/app.js', "  $('#retry').addEventListener('click', () => location.reload());\n", "")
def e_drag(d):
    sub(d, 'web/app.js', "  document.addEventListener('dragstart', stop);\n", "")
    s = rd(d, 'web/app.js')
    s = re.sub(r"  document\.addEventListener\('selectstart'[^\n]*\n", "", s, count=1)
    wr(d, 'web/app.js', s)
def e_delete_nextUnwatched(d):
    s = rd(d, 'web/lib.js'); lines = s.split('\n')
    wr(d, 'web/lib.js', '\n'.join(l for k, l in enumerate(lines, 1) if not (105 <= k <= 112)))
EDITS = {k[2:]: v for k, v in globals().items() if k.startswith('e_')}
if __name__ == '__main__':
    for name in sys.argv[1:]:
        d = fresh(name)
        try:
            EDITS[name](d)
        except AssertionError as ex:
            print(name, 'EDIT FAILED', ex); continue
        tot, fails, lines = run(d)
        print(name, 'tests/pass/fail =', tot, '| failing:', fails[:12], '| test lines', lines[:14])
