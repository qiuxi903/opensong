import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { GFont, readFontHeader } from '../src/main/gfont.js';
import { DEFAULT_PAGE, buildLayout, lineHeightOf } from '../src/core/layout.js';
import { mapGlyph } from '../src/core/geometry.js';
import { buildGcode, DEFAULT_MACHINE, penCommands, orderStrokes } from '../src/core/gcode.js';
import { buildCellsLayout, parseTable } from '../src/core/cells.js';
import { applyAxes, applyAxesPoint, AXES_DEFAULT } from '../src/core/axes.js';

const root = path.resolve(import.meta.dirname, '..');
const fontDir = path.join(root, 'tests/fixtures');
const fontPath = path.join(fontDir, 'sample.gfont');
const hasFont = fs.existsSync(fontPath);
function fontTest(name, fn) {
  test(name, (t) => {
    if (!hasFont) { t.skip('缺少测试字库 tests/fixtures/sample.gfont'); return; }
    fn(t);
  });
}

fontTest('gfont 头部元数据可读', () => {
  const h = readFontHeader(fontPath);
  assert.equal(h.version, 5);
  assert.ok(h.em > 0);
  assert.ok(h.glyphCount > 1000);
  assert.ok(h.name.length > 0);
});

fontTest('字形笔画解析与包围盒', () => {
  const font = new GFont(fontPath);
  const g = font.glyph('春'.codePointAt(0));
  assert.ok(g && g.strokes.length > 0);
  assert.ok(g.maxX > g.minX);
  assert.ok(g.pointCount > 10);
});

fontTest('排版：行高与分页', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of Array.from('春江潮水连海平')) {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const lh = lineHeightOf(DEFAULT_PAGE);
  assert.ok(Math.abs(lh - (230 - 4) / 23) < 1e-6);

  const long = '春江潮水连海平，海上明月共潮生。'.repeat(60);
  const layout = buildLayout({ page: DEFAULT_PAGE, text: long, em: font.em, glyphs });
  assert.ok(layout.pages.length >= 2);
  const first = layout.pages[0].lines[0];
  assert.ok(first.items.length > 0);
  assert.ok(Math.abs(first.baseline - (4 + lh * 0.75)) < 1e-6);
  // 居中对齐：行内容应在页面中部
  const lastItem = first.items[first.items.length - 1];
  assert.ok(lastItem.ox > DEFAULT_PAGE.margin.left);
});

fontTest('格子：一字一格 + 分页', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of Array.from('春夏秋冬')) {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const grid = buildCellsLayout({
    page: DEFAULT_PAGE, em: font.em, glyphs,
    cells: { mode: 'grid', text: '春夏秋冬', cols: 2, rows: 2, gapX: 1, gapY: 2, fontScale: 80 },
  });
  assert.equal(grid.pages.length, 1);
  assert.equal(grid.pages[0].items.length, 4);
  assert.ok(grid.cellW > 0 && grid.cellH > 0);
  // 第二个字应在第一行第二列
  const second = grid.pages[0].items[1];
  assert.ok(second.ox > grid.pages[0].items[0].ox);
  // 内容超出 4 格 → 第二页
  const more = buildCellsLayout({
    page: DEFAULT_PAGE, em: font.em, glyphs,
    cells: { mode: 'grid', text: '春夏秋冬春夏', cols: 2, rows: 2, fontScale: 80 },
  });
  assert.equal(more.pages.length, 2);
});

