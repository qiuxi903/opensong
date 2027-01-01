// ASCII DXF 解析：LINE / LWPOLYLINE / POLYLINE+VERTEX / CIRCLE / ARC / ELLIPSE
// 输出折线（图形单位），再交给 fitPaths 映射到纸张

export function parseDxf(text) {
  const raw = String(text || '').split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const code = Number(raw[i].trim());
    if (!Number.isFinite(code)) continue;
    pairs.push([code, raw[i + 1] ?? '']);
  }

  const paths = [];
  let entity = null;
  let poly = null;      // POLYLINE 的顶点收集
  const flush = () => {
    if (!entity) return;
    const v = entity.values;
    const get = (code, def = 0) => {
      const hit = v.find((x) => x[0] === code);
      return hit ? Number(hit[1]) : def;
    };
    const getAll = (code) => v.filter((x) => x[0] === code).map((x) => Number(x[1]));
    switch (entity.type) {
      case 'LINE':
        paths.push([[get(10), get(20)], [get(11), get(21)]]);
        break;
      case 'CIRCLE': {
        const cx = get(10), cy = get(20), r = get(40);
        const pts = [];
        for (let i = 0; i <= 64; i++) {
          const t = (i / 64) * Math.PI * 2;
          pts.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
        }
        paths.push(pts);
        break;
      }
      case 'ARC': {
        const cx = get(10), cy = get(20), r = get(40);
        const a0 = (get(50) * Math.PI) / 180;
        const a1 = (get(51) * Math.PI) / 180;
        let d = a1 - a0;
        while (d <= 0) d += Math.PI * 2;
        const n = Math.max(6, Math.ceil((d / (Math.PI * 2)) * 48));
        const pts = [];
        for (let i = 0; i <= n; i++) {
          const a = a0 + (d * i) / n;
          pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
        paths.push(pts);
        break;
      }
      case 'ELLIPSE': {
        const cx = get(10), cy = get(20);
        const mx = get(11), my = get(21);
        const ratio = get(40, 1);
        const major = Math.hypot(mx, my);
        const minor = major * ratio;
        const rot = Math.atan2(my, mx);
        const pts = [];
        for (let i = 0; i <= 64; i++) {
          const t = (i / 64) * Math.PI * 2;
          const x = major * Math.cos(t), y = minor * Math.sin(t);
          pts.push([cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)]);
        }
        paths.push(pts);
        break;
      }
      case 'LWPOLYLINE': {
        const xs = getAll(10), ys = getAll(20);
        const pts = xs.map((x, i) => [x, ys[i] ?? 0]);
        if ((get(70) & 1) && pts.length) pts.push([...pts[0]]);
        if (pts.length > 1) paths.push(pts);
        break;
      }
      default:
        break;
    }
  };

  for (const [code, value] of pairs) {
    if (code === 0) {
      const t = value.trim();
      if (t === 'POLYLINE') {
        if (poly && poly.pts.length > 1) paths.push(poly.pts);
        poly = { pts: [] };
        entity = { type: 'POLYLINE', values: [] };
        continue;
      }
      if (t === 'VERTEX') {
        entity = { type: 'VERTEX', values: [] };
        continue;
      }
      if (t === 'SEQEND') {
        if (poly && poly.pts.length > 1) paths.push(poly.pts);
        poly = null;
        entity = null;
        continue;
      }
      if (poly && t !== 'VERTEX') {
        // POLYLINE 结束
        if (poly.pts.length > 1) paths.push(poly.pts);
        poly = null;
      }
      if (t === 'ENDSEC' || t === 'EOF') { flush(); entity = null; continue; }
      flush();
      entity = { type: t, values: [] };
      continue;
    }
    if (!entity) continue;
    entity.values.push([code, value]);
    if (entity.type === 'VERTEX' && poly && (code === 10 || code === 20)) {
      if (code === 10) poly.cur = [Number(value), 0];
      if (code === 20 && poly.cur) { poly.cur[1] = Number(value); poly.pts.push(poly.cur); poly.cur = null; }
    }
  }
  if (poly && poly.pts.length > 1) paths.push(poly.pts);
  flush();

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of paths) for (const [x, y] of p) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (!paths.length) return { paths: [], width: 0, height: 0, minX: 0, minY: 0 };
  return { paths, width: maxX - minX, height: maxY - minY, minX, minY };
}

export function normalizeDxf(res) {
  const { paths, minX, minY } = res;
  return {
    width: res.width,
    height: res.height,
    paths: paths.map((p) => p.map(([x, y]) => [x - minX, y - minY])),
  };
}
