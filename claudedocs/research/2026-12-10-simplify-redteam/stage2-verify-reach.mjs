// @pocTriage: (simplify-redteam stage 2 verifier) throwaway reachability pass over web/: unused app.js imports, lib.js exports no browser file reaches, dead CSS selectors and custom properties; prints counts and bytes. Read-only over a git archive of HEAD.
import { readFileSync } from 'node:fs';
const W = process.argv[2] || '/tmp/verify-km/base/web';
const rd = (f) => readFileSync(W + '/' + f, 'utf8');
// strip comments from JS, honouring quotes and template literals
function stripJs(src) {
  let o = '', i = 0, q = null;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (q) { o += c; if (c === '\\') { o += src[i + 1] || ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); const chunk = src.slice(i, e + 2); o += chunk.replace(/[^\n]/g, ' '); i = e + 2; continue; }
    if (c === '/' && n === '/' && src[i - 1] !== ':') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; o += c; i++; continue; }
    o += c; i++;
  }
  return o;
}
const lib = rd('lib.js'), app = rd('app.js'), sfx = rd('sfx.js'), sstate = rd('secure-state.js');
const html = ['index.html', 'secure.html', 'voices.html'].map(rd).join('\n');
const appC = stripJs(app), sfxC = stripJs(sfx), libC = stripJs(lib);
const words = (s) => { const m = new Map(); for (const w of s.match(/[A-Za-z_$][\w$]*/g) || []) m.set(w, (m.get(w) || 0) + 1); return m; };

// 1. app.js imports
const importRe = /import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g;
const importNames = []; let body = appC;
for (const m of appC.matchAll(importRe)) { for (const nm of m[1].split(',').map((x) => x.trim()).filter(Boolean)) importNames.push(nm.split(/\s+as\s+/).pop()); }
body = appC.replace(importRe, '');
const bw = words(body);
const unusedImports = importNames.filter((n) => !bw.has(n));
console.log('app.js import names:', importNames.length, 'import statements from lib.js:', [...appC.matchAll(/from '\.\/lib\.js\?b=[^']+'/g)].length, 'unused (comments stripped):', unusedImports.length, unusedImports.join(' '));

// 2. lib.js: chunk by top-level declaration
const lines = lib.split('\n');
const declRe = /^(export\s+)?(async\s+)?(function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/;
const starts = [];
lines.forEach((l, i) => { const m = declRe.exec(l); if (m) starts.push({ i, name: m[4], exported: !!m[1] }); });
// pull the comment block directly above a declaration into its chunk
for (const s of starts) { let j = s.i; while (j > 0 && /^\s*(\/\/|\/\*|\*|\*\/)/.test(lines[j - 1])) j--; s.from = j; }
starts.forEach((s, k) => { s.to = k + 1 < starts.length ? starts[k + 1].from : lines.length; s.text = lines.slice(s.from, s.to).join('\n'); s.bytes = Buffer.byteLength(s.text) + 1; s.code = stripJs(lines.slice(s.i, s.to).join('\n')); });
const byName = new Map(starts.map((s) => [s.name, s]));
const browserWords = new Map();
for (const [w, n] of words(body)) browserWords.set(w, (browserWords.get(w) || 0) + n);
for (const [w, n] of words(sfxC.replace(importRe, ''))) browserWords.set(w, (browserWords.get(w) || 0) + n);
for (const [w, n] of words(html)) browserWords.set(w, (browserWords.get(w) || 0) + n);   // inline scripts (index.html) never import lib.js, but a name in a string or attribute still counts as a use
// roots: names a browser file imports from lib.js
const roots = new Set(); for (const m of (appC + sfxC).matchAll(importRe)) if (/lib\.js/.test(m[2])) for (const nm of m[1].split(',').map((x) => x.trim()).filter(Boolean)) roots.add(nm.split(/\s+as\s+/)[0]);
const rootsUsed = [...roots].filter((r) => browserWords.has(r) && (bw.get(r) || words(sfxC.replace(importRe, '')).get(r)));
const reach = new Set(); const stack = [...rootsUsed];
while (stack.length) { const n = stack.pop(); if (reach.has(n)) continue; reach.add(n); const s = byName.get(n); if (!s) continue; for (const w of words(s.code).keys()) if (byName.has(w) && !reach.has(w)) stack.push(w); }
// top-level non-declaration code (side effects) is not chunked: none expected
const unreach = starts.filter((s) => !reach.has(s.name));
const exportedUnreach = unreach.filter((s) => s.exported);
const total = Buffer.byteLength(lib);
console.log('lib.js bytes', total, 'declarations', starts.length, 'exports', starts.filter((s) => s.exported).length, 'reachable from browser imports', reach.size);
console.log('unreachable declarations', unreach.length, 'bytes', unreach.reduce((a, s) => a + s.bytes, 0), '| exported', exportedUnreach.length, 'bytes', exportedUnreach.reduce((a, s) => a + s.bytes, 0));
console.log(exportedUnreach.map((s) => `${s.name}:${s.bytes}`).join(' '));
// which of the unreachable exports does a test import
const tests = readFileSync(W + '/../tests/lib.test.mjs', 'utf8'); const tw = words(stripJs(tests));
console.log('unreachable but used by tests:', exportedUnreach.filter((s) => tw.has(s.name)).map((s) => s.name + 'x' + tw.get(s.name)).join(' '));
console.log('unreachable and NOT used by tests:', exportedUnreach.filter((s) => !tw.has(s.name)).map((s) => s.name).join(' '));
console.log('unexported unreachable:', unreach.filter((s) => !s.exported).map((s) => s.name).join(' '));
// unreachable declarations in browser files other than lib.js: app.js top-level names used once
const appDecl = [...appC.matchAll(/^(?:async\s+)?(?:function\*?|const|let)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
console.log('app.js top-level names referenced only at their declaration:', appDecl.filter((n) => (words(appC).get(n) || 0) <= 1).join(' ') || '(none)');
