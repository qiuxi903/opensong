import fs from 'node:fs';
import path from 'node:path';
import { GFont } from './gfont.js';

const fontCache = new Map();
const glyphCache = new Map();

function getFont(filePath) {
  const st = fs.statSync(filePath);
  const cached = fontCache.get(filePath);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached.font;
  const font = new GFont(filePath);
  font.mtimeMs = st.mtimeMs;
  fontCache.set(filePath, { font, mtimeMs: st.mtimeMs });
  glyphCache.delete(filePath);
  return font;
}

export function listFonts(dir) {
  if (!dir || !fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.gfont'));
  const out = [];
  for (const f of files) {
    const p = path.join(dir, f);
    try {
      const font = getFont(p);
      out.push({
        file: f,
        path: p,
        version: font.version,
        id: font.id,
        name: font.name || f.replace(/\.gfont$/i, ''),
        author: font.author || '',
        desc: font.desc || '',
        em: font.em,
        glyphCount: font.glyphCount,
        size: font.size,
      });
    } catch (e) {
      out.push({ file: f, path: p, name: f, author: '', em: 0, glyphCount: 0, error: String(e.message || e) });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

export function getGlyphs(filePath, codes) {
  const font = getFont(filePath);
  let cache = glyphCache.get(filePath);
  if (!cache) { cache = new Map(); glyphCache.set(filePath, cache); }
  const result = {};
  for (const code of codes) {
    const key = `${code}`;
    if (cache.has(key)) { result[key] = cache.get(key); continue; }
    let g = null;
    try { g = font.glyph(code); } catch { g = null; }
    const packed = g && g.strokes.length ? {
      code: g.code,
      strokes: g.strokes,
      minX: g.minX, minY: g.minY, maxX: g.maxX, maxY: g.maxY,
      advance: g.advance,
      pointCount: g.pointCount,
    } : null;
    cache.set(key, packed);
    result[key] = packed;
  }
  return {
    meta: {
      file: font.file, name: font.name, author: font.author, em: font.em,
      glyphCount: font.glyphCount, version: font.version,
    },
    glyphs: result,
  };
}
