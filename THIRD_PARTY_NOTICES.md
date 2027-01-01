# 第三方组件

本项目自身代码以 MIT 许可发布。以下组件按各自许可使用：

| 组件 | 许可 | 用途 |
|---|---|---|
| Electron | MIT | 桌面运行时 |
| SheetJS (xlsx) | Apache-2.0 | 读取 .xlsx/.xls |
| adm-zip | MIT | 设置包 zip |
| Node.js | MIT | 运行环境 |
| potrace（可选） | GPL v2 | 图片矢量化；**本仓库不包含该二进制**，如需请在本地自行获取并遵守其许可 |
| CH340 / CH341 USB 串口驱动 | 南京沁恒微电子（WCH）专有许可 | 仅随发行包附带未修改的驱动安装程序 `resources/drivers/CH340-driver.exe`，便于连接 USB 串口；本项目 MIT 许可不覆盖该驱动，使用与再分发须遵守 WCH 的许可条款 |
| .gfont 字库 | 各自作者 | 字库为独立资源，不在本仓库中分发，请使用你拥有授权的字库 |
