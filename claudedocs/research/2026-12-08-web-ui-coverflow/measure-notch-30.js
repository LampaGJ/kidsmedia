// @pocTriage: simulator measurement of the recents notch for the #30 evidence only; reads the DOM, changes no data.
(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[393,852],[834,1194],[1180,820],[844,390]];const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
const R=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return [Math.round(b.left*10)/10,Math.round(b.top*10)/10,Math.round(b.width*10)/10,Math.round(b.height*10)/10]};
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?t='+Math.random();await sleep(3400);
const W=f.contentWindow,d=f.contentDocument;const st=d.querySelector('#strip');const sc=d.querySelector('#sortHost .sortseg');const se=d.querySelector('#finder');
const cs=W.getComputedStyle(st);const tiles=[...st.querySelectorAll('.mini')];const pl=st.querySelector('.stplay');
const o={vp:[W.innerWidth,W.innerHeight],errs:(W.__errs||[]).length,mode:st.dataset.mode,count:st.dataset.count,bodyStrip:d.body.dataset.strip,strip:R(st),sort:R(sc),search:R(se),
 bg:cs.backgroundColor,blur:cs.backdropFilter||cs.webkitBackdropFilter,radius:cs.borderTopLeftRadius,clipHead:(cs.clipPath||'').slice(0,60),
 play:R(pl),playDisabled:pl&&pl.disabled,tiles:tiles.map(R),imgs:tiles.map(t=>{const i=t.querySelector('img');return i?i.getAttribute('src'):null}),
 ratios:tiles.map(t=>{const b=t.getBoundingClientRect();return Math.round(b.width/b.height*1000)/1000})};
const grid=d.querySelector('#home .card, #favRow .card, #grid .card');o.firstCardTop=grid?Math.round(grid.getBoundingClientRect().top*10)/10:null;
o.stripRight=Math.round((st.getBoundingClientRect().right)*10)/10;o.gapEdges=[Math.round((sc.getBoundingClientRect().right)*10)/10,Math.round((se.getBoundingClientRect().left)*10)/10];
out[w+'x'+h]=o}
return JSON.stringify(out)})()