fontTest('格子作文本：正方格、分段缩进、标点居中、空格占格', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of '一二三四五，。') {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const page = { ...DEFAULT_PAGE, width: 190, height: 266, margin: { top: 22.4, right: 20, bottom: 25.9, left: 20 }, lineCount: 24 };
  const grid = buildCellsLayout({
    page, em: font.em, glyphs,
    cells: { mode: 'grid', text: '一二\n三，四\n\n五', cols: 5, rows: 4, gapX: 0, gapY: 0, fontScale: 80, indent: 2 },
  });
  assert.ok(Math.abs(grid.cellW - grid.cellH) < 1e-9, '格子应为正方格');
  assert.equal(grid.pages.length, 1);
  assert.equal(grid.pages[0].cells.length, 20, '每页应显示完整 5×4 方格');
  assert.equal(grid.pages[0].items.length, 6);

  const centerOf = (it) => {
    const g = it.glyph;
    const s = it.scale;
    return {
      x: it.ox + (g.maxX - g.minX) * s / 2,
      y: it.oy + ((g.minY + g.maxY) / 2) * s,
    };
  };
  const cellOfIn = (layout) => (it) => {
    const c = centerOf(it);
    const box = layout.pages[0].cells.find((b) =>
      Math.abs(c.x - (b.x + b.w / 2)) < 1e-6 && Math.abs(c.y - (b.y + b.h / 2)) < 1e-6);
    return box ? [box.row, box.col] : null;
  };
  const positions = grid.pages[0].items.map(cellOfIn(grid));
  assert.deepEqual(positions, [
    [0, 2], [0, 3],           // 首行缩进 2 格：一、二
    [1, 2], [1, 3], [1, 4],   // 新段落重新缩进：三、，、四（标点占一格并居中）
    [3, 2],                   // 空行占一整行；五 在下一段首行缩进后
  ]);

  // 空格占一格，不产生笔画
  const spaced = buildCellsLayout({
    page, em: font.em, glyphs,
    cells: { mode: 'grid', text: '一 二', cols: 4, rows: 2, gapX: 0, gapY: 0, indent: 0 },
  });
  assert.equal(spaced.pages[0].items.length, 2);
  assert.deepEqual(spaced.pages[0].items.map(cellOfIn(spaced)), [[0, 0], [0, 2]]);

  // 满页自动分页，且不产生多余空白尾页
  const paged = buildCellsLayout({
    page, em: font.em, glyphs,
    cells: { mode: 'grid', text: '一二三四五', cols: 2, rows: 2, gapX: 0, gapY: 0, indent: 0 },
  });
  assert.equal(paged.pages.length, 2);
  assert.equal(paged.pages[1].items.length, 1);
});

fontTest('格子作文本：19×19 行距格与首行标题居中', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of '我的朋友在我认识的人中。') {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const page = { ...DEFAULT_PAGE, width: 190, height: 266, margin: { top: 22.4, right: 20, bottom: 25.9, left: 20 }, lineCount: 24 };
  const grid = buildCellsLayout({
    page, em: font.em, glyphs,
    cells: { mode: 'grid', text: '我的朋友\n在我认识的人中。', cols: 19, rows: 19, gapX: 0, rowGapRatio: 0.5, fontScale: 80, indent: 2, titleCenter: true },
  });
  assert.ok(Math.abs(grid.cellW - grid.cellH) < 1e-9, '正方格');
  assert.equal(grid.pages[0].cells.length, 361, '19×19 = 361 格');
  // 列间无间隙、行间距 = 50% 格高
  assert.ok(Math.abs((grid.pages[0].cells[1].x - grid.pages[0].cells[0].x) - grid.cellW) < 1e-9);
  assert.ok(Math.abs((grid.pages[0].cells[19].y - grid.pages[0].cells[0].y) - grid.cellH * 1.5) < 1e-9);
  assert.equal(grid.pages[0].items.length, 12);

  const cellOf = (it) => {
    const g = it.glyph;
    const s = it.scale;
    const cx = it.ox + (g.maxX - g.minX) * s / 2;
    const cy = it.oy + ((g.minY + g.maxY) / 2) * s;
    const box = grid.pages[0].cells.find((b) =>
      Math.abs(cx - (b.x + b.w / 2)) < 1e-6 && Math.abs(cy - (b.y + b.h / 2)) < 1e-6);
    return box ? [box.row, box.col] : null;
  };
  const pos = grid.pages[0].items.map(cellOf);
  assert.deepEqual(pos[0], [0, 7], '4 字标题在 19 列中居中（从第 8 列起）');
  assert.deepEqual(pos[3], [0, 10]);
  assert.deepEqual(pos[4], [1, 2], '正文首行缩进 2 格');
});

fontTest('表格：TSV 解析与单元格排版', () => {
  const table = parseTable('姓名\t班级\n张三\t一班\n李四\t二班');
  assert.equal(table.length, 3);
  assert.equal(table[0][0], '姓名');
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of Array.from('姓名班级张李四一二')) {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const layout = buildCellsLayout({
    page: DEFAULT_PAGE, em: font.em, glyphs,
    cells: { mode: 'table', table, rows: 20, fontScale: 60 },
  });
  assert.equal(layout.pages.length, 1);
  assert.ok(layout.pages[0].items.length >= 6);
  assert.ok(Number.isFinite(layout.pages[0].items[0].ox));
  const strokes = [mapGlyph(layout.pages[0].items[0].glyph, layout.pages[0].items[0].ox, layout.pages[0].items[0].oy, layout.pages[0].items[0].scale)];
  const program = buildGcode({ pages: [strokes.flat()], machine: DEFAULT_MACHINE });
  assert.ok(program.stats.lengthMm > 0);
});

