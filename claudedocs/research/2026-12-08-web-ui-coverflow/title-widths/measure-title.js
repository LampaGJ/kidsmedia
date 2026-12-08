(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[393,852],[834,1194],[1180,820],[844,390]];const ROUTE=__ROUTE__;const SEL=__SEL__;const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?t='+Math.random()+ROUTE;await sleep(3000);
const W=f.contentWindow,d=f.contentDocument;const el=d.querySelector(SEL);const o={vp:[w,h]};
if(el){const cs=W.getComputedStyle(el);const fs=parseFloat(cs.fontSize);const pl=parseFloat(cs.paddingLeft)||0,pr=parseFloat(cs.paddingRight)||0;
const box=el.getBoundingClientRect();o.avail=Math.round(el.clientWidth-pl-pr);o.fontPx=Math.round(fs*10)/10;
const rg=d.createRange();rg.selectNodeContents(el);const rs=[...rg.getClientRects()].filter(r=>r.width>0&&r.height>0).sort((a,b)=>(a.top+a.height/2)-(b.top+b.height/2));
const cl=[];for(const r of rs){const c=r.top+r.height/2;const g=cl.find(x=>Math.abs(x.c-c)<fs*0.5);if(g){g.l=Math.min(g.l,r.left);g.r=Math.max(g.r,r.right)}else cl.push({c,l:r.left,r:r.right})}
o.lines=cl.length;o.widest=Math.round(Math.max(...cl.map(g=>g.r-g.l)));o.fill=Math.round(100*o.widest/o.avail);o.lineW=cl.map(g=>Math.round(g.r-g.l));o.clamped=el.scrollHeight>el.clientHeight+1;o.text=el.textContent.slice(0,40)}
else o.missing=true;out[w+'x'+h]=o}
return JSON.stringify(out)})()
