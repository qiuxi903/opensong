import { buildLayout, lineHeightOf, pageBox } from '../core/layout.js';
import { buildCellsLayout, parseTable } from '../core/cells.js';
import { applyAxes, AXES_DEFAULT } from '../core/axes.js';
import { fitPaths, mapPhysical, scanStepPx } from '../core/trace.js';
import { shapesToPaths, normalize, parseTransform, composeMatrix } from '../core/svg.js';
import { parseDxf, normalizeDxf } from '../core/dxf.js';
import { mapGlyph, pageTransform, strokeLength } from '../core/geometry.js';
import { buildGcode, DEFAULT_MACHINE, penCommands } from '../core/gcode.js';
import { GrblLink } from './serial.js';
import { applySkin, DEFAULT_SKIN, SKIN_LIST, THEMES } from './themes.js';

const $ = (id) => document.getElementById(id);
const state = {
  settings: null,
  fonts: [],
  font: null,
  glyphs: new Map(),
  layout: null,
  pageIndex: 0,
  mode: 'text',
  vector: null,
  vectorKind: 'svg',
  hand: { strokes: [], current: null },
  view: { scale: 0, ox: 0, oy: 0, fit: true },
  job: { running: false, total: 0, done: 0 },
};

let link = null;
let rafPending = false;
let refreshTimer = null;
const canvas = $('stage');
const ctx = canvas.getContext('2d');

/* ---------------- 皮肤与暗色模式 ---------------- */
function closeSkinMenu() {
  const menu = $('skin-menu');
  if (!menu) return;
  menu.hidden = true;
  $('btn-skin-menu').setAttribute('aria-expanded', 'false');
}

function applyTheme(id, persist = true) {
  const key = THEMES[id] ? id : DEFAULT_SKIN;
  const theme = applySkin(key);
  state.settings.skin = key;
  if (theme.mode === 'dark') state.settings.darkSkin = key;
  else state.settings.lightSkin = key;

  $('skin-label').textContent = theme.name;
  $('mode-label').textContent = theme.mode === 'dark' ? '暗色' : '浅色';
  $('btn-mode-toggle').setAttribute('aria-label', theme.mode === 'dark' ? '切换浅色模式' : '切换暗色模式');
  $('mode-icon').innerHTML = theme.mode === 'dark'
    ? '<path d="M12 3v2M12 19v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M3 12h2M19 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z" />'
    : '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />';

  document.querySelectorAll('.skin-option').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.skin === key));
  });
  if (persist) {
    window.api.settings.save({ skin: key, darkSkin: state.settings.darkSkin, lightSkin: state.settings.lightSkin }).catch(() => {});
  }
}

function initTheme() {
  const valid = (id) => (id && THEMES[id] ? id : null);
  state.settings.skin = valid(state.settings.skin) || DEFAULT_SKIN;
  state.settings.darkSkin = valid(state.settings.darkSkin) || 'obsidian';
  state.settings.lightSkin = valid(state.settings.lightSkin) || DEFAULT_SKIN;
  if (THEMES[state.settings.skin].mode === 'dark') state.settings.darkSkin = state.settings.skin;
  else state.settings.lightSkin = state.settings.skin;

  const menu = $('skin-menu');
  menu.innerHTML = SKIN_LIST.map((s) => {
    const t = THEMES[s.id];
    return `<button class="skin-option" data-skin="${s.id}" role="option" aria-selected="false"
      style="--swatch-accent:${t.vars['--accent']}">
      <span class="skin-swatch" aria-hidden="true"></span><span>${t.name}</span>
      <span class="skin-kind">${t.mode === 'dark' ? '暗色' : '浅色'}</span></button>`;
  }).join('');

  menu.querySelectorAll('.skin-option').forEach((btn) => {
    btn.addEventListener('click', () => { applyTheme(btn.dataset.skin); closeSkinMenu(); });
  });

  $('btn-mode-toggle').addEventListener('click', () => {
    const mode = THEMES[state.settings.skin].mode;
    applyTheme(mode === 'dark' ? state.settings.lightSkin : state.settings.darkSkin);
  });
  $('btn-skin-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    if (open) {
      const b = $('btn-skin-menu').getBoundingClientRect();
      menu.style.top = `${Math.round(b.bottom + 4)}px`;
      menu.style.right = `${Math.round(Math.max(8, window.innerWidth - b.right))}px`;
    }
    menu.hidden = !open;
    $('btn-skin-menu').setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => { if (!menu.hidden && !menu.contains(e.target)) closeSkinMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSkinMenu(); });

  applyTheme(state.settings.skin, false);
}

/* ---------------- 初始化 ---------------- */
function startClock() {
  const el = $('clock');
  if (!el) return;
  const tick = () => {
    const d = new Date();
    el.textContent = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };
  tick();
  setInterval(tick, 30000);
}

async function init() {
  startClock();
  state.settings = await window.api.settings.load();
  initTheme();
  if (window.api.fwLabels) {
    const labels = await window.api.fwLabels().catch(() => ({}) || {});
    Object.assign(FW_LABELS, labels);
  }
  bindInputs();
  await loadFonts(state.settings.fontsDir);
  bindEvents();
  const initial = state.settings.content || '示例：春江潮水连海平，海上明月共潮生。\n滟滟随波千万里，何处春江无月明。';
  state.settings.content = initial;
  $('content').value = initial;
  syncGridInputs();
  $('t-data').value = state.settings.tableData || '';
  $('t-rows').value = state.settings.tableRows;
  $('t-scale').value = state.settings.tableScale;
  showPanels(state.mode);
  refreshPorts();
  await refresh(true);
}

async function loadFonts(dir) {
  const res = await window.api.fonts.list(dir);
  state.fonts = res.fonts.filter((f) => f.glyphCount > 0);
  state.settings.fontsDir = res.dir;
  const multi = $('font-multi');
  if (multi) {
    multi.innerHTML = state.fonts.map((f) => `<option value="${f.path}">${f.name}（${f.glyphCount}）</option>`).join('');
    for (const opt of [...multi.options]) opt.selected = (state.settings.fontMulti || []).includes(opt.value);
  }
  const select = $('font-select');
  select.innerHTML = '';
  for (const f of state.fonts) {
    const opt = document.createElement('option');
    opt.value = f.path;
    opt.textContent = `${f.name}${f.author ? ' · ' + f.author : ''} (${f.glyphCount} 字)`;
    select.appendChild(opt);
  }
  const valid = new Set(state.fonts.map((f) => f.path));
  if (state.settings.fontMulti) {
    state.settings.fontMulti = state.settings.fontMulti.filter((p) => valid.has(p));
  }
  const last = valid.has(state.settings.lastFont) ? state.settings.lastFont : null;
  const pick = (last && state.fonts.find((f) => f.path === last)) || state.fonts[0];
  if (pick) {
    select.value = pick.path;
    state.font = pick;
    state.settings.lastFont = pick.path;
    updateFontMeta();
  }
}

function updateFontMeta() {
  const f = state.font;
  $('font-meta').textContent = f
    ? `${f.desc || '单线笔画字库'}｜em ${f.em}｜${f.glyphCount} 字形｜v${f.version}`
    : '未找到可用字库';
}

/* ---------------- 输入绑定 ---------------- */
const PAGE_FIELDS = [
  ['p-width', 'width'], ['p-height', 'height'],
  ['p-top', 'margin.top'], ['p-bottom', 'margin.bottom'],
  ['p-left', 'margin.left'], ['p-right', 'margin.right'],
  ['p-lines', 'lineCount'], ['p-linegap', 'lineGap'],
  ['p-fontsize', 'fontSize'], ['p-baseline', 'baseLine'],
  ['p-space', 'space'], ['p-rotate', 'rotate'],
  ['p-offx', 'offsetX'], ['p-offy', 'offsetY'],
];
const MACHINE_FIELDS = [
  ['m-feed', 'feed'], ['m-jog', 'jogSpeed'], ['m-ondelay', 'toolOnDelay'],
  ['m-offdelay', 'toolOffDelay'], ['m-servoup', 'servoUp'], ['m-servodown', 'servoDown'],
  ['m-laser', 'laserPower'], ['m-zup', 'zUp'], ['m-zdown', 'zDown'], ['m-zspeed', 'zSpeed'],
  ['m-start', 'startGcode'], ['m-end', 'endGcode'],
];

function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (const k of keys.slice(0, -1)) cur = cur[k];
  cur[keys[keys.length - 1]] = value;
}

