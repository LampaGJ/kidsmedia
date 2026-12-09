(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const L=await import('/lib.js');const v=document.createElement('video');
const o={ua:navigator.userAgent.slice(0,90),touch:navigator.maxTouchPoints,routes:L.fullscreenRoutes(v),fsEnabled:document.fullscreenEnabled,wkFsEnabled:document.webkitFullscreenEnabled,supportsFs:v.webkitSupportsFullscreen,playsInlinePolicy:L.playsInline(navigator.userAgent)};
v.setAttribute('playsinline','');o.playsinlineAttrHonoured=v.playsInline;
// run the real player with autoplay on a catalogued episode and look at what the page did
const lib=await (await fetch('/data/library.json')).json();const s=lib.shows.find(x=>x.id==='s-the-simpsons')||lib.shows[0];let ep;for(const se of s.seasons)for(const e of se.episodes)ep=ep||e;
let f=document.createElement('iframe');f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;width:393px;height:852px';f.setAttribute('allowfullscreen','');document.body.appendChild(f);
f.src='/?t='+Math.random()+'#/play/'+encodeURIComponent(ep.path).replace(/%2F/g,'/')+'?autoplay=1';await sleep(3500);
const d=f.contentDocument,W=f.contentWindow,vid=d.querySelector('#player video');
o.player={open:!d.querySelector('#player').hidden,playsinlineAttr:vid&&vid.hasAttribute('playsinline'),errs:(W.__errs||[]).length,fsNow:!!(d.fullscreenElement||d.webkitFullscreenElement||(vid&&vid.webkitDisplayingFullscreen)),bodyPlaying:d.body.classList.contains('playing')};
return JSON.stringify(o)})()
