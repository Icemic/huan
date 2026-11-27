/**
 * 会话 Todo：纯操作、分支投影、工具写入与真实会话一致性。
 *
 * 覆盖三条权威路径：
 * - 纯操作函数：批量原子性、状态/删除/清空、ID 不复用与无变化不追加；
 * - `todoStateFromBranch`：忽略非法条目、取最近一份、压缩前条目仍可恢复；
 * - 真实 Pi 会话：同会话多工具顺序、跨会话隔离、热/冷快照同源、分叉回到旧快照。
 */

import { type ExtensionToolContext, SessionManager } from '@earendil-works/pi-coding-agent'
import {
  HARNESS_TODO_ENTRY_TYPE,
  type HarnessTodoState,
  type HarnessToolResultMessage,
} from '@huan/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { HarnessHost } from './host.js'
import { createHarnessHost } from './host.js'
import { createIsolatedPiEnv, type IsolatedPiEnv, TEST_RESOURCE_ISOLATION } from './test-support.js'
import {
  applyTodoAction,
  clearTodoTasks,
  createTodoTasks,
  createTodoToolDefinition,
  deleteTodoTask,
  emptyTodoState,
  getTodoTask,
  type HarnessTodoDetails,
  listTodoTasks,
  type TodoEntryLike,
  todoStateFromBranch,
  updateTodoTask,
} from './todo-tool.js'

const ENV_KEYS = [
  'PI_PROVIDER',
  'PI_MODEL_ID',
  'PI_CODING_AGENT_DIR',
  'PI_CODING_AGENT_SESSION_DIR',
] as const

const stateWith = (
  tasks: HarnessTodoState['tasks'],
  nextId = tasks.length + 1,
): HarnessTodoState => ({
  version: 1,
  nextId,
  tasks,
})

