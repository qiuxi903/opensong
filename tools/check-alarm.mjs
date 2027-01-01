import { GrblLink } from "../src/renderer/serial.js";
const link = new GrblLink({}); link.connected = true;
let n=0;
link.rawWrite = async () => { n++; setTimeout(()=>link._streamAck(n===2?"error:9":null),0); };
const res = await link.runJob(["G1 X1 Y1","G1 X2 Y2","G1 X3 Y3","G1 X4 Y4"]);
console.log(JSON.stringify({res, alarm: link.alarm, acked: link.acked, errors: link.errors}));
