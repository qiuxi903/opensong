// 便携版打包：dist/OpenSong（含 Electron 运行时与 app），再打成 zip
// 用法：node tools/package-portable.mjs
import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST = path.join(ROOT, 'dist', 'OpenSong');
const APP = path.join(DIST, 'resources', 'app');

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

// 3) 运行时依赖（不含 electron 包本体）
fs.mkdirSync(path.join(APP, 'node_modules'), { recursive: true });
for (const dep of fs.readdirSync(path.join(ROOT, 'node_modules'))) {
  if (dep === 'electron' || dep === '.bin' || dep.startsWith('@electron')) continue;
  const src = path.join(ROOT, 'node_modules', dep);
  if (!fs.statSync(src).isDirectory()) continue;
  cp(src, path.join(APP, 'node_modules', dep));
}

// 4) 字库不随包分发（由使用者自备，避免分发受限字体）

// 5) potrace
const potraceSrc = path.join(ROOT, 'reference', 'pack', 'app', 'potrace-1.15.win64', 'potrace.exe');
if (fs.existsSync(potraceSrc)) fs.copyFileSync(potraceSrc, path.join(APP, 'potrace.exe'));

// 6) package.json
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
pkg.name = 'opensong-portable';
delete pkg.devDependencies;
delete pkg.scripts;
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify(pkg, null, 2));

// 7) 说明
fs.writeFileSync(path.join(DIST, 'README.txt'),
  'OpenSong 便携版\n\n双击 OpenSong.exe 启动。\n字库请自备：首次启动后用「字库目录」选择你的字库文件夹。\n串口被占用时请先关闭占用程序。\n', 'utf8');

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
