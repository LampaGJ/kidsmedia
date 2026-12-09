/* @pocTriage spike: iOS Simulator probe for the calm refresh (#45); event recorder lives in the local test hook only; no secrets */
(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(4200);
const mk=(type,tg,x,y)=>{const t=new Touch({identifier:1,target:tg,clientX:x,clientY:y});const L=type==='touchend'?[]:[t];return new TouchEvent(type,{bubbles:true,cancelable:true,touches:L,targetTouches:L,changedTouches:[t],view:window})};
const card=document.querySelector('#grid a');const r=card.getBoundingClientRect();const x=r.left+r.width/2,y0=60;
sessionStorage.setItem('__rec','[]');window.__mark('pullstart');
card.dispatchEvent(mk('touchstart',card,x,y0));for(let dy=0;dy<=200;dy+=10){card.dispatchEvent(mk('touchmove',card,x,y0+dy));await s(16)}
await s(200);window.__mark('release');card.dispatchEvent(mk('touchend',card,x,y0+200));return 'ok'})()
