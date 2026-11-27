# 补齐常用工具调用的专属消息展示

**日期**：2026-11-28。实现前对照 Pi SDK 1.4.0 源码及既有消息流展示规则。计划状态由[路线图](../../roadmap.md)维护。

## 1. 目标与范围

为 huan 内置及 Pi SDK 已装配的常用工具提供可读的消息流调用卡片，减少 `ls`、`todo`、`ask_user_question` 与工具发现/脚本工具的通用 JSON 展示。保持 Pi 消息、调用参数、工具执行、会话历史、协议和导出内容不变。

已有 read/write/edit/bash 专属视图及 Subagent 卡片保持不变。Todo 当前分支清单仍以 `todo-progress.tsx` 为权威；问卷答题仍只使用输入区上方现有卡片。MCP、扩展及任何未知工具在没有明确 renderer 时继续通用回退。

## 2. 已核对的工具范围

| 工具 | 可用条件 | 展示现状与方向 |
| --- | --- | --- |
| `ls` | Pi SDK 内置，按设置激活 | 调用标题显示路径与 limit；结果为目录列表，含条目数和截断提示 |
| `grep`、`find` | Pi SDK 内置，按设置激活 | 保留 read 活动分组，展开卡显示查询摘要和匹配结果 |
| `todo` | huan 主会话内置工具 | 展示 create/update/list/get/delete/clear 操作摘要与任务变化；不复制可编辑清单面板 |
| `ask_user_question` | huan 主会话内置工具 | 展示问卷标题、题数、问题及完成后的回答摘要；不复制答题表单 |
| `codemode` | Pi 内置扩展；可通过 `defaultTools` 或对应 MCP 暴露配置激活 | 展示高亮脚本、输出、耗时和已有子调用记录 |
| `tool_search` | Pi 内置扩展；可通过 `defaultTools` 或对应 MCP 暴露配置激活 | 展示查询和已加载工具 |
| `powershell` | Pi SDK 基础注册表包含，默认不激活；可用 `defaultTools` 显式启用 | 已核实注册与激活状态，保留通用工具卡 |
| MCP / 扩展未知工具 | 按资源和 exposure 动态注册 | 保持通用 JSON 回退，不猜测 schema 或按名称泛化专用 UI |

`ls` 参考 Pi 自带 renderer 的路径/limit 标题、结果行数和截断提示；社区参考使用既有消息流迭代中记录的 OpenCode 工具 renderer，以及本次调研的 Pi Collapse Transcript。只借鉴信息层级，不接入社区组件或 TUI 私有接口。

## 3. 展示与回退约束

- 沿用既有 Trace 工具标题、状态、错误可见性、折叠、复制、图片、nested calls 和未知字段查看。
- 专属解析只消费消息投影已有的参数、结果和 details，不读磁盘、不请求服务、不根据猜测补齐结果。
- 参数/结果形状不足以安全展示时，保留通用 JSON 回退；所有原始信息仍可查。
- `ls`、`grep`、`find` 展示输出需保持长结果可折叠/截断提示，并提供原始输出复制。
- Todo、问卷完成态以对应工具调用关联的记录为准，等待状态和答题操作仍由现有 Host UI 卡片管理；不得产生第二个答题入口或另一份 todo 状态。
- 仅为确认登记的 Pi/huan 工具添加专属 renderer；工具注册来源及动态 MCP/扩展边界不变。

## 4. 分阶段实施

### A. `ls`（✅ 实施完成）

在现有专属工具解析与 renderer 中加入 `ls` 参数/结果视图，处理路径、limit、条目行、错误、输出复制与 SDK 截断 metadata；补纯展示解析测试及消息流 E2E。

主 agent review 后修复深色主题目录文字对比度及窄屏文件名换行，使用稳定条目名作为 React key。验收通过：聊天组件单测 81 项，Harness app/server/e2e 类型检查，定向 Biome，消息流 Chromium 6 条。截图由主 agent 读取：浅色/深色及 640px 窄屏均可辨认，页面无横向溢出。390px 下现有固定侧栏已挤压主内容，该宽度不作为本次验收目标。全仓测试/build 未运行。

