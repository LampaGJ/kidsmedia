(async()=>{const sleep=ms=>new Promise(r=>setTimeout(r,ms));const SIZES=__SIZES__;const out={};
let f=document.getElementById('mf');if(!f){f=document.createElement('iframe');f.id='mf';f.style.cssText='position:fixed;left:0;top:0;border:0;opacity:0;pointer-events:none';document.body.appendChild(f)}
for(const [w,h] of SIZES){f.style.width=w+'px';f.style.height=h+'px';f.src='/?t='+Math.random();await sleep(3200);
const W=f.contentWindow,d=f.contentDocument;const tiles=[...d.querySelectorAll('#strip .mini.show')];const o={vp:[W.innerWidth,W.innerHeight],showTiles:tiles.length};
if(tiles.length){W.scrollTo(0,300);await sleep(100);tiles[0].click();await sleep(1800);
const pg=d.querySelector('#show');o.view=d.body.dataset.view;o.hash=W.location.hash;o.scrollY=W.scrollY;const pl=pg.querySelector('.resume');const pr=pl?pl.getBoundingClientRect():null;o.play=pr&&[Math.round(pr.top),Math.round(pr.bottom)];o.playInFirstScreen=!!pr&&pr.top>=0&&pr.bottom<=W.innerHeight;
const hero=pg.querySelector('.hero').getBoundingClientRect();o.heroTop=Math.round(hero.top);const pills=pg.querySelector('.pills').getBoundingClientRect();o.pillsInFirstScreen=pills.bottom<=W.innerHeight;o.flashEls=d.querySelectorAll('.ep.flash').length}
out[w+'x'+h]=o}
return JSON.stringify(out)})()