function bindInputs() {
  for (const [id, path] of PAGE_FIELDS) {
    $(id).value = getPath(state.settings.page, path);
    $(id).addEventListener('input', () => {
      const num = Number($(id).value);
      if (Number.isFinite(num)) { setPath(state.settings.page, path, num); scheduleRefresh(); saveSoon(); }
    });
  }
  for (const [id, key] of MACHINE_FIELDS) {
    const val = state.settings.machine[key] ?? DEFAULT_MACHINE[key] ?? '';
    $(id).value = val;
    $(id).addEventListener('input', () => {
      const raw = $(id).value;
      state.settings.machine[key] = typeof DEFAULT_MACHINE[key] === 'number' ? Number(raw) : raw;
      saveSoon();
    });
  }
  $('p-chars').value = state.settings.page.chars || ',，.;；:：!！?？、。';
  $('p-chars').addEventListener('input', () => { state.settings.page.chars = $('p-chars').value; scheduleRefresh(); saveSoon(); });
  $('p-widthadd').value = state.settings.page.widthAdd ?? 0;
  $('p-widthadd').addEventListener('input', () => {
    const v = Number($('p-widthadd').value);
    if (Number.isFinite(v)) { state.settings.page.widthAdd = v; scheduleRefresh(); saveSoon(); }
  });
  $('p-align').value = state.settings.page.align;
  $('p-align').addEventListener('change', () => { state.settings.page.align = $('p-align').value; scheduleRefresh(); saveSoon(); });
  $('m-firmware').value = state.settings.machine.firmware || 'grbl';
  $('m-firmware').addEventListener('change', () => {
    state.settings.machine.firmware = $('m-firmware').value;
    saveSoon();
    toast(`固件 → ${$('m-firmware').value}`);
  });
  $('m-pentype').value = state.settings.machine.penType;
  $('m-pentype').addEventListener('change', () => {
    state.settings.machine.penType = $('m-pentype').value;
    applyPenTypeUi(state.settings.machine.penType);
    saveSoon();
  });
  applyPenTypeUi(state.settings.machine.penType);

  const axes = state.settings.axes || AXES_DEFAULT;
  $('ax-pos').value = axes.pos;
  $('ax-revxy').checked = axes.revXY;
  $('ax-revx').checked = axes.revX;
  $('ax-revy').checked = axes.revY;
  const saveAxes = () => {
    state.settings.axes = {
      pos: $('ax-pos').value,
      revXY: $('ax-revxy').checked,
      revX: $('ax-revx').checked,
      revY: $('ax-revy').checked,
    };
    saveSoon();
  };
  ['ax-pos', 'ax-revxy', 'ax-revx', 'ax-revy'].forEach((id) => $(id).addEventListener('change', saveAxes));

  // 字迹随机
  const fr = state.settings.fontRandom;
  $('fr-on').checked = !!fr.on;
  const frPairs = [
    ['fr-fs-min', 'fontSize', 0], ['fr-fs-max', 'fontSize', 1],
    ['fr-sp-min', 'space', 0], ['fr-sp-max', 'space', 1],
    ['fr-xs-min', 'xScale', 0], ['fr-xs-max', 'xScale', 1],
    ['fr-ys-min', 'yScale', 0], ['fr-ys-max', 'yScale', 1],
  ];
  for (const [id, key, idx] of frPairs) {
    $(id).value = fr[key][idx];
    $(id).addEventListener('input', () => {
      const v = Number($(id).value);
      if (Number.isFinite(v)) { fr[key][idx] = v; scheduleRefresh(); saveSoon(); }
    });
  }
  for (const [id, key] of [['fr-rot', 'rotate'], ['fr-y', 'y'], ['fr-first', 'firstPos']]) {
    $(id).value = fr[key] ?? 0;
    $(id).addEventListener('input', () => {
      const v = Number($(id).value);
      if (Number.isFinite(v)) { fr[key] = v; scheduleRefresh(); saveSoon(); }
    });
  }
  $('fr-on').addEventListener('change', () => { fr.on = $('fr-on').checked; scheduleRefresh(); saveSoon(); });
  $('fr-reseed').addEventListener('click', () => {
    fr.seed = (fr.seed || 1) + 1;
    scheduleRefresh();
    saveSoon();
  });
  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = Number(btn.dataset.speed);
      state.settings.machine.feed = v;
      $('m-feed').value = v;
      saveSoon();
      refresh(false);
    });
  });
  document.querySelectorAll('[data-pen]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.pen;
      state.settings.machine.penType = type;
      $('m-pentype').value = type;
      if (type === 'servo') Object.assign(state.settings.machine, { servoUp: 1000, servoDown: 0, toolOnDelay: 0.05 });
      if (type === 'stepper') Object.assign(state.settings.machine, { zUp: 0, zDown: 5, zSpeed: 3000, toolOnDelay: 0.05 });
      syncMachineInputs();
      applyPenTypeUi(type);
      saveSoon();
      toast(type === 'servo' ? '已切换：舵机 M3 S1000 / M5'
        : type === 'stepper' ? '已切换：步进 Z 轴（抬 Z0 / 落 Z5）' : '已切换：激光');
      log(`笔控 → ${type === 'servo' ? '舵机 M3/M5' : type === 'stepper' ? 'Z 轴' : '激光'}`);
    });
  });
  document.querySelectorAll('[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.page;
      const preset = p === 'a4'
        ? { width: 210, height: 297, margin: { top: 25.4, right: 31.8, bottom: 25.4, left: 31.8 }, lineCount: 30 }
        : { width: 190, height: 266, margin: { top: 22.4, right: 20, bottom: 25.9, left: 20 }, lineCount: 24 };
      Object.assign(state.settings.page, preset);
      for (const [id, path] of PAGE_FIELDS) $(id).value = getPath(state.settings.page, path);
      refresh(true);
      saveSoon();
    });
  });
}

const PEN_ON = {
  servo: ['m-servoup', 'm-servodown'],
  stepper: ['m-zup', 'm-zdown', 'm-zspeed'],
  laser: ['m-laser'],
};
const PEN_ALL = ['m-servoup', 'm-servodown', 'm-zup', 'm-zdown', 'm-zspeed', 'm-laser'];

