// 图片 → 线条：灰度 / 阈值 / 边缘 / 骨架细化 / 游走提取 / RDP 简化 / 平滑 / 映射到纸张
// 纯 JS，无原生依赖；输入 ImageData 形态 {width,height,data(RGBA)}

export function toGray(image) {
  const { width: w, height: h, data } = image;
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) | 0;
  }
  return gray;
}

export function otsu(gray) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; best = t; }
  }
  return best;
}

/** 二值化：ink = 1 表示要写的像素 */
export function binarize(gray, w, h, threshold, invert = false) {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    const on = invert ? gray[i] > threshold : gray[i] <= threshold;
    out[i] = on ? 1 : 0;
  }
  return out;
}

/** 3×3 均值模糊（边缘模式前降噪） */
export function boxBlur(gray, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        sum += gray[ny * w + nx]; n++;
      }
      out[y * w + x] = sum / n;
    }
  }
  return out;
}

/** Sobel 边缘幅度（用于照片转线稿），返回 0..255 */
export function sobel(gray, w, h) {
  const out = new Uint8Array(w * h);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : gray[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = -at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)
        + at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1);
      const gy = -at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)
        + at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1);
      out[y * w + x] = Math.min(255, Math.abs(gx) + Math.abs(gy));
    }
  }
  return out;
}

/** 剪掉骨架上的短毛刺（迭代删除端点像素） */
export function pruneSpurs(bin, w, h, iterations = 6) {
  const img = Uint8Array.from(bin);
  const deg = (x, y) => {
    let d = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      if (!dx && !dy) continue;
      const nx = x + dx, ny = y + dy;
      if (nx > 0 && ny > 0 && nx < w - 1 && ny < h - 1 && img[ny * w + nx]) d++;
    }
    return d;
  };
  for (let k = 0; k < iterations; k++) {
    const remove = [];
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        if (img[y * w + x] && deg(x, y) === 1) remove.push(y * w + x);
      }
    }
    if (!remove.length) break;
    for (const i of remove) img[i] = 0;
  }
  return img;
}

/** 把端点相距很近、且方向连续的折线接起来，减少抬笔次数 */
export function joinPaths(paths, maxGap = 1.5, minAlign = 0.2) {
  const list = paths.map((p) => p.slice());
  // 碎线太多（噪点图）时不合并：O(n²) 会卡死
  if (list.length > 1000) return list;
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const outward = (p, atEnd) => {
    if (p.length < 2) return [0, 0];
    const a = atEnd ? p[p.length - 1] : p[0];
    const b = atEnd ? p[p.length - 2] : p[1];
    const dx = a[0] - b[0], dy = a[1] - b[1];
    const n = Math.hypot(dx, dy) || 1;
    return [dx / n, dy / n];
  };
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const A = list[i], B = list[j];
        const pairs = [
          [A[A.length - 1], B[0], outward(A, true), outward(B, false), false, false],
          [A[A.length - 1], B[B.length - 1], outward(A, true), outward(B, true), false, true],
          [A[0], B[0], outward(A, false), outward(B, false), true, false],
          [A[0], B[B.length - 1], outward(A, false), outward(B, true), true, true],
        ];
        for (const [pa, pb, da, db, revA, revB] of pairs) {
          if (dist(pa, pb) > maxGap) continue;
          // 两个外指方向应当相向（点积为负），否则是折角/横向连接
          if (da[0] * db[0] + da[1] * db[1] > -minAlign) continue;
          let head = revA ? A.slice().reverse() : A.slice();
          let tail = revB ? B.slice().reverse() : B.slice();
          list[i] = head.concat(tail);
          list.splice(j, 1);
          merged = true;
          break;
        }
        if (merged) break;
      }
      if (merged) break;
    }
  }
  return list;
}

/** 贪心最近邻排序：减少空走距离 */
export function orderPaths(paths, start = [0, 0]) {
  const list = paths.map((p) => p.slice());
  if (list.length > 1200) return list;   // 贪心排序同样是 O(n²)
  const out = [];
  let cx = start[0], cy = start[1];
  while (list.length) {
    let bi = 0, bd = Infinity, brev = false;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const dStart = (p[0][0] - cx) ** 2 + (p[0][1] - cy) ** 2;
      const dEnd = (p[p.length - 1][0] - cx) ** 2 + (p[p.length - 1][1] - cy) ** 2;
      if (dStart < bd) { bd = dStart; bi = i; brev = false; }
      if (dEnd < bd) { bd = dEnd; bi = i; brev = true; }
    }
    const p = brev ? list[bi].slice().reverse() : list[bi];
    out.push(p);
    cx = p[p.length - 1][0];
    cy = p[p.length - 1][1];
    list.splice(bi, 1);
  }
  return out;
}

