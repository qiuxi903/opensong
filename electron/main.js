import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listFonts, getGlyphs } from '../src/main/font-service.js';
import { listPorts } from '../src/main/serial-ports.js';
import { traceImage, toGray, binarize, scanExact, joinSegments } from '../src/core/trace.js';
import { findPotrace, vectorizeMask } from '../src/main/potrace.js';
import { parseWorkbook, rowsToTsv } from '../src/main/xlsx.js';
import { buildSettingsZip, readSettingsZip } from '../src/main/settings-zip.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');

const REF_FONTS = path.join(ROOT, 'reference', 'pack', 'app', 'gcodeFonts');
const DEFAULT_SETTINGS = {
  fontsDir: fs.existsSync(REF_FONTS) ? REF_FONTS : path.join(ROOT, 'fonts'),
  lastFont: '',
  fontMulti: [],
  page: {
    width: 155, height: 230,
    margin: { top: 4, right: 0, bottom: 0, left: 0 },
    lineCount: 23, lineGap: 0, lineGapOffset: 0, fontSize: 95, baseLine: 75,
    space: 1, align: 'center', rotate: 0, offsetX: 0, offsetY: 0,
  },
  machine: {
    name: '默认 Grbl', type: 'grbl', firmware: 'grbl', penType: 'stepper',
    feed: 3000, jogSpeed: 3000, toolOnDelay: 0.05, toolOffDelay: 0,
    servoUp: 1000, servoDown: 0, laserPower: 1000,
    penUpMM: 0, penDownMM: 2, fanSpeed: 255,
    zUp: 0, zDown: 5, zSpeed: 3000, startGcode: '', endGcode: '',
  },
  content: '',
  mode: 'text',
  axes: { pos: 'LeftUp', revXY: false, revX: false, revY: false },
  fontRandom: {
    on: false, seed: 1,
    fontSize: [1, 1], space: [1, 1], rotate: 0,
    xScale: [1, 1], yScale: [1, 1], y: 0, firstPos: 0,
  },
  svg: { scale: 100, name: '' },
  dxf: { scale: 100, name: '' },
  image: { mode: 'fill', threshold: 153, eps: 1.2, smooth: 2, scale: 100, invert: false, thin: true, spur: true, join: true, order: true, minLen: 4, linesPerMm: 3, direction: 'h', fitMode: 'physical', name: '' },
  grid: { cols: 19, rows: 19, gapX: 0, rowGapPct: 50, fontScale: 80, indent: 2, titleCenter: true },
  tableData: '',
  tableRows: 20,
  tableScale: 60,
  skin: 'clean',
  darkSkin: 'obsidian',
  lightSkin: 'clean',
  uiDefaultLight: true,
};

const SKIN_PAPER = {
  clean: '#f6f7f9', obsidian: '#0d0e10', slate: '#0d1117', pine: '#0d1210',
  paper: '#ebe7de', porcelain: '#e9edf2',
};