function applyPenTypeUi(type) {
  const on = PEN_ON[type] || [];
  for (const id of PEN_ALL) {
    const el = $(id);
    if (!el) continue;
    el.disabled = !on.includes(id);
    if (el.parentElement) el.parentElement.classList.toggle('field-off', el.disabled);
  }
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

function syncMachineInputs() {
  for (const [id, key] of MACHINE_FIELDS) {
    const v = state.settings.machine[key];
    $(id).value = v ?? DEFAULT_MACHINE[key] ?? '';
  }
  $('m-pentype').value = state.settings.machine.penType;
}

function getPath(obj, path) {
  return path.split('.').reduce((o, k) => (o ? o[k] : undefined), obj);
}

function buildRandom() {
  const r = state.settings.fontRandom;
  if (!r || !r.on) return null;
  return {
    on: true,
    seed: r.seed || 1,
    fontSize: r.fontSize, space: r.space,
    rotate: [-Math.abs(r.rotate || 0), Math.abs(r.rotate || 0)],
    xScale: r.xScale, yScale: r.yScale,
    y: [-Math.abs(r.y || 0), Math.abs(r.y || 0)],
    firstPos: r.firstPos || 0,
  };
}

function buildHandLayout() {
  const strokes = state.hand.strokes;
  let points = 0, len = 0;
  for (const s of strokes) {
    points += s.length;
    for (let i = 1; i < s.length; i++) len += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
  }
  const meta = $('hand-meta');
  if (meta) meta.textContent = strokes.length ? `${strokes.length} 笔 / ${points} 点 / ${(len / 1000).toFixed(2)} m` : '尚未绘制';
  return {
    pages: [{ strokes }],
    stats: { pages: 1, lines: 0, chars: 0, strokes: strokes.length, points, missing: [] },
    bg: null,
  };
}

function applySheet(idx) {
  const res = state.xlsx;
  if (!res) return;
  const tsv = res.tsv[idx] || '';
  $('t-data').value = tsv;
  state.settings.tableData = tsv;
  const s = res.sheets[idx];
  $('xlsx-meta').textContent = `${res.name}｜${s.name}：${s.count} 行 / ${s.cols} 列`;
  refresh(false);
  saveSoon();
}

function showPanels(mode) {
  $('panel-grid').hidden = mode !== 'grid';
  $('panel-table').hidden = mode !== 'table';
  $('panel-image').hidden = mode !== 'image';
  $('panel-svg').hidden = mode !== 'svg';
  $('panel-dxf').hidden = mode !== 'dxf';
  $('panel-hand').hidden = mode !== 'hand';
  $('panel-content').hidden = ['table', 'image', 'svg', 'dxf', 'hand'].includes(mode);
}

function bindEvents() {
  $('content').addEventListener('input', () => {
    state.settings.content = $('content').value;
    scheduleRefresh();
    saveSoon();
  });
  $('font-multi')?.addEventListener('change', () => {
    state.settings.fontMulti = [...$('font-multi').selectedOptions].map((o) => o.value);
    state.glyphPool = null;
    saveSoon();
    refresh(true);
  });
  $('font-select').addEventListener('change', async () => {
    const path = $('font-select').value;
    state.font = state.fonts.find((f) => f.path === path);
    state.glyphs.clear();
    state.settings.lastFont = path;
    updateFontMeta();
    saveSoon();
    await refresh(true);
  });
  $('btn-fonts-dir').addEventListener('click', async () => {
    const dir = await window.api.fonts.pickDir();
    if (!dir) return;
    state.glyphs.clear();
    await loadFonts(dir);
    saveSoon();
    await refresh(true);
  });

  $('btn-fit').addEventListener('click', () => { state.view.fit = true; state.view.scale = 0; draw(); });
  $('btn-zoom-in').addEventListener('click', () => zoomBy(1.25));
  $('btn-zoom-out').addEventListener('click', () => zoomBy(0.8));
  $('btn-prev-page').addEventListener('click', () => { if (state.pageIndex > 0) { state.pageIndex--; draw(); updatePageLabel(); } });
  $('btn-next-page').addEventListener('click', () => {
    const pages = state.layout?.pages.length || 1;
    if (state.pageIndex < pages - 1) { state.pageIndex++; draw(); updatePageLabel(); }
  });
  $('btn-refresh').addEventListener('click', () => refresh(true));

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = canvas.getBoundingClientRect();
    zoomBy(e.deltaY < 0 ? 1.12 : 0.89, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });

  let drag = null;
  const toMm = (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    return { x: (px - state.view.ox) / state.view.scale, y: (py - state.view.oy) / state.view.scale };
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (state.mode === 'hand') {
      const p = toMm(e);
      state.hand.current = [p];
      canvas.setPointerCapture(e.pointerId);
      return;
    }
    drag = { x: e.clientX, y: e.clientY, ox: state.view.ox, oy: state.view.oy };
    canvas.classList.add('dragging');
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (state.mode === 'hand') {
      const cur = state.hand.current;
      if (!cur) return;
      const p = toMm(e);
      const last = cur[cur.length - 1];
      if (Math.hypot(p.x - last.x, p.y - last.y) < 2 / (state.view.scale || 1)) return;
      cur.push(p);
      draw();
      return;
    }
    if (!drag) return;
    state.view.ox = drag.ox + (e.clientX - drag.x);
    state.view.oy = drag.oy + (e.clientY - drag.y);
    state.view.fit = false;
    draw();
  });
  canvas.addEventListener('pointerup', () => {
    if (state.mode === 'hand' && state.hand.current) {
      if (state.hand.current.length > 1) state.hand.strokes.push(state.hand.current);
      state.hand.current = null;
      state.layout = buildHandLayout();
      updateStats();
      draw();
      return;
    }
    drag = null; canvas.classList.remove('dragging');
  });

  $('hand-undo').addEventListener('click', () => {
    state.hand.strokes.pop();
    state.layout = buildHandLayout();
    updateStats();
    draw();
  });
  $('hand-clear').addEventListener('click', () => {
    state.hand.strokes = [];
    state.layout = buildHandLayout();
    updateStats();
    draw();
  });
  $('btn-settings-export').addEventListener('click', async () => {
    const p = await window.api.settingsZip.export();
    if (p) toast(`已导出设置包：${p.split('\\\\').pop()}`);
  });
  $('btn-settings-import').addEventListener('click', async () => {
    const res = await window.api.settingsZip.import();
    if (!res) return;
    const d = res.data;
    state.settings.page = { ...state.settings.page, ...stripUndefined(d.page) };
    state.settings.image = { ...state.settings.image, ...stripUndefined(d.image) };
    state.settings.grid = { ...state.settings.grid, ...stripUndefined(d.grid) };
    state.settings.axes = { ...state.settings.axes, ...stripUndefined(d.axes) };
    state.settings.fontRandom = { ...state.settings.fontRandom, ...stripUndefined(d.fontRandom) };
    applySettingsToUi();
    saveSoon();
    refresh(true);
    toast(`已导入设置包：${res.path.split('\\\\').pop()}`);
  });
  $('btn-project-save').addEventListener('click', saveProject);
  $('btn-project-open').addEventListener('click', openProject);
  $('btn-export').addEventListener('click', exportGcode);
  $('btn-start').addEventListener('click', () => startJob(0));
  $('btn-resume').addEventListener('click', () => {
    const r = state.settings.resume;
    if (r && r.strokesDone) startJob(r.strokesDone);
  });
  $('btn-pause').addEventListener('click', async () => {
    if (!link?.connected) return;
    if ($('btn-pause').dataset.state === 'paused') { await link.resume(); $('btn-pause').dataset.state = 'run'; $('btn-pause').textContent = '暂停'; }
    else { await link.pause(); $('btn-pause').dataset.state = 'paused'; $('btn-pause').textContent = '继续'; }
  });
  $('btn-stop').addEventListener('click', async () => {
    if (!link?.connected) return;
    link.job?.abort();
    log('停止：feed hold');
    await link.pause().catch(() => {});
    await new Promise((r) => setTimeout(r, 450));
    log('停止：软复位');
    await link.softReset().catch(() => {});
    link.resetFlow();
    await new Promise((r) => setTimeout(r, 1800));
    const uerr = await link.unlock().catch(() => 'err');
    log(uerr ? `解锁失败：${uerr}` : '已解锁（$X），机器可继续使用');
    await link.pen(penCommands(state.settings.machine).up).catch(() => {});
    $('job-info').textContent = '已停止（已解锁）';
    toggleJobButtons(false);
  });

  $('btn-unlock')?.addEventListener('click', async () => {
    if (!link?.connected) return log('串口未连接');
    const err = await link.unlock().catch((e) => e.message || 'err');
    log(err ? `解锁失败：${err}` : '已解锁（$X）');
  });

  $('btn-refresh-ports').addEventListener('click', refreshPorts);
  $('btn-install-driver')?.addEventListener('click', async () => {
    try {
      const res = await window.api.driver?.install();
      if (res?.ok) log('已启动 USB 串口驱动安装程序，请按提示完成安装后刷新串口');
      else log(`驱动安装程序启动失败：${res?.error || '未找到内置驱动'}`);
    } catch (e) {
      log(`驱动安装程序启动失败：${e.message || e}`);
    }
  });
  $('btn-connect').addEventListener('click', toggleConnect);
  const gridFields = [['g-cols', 'cols'], ['g-rows', 'rows'], ['g-gapx', 'gapX'], ['g-gapy', 'rowGapPct'], ['g-scale', 'fontScale'], ['g-indent', 'indent']];
  for (const [id, key] of gridFields) {
    $(id).addEventListener('input', () => {
      const num = Number($(id).value);
      if (Number.isFinite(num)) { state.settings.grid[key] = num; scheduleRefresh(); saveSoon(); }
    });
  }
  for (const [id, preset] of Object.entries({
    'g-preset-400': { cols: 20, rows: 20 },
    'g-preset-361': { cols: 19, rows: 19, gapX: 0, rowGapPct: 50, indent: 2, titleCenter: true },
    'g-preset-300': { cols: 20, rows: 15 },
  })) {
    $(id)?.addEventListener('click', () => {
      Object.assign(state.settings.grid, preset);
      syncGridInputs();
      scheduleRefresh();
      saveSoon();
    });
  }
  $('g-title-center')?.addEventListener('change', () => {
    state.settings.grid.titleCenter = $('g-title-center').checked;
    scheduleRefresh();
    saveSoon();
  });
  $('btn-xlsx').addEventListener('click', async () => {
    if (!window.api.xlsx) return;
    const res = await window.api.xlsx.pick();
    if (!res) return;
    const sel = $('xlsx-sheet');
    sel.innerHTML = res.sheets.map((s, i) => `<option value="${i}">${s.name}（${s.count} 行 / ${s.cols} 列）</option>`).join('');
    sel.hidden = res.sheets.length <= 1;
    state.xlsx = res;
    $('xlsx-meta').textContent = `${res.name}｜${res.sheets.length} 个工作表`;
    applySheet(0);
  });
  $('xlsx-sheet').addEventListener('change', () => applySheet(Number($('xlsx-sheet').value) || 0));
  $('t-data').addEventListener('input', () => { state.settings.tableData = $('t-data').value; scheduleRefresh(); saveSoon(); });
  $('t-rows').addEventListener('input', () => { state.settings.tableRows = Number($('t-rows').value) || 20; scheduleRefresh(); saveSoon(); });
  $('t-scale').addEventListener('input', () => { state.settings.tableScale = Number($('t-scale').value) || 60; scheduleRefresh(); saveSoon(); });

  // SVG / DXF
  $('btn-svg').addEventListener('click', () => pickVector('svg'));
  $('btn-dxf').addEventListener('click', () => pickVector('dxf'));
  for (const [id, key] of [['svg-scale', 'svg'], ['dxf-scale', 'dxf']]) {
    $(id).value = (state.settings[key] && state.settings[key].scale) ?? 100;
    $(id).addEventListener('input', () => {
      const v = Number($(id).value);
      if (!Number.isFinite(v)) return;
      state.settings[key].scale = v;
      scheduleRefresh();
      saveSoon();
    });
  }

  // 图片描线
  $('btn-image').addEventListener('click', pickImage);
  $('im-mode').value = state.settings.image.mode || 'fill';
  $('im-mode').addEventListener('change', () => { state.settings.image.mode = $('im-mode').value; scheduleRefresh(); saveSoon(); });
  $('im-lpm').value = state.settings.image.linesPerMm ?? 6;
  $('im-lpm').addEventListener('input', () => {
    const v = Number($('im-lpm').value);
    state.settings.image.linesPerMm = Number.isFinite(v) && v > 0 ? v : 6;
    scheduleRefresh(); saveSoon();
  });
  $('im-dir').value = state.settings.image.direction === 'v' ? 'v' : 'h';
  $('im-dir').addEventListener('change', () => { state.settings.image.direction = $('im-dir').value; scheduleRefresh(); saveSoon(); });
  const imNum = [['im-threshold', 'threshold', 0], ['im-eps', 'eps', 1.2], ['im-smooth', 'smooth', 2], ['im-scale', 'scale', 100], ['im-minlen', 'minLen', 4]];
  for (const [id, key, def] of imNum) {
    $(id).value = state.settings.image[key] ?? def;
    $(id).addEventListener('input', () => {
      const v = Number($(id).value);
      state.settings.image[key] = Number.isFinite(v) ? v : def;
      scheduleRefresh(); saveSoon();
    });
  }
  $('im-invert').checked = !!state.settings.image.invert;
  $('im-invert').addEventListener('change', () => { state.settings.image.invert = $('im-invert').checked; scheduleRefresh(); saveSoon(); });
  $('im-potrace').checked = state.settings.image.usePotrace !== false;
  $('im-potrace').addEventListener('change', () => { state.settings.image.usePotrace = $('im-potrace').checked; scheduleRefresh(); saveSoon(); });
  $('im-thin').checked = state.settings.image.thin !== false;
  $('im-thin').addEventListener('change', () => { state.settings.image.thin = $('im-thin').checked; scheduleRefresh(); saveSoon(); });
  for (const [id, key, def] of [['im-spur', 'spur', true], ['im-join', 'join', true], ['im-order', 'order', true]]) {
    $(id).checked = state.settings.image[key] !== false;
    $(id).addEventListener('change', () => { state.settings.image[key] = $(id).checked; scheduleRefresh(); saveSoon(); });
    void def;
  }
  if (state.settings.image.name) $('image-meta').textContent = `上次图片：${state.settings.image.name}（重新选择后可再次描线）`;
  $('jog-step').addEventListener('change', () => {});
  document.querySelectorAll('[data-jog]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!link?.connected) return log('串口未连接');
      const [dx, dy] = btn.dataset.jog.split(',').map(Number);
      const step = Number($('jog-step').value) || 1;
      await link.jog(dx * step, dy * step, state.settings.machine.jogSpeed);
    });
  });
  $('btn-zero').addEventListener('click', async () => {
    if (!link?.connected) return log('串口未连接');
    const err = await link.setZero();
    log(err ? `设为零点失败：${err}` : '已将当前位置设为工作原点（X0 Y0）');
  });
  $('btn-home').addEventListener('click', async () => {
    if (!link?.connected) return log('串口未连接');
    // 回原点 = 抬笔后移动到工作原点 X0 Y0；不自动发 $H，避免无限位开关机型执行归零搜索导致笔上下乱动 / ALARM:9
    await link.pen(penCommands(state.settings.machine).up);
    await new Promise((r) => setTimeout(r, 250));
    const err = await link.homeWork();
    if (err) log(`回原点失败：${err}`);
    else log('已抬笔并回到工作原点（X0 Y0）');
  });
  $('btn-pen-up').addEventListener('click', async () => { if (link?.connected) await link.pen(penCommands(state.settings.machine).up); });
  $('btn-pen-down').addEventListener('click', async () => { if (link?.connected) await link.pen(penCommands(state.settings.machine).down); });
  $('btn-pen-test').addEventListener('click', async () => {
    if (!link?.connected) { log('串口未连接'); return; }
    const steps = [
      ['M3 S1000（舵机 PWM 100% / 抬笔）', 'M3 S1000'],
      ['M5（主轴停 → S0 / 落笔）', 'M5'],
      ['M3 S500（舵机 PWM 50%）', 'M3 S500'],
      ['G0 Z10（Z 轴下压 10mm）', 'G0 Z10 F3000'],
      ['G0 Z0（Z 轴抬起，回到 0）', 'G0 Z0 F3000'],
      ['M3 S1000（恢复抬笔）', 'M3 S1000'],
    ];
    for (let i = 0; i < steps.length; i++) {
      const [label, cmd] = steps[i];
      log(`自检 ${i + 1}/${steps.length} → ${label}`);
      const err = await link.sendLine(cmd);
      if (err) log(`  ${cmd} → ${err}`);
      await new Promise((r) => setTimeout(r, 2500));
    }
    log('自检结束：M3/M5 那几步笔动了，还是 G0 Z 那两步笔动了？');
  });

  document.querySelectorAll('.rail-item[data-mode]').forEach((item) => {
    item.addEventListener('click', () => {
      document.querySelectorAll('.rail-item').forEach((i) => i.classList.remove('active'));
      item.classList.add('active');
      state.mode = item.dataset.mode;
      state.settings.mode = state.mode;
      showPanels(state.mode);
      saveSoon();
      refresh(true);
    });
  });

  window.addEventListener('resize', () => draw());
}

