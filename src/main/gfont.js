// .gfont v5 读取器（单线笔画字库）
// 文件结构：int32 version → (v5) uint32 加密元数据长度 + TEA 元数据块 → int32 内嵌字形数
//          + 字形记录 → ZIP 归档（每个字形一个条目，条目名 = 十进制字符码）
// 字形记录：uint16 字符码 + int32 点数 + float32 点序列 + int32 命令数 + uint8 命令流（0 = 起新笔画）
//
// 元数据加密层与字形数据无关；此处仅用于读取用户自有字库的字形做排版，
// 解码算法参考 MIT 许可证项目 ISHAOHAO/MokeStudio 的 src/main/gfont.cjs。

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TEA_KEY = Buffer.from([1, 9, 8, 9, 0, 8, 2, 6, 1, 9, 9, 2, 0, 8, 2, 8]);
const TEA_DELTA = 0x9e3779b9;
const RANDOM_LOOPS = 2;
const FILLED_LOOPS = 7;

function wordsFromBytes(bytes) {
  const words = new Array(bytes.length >> 2);
  for (let i = 0; i < bytes.length; i += 4) {
    words[i >> 2] = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) | 0;
  }
  return words;
}

function blockDecrypt(bytes8, key) {
  const w = wordsFromBytes(bytes8);
  const k = wordsFromBytes(key);
  let v0 = w[0] | 0;
  let v1 = w[1] | 0;
  let sum = (TEA_DELTA << 4) | 0;
  for (let i = 0; i < 16; i++) {
    v1 = (v1 - ((((v0 << 4) + k[2] | 0) ^ (v0 + sum | 0) ^ ((v0 >>> 5) + k[3] | 0)) | 0)) | 0;
    v0 = (v0 - ((((v1 << 4) + k[0] | 0) ^ (v1 + sum | 0) ^ ((v1 >>> 5) + k[1] | 0)) | 0)) | 0;
    sum = (sum - TEA_DELTA) | 0;
  }
  const be = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  return [...be(v0), ...be(v1)];
}

export function decodeTea(cipher, key = TEA_KEY) {
  const L = cipher.length;
  let state = blockDecrypt(Array.from(cipher.subarray(0, 8)), key);
  const out = [];
  const pad = state[0] & 7;
  const dataLen = L - 1 - pad - RANDOM_LOOPS - FILLED_LOOPS;
  let previous = new Array(8).fill(0);
  let nextChunk = cipher;
  let n = 8;
  let at = pad + 1;

  for (let j = 1; j <= RANDOM_LOOPS; j++) {
    if (at < 8) { at++; continue; }
    if (at !== 8) continue;
    previous = Array.from(nextChunk);
    nextChunk = cipher.subarray(n, n + 8);
    state = state.map((v, i) => v ^ cipher[n + i]);
    state = blockDecrypt(state, key);
    n += 8;
    at = 0;
  }

  for (let remaining = dataLen; remaining > 0;) {
    if (at < 8) { out.push(state[at] ^ previous[at]); at++; remaining--; continue; }
    previous = Array.from(nextChunk);
    nextChunk = cipher.subarray(n, n + 8);
    state = state.map((v, i) => v ^ cipher[n + i]);
    state = blockDecrypt(state, key);
    n += 8;
    at = 0;
  }

  for (let filled = 1; filled <= FILLED_LOOPS; filled++) {
    if (at < 8) { at++; continue; }
    state = state.map((v, i) => v ^ cipher[n + i]);
    state = blockDecrypt(state, key);
    n += 8;
    at = 0;
  }
  return Buffer.from(out);
}

class Reader {
  constructor(buffer, offset = 0) { this.buffer = buffer; this.offset = offset; }
  int32() { const v = this.buffer.readInt32BE(this.offset); this.offset += 4; return v; }
  uint32() { const v = this.buffer.readUInt32BE(this.offset); this.offset += 4; return v; }
  utf() {
    const len = this.buffer.readUInt16BE(this.offset);
    this.offset += 2;
    const s = this.buffer.subarray(this.offset, this.offset + len).toString('utf8');
    this.offset += len;
    return s;
  }
}

function parseMetadata(reader, version) {
  const meta = {
    id: reader.utf(),
    type: reader.int32(),
    name: reader.utf(),
    author: reader.utf(),
    desc: reader.utf(),
    em: reader.int32(),
    glyphCount: reader.int32(),
    sample: '',
    catalog: '',
  };
  if (version >= 2) meta.sample = reader.utf();
  if (version >= 4) meta.catalog = reader.utf();
  return meta;
}

