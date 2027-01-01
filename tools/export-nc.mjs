// CLI：字体 → 排版 → G-code，用于无需界面地验证内核（M1 回归）
// 用法：node tools/export-nc.mjs --font "字体路径" --text "内容" --out out.nc

import fs from 'node:fs';
import path from 'node:path';
import { GFont } from '../src/main/gfont.js';
import { DEFAULT_PAGE, buildLayout } from '../src/core/layout.js';
import { mapGlyph } from '../src/core/geometry.js';
import { buildGcode, DEFAULT_MACHINE } from '../src/core/gcode.js';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}

const root = path.resolve(import.meta.dirname, '..');
const fontPath = arg('font', path.join(root, 'tests/fixtures/sample.gfont'));
const text = arg('text', '春江潮水连海平\n海上明月共潮生');
const out = arg('out', path.join(root, 'out', 'sample.nc'));

const font = new GFont(fontPath);
const glyphs = new Map();
const codes = [...new Set(Array.from(text).map((c) => c.codePointAt(0)))];
for (const code of codes) {
  const g = font.glyph(code);
  if (g) glyphs.set(code, g);
}

const layout = buildLayout({ page: DEFAULT_PAGE, text, em: font.em, glyphs });
const pages = layout.pages.map((p) => {
  const out = [];
  for (const line of p.lines) {
    for (const it of line.items) out.push(...mapGlyph(it.glyph, it.ox, it.oy, it.scale));
  }
  return out;
});
const program = buildGcode({ pages, machine: DEFAULT_MACHINE });

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, program.text, 'utf8');

console.log(JSON.stringify({
  font: { name: font.name, author: font.author, em: font.em, glyphCount: font.glyphCount },
  layout: layout.stats,
  gcode: program.stats,
  out,
}, null, 2));
console.log('\n--- head ---');
console.log(program.lines.slice(0, 14).join('\n'));