const FW_LABELS = {
  0: '步进脉冲 µs', 1: '步进空闲 ms', 2: '脉冲反转', 3: '方向反转', 4: '使能反转', 5: '限位反转',
  6: '对刀反转', 10: '状态掩码', 11: 'Junction 偏差', 12: '圆弧精度', 13: '英寸反馈',
  20: '软限位', 21: '硬限位', 22: '寻原点', 23: '寻原点方向', 24: '寻原点慢速', 25: '寻原点速度',
  26: '去抖 ms', 27: '原点停止距离', 30: '最大 S(抬笔角)', 31: '最小 S(落笔角)', 32: '激光模式',
  100: 'X 步/mm', 101: 'Y 步/mm', 102: 'Z 步/mm', 110: 'X 最大速度', 111: 'Y 最大速度',
  112: 'Z 最大速度', 120: 'X 加速度', 121: 'Y 加速度', 122: 'Z 加速度',
  130: 'X 行程', 131: 'Y 行程', 132: 'Z 行程',
};

function renderFirmware(cfg) {
  const box = $('fw-list');
  if (!box) return;
  if (!cfg || !cfg.length) { box.textContent = '未读取到参数'; return; }
  box.innerHTML = '';
  for (const { key, value } of cfg) {
    const row = document.createElement('div');
    row.className = 'fw-row';
    row.innerHTML = `<span class="fw-key">$${key}</span><span class="fw-label">${FW_LABELS[key] || ''}</span>
      <input type="number" step="any" value="${value}" />
      <button class="tool fw-apply">写入</button>`;
    row.querySelector('.fw-apply').addEventListener('click', async () => {
      const v = row.querySelector('input').value;
      if (!link?.connected) return log('串口未连接');
      const err = await link.sendLine(`$${key}=${v}`);
      log(err ? `$${key}=${v} → ${err}` : `$${key}=${v} 已写入`);
    });
    box.appendChild(row);
  }
}

