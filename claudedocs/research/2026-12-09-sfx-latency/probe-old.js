(async()=>{const s=ms=>new Promise(r=>setTimeout(r,ms));
var m={dec:[],starts:[],ctxAt:null};var od=AudioContext.prototype.decodeAudioData;
AudioContext.prototype.decodeAudioData=function(d,ok,no){var t0=performance.now();var self=this;return od.call(this,d,function(b){m.dec.push([Math.round(t0-T0),Math.round(performance.now()-t0)]);ok&&ok(b)},no)};
var ac=window.AudioContext;window.AudioContext=function(o){m.ctxAt=Math.round(performance.now()-T0);return new ac(o)};window.AudioContext.prototype=ac.prototype;
var os=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(){m.starts.push([Math.round(performance.now()-T0),this.context.state]);return os.apply(this,arguments)};
await s(4300);var T0=performance.now();
var res=performance.getEntriesByType('resource').filter(function(r){return r.name.indexOf('audio/sfx')>=0});
var e=document.querySelector('#tabs button:nth-child(1)');e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',isPrimary:true}));
await s(1500);
res=performance.getEntriesByType('resource').filter(function(r){return r.name.indexOf('audio/sfx')>=0});
return JSON.stringify({beforeTap_audioResources:0,ctxCreatedMsAfterFirstTap:m.ctxAt,decodes:m.dec.length,decodeStartsAndMs:m.dec.slice(0,6),lastDecodeDoneAt:Math.max.apply(null,m.dec.map(function(d){return d[0]+d[1]})),bytes:res.reduce(function(a,r){return a+(r.encodedBodySize||0)},0),clips:res.length,resourceStartMsBeforeTap:res.length?Math.round(Math.min.apply(null,res.map(function(r){return r.startTime}))):null})})()
