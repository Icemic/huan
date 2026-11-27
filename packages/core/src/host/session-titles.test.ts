/**
 * 会话标题生成服务集成测试。
 *
 * 全部使用隔离用户空间、合成 provider 与可控 fetch 桩（只应答合成端点）；
 * 不读取个人配置、不访问外部网络。标题请求按自有 system prompt 标记区分，
 * 因此可以精确制造「标题先写」「迟到结果」「标题失败」等时序。
 */
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHarnessHost, type HarnessHost } from '../host.js'
import {
  createIsolatedPiEnv,
  createTestSseResponse,
  type IsolatedPiEnv,
  TEST_BASE_URL,
  TEST_RESOURCE_ISOLATION,
} from '../test-support.js'
import { cleanTitle, SESSION_TITLE_PROMPT_MARKER } from './session-titles.js'

/** 不继承个人 Pi 配置的键（与既有宿主测试同口径）。 */
const TESTED_ENV_KEYS = [
  'PI_PROVIDER',
  'PI_MODEL_ID',
  'PI_CODING_AGENT_DIR',
  'PI_CODING_AGENT_SESSION_DIR',
] as const

const TEST_ORIGIN = new URL(TEST_BASE_URL).origin
const TEST_PATH_PREFIX = `${new URL(TEST_BASE_URL).pathname.replace(/\/$/, '')}/`

type Deferred = { promise: Promise<void>; resolve: () => void }

const deferred = (): Deferred => {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** 可控 fetch：聊天与标题请求分别计数、分别挂起，标题可返回失败。 */
type TitleFetchControl = {
  chatCalls: () => number
  titleCalls: () => number
  titleBodies: () => readonly string[]
  titleRequests: () => readonly Record<string, unknown>[]
  /** 让后续聊天响应等待 `releaseChat()`。 */
  holdChat: () => void
  releaseChat: () => void
  /** 让后续标题响应等待 `releaseTitle()`。 */
  holdTitle: () => void
  releaseTitle: () => void
  /** 设置标题回复正文；默认按序号生成。 */
  setTitleReply: (text: string) => void
  failTitles: (fail: boolean) => void
  truncateTitles: (truncate: boolean) => void
  unexpected: () => readonly string[]
  restore: () => void
}

function installTitleFetch(): TitleFetchControl {
  const previous = globalThis.fetch
  const unexpected: string[] = []
  const titleBodies: string[] = []
  const titleRequests: Record<string, unknown>[] = []
  let chatCalls = 0
  let titleCalls = 0
  let chatGate: Deferred | undefined
  let titleGate: Deferred | undefined
  let titleReply: string | undefined
  let titleFailure = false
  let titleTruncated = false

  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
    let synthetic = false
    try {
      const parsed = new URL(url)
      synthetic = parsed.origin === TEST_ORIGIN && parsed.pathname.startsWith(TEST_PATH_PREFIX)
    } catch {
      // 非法 URL 按非预期请求处理。
    }
    if (!synthetic) {
      unexpected.push(url)
      throw new Error(`测试禁止非预期网络请求：${url}`)
    }
    const body = typeof init?.body === 'string' ? init.body : ''
    if (body.includes(SESSION_TITLE_PROMPT_MARKER)) {
      titleCalls += 1
      titleBodies.push(body)
      const request = JSON.parse(body) as Record<string, unknown>
      titleRequests.push(request)
      if (titleGate) await titleGate.promise
      if (titleFailure) return new Response('title failed', { status: 500 })
      if (titleTruncated) {
        const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
        return new Response(
          `${chunk({
            id: 'chatcmpl-huan-title-truncated',
            object: 'chat.completion.chunk',
            created: 0,
            model: 'huan-test',
            choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: 'length' }],
          })}data: [DONE]\n\n`,
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        )
      }
      return createTestSseResponse(titleReply ?? `合成标题 ${titleCalls}`)
    }
    chatCalls += 1
    if (chatGate) await chatGate.promise
    return createTestSseResponse('主回复')
  }) as typeof fetch

  return {
    chatCalls: () => chatCalls,
    titleCalls: () => titleCalls,
    titleBodies: () => [...titleBodies],
    titleRequests: () => [...titleRequests],
    holdChat: () => {
      chatGate = deferred()
    },
    releaseChat: () => {
      const gate = chatGate
      chatGate = undefined
      gate?.resolve()
    },
    holdTitle: () => {
      titleGate = deferred()
    },
    releaseTitle: () => {
      const gate = titleGate
      titleGate = undefined
      gate?.resolve()
    },
    setTitleReply: (text) => {
      titleReply = text
    },
    failTitles: (fail) => {
      titleFailure = fail
    },
    truncateTitles: (truncate) => {
      titleTruncated = truncate
    },
    unexpected: () => [...unexpected],
    restore: () => {
      globalThis.fetch = previous
    },
  }
}

