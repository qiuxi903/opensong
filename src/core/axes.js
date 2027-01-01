// 坐标系：把页面毫米坐标换算成机器坐标（原点所在纸角 / XY 互换 / 单轴反向）
// 轴参数：原点纸角、XY 互换、单轴反向

export const AXES_DEFAULT = {
  pos: 'LeftUp',   // LeftUp | RightUp | LeftDown | RightDown —— 机器原点在纸的哪个角
  revXY: false,    // X/Y 轴互换
  revX: false,     // X 轴方向反转
  revY: false,     // Y 轴方向反转
};

export function applyAxesPoint(p, pageW, pageH, axes = AXES_DEFAULT) {
  let x = p.x;
  let y = p.y;
  let w = pageW;
  let h = pageH;

  if (axes.revXY) {
    [x, y] = [y, x];
    [w, h] = [h, w];
  }

  if (axes.pos === 'RightUp' || axes.pos === 'RightDown') x = w - x;
  if (axes.pos === 'LeftDown' || axes.pos === 'RightDown') y = h - y;

  if (axes.revX) x = -x;
  if (axes.revY) y = -y;

  return { x, y };
}

export function applyAxes(strokes, pageW, pageH, axes = AXES_DEFAULT) {
  return strokes.map((s) => s.map((p) => applyAxesPoint(p, pageW, pageH, axes)));
}
