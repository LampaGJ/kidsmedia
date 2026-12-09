// @pocTriage: simulator hit-test of the TV / Movies toggle for the #31 evidence only; reads the DOM, changes no data.
(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const out={};
let f=document.createElement('iframe');f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;width:393px;height:852px';document.body.appendChild(f);
f.src='/?t='+Math.random();await sleep(3400);const d=f.contentDocument;const bs=[...d.querySelectorAll('#tabs button[data-tab]')];
const at=(x,y)=>{const e=d.elementFromPoint(x,y);const b=e&&e.closest('button[data-tab]');return b?b.dataset.tab:(e&&(e.id||e.className)||null)};
const info=()=>{const L=bs.map(b=>b.querySelector('.lbl').getBoundingClientRect());const B=bs.map(b=>b.getBoundingClientRect());const y=B[0].top+B[0].height/2;
 const mid=(L[0].right+L[1].left)/2;return {tvLabelCentre:at((L[0].left+L[0].right)/2,y),moviesLabelCentre:at((L[1].left+L[1].right)/2,y),overlapCentre:at(mid,y),leftEnd:at(B[0].left+4,y),rightEnd:at(B[1].right-4,y),selected:bs.filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.dataset.tab)}};
out.none=info();bs[0].click();await sleep(400);out.tv=info();bs[1].click();await sleep(400);out.movies=info();
return JSON.stringify(out)})()