async function saveProject() {
  const data = {
    version: 1,
    savedAt: new Date().toISOString(),
    mode: state.mode,
    settings: state.settings,
    vector: state.vector ? { kind: state.vectorKind, width: state.vector.width, height: state.vector.height, paths: state.vector.paths } : null,
  };
  const p = await window.api.project.save(data, 'opensong-project.json');
  if (p) toast(`工程已保存：${p.split('\\').pop()}`);
}

function stripUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined) out[k] = Array.isArray(v) ? v : v;
  return out;
}

function syncGridInputs() {
  const g = state.settings.grid;
  $('g-cols').value = g.cols;
  $('g-rows').value = g.rows;
  $('g-gapx').value = g.gapX;
  $('g-gapy').value = g.rowGapPct ?? 50;
  $('g-scale').value = g.fontScale;
  $('g-indent').value = g.indent ?? 2;
  $('g-title-center').checked = g.titleCenter !== false;
}

function applySettingsToUi() {
  for (const [id, path] of PAGE_FIELDS) $(id).value = getPath(state.settings.page, path);
  syncMachineInputs();
  $('p-align').value = state.settings.page.align;
  $('content').value = state.settings.content || '';
  const axes = state.settings.axes || AXES_DEFAULT;
  $('ax-pos').value = axes.pos;
  $('ax-revxy').checked = axes.revXY;
  $('ax-revx').checked = axes.revX;
  $('ax-revy').checked = axes.revY;
  syncGridInputs();
  $('t-data').value = state.settings.tableData || '';
  $('t-rows').value = state.settings.tableRows;
  $('t-scale').value = state.settings.tableScale;
  $('im-mode').value = state.settings.image.mode;
  $('im-lpm').value = state.settings.image.linesPerMm;
  $('im-dir').value = state.settings.image.direction;
  applyPenTypeUi(state.settings.machine.penType);
}

async function openProject() {
  const res = await window.api.project.open();
  if (!res) return;
  const d = res.data || {};
  if (d.settings) state.settings = { ...state.settings, ...d.settings };
  if (d.vector) { state.vector = d.vector; state.vectorKind = d.vector.kind || 'svg'; }
  state.mode = d.mode || 'text';
  document.querySelectorAll('.rail-item').forEach((i) => i.classList.toggle('active', i.dataset.mode === state.mode));
  showPanels(state.mode);
  applySettingsToUi();
  await refresh(true);
  toast(`工程已打开：${res.path.split('\\').pop()}`);
}

/* ---------------- 排版与绘制 ---------------- */
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => refresh(false), 180);
}

async function ensureGlyphs() {
  const text = state.mode === 'table' ? (state.settings.tableData || '') : (state.settings.content || '');
  const codes = [...new Set(Array.from(text).map((c) => c.codePointAt(0)))];

  const multi = state.settings.fontMulti || [];
  if (multi.length >= 2) {
    const pool = new Map();
    for (const path of multi) {
      const res = await window.api.fonts.glyphs(path, codes);
      const em = res.meta?.em || state.font?.em || 1;
      for (const [code, g] of Object.entries(res.glyphs)) {
        if (!g) continue;
        const list = pool.get(Number(code)) || [];
        list.push({ glyph: g, em, font: path });
        pool.set(Number(code), list);
      }
    }
    state.glyphPool = pool;
    return;
  }

  state.glyphPool = null;
  const missing = codes.filter((c) => !state.glyphs.has(c));
  if (!missing.length || !state.font) return;
  const res = await window.api.fonts.glyphs(state.font.path, missing);
  for (const [code, g] of Object.entries(res.glyphs)) {
    if (g) state.glyphs.set(Number(code), g);
  }
}

function makeResolver() {
  const multi = state.settings.fontMulti || [];
  if (multi.length < 2 || !state.glyphPool) return null;
  return (code, rnd) => {
    const arr = state.glyphPool.get(code);
    if (!arr || !arr.length) return null;
    return arr[Math.min(arr.length - 1, Math.floor(rnd() * arr.length))];
  };
}

async function refresh(refit) {
  if (state.mode === 'hand') {
    state.layout = buildHandLayout();
    state.pageIndex = 0;
    updateStats();
    updatePageLabel();
    if (refit) { state.view.fit = true; state.view.scale = 0; }
    draw();
    return;
  }
  if (state.mode === 'svg' || state.mode === 'dxf') {
    state.layout = buildVectorLayout();
    state.pageIndex = 0;
    updateStats();
    updatePageLabel();
    if (refit) { state.view.fit = true; state.view.scale = 0; }
    draw();
    return;
  }
  if (state.mode === 'image') {
    const layout = await buildImageLayout();
    if (!layout) return;
    state.layout = layout;
    $('im-note').textContent = state.image
      ? `描线完成：${state.layout.stats.strokes} 段 / ${state.layout.stats.points} 点｜阈值 ${state.layout.stats.threshold ?? '-'}｜${state.layout.stats.traceMs ?? 0} ms`
        + (state.layout.stats.strokes >= 4000 ? '｜已到 4000 段上限，建议提高阈值或加大简化 ε' : '')
      : '尚未选择图片';
    state.pageIndex = 0;
    updateStats();
    updatePageLabel();
    if (refit) { state.view.fit = true; state.view.scale = 0; }
    draw();
    return;
  }
  if (!state.font) { $('stage-hint').textContent = '未找到字库，请指定字库目录'; return; }
  await ensureGlyphs();
  const page = state.settings.page;
  const em = state.font.em;
  if (state.mode === 'grid') {
    state.layout = buildCellsLayout({ page, em, glyphs: state.glyphs, cells: {
      mode: 'grid', text: state.settings.content, align: 'center',
      cols: state.settings.grid.cols, rows: state.settings.grid.rows,
      gapX: state.settings.grid.gapX, rowGapRatio: (state.settings.grid.rowGapPct ?? 50) / 100,
      fontScale: state.settings.grid.fontScale, indent: state.settings.grid.indent ?? 2,
      titleCenter: state.settings.grid.titleCenter !== false,
    } });
  } else if (state.mode === 'table') {
    state.layout = buildCellsLayout({ page, em, glyphs: state.glyphs, cells: {
      mode: 'table', table: parseTable(state.settings.tableData), align: 'left',
      rows: state.settings.tableRows, fontScale: state.settings.tableScale,
    } });
  } else {
    state.layout = buildLayout({ page, text: state.settings.content, em, glyphs: state.glyphs, random: buildRandom(), resolve: makeResolver() });
  }
  state.pageIndex = Math.min(state.pageIndex, state.layout.pages.length - 1);
  updateStats();
  updatePageLabel();
  updateResumeUi();
  if (refit) { state.view.fit = true; state.view.scale = 0; }
  draw();
}

function currentStrokes(pageLayout) {
  let strokes = pageLayout.strokes;
  if (!strokes) {
    const items = pageLayout.items ? pageLayout.items : pageLayout.lines.flatMap((l) => l.items);
    strokes = [];
    for (const it of items) {
      for (const s of mapGlyph(it.glyph, it.ox, it.oy, it.scale, false, it)) strokes.push(s);
    }
  }
  return strokes.map((s) => pageTransform(s, state.settings.page, state.settings.page.rotate, state.settings.page.offsetX, state.settings.page.offsetY));
}

/* ---------------- 图片描线 ---------------- */
async function pickImage() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      await applyBitmap(bmp, file.name);
    } catch (e) {
      $('im-note').textContent = `读取失败：${e.message}`;
    }
  };
  input.click();
}

async function applyBitmap(bmp, name = '图片') {
  const maxSide = 600;
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx2 = canvas.getContext('2d');
  ctx2.fillStyle = '#ffffff';
  ctx2.fillRect(0, 0, w, h);
  ctx2.drawImage(bmp, 0, 0, w, h);
  state.image = { width: w, height: h, data: ctx2.getImageData(0, 0, w, h).data };
  state.imageId = (state.imageId || 0) + 1;
  state.imageBg = canvas.toDataURL('image/jpeg', 0.6);
  state.settings.image.name = name;
  $('image-meta').textContent = `${name}｜${w}×${h}px`;
  state.mode = 'image';
  document.querySelectorAll('.rail-item').forEach((i) => i.classList.toggle('active', i.dataset.mode === 'image'));
  showPanels('image');
  saveSoon();
  await refresh(true);
}

// 调试入口：给自动化测试用（不影响正常流程）
window.__debugLoadImage = async (dataUrl, name) => {
  const img = new Image();
  img.src = dataUrl;
  if (img.decode) await img.decode();
  const bmp = await createImageBitmap(img);
  await applyBitmap(bmp, name || 'test.png');
  return state.layout.stats;
};