describe('Todo 纯操作', () => {
  it('create 单条与批量都是原子写入，超出批量/容量时不动清单', () => {
    const empty = emptyTodoState()
    const single = createTodoTasks(empty, { subject: '  写测试  ' })
    expect(single.kind).toBe('ok')
    if (single.kind !== 'ok') return
    expect(single.state).toEqual(stateWith([{ id: 1, subject: '写测试', status: 'pending' }]))
    expect(empty.tasks).toEqual([])

    const batch = createTodoTasks(empty, {
      tasks: [{ subject: 'A', activeForm: '正在 A' }, { subject: 'B' }],
    })
    expect(batch.kind === 'ok' && batch.state.tasks.map((task) => task.id)).toEqual([1, 2])
    expect(batch.kind === 'ok' && batch.state.nextId).toBe(3)

    // 第二项非法：整批失败，不产生部分写入。
    const invalid = createTodoTasks(empty, { tasks: [{ subject: 'A' }, { subject: '  ' }] })
    expect(invalid.kind).toBe('error')
    expect(empty.tasks).toEqual([])

    // subject 与 tasks 互斥，且单次批量不超过 20。
    expect(createTodoTasks(empty, { subject: 'A', tasks: [{ subject: 'B' }] }).kind).toBe('error')
    expect(createTodoTasks(empty, { subject: 'A', tasks: [] }).kind).toBe('error')
    const tooMany = Array.from({ length: 21 }, (_, index) => ({ subject: `T${index}` }))
    expect(createTodoTasks(empty, { tasks: tooMany }).kind).toBe('error')

    // 总容量上限：已有 49 项时只能再加 1 项。
    const full = stateWith(
      Array.from({ length: 49 }, (_, index) => ({
        id: index + 1,
        subject: `T${index + 1}`,
        status: 'pending' as const,
      })),
      50,
    )
    expect(createTodoTasks(full, { tasks: [{ subject: 'A' }, { subject: 'B' }] }).kind).toBe(
      'error',
    )
    expect(createTodoTasks(full, { subject: 'A' }).kind).toBe('ok')
    expect(createTodoTasks(full, { subject: 'x'.repeat(161) }).kind).toBe('error')
    expect(
      createTodoTasks(stateWith([], Number.MAX_SAFE_INTEGER), { subject: '超出 ID 上限' }).kind,
    ).toBe('error')
  })

  it('update 可更正状态与文本；无变化、非法 ID 与空字段不追加', () => {
    const state = stateWith([
      { id: 1, subject: 'A', status: 'pending' },
      { id: 2, subject: 'B', activeForm: '正在 B', status: 'in_progress' },
    ])
    const updated = updateTodoTask(state, { id: 2, status: 'completed' })
    expect(updated.kind === 'ok' && updated.changed).toBe(true)
    expect(updated.kind === 'ok' && updated.state.tasks[1]).toEqual({
      id: 2,
      subject: 'B',
      activeForm: '正在 B',
      status: 'completed',
    })

    const unchanged = updateTodoTask(state, { id: 1, status: 'pending' })
    expect(unchanged.kind === 'ok' && unchanged.changed).toBe(false)
    expect(updateTodoTask(state, { id: 9, status: 'completed' }).kind).toBe('error')
    expect(updateTodoTask(state, { id: 1 }).kind).toBe('error')
    expect(updateTodoTask(state, { id: 1, status: 'doing' }).kind).toBe('error')
    expect(updateTodoTask(state, { id: 1, subject: '   ' }).kind).toBe('error')
  })

  it('delete 与 clear 不复用 ID；清空空表不追加；get/list 不改变状态', () => {
    const state = stateWith([
      { id: 1, subject: 'A', status: 'pending' },
      { id: 2, subject: 'B', status: 'completed' },
    ])
    const deleted = deleteTodoTask(state, 1)
    expect(deleted.kind === 'ok' && deleted.state.nextId).toBe(3)
    expect(deleted.kind === 'ok' && deleted.state.tasks.map((task) => task.id)).toEqual([2])
    // 删除前快照随纯操作返回，供工具写入可选的展示数据。
    expect(deleted.kind === 'ok' && deleted.deletedTask).toEqual({
      id: 1,
      subject: 'A',
      status: 'pending',
    })
    expect(deleteTodoTask(state, 3)).toEqual({ kind: 'error', text: '没有 ID 为 3 的任务。' })

    const cleared = clearTodoTasks(state)
    expect(cleared.kind === 'ok' && cleared.state).toEqual({ version: 1, nextId: 3, tasks: [] })
    const empty = emptyTodoState()
    const clearEmpty = clearTodoTasks(empty)
    expect(clearEmpty.kind === 'ok' && clearEmpty.changed).toBe(false)

    const listed = listTodoTasks(state)
    expect(listed.kind === 'ok' && listed.changed).toBe(false)
    expect(getTodoTask(state, 2).kind).toBe('ok')
    expect(getTodoTask(state, 3).kind).toBe('error')
  })

  it('applyTodoAction 分派六种动作', () => {
    const empty = emptyTodoState()
    const created = applyTodoAction(empty, {
      action: 'create',
      tasks: [{ subject: 'A' }],
    } as never)
    if (created.kind !== 'ok') throw new Error('create 应成功')
    expect(applyTodoAction(created.state, { action: 'list' } as never).kind).toBe('ok')
    expect(applyTodoAction(created.state, { action: 'get', id: 1 } as never).kind).toBe('ok')
    expect(applyTodoAction(created.state, { action: 'delete', id: 1 } as never).kind).toBe('ok')
    expect(applyTodoAction(created.state, { action: 'clear' } as never).kind).toBe('ok')
    expect(applyTodoAction(created.state, { action: 'nope' } as never).kind).toBe('error')
  })
})

describe('Todo 分支投影', () => {
  const entry = (data: unknown): TodoEntryLike => ({
    type: 'custom',
    customType: HARNESS_TODO_ENTRY_TYPE,
    data,
  })

  it('取最近一份合法条目，非法数据与无关条目被跳过', () => {
    const first = stateWith([{ id: 1, subject: 'A', status: 'pending' }])
    expect(todoStateFromBranch([])).toEqual(emptyTodoState())
    expect(
      todoStateFromBranch([
        { type: 'message' },
        { type: 'custom', customType: 'other', data: first },
        entry({ ...first, version: 2 }),
        entry(first),
        entry({ ...first, nextId: 0 }),
      ]),
    ).toEqual(first)
    // 最新的合法状态覆盖旧值（包括空清单）。
    expect(
      todoStateFromBranch([entry(first), entry({ version: 1, nextId: 1, tasks: [] })]),
    ).toEqual({ version: 1, nextId: 1, tasks: [] })
  })

  it('压缩条目之后的旧清单仍属于同一分支（压缩前条目可恢复）', () => {
    const first = stateWith([{ id: 1, subject: 'A', status: 'completed' }])
    const entries: TodoEntryLike[] = [
      entry(first),
      { type: 'message' },
      // 压缩条目本身不携带 todo；分支仍含压缩前的自定义条目。
      { type: 'compaction' },
      { type: 'message' },
    ]
    expect(todoStateFromBranch(entries)).toEqual(first)
  })
})

