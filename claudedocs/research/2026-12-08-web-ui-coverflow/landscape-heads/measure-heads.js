(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const out={};
const SIZES=[[1180,820],[1024,768],[844,390],[932,430]];const ID='__ID__';
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?m='+Math.random()+'#/__KIND__/'+ID;await sleep(3200);
const d=f.contentDocument,W=f.contentWindow;const q=(s)=>d.querySelector(s);const R=(e)=>{if(!e)return null;const r=e.getBoundingClientRect();return [Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height)]};
const dock=q('.dock,#dock,nav');const dr=dock?dock.getBoundingClientRect():null;const dockTop=dr&&dr.height?Math.round(dr.top):h;
const o={vp:[W.innerWidth,W.innerHeight],orient:W.matchMedia('(orientation: landscape)').matches,dockTop,sy:W.scrollY,docH:d.documentElement.scrollHeight};
const page=q('#__KIND__');o.hero=R(page.querySelector('.hero'));o.h1=R(page.querySelector('h1'));o.h1fs=parseFloat(W.getComputedStyle(page.querySelector('h1')).fontSize);
if('__KIND__'==='show'){const tl=[...page.querySelectorAll('.tiles li.ep')].filter(e=>e.offsetParent);o.pills=R(page.querySelector('.pills'));o.sort=R(page.querySelector('.sortseg'));o.firstTile=R(tl[0]);
o.fullViewport=tl.filter(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=h}).length;o.fullAboveDock=tl.filter(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=dockTop}).length;o.partial=tl.filter(e=>{const r=e.getBoundingClientRect();return r.top<h&&r.bottom>h}).length;
o.sortBottom=o.sort?o.sort[1]+o.sort[3]:null;o.resume=R(page.querySelector('.resume'));o.pillsBottom=o.pills?o.pills[1]+o.pills[3]:null}
else{o.info=R(page.querySelector('.movieinfo')||page.querySelector('h1').parentElement);o.actions=R(page.querySelector('.actions'));o.play=R(page.querySelector('.play,.resume'));o.restart=R(page.querySelector('.restart'));o.meta=R(page.querySelector('.meta'))}
o.errs=(W.__errs||[]).length;out[w+'x'+h]=o}
return JSON.stringify(out)})()