/** 条件轮询（确定性握手，不用固定睡眠断言时序）。 */
async function waitFor<T>(
  check: () => Promise<T | undefined> | T | undefined,
  message: string,
  timeoutMs = 10_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`等待超时：${message}`)
}

let env: IsolatedPiEnv
let fetchControl: TitleFetchControl
const hosts: HarnessHost[] = []
const savedEnv = new Map<string, string | undefined>()

beforeEach(async () => {
  for (const key of TESTED_ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
  env = await createIsolatedPiEnv('huan-session-title-')
  fetchControl = installTitleFetch()
})

afterEach(async () => {
  for (const host of hosts.splice(0)) {
    await host.dispose().catch(() => undefined)
  }
  expect(fetchControl.unexpected()).toEqual([])
  fetchControl.restore()
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
  await env.cleanup()
})

async function openHost(options: { automaticTitles?: boolean } = {}): Promise<HarnessHost> {
  const host = await createHarnessHost({
    workspacePath: env.workspace,
    agentDir: env.agentDir,
    refreshCatalogOnStart: false,
    resourceLoaderOptions: TEST_RESOURCE_ISOLATION,
    automaticTitles: options.automaticTitles ?? true,
  })
  hosts.push(host)
  return host
}

/** 等待会话回到 idle 且消息数达到预期。 */
async function waitSettled(host: HarnessHost, threadId: string, messageCount: number) {
  return waitFor(async () => {
    const snapshot = await host.getThread(threadId)
    if (snapshot.metadata.status !== 'idle') return undefined
    if ((snapshot.metadata.messageCount ?? 0) < messageCount) return undefined
    return snapshot
  }, `会话 ${threadId} 结算`)
}

/** 当前最新显式会话名（未命名为 undefined）。 */
async function nameOf(host: HarnessHost, threadId: string): Promise<string | undefined> {
  return (await host.getThread(threadId)).metadata.name
}

describe('标题清洗', () => {
  it('取首个非空行，去掉前缀/引号/控制字符并限制 60 个字符', () => {
    expect(cleanTitle('\n\n  "标题：修复会话标题"  \n第二行')).toBe('修复会话标题')
    expect(cleanTitle('# 会话总结\n说明')).toBe('会话总结')
    expect(cleanTitle('\u0007Title: Demo\u0000')).toBe('Demo')
    expect(cleanTitle('   \n  ')).toBeUndefined()
    expect(Array.from(cleanTitle('😀'.repeat(80)) ?? '')).toHaveLength(60)
  })
})

describe('自动标题', () => {
  it('首条文本消息在首轮回复结算前写入标题，且只自动生成一次', async () => {
    const host = await openHost()
    const created = await host.createThread()
    const threadId = created.metadata.id
    fetchControl.holdChat()
    fetchControl.setTitleReply('标题先写')

    await host.sendMessage(threadId, { content: '帮我设计一个会话标题' })
    // 主回复仍挂起：标题已经写入显式名称。
    const writing = await waitFor(async () => {
      const snapshot = await host.getThread(threadId)
      return snapshot.metadata.status === 'running' && snapshot.metadata.name
        ? snapshot.metadata.name
        : undefined
    }, '标题先写')
    expect(writing).toBe('标题先写')
    expect(fetchControl.titleCalls()).toBe(1)
    expect(fetchControl.titleRequests()[0]).toMatchObject({
      max_completion_tokens: 256,
      reasoning_effort: 'off',
    })

    fetchControl.releaseChat()
    await waitSettled(host, threadId, 2)
    expect(await nameOf(host, threadId)).toBe('标题先写')

    // 第二轮不自动生成：机会已在首条消息同步消费。
    await host.sendMessage(threadId, { content: '第二轮问题' })
    await waitSettled(host, threadId, 4)
    expect(fetchControl.titleCalls()).toBe(1)
  })

  it('标题输出被长度限制截断时只请求一次且不影响聊天', async () => {
    const host = await openHost()
    const created = await host.createThread()
    const threadId = created.metadata.id
    fetchControl.truncateTitles(true)

    await host.sendMessage(threadId, { content: '标题请求输出长度边界' })
    const snapshot = await waitSettled(host, threadId, 2)
    expect(fetchControl.titleCalls()).toBe(1)
    expect(await nameOf(host, threadId)).toBeUndefined()
    expect(snapshot.metadata.title).toBe('标题请求输出长度边界')
    expect(snapshot.messages.map((message) => (message as { role?: string }).role)).toContain(
      'assistant',
    )
  })

  it('已有显式名称的新会话与旧会话都不自动生成', async () => {
    const host = await openHost()
    const named = await host.createThread({ title: '人工命名' })
    await host.sendMessage(named.metadata.id, { content: '命名会话的首条消息' })
    await waitSettled(host, named.metadata.id, 2)
    expect(await nameOf(host, named.metadata.id)).toBe('人工命名')

    // 旧会话：不经 createThread，没有自动机会。
    const manager = SessionManager.create(env.workspace, env.defaultSessionDir(env.workspace))
    manager.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: '旧会话首条消息' }],
      timestamp: Date.now(),
    })
    const existingId = manager.getSessionId()
    await host.sendMessage(existingId, { content: '继续旧会话' })
    await waitSettled(host, existingId, 3)
    expect(fetchControl.titleCalls()).toBe(0)
  })

  it('标题失败不影响聊天，保留首条消息回退标题', async () => {
    const host = await openHost()
    const created = await host.createThread()
    const threadId = created.metadata.id
    fetchControl.failTitles(true)
    await host.sendMessage(threadId, { content: '标题失败也要正常聊天' })
    const snapshot = await waitSettled(host, threadId, 2)
    expect(fetchControl.titleCalls()).toBe(1)
    expect(snapshot.metadata.name).toBeUndefined()
    expect(snapshot.metadata.title).toBe('标题失败也要正常聊天')
    const roles = snapshot.messages.map((message) => (message as { role?: string }).role)
    expect(roles).toContain('user')
    expect(roles).toContain('assistant')
  })
})

