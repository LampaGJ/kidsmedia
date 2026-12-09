(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=[[393,852],[834,1194],[1180,820],[844,390]];const out={};
const lib=await (await fetch('/data/library.json')).json();
let best=null;for(const s of lib.shows)for(const se of s.seasons)for(const ep of se.episodes){const code='S'+String(se.number).padStart(2,'0')+'E'+String(ep.episode||0).padStart(2,'0');const t=s.title+' - '+ep.title+' - '+code;if(!best||t.length>best.t.length)best={t,path:ep.path}}
const mov=lib.movies.find(m=>/Star Wars/.test(m.title)&&/Despecialized/.test(m.title))||lib.movies[0];
const cases={episode:best,movie:{t:mov.title,path:mov.files[0].path}};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
const R=(e)=>{if(!e)return null;const b=e.getBoundingClientRect();return [Math.round(b.left*10)/10,Math.round(b.top*10)/10,Math.round(b.width*10)/10,Math.round(b.height*10)/10]};
for(const [w,h] of SIZES)for(const [cn,c] of Object.entries(cases)){f.style.width=w+'px';f.style.height=h+'px';
f.src='/?t='+Math.random()+'#/play/'+encodeURIComponent(c.path).replace(/%2F/g,'/')+'?autoplay=0';await sleep(3300);
const W=f.contentWindow,d=f.contentDocument;const pl=d.querySelector('#player');if(!pl||pl.hidden){out[w+'x'+h+' '+cn]={err:'player not open',hash:W.location.hash.slice(0,80)};continue}
const v=pl.querySelector('video'),tt=pl.querySelector('.ptitle,.ptitle b'),cl=pl.querySelector('.close');
const o={vp:[W.innerWidth,W.innerHeight],scrollH:d.documentElement.scrollHeight,scrollW:d.documentElement.scrollWidth,bodyScrollH:d.body.scrollHeight,video:R(v),close:R(cl),title:R(tt),titleLines:tt?Math.round(tt.getBoundingClientRect().height/parseFloat(W.getComputedStyle(tt).lineHeight||20)*10)/10:null,titleText:tt?tt.textContent:'',want:c.t,
 pinfo:!!pl.querySelector('.pinfo'),pageScrolls:W.getComputedStyle(d.body).position};
if(tt){o.parts=[...tt.querySelectorAll('.pt')].map(p=>[p.textContent,p.scrollWidth>p.clientWidth+1]);o.fs=W.getComputedStyle(tt).fontSize}
const okFit=v&&(v.getBoundingClientRect().right<=W.innerWidth+0.5&&v.getBoundingClientRect().bottom<=W.innerHeight+0.5&&v.getBoundingClientRect().left>=-0.5&&v.getBoundingClientRect().top>=-0.5);o.videoInside=okFit;
out[w+'x'+h+' '+cn]=o}
return JSON.stringify(out)})()
