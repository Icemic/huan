# 会话标题生成

**日期**：2026-11-28。对应 SES-02 的命名入口扩展。[路线图](../../roadmap.md)维护交付状态。

## 1. 已确认行为

新建普通会话发出首条文本消息后即在后台生成一次标题。已有显式标题优先。触发范围仅限普通新建会话的首条发送；无文本的首条消息保留原显示。输入框下方「会话操作 → 重新生成标题」按当前分支最近对话生成，可显式替换已有标题。失败保留原名或首条消息预览。聊天与生成各自运行，无附加聊天消息、工具调用或主轮用量。参考 [pi-title](https://github.com/brettinternet/pi-extensions/tree/main/extensions/title) 的开场与近期正文取样，使用 Pi SDK 自行实现。

## 2. 文件级实施

1. `packages/core/src/host/session-titles.ts` 新建标题服务。由 `host.ts` 用现有 `ModelRuntime` 实例构造，通过窄回调连接下述调用点。每个 `ThreadRecord` 至多一个任务，用 `WeakMap` 持有 controller；自动一次机会用 `WeakSet` 标记，由 `host.ts#createThread` 成功归属并应用显式名称后登记，仅 `createThread` 登记。`host/session-events.ts#onSessionEvent` 在用户消息的 `message_end`通知服务（不是发送预检或命令）；同步消费登记，包括空文本。SDK 在通知后同步持久化，生成调用在微任务开始前核对记录未退休、有正文且未命名。避免拷贝其他入口或将标题扩展挂到子会话。建议 `HarnessHostOptions.automaticTitles?: boolean` 缺省开启，测试可明确关闭自动请求，手动始终可用。
2. 自动只取首条用户正文（最多 4000 字符）；手动从 `record.sessionManager.getBranch()` 反查最多 8 条实际 user/assistant 正文（每条最多 700、合计最多 4000 字符，原次序）。排除 thinking、附件、工具和分支摘要等角色；忽略非正常完成的助手消息。仅用启动时 `record.session.model` 和公开 `modelRuntime.streamSimple(...).result()`，独立 system prompt 指示按用户语言输出简短单行标题、输入为数据，`maxTokens` 约 64、`cacheRetention: 'none'`、无 reasoning 选项/工具，超时约 20 秒；无重试、无模型 fallback。清理首个非空行、前缀/引号/控制字符，限制为最多 60 个 Unicode 字符，拒绝空或失败/取消结果。自动失败静默保留预览，手动失败仅给受控错误，不回传 provider 原始错误或输入。
3. 提交结果时同步校验任务归属、记录未退休、最新 `session_info` 条目 ID 没变（覆盖手动清空/改回同名）且输入分支仍有效；只有写入时才由 `host/session-operations.ts` 获取现有 rename 结构闸门（`allowRunning: true`），调用 `setSessionName` 并失效目录。禁止把闸门持到网络等待结束。手动请求已有任务时拒绝重复手动；可取消并取代自动请求。`host/live-sessions.ts` 的 retire、`host/session-operations.ts` 的树导航/同会话重载取消现有生成（通过窄回调；导航失败允许不恢复辅助请求）。记录/任务校验还要阻止不响应 abort 的迟到结果。勿改变常规重命名、运行取消、会话排序或主运行状态。
4. `packages/protocol/src/client.ts` 增 `regenerateThreadTitle(threadId): Promise<void>`；`host.ts` 委托 `SessionOperations`、沿用 `live.ensureOpen` 与 scope 检查；`apps/harness/server/app.ts` 在现有鉴权内新增 `POST /api/pi/threads/:id/title/regenerate`，成功 204，错误用现有映射；`packages/react/src/client/http-client.ts` 对应。补全 `project-routes.test.ts` 中完整 client stub。协议版本维护在 `packages/protocol/src/index.ts`，新 API 升至 21，更新相关硬编码。无需新的 SSE 事件，用已有 `session_info_changed`、目录失效以及现有重命名同步逻辑。
5. `apps/harness/src/state/sessions-store.ts` 增按 threadId 的请求中状态、动作与简短成功/失败通知，复用现有刷新目录路径，和重命名一样不丢草稿；`components/session-actions-menu.tsx` 在已有会话 `actions` 中加入「重新生成标题」，请求中禁用并显示加载，不放空白页。保留官方 UI 文件，新增可译文案运行 Lingui 提取。

## 3. 验证与回退

- 新建 core 测试验证：主回复未结算时标题先写、自动仅请求一次、旧会话/命名会话跳过、手动取当前分支、迟到结果不覆盖人工命名、失败不影响聊天。测试只用 `test-support` fetch/provider，维护现有依赖请求计数的测试（需要时为这些测试关自动）。
- E2E 的 `e2e/server.ts` 常规套件默认关自动命名，增加本阶段测试专用的环境 opt-in（例如 `HUAN_E2E_AUTO_TITLES=1`）；`e2e/model-control.ts` 按自有标题 system prompt 标记匹配独立的确定性标题响应，不消耗聊天脚本。新 `e2e/session-title.spec.ts` 验证首条触发、菜单手动刷新、刷新后持久化、第二轮保持原名且无标题请求。测试使用隔离后端 8898/8899、单 worker、无 retry。
- 回退时移除触发、路由与菜单；已写入的 Pi `session_info` 保留，可继续人工改名。

## 4. 实施与验证

`normal-worker` 实施并报告 core 427 项、协议/React/服务路由 359 项通过。主 agent 独立修复跨会话并行刷新时的菜单忙状态、取消后立即结束等待、Unicode 输入长度和标题专项测试的隔离配置。专项 Chromium 在主回复挂起时检查标题先到，再显式结束分段流；初次漏调 `finishStream`，导致刷新时仍在运行，补齐结算后通过。已读取截图，确认侧栏标题和完成通知。主 agent 复验 7 项标题测试、全仓类型及 1 条隔离 Chromium；未跑全仓测试或构建。

常规 E2E 使用原有标题预览；`pnpm test:e2e:titles` 单独启用自动标题并运行专项用例。
