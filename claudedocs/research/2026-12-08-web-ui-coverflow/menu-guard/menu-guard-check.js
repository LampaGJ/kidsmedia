(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));await sleep(3000);
const t=document.querySelector('#strip .mini');const r=t.getBoundingClientRect();const o={};
const P=(el,ty,id)=>el.dispatchEvent(new PointerEvent(ty,{bubbles:true,cancelable:true,pointerId:id,pointerType:'touch',clientX:r.left+5,clientY:r.top+5,isPrimary:true}));
const open=()=>!!document.querySelector('.tmenu');
P(t,'pointerdown',7);await sleep(520);o.afterHold=open();
// what a real iPad adds around the open: a scroll event with no movement (the scroll lock changes the viewport), then the finger's own pointerdown id on the scrim, a touchmove, the release
window.dispatchEvent(new Event('scroll'));await sleep(60);o.afterScrollNoMove=open();
const sc=document.querySelector('.tscrim');if(sc){sc.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:7,pointerType:'touch'}));await sleep(60)}o.afterOwnPointerdownOnScrim=open();
const sc2=document.querySelector('.tscrim');if(sc2){sc2.dispatchEvent(new Event('touchmove',{bubbles:true,cancelable:true}));await sleep(60)}o.afterTouchmove=open();
P(t,'pointerup',7);await sleep(200);o.afterRelease=open();
// a real outside tap later still closes it
await sleep(900);const sc3=document.querySelector('.tscrim');if(sc3){sc3.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:8,pointerType:'touch'}));await sleep(80)}o.afterLaterOutsideTap=open();
// the card's placement: direct child of body, nothing above it that clips or re-roots a fixed box
P(t,'pointerdown',9);await sleep(520);const m=document.querySelector('.tmenu');
if(m){o.parentIsBody=m.parentElement===document.body;let bad=[];for(let e=m.parentElement;e;e=e.parentElement){const c=getComputedStyle(e);if((c.transform!=='none'&&c.transform)||(c.filter!=='none'&&c.filter)||(c.backdropFilter&&c.backdropFilter!=='none')||/paint|layout|strict|content/.test(c.contain)||c.perspective!=='none'||c.willChange.includes('transform'))bad.push(e.tagName+'.'+e.className);}o.ancestorsThatReRootFixed=bad;
const b=m.getBoundingClientRect();o.rect=[b.left,b.top,b.right,b.bottom].map(Math.round);o.vp=[innerWidth,innerHeight];const top=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);o.topAtCentre=!!(top&&m.contains(top));o.zMenu=getComputedStyle(m).zIndex;P(t,'pointerup',9)}
o.errs=(window.__errs||[]).length;return JSON.stringify(o)})()
