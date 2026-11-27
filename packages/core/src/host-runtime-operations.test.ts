/**
 * G1.3a 运行操作：直接 Shell、上下文压缩与模型范围。
 *
 * 真实 Pi SDK + 隔离临时用户空间 + 可控合成模型；不读取个人 Pi 配置，
 * 不允许任何非合成 provider 的网络请求。
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HarnessClientEvent } from '@huan/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHarnessHost, type HarnessHost, ThreadStructureBusyError } from './host.js'
import {
  createIsolatedPiEnv,
  type IsolatedPiEnv,
  TEST_MODEL_A,
  TEST_MODEL_B,
  TEST_PROVIDER,
  TEST_RESOURCE_ISOLATION,
} from './test-support.js'

type PendingModelRequest = {
  body: string
  release: (text: string) => void
}

/**
 * 可控合成模型：请求挂起直到测试释放；可选按 `<conversation>` 识别摘要请求。
 * 所有请求都是本地合成 provider，不访问网络。
 */
class ControlledModel {
  private previous = globalThis.fetch
  private pending: PendingModelRequest[] = []
  private failNextSummary = false
  private waiters: Array<() => void> = []

  install(): void {
    globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (!url.startsWith('http://127.0.0.1:9/')) {
        throw new Error(`测试禁止非预期网络请求：${url}`)
      }
      const body = typeof init?.body === 'string' ? init.body : ''
      if (this.failNextSummary && body.includes('<conversation>')) {
        this.failNextSummary = false
        return new Response(JSON.stringify({ error: { message: '合成摘要失败' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }
      const encoder = new TextEncoder()
      let streamController!: ReadableStreamDefaultController<Uint8Array>
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller
        },
      })
      const write = (text: string) => {
        try {
          streamController.enqueue(encoder.encode(text))
        } catch {
          // 已中止/关闭时忽略。
        }
      }
      const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
      const request: PendingModelRequest = {
        body,
        release: (text) => {
          const index = this.pending.indexOf(request)
          if (index >= 0) this.pending.splice(index, 1)
          write(
            chunk({
              id: 'chatcmpl-huan-runtime',
              object: 'chat.completion.chunk',
              created: 0,
              model: 'huan-test',
              choices: [
                { index: 0, delta: { role: 'assistant', content: text }, finish_reason: null },
              ],
            }),
          )
          write(
            chunk({
              id: 'chatcmpl-huan-runtime',
              object: 'chat.completion.chunk',
              created: 0,
              model: 'huan-test',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            }),
          )
          write('data: [DONE]\n\n')
          try {
            streamController.close()
          } catch {
            // 已关闭时忽略。
          }
        },
      }
      this.pending.push(request)
      this.wake()
      const signal = init?.signal
      if (signal) {
        const abort = () => {
          const index = this.pending.indexOf(request)
          if (index >= 0) this.pending.splice(index, 1)
          try {
            streamController.error(new Error('aborted'))
          } catch {
            // 已关闭时忽略。
          }
          this.wake()
        }
        if (signal.aborted) abort()
        else signal.addEventListener('abort', abort, { once: true })
      }
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      })
    }) as typeof fetch
  }

  private wake(): void {
    for (const resolve of [...this.waiters]) resolve()
    this.waiters.length = 0
  }

  async waitForPending(count = 1): Promise<void> {
    while (this.pending.length < count) {
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    }
  }

  release(text = '模型回复'): void {
    const request = this.pending[0]
    if (!request) throw new Error('没有等待释放的模型请求')
    request.release(text)
  }

  lastBody(): string | undefined {
    return this.pending.at(-1)?.body
  }

  failSummary(): void {
    this.failNextSummary = true
  }

  restore(): void {
    globalThis.fetch = this.previous
  }
}

let env: IsolatedPiEnv
let host: HarnessHost
let model: ControlledModel
let savedEnv: Map<string, string | undefined>

const ISOLATED_ENV_KEYS = [
  'PI_PROVIDER',
  'PI_MODEL_ID',
  'PI_CODING_AGENT_DIR',
  'PI_CODING_AGENT_SESSION_DIR',
] as const

const settingsFile = () => join(env.agentDir, 'settings.json')

const createHost = (options: Partial<Parameters<typeof createHarnessHost>[0]> = {}) =>
  createHarnessHost({
    workspacePath: env.workspace,
    agentDir: env.agentDir,
    refreshCatalogOnStart: false,
    automaticTitles: false,
    resourceLoaderOptions: TEST_RESOURCE_ISOLATION,
    ...options,
  })

async function restartHost(): Promise<void> {
  await host.dispose()
  host = await createHost()
}

async function waitFor<T>(
  read: () => Promise<T | undefined> | T | undefined,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('等待条件超时')
}

async function waitIdle(threadId: string): Promise<void> {
  await waitFor(async () => {
    const snapshot = await host.getThread(threadId)
    return snapshot.metadata.status === 'idle' ? true : undefined
  })
}

/** 收集事件并等待断言条件（订阅保持到测试结束）。 */
function collectEvents(threadId: string) {
  const events: HarnessClientEvent[] = []
  const unsubscribe = host.subscribe(
    threadId,
    (event) => {
      events.push(event)
    },
    { includeSnapshot: false },
  )
  return {
    events,
    unsubscribe,
    waitFor: async <E extends HarnessClientEvent>(
      predicate: (event: HarnessClientEvent) => event is E,
      timeoutMs = 15_000,
    ): Promise<E> => waitFor(() => events.find(predicate), timeoutMs),
    waitForAny: async (
      predicate: (event: HarnessClientEvent) => boolean,
      timeoutMs = 15_000,
    ): Promise<HarnessClientEvent> => waitFor(() => events.find(predicate), timeoutMs),
  }
}

const bashEndOf = (event: HarnessClientEvent) => (event.type === 'bash_end' ? event : undefined)

async function createEmptyThread(): Promise<string> {
  return (await host.createThread()).metadata.id
}

