# Self_Design_WorkDesktop 方案讨论进度

## 2026-12-25 本机版 0.6.0（T0365）

- [x] 2026-12-25 by codex：确认本机 0.2.2 安装登记和应用归档哈希，更新 0.6.0 版本及升级说明。
- [x] 2026-12-25 by codex：本机备份覆盖 522 个用户文件及 115 个程序文件，SHA-256 和 v6 数据库独立副本完整性检查通过。核心及 MCP 测试 302 项通过。
- [x] 2026-12-25 by codex：初版安装包的隔离 v6 → v9 演练与 10 项 MCP 验证通过，看板验证发现新建项目后可能丢失选中状态。已修改刷新逻辑，等待最新快照。
- [x] 2026-12-25 by codex：修复版 v0.6.0-P2YAaa 构建完成。用已安装 0.2.2 生成隔离学期，验证 0.6.0 升级后数据一致。10 项 MCP 及项目看板、重叠刷新、关联和报告验证通过。
- [x] 2026-12-25 by codex：使用用户目录中通过完整性标记和 SHA-256 校验的未签名安装器，将本机 0.2.2 原位升级到 0.6.0。登记、双快捷方式、112 个程序文件和随包 MCP 配置路径已核对。实装版 10 项 MCP 与看板验证通过，核心 302 项复测通过。验证后 522 个用户文件与备份一致，未启动日用库，首次使用时间服务时才迁移。未实连 DSH 或对外发布。[本机回执](_work/releases/v0.6.0-P2YAaa/local-install.json)

## 2026-12-24 项目与笔记（T0364）

- [x] 2026-12-24 by codex：用户已有手机专注应用，暂缓 0.5，先做 0.6。
- [x] 2026-12-24 by codex：v9 项目与里程碑按学期保存，校验课程及待办引用，导入重映射课程，已有 296 项隔离测试通过。
- [x] 2026-12-24 by codex：按项目与课程汇总实际投入，看板和笔记双向定位，勾选框选择导入，日报周报月报草稿支持新建笔记。验证了禁止覆盖和范围切换保护。
- [x] 2026-12-25 by codex：0.6.0-preview.1 构建通过，P2 至 P4 和 MCP 共 302 项通过。全量 492 项中 480 项通过，12 项 P5 内置 Agent 失败与 T0363 相同。9 项隔离桌面验证通过，含回收站、前置任务完成与重开、并发编辑保留输入，资料选择和文件管理器定位由测试替代系统弹窗。已更新使用说明和路线图。未接触真实数据或 DSH 会话，未覆盖安装。

## 2026-12-24 外部 Agent 协作（T0363）

- [x] 2026-12-24 by codex：复用 v8 执行记录和事务，增加来源审计、批次查询与撤销范围检查。
- [x] 2026-12-24 by codex：MCP 1.4.0 共 12 个工具，支持待办批量写入、查空档、查询回执及撤销，原生对话框默认取消。
- [x] 2026-12-24 by codex：0.4.0-preview.1 的 296 项 P2/P3/P4 与 MCP 测试及 verify:work-session 通过。隔离 Electron 测试模拟弹窗响应，验证取消、写入刷新和整批撤销。全量 486 项通过 474 项，12 项内置 Agent 失败同 T0362 基线。已更新文档，未连接真实 DSH、未触碰用户数据或升级安装。

## 2026-12-24 任务拆解与约束排程（T0362）

- [x] 2026-12-24 by codex：v8 存储子任务、前置任务与作息偏好，导入重映射依赖，原有 284 项测试通过。
- [x] 2026-12-24 by codex：桌面及 MCP 共用依赖校验、作息、分段与截止风险提示。已修正重排把缓冲计入日程时长的问题，合成场景验证通过。
- [x] 2026-12-24 by codex：P2/P3/P4 与 MCP 291 项全部通过。补测远期学期后全量 481 项通过 469 项，12 项内置 Agent 失败与上轮 DSH_RUNTIME_UNSUPPORTED 基线一致。桌面验证覆盖新功能、综合操作、分类滚轮、框选、时间编辑、重复和导入导出。README、MCP 说明及开发方向已同步。开发版 0.3.0-preview.2 使用 v8，未安装或访问真实数据。

## 2026-12-24 任务进度、重排、实绩（T0361）

- [x] 2026-12-24 by codex：整理[开发方向](docs/开发方向.md)，确定独立进度、实际投入、剩余预算和补排口径。
- [x] 2026-12-24 by codex：v7 可空进度、秒级计时、重排锁和补排关系已接入，桌面与 MCP 共用方案、版本与时效校验。
- [x] 2026-12-24 by codex：P2、P3、P4 和 MCP 共 284 项通过。合成学期验证了重启计时、补录、进度独立、重排确认与失效、旧库升级和 JSON 往返。桌面框选、菜单、重复日程、时间编辑、导入导出及 `verify:work-session` 通过。
- [x] 2026-12-24 by codex：全量 474 项中 462 项通过。内置 Agent 的 12 项失败与原提交 `095a622` 的 P5 基线一致，涉及 DSH_RUNTIME_UNSUPPORTED。开发版 0.3.0-preview.1 未覆盖安装，未读写真实业务数据。v7 无法用 0.2.2 直接打开，实际升级前须备份。

## 2026-12-23 MCP 指定时段批量排程（T0354）

- [x] 2026-12-23 by codex：新增 preview_schedule_items，复用日历冲突规则及原有 planId、弹窗和批量创建路径。自动排程单独保留。
- [x] 2026-12-23 by codex：P2/P3/MCP 238 项通过，0.2.2 打包版独立 MCP 测试 3 项通过。合成场景验证 4 项待办新增 5 段、单次版本递增、首尾相接、冲突整批拒绝、过期与拒绝不写入。正常关闭本机 0.2.1 后备份用户目录 522 个文件及旧程序，SHA-256 与独立副本数据库检查通过。
- [x] 2026-12-23 by codex：直接覆盖及保留数据卸载返回 2，Windows Restart Manager 确认 DSH 占用旧版 app.asar。已核对 0.2.1 程序副本与用户数据一致，恢复回滚时删除的 MCP 入口。
- [x] 2026-12-23 by codex：用户退出 DSH 后成功原位升级至 0.2.2，已核对安装登记、双快捷方式和文件哈希。安装版主程序在合成库完成指定时段预览，随包 MCP 服务通过 3 项隔离测试，批量写入使用模拟确认回调。备份与日用目录 522 个文件复核一致，未写入示例、未重启 DSH 或日常实例。[安装回执](_work/releases/v0.2.2-qdAi79/local-install.json)

## 2026-12-23 本机升级 0.2.1（T0353）

- [x] 2026-12-23 by codex：DSH T0352 完成后核对 0.2.0 安装。工作台退出状态下备份用户目录，519 个文件 SHA-256 一致，副本 v5 完整性和外键正常。备份在 %LOCALAPPDATA%/WorkDesktopBackups/20261223-T0353。
- [x] 2026-12-23 by codex：独立副本演练 v5 → v6，完整性、外键及 19 张原表内容摘要通过。项目路径的打包程序启动失败，安装器返回 2。保留旧程序副本，分步执行保留数据卸载和同哈希短路径安装。原位置 0.2.1 注册、程序哈希、双快捷方式、隔离 MCP 四工具和查询、分类和滚轮交互验证通过。安装后 519 份用户文件与备份仍一致，未打开日用库、未实调 DSH 会话。未签名本地包，未发布。[安装回执](_work/releases/v0.2.1-vDAb0b/local-install.json)

## 2026-12-23 工作台 MCP 接入 DSH（T0352）

- [x] 2026-12-23 by dsh:lead：新增配置型 DSH 插件 `mcp/dsh-bundle`，通过官方 MCP 客户端连接仓库 `mcp/server.mjs`，提供 `mcp__workdesktop__` 查询待办、查询日程、排程预览和确认提交四个工具，含中英说明与图标；Node、脚本与工作目录使用当前机器绝对路径，移动后需更新。已安装到本机 desktop profile，bundle 已启用、客户端插件 active，四个工具已注册。
- [x] 2026-12-23 by dsh:lead：`node --test mcp/*.test.mjs` 2/2 通过。未启动工作台且没有 `mcp-session.json` 时，通过 DSH 调用 `list_todos` 返回连接失败提示；未读取真实数据，未实测工作台运行时的查询、预览或原生确认写入。[DSH 插件说明](mcp/dsh-bundle/README.md)

## 2026-12-23 待办分类和时间滚轮（T0351）

- [x] 2026-12-23 by codex：增加预设和自定义分类校验，数据库 v6 使用可空扩展列保留原有分类和关联。
- [x] 2026-12-23 by codex：13 个预设、分类选色和时分滚轮已接入。渲染构建、P2/P3/MCP 共 237 项测试和独立 Electron 交互脚本通过。v5 → v6 仅验证合成库，旧版不能打开 v6，启动开发版前需备份。未改日常库或安装版。

## 2026-12-23 外部 Agent MCP（T0350）

- [x] 2026-12-23 by codex：核对时间服务和刷新路径，接入默认关闭的本机桥、独立 MCP 服务与排程预览及确认。
- [x] 2026-12-23 by codex：渲染构建和 7 项测试通过。直接从源码启动 Electron 测试失败，改用项目开发启动路径后隔离学期查询及退出清理通过。合成库确认回调验证取消、版本变化、重复提交和批量新增。未实测原生弹窗点击，未接真实数据或更新安装包。共享台账体检仍有历史缺失项。[使用指南](mcp/README.md)

> 项目：Self_Design_WorkDesktop | 更新：2026-12-05 by qoder | 台账：T0017（规划）、T0020（P1）、T0029（P2-01）、T0033（P2-02）、T0040（P2-03）、T0041（P2-04）、T0042（P2-05）、T0043（P3-01）、T0044（P3-02）、T0045（Git 约定）、T0046（P3-03A）、T0047（启动修复）、T0048（P3-03B1）、T0049（P3-03B2）、T0050（P3-03B3）、T0060（P3-03B4）、T0061（P3-03B5）、T0062（P3-03B6）、T0065（P3-03B7）、T0068（P3-04）、T0069（P4-01）、T0071（P4-02）、T0073（P4-03）、T0113（P6-04）、T0190（界面重制调研）、T0191（界面重制实现，待开工）

## 2026-12-08 工作区清理（T0230）

