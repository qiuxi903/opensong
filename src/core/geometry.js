// 字形 → 毫米坐标的几何变换（渲染与 G-code 共用同一套点序，保证预览即所写）

/**
 * 把一个字形的笔画点序列映射到页面毫米坐标。
 * gfont 字形坐标：em 为字号基准，y 轴向下为正。
 * opt: { sx, sy } 为 X/Y 方向缩放倍数（默认 1，乘在 scale 上）、{ rotate } 单字旋转角度
 */
export function mapGlyph(glyph, ox, oy, scale, flipY = false, opt = {}) {
  const sx = scale * (opt.sx ?? 1);
  const sy = scale * (opt.sy ?? 1);
  const rot = ((opt.rotate ?? 0) * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const out = [];
  for (const stroke of glyph.strokes) {
    const pts = [];
    for (let i = 0; i < stroke.length; i += 2) {
      let x = ox + (stroke[i] - glyph.minX) * sx;
      let y = oy + (flipY ? -stroke[i + 1] : stroke[i + 1]) * sy;
      if (rot) {
        const dx = x - ox;
        const dy = y - oy;
        x = ox + dx * cos - dy * sin;
        y = oy + dx * sin + dy * cos;
      }
      pts.push({ x, y });
    }
    if (pts.length > 1) out.push(pts);
  }
  return out;
}

/** 整页变换：绕页面中心旋转 + 平移（旋转 / 偏移参数） */
export function pageTransform(points, page, rotateDeg = 0, offsetX = 0, offsetY = 0) {
  if (!rotateDeg && !offsetX && !offsetY) return points;
  const cx = page.width / 2;
  const cy = page.height / 2;
  const a = (rotateDeg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return points.map((p) => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    return { x: cx + dx * cos - dy * sin + offsetX, y: cy + dx * sin + dy * cos + offsetY };
  });
}

export function strokeLength(strokes) {
  let len = 0;
  for (const s of strokes) {
    for (let i = 1; i < s.length; i++) {
      len += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
    }
  }
  return len;
}
