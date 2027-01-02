# OpenSong · 书写机 / 雕刻机上位机

桌面端书写与雕刻控制软件：排版 → 单线笔画 → G-code → 串口下发。
支持文字/笔记/格子/表格排版、图片描线、SVG/DXF 导入、手绘、字迹随机、机器控制与参数设置。

![界面](docs/ui-m1.png)

## 发行版

在 [Releases](https://github.com/qiuxi903/opensong/releases) 下载：

- `OpenSong-0.1.9-Setup-Chinese.exe`：简体中文图形安装器，可自定义安装目录，附带 CH340 / CH341 USB 串口驱动
- `OpenSong-0.1.9-win-x64-exe-build.zip`：完整 exe 构建压缩包，解压后运行 `OpenSong 书写机.exe`，附带 CH340 / CH341 驱动
- `OpenSong-portable-v0.1.9.zip`：便携版 zip，解压即用，附带 CH340 / CH341 驱动

驱动也可在软件「机器连接 → 安装 USB 串口驱动（CH340 / CH341）」中一键启动，或手动运行安装目录 `resources/drivers/CH340-driver.exe`。字体不随包分发，首次启动后用「字库目录」选择你的 `.gfont` 字库。

本地构建：`npm run dist`（便携包）、`npm run dist:installer`（中文安装器 + exe 构建包）。

## 运行

```bash
npm install
npm start
npm test
```

## 功能

| 模块 | 说明 |
|---|---|
| 文字 | 段落/换行/自动分页，行高、字号%、基线、字距、对齐、旋转、偏移 |
| 笔记 / 格子 | 横线本；方格作文本：19×19 行距格（正方格、50% 行距随纸张缩放）、一字一格含标点居中、首行标题居中、分段换行、首行缩进、空格占格，自动分页，19×19 / 20×20 / 20×15 快捷规格 |
| 表格 | 单元格套打；支持从 Excel/WPS 粘贴，或直接导入 .xlsx/.xls/.csv（多工作表切换） |
| 图片 | 实心图（扫描线填充，可调每毫米行数、横向/竖向）、轮廓、照片边缘；potrace 矢量化 |
| SVG | path/rect/circle/ellipse/line/polyline/polygon，支持 transform 继承与 `<text>` 文字转矢量 |
| DXF | LINE / LWPOLYLINE / POLYLINE / CIRCLE / ARC / ELLIPSE |
| 手绘 | 画布直接书写，撤销/清空 |
| 字库 | `.gfont` 单线笔画字库；字体信息、随机字库（同字异形）、字迹随机（字号/字距/旋转/缩放/抖动） |

字体文件不随本项目分发，首次启动后通过「字库目录」选择你拥有使用权的 `.gfont` 字库。
| 机器 | 串口连接、状态与位置、点动、设零、回零、抬落笔、开始/暂停/停止、断点续写 |
| 固件 | Grbl / Marlin / KAT / EBB；笔控：舵机、舵机2、步进、挤出机、激光 |
| 设置 | 坐标系（四角、XY 互换、轴反向）、固件参数读写、纸张预设（A4/16K）、设置导入/导出、6 套皮肤（默认极简亮色）与暗色/浅色一键切换 |

## 目录

```
electron/           主进程（窗口、IPC、文件对话框、串口授权）
src/main/           字库解析、potrace 管线、Excel 解析、设置包、串口枚举
src/core/           纯函数内核：排版、几何、G-code、图像描线、SVG/DXF
src/renderer/       界面（HTML/CSS/Canvas）与 GRBL Web Serial 链路
tools/              打包与命令行工具
tests/              单元测试（内核、矢量、串口、xlsx、设置包）
docs/               功能说明与界面截图
```

## 许可

MIT（见 `LICENSE`）。第三方组件与字库说明见 `THIRD_PARTY_NOTICES.md`。

## 串口

- 默认 115200 8N1；连接后先发软复位，再轮询状态。
- 同一串口不能被两个程序同时占用。
- 机器报警（Alarm）时可用面板「解除 Alarm 锁定（$X）」恢复。
