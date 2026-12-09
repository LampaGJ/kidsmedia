// @pocTriage: simulator measurement of the TV / Movies footer toggle for the #31 evidence only; reads the DOM, changes no data.
(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[393,852],[834,1194],[1180,820],[844,390]];const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
const r1=x=>Math.round(x*10)/10;
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?t='+Math.random();await sleep(3400);
const W=f.contentWindow,d=f.contentDocument;const o={vp:[W.innerWidth,W.innerHeight]};
const tg=d.querySelector('#tabs');const bs=[...tg.querySelectorAll('button[data-tab]')];
const lblOf=b=>b.querySelector('.lbl')||b;
const state=()=>{const pill=tg.getBoundingClientRect();const B=bs.map(b=>b.getBoundingClientRect());
 // label box: the text/emoji span if present, else measure a Range over the button contents
 const L=bs.map(b=>{const el=b.querySelector('.lbl');if(el)return el.getBoundingClientRect();const rg=d.createRange();rg.selectNodeContents(b);return rg.getBoundingClientRect()});
 const sel=bs.findIndex(b=>b.getAttribute('aria-pressed')==='true');
 const r={selected:sel<0?'none':bs[sel].dataset.tab,pill:[r1(pill.left),r1(pill.top),r1(pill.width),r1(pill.height)],
  btn:B.map(b=>[r1(b.left),r1(b.width)]),lbl:L.map(l=>[r1(l.left),r1(l.right)]),
  labelGap:r1(L[1].left-L[0].right),
  tvOuter:r1(L[0].left-B[0].left),tvInner:r1(B[0].right-L[0].right),mvInner:r1(L[1].left-B[1].left),mvOuter:r1(B[1].right-L[1].right)};
 return r};
o.none=state();
bs[0].click();await sleep(500);o.tv=state();
bs[1].click();await sleep(500);o.movies=state();
bs[0].click();await sleep(300);bs[0].click();await sleep(500);   // back to neither
o.none2=state().selected;
const pill=tg.getBoundingClientRect();const sort=d.querySelector('#sortHost .sortseg'),se=d.querySelector('#finder');
const card=d.querySelector('#grid .card, #favRow .card');const cards=[...d.querySelectorAll('#grid .card')];
const gl=Math.min(...cards.map(c=>c.getBoundingClientRect().left)),gr=Math.max(...cards.map(c=>c.getBoundingClientRect().right));
o.edges={pillLeft:r1(pill.left),pillRightInset:r1(W.innerWidth-pill.right),sortLeft:r1(sort.getBoundingClientRect().left),searchRightInset:r1(W.innerWidth-se.getBoundingClientRect().right),gridLeft:r1(gl),gridRightInset:r1(W.innerWidth-gr)};
o.sdot=(()=>{const x=d.querySelector('#syncDot').getBoundingClientRect();return [r1(x.left),r1(x.right)]})();
o.errs=(W.__errs||[]).length;
out[w+'x'+h]=o}
return JSON.stringify(out)})()