- [x] 2026-12-08 by codex：清退 480 个旧安装包及编译文件、`node_modules`、`dist` 和 761 个合成测试目录。C 盘实际增加约 18.94 GiB，余 36.82 GiB。按单独授权清除 D 盘 12 月 6 日中断归档，释放 5.07 GiB，保留 11 月 28 日已核归档。P6-03 三份关键证据哈希核对通过，T0211 的完整归档方案停用。[执行记录](docs/工作区精简计划.md#2026-12-08-执行结果t0230)
- [x] 2026-12-08 by codex：本机安装登记、开始菜单入口和已装 0.2.0 的 EXE/ASAR 哈希核对通过。源码及构建输入未改，依赖和 renderer 构建留待下次开发重建。台账体检新增两条已清退的历史候选安装器引用（E0396、E0460），与既有缺失项一并记录。[本机回执](_work/storage-20261208-T0230/)

## 2026-12-08 工作区精简清理计划（T0229）

- [x] 2026-12-08 by codex：复查项目逻辑大小 24.40 GiB，其中 `_work` 23.88 GiB。确认 T0211 的 14 个直接清理目标已移除，P6-03 的 C 盘源目录仍有 10.44 GiB，D 盘 12 月 6 日的 9.44 GiB 副本缺完成校验清单。发布的两个安装器已核对，制定仅保留必要代码和说明的分批方案。本轮只做盘点及计划。[工作区精简计划](docs/工作区精简计划.md)

## 2026-12-06 工作区空间盘点（T0210）

- [x] 2026-12-06 by codex：只扫描本项目文件元数据并跳过重解析点，长路径复扫无目录错误。项目逻辑占用 31.48 GiB，其中 `_work` 30.97 GiB，C 盘可用约 18.0 GiB。优先候选是 6 份旧 `win-unpacked` 和 2 份重复发布 ZIP，合计约 2.37 GiB；明确来自 P4/P5 测试的合成夹具约 4.71 GiB；仍被历史验收引用的 `_work/p6-03` 约 10.44 GiB，建议迁往 D 盘并保留路径索引。保留两个公开版本的安装器、回执、源码和日用资料。盘点未执行删除或迁移。[候选清单](_work/storage-20261206-T0210/cleanup-candidates.json) · [长路径统计](_work/storage-20261206-T0210/longpath-inventory.json)

## 2026-12-06 本机升级到 v0.2.0（T0209）

- [x] 2026-12-06 by codex：核对 GitHub 最新公开版 `v0.2.0` 及安装包 SHA-256。按用户授权复制现有工作台资料到本机独立备份目录，并校验备份。在原当前用户安装位置将 `0.1.0` 覆盖升级到 `0.2.0`（构建提交 `f07a702`）。新版 Windows 安装登记、开始菜单入口、隔离启动、编辑器、Markdown 预览及 SQLite 冒烟均通过，验证结束时日用资料与备份一致。[本机升级回执](_work/releases/v0.2.0-check-f07a702/installed-local-T0209/upgrade.json)

## 2026-12-05 发布 v0.2.0 预览版（T0195）

- [x] 2026-12-05 by codex：公开发布 [v0.2.0 Windows x64 预览版](https://github.com/Silent297/Self_Design_WorkDesktop/releases/tag/v0.2.0)，标签指向独立 Windows 验收提交 `f07a702`，该标签包含新版 README。安装包、校验值、源码清单、安装回执和内置 Agent 回执均核对 GitHub 端 SHA-256，匿名安装包下载返回正确长度。参见 [Windows 验收](https://github.com/Silent297/Self_Design_WorkDesktop/actions/runs/47485327057) 和 [发布核验](_work/releases/v0.2.0-check-f07a702/github-release-verification.json)。

## 2026-12-05 v0.2.0 预览版准备（T0194）

- [x] 2026-12-05 by codex：同步应用和锁文件版本为 `0.2.0`，README 与发布说明补充内置 Agent、旧 DSH 会话、备份升级及回退方式。[v0.2.0 发布说明](docs/v0.2.0发布.md)
- [x] 2026-12-05 by codex：Windows 验收使用公开 `v0.1.0` 安装器的固定 SHA-256。首次安装和卸载测试结束后，先在首版创建合成 v4 数据库并保存备份，再用候选覆盖安装，核对已装字节、快捷方式、v5 数据及卸载后的保留情况。内置 Agent 验收与安装回执随同一工作流产物存档。
- 候选验收使用用户授权的 `codex/windows-release-check` 测试分支。各轮结果以相应提交的 [Windows release check](https://github.com/Silent297/Self_Design_WorkDesktop/actions/workflows/windows-release-check.yml) 回执为准。

## 2026-12-05 新版发布审核（T0193）

- [x] 2026-12-05 by codex：核对 `0ab62a7` 的浅色、深色与跟随系统截图。P2 至 P5 串行回归 465/465。Windows x64 NSIS 本地构建通过，校验安装器字节数、SHA-256 与同提交清单。该审核包仍使用历史版本号 `0.1.0`。[回归日志](_work/release-review/T0193-0ab62a7/node-regression.log) · [构建清单](_work/releases/v0.1.0-On9qEW/source.json)
- [x] 2026-12-05 by codex：用 GitHub 首版提交 `6699826` 的源码生成合成 v4 档案。新版解包程序通过日程界面的读取入口升级到 v5，课表、日程、待办和业务版本一致，SQLite 完整性及外键检查通过。首版拒绝打开 v5，且能重新打开升级前保留的 v4 副本。以空白 DSH 目录和本机模拟模型验证包内自有 Agent，授权、提案、取消、续聊和崩溃恢复通过。[升级回执](_work/release-review/T0193-0ab62a7/upgrade-pbhBeV/summary.json) · [Agent 回执](_work/p5/standalone-7e4f1ef4/summary.json)
- [ ] 发布前选定新版版本号，建议 `v0.2.0` 预览版。同步包版本、README 与发布说明，说明升级前备份与回退，以及内置 Agent 不导入旧 DSH 会话。对最终候选在干净 Windows 上验收首次安装、从公开 `v0.1.0` 覆盖升级和卸载。此次审核使用合成档案和本机模拟模型，现有安装、GitHub 分支、标签及 Release 未改动。

## 2026-12-05 前端界面重制落地（T0191）

用户拍板「按推荐来」：A 暖纸感配色 + B 现代极简控件密度 + C 可切换深色模式；字体沿用系统字体。改造前后截图与对照图板在 `_work/ui/`（本地，未入库）。

- [x] 2026-12-05 by qoder：P0 基线。Node 回归 P2 144/144、P3 89/89、P4 41/41、P5 190/190 全绿；新增 `scripts/ui/shoot.cjs`（合成学期 / 待办 / 笔记 / Agent 会话，隔离档案与隔离 DSH_HOME）。
- [x] 2026-12-05 by qoder：P1 令牌。新增 `src/renderer/tokens.css`；`index.html` 与 `scripts/p2/build-renderer.mjs` 接入；`styles.css` 的色值、字号、圆角、阴影全部改为引用令牌。
- [x] 2026-12-05 by qoder：P2 外壳。布局预设从第二排按钮改为顶栏「布局」菜单；模块开关改标签组；新增主题切换（跟随系统 / 浅色 / 深色，偏好写入布局文件，旧文件自动补 `theme`）；面板圆角 + 阴影；按钮分主 / 次 / 幽灵 / 图标。
- [x] 2026-12-05 by qoder：P3 日程与待办。学期设置、导入、导出、导入记录、回收站、恢复时间视图改为右侧图标按钮；整点线加深、半小时线减淡；事件块加左侧色条；当前时间线改细线 + 圆点；待办元信息改 chip，重要项用左侧色条。
- [x] 2026-12-05 by qoder：P4 笔记。侧栏随面板宽度收放并高亮当前文件；编辑器语法色引用令牌（新增直接依赖 `@lezer/highlight@1.2.5`）；Markdown 预览补齐排版；窄文档下工具条压成两行；放大笔记时槽位补回随窗口高度伸展的规则。
- [x] 2026-12-05 by qoder：P5 Agent。模型回复按 Markdown 渲染（原始 HTML 转义，链接与图片不可点击）；输入区改浮起圆角输入条；模式切换改分段控件；修掉流式结束后底部卡片重复最后一条回复的问题。
- [x] 2026-12-05 by qoder：P6 深色 + P7 细节。深色覆盖日历色块、CodeMirror、对话框与浮层；过渡动效尊重 `prefers-reduced-motion`；自定义滚动条与统一聚焦环；首页入口补一句说明。
- [x] 2026-12-05 by qoder：同步更新受布局影响的检查：布局预设改走菜单（`choosePreset`）、日程块样式断言改为新令牌值、编辑器点击改为点首行、Agent 面板尺寸断言改为新布局。
- [x] 2026-12-05 by qoder：顺带修三处与改造无关的既有缺陷，均先用 HEAD 基线复现确认：①`verify-time-operations` / `verify-time-productivity` / `verify-transfer` 的 `dialog` 选择器命中 Agent 对话框，改为 `.time-dialog`；②右键菜单在滚动事件晚于 `contextmenu` 到达时会被立刻关掉，改为下一帧再显示；③批准操作后的外部变更提示与可恢复草稿列表可能不一致，改为以恢复列表为准。
- [x] 2026-12-05 by qoder：验收。Node：P2 144/144、P3 90/90、P4 41/41、P5 190/190。Electron：`verify:p3` 14/14、`verify:p4` 5/5、`verify:agent` 通过；`verify-calendar-menus` 另连跑 3 次均通过。截图覆盖浅色、深色与跟随系统深色三种状态。
- [x] 2026-12-05 by qoder：T0191 销账。本轮只改界面层与检查脚本，未动业务逻辑、数据库与安装包。

## 2026-12-05 前端界面重制调研与方案（T0190）

- [x] 2026-12-05 by qoder：读现有渲染层（`src/renderer/styles.css` 390 行、`workspace.js`、`time.js`、`notes.js`、`owned-agent.js`）并量化现状：126 个十六进制色值 / 194 处使用、11 档字号、6 档圆角、2 处阴影、0 处过渡、无深色模式；两套导航语义重叠，工具条按钮平铺无主次。
- [x] 2026-12-05 by qoder：从 17 个产品官网抓取 133 张图片，筛出 24 张界面截图做成四张方向图板（A 暖纸感 / B 现代极简 / C 深色专注 / D 色彩时间块），每张含建议配色。本地位置 `_work/ui-research/boards/`，未入库。
- [x] 2026-12-05 by qoder：产出方案文档：现状诊断 9 条、12 项通用改造、设计令牌草案、8 阶段实施路线，以及既有约束（样式不经打包、布局 schema 封闭、verify 脚本依赖钩子、日历 0.9px/分钟写死在 JS、CodeMirror 自带主题）。[界面重制方案](docs/界面重制方案.md)
- [x] 2026-12-05 by qoder：用户拍板「按推荐来」：A 配色 + B 控件密度 + C 可切换深色模式；导航合并、低频按钮改图标、字体沿用系统字体。结论见 [界面重制方案](docs/界面重制方案.md) 第 7 节，实现见上面的 T0191 小节。
- [x] 2026-12-05 by qoder：T0190 销账，T0191 登记为待办。本轮未改动任何界面代码。

## 2026-12-03 笔记单栏编辑（T0180）

- [x] 2026-12-03 by codex：新增「单栏编辑」，沿用同一份 CodeMirror 文档。标题、强调、删除线、行内代码、列表、任务框、引用和链接在编辑器内格式化，光标或选区所在行显示 Markdown 标记。任务框可切换，Ctrl+点击沿用库内链接授权和标题定位。表格和图片在单栏保留源码，可切换到即时预览或阅读查看。[Obsidian 帮助](https://obsidian.md/help/edit-and-read) · [CodeMirror 装饰示例](https://github.com/codemirror/website/blob/main/site/examples/decoration/index.md)
- [x] 2026-12-03 by codex：Electron 笔记界面 20/20，链接 14/14，恢复 12/12，服务测试 Node/Electron 各 41/41。验证覆盖单栏跨行、保存、撤销、复开记忆、窄窗和 1 MiB 笔记，只使用合成文件。现有安装未替换。[单栏回执](_work/p4/p4-01-1796300064704-8d877225/summary.json) · [链接](_work/p4/p4-02-1796300079441-8d74fe80/summary.json) · [恢复](_work/p4/p4-03-1796300091100-6d8d1bc9/summary.json) · [服务](_work/p4/service-1796300110486-4a18a517/summary.json)
- [x] 2026-12-03 by codex：T0180 / E0470 已销账。共享台账体检仍有既有 ERR 37 / WARN 1，没有指向本任务的问题。

## 2026-12-03 笔记源码与即时预览切换（T0179）

- [x] 2026-12-03 by codex：参考源码、分栏预览和阅读的开源布局，在笔记栏提供三个可见入口，并记住上次选择。视图共享原有 CodeMirror 文档，保留草稿和撤销历史。[EasyMDE](https://github.com/Ionaru/easy-markdown-editor) · [Joplin Markdown 指南](https://github.com/laurent22/joplin/blob/dev/readme/apps/markdown.md)
- [x] 2026-12-03 by codex：即时预览跟随当前草稿。窗口较窄且高度允许时上下排布，较矮时保留左右布局。源码模式暂停预览解析与附件读取，阅读视图沿用现有 Markdown、库内链接和附件规则。
- [x] 2026-12-03 by codex：Electron 笔记界面 18/18，覆盖键盘切换、草稿和 Undo/Redo、手动保存、视图记忆、1 MiB 笔记和 125% 缩放。使用合成文件，未替换现有安装。[界面回执](_work/p4/p4-01-1796298939722-b599dccb/summary.json)
- [x] 2026-12-03 by codex：链接验收 14/14，草稿恢复 12/12，服务测试 Node/Electron 各 41/41。首轮 Windows 临时测试目录重命名返回 EPERM，后续复验通过。[链接](_work/p4/p4-02-1796299005641-dc7828bc/summary.json) · [恢复](_work/p4/p4-03-1796299014140-d4579495/summary.json) · [服务](_work/p4/service-1796299030951-1efe38a7/summary.json)
- [x] 2026-12-03 by codex：T0179 / E0468 已销账并刷新看板。全局体检仍为既有 ERR 37 / WARN 1，没有指向本任务的问题。

## 2026-12-03 独立 Agent 真机验收（T0178）

- [x] 2026-12-03 by codex：在新建隔离会话复用本机已保存模型，实测收到真实模型回复。使用当前导入学期，通过授权工具读取真实日程和未完成待办，对照业务库逐条核对 ID。
- [x] 2026-12-03 by codex：补充 `time_read_todos` 的完成状态筛选，按关联日程计算有效完成状态。提案工具显式公布变更字段契约，保留原有校验与授权。Agent 回归 190/190。
- [x] 2026-12-03 by codex：模型首次提交的字段不符被拒，修正工具定义后通过空闲段、课程和提案工具生成单条排程提案。用户确认具体条目后通过原生审批写入。业务版本前后比对确认只有该条日程变化，窗口关闭后再用只读连接核验业务条目和原生审批回执。验收未接入笔记，工作台现有安装未替换。[真机回执](_work/T0178/visit-f243dfe4/result.json) · [重开核对](_work/T0178/visit-f243dfe4/reopen-check.json) · [Agent 回归](_work/T0178/agent-tests.tap)
- [x] 2026-12-03 by codex：T0178 / E0466 已销账并刷新看板。全局体检为既有 ERR 37 / WARN 1，没有指向本任务的问题。

## 2026-12-03 已完成待办回收站（T0176）

- [x] 2026-12-03 by codex：SQLite v5 在同一事务内记录待办进入有效完成的本地日期。恰满 7 天仍显示在待办列表，第 8 天进入当前学期的回收站。有效完成沿用直接勾选或全部关联日程完成的规则。日常项目继续保留在待办列表。
- [x] 2026-12-03 by codex：旧库按可连续追溯的执行记录回填日期，无法确认的已完成项从升级当天开始计时。缺少时间的 JSON 导入项从导入当天开始计时。历史日历、SQLite 备份与便携 JSON 仍包含待办业务数据，便携格式保持原有字段。
- [x] 2026-12-03 by codex：待办工具栏可查看回收站并取消完成。取消完成后待办回到原分类，再次完成重新计时。Agent 默认读取待办时在结果上限之前过滤回收站，日程查询保留授权范围内的历史日程。
- [x] 2026-12-03 by codex：Node 基础、布局和 Agent 回归共 422/422；Electron 时间界面 17/17；独立 Agent 的本地模拟模型确认工具结果没有回收站待办。旧版合成档案的启动副本仍为 v4，当前验证副本升级后业务摘要一致。[Node](_work/T0176-node-tests.tap) · [界面](_work/p3/p3-03a-1796280845574-b3521a69/summary.json) · [Agent](_work/p5/standalone-0511d8a4/summary.json)
- [x] 2026-12-03 by codex：T0176 / E0462 已销账并刷新看板。全局体检仍有既有 ERR 37 / WARN 1，未发现指向本任务的问题。真实档案和现有安装未参与升级。

## 2026-12-03 工作台自有 Agent（T0175）

- [x] 2026-12-03 by codex：用户授权实现。模型对话与合成验证改用 Electron UtilityProcess 内的自有 Worker，接线沿用 host 接口，业务权限、提案、人工审批和模型配置沿用现有服务。外接 Agent 的界面与 IPC 从当前构建入口移除。
- [x] 2026-12-03 by codex：落地独立 SQLite 会话、请求接纳、流式模型适配、工具循环、取消与中断标记。旧 DSH 会话目录原样保留，新会话存入独立目录。
- [x] 2026-12-03 by codex：工作台开发版和 Windows 解包版均通过合成端到端验证。覆盖流式工具参数拆包、授权待办读取、工具结果回填、待批准提案、请求去重、首个 token 前取消、重启续聊与 Worker 强制中断后的无重发恢复。首次包内验证发现缺少 Zod，升格为直接依赖后复验通过。[最终包内回执](_work/p5/standalone-30c47834/summary.json)
- [x] 2026-12-03 by codex：生成本地 Windows 安装候选，最终安装器 SHA-256 与清单一致，ASAR 中主进程、Worker、SQLite 存储和渲染构建与当前输入一致。验证使用同一批解包程序。[安装候选](_work/releases/v0.1.0-pA3XMN/SelfDesignWorkDesktop-0.1.0-windows-x64-setup.exe)
- [x] 2026-12-03 by codex：Node、Electron 各 188/188 项，Agent 20/20 组、布局 15/15 组、工作台整合 15/15 组。修正初始历史窗口大小，沿用 50 条首屏分页。开发启动器兼容无依赖的历史测试夹具。[Agent](_work/p5/p5-01b5b-desktop-1796276812147-c8c27d3b/summary.json) · [布局](_work/p3/p3-02-1796277023267-0e48c46b/summary.json) · [整合](_work/p3/p3-04-1796276972303-3eb8fc8a/summary.json)
- [ ] USTC 真实网关验证待明确授权。本地 Windows 已完成包内合成验证，独立无 DSH 的 Windows CI 已加验证入口，待运行。
- [x] 2026-12-03 by codex：T0175 / E0460 已销账并刷新看板。全局体检 ERR 37 / WARN 1，没有指向 T0175 的问题。

## 2026-11-29 清理旧 P3 开发运行时（T0146）

- [x] 2026-11-29 by codex：用户授权清理盘点第 1 项。预检确认 234 个旧运行时子目录与共享 Electron 的文件路径及大小一致，逻辑共 87,547,607,550 字节，未发现占用这些副本的进程。[精确清单](_work/storage-20261129-T0146/plan.json)
- [x] 2026-11-29 by codex：删除 234/234 个 `run-*/runtime`，零失败、零剩余。C 盘可用空间从 25.11 GiB 增至 106.68 GiB，净增 81.57 GiB。234 个同级 `app` 目录均在，共享 Electron 和正式安装的 EXE、ASAR 前后哈希一致。[执行回执](_work/storage-20261129-T0146/result.json)
- [x] 2026-11-29 by codex：T0146 / E0413 收工，看板已刷新。全局体检报告 ERR 36 / WARN 2。

## 2026-11-28 本机安装替换（T0139）

- [x] 2026-11-28 by codex：以当前用户安装构建自 `6617ff1` 的本地 `0.1.0`，核对程序、ASAR、模型配置与网络代码及开始菜单入口。已装版本通过空白隔离档案启动冒烟，并用内存配置验证可保存 `http://127.0.0.1:3425/v1`。[安装回执](_work/releases/v0.1.0-wRceMe/installed-local-T0139/install.json)
- [x] 2026-11-28 by codex：新版验收后卸载原 `validation.5` 程序，核对旧注册项和入口均已移除。新版开始菜单入口为 **SelfDesign WorkDesktop**。用户资料目录未用于此次验证。[替换回执](_work/releases/v0.1.0-wRceMe/installed-local-T0139/replace.json)

## 2026-11-28 本机 HTTP 模型接口（T0138）

- [x] 2026-11-28 by codex：本地版模型配置支持 `http://127.0.0.1:端口/v1`；其他主机地址仍要求 HTTPS。保存配置时规范化地址，模型进程按实际协议和端口限制连接，继续拒绝重定向。
- [x] 2026-11-28 by codex：Agent 回归 188/188 通过，覆盖本机 HTTP 配置保存、持久化和地址限制。隔离 DSH 子进程通过 [HTTP](_work/p5/model-protocol-1795877767387-4b33824a/summary.json) 和 [HTTPS](_work/p5/model-protocol-1795877789023-73c33042/summary.json) 模拟流式对话，使用合成数据和测试密钥。本次变更只提交本地 Git。

## 2026-11-28 发布 v0.1.0（T0137）

- [x] 2026-11-28 by codex：公开发布 [v0.1.0 Windows x64 预览版](https://github.com/Silent297/Self_Design_WorkDesktop/releases/tag/v0.1.0)，标签指向独立验收提交 `6699826`。安装器、选装桥接插件、校验值、源码清单和验收回执均核对 GitHub 端大小及 SHA-256。
- [x] 2026-11-28 by codex：在 `README.md` 补齐首版下载和校验入口、开始菜单启动、旧试用版升级、日程与笔记入门、模型配置和 DSH 连接说明。

## 2026-11-28 首版发布准备（T0136）

- [x] 2026-11-28 by codex：`0.1.0` NSIS 使用正式的 `SelfDesignWorkDesktop` 安装身份，当前用户安装自动创建「学习工作台」入口。构建脚本生成同次安装器、选装桥接插件、SHA-256 和 Git 提交清单。新增用户说明、发布说明草稿和需要包含的第三方许可声明。
- [x] 2026-11-28 by codex：模型对话可检测常见 DSH 安装路径，也可用原生文件选择器保存自定义路径。启动前核对兼容版 EXE 和 ASAR。在已装候选里通过缺失 DSH 时本地业务可用、拒绝不匹配文件、换目录选择实际 DSH、重启后合成对话等验证。
- [x] 2026-11-28 by codex：本机独立首装、开始菜单快捷方式、已装应用、重装及卸载通过。合成学期和待办重启可见，实际保存独立 Markdown 文件，重装与卸载前后合成文件字节一致。验证未替换 `validation.5`。见[实装验证](_work/releases/v0.1.0-775Kbr/install-check/result.json)和[应用回执](_work/releases/v0.1.0-775Kbr/install-check/installed-app.json)。
- [x] 2026-11-28 by codex：P2 至 P5 串行回归 459/459 通过。首轮并行打包时 Agent 关闭有一项超时，定向和全套复跑通过。NSIS 首轮临时卸载器退出 2，补齐构建进程环境后成功。见[全套测试日志](_work/releases/first-release-regression.log)。
- [x] 2026-11-28 by codex：`6699826` 的候选在无 DSH 的独立 Windows 环境通过首装、开始菜单、打包启动、Markdown/SQLite 与卸载清理。回执中的安装包 SHA-256 与下载文件一致。[独立 Windows 验收](https://github.com/Silent297/Self_Design_WorkDesktop/actions/runs/46150996520)
- [x] 2026-11-28 by codex：独立 Windows 首次构建确认 Electron 45 的 npm 包安装成功后仍缺少 `dist`。发布脚本现在在缺少二进制时调用锁定版本的 Electron 安装器，验收步骤输出提交、安装包哈希和验收回执。[首次独立运行](https://github.com/Silent297/Self_Design_WorkDesktop/actions/runs/46146825804)
- [x] 2026-11-28 by codex：独立环境已通过构建、安装登记与已装字节核对，快捷方式校验发现不同环境的结果不一致。统一采用现有产品名 **SelfDesign WorkDesktop** 作为开始菜单快捷方式名，并在验收中核对文件、注册名和实际目标。[第二轮独立运行](https://github.com/Silent297/Self_Design_WorkDesktop/actions/runs/46148465156)
- [x] 2026-11-28 by codex：独立复验通过开始菜单、打包启动和冒烟。旧脚本在安装目录消失后检查到快捷方式仍在。验收改为用临时副本和 `_?=` 等待实际卸载进程，并要求目录、快捷方式和两条安装登记全部清除。[第三轮独立运行](https://github.com/Silent297/Self_Design_WorkDesktop/actions/runs/46149727305)

## 2026-11-28 安装本机 DSH 桥接插件（T0135）

- [x] 2026-11-28 by codex：用户授权安装。用 DSH Desktop 自带 CLI 离线安装 `@selfdesign/dsh-workbench-bridge@0.1.0`，已登记为 Desktop profile 的 bundle。本地归档保存在 profile 专用包目录，安装前备份了包清单、锁文件和存在的 workspace 配置。
- [x] 2026-11-28 by codex：核对安装后的 4 个文件与源码哈希一致，模块可加载。安装步骤结束时 Cordis patch 的哈希与安装前一致。既有 5 个直接依赖仍可定位，锁文件的 importer、packages 和 snapshots 各只增加桥接的一条记录。隔离验证确认已装 bundle 可解析，按 ID 覆盖可启用。见 [已安装插件的启用方式](docs/DSH运行中会话桥接.md)和[配置合并验证](_work/p5/installed-dsh-bridge-1795866948809/summary.json)。
- [x] 2026-11-28 by codex：用户提供并授权唯一目标 Session 后，备份原 Cordis patch 并追加只读桥接条目，配对链接保存在 Desktop profile。原运行的 DSH 进程热应用，回环监听与进程归属核对通过。使用工作台 Agent 服务完成配对、单会话范围、活动状态和只读历史读取验证，无原会话内容或配对密钥写入项目、聊天及台账。
- [x] 2026-11-28 by codex：T0135 / E0387 收工，看板已刷新。全局台账体检仍是既有 ERR 22 / WARN 1。
- [ ] 已安装工作台的升级和真实会话发送待单独推进。

## 2026-11-28 运行中 DSH 宿主桥接（T0134）

- [x] 2026-11-28 by codex：认领 T0134。核对本机 `0.2.1-rc.5` 的 Desktop Host、插件热应用、活动 Agent 和流式事件接口。本轮使用隔离档案和测试会话。
- [x] 2026-11-28 by codex：实现单活动会话的桥接插件与「外部 DSH」连接入口。默认只读，发送需在 DSH 插件配置中显式启用。请求在派发前持久登记，发送结果不明可查询回执。启用与回执目录配置见 [DSH 运行中会话桥接](docs/DSH运行中会话桥接.md)。
- [x] 2026-11-28 by codex：在安装包内的 Desktop Host 与隔离 Electron 工作台上通过六项专项检查。同一 Host 热加载和热卸载，工作台在原测试 Session 续聊，模型读到加载前原端消息。验证实时输出、提交后的文本、会话边界、并发去重、热重载后的回执及断线。见[专项结果](_work/p5/dsh-bridge-7Gidjy/summary.json)和[插件包](_work/p5/dsh-bridge-package-1795865833218/selfdesign-dsh-workbench-bridge-0.1.0.tgz)。
- [x] 2026-11-28 by codex：最终 Renderer 构建通过，Node 与 Electron 各 187/187，Agent 回归 26/26 组，源码哈希在运行期间一致。见[最终回归](_work/p5/p5-01b5b-desktop-1795865811903-98beeb12/summary.json)。上一轮回归的检查均过，源码在运行中改动导致报告无效，已使用最终源码重跑。
- [x] 2026-11-28 by codex：T0134 / E0385 收工，看板已刷新。全局体检仍有既有 ERR 22 / WARN 1，无 T0134 新问题。
- [ ] 日常 DSH profile 的 bundle 安装和指定会话只读联验已由 T0135 完成。真实会话发送、工作台业务工具、取消和已安装版升级仍待推进。

## 2026-11-28 本机就地升级（T0133）

- [x] 2026-11-28 by codex：以原当前用户安装身份将 `0.1.0-validation.4` 就地升级至 `0.1.0-validation.5`。新版包含日程样式、多模型配置持久化、Agent 对话布局、授权学期读取修复和时间块图标。
- [x] 2026-11-28 by codex：两阶段 NSIS 构建通过，ASAR 内 55 个源码与构建输入逐字节匹配，安装器、应用及卸载器各嵌入 7 尺寸图标。旧程序正常退出，安装器退出码为 0，已装程序、ASAR、卸载器与构建 SHA-256 一致。开始菜单入口更新为 **SelfDesign WorkDesktop (validation.5)**。从原安装位置用空白隔离档案正常启动和关窗，隔离数据库 `quick_check` 通过。见[构建清单](_work/p6-04/upgrade-validation5-1795863186653/bundle.json)和[实装回执](_work/p6-04/upgrade-validation5-1795863186653/installed-check/result.json)。

## 2026-11-28 Windows 应用图标（T0132）

- [x] 2026-11-28 by codex：采用用户选定的第一版「时间块」图标。深青色圆角底、米白与薄荷绿三块图形，外部透明。将同一图源接入 Electron 窗口和 Windows 打包配置。产品名称沿用当前设置。
- [x] 2026-11-28 by codex：Renderer 构建和布局回归 87/87 通过。Windows x64 NSIS 验证包构建完成，应用、安装器、卸载器内的 16、24、32、48、64、128、256 px 图标逐帧核对一致。解包应用用空白隔离档案启动，窗口从 ASAR 读到 512 px 图源。见[核验记录](_work/p6/icon-verification-1795861688124/icon-verification.json)和[图标预览](_work/p6/icon-verification-1795861688124/time-block-preview.png)。
- [x] 2026-11-28 by codex：直接构建的 NSIS 临时进程退出 2，复用项目现有的构建环境补齐脚本后两阶段成功。布局测试的沙盒子进程 `EPERM` 经复跑解决。验证范围包含打包资源和解包启动，当前安装版本尚未升级。

## 2026-11-28 已授权学期的模型读取（T0131）

- [x] 2026-11-28 by codex：使用独立合成学期复现。学期授权生效，`time_read_semester` 和 `time_read_todos` 执行成功，但 DSH SDK 的工具输出渲染器返回空内容，模型收到的工具消息没有查询结果。见[修复前真实模型复现](_work/p5/live-semester-vOmUal/summary.json)。
- [x] 2026-11-28 by codex：按 SDK 的 `render(input, result)` 接口将业务工具返回的受限结果序列化为文本块。保留原有学期范围、审批和撤销权限。用 `qwen3.8-flash-next` 复测，模型在同一轮从工具结果读出合成学期名和待办名。见[真实模型复测](_work/p5/live-semester-ncyGyZ/summary.json)和[回环模型请求回归](_work/p5/model-protocol-1795860707541-27e291f1/summary.json)。
- [x] 2026-11-28 by codex：业务授权与模型网络相关测试 23/23 通过。扫描本轮复测档案和证据共 87 个文件，未发现明文测试凭据。
- [x] 2026-11-28 by codex：用户指定后续真实模型测试默认使用 `https://api.llm.ustc.edu.cn/v1` 的 `qwen3.8-flash-next`。本机测试配置 `_work/local-test-model/ustc.json` 由 Git 忽略，API 密钥通过 Windows 当前用户 DPAPI 加密保存。此次验证使用合成业务数据及隔离档案，开发版已修复，安装包待后续更新。

## 2026-11-28 Agent 试用反馈（T0130）

- [x] 模型配置支持多个命名配置及选择、编辑和删除，重启恢复上次选择。配置由系统加密保存在本机。切换模型需先断开当前连接。
- [x] 模型对话占据 Agent 主区域，输入框和发送按钮位于底部。「会话」与「业务工具」按需打开，授权、审批和恢复都在业务工具内。
- [x] 隔离的 Electron 开发构建已实测两个模型的保存、进程重启和切换权限。合成对话在 1160 × 780 和 820 × 600 窗口验证。见[专项验证](_work/p5/agent-review-DQ11mG/summary.json)、[对话](_work/p5/agent-review-DQ11mG/01-chat.png)、[模型配置](_work/p5/agent-review-DQ11mG/02-model-settings.png)及[小窗口](_work/p5/agent-review-DQ11mG/03-chat-narrow.png)。
- [x] Renderer 构建通过。P5 回归复跑通过，Node 和 Electron 各 187/187 项，另有 25 项桌面检查。首次复跑有一项既有审批测试间歇失败，最后一轮通过。见[回归结果](_work/p5/p5-01b5b-desktop-1795859540516-41105bb9/summary.json)。
- [ ] 等待用户验收截图和交互。截图使用合成对话，真实模型服务尚待试用，已安装的 `validation.4` 尚未纳入此次改动。

## 目标

## 2026-11-28 日程时间块样式（T0129）

- [x] 2026-11-28 by codex：采用「时间管理」的专业课、通识课和五类待办配色，包含悬停色、重要标记及完成和失败样式。标题由 10 px 增到 13 px。块内移除起止时间行，悬停和编辑窗口可查看时间。
- [x] 2026-11-28 by codex：七套分类色与参照源码逐项一致。Renderer 构建通过，Electron 日程 16/16、拖拽与调整时长 15/15、时间轴与坐标单测 7/7。见[日程回归](_work/p3/p3-03a-1795849200017-9903b068/summary.json)和[拖拽回归](_work/p3/p3-03b3-1795849207920-1051cb27/summary.json)。实测范围为开发构建和合成档案。

## 2026-11-28 工作区空间清理（T0127）

- [x] 2026-11-28 by codex：将 P6-03 的 16 个旧解包目录、共 1,565 个文件移到 `D:\SelfDesignWorkDesktop-archive-20261128`。源文件和归档副本的 SHA-256 逐一核对后移除 C 盘副本。C 盘可用空间由 29.36 GiB 增至 34.97 GiB。当前 `validation.4` 安装包及 ASAR 校验通过。
- [x] 2026-11-28 by codex：归档保留原相对路径，旧实验需要原路径时可按每目录清单中的 `source` 和 `archive` 恢复。索引见本地[归档结果](_work/storage-20261128/result.json)，文件级清单位于 D 盘归档根目录。

## P6-04 产品验收证据汇总与人工闭环准备（T0113）

- [x] 2026-11-28 by codex（T0128）：为当前已装 `validation.4` 补建 Windows 开始菜单入口 **SelfDesign WorkDesktop (validation.4)**。回读确认快捷方式直接指向经 SHA-256 核验的已装程序，启动参数为空；本机入口用于当前验证版的正常启动。
- [x] 2026-11-28 by codex：完成独立当前用户安装 `validation.3` 和升级到 `validation.4`，两轮正常启动及退出、已装字节和注册路径核对通过。合成学期与待办的业务导出哈希一致。交付包在下载目录。见[候选安装与中断恢复](docs/P6-04候选安装与中断恢复.md)。
- [x] 2026-11-28 by codex：独立验证产品卸载后，使用交付版 `validation.4` 从空目标全新安装；新空白档案启动和 SQLite 完整性检查通过，窗口正常关闭。已装版本保持 `validation.4`。
- [x] 2026-11-26 by codex：独立 NSIS 基线 `validation.3` 与升级候选 `validation.4` 已构建、核对 ASAR 和完整性级别。候选使用独立安装身份；已装 R5 v2 文件哈希复核一致。
- [x] 2026-11-26 by codex：合成 Electron GUI 硬中断复现重连后恢复入口缺失；修复连接状态变化后刷新业务历史。新候选验证了 321 字符 SQLite 备份重开、禁止覆盖、两文件部分落盘、过期恢复预览保留外部编辑和重开后补偿成功。见[候选安装与中断恢复](docs/P6-04候选安装与中断恢复.md)。
- [x] 2026-11-26 by codex：P2 与 P5 文件审批测试 163/163，验收矩阵 20 条原标准维持，A13 更新为候选合成工程分项通过。
- [ ] 产品人工试用及 A04/A05/A07/A09/A18 完整要求未结。A13 已有候选解包 GUI 的合成工程证据，最终产品联验待做。

2026-11-21 by codex：用户在P6-03完成后继续，并明确允许调用子Agent，覆盖此前禁止委派偏好。E0305已认领；两个Qoder/DeepSeek-Flash(high)子任务只读核A01-A20原标准证据与当前R5 v2 source/ASAR绑定，父负责公共验收记录/进度台账、隔离启动入口工程实测和一天规划/一次日志修改人工操作准备。新证据根`_work/p6-04/review-1795254151130`；不读真实notes/旧业务备份/P6-02真实库或截图/原DSH配置会话，不发真实provider、不安装重试或改ACL。人工结论不能代签；P6-04整体尚未通过。

- [x] 2026-11-21—22 by codex：逐项核原A01-A20标准，交付[验收记录](docs/验收记录.md)与[机读矩阵](docs/P6-04验收矩阵.json)。14项有限定工程分项通过、6项完整要求缺口明确，不等于14项完整产品验收；最终用户结论仍未执行。
- [x] 2026-11-21 by codex：已交付隔离入口的PS主体真实启动PID11716，argv仅exe、响应窗口、WM_CLOSE自然exit0；另准备独立合成人验profile和fake日志，schema4/canonicalA8/数量一致，源P6-03 DB字节a14不变，sidecar基线补存；派生入口仅3行路径常量差异、独立复核，无原DSH配置会话/真实笔记/provider。
- [x] 2026-11-21—22 by codex：原T97八集合228条/117唯一文件在修复前全match，ASAR53/54仅meta差异；7个无历史hash模块已新定向84/84+sqlite探针补当前证据（63 before/after）。原生长路径299字符SQLITE_CANTOPEN14、namespace309成功；产品旧源新回归红灯，backup-only中间83/82还暴露重开失败，最终统一两个Storage native路径入口并保留特殊名/no-overwrite。完整P2双runtime各144/144、50 before/after一致，失败全保留。
- [x] 2026-11-22 by codex：新增[人工操作单](docs/P6-04人工验收操作单.md)及用户结果空栏；新合成沙箱GUI未由代理启动。普通合成文字仅回显，字面tool协议不冒充自然规划；用户若做模型闭环，需自行在应用输入配置并主动发送，本轮代理未读密钥/原配置或外发。
- [ ] P6-04整体仍待用户一天规划/日志修改结论；A04/A05/A07/A09/A13/A18的真实/产品缺口不减标。原外部Session续聊/并发不能默认为只读替代已接受。
- [ ] 当前已装R5 v2不含本轮源码长路径修复；旧117绑定当前116/117，ASAR52/54，差异明确为database.cjs代码和package版本meta。本轮未构建/重装，后续新制品与具体安装方案另准备，不沿用旧批准。

## P6-03 正常启动、发布与恢复验证（T0102）

**2026-11-21最终工程结果 by codex：合成范围PASS；主Agent亲自完成，无子Agent。当前已装validation.2，最终31项核对通过、无应用/安装器/合成Host残留。** 详细结果与隔离启动入口见[验证结果](docs/P6-03验证结果.md)。

- [x] 2026-11-21 by codex：定位并复现Windows MIC根因；用户精确批准3新产物副本Low→Medium，保原件/字节/owner/group/DACL，未改任何目录权限/全局策略。
- [x] 2026-11-21 by codex：原005c字节v1真实安装exit0、V1postverify通过；普通真实窗口两轮响应/WM_CLOSE/自然exit0/同合成profile重开通过，无debug/no-sandbox/disable-gpu。
- [x] 2026-11-21 by codex：v2首次RootLowTMP复制旧卸载器变Low→exit2，v1保留；同Shell只复制证实，用户精确批准normalTemp专用目录后，同b054包升级自然exit0，独立V2检查16项、版本.2/文件/两键/canonical通过。
- [x] 2026-11-21 by codex：v2两轮普通启动/关闭/重开通过；31项最终核对含当前App f9d/ASAR b79/卸载器f6b、schema4/counts各1/含当前WAL状态canonicalA8一致。旧V1 current-success原样备份并失效，当前V2以实际run/最终快照为准。
- [x] 2026-11-21 by codex：与已装代码字节绑定的API备份、新目标恢复、安装前实际备份新目标恢复全过，原合成档案/备份未被恢复逻辑改写；synthetic ownedHost协议断开/重连与相同身份通过，真实provider0。
- [x] 2026-11-21 by codex：普通已装v2原生UI连接合成模型→connected→主动断开→disconnected，发送禁用/业务工具未授权，本地Synthetic Todo A与日程仍正常；owned HWND截图保留、正常关闭自然exit0。新增只读发布检查同时拦Low主包与LowTMP，正反例15/0；隔离启动入口已准备并语法检查。
- [ ] 人工日常试用/P6-02周12/13截图/A04与P6-04仍另待；不以本次合成工程通过代替真实数据迁移、真实provider或原外部DSH会话验收。

以下为本轮各时点历史，旧“未应用/待批/失败”不覆盖上述最终结果；不得照旧记录再运行安装器。

2026-11-21最新断点 by codex（主Agent直接处理，不调用子Agent）：已恢复E0299，基线ba694da/Git clean。亲自纠正旧AccessCheck缺2参数的错误，正确权限查询证明当前Medium普通进程可向Programs新增子目录、Root允许/System32拒绝；原两个R5 exe与工作区继承Low标签。Root纯只读NSIS实跑PID44120/RID4096，Programs OPEN_EXISTING对应权限句柄-1/err5、Root句柄成功，复现MIC no-write-up链路；Microsoft规则亦一致。不改任何标签/ACL/策略、不重跑installer。已有3个新私有产物副本（2原R5字节相同+1纯探针），修复清单15db85d3…仅拟将3副本mandatory label设Medium、保字节/owner/group/DACL/原件/所有目录。标签修正脚本默认只预览、真实批准门12断言通过，新增只读发布标签检查8断言通过；尚未应用。需具体批准标签修正+一次受控R5重验，先Medium纯探针访问过才v1安装/normal重开，全部前提过才v2。详见[低完整性标签证据与修复方案](docs/P6-03低完整性标签根因与修复.md)。持久goal已改direct，resume API仍拒model，本轮依据用户直接请求推进；不绕过面板，不复启子Agent。

2026-11-21执行更新 by codex：用户已批准3副本label，已精确应用并核原件/字节/owner/group/DACL不变；纯探针PID44488/RID8192/Programs句柄成功。R5 v1真实安装PID7248/noncee0fa5a0267e59f600779e12db4945163自然exit0，V1postverify全过；LR2两轮真实窗口响应/WM_CLOSE/exit0重开全过（43296/22716）。v2本次PID4172/nonce39d79d66a6c925cadfd9ced6d5b9a826 exit2失败停止，v1 App/卸载器/ASAR/marker/success前后hash一致、登记仍.1、currentcanonicalA8、无验证进程。已核B强制LowRootTMP，NSIS模板复制旧卸载器到plugins再run；同Shell只复制证据4fb5…原无Low/副本Low，正常WindowsTemp为Medium。准备3行派生执行器d015f1de…仅指回原B收据+换normalTemp+exclusive mkdir，预检同轮v1/keys/canonical全过且新Temp仍不存在。精确追加范围e7a07a60…待用户具体批准一次同b054 v2重验；未改目录DACL/标签、不重打包、不自动retry/卸载。此前“标签尚未应用”是准备时历史。

以下2026-11-19各条为按时点历史，当前状态以上两段最新更新为准。

2026-11-19 by codex：用户明确“继续推进”，同T0102追加E0273 in_progress；当前基线50dae887，Git工作树恢复前干净，10:13只读核target/两HKCU/旧validation进程均无。使用fresh DF/high实现者fffe1fa2和独立只读f7a7f7a0，父仅协调/公共文档/审批/最终提交；先一次修清hook顺序、BOOL/183、exact key存在性、v2归属、SetOutPath真检查及日志，少量必要Root-only证明后freeze小源码审清，再构建两包，不重跑旧矩阵。所有旧/新setup实际执行继续暂停，新hash必须具体替换批准。旧自动目标resume被运行时拒绝（model cannot resume a paused goal; user must resume it），目前仍paused/disarmed；本轮依据直接请求推进，自动跨轮需用户目标面板恢复，不绕过控制。防睡眠新job bash-c47c25d6c8b8469b（AC-only/240min）已启动。此前终止记录及失败制品原样保留，恢复不代表安装或人工验收通过。

- [x] 2026-11-19 by codex：fresh实现者完成resume-1小源码/测试冻结，独立f7审查MUSTFIX（报告`_work/p6-03/validation-1794896389784-b2a1ba4a/review/20261119-1795057818262-resume1-audit.md`）。确认旧“模板52必建目标”的前提不成立：本模板无InstallDir，空INSTDIR的52不建目标，/D在initMultiUser应用；完整生成script仍待包冻结绑定，不把最小harness当全生成证明。96条断言真实，但旧exe/日志混合不支持冻结源码asrun。候选未压包、未实际安装。
- [ ] 2026-11-19 by codex：fresh resume-2合并修当前DB含WAL的只读canonical（初次bytes/后续业务分阶段）、真正postverified成功收据、marker前卸载器/app exe/两键实际检查、FileWrite立即IfErrors、每attempt唯一driver/exe/log与前后hash、真实v1/v2 config及生产不定义P6_TESTING的recipe。Source gate审清才压包，package gate再绑定实际stdin/defines/setup/ASAR/副作用；无需安装前先实机证明修复，也不拿marker/exit0当成功。现仍禁止所有setup系统执行，所有旧制品原样保留。

- [x] 2026-11-19 by codex：resume-2已冻结并由f7窄审（`review/20261119-1795059465655-resume2-audit.md`，均在本Root）。23/23源配置hash、guard124/0及canonical11/0核过；current DB/WAL、内置卸载器/app/keys与主体FileWrite、API/BOOL/183及唯一测试记录已clear，不再要求重改。source gate仍MUSTFIX：config project/electronDist路径错；真实日志a模式未seek末尾；PowerShell进程路径双分隔符漏报；postverify依CLI退出码/无真实run与manifest批准绑定；v2 expected v1/hash仍可选；少量写错误/metadata缺口。生产追加问题已另Root-only确认（a需FileSeek0END）。
- [ ] 2026-11-19 by codex：fresh R3仅合并上述有限M1–M6及受控run→postverify合同，新增既有日志保留、活owned进程正例、缺/错approval-run-manifest与v2 expected等最少负例；R1/R2冻结树不改。source clear才构建两包，实际生成script/defines/ASAR与setup新hash留package gate，用户具体批准前不执行。原5831目录创建/写入根因仍待新候选获准实测返回码，不宣修复/安装通过。

- [x] 2026-11-19 by codex：R4-A包体源门已由f7独立clear，父重新计算源文件字节确认v1 `9f62256c…`/21237B、v2 `a8f86b32…`/22143B，A manifest `15e0cde9…`；早期`8d0d…/8201…`通知过时，不作当前构建/执行依据。两处末次write的IfErrors、头注释、build-only recipe已核，加载config.include指向R4新源。父已明确授权仅构建两包（publish never、不运行setup），执行器B最终源`68f2935d…`/manifest`62fb69c8…`并行窄审；B/实际包gate及用户具体新hash批准未过前仍不得安装。
- [ ] 2026-11-19 by codex：完成两包实际stdin/defines（生产未定义P6_TESTING）/ASAR239de-b79d/payload卸载器/NotSigned/新sha冻结；B须核NoKill、真实run与当前有效success关联、保历史不删除。之后父给具体双hash替换方案审批。R3冻源/旧asrun字节未变，但execution中新增两个Root合成canonical缓存目录已披露并保留，不清理、不再询问处置。

- [x] 2026-11-19 by codex：B独立窄审确认NoKill、真实run/nonce、owned0→canonical→owned0、当前success索引失效与v2关联、19条真实断言通过。剩余仅2处：自然exit非超时时activePid应null/at=endedAt；postverify须在缺/坏run检查前先失效current-success。已让作者fresh B小修+2项断言，与已授权两包构建并行，不重A或旧矩阵；报告`review/20261119-1795061006384-r4b.md`。B此刻尚未clear，实际安装继续禁止。

- [x] 2026-11-19 by codex：最终A/B rev2/package三门均由f7独立clear，final卸载器输入在同次makensis消费前CEXCL留存并与新setup同源，4条编译退出全0。唯一待批准pair为v1 `b8a6247fc2213b2f8ea2643848f2b9700fedeeb7325624105dfa14dcb2242303`/121791647B与v2 `8e66ec2e175c87e1d544d282abb8209b13feb1c2a752295a21075f5a34f337fa`/121791897B（均NotSigned），旧v1f/v2f保留nonfinal。baseline-recheck-1795062633只在副本核profile/actualbackup canonicalA8、schema4/quickok/FK0，源前后不变，WAL存在0B不清理。父已冻结具体替换计划SHAfb0b531b…，方案见[候选安装替换方案](docs/P6-03候选安装替换方案.md)；尚无用户新hash批准/尚无实际安装。
- [ ] 批准后仅在固定Programs验证目录+两HKCU+合成profile按方案执行：v1真实run/postverify→Agent无flag正常启动/退出重开→本轮v1成功归属全匹配才v2→v2独立只读postcheck（绝不误调仅适用v1的postverify）→新合成目标恢复/DSH断开。父CEXCL写每包批准记录，子Agent不猜批准；失败保留停止、无默认清理/重试，验证结束留v2。人工验收仍待。

- [x] 2026-11-19 by codex：用户askquestion `p6_03_final_pair_20261119`明确批准两完整finalhash安装/升级。父CEXCL落盘各包批准与authorization（user-approved-finalpair-1795063501206），复读hash确认；批准写成功后的ledger相对cwd错误已仅补登记，不重复生成批准。T0102/E0278已in_progress；独立DF/high执行者7aeca28f仅一次真实v1+postverify，fffe只修正常launch助手环境allowlist/唯一空DSH_HOME/第一轮失败即停/严格窗口关闭成功4项，不允许任何重复installer或提前v2。原UI周视图/双击人工验收另待，当前无安装结果声明。

- [x] 2026-11-19 by codex：获准final v1唯一一次真实run失败，PID41852/nonce d44bee1ade29b4768249745551495b34，04:47:15.257Z→04:47:16.099Z，installer exit24/successfalse/template-prewrite-detected；Nodewrapper exit0单独记录，NoKill/未超时。真实receipt SHA85f2b7b06267ca9bc4293461810f4a872066f8bc2ad6ef5b175592a5b6d2a3ff，已父复读。R3 runtime本次段明确OUTDIR/INSTDIR/target相等，但before/after target/key均absent，无app/uninstaller/ASAR/marker/success，未postverify/未launch/未v2/未retry/cleanup。无自定义CreateDirectory ret/err，不能归ACL/Win32故障或宣根因已修。证据v1-install-failure-1795064057412/SUMMARY.md/json+FREEZE.json已冻结。profile maina14/WAL0、backup501未变；after canonical未重算，不冒称afterA8。
- [ ] 实际执行全部停止，工程仅Root诊断继续：fffe用真实模板/defines及Root无空格shortpath/D前置harness核守卫，f7只读核OUTDIR比较是否能证明实际写入与旧order-b含空格argv可比性。旧b8/8e包/授权/日志不改，不自动retry；新字节须新hash具体批准。正常launch-rev2已fresh修4项、Root mock46/0，尚待窄审且没有App可启动，不得因已有助手继续v2。

- [x] 2026-11-19 by codex：R5 guard25/0+config14/0独审clear；已授权build，R5两包最终门亦clear（review/20261119-1795064556385-r5-package.md）。新pair仅v1 `005c72c19daa59cd2a92a6263abab750dafbec7da2e58c9b3da90a8c3f4f27a3`/121791736B，v2 `b054fda38eedfac828945c33f4acdf2406cbe4451e0c3afe1e12e75666da2352`/121791968B，NotSigned；actualinclude4cf/7fd、config688f/192b、同次uninstaller/CEXCL+4makensis exit0均核，ASAR239de/b79与Brev2、LR2保持已clear。旧header只doc勘误，不作路径已写证明。父重新hash并冻结R5计划5496b125…，13:08target/两keys仍无。旧R4包/失败/批准保留，不覆盖新hash。
- [ ] 仅等用户对005c/b054两完整新hash的具体批准；批准后父写各包specific新批准，受控新v1真实NativeCreateDirectory ret/err与postverify/已核LR2正常重开先过，才本轮v2独立postcheck/合成恢复。没有新批准不run任何installer/App/v2。当前机器可核计划及简明方案见[候选安装替换方案](docs/P6-03候选安装替换方案.md)最新R5段；R4段为历史。

- [x] 2026-11-19 by codex：用户askquestion p6_03_r5_pair_20261119准确批准005c/b054；父CEXCL新授权user-approved-r5pair-1795067668753（v1 ec8aebbd…/v2 7ac7345b…），E0281已active。R5 v1唯一一次真实run：PID42448/nonce b197b36dc1b9591dc41de8ea311c1535，13:55:31.740→13:55:32.504+08，installer20/successfalse（Nodewrapper0），真实NativeCreateDirectoryW ret0/err5 ERROR_ACCESS_DENIED；父读runtime32–43与执行者一致。已过OUTDIR诊断/nonce/target/keyabsent/FSabsent，非24/非超时/非mock。before/after target/两keys absent，app/uninstaller/asar/marker/success全null；未postverify/App/v2/retry/cleanup。冻结v1-r5-install-failure-1795067772094（receiptacbbddbc…、SUMMARY69cf75a0…、FREEZE4d9265de…）。profilemaina14/WAL0及backup501未变，aftercanonical未重算，SHM仅记32768B不宣前后hash相同。
- [ ] 当前仅只读OS诊断继续，实际installer/App/v2全停：fffe核parent目录当日owner/DACL/SDDL/reparse及当前caller token/AccessCheck、13:55±5min exactpath过滤Defender/AppLocker/CodeIntegrity；f7独审该次ret/err取值可信度与最窄推论。不create Programs对照目录，不改ACL/策略、不提权、不换进程绕拒绝，不改包/真实数据。err5仅证拒绝访问，不直接归因ACL/Defender；42448已退出token未知，当前caller身份不冒充其历史token。原恢复/断开只静态清点，未达安装里程碑不运行。AC-only新守护bash-7a95ccc0106943dc已ON，旧c47已取消并收集terminated exit1。

- [ ] 2026-11-19 by codex：上述只读OS诊断子任务完成前被中止，AC-only守护bash-7a95ccc0106943dc由用户取消，已job_output收集killed/exit1；不自动重启/另派替代。diag-r5-access-1795068019/REPORT.md及evidence留有部分材料：报告记当前caller SID在Programs DACL有FullControl、CFA0、窗口无相关Defender/AppLocker/CI事件；installer42448实际token未知，AccessCheck自检失败不采信，未独立完整核清，不能据此排除全部权限/策略或要求提权。最终可证仍是NativeCreateDirectory ret0 err5、installer20、未安装成功。T0102待收尾blocked；不retry/App/v2/cleanup/ACL更改，未运行独立恢复/断开。恢复须从真实失败证据与未完成诊断接续，不从旧ready/approval自动重跑。

以下为2026-11-17封存历史。

**2026-11-17 用户明确终止本轮任务。T0102按未完成封存，不记done；自动目标已pause/disarm，两子Agent已停止，防睡眠守护已释放。只做记录/台账/Git收尾，不再安装、探针、构建、升级、卸载或清理。21:15:58只读核固定target/两HKCU均不存在，匹配本轮validation根的进程为空。问题、候选缺口、时间估计和最短恢复顺序见[暂停与问题清单](docs/P6-03暂停与问题清单.md)。原授权不触发自动续跑，须用户明确恢复；所有新hash未获替换安装批准。以下为历史按时点记录。**

2026-11-17 19:44 by codex：用户告知子Agent现在可用，恢复原下派协作模式；新DF/high唯一诊断实现者6e3e24f1与fresh只读审查者f04d54de，旧失败会话不重复启动。已重新读看板确认T0102仍唯一同项目in_progress，Git仅本轮三文档变化；18:15旧防睡眠守护正常到期已收输出，新守护bash-b26dee36b37249e3已启动。所有原/ZIP setup实际执行仍暂停，恢复仅先核断点/进程并继续有区别的诊断与必要build，不复跑既有通过探针；新哈希安装仍需具体替换授权。

2026-11-17 20:09 by codex：f04已实际响应，独立审查发现新P2/诊断以top-level计数掩盖75/98或91/98的漏文件（长staging路径有超限模式，尚不能用于解释原clean失败）；diag-install默认还含真实Programs/HKCU写分支，wrapper开sandbox不足以当Root-only本体。父已撤回此前条件UI放行并暂停全部probe/setup执行，要求源码fail-closed且彻底无真实注册/卸载分支、短TEMP与mock均只在Root、递归98manifest/总字节/逐文件SHA、忠实ErrorFlag/栈后再freeze审。20:09父精确只读核target/两HKCU全部false；未因此清理/卸载/修ACL。原实际NSIS根因仍未证，新P2不得记PASS或支持v2。

2026-11-17 20:49 by codex：observer2的O1/O2/O3/O6经f04独立CLEAR，父明确放行原5831一次actual纯NoClick观测。实际WMI参数正确；PEB CWD从exe所在目录转到t-a2b4d941/nsgE859.tmp/7z-out后未恢复；先捕获CopyFiles重试框，后捕获exact授权目录内Uninstall SelfDesignWorkDesktopP6Validation-b2a1ba4a.exe不能写的Abort/Retry/Ignore框，用户同刻截图相符；随后系统返回exit2，observer无点击/关闭/kill，外部人工交互未知，不宣自行自然退出。target/两HKCU未检出、无残留进程/v2/清理。根因只收窄为目标目录创建/写入或路径恢复问题，不把CWD当Pop值。停止继续重试原包；6e3做精确插件/匹配本程序写拦截日志只读辨别，并准备显式native目录创建+Win32错误码、失败非0退出的最小修复/诊断候选（仅构建不run新hash），f04独立审。具体新hash替换安装仍须用户批准，现不问无成品方案。

2026-11-17 by codex：用户继续推进。基线2ea3b4d工作树干净、C盘约47GiB；T0102/E0260登记（T0101为其他项目ICS，不混用）。主Agent协调，f962唯一准备/实现者与918独立审查者继续Qoder DeepSeek-Flash/high、默认1M；原f655保持冻结。只用本轮新合成数据/profile，不读取原业务备份或复制P6-02真实数据；人工截图验收不因“继续”自动通过。

- [x] 2026-11-17 by codex：新Root `_work/p6-03/validation-1794896389784-b2a1ba4a` 内仅合成profile。相同exe5aab…/ASAR8665…，workspace包normal spawn约0.75s以0x80000003退出无窗口；t97保留LocalPrograms手工程序副本约1.6s出现响应窗口、WM_CLOSE exit0，同profile重开再次正常exit0，合成1/1/1/1exporthash不变、P3_USER_DATA落点生效。无Playwright/debug/no-sandbox/disable-gpu，不修ACL/驱动，不写生产flags；只支持路径/会话条件判断，手工副本不是NSIS安装证据或人工双击验收。
- [x] 2026-11-17 by codex：两个fixedcurrentuser安装候选已完成，v1 SHA5831a1ba…84d7d87/v2 SHA1241d2e2…cca4bd43，各121.8MB、NotSigned；source0.1.0未改。两次独立artifact/scope核对CLEAR，allowChangeDirfalse、perUser/noElevation/noShortcuts/noAutoRun；uniqueGUID8dbe8c79…固定新Programs目录与两HKCU项，profile固定Root/profiles/synthetic-installed（既有本轮合成1/1/1/1，canonical a8b，与独立186557示例分开不覆盖）。父仅修plan/doc guard并CEXCL备份，v3 planSHAe65dc1…e0b9f1：首次target/任一key存在即停，v2匹配本轮v1receipt/path/GUID/版本/ASAR/canonical才升级。用户在p6_03_install_upgrade_approval明确批准“安装v1并升级验证v2”，Root/install-authorization.json绑定精确包/目录/注册键/profile；已放行受限执行，仍不默认卸载/清理。
- [ ] 获准后仅新验证安装与合成profile范围测试安装、退出重开、升级保留、备份恢复及合成DSH断开降级；不写日常库、不动原DSH会话配置/真实notes、不发provider请求。2026-11-17 by codex：实际a8b固定profile新before-install备份`recovery/before-install-fixed-profile-1794899766397-9977f215.sqlite`225280B/50142bef…9a5f86、quick/FK/canonical通过。v1尚未成功：先NSIS临时文件错误exit2；指定Root TEMP后部分attempt exit0但目标及键仍无，不能算成功；UI亦未成功。已停止所有installer/UI重试与v2，当前查无目标/两HKCU项/进程，profile仍a8b，failed receipts/logs/临时制品全部保留。后续一次原5831 clean retry精确native /S /currentuser /D、真实Root TEMP/TMP、mutex free、自然9.794s exit0，仍无有效安装；不再重试。插件/归档98文件、完整extract/copy、actual init/GetD、fresh mock目录创建均PASS；官方ZIP候选c79aa/827724仅构建未运行、未证对症，不能换包碰运气。17:06主Agent补完Root-only顺序探针（CHECK/卸载/注册均日志替代），复制及dummy卸载文件写入PASS，目标Programs仍未创建；exact Programs父ACL当前账户F且FILE_ADD_SUBDIRECTORY只读handle验证通过，未修ACL。f962/918/bb旧会话及新最小DF/high会话全部failedbeforefinished，暂无具体服务错误详情；唯一已登记子路由仍Qoder/DF，主暂补只读/隔离诊断并保存断点。不盲试、不换旧包/路径硬装、不卸载/清理，确定需新包时先build审查再具体替换授权。
- [ ] 如实记录人工/生产/恢复验证范围，更新docs/发布与恢复.md、独立复核/台账与本轮唯一local提交，既有ERR11保留不扩修；全部失败/诊断制品留存，不清理旧产物。

## P6-02 独立目标导入与工程核验（T0100）

2026-11-17 by codex：用户要求继续项目。以干净提交e656a2d为基线，C盘约48GiB可用；T0100/E0256登记。主Agent协调，原P6唯一写入者及独立审查者继续使用Qoder DeepSeek-Flash/high、用户默认1M。仅先核已授权单文件备份的隔夜身份/原始字节hash和原pending批次，准备明确的新独立app兼容目标/预检批次及周视图核验方案。

- [x] 2026-11-17 by codex：隔夜源18/18核对一致，raw/text仍2f24efec…ad687；旧aa55批次只读pending/业务0保留。新目标 `_work/p6-02/validation-1794878622304-ab5cd11d/profile/time-workbench.sqlite` 已仅preview，batch `08699da1-baf2-48cb-98da-31c00a0436ec` rev1/contentHash `sha256:82ef295180ab3945e67883bc905665b668e0e4a6cb645c4dbbd1c61e4c26e322` pending。源/计划2学期16课201待办459日程Δ0、404全absent默认，目标业务/approvals/executions0，678映射，28只读检查通过；未approve/execute。具体目标/启动/备份/回滚方案在独立核对，空库GUI曾1次成功2次挂起，现仅另建空smoke档案查重复性，不改待批准target或冒称真实周视图通过。
- [x] 2026-11-17 by codex：独立核对新08699目标/源/批次CLEAR；用户在p6_actual_import_approval明确选择“批准并导入此独立验证目标”，凭据`validation-1794878622304-ab5cd11d/import-authorization.json`。批准范围含先备份、此批次导入、幂等/字段核对、同根UI与回滚私有副本；不安装/不写日常库/不扩大清理。旧aa55只作历史pending保留。
- [x] 2026-11-17 by codex：原执行者空smoke清理使用宽run-17948*误删47个旧LOCALAPPDATA应用副本，超出授权；已向用户说明并道歉、冻结其全部写入，换新受限执行者f9627ebc（DF/high/默认1M），禁任何主动rm/glob/外根写。事后自述总55（47旧+8本轮）捕获在`evidence/scope-incident-reconstruction.json`，缺删除前文件清单，不能宣逐条无data或逐字节恢复。918审查生成器布局为app副本；原源2f/08699pending/aa55pending/最新archive及安装副本8665仍独立核对完整；范围事故保留限制，已批准导入可仅精确目标继续。
- [x] 2026-11-17 by codex：新受限执行完成先备份→approve一次→execute一次→同key幂等零新增写；主08699已applied，2/16/201/459、holiday3/courseCompleted93、idMap/entityVersions678、P5三表0、quick/FK/9关系均通过，export canonical仍d8e与计划相同。源raw2f身份不变。UI只在fresh私有副本核active周12/13真实main/preload/renderer，calendar块13/15、tabs149/16/32、done143、7列三栏、page/console0；另一学期数据级等价。rollback另副本undone业务0，主applied不变。无主动删除/外根显式产物，失败诊断副本保留；详execution-v2/result与post-review。
- [x] 2026-11-17 by codex：918独立post按真实DB/备份/副本/源hash/代码核对PASS，报告已更新为applied实际结果；T0100由E0258销账，仅表示独立目标工程导入核验完成，人工A04/P6整体仍待。正常packaged/dev无flag在本会话0x80000003；4case空profile诊断仅no-sandbox可避立即崩溃，disable-gpu单独无效，不能唯一区分sandbox会话/启动路径，不改prod flags，不宣用户双击必崩。P6-03正常launch/exit/reopen和安装仍待，人工周视图截图交用户抽查。共享check仍ERR11/WARN0无新增，不修退役工具；按约定本轮唯一local提交实际见Git，不push/amend。

## 工作区空间盘点与待确认清理（T0099）

2026-11-16 by codex：用户要求先清理工作区、删除前必须确认。T0099/E0252登记；C盘初始可用约30GiB、使用率92%。两位Qoder DeepSeek-Flash/high子Agent（默认1M）分别只读统计本项目可再生大目录及其他工作区项目元数据，不读取真实业务/notes/凭据内容、不跟随链接或越界。当前未删除任何文件。

- [x] 2026-11-16 by codex：只读盘点完成，本项目29.337GiB（_work28.842GiB），其他项目5.06GiB多为资料/交付不建议动。独立风险审查后收窄为C1a32旧包+C2七构建+C5缓存3262，共3301目录、19,061,165,589逻辑字节（17.752GiB），无重叠/链接/保留集命中。最终待批准清单 `_work/safe-cleanup-20261116/approval-plan.json`，SHA `5e1be9adb2316597bd6267803b2d3cef40f73797e44c99cef700b0f9901f4ea9`。源码/.git/真实备份、全部P6待批次、最新有效包及小型证据完整保护，旧可执行产物删除后不可直接逐字节复原的代价已说明；仍未删除。
- [x] 2026-11-16 by codex：已向用户展示最终3301目录及17.75GiB预计释放量、保护范围、旧可执行副本代价和永久删除不进回收站。用户在cleanup_approval明确选择“批准推荐A”；凭据 `_work/safe-cleanup-20261116/authorization.json` 绑定最终清单SHA，未扩大到其他候选/其他项目。现仅唯一执行者按获准路径和metadata指纹逐项处理，变化或失败即停。
- [x] 2026-11-16 by codex：3301/3301获准目标清理成功，0失败/skip；逻辑17.752GiB，statfs实际释放19,080,396,800B（17.770GiB），C盘约48GiB可用。独立post核10项通过，P6/最新包/源码等12保护树签名不变，最新asar仍8665…；第三时点.git仅根mtime因Git查询变化、897内部文件无变，不归因清理。全部未批准项保留，执行日志/审批/审核保留，详`docs/工作区清理记录.md`。
- [x] 2026-11-16 by codex：T0099由E0253/E0255销账并刷新看板。最终check发现盘点漏查E0088/E0095(T0029)旧台账：C2中已批准清退的两旧binary各被两事件引用，新增4历史缺失ERR；同T0029以E0254追加清退事实，不改旧行/检查器、不以新文件冒充原binary。check如实保留ERR11/WARN0（旧7+清退4），T99自身产物均存在；本轮唯一local提交实际见Git，不push/amend。

## P6-01 指定备份只读预检（T0098）

2026-11-16 by codex：用户已明确指定本次业务备份为唯一只读源；仅对此文件 stat/read/hash，源绝对路径只留 ignored 私有 manifest/复现脚本。父已核实常规非链接文件、246074 字节，T0098/E0250 登记；Qoder DeepSeek-Flash/high 子 Agent（用户默认1M）分别执行唯一隔离预检与独立审查。原始业务正文/AI/凭据不进入模型上下文或 Git。

- [x] 2026-11-16 by codex：v2源2学期，原始字节SHA `2f24efec1fd141031abdcdcad22a69cd107408df1521ce7d82e14cf9c17ad687` 前/后及独立复核一致；业务快照白名单，无AI/会话/凭据字段。完整源在新空隔离目标以overwrite只preview；批次 `aa55efc4-04e8-4080-a11a-f93ae51e4f46` rev1、contentHash `sha256:8b5a6e284acc26453745304cd1f26a43c6a14475e2be2ae26c713ce54ba76820`，状态pending、approve/execute均未发生。
- [x] 2026-11-16 by codex：16课程/201待办/459日程源与计划数量Δ均0，678映射/孤儿0；404差异全部absent缺省补齐（201预计分钟、201可拆分、2课程分类），无已有值改写、unknown/errors0。目标业务/执行/审批表0，只有batch1/id_map678/audit preview1；25执行断言、42只读验证、81独立检查均通过。私有快照/SQLite/完整字段值仅_work不进Git；独立报告 `_work/p6-01/review/final-review.md`。
- [x] 2026-11-16 by codex：已输出 `docs/迁移核验报告.md` 的只读预检部分，独立数据/隔离PASS，路径私有范围（含历史/修订备份）与canonical/文件字节hash标签已纠正并由父核metadata。T0098/E0251销账仅表示预检产物完成，共享check仍其他项目既有ERR7/WARN0，无新增；按既有授权收尾本轮唯一local提交，实际提交见Git。具体批次仍pending，P6-01整体需用户审阅批准，approve/execute/正式导入/安装均未授权、未执行。

## P5-04 末轮独立复核（T0097）

2026-11-16 by codex：用户确认子 Agent 已可正常启动并要求继续。以干净提交 `96e184d` 为复核基线，T0097/E0248 已登记；两位 Qoder DeepSeek-Flash/high 子 Agent 使用用户默认 1M 上下文，分别只读复核代码与最终证据。主 Agent 协调，未开放真实数据或提供商应用请求。

- [x] 2026-11-16 by codex：两路独立基线复核完成；计数/哈希/载荷一致，但代码未通过。发现 A：main 误拒 withdraw.reviewId；B：approved 无 execution 提案缺少界面审核/撤回入口。两项已交唯一写入者集中修正，另补冲突预览与 native 身份/digest 精确值断言；原报告保留于 `_work/p5/p5-04-followup-review/`。
- [x] 2026-11-16 by codex：唯一写入者修复 A/B，并补正 native noteScopeDigest 实际值及 F1/F2/F3。新增 time/file approved-noexecution 历史→fresh 审核→真实 main/preload/native 撤回用例，负向 exact 字段校验保留；pending/superseded/audit、无新执行/业务写、用户字节和后续 r2 均已断言。c7 post-fix 独立代码通过，462 最终运行时证据清零。
- [x] 2026-11-16 by codex：新 Node/Electron 各 185/185（file19、approval23），Agent 26=1 runner+25 UI/63 source；P3/P4 128/128 有独立49源真实 before→TAP/exit→after，Recovery UI21 当前；ASAR4/4、34 source/32 payload 与当前源码及隔离安装副本逐字节一致，包 SHA `8665d8ac634155d54d2056a3293b8277b808afc21ddec3e0ed9d97e664d5ba4a`。P2 142按18源未变复用，host/recovery/service13/9/3按16/15/12源未变复用，不冒称重跑。
- [x] 2026-11-16 by codex：最终聚合 `_work/p5/p5-04-followup-review/t97-final-manifest.json`，代码独立报告 `code-review-postfix.md`、最终证据报告 `evidence-review-final.md` 同目录。旧96基线185/24及失败/旧清单保留；7个非阻塞仅记录未宣全修，真实provider/native外观/完整Electron硬杀文件恢复GUI仍未验收。文档与交接已同步，同T0097由E0249（codex）销账并刷新看板；共享check仍是其他项目既有ERR7/WARN0，本批无新增。按既有授权收尾本轮唯一local提交，实际提交结果见Git，不push/amend。
- [x] 2026-11-16 by codex：已准备 `docs/P6-01预检准备.md`，确认 preview 会写目标批次，后续使用隔离目标。源路径及只读权限仍待用户明确，推荐不含 AI/会话/密钥的业务专用 v3 导出；未读取真实迁移源、未迁移/安装，预检本身未执行。

## P5-04 最终补验与交接（T0096）

2026-11-16 by codex：前期 qoder 实现与两路独立审查后，DF 子会话及新上下文连续启动失败；主 Agent 接管最后界面断言和确定性核验。原实施行保留为历史，最终数量与边界以本段及验收文档为准。

- [x] clean 编辑器直接 seed 持久 checkpoint；批准写入后编辑器与草稿保留。drop 后使用显式“重新读取”得到新 DOM，再 human undo，验证隐藏编辑器自动 after→base、展开仍正确；原 dirty case 继续通过。2026-11-16 by codex。
- [x] 当前 Node/Electron 各 185/185（file 19/19、approval 23/23），Agent 24 组（1 runner+23 UI、63 源哈希）；privateRoot 同 path 身份替换、partial external recovery 拒与补偿审计纳入断言。2026-11-16 by codex。
- [x] P2 142/142、P3/P4 128/128 重新绑定当前 workbench 源码，真实 before/TAP/exit/after；会话恢复 UI 21 哈希与 ASAR 4/4、34 source/32 payload 当前重跑通过，包与安装副本 SHA 相同。2026-11-16 by codex。
- [x] 聚合 `_work/p5/p5-04-close-4df18ac2/final-manifest.json` 逐项核源码哈希、TAP、32 个载荷、18/49 源回归；宿主/Session recovery/service 的 13/9/3 仅 source 未变复用。2026-11-16 by codex。
- [x] 验收文档/手册同步最终数量、历史失败与边界。没有伪称后段失败后的额外独立 LLM 通过；真实 notes/旧库/原 DSH 数据/真实提供商应用请求未使用，native 外观和完整 Electron 文件恢复硬杀未验收。2026-11-16 by codex。

同 T0096 已由 E0247（codex）销账并刷新看板，进行中归零；共享 check 仍为既有其他项目 ERR7/WARN0，无新增本批问题。按既有授权收尾本批唯一 local Git 提交；实际提交结果以 Git 记录为准，不自嵌未来哈希。不推送、不 amend；P5 整体与真实场景另行验收。

## P5-04 当前实施（T0096，以下为 qoder 历史断点）

2026-11-16 by qoder：用户要求继续 P5-04；T0096/E0246 已认领为唯一项目写入者。只在隔离合成笔记/SQLite/假配置/确定性官方 adapter 上继续；不访问真实 WorkSpace、旧业务库、原 DSH home/sessions/config/凭据，不发真实 provider 请求。

- [x] 固定 notes 提案/修订工具：只接收逻辑 target/相对路径/after，不接收 token/root/绝对路径/批准字段；最终 allowlist 精确 15 项，不泛放 workbench_*。2026-11-16 by qoder → `src/main/agent/business-tools.cjs`。
- [x] 授权/预览：P4 当前 token/root identity/挂载代次 + P5 session/mode/stable host/modelScope/epoch/gen/active 学期精确绑定；fileScope root/privateRoot/targets 持久于 proposal revision，每文件 hash、encoding/BOM/newline、全文 diff；提案零写目标/时间实体。→ `src/main/time/workbench.cjs`、`src/main/files/desktop-notes.cjs`。
- [x] 人类审核执行：复用 P5-03 controller + P2 file_operations/executions + P4 notes adapter；executeFiles approvalId 链接；native 前后/最终事务 guard；外部编辑冲突不覆盖；结果丢失/断线同 receipt 核对不重写。→ `tests/p5/file-approval.test.cjs:75/138/231`。
- [x] 混合恢复与撤销：多文件/time+file 故障注入 → needs_recovery/逐项阶段；独立子进程 SIGKILL 重开识别 journal；人类恢复确认补偿 before 字节/time；undo 当前 root identity/hash 精确匹配，撤 model grant 仍可人类 undo。→ `:189/253/285`。
- [x] UI/刷新：真实 execute 后 P4 树/当前文件/时间事件刷新；未保存草稿保留；外部变更提示；notes.changed 转发。→ `scripts/p5/verify-agent.cjs:420`。
- [x] 验证与证据：A10-A14/A16 实际 assert、官方 synthetic notes toolcall、P4 adapter/P2 字节/BOM/CRLF/hash、Electron DOM/草稿；P5 184/184（file 定向 18/18）、P2 142/142、P3/P4 128/128、Agent 23 组（1 runner+22 UI，63 哈希）；真实 before→TAP/exit→after 在 `_work/p5/p5-04-mf3-final-1794812605/`。恢复 UI/ASAR 前一轮报告在 MF 后 source 已变，本批未重跑，不作为 current。
- [ ] 最终证据复核通过且父明确授权后：T0096 done/board/check、唯一 Git 提交（不 push/amend）；当前不提前标 done/提交；P5 整体未完成。

## P5-03 完成记录（T0095）

2026-11-16 by qoder：用户要求继续 P5-03；T0095/E0244 已认领为唯一项目写入者。只在隔离合成 SQLite/假配置/确定性官方适配器上继续；不访问真实 WorkSpace、旧业务库、原 DSH home/sessions/config/凭据，不发真实 provider 请求。

- [x] 完整 canonical 审核：主进程返回 id/revision/全量 canonicalHash、每项 before/after、基线/冲突和未知耗时；reviewDigest 绑定同一完整内容，2 MiB 上限拒绝批准，不把 P5-02 有界模型摘要当人工审核。2026-11-16 by qoder → `src/main/time/workbench.cjs`、`src/main/agent/approval-controller.cjs`。
- [x] 批准绑定：审核 nonce 绑定当前 host/session/mode/model scope/service epoch/grant generation/active 学期/业务 revision 与提案 id/revision/hash；native 确认前后重验，变化即作废。2026-11-16 by qoder → `tests/p5/approval.test.cjs`。
- [x] 反馈改版与批准后撤回：模型 revise 保持 pending，r1→r2 旧审核不能执行；已批准仅走可信人类撤回动作再改版。2026-11-16 by qoder → `src/main/time/workbench.cjs` `withdraw`。
- [x] 幂等执行与刷新：复用 P2 approve/execute/undo；确定性幂等键、持久 execution 对账；成功触发既有 time 事件/日历待办刷新，重复点击/结果丢失/重连不重复写。2026-11-16 by qoder → Electron 检查 `business-tools-full-review-execute-calendar-refresh-and-precise-undo`。
- [x] 人类撤销：仅当前 Session+active 学期的自有时间批次；预览受影响实体版本/关系，冲突拒绝覆盖，保留审计和用户改动；无关 revision 变化不阻断撤销；撤 grant 后仍可正常撤销。2026-11-16 by qoder → `tests/p5/approval.test.cjs`。
- [x] 来源与持久记录：schema v4 `proposal_sources`/`approvals`/`executions.approval_id`；origin/last 来源身份与历史 generation/epoch 分离；无来源 legacy fail closed；跨 Session/mode 不串。2026-11-16 by qoder → `src/main/storage/database.cjs`、`src/main/agent/business-tools.cjs`。
- [x] 首轮历史（已被最终结果取代，不用于最终验收）：P5 159/159、P2 142/142、P3/P4 128/128、Electron 22/22、host 13/13、recovery 9/9、service 3/3、ASAR 4/4；原始证据保留在 `_work/p5/p5-03-acceptance-1794797577/`。
- [x] 2026-11-16 by qoder 三组 mustfix + host 同来源收紧：M1 receipt 只认 proposalId+durable approval+revision/hash/source；M2a source-bearing agent 的 get/revise/list 按 origin/last mode+stable host+Session 隔离；M2b legacy revise 不再伪 origin；M3 UI history/undo 不依赖模型 grant；receipt/history/undo 加当前稳定 owner host；C 扩 null context `DISCONNECTED` 与同 stable host/new epoch/grant none 只读 receipt。P5 166/166、P2 142/142、P3/P4 128/128、Electron 22/22（59 源哈希）；mustfix pre/post 与 suite before/after 在 `_work/p5/p5-03-mustfix-1794799501/`。
- [x] 2026-11-16 by qoder phase2 final 受影响验收：Agent 22 组（1 runner + 21 UI，59 源哈希，`1794801738576-093d01b4`）、恢复 UI 21 哈希（`1794801952843-ccf2c94e`）、ASAR 4/4（34 source/32 payload，`1794801973792-f4a457ce`）、P2/P3P4 真实 before→TAP/exit→after 复用（hash 当前）、host/recovery/service source 未变复用；最终目录 `_work/p5/p5-03-final-1794801685/`；docs 已统一计数/哈希/路径。两路代码/最终事实复核通过，零剩余 mustfix/hash/count/包差异。
- [x] 2026-11-16 by qoder 最终证据复核通过并获父授权：T0095 done/board/check、本轮唯一 local Git 提交（不 push/amend/rewrite）；保留上述 166/23、Agent 22=1 runner+21 UI、ASAR 34 source/32 payload 口径，不预先自嵌提交哈希。

## P5-01B-5C 完成记录（T0093）

2026-11-14 by codex：用户授权本轮实现有界持久历史分页与人工中断恢复；T0093/E0237 已认领为唯一项目写入者。除文档/进度/台账/看板外，本轮修改了历史、恢复、UI 和验证代码。未发送真实提供商请求，未访问原 DSH 会话/配置/凭据、真实笔记或旧业务库。最终独立复核与收工通知前不标 done、不提交。

- [x] 历史窗口：打开仍为官方 50 条；用户每次加载 20 条，`beforeSeq` 为排他原始事件 seq，纯上下文空显示页按原始游标推进并最多自动跳过 8 页；跨页 seq 合并不丢行、不重复、不重排，live 事件不重复历史。
- [x] 长消息：原记录保留，显示最多 8192 个 UTF-16 码元（75% 开头 + 25% 末尾，代理对安全），显示精确原长度/边界；`hasMore` 不依赖显示截断。
- [x] 桌面：真实 Electron 发送 55 个合成轮次（含 9000 字符长消息），重连后从 50 行连续加载超过 100 行；草稿、滚动位置、无重复/乱序、`hasMore=false` 和长消息边界均通过。
- [x] 恢复预检：`sessionPersistence.stat/read` 固定 512 事件块累积，校验事件/字节预算、身份/revision、seq/结构；只读 `requireStoredLog` 的 `tornTruncateTo`/`recoveredTail` 非空拒绝；合成 closers 不再永久锁死已合法修复的 closed interrupted。
- [x] 人工修复：只读 inspect 零 Session/Agent/model/tool；main native 确认后用 host/session、scope、service epoch、raw digest/revision/eventState、journal digest 绑定的一次性 nonce；worker 在 resolveAgent 前重读 raw/journal；实际追加 2 条业务 closers（`step/end`、`turn/end`）和 1 条官方 `session/end-seed`、无新 turn、modelCalls/toolBodies=0；closed interrupted 重复修复不再追加。
- [x] pending inbox：真实合成 2 条队列时 inspect 为 pending-inbox，修复在 not-needed 判断前被 `RECOVERY_PENDING` 拒绝，事件数/队列不变；本版不提供清队列按钮。
- [x] journal/abandon：unknown 不因修复变成完成；service 独立预检损坏/半写/conflict，native 后再次校验；只追加 abandoned 处置记录，旧 requestId 返回 `REQUEST_ABANDONED`，新消息使用新 ID；inflight 与 dispatch 互斥；service abandon 校验 scope，拒绝 `inspectingRecovery`，await 后重验 epoch/inspecting/host/session，controlled abandon 拒绝 dispatching/inspecting/canceling/cancelTransport；修复尾按类型区分业务 closer 与官方 seed 元数据。
- [x] 验证：P5 Node/Electron 各 124/124；Agent 桌面 18/18（51 源哈希）；官方宿主 13/13（16 哈希）；官方恢复 9/9（15 哈希）；恢复 UI 通过（16 哈希）；自有服务 3/3（12 哈希）；ASAR 4/4（27 哈希）。证据见 `docs/P5-01B-5C实现与验收.md`。
- [x] 2026-11-15 by qoder：两路最终独立只读复核通过、T0093 按完成收口，六份 124 版证据 source hash/current/ASAR/安装指纹一致，完成本轮唯一 Git 提交。恢复 UI 测试替换了 native 确认函数；真实模型恢复、真实系统对话框人工点击未覆盖，不宣称通过。
- 下一步（P5-03）：隔离数据规划→反馈改版→重新审核→批准执行→日程刷新和撤销（含未知耗时/已有安排/学期切换）；笔记写入提案留 P5-04。P5 整体未完成，pending 队列清理、real recovery 等限制保留，不提前开展下一批。

## P5-02 受控业务读取与规划提案（T0094）

2026-11-15 by qoder：用户要求继续 P5-02；T0094/E0242 已认领。仅在隔离合成库/笔记和假配置上验证，不访问真实 WorkSpace、旧业务库或原 DSH 数据，不发真实模型请求。

- [x] 主进程业务工具 broker：固定 `time_read_*` / `time_free_slots` / `time_propose_changes` / `time_revise_proposal` / `time_get_proposal` / `notes_list` / `notes_read`；默认拒绝，授权绑定 host/session/mode/model scope/epoch/学期/业务 revision/笔记根 identity 和显式相对文件；切换 Session/撤销/重授权递增代次。
- [x] official Agent 工具闭环：worker→父进程 typed tool RPC，携带官方 callId/rootCallId/请求关联；父进程注入 host/session/mode；固定工具注册、名称 allowlist guard、`toolsBefore` 空检查和 schema 集合核对；不接受任意路径/RPC/eval/批准参数。
- [x] 隔离提案复用：P2 `createAgent` 的 `propose/revise/getProposal` 仅产生 pending 提案；返回裁剪 summary/id/revision/hash/安全 preview 和 `approve/execute/undo=false`；业务 revision、实体和笔记字节不变。
- [x] UI：real/synthetic 共用授权状态、撤销、未批准提案预览入口；native 选择/确认在可信主进程，renderer 不提交任意授权/path/approved。
- [x] 定向单测与桌面 slice：未授权、跨 Session/mode、撤销/epoch、stale revision、笔记选中路径、官方 synthetic tool loop、未知 write/edit/bash/pwsh/subagent/mcp 工具不执行、durable callId 幂等、UI synthetic read→proposal→预览/撤销和 real 假配置共享授权通过。
- [x] 证据：Node/Electron 各 143/143；Agent 20/20（56 源哈希）；官方宿主 13/13（16）；官方恢复 9/9（15）；恢复 UI 通过（21）；自有服务 3/3（12，集成）；ASAR 4/4（32）；受影响 P2 142/142、P3/P4 68/68。见 `docs/P5-02实现与验收.md` 与 `_work/p5/p5-01b5b-desktop-1794754911541-3c12873b/summary.json` 等报告。
- [x] 2026-11-15 by qoder：两路独立代码/证据最终复核明确通过，零剩余 mustfix/hash/docs 差异；T0094 按完成收口。首轮 Electron 模型配置 dialog 关窗竞态失败 1 次，原始证据保留于 `_work/p5/p5-01b5b-desktop-1794754712400-bf28ee0f`；最终同源码重跑 `_work/p5/p5-01b5b-desktop-1794754911541-3c12873b` 通过，不删除失败、不称从未失败。笔记提案 create/revise 按用户收紧范围暂不注册；P2 文件提案与 P4 token/root 绑定留 P5-04。

## P5-01B-5B 当前实施（T0092）

2026-11-14 by codex：用户授权常驻 Agent 对话与自有 Session 同屏整合。本轮唯一项目写入执行者；最终独立只读复核已通过（代码/证据/46/25/14 哈希一致，无阻塞），已按复核意见收紧 P2、草稿分支、隐藏采样、窄/移动配置与截图证据的表述。除文档/进度/台账/看板外未再修改源码，未重跑产品测试；T0092 已追加 done，进入本轮唯一 Git 提交收口。不发送实际提供商请求，不访问真实笔记、旧业务库、原 DSH 会话/配置/凭据。

- [x] 将正式模型/外部 DSH 只读/合成验证整合为模式可切换的常驻界面，保留现有 IPC 与宿主边界。
- [x] 隔离验证同屏操作、草稿、生成、切换、布局与关闭生命周期，并运行适当回归。
- [x] 最终独立只读复核通过；完成证据边界收紧、T0092 追加 done、看板刷新和本轮唯一 Git 提交收口（提交哈希见最终回执）。

- 2026-11-14 by codex 阶段结果：三模式常驻面板、逐 Session 草稿、首次连接空目标草稿带入（合成实际连接/真实空闲连接）、同屏合成待办、未选中视图/parking 期间慢流持续增长且 requestId 不变、307×150 真实模型配置弹窗、取消后窄屏/移动布局及打包退出均通过；P5 单测各 93/93、Agent 桌面 17/17、P2 142/142（本次草稿修复前保留证据，修复后未重跑；源码未触及 P2 服务）、P3 布局/整体最终回归 15/15、自有宿主 12/12（14 源哈希未变，保留原报告）、ASAR 4/4，最终 46 个源哈希一致。最终独立只读复核通过；已按复核意见标注：草稿目标 Session 已有草稿优先仅静态核对、实际首次连接目标为空；隐藏双采样未直接断言 synthetic `hidden`；真实配置按钮仅 307×150 覆盖、300px 移动仅布局/合成输入；窄/移动草稿仅截图人工确认、未再 `inputValue`。手势/菜单/时间界面三份旧 P3 报告早于本次重构建，本轮未重跑，不用于绑定当前源码。`node _tasklog/tasklog.mjs check`：ERR 7/WARN 0，均为其他项目既有缺失，未修改：T0075 `Codex/2Fall` 目录及清理记录缺失（E0188/E0189）、登记表 `Codex/2Fall`/`Codex/hw` 目录缺失，T0088 DataStructure 两份真题文字版 PDF/MD 产出缺失（E0229）；T0092 无 ERR。详见 `docs/P5-01B-5B实现与验收.md`。

## P5-01B-5A 完成记录（T0091）

- 2026-11-14 by codex 收工：E0232 done，看板 232 事件/91 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 缺失路径，未修改。源码、测试、验证脚本与交接进入本轮唯一 Git 提交；不提交生成证据/数据库/依赖/构建，不推送，提交号以 Git 日志核对。

- [x] 2026-11-14 by codex：自有 Session 元数据、显式新建/切换与旧单会话兼容；生成/不确定请求期间拒绝切换。新增 12 项隔离单测通过，模型配置改变不能切回旧配置的目录。
- [x] 2026-11-14 by codex：接入选择列表和逐会话草稿；最终双运行时各 93/93、桌面 16/16、官方自有 Session/长 cwd 5/5、宿主 12/12、ASAR 4/4。桌面异步 predicate 误判已修为等待实际 IPC 结果；新增 Windows 扩展 cwd 和无 PID 启动失败 IPC 回收，修复 264 字符 cwd 启动阻塞。失败证据保留，未调用外部模型或访问原数据。
- [x] 2026-11-14 by codex：交接与最终证据核对完成，四份报告 43/20/14/25 源哈希匹配，无本轮验证进程残留。见 `docs/P5-01B-5A实现与验收.md`；进入台账销账和本轮唯一 Git 收工。不提交证据/数据库/构建/依赖，不推送；P5 整体未完成。

## P5-01B-4B 完成记录（T0090）

- 2026-11-14 by codex 收工：E0230 done，看板 230 事件/90 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 缺失路径，未修改。源码、测试和交接进入本轮唯一 Git 提交，生成证据、临时证书私钥、数据库、依赖与构建不提交，不推送；提交号以 Git 日志核对。

- [x] 2026-11-14 by codex：接入独立正式根、私有 IPC 内存凭据和官方 PiAiAdapter，正式模式无普通工具；HTTPS 地址/方法限制、重定向拒绝、HTTP 错误正文过滤及官方 error 终止映射完成。原 DSH 数据/凭据、真实笔记、旧业务库未访问。
- [x] 2026-11-14 by codex：「模型对话」入口支持正式宿主连接/断开、发送/增量/取消/核对及近期历史。双运行时各 80/80、桌面 15/15、官方本机 HTTPS 协议 7/7、合成宿主 12/12。见 `docs/P5-01B-4B实现与验收.md`；只用假密钥和模拟接口，无外部模型调用。
- [x] 2026-11-14 by codex：ASAR 打包 4/4，含合成流与正式空闲连接同时关闭的双宿主回收；四份报告 39/19/14/23 源哈希一致，无验证 worker 残留。交接已更新，进入台账销账和本轮唯一 Git 收工；实际提供商、正式流的打包表现尚未验收，P5 整体未完成。沿用本地 Programs 复制包验收路径，未解决历史工作区路径崩溃。

## P5-01B-4A 完成记录（T0089）

- 2026-11-14 by codex 收工：E0227 done，看板 227 事件/89 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 缺失路径，未改。两份报告 36/2 个源哈希匹配；不提交凭据/生成证据/依赖，不推送。

- [x] 2026-11-14 by codex：用户选择工作台独立填写模型配置/密钥；新增配置界面、可信 IPC、主进程内存持有与脱敏查询、官方 profile 生成。仅 HTTPS Chat Completions；不读取原配置/凭据，不发真实请求。
- [x] 2026-11-14 by codex：构建成功、双运行时各 76/76、桌面 15/15、固定安装版官方 Config schema 验证通过。见 `docs/P5-01B-4A实现与验收.md`。尚未接官方真实流/正式宿主，下一步私有 IPC 内存凭据交接、独立正式根和本地模拟协议验收；P5 整体未完成。本轮唯一提交以 Git 日志核对。

## P5-01B-3D 完成记录（T0087）

- 2026-11-14 by codex 收工：E0222 done，看板 222 事件/88 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 缺失路径，未修改。本轮只提交源码/测试/脚本/交接，不提交构建/合成日志/证据，不推送。

- [x] 2026-11-14 by codex：增加正常退出等待屏障、关闭期间 IPC 拒绝和 ASAR worker 实体入口；保留未保存笔记确认。见 `docs/P5-01B-3D实现与验收.md`。
- [x] 2026-11-14 by codex：双运行时各 72/72、Agent 桌面 14/14、独立 ASAR 包 4/4、合成笔记 17/17，33/20/10 个源哈希匹配，无本轮打包 worker 残留。工作区路径 GUI 崩溃未查明，复制同包到 LocalAppData/Programs 后通过，不宣称任意路径兼容/安装器发布。下一步 P5-01B 验收映射与完整历史/Session/恢复流程，本轮唯一提交由 Git 日志核对。

## P5-01B-3C 完成记录（T0086）

- 2026-11-14 by codex 收工：E0219 done，看板 219 事件/86 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 路径缺失，未修改。最终两份报告 31/11 个源哈希匹配；生成文件和私有证据不入 Git，不推送。

- [x] 2026-11-14 by codex：受控近期历史从官方快照加载并实时追加，过滤运行上下文，100 条/32K 显示上限；中断恢复错误显式提示并禁止自动重发。见 `docs/P5-01B-3C实现与验收.md`。
- [x] 2026-11-14 by codex：构建成功，双运行时各 69/69、桌面 14/14、官方宿主 12/12；近期历史重连和 HTML 纯文本验证通过。仅合成会话；完整分页/多 Session/人工恢复执行/退出屏障/打包未完成，下一步推进退出屏障和打包。本轮唯一提交以 Git 日志核对。

## P5-01B-3B 完成记录（T0085）

- 2026-11-14 by codex 收工：E0217 done，看板 217 事件/85 任务；check ERR 5/WARN 0，仍仅其他项目 `Codex/2Fall`、`Codex/hw` 缺失路径，未改其他项目。最终报告 29 个源哈希匹配；源码/测试/文档入本轮唯一提交，证据、生成文件及依赖不提交、不推送。

- [x] 2026-11-14 by codex：接可信 owned-agent IPC、预加载桥和独立「合成会话验证」窗口；仅显式连接，固定主进程根，无原数据或外部模型请求。
- [x] 2026-11-14 by codex：构建及 Node/Electron 各 64/64、桌面 14/14 通过，原生 125% 截图复核，无验证 worker 残留。见 `docs/P5-01B-3B实现与验收.md`；当前仅合成模型和最新输出，真实续聊/完整历史/退出屏障/打包及 B-3 整体未完成。下一步补受控历史和恢复流程。本轮唯一提交以 Git 日志核对。

## P5-01B-3A 完成记录（T0084）

- 2026-11-14 by codex 收工：E0215 done，看板 215 事件/84 任务；check ERR 5/WARN 0，均为其他项目 `Codex/2Fall`、`Codex/hw` 路径缺失，未修改。证据不入 Git，本轮提交只含服务/测试/验收脚本与文档。

- [x] 2026-11-14 by codex：组合主进程受控宿主服务、关闭回收及显式验证模式；取消仅允许当前请求已有关联文本增量。见 `src/main/agent/owned-conversation-service.cjs`。
- [x] 2026-11-14 by codex：新增 4 项测试、官方服务 3/3、Node/Electron 各 62/62、原只读桌面 11/11；见 `docs/P5-01B-3A实现与验收.md`。未接生产 IPC/UI、正式模型或原数据，未完成 B-3 整体；下一步接可信 IPC/验证界面并补桌面验收。本轮唯一提交以 Git 日志核对，不推送。

2026-11-13 by codex：用户继续，开始 T0081/P5-01B-2 官方隔离宿主与协议适配。不访问原会话/配置/凭据；先独立 DSH_HOME 和合成模型验证真实官方运行时。

## P5-01B-2 工作（T0081）

- 2026-11-13 by codex 收工：T0081/E0213 done，看板已刷新（213 事件/83 任务）；台账 check ERR 5/WARN 0，均为其他项目 `Codex/2Fall`、`Codex/hw` 的缺失目录/产出，未修改其他项目。两份报告的 10/24 个源哈希匹配，105 个本地文档链接有效，无本批验证 worker 残留；复核 `_work/p5/owned-host-1794573067993-43eef200/final-review-56ef3f98-2a3a-4143-908e-9af2e9bf9720.json`。本轮只提交源码/测试/文档/断点，不纳入私有数据、证据、依赖或构建，不推送；唯一提交以 Git 日志核对。

- [x] 核对安装版官方 API，建立受控宿主子进程、稳定身份、独占与关闭回收。2026-11-13 by codex -> `src/main/agent/owned-host.cjs`、`host-worker.cjs`、`host-storage.cjs`；固定安装哈希、私有 IPC、OS 命名管道独占、净化环境及父进程断开回收；仅显式 synthetic-validation 模式。
- [x] 实现工具限制、官方会话协议映射与历史核对；以隔离合成会话验证流式/取消/重启。2026-11-13 by codex -> `official-runtime.cjs`、`session-protocol.cjs`、`empty-credentials.mjs`；官方 controller/follow 与真实模型循环（确定性合成适配器）通过，宽权限恢复仍拒绝工具，冷读 interrupted 合成关闭不作为完成证据。最终 12/12；未接发送 UI/真实模型或原会话，消费前取消/队列规则留待 B-3。
- [x] 运行相关回归、同步交接和台账，进入本轮一次 Git 收工流程。2026-11-13 by codex -> `docs/P5-01B-2实现与验收.md`；官方宿主 12/12、Node/Electron 各 58/58、原只读桌面 11/11，报告 10/24 个源哈希均匹配。证据 `_work/p5/owned-host-1794573067993-43eef200/summary.json` 与 `_work/p5/p5-01b2-desktop-1794573169819-aff34e5b/summary.json`；台账和唯一提交以收工回执/Git 日志核对。

2026-11-13 by codex：用户继续，登记 T0080/P5-01B 发送准入与恢复状态。本轮先实现生产路径可复用的持久登记和受控会话状态机，隔离验证发送/流式/取消及不确定回执；外部 Gateway 保持只读，不读取原 DSH 会话/配置或调用真实模型。

## P5-01B 首批工作（T0080）

2026-11-13 by codex 收工：T0080/E0207 done，看板已刷新（207 事件/80 任务），台账 check ERR 0/WARN 0。最终验收报告与本批交接见下；本轮仅提交源码/测试/文档/断点，证据、私有数据和依赖不入 Git，不推送。P5-01B-1 子批完成，不代表官方宿主或 P5 整体通过；唯一提交以 Git 日志核对。

- [x] 实现发送前落盘、跨实例去重、结果不确定时禁止自动重发及显式核对。2026-11-13 by codex -> `src/main/agent/request-journal.cjs`；不可变登记/回执、摘要不含正文、损坏/不完整保留拒发；双进程竞争与落盘故障测试已补。
- [x] 实现受控会话发送/流式/取消状态与断线、切换、旧回执隔离；补充故障验证。2026-11-13 by codex -> `src/main/agent/controlled-conversation.cjs`；仅接主进程传入的受控适配器契约，合成事件验证；正式官方宿主/IPC/UI 尚未接入，不将契约验证作为官方真实续聊通过。
- [x] 回归只读桌面、更新交接与断点，进入台账销账和本轮一次 Git 收工。2026-11-13 by codex -> `docs/P5-01B-1实现与验收.md`；Node/Electron 各 47/47、桌面 11/11 组、17 个源哈希一致；终审收窄错误 code 白名单并全批复验。最终证据 `_work/p5/p5-01b1-1794569428515-0abb2258/summary.json`，原界面只读不变；台账回执及唯一提交以收工记录/Git 日志为准。

2026-11-13 by codex：用户在 P4 收尾后要求“继续”，开始 T0079/P5-01A 会话适配与桌面基础。先完成显式连接、受控会话选择、历史/流式状态和错误展示；使用隔离协议服务验收，不自动读取真实会话、不发真实模型消息或费用。生产继续对话必须先落实宿主工具边界，不能复用 P1 的广权限历史会话直接发送。

## P5-01A 完成记录（T0079）

- 2026-11-13 by codex 收工：T0079/E0205 done，看板已刷新（205 事件/79 任务）；台账 check ERR 0/WARN 0，全部通过。最终 7 份报告的 12/58/10/10/10/9/73 个源哈希全部匹配，87 个文档本地链接有效；复核 `_work/p5/p5-01a-1794566939854-244b8a5e/final-review-cd173276-1052-41af-947b-42ee487f5244.json`。本项目验收 Electron 进程无残留；本轮仅提交源码/测试/文档/断点，不纳入证据、数据库、凭据、构建或依赖，不推送。本轮唯一提交由 Git 日志核对。

- [x] 固定 Gateway/会话投影协议与断线状态，落实显式连接、可信 IPC 和无凭据日志。2026-11-13 by codex -> `src/main/agent/`；只开放 list/projections/page，安装源码核对 follow 会 promote 历史 Agent，故本批明确拒绝 follow/恢复/发送/取消。
- [x] 接入 Session 侧栏和分页历史，保持同屏、隐藏保留与错误反馈；实际生成流留待受控宿主。2026-11-13 by codex -> `src/renderer/agent.js`；真实 Electron 11 组通过（含双运行时单测组），窗口级草稿不落盘，连接弹窗按需挂载避免影响其他模块。
- [x] 完成隔离服务/桌面验证、回归和交接，进入本轮唯一 Git 收工流程。2026-11-13 by codex -> `docs/P5-01A实现与验收.md`；P5 Node/Electron 各 12/12、桌面回执 11/11 组，合成 P4/P3 回归 5/5 套（P4 单测各 41/41，桌面 17/14/12，P3 14 套/136 组、单测 87/87、基础各 142/142、三次真实启动）。已将 Agent 连接弹窗改为按需挂载，并为 Windows 缓存发布增加有限重试及两项故障测试；未放宽写权限或跳过失败套件。具体台账回执与本轮唯一提交以收工记录/Git 日志核对。

2026-11-13 by codex：最终 P5 证据 `_work/p5/p5-01a-1794566939854-244b8a5e/summary.json`，合成回归 `_work/p4/acceptance-1794566957317-9f5b36ab/summary.json`；安装代码 hash 与 P1 一致，无真实会话/笔记/旧数据读取或模型请求。本批仅完成 P5-01A，不将只读分页历史或窗口草稿当作已完成的恢复续聊与流式取消。

2026-11-13 by codex：开始 T0074/P4-04 与 P4 收尾。用户本轮要求持续做到 P4 完成，并明确选择默认范围：`C:\Users\35150\Desktop\WorkSpace` 少量笔记只读原件，编辑/故障验证仅在隔离副本；不访问 DSH 或旧业务库。

## P4-04 完成记录（T0074）

- 2026-11-13 by codex 收工：T0074/E0190 done，看板已刷新（190 事件/75 任务）；check 仍仅其他项目登记目录缺失 ERR 2/WARN 0（`DSH/time_manage`、`small task`），未修改其他项目。最终证据 `_work/p4/acceptance-1794558519082-c3906110/summary.json`；55 个整批源哈希及子报告 10/10/10/9/13/70 个源哈希匹配，93 个文档本地链接有效。人工复核最终两张脱敏图；曾有一次运行时缓存 rename EPERM，失败证据保留后整批重跑通过。本轮唯一 Git 提交以日志核对，不推送；私有数据与证据不入 Git。

- [x] 准备受限真实样本清单、只读防写验收脚本及脱敏证据策略。2026-11-13 by codex -> `scripts/p4/select-samples.cjs`、`readonly-scope.cjs` 及守卫单测；6 篇原件共 11,086 字节，私有正文/路径仅留忽略目录，P4 Node/Electron 各 41/41。
- [x] 核对真实文件显示、格式、范围内关联与同屏布局；隔离副本验证编辑/冲突/恢复，确认原件哈希不变。2026-11-13 by codex -> `scripts/p4/verify-samples.cjs`；11/11、5 次实际 Wiki 跳转、48 次原件身份/哈希一致。原件零写入，修正截图绘制同步并重新核对脱敏，不宣称原件保存或全库兼容通过。
- [x] 核对 P4 全部关卡与残余限制，完成交接及一次 Git 收工流程。2026-11-13 by codex -> `docs/P4整体验收与交接.md`、`docs/P4验收映射.json`；整批 6/6 套、P4-C01–C14/60 引用、桌面 17/14/12/11 组及 P3 完整回归通过。实际台账回执与本轮唯一提交以下方收工记录/Git 日志为准。

2026-11-13 by codex：P4 按约定“原件只读＋副本编辑”范围完成；首读 `docs/P4整体验收与交接.md` 和 `docs/P4-04实现与验收.md`。未开始 P5，DSH/旧业务库未访问；普通产品保存仍会写选定文件，验收白名单不是产品只读模式。

2026-11-13 by codex：T0073/P4-03 合成笔记外部变更提示与持久草稿恢复完成；不读取真实 WorkSpace 或 DSH。服务双运行时各 38/38、新恢复桌面 12/12、原链接 14/14、原笔记 17/17、P3 整批 14/14 套/136 组及三次真实启动通过；见 `docs/P4-03实现与验收.md`。下一批 P4-04 用户选定真实范围验收。

## P4-03 完成记录（T0073）

- [x] 实现有界外部变更检查和按笔记库身份隔离的持久草稿服务，补充故障测试。2026-11-13 by codex -> `src/main/files/note-drafts.cjs`、`tests/p4/recovery.test.cjs`；双运行时各 38/38，含发布前后故障、根/子目录替换、坏副本、明确清理及容量保护。
- [x] 接入变更提示、恢复选择及明确放弃操作，完成合成桌面和强制结束后的恢复验证。2026-11-13 by codex -> `src/renderer/notes.js`、`scripts/p4/verify-recovery.cjs`；12/12，旧基线拒写、已删除文件恢复、原生明确放弃和损坏副本保留均通过；125% 原生截图已复核。
- [x] 回归、更新交接和验收记录，按约定本轮一次 Git 提交。2026-11-13 by codex -> `docs/P4-03实现与验收.md`；原链接/笔记 14/17 组，整批 14/14 套/136 组、P3 单测 85/85、基础 Node/Electron 各 142/142、三次真实启动通过。源哈希一致，早期 EPERM/测试隐藏入口失败证据保留；台账及唯一提交以收工记录/Git 日志为准。
- 2026-11-13 by codex 收工：T0073/E0186 done，看板已刷新（186 事件/73 任务）；check 仍仅其他项目登记目录缺失 ERR 2/WARN 0（`DSH/time_manage`、`small task`），未更改其他项目。五份最终报告的 8/9/10/10/70 个源哈希与当前文件匹配，80 个文档本地链接有效；证据 `_work/p4/p4-03-1794554304214-5192e28b/final-review-93ae063e-b7b6-4273-98e7-e105df7c4253.json`。无本项目 Electron 进程残留；本轮唯一 Git 提交以日志核对，不推送。

2026-11-13 by codex：T0071/P4-02 合成笔记链接与受控图片完成。普通/Wiki 链接、重名消歧/缺失/标题提示、PNG/JPEG 展示通过，未连接真实 WorkSpace 或 DSH。笔记服务双运行时各 27/27、新桌面 14/14、原笔记 17/17、P3 单测 85/85、完整回归 14/14 套及三次真实启动通过；下一批 P4-03。见 `docs/P4-02实现与验收.md`。

## P4-02 完成记录（T0071）

- [x] 实现受控链接解析和只读图片加载，补充路径/格式/大小边界测试。2026-11-13 by codex -> `src/main/files/note-links.cjs`、`tests/p4/links.test.cjs`；Node/Electron 各 27/27（含原笔记 15 项）通过，最终服务证据归档。
- [x] 接入预览链接、标题定位、消歧及图片，保留草稿提示并完成合成交互。2026-11-13 by codex -> `src/renderer/note-markdown.js`、`scripts/p4/verify-links.cjs`；新交互 14/14，原笔记 17/17，通过别名/属性转义、断开后旧回执、图片上限及草稿保存继续。
- 2026-11-13 by codex：收尾整批曾遇到磁盘不足（runtime 复制报 errno 112，随后 dist/index.html 缺失，该批不通过）。只清理本轮检查无进程使用的 36 个临时副本，释放约 10.5GB，保留 profile/证据；`scripts/p3/runtime.cjs` 改为按版本/架构/可执行文件哈希复用 Electron 缓存、每次隔离应用副本。新增 4 项测试，P3 单测 85/85；dist 重新完整构建，最终回归 14/14 套通过。
- [x] 回归已有功能，更新交接及验收记录，按约定收尾一次 Git 提交。2026-11-13 by codex -> `docs/P4-02实现与验收.md`；最终新桌面 14/14、原笔记 17/17、P3 14/14 套/136 组、基础双运行时各 142/142、三次真实启动通过。台账销账和本轮唯一提交以收工记录/Git 日志为准，不推送。
- 2026-11-13 by codex 收工：T0071/E0183 done，看板已刷新（183 事件/72 任务）。check 仍仅其他项目目录缺失 ERR 2/WARN 0（`DSH/time_manage`、`small task`），没有本项目新问题，未改其他项目；无本项目 Electron 测试进程残留。四份最终报告的 6/10/10/69 个源哈希匹配，73 个非代码示例本地文档链接有效，核对证据见 `_work/p4/p4-02-1794552086201-3961b64b/final-review-32324b67-211b-4083-800f-0eecfefae7f0.json`。本轮一次本地 Git 提交以日志为准。

2026-11-13 by codex：T0069/P4-01 合成样本目录授权、文件树/搜索、Markdown 源码/即时预览和手工保存/外部修改保护完成。笔记服务双运行时各 15/15、新桌面 17/17、P3 单测 81/81、最终完整回归 14/14 套及三次真实启动通过；历史原生焦点风险留档。下一批 P4-02 链接/附件，未读取真实 WorkSpace。见 `docs/P4-01实现与验收.md`。

## P4-01 完成记录（T0069）

- [x] 收尾追加：普通窗口刷新保护完成，多次未保存刷新均拦截，明确放弃退出正常。2026-11-13 by codex -> 最终 `scripts/p4/verify-notes.cjs` 17/17；T0069/E0178 追加复验后再销账，E0177 为刷新检查前的局部完成记录。
- [x] 实现受控笔记目录、读取/搜索/带哈希保存接口和安全边界测试。2026-11-13 by codex -> `src/main/files/desktop-notes.cjs`、`tests/p4/notes-desktop.test.cjs`；15/15 合成服务测试通过，含编码、越界、外部冲突和保存意图重试。
- [x] 接入 CodeMirror 编辑、即时预览、文件树搜索和未保存草稿保护。2026-11-13 by codex -> `src/renderer/notes.js`、`scripts/p4/verify-notes.cjs`；最终 17/17 合成桌面交互通过，含真实目录选择取消、撤销/重做及 125% 原生截图；1,092,010 字节样本读取/首预览 381ms，非性能承诺。
- [x] 合成桌面验收及既有回归，归档交接和本轮一次 Git 提交。2026-11-13 by codex -> `docs/P4-01实现与验收.md`；最终 P3 14/14 套、136 组、基础 Node/Electron 各 142/142。首轮 13/14 的原生焦点失败保留；辅助检查等待同一实际焦点断言至多两秒，没有产品抢焦点改动。台账及提交以本轮收尾记录为准。
- 2026-11-13 by codex 收尾：T0069/E0179 done，刷新后看板 179 事件/70 任务；体检 ERR 2/WARN 0 仅其他项目既有 `DSH/time_manage`、`small task` 目录缺失。最终 3/10/66 个源哈希、67 个本地文档链接通过，无本项目测试进程残留；详见 `_work/p4/p4-01-1794532825698-e5635d72/final-source-review.json`。本轮一次本地提交，不推送；提交号以 Git 日志为准。


2026-11-13 by codex：P3-04/T0068 最终合成验收通过：14/14 套、136 组、81/81 P3 单测、基础 Node/Electron 各 142/142、三次真实启动及 A01–A40 的 110 条证据核验。已修复共享当前学期/旧草稿及迁移重试误拦；历史间歇框选/焦点风险保留。见 `docs/P3-04整体验收与交接.md`。

2026-11-12 by codex 历史暂停：用户要求暂停整体验收。T0068/P3-04 停止，不判定通过。新增 13 组通过，完整批次 12/14 套通过、2 套失败；最后迁移表单修正尚未复验，连续框选独立 15/15 但间歇失败未归因。详见 `docs/P3-04整体验收暂停记录.md`。

## P3-04 完成记录（T0068）

- [x] 建立 A01–A40 运行证据映射。2026-11-13 by codex -> `docs/P3-04验收映射.json`、`_work/p3/acceptance-1794530875107-900cc517/case-map-verification.json`；40 项/110 条引用全部实际通过。
- [x] 修复共享学期和旧草稿、迁移重试保护并完成整体验收。2026-11-13 by codex -> `src/renderer/time.js`、`scripts/p3/verify-overall.cjs`；最终完整批次 14/14 套、136 组通过，源哈希一致；81/81 P3、基础双运行时各 142/142、三次真实启动通过；保留历史间歇问题，不宣称根治。
- [x] 归档完成报告、交接和台账，收尾本轮唯一一次本地 Git 提交（含上次暂停未提交改动）。2026-11-13 by codex -> `docs/P3-04整体验收与交接.md`；T0068/E0174 done，看板 174 事件/68 任务；体检仅其他项目既有 ERR 2/WARN 0。64 个验收源哈希一致，63 个文档本地链接通过，无测试进程残留；提交号以本轮 Git 日志为准，不推送。

2026-11-12 P3-03B7/T0065：受控导入导出、预检确认、独立备份、历史继续与冲突撤销完成。81/81 P3 单测、12/12 新交互、既有回归、基础 Node/Electron 各 142/142 及真实 cmd 入口复验通过。下一步 P3-04 A01–A40 整体验收；间歇性原生焦点失败已留档。仅合成数据，不访问真实旧库/笔记/DSH。

## P3-03B7 完成记录（T0065）

- [x] 接入主进程选择器与受控来源令牌，完成独立备份、批准执行、导出保存和撤销接口。2026-11-12 by codex -> `src/main/transfer.cjs`、`tests/p3/transfer.test.cjs`；81/81 P3 单测、基础 Node/Electron 各 142/142 通过。
- [x] 实现预检/目标选择/确认/历史及错误状态，完成合成交互和安全边界验收。2026-11-12 by codex -> `src/renderer/transfer-ui.js`、`scripts/p3/verify-transfer.cjs`；12/12 新交互，日历/时间线/重复/菜单/布局各 15/11/11/15/15 组及真实启动复验通过，见 `docs/P3-03B7实现与验收.md`。
- [x] 回归已有功能，归档验收交接和台账，本轮收尾一次本地 Git 提交。2026-11-12 by codex -> `docs/P3-03B7实现与验收.md`；T0065/E0170 done，看板已刷新（170 事件/67 任务），体检仅其他项目既有 ERR 2/WARN 0。无本项目测试进程残留；本轮唯一提交由 Git 日志核对，不推送。

## P3-03B6 完成记录

2026-11-12 by codex：T0062/P3-03B6 重复计划完成：完整 N 周日期展开、只读预检、全冲突零写入及带版本原子保存。71/71 P3 单测、11/11 新交互、15/11/14/15 组既有回归、基础 Node/Electron 各 142/142 及真实 cmd 入口通过。仅合成数据；下一步 B7 导入导出 UI，见 `docs/P3-03B6实现与验收.md`。

## P3-03B6 当前实施（T0062）

- [x] 实现严格日期展开、冲突预检和原子批量保存，补充边界/版本/幂等测试。2026-11-12 by codex -> `src/main/time/repeat.cjs`、`src/main/time/workbench.cjs`、`tests/p3/repeat-plan.test.cjs`；71/71 P3 单测、基础 Node/Electron 各 142/142 通过。
- [x] 接入可编辑预览、失效保护和成功/跳过反馈，完成合成交互与既有回归。2026-11-12 by codex -> `scripts/p3/verify-repeat.cjs`；11/11 新交互、15/11/14 组既有日历/时间线/待办、15/15 布局及真实 cmd 入口通过；最终新交互包含限高预览和成功回执丢失后的同意图重试。
- [x] 同步验收文档、交接及台账，本轮收尾一次本地 Git 提交归档。2026-11-12 by codex -> `docs/P3-03B6实现与验收.md`；T0062/E0160 done，看板已刷新（160 事件/62 任务），体检仅其他项目既有 ERR 2/WARN 0，无本项目测试进程残留。本轮唯一提交由 Git 日志核对，不推送。

## P3-03B5 完成记录

2026-11-12 by codex：T0061/P3-03B5 现在时间线、首次定位/手动定位和跨日刷新完成；64/64 单测、11/11 新交互、菜单/拖动/布局各 15/15 及真实 cmd 入口通过。用户本轮确认：重复计划完整 N 周按 N×7 天覆盖，全部冲突不创建父待办，先展示冲突供调整；记录为后续 B6 实现基线，本批不展开重复计划。详见 `docs/P3-03B5实现与验收.md`。

## P3-03B5 当前实施（T0061）

- [x] 增加本地时间投影、时间线和一次定位，定时更新不重绘业务界面。2026-11-12 by codex -> `src/shared/calendar-clock.cjs`、`src/renderer/calendar-clock.js`、`src/renderer/time.js`；64/64 单测通过。
- [x] 验证换周、跨日、滚动缩放及分钟更新不打断菜单和手势。2026-11-12 by codex -> `scripts/p3/verify-calendar-clock.cjs`；11/11 模拟渲染时钟交互组、菜单/拖动/布局各 15/15 及真实 cmd 入口通过，不改变 Windows 系统时间。
- [x] 同步重复计划确认、验收交接、台账及本轮一次 Git 提交归档。2026-11-12 by codex -> `docs/P3-03B5实现与验收.md`；T0061/E0157 done，看板已刷新（157 事件/61 任务），体检仅其他项目既有 ERR 2/WARN 1，无本项目测试进程残留。本轮唯一提交由 Git 日志核对，不推送。

## P3-03B4 完成记录

2026-11-12 by codex：T0060/P3-03B4 完成课程/日程右键及键盘菜单、关联待办编辑、带版本确认和日程复制；61/61 单测、15/15 新菜单、15/14/12/16/15 组既有回归、基础 Node/Electron 各 142/142 及真实 cmd 入口通过。只用合成数据；当时下一步现在时间线，重复计划语义后由用户在 B5 确认。证据见 `docs/P3-03B4实现与验收.md`。

## P3-03B4 当前实施（T0060）

- [x] 核对菜单与复制行为，补充可复用菜单和复制意图/模式。2026-11-12 by codex -> `src/renderer/context-menu.js`、`src/shared/calendar-actions.cjs`、`src/renderer/calendar-gestures.js`；61/61 单测通过，复制保留精确时长和 done/important，不复制 failed。
- [x] 接入带版本菜单动作、关联待办编辑、删除确认及取消/切换清理。2026-11-12 by codex -> `src/renderer/time.js`；15/15 新菜单操作通过，含来源变更/删除、过期确认和窄窗口实际客户区边缘定位。
- [x] 合成操作与既有回归、真实启动、文档台账归档；按约定收尾一次 Git 提交。2026-11-12 by codex -> `docs/P3-03B4实现与验收.md`；T0060/E0155 done，看板已刷新（155 事件/60 任务），体检仅其他项目既有 ERR 2/WARN 1，无本项目测试进程残留。本轮唯一提交由 Git 日志核对，不推送。

## P3-03B3 完成记录

2026-11-12 by codex：T0050/P3-03B3 实现空白框选课程/待办、既有待办框选排程、日程移动与边缘调整；56/56 P3 单测、15/15 新指针操作、14/12/16/15 组既有回归、基础 Node/Electron 各 142/142 及两次真实入口复验通过。首轮原生导航检查失败未归因，已留档并补诊断，见 `docs/P3-03B3实现与验收.md`。仅合成数据，当时下一批为 B4 菜单/复制。

## P3-03B3 当前实施（T0050）

- [x] 提取几何/吸附 helper，接入共享冲突预览及带版本手工写入。2026-11-12 by codex -> `src/shared/calendar-geometry.cjs`、`src/shared/selection-create.cjs`、`src/main/time/desktop.cjs`；56/56 单测通过。
- [x] 实现框选、排程模式、移动/调整与取消状态；保留框选冲突时父待办。2026-11-12 by codex -> `src/renderer/calendar-gestures.js`、`src/renderer/time.js`；15/15 真实指针操作及 14/12/16/15 组既有回归通过。
- [x] 合成指针操作、既有回归、真实启动和交接台账归档；按约定收尾一次 Git 提交。2026-11-12 by codex -> `docs/P3-03B3实现与验收.md`；T0050/E0135 done，看板已刷新（135 事件/50 任务），体检仍仅其他项目既有 ERR 2/WARN 1，无本项目测试进程残留。本轮唯一提交由 Git 日志核对，不推送。

## P3-03B2 完成记录

2026-11-12 by codex：T0049/P3-03B2 完成本地一句话待办解析、独立列表/视图偏好和评分/所选周排程徽标，并修复启动事件先后竞态。46/46 P3 单测、14/14 新交互、12/12 B1、16/16 原业务、15/15 布局、两次真实 cmd 入口和基础 Node/Electron 各 142/142 通过。证据与解析边界见 `docs/P3-03B2实现与验收.md`；仅使用合成数据。

## P3-03B2 当前实施（T0049）

- [x] 提取严格日期的本地解析，保留可编辑预览和手动字段优先。2026-11-12 by codex -> `src/shared/todo-input.cjs`、`src/renderer/time.js`；非法日期不进位，取消/即时保存/回车/过期草稿及无截止表单手动日期均通过。
- [x] 独立保存类型/排序/时间网格偏好，增加共享评分及所选周排程徽标。2026-11-12 by codex -> `src/shared/time-view.cjs`、`src/main/time-view-preferences.cjs`、`src/main/time/desktop.cjs`；不写业务 revision，偏好损坏留档后回退，评分不截断到 100。
- [x] 合成数据界面验收、既有功能回归、交接台账及本轮一次 Git 提交归档。2026-11-12 by codex -> `docs/P3-03B2实现与验收.md`；T0049/E0133 done，看板已刷新（133 事件/49 任务），体检仍仅其他项目既有 ERR 2/WARN 1；无本项目测试进程残留。本轮唯一提交由 Git 日志核对，不推送。

## P3-03B1 完成记录

2026-11-12 by codex：T0048/P3-03B1 完成节次输入、独立重要标记、日常排序及学期删除；32/32 P3 单测、新增 12/12 操作组、既有 16/16 业务和 15/15 布局组、真实启动及基础服务 Node/Electron 各 142/142 通过。不代表 P3-03B 全部完成，未访问真实笔记/旧数据/DSH。

## P3-03B1 当前实施（T0048）

- [x] 节次/分钟表单、兼容时间映射与独立重要标记。2026-11-12 by codex -> `src/shared/time-entry.cjs`、`src/renderer/time.js`；分钟时间完整保留，重要性与布尔标记分开编辑。
- [x] 日常项目排序和带记录计数/版本校验的学期删除。2026-11-12 by codex -> `src/main/time/desktop.cjs`、`src/main/time/workbench.cjs`；上/下移、拖动、置顶组边界及并发删除保护已通过合成验收。
- [x] 合成数据验收、真实启动回归、交接台账及本轮一次 Git 提交归档。2026-11-12 by codex -> `docs/P3-03B1实现与验收.md`；T0048/E0131 done，看板已刷新，131 事件/48 任务。体检仍仅其他项目既有 ERR 2/WARN 1，无本项目测试进程残留；本轮唯一提交由 Git 日志核对，不推送。

2026-11-12 by codex：T0047 启动修复完成。普通 detached/windowsHide 启动已复现页面有内容但窗口不可见；修复显式显示、ready 回执及失败日志，真实 cmd 入口和原生导航通过，26/26 P3 单测、15/15 布局组、16/16 业务组通过。本轮未扩展 P3-03 功能。

## 启动修复（T0047）

- [x] 复现真实启动链路，确认页面 DOM 已加载、窗口 isVisible=false。2026-11-12 by codex -> `_work/startup/1794451516224/probe.json`。
- [x] 修正窗口显示、启动就绪回执与失败日志；保留批处理错误提示。2026-11-12 by codex -> `src/main/startup-status.cjs`、`scripts/p3/launch.cjs`、`启动工作台.cmd`。
- [x] 从真实 cmd 入口验证可见和可交互，补测缺失页面/渲染失败；回归既有界面并归档本轮一次 Git 提交。2026-11-12 by codex -> `docs/启动故障修复与验收.md`、`scripts/p3/verify-launch.cjs`；验收窗口已关闭，T0047/E0129 done，看板 129 事件/47 任务；体检仅其他项目既有 ERR 2/WARN 1，提交由本轮 Git 日志核对。

2026-11-12 by codex：P3-03A 基础手工业务界面已完成（T0046）；独立空库现可创建学期、课程、待办和日程。23/23 P3 单测、16/16 业务桌面验收组、15/15 布局组，以及基础服务 Node/Electron 各 142/142 通过。不等于 P3-03 整体出口。

## P3-03A 当前实施（T0046）

- [x] 独立时间库、白名单 IPC 和共享排序/周视图读投影。2026-11-12 by codex -> `src/main/time/desktop.cjs`、`src/main/main.cjs`。
- [x] 学期、课程、待办、日程基础表单与完成状态。2026-11-12 by codex -> `src/renderer/time.js`；凌晨记录扩展时间轴、过期草稿保留、弹窗动作绑定打开时版本。
- [x] 合成数据下桌面操作、非法/冲突/重开回归。2026-11-12 by codex -> `tests/p3/time-desktop.test.cjs`、`scripts/p3/verify-time-ui.cjs`；证据见 `docs/P3-03A实现与验收.md`。
- [x] 交接、台账收尾及本轮 Git 提交归档。2026-11-12 by codex -> `docs/P3-03A实现与验收.md`；T0046/E0127 done，127 事件/46 任务，看板已刷新。体检沿用其他项目 ERR 2/WARN 1（缺失目录 DSH/time_manage、small task 和 T0025 超时）；本轮唯一提交由 Git 日志核对，不推送。

2026-11-12 by codex：用户继续，登记 T0044，推进 P3-02 首页和同屏布局；不接真实数据、WorkSpace 或 DSH。中断前未发现 P3-02 文件。

## P3-02 当前实施（T0044）

- [x] 模块注册、布局状态与独立布局偏好 IPC/持久化。2026-11-12 by codex -> `src/shared/layout.cjs`、`src/main/layout-preferences.cjs`。
- [x] 首页、分隔线、放大还原、关闭恢复及未接入状态。2026-11-12 by codex -> `src/renderer/workspace.js`。
- [x] 17/17 单测、15 验收组通过；Windows 150% 缩放/三档桌面尺寸/125% 页面缩放/窄视口截图；P2 冒烟与基础服务各 142/142。2026-11-12 by codex -> `_work/p3/p3-02-1794447845649-8b8b4cfb/summary.json`。
- [x] 新增 `启动工作台.cmd`、非 Desktop 运行副本和验收文档；收尾台账见下方更新。2026-11-12 by codex -> `docs/P3-02实现与验收.md`。

历史 P3-02 出口：Windows 个人学习工作台完成首页/同屏布局，2026-11-12 用户继续后实施 T0044；17/17 布局单测、15 验收组及基础服务 Node/Electron 各 142/142 通过。当时尚无业务日程/待办 UI。当前业务进展见上方 P3-03A；真实笔记与 DSH 仍未接入。

## 步骤

- [x] 阅读原始想法，确认个人 Windows 使用范围和减少窗口切换的目标。完成：2026-11-07 by codex。
- [x] 记录优先多模块组合及 Agent 规划、审核、修改、执行流程。完成：2026-11-07 by codex -> `项目方案.md` v0.1。
- [x] 只读查看 time_manage 的项目说明与关键源码，记录可参考能力和 Agent 操作相关差距。完成：2026-11-07 by codex -> `项目方案.md` v0.2。
- [x] 确认第一张图是首页入口、第二张图是日程待办左右布局；记录 Markdown 编辑查看、文件关联及 Agent 对话框与 Session 选择要求。完成：2026-11-07 by codex -> `项目方案.md` v0.2。
- [x] 确认接受自建编辑与对话界面、第三模块放右侧、第一版优先 DeepSeek Harness 且需续用既有 Session。完成：2026-11-07 by codex -> `项目方案.md` v0.3。
- [x] 根据用户提供的 DeepSeek Harness 仓库核查上游架构与会话接入方向，记录未验证的本机兼容性边界。完成：2026-11-07 by codex -> `项目方案.md` v0.3。
- [x] 提出右侧上下分区及三列两种文字布局候选，明确均未定稿。完成：2026-11-07 by codex -> `布局方案.md` v0.1。
- [x] 确认默认采用左侧日程、右上待办、右下笔记或 Agent；具体比例仍可调整。完成：2026-11-07 by codex -> `布局方案.md` v0.2。
- [x] 确认 time_manage 基本功能保留、去除原 AI 排程，并区分新 Agent 规划能力。完成：2026-11-07 by codex -> `项目方案.md` v0.4。
- [x] 根据用户给出的启动路径只读核查 DSH 安装元数据，记录 FileVersion 0.2.1-rc.5、ProductVersion 0.2.1.0。完成：2026-11-07 by codex -> `项目方案.md` v0.4。
- [x] 确认笔记根目录为 `C:\Users\35150\Desktop\WorkSpace`，Agent 修改日志与规划文档须先预览、批准后写入且可撤销，完整迁入旧时间管理业务数据。完成：2026-11-07 by codex -> `项目方案.md` v1.0。
- [x] 只读查看 WorkSpace 根目录名称，确认可见 `.obsidian`、日志和规划目录；未读取个人文档正文与配置。完成：2026-11-07 by codex。
- [x] 明确日志文件、Agent 数据读写、审批和恢复要求，并将强制权限控制与后续编辑冲突列为前置边界。完成：2026-11-07 by codex -> `架构与数据方案.md`。
- [x] 形成包含产品范围、架构、技术建议、模块接口、数据迁移、审批撤销、实施阶段及验收标准的第一份完整待审方案。完成：2026-11-07 by codex -> `项目方案.md`、`架构与数据方案.md`、`实施路线与验收.md`。
- [x] 用户确认主方案第六节 D01–D10 无需调整；记录第一版范围、SQLite、预计耗时、布局交互和其余默认项为已确认基线。完成：2026-11-07 by codex。
- [x] 同步四份方案文档与确认记录，完成规划阶段交付，明确不自动进入验证或开发。完成：2026-11-07 by codex -> `项目方案.md` v1.1、`布局方案.md` v0.3、`架构与数据方案.md` v1.1、`实施路线与验收.md` v1.1。
- [x] 按用户追加要求补充 Agent 执行与交接手册，明确授权、技术栈锁定时点、P1-P6 编号任务、验收证据、停止条件与交接模板；同步阅读入口。完成：2026-11-07 by codex -> `Agent执行与交接手册.md` v1.0。

## 后续事项

以下未决事项不影响已完成的规划交付；其中 P1 已另行授权，具体断点见下节，其他事项按后续授权推进。

- [ ] 按实际屏幕细化分隔线、临时放大、Session 折叠等控件尺寸和默认状态。
- [ ] 明确历史 Session 配置延续要求，核查本机运行时与接入接口兼容性。
- [ ] 确认原软件额外能力的保留范围及笔记格式样本。
- [x] 完成已获单独授权的 P1，验证 DSH 历史会话续接与阻止旁路写入的可行性；用户 2026-11-07 裁定按可行性出口通过，生产复验留待 P2/P5。完成：2026-11-07 by qoder。

## P1 技术验证

- [x] P1-01：用户已明确授权开始 P1，记录允许的最小代码、隔离文件和按需运行时操作。完成：2026-11-07 by codex -> `docs/P1兼容性与权限报告.md`。
- [x] P1-01 续测范围：用户指定“测试会话”，ID `session-79145254-a9d0-4ca2-a65f-e99e6fbfee6e`；仅在此会话验证续聊，不读取其他会话正文。完成：2026-11-07 by codex。
- [x] P1-02 续测核查：安装哈希无变化；核对桌面 shell 认证、现有菜单和 CLI，记录官方 Web profile 入口及其初始化风险，未提取内部 Cookie、未改配置、未发消息。完成：2026-11-07 by codex -> `docs/P1兼容性与权限报告.md` 第十节。
- [x] P1-01 追加授权：用户回复“是”，批准临时验证 profile、仅本机 Web Host、日志缓存及按需读取现有模型配置，不覆盖原配置。完成：2026-11-07 by codex。
- [x] P1-02 子步骤：核对安装、运行时、SDK/桌面 API 及权限机制，保存版本、源码片段和哈希。完成：2026-11-07 by codex -> `docs/P1兼容性与权限报告.md`、`_work/p1/evidence/`。
- [x] P1-02 子步骤：项目内独立 home 启动官方 Web Host，正规认证、API WebSocket 建立及关闭后旧 Cookie 拒绝均通过；确认指定 Session 来源目录和 standard preset。完成：2026-11-07 by codex -> `docs/P1兼容性与权限报告.md` 第十一节。
- [x] P1-02 受限配置验证：只读解析原模型配置，以定向内存 provider 复用 `ustc / qwen3.8-flash-next`；原浏览器签名密钥不复用，新密钥只留内存。真实恢复仍为原模型，工具集合为空；历史权限为 workspace-write，不能依赖只读默认值。完成：2026-11-07 by codex -> `scripts/p1/memory-credentials.mjs`、`_work/p1/chat-probes/2026-11-07T10-10-12-581Z-fb47e4/second/chat-results.json`。
- [ ] P1-02 剩余：恢复所需业务工具和插件时的配置兼容性与权限验证；当前空工具配置不代表原软件功能完整保留。
- [x] P1-03：通过正规 `session/list` 匹配指定 ID，投影确认名称与 WorkSpace 目录，不输出其他会话正文。完成：2026-11-07 by codex -> `_work/p1/session-probes/2026-11-07T09-11-48-074Z-656a6b/session-results.json`。
- [x] P1-04：用户关闭 DSH 后，在原 ID 及原模型上发送固定标记，Host 正常退出；新进程同 ID 续聊正确回忆标记。原配置 6 文件哈希不变，指定 Session 因测试有意追加消息。完成：2026-11-07 by codex -> `_work/p1/chat-probes/2026-11-07T10-10-12-581Z-fb47e4/first/chat-results.json`、同目录 `second/chat-results.json`。
- [x] P1-04 续测前置：用户确认关闭 DSH 后，重新获取并释放指定会话写句柄成功，未追加事件，原日志哈希保持不变。完成：2026-11-07 by codex -> `_work/p1/session-probes/2026-11-07T09-57-44-384Z-68b952/session-results.json`。
- [x] P1-05 子步骤：合成权限解析 3 项断言、实际 Windows ACL 底层 16 项测试符合预期，确认全局只读不能覆盖历史高权限；另有 10 项路径测试通过、未认证 API 返回 401。完成：2026-11-07 by codex -> `scripts/p1/`、`_work/p1/fixtures/2026-11-07T08-30-18-415Z-c4537c/security-results.json`。
- [x] P1-05 子步骤：官方 tools 服务的计数器工具正负对照通过，guard 阻止第二次执行；新增诊断测试与路径测试合计 14/14 通过。仅为同进程调用，不是实际模型工具链。完成：2026-11-07 by codex -> `scripts/p1/session-probe.cjs`、`scripts/p1/session-probe.test.cjs`。
- [ ] P2/P5 复验（P1 出口外）：真实模型驱动的工具调用链、全部插件兼容及生产审批集成；隔离宿主 guard 通过不等于生产安全闭环通过。
- [ ] P2/P5 复验（P1 出口外）：把适配层接纳器接入真实发送路径，验证活跃输出断线恢复、崩溃恢复及原桌面端与工作台双端并发。
- [x] P1-06 部分结果及失败：新进程恢复上下文和新 API Peer 投影一致；重开后重试已完成请求不新增事件。首次执行中立即重复提交同 requestId，实际出现 2 条消息和 2 次回复，去重失败，保留原失败证据。完成：2026-11-07 by codex -> 上述 `first`、`second/chat-results.json`；不得把整体标为通过。
- [x] P1-06 流式与取消：使用安装内官方协议解析器实际订阅 session/follow，收到 2 个 chunk、11 个连续持久事件，无序号缺口；公开 session/cancel 返回 accepted，轮次为 aborted/user，新 Peer 快照水位一致。完成：2026-11-07 by codex -> 同次运行 `control/chat-results.json`（52 -> 63）。
- [x] P1 凭据与回归：内存 store 3 项测试通过，与路径及诊断测试合计 17/17；正确配置的 prepare、first、second 均无临时认证文件，原配置未改变。一次早期失败 prepare 产生的临时认证文件已精确删除。完成：2026-11-07 by codex -> `scripts/p1/memory-credential-store.test.cjs`。
- [x] P1 回归与收尾续测：新增模型选择 5 项测试，总计 22/22 通过，退出码 0；control 也无认证文件，原配置 6 文件哈希不变，Host 正常 shutdown；最终进程检查无本项目 P1 的 DSH helper，临时目录无 `.credentials.yaml` 残留。完成：2026-11-07 by codex。
- [x] P1-06 子步骤：实际持久化写句柄返回 `SessionAlreadyOwnedError`，保留原写入者；验证 API Peer 关闭后 Cookie 失效。完成：2026-11-07 by codex -> `_work/p1/session-probes/2026-11-07T09-11-48-074Z-656a6b/session-results.json`。
- [x] P1 收尾：验证 Host 正常 shutdown；指定日志与原配置 7 文件哈希无变化；保留指定 Session 压缩备份；清除临时 home 自动生成的认证签名密钥，未动原凭据正文。完成：2026-11-07 by codex -> `_work/p1/session-probes/auth-cleanup-bf3ab778-df8b-489e-95ad-e95e01ec9da6.json`、`_work/p1/session-probes/2026-11-07T09-14-15-990Z-4d10e3/session-results.json`。
- [x] P1-07 阶段性报告：记录已测、未测、风险、保留测试目录和继续条件；当时整体未通过，最终可行性裁定见第十四节。完成：2026-11-07 by codex -> `docs/P1兼容性与权限报告.md`。
- [x] P1-07 续测报告：第十二节记录原模型续聊/重开、流式取消、实际新增 4 条用户消息与 4 条助手消息（含取消部分输出）、执行中去重失败及内存凭据范围；同步主方案、路线、架构和交接入口。完成：2026-11-07 by codex。
- [x] P1 续测销账：T0020/E0068 登记为 blocked（去重及工具审批技术关卡，不是原写锁）；刷新父工作区看板，体检 68 事件/24 任务，ERR 0、WARN 0；验证端口 52912、56543 已无监听。完成：2026-11-07 by codex。
- [x] P1 接纳与夹具单测：RequestAdmission 7 项 + FixtureChanges 8 项 = 15/15，既有回归 22/22；仅隔离单测，尚未接入真实发送路径。完成：2026-11-07 by qoder -> `scripts/p1/request-admission.cjs`、`scripts/p1/fixture-changes.cjs`。
- [x] P1-05 子步骤：隔离宿主加载官方 edit/read/write/pwsh，25 项正向对照、拒写、提权、插件、嵌套派发、可信批准与撤销全部通过；未发模型消息、未用真实数据。完成：2026-11-07 by qoder -> `_work/p1/gate-probes/2026-11-07T11-49-36-040Z-f7d4b3/tool-gate-results.json`。
- [x] P1 完整出口：A07、A09、A18 的前置可行性验证完成；用户 2026-11-07 裁定按可行性出口通过（报告第十四节），生产复验留待 P2/P5。完成：2026-11-07 by qoder。

## P2-01 技术栈验证

- [x] 创建最小 Electron 工程：主进程、preload、renderer、esbuild 构建脚本、SQLite 冒烟脚本与 `node:test`。完成：2026-11-09 by qoder -> `package.json`、`package-lock.json`、`src/`、`scripts/p2/`、`tests/p2/`。
- [x] 锁定并安装直接依赖：Electron 45.2.3、electron-builder 26.18.0、esbuild 0.28.2、CodeMirror 6.0.2、@codemirror/lang-markdown 6.5.2、markdown-it 15.0.3；全部 MIT。完成：2026-11-09 by qoder -> `package-lock.json`、`_work/p2/p2-01-evidence/npm-ls.json`。
- [x] SQLite 驱动：`node:sqlite` 本地单测 2/2；Electron Node 模式建表/插入/查询/计数通过（SQLite 3.53.4）。完成：2026-11-09 by qoder -> `_work/p2/p2-01-evidence/sqlite-electron-node.json`。
- [x] renderer 构建与 Chromium 冒烟：esbuild 产出 1.3 MB bundle；Edge headless 加载后 CodeMirror 挂载、markdown-it 渲染标题/列表/代码块通过。完成：2026-11-09 by qoder -> `_work/p2/p2-01-evidence/edge-headless-dom.html`。
- [x] Windows 打包：electron-builder `--dir` 产出 `_work/p2/build-final2/win-unpacked`，app.asar 约 1.4 MB，exe/asar 哈希已记录。完成：2026-11-09 by qoder -> `_work/p2/p2-01-evidence/artifact-sha256.txt`。
- [x] Electron GUI/打包启动：从 Desktop 工作区路径启动崩溃（45.2.3 与 44.7.0 一致，c0000005，最小应用同样崩溃）；复制到 `%LOCALAPPDATA%\Programs\SelfDesignWorkDesktopP2` 后打包冒烟通过（windowsStartup/editorMounted/markdownPreview/sqliteReadWrite 全 true，退出码 0）。根因未定位到具体 Windows/宿主组件，已作为环境约束记录。完成：2026-11-09 by qoder -> `_work/p2/p2-01-evidence/packaged-smoke-results.json`、`launch-path-matrix.txt`。
- [x] 锁定 Electron 45.2.3（安装路径验证通过）；Desktop 路径不可直接运行，P2-02 开发启动器需使用外部运行目录；安装器默认安装到 `%LOCALAPPDATA%\Programs\...`。完成：2026-11-09 by qoder -> `docs/技术决策记录.md`。

## P2-02 旧功能基线与契约

- [x] 只读核对 `time_manage` v1.4.3 的数据层、评分公式、周视图、待办排序、排程冲突、重复计划、自然语言解析、导入导出和旧 AI 流程；未启动旧应用、未读取真实 `data.json`。完成：2026-11-09 by qoder -> `docs/旧功能行为对照.md`。
- [x] 产出旧功能行为对照：字段、约束、保留/移除/延后/待验证、旧数据到新模型映射、源文件索引。完成：2026-11-09 by qoder -> `docs/旧功能行为对照.md`。
- [x] 产出接口与数据契约初版：SQLite 表/约束、共享服务、提案审批执行撤销、Agent 工具、文件服务、DSH 适配、IPC/事件、迁移，以及每类正常/非法/冲突样例。完成：2026-11-09 by qoder -> `docs/接口与数据契约.md`。
- [ ] 用户审阅两份初版；审阅通过后再决定是否授权 P2-03。P2-03 未授权。（2026-11-09 历史断点；2026-11-11 用户在状态核对后要求继续，本轮已限定推进 P2-03，不将此视为逐条确认所有未决项。）

## 下一步

先读 `docs/P5-01B-5A实现与验收.md` 和本页顶部最新收工状态。自有多 Session、切换/草稿/重连续聊完成；正式对话/外部只读/合成验证已在后续 B5B 整合为常驻三模式面板，并完成同屏合成待办验收与收口（T0092 done）。下一步优先补完整历史分页与人工中断恢复，再推进 P5-02/03/04 业务工具、批准执行与撤销闭环和 P6。外部 Gateway 仍只读，不能把自有会话续聊当作原 DSH 会话恢复；不将 P1 测试会话或 P4 少量笔记授权延伸为新阶段写入授权。P5/P6 整体未完成，既有 IME/断电/TOCTOU 与工作区打包路径 GUI 崩溃等边界保留。

## P3-01 界面行为基线（T0043）

- [x] 登记范围，核对旧界面的周视图、表单、右键、拖拽、重复计划及 IPC，区分实际实现和注释。完成：2026-11-11 by codex。
- [x] 补齐 40 项操作到源码、现有服务和后续 UI 回归的映射；保留 P2-02 历史记录并单列 12 类异常/决策边界。完成：2026-11-11 by codex -> `docs/旧功能行为对照.md`。
- [x] 固定 20 源码文件、48 函数锚点及合成规则共 764 项核对通过；基础服务 Node/Electron 各 142/142、无跳过。不把这些检查当成界面运行验收。完成：2026-11-11 by codex -> `_work/p3/p3-01-2026-11-11T10-12-07-224Z-1c8ada92/summary.json`、`_work/p2/p2-05-2026-11-11T10-11-14-311Z-45ab74bc/summary.json`。
- [x] 形成 P3-01 交接、正式 IPC 缺口和 P3-02 执行顺序，同步主方案/手册/路线；台账收尾结果见已知边界。完成：2026-11-11 by codex -> `docs/P3-01界面行为核对与交接.md`。

## P2-05 样本迁移（T0042）

- [x] 核对旧版 v1/v2 格式、默认值补齐、排序及完成状态迁移规则，并登记范围。完成：2026-11-11 by codex。
- [x] 实现预检报告、可信批准、同库业务快照、事务导入、重复保护及冲突撤销；schema 1/2→3 事务升级。完成：2026-11-11 by codex -> `src/main/migration/`、`src/main/storage/database.cjs`。
- [x] Node/Electron 各 141/141，三类 ASAR 服务流程通过；新增独立备份与可读 JSON 证据后待最终复验。完成：2026-11-11 by codex -> `_work/p2/p2-05-2026-11-11T09-44-59-197Z-b11c7a5a/summary.json`。
- [x] 最终 Node/Electron 各 142/142、三类 ASAR 服务流程通过；独立迁移备份重开、源码哈希及合成 JSON 证据均核验，无测试进程残留。完成：2026-11-11 by codex -> `_work/p2/p2-05-2026-11-11T09-47-26-915Z-dd84c772/summary.json`。
- [x] 完成迁移实现/差异验收报告，细化未知值隐私、快照边界与导入接口，同步主方案、交接、路线和技术决策。完成：2026-11-11 by codex -> `docs/P2-05实现与验收.md`。

## P2-03 数据与受控变更基础

- [x] 核对 P2-02 契约、旧规则来源和 P2-01 最小工程，登记 T0040。完成：2026-11-11 by codex。
- [x] 实现 SQLite schema、外键、单调版本、统一时间校验、冲突、空闲和评分计算。完成：2026-11-11 by codex -> `src/main/storage/database.cjs`、`src/main/time/rules.cjs`。
- [x] 实现持久提案修订、可信审批、事务执行、幂等和精确撤销；本地 Node 首轮 34 项测试通过。完成：2026-11-11 by codex -> `src/main/time/workbench.cjs`、`tests/p2/time-service.test.cjs`。尚待最终回归与 Electron/打包验证。
- [x] 验证回滚、旧批准、重复执行、并发、备份、崩溃/回执丢失、全连接重开和目标 Electron/打包加载。完成：2026-11-11 by codex -> `_work/p2/p2-03-2026-11-11T08-50-50-141Z-a455bcdc/summary.json`；Node/Electron 各 37/37，归档内服务流程通过，失败首轮证据另存未覆盖。
- [x] 记录实际入口、schema 与接口细化、实测证据和 P2-04 停止点。完成：2026-11-11 by codex -> `docs/P2-03实现与验收.md`、方案/交接/契约/技术决策更新。尚无产品审批 UI、正式 IPC 或真实模型工具链，不代表第一版完成。

## P2-04 授权文件与恢复基础（T0041）

- [x] 实现独立文件模块、显式 Session 子目录授权、编码/换行保留、私有正文快照与 schema 1→2 事务升级。完成：2026-11-11 by codex -> `src/main/files/notes.cjs`、`src/main/storage/database.cjs`。
- [x] 将文件变更和时间变更接入同一提案修订/审批入口，增加持久执行意图、待恢复写屏障、补偿及冲突撤销。完成：2026-11-11 by codex -> `src/main/time/workbench.cjs`。仍待最终验收。
- [x] 首轮 Node 87/87；扩充测试后 Node 94/94。Electron 暴露 warmed-directory junction 检查缺口，已增加逐层真实路径一致性检查及防泄漏回归，失败证据保留。完成：2026-11-11 by codex -> `tests/p2/file-service.test.cjs`、`_work/p2/p2-04-2026-11-11T09-13-30-851Z-f295e6b0/summary.json`。
- [x] 完成修正后 Node/Electron 各 96/96，源码/归档哈希一致、归档内原时间服务及混合操作/重开补偿均通过；无跳过测试，无本项目验证进程残留。完成：2026-11-11 by codex -> `_work/p2/p2-04-2026-11-11T09-23-07-358Z-62c2f67c/summary.json`。
- [x] 完成实现验收报告及方案/交接同步；说明 TOCTOU、断电、快照 ACL/清理及正式 IPC/真实工具链仍未验收；未访问真实数据。完成：2026-11-11 by codex -> `docs/P2-04实现与验收.md`。

## 已知边界

- 2026-11-12 by codex：用户明确要求以后每轮有项目文件改动时，在结束前提交一次 Git；已写入本项目 `AGENTS.md`，仅覆盖本仓库此前默认不提交的规则。不自动 push，不为纯问答创建空提交；首次补交已完成的 P2-03 至 P3-02 源码/测试/文档，不纳入真实数据或 `_work`。

- 2026-11-12 by codex：T0044 done（E0123），看板已刷新，123 事件/44 任务；check 仍为其他项目既有 ERR 2/WARN 1，无本项目测试进程残留。启动用根目录 `启动工作台.cmd`/`npm start`，复制到非 Desktop 运行；不是正式安装器，每次复制会积累磁盘占用。审计 6 个中危打包依赖问题未自动修复，发布前另验。

- 2026-11-11 by codex 收工：T0043 done（E0121），看板已刷新；121 事件/43 任务。check 仍 ERR 2/WARN 1，均为其他项目的既有目录缺失和 T0025 超时；未擅自修正。本项目无测试进程残留，本轮 764 项核对、双运行时各 142/142，六个基础服务源哈希与前轮打包基线一致；文档本地 Markdown 链接核验通过，全部交互 UI 回归仍待执行。
- 2026-11-11 by codex 收工：T0042 done（E0119），看板已刷新；119 事件/42 任务。全局 check 仍 ERR 2/WARN 1（其他项目 `DSH/time_manage`、`small task` 目录缺失及 T0025 超时），未擅自调整。本项目最终 142/142 双运行时与三类 ASAR 通过，源码哈希一致，无测试进程残留；同库业务快照不是原 JSON/整库灾备，真实导入前仍需独立备份。
- 2026-11-11 by codex 收工：T0041 done（E0117），看板已刷新；117 事件/41 任务。全局 check 仍 ERR 2/WARN 1（`DSH/time_manage`、`small task` 缺失及其他项目 T0025 超时），没有本项目新问题，未擅自调整其他项目。最终源码哈希匹配已验证记录，无验证进程残留。
- 2026-11-11 by codex 收工：T0040 done（E0115），看板已刷新。全局台账 check 为 ERR 2/WARN 1：`DSH/time_manage` 与 `small task` 登记目录不存在，T0025 超时；均属其他项目，未擅自修正。本项目 Node/Electron/打包验证通过，无测试进程残留。
- 原阶段仅授权规划；用户于 2026-11-07 另行要求开始 P1，允许最小验证，不授权完整产品开发。
- 第一张图是首页入口排列；第二张图是 time_manage 日程与待办左右布局。不能将截图中的个人任务或未指定的视觉样式当作需求。
- Markdown 文件关联不自动等于知识图谱、反向链接等完整功能。
- 已确认自建界面可接受，不再把嵌入原软件完整窗口作为前置条件；额外必须保留的原软件功能仍未确定。
- 第一版优先 DeepSeek Harness，既有 Session 必须能继续对话；此需求不等于已验证本机兼容，不能以导入聊天记录替代会话恢复。
- 用户提供的上游仓库为 https://github.com/deepseek-ai/deepseek-harness；不以搜索出现的同名网站替代。上游仍会变化，后续需核查本机版本。
- P1 先通过 API 核对投影和备份；用户关闭 DSH 后已恢复指定 Agent 并使用原模型发起受限测试。只读取指定会话必要上下文，不读取其他会话正文；原凭据现按授权用官方解析器在内存定向使用所选模型记录，不输出、不复制落盘，原配置哈希不变。
- Codex、Qoder 按已确认 D01 延后接入，未约定具体阶段。
- 默认布局和 time_manage 继承方向已获确认，不重复询问；去除原 AI 排程不代表去除独立 Agent 模块的规划能力。
- DSH 启动路径：`D:\DSHDesktop\Official\DeepSeek Harness.exe`。本机实际构建与同名公开标签提交不同，以报告记录的安装内源码和实测为准；没有升级、修改安装或原配置。受限续聊已验证，完整接入及安全边界仍未验收。
- 用户于 2026-11-07 确认 D01–D10 无需调整，方案已更新为需求与默认项确认版；不能将此确认视为技术验证通过或开发授权。
- WorkSpace 根目录接入不等于 Agent 可以任意读取整库；当前仅列目录名称，未读取正文或设置。
- 待办预计耗时、SQLite 存储、普通/Wiki 链接范围及布局交互基线已确认；30 天备份期限、具体解析细节和性能目标仍保留建议或验证状态。
- 规划阶段未启动应用、连接实际 Session、安装依赖、创建数据库、修改个人文件或迁移真实数据。P1 的实际操作以 T0020 报告和证据为准。
- P1 ACL 测试只在新建隔离目录保留底层库的工作区授权和 Low integrity label；未改项目根、真实笔记库或上级目录 ACL。测试目录不复用为业务存储，未做递归清理。
- 2026-11-07 by qoder 的隔离工具守卫使用测试脚本安装的固定 guard 和夹具变更服务，只证明该受限配置下官方工具可被拒写及可信批准可执行；未发送模型消息、未连接指定 Session、未用真实数据。不得将其当作生产审批、全部插件兼容或端到端验收已经通过。
- P1 可行性出口已于 2026-11-07 经用户裁定通过；该结论只覆盖 A07/A09/A18 的前置可行性，不覆盖生产集成、真实模型工具链、双端完整并发与第一版验收。P2-01/P2-02 后经用户另行授权并完成；2026-11-11 又限定完成 P2-03，不自动授权 P2-04-P6 或真实数据访问。
- P2-01 只验证最小工程与技术栈，不实现业务模块、不建业务数据库、不接 WorkSpace、不用真实数据。Desktop 工作区路径启动 Electron 会崩溃（45.2.3 与 44.7.0 均 c0000005，最小应用同样崩溃）；复制到 `%LOCALAPPDATA%\Programs\SelfDesignWorkDesktopP2` 后打包冒烟通过。该路径限制的根因未定位到具体 Windows/宿主组件，P2-03 开发启动器必须使用外部运行目录，安装器默认安装到非 Desktop 路径。
- P2-02 只做静态源码核对和契约初版：未启动旧 `time_manage`，未读取真实 `data.json`，未创建业务数据库，未接 WorkSpace/DSH。旧应用的实际运行行为、真实数据字段和迁移结果仍需 P2-03/P2-05 复测；契约中的服务名、错误码和 SQL 约束是初版，可在 P2-03 细化但不能改变数据所有权或审批强制性。
