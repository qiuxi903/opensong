// SVG 解析：path/rect/circle/ellipse/line/polyline/polygon → 折线（用户单位），再等比映射到纸张
// 只支持常见图形与基础变换（translate/scale），足以覆盖 Logo、矢量字、图标类素材

function nums(s) {
  return (s.match(/[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/g) || []).map(Number);
}

export function parsePathData(d) {
  const cmds = [];
  const re = /([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g;
  let m;
  while ((m = re.exec(d))) {
    cmds.push({ type: m[1], args: nums(m[2]) });
  }
  return cmds;
}

/** 把 path 命令展平成折线（曲线按固定步数采样） */
export function flattenCommands(cmds, samples = 14) {
  const paths = [];
  let cur = [0, 0];
  let start = [0, 0];
  let prevCtrl = null;
  let current = null;
  let lastCmd = '';
  const push = (p) => {
    if (!current) { current = []; paths.push(current); }
    current.push(p);
  };

  for (const { type, args } of cmds) {
    const rel = type === type.toLowerCase();
    const T = type.toUpperCase();
    let i = 0;
    if (T === 'Z') {
      if (current && start) current.push([...start]);
      cur = [...start];
      current = null;
      prevCtrl = null;
      lastCmd = T;
      continue;
    }
    if (T === 'M') {
      const x = args[i++] + (rel ? cur[0] : 0);
      const y = args[i++] + (rel ? cur[1] : 0);
      cur = [x, y];
      start = [x, y];
      current = [[x, y]];
      paths.push(current);
      prevCtrl = null;
      lastCmd = 'M';
    }
    const rest = args.length - i;
    let k = i;
    while (k < args.length) {
      if (T === 'L') {
        const x = args[k++] + (rel ? cur[0] : 0);
        const y = args[k++] + (rel ? cur[1] : 0);
        cur = [x, y]; push([x, y]); prevCtrl = null;
      } else if (T === 'H') {
        const x = args[k++] + (rel ? cur[0] : 0);
        cur = [x, cur[1]]; push([cur[0], cur[1]]); prevCtrl = null;
      } else if (T === 'V') {
        const y = args[k++] + (rel ? cur[1] : 0);
        cur = [cur[0], y]; push([cur[0], cur[1]]); prevCtrl = null;
      } else if (T === 'C' || T === 'S') {
        let x1, y1, x2, y2, x, y;
        if (T === 'C') {
          x1 = args[k++] + (rel ? cur[0] : 0); y1 = args[k++] + (rel ? cur[1] : 0);
          x2 = args[k++] + (rel ? cur[0] : 0); y2 = args[k++] + (rel ? cur[1] : 0);
          x = args[k++] + (rel ? cur[0] : 0); y = args[k++] + (rel ? cur[1] : 0);
        } else {
          const px = prevCtrl ? cur[0] * 2 - prevCtrl[0] : cur[0];
          const py = prevCtrl ? cur[1] * 2 - prevCtrl[1] : cur[1];
          x1 = px; y1 = py;
          x2 = args[k++] + (rel ? cur[0] : 0); y2 = args[k++] + (rel ? cur[1] : 0);
          x = args[k++] + (rel ? cur[0] : 0); y = args[k++] + (rel ? cur[1] : 0);
        }
        const p0 = [...cur];
        for (let s = 1; s <= samples; s++) {
          const t = s / samples;
          const mt = 1 - t;
          push([
            mt ** 3 * p0[0] + 3 * mt * mt * t * x1 + 3 * mt * t * t * x2 + t ** 3 * x,
            mt ** 3 * p0[1] + 3 * mt * mt * t * y1 + 3 * mt * t * t * y2 + t ** 3 * y,
          ]);
        }
        cur = [x, y]; prevCtrl = [x2, y2];
      } else if (T === 'Q' || T === 'T') {
        let x1, y1, x, y;
        if (T === 'Q') {
          x1 = args[k++] + (rel ? cur[0] : 0); y1 = args[k++] + (rel ? cur[1] : 0);
          x = args[k++] + (rel ? cur[0] : 0); y = args[k++] + (rel ? cur[1] : 0);
        } else {
          x1 = prevCtrl ? cur[0] * 2 - prevCtrl[0] : cur[0];
          y1 = prevCtrl ? cur[1] * 2 - prevCtrl[1] : cur[1];
          x = args[k++] + (rel ? cur[0] : 0); y = args[k++] + (rel ? cur[1] : 0);
        }
        const p0 = [...cur];
        for (let s = 1; s <= samples; s++) {
          const t = s / samples;
          const mt = 1 - t;
          push([
            mt * mt * p0[0] + 2 * mt * t * x1 + t * t * x,
            mt * mt * p0[1] + 2 * mt * t * y1 + t * t * y,
          ]);
        }
        cur = [x, y]; prevCtrl = [x1, y1];
      } else if (T === 'A') {
        // 端点弧：用折线近似（rx,ry,rot,largeArc,sweep,x,y）
        const rx = args[k++], ry = args[k++], rot = args[k++];
        const large = args[k++], sweep = args[k++];
        const x = args[k++] + (rel ? cur[0] : 0);
        const y = args[k++] + (rel ? cur[1] : 0);
        const arc = arcPoints(cur, x, y, rx, ry, rot, large, sweep, samples);
        for (const p of arc) push(p);
        cur = [x, y]; prevCtrl = null;
      } else {
        break;
      }
      if (k >= args.length) break;
      if (T === 'M') { /* 之后的坐标按 L 处理 */ }
    }
    void rest;
  }
  return paths.filter((p) => p.length > 1);
}

function arcPoints(p0, x, y, rx, ry, rot, large, sweep, samples) {
  // 端点 → 圆心参数化（SVG 规范 F.6.5）
  const rad = (rot * Math.PI) / 180;
  const cos = Math.cos(rad), sin = Math.sin(rad);
  const dx2 = (p0[0] - x) / 2, dy2 = (p0[1] - y) / 2;
  const x1p = cos * dx2 + sin * dy2;
  const y1p = -sin * dx2 + cos * dy2;
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry) return [[x, y]];
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const s = Math.sqrt(lambda); rx *= s; ry *= s; }
  const sign = large === sweep ? -1 : 1;
  const num = Math.max(0, (rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p));
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const cx1 = sign * Math.sqrt(num / (den || 1)) * (rx * y1p / ry);
  const cy1 = sign * Math.sqrt(num / (den || 1)) * -(ry * x1p / rx);
  const cx = cos * cx1 - sin * cy1 + (p0[0] + x) / 2;
  const cy = sin * cx1 + cos * cy1 + (p0[1] + y) / 2;
  const theta = Math.atan2((y1p - cy1) / ry, (x1p - cx1) / rx);
  const dTheta = Math.atan2((-y1p - cy1) / ry, (-x1p - cx1) / rx) - theta;
  const delta = sweep ? Math.abs(dTheta) : -Math.abs(dTheta);
  const n = Math.max(6, samples);
  const out = [];
  for (let i = 1; i <= n; i++) {
    const a = theta + (delta * i) / n;
    out.push([
      cx + rx * Math.cos(a) * cos - ry * Math.sin(a) * sin,
      cy + rx * Math.cos(a) * sin + ry * Math.sin(a) * cos,
    ]);
  }
  return out;
}


/** 解析 transform 属性为 2D 仿射矩阵 [a,b,c,d,e,f] */
export function parseTransform(str) {
  let m = [1, 0, 0, 1, 0, 0];
  if (!str) return m;
  const mul = (mat) => {
    const [a, b, c, d, e, f] = mat;
    const [A, B, C, D, E, F] = m;
    m = [
      A * a + C * b, B * a + D * b,
      A * c + C * d, B * c + D * d,
      A * e + C * f + E, B * e + D * f + F,
    ];
  };
  const re = /(matrix|translate|scale|rotate|skewX|skewY)\(([^)]*)\)/g;
  let t;
  while ((t = re.exec(str))) {
    const v = t[2].split(/[\s,]+/).map(Number);
    switch (t[1]) {
      case 'translate': mul([1, 0, 0, 1, v[0] || 0, v[1] || 0]); break;
      case 'scale': mul([v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]); break;
      case 'matrix': mul(v.slice(0, 6)); break;
      case 'rotate': {
        const ang = (v[0] || 0) * Math.PI / 180;
        const cx = v[1] || 0, cy = v[2] || 0;
        mul([1, 0, 0, 1, cx, cy]);
        mul([Math.cos(ang), Math.sin(ang), -Math.sin(ang), Math.cos(ang), 0, 0]);
        mul([1, 0, 0, 1, -cx, -cy]);
        break;
      }
      case 'skewX': mul([1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0]); break;
      case 'skewY': mul([1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0]); break;
      default: break;
    }
  }
  return m;
}

