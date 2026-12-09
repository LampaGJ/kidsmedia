(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(4300);var o={};var d=document.getElementById('sfxdbg');o.before=d&&d.textContent;
var res=performance.getEntriesByType('resource').filter(function(r){return r.name.indexOf('audio/sfx')>=0&&r.name.indexOf('/shake/')<0});
o.uiClips=res.length;o.uiBytes=res.reduce(function(a,r){return a+(r.encodedBodySize||0)},0);o.uiFetchStartsMs=[Math.round(Math.min.apply(null,res.map(function(r){return r.startTime}))),Math.round(Math.max.apply(null,res.map(function(r){return r.responseEnd})))];
o.shakeFetchedAtStart=performance.getEntriesByType('resource').filter(function(r){return r.name.indexOf('/shake/')>=0}).length;
var e=document.querySelector('#tabs button:nth-child(1)');var t=performance.now();e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',isPrimary:true}));await s(1200);
o.afterFirstTap=d&&d.textContent;o.shakeFetchedAfterTap=performance.getEntriesByType('resource').filter(function(r){return r.name.indexOf('/shake/')>=0}).length;
o.paint=performance.getEntriesByType('paint').map(function(p){return p.name+':'+Math.round(p.startTime)});
return JSON.stringify(o)})()
