(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[393,852],[834,1194],[1180,820],[844,390]];const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?t='+Math.random();await sleep(3200);
const W=f.contentWindow,d=f.contentDocument;const R=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return [Math.round(b.left*10)/10,Math.round(b.top*10)/10,Math.round(b.width*10)/10,Math.round(b.height*10)/10]};
const o={vp:[W.innerWidth,W.innerHeight],errs:(W.__errs||[]).length};const st=d.querySelector('#strip');const sc=d.querySelector('#sortHost .sortseg');
o.mode=st.dataset.mode;o.count=st.dataset.count;o.strip=R(st);o.sort=R(sc);o.search=R(d.querySelector('#finder'));const cs=W.getComputedStyle(st);o.bg=cs.backgroundColor;o.blur=cs.backdropFilter||cs.webkitBackdropFilter||'';
const pl=st.querySelector('.stplay');o.play=R(pl);o.tile1=R(st.querySelector('.mini'));
const lab=sc.querySelector('.seg-label');const modes={};
for(const want of ['A-Z','Year','Score']){if(!lab.textContent.replace(/​/g,'').includes(want)||lab.textContent.length>want.length+0&&false){}
let cur=lab.textContent.replace(/​/g,'');if(!(cur===want||(cur.endsWith(want)&&!cur.includes(' ')&&cur.length===want.length))){lab.click();await sleep(500);const it=[...sc.querySelectorAll('.smitem')].find(i=>i.textContent.trim()===want);if(it){it.click();await sleep(500)}}
modes[want]=R(sc)}
o.sortModes=modes;
const poster=d.querySelector('#favRow .card .poster, #grid .card .poster, #favRow .card, #grid .card');o.firstPoster=R(poster);
const ctrlBottom=Math.max(sc.getBoundingClientRect().bottom,d.querySelector('#finder').getBoundingClientRect().bottom);const rowBottom=o.mode==='row'?st.getBoundingClientRect().bottom:0;
o.controlsBottom=Math.round(ctrlBottom);o.lowestBottom=Math.round(Math.max(ctrlBottom,rowBottom));o.gapToContent=poster?Math.round(poster.getBoundingClientRect().top-o.lowestBottom):null;
o.homePad=parseFloat(W.getComputedStyle(d.querySelector('#home')).paddingTop);o.scrollW=[d.documentElement.scrollWidth,W.innerWidth];
out[w+'x'+h]=o}
return JSON.stringify(out)})()
