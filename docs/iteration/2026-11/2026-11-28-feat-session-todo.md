# 会话 Todo 工具

**日期**：2026-11-28。[路线图](../../roadmap.md)维护交付状态。参考 [rpiv-todo](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-todo) 的计划清单与分支恢复，用 Pi SDK 1.4.0 和现有 shadcn/Base UI 组件实现。

## 1. 目标与范围

主会话内置 `todo` 工具，Agent 可批量创建、按 ID 更新、查看、删除、清空。输入框上方只读显示任务进度；问卷排在前面。显示待做、进行中与已完成；完成项保留且默认折叠，可展开回看。会话重开、压缩、导航和分叉后按目标分支恢复。用户直接编辑、依赖、负责人和子任务清单另议。

## 2. 实施步骤

1. `packages/protocol/src/todo.ts` 定义 `HARNESS_TODO_ENTRY_TYPE = 'huan-todo-state'`、`HarnessTodoItem`（`id: number`、`subject: string`、可选 `activeForm`、`status: 'pending'|'in_progress'|'completed'`）、`HarnessTodoState`（`version: 1; nextId: number; tasks: readonly HarnessTodoItem[]`）及守卫。ID 为正安全整数，列表最多 50 项、ID 唯一且小于 nextId，文本 trim 后非空、长度不超过 160；版本或格式错误忽略，不把非法状态用于模型或 GUI。`thread.ts` 的 `HarnessThreadSnapshot` 增可选 `todo`，`wire-validation.ts` 校验，`index.ts` 导出并升协议 23。实时更新沿用已有 `entry_appended`，无需新事件或路由。
2. `packages/core/src/todo-tool.ts` 用纯操作函数与 TypeBox 工具定义。`create` 接收 `subject` 或 `tasks:[{subject,activeForm?}]`（互斥，最多 20 项），原子添加 pending；`update` 接收 `id` 及至少一个 `subject/activeForm/status`，状态可更正；`list` 看全部，也可用 `get` 查 ID；`delete` 移除指定项，`clear` 清空任务。删除和清空不复用 ID；重复更新或清空空表不追加条目；非法 ID、字段或容量返回明确错误且不动清单。正文给模型简短变更或列表，`details` 可读但无第二权威。每次操作从 `ctx.sessionManager.getBranch()` 取最近一份有效快照，读、计算、`pi.appendEntry(HARNESS_TODO_ENTRY_TYPE, next)` 在同一个同步调用段完成，检查 signal，无跨操作等待或按 cwd 的共享变量。使用公开 `pi.appendEntry` 触发 SDK `entry_appended`；纯 `todoStateFromBranch` 供热、冷与工具复用，空快照也覆盖旧值。
3. `packages/core/src/host/project-assembly.ts` 主会话注入 `builtin:todo`；扩展现有 `removeExternalBuiltinTools` 表，按内置同名实际装配替换外部同名，保持其他工具、命令和事件，子会话集合保持原样。`host/session-events.ts#snapshotOf` 与 `host/session-catalog.ts#snapshotFromSessionFile` 投影活动路径状态，沿用 `getBranch()`（未压缩的原始条目路径）；快照缺省代表没有清单。`packages/react/src/model/thread-state.ts` 在完整快照中覆盖 todo，增量 `entry_appended` 只采纳匹配类型且通过守卫的 data；其他条目仅推进 seq。检查 `client/event-source.ts` 的既有 entry 守卫可承载该字段和值。选中线程从 serviceStore 订阅，不用窗口草稿复制清单。
4. 新建 `apps/harness/src/components/chat/todo-progress.tsx`，在 `chat-view.tsx` 的 dock 中放在 `MemoHostUiRequests` 与输入框之间。无任务时隐藏。顶栏为紧凑可折叠行，例如 `任务进度 2/5 · 正在跑测试`（用 `activeForm ?? subject`）；有界 ScrollArea 展开显示 pending/in_progress、完成项目计数和单独可折叠组，完成组默认收起，使用文字状态加图标（不只颜色）、短句换行。初次默认任务面板折叠；展开状态属于窗口视图，切换 thread 不串用，完成项折叠独立。按钮用现有 Collapsible/ Button/ScrollArea，键盘可用，不抢输入焦点，不改上游组件。短中文文案用 Lingui，运行提取。
5. 加 `todo-tool.test.ts`（原子批量、状态、清除、旧分支、同会话多工具顺序、跨会话隔离）；热与冷核心测试覆盖已保存条目、压缩前条目、导航/分叉到旧快照。`thread-state.test.ts` 验证有效增量、错误数据忽略、完整快照覆盖；协议守卫测试。新 `apps/harness/e2e/todo.spec.ts` 用已有合成模型脚本调用 create/update/list/clear；断言运行中可看进度，完成默认折叠、可展开，续一轮不删除、刷新后恢复，再清空隐藏；用例输出截图。另用核心测试或浏览器覆盖分支截断。不要让即时模型自动完成使「运行中」断言变成事后断言，可用脚本在声明最后状态后接等待用户问卷，或增加同类可控 fixture。

## 3. 验证与回退

回退时移除工具和投影，Pi 仍保留已写入的自定义条目。

### 3.1 实施与验收

- `normal-worker` 按文件级计划实施。主 agent 独立审阅，补上内置 Todo 停用后的同名扩展保留逻辑、任务 ID 上限，并缩短写入操作返回给模型的正文。进度区仅订阅清单字段，补齐文案提取并对齐当前任务摘要。
- 主 agent 运行 8 个测试文件，179 项通过。覆盖工具状态、协议守卫、实时归约、停用内置工具、旧节点导航和分叉、重启冷读。压缩恢复测试用 SDK 在隔离会话文件追加压缩条目，未运行模型压缩流程。
- 全仓类型检查、定向 Biome 和 Lingui 文案提取通过。隔离 Chromium 使用 8898/8899、单 worker、无重试，通过 1 条流程。主 agent 读取 `todo-running.png`、`todo-expanded.png`、`todo-cleared.png`，确认问卷在进度区上方，展开可看完成项，清空隐藏。
- 未运行全仓单测、浏览器回归或生产构建；日常服务未重启。