async function createTurn(content: string, reply: string): Promise<string> {
  const created = await host.createThread()
  const threadId = created.metadata.id
  await host.sendMessage(threadId, { content })
  await model.waitForPending()
  model.release(reply)
  await waitIdle(threadId)
  return threadId
}

async function addTurn(threadId: string, content: string, reply: string): Promise<void> {
  await host.sendMessage(threadId, { content })
  await model.waitForPending()
  model.release(reply)
  await waitIdle(threadId)
}

/** 通过设置原文保存用户 enabledModels（模拟全局范围变更，不触碰 live 缓存）。 */
async function saveUserEnabledModels(threadId: string, patterns: readonly string[]): Promise<void> {
  const current = await host.getSettings({ threadId })
  const content = `${JSON.stringify(
    {
      ...(JSON.parse(current.files.user.content) as Record<string, unknown>),
      enabledModels: [...patterns],
    },
    null,
    2,
  )}\n`
  const saved = await host.saveSettings({
    target: { threadId },
    scope: 'user',
    content,
    expectedRevision: current.files.user.revision,
  })
  if (saved.status !== 'saved') throw new Error(`保存用户模型范围失败：${saved.status}`)
}

async function waitBashEvent(
  collector: ReturnType<typeof collectEvents>,
  command: string,
): Promise<NonNullable<ReturnType<typeof bashEndOf>>> {
  return collector.waitFor(
    (event): event is Extract<HarnessClientEvent, { type: 'bash_end' }> =>
      event.type === 'bash_end' && event.run.command === command,
  )
}

