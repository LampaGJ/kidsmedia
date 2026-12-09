/* @pocTriage spike: iOS Simulator probe for the calm refresh (#45); event recorder lives in the local test hook only; no secrets */
(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(4200);window.__kmRefresh=()=>{};
const mk=(type,tg,x,y)=>{const t=new Touch({identifier:1,target:tg,clientX:x,clientY:y});const L=type==='touchend'?[]:[t];return new TouchEvent(type,{bubbles:true,cancelable:true,touches:L,targetTouches:L,changedTouches:[t],view:window})};
const card=document.querySelector('#grid a');const r=card.getBoundingClientRect();const x=r.left+r.width/2,y0=60;
const nm=el=>{el=el.nodeType===1?el:el.parentElement;if(!el)return '?';var p=el.closest('#ptr');return p?'#ptr':(el.id?'#'+el.id:el.tagName+'.'+String(el.className).split(' ')[0])};
const seen={};const mo=new MutationObserver(l=>l.forEach(m=>{const k=nm(m.target)+':'+m.type+(m.attributeName?':'+m.attributeName:'');seen[k]=(seen[k]||0)+1}));
mo.observe(document.documentElement,{subtree:true,attributes:true,childList:true,characterData:true});
const sc0=scrollY,sh0=document.body.scrollHeight;
card.dispatchEvent(mk('touchstart',card,x,y0));for(let dy=0;dy<=200;dy+=10){card.dispatchEvent(mk('touchmove',card,x,y0+dy));await s(16)}
// a sync-style redraw request mid-pull: it must wait
window.dispatchEvent(new Event('pageshow'));document.dispatchEvent(new Event('visibilitychange'));await s(100);
const mid=JSON.stringify(seen);const homeKids=document.querySelector('#grid').children.length;
card.dispatchEvent(mk('touchend',card,x,y0+200));await s(200);mo.disconnect();
return JSON.stringify({duringPull:JSON.parse(mid),scrollMoved:scrollY!==sc0,docHeightChanged:document.body.scrollHeight!==sh0,gridKids:homeKids})})()