/** Zhang-Suen 细化（内联邻居访问，避免每像素分配数组） */export function thin(bin, w, h) {
  const img = Uint8Array.from(bin);
  let changed = true;
  let passes = 0;
  while (changed && passes++ < 80) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      const remove = [];
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = row + x;
          if (!img[i]) continue;
          const p2 = img[i - w], p3 = img[i - w + 1], p4 = img[i + 1];
          const p5 = img[i + w + 1], p6 = img[i + w], p7 = img[i + w - 1];
          const p8 = img[i - 1], p9 = img[i - w - 1];
          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a = (!p2 && (p3 || p4) ? 1 : 0) + (!p4 && (p5 || p6) ? 1 : 0)
            + (!p6 && (p7 || p8) ? 1 : 0) + (!p8 && (p9 || p2) ? 1 : 0);
          if (a !== 1) continue;
          if (step === 0) {
            if (p2 && p4 && p6) continue;
            if (p4 && p6 && p8) continue;
          } else {
            if (p2 && p4 && p8) continue;
            if (p2 && p6 && p8) continue;
          }
          remove.push(i);
        }
      }
      if (remove.length) {
        changed = true;
        for (let k = 0; k < remove.length; k++) img[remove[k]] = 0;
      }
    }
  }
  return img;
}

/** 骨架像素游走成折线（8 连通，端点/交叉点断开） */
export function tracePaths(bin, w, h) {
  const deg = new Uint8Array(w * h);
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : bin[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!bin[y * w + x]) continue;
      let d = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (dx || dy) d += at(x + dx, y + dy);
      }
      deg[y * w + x] = d;
    }
  }

  const visited = new Uint8Array(w * h);
  const paths = [];
  const LIMIT = 400000;

  const walk = (sx, sy) => {
    const pts = [[sx, sy]];
    visited[sy * w + sx] = 1;
    let cx = sx, cy = sy, guard = 0;
    while (guard++ < LIMIT) {
      let nx = -1, ny = -1;
      outer: for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = y * w + x;
          if (!bin[i] || visited[i]) continue;
          nx = x; ny = y;
          break outer;
        }
      }
      if (nx < 0) break;
      pts.push([nx, ny]);
      visited[ny * w + nx] = 1;
      if (deg[ny * w + nx] > 2) break;   // 到交叉点即断开
      cx = nx; cy = ny;
    }
    if (pts.length > 1) paths.push(pts);
  };

  // 先走端点
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (bin[i] && !visited[i] && deg[i] === 1) walk(x, y);
    }
  }
  // 再走孤立环
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (bin[i] && !visited[i]) walk(x, y);
    }
  }
  return paths;
}

