(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));var d=document,o={};await s(5200);
var st=d.querySelector('#strip');window.__starts=[];var T0=performance.now();
['#strip','#home'].forEach(function(q){d.querySelector(q).addEventListener('animationstart',function(e){window.__starts.push(e.animationName+'@'+Math.round(performance.now()-T0))},true)});
o.homeEmpty={notch:d.body.dataset.notch,empty:st.dataset.empty,shown:getComputedStyle(st).display};
location.hash='#/movie/m-aladdin';await s(1800);
var a=d.querySelector('#movie a.mplay, #movie a.resume');o.hasPlayLink=!!a;a.click();await s(1500);
var v=d.querySelector('#player video');o.hasVideo=!!v;v.dispatchEvent(new Event('play'));await s(600);
o.inPlayer={notch:d.body.dataset.notch,empty:st.dataset.empty,stripOpacity:getComputedStyle(st).opacity,startsSoFar:window.__starts.length};
d.querySelector('#player .round.close').click();await s(1500);o.afterClose={view:d.body.dataset.view,hash:location.hash,starts:window.__starts.length};
document.documentElement.style.setProperty('--spd','12');
d.querySelector('.round.back').click();await s(300);o.home={view:d.body.dataset.view,empty:st.dataset.empty,starts:window.__starts.slice()};
return JSON.stringify(o)})()
