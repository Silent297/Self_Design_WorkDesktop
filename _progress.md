# Self_Design_WorkDesktop 方案讨论进度

> 项目：Self_Design_WorkDesktop | 更新：2026-11-13 by codex | 台账：T0017（规划）、T0020（P1）、T0029（P2-01）、T0033（P2-02）、T0040（P2-03）、T0041（P2-04）、T0042（P2-05）、T0043（P3-01）、T0044（P3-02）、T0045（Git 约定）、T0046（P3-03A）、T0047（启动修复）、T0048（P3-03B1）、T0049（P3-03B2）、T0050（P3-03B3）、T0060（P3-03B4）、T0061（P3-03B5）、T0062（P3-03B6）、T0065（P3-03B7）、T0068（P3-04）、T0069（P4-01）

## 目标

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

P4-01/T0069 合成笔记完成，先读 `docs/P4-01实现与验收.md`。下一批 P4-02：普通 Markdown/Wiki 链接、重名/缺失目标和受控本地附件；随后 P4-03 外部变更通知、移动/删除及草稿恢复。当前不自动读取真实 WorkSpace 或接入 DSH/真实迁移。历史连续框选/原生焦点间歇风险保留诊断；本批仅修正 UI Automation 检查等待。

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
