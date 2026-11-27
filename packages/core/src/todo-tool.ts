/**
 * 内置会话 Todo 工具（`todo`）。
 *
 * 清单只有一份权威：当前分支上最近一份通过校验的自定义条目。工具在同一个
 * 同步调用段内完成「读分支 → 计算 → `pi.appendEntry` 写入」，没有跨操作等待，
 * 也不持有按 cwd 共享的缓存，因此并发会话、导航/分叉、压缩与重开都只看目标
 * 分支。写入触发现有 `entry_appended` 事件，浏览器增量与快照同源。
 *
 * 边界：只管理本会话的任务清单，不进入模型上下文、不创建用户消息、不调度
 * 子任务，也没有负责人、依赖或工作区级任务。
 */
import type {
  AgentToolResult,
  ExtensionAPI,
  ExtensionToolContext,
  InlineExtension,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import {
  HARNESS_TODO_ENTRY_TYPE,
  HARNESS_TODO_LIMITS,
  type HarnessTodoItem,
  type HarnessTodoState,
  type HarnessTodoStatus,
  isHarnessTodoState,
  isHarnessTodoStatus,
} from '@huan/protocol'
import { type Static, Type } from 'typebox'

/** 会话条目中投影所需的最小结构（自定义条目携带 customType/data）。 */
export type TodoEntryLike = {
  type: string
  customType?: unknown
  data?: unknown
}

/** 写入入口：由扩展工厂注入 `pi.appendEntry`，测试可替换为收集器。 */
export type TodoToolHost = {
  appendEntry: (state: HarnessTodoState) => void
}

/** 工具动作。 */
export type HarnessTodoAction = 'create' | 'update' | 'list' | 'get' | 'delete' | 'clear'

/** 工具结果里保存的可读记录；不是第二权威，GUI 只读快照与增量。 */
export type HarnessTodoDetails = {
  action: HarnessTodoAction
  todo: HarnessTodoState
  /** 删除成功时被删除的任务（删除前快照）；旧记录没有该字段。 */
  deletedTask?: HarnessTodoItem
}

/** 空清单：没有可用条目时的默认投影。 */
export const emptyTodoState = (): HarnessTodoState => ({ version: 1, nextId: 1, tasks: [] })

/**
 * 从分支（从根到叶）投影最近一份有效清单。
 *
 * 扫描从叶向根，遇到第一份合法条目即返回；非法数据（版本/格式/上限不符）
 * 被跳过而不是让整条分支失效。空结果表示没有清单。
 */
export const todoStateFromBranch = (entries: readonly TodoEntryLike[]): HarnessTodoState => {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    if (entry?.type !== 'custom') continue
    if (entry.customType !== HARNESS_TODO_ENTRY_TYPE) continue
    if (isHarnessTodoState(entry.data)) return entry.data
  }
  return emptyTodoState()
}

const STATUS_LABELS: Record<HarnessTodoStatus, string> = {
  pending: '待做',
  in_progress: '进行中',
  completed: '已完成',
}

/** 单次操作结论；`changed` 为 false 表示状态未变，不追加条目。 */
export type TodoActionResult =
  | {
      kind: 'ok'
      state: HarnessTodoState
      changed: boolean
      text: string
      /** 仅 delete 成功时给出：被删除任务的删除前快照，供展示当次标题。 */
      deletedTask?: HarnessTodoItem
    }
  | { kind: 'error'; text: string }

const errorOf = (text: string): TodoActionResult => ({ kind: 'error', text })

/** 文本校验结论：失败时给出面向模型的具体原因。 */
type TextCheck = { ok: true; value: string } | { ok: false; error: string }

/** 校验文本：trim 后非空且不超过上限；返回 trim 后的值。 */
const checkText = (value: unknown, max: number, where: string, field: string): TextCheck => {
  if (typeof value !== 'string') return { ok: false, error: `${where}缺少「${field}」。` }
  const trimmed = value.trim()
  if (!trimmed) return { ok: false, error: `${where}的「${field}」不能为空。` }
  if (trimmed.length > max) {
    return { ok: false, error: `${where}的「${field}」超出 ${max} 个字符。` }
  }
  return { ok: true, value: trimmed }
}