beforeEach(async () => {
  savedEnv = new Map()
  for (const key of ISOLATED_ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
  env = await createIsolatedPiEnv('huan-runtime-test-')
  // 压缩阈值调小，使 3 轮短会话也能产生可压缩历史（仍使用真实 SDK 的压缩路径）。
  await writeFile(
    settingsFile(),
    `${JSON.stringify(
      {
        defaultProvider: TEST_PROVIDER,
        defaultModel: TEST_MODEL_A,
        compaction: { enabled: true, keepRecentTokens: 40, reserveTokens: 1_000 },
      },
      null,
      2,
    )}\n`,
  )
  model = new ControlledModel()
  model.install()
  host = await createHost()
})

afterEach(async () => {
  await host.dispose().catch(() => {})
  model.restore()
  await env.cleanup()
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe('用户 Shell（! / !!）', () => {
  it('跨chunk ANSI保留到实时输出和重新读取的历史', async () => {
    const threadId = await createTurn('建立颜色历史', 'ok')
    const collector = collectEvents(threadId)
    const command = "printf '\\033[3'; sleep 0.1; printf '1m红色\\n下一行\\033[0m\\n'"
    await host.runThreadBash(threadId, { command })
    const end = await waitBashEvent(collector, command)
    const expected = '\u001b[31m红色\n下一行\u001b[0m\n'
    expect(end.run.output).toBe(expected)
    expect(
      collector.events
        .filter((event) => event.type === 'bash_output')
        .map((event) => (event.type === 'bash_output' ? event.delta : ''))
        .join(''),
    ).toBe(expected)
    const snapshot = await host.getThread(threadId)
    expect(snapshot.messages.find((message) => message.role === 'bashExecution')).toMatchObject({
      output: expected,
    })
    collector.unsubscribe()
    await restartHost()
    expect(
      (await host.getThread(threadId)).messages.find((message) => message.role === 'bashExecution'),
    ).toMatchObject({ output: expected })
  })

  it('! 实时输出、退出码与历史消息，且输出进入模型上下文', async () => {
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const token = `shell-include-${Date.now().toString(36)}`
    const command = `printf '${token}-a'; sleep 0.2; printf '${token}-b\\n'`

    const started = await host.runThreadBash(threadId, { command })
    expect(started.status).toBe('started')
    if (started.status !== 'started') throw new Error('未启动')
    expect(started.run.output).toBe('')
    expect(started.run.cwd).toBe(env.workspace)

    const end = await waitBashEvent(collector, command)
    expect(end.run.status).toBe('complete')
    expect(end.run.output).toBe(`${token}-a${token}-b\n`)
    expect(end.run.result?.exitCode).toBe(0)
    expect(end.run.result?.cancelled).toBe(false)

    // 增量输出：至少产生过带内容的 delta，而不是直到结束才一次性可见。
    const deltas = collector.events.filter(
      (event) => event.type === 'bash_output' && event.id === started.run.id,
    )
    expect(deltas.length).toBeGreaterThan(0)
    expect(deltas.some((event) => event.type === 'bash_output' && event.delta.length > 0)).toBe(
      true,
    )

    // 空闲会话完成后消息立即落盘，快照不再保留运行态（不重复展示）。
    const snapshot = await host.getThread(threadId)
    expect(snapshot.bash).toBeUndefined()
    const bashMessages = snapshot.messages.filter((message) => message.role === 'bashExecution')
    expect(bashMessages).toHaveLength(1)
    expect(bashMessages[0]).toMatchObject({
      command,
      exitCode: 0,
      cancelled: false,
      excludeFromContext: false,
    })

    await host.sendMessage(threadId, { content: '上下文包含检查' })
    await model.waitForPending()
    expect(model.lastBody()).toContain(`${token}-a`)
    model.release('ok')
    await waitIdle(threadId)
    collector.unsubscribe()
  })

  it('!! 保留历史但排除模型上下文', async () => {
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const token = `shell-exclude-${Date.now().toString(36)}`
    const command = `printf '${token}\\n'`

    const started = await host.runThreadBash(threadId, { command, excludeFromContext: true })
    expect(started.status).toBe('started')
    await waitBashEvent(collector, command)

    const snapshot = await host.getThread(threadId)
    const bashMessages = snapshot.messages.filter((message) => message.role === 'bashExecution')
    expect(bashMessages).toHaveLength(1)
    expect(bashMessages[0]).toMatchObject({ command, excludeFromContext: true })

    await host.sendMessage(threadId, { content: '上下文排除检查' })
    await model.waitForPending()
    expect(model.lastBody()).not.toContain(token)
    model.release('ok')
    await waitIdle(threadId)
    collector.unsubscribe()
  })

  it('同一会话同时只允许一条 Shell，取消后结果标记为 cancelled', async () => {
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const started = await host.runThreadBash(threadId, { command: 'sleep 5' })
    expect(started.status).toBe('started')
    const second = await host.runThreadBash(threadId, { command: 'echo second' })
    expect(second.status).toBe('busy')

    const snapshot = await host.getThread(threadId)
    expect(snapshot.bash?.status).toBe('running')
    expect(await host.abortThreadBash(threadId)).toEqual({ status: 'requested' })
    const end = await waitBashEvent(collector, 'sleep 5')
    expect(end.run.result?.cancelled).toBe(true)
    expect(end.run.result?.exitCode).toBeUndefined()
    expect(await host.abortThreadBash(threadId)).toEqual({ status: 'idle' })

    const after = await waitFor(async () => {
      const value = await host.getThread(threadId)
      return value.messages.some((message) => message.role === 'bashExecution' && message.cancelled)
        ? value
        : undefined
    })
    expect(after.bash).toBeUndefined()
    collector.unsubscribe()
  })

  it('可与模型运行并存，完成后不重复消息', async () => {
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    await host.sendMessage(threadId, { content: '运行中' })
    await model.waitForPending()

    const started = await host.runThreadBash(threadId, { command: 'echo during-run' })
    expect(started.status).toBe('started')
    await waitBashEvent(collector, 'echo during-run')

    // 运行中 SDK 会缓冲 bash 消息，完成卡保留在快照中（尚未持久化）。
    const during = await host.getThread(threadId)
    expect(during.bash?.status).toBe('complete')
    expect(during.bash?.output).toContain('during-run')

    model.release('模型完成')
    await waitIdle(threadId)
    const settled = await host.getThread(threadId)
    expect(settled.bash).toBeUndefined()
    expect(
      settled.messages.filter(
        (message) => message.role === 'bashExecution' && message.command === 'echo during-run',
      ),
    ).toHaveLength(1)
    collector.unsubscribe()
  })

  it('扩展显式steer进入转向队列，整体取回不重复投递', async () => {
    const extensionFile = join(env.root, 'steer-extension.mjs')
    await writeFile(
      extensionFile,
      `export default function (pi) {
  pi.registerCommand('steer-explicit', {
    handler: async () => pi.sendUserMessage('扩展转向文本', { deliverAs: 'steer' }),
  })
}
`,
    )
    await host.dispose()
    host = await createHost({
      resourceLoaderOptions: {
        ...TEST_RESOURCE_ISOLATION,
        additionalExtensionPaths: [extensionFile],
      },
    })
    const threadId = await createEmptyThread()
    await host.sendMessage(threadId, { content: '保持运行' })
    await model.waitForPending()
    await host.sendMessage(threadId, { content: '/steer-explicit' })
    expect((await host.getThread(threadId)).metadata.queuedMessages).toEqual([
      expect.objectContaining({ mode: 'steer', content: '扩展转向文本' }),
    ])
    expect(await host.clearQueue(threadId)).toEqual({ steering: ['扩展转向文本'], followUp: [] })
    model.release()
    await waitIdle(threadId)
    expect((await host.getThread(threadId)).metadata.queuedMessages ?? []).toEqual([])
  })

  it('结构操作与 Shell 互斥：Shell 运行中导航返回 busy', async () => {
    const threadId = await createTurn('第一问', '第一答')
    const collector = collectEvents(threadId)
    const started = await host.runThreadBash(threadId, { command: 'sleep 5' })
    expect(started.status).toBe('started')

    const tree = await host.getThreadTree(threadId)
    const target = tree.nodes.find((node) => node.kind === 'user')
    if (!target) throw new Error('缺少用户节点')
    const result = await host.navigateThreadTree(threadId, {
      targetId: target.entryId,
      expectedRevision: tree.revision,
      stopRunning: true,
    })
    expect(result.status).toBe('busy')
    expect(result.message).toContain('Shell')
    await host.abortThreadBash(threadId)
    await waitBashEvent(collector, 'sleep 5')
    collector.unsubscribe()
  })

  it('宿主销毁会取消并等待 Shell 结束', async () => {
    const threadId = await createEmptyThread()
    const started = await host.runThreadBash(threadId, { command: 'sleep 30' })
    expect(started.status).toBe('started')
    const begin = Date.now()
    await host.dispose()
    // 有上限地取消并等待，不挂死（具体耗时随平台，约束为明显小于 sleep 30）。
    expect(Date.now() - begin).toBeLessThan(10_000)
    await expect(host.getThread(threadId)).rejects.toThrow('disposed')
  })

  it('删除会话会取消并等待 Shell 结束', async () => {
    const threadId = await createEmptyThread()
    const sessionFile = (await host.getThread(threadId)).metadata.sessionFile
    const started = await host.runThreadBash(threadId, { command: 'sleep 30' })
    expect(started.status).toBe('started')
    await host.deleteThread(threadId)
    expect(await host.listThreads()).not.toContainEqual(expect.objectContaining({ id: threadId }))
    if (sessionFile) expect(existsSync(sessionFile)).toBe(false)
  })

  it('扩展 user_bash 等待期间拒绝并发启动', async () => {
    const extensionFile = join(env.root, 'slow-user-bash.mjs')
    await writeFile(
      extensionFile,
      `export default function (pi) {
  pi.on('user_bash', async (event) => {
    if (event.command === 'slow:test') await new Promise((resolve) => setTimeout(resolve, 300))
    return undefined
  })
}
`,
    )
    await host.dispose()
    host = await createHost({
      resourceLoaderOptions: {
        ...TEST_RESOURCE_ISOLATION,
        noExtensions: true,
        additionalExtensionPaths: [extensionFile],
      },
    })
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const first = host.runThreadBash(threadId, { command: 'slow:test' })
    // 扩展事件仍在等待：第二条立即被拒绝，不能并发登记两条 Shell。
    const concurrent = await host.runThreadBash(threadId, { command: 'echo second' })
    expect(concurrent.status).toBe('busy')
    const started = await first
    expect(started.status).toBe('started')
    await waitBashEvent(collector, 'slow:test')
    collector.unsubscribe()
  })

  it('启动钩子等待时取消不再启动本地命令', async () => {
    const extensionFile = join(env.root, 'cancel-bash.mjs')
    const marker = join(env.root, 'cancelled-command')
    await writeFile(
      extensionFile,
      `export default function (pi) {
  pi.on('user_bash', async () => {
    await new Promise((resolve) => setTimeout(resolve, 250))
  })
}
`,
    )
    await host.dispose()
    host = await createHost({
      resourceLoaderOptions: {
        ...TEST_RESOURCE_ISOLATION,
        additionalExtensionPaths: [extensionFile],
      },
    })
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const command = `touch '${marker.replaceAll('\\', '/')}'`
    expect((await host.runThreadBash(threadId, { command })).status).toBe('started')
    expect((await host.getThread(threadId)).bash?.status).toBe('running')
    expect(await host.abortThreadBash(threadId)).toEqual({ status: 'requested' })
    expect((await waitBashEvent(collector, command)).run.result?.cancelled).toBe(true)
    expect(existsSync(marker)).toBe(false)
    collector.unsubscribe()
  })

  it('扩展 user_bash 自定义 operations 必须执行而不回退本地命令', async () => {
    const marker = join(env.root, 'must-not-exist')
    const extensionFile = join(env.root, 'remote-bash.mjs')
    await writeFile(
      extensionFile,
      `export default function (pi) {
  pi.on('user_bash', () => ({ operations: {
    exec: async (_command, _cwd, { onData }) => {
      onData(Buffer.from('remote-only\\n'))
      return { exitCode: 0 }
    },
  }}))
}
`,
    )
    await host.dispose()
    host = await createHost({
      resourceLoaderOptions: {
        ...TEST_RESOURCE_ISOLATION,
        additionalExtensionPaths: [extensionFile],
      },
    })
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const command = `touch '${marker.replaceAll('\\', '/')}'`
    await host.runThreadBash(threadId, { command })
    const end = await waitBashEvent(collector, command)
    expect(end.run.output).toBe('remote-only\n')
    expect(existsSync(marker)).toBe(false)
    collector.unsubscribe()
  })

  it('重复命令的完成卡不可误匹配旧历史', async () => {
    const threadId = await createEmptyThread()
    const first = collectEvents(threadId)
    await host.runThreadBash(threadId, { command: 'echo repeated' })
    await waitBashEvent(first, 'echo repeated')
    first.unsubscribe()
    await host.sendMessage(threadId, { content: '保持模型运行' })
    await model.waitForPending()
    const second = collectEvents(threadId)
    await host.runThreadBash(threadId, { command: 'echo repeated' })
    await waitBashEvent(second, 'echo repeated')
    expect((await host.getThread(threadId)).bash?.status).toBe('complete')
    model.release()
    await waitIdle(threadId)
    expect((await host.getThread(threadId)).bash).toBeUndefined()
    second.unsubscribe()
  })

  it('扩展 user_bash 返回结果时按 recordBashResult 语义入历史，不回退本地执行', async () => {
    const extensionFile = join(env.root, 'user-bash-extension.mjs')
    await writeFile(
      extensionFile,
      `export default function (pi) {
  pi.on('user_bash', (event) => {
    if (event.command !== 'handled:test') return undefined
    return {
      result: {
        output: 'handled-output\\n',
        exitCode: 7,
        cancelled: false,
        truncated: false,
      },
    }
  })
}
`,
    )
    await host.dispose()
    host = await createHost({
      resourceLoaderOptions: {
        ...TEST_RESOURCE_ISOLATION,
        noExtensions: true,
        additionalExtensionPaths: [extensionFile],
      },
    })
    const threadId = await createEmptyThread()
    const collector = collectEvents(threadId)
    const started = await host.runThreadBash(threadId, { command: 'handled:test' })
    expect(started.status).toBe('started')
    const end = await waitBashEvent(collector, 'handled:test')
    expect(end.run.output).toBe('handled-output\n')
    expect(end.run.result?.exitCode).toBe(7)

    const snapshot = await host.getThread(threadId)
    const message = snapshot.messages.find((item) => item.role === 'bashExecution')
    expect(message).toMatchObject({
      command: 'handled:test',
      output: 'handled-output\n',
      exitCode: 7,
    })
    collector.unsubscribe()
  })
})

describe('The user Shell is limited to an existing session', () => {
  it('未知会话不会创建会话或执行命令', async () => {
    await expect(host.runThreadBash('missing-thread', { command: 'echo x' })).rejects.toThrow(
      'Unknown thread',
    )
    expect(await host.listThreads()).toEqual([])
  })
})

describe('上下文压缩', () => {
  /** 三轮长消息，保证有可摘要的历史（keepRecentTokens 已调小）。 */
  async function createCompactableThread(): Promise<string> {
    const threadId = await createTurn('第一问'.repeat(30), '第一答'.repeat(30))
    await addTurn(threadId, '第二问'.repeat(30), '第二答'.repeat(30))
    await addTurn(threadId, '第三问'.repeat(30), '第三答'.repeat(30))
    return threadId
  }

  it('手动压缩成功：写入摘要、原始 JSONL 保留、运行态复位', async () => {
    const threadId = await createCompactableThread()
    const sessionFile = (await host.getThread(threadId)).metadata.sessionFile
    if (!sessionFile) throw new Error('缺少会话文件')
    const before = await readFile(sessionFile, 'utf8')
    const collector = collectEvents(threadId)

    const pending = host.compactThread(threadId, { customInstructions: '压缩测试' })
    await model.waitForPending()
    expect(model.lastBody()).toContain('<conversation>')
    const startEvent = await collector.waitForAny((event) => event.type === 'compaction_start')
    if (startEvent.type !== 'compaction_start' || !startEvent.operationId) {
      throw new Error('缺少压缩开始标识')
    }
    const runningSnapshot = await host.getThread(threadId)
    expect(runningSnapshot.compaction).toMatchObject({
      active: true,
      operationId: startEvent.operationId,
      messageIndex: runningSnapshot.messages.length,
    })
    model.release('合成压缩摘要')
    const outcome = await pending
    expect(outcome.status).toBe('compacted')
    if (outcome.status !== 'compacted') throw new Error('压缩失败')
    expect(outcome.tokensBefore).toBeGreaterThan(0)
    expect(outcome.estimatedTokensAfter).toBeGreaterThanOrEqual(0)

    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction?.active).toBe(false)
    expect(snapshot.compaction?.error).toBeUndefined()
    expect(snapshot.compaction).toMatchObject({
      status: 'compacted',
      operationId: startEvent.operationId,
    })
    expect(snapshot.compaction?.entryId).toBeDefined()
    expect(snapshot.compaction?.messageIndex).toBe(snapshot.messages.length)
    expect(snapshot.messages.some((message) => message.role === 'compactionSummary')).toBe(true)
    // 原始历史仍保留在 Pi 文件中（压缩只追加摘要条目）。
    const after = await readFile(sessionFile, 'utf8')
    expect(after.length).toBeGreaterThan(before.length)
    expect(after).toContain('第一问')
    expect(before.split('\n').length).toBeLessThan(after.split('\n').length)

    const endEvent = await collector.waitForAny(
      (event) => event.type === 'compaction_end' && event.reason === 'manual',
    )
    expect(endEvent.type === 'compaction_end' ? endEvent.errorMessage : undefined).toBeUndefined()
    expect(endEvent.type === 'compaction_end' ? endEvent.operationId : undefined).toBe(
      startEvent.operationId,
    )
    // 重新读取 live 快照仍保持同一操作与结果。
    expect((await host.getThread(threadId)).compaction?.operationId).toBe(startEvent.operationId)
    collector.unsubscribe()
  })

  it('自动压缩使用同一状态行事实，并在后续响应前定位成功摘要', async () => {
    const threadId = await createTurn('长历史'.repeat(1500), '历史回复'.repeat(100))
    await addTurn(threadId, '第二轮'.repeat(300), '第二轮回复'.repeat(100))
    const settings = JSON.parse(await readFile(settingsFile(), 'utf8'))
    settings.compaction.reserveTokens = 31_000
    await writeFile(settingsFile(), JSON.stringify(settings))
    await host.reloadResources({ threadId, trigger: 'settings' })
    const events = collectEvents(threadId)
    const sending = host.sendMessage(threadId, { content: '继续' })
    await model.waitForPending()
    expect(model.lastBody()).toContain('<conversation>')
    const running = await host.getThread(threadId)
    expect(running.compaction).toMatchObject({ active: true, reason: 'threshold' })
    model.release('自动摘要')
    // SDK 可分别摘要较早历史与保留边界前的部分轮次，两次均属于同一操作。
    await model.waitForPending()
    expect(model.lastBody()).toContain('context summarization assistant')
    model.release('边界摘要')
    await model.waitForPending()
    expect(model.lastBody()).not.toContain('context summarization assistant')
    // 降低触发阈值仅用于发起本轮自动压缩，结果后的响应不再触发下一轮。
    const toggled = await host.setAutoCompaction(threadId, false)
    expect(toggled.status).toBe('saved')
    model.release('自动压缩后的回复')
    await sending
    await waitIdle(threadId)
    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction).toMatchObject({ status: 'compacted', reason: 'threshold' })
    expect(snapshot.compaction?.messageIndex).toBeLessThan(snapshot.messages.length)
    expect(events.events.some((event) => event.type === 'compaction_end')).toBe(true)
    events.unsubscribe()
  })

  it('成功后重启仍从 Pi compaction entry 恢复状态行', async () => {
    const threadId = await createCompactableThread()
    const pending = host.compactThread(threadId)
    await model.waitForPending()
    model.release('重启摘要')
    await pending
    await addTurn(threadId, '压缩后的提问', '压缩后的回复')
    const before = await host.getThread(threadId)
    const entryId = before.compaction?.entryId
    expect(entryId).toBeDefined()
    expect(before.compaction?.messageIndex).toBeLessThan(before.messages.length)

    await restartHost()
    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction).toMatchObject({
      active: false,
      status: 'compacted',
      operationId: `compaction:entry:${entryId}`,
      entryId,
      messageIndex: before.compaction?.messageIndex,
    })
    expect(snapshot.compaction?.messageIndex).toBeLessThan(snapshot.messages.length)
  })

  it('新一轮取消仍保留已有成功摘要锚点，切回压缩前分支不显示旧结果', async () => {
    const threadId = await createCompactableThread()
    const before = await host.getThread(threadId)
    const targetId = before.messageEntryIds?.find((id) => id !== null)
    if (!targetId) throw new Error('缺少分支目标')
    const first = host.compactThread(threadId)
    await model.waitForPending()
    model.release('保留的摘要')
    await first
    await addTurn(threadId, '摘要之后提问'.repeat(30), '摘要之后回复'.repeat(30))
    await addTurn(threadId, '另一轮提问'.repeat(30), '另一轮回复'.repeat(30))
    const success = await host.getThread(threadId)
    const second = host.compactThread(threadId)
    await model.waitForPending()
    const running = await host.getThread(threadId)
    expect(running.compaction?.summary).toEqual(success.compaction?.summary)
    await host.abortThreadCompaction(threadId)
    await second
    const cancelled = await host.getThread(threadId)
    expect(cancelled.compaction?.status).toBe('cancelled')
    expect(cancelled.compaction?.summary).toEqual(success.compaction?.summary)
    const tree = await host.getThreadTree(threadId)
    const navigated = await host.navigateThreadTree(threadId, {
      targetId,
      summarize: false,
      expectedRevision: tree.revision,
    })
    expect(navigated.status).toBe('applied')
    const earlier = await host.getThread(threadId)
    expect(earlier.compaction?.status).toBeUndefined()
    expect(earlier.compaction?.summary).toBeUndefined()
  })

  it('压缩失败：保留历史并暴露错误；不写入摘要', async () => {
    const threadId = await createCompactableThread()
    const sessionFile = (await host.getThread(threadId)).metadata.sessionFile
    if (!sessionFile) throw new Error('缺少会话文件')
    const before = await readFile(sessionFile, 'utf8')
    const collector = collectEvents(threadId)

    model.failSummary()
    const outcome = await host.compactThread(threadId)
    expect(outcome.status).toBe('failed')
    if (outcome.status === 'failed') expect(outcome.message).toContain('Compaction failed')

    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction?.active).toBe(false)
    expect(snapshot.compaction?.error).toContain('Compaction failed')
    expect(snapshot.compaction).toMatchObject({ status: 'failed' })
    expect(snapshot.compaction?.entryId).toBeUndefined()
    expect(snapshot.messages.some((message) => message.role === 'compactionSummary')).toBe(false)
    expect(await readFile(sessionFile, 'utf8')).toBe(before)
    const startEvent = await collector.waitForAny((event) => event.type === 'compaction_start')
    const endEvent = await collector.waitForAny((event) => event.type === 'compaction_end')
    expect(snapshot.compaction?.operationId).toBe(
      startEvent.type === 'compaction_start' ? startEvent.operationId : undefined,
    )
    expect(endEvent.type === 'compaction_end' ? endEvent.operationId : undefined).toBe(
      snapshot.compaction?.operationId,
    )
    collector.unsubscribe()
    // 失败只存在于 live 快照，重启后不重建操作日志。
    await restartHost()
    expect((await host.getThread(threadId)).compaction?.status).not.toBe('failed')
  })

  it('取消压缩：结果为 cancelled，原始树保持不变，取消不算失败', async () => {
    const threadId = await createCompactableThread()
    const collector = collectEvents(threadId)
    const pending = host.compactThread(threadId)
    await model.waitForPending()
    expect(await host.abortThreadCompaction(threadId)).toEqual({ status: 'requested' })
    const outcome = await pending
    expect(outcome.status).toBe('cancelled')
    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction?.active).toBe(false)
    expect(snapshot.compaction?.error).toBeUndefined()
    expect(snapshot.compaction).toMatchObject({ status: 'cancelled' })
    expect(snapshot.compaction?.entryId).toBeUndefined()
    expect(snapshot.messages.some((message) => message.role === 'compactionSummary')).toBe(false)
    const startEvent = await collector.waitForAny((event) => event.type === 'compaction_start')
    const endEvent = await collector.waitForAny((event) => event.type === 'compaction_end')
    expect(snapshot.compaction?.operationId).toBe(
      startEvent.type === 'compaction_start' ? startEvent.operationId : undefined,
    )
    expect(endEvent.type === 'compaction_end' ? endEvent.operationId : undefined).toBe(
      snapshot.compaction?.operationId,
    )
    expect(await host.abortThreadCompaction(threadId)).toEqual({ status: 'idle' })
    collector.unsubscribe()
    // 取消同样不写永久日志。
    await restartHost()
    expect((await host.getThread(threadId)).compaction?.status).not.toBe('cancelled')
  })

  it('删除会话会取消进行中的压缩并结束', async () => {
    const threadId = await createCompactableThread()
    const pending = host.compactThread(threadId)
    await model.waitForPending()
    await host.deleteThread(threadId)
    await expect(pending).resolves.toMatchObject({ status: 'cancelled' })
    expect(await host.listThreads()).not.toContainEqual(expect.objectContaining({ id: threadId }))
  })

  it('压缩期间发送与 Shell 明确 busy，不静默投递', async () => {
    const threadId = await createCompactableThread()
    const pending = host.compactThread(threadId)
    await model.waitForPending()
    const snapshot = await host.getThread(threadId)
    expect(snapshot.compaction?.active).toBe(true)
    expect(snapshot.metadata.compactionActive).toBe(true)

    await expect(host.sendMessage(threadId, { content: '压缩中发送' })).rejects.toBeInstanceOf(
      ThreadStructureBusyError,
    )
    expect(await host.runThreadBash(threadId, { command: 'echo x' })).toMatchObject({
      status: 'busy',
    })
    const second = await host.compactThread(threadId)
    expect(second.status).toBe('busy')

    await host.abortThreadCompaction(threadId)
    await pending
  })

  it('自动压缩保存到用户全局设置，并在多会话重启后保持一致', async () => {
    // 空会话在首条消息前没有 JSONL，重启后不可恢复；用有消息的会话验证持久化。
    const first = await createTurn('自动压缩检查', '好的')
    const second = await createEmptyThread()
    const cachedProject = join(env.root, 'cached-project')
    await mkdir(cachedProject)
    expect((await host.getProject({ path: cachedProject })).status).toBe('ready')

    const saved = await host.setAutoCompaction(first, false)
    expect(saved).toMatchObject({ status: 'saved', enabled: false, scope: 'global' })
    const persisted = JSON.parse(await readFile(settingsFile(), 'utf8')) as {
      compaction?: { enabled?: boolean }
    }
    expect(persisted.compaction?.enabled).toBe(false)

    // 其他已打开会话经设置缓存同步后立即读到同一有效值。
    const secondSnapshot = await host.getThread(second)
    expect(secondSnapshot.metadata.autoCompactionEnabled).toBe(false)
    const workspace = await host.createWorkspace({
      name: '缓存项目设置',
      projects: [{ alias: 'cached', path: cachedProject }],
    })
    if (!workspace.ok) throw new Error('创建工作区失败')
    const fromCached = await host.createThread({ workspaceId: workspace.workspace.id })
    expect(fromCached.metadata.autoCompactionEnabled).toBe(false)

    await restartHost()
    const reopened = await host.getThread(first)
    expect(reopened.metadata.autoCompactionEnabled).toBe(false)
    const created = await host.createThread()
    expect(created.metadata.autoCompactionEnabled).toBe(false)

    const reenabled = await host.setAutoCompaction(created.metadata.id, true)
    expect(reenabled).toMatchObject({ status: 'saved', enabled: true })
  })

  it('并发设置写入按宿主串行提交，不误报已保存', async () => {
    const first = await createEmptyThread()
    const second = await createEmptyThread()
    const results = await Promise.all([
      host.setAutoCompaction(first, false),
      host.setAutoCompaction(second, true),
    ])
    expect(results.every((result) => result.status === 'saved')).toBe(true)
    expect((await host.getThread(first)).metadata.autoCompactionEnabled).toBe(true)
    expect((await host.getThread(second)).metadata.autoCompactionEnabled).toBe(true)
    expect(JSON.parse(await readFile(settingsFile(), 'utf8')).compaction.enabled).toBe(true)
  })

  it('自动压缩写盘失败时如实返回 failed 且不伪报成功', async () => {
    const threadId = await createEmptyThread()
    // 把 settings.json 换成目录：写入与校验都会失败（模拟不可写的用户设置）。
    const original = await readFile(settingsFile(), 'utf8')
    await rm(settingsFile())
    await mkdir(settingsFile())
    const result = await host.setAutoCompaction(threadId, true)
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.message).toContain('保存失败')
    // 恢复设置文件，后续清理不受影响。
    await rm(settingsFile(), { recursive: true, force: true })
    await writeFile(settingsFile(), original)
  })
})