// 内置 CH340/CH341 USB 串口驱动：安装器与便携包均放在 resources/drivers 下
function driverExePath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'drivers', 'CH340-driver.exe'),
    path.join(ROOT, 'resources', 'drivers', 'CH340-driver.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(SETTINGS_FILE(), 'utf8');
    const saved = JSON.parse(raw);
    if (!saved.fontsDir || !fs.existsSync(saved.fontsDir)) {
      saved.fontsDir = DEFAULT_SETTINGS.fontsDir;
    }
    const merged = {
      ...DEFAULT_SETTINGS,
      ...saved,
      page: { ...DEFAULT_SETTINGS.page, ...(saved.page || {}) },
      machine: { ...DEFAULT_SETTINGS.machine, ...(saved.machine || {}) },
      axes: { ...DEFAULT_SETTINGS.axes, ...(saved.axes || {}) },
      grid: { ...DEFAULT_SETTINGS.grid, ...(saved.grid || {}) },
      fontRandom: { ...DEFAULT_SETTINGS.fontRandom, ...(saved.fontRandom || {}) },
      image: { ...DEFAULT_SETTINGS.image, ...(saved.image || {}) },
      svg: { ...DEFAULT_SETTINGS.svg, ...(saved.svg || {}) },
      dxf: { ...DEFAULT_SETTINGS.dxf, ...(saved.dxf || {}) },
    };
    // 旧版默认是深色主题；升级到极简亮色默认时迁移一次，之后仍尊重用户手动选择
    if (!saved.uiDefaultLight) {
      merged.skin = 'clean';
      merged.lightSkin = 'clean';
      merged.uiDefaultLight = true;
    }
    // 方格作文本适配：迁移一次为 19×19 作文本格（正方格 + 50% 行间距 + 首行标题居中）
    if (!saved.gridComposition) {
      merged.grid = { ...merged.grid, cols: 19, rows: 19, gapX: 0, rowGapPct: 50, fontScale: 80, indent: 2, titleCenter: true };
      merged.gridComposition = true;
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function saveSettings(patch) {
  const merged = { ...loadSettings(), ...patch };
  fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true });
  fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

let desiredPort = '';

function wireSerialPermissions(ses) {
  ses.on('select-serial-port', (event, portList, webContents, callback) => {
    event.preventDefault();
    const match = portList.find((p) => p.portName === desiredPort || p.displayName === desiredPort);
    callback((match || portList[0])?.portId || '');
  });
  ses.setPermissionCheckHandler((wc, permission) => permission === 'serial');
  ses.setDevicePermissionHandler((details) => details.deviceType === 'serial');
}

function createWindow() {
  const shotMode = !!process.env.SHOT_PATH;
  const win = new BrowserWindow({
    width: Number(process.env.SHOT_WIDTH || 1480),
    height: Number(process.env.SHOT_HEIGHT || 940),
    minWidth: 880,
    minHeight: 640,
    backgroundColor: SKIN_PAPER[loadSettings().skin] || '#f6f7f9',
    title: 'OpenSong 书写机',
    autoHideMenuBar: true,
    show: !shotMode,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      offscreen: shotMode,
    },
  });
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  if (process.env.AUTO_TEST) {
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 2500));
      const port = process.env.AUTO_TEST;
      const pt = await win.webContents.executeJavaScript(`(async () => {
        document.querySelector('.inspector').scrollTop = 100000;
        const sel = document.getElementById('serial-port');
        sel.value = ${JSON.stringify(port)};
        sel.dispatchEvent(new Event('change'));
        await new Promise(r => setTimeout(r, 400));
        const b = document.getElementById('btn-connect').getBoundingClientRect();
        return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) };
      })()`);
      console.log('click at', pt);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: pt.x, y: pt.y });
      win.webContents.sendInputEvent({ type: 'mouseDown', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      win.webContents.sendInputEvent({ type: 'mouseUp', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await new Promise((r) => setTimeout(r, 7000));
      const state = await win.webContents.executeJavaScript(`JSON.stringify({ lines: window.__lines || 0, last: window.__lastStatus || null, state: document.getElementById('m-state').textContent, conn: document.getElementById('conn-text').textContent, raw: (window.__raw||[]).slice(-40), fw: window.__fwDbg || null, log: document.getElementById("serial-log").textContent.slice(-260) })`);
      console.log('machine state:', state);
      if (process.env.SHOT_PATH) {
        await win.webContents.executeJavaScript(`document.getElementById('serial-log').scrollTop = 1e6; true`);
        await new Promise((r) => setTimeout(r, 300));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.SHOT_PATH, img.toPNG());
      }
      app.quit();
    });
  }
  if (process.env.SHOT_PATH) {
    win.webContents.on('console-message', (_e, level, msg) => console.log(`[renderer:${level}] ${msg}`));
    win.webContents.once('did-finish-load', async () => {
      await new Promise((r) => setTimeout(r, 3500));
      if (process.env.SHOT_SCROLL) {
        await win.webContents.executeJavaScript(
          `document.querySelector('.inspector').scrollTop = 100000; true`);
        await new Promise((r) => setTimeout(r, 400));
      }
      if (process.env.SHOT_JS) {
        try {
          const r = await win.webContents.executeJavaScript(process.env.SHOT_JS);
          console.log('SHOT_JS result:', String(r).slice(0, 300));
        } catch (e) {
          console.log('SHOT_JS error:', e.message || e);
        }
        await new Promise((r) => setTimeout(r, 900));
      }
      const img = await win.webContents.capturePage();
      const size = img.getSize();
      console.log(`capture size ${size.width}x${size.height}`);
      fs.writeFileSync(process.env.SHOT_PATH, img.toPNG());
      app.quit();
    });
  }
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  return win;
}

