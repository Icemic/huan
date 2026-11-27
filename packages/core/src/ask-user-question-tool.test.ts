/**
 * GUI 提问工具：参数校验、线程通道等待与结果呈现。
 *
 * 使用真实 Pi SDK + 隔离临时用户空间 + 合成 provider：模型脚本调用
 * `ask_user_question`，测试在运行中应答，验证工具收到结构、真实
 * toolCallId、首答优先与取消释放；另用纯单元测试覆盖非法参数与
 * 通道不可用的明确失败（不得把未提问记成拒答）。
 */

import type { HarnessQuestion, HarnessQuestionnaireRequest } from '@huan/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  askUserQuestionParameters,
  createAskUserQuestionToolDefinition,
} from './ask-user-question-tool.js'
import type { ThreadRecord } from './host/shared.js'
import { createHarnessHost, type HarnessHost } from './host.js'
import { createHostUiBridge } from './host-ui.js'
import {
  createIsolatedPiEnv,
  type IsolatedPiEnv,
  TEST_BASE_URL,
  TEST_RESOURCE_ISOLATION,
} from './test-support.js'

let env: IsolatedPiEnv
let host: HarnessHost | undefined
let savedEnv: Map<string, string | undefined>

const ISOLATED_ENV_KEYS = [
  'PI_PROVIDER',
  'PI_MODEL_ID',
  'PI_CODING_AGENT_DIR',
  'PI_CODING_AGENT_SESSION_DIR',
] as const

const TEST_ORIGIN = new URL(TEST_BASE_URL).origin
const TEST_PATH_PREFIX = `${new URL(TEST_BASE_URL).pathname.replace(/\/$/, '')}/`

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** 轮询直到回调返回非 undefined。 */
async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 8_000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await read()
    if (value !== undefined) return value
    await delay(10)
  }
  throw new Error('等待条件超时')
}

const questions: HarnessQuestion[] = [
  {
    id: 'scope',
    header: '范围',
    question: '改动覆盖哪些模块？',
    kind: 'single',
    options: [
      { id: 'core', label: 'core', description: '运行时与宿主' },
      { id: 'ui', label: 'ui' },
    ],
  },
  {
    id: 'checks',
    header: '验证',
    question: '需要运行哪些检查？',
    kind: 'multi',
    options: [
      { id: 'unit', label: '单测' },
      { id: 'types', label: '类型' },
    ],
  },
  { id: 'notes', header: '备注', question: '补充说明？', kind: 'text' },
]

type ScriptedTurn = { tool?: { name: string; args: unknown }; text?: string }

/** 安装脚本化模型：每次请求消费一轮；工具轮返回 OpenAI-compatible tool_calls。 */
function installScriptedFetch(turns: ScriptedTurn[]) {
  const previous = globalThis.fetch
  let index = 0
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (
      !(new URL(url).origin === TEST_ORIGIN && new URL(url).pathname.startsWith(TEST_PATH_PREFIX))
    ) {
      throw new Error(`测试禁止非预期网络请求：${url}`)
    }
    const turn = turns[index] ?? { text: '完成' }
    index += 1
    const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
    const base = { id: `chatcmpl-huan-ask-${index}`, object: 'chat.completion.chunk', created: 0 }
    if (turn.tool) {
      return new Response(
        chunk({
          ...base,
          model: 'huan-test',
          choices: [
            {
              index: 0,
              delta: {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: `call_huan_ask_${index}`,
                    type: 'function',
                    function: {
                      name: turn.tool.name,
                      arguments: JSON.stringify(turn.tool.args),
                    },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        }) +
          chunk({
            ...base,
            model: 'huan-test',
            choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
          }) +
          'data: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      )
    }
    return new Response(
      chunk({
        ...base,
        model: 'huan-test',
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: turn.text ?? '完成' },
            finish_reason: null,
          },
        ],
      }) +
        chunk({
          ...base,
          model: 'huan-test',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        }) +
        'data: [DONE]\n\n',
      { status: 200, headers: { 'content-type': 'text/event-stream' } },
    )
  }) as typeof fetch
  return {
    calls: () => index,
    restore: () => {
      globalThis.fetch = previous
    },
  }
}

