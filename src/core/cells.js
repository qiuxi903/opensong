// 格子 / 表格排版：把内容放进固定单元格（作文本、教案本、Excel 套打）
// 输出结构与文本排版一致（pages → items → ox/oy/scale），便于预览与 G-code 复用

export function buildCellsLayout({ page, cells, em, glyphs }) {
  const boxW = page.width - page.margin.left - page.margin.right;
  const boxH = page.height - page.margin.top - page.margin.bottom;
  const isTable = cells.mode === 'table';
  const tableRows = isTable ? (cells.table || []) : [];
  const cols = Math.max(1, isTable ? Math.max(1, ...tableRows.map((r) => r.length)) : cells.cols);
  const rows = Math.max(1, isTable ? (cells.rows || 20) : cells.rows);
  const gapX = cells.gapX || 0;
  const gapY = cells.gapY || 0;
  const cellW = Math.max(0.5, (boxW - (cols - 1) * gapX) / cols);
  const cellH = Math.max(0.5, (boxH - (rows - 1) * gapY) / rows);
  const perPage = cols * rows;
  const scalePct = cells.fontScale ?? 80;
  const missing = new Set();

  // 表格模式按行列填充；格子模式逐字填充
  const entries = isTable
    ? tableRows.flatMap((row, r) => row.map((text, c) => ({ text, r, c })))
    : Array.from(cells.text || '').filter((ch) => ch !== '\n' && ch !== '\r' && ch !== ' ').map((ch, i) => ({ text: ch, i }));

  const pages = [];
  const columnCount = cols;
  const rowCount = isTable ? tableRows.length : rows;

  const cellBox = (r, c) => ({
    x: page.margin.left + c * (cellW + gapX),
    y: page.margin.top + r * (cellH + gapY),
    w: cellW,
    h: cellH,
  });

  const pushItem = (pg, item) => { pg.items.push(item); };

  const addGlyph = (pg, code, x, y, scale, box) => {
    const g = glyphs.get(code);
    if (!g) { missing.add(String.fromCodePoint(code)); return; }
    const fitW = g.advance > 0 ? (box.w * 0.94) / (g.advance * scale) : 1;
    const s = Math.min(scale, scale * fitW);
    pushItem(pg, { code, glyph: g, ox: x - g.minX * s, oy: y, scale: s });
  };

  if (cells.mode === 'table') {
    const pageRows = Math.max(1, Math.floor((rows)));
    let page = { index: 0, items: [], cells: [] };
    pages.push(page);
    for (const item of entries) {
      if (item.r >= pageRows * (pages.length)) {
        page = { index: pages.length, items: [], cells: [] };
        pages.push(page);
      }
      const localRow = item.r % pageRows;
      const box = cellBox(localRow, item.c);
      page.cells.push({ ...box, col: item.c, row: localRow });
      const gScale = (cellH * (scalePct / 100)) / Math.max(1, em);
      const pad = Math.min(1.2, cellW * 0.06, cellH * 0.12);
      const lines = String(item.text ?? '').split(/\r?\n/);
      const lineH = cellH * (scalePct / 100) * 1.25;
      lines.forEach((ln, li) => {
        let penX = box.x + pad;
        const baseline = box.y + pad + (li + 0.8) * lineH;
        for (const ch of Array.from(ln)) {
          const code = ch.codePointAt(0);
          const g = glyphs.get(code);
          if (!g) { missing.add(ch); continue; }
          const adv = g.advance * gScale + (cells.space || 0);
          if (penX + adv > box.x + box.w - pad) break;
          addGlyph(page, code, penX, baseline, gScale, box);
          penX += adv;
        }
      });
    }
  } else {
    let page = { index: 0, items: [], cells: [] };
    pages.push(page);
    const chars = Array.from(cells.text || '').filter((ch) => ch !== '\n' && ch !== '\r' && ch !== ' ' && ch !== '\t');
    chars.forEach((ch, idx) => {
      const pageIdx = Math.floor(idx / perPage);
      if (pageIdx !== pages.length - 1) {
        page = { index: pageIdx, items: [], cells: [] };
        pages.push(page);
      }
      const local = idx % perPage;
      const r = Math.floor(local / cols);
      const c = local % cols;
      const box = cellBox(r, c);
      page.cells.push({ ...box, col: c, row: r });
      const code = ch.codePointAt(0);
      const g = glyphs.get(code);
      if (!g) { missing.add(ch); return; }
      const baseScale = (cellH * (scalePct / 100)) / Math.max(1, em);
      const w = g.advance * baseScale;
      const h = (g.maxY - g.minY) * baseScale;
      const x = box.x + (box.w - w) / 2;
      const oy = box.y + (box.h - h) / 2 - g.minY * baseScale;
      pushItem(page, { code, glyph: g, ox: x - g.minX * baseScale, oy, scale: baseScale });
    });
  }

  const strokeCount = pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.glyph.strokes.length, 0), 0);
  const pointCount = pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.glyph.pointCount, 0), 0);

  return {
    pages,
    cellW, cellH,
    grid: { cols, rows, columns: columnCount, rows: rowCount },
    stats: {
      pages: pages.length,
      lines: rowCount,
      chars: entries.filter((e) => e.text && e.text.length).length,
      strokes: strokeCount,
      points: pointCount,
      missing: [...missing],
    },
  };
}

/** TSV / CSV 文本 → 二维表 */
export function parseTable(text) {
  const sep = text.includes('\t') ? '\t' : ',';
  return String(text || '').split(/\r?\n/).filter((r) => r.length)
    .map((row) => row.split(sep).map((c) => c.trim()));
}
