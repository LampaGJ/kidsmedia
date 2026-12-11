// @pocTriage: (simplify-redteam stage 2 verifier) throwaway strict pass: a CSS class counts as produced only when JS or HTML names it in a class-setting context (class attribute, class: '..', classList.*, className, toggle/dataset not counted).
import { readFileSync } from 'node:fs';
const W = process.argv[2] || '/tmp/verify-km/base/web';
const rd = (f) => readFileSync(W + '/' + f, 'utf8');
const js = ['app.js', 'lib.js', 'sfx.js'].map(rd).join('\n') + '\n' + rd('index.html');
const css = rd('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const made = new Set();
const add = (s) => { for (const t of s.split(/\s+/)) if (t && /^[A-Za-z_][\w-]*$/.test(t)) made.add(t); };
for (const m of js.matchAll(/class(?:Name)?\s*[:=]\s*(['"`])([^'"`]*)\1/g)) add(m[2].replace(/\$\{[^}]*\}/g, ' '));
for (const m of js.matchAll(/class="([^"]*)"/g)) add(m[1]);
for (const m of js.matchAll(/classList\.(?:add|remove|toggle|contains|replace)\(([^)]*)\)/g)) for (const q of m[1].matchAll(/['"`]([^'"`]*)['"`]/g)) add(q[1]);
for (const m of js.matchAll(/class(?:Name)?\s*[:=][^,;)]*?(['"])([\w -]+)\1/g)) add(m[2]);   // ternary or concatenated class strings
for (const m of js.matchAll(/['"]([\w-]+ )?(?:mini|card)[\w ]*['"]/g)) add(m[0].replace(/['"]/g, ''));
const sel = [...css.matchAll(/([^{}@;]+)\{/g)].map((m) => m[1]);
const cls = new Set(); for (const s of sel) for (const m of s.matchAll(/\.([A-Za-z_][\w-]*)/g)) cls.add(m[1]);
const dead = [...cls].filter((c) => !made.has(c));
console.log('classes in CSS', cls.size, 'class tokens produced by JS or HTML', made.size, 'CSS classes with no producer:', dead.length);
console.log(dead.join(' '));
// show each dead candidate's hit lines in JS (so a human can see why it might be live: concatenation, querySelector, a data selector)
for (const c of dead) { const hits = js.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => new RegExp('[\'"` .]' + c + '[\'"` .\\[:,)]').test(l)).slice(0, 3).map(([i, l]) => i + ': ' + l.trim().slice(0, 150)); console.log('--', c, hits.length ? '' : '(no mention in JS or HTML)'); for (const h of hits) console.log('     ', h); }