function buildVectorLayout() {
  const page = state.settings.page;
  const box = {
    x: page.margin.left,
    y: page.margin.top,
    w: page.width - page.margin.left - page.margin.right,
    h: page.height - page.margin.top - page.margin.bottom,
  };
  const v = state.vector;
  if (!v || !v.paths.length) {
    return { pages: [{ strokes: [] }], stats: { pages: 1, lines: 0, chars: 0, strokes: 0, points: 0, missing: [] }, bg: null };
  }
  const opts = state.settings[state.vectorKind] || {};
  const pct = opts.scale ?? 100;
  const mm = fitPaths(v.paths, v.width || 1, v.height || 1, box, { scalePct: pct });
  const points = v.paths.reduce((n, p) => n + p.length, 0);
  return {
    pages: [{ strokes: mm }],
    stats: {
      pages: 1, lines: 0, chars: 0,
      strokes: mm.length, points,
      missing: [],
      traceMs: 0, threshold: null,
    },
    bg: null,
  };
}

async function applyVectorText(kind, text, name) {
  let res;
  if (kind === 'svg') {
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
    const shapes = [];
    const walk = (el, m) => {
      if (!el || !el.tagName) return;
      const t = el.getAttribute && el.getAttribute('transform');
      const mm = t ? composeMatrix(m, parseTransform(t)) : m;
      const style = (el.getAttribute && (el.getAttribute('style') || '')) || '';
      const hidden = (el.getAttribute && el.getAttribute('display') === 'none') || style.includes('display:none');
      const tag = el.tagName.toLowerCase();
      if (!hidden && SHAPES.has(tag)) {
        shapes.push({
          tag,
          attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
          matrix: mm,
        });
      }
      for (const c of el.children || []) walk(c, mm);
    };
    walk(doc.documentElement, [1, 0, 0, 1, 0, 0]);
    const shapeRes = shapesToPaths(shapes);

    // <text>：栅格化后交给 potrace 转成轮廓路径
    const textEls = [...doc.querySelectorAll('text')];
    let textPaths = [];
    if (textEls.length) {
      const vbAttr = (doc.documentElement.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number);
      const vw = vbAttr[2] || 800;
      const vh = vbAttr[3] || 600;
      const vx = vbAttr[0] || 0;
      const vy = vbAttr[1] || 0;
      const S = 3;
      const cw = Math.max(64, Math.round(vw * S));
      const ch = Math.max(64, Math.round(vh * S));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const tc = canvas.getContext('2d');
      tc.fillStyle = '#ffffff';
      tc.fillRect(0, 0, cw, ch);
      tc.fillStyle = '#000000';
      tc.textBaseline = 'alphabetic';
      let drew = false;
      for (const el of textEls) {
        const fill = el.getAttribute('fill');
        if (fill === 'none' || el.getAttribute('display') === 'none') continue;
        const x = Number(el.getAttribute('x') || 0) - vx;
        const y = Number(el.getAttribute('y') || 0) - vy;
        const fs = Number(el.getAttribute('font-size') || 16);
        const fam = el.getAttribute('font-family') || 'sans-serif';
        const anchor = el.getAttribute('text-anchor') || 'start';
        const weight = el.getAttribute('font-weight') || 'normal';
        tc.font = `${weight} ${fs * S}px ${fam}`;
        tc.textAlign = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
        tc.fillText(el.textContent || '', x * S, y * S);
        drew = true;
      }
      if (drew) {
        const imgData = tc.getImageData(0, 0, cw, ch);
        const res2 = await window.api.trace({
          width: cw, height: ch, data: imgData.data,
          opt: { mode: 'outline', usePotrace: true, threshold: 128 },
        });
        if (res2 && res2.paths) {
          textPaths = res2.paths.map((p) => p.map(([px, py]) => [px / S + vx, py / S + vy]));
        }
      }
    }

    const all = [...shapeRes.paths, ...textPaths];
    if (!all.length) throw new Error('未找到可用的图形元素');
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of all) for (const [x, y] of p) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    res = {
      width: maxX - minX,
      height: maxY - minY,
      paths: all.map((p) => p.map(([x, y]) => [x - minX, y - minY])),
    };
  } else {
    res = normalizeDxf(parseDxf(text));
    if (!res.paths.length) throw new Error('未找到可用的 DXF 实体');
  }
  state.vector = res;
  state.vectorKind = kind;
  state.settings[kind].name = name;
  state.mode = kind;
  document.querySelectorAll('.rail-item').forEach((i) => i.classList.toggle('active', i.dataset.mode === kind));
  showPanels(kind);
  const meta = $(kind === 'svg' ? 'svg-meta' : 'dxf-meta');
  if (meta) meta.textContent = `${name}｜${res.paths.length} 段｜${Math.round(res.width)}×${Math.round(res.height)} 单位`;
  saveSoon();
  await refresh(true);
  return state.layout.stats;
}

async function pickVector(kind) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = kind === 'svg' ? '.svg,image/svg+xml' : '.dxf';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      await applyVectorText(kind, await file.text(), file.name);
    } catch (e) {
      const meta = $(kind === 'svg' ? 'svg-meta' : 'dxf-meta');
      if (meta) meta.textContent = `读取失败：${e.message || e}`;
    }
  };
  input.click();
}

window.__debugHand = (strokes) => {
  state.hand.strokes = strokes;
  state.mode = 'hand';
  document.querySelectorAll('.rail-item').forEach((i) => i.classList.toggle('active', i.dataset.mode === 'hand'));
  showPanels('hand');
  return refresh(true).then(() => state.layout.stats);
};
window.__debugLoadSvg = (text, name) => applyVectorText('svg', text, name || 'test.svg');
window.__debugLoadDxf = (text, name) => applyVectorText('dxf', text, name || 'test.dxf');

const traceCache = new Map();
let traceSeq = 0;

function setTraceBusy(on, text) {
  const el = $("busy");
  if (!el) return;
  el.hidden = !on;
  if (text) el.textContent = text;
}

async function buildImageLayout() {
  const page = state.settings.page;
  const box = {
    x: page.margin.left,
    y: page.margin.top,
    w: page.width - page.margin.left - page.margin.right,
    h: page.height - page.margin.top - page.margin.bottom,
  };
  const img = state.image;
  if (!img) {
    return {
      pages: [{ strokes: [] }],
      stats: { pages: 1, lines: 0, chars: 0, strokes: 0, points: 0, missing: [] },
      bg: null,
    };
  }
  const opts = state.settings.image;
  const fitMode = opts.fitMode || 'physical';
  const pct = opts.scale ?? 100;
  const scaleMm = fitMode === 'physical'
    ? (25.4 / 96) * (pct / 100)
    : Math.min(box.w / img.width, box.h / img.height) * (pct / 100);
  const linesPerMm = Math.max(0.5, opts.linesPerMm ?? 3);
  const stepPx = opts.mode === 'fill'
    ? scanStepPx(linesPerMm, 96)
    : Math.max(1, Math.round((1 / linesPerMm) / Math.max(0.0001, scaleMm)));
  const key = [state.imageId, opts.mode, opts.threshold, opts.invert ? 1 : 0,
    opts.thin ? 1 : 0, opts.eps, opts.smooth, opts.spur ? 1 : 0,
    opts.join ? 1 : 0, opts.order ? 1 : 0, opts.scale, opts.minLen,
    opts.usePotrace !== false ? 1 : 0,
    linesPerMm, opts.direction || "h", fitMode].join("|");
  let res = traceCache.get(key);
  const token = ++traceSeq;
  if (!res) {
    setTraceBusy(true, "描线中…");
    try {
      window.__lastOpt = {
        mode: opts.mode, threshold: opts.threshold, join: opts.join === true ? 1 : 0,
        step: stepPx, usePotrace: opts.usePotrace !== false,
      };
      res = await window.api.trace({
        width: img.width,
        height: img.height,
        data: img.data,
        opt: {
          mode: opts.mode,
          threshold: opts.threshold,
          invert: opts.invert,
          thin: opts.thin !== false,
          eps: opts.eps,
          smooth: opts.smooth,
          spur: opts.spur === false ? 0 : 1,
          join: opts.join === false ? 0 : 1.5,
          order: opts.order !== false,
          minLen: opts.minLen ?? 4,
          usePotrace: opts.usePotrace !== false,
          turdsize: 2,
          step: stepPx,
          direction: opts.direction === "v" ? "v" : "h",
          minRun: 2,
        },
      });
    } catch (e) {
      setTraceBusy(false);
      $("im-note").textContent = `描线失败：${e.message || e}`;
      return null;
    }
    if (token !== traceSeq) return null;           // 期间又改了参数，丢弃这次结果
    setTraceBusy(false);
    traceCache.set(key, res);
    if (traceCache.size > 8) traceCache.delete(traceCache.keys().next().value);
  }
  const scale = scaleMm;
  const mm = fitMode === 'physical'
    ? mapPhysical(res.paths, 96, pct, box.x, box.y)
    : fitPaths(res.paths, img.width, img.height, box, { scalePct: pct });
  const points = res.paths.reduce((n, p) => n + p.length, 0);
  const bg = {
    url: state.imageBg,
    x: fitMode === 'physical' ? box.x : box.x + (box.w - img.width * scale) / 2,
    y: fitMode === 'physical' ? box.y : box.y + (box.h - img.height * scale) / 2,
    w: img.width * scale,
    h: img.height * scale,
  };
  return {
    pages: [{ strokes: mm }],
    stats: {
      pages: 1, lines: 0, chars: 0,
      strokes: mm.length, points,
      missing: [],
      traceMs: res.ms ?? 0,
      threshold: res.threshold,
    },
    bg,
  };
}