fontTest('G-code：抬落笔与 G1 坐标', () => {
  const font = new GFont(fontPath);
  const glyph = font.glyph('一'.codePointAt(0));
  const strokes = mapGlyph(glyph, 10, 20, 0.01);
  const program = buildGcode({ pages: [strokes], machine: { ...DEFAULT_MACHINE, penType: 'servo' } });
  const text = program.text;
  assert.match(text, /^; generated by OpenSong/m);
  assert.match(text, /M3S1000/);
  assert.match(text, /G1 X/);
  assert.ok(program.stats.strokes >= 1);
  assert.ok(program.stats.lengthMm > 0);
  // 步进模式用 Z 轴命令
  const stepper = buildGcode({ pages: [strokes], machine: { ...DEFAULT_MACHINE, penType: 'stepper' } });
  assert.match(stepper.text, /G1G90 Z5 F3000/);
  assert.match(stepper.text, /G1G90 Z0 F3000/);
  assert.deepEqual(penCommands({ penType: 'laser', laserPower: 800 }).down, ['M3S800']);
  assert.deepEqual(penCommands({ penType: 'servo' }).up, ['M5']);
  assert.deepEqual(penCommands({ penType: 'servo', laserPower: 1000 }).down, ['M3S1000']);
  assert.deepEqual(penCommands({ penType: 'servo2', servoUp: 1000, servoDown: 0 }).up, ['M3S1000']);
  assert.deepEqual(penCommands({ penType: 'servo2', servoUp: 1000, servoDown: 0 }).down, ['M3S0']);
  assert.deepEqual(penCommands({ penType: 'servo', firmware: 'marlin', penUpPos: 50, penDownPos: 0 }).up, ['M280 P0 S50']);
  assert.deepEqual(penCommands({ penType: 'stepper', firmware: 'marlin', penUpMM: 0, penDownMM: 2 }).down, ['G1G90 Z2 F3000']);
});

test('G-code：默认保持原始笔画顺序、方向与分段（不重排/不反向/不合并）', () => {
  const a = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
  const b = [{ x: 100, y: 0 }, { x: 101, y: 0 }];
  const c = [{ x: 5, y: 0 }, { x: 6, y: 0 }];
  const e = [{ x: 200, y: 0 }, { x: 10, y: 0 }];
  const d = [{ x: 1.1, y: 0 }, { x: 2, y: 0 }];
  const g0 = (prog) => prog.lines.filter((l) => l.startsWith('G0 X')).map((l) => l);
  const natural = buildGcode({ pages: [[a, b, c, e, d]], machine: { ...DEFAULT_MACHINE, penType: 'servo' } });
  assert.deepEqual(g0(natural), [
    'G0 X0 Y0', 'G0 X100 Y0', 'G0 X5 Y0', 'G0 X200 Y0', 'G0 X1.1 Y0', 'G0 X0 Y0',
  ]);
  assert.equal(natural.stats.strokes, 5);
  assert.match(natural.text, /G0 X200 Y0\nM3S1000\nG4 P0\.05\nG1 X10 Y0/, '反向笔画应保持原方向');
  const optimized = buildGcode({ pages: [[a, d, b, c, e]], machine: { ...DEFAULT_MACHINE, penType: 'servo', order: true } });
  assert.equal(optimized.stats.strokes, 4, '显式 order:true 才启用 nearDst 合并');
  assert.notDeepEqual(g0(optimized), g0(natural), '显式 order:true 才做最近邻重排');
});

fontTest('G-code：文字笔顺与排版原始笔画逐笔一致', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of '十好') glyphs.set(ch.codePointAt(0), font.glyph(ch.codePointAt(0)));
  const layout = buildLayout({ page: DEFAULT_PAGE, text: '十好', em: font.em, glyphs });
  const raw = [];
  for (const l of layout.pages[0].lines) {
    for (const it of l.items) {
      for (const s of mapGlyph(it.glyph, it.ox, it.oy, it.scale, false, it)) raw.push(s);
    }
  }
  const program = buildGcode({ pages: [raw], machine: DEFAULT_MACHINE });
  assert.equal(program.stats.strokes, raw.length, '不应合并或拆分字库笔画');
  const starts = program.lines.filter((l) => l.startsWith('G0 X')).slice(0, raw.length)
    .map((l) => { const m = /^G0 X(-?[\d.]+) Y(-?[\d.]+)/.exec(l); return [Number(m[1]), Number(m[2])]; });
  raw.forEach((s, i) => {
    assert.ok(Math.abs(starts[i][0] - s[0].x) < 0.02 && Math.abs(starts[i][1] - s[0].y) < 0.02,
      `第 ${i + 1} 笔起点应按原始笔顺`);
  });
});

