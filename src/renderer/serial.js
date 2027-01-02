// GRBL 串口链路：Web Serial
// - 手动命令：逐条等待自己的 ok（FIFO 队列，避免应答错位）
// - 连续作业：字符计数流控（GRBL 128 字节 RX 缓冲），保持规划器不断流 → 走笔不再一顿一顿

export class GrblLink {
  constructor(handlers = {}) {
    this.on = handlers;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this._readLoopPromise = null;
    this.connected = false;
    this.pending = [];
    this.job = null;
    this.statusTimer = null;
    this.lastStatus = null;
    this.cfg = [];
    this.timeoutMs = 8000;

    // 流式发送
    this.streaming = false;
    this.rxBuffer = 120;
    this.outstanding = 0;
    this.lens = [];
    this.acked = 0;
    this.errors = 0;
    this.ackWaiter = null;
    this.lastAckAt = 0;
  }

  async connect(baud = 115200) {
    if (this.connected) return true;
    const port = await navigator.serial.requestPort();
    const options = { baudRate: Number(baud), dataBits: 8, stopBits: 1, parity: 'none' };
    try {
      await port.open(options);
    } catch (e) {
      // 上一次断开若未释放干净，端口可能仍处于打开状态：关闭后重试一次
      if (!/already open/i.test(String(e?.message || e))) throw e;
      try { await port.close(); } catch { /* ignore */ }
      await port.open(options);
    }
    this.port = port;
    try {
      this.writer = port.writable.getWriter();
      this.reader = port.readable.getReader();
      this.connected = true;
      this.alarm = false;
      this._readLoopPromise = this._readLoop().finally(() => { this._readLoopPromise = null; });
      this.on.connect?.(true);
      this.statusTimer = setInterval(() => this.queryStatus(), 450);
      await this.rawWrite('\x18');
      return true;
    } catch (e) {
      await this.disconnect();
      throw e;
    }
  }

  async disconnect() {
    this.job?.abort?.();
    clearInterval(this.statusTimer);
    this.statusTimer = null;
    for (const p of this.pending) { clearTimeout(p.timer); p.resolve('disconnected'); }
    this.pending = [];
    this.connected = false;
    this.streaming = false;
    if (this.ackWaiter) { const w = this.ackWaiter; this.ackWaiter = null; w(); }

    const port = this.port;
    const reader = this.reader;
    const writer = this.writer;
    const readLoop = this._readLoopPromise;
    this.port = this.reader = this.writer = null;

    if (reader) {
      // Web Serial 要求先取消读取并等待读循环退出、释放 reader/writer 锁，之后 port.close() 才能成功
      try { await reader.cancel(); } catch { /* ignore */ }
      try { await readLoop; } catch { /* ignore */ }
      try { reader.releaseLock(); } catch { /* ignore */ }
    }
    if (writer) {
      try { writer.releaseLock(); } catch { /* ignore */ }
    }
    if (port) {
      try { await port.close(); } catch (e) { this.on.notice?.(`关闭串口失败：${e?.message || e}`); }
    }
    this.on.connect?.(false);
  }

