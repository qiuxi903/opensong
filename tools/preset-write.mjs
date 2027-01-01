// 写入试写预设（UTF-8），避免 shell/控制台编码问题
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const roaming = path.join(os.homedir(), 'AppData', 'Roaming');
const dir = fs.readdirSync(roaming).find((n) => n.startsWith('OpenSong'));
if (!dir) throw new Error('未找到 OpenSong 用户目录');
const file = path.join(roaming, dir, 'settings.json');
const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));

cfg.content = '春江';
cfg.mode = 'text';
cfg.lastPort = 'COM7';
Object.assign(cfg.page, {
  width: 100, height: 70,
  margin: { top: 5, right: 0, bottom: 0, left: 5 },
  lineCount: 4, fontSize: 60, space: 0.5, align: 'left', baseLine: 75,
});
Object.assign(cfg.machine, {
  penType: 'stepper', feed: 3000, jogSpeed: 3000,
  toolOnDelay: 0.05, toolOffDelay: 0, servoUp: 1000, servoDown: 0,
  zUp: 0, zDown: 5, zSpeed: 3000,
});

cfg.image = {
  ...(cfg.image || {}),
  mode: 'fill', threshold: 153, invert: false,
  linesPerMm: 3, direction: 'h', fitMode: 'physical',
  eps: 1.2, smooth: 2, scale: 100, thin: true,
  spur: true, join: false, order: true, minLen: 4,
};

fs.writeFileSync(file, JSON.stringify(cfg, null, 2), 'utf8');
console.log('WROTE', file);
console.log(JSON.stringify({ content: cfg.content, lastPort: cfg.lastPort, page: cfg.page, machine: cfg.machine }, null, 2));