describe('模型目录、范围与 Thinking', () => {
  const modelKey = (modelId: string) => `${TEST_PROVIDER}/${modelId}`

  it('目录透传 Thinking 能力（含 max）与输入模态', async () => {
    const models = await host.getAvailableModels()
    const a = models.find((item) => item.modelId === TEST_MODEL_A)
    const b = models.find((item) => item.modelId === TEST_MODEL_B)
    expect(a?.availableThinkingLevels).toContain('max')
    expect(a?.input).toEqual(['text', 'image'])
    expect(b?.input).toEqual(['text'])
  })

  it('Thinking max 可设置并持久化到会话记录', async () => {
    const threadId = await createTurn('级别检查', '好的')
    await host.setThinkingLevel(threadId, 'max')
    const snapshot = await host.getThread(threadId)
    expect(snapshot.metadata.config?.thinkingLevel).toBe('max')
  })

  it('全局启用范围只读用户设置，all 返回完整目录', async () => {
    const threadId = await createTurn('全局范围检查', '好的')
    await saveUserEnabledModels(threadId, [modelKey(TEST_MODEL_B)])

    expect((await host.getAvailableModels({ threadId })).map((item) => item.modelId)).toEqual([
      TEST_MODEL_B,
    ])
    expect(
      (await host.getAvailableModels({ threadId, all: true })).map((item) => item.modelId),
    ).toEqual(expect.arrayContaining([TEST_MODEL_A, TEST_MODEL_B]))
    // 旧会话仍保持当前模型，范围只影响候选。
    expect((await host.getThread(threadId)).metadata.config?.modelId).toBe(TEST_MODEL_A)

    // 项目 enabledModels 不构成第三层覆盖。
    const project = join(env.root, 'project-model-scope')
    await mkdir(join(project, '.pi'), { recursive: true })
    await writeFile(
      join(project, '.pi', 'settings.json'),
      `${JSON.stringify({ enabledModels: [modelKey(TEST_MODEL_A)] }, null, 2)}
`,
    )
    await host.decideProjectTrust({ path: project, trusted: true })
    expect(
      (await host.getAvailableModels({ workspacePath: project })).map((item) => item.modelId),
    ).toEqual([TEST_MODEL_B])
  })

  it('工作区范围完整替换全局，新建默认与主动切换按候选校验', async () => {
    const createdWorkspace = await host.createWorkspace({
      name: '范围工作区',
      projects: [{ alias: 'scope', path: env.workspace }],
      modelPatterns: [modelKey(TEST_MODEL_B)],
    })
    if (!createdWorkspace.ok) throw new Error('创建工作区失败')
    const workspace = createdWorkspace.workspace
    const workspaceArgs = { workspaceId: workspace.id }

    expect((await host.getAvailableModels(workspaceArgs)).map((item) => item.modelId)).toEqual([
      TEST_MODEL_B,
    ])
    expect(
      (await host.getAvailableModels({ ...workspaceArgs, all: true })).map((item) => item.modelId),
    ).toEqual(expect.arrayContaining([TEST_MODEL_A, TEST_MODEL_B]))

    // 新会话默认模型 A 在范围外，选择第一个候选 B。
    const created = await host.createThread(workspaceArgs)
    expect(created.metadata.config?.modelId).toBe(TEST_MODEL_B)
    expect(
      (await host.getAvailableModels({ threadId: created.metadata.id })).map(
        (item) => item.modelId,
      ),
    ).toEqual([TEST_MODEL_B])
    await expect(
      host.createThread({
        ...workspaceArgs,
        model: { provider: TEST_PROVIDER, modelId: TEST_MODEL_A },
      }),
    ).rejects.toThrow('不在当前模型范围内')
    await expect(
      host.setModel(created.metadata.id, { provider: TEST_PROVIDER, modelId: TEST_MODEL_A }),
    ).rejects.toThrow('不在当前模型范围内')

    // 工作区范围更新后，同一会话查询走新范围；主动切换按新候选校验。
    const updated = await host.updateWorkspace({
      workspaceId: workspace.id,
      expectedRevision: workspace.revision,
      modelPatterns: [modelKey(TEST_MODEL_A)],
    })
    if (!updated.ok) throw new Error('修改工作区失败')
    expect(
      (await host.getAvailableModels({ threadId: created.metadata.id })).map(
        (item) => item.modelId,
      ),
    ).toEqual([TEST_MODEL_A])
    await expect(
      host.setModel(created.metadata.id, { provider: TEST_PROVIDER, modelId: TEST_MODEL_B }),
    ).rejects.toThrow('不在当前模型范围内')
    await host.setModel(created.metadata.id, { provider: TEST_PROVIDER, modelId: TEST_MODEL_A })
    expect((await host.getThread(created.metadata.id)).metadata.config?.modelId).toBe(TEST_MODEL_A)
  })

  it('范围无匹配返回空候选，新建明确报错且不退全部', async () => {
    const created = await host.createWorkspace({
      name: '无匹配范围',
      projects: [{ alias: 'scope', path: env.workspace }],
      modelPatterns: ['nope/not-a-model'],
    })
    if (!created.ok) throw new Error('创建工作区失败')
    expect(await host.getAvailableModels({ workspaceId: created.workspace.id })).toEqual([])
    await expect(host.createThread({ workspaceId: created.workspace.id })).rejects.toThrow(
      '没有可用模型',
    )
  })

  it('保存用户范围与修改工作区范围推进目录版本并广播快照', async () => {
    const threadId = await createTurn('范围广播', '好的')
    const collector = collectEvents(threadId)
    const before = (await host.getThread(threadId)).metadata.modelCatalogRevision ?? 0
    await saveUserEnabledModels(threadId, [modelKey(TEST_MODEL_B)])
    await collector.waitFor(
      (event): event is Extract<HarnessClientEvent, { type: 'snapshot' }> =>
        event.type === 'snapshot' && (event.snapshot.metadata.modelCatalogRevision ?? 0) > before,
    )
    collector.unsubscribe()

    const createdWorkspace = await host.createWorkspace({
      name: '广播工作区',
      projects: [{ alias: 'scope', path: env.workspace }],
    })
    if (!createdWorkspace.ok) throw new Error('创建工作区失败')
    const workspace = createdWorkspace.workspace
    const created = await host.createThread({ workspaceId: workspace.id })
    const workspaceCollector = collectEvents(created.metadata.id)
    const beforeWorkspace =
      (await host.getThread(created.metadata.id)).metadata.modelCatalogRevision ?? 0
    const updated = await host.updateWorkspace({
      workspaceId: workspace.id,
      expectedRevision: workspace.revision,
      modelPatterns: [modelKey(TEST_MODEL_A)],
    })
    if (!updated.ok) throw new Error('修改工作区失败')
    await workspaceCollector.waitFor(
      (event): event is Extract<HarnessClientEvent, { type: 'snapshot' }> =>
        event.type === 'snapshot' &&
        (event.snapshot.metadata.modelCatalogRevision ?? 0) > beforeWorkspace,
    )
    workspaceCollector.unsubscribe()
  })

  it('旧会话冷恢复与发送保持原模型，不因范围变化校验或替换', async () => {
    const threadId = await createTurn('旧会话范围', '旧回复')
    await saveUserEnabledModels(threadId, [modelKey(TEST_MODEL_B)])
    await restartHost()

    const reopened = await host.getThread(threadId)
    expect(reopened.metadata.config?.modelId).toBe(TEST_MODEL_A)
    await addTurn(threadId, '继续旧会话', '继续回复')
    expect((await host.getThread(threadId)).metadata.config?.modelId).toBe(TEST_MODEL_A)
  })

  it('目录刷新不重建会话、不发起模型请求，并支持显式固定目录', async () => {
    const threadId = await createEmptyThread()
    const result = await host.refreshModels({ threadId })
    expect(result.models.some((item) => item.modelId === TEST_MODEL_A)).toBe(true)
    expect(result.failedProviders).toEqual([])
    // 未发起任何模型请求（合成 provider 的请求计数只由受控模型间接体现）。
    expect(model.lastBody()).toBeUndefined()
    const byPath = await host.refreshModels({ workspacePath: env.workspace })
    expect(byPath.models.length).toBeGreaterThan(0)
    await expect(host.refreshModels({})).rejects.toThrow('需要指定会话或绝对起始目录')
    await expect(host.refreshModels({ workspacePath: 'relative/path' })).rejects.toThrow(
      '需要指定会话或绝对起始目录',
    )
  })
})

