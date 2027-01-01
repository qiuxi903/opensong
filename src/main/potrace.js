// 图像矢量阶段：二值图 → PBM → potrace → 解析 SVG → 多边形
// 参数：--alphamax 0 --turdsize 2 --opttolerance 0.2
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parsePathData, flattenCommands, parseTransform } from '../core/svg.js';

let potraceCache = null;

export function findPotrace(rootDir) {
  if (potraceCache && fs.existsSync(potraceCache)) return potraceCache;
  const candidates = [
    path.join(rootDir, 'potrace.exe'),
    path.join(rootDir, 'reference', 'pack', 'app', 'potrace-1.15.win64', 'potrace.exe'),
    path.join(rootDir, 'reference', 'pack', 'app', 'potrace-1.15.win32', 'potrace.exe'),
  ];
  for (const c of candidates) if (fs.existsSync(c)) { potraceCache = c; return c; }
  return null;
}

/** 二值掩码 → P4 PBM（1 = 黑） */
export function maskToPbm(mask, w, h) {
  const bytesPerRow = Math.ceil(w / 8);
  const body = Buffer.alloc(bytesPerRow * h);
  for (let y = 0; y < h; y++) {
    let byte = 0;
    for (let x = 0; x < w; x++) {
      byte = (byte << 1) | (mask[y * w + x] ? 1 : 0);
      if (x % 8 === 7 || x === w - 1) {
        const idx = y * bytesPerRow + Math.floor(x / 8);
        body[idx] = byte << ((8 - ((x % 8) + 1)) % 8);
        byte = 0;
      }
    }
  }
  return Buffer.concat([Buffer.from(`P4\n${w} ${h}\n`, 'ascii'), body]);
}

/** 调用 potrace，返回 SVG 文本 */
export function runPotrace(potraceExe, pbmBuffer, turdsize = 2) {
  const base = path.join(os.tmpdir(), `opensong-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  const pbm = `${base}.pbm`;
  const svg = `${base}.svg`;
  fs.writeFileSync(pbm, pbmBuffer);
  try {
    execFileSync(potraceExe, [
      '--alphamax', '0',
      pbm,
      '--output', svg,
      '--svg',
      '--turdsize', String(turdsize),
      '--opttolerance', '0.2',
    ], { timeout: 20000, windowsHide: true });
    return fs.readFileSync(svg, 'utf8');
  } finally {
    try { fs.unlinkSync(pbm); } catch { /* ignore */ }
    try { fs.unlinkSync(svg); } catch { /* ignore */ }
  }
}

/** potrace SVG → 多边形（图像像素坐标） */
export function parsePotraceSvg(svgText) {
  const polys = [];
  const gRe = /<g[^>]*transform="([^"]*)"[^>]*>/g;
  let gm;
  const gTransforms = [];
  while ((gm = gRe.exec(svgText))) gTransforms.push(gm[1]);
  const transform = parseTransform(gTransforms.join(' '));

  const pathRe = /<path[^>]*d="([^"]*)"[^>]*>/g;
  let m;
  while ((m = pathRe.exec(svgText))) {
    const subs = flattenCommands(parsePathData(m[1]), 8);
    for (const sub of subs) {
      if (sub.length < 2) continue;
      const pts = sub.map(([x, y]) => [
        transform[0] * x + transform[2] * y + transform[4],
        transform[1] * x + transform[3] * y + transform[5],
      ]);
      polys.push(pts);
    }
  }
  return polys;
}

/** 非零环绕规则把多边形栅格化成掩码（等价 GeneralPath.fill） */
export function rasterizePolygons(polys, w, h) {
  const mask = new Uint8Array(w * h);
  const edges = [];
  for (const p of polys) {
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      if (a[1] === b[1]) continue;
      edges.push({ x0: a[0], y0: a[1], x1: b[0], y1: b[1], dir: b[1] > a[1] ? 1 : -1 });
    }
  }
  if (!edges.length) return mask;
  for (let y = 0; y < h; y++) {
    const sy = y + 0.5;
    const xs = [];
    for (const e of edges) {
      if ((e.y0 <= sy && sy < e.y1) || (e.y1 <= sy && sy < e.y0)) {
        const t = (sy - e.y0) / (e.y1 - e.y0);
        xs.push([e.x0 + t * (e.x1 - e.x0), e.dir]);
      }
    }
    if (!xs.length) continue;
    xs.sort((a, b) => a[0] - b[0]);
    let winding = 0;
    let start = 0;
    for (let i = 0; i < xs.length; i++) {
      const wasInside = winding !== 0;
      winding += xs[i][1];
      const isInside = winding !== 0;
      if (!wasInside && isInside) start = xs[i][0];
      else if (wasInside && !isInside) {
        const a = Math.max(0, Math.floor(start));
        const b = Math.min(w - 1, Math.floor(xs[i][0]));
        for (let x = a; x <= b; x++) mask[y * w + x] = 1;
      }
    }
  }
  return mask;
}

/** 完整矢量阶段：掩码 → potrace → 掩码（带 potrace 去噪/平滑） */
export function vectorizeMask(potraceExe, mask, w, h, turdsize = 2) {
  const svg = runPotrace(potraceExe, maskToPbm(mask, w, h), turdsize);
  const polys = parsePotraceSvg(svg);
  return { polys, mask: rasterizePolygons(polys, w, h) };
}
