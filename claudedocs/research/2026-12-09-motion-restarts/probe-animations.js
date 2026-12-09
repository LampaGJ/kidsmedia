// @pocTriage: simulator probe for the #32 restart fix: logs animationstart/animationcancel/transitionrun/transitioncancel per interaction; reads the DOM, changes no data. Run through /tmp/km-work/sd.sh with ?g=<group>.
(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const W0=+(new URLSearchParams(location.search).get('w')||393),H0=+(new URLSearchParams(location.search).get('h')||852);
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;background:#000';document.body.appendChild(f)}
f.style.width=W0+'px';f.style.height=H0+'px';
f.src='/?t='+Math.random();await sleep(3800);
const W=f.contentWindow,d=f.contentDocument;
const ids=new WeakMap();let nid=0;const id=(e)=>{if(!ids.has(e))ids.set(e,++nid);return ids.get(e)};
const desc=(e)=>{if(!e||!e.tagName)return '?';const c=(e.className&&e.className.baseVal===undefined?String(e.className):'').trim().split(/\s+/).filter(Boolean).slice(0,3).join('.');return e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(c?'.'+c:'')};
let LOG=[];const t0=performance.now();
for(const t of ['animationstart','animationend','animationcancel','transitionrun','transitioncancel'])d.addEventListener(t,(e)=>{LOG.push({t:Math.round(performance.now()-t0),ty:t.replace('animation','a-').replace('transition','t-'),n:e.animationName||e.propertyName,el:desc(e.target)+(e.pseudoElement||''),id:id(e.target)})},true);
const out={};
const act=async(label,fn,settle)=>{LOG=[];const t1=performance.now();try{await fn()}catch(e){out[label]={error:String(e)};return}await sleep(settle||3600);
 const g={};for(const r of LOG){const k=r.n+' @ '+r.el;g[k]=g[k]||{starts:{},cancels:0,ends:0};if(r.ty==='a-start'||r.ty==='t-run')g[k].starts[r.id]=(g[k].starts[r.id]||0)+1;else if(r.ty==='a-cancel'||r.ty==='t-cancel')g[k].cancels++;else g[k].ends++}
 const rows=[];let total=0,dup=0,canc=0;for(const [k,v] of Object.entries(g)){const nodes=Object.keys(v.starts).length,mx=Math.max(0,...Object.values(v.starts)),sum=Object.values(v.starts).reduce((a,b)=>a+b,0);total+=sum;if(mx>1)dup+=1;canc+=v.cancels;rows.push([k,nodes,sum,mx,v.cancels])}
 out[label]={total,dupGroups:dup,cancels:canc,bad:rows.filter(r=>r[3]>1||r[4]>0).map(r=>r.join(' | ')),all:rows.length,rows:rows.map(r=>r.join(' | '))}};
const q=(s)=>d.querySelector(s),qa=(s)=>[...d.querySelectorAll(s)];
const click=(e)=>e.click();
const pdown=(e,ty)=>e.dispatchEvent(new W.PointerEvent(ty,{bubbles:true,cancelable:true,pointerId:5,pointerType:'touch',isPrimary:true,clientX:e.getBoundingClientRect().left+10,clientY:e.getBoundingClientRect().top+10,button:0}));

const hash=async(h,ms)=>{W.location.hash=h;await sleep(ms||2500)};
const home=async()=>{if(W.location.hash!==''&&W.location.hash!=='#/'){await hash('#/',2600)}};
const S={
 'idle':async()=>{await act('00 idle 3.6 s, nothing touched',async()=>{},3600)},
 'poster':async()=>{await act('01 press a movie poster (to the movie page)',async()=>{click(qa('#grid a.card[href^="#/movie/"]')[2])},3800);
   await act('02 heart on, then off (1.6 s apart)',async()=>{const h=q('#movie .heart');click(h);await sleep(1600);click(h)},4000);
   await act('03 back to home (history.back)',async()=>{W.history.back()},4000)},
 'heart2':async()=>{await hash(qa('#grid a.card[href^="#/movie/"]')[2].getAttribute('href'),2800);
   await act('04 heart double tap (200 ms apart)',async()=>{const h=q('#movie .heart');click(h);await sleep(200);click(h)},3600)},
 'tabs':async()=>{await act('05 footer toggle TV then Movies',async()=>{click(q('#tabs button[data-tab="shows"]'));await sleep(1800);click(q('#tabs button[data-tab="movies"]'))},4200)},
 'sort':async()=>{await act('06 sort: open pop-out, choose a mode',async()=>{click(q('#sortHost .seg-label'));await sleep(1500);click(q('#sortHost .smitem'))},4000);
   await act('07 sort: direction arrow',async()=>{click(q('#sortHost .seg-arrow'))},3400);
   await act('08 sort: open pop-out, choose another mode',async()=>{click(q('#sortHost .seg-label'));await sleep(1500);click(qa('#sortHost .smitem')[1]||q('#sortHost .smitem'))},4000)},
 'search1':async()=>{await act('09 search: open, type 4 chars, close',async()=>{click(q('#searchBtn'));await sleep(1600);const i=q('#q');for(const s of ['b','bl','blu','blue']){i.value=s;i.dispatchEvent(new W.Event('input',{bubbles:true}));await sleep(450)}await sleep(1500);click(q('#sx'))},5600);
},
 'search':async()=>{await act('10 search: nothing found, typed 4 chars, close',async()=>{click(q('#searchBtn'));await sleep(1600);const i=q('#q');for(const s of ['z','zq','zqx','zqxw']){i.value=s;i.dispatchEvent(new W.Event('input',{bubbles:true}));await sleep(450)}await sleep(1500);click(q('#sx'))},5600)},
 'player':async()=>{await hash(qa('#grid a.card[href^="#/movie/"]')[3].getAttribute('href'),2800);
   await act('21 movie page: Play (the player opens)',async()=>{click(q('#movie a.play, #movie a.resume'))},3200);
   await act('22 player: fullscreenchange fires twice (enter, exit), 1.8 s apart',async()=>{d.dispatchEvent(new W.Event('fullscreenchange'));await sleep(1800);d.dispatchEvent(new W.Event('fullscreenchange'))},5000);
   await act('23 player: close (back to the movie page)',async()=>{W.history.back()},4500)},
 'recents':async()=>{await act('11 recents: tap a tile (down, up after 90 ms, click)',async()=>{const m=q('#strip .mini');pdown(m,'pointerdown');await sleep(90);pdown(m,'pointerup');m.click()},3800);
   await act('12 back to home',async()=>{W.history.back()},3800)},
 'hold':async()=>{await act('13 recents: hold past 450 ms opens the menu',async()=>{const m=q('#strip .mini');pdown(m,'pointerdown');await sleep(700);pdown(m,'pointerup')},4000);
   await act('14 menu: choose the first option (opens the player)',async()=>{click(q('.tmenu .tmitem'))},4000);
   await act('15 player: close (history.back)',async()=>{W.history.back()},3800)},
 'show':async()=>{const sh=qa('#grid a.card[href^="#/show/"]')[0];await act('16 press a show poster (to the show page)',async()=>{click(sh)},4200);
   await act('17 season pills: pick 1, pick 2, Show all',async()=>{const p=()=>qa('#show .pill:not(.clear)');click(p()[0]);await sleep(1800);click(p()[1]||p()[0]);await sleep(1800);const c=q('#show .pill.clear');if(c)click(c)},6000);
   await act('18 show page: sort arrow, then pop-out and choose',async()=>{click(q('#show .seg-arrow'));await sleep(1800);click(q('#show .seg-label'));await sleep(1500);click(q('#show .smitem'))},5600)},
 'showback':async()=>{const sh=qa('#grid a.card[href^="#/show/"]')[0];await hash(sh.getAttribute('href'),3000);
   await act('19 show page: back to home',async()=>{W.history.back()},4000);
   await act('20 home: pageshow + visibilitychange redraw',async()=>{W.dispatchEvent(new W.Event('pageshow'));d.dispatchEvent(new W.Event('visibilitychange'))},3400)},
};
const G=(new URLSearchParams(location.search).get('g')||'idle').split(',');
for(const g of G){await S[g]()}
out.errs=W.__errs||[];
return JSON.stringify(out)})()
