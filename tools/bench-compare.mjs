import { traceImage } from '../src/core/trace.js';

function makeImage(w, h) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  const ink = (x, y, r = 5) => {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const p = (ny * w + nx) * 4;
      data[p] = data[p + 1] = data[p + 2] = 0;
    }
  };
  for (let i = 0; i < 12; i++) {
    const x0 = 40 + i * 40;
    for (let t = 0; t < 120; t++) ink(Math.round(x0 + Math.sin(t / 14) * 18), 120 + t);
    for (let t = 0; t < 70; t++) ink(Math.round(x0 + t * 0.8), Math.round(200 + Math.cos(t / 20) * 20));
  }
  for (let a = 0; a < 360; a += 3) ink(Math.round(470 + Math.cos(a * Math.PI / 180) * 80), Math.round(120 + Math.sin(a * Math.PI / 180) * 80), 6);
  return { width: w, height: h, data };
}

const img = makeImage(600, 420);
for (const opt of [
  { spur: 0, join: 0, order: false },
  { spur: 6, join: 2.5, order: true },
  { spur: 2, join: 1.5, order: true },
  { spur: 0, join: 1.5, order: true },
]) {
  const res = traceImage(img, { mode: 'ink', eps: 1.2, smooth: 2, ...opt });
  let maxSeg = 0, total = 0;
  for (const p of res.paths) {
    for (let i = 1; i < p.length; i++) {
      const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      maxSeg = Math.max(maxSeg, d);
      total += d;
    }
  }
  console.log(JSON.stringify({ opt, paths: res.paths.length, points: res.paths.reduce((n, p) => n + p.length, 0), total: Math.round(total), maxSeg: Math.round(maxSeg) }));
}
