/* @pocTriage spike: iOS Simulator probe for #45 (footer, notch alpha, pull to refresh); runs against the local test copy of web/, writes nothing, no secrets */
(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(3500);var F=document.getElementById('f'),W=F?F.contentWindow:window,d=W.document,o={};
var t=d.querySelector('#tabs'),r=function(e){var b=e.getBoundingClientRect();return {l:+b.left.toFixed(1),r:+b.right.toFixed(1),t:+b.top.toFixed(1),b:+b.bottom.toFixed(1),w:+b.width.toFixed(1),h:+b.height.toFixed(1)}};
var bs=[].slice.call(t.querySelectorAll('button')),cs=W.getComputedStyle(t);
o.vw=W.innerWidth;o.vh=W.innerHeight;o.pill=r(t);o.dockH=d.querySelector('#dock').offsetHeight;
o.btn=bs.map(function(b){var c=W.getComputedStyle(b);return {rect:r(b),fs:c.fontSize,color:c.color,pr:c.paddingRight}});
o.emoji=W.getComputedStyle(t.querySelector('.e')).fontSize;
o.pillPad=cs.paddingTop;o.tp=t.style.getPropertyValue('--tp');o.bg=cs.backgroundImage.slice(0,120);o.bgc=cs.backgroundColor;o.bf=cs.webkitBackdropFilter||cs.backdropFilter;
o.bottomGap=+(W.innerHeight-t.getBoundingClientRect().bottom).toFixed(1);
o.errs=W.__errs;return JSON.stringify(o)})()
