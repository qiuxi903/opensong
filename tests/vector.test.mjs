import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePathData, flattenCommands, shapesToPaths, normalize, parseTransform, composeMatrix } from '../src/core/svg.js';
import { parseDxf, normalizeDxf } from '../src/core/dxf.js';
import { fitPaths } from '../src/core/trace.js';

test('SVG path：绝对/相对命令展平成折线', () => {
  const abs = flattenCommands(parsePathData('M0,0 L100,0 L100,100 Z'));
  assert.equal(abs.length, 1);
  assert.ok(abs[0].length >= 4);
  assert.deepEqual(abs[0][0], [0, 0]);
  assert.deepEqual(abs[0][1], [100, 0]);

  const rel = flattenCommands(parsePathData('M10,10 l50,0 l0,50'));
  assert.equal(rel.length, 1);
  assert.deepEqual(rel[0][1], [60, 10]);
  assert.deepEqual(rel[0][2], [60, 60]);

  const curve = flattenCommands(parsePathData('M0,0 C0,50 50,50 50,0'));
  assert.ok(curve[0].length > 8, '曲线应采样成多点');
});

test('SVG 图元：矩形/圆/多段线 + 归一化 + 映射到纸张', () => {
  const res = shapesToPaths([
    { tag: 'rect', attrs: { x: '0', y: '0', width: '100', height: '50' } },
    { tag: 'circle', attrs: { cx: '150', cy: '25', r: '25' } },
    { tag: 'polyline', attrs: { points: '0,60 40,60 40,90' } },
    { tag: 'path', attrs: { d: 'M200,0 L200,50' } },
  ]);
  assert.ok(res.paths.length >= 4);
  assert.ok(res.width >= 200);
  const norm = normalize(res);
  assert.ok(Math.abs(norm.paths[0][0][0]) < 1e-9);

  const box = { x: 0, y: 0, w: 100, h: 100 };
  const mm = fitPaths(norm.paths, norm.width || 1, norm.height || 1, box, { scalePct: 100 });
  for (const p of mm) for (const q of p) {
    assert.ok(q.x >= -0.01 && q.x <= 100.01, `x=${q.x}`);
    assert.ok(q.y >= -0.01 && q.y <= 100.01, `y=${q.y}`);
  }
});

test('DXF：LINE / CIRCLE / ARC / LWPOLYLINE', () => {
  const dxf = `0
SECTION
2
ENTITIES
0
LINE
10
0
20
0
11
100
21
0
0
CIRCLE
10
50
20
50
40
25
0
ARC
10
0
20
0
40
10
50
0
51
90
0
LWPOLYLINE
90
3
70
1
10
0
20
0
10
20
20
0
10
20
20
20
0
ENDSEC
0
EOF`;
  const res = parseDxf(dxf);
  assert.ok(res.paths.length >= 3, `paths=${res.paths.length}`);
  const norm = normalizeDxf(res);
  assert.ok(norm.width > 0 && norm.height > 0);
  for (const p of norm.paths) assert.ok(p.length >= 2);
  // 闭合的 LWPOLYLINE 首尾相同
  const closed = norm.paths.find((p) => p.length === 4 && p[0][0] === p[3][0] && p[0][1] === p[3][1]);
  assert.ok(closed, '应包含闭合多段线');
});


test('SVG transform：平移/旋转/嵌套组合', () => {
  const outer = parseTransform('translate(10,20)');
  const inner = parseTransform('scale(2)');
  const m = composeMatrix(outer, inner);
  const res = shapesToPaths([
    { tag: 'rect', attrs: { x: '0', y: '0', width: '10', height: '5' }, matrix: m },
  ]);
  assert.equal(res.paths.length, 1);
  const xs = res.paths[0].map((p) => p[0]);
  const ys = res.paths[0].map((p) => p[1]);
  assert.ok(Math.min(...xs) === 10 && Math.max(...xs) === 30, `x=${Math.min(...xs)}..${Math.max(...xs)}`);
  assert.ok(Math.min(...ys) === 20 && Math.max(...ys) === 30);

  const rot = parseTransform('rotate(90)');
  const pt = shapesToPaths([{ tag: 'line', attrs: { x1: '0', y1: '0', x2: '10', y2: '0' }, matrix: rot }]);
  const end = pt.paths[0][1];
  assert.ok(Math.abs(end[0]) < 1e-6 && Math.abs(end[1] - 10) < 1e-6, `end=${end}`);
});
