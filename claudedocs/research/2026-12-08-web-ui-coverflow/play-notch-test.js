(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));await sleep(3200);const o={};
const st=document.querySelector('#strip');const first=st.querySelector('.mini');o.tile1Label=first.getAttribute('aria-label');o.tile1Href=first.getAttribute('href');
const lib=await (await fetch('/data/library.json')).json();const L=await import('/lib.js');
const id=o.tile1Href.split('/').pop();const rec=[...lib.movies,...lib.shows].find(r=>r.id===id);const kind=o.tile1Href.includes('/movie/')?'movie':'show';
const key=Object.keys(localStorage).find(k=>/^km\.v1\.p\..*\.state$/.test(k));const state=JSON.parse(localStorage.getItem(key));const entries=state.entries||state;
const tg=L.resumeTarget(kind,rec,entries);o.expected={path:tg.path,t:tg.t,mode:tg.mode};
const pl=st.querySelector('.stplay');o.playLabel=pl.getAttribute('aria-label');const r=pl.getBoundingClientRect();o.playRect=[Math.round(r.width),Math.round(r.height)];
pl.click();await sleep(1200);o.hash=decodeURIComponent(location.hash);o.hashHasResume=/resume=1/.test(location.hash);o.hashHasExpectedPath=o.hash.includes(tg.path);
const prog=L.fileProgress(entries,tg.path);o.seekTarget=L.startAt(undefined,true,prog);o.playerOpen=!document.querySelector('#player').hidden;o.errs=(window.__errs||[]).length;
return JSON.stringify(o)})()