describe('手动重新生成', () => {
  it('按当前分支最近对话生成，并替换已有名称', async () => {
    const host = await openHost({ automaticTitles: false })
    const created = await host.createThread({ title: '旧标题' })
    const threadId = created.metadata.id
    await host.sendMessage(threadId, { content: '第一轮问题' })
    await waitSettled(host, threadId, 2)
    await host.sendMessage(threadId, { content: '第二轮问题' })
    await waitSettled(host, threadId, 4)
    expect(fetchControl.titleCalls()).toBe(0)

    fetchControl.setTitleReply('手动标题')
    await host.regenerateThreadTitle(threadId)
    expect(fetchControl.titleCalls()).toBe(1)
    const body = fetchControl.titleBodies()[0] ?? ''
    // 输入取当前分支的实际 user/assistant 正文，且保持原次序。
    expect(body).toContain('第一轮问题')
    expect(body).toContain('第二轮问题')
    expect(body).toContain('主回复')
    expect(body.indexOf('第一轮问题')).toBeLessThan(body.indexOf('第二轮问题'))
    expect(await nameOf(host, threadId)).toBe('手动标题')
  })

  it('迟到结果不覆盖生成期间的人工命名', async () => {
    const host = await openHost({ automaticTitles: false })
    const created = await host.createThread()
    const threadId = created.metadata.id
    await host.sendMessage(threadId, { content: '准备手动生成' })
    await waitSettled(host, threadId, 2)

    fetchControl.holdTitle()
    fetchControl.setTitleReply('迟到的标题')
    const pending = host.regenerateThreadTitle(threadId).then(
      () => undefined,
      (error: unknown) => error,
    )
    await waitFor(() => (fetchControl.titleCalls() === 1 ? true : undefined), '标题请求已发出')
    await host.renameThread(threadId, '人工名称')
    fetchControl.releaseTitle()
    const failure = await pending
    expect(failure).toBeInstanceOf(Error)
    expect(await nameOf(host, threadId)).toBe('人工名称')
  })

  it('重复手动请求在生成期间被拒绝', async () => {
    const host = await openHost({ automaticTitles: false })
    const created = await host.createThread()
    const threadId = created.metadata.id
    await host.sendMessage(threadId, { content: '并发手动请求' })
    await waitSettled(host, threadId, 2)

    fetchControl.holdTitle()
    const first = host.regenerateThreadTitle(threadId).catch((error: unknown) => error)
    await waitFor(() => (fetchControl.titleCalls() === 1 ? true : undefined), '首次标题请求')
    await expect(host.regenerateThreadTitle(threadId)).rejects.toThrow()
    fetchControl.releaseTitle()
    await first
  })
})
