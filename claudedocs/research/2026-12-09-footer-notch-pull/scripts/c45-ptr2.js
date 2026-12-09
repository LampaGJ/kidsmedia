/* @pocTriage spike: iOS Simulator probe for #45 (footer, notch alpha, pull to refresh); runs against the local test copy of web/, writes nothing, no secrets */
(async()=>{try{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(3800);
let fired=0;window.__kmRefresh=()=>{fired++};
const mk=(type,tg,x,y,n=1)=>{const t=new Touch({identifier:1,target:tg,clientX:x,clientY:y});const t2=n>1?[new Touch({identifier:2,target:tg,clientX:x+50,clientY:y})]:[];const L=type==='touchend'||type==='touchcancel'?[]:[t,...t2];return new TouchEvent(type,{bubbles:true,cancelable:true,touches:L,targetTouches:L,changedTouches:[t],view:window})};
const ptrA=()=>document.getAnimations().filter(a=>a.effect.target.id==='ptr').map(a=>(a.transitionProperty||a.animationName));
const card=document.querySelector('#grid a');const out={};
const run=async(tg,dy,second=false,hx=0)=>{const r=tg.getBoundingClientRect();const x=r.left+r.width/2,y0=60;tg.dispatchEvent(mk('touchstart',tg,x,y0));let prevented=0,maxOp=0,maxCount=0;for(let i=1;i<=12;i++){const ev=mk('touchmove',tg,x+hx*i/12,y0+dy*i/12,second&&i===4?2:1);tg.dispatchEvent(ev);if(ev.defaultPrevented)prevented++;await s(16);maxCount=Math.max(maxCount,ptrA().length);maxOp=Math.max(maxOp,+document.querySelector('#ptr').style.opacity||0)}
 const glyph=document.querySelector('#ptr svg').dataset.g;tg.dispatchEvent(mk('touchend',tg,x,y0+dy));await s(30);const after=ptrA();await s(1500);return {dy,prevented,maxOpacity:maxOp,animsDuringPull:maxCount,glyphAtRelease:glyph,animsJustAfterRelease:after,glyphAfter:document.querySelector('#ptr svg').dataset.g,opAfter:document.querySelector('#ptr').style.opacity,cls:document.querySelector('#ptr').className}};
out.short90=await run(card,90);out.firedShort=fired;
out.fromControl=await run(document.querySelector('#sortHost .sortseg')||card,200);out.firedControl=fired;
out.twoFinger=await run(card,200,true);out.firedTwo=fired;
out.horizontal=await run(card,40,false,200);out.firedHoriz=fired;
window.scrollTo(0,300);await s(500);out.scrolled=await run(card,200);out.firedScrolled=fired;
window.scrollTo(0,0);await s(500);
out.pull200=await run(card,200);out.firedFull=fired;
out.second=await run(card,200);out.firedAfter2=fired;
return JSON.stringify(out)}catch(e){return 'ERR '+e.message}})()