test("坐标系：四角与反向", () => {
  const p = { x: 10, y: 20 };
  assert.deepEqual(applyAxesPoint(p, 100, 60, AXES_DEFAULT), { x: 10, y: 20 });
  assert.deepEqual(applyAxesPoint(p, 100, 60, { ...AXES_DEFAULT, pos: "RightUp" }), { x: 90, y: 20 });
  assert.deepEqual(applyAxesPoint(p, 100, 60, { ...AXES_DEFAULT, pos: "LeftDown" }), { x: 10, y: 40 });
  assert.deepEqual(applyAxesPoint(p, 100, 60, { ...AXES_DEFAULT, revX: true }), { x: -10, y: 20 });
  const swapped = applyAxesPoint({ x: 10, y: 20 }, 100, 60, { ...AXES_DEFAULT, revXY: true });
  assert.deepEqual(swapped, { x: 20, y: 10 });
});

import { otsu, binarize, thin, tracePaths, rdp, fitPaths, traceImage } from "../src/core/trace.js";

function synthetic() {
  const w = 240, h = 160;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const put = (x, y) => { if (x >= 0 && y >= 0 && x < w && y < h) { const p = (y * w + x) * 4; data[p] = data[p + 1] = data[p + 2] = 0; } };
  // 两条 3px 粗的黑线：竖 + 横（L 形）
  for (let y = 40; y < 120; y++) for (let t = 0; t < 3; t++) put(50 + t, y);
  for (let x = 50; x < 160; x++) for (let t = 0; t < 3; t++) put(x, 118 + t);
  return { width: w, height: h, data };
}

test("描线：阈值 / 骨架 / 路径 / 简化 / 排版映射", () => {
  const img = synthetic();
  const gray = new Uint8Array(img.width * img.height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = img.data[p];
  const t = otsu(gray);
  assert.ok(t >= 0 && t <= 255);
  const bin = binarize(gray, img.width, img.height, t, false);
  assert.ok(bin.reduce((a, b) => a + b, 0) > 300);

  const sk = thin(bin, img.width, img.height);
  const skCount = sk.reduce((a, b) => a + b, 0);
  assert.ok(skCount < bin.reduce((a, b) => a + b, 0));
  assert.ok(skCount > 100);

  const paths = tracePaths(sk, img.width, img.height);
  assert.ok(paths.length >= 1);
  const pts = paths.reduce((n, p) => n + p.length, 0);
  assert.ok(pts > 50);

  const simplified = rdp(paths[0], 2);
  assert.ok(simplified.length <= paths[0].length);

  const box = { x: 0, y: 0, w: 100, h: 60 };
  const mm = fitPaths(paths, img.width, img.height, box, { scalePct: 100 });
  for (const p of mm) for (const q of p) {
    assert.ok(q.x >= -0.01 && q.x <= 100.01, `x=${q.x}`);
    assert.ok(q.y >= -0.01 && q.y <= 60.01, `y=${q.y}`);
  }
});

test("描线：完整管线与边缘模式", () => {
  const img = synthetic();
  const ink = traceImage(img, { mode: "ink", threshold: 128, eps: 1, smooth: 1 });
  assert.ok(ink.paths.length >= 1);
  const edge = traceImage(img, { mode: "edge", threshold: 60, eps: 1, smooth: 0 });
  assert.ok(edge.paths.length >= 1);
});

import { scanlineFill } from "../src/core/trace.js";

test("扫描线填充：实心区域变蛇形长笔画", () => {
  const w = 120, h = 60;
  const mask = new Uint8Array(w * h);
  for (let y = 10; y < 50; y++) for (let x = 20; x < 100; x++) mask[y * w + x] = 1;
  const hPaths = scanlineFill(mask, w, h, { step: 4, direction: "h" });
  assert.ok(hPaths.length >= 1);
  const pts = hPaths.reduce((n, p) => n + p.length, 0);
  assert.ok(pts >= 20);
  // 蛇形连接：单条路径应跨越多个扫描行
  const longest = hPaths.reduce((a, b) => (b.length > a.length ? b : a));
  assert.ok(longest.length >= 4);
  for (const p of hPaths) for (const q of p) {
    assert.ok(q.x >= 20 && q.x <= 99, `x=${q.x}`);
    assert.ok(q.y >= 10 && q.y <= 49, `y=${q.y}`);
  }
  const vPaths = scanlineFill(mask, w, h, { step: 4, direction: "v" });
  assert.ok(vPaths.length >= 1);

  // 通过 traceImage 走 fill 模式
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 10; y < 50; y++) for (let x = 20; x < 100; x++) {
    const p = (y * w + x) * 4; data[p] = data[p + 1] = data[p + 2] = 0;
  }
  const res = traceImage({ width: w, height: h, data }, { mode: "fill", step: 4 });
  assert.ok(res.paths.length >= 1);
  assert.ok(res.paths.reduce((n, p) => n + p.length, 0) >= 20);
});