export function readFontHeader(filePath) {
  const buffer = fs.readFileSync(filePath);
  const reader = new Reader(buffer, 0);
  const version = reader.int32();
  if (version < 1 || version > 6) throw new Error(`不支持的 gfont 版本 ${version}`);
  let meta;
  if (version >= 5) {
    const encLen = reader.uint32();
    const enc = buffer.subarray(reader.offset, reader.offset + encLen);
    reader.offset += encLen;
    meta = parseMetadata(new Reader(decodeTea(enc)), version);
  } else {
    meta = parseMetadata(reader, version);
  }
  return {
    file: path.basename(filePath),
    path: filePath,
    version,
    ...meta,
    recordsOffset: reader.offset,
    size: buffer.length,
  };
}

export function parseGlyphRecord(record) {
  const code = record.readUInt16BE(0);
  const floatsCount = record.readInt32BE(2);
  const floats = new Array(floatsCount);
  let p = 6;
  for (let i = 0; i < floatsCount; i++, p += 4) floats[i] = record.readFloatBE(p);
  const commandCount = record.readInt32BE(p);
  p += 4;
  const commands = record.subarray(p, p + commandCount);

  const strokes = [];
  let current = null;
  const pointCount = Math.min(commandCount, floatsCount >> 1);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pointCount; i++) {
    const x = floats[i * 2];
    const y = floats[i * 2 + 1];
    if (commands[i] === 0 || current === null) { current = []; strokes.push(current); }
    current.push(x, y);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (pointCount === 0) { minX = maxX = minY = maxY = 0; }
  return {
    code,
    strokes,
    pointCount,
    width: maxX - minX,
    height: maxY - minY,
    minX, minY, maxX, maxY,
    advance: (maxX - minX) + Math.max(0, minX),
  };
}

function parseEmbeddedRecords(buffer, recordsOffset) {
  const reader = new Reader(buffer, recordsOffset);
  const count = reader.uint32();
  const glyphs = new Map();
  for (let i = 0; i < count; i++) {
    const charCode = buffer.readUInt16BE(reader.offset);
    reader.offset += 2;
    const floatsCount = reader.int32();
    if (floatsCount < 0 || reader.offset + floatsCount * 4 > buffer.length) break;
    const recStart = reader.offset - 6;
    reader.offset += floatsCount * 4;
    const commandCount = reader.int32();
    if (commandCount < 0 || reader.offset + commandCount > buffer.length) break;
    reader.offset += commandCount;
    try {
      glyphs.set(charCode, parseGlyphRecord(buffer.subarray(recStart, reader.offset)));
    } catch { /* 跳过异常记录 */ }
  }
  return { count, glyphs, zipOffset: reader.offset };
}

class MiniZip {
  constructor(buffer) {
    this.buffer = buffer;
    this.entries = new Map();
    const buf = buffer;
    let eocd = -1;
    const min = Math.max(0, buf.length - 22 - 65535);
    for (let i = buf.length - 22; i >= min; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('非法的 ZIP 尾部');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
      const method = buf.readUInt16LE(p + 10);
      const compSize = buf.readUInt32LE(p + 20);
      const nameLen = buf.readUInt16LE(p + 28);
      const extraLen = buf.readUInt16LE(p + 30);
      const commentLen = buf.readUInt16LE(p + 32);
      const localOffset = buf.readUInt32LE(p + 42);
      const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
      p += 46 + nameLen + extraLen + commentLen;
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const dataOffset = localOffset + 30 + localNameLen + localExtraLen;
      this.entries.set(name, { method, compSize, dataOffset });
    }
  }
  has(name) { return this.entries.has(name); }
  read(name) {
    const e = this.entries.get(name);
    if (!e) return null;
    const data = this.buffer.subarray(e.dataOffset, e.dataOffset + e.compSize);
    return e.method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
  }
}

export class GFont {
  constructor(filePath) {
    this.path = filePath;
    const buffer = fs.readFileSync(filePath);
    this.header = readFontHeader(filePath);
    Object.assign(this, this.header);
    this.buffer = buffer;
    const parsed = parseEmbeddedRecords(buffer, this.recordsOffset);
    this.embedded = parsed.glyphs;
    this.zipOffset = parsed.zipOffset;
    this.zip = buffer.readUInt32LE(this.zipOffset) === 0x04034b50
      ? new MiniZip(buffer.subarray(this.zipOffset))
      : null;
    this.cache = new Map();
  }

  hasChar(code) {
    if (this.embedded.has(code)) return true;
    if (!this.zip) return false;
    return this.zip.has(String(code)) || this.zip.has(String.fromCharCode(code));
  }

  glyph(code) {
    if (this.cache.has(code)) return this.cache.get(code);
    let g = this.embedded.get(code) || null;
    if (!g && this.zip) {
      const raw = this.zip.read(String(code)) || this.zip.read(String.fromCharCode(code));
      if (raw) g = parseGlyphRecord(raw);
    }
    this.cache.set(code, g);
    return g;
  }
}
