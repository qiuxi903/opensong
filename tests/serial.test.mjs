import test from 'node:test';
import assert from 'node:assert/strict';
import { GrblLink, parseStatus } from '../src/renderer/serial.js';

function fakeLink() {
  const link = new GrblLink({});
  link.connected = true;
  link.sent = [];
  link.maxOutstanding = 0;
  link.rawWrite = async (text) => {
    link.sent.push(text.replace(/\n/g, ''));
    link.maxOutstanding = Math.max(link.maxOutstanding, link.outstanding + text.length);
    setTimeout(() => link._streamAck(null), 0);
  };
  return link;
}

test('GRBL 字符计数流式发送：不超过 RX 缓冲、全部应答', async () => {
  const link = fakeLink();
  const lines = [];
  for (let i = 0; i < 200; i++) lines.push(`G1 X${i}.12 Y${(i * 2).toFixed(2)} F3000`);
  const progress = [];
  const res = await link.runJob(lines, (done) => progress.push(done));
  assert.equal(res.total, 200);
  assert.equal(res.completed, 200);
  assert.equal(res.errorCount, 0);
  assert.equal(link.sent.length, 200);
  assert.ok(link.maxOutstanding <= link.rxBuffer + 40, `outstanding=${link.maxOutstanding}`);
  assert.equal(progress[progress.length - 1], 200);
});

test('流式发送：error 行计数但不中断', async () => {
  const link = new GrblLink({});
  link.connected = true;
  let n = 0;
  link.rawWrite = async () => {
    n++;
    const err = n === 2 ? 'error:20' : null;
    setTimeout(() => link._streamAck(err), 0);
  };
  const res = await link.runJob(['G1 X1 Y1', 'G1 X2 Y2', 'G1 X3 Y3']);
  assert.equal(res.completed, 3);
  assert.equal(res.errorCount, 1);
});

test('状态行解析', () => {
  const st = parseStatus('<Idle|MPos:1.000,2.000,0.000|FS:0,1000|Bf:15,128>');
  assert.equal(st.state, 'Idle');
  assert.deepEqual(st.mpos, [1, 2, 0]);
  assert.equal(st.spindle, 1000);
});


test('无归零开关：回工作原点发送 G0 X0 Y0', async () => {
  const link = new GrblLink({});
  link.connected = true;
  link.sent = [];
  link.rawWrite = async (text) => {
    link.sent.push(text.trim());
    if (text.includes('G0 X0 Y0')) setTimeout(() => link._ack(null), 0);
  };
  await link.homeWork();
  assert.ok(link.sent.includes('G0 X0 Y0'));
});

test('Alarm 中止作业并解锁', async () => {
  const link = new GrblLink({});
  link.connected = true;
  let n = 0;
  link.rawWrite = async () => {
    const idx = ++n;
    setTimeout(() => link._streamAck(idx === 2 ? 'error:9' : null), 0);
  };
  const res = await link.runJob(['G1 X1 Y1', 'G1 X2 Y2', 'G1 X3 Y3', 'G1 X4 Y4']);
  assert.ok(link.alarm, '应标记 alarm');
  assert.ok(res.completed < 4, '应中止发送剩余行');

  const sent = [];
  link.rawWrite = async (t) => { sent.push(t.trim()); setTimeout(() => {
    if (t.includes('$X')) { link._ack(null); } else if (t.trim() === '?') { /* status */ }
  }, 0); };
  const err = await link.unlock();
  assert.equal(err, null);
  assert.equal(link.alarm, false);
  assert.ok(sent.some((x) => x === '$X'));
});
