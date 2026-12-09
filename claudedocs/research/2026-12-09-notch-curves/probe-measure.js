(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));await s(4600);var d=document,cs=function(e,p){return e?getComputedStyle(e,p):null};
var st=d.querySelector('#strip'),sort=d.querySelector('#sortHost .sortseg'),sb=d.querySelector('#finder');
var r=e=>{var b=e.getBoundingClientRect();return {l:+b.left.toFixed(1),r:+b.right.toFixed(1),t:+b.top.toFixed(1),b:+b.bottom.toFixed(1)}};
var bb=cs(d.body,'::before'),tb=d.querySelector('#topband');
return JSON.stringify({vw:innerWidth,vh:innerHeight,mode:st.dataset.mode,strip:r(st),sort:r(sort),search:r(sb),clip:st.style.clipPath.slice(0,200),
 bodyBefore:{bg:bb.backgroundImage.slice(0,260)},topband:tb?{display:cs(tb).display,h:cs(tb).height,clip:cs(tb).clipPath,bg:cs(tb).backgroundColor,shadow:cs(tb).boxShadow,filter:cs(tb).filter,bgimg:cs(tb).backgroundImage}:null,
 notch:{bg:cs(st).backgroundColor,bgimg:cs(st).backgroundImage,shadow:cs(st).boxShadow,filter:cs(st).filter,backdrop:cs(st).backdropFilter||cs(st).webkitBackdropFilter},
 tbVar:cs(d.documentElement).getPropertyValue('--tb'),firstRowTop:(d.querySelector('.card')||{getBoundingClientRect:()=>({top:0})}).getBoundingClientRect().top})})()
