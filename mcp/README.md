# 用外部 Agent 安排工作台日程

Windows 开发版支持本机 stdio MCP。普通启动和已安装的旧版不会开启此功能。内置 Agent 可保持未配置。

## 连接

在项目根目录使用 Node.js 24。首次从源码安装时运行以下命令。已有依赖和 Electron 运行时可跳过安装。

```powershell
npm ci
node node_modules/electron/install.js
npm ci --prefix mcp
```

退出其他工作台实例，在项目根目录运行 `npm run start:mcp`。确认工作台已选中目标学期。在支持 stdio 的客户端中加入下列配置，按实际位置调整绝对路径。客户端会自动启动 Node 进程。

```json
{
  "mcpServers": {
    "workdesktop": {
      "command": "node",
      "args": ["C:/Users/35150/Desktop/Agentic Coding/Self_Design_WorkDesktop/mcp/server.mjs"]
    }
  }
}
```

Codex 的 TOML 配置示例

```toml
[mcp_servers.workdesktop]
command = "node"
args = ["C:/Users/35150/Desktop/Agentic Coding/Self_Design_WorkDesktop/mcp/server.mjs"]
tool_timeout_sec = 120
```

只配置可信客户端。启用期间，能读取当前 Windows 用户工作台目录中 `mcp-session.json` 的本机进程可以查询当前学期，也可以请求写入。查询结果可能发送给外部模型。工作台只监听 127.0.0.1 随机端口，每次启动生成新凭据。请勿分享会话文件。关闭窗口即断开，普通启动保持关闭。自定义数据目录时，两端须设置同一个绝对路径 `P3_USER_DATA`。

## 试用

> 查看这周的课程和待办，把未安排的作业排到明后天 14:00 到 18:00，预估时间缺失时按 45 分钟。先告诉我哪些排不下，然后请求工作台确认。

- `list_todos` 默认查询未完成待办，传 `includeDone: true` 可包含已完成项，不含归档。
- `list_schedule` 查询课程和日程。日期参数 `from` 和 `to` 均为本机 YYYY-MM-DD，含首尾，最多 31 天。
- `preview_schedule` 接受相同日期参数，可选 `todoIds`、`start`、`end` 和 `defaultMinutes`。默认 09:00 至 21:00，最早 07:00，缺少正数估时时按 30 分钟。先排置顶项，再按工作台优先级寻找截止日以内最早的连续空档，避开课程、日程、假期和过去时间。每批最多 20 项，跳过已完成、例行和有任何关联日程的任务。不会拆分、移动或删除已有安排。日期由调用方选择，请保持在目标学期内。
- `apply_schedule` 只接受上一步的 `planId`，五分钟内有效，一次使用。工作台弹窗默认取消。确认时复核学期、版本和时间，整批新增。客户端超时后先核实日程再重试。不会后台定时运行。

## 隔离测试

在根目录运行 `npm run build:renderer` 和 `node --test mcp/*.test.mjs`。测试使用独立的合成数据库。桌面测试启动并关闭一个 Electron 窗口，服务测试使用模拟确认回调。
