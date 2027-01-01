import { scanExact, joinSegments } from "../src/core/trace.js";
const w=60,h=30,m=new Uint8Array(w*h);
for(let y=8;y<22;y++)for(let x=10;x<50;x++)m[y*w+x]=1;
const segs = scanExact(m,w,h,{step:1,direction:"h"});
const joined = joinSegments(segs,3);
console.log(JSON.stringify({segs:segs.length, joined:joined.length}));
