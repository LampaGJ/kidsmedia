(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[1180,820],[844,390],[393,852]];const PATHS=__PATHS__;const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
for(const PATH of PATHS)for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?p='+Math.random()+'#/play/'+encodeURIComponent(PATH)+'?autoplay=0';await sleep(3500);
const W=f.contentWindow,d=f.contentDocument;const R=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return [Math.round(b.left),Math.round(b.top),Math.round(b.width),Math.round(b.height)]};
const pi=d.querySelector('.pinfo');const o={vp:[W.innerWidth,W.innerHeight],orient:W.matchMedia('(orientation: landscape)').matches,shown:!!pi&&!pi.hidden};
if(pi){o.pinfo=R(pi);o.shot=R(pi.querySelector('.pshot'));o.ph=pi.querySelector('.pshot img')?pi.querySelector('.pshot img').complete:null;o.col=R(pi.querySelector('.pcol'));o.h1=R(pi.querySelector('h1'));o.h1fs=parseFloat(W.getComputedStyle(pi.querySelector('h1')).fontSize);o.play=R(pi.querySelector('.pplay'));o.close=R(d.querySelector('.player .close'));
o.scroll=[pi.scrollHeight,pi.clientHeight];o.noScrollbar=pi.scrollHeight<=pi.clientHeight+1;o.chip=!!pi.querySelector('.chip');o.facts=(pi.querySelector('.pfacts')||{}).textContent;o.code=(pi.querySelector('.pcode')||{}).textContent;
const cr=pi.querySelector('.pcol').getBoundingClientRect(),pr=pi.querySelector('.pplay').getBoundingClientRect();o.clipped=pr.bottom>W.innerHeight||cr.right>W.innerWidth;o.docScroll=[d.documentElement.scrollHeight,W.innerHeight]}
out[PATH.split('/').slice(-1)[0].slice(0,12)+' '+w+'x'+h]=o}
return JSON.stringify(out)})()
