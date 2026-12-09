/* @pocTriage spike: iOS Simulator probe for #45 (footer, notch alpha, pull to refresh); runs against the local test copy of web/, writes nothing, no secrets */
(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(3800);window.__kmRefresh=()=>{window.__fired=(window.__fired||0)+1};
const mk=(type,tg,x,y)=>{const t=new Touch({identifier:1,target:tg,clientX:x,clientY:y});const L=type==='touchend'?[]:[t];return new TouchEvent(type,{bubbles:true,cancelable:true,touches:L,targetTouches:L,changedTouches:[t],view:window})};
const card=document.querySelector('#grid a');const r=card.getBoundingClientRect();const x=r.left+r.width/2,y0=60;
const move=async(a,b)=>{for(let dy=a;dy<=b;dy+=10){card.dispatchEvent(mk('touchmove',card,x,y0+dy));await s(16)}};
card.dispatchEvent(mk('touchstart',card,x,y0));
document.documentElement.style.setProperty('--spd','8');await move(0,100);await s(200);card.dispatchEvent(mk('touchend',card,x,y0+100));return 'ok'})()