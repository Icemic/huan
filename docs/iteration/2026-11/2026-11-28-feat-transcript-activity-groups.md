# 按内容类型折叠消息流过程

**日期**：2026-11-28。参考 [`pi-collapse-transcript`](https://github.com/luan/agents/tree/main/harnesses/pi/agent/packages/pi-collapse-transcript) README、`activity-transcript.ts`、`activity-timing.ts` 与 `compaction-section.ts`；复用按连续 activity 区间分组、展开仍显示原始组件的思路，不复用 Pi TUI 私有接口或组件。计划状态由[路线图](../../roadmap.md)维护。

## 1. 目标与范围

消息流按语义减少过程信息占用，同时保持操作结果可见、可展开。分组只改变浏览器呈现，不改 Pi 消息、模型上下文、工具执行、协议或导出内容。保持 Todo 固定面板、Ask User 问卷、Subagent 独立任务卡片和普通助手正文的现有所有权。

## 2. 展示规则

| 内容 | 默认显示 |
| --- | --- |
| Thinking | 折叠为语义标题；展开读取原始思考，redacted 占位继续可见 |
| Read / Grep / Find | 连续同类调用聚为一组；折叠摘要显示动作/目标与数量，展开为现有逐项工具卡片 |
| Edit / Write | 连续调用可聚组；摘要保留各个文件名，Edit 优先显示已投影 Diff 的增删数量，无可用 Diff 时显示编辑段数，Write 显示内容行数；展开后现有逐项卡片不变 |
| Bash | 每项保留命令摘要；输出折叠在现有工具详情内，不将不同命令合成一条 |
| Tool Error | 错误状态和短错误摘要在折叠外可见；展开读取参数、完整输出及详情 |
| Subagent | 保持现有独立可折叠任务卡片，不进入普通工具组 |
| Ask User | 输入区上方问卷始终可见、可应答；其工具过程行可标注等待交互，回答入口不移动 |
| Todo | 保持输入区上方固定进度组件，不进入消息组 |
| Assistant Text / 用户消息 | 正常显示，并结束前后过程组 |
| Compaction | 保持现有独立状态行和摘要，不并入工具组 |

本轮核对 Pi 1.4.0 与项目当前工具注册来源，未发现 `web_search` 或 `web_fetch`；未知网页工具保持单项展示。

## 3. 分组与默认行为

1. 分组按助手消息 `parts` 原始顺序扫描；仅合并相邻且属于同一分组类型的 read/grep/find、edit/write。分组间不能跨过 Thinking、Bash、Subagent、未知工具、正文、图片或 data part。组的 key 使用会话 ID、助手消息 ID 和组内第一项稳定 `toolCallId`，不能用数组下标单独标识。
2. 过程运行时，复合组默认折叠并实时更新摘要；该工具类别中有错误时保留错误短摘要，不能让组头只显示成功状态。Ask User 等待标志在消息行或待答区明确可见。
3. Agent 本轮结束后，成功的聚合组和 Thinking 默认折叠；`Tool Error` 摘要仍在折叠外。展开后保留现有工具行各自的折叠状态、专门 renderer、图片、嵌套调用和详情。
4. Edit/Write 组合摘要需在窄列可换行且有界，文件名不可只用“已修改 N 个文件”替代；Edit 的 Diff 摘要按可见补丁计算增删行数，缺少可解析补丁时回退到编辑段数。Read 组显示调用数量。每条工具项不再重复绘制在折叠组外。
5. 用户手动开关组后，SSE 流更新、输出完成、窗口重渲染不得重置选择。冷读/刷新按设计默认恢复折叠，不跨会话串状态；分组展开只在本窗口 chat feature store 保持。单项错误详情保留目前“错误默认展开”语义时，组外错误摘要仍须可见；不得同时展开一组内全部大结果。
6. Thinking 语义标题采用最近一个明确 Markdown `#` 标题或 `**粗体标题**`；无明确标题时显示最后一个非空段落的首行，去除 Markdown 标记、限制单行长度。若内容被 redacted 或为空，显示“思考内容已隐藏/思考内容不可用”，不臆造总结。展开后使用既有思考文本。

## 4. 文件级实施

1. `apps/harness/src/components/chat/message-body.tsx`：纯地将 `HarnessMessageViewPart[]` 切为展示项（text/thinking/special card/single tool/tool group）。构建并沿用既有父子工具树；父子嵌套视为同一个父工具项，不把 child 单独提升到组内同级。连续相邻检查线性完成；为分组纯函数编写单测。
2. `apps/harness/src/components/chat/tool-presentation.ts` 或相邻纯展示文件：新增分类、分组摘要与 Thinking 标题清理函数。Edit 摘要只使用已经传入的 `details.patch/diff` 解析出的可见差异摘要，缺少可解析补丁时使用 `segments` 项数；Write 只用 `content` 行数；不读取磁盘。Read 取 path/范围，Grep/Find 取现有已知参数的模式/路径。
3. `apps/harness/src/components/chat/message-body.tsx`、`tool-part.tsx`：新增业务展示 `ToolActivityGroup`，使用现有 Trace、Collapsible，不在 `components/ui/` 添加通用新组件。组折叠时展示摘要、成员数量、错误短文案；组展开时输出既有 `ToolPart`。为单项 Tool Error 增加折叠外可见的错误短摘要，完整 output/detail 仍在原工具折叠内。Subagent 按现有 details 解析继续单独渲染。
4. `apps/harness/src/components/chat/tool-part.tsx`：Thinking 标题改为语义标题，仍由稳定思考 key 在原地折叠。既有 `ToolPart` 的 title/status/等待交互保持；Bash 不参与聚合，命令摘要不删改，输出仍在其详情中。
5. `apps/harness/src/state/chat-store.ts`：复用按窗口持有的折叠映射，分组 key 含 thread/message/首个 toolCallId；dispose 清空逻辑不变。不持久化到 Pi 或 service store。
6. 测试：新增 `message-activity.test.ts` 覆盖分类、相邻聚合、边界、嵌套、重复 ID、摘要、错误和 Thinking 标题。`apps/harness/e2e/message-stream.spec.ts` 覆盖连续 read、edit/write、Bash、失败工具、问卷及 Todo，检查摘要、展开、工具详情、面板归属、流式更新时的开关状态、窄列与刷新默认折叠。Lingui 提取更新 `zh-CN.po`。

## 5. 验收、验证与回退

- 使用隔离 E2E 8898/8899、单 worker、无 retry；运行定向单测、应用/server/e2e 类型检查及定向 Biome。主 agent 读取浅色与深色截图；不跑全仓测试/build。
- 确认普通聊天文本顺序、整轮复制、最终回复复制、会话树来源/分叉入口、工具参数与输出、Ask User 与 Todo 面板未改变。
- 回退时移除活动分组、摘要与默认策略，恢复原逐项消息布局；不需数据迁移，因为折叠状态只在窗口内，未改 session JSONL。

## 6. 本轮授权范围

用户已确认按本方案实施。默认一个界面迭代、一个阶段、一个提交；先由 worker 按本文件实施，再由主 agent 独立 review、修复、验证及更新路线图、todo、产品和架构摘要。不要修改个人扩展、Pi SDK、日常服务或用户数据。

## 7. 实施与验证记录

- 实现范围与设计一致。消息展示层仅将相邻 `read/grep/find`、`edit/write` 合并；经核对，当前未注册的 `web_search`、`web_fetch` 保持普通单项。已完成 Edit 读取工具结果中的有效补丁时，摘要显示增删行数；缺少有效 Diff 时保留编辑段数。单项和分组内错误短摘要均在折叠外可见，详情仍沿用既有工具卡片。
- 主 agent 独立 review 后修正了已完成 Edit 摘要、单项错误摘要，以及分组展开时单项错误摘要重复的问题。工具结果无详情、无法展开时也保留错误短文案。
- 验证：聊天组件定向 Vitest 75 项通过；另有消息活动、工具参数、Markdown 和图片测试 52 项通过。Harness 应用、server、E2E 类型检查通过；本次修改文件 Biome 检查通过；Lingui 提取成功。隔离 Chromium：消息流、Todo、Ask User 7 条通过；Subagent 3 条通过。
- 主 agent 已读取活动组浅色、深色截图，检查折叠摘要、错误可见性和窄列显示。截图为 `message-stream-活动组按类别折叠，摘要、错误与面板归属保持-chromium/activity-group-collapsed-light.png`、`activity-group-collapsed-dark.png`。
- 有一次组合运行中的 Subagent E2E 在打开会话列表项时超时；单独重新运行该文件后 3 条均通过。全仓测试和构建未运行。
- `check-doc-style.py` 对本轮修改的 Markdown 零命中，`git diff --check` 通过。