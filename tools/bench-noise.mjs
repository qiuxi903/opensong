import { traceImage } from "../src/core/trace.js";
function noise(w,h){const data=new Uint8ClampedArray(w*h*4);for(let i=0;i<w*h;i++){const v=Math.random()*255;const p=i*4;data[p]=data[p+1]=data[p+2]=v;data[p+3]=255;}return {width:w,height:h,data};}
const img=noise(600,900);
for (const opt of [{mode:"edge",threshold:120},{mode:"ink",threshold:120},{mode:"edge",threshold:200}]) {
  const t0=performance.now();
  const r=traceImage(img,{eps:1.2,smooth:2,spur:1,join:0,order:false,...opt});
  console.log(JSON.stringify({opt,ms:Math.round(performance.now()-t0),paths:r.paths.length}));
}
