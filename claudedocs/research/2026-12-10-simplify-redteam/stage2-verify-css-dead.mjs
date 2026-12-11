// @pocTriage: (simplify-redteam stage 2 verifier) throwaway scan of web/app.css for selectors and custom properties nothing in web/ can match or read; prints candidates and the bytes of the rules that hold only dead selectors. Read-only over a git archive of HEAD.
import { readFileSync } from 'node:fs';
const W = process.argv[2] || '/tmp/verify-km/base/web';
const rd = (f) => readFileSync(W + '/' + f, 'utf8');
const css = rd('app.css');
const stripC = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const cssC = stripC(css);
const stripJs = (src) => { let o = '', i = 0, q = null; while (i < src.length) { const c = src[i], n = src[i + 1]; if (q) { o += c; if (c === '\\') { o += src[i + 1] || ''; i += 2; continue; } if (c === q) q = null; i++; continue; } if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e + 2; continue; } if (c === '/' && n === '/' && src[i - 1] !== ':') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; } if (c === '"' || c === "'" || c === '`') { q = c; o += c; i++; continue; } o += c; i++; } return o; };
const hay = ['app.js', 'lib.js', 'sfx.js'].map((f) => stripJs(rd(f))).join('\n') + '\n' + rd('index.html').replace(/<!--[\s\S]*?-->/g, '');
const hayRaw = ['app.js', 'lib.js', 'sfx.js', 'index.html'].map(rd).join('\n');
const hasWord = (w, text = hay) => new RegExp('(^|[^\\w-])' + w.replace(/[-]/g, '\\-') + '($|[^\\w-])').test(text);
// rules: [{prelude, body, start, end}] at any depth (a crude brace walk)
const rules = []; { let depth = 0, pre = '', st = 0; const stack = [];
  for (let i = 0; i < cssC.length; i++) { const c = cssC[i];
    if (c === '{') { stack.push({ pre: pre.trim(), start: i - pre.length }); pre = ''; }
    else if (c === '}') { const r = stack.pop(); if (r) rules.push({ prelude: r.pre, start: r.start, end: i + 1 }); pre = ''; }
    else if (c === ';' && stack.length === 0) pre = '';
    else pre += c; } }
const leaf = rules.filter((r) => !/^@(media|supports|layer|container)/.test(r.prelude) && !/^@(keyframes|property|font-face)/.test(r.prelude));
const classes = new Map(), ids = new Map();
for (const r of leaf) { for (const m of r.prelude.matchAll(/\.([A-Za-z_][\w-]*)/g)) { (classes.get(m[1]) || classes.set(m[1], []).get(m[1])).push(r); } for (const m of r.prelude.matchAll(/#([A-Za-z_][\w-]*)/g)) { (ids.get(m[1]) || ids.set(m[1], []).get(m[1])).push(r); } }
const deadClasses = [...classes.keys()].filter((c) => !hasWord(c));
// a class might be built by concatenation: show every JS string fragment that is a prefix of the class
const partial = deadClasses.map((c) => [c, [...new Set((hayRaw.match(/'[a-z]+-?'\s*\+|\+\s*'-?[a-z-]+'/g) || []).filter((f) => c.includes(f.replace(/[^a-z-]/g, '')) && f.replace(/[^a-z-]/g, '').length > 2))]]).filter(([, f]) => f.length);
console.log('classes in selectors:', classes.size, 'no whole-word hit in app.js lib.js sfx.js index.html:', deadClasses.length);
console.log(deadClasses.join(' '));
console.log('possible concatenation fragments for those:', JSON.stringify(partial));
const deadIds = [...ids.keys()].filter((c) => !hasWord(c) && !new RegExp('id=["\']' + c + '["\']').test(hayRaw));
console.log('ids with no hit:', deadIds.join(' ') || '(none)');
// custom properties: declared vs read
const declared = new Set([...cssC.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
const readCss = new Set([...cssC.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));
const readJs = (n) => hayRaw.includes('var(' + n) || hayRaw.includes("'" + n + "'") || new RegExp('\\b' + n.replace(/-/g, '\\-') + '\\b').test(hayRaw);
const deadVars = [...declared].filter((v) => !readCss.has(v) && !/@property/.test(v)).filter((v) => !hayRaw.includes('var(' + v));
console.log('custom properties declared in app.css and never read through var():', deadVars.join(' '));
// bytes of the rules whose every class is dead (or whose only selectors are dead), for the whole-rule cases
const deadSet = new Set(deadClasses);
let bytes = 0; const whole = [];
for (const r of leaf) { const sels = r.prelude.split(',').map((s) => s.trim()); const live = sels.filter((s) => { const cl = [...s.matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]); return !(cl.length && cl.some((c) => deadSet.has(c))); }); if (!live.length) { bytes += r.end - r.start; whole.push(r.prelude.slice(0, 70)); } }
console.log('rules with only dead selectors:', whole.length, 'bytes', bytes); console.log(whole.join('\n'));
// selector-list members that are dead inside a live rule
const partialRules = leaf.filter((r) => { const sels = r.prelude.split(',').map((s) => s.trim()); const dead = sels.filter((s) => [...s.matchAll(/\.([A-Za-z_][\w-]*)/g)].some((m) => deadSet.has(m[1]))); return dead.length && dead.length < sels.length; });
console.log('live rules that carry a dead selector in their list:', partialRules.length); for (const r of partialRules) console.log('  ', r.prelude.slice(0, 160).replace(/\s+/g, ' '));
// keyframes defined vs used
const kf = [...cssC.matchAll(/@keyframes\s+([\w-]+)/g)].map((m) => m[1]); const deadKf = kf.filter((k) => !new RegExp('[^\\w-]' + k + '[^\\w-]').test(cssC.replace(new RegExp('@keyframes\\s+' + k + '\\b'), '')) && !hayRaw.includes(k));
console.log('keyframes', kf.length, 'unreferenced', deadKf.join(' ') || '(none)');
console.log('app.css bytes', Buffer.byteLength(css));