function fitView() {
  const page = state.settings.page;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const scale = Math.min((w - 90) / page.width, (h - 90) / page.height);
  state.view.scale = Math.max(0.2, scale);
  state.view.ox = (w - page.width * state.view.scale) / 2;
  state.view.oy = (h - page.height * state.view.scale) / 2;
  state.view.fit = true;
  $('zoom-label').textContent = '适应';
}

function zoomBy(factor, cx, cy) {
  const v = state.view;
  if (!v.scale) fitView();
  const px = cx ?? canvas.clientWidth / 2;
  const py = cy ?? canvas.clientHeight / 2;
  const mmX = (px - v.ox) / v.scale;
  const mmY = (py - v.oy) / v.scale;
  v.scale = Math.min(60, Math.max(0.4, v.scale * factor));
  v.ox = px - mmX * v.scale;
  v.oy = py - mmY * v.scale;
  v.fit = false;
  $('zoom-label').textContent = `${Math.round((v.scale / (Math.min((canvas.clientWidth - 90) / state.settings.page.width, (canvas.clientHeight - 90) / state.settings.page.height))) * 100)}%`;
  draw();
}

function draw() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    render();
  });
}

function render() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  if (!state.view.scale || state.view.fit) fitView();
  const v = state.view;
  const page = state.settings.page;
  const pw = page.width * v.scale;
  const ph = page.height * v.scale;

  // 纸张：浅色界面用更轻的投影与边框，纸面颜色可由皮肤 --sheet 指定
  const theme = THEMES[state.settings.skin] || THEMES[DEFAULT_SKIN];
  const lightUi = theme.mode === 'light';
  ctx.save();
  ctx.shadowColor = lightUi ? 'rgba(15, 23, 42, 0.14)' : 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = lightUi ? 22 : 28;
  ctx.shadowOffsetY = lightUi ? 6 : 10;
  ctx.fillStyle = theme.vars['--sheet'] || '#f6f2e8';
  ctx.fillRect(v.ox, v.oy, pw, ph);
  ctx.restore();
  ctx.strokeStyle = lightUi ? 'rgba(15, 23, 42, 0.12)' : 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(v.ox + 0.5, v.oy + 0.5, pw - 1, ph - 1);

  const box = pageBox(page);

  // 图片模式的底图（淡显，方便对照描线结果）
  if (state.mode === 'image' && state.layout?.bg?.url) {
    const bg = state.layout.bg;
    if (!state.bgImg || state.bgUrl !== bg.url) {
      state.bgUrl = bg.url;
      state.bgImg = new Image();
      state.bgImg.onload = () => draw();
      state.bgImg.src = bg.url;
    }
    if (state.bgImg.complete) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.drawImage(state.bgImg, v.ox + bg.x * v.scale, v.oy + bg.y * v.scale, bg.w * v.scale, bg.h * v.scale);
      ctx.restore();
    }
  }
  // 边距参考线
  ctx.save();
  ctx.strokeStyle = 'rgba(40,60,80,0.18)';
  ctx.setLineDash([6, 6]);
  ctx.strokeRect(v.ox + box.left * v.scale, v.oy + box.top * v.scale,
    box.usableWidth * v.scale, box.usableHeight * v.scale);
  ctx.restore();

  // 笔记横线
  if (state.mode === 'note') {    const lh = lineHeightOf(page);
    ctx.strokeStyle = 'rgba(70,110,160,0.35)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= page.lineCount; i++) {
      const y = v.oy + (box.top + i * lh - (page.lineGap || 0) * 0) * v.scale;
      if (y > v.oy + box.top * v.scale && y < v.oy + (box.top + box.usableHeight) * v.scale) {
        ctx.beginPath(); ctx.moveTo(v.ox + box.left * v.scale, y); ctx.lineTo(v.ox + (box.left + box.usableWidth) * v.scale, y); ctx.stroke();
      }
    }
  }

  // 单元格参考线（格子 / 表格）：共享边只画一次，避免相邻格子重复描边变粗
  const pageCells = state.layout?.pages[state.pageIndex]?.cells;
  if (pageCells?.length) {
    ctx.save();
    ctx.strokeStyle = 'rgba(70, 110, 160, 0.32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    const seen = new Set();
    const seg = (x1, y1, x2, y2) => {
      const k = `${Math.round(x1)},${Math.round(y1)},${Math.round(x2)},${Math.round(y2)}`;
      if (seen.has(k)) return;
      seen.add(k);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
    };
    for (const c of pageCells) {
      const x1 = v.ox + c.x * v.scale;
      const y1 = v.oy + c.y * v.scale;
      const x2 = x1 + c.w * v.scale;
      const y2 = y1 + c.h * v.scale;
      seg(x1, y1, x2, y1);
      seg(x2, y1, x2, y2);
      seg(x1, y2, x2, y2);
      seg(x1, y1, x1, y2);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 笔画
  const pl = state.layout?.pages[state.pageIndex];
  if (pl) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(v.ox, v.oy, pw, ph);
    ctx.clip();
    ctx.strokeStyle = 'rgba(26,30,36,0.92)';
    ctx.lineWidth = Math.max(1, Math.min(3, 0.35 * v.scale));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    for (const s of currentStrokes(pl)) {
      ctx.beginPath();
      for (let i = 0; i < s.length; i++) {
        const X = v.ox + s[i].x * v.scale;
        const Y = v.oy + s[i].y * v.scale;
        if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  if (state.mode === 'hand' && state.hand.current) {
    ctx.save();
    ctx.strokeStyle = 'rgba(26,30,36,0.92)';
    ctx.lineWidth = Math.max(1, Math.min(3, 0.35 * v.scale));
    ctx.beginPath();
    const cur = state.hand.current;
    for (let i = 0; i < cur.length; i++) {
      const X = v.ox + cur[i].x * v.scale;
      const Y = v.oy + cur[i].y * v.scale;
      if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.stroke();
    ctx.restore();
  }

  $('stage-hint').style.display = pl ? 'none' : 'block';
}

function updatePageLabel() {
  const n = state.layout?.pages.length || 1;
  $('page-label').textContent = `${state.pageIndex + 1} / ${n}`;
}

function updateStats() {
  const st = state.layout.stats;
  const perPage = state.layout.pages.map((p) => currentStrokes(p));
  const len = perPage.reduce((n, s) => n + strokeLength(s) / 1000, 0);
  const machine = state.settings.machine;
  const minutes = (len * 1000) / Math.max(1, machine.feed) + st.strokes * ((machine.toolOnDelay || 0) + (machine.toolOffDelay || 0)) / 60;
  $('st-pages').textContent = st.pages;
  $('st-lines').textContent = st.lines;
  $('st-chars').textContent = st.chars;
  $('st-strokes').textContent = st.strokes;
  $('st-length').textContent = len.toFixed(2);
  $('st-time').textContent = minutes.toFixed(1);
  $('st-missing').textContent = st.missing.length ? `缺字 ${st.missing.length}：${st.missing.slice(0, 12).join('')}` : '';
  const page = state.settings.page;
  $('paper-label').textContent = `${page.width}×${page.height} mm · ${page.lineCount} 行 · F${machine.feed}`;
}

/* ---------------- G-code / 任务 ---------------- */
function hashText(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}

function contentSignature() {
  return hashText(JSON.stringify({
    page: state.settings.page,
    machine: { feed: state.settings.machine.feed, penType: state.settings.machine.penType, zUp: state.settings.machine.zUp, zDown: state.settings.machine.zDown },
    content: state.settings.content,
    mode: state.mode,
    font: state.font?.path,
    grid: state.settings.grid,
    table: state.settings.tableData,
    image: state.settings.image.name,
    svg: state.settings.svg.name,
    dxf: state.settings.dxf.name,
    vector: state.vector ? state.vector.paths.length : 0,
    hand: state.hand.strokes.length,
  }));
}

function buildProgram(startStroke = 0) {
  const page = state.settings.page;
  const axes = state.settings.axes || AXES_DEFAULT;
  let idx = 0;
  const pages = state.layout.pages.map((p) => {
    const strokes = currentStrokes(p).filter(() => idx++ >= startStroke);
    return applyAxes(strokes, page.width, page.height, axes);
  });
  return buildGcode({ pages, machine: state.settings.machine });
}

function updateResumeUi() {
  const r = state.settings.resume;
  const btn = $('btn-resume');
  if (!btn) return;
  if (r && r.at && Date.now() - r.at > 8 * 3600 * 1000) {
    delete state.settings.resume;
    saveSoon();
  }
  const cur = state.settings.resume;
  const sig = contentSignature();
  const valid = cur && cur.hash === sig && cur.strokesDone > 0 && cur.strokesDone < (cur.total || 1e9);
  btn.disabled = !valid;
  btn.textContent = valid ? `继续书写（第 ${cur.strokesDone + 1} 笔起）` : '继续书写';
}

async function exportGcode() {
  const program = buildProgram();
  const path = await window.api.file.saveGcode(program.text, 'opensong.nc');
  if (path) $('job-info').textContent = `已导出 ${path}（${program.stats.strokes} 笔画，${program.stats.estMinutes.toFixed(1)} 分钟）`;
}

async function startJob(startStroke = 0) {
  if (!link?.connected) { log('请先在「机器」面板连接串口'); return; }
  if (state.job.running) return;
  if (link.alarm || link.lastStatus?.state?.startsWith('Alarm')) {
    log('机器处于 Alarm，尝试解锁 $X');
    const err = await link.unlock().catch(() => 'err');
    if (err) { toast('机器仍锁定，请点「解除 Alarm」或手动 $X'); return; }
    await new Promise((r) => setTimeout(r, 300));
    if (link.lastStatus?.state?.startsWith('Alarm')) { toast('解锁失败，机器仍锁定'); return; }
  }
  const axisUp = penCommands(state.settings.machine).up;

  if (startStroke === 0) {
    // 开写前先抬笔，避免带笔下移
    await link.pen(axisUp);
    await new Promise((r) => setTimeout(r, 300));
    delete state.settings.resume;
    saveSoon();
  }

  const program = buildProgram(startStroke);
  const sig = contentSignature();
  const strokeMap = program.stats.strokeMap || [];
  const totalStrokes = startStroke + program.stats.strokes;
  state.job = { running: true, total: program.lines.length, done: 0 };
  toggleJobButtons(true);
  $('job-info').textContent = startStroke ? `续写中（从第 ${startStroke + 1} 笔）…` : '书写中…';

  await link.runJob(program.lines, (done, total, err) => {
    state.job.done = done;
    const strokeDone = strokeMap[Math.min(done, strokeMap.length - 1)];
    state.job.strokeDone = Number.isFinite(strokeDone) ? startStroke + strokeDone : startStroke;
    if (err) { log(`${done} → ${err}`); return; }
    $('job-info').textContent = `书写中 ${Math.round((done / total) * 100)}%（${done}/${total}）`;
  }).then((res) => {
    const doneStrokes = res.aborted || res.errorCount
      ? (state.job.strokeDone || startStroke)
      : totalStrokes;
    if (doneStrokes > startStroke && doneStrokes < totalStrokes) {
      state.settings.resume = { hash: sig, strokesDone: doneStrokes, total: totalStrokes, at: Date.now() };
      saveSoon();
      $('job-info').textContent = `已停止在第 ${doneStrokes + 1}/${totalStrokes} 笔，可点「继续书写」`;
    } else if (res.aborted) {
      $('job-info').textContent = '已停止';
    } else {
      delete state.settings.resume;
      saveSoon();
      $('job-info').textContent = res.errorCount
        ? `完成，${res.errorCount} 条被固件拒绝（见日志）`
        : `完成（${res.completed}/${res.total} 行）`;
    }
    updateResumeUi();
  });
  state.job.running = false;
  toggleJobButtons(false);
}

function toggleJobButtons(running) {
  $('btn-start').disabled = running;
  $('btn-pause').disabled = !running;
  $('btn-stop').disabled = !running;
  if (!running) { $('btn-pause').textContent = '暂停'; delete $('btn-pause').dataset.state; }
}

/* ---------------- 串口 ---------------- */
function log(msg) {
  const el = $('serial-log');
  el.textContent += `${new Date().toLocaleTimeString()}  ${msg}\n`;
  el.scrollTop = el.scrollHeight;
}

async function refreshPorts() {
  const ports = await window.api.ports.list();
  const sel = $('serial-port');
  sel.innerHTML = ports.length
    ? ports.map((p) => `<option>${p}</option>`).join('')
    : '<option value="">未发现串口</option>';
  if (state.settings.lastPort && ports.includes(state.settings.lastPort)) sel.value = state.settings.lastPort;
}

async function toggleConnect() {
  if (link?.connected) {
    await link.disconnect();
    setConn(false);
    log('已断开');
    return;
  }
  try {
    link = new GrblLink({
      connect: (on) => setConn(on),
      status: (st) => {
        window.__lastStatus = st;
        $('m-state').textContent = st.state;
        $('m-pos').textContent = st.mpos ? st.mpos.map((n) => n.toFixed(2)).join(', ') : '—';
      },
      line: (l) => {
        window.__lines = (window.__lines || 0) + 1;
        if (!l.startsWith('<') && l !== 'ok' && !l.startsWith('Grbl') && !l.startsWith('[')) log(l);
      },
      notice: (n) => log(n),
      alarm: (line) => {
        log(`ALARM：${line}（作业已中止）`);
        toast('机器报警，已中止；点「解除 Alarm」恢复');
        toggleJobButtons(false);
      },
      raw: (l) => { (window.__raw ||= []).push(l); if (window.__raw.length > 300) window.__raw.shift(); window.api.log?.(`RX ${l}`); },
      tx: (t) => { if (t !== '⏎' && t !== '?') window.api.log?.(`TX ${t}`); },
    });
    await window.api.serial?.setDesired?.($('serial-port').value);
    state.settings.lastPort = $('serial-port').value;
    saveSoon();
    await link.connect($('serial-baud').value);
    log('已连接，已发送软复位');
    await new Promise((r) => setTimeout(r, 1800));
    link.queryStatus();
    await new Promise((r) => setTimeout(r, 300));
    if (link.lastStatus?.state?.startsWith('Alarm') || link.alarm) {
      log('机器处于 Alarm，自动解锁 $X');
      await link.unlock().catch(() => {});
      await new Promise((r) => setTimeout(r, 300));
    }
    let cfg = await link.readSettings().catch(() => []);
    if (!cfg.length) {
      await new Promise((r) => setTimeout(r, 1200));
      cfg = await link.readSettings().catch(() => []);
    }
    state.fw = Object.fromEntries(cfg.map((c) => [`$${c.key}`, c.value]));
    window.__fwDbg = { count: cfg.length, keys: Object.keys(state.fw).slice(0, 8) };
    renderFirmware(cfg);
    if (state.fw.$22 !== undefined) {
      log(`固件参数已读取（${cfg.length} 项）：$30=${state.fw.$30} $31=${state.fw.$31} $100=${state.fw.$100} $101=${state.fw.$101} $110=${state.fw.$110} $22=${state.fw.$22}`);
    }
    $('btn-connect').textContent = '断开';
  } catch (e) {
    log(`连接失败：${e.message || e}`);
  }
}

function setConn(on) {
  $('conn-chip').classList.toggle('online', on);
  $('conn-text').textContent = on ? '已连接' : '未连接';
  $('btn-connect').textContent = on ? '断开' : '连接';
  if (!on) { $('m-state').textContent = '—'; $('m-pos').textContent = '—'; }
}

/* ---------------- 工具 ---------------- */
let saveTimer = null;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.api.settings.save(state.settings), 400);
}

init().catch((e) => { $('stage-hint').textContent = `启动失败：${e.message}`; console.error(e); });