describe('Todo 工具写入', () => {
  type Call = {
    params: unknown
    signal?: AbortSignal
  }

  const setup = (entries: TodoEntryLike[]) => {
    const appended: HarnessTodoState[] = []
    const definition = createTodoToolDefinition({
      appendEntry: (state) => {
        appended.push(state)
        entries.push({
          type: 'custom',
          customType: HARNESS_TODO_ENTRY_TYPE,
          data: state,
        })
      },
    })
    const run = (params: unknown, signal?: AbortSignal) => {
      const ctx = {
        sessionManager: { getBranch: () => entries },
      } as unknown as ExtensionToolContext
      const call: Call = { params, signal }
      return definition.execute('call_todo', call.params as never, call.signal, undefined, ctx)
    }
    return { appended, entries, run }
  }

  it('create 写入一次条目，后续操作读同一分支并累计', async () => {
    const { appended, run } = setup([])
    const created = await run({ action: 'create', tasks: [{ subject: 'A' }, { subject: 'B' }] })
    expect(appended).toHaveLength(1)
    expect(created.isError).toBeUndefined()
    expect(created.details?.todo.tasks).toHaveLength(2)

    await run({ action: 'update', id: 2, status: 'completed' })
    expect(appended).toHaveLength(2)
    expect(appended[1]?.tasks[1]?.status).toBe('completed')

    // 无变化更新与 list 都不追加。
    await run({ action: 'update', id: 2, status: 'completed' })
    await run({ action: 'list' })
    expect(appended).toHaveLength(2)

    const cleared = await run({ action: 'clear' })
    expect(appended).toHaveLength(3)
    expect(cleared.details?.todo.tasks).toEqual([])
    await run({ action: 'clear' })
    expect(appended).toHaveLength(3)
  })

  it('非法参数与已取消运行不写入', async () => {
    const { appended, run } = setup([])
    const invalid = await run({ action: 'update', id: 99, status: 'completed' })
    expect(invalid.isError).toBe(true)
    expect(appended).toHaveLength(0)
    expect(String((invalid.content[0] as { text: string }).text)).toContain('没有 ID')

    const controller = new AbortController()
    controller.abort()
    const aborted = await run({ action: 'create', subject: 'A' }, controller.signal)
    expect(aborted.isError).toBe(true)
    expect(appended).toHaveLength(0)
  })

  it('delete 仅成功时随 details 给出删除前任务，原文保持逐字', async () => {
    const { appended, run } = setup([])
    await run({ action: 'create', tasks: [{ subject: 'A' }, { subject: 'B' }] })
    const removed = await run({ action: 'delete', id: 2 })
    expect(removed.isError).toBeUndefined()
    expect(removed.details?.deletedTask).toEqual({
      id: 2,
      subject: 'B',
      status: 'pending',
    })
    expect(removed.details?.todo.tasks.map((task) => task.id)).toEqual([1])
    // 模型仍读到原文，展示数据只在 details。
    expect((removed.content[0] as { text: string }).text).toBe('已删除任务 #2。')
    expect(appended).toHaveLength(2)

    // 失败删除不写入，也不把请求里的编号当作已删除任务。
    const missing = await run({ action: 'delete', id: 2 })
    expect(missing.isError).toBe(true)
    expect(missing.details?.deletedTask).toBeUndefined()
    expect(appended).toHaveLength(2)
  })
})

/** 脚本化模型轮次（与 e2e 合成模型一致的最小实现）。 */
type ScriptedTurn = { tool?: { name: string; args: Record<string, unknown> }; text?: string }