fontTest("字迹随机：同种子可复现、不同种子有差异", () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of Array.from("春江潮水")) {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const base = { ...DEFAULT_PAGE };
  const rand = { on: true, seed: 7, fontSize: [0.9, 1.1], space: [0.9, 1.2], rotate: [-2, 2], xScale: [0.95, 1.05], yScale: [0.95, 1.05], y: [-0.2, 0.2], firstPos: 0.3 };
  const a = buildLayout({ page: base, text: "春江潮水", em: font.em, glyphs, random: rand });
  const b = buildLayout({ page: base, text: "春江潮水", em: font.em, glyphs, random: { ...rand } });
  const itemsA = a.pages[0].lines[0].items;
  const itemsB = b.pages[0].lines[0].items;
  assert.equal(itemsA.length, itemsB.length);
  for (let i = 0; i < itemsA.length; i++) {
    assert.ok(Math.abs(itemsA[i].sx - itemsB[i].sx) < 1e-9);
    assert.ok(Math.abs(itemsA[i].rotate - itemsB[i].rotate) < 1e-9);
  }
  const c = buildLayout({ page: base, text: "春江潮水", em: font.em, glyphs, random: { ...rand, seed: 99 } });
  const itemsC = c.pages[0].lines[0].items;
  let diff = 0;
  for (let i = 0; i < itemsA.length; i++) if (Math.abs(itemsA[i].sx - itemsC[i].sx) > 1e-6) diff++;
  assert.ok(diff > 0, "不同种子应产生不同随机值");
  // 关闭随机时保持原样
  const plain = buildLayout({ page: base, text: "春江", em: font.em, glyphs });
  assert.equal(plain.pages[0].lines[0].items[0].sx, 1);
  assert.equal(plain.pages[0].lines[0].items[0].rotate, 0);
});


test('路径排序：nearDst 合并 + 最近邻', () => {
  const a = [{ x: 0, y: 0 }, { x: 1, y: 0 }];
  const b = [{ x: 100, y: 0 }, { x: 101, y: 0 }];
  const c = [{ x: 5, y: 0 }, { x: 6, y: 0 }];
  const ordered = orderStrokes([a, b, c], 0.3);
  assert.equal(ordered.length, 3);
  assert.deepEqual(ordered[1][0], { x: 5, y: 0 });
  assert.deepEqual(ordered[2][0], { x: 100, y: 0 });

  // 端点相接（<=nearDst）应合并成一条
  const d = [{ x: 1.1, y: 0 }, { x: 2, y: 0 }];
  const merged = orderStrokes([a, d], 0.3);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].length, 4);

  // 反向接入：第三段终点离当前位置更近时应反向
  const e = [{ x: 200, y: 0 }, { x: 10, y: 0 }];
  const rev = orderStrokes([a, e], 0.3);
  assert.equal(rev.length, 2);
  const second = rev[1];
  assert.deepEqual(second[0], { x: 10, y: 0 }, '应从较近的端点开始');
});


fontTest('排版：lineGap 被行数覆盖 / Tab / 标点加宽', () => {
  const font = new GFont(fontPath);
  const glyphs = new Map();
  for (const ch of Array.from('春，\t江')) {
    const g = font.glyph(ch.codePointAt(0));
    if (g) glyphs.set(ch.codePointAt(0), g);
  }
  const base = { ...DEFAULT_PAGE, lineGap: 20, lineCount: 10 };
  const lh = lineHeightOf(base);
  assert.ok(Math.abs(lh - (base.height - base.margin.top - base.margin.bottom) / 10) < 1e-6, `lineGap 应被忽略: ${lh}`);

  const wide = buildLayout({ page: { ...base, widthAdd: 2, chars: '，' }, text: '春，江', em: font.em, glyphs });
  const plain = buildLayout({ page: base, text: '春，江', em: font.em, glyphs });
  const wWide = wide.pages[0].lines[0].width;
  const wPlain = plain.pages[0].lines[0].width;
  assert.ok(wWide > wPlain, `标点加宽应生效 ${wWide} vs ${wPlain}`);

  const tab = buildLayout({ page: base, text: '春\t江', em: font.em, glyphs });
  const items = tab.pages[0].lines[0].items;
  assert.ok(items.length >= 2);
  assert.ok(items[1].ox - items[0].ox > 0.1 || items[1].ox > 0, 'Tab 应有间距');
});