/** Ramer–Douglas–Peucker 简化（像素坐标） */
export function rdp(points, eps = 1.2) {
  if (points.length < 3 || eps <= 0) return points;
  const sqEps = eps * eps;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  const segDist = (p, a, b) => {
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2;
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = a[0] + t * dx, py = a[1] + t * dy;
    return (p[0] - px) ** 2 + (p[1] - py) ** 2;
  };
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = 0, at = -1;
    for (let i = s + 1; i < e; i++) {
      const d = segDist(points[i], points[s], points[e]);
      if (d > maxD) { maxD = d; at = i; }
    }
    if (maxD > sqEps && at > 0) {
      keep[at] = 1;
      stack.push([s, at], [at, e]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** 平滑（移动平均，闭合度无关） */
export function smoothPath(points, iterations = 2) {
  let pts = points;
  for (let k = 0; k < iterations; k++) {
    if (pts.length < 3) break;
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      out.push([
        (pts[i - 1][0] + 2 * pts[i][0] + pts[i + 1][0]) / 4,
        (pts[i - 1][1] + 2 * pts[i][1] + pts[i + 1][1]) / 4,
      ]);
    }
    out.push(pts[pts.length - 1]);
    pts = out;
  }
  return pts;
}

/** 像素路径 → 纸张毫米坐标（等比缩放并居中，可选旋转） */
export function fitPaths(paths, imgW, imgH, box, { rotate = 0, scalePct = 100 } = {}) {
  const base = Math.min(box.w / imgW, box.h / imgH);
  const scale = base * (scalePct / 100);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const ox = box.x + (box.w - imgW * scale) / 2;
  const oy = box.y + (box.h - imgH * scale) / 2;
  const a = (rotate * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return paths.map((p) => p.map((pt) => {
    const x = Array.isArray(pt) ? pt[0] : pt.x;
    const y = Array.isArray(pt) ? pt[1] : pt.y;
    let dx = ox + x * scale - cx;
    let dy = oy + y * scale - cy;
    const rx = cx + dx * cos - dy * sin;
    const ry = cy + dx * sin + dy * cos;
    return { x: rx, y: ry };
  }));
}


/** 物理尺寸映射：像素 → 毫米（dpi 换算，默认 96） */
export function mapPhysical(paths, dpi = 96, scalePct = 100, ox = 0, oy = 0) {
  const mmPerPx = (25.4 / dpi) * (scalePct / 100);
  return paths.map((p) => p.map((pt) => {
    const x = Array.isArray(pt) ? pt[0] : pt.x;
    const y = Array.isArray(pt) ? pt[1] : pt.y;
    return { x: ox + x * mmPerPx, y: oy + y * mmPerPx };
  }));
}

/** 扫描间距：mm2px(1) / 每毫米行数，向下取整，最小 1 像素 */
export function scanStepPx(linesPerMM, dpi = 96) {
  const mm2px = 0.03937008 * dpi;
  return Math.max(1, Math.floor(mm2px / Math.max(1, linesPerMM)));
}



/** 把扫描段按端点距离接成长笔画（提速用；默认每段独立） */
export function joinSegments(segs, maxGap = 3) {
  if (!segs.length) return [];
  const out = [];
  let cur = [segs[0][0], segs[0][1]];
  let end = segs[0][1];
  for (let i = 1; i < segs.length; i++) {
    const [a, b] = segs[i];
    if (Math.hypot(a.x - end.x, a.y - end.y) <= maxGap) {
      cur.push(a, b);
      end = b;
    } else {
      out.push(cur);
      cur = [a, b];
      end = b;
    }
  }
  out.push(cur);
  return out;
}

/** 扫描算法：逐行独立线段、方向逐行交替、端点落在墨迹边缘 */
export function scanExact(mask, w, h, { step = 1, direction = 'h' } = {}) {
  const transpose = direction === 'v';
  const lines = transpose ? w : h;
  const span = transpose ? h : w;
  const at = (i, j) => (transpose ? mask[j * w + i] : mask[i * w + j]);
  const pt = (j, i) => (transpose ? { x: i, y: j } : { x: j, y: i });
  const paths = [];
  const s = Math.max(1, Math.round(step));
  let reverse = false;
  for (let i = 0; i < lines; i += s) {
    let start = -1;
    for (let k = 0; k < span; k++) {
      const j = reverse ? span - 1 - k : k;
      if (at(i, j)) {
        if (start < 0) start = j;
      } else if (start >= 0) {
        const end = reverse ? j + 1 : j - 1;
        paths.push([pt(start, i), pt(Math.max(0, Math.min(span - 1, end)), i)]);
        start = -1;
      }
    }
    if (start >= 0) {
      const end = reverse ? 0 : span - 1;
      paths.push([pt(start, i), pt(end, i)]);
    }
    reverse = !reverse;
  }
  return paths;
}

/** 扫描线填充：按行（或列）找到墨迹游程，相邻行首尾相连成蛇形长笔画（实心图效果） */
export function scanlineFill(mask, w, h, { step = 2, direction = 'h', minRun = 2 } = {}) {
  const transpose = direction === 'v';
  const lines = transpose ? w : h;
  const span = transpose ? h : w;
  const at = (i, j) => (transpose ? mask[j * w + i] : mask[i * w + j]);
  const pt = (j, i) => (transpose ? { x: i, y: j } : { x: j, y: i });

  const paths = [];
  let open = [];
  const s = Math.max(1, Math.round(step));
  let rowIndex = 0;

  for (let i = 0; i < lines; i += s, rowIndex++) {
    const runs = [];
    let start = -1;
    for (let j = 0; j < span; j++) {
      const on = at(i, j);
      if (on && start < 0) start = j;
      else if (!on && start >= 0) { runs.push([start, j - 1]); start = -1; }
    }
    if (start >= 0) runs.push([start, span - 1]);
    const usable = runs.filter(([a, b]) => b - a + 1 >= minRun);

    const dir = rowIndex % 2 === 0 ? 1 : -1;
    const nextOpen = [];
    for (const [a, b] of usable) {
      const sj = dir === 1 ? a : b;
      const ej = dir === 1 ? b : a;
      let best = -1, bestD = Infinity;
      for (let k = 0; k < open.length; k++) {
        if (!open[k]) continue;
        const d = Math.abs(open[k].j - sj);
        if (d < bestD) { bestD = d; best = k; }
      }
      if (best >= 0 && bestD <= s * 1.5) {
        const o = open[best];
        o.path.push(pt(sj, i), pt(ej, i));
        nextOpen.push({ path: o.path, j: ej });
        open[best] = null;
      } else {
        nextOpen.push({ path: [pt(sj, i), pt(ej, i)], j: ej });
      }
    }
    for (const o of open) if (o) paths.push(o.path);
    open = nextOpen;
  }
  for (const o of open) paths.push(o.path);
  return paths.filter((p) => p.length > 1);
}

/**
 * 完整管线
 * @param {object} image ImageData 形态
 * @param {object} opt {mode:'fill'|'ink'|'edge', threshold, invert, thin, eps, smooth, step, direction}
 */
export function traceImage(image, opt = {}) {
  const { width: w, height: h } = image;
  const gray = toGray(image);
  const mode = opt.mode || 'ink';
  const work = mode === 'edge' && opt.blur !== false ? boxBlur(gray, w, h) : gray;
  const threshold = Number.isFinite(opt.threshold) && opt.threshold > 0
    ? opt.threshold
    : (mode === 'edge' ? Math.max(40, otsu(gray) * 0.6) : otsu(gray));

  if (mode === 'fill') {
    const mask = binarize(gray, w, h, threshold, !!opt.invert);
    const paths = scanlineFill(mask, w, h, {
      step: opt.step ?? 2,
      direction: opt.direction === 'v' ? 'v' : 'h',
      minRun: opt.minRun ?? 2,
    });
    return { paths, width: w, height: h, threshold, mode };
  }

  const mask = mode === 'edge'
    ? binarize(sobel(work, w, h), w, h, threshold, true)
    : binarize(gray, w, h, threshold, !!opt.invert);
  const skeleton0 = opt.thin === false ? mask : thin(mask, w, h);
  const skeleton = opt.spur === 0 ? skeleton0 : pruneSpurs(skeleton0, w, h, opt.spur ?? 1);
  let paths = tracePaths(skeleton, w, h);
  const eps = Number.isFinite(opt.eps) ? opt.eps : 1.2;
  paths = paths
    .map((p) => rdp(p, eps))
    .filter((p) => p.length > 1);
  // 去掉噪声级碎片
  const minLen = Number.isFinite(opt.minLen) ? opt.minLen : 2.5;
  if (minLen > 0) {
    paths = paths.filter((p) => {
      let len = 0;
      for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      return len >= minLen;
    });
  }
  // 上限保护：噪点图不至于把界面和 G-code 撑爆
  const maxPaths = Number.isFinite(opt.maxPaths) ? opt.maxPaths : 4000;
  if (paths.length > maxPaths) {
    paths = paths
      .map((p) => {
        let len = 0;
        for (let i = 1; i < p.length; i++) len += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
        return { p, len };
      })
      .sort((a, b) => b.len - a.len)
      .slice(0, maxPaths)
      .map((x) => x.p);
  }
  if (opt.join !== 0) paths = joinPaths(paths, Number.isFinite(opt.join) ? opt.join : 1.5);
  if (opt.order) paths = orderPaths(paths);
  const s = Number.isFinite(opt.smooth) ? opt.smooth : 0;
  if (s > 0) paths = paths.map((p) => smoothPath(p, s));
  return { paths, width: w, height: h, threshold };
}
