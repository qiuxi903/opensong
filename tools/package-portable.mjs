// 便携版打包：dist/OpenSong（含 Electron 运行时与 app），再打成 zip
// 用法：node tools/package-portable.mjs
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist', 'OpenSong');
const APP = path.join(DIST, 'resources', 'app');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function rm(p) { fs.rmSync(p, { recursive: true, force: true }); }
function cp(src, dst) { fs.cpSync(src, dst, { recursive: true }); }

rm(path.join(ROOT, 'dist'));
fs.mkdirSync(APP, { recursive: true });

// 1) Electron 运行时
cp(path.join(ROOT, 'node_modules', 'electron', 'dist'), DIST);
const exe = path.join(DIST, 'electron.exe');
const renamed = path.join(DIST, 'OpenSong.exe');
if (fs.existsSync(exe)) fs.renameSync(exe, renamed);

// 2) 应用文件
for (const item of ['electron', 'src', 'docs']) {
  const p = path.join(ROOT, item);
  if (fs.existsSync(p)) cp(p, path.join(APP, item));
}

// 3) 运行时依赖：仅按 package.json 的 dependencies 递归复制，剔除 devDependencies
fs.mkdirSync(path.join(APP, 'node_modules'), { recursive: true });
const needed = new Set(Object.keys(pkg.dependencies || {}));
for (let i = 0; i < [...needed].length; i++) {
  const dep = [...needed][i];
  const depPkg = path.join(ROOT, 'node_modules', dep, 'package.json');
  if (!fs.existsSync(depPkg)) continue;
  const sub = JSON.parse(fs.readFileSync(depPkg, 'utf8')).dependencies || {};
  for (const name of Object.keys(sub)) needed.add(name);
}
for (const dep of needed) {
  const src = path.join(ROOT, 'node_modules', dep);
  if (fs.existsSync(src) && fs.statSync(src).isDirectory()) cp(src, path.join(APP, 'node_modules', dep));
}

// 4) CH340/CH341 USB 串口驱动（放在 resources/drivers，与安装器 extraResources 路径一致）
const driverSrc = path.join(ROOT, 'resources', 'drivers', 'CH340-driver.exe');
if (fs.existsSync(driverSrc)) {
  fs.mkdirSync(path.join(DIST, 'resources', 'drivers'), { recursive: true });
  fs.copyFileSync(driverSrc, path.join(DIST, 'resources', 'drivers', 'CH340-driver.exe'));
}

// 5) 字库不随包分发（由使用者自备，避免分发受限字体）

// 6) potrace 不随包分发（GPL v2，可选：使用者自行放置 potrace.exe 后启用矢量化去噪）

// 7) 便携版 package.json
pkg.name = 'opensong-portable';
delete pkg.devDependencies;
delete pkg.scripts;
delete pkg.build;
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify(pkg, null, 2));

// 8) 说明
fs.writeFileSync(path.join(DIST, 'README.txt'),
  'OpenSong 便携版\n\n双击 OpenSong.exe 启动。\n字库请自备：首次启动后用「字库目录」选择你的字库文件夹。\n机器连接面板提供「安装 USB 串口驱动（CH340 / CH341）」按钮，驱动位于 resources/drivers/CH340-driver.exe。\n顶栏可切换暗色 / 浅色模式，并选择 6 套皮肤（默认极简亮色）。\n串口被占用时请先关闭占用程序。\n', 'utf8');

// 8) zip
const zip = new AdmZip();
zip.addLocalFolder(DIST, 'OpenSong');
const zipPath = path.join(ROOT, 'dist', 'OpenSong-portable.zip');
zip.writeZip(zipPath);

const size = (p) => `${(fs.statSync(p).size / 1024 / 1024).toFixed(1)} MB`;
console.log(JSON.stringify({
  exe: renamed,
  app: APP,
  zip: zipPath,
  zipSize: size(zipPath),
}, null, 2));
