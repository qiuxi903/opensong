// 格子 / 表格排版：把内容放进固定单元格（方格作文本、教案本、Excel 套打）
// 输出结构与文本排版一致（pages → items → ox/oy/scale），便于预览与 G-code 复用

export function buildCellsLayout({ page, cells, em, glyphs }) {
  const boxW = page.width - page.margin.left - page.margin.right;
  const boxH = page.height - page.margin.top - page.margin.bottom;
  const isTable = cells.mode === 'table';
  const tableRows = isTable ? (cells.table || []) : [];
  const cols = Math.max(1, isTable ? Math.max(1, ...tableRows.map((r) => r.length)) : Math.round(cells.cols) || 1);
  const rows = Math.max(1, isTable ? (cells.rows || 20) : Math.round(cells.rows) || 1);
  const gapX = Math.max(0, Number(cells.gapX) || 0);
  const gapY = Math.max(0, Number(cells.gapY) || 0);
  const scalePct = cells.fontScale ?? 80;
  const missing = new Set();

  // 方格作文本使用等宽等高正方格（水平居中、顶部对齐）；表格按可用区域拉伸
  let cellW;
  let cellH;
  let gridX;
  let gridGapY = gapY;
  if (isTable) {
    cellW = Math.max(0.5, (boxW - (cols - 1) * gapX) / cols);
    cellH = Math.max(0.5, (boxH - (rows - 1) * gapY) / rows);
    gridX = page.margin.left;
  } else {
    const ratio = cells.rowGapRatio != null ? Math.max(0, Number(cells.rowGapRatio) || 0) : null;
    let side;
    if (ratio != null) {
      // 行间距按格高比例（作文本约 50%）：随纸张大小等比缩放，任何页面都能完整放下
      const wFit = (boxW - (cols - 1) * gapX) / cols;
      const hFit = boxH / (rows + (rows - 1) * ratio);
      side = Math.max(0.5, Math.min(wFit, hFit));
      gridGapY = side * ratio;
    } else {
      const maxGap = rows > 1 ? Math.max(0, (boxH - rows * 0.5) / (rows - 1)) : 0;
      gridGapY = Math.min(gapY, maxGap);
      const wFit = (boxW - (cols - 1) * gapX) / cols;
      const hFit = (boxH - (rows - 1) * gridGapY) / rows;
      side = Math.max(0.5, Math.min(wFit, hFit));
    }
    cellW = side;
    cellH = side;
    const gridW = cols * cellW + (cols - 1) * gapX;
    gridX = page.margin.left + Math.max(0, (boxW - gridW) / 2);
  }
  const gridY = page.margin.top;

  const cellBox = (r, c) => ({
    x: gridX + c * (cellW + gapX),
    y: gridY + r * (cellH + gridGapY),
    w: cellW,
    h: cellH,
  });

  const pages = [];
  const newPage = () => {
    const pg = { index: pages.length, items: [], cells: [] };
    pages.push(pg);
    return pg;
  };

  // mapGlyph 会以 minX 为左边界归一化，因此 ox 直接传目标左边缘
  const pushCellGlyph = (pg, code, g, box, scale) => {
    const gw = (g.maxX - g.minX) * scale;
    const gh = (g.maxY - g.minY) * scale;
    const ox = box.x + (box.w - gw) / 2;
    const oy = box.y + (box.h - gh) / 2 - g.minY * scale;
    pg.items.push({ code, glyph: g, ox, oy, scale });
  };

  // 表格模式：单元格内按行排字
  const addTableGlyph = (pg, code, x, y, scale, box) => {
    const g = glyphs.get(code);
    if (!g) { missing.add(String.fromCodePoint(code)); return; }
    const fitW = g.advance > 0 ? (box.w * 0.94) / (g.advance * scale) : 1;
    const s = Math.min(scale, scale * fitW);
    pg.items.push({ code, glyph: g, ox: x, oy: y, scale: s });
  };

  let charCount = 0;

  if (isTable) {
    const entries = tableRows.flatMap((row, r) => row.map((text, c) => ({ text, r, c })));
    charCount = entries.filter((e) => e.text && e.text.length).length;
    const pageRows = Math.max(1, rows);
    let page = newPage();
    for (const item of entries) {
      if (item.r >= pageRows * pages.length) page = newPage();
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
          addTableGlyph(page, code, penX, baseline, gScale, box);
          penX += adv;
        }
      });
    }
  } else {
    // 方格作文本：一字一格（含标点），换行分段，首行缩进，空格占一格，满行自动换行、满页自动分页
    const rawText = String(cells.text ?? '').replace(/\r\n?/g, '\n');
    const paragraphs = rawText.split('\n');
    if (paragraphs.length > 1 && paragraphs[paragraphs.length - 1] === '') paragraphs.pop();
    const indent = Math.max(0, Math.min(cols - 1, Math.round(cells.indent ?? 0)));
    const baseScale = (cellH * (scalePct / 100)) / Math.max(1, em);
    const perPage = cols * rows;
    let pos = 0;

    const ensurePage = (pageIdx) => {
      while (pages.length <= pageIdx) newPage();
      return pages[pageIdx];
    };
    const nextRowStart = () => {
      const rem = pos % cols;
      if (rem !== 0) pos += cols - rem;
    };
    const placeChar = (ch) => {
      const pageIdx = Math.floor(pos / perPage);
      const local = pos % perPage;
      const r = Math.floor(local / cols);
      const c = local % cols;
      const pg = ensurePage(pageIdx);
      const box = cellBox(r, c);
      const code = ch.codePointAt(0);
      const g = glyphs.get(code);
      if (!g) missing.add(ch);
      else pushCellGlyph(pg, code, g, box, baseScale);
      charCount++;
      pos++;
    };

    const writeChars = (chars) => {
      for (const ch of chars) {
        if (ch === ' ' || ch === '\u3000' || ch === '\u00a0') pos += 1;
        else if (ch === '\t') pos += 2;
        else placeChar(ch);
      }
    };
    let titlePending = cells.titleCenter === true;

    for (const para of paragraphs) {
      const chars = Array.from(para);
      if (!chars.length) {
        // 空行占一整行
        nextRowStart();
        pos += cols;
        continue;
      }
      if (titlePending) {
        // 首行标题居中（不缩进），之后段落恢复首行缩进
        titlePending = false;
        const lead = Math.max(0, Math.floor((cols - chars.length) / 2));
        pos += lead;
        writeChars(chars);
        nextRowStart();
        continue;
      }
      pos += indent;
      writeChars(chars);
      nextRowStart();
    }
    if (!pages.length) newPage();

    // 预览用完整方格（不参与笔画/G-code，仅作参考线）
    for (const pg of pages) {
      pg.cells = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) pg.cells.push({ ...cellBox(r, c), col: c, row: r });
      }
    }
  }

  const strokeCount = pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.glyph.strokes.length, 0), 0);
  const pointCount = pages.reduce((n, p) => n + p.items.reduce((m, it) => m + it.glyph.pointCount, 0), 0);
  const columnCount = cols;
  const rowCount = isTable ? rows : rows;

  return {
    pages,
    cellW, cellH,
    grid: { cols, rows, columns: columnCount, rows: rowCount },
    stats: {
      pages: pages.length,
      lines: isTable ? rowCount : pages.length * rows,
      chars: charCount,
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
