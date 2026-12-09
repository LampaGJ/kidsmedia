/* @pocTriage spike: iOS Simulator probe for #45 (footer, notch alpha, pull to refresh); runs against the local test copy of web/, writes nothing, no secrets */
(async()=>{try{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(3800);
let fired=0;window.__kmRefresh=()=>{fired++};
const mk=(type,tg,x,y,n=1)=>{const t=new Touch({identifier:1,target:tg,clientX:x,clientY:y});const t2=n>1?[new Touch({identifier:2,target:tg,clientX:x+50,clientY:y})]:[];const L=type==='touchend'||type==='touchcancel'?[]:[t,...t2];return new TouchEvent(type,{bubbles:true,cancelable:true,touches:L,targetTouches:L,changedTouches:[t],view:window})};
const A=()=>document.getAnimations().map(a=>({el:(a.effect.target.id?'#'+a.effect.target.id:a.effect.target.tagName+'.'+(a.effect.target.className&&a.effect.target.className.baseVal!==undefined?'svg':a.effect.target.className)).slice(0,30),kind:a.constructor.name,prop:a.transitionProperty||a.animationName||''}));
const P=()=>{const p=document.querySelector('#ptr');const c=getComputedStyle(p);return {tr:p.style.transform,op:p.style.opacity,glyph:p.querySelector('svg').dataset.g,cls:p.className,children:p.children.length,anims:A().filter(x=>x.el==='#ptr'||x.el.indexOf('svg')>=0&&false)}};
const card=document.querySelector('#grid a');const r=card.getBoundingClientRect();const x=r.left+r.width/2,y0=60;
document.documentElement.style.setProperty('--mv','0');const out={};out.before={all:A().length,ptr:P()};
const go=async(dy,steps)=>{card.dispatchEvent(mk('touchstart',card,x,y0));for(let i=1;i<=steps;i++){card.dispatchEvent(mk('touchmove',card,x,y0+dy*i/steps));await s(16)}};
// A: a pull that reaches the threshold, then released
await go(60,6);out.mid={all:A().length,ptr:P()};
for(let i=7;i<=14;i++)card.dispatchEvent(mk('touchmove',card,x,y0+200*i/14));out.atThreshold={all:A().length,ptr:P()};
card.dispatchEvent(mk('touchend',card,x,y0+200));await s(50);out.releasedFire={all:A().length,ptr:P(),list:A()};
await s(400);out.spinMid={rot:getComputedStyle(document.querySelector('#ptr')).rotate};out.tr={mid:out.mid.ptr.tr,thr:out.atThreshold.ptr.tr};
await s(1500);out.afterFire={fired,all:A().length,ptr:P()};
// B: short pull, released
document.querySelector('#ptr').classList.remove('firing');
return JSON.stringify(out)}catch(e){return 'ERR '+e.message}})()
