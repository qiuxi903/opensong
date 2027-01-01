// 设置包：把页面 / 图像 / 坐标 / 字迹 / 机器参数打包成 zip，便于备份与迁移
import AdmZip from 'adm-zip';

export function buildSettingsZip(settings) {
  const page = settings.page || {};
  const image = settings.image || {};
  const grid = settings.grid || {};
  const axes = settings.axes || {};
  const fr = settings.fontRandom || {};
  const machine = settings.machine || {};

  const settingsJson = {
    version: 2,
    page: {
      width: page.width,
      height: page.height,
      margin: page.margin,
      lineGap: page.lineGap,
      lineGapOffset: page.lineGapOffset ?? 0,
      lineCount: page.lineCount,
      fontSize: page.fontSize,
      baseLine: page.baseLine,
      space: page.space,
      align: page.align,
      rotate: page.rotate,
      offsetX: page.offsetX,
      offsetY: page.offsetY,
      chars: page.chars,
      widthAdd: page.widthAdd ?? 0,
      tabWidthAdd: page.tabWidthAdd ?? 0,
      spaceWidthAdd: page.spaceWidthAdd ?? 0,
    },
    image: {
      mode: image.mode,
      threshold: image.threshold,
      invert: image.invert,
      linesPerMM: image.linesPerMM,
      direction: image.direction,
      smooth: image.smooth,
      scale: image.scale,
      fitMode: image.fitMode,
      usePotrace: image.usePotrace,
    },
    grid,
    axes,
    fontRandom: fr,
    machine: {
      firmware: machine.firmware,
      penType: machine.penType,
      feed: machine.feed,
      jogSpeed: machine.jogSpeed,
      toolOnDelay: machine.toolOnDelay,
      toolOffDelay: machine.toolOffDelay,
      zUp: machine.zUp,
      zDown: machine.zDown,
      zSpeed: machine.zSpeed,
      servoUp: machine.servoUp,
      servoDown: machine.servoDown,
      laserPower: machine.laserPower,
      penUpMM: machine.penUpMM,
      penDownMM: machine.penDownMM,
      fanSpeed: machine.fanSpeed,
      startGcode: machine.startGcode,
      endGcode: machine.endGcode,
    },
  };

  const zip = new AdmZip();
  zip.addFile('settings.json', Buffer.from(JSON.stringify(settingsJson, null, 2), 'utf8'));
  zip.addFile('README.txt', Buffer.from('OpenSong 设置包：导入后覆盖页面/图像/坐标/字迹/机器参数。', 'utf8'));
  return zip.toBuffer();
}

export function readSettingsZip(buffer) {
  const zip = new AdmZip(buffer);
  const entry = zip.getEntries().find((e) => e.entryName.replace(/\\/g, '/').endsWith('settings.json'));
  if (!entry) throw new Error('设置包里没有 settings.json');
  const data = JSON.parse(entry.getData().toString('utf8'));
  return {
    page: data.page || {},
    image: data.image || {},
    grid: data.grid || {},
    axes: data.axes || {},
    fontRandom: data.fontRandom || {},
    machine: data.machine || {},
  };
}