const checkId = (state: HarnessTodoState, value: unknown): HarnessTodoItem | undefined => {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return undefined
  return state.tasks.find((task) => task.id === value)
}

const taskLine = (task: HarnessTodoItem): string => {
  const active = task.activeForm ? `（${task.activeForm}）` : ''
  return `- #${task.id} [${STATUS_LABELS[task.status]}] ${task.subject}${active}`
}

const listText = (state: HarnessTodoState): string => {
  if (state.tasks.length === 0) return '当前没有任务。'
  const completed = state.tasks.filter((task) => task.status === 'completed').length
  return [
    `当前任务（${completed}/${state.tasks.length} 已完成）：`,
    ...state.tasks.map(taskLine),
  ].join('\n')
}

const summarize = (state: HarnessTodoState): string => {
  const completed = state.tasks.filter((task) => task.status === 'completed').length
  const active = state.tasks.find((task) => task.status === 'in_progress')
  const head = `任务 ${completed}/${state.tasks.length}`
  if (!active) return head
  return `${head} · ${active.activeForm ?? active.subject}`
}

/** 批量创建：`subject` 与 `tasks` 互斥，全部通过后才原子写入。 */
export const createTodoTasks = (
  state: HarnessTodoState,
  input: { subject?: unknown; tasks?: unknown },
): TodoActionResult => {
  const hasSubject = input.subject !== undefined
  const hasTasks = input.tasks !== undefined
  if (hasSubject === hasTasks) return errorOf('create 需要且只能提供 subject 或 tasks 之一。')

  const raw: { subject: unknown; activeForm?: unknown }[] = []
  if (hasSubject) {
    raw.push({ subject: input.subject })
  } else {
    if (!Array.isArray(input.tasks) || input.tasks.length === 0) {
      return errorOf('tasks 必须是非空数组。')
    }
    if (input.tasks.length > HARNESS_TODO_LIMITS.batch) {
      return errorOf(`单次最多创建 ${HARNESS_TODO_LIMITS.batch} 项任务。`)
    }
    for (const item of input.tasks) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        return errorOf('tasks 的每一项必须是对象。')
      }
      const record = item as { subject?: unknown; activeForm?: unknown }
      raw.push({
        subject: record.subject,
        ...(record.activeForm !== undefined ? { activeForm: record.activeForm } : {}),
      })
    }
  }

  const pending: { subject: string; activeForm?: string }[] = []
  for (const [index, item] of raw.entries()) {
    const where = `第 ${index + 1} 项`
    const subject = checkText(item.subject, HARNESS_TODO_LIMITS.subject, where, 'subject')
    if (!subject.ok) return errorOf(subject.error)
    if (item.activeForm === undefined) {
      pending.push({ subject: subject.value })
      continue
    }
    const activeForm = checkText(
      item.activeForm,
      HARNESS_TODO_LIMITS.activeForm,
      where,
      'activeForm',
    )
    if (!activeForm.ok) return errorOf(activeForm.error)
    pending.push({ subject: subject.value, activeForm: activeForm.value })
  }

  if (state.tasks.length + pending.length > HARNESS_TODO_LIMITS.tasks) {
    return errorOf(`清单最多 ${HARNESS_TODO_LIMITS.tasks} 项，请先删除任务或清空清单。`)
  }
  if (!Number.isSafeInteger(state.nextId + pending.length)) {
    return errorOf('任务 ID 已达到上限。')
  }

  let nextId = state.nextId
  const added: HarnessTodoItem[] = pending.map((item) => ({
    id: nextId++,
    subject: item.subject,
    ...(item.activeForm !== undefined ? { activeForm: item.activeForm } : {}),
    status: 'pending',
  }))
  const next: HarnessTodoState = {
    version: 1,
    nextId,
    tasks: [...state.tasks, ...added],
  }
  return {
    kind: 'ok',
    state: next,
    changed: true,
    text: `已添加 ${added.length} 项任务。\n${added.map(taskLine).join('\n')}`,
  }
}

