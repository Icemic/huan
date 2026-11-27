# GUI 提问工具

**日期**：2026-11-28。[路线图](../../roadmap.md)维护交付状态。参考 [rpiv-ask-user-question](https://github.com/juicesharp/rpiv-mono/tree/main/packages/rpiv-ask-user-question) 的成组提问和自定义答案，使用 Pi SDK 1.4.0 与现有 Base UI 组件实现。

## 1. 产品范围

内置 `ask_user_question` 一次提出 1～4 道单选、多选或开放题。选项带说明；单选可填自定义答案替代选项，多选可同时选已有选项与填文字。全部回答后统一提交，显式「不回答」返回拒答，停止运行取消等待。问卷放在输入框上方，在工具折叠时仍可见；收起、切换页签或会话时保留当前窗口草稿。刷新或换窗口可接管同一个待答请求，未提交草稿只在本窗口运行期间保留。服务端接受首个有效应答；已提交答案作为工具结果保存。本次仅支持主会话，预览、额外备注和子任务问卷另议。

## 2. 文件级实施

1. `packages/protocol/src/questionnaire.ts` 定义 `HarnessQuestion`, `HarnessQuestionnaireAnswer`, `HarnessQuestionnaireReply` 及纯校验：题目 `{id, header, question, kind:'single'|'multi'|'text', options?}`，选项 `{id,label,description?}`，选择题 2～4 个选项、题内 ID 唯一，题 ID 整组唯一；长度 ID 64、header 40、question 600、label 100、description 300、答案 2000；拒绝空白必填、重复及越界。答复为 `{questionnaire: {status:'answered', answers:[{questionId,optionIds?:string[],text?:string}] }}` 或 `{questionnaire:{status:'declined'}}`，服务器校验每题只答一次、单选一项或自由文字、多选至少一项或文字、开放题仅文字，拒绝错误选项 ID。校验不可部分写入。`thread.ts` 为请求联合加 `kind:'questionnaire'`（含 title、questions、id、显式 toolCallId），答复联合加相应分支；`interaction.ts` 的启动期请求种类仍限原四种，`index.ts` 导出并升协议 22；`wire-validation.ts` 验证问卷，旧种类语义不变。
2. `packages/core/src/ask-user-question-tool.ts` 用 TypeBox 参数和相同语义校验注册工具，工具说明解释何时问，直接用 SDK 执行参数给出的 `toolCallId`，不能猜当前活动工具；`host/project-assembly.ts` 主会话注入 `builtin:ask-user-question`，用已发布 `guard.record.uiBridge`，未发布明确失败；子会话不提供内置问卷。现有同名工具替代逻辑扩到这一项（仅主会话移除外部同名，保留其他工具/事件与诊断，无需改个人文件）。结果 `details` 保存可序列化题目与答案和状态；`content` 用可读文本提供题目与选项标签或自由答复，区分 `declined` 与运行取消，勿调用后续模型或伪造用户消息。若 broker 不可用不得记录用户拒答。
3. `packages/core/src/host-ui.ts` `askQuestionnaire` 专用线程请求接现有 `registerLocal`、显式 toolCallId、工具 signal 和 dismissAll，禁止进入 startup；`matchesRequest` 在答复匹配后才能 resolve。`host-interactions.ts` 的 startup 入口保持普通请求类型，防止处理问卷；`host/live-sessions.ts`、`host.ts`、`protocol/client.ts` 线程 `respondToHostUiRequest` 返回接收布尔。`server/app.ts` 现有线程 host-ui 路由：问卷结构错误返 400，结构正确但不符合请求或已结算返 409；原四种仍按 204 幂等。校验结构及请求体尺寸使用现有 Hono 范式；`react/src/client/http-client.ts` 将 204 映射 true，错误照现有 HTTP 路径（冲突不做成功乐观处理）。同步补全 client mock 类型。启动期和子任务现有通道不得接受问卷答复。如编译暴露其他联合判别点，调整其类型而不要将对象伪装成 input JSON 字符串。
4. `apps/harness/src/components/questionnaire-card.tsx` 用现有 `Collapsible`、`Tabs`、`RadioGroup`、`Checkbox`、`Textarea`、`Button` 组合：标题显示答题数量，收起后留单行；单题省页签，跨题草稿合并；Tab、方向键、按钮键盘可用，按钮均 `type=button`，不抢输入焦点，不使用全局 Escape 直接拒答。问题原样纯文本，表单高度最多 `min(50vh, 20rem)` 并滚动，说明可换行；使用 Lingui。`pi-thread-host-ui.tsx` 按 kind 分流到问卷，待答区域仍在输入区上方；`state/host-store.ts` 将问卷草稿按 threadId+requestId 保留（和现有 text 草稿隔离），支持局部更新、请求已移除后不重建、错误保留内容、成功复用 `markRequestAnswered`。整组校验满足后才提交，取消走 questionnaire declined。
5. 新 core 测试覆盖 malformed/重复/越界/无效选择不消费登记、两个窗口同时提交首答、取消释放，验证工具收到结构及 SDK 提供的 `toolCallId`；协议补校验测试。`apps/harness/e2e/ask-user-question.spec.ts` 用现有 `/__e2e__/model-turns` 脚本或相同入口注入工具调用，验证单选、多选+文字、开放题、折叠/翻页、刷新恢复待答、提交后继续、另一个案例停止/拒答；输出问卷截图供主 agent 查看。先运行相关类型、单测及 Lingui 提取。

## 3. 回退与验证

`normal-worker` 报告类型检查及 1251 项测试通过、2 项平台跳过。主 agent 修正应答路由对 JSON null 的处理、选项控件 ID 和输入长度限制。补测方向键选单选项，再以自由答案替换。首次 Chromium 验证时第二个测试会话未选合成模型，补齐选择后通过。主 agent 复验 110 项定向测试、全仓类型及 2 条隔离 Chromium，已读取问卷截图。未运行全仓回归或构建。

移除工具注册与问卷 UI，已保存的问答仍可通过通用工具结果阅读。使用隔离 provider、8898/8899、单 worker、无 retry；不触碰日常服务或个人资源。主 agent 将验收方向键、表单提交边界及并发状态。