  async _readLoop() {
    const reader = this.reader;
    if (!reader) return;
    const decoder = new TextDecoder();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).replace(/\r/g, '').trim();
          buf = buf.slice(nl + 1);
          if (line) this._handleLine(line);
        }
      }
    } catch { /* 端口关闭 */ }
  }

  _handleLine(line) {
    this.on.rx?.(line);
    if (line.startsWith('$') && line.includes('=')) { this.cfg.push(line); return; }
    this.on.line?.(line);

    if (line === 'ok') {
      if (this.streaming) this._streamAck(null); else this._ack(null);
      return;
    }
    if (line.startsWith('error')) {
      if (this.streaming) this._streamAck(line); else this._ack(line);
      return;
    }
    if (line.startsWith('<')) {
      const status = parseStatus(line);
      this.lastStatus = status;
      this.on.status?.(status);
      return;
    }
    if (line.startsWith('ALARM')) {
      this.alarm = true;
      this.job?.abort?.();
      this.on.alarm?.(line);
      this.on.notice?.(line);
      return;
    }
    if (line.startsWith('Grbl') || line.startsWith('[')) this.on.notice?.(line);
  }

  _ack(err) {
    const p = this.pending.shift();
    if (!p) { this.on.notice?.(`多余应答: ${err || 'ok'}`); return; }
    clearTimeout(p.timer);
    p.resolve(err);
  }

  _streamAck(err) {
    this.acked++;
    if (err) {
      this.errors++;
      // error:9 = 机器处于 Alarm，继续发只会全部报错
      if (String(err).includes('9')) { this.alarm = true; this.job?.abort?.(); }
    }
    const len = this.lens.shift() || 0;
    this.outstanding = Math.max(0, this.outstanding - len);
    this.lastAckAt = Date.now();
    this.on.jobProgress?.(this.acked, this.jobTotal || 0, err);
    if (this.ackWaiter) { const w = this.ackWaiter; this.ackWaiter = null; w(); }
  }

  async rawWrite(text) {
    if (!this.writer) throw new Error('串口未连接');
    await this.writer.write(new TextEncoder().encode(text));
    this.on.tx?.(text.replace(/[\r\n]/g, '⏎'));
  }

  sendLine(line) {
    if (!this.connected) return Promise.reject(new Error('串口未连接'));
    if (this.streaming) return Promise.reject(new Error('作业进行中'));
    return new Promise((resolve) => {
      const entry = { line, resolve: null, timer: null };
      entry.timer = setTimeout(() => {
        const i = this.pending.indexOf(entry);
        if (i >= 0) this.pending.splice(i, 1);
        this.on.notice?.(`超时未应答: ${line}`);
        resolve('timeout');
      }, this.timeoutMs);
      entry.resolve = resolve;
      this.pending.push(entry);
      this.rawWrite(line + '\n').catch(() => {
        const i = this.pending.indexOf(entry);
        if (i >= 0) this.pending.splice(i, 1);
        clearTimeout(entry.timer);
        resolve('write-error');
      });
    });
  }

  queryStatus() {
    if (!this.connected) return;
    this.rawWrite('?').catch(() => {});
  }

  async readSettings() {
    this.cfg = [];
    const err = await this.sendLine('$$');
    if (err) return [];
    return this.cfg.map((l) => {
      const [k, v] = l.split('=');
      return { key: Number(k.slice(1)), value: Number(v) };
    });
  }

  async setZero() {
    const err = await this.sendLine('G10 P0 L20 X0 Y0 Z0');
    await this.queryStatus();
    return err;
  }
  async home() { await this.sendLine('$H'); }
  /** 无归零开关（$22=0）时回到工作原点 */
  async homeWork() { await this.sendLine('G0 X0 Y0'); await this.queryStatus(); }
  async jog(dx, dy, feed = 2500) {
    const parts = [];
    if (dx) parts.push(`X${dx}`);
    if (dy) parts.push(`Y${dy}`);
    return this.sendLine(`$J=G91 ${parts.join(' ')} F${feed}`);
  }
  async pen(commands) {
    for (const c of commands) {
      const err = await this.sendLine(c);
      if (err) return err;
    }
    return null;
  }

  resetFlow() {
    this.outstanding = 0;
    this.lens = [];
    this.acked = 0;
    this.errors = 0;
    this.pending.forEach((p) => { clearTimeout(p.timer); p.resolve('reset'); });
    this.pending = [];
  }

  /** 解除 Alarm 锁定（$X），并复位流控状态 */
  async unlock() {
    this.resetFlow();
    const err = await this.sendLine('$X');
    if (!err) this.alarm = false;
    await this.queryStatus();
    return err;
  }

  pause() { return this.rawWrite('!'); }
  resume() { return this.rawWrite('~'); }
  softReset() { return this.rawWrite('\x18'); }

  /** 字符计数流式下发：保持 RX 缓冲尽量满，机器走笔连续不卡顿 */
  async runJob(lines, onProgress) {
    const token = { aborted: false, abort() { this.aborted = true; } };
    this.job = token;
    const cmds = lines.map((l) => l.trim()).filter((l) => l && !l.startsWith(';'));
    this.jobTotal = cmds.length;
    this.acked = 0;
    this.errors = 0;
    this.outstanding = 0;
    this.lens = [];
    this.streaming = true;
    this.lastAckAt = Date.now();
    const progress = onProgress || (() => {});
    this.on.jobProgress = (done, total, err) => progress(done, total, err);

    let sent = 0;
    try {
      while (sent < cmds.length || this.acked < sent) {
        if (token.aborted) break;
        // 先把 RX 缓冲灌满
        while (sent < cmds.length) {
          const line = cmds[sent];
          const bytes = line.length + 1;
          if (this.outstanding + bytes > this.rxBuffer && sent > 0) break;
          await this.rawWrite(line + '\n');
          this.lens.push(bytes);
          this.outstanding += bytes;
          sent++;
        }
        // 等待至少一条应答
        await new Promise((resolve) => {
          this.ackWaiter = resolve;
          setTimeout(resolve, 400);
        });
        this.ackWaiter = null;
        if (Date.now() - this.lastAckAt > this.timeoutMs && this.acked < sent) {
          this.on.notice?.('作业超时：机器长时间无应答');
          break;
        }
      }
    } finally {
      this.streaming = false;
      this.job = null;
    }
    return { completed: this.acked, total: cmds.length, errorCount: this.errors, aborted: token.aborted };
  }
}

export function parseStatus(line) {
  const body = line.replace(/^<|>$/g, '');
  const parts = body.split('|');
  const state = parts[0];
  const out = { state, mpos: null, wpos: null, feed: null, spindle: null, buf: null };
  for (const p of parts.slice(1)) {
    const [k, v] = p.split(':');
    if (k === 'MPos' && v) out.mpos = v.split(',').map(Number);
    if (k === 'WPos' && v) out.wpos = v.split(',').map(Number);
    if (k === 'FS' && v) { const [f, s] = v.split(',').map(Number); out.feed = f; out.spindle = s; }
    if (k === 'Bf' && v) out.buf = v;
  }
  return out;
}