async function startHost(): Promise<HarnessHost> {
  return createHarnessHost({
    workspacePath: env.workspace,
    agentDir: env.agentDir,
    refreshCatalogOnStart: false,
    automaticTitles: false,
    resourceLoaderOptions: TEST_RESOURCE_ISOLATION,
  })
}

/** 等待该会话出现问卷请求。 */
async function questionnaireRequest(threadId: string): Promise<HarnessQuestionnaireRequest> {
  return waitFor(async () => {
    const snapshot = await host?.getThread(threadId)
    return snapshot?.hostUiRequests?.find(
      (request): request is HarnessQuestionnaireRequest => request.kind === 'questionnaire',
    )
  })
}

/** 等待运行结算（sendMessage 在开始运行时就返回，不等待模型完成）。 */
async function waitIdle(threadId: string): Promise<void> {
  await waitFor(async () => {
    const snapshot = await host?.getThread(threadId)
    return snapshot && snapshot.metadata.status !== 'running' ? true : undefined
  })
}

/** 读取最后一个工具结果消息（含 details）。 */
async function lastToolResult(threadId: string) {
  const snapshot = await host?.getThread(threadId)
  const messages = snapshot?.messages ?? []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role === 'toolResult') return message
  }
  return undefined
}

beforeEach(async () => {
  savedEnv = new Map()
  for (const key of ISOLATED_ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
  env = await createIsolatedPiEnv('huan-ask-user-question-')
})

afterEach(async () => {
  await host?.dispose()
  host = undefined
  await env.cleanup()
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('提问工具：通道不可用与非法参数', () => {
  const run = async (
    getRecord: () => ThreadRecord | undefined,
    params: unknown,
    signal?: AbortSignal,
  ) => {
    const definition = createAskUserQuestionToolDefinition({ getRecord })
    return definition.execute('call_direct', params as never, signal, undefined, {} as never)
  }

  it('会话未发布时明确失败，不记录用户拒答', async () => {
    const result = await run(() => undefined, { title: '确认', questions })
    expect(result.isError).toBe(true)
    expect(result.details.status).toBe('cancelled')
    expect(result.details.answers).toEqual([])
    expect(String((result.content[0] as { text: string }).text)).toContain('提问通道不可用')
  })

  it('题目非法（重复 ID、越界长度、选择题选项过少）时不登记请求', async () => {
    const cases: unknown[] = [
      { title: '', questions },
      { title: '确认', questions: [] },
      { title: '确认', questions: [{ ...questions[2], id: 'x', header: 'x'.repeat(41) }] },
      { title: '确认', questions: [questions[0], { ...questions[2], id: 'scope' }] },
      {
        title: '确认',
        questions: [{ ...questions[0], options: [{ id: 'only', label: '唯一' }] }],
      },
    ]
    for (const params of cases) {
      const result = await run(() => undefined, params)
      expect(result.isError).toBe(true)
      expect(String((result.content[0] as { text: string }).text)).not.toBe('')
    }
  })

  it('工具 signal 中止时返回取消状态，不伪造用户答案', async () => {
    const bridge = createHostUiBridge({
      nextRequestId: () => 'ui:1',
      currentToolCallId: () => undefined,
      emitRequest: () => {},
      emitResolved: () => {},
    })
    const record = { uiBridge: bridge } as unknown as ThreadRecord
    const controller = new AbortController()
    controller.abort()
    const result = await run(() => record, { title: '确认', questions }, controller.signal)
    expect(result.isError).toBeUndefined()
    expect(result.details.status).toBe('cancelled')
    expect(String((result.content[0] as { text: string }).text)).toContain('运行已取消')
  })

  it('工具参数使用 TypeBox 模式（1～4 题、选择题 2～4 个选项）', () => {
    const schema = askUserQuestionParameters as unknown as {
      properties: { questions: { minItems?: number; maxItems?: number } }
    }
    expect(schema.properties.questions.minItems).toBe(1)
    expect(schema.properties.questions.maxItems).toBe(4)
  })
})

describe('提问工具：真实会话中的问答', () => {
  it('工具收到结构、真实 toolCallId 与首答；冲突答复被拒绝', async () => {
    const scripted = installScriptedFetch([
      { tool: { name: 'ask_user_question', args: { title: '确认范围', questions } } },
      { text: '收到回答' },
    ])
    try {
      host = await startHost()
      const threadId = (await host.createThread()).metadata.id
      void host.sendMessage(threadId, { content: '请提问' })
      const request = await questionnaireRequest(threadId)
      expect(request.title).toBe('确认范围')
      expect(request.questions).toEqual(questions)
      // 工具显式提供真实调用 ID，宿主不推断。
      expect(request.toolCallId).toMatch(/^call_huan_ask_/)

      // 选项不符/漏题：桥层拒绝，请求仍在等待。
      const invalid = await host.respondToHostUiRequest(threadId, {
        requestId: request.id,
        questionnaire: {
          status: 'answered',
          answers: [
            { questionId: 'scope', optionIds: ['nope'] },
            { questionId: 'checks', optionIds: ['unit'] },
            { questionId: 'notes', text: '补充' },
          ],
        },
      })
      expect(invalid).toBe(false)
      expect((await host.getThread(threadId)).hostUiRequests).toHaveLength(1)

      // 两个窗口同时提交：只有首个有效应答被接受。
      const reply = {
        requestId: request.id,
        questionnaire: {
          status: 'answered' as const,
          answers: [
            { questionId: 'scope', optionIds: ['ui'] },
            { questionId: 'checks', optionIds: ['unit', 'types'] },
            { questionId: 'notes', text: '只跑定向检查' },
          ],
        },
      }
      const [first, second] = await Promise.all([
        host.respondToHostUiRequest(threadId, reply),
        host.respondToHostUiRequest(threadId, reply),
      ])
      expect([first, second].filter(Boolean)).toHaveLength(1)

      await waitIdle(threadId)
      expect((await host.getThread(threadId)).hostUiRequests ?? []).toHaveLength(0)
      const result = await lastToolResult(threadId)
      expect(result?.toolCallId).toBe(request.toolCallId)
      const text = JSON.stringify(result?.content)
      expect(text).toContain('ui')
      expect(text).toContain('单测')
      expect(text).toContain('只跑定向检查')
      expect(result?.details).toMatchObject({
        status: 'answered',
        answers: [
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'checks', optionIds: ['unit', 'types'] },
          { questionId: 'notes', text: '只跑定向检查' },
        ],
      })
      // 工具结果之后模型继续一轮：脚本没有被额外消费成新的提问。
      expect(scripted.calls()).toBe(2)
    } finally {
      scripted.restore()
    }
  }, 20_000)

  it('显式拒答与运行取消走向不同结果', async () => {
    const scripted = installScriptedFetch([
      { tool: { name: 'ask_user_question', args: { title: '确认范围', questions } } },
      { text: '收到拒答' },
      { tool: { name: 'ask_user_question', args: { title: '再次确认', questions } } },
    ])
    try {
      host = await startHost()
      const threadId = (await host.createThread()).metadata.id
      void host.sendMessage(threadId, { content: '请提问' })
      const request = await questionnaireRequest(threadId)
      expect(
        await host.respondToHostUiRequest(threadId, {
          requestId: request.id,
          questionnaire: { status: 'declined' },
        }),
      ).toBe(true)
      await waitIdle(threadId)
      const declined = await lastToolResult(threadId)
      expect(declined?.details).toMatchObject({ status: 'declined', answers: [] })
      expect(JSON.stringify(declined?.content)).toContain('不回答')

      // 第二个会话：待答时取消运行，工具报告取消而不是拒答。
      const secondId = (await host.createThread()).metadata.id
      const running = host.sendMessage(secondId, { content: '请再问' })
      const second = await questionnaireRequest(secondId)
      await host.cancelRun(secondId)
      await running.catch(() => undefined)
      await waitIdle(secondId)
      const cancelled = await lastToolResult(secondId)
      expect(cancelled?.details).toMatchObject({ status: 'cancelled', answers: [] })
      expect(JSON.stringify(cancelled?.content)).toContain('运行已取消')
      // 取消后再提交不会复活已结算请求。
      expect(
        await host.respondToHostUiRequest(secondId, {
          requestId: second.id,
          questionnaire: { status: 'declined' },
        }),
      ).toBe(false)
    } finally {
      scripted.restore()
    }
  })
})
