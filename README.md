# 学习工作台

学习工作台是 Windows x64 桌面应用，把课程日程、待办、Markdown 笔记和可选的模型对话放在同一窗口。

**[下载 Windows x64 安装包](https://github.com/Silent297/Self_Design_WorkDesktop/releases/download/v0.1.0/SelfDesignWorkDesktop-0.1.0-windows-x64-setup.exe)** · [v0.1.0 预览版发布说明](https://github.com/Silent297/Self_Design_WorkDesktop/releases/tag/v0.1.0)

## 安装

1. 从发布页下载 `.exe` 安装包和 `SHA256SUMS.txt`。首版安装包未签名，建议从此仓库下载，并在运行前校验。
2. 在下载目录打开 PowerShell，运行下面的命令，将输出与 `SHA256SUMS.txt` 中同名文件的 SHA-256 对照。

   ```powershell
   Get-FileHash -Algorithm SHA256 -LiteralPath '.\SelfDesignWorkDesktop-0.1.0-windows-x64-setup.exe'
   ```

3. 运行安装包，为当前 Windows 用户安装。在开始菜单搜索 **SelfDesign WorkDesktop** 启动。

从 `validation.5` 试用版切换时，先退出旧应用，再安装新版并从 **SelfDesign WorkDesktop** 启动。两个版本使用同一用户资料目录，请一次只打开一个版本。

## 开始使用

- 在**日程**中用「新建学期」设定首周周一和总周数，然后添加课程和其他日程。
- 在**待办**中创建、整理和勾选事项。
- 在**笔记**中选定本机 Markdown 文件夹，可以搜索、编辑和预览笔记，按 `Ctrl+S` 保存。
- 用「日程 → 导出」将当前或全部学期**备份**为 JSON。覆盖导入前可查看预览，应用会保留备份。

日程、待办和本机笔记可离线使用。卸载应用会保留用户数据和原笔记文件。

## Agent 预览

- **模型对话**使用工作台自己的会话，需要兼容的 Windows x64 DeepSeek Harness Desktop `0.2.1-rc.5`。常用目录会自动检测。安装在自定义目录时，从「模型对话 → 模型配置 → 选择 DSH 运行时」选择 `DeepSeek Harness.exe`。在「模型配置」保存 HTTPS 模型接口、模型名和 API 密钥，再选模型并点「连接」。可以保存多个模型配置，密钥由 Windows 当前用户加密保存。
- **业务工具**需要在会话中点「授权业务读取与提案」。读取范围为当前学期和明确选择的笔记。发送消息时，模型服务会收到本轮对话及工具返回的授权内容。修改提案由用户预览和确认后才执行。
- **外部 DSH**可以用完整的本机 Web Host 启动链接只读浏览历史。连接运行中的 DSH 会话时，在 DSH 安装发布页的 `selfdesign-dsh-workbench-bridge-*.tgz` 插件，再选择一个活动会话并配对。发送能力需在插件侧显式开启，沿用原 DSH 会话的工具与权限。[DSH 桥接配置](docs/DSH运行中会话桥接.md)

## 反馈

如果遇到安装或使用问题，可在 [GitHub Issues](https://github.com/Silent297/Self_Design_WorkDesktop/issues) 提交应用版本、Windows 版本、复现步骤和错误提示。提交前请去除 API 密钥、配对链接和私人笔记内容。

## 本地构建

在 Windows x64 上使用 Node.js 24，依次运行 `npm ci` 和 `npm run package:windows -- --release`。发布构建要求源码输入已提交。安装包、选装桥接插件、校验值与源码提交记录生成在 `_work/releases/` 的新目录中。

第三方声明随安装包提供。界面依赖的声明位于安装目录的 `resources/THIRD_PARTY_NOTICES.txt`，Electron 和 Chromium 声明位于安装目录根部。
