# 学习工作台

[开发方向与阶段验收](docs/开发方向.md)

[外部 Agent 查询日程、待办和自动排程（MCP）](mcp/README.md) · 0.2.1 和 0.2.2 安装版使用开始菜单「SelfDesign WorkDesktop MCP」，开发版运行 `npm run start:mcp`。普通入口默认关闭。

学习工作台是 Windows x64 桌面应用，把课程日程、待办、Markdown 笔记和可选的模型对话放在同一窗口。

**[在 GitHub Releases 下载 Windows x64 安装包](https://github.com/Silent297/Self_Design_WorkDesktop/releases)**

## 开发版 0.3.0-preview.1

**首次启动前请退出工作台并备份整个 `%APPDATA%\SelfDesignWorkDesktopP3`。** 打开时间服务会自动将数据库从 v6 升至 v7。0.2.2 无法直接打开升级后的数据库。试用时可以在项目根目录用 PowerShell 运行以下命令，使用独立空目录，不接触原有学期。

```powershell
$env:P3_USER_DATA = Join-Path $PWD '_work\preview-time-v7'
New-Item -ItemType Directory -Force -Path $env:P3_USER_DATA | Out-Null
npm start
```

- **任务进度**　新建普通和无截止待办默认从 0% 开始。在「编辑待办」调整任务进度，设为 100% 或勾选完成只结束任务，不改写日程。取消完成回到 0%。旧待办留空时仍由日程联动，填写百分比后改为独立管理。日常项目按次完成。
- **实际投入**　在日历打开一条日程，开始、暂停、继续或结束并完成本次日程。计时期间关闭窗口仍按自然时间累计，跨学期前请先暂停。可在编辑日程时补录或修正累计分钟数，修改后先保存。导出会保存截至导出时的秒数，导入不会自动开始计时。
- **动态重排**　在原日程所在周打开「动态重排」，勾选 1–20 条，指定目标日期、每日可用时段和可选的临时占用。先预览，再确认。未来未执行日程会移动，失败或错过的日程会保留并补排未投入的分钟数。进行中的日程请先暂停并记录结果。编辑日程时可勾选「动态重排时锁定」。
- **核对预算**　进度由人判断，时间单独计算。卡片的剩余时间按预计总时间扣除实际投入，减去已排的未来分钟数即为待排时间。任务完成时剩余归零。若耗尽预算仍未完成，请修正总估时或另行安排。

重排只使用目标范围内的连续空档，不自动拆分，也不会挤占未选日程。日程、课程和已选日程的原时段均保留为本轮不可用时间。若有一条排不下，整批都不写入。预览五分钟有效。用户还可以使用 [MCP 重排](mcp/README.md#动态重排开发版)。构建后运行 `npm run verify:work-session` 验证合成场景。

## 0.2.1 的分类与时间编辑

**首次使用 0.2.1 前请退出工作台并备份整个 `%APPDATA%\SelfDesignWorkDesktopP3`。** 0.2.1 首次打开时间服务会把数据库升级至 v6，已发布的 v0.2.0 无法直接打开 v6。切回旧版前请另存新版数据并恢复升级前的备份。

- 新建或编辑待办时选择「分类 → ＋ 自定义分类」，输入名称并点击色块选色。也可直接调整预设颜色。颜色只作用于本条待办及其关联日程。当前学期仍有待办使用的自定义分类可在下拉框中复用。
- 在「分钟时间」下，开始和结束时间均可直接输入，或分别滚动、拖动、点击时分滚轮。聚焦滚轮后可用上下键调整。结束时间允许 24:00。选「课表节次」可以切回节次编辑。

## 安装

1. 从发布页下载同一版本的 `.exe` 安装包和 `SHA256SUMS.txt`。预览版安装包未签名，请在运行前校验。
2. 在下载目录打开 PowerShell，将输出与 `SHA256SUMS.txt` 中同名文件的 SHA-256 对照。下面以 `v0.2.0` 为例。

   ```powershell
   Get-FileHash -Algorithm SHA256 -LiteralPath '.\SelfDesignWorkDesktop-0.2.0-windows-x64-setup.exe'
   ```

3. 运行安装包，为当前 Windows 用户安装。在开始菜单搜索 **SelfDesign WorkDesktop** 启动。

## 从 v0.1.0 升级到已发布的 v0.2.0

退出工作台后，在资源管理器打开 `%APPDATA%`，将整个 `SelfDesignWorkDesktopP3` 文件夹复制到独立的备份位置。随后运行新版安装器。新版打开日程时会将业务数据库从 v4 升至 v5，课程、日程和待办会随数据库迁移。Markdown 笔记继续保存在你选定的笔记文件夹。

如需回退，先退出新版并另存升级后的资料文件夹，再卸载新版、安装 `v0.1.0`。首次启动旧版前，将升级前的备份恢复为 `%APPDATA%\SelfDesignWorkDesktopP3`。旧版只能打开 v4 数据库，备份之后在新版产生的变更仍保存在另存的 v5 档案中。

## 开始使用

- 在**日程**中用「新建学期」设定首周周一和总周数，然后添加课程和其他日程。
- 在**待办**中创建、整理和勾选事项。
- 在**笔记**中选定本机 Markdown 文件夹，可以搜索、编辑和预览笔记，按 `Ctrl+S` 保存。
- 用「日程 → 导出」将当前或全部学期**备份**为 JSON。覆盖导入前可查看预览，应用会保留备份。

日程、待办和本机笔记可离线使用。卸载应用会保留用户数据和原笔记文件。

## 内置 Agent

从 `v0.2.0` 起，模型对话由工作台内置 Agent 提供，无需安装 DSH。`v0.1.0` 的使用方式见[首版发布页](https://github.com/Silent297/Self_Design_WorkDesktop/releases/tag/v0.1.0)。

- **模型对话**由工作台自带的 Electron 进程运行。在「模型配置」保存 OpenAI 兼容接口、模型名和 API 密钥，再选模型并点「连接」。地址支持 HTTPS 和 `http://127.0.0.1:端口/v1`。密钥由 Windows 当前用户加密保存。
- **业务工具**需要在会话中点「授权业务读取与提案」。读取范围为当前学期和明确选择的笔记。发送消息时，模型服务会收到本轮对话及工具返回的授权内容。修改提案由用户预览和确认后才执行。
- **会话历史**保存到工作台自己的 SQLite 中。升级到内置 Agent 后从新会话开始，旧 DSH 会话留在原目录。

## 反馈

如果遇到安装或使用问题，可在 [GitHub Issues](https://github.com/Silent297/Self_Design_WorkDesktop/issues) 提交应用版本、Windows 版本、复现步骤和错误提示。提交前请去除 API 密钥、配对链接和私人笔记内容。

## 本地构建

在 Windows x64 上使用 Node.js 24，依次运行 `npm ci`、`npm ci --prefix mcp --ignore-scripts` 和 `npm run package:windows -- --release`。发布构建要求源码输入已提交。安装包、校验值与源码提交记录生成在 `_work/releases/` 的新目录中。自有 Agent 的合成端到端验证使用 `npm run build:renderer` 与 `npm run verify:standalone-agent`。

第三方声明随安装包提供。界面和 Agent 依赖的声明位于安装目录的 `resources/THIRD_PARTY_NOTICES.txt`，Electron 和 Chromium 声明位于安装目录根部。