function installScriptedFetch(turns: ScriptedTurn[]): { calls: () => number; restore: () => void } {
  const previous = globalThis.fetch
  let index = 0
  const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (!url.startsWith('http://127.0.0.1:9/')) {
      throw new Error(`测试禁止非预期网络请求：${url}`)
    }
    const turn = turns[index] ?? { text: '完成' }
    index += 1
    const base = {
      id: `chatcmpl-huan-todo-${index}`,
      object: 'chat.completion.chunk',
      created: 0,
      model: 'huan-test',
    }
    if (turn.tool) {
      return new Response(
        chunk({
          ...base,
          choices: [
            {
              index: 0,
              delta: {
                role: 'assistant',
                tool_calls: [
                  {
                    index: 0,
                    id: `call_huan_todo_${index}`,
                    type: 'function',
                    function: { name: turn.tool.name, arguments: JSON.stringify(turn.tool.args) },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        }) +
          chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] }) +
          'data: [DONE]\n\n',
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      )
    }
    return new Response(
      chunk({
        ...base,
        choices: [
          {
            index: 0,
            delta: { role: 'assistant', content: turn.text ?? '完成' },
            finish_reason: null,
          },
        ],
      }) +
        chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) +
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

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitFor<T>(read: () => Promise<T | undefined>, timeoutMs = 8_000): Promise<T> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const value = await read()
    if (value !== undefined) return value
    await delay(10)
  }
  throw new Error('等待条件超时')
}

let env: IsolatedPiEnv
let host: HarnessHost | undefined
let savedEnv: Map<string, string | undefined>

async function startHost(): Promise<HarnessHost> {
  return createHarnessHost({
    workspacePath: env.workspace,
    agentDir: env.agentDir,
    refreshCatalogOnStart: false,
    automaticTitles: false,
    resourceLoaderOptions: TEST_RESOURCE_ISOLATION,
  })
}

/** 等待运行结算（sendMessage 在开始运行时就返回）。 */
async function waitIdle(threadId: string): Promise<void> {
  await waitFor(async () => {
    const snapshot = await host?.getThread(threadId)
    return snapshot && snapshot.metadata.status !== 'running' ? true : undefined
  })
}

async function sendAndWait(threadId: string, text: string): Promise<void> {
  await host?.sendMessage(threadId, { content: text })
  await waitIdle(threadId)
}

beforeEach(async () => {
  savedEnv = new Map()
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key])
    delete process.env[key]
  }
  env = await createIsolatedPiEnv('huan-todo-')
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