### B. `grep` / `find`（✅ 实施完成）

依据 Pi SDK 1.4.0 schema 与结果实际形状呈现模式、路径过滤、匹配文件/行号/文本和截断状态。保留活动组折叠逻辑与未知字段回退；增加解析及消息流验收。

grep 展示匹配/上下文行、文件和行号，find 保留 SDK 输出的相对路径顺序；两者显示参数摘要、结果数量、上限/截断、错误及原始输出复制。主 agent review 修正 find 结果去重与路径空白丢失，回归覆盖重复路径与空白路径。验收通过：聊天组件单测 93 项、Harness app/server/e2e 类型检查、定向 Biome、消息流 Chromium 8 条；主 agent 读取 grep 浅色/深色/640px 窄屏及 find 浅色截图。全仓测试/build 未运行。

### C. `todo` / `ask_user_question`（✅ 实施完成）

Todo 卡按动作显示本次变化或调用时计数。问卷卡显示待答、回答、拒答和取消；待答按 `toolCallId` 关联输入区上方的唯一答题入口。权限、当前分支清单与问卷提交保持原样。

复核修正批量创建同名任务时的 ID 顺序，按 core 追加的结果尾段匹配。主 agent 验证 106 项聊天组件单测、Harness app/server/e2e 类型、13 条 Chromium、定向 Biome 与 Lingui 提取，并读取浅色、深色和实时待答截图。历史场景用导入 JSONL，待答与刷新恢复用隔离服务和脚本化模型。主 agent 未运行全仓测试/build。

### D. `codemode` / `tool_search` 与覆盖盘点（✅ 实施完成）

`codemode` 按 Pi SDK 的 `code` 参数显示 JavaScript，高亮块和输出均可复制原文；输出显示耗时、错误和截断提示。实时子调用树与历史摘要沿用已有组件，摘要未涵盖的字段仍可查看。`tool_search` 显示查询、上限和 `details.loaded` 记录的工具名；仅在名称对应时从输出补充说明。未知或损坏的形状保留原文或通用展示。

`powershell` 由 SDK 的 `createAllToolDefinitions` 注册。huan 主会话未替换此基础注册表。隔离 SDK 会话验证了默认已注册但未激活，临时设置 `defaultTools: ["+powershell"]` 后已激活；未执行 PowerShell。专属卡不在本次实现范围内，继续通用展示。MCP 和其他扩展工具也继续使用通用卡。

主 agent 验证 114 项聊天组件单测、13 项 core 重载与装配测试、Harness app/server/e2e 类型、14 条 Chromium、定向 Biome 与 Lingui 提取，并读取脚本和工具发现的浅色、深色截图。浏览器从导入 JSONL 验证脚本、错误、空结果、回退、原文复制、历史子调用和刷新恢复；core 测试用脚本化模型验证实际 SDK 调用和父子事件。未验证浏览器中的实时脚本子调用，也未运行全仓测试/build。

各阶段完成一个可独立验证和回退的小提交；在阶段完成前不开始下一阶段。每次仅涉及一个迭代文档和对应代码/测试，不触碰个人扩展、Pi SDK、用户会话、个人认证或日常服务。

## 5. 验证与回退

每阶段运行新增/相关定向单测、Harness app/server/e2e 类型检查、受影响 E2E 和修改文件定向 Biome；若涉及文案则运行 Lingui 提取。使用隔离测试服务 8898/8899、单 worker、无 retry。主 agent 独立 review、验证并读取相关浅色/深色截图；不运行全仓测试/build。文档每次修改后运行 `check-doc-style.py` 至零命中，并执行 `git diff --check`。

回退对应阶段 renderer、测试与文案即可；不需数据迁移，因为不新增持久化字段，也不修改 Pi JSONL、协议或消息投影。

## 6. 本轮授权

用户已确认按既定顺序实施。主 agent 负责方案与验收，默认委派各阶段编码；worker 不 review、不提交。每阶段由主 agent 独立 review、修复、亲验并本地提交，默认不 push。