/** 按 ID 更新：至少一个字段；未变化的更新不追加条目。 */
export const updateTodoTask = (
  state: HarnessTodoState,
  input: { id?: unknown; subject?: unknown; activeForm?: unknown; status?: unknown },
): TodoActionResult => {
  if (input.id === undefined) return errorOf('update 需要 id。')
  const current = checkId(state, input.id)
  if (!current) return errorOf(`没有 ID 为 ${String(input.id)} 的任务。`)
  if (input.subject === undefined && input.activeForm === undefined && input.status === undefined) {
    return errorOf('update 至少提供 subject、activeForm 或 status 之一。')
  }

  let subject = current.subject
  if (input.subject !== undefined) {
    const checked = checkText(
      input.subject,
      HARNESS_TODO_LIMITS.subject,
      `任务 #${current.id}`,
      'subject',
    )
    if (!checked.ok) return errorOf(checked.error)
    subject = checked.value
  }
  let activeForm = current.activeForm
  if (input.activeForm !== undefined) {
    const checked = checkText(
      input.activeForm,
      HARNESS_TODO_LIMITS.activeForm,
      `任务 #${current.id}`,
      'activeForm',
    )
    if (!checked.ok) return errorOf(checked.error)
    activeForm = checked.value
  }
  let status = current.status
  if (input.status !== undefined) {
    if (!isHarnessTodoStatus(input.status))
      return errorOf('status 只能是 pending/in_progress/completed。')
    status = input.status
  }

  const changed =
    subject !== current.subject || activeForm !== current.activeForm || status !== current.status
  if (!changed) {
    return {
      kind: 'ok',
      state,
      changed: false,
      text: `任务 #${current.id} 没有变化。\n${taskLine(current)}`,
    }
  }
  const updated: HarnessTodoItem = {
    id: current.id,
    subject,
    ...(activeForm !== undefined ? { activeForm } : {}),
    status,
  }
  const next: HarnessTodoState = {
    version: 1,
    nextId: state.nextId,
    tasks: state.tasks.map((task) => (task.id === current.id ? updated : task)),
  }
  return {
    kind: 'ok',
    state: next,
    changed: true,
    text: `已更新任务。\n${taskLine(updated)}`,
  }
}

/** 查看全部任务。 */
export const listTodoTasks = (state: HarnessTodoState): TodoActionResult => ({
  kind: 'ok',
  state,
  changed: false,
  text: listText(state),
})

/** 按 ID 查看单项。 */
export const getTodoTask = (state: HarnessTodoState, id: unknown): TodoActionResult => {
  const task = checkId(state, id)
  if (!task) return errorOf(`没有 ID 为 ${String(id)} 的任务。`)
  return {
    kind: 'ok',
    state,
    changed: false,
    text: [summarize(state), taskLine(task)].join('\n'),
  }
}

/** 删除单项；ID 不复用。 */
export const deleteTodoTask = (state: HarnessTodoState, id: unknown): TodoActionResult => {
  const task = checkId(state, id)
  if (!task) return errorOf(`没有 ID 为 ${String(id)} 的任务。`)
  const next: HarnessTodoState = {
    version: 1,
    nextId: state.nextId,
    tasks: state.tasks.filter((item) => item.id !== task.id),
  }
  return {
    kind: 'ok',
    state: next,
    changed: true,
    text: `已删除任务 #${task.id}。`,
    deletedTask: task,
  }
}

/** 清空清单；空表不追加条目。 */
export const clearTodoTasks = (state: HarnessTodoState): TodoActionResult => {
  if (state.tasks.length === 0) {
    return { kind: 'ok', state, changed: false, text: '任务清单已经为空。' }
  }
  const count = state.tasks.length
  const next: HarnessTodoState = { version: 1, nextId: state.nextId, tasks: [] }
  return {
    kind: 'ok',
    state: next,
    changed: true,
    text: `已清空 ${count} 项任务。`,
  }
}