export function composeMatrix(outer, inner) {
  const [a, b, c, d, e, f] = inner;
  const [A, B, C, D, E, F] = outer;
  return [
    A * a + C * b, B * a + D * b,
    A * c + C * d, B * c + D * d,
    A * e + C * f + E, B * e + D * f + F,
  ];
}

export function applyMatrixToPoints(points, m) {
  if (!m) return points;
  return points.map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
}

/** 单个图元 → 折线（用户单位） */
export function shapeToPaths(shape) {
  const a = shape.attrs || {};
  const n = (v, d = 0) => (v === undefined || v === null || v === '' ? d : Number(v));
  switch (shape.tag) {
    case 'path': return flattenCommands(parsePathData(a.d || ''));
    case 'rect': {
      const x = n(a.x), y = n(a.y), w = n(a.width), h = n(a.height);
      return [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
    }
    case 'line': return [[[n(a.x1), n(a.y1)], [n(a.x2), n(a.y2)]]];
    case 'circle': {
      const cx = n(a.cx), cy = n(a.cy), r = n(a.r);
      return [circlePath(cx, cy, r, r)];
    }
    case 'ellipse': {
      const cx = n(a.cx), cy = n(a.cy), rx = n(a.rx), ry = n(a.ry);
      return [circlePath(cx, cy, rx, ry)];
    }
    case 'polyline':
    case 'polygon': {
      const pts = nums(a.points || '').reduce((acc, v, i, arr) => {
        if (i % 2 === 0) acc.push([v, arr[i + 1]]);
        return acc;
      }, []);
      if (shape.tag === 'polygon' && pts.length) pts.push([...pts[0]]);
      return [pts];
    }
    default: return [];
  }
}

function circlePath(cx, cy, rx, ry, seg = 48) {
  const pts = [];
  for (let i = 0; i <= seg; i++) {
    const t = (i / seg) * Math.PI * 2;
    pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return pts;
}

/** 所有图元 → 合并折线 + 包围盒 */
export function shapesToPaths(shapes) {
  const paths = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const sh of shapes) {
    for (const raw of shapeToPaths(sh)) {
      const p = sh.matrix ? applyMatrixToPoints(raw, sh.matrix) : raw;
      if (p.length < 2) continue;
      paths.push(p);
      for (const [x, y] of p) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (!paths.length) return { paths: [], width: 0, height: 0 };
  return { paths, width: maxX - minX, height: maxY - minY, minX, minY };
}

/** 平移到原点，便于 fitPaths 处理 */
export function normalize(shapesResult) {
  const { paths, minX, minY } = shapesResult;
  return {
    width: shapesResult.width,
    height: shapesResult.height,
    paths: paths.map((p) => p.map(([x, y]) => [x - minX, y - minY])),
  };
}