describe('本轮运行统计', () => {
  it('完成后独立保存统计，重启冷读保持同一结果', async () => {
    const threadId = await createTurn('统计提问', '统计回答')
    const live = await host.getThread(threadId)
    const runMetrics = live.metadata.runMetrics
    expect(runMetrics).toMatchObject({ status: 'completed' })
    expect(runMetrics?.outputTokens).toBeGreaterThanOrEqual(0)
    expect(runMetrics?.durationMs).toBeGreaterThan(0)
    expect(runMetrics?.firstResponseMs).toBeGreaterThanOrEqual(0)

    await restartHost()
    const cold = await host.getThread(threadId)
    expect(cold.metadata.runMetrics).toEqual(runMetrics)
  })

  it('新的完整运行替换上一轮统计', async () => {
    const threadId = await createTurn('第一轮提问', '第一轮回答')
    const first = (await host.getThread(threadId)).metadata.runMetrics
    await addTurn(threadId, '第二轮提问', '第二轮回答')
    const second = (await host.getThread(threadId)).metadata.runMetrics
    expect(second).toMatchObject({ status: 'completed' })
    expect(second?.outputTokens).toBeGreaterThanOrEqual(0)
    expect(second?.durationMs).toBeGreaterThan(0)
    expect(second).not.toEqual(first)
  })
})