describe('Todo 真实会话', () => {
  it('同会话多工具顺序、分叉回到旧快照、冷读与跨会话隔离', async () => {
    const scripted = installScriptedFetch([
      {
        tool: {
          name: 'todo',
          args: {
            action: 'create',
            tasks: [{ subject: '读协议层' }, { subject: '接入工具', activeForm: '正在接入工具' }],
          },
        },
      },
      { tool: { name: 'todo', args: { action: 'update', id: 2, status: 'in_progress' } } },
      { text: '第一轮完成' },
      { tool: { name: 'todo', args: { action: 'update', id: 1, status: 'completed' } } },
      { text: '第二轮完成' },
      { tool: { name: 'todo', args: { action: 'create', subject: '另一个会话的任务' } } },
      { text: '其他会话完成' },
    ])
    try {
      host = await startHost()
      const threadId = (await host.createThread()).metadata.id
      await sendAndWait(threadId, '开始')
      const afterFirst = await host.getThread(threadId)
      expect(afterFirst.todo).toEqual({
        version: 1,
        nextId: 3,
        tasks: [
          { id: 1, subject: '读协议层', status: 'pending' },
          { id: 2, subject: '接入工具', activeForm: '正在接入工具', status: 'in_progress' },
        ],
      })

      await sendAndWait(threadId, '继续')
      const afterSecond = await host.getThread(threadId)
      expect(afterSecond.todo?.tasks.map((task) => task.status)).toEqual([
        'completed',
        'in_progress',
      ])

      // 分叉点：第二轮用户消息之前，此时 todo 仍是第一轮的快照。
      const tree = await host.getThreadTree(threadId)
      const forkPoint = tree.nodes.filter((node) => node.kind === 'user')[1]
      if (!forkPoint) throw new Error('缺少第二轮用户消息')

      // 跨会话隔离：第二个会话只有自己的清单。
      const otherId = (await host.createThread()).metadata.id
      await sendAndWait(otherId, '另一个会话')
      const other = await host.getThread(otherId)
      expect(other.todo?.tasks).toEqual([{ id: 1, subject: '另一个会话的任务', status: 'pending' }])
      expect((await host.getThread(threadId)).todo?.tasks).toHaveLength(2)

      // 分叉回到旧快照：只保留第一轮写入的清单状态。
      const fork = await host.forkThread(threadId, {
        entryId: forkPoint.entryId,
        position: 'before',
        expectedRevision: tree.revision,
      })
      expect(fork.status).toBe('created')
      expect(fork.snapshot?.todo).toEqual(afterFirst.todo)
      expect((await host.getThread(threadId)).todo).toEqual(afterSecond.todo)

      const navigation = await host.navigateThreadTree(threadId, {
        targetId: forkPoint.entryId,
        expectedRevision: tree.revision,
      })
      expect(navigation.status).toBe('applied')
      expect(navigation.snapshot?.todo).toEqual(afterFirst.todo)

      // 冷读：关闭宿主后从会话文件恢复当前落点的清单。
      await host.dispose()
      host = await startHost()
      const cold = await host.getThread(threadId)
      expect(cold.todo).toEqual(afterFirst.todo)
    } finally {
      scripted.restore()
    }
  }, 60_000)

  it('压缩后仍从分支恢复压缩前的清单', async () => {
    const scripted = installScriptedFetch([
      {
        tool: {
          name: 'todo',
          args: { action: 'create', subject: '压缩前的任务' },
        },
      },
      { text: '完成' },
    ])
    try {
      host = await startHost()
      const threadId = (await host.createThread()).metadata.id
      await sendAndWait(threadId, '开始')
      const before = await host.getThread(threadId)
      const file = before.metadata.sessionFile
      if (!file) throw new Error('缺少会话文件')
      await host.dispose()
      host = undefined

      // 在真实会话文件上追加压缩条目（保留首条消息），模拟压缩后的分支。
      const manager = SessionManager.open(file)
      const firstUser = manager.getEntries().find((entry) => entry.type === 'message')
      if (!firstUser) throw new Error('缺少首条消息')
      manager.appendCompaction('压缩摘要', firstUser.id, 100)
      const reopened = SessionManager.open(file)
      expect(todoStateFromBranch(reopened.getBranch())).toEqual(before.todo)

      // 冷读同一文件仍给出清单（投影口径一致）。
      host = await startHost()
      const cold = await host.getThread(threadId)
      expect(cold.todo).toEqual(before.todo)
    } finally {
      scripted.restore()
    }
  }, 30_000)

  it('真实调用按当次快照记录标题：重命名、查看与删除', async () => {
    const scripted = installScriptedFetch([
      {
        tool: {
          name: 'todo',
          args: { action: 'create', tasks: [{ subject: '读协议层' }, { subject: '接入工具' }] },
        },
      },
      {
        tool: { name: 'todo', args: { action: 'update', id: 1, subject: '读协议层（改名）' } },
      },
      { tool: { name: 'todo', args: { action: 'get', id: 1 } } },
      { tool: { name: 'todo', args: { action: 'delete', id: 2 } } },
      // 失败改名：不写入，也不产生可展示的新标题。
      { tool: { name: 'todo', args: { action: 'update', id: 2, subject: '不存在的改名' } } },
      { text: '完成' },
    ])
    try {
      host = await startHost()
      const threadId = (await host.createThread()).metadata.id
      await sendAndWait(threadId, '开始')

      const snapshot = await host.getThread(threadId)
      const results = snapshot.messages.flatMap((message) =>
        message.role === 'toolResult' ? [message as HarnessToolResultMessage] : [],
      )
      expect(results).toHaveLength(5)
      const detailsOf = (index: number): HarnessTodoDetails | undefined =>
        results[index]?.details as HarnessTodoDetails | undefined
      const textOf = (index: number): string => {
        const content = results[index]?.content[0]
        return content?.type === 'text' ? content.text : ''
      }

      // 重命名与查看：标题取自当次结果快照，原文逐字保留。
      expect(detailsOf(1)?.todo.tasks[0]).toEqual({
        id: 1,
        subject: '读协议层（改名）',
        status: 'pending',
      })
      expect(textOf(1)).toBe('已更新任务。\n- #1 [待做] 读协议层（改名）')
      expect(textOf(2)).toBe('任务 0/2\n- #1 [待做] 读协议层（改名）')
      expect(detailsOf(2)?.todo.tasks.map((task) => task.subject)).toEqual([
        '读协议层（改名）',
        '接入工具',
      ])

      // 删除：details 带删除前的真实任务，content 不变，删除后的清单不含它。
      expect(detailsOf(3)?.deletedTask).toEqual({
        id: 2,
        subject: '接入工具',
        status: 'pending',
      })
      expect(detailsOf(3)?.todo.tasks.map((task) => task.id)).toEqual([1])
      expect(textOf(3)).toBe('已删除任务 #2。')

      // 失败改名：不写入，details 不带删除任务，也不把请求标题当成结果。
      expect(results[4]?.isError).toBe(true)
      expect(detailsOf(4)?.deletedTask).toBeUndefined()
      expect(detailsOf(4)?.todo.tasks.map((task) => task.id)).toEqual([1])

      // 冷读：结果详情随会话记录保留，刷新后仍可按当次标题展示。
      await host.dispose()
      host = await startHost()
      const cold = await host.getThread(threadId)
      const coldResults = cold.messages.flatMap((message) =>
        message.role === 'toolResult' ? [message as HarnessToolResultMessage] : [],
      )
      expect((coldResults[3]?.details as HarnessTodoDetails | undefined)?.deletedTask).toEqual({
        id: 2,
        subject: '接入工具',
        status: 'pending',
      })
    } finally {
      scripted.restore()
    }
  }, 30_000)
})
