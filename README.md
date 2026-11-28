# 学习工作台

学习工作台是 Windows x64 桌面应用，把课程日程、待办、Markdown 笔记和可选的模型对话放在同一窗口。

## 安装与使用

1. 下载发布页中的 `SelfDesignWorkDesktop-<版本>-windows-x64-setup.exe` 和 `SHA256SUMS.txt`。可在 PowerShell 中用 `Get-FileHash -Algorithm SHA256 -LiteralPath <安装包路径>` 核对。当前预览安装包未签名。
2. 运行安装器，完成当前用户安装。在 Windows 开始菜单搜索 **SelfDesign WorkDesktop**。
3. 在「日程」里新建学期并设置首周周一，再添加课程和待办。在「笔记」里选择自己的 Markdown 文件夹。

日程、待办和本机笔记可离线使用。日程数据可从工作台的导出入口备份。覆盖导入前请查看预览，并保留应用生成的备份。卸载应用会保留用户数据和原笔记文件。

从 `validation.5` 试用版切换时，先退出旧应用，再安装新版并从 **SelfDesign WorkDesktop** 启动。两个版本使用同一用户资料目录，请一次只打开一个版本。

## Agent 预览

- **模型对话**使用工作台自己的会话，需要兼容的 Windows x64 DeepSeek Harness Desktop `0.2.1-rc.5`。常用目录会自动检测。安装在自定义目录时，从「模型对话 → 模型配置 → 选择 DSH 运行时」选择 `DeepSeek Harness.exe`，随后保存 HTTPS 模型接口、模型名和 API 密钥，再点「连接」。密钥由 Windows 当前用户加密保存。
- **业务工具**从当前学期和明确选择的笔记范围读取。发送消息时，模型服务会收到本轮对话以及工具返回的授权内容。提案由用户预览和确认后才执行。
- **外部 DSH**支持已有 Web Host 的只读浏览和独立会话桥接。运行中桥接需在 DSH 安装发布页的 `selfdesign-dsh-workbench-bridge-*.tgz` 插件、选择一个活动会话并配对。发送能力需在插件侧显式开启，沿用原 DSH 会话的工具与权限。[DSH 桥接配置](docs/DSH运行中会话桥接.md)

## 本地构建

在 Windows x64 上使用 Node.js 24，依次运行 `npm ci` 和 `npm run package:windows -- --release`。发布构建要求源码输入已提交。安装包、选装桥接插件、校验值与源码提交记录生成在 `_work/releases/` 的新目录中。

第三方声明随安装包提供。界面依赖的声明位于安装目录的 `resources/THIRD_PARTY_NOTICES.txt`，Electron 和 Chromium 声明位于安装目录根部。
