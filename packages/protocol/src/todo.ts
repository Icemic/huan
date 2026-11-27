/**
 * 会话 Todo 清单的协议形状与纯校验。
 *
 * 清单随会话分支保存为 Pi 自定义条目（`custom`，`customType` 为本文件的
 * `HARNESS_TODO_ENTRY_TYPE`），不进入模型上下文，也不作为消息展示。状态只有
 * 一份权威：目标分支上最近一份通过校验的条目；快照与增量事件都投影它。
 *
 * 校验口径：ID 为正安全整数且小于 `nextId`、列表最多 50 项且 ID 唯一、文本
 * trim 后非空且不超过 160 个字符。版本或格式错误一律忽略，不把非法状态用于
 * 模型或 GUI；校验失败不产生任何部分写入。
 */

/** Pi 自定义条目类型；格式或版本不符时消费方忽略该条目。 */
export const HARNESS_TODO_ENTRY_TYPE = 'huan-todo-state'

/** 上限常量；超出即拒绝，不做静默截断。 */
export const HARNESS_TODO_LIMITS = {
  /** 清单总项数上限。 */
  tasks: 50,
  /** 单次 create 的批量项数上限。 */
  batch: 20,
  /** 任务标题（subject）长度上限。 */
  subject: 160,
  /** 进行中文案（activeForm）长度上限。 */
  activeForm: 160,
} as const

/** 任务状态：待做、进行中、已完成。 */
export type HarnessTodoStatus = 'pending' | 'in_progress' | 'completed'

/** 一项任务；`activeForm` 是进行中的短文案（如「正在跑测试」）。 */
export type HarnessTodoItem = {
  id: number
  subject: string
  activeForm?: string
  status: HarnessTodoStatus
}

/** 整份清单状态；`nextId` 单调递增，删除/清空都不复用 ID。 */
export type HarnessTodoState = {
  version: 1
  nextId: number
  tasks: readonly HarnessTodoItem[]
}

const isPositiveSafeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

const isTodoText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

export const isHarnessTodoStatus = (value: unknown): value is HarnessTodoStatus =>
  value === 'pending' || value === 'in_progress' || value === 'completed'

/** 单项任务守卫：ID 正安全整数、标题有界非空、可选进行中文案有界非空。 */
export const isHarnessTodoItem = (value: unknown): value is HarnessTodoItem => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const item = value as Record<string, unknown>
  if (!isPositiveSafeInteger(item.id)) return false
  if (!isTodoText(item.subject, HARNESS_TODO_LIMITS.subject)) return false
  if (!isHarnessTodoStatus(item.status)) return false
  return (
    item.activeForm === undefined || isTodoText(item.activeForm, HARNESS_TODO_LIMITS.activeForm)
  )
}

/**
 * 整份状态守卫。
 *
 * 空清单是合法状态（清理后的结果）；任何一项不合法都使整份状态被忽略，
 * 不做逐项跳过，避免模型与 GUI 看到被悄悄裁剪的清单。
 */
export const isHarnessTodoState = (value: unknown): value is HarnessTodoState => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const state = value as Record<string, unknown>
  if (state.version !== 1) return false
  if (!isPositiveSafeInteger(state.nextId)) return false
  if (!Array.isArray(state.tasks)) return false
  if (state.tasks.length > HARNESS_TODO_LIMITS.tasks) return false
  const ids = new Set<number>()
  for (const task of state.tasks) {
    if (!isHarnessTodoItem(task)) return false
    if (task.id >= state.nextId) return false
    if (ids.has(task.id)) return false
    ids.add(task.id)
  }
  return true
}
