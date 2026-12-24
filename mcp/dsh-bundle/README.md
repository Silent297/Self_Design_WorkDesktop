# 工作台 MCP 接入 DSH

这是 [Self_Design_WorkDesktop](../../README.md) 的 DSH 配置型插件（bundle）。它只向当前 DSH profile 插入一条官方 `@deepseek-ai/dsh-mcp-client` 记录，连接仓库里的 `mcp/server.mjs`，不包含 MCP 服务端逻辑，也不复制任何工作台数据。

## 使用

1. 在工作台项目根目录准备依赖（首次）：`npm ci`、`node node_modules/electron/install.js`、`npm ci --prefix mcp`。
2. 运行 `npm run start:mcp` 启动开发版工作台，并选择目标学期。普通启动不会开启 MCP。
3. 在 DSH 的插件页添加本地插件，选择本目录 `mcp/dsh-bundle`；当前 profile 的安装由 Agent 通过 `plugin_manager` 的 `install_bundle` 完成。
4. 在任意 DSH 会话中调用 `mcp__workdesktop__` 开头的工具。如果工具返回连接提示，先确认上一步的工作台仍在运行。

工作台 0.2.2 提供五个工具。0.4.0-preview.1 配套 MCP 1.4.0 提供以下 12 个工具，升级后需重启两端。

- `mcp__workdesktop__list_todos`：查询未完成待办，`includeDone` 可包含已完成项。
- `mcp__workdesktop__list_schedule`：按日期范围查询当前学期课程与日程（含首尾，最多 31 天）。
- `mcp__workdesktop__preview_schedule`：生成排程预览，返回五分钟内有效、仅能使用一次的 `planId`。
- `mcp__workdesktop__preview_schedule_items`：精确预览指定时段，支持给有历史日程的普通待办批量追加多个时段。
- `mcp__workdesktop__preview_reschedule`：开发版按日程 ID 预览移动或补排，详见[参数和示例](../README.md#动态重排开发版)。
- `mcp__workdesktop__apply_schedule`：把预览提交给工作台；必须由用户在工作台原生弹窗中确认才会新增或移动日程。
- `mcp__workdesktop__list_free_slots` 查询指定日期内满足最短时长的空档。
- `mcp__workdesktop__preview_todos` 和 `mcp__workdesktop__apply_todos` 预览并确认待办批量写入。
- `mcp__workdesktop__list_mcp_batches` 查询当前学期的 MCP 执行回执。
- `mcp__workdesktop__preview_undo` 和 `mcp__workdesktop__apply_undo` 预览并确认撤销整批操作。

详见[外部 Agent 协作示例](../README.md#外部-agent-协作)。本机各客户端共享当前学期的 MCP 批次，每次提交仍需工作台确认。

## 配置与限制

- `cordis.patch.yml` 中的 `command`、`args`、`cwd` 是当前机器的绝对路径（Node.js 为 `D:/Node/node.exe`，项目位于 `C:/Users/35150/Desktop/Agentic Coding/Self_Design_WorkDesktop`）。移动项目、换机器或换 Node.js 路径后请更新这些值。
- 连接默认使用 `%APPDATA%\SelfDesignWorkDesktopP3\mcp-session.json`，其中是每次启动生成的随机端口与凭据，不写入本 bundle 或仓库。若工作台设置了 `P3_USER_DATA`，请给这里的 `env` 也设置同一个绝对路径。
- 插件由 DSH 自动启动 Node 进程；它不会启动工作台。工作台 MCP 开关关闭或工作台退出时，查询会返回连接失败提示。
- 查询结果可能发送给外部模型。预览不会写数据；确认窗口由工作台展示，取消或过期都不会新增日程。工具没有后台定时或自动执行能力。
- `toolCallTimeoutMs` 设为 120000，略长于 MCP 服务端自身的 110000 毫秒 HTTP 超时。若把启动或调用超时改短，需先确认工作台负载。
- 指定时段需要工作台 0.2.2 或更新版本，从「SelfDesign WorkDesktop MCP」启动，或在仓库运行 `npm run start:mcp`。升级后重启 MCP 客户端刷新工具列表。