/** 工具参数静态类型。 */
export const todoParameters = Type.Object({
  action: Type.Union(
    [
      Type.Literal('create'),
      Type.Literal('update'),
      Type.Literal('list'),
      Type.Literal('get'),
      Type.Literal('delete'),
      Type.Literal('clear'),
    ],
    {
      description:
        'create: add one task or a batch; update: change by id; list: show all; get: show one; delete: remove one; clear: remove all.',
    },
  ),
  subject: Type.Optional(Type.String({ description: 'Task title for create with a single task.' })),
  tasks: Type.Optional(
    Type.Array(
      Type.Object({
        subject: Type.String({ description: 'Task title.' }),
        activeForm: Type.Optional(
          Type.String({ description: 'Short in-progress wording, e.g. "Running tests".' }),
        ),
      }),
      {
        minItems: 1,
        maxItems: HARNESS_TODO_LIMITS.batch,
        description: 'Batch of tasks for create (max 20, mutually exclusive with subject).',
      },
    ),
  ),
  id: Type.Optional(Type.Number({ description: 'Task id for update/get/delete.' })),
  activeForm: Type.Optional(Type.String({ description: 'New in-progress wording for update.' })),
  status: Type.Optional(
    Type.Union([Type.Literal('pending'), Type.Literal('in_progress'), Type.Literal('completed')], {
      description: 'New status for update.',
    }),
  ),
})

/** 工具参数类型。 */
export type TodoParams = Static<typeof todoParameters>

/** 按参数分派到纯操作函数。 */
export const applyTodoAction = (state: HarnessTodoState, params: TodoParams): TodoActionResult => {
  switch (params.action) {
    case 'create':
      return createTodoTasks(state, params)
    case 'update':
      return updateTodoTask(state, params)
    case 'list':
      return listTodoTasks(state)
    case 'get':
      return getTodoTask(state, params.id)
    case 'delete':
      return deleteTodoTask(state, params.id)
    case 'clear':
      return clearTodoTasks(state)
    default:
      return errorOf('未知的 todo 动作。')
  }
}

const resultOf = (
  text: string,
  details: HarnessTodoDetails,
  isError: boolean,
): AgentToolResult<HarnessTodoDetails> => ({
  content: [{ type: 'text', text }],
  details,
  ...(isError ? { isError: true } : {}),
})

/** 创建可注册的工具定义；扩展装配与测试共用同一入口。 */
export function createTodoToolDefinition(
  host: TodoToolHost,
): ToolDefinition<typeof todoParameters, HarnessTodoDetails> {
  return {
    name: 'todo',
    label: 'Todo',
    description: [
      'Maintain the session task list shown to the user above the composer.',
      'create adds one task (subject) or a batch (tasks, max 20); update changes subject, activeForm or status by id; list shows everything; get shows one id; delete removes one; clear removes all.',
      'Use it for work that spans several steps so the user can see progress; keep titles short and set in_progress on the task you are doing now, completed when it is done.',
      'Ids are assigned by the tool and never reused on the current branch. Use list to recover the full task list when needed.',
    ].join(' '),
    promptSnippet: 'Track multi-step work in the session todo list',
    promptGuidelines: [
      'Create the task list before starting multi-step work, and mark exactly the task you are working on as in_progress.',
      'Mark tasks completed as soon as they are done; do not delete them just to hide finished work.',
      'Use one update call per status change instead of rewriting the whole list.',
    ],
    parameters: todoParameters,

    async execute(
      _toolCallId: string,
      params: TodoParams,
      signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionToolContext,
    ): Promise<AgentToolResult<HarnessTodoDetails>> {
      // 读取分支到写入条目之间没有 await：并发写入不会插进本段。
      const current = todoStateFromBranch(ctx.sessionManager.getBranch())
      const action = params.action
      if (signal?.aborted) {
        return resultOf('运行已取消，任务清单未改动。', { action, todo: current }, true)
      }
      const result = applyTodoAction(current, params)
      if (result.kind === 'error') {
        return resultOf(result.text, { action, todo: current }, true)
      }
      if (result.changed) host.appendEntry(result.state)
      return resultOf(
        result.text,
        {
          action,
          todo: result.state,
          ...(result.deletedTask === undefined ? {} : { deletedTask: result.deletedTask }),
        },
        false,
      )
    },
  }
}

/** 创建内置扩展；`builtin: true` 使资源名为 `builtin:todo`。 */
export function createTodoToolExtension(): InlineExtension {
  return {
    name: 'todo',
    builtin: true,
    factory: (pi: ExtensionAPI) => {
      pi.registerTool(
        createTodoToolDefinition({
          appendEntry: (state) => pi.appendEntry(HARNESS_TODO_ENTRY_TYPE, state),
        }),
      )
    },
  }
}
