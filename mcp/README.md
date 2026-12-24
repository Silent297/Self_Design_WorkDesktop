# 用外部 Agent 安排工作台日程

Windows 0.2.2 安装版和开发版支持本机 stdio MCP。内置 Agent 可保持未配置。

## 安装版

关闭其他工作台实例，从开始菜单打开 **SelfDesign WorkDesktop MCP**。普通入口默认关闭 MCP。从 0.2.0 或更早版本升级前请备份工作台用户数据，旧版无法打开升级后的 v6 数据库。

安装包内置服务脚本和 SDK。外部客户端使用 Node.js 24，脚本位于安装目录的 `resources/mcp/server.mjs`。默认安装在 `%LOCALAPPDATA%\Programs\SelfDesignWorkDesktop`。在客户端配置里填写展开后的绝对路径。

已有 DSH 插件可继续使用原配置，无需重复安装。若需脱离源码目录，请在 DSH 里先停用原有 workdesktop 客户端，再添加安装目录下的 `resources/mcp/dsh-bundle`，确保 DSH 能通过 PATH 找到 node。不要同时启用两份同名配置。

## 外部 Agent 协作

0.4.0-preview.1 需配套 MCP 1.4.0。旧安装版单独替换脚本不能启用新功能。请先看 [v8 数据库与隔离启动](../README.md#开发版-040-preview1)，再按下文连接源码版。普通启动不开启 MCP。

| 意图 | 查询或预览 | 最终提交 |
| --- | --- | --- |
| 查待办、剩余工作量、作息 | `list_todos` | 只读 |
| 查事件与空档 | `list_schedule`、`list_free_slots` | 只读 |
| 查写入与撤销回执 | `list_mcp_batches` | 只读 |
| 新建、修改、完成待办 | `preview_todos` | `apply_todos` |
| 自动安排、指定时段、重排 | `preview_schedule`、`preview_schedule_items`、`preview_reschedule` | `apply_schedule` |
| 撤销整批写入 | `preview_undo` | `apply_undo` |

### 示例流程

以下参数使用合成数据。日期按工作台本机日历计算，使用时请替换日期、编号和版本。

**查询空档**　向 `list_free_slots` 传入下列参数，查询两天内至少 45 分钟的空档。时间窗口与学期作息取交集，扣除课程、日程、节假日、临时占用、午休、缓冲和每日留白。返回 `slots`、筛选后的 `totalMinutes` 及 `preferences`。最多查询 31 天，可指定 20 段临时占用。查询不会预订时间。

```json
{"from":"2027-01-05","to":"2027-01-06","minMinutes":45,"blocked":[{"date":"2027-01-05","start":"14:00","end":"15:00"}]}
```

**批量待办**　先调用 `list_todos` 取得目标项的 `id` 和 `version`。将下列参数交给 `preview_todos`，一次新建一个任务并更新另一个任务。

```json
{
  "items": [
    {"op":"create","fields":{"title":"实验报告复核","category":"research","estimatedMinutes":90,"dueDate":"2027-01-06","splittable":true,"chunkMinutes":45,"steps":[{"title":"核对图片","done":false}]}},
    {"op":"update","todoId":"11111111-1111-4111-8111-111111111111","version":3,"fields":{"progressPercent":65}}
  ]
}
```

- 每批 1–20 项。新建仅需 `op` 和 `fields`，必须有 `title`。普通及无截止任务默认独立进度 0%。`todoType` 可为 `normal`、`undated` 或 `routine`，仅新建时选择类型。
- 编辑仅提交变化字段。同一待办不能重复出现。可改名称、分类、截止日、估时、重要性、重要标记、置顶、拆分、子任务、前置依赖和进度。`category` 可使用已有分类键。`steps` 与 `dependsOn` 整体替换，传空数组可清空。截止日及估时可传 null 清除。
- `done: true` 设为 100%，`done: false` 重新打开并设为 0%。也可单独指定 `progressPercent`（0–100）。两者只传一个，均会改为独立进度，不修改关联日程。日常项目按次完成。查看已完成项请传 `includeDone: true`，归档项除外。
- 将预览的 `items` 展示给用户。提交时仅把 `planId` 交给相应提交工具。工作台弹窗核对明细，取消或拒绝后需重新预览。遇到过长明细请拆小批次。

**追踪与撤销**　写入成功返回 `executionId`、`revision` 及变更记录编号。将 `{"executionId":"原执行编号"}` 传给 `preview_undo`，核对即将删除或还原的内容，再把新返回的 `planId` 交给 `apply_undo`。撤销单位为一次完整提交，包括混合的新建与编辑、移动与补排。撤销不会连带删除手动添加的关联记录。任一项发生后续变更或还原冲突会拒绝整批。

`list_mcp_batches` 默认返回最近 10 批，`limit` 最大 50，也可传写入或撤销的 `planId` 查询状态。仅返回当前学期 0.4 起有 MCP 来源审计的写入。所有获准连接该工作台的本机客户端共享这个范围。重启后执行记录保留，未提交预览失效。提交超时先查回执，再核对待办或日程。没有回执时也要检查是否仍有确认弹窗，避免重复新建。

## 自动排程（开发版）

从工作台 0.3.0-preview.2 和 MCP 1.3.0 起支持以下偏好。升级后重启两端刷新工具。

- `list_todos` 返回学期偏好 `preferences` 以及各待办的 `steps`、`dependsOn`、`blockedBy`、`splittable`、`chunkMinutes`、`availableMinutes`、`deadlineRisk`。前置任务使用 ID 引用，阻塞原因返回未完成的前置任务名称。可用时间只按单项评估，未评估时为 null。外部客户端也会收到子任务文本。
- `preview_schedule` 默认跳过已有日程的待办。显式提供 `todoIds` 可为有估时的可拆分待办补足待排分钟。优先排满分段，剩余不足一段时缩短，整项排不下会加入 `skipped`，不会占用其他任务的时间。上限为 20 个时段。未估时按 30 分钟，估时为零时跳过。
- 自动排程及动态重排均支持 `blocked` 临时占用，格式见下方示例。指定的每日时段与学期作息取交集，避开午休并保留缓冲和每日留白。精确指定时段的 `preview_schedule_items` 可覆盖作息偏好。三种预览均检查前置任务。
- 核对全部时段及跳过项后再提交 `apply_schedule`。重排补做可拆分且有估时的任务时，最多补到其待排余额。

## 动态重排（开发版）

从工作台 0.3.0-preview.1 与 MCP 1.2.0 起支持动态重排。0.2.2 的主程序不支持重排，单独更换 MCP 脚本无法启用该功能。升级前备份用户目录，或用独立的 `P3_USER_DATA` 测试。工作台和 MCP 客户端都需重启。

1. 用 `list_todos` 查看任务进度 `progressPercent`（空值表示旧联动模式）、实际投入秒数 `actualSeconds`、剩余、已排和未排分钟数 `remainingMinutes`、`plannedMinutes`、`unplannedMinutes`。
2. 用 `list_schedule` 找到原日程的 `scheduleId`，检查 `locked`、`running`、`actualSeconds` 和补排来源 `retryOf`。选用日程 ID，别把待办 ID 当作日程 ID。课程不能移动。
3. 调用 `preview_reschedule`，替换示例中的日期和 ID。可选 `blocked` 仅在此次计算中占用时间，最多 20 段。下例把两条日程重新排到三天内，避开第一天下午的会议。

```json
{
  "scheduleIds": ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"],
  "from": "2027-01-05", "to": "2027-01-07",
  "start": "09:00", "end": "21:00",
  "blocked": [{"date":"2027-01-05","start":"14:00","end":"17:00"}]
}
```

4. 对照 `items[].original` 与新时段。未来日程按 `move` 原地改期。失败或错过的按 `retry` 保留原记录并新建剩余部分，向上取整到分钟，同一来源不能重复补排。锁定、已完成、计时中或未结束且已有投入的日程不能移动。
5. 用户确认方案后调用 `apply_schedule`，只传 `planId`。工作台弹窗会显示动作及原、新时段，确认后一次写入。取消、过期或版本变化后请重新预览。

目标跨度最多 31 天，每日默认 09:00–21:00，最早 07:00。已设置首周周一时限制在学期内，按截止日、优先级和时长依次寻找最早连续空档，避开课程、已有日程（含移动前位置）、节假日及临时占用。任意一条无法落位则拒绝整批，不产生可执行方案。

## 源码版连接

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

### DSH

仓库内的 `mcp/dsh-bundle` 是配置型 DSH 插件（`@selfdesign/dsh-workdesktop-mcp`），只向 DSH profile 插入官方 `@deepseek-ai/dsh-mcp-client` 条目，不复制 MCP 代码或数据。本机 DSH desktop profile 已安装并启用，服务名为 `workdesktop`。其他机器可在 DSH 插件页添加这个目录，或由 Agent 用 `plugin_manager` 的 `install_bundle` 安装该目录的绝对路径。bundle 内 Node、脚本和工作目录使用当前机器的绝对路径，项目或 Node.js 移动后需更新。

运行 `npm run start:mcp` 并选择目标学期。开发版客户端应发现 12 个以 `mcp__workdesktop__` 开头的工具，完整名称见 [DSH 插件说明](dsh-bundle/README.md)。工作台未开启 MCP 时调用会返回连接失败提示。默认读取 `%APPDATA%\SelfDesignWorkDesktopP3\mcp-session.json`，自定义 `P3_USER_DATA` 时也要在 bundle 的 `env` 中设置同一路径。

## 试用

> 查看这周的课程和待办，把未安排的作业排到明后天 14:00 到 18:00，预估时间缺失时按 45 分钟。先告诉我哪些排不下，然后请求工作台确认。

- `list_todos` 默认查询未完成待办，传 `includeDone: true` 可包含已完成项，不含归档。
- `list_schedule` 查询课程和日程。日期参数 `from` 和 `to` 均为本机 YYYY-MM-DD，含首尾，最多 31 天。
- 0.2.2 安装版的 `preview_schedule` 接受相同日期参数，可选 `todoIds`、`start`、`end` 和 `defaultMinutes`。默认 09:00 至 21:00，最早 07:00，缺少正数估时时按 30 分钟。先排置顶项，再按工作台优先级寻找截止日以内最早的连续空档，避开课程、日程、假期和过去时间。每批最多 20 项，跳过已完成、例行和有任何关联日程的任务。不会拆分、移动或删除已有安排。日期由调用方选择，请保持在目标学期内。
- `preview_schedule_items` 精确预览追加时段，支持已有历史排程和同一待办多段。参数见下方。
- `apply_schedule` 只接受日程预览工具返回的 `planId`，五分钟内有效，一次使用。工作台弹窗默认取消。确认时复核学期、版本和时间，整批应用。客户端超时后先核实日程再重试。不会后台定时运行。

## 指定时段（工作台 0.2.2、MCP 1.1.0 起）

升级后重启工作台 MCP 入口与客户端，刷新工具列表。先用 `list_todos` 获取当前学期待办 ID，按本机时间调用 `preview_schedule_items`。以下为合成示例，替换 ID 和日期后使用。

```json
{
  "items": [
    {"todoId":"11111111-1111-4111-8111-111111111111","date":"2027-01-05","start":"14:00","end":"15:00"},
    {"todoId":"11111111-1111-4111-8111-111111111111","date":"2027-01-05","start":"19:00","end":"20:00"}
  ]
}
```

每批 1–20 段，精确到分钟，限未归档、有截止日的普通待办。开始时间须晚于当前时间，结束最晚为当日 24:00，安排日期不能晚于截止日。允许首尾相接。节假日、课程冲突、已有日程冲突、批内重叠或任一无效输入都会拒绝整批。预览不会自动挪动或跳过。核对后用 `apply_schedule` 提交返回的 `planId`。拒绝、过期、切换学期或版本变化后请重新预览。只新增，不修改历史记录。

## 隔离测试

在根目录运行 `npm run build:renderer` 和 `node --test mcp/*.test.mjs`。测试使用独立的合成数据库。桌面测试启动并关闭一个 Electron 窗口，服务测试使用模拟确认回调。
