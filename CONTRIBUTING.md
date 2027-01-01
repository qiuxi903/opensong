# 贡献指南

感谢参与。提交前请确认以下事项。

## 环境

- Node.js ≥ 20
- Windows 10/11（串口与打包需要）；纯内核逻辑跨平台

## 开发

```bash
npm install
npm start        # 启动桌面应用
npm test         # 运行全部单元测试
```

## 提交前自检

1. `npm test` 全绿
2. 不提交任何字体文件（`.gfont`）、二进制、本机路径、日志、打包产物
3. 不引入来源不明的资源；第三方依赖请同步更新 `THIRD_PARTY_NOTICES.md`
4. 代码风格与现有文件保持一致（ESM、无框架、纯函数优先放在 `src/core/`）

## 目录约定

| 目录 | 职责 |
|---|---|
| `src/core/` | 纯函数：排版、几何、G-code、图像描线、SVG/DXF；不得依赖 DOM 或 Node API |
| `src/main/` | Node 侧：字库解析、potrace 管线、xlsx、设置包、串口枚举 |
| `src/renderer/` | 界面与串口链路；不得直接访问 Node API（走 preload） |
| `electron/` | 主进程与 preload |
| `tests/` | 单元测试；涉及外部字库/potrace 的用例在缺失时自动跳过 |

## 提交流程

1. Fork → 新建分支（`feat/xxx`、`fix/xxx`）
2. 一个提交只做一件事，说明"做了什么 / 为什么"
3. PR 描述里写清复现步骤与验证方式（能附截图更好）
4. CI 必须通过

## 许可

贡献的代码默认按本仓库的 MIT 许可授权。请勿提交你无权分发的素材（字体、图标、示例文件等）。
