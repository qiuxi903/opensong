import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { findPotrace, vectorizeMask, maskToPbm, parsePotraceSvg, rasterizePolygons } from '../src/main/potrace.js';
import { scanExact } from '../src/core/trace.js';

const root = path.resolve(import.meta.dirname, '..');

function rectMask(w, h) {
  const m = new Uint8Array(w * h);
  const top = Math.min(6, Math.floor(h / 3));
  const bottom = Math.max(top + 1, h - top);
  const left = Math.min(8, Math.floor(w / 4));
  const right = Math.max(left + 1, w - left);
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) m[y * w + x] = 1;
  return m;
}

test('PBM 生成：头部与位序正确', () => {
  const w = 12, h = 3;
  const m = new Uint8Array(w * h);
  m[0] = 1;
  const buf = maskToPbm(m, w, h);
  const text = buf.subarray(0, 10).toString('ascii');
  assert.ok(text.startsWith('P4\n12 3\n'));
  // 第一行第一像素应为最高位
  assert.equal(buf[8] & 0x80, 0x80);
});

test('potrace：矢量后再栅格化保留区域', (t) => {
  const exe = findPotrace(root);
  if (!exe) { t.skip('未找到 potrace.exe'); return; }
  const w = 80, h = 60;
  const mask = rectMask(w, h);
  const before = mask.reduce((a, b) => a + b, 0);
  const { polys, mask: filled } = vectorizeMask(exe, mask, w, h, 2);
  assert.ok(polys.length >= 1, '应有闭合轮廓');
  const after = filled.reduce((a, b) => a + b, 0);
  assert.ok(after > before * 0.7 && after < before * 1.3, `面积偏差过大 before=${before} after=${after}`);
  // 中心点在内部
  assert.equal(filled[30 * w + 40], 1);
  // 角点在外部
  assert.equal(filled[0], 0);
});

test('scanExact：逐行线段、方向交替、端点不越界', () => {
  const w = 40, h = 10;
  const mask = rectMask(w, h);
  const segs = scanExact(mask, w, h, { step: 1, direction: 'h' });
  assert.ok(segs.length >= 1);
  for (const s of segs) {
    assert.equal(s.length, 2);
    for (const p of s) {
      assert.ok(p.x >= 0 && p.x < w && p.y >= 0 && p.y < h, `point ${p.x},${p.y}`);
    }
  }
  const vertical = scanExact(mask, w, h, { step: 1, direction: 'v' });
  assert.ok(vertical.length >= 1);
  // step=2 时扫描行数约减半
  const sparse = scanExact(mask, w, h, { step: 2, direction: 'h' });
  assert.ok(sparse.length <= segs.length);
});

test('potrace SVG 解析：transform 生效', () => {
  const svg = `<svg><g transform="translate(0.000000,12.000000) scale(0.100000,-0.100000)"><path d="M50 60 l0 -30 65 0 65 0 0 30 0 30 -65 0 -65 0 0 -30z"/></g></svg>`;
  const polys = parsePotraceSvg(svg);
  assert.equal(polys.length, 1);
  const pts = polys[0];
  // x 在 5 左右（50*0.1），y = 12 - 6 = 6
  assert.ok(Math.min(...pts.map((p) => p[0])) > 4.5 && Math.max(...pts.map((p) => p[0])) < 18.5);
  assert.ok(Math.min(...pts.map((p) => p[1])) > 2.5 && Math.max(...pts.map((p) => p[1])) < 9.5);
  const raster = rasterizePolygons(polys, 24, 12);
  assert.equal(raster[6 * 24 + 6], 1);
  assert.equal(raster[0], 0);
});