app.whenReady().then(() => {
  ipcMain.handle('settings:load', () => loadSettings());
  ipcMain.handle('settings:save', (_e, patch) => saveSettings(patch));

  ipcMain.handle('fonts:list', (_e, dir) => {
    const target = dir || loadSettings().fontsDir;
    return { dir: target, fonts: listFonts(target) };
  });

  ipcMain.handle('fonts:glyphs', (_e, { fontPath, codes }) => getGlyphs(fontPath, codes));

  ipcMain.handle('fonts:pick-dir', async () => {
    const res = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (res.canceled) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('file:save-gcode', async (_e, { text, name }) => {
    const res = await dialog.showSaveDialog({
      title: '导出 G-code',
      defaultPath: name || 'opensong.nc',
      filters: [{ name: 'G-code', extensions: ['nc', 'gcode', 'txt'] }],
    });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, text, 'utf8');
    return res.filePath;
  });

  ipcMain.handle('project:save', async (_e, { data, name }) => {
    const res = await dialog.showSaveDialog({
      title: '保存工程',
      defaultPath: name || 'opensong-project.json',
      filters: [{ name: 'OpenSong 工程', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, JSON.stringify(data, null, 1), 'utf8');
    return res.filePath;
  });

  ipcMain.handle('project:open', async () => {
    const res = await dialog.showOpenDialog({
      title: '打开工程',
      properties: ['openFile'],
      filters: [{ name: 'OpenSong 工程', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const p = res.filePaths[0];
    return { path: p, data: JSON.parse(fs.readFileSync(p, 'utf8')) };
  });

  ipcMain.handle('file:save-gcode-fast', (_e, { text, filePath }) => {
    fs.writeFileSync(filePath, text, 'utf8');
    return filePath;
  });

  ipcMain.handle('trace:run', (_e, { width, height, data, opt }) => {
    const img = { width, height, data: new Uint8ClampedArray(data) };
    const o = opt || {};
    const t0 = Date.now();
    // outline：只要 potrace 多边形（SVG <text> 等栅格转矢量）
    if (o.mode === 'outline' && o.usePotrace !== false) {
      const exe = findPotrace(ROOT);
      if (exe) {
        const gray = toGray(img);
        const threshold = Number.isFinite(o.threshold) && o.threshold > 0 ? o.threshold : 128;
        const mask = binarize(gray, width, height, threshold, !!o.invert);
        const { polys } = vectorizeMask(exe, mask, width, height, o.turdsize ?? 2);
        return { paths: polys, width, height, threshold, ms: Date.now() - t0, potrace: true, outline: true };
      }
    }
    // 实心图：走 potrace 扫描管线（--alphamax 0 --turdsize 2 --opttolerance 0.2）
    if (o.mode === 'fill' && o.usePotrace !== false) {
      const exe = findPotrace(ROOT);
      if (exe) {
        const gray = toGray(img);
        const threshold = Number.isFinite(o.threshold) && o.threshold > 0 ? o.threshold : 153;
        const mask = binarize(gray, width, height, threshold, !!o.invert);
        const { mask: filled } = vectorizeMask(exe, mask, width, height, o.turdsize ?? 2);
        let paths = scanExact(filled, width, height, {
          step: o.step ?? 1,
          direction: o.direction === 'v' ? 'v' : 'h',
        });
        if (o.join) paths = joinSegments(paths, (o.step ?? 1) * 1.5 + 1.5);
        return { paths, width, height, threshold, ms: Date.now() - t0, potrace: true };
      }
    }
    const res = traceImage(img, o);
    return { paths: res.paths, width: res.width, height: res.height, threshold: res.threshold, ms: Date.now() - t0 };
  });

  ipcMain.handle('log:append', (_e, text) => {
    fs.appendFileSync(path.join(app.getPath('userData'), 'serial.log'), `${new Date().toISOString()} ${text}\n`, 'utf8');
    return true;
  });

  ipcMain.handle('settingszip:export', async () => {
    const res = await dialog.showSaveDialog({
      title: '导出设置包',
      defaultPath: 'OpenSong-settings.zip',
      filters: [{ name: 'OpenSong 设置包', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePath) return null;
    const buf = buildSettingsZip(loadSettings());
    fs.writeFileSync(res.filePath, buf);
    return res.filePath;
  });

  ipcMain.handle('settingszip:import', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入设置包',
      properties: ['openFile'],
      filters: [{ name: 'OpenSong 设置包', extensions: ['zip'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const buf = fs.readFileSync(res.filePaths[0]);
    return { path: res.filePaths[0], data: readSettingsZip(buf) };
  });

  ipcMain.handle('xlsx:pick', async () => {
    const res = await dialog.showOpenDialog({
      title: '导入 Excel',
      properties: ['openFile'],
      filters: [{ name: 'Excel', extensions: ['xlsx', 'xls', 'csv'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const p = res.filePaths[0];
    const buf = fs.readFileSync(p);
    const wb = parseWorkbook(buf);
    return {
      path: p,
      name: path.basename(p),
      sheets: wb.sheets.map((s) => ({ name: s.name, rows: s.rows.length, cols: Math.max(0, ...s.rows.map((r) => r.length)), count: s.rows.length })),
      tsv: wb.sheets.map((s) => rowsToTsv(s.rows)),
    };
  });

  ipcMain.handle('fw:labels', () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'main', 'fw-labels.json'), 'utf8'));
    } catch { return {}; }
  });

  ipcMain.handle('ports:list', () => listPorts());
  ipcMain.handle('serial:desired', (_e, name) => { desiredPort = name || ''; return true; });
  ipcMain.handle('driver:install', async () => {
    const exe = driverExePath();
    if (!exe) return { ok: false, error: '未找到内置 CH340 驱动安装程序' };
    const err = await shell.openPath(exe);
    return err ? { ok: false, error: err, path: exe } : { ok: true, path: exe };
  });
  ipcMain.handle('app:paths', () => ({ root: ROOT, userData: app.getPath('userData') }));

  wireSerialPermissions(session.defaultSession);

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

