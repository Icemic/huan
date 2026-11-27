# 自动标题长度截断修复

**日期**：2026-11-28。对应[会话标题生成](2026-11-28-feat-session-titles.md)。

## 1. 现象与目标

用户报告新会话自动标题出现 `title model returned no usable text (stop reason: length)`，随后紧接着重复一行；同一会话通过手动「重新生成标题」能成功。当前标题请求设置 `maxTokens: 64`，请求中没有显式写 `reasoning: 'off'`。自动机会由 WeakSet 消费一次，Pi `streamSimple` 对一次请求返回一次结果；本机仓库未找到该英文错误文本，故不能仅凭报错断定重复来自应用重试。

目标是减少标题辅助请求因输出预算耗尽而无文本的失败；自动请求仍一次，不因 `length` 隐式重试，也不改变聊天运行、标题竞争、人工改名或模型选择。

## 2. 文件级实施计划

1. `packages/core/src/host/session-titles.ts`：将标题请求输出上限由 64 提升到 256。Pi `streamSimple` 的 `reasoning` 类型只接受实际思考级别，不接受 `'off'`；SDK 在不传该选项时使用 `off` 并按 provider 映射禁用思考。保留无工具、无 fallback、无重试和 20 秒超时。继续只接受可清洗的正文文本；只有 `length` 且无文本仍按失败处理。
2. `packages/core/src/host/session-titles.test.ts`：隔离 fetch 桩记录标题请求字段，断言 `max_completion_tokens` 为 256 且 `reasoning_effort` 为 `off`（按 Pi SDK 对合成 provider 的实际编码断言）。增加模型以 `finish_reason: length` 且无文本结束的确定性情况，确认自动标题失败不影响聊天、不写入占位标题、不发第二个标题请求；手动请求错误仍为受控错误。
3. 更新此迭代记录，标注实施与验证结果；核实原迭代 `2026-11-28-feat-session-titles.md` 的验证描述仍准确。若需改动原记录，应只追加本次 bugfix 链接，不覆盖原验证事实。

## 3. 验证与风险

运行标题服务定向 Vitest、core 类型检查和定向 Biome。标题调用与聊天共用会话当前模型，新增输出 token 上限只应用于独立标题请求；一次成功仍只消耗一次请求。若服务商忽略 reasoning 参数，256 token 为有限上限，无法保证所有服务商都提供非空文本，但可消除过小预算这一可控因素。未授权全仓测试、构建、E2E 或重启日常服务。

## 5. 实施与验证

Pi SDK 合成请求确认不传 `reasoning` 时使用 `off`，并生成 `reasoning_effort: off`。标题请求预算从 64 提升到 256；core 测试断言 OpenAI-compatible 请求字段，并注入 `finish_reason: length` 且空正文的情形。标题服务 8 项测试、core 类型检查及定向 Biome 通过。

随后用 Playwright 连接用户正在运行的服务，在「测试」工作区新建会话并发送简短问候，复现 Host UI 通知 `title model returned no usable text (stop reason: length)`；该会话标题同时被设为模型生成的问候语。资源清单显示此工作区还加载名为 `pi-title` 的用户扩展。当前 huan 自动标题失败静默处理，只有手动生成才返回受控错误；这条 Host UI 通知和成功标题与独立加载的 `pi-title` 行为一致。故先前把剩余问题归为 huan 标题请求预算的判断不成立，扩大 huan 的预算不能修复该通知。

我没有改动或读取用户个人扩展及凭据。下一步可在设置中暂时停用 `pi-title`，再新建一条简短测试会话；若错误通知消失，即可确认来源。此次 Playwright 测试只观察到一条错误通知，第二条的触发路径仍待对照验证。另外还需确认 provider 是否接受 huan 的标题预算。

已确认 `length` 空正文不是 SDK 网络重试：Pi provider retry 默认 0 次，而成功接收的长度终止属于正常结果。
