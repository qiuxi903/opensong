// 排版引擎：文本 → 行 → 页（单位统一为毫米）
// 行高 = (纸高 − 上下边距 − 行距总和) / 行数；字形缩放 = 行高 × 字号百分比 ÷ 100 ÷ 字体 em

export const DEFAULT_PAGE = {
  id: 'default',
  name: '默认',
  width: 155,
  height: 230,
  margin: { top: 4, right: 0, bottom: 0, left: 0 },
  lineCount: 23,
  lineGap: 0,
  fontSize: 95,        // 行高的百分比
  baseLine: 75,        // 基线在行内的百分比位置
  space: 1.0,          // 字间距 mm
  align: 'center',     // left | center | right
  rotate: 0,
  offsetX: 0,
  offsetY: 0,
};

export function lineHeightOf(page) {
  const usable = page.height - page.margin.top - page.margin.bottom;
  // 行数>0 时行高 = 可用高/行数，lineGap/lineGapOffset 忽略
  if (page.lineCount > 0) return Math.max(0.1, usable / page.lineCount);
  const gap = (page.lineGap || 0) + (page.lineGapOffset || 0);
  return Math.max(0.1, gap > 0 ? gap : usable / 1);
}

export function pageBox(page) {
  return {
    width: page.width,
    height: page.height,
    left: page.margin.left,
    top: page.margin.top,
    usableWidth: page.width - page.margin.left - page.margin.right,
    usableHeight: page.height - page.margin.top - page.margin.bottom,
  };
}

/**
 * @param {object} cfg
 * @param {object} cfg.page  页面与版式参数（DEFAULT_PAGE 的字段）
 * @param {string} cfg.text  内容
 * @param {number} cfg.em    字体 em
 * @param {Map<number, object>} cfg.glyphs 字符码 → 字形
 */
export function buildLayout({ page, text, em, glyphs, random, resolve }) {
  const lineHeight = lineHeightOf(page);
  const box = pageBox(page);
  const scale = (lineHeight * (page.fontSize / 100)) / Math.max(1, em);
  const spaceAdvance = page.space + (page.widthAdd || 0);
  // 空格宽度 = 行高 × 字号% × 0.3 + spaceWidthAdd
  const spaceChar = lineHeight * (page.fontSize / 100) * 0.3 + (page.spaceWidthAdd || 0);
  const tabChar = lineHeight * (page.fontSize / 100) * 0.3 + (page.tabWidthAdd || 0);
  const specialChars = page.chars || ',，.;；:：!！?？、。';
  const extraWidth = page.widthAdd || 0;
  const PUNCT = '，。；：、？！…（）《》【】“”‘’.,;:!?)>]}';
  let prevChar = '';
  const glyphOf = (code) => glyphs.get(code) || null;
  const rndPick = mulberry32((random?.seed || 1) + 7919);

  // 仿手写随机，同种子可复现
  const rnd = random && random.on ? mulberry32(random.seed || 1) : null;
  const pick = (pair, def = 1) => {
    if (!rnd || !pair) return def;
    const [a, b] = pair;
    return a + (b - a) * rnd();
  };
  let firstChance = true;

  const pages = [];
  const missing = new Set();
  let current = null;
  let lineIndex = 0;
  let penX = 0;
  let charCount = 0;

  const flushLine = () => {
    if (!current || !current.lines.length) return;
    const l = current.lines[current.lines.length - 1];
    if (l.finalized) return;
    const shift = page.align === 'center' ? (box.usableWidth - l.width) / 2
      : page.align === 'right' ? box.usableWidth - l.width : 0;
    l.shift = Math.max(0, shift);
    l.baseline = box.top + (lineIndex - 1) * (lineHeight + (page.lineGap || 0))
      + lineHeight * (page.baseLine / 100);
    for (const it of l.items) it.ox += box.left + l.shift;
    l.finalized = true;
  };

  const newPage = () => {
    current = { index: pages.length, lines: [] };
    pages.push(current);
    lineIndex = 0;
  };

  const newLine = () => {
    if (lineIndex >= page.lineCount) newPage();
    current.lines.push({ baseline: 0, shift: 0, width: 0, items: [] });
    lineIndex++;
    penX = 0;
  };

  const line = () => current.lines[current.lines.length - 1];

  newPage();
  newLine();

  for (const paragraph of String(text ?? '').split(/\r?\n/)) {
    // 段内换行：flush 当前行再开新行
    if (charCount > 0 || current.lines.length > 1) { flushLine(); newLine(); }
    for (const ch of Array.from(paragraph)) {
      const code = ch.codePointAt(0);
      if (ch === '\t') {
        penX += tabChar;
        line().width = penX;
        prevChar = ch;
        continue;
      }
      if (ch === ' ' || ch === '\u3000') {
        const l0 = line();
        if (penX + spaceChar > box.usableWidth && l0.items.length) { flushLine(); newLine(); }
        penX += spaceChar;
        line().width = penX;
        prevChar = ch;
        continue;
      }
      let g = glyphOf(code);
      if (resolve) g = resolve(code, rndPick);
      const glyph = g && g.glyph ? g.glyph : g;
      const gEm = g && g.em ? g.em : em;
      if (!glyph) { missing.add(ch); prevChar = ch; continue; }
      const charScale = (lineHeight * (page.fontSize / 100)) / Math.max(1, gEm);
      const fs = pick(random?.fontSize, 1);
      const sp = pick(random?.space, 1);
      const rot = pick(random?.rotate, 0);
      const sxr = fs * pick(random?.xScale, 1);
      const syr = fs * pick(random?.yScale, 1);
      let dy = pick(random?.y, 0);
      if (firstChance) {
        firstChance = false;
        if (rnd && random.firstPos) dy += (rnd() * 2 - 1) * random.firstPos;
      }
      const special = specialChars.includes(ch) ? extraWidth : 0;
      const adv = glyph.advance * charScale * sxr + spaceAdvance * sp + special;
      const l = line();
      // 标点不落在行首（宁可略微出界，也不换行）
      const isPunct = PUNCT.includes(ch);
      const prevPunct = PUNCT.includes(prevChar);
      if (!isPunct && !prevPunct && penX + adv > box.usableWidth && l.items.length) { flushLine(); newLine(); }
      const target = line();
      target.items.push({ code, glyph, ox: penX - glyph.minX * charScale * sxr, oy: 0, dy, scale: charScale, sx: sxr, sy: syr, rotate: rot });
      penX += adv;
      target.width = penX - spaceAdvance * sp;
      prevChar = ch;
      charCount++;
    }
  }
  flushLine();

  let strokeCount = 0;
  let pointCount = 0;
  for (const pg of pages) {
    for (const l of pg.lines) {
      for (const it of l.items) {
        it.oy = l.baseline + (it.dy || 0);
        strokeCount += it.glyph.strokes.length;
        pointCount += it.glyph.pointCount;
      }
    }
  }

  return {
    pages, scale, lineHeight, box,
    stats: {
      pages: pages.length,
      lines: pages.reduce((n, p) => n + p.lines.length, 0),
      chars: charCount,
      strokes: strokeCount,
      points: pointCount,
      missing: [...missing],
    },
  };
}

/** 展开一页为毫米折线集合（预览与 G-code 共用） */
export function mapPageStrokes(pageLayout, mapGlyphFn) {
  const strokes = [];
  for (const l of pageLayout.lines) {
    for (const it of l.items) {
      for (const s of mapGlyphFn(it.glyph, it.ox, it.oy, it.scale, false, it)) strokes.push(s);
    }
  }
  return strokes;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a += 0x6d2b79f5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
