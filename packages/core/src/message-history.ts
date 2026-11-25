/**
 * 消息历史展示信息的纯投影：运行耗时与思考强度。
 *
 * 耗时只使用 sidecar 中精确节点记录：记录叶可以不是消息（例如工具结果、
 * 标签或设置条目），但必须落在该助手回复所在的用户区间内，且不能早于该
 * 区间最后一条助手消息。思考强度按当前活动分支的 `thinking_level_change`
 * 顺序取助手消息之前最近一次设置；不从当前配置或最近一轮运行回填。
 */

import type { HarnessMessageHistory, HarnessRunMetrics } from '@huan/protocol'

/** 只需要的分支条目形状；兼容 Pi 的消息与其他非消息条目。 */
export type MessageHistoryBranchEntry = {
  id: string
  type: string
  message?: { role?: string }
  thinkingLevel?: unknown
}

export type MessageHistoryInput = {
  branch: readonly MessageHistoryBranchEntry[]
  messages: readonly { role?: string }[]
  messageEntryIds: readonly (string | null)[]
  /** 当前分支上按节点 ID 索引的 sidecar 记录。 */
  runMetrics: ReadonlyMap<string, HarnessRunMetrics>
}

/** 记录叶在区间内时，把耗时归到该区间最后一条助手消息。 */
const projectDurations = (
  branch: readonly MessageHistoryBranchEntry[],
  runMetrics: ReadonlyMap<string, HarnessRunMetrics>,
): ReadonlyMap<string, number> => {
  const durations = new Map<string, number>()
  let lastAssistantId: string | undefined
  let lastAssistantIndex = -1
  let candidateId: string | undefined
  let candidateIndex = -1

  const finalize = () => {
    if (
      lastAssistantId !== undefined &&
      candidateId !== undefined &&
      candidateIndex >= lastAssistantIndex
    ) {
      const duration = runMetrics.get(candidateId)?.durationMs
      if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
        durations.set(lastAssistantId, duration)
      }
    }
    lastAssistantId = undefined
    lastAssistantIndex = -1
    candidateId = undefined
    candidateIndex = -1
  }

  for (let index = 0; index < branch.length; index++) {
    const entry = branch[index]
    if (entry === undefined) continue
    // 新的用户消息开始新的区间；上一区间的记录不能回填到本轮。
    if (entry.type === 'message' && entry.message?.role === 'user') finalize()
    if (entry.type === 'message' && entry.message?.role === 'assistant') {
      lastAssistantId = entry.id
      lastAssistantIndex = index
    }
    if (runMetrics.has(entry.id) && lastAssistantId !== undefined) {
      candidateId = entry.id
      candidateIndex = index
    }
  }
  finalize()
  return durations
}

/** 逐个助手条目对齐当前分支的思考强度历史。 */
const projectThinkingLevels = (
  branch: readonly MessageHistoryBranchEntry[],
): ReadonlyMap<string, string> => {
  const levels = new Map<string, string>()
  let current: string | undefined
  for (const entry of branch) {
    if (entry.type === 'thinking_level_change') {
      if (typeof entry.thinkingLevel === 'string') current = entry.thinkingLevel
      continue
    }
    if (entry.type === 'message' && entry.message?.role === 'assistant' && current !== undefined) {
      levels.set(entry.id, current)
    }
  }
  return levels
}

/** 生成与快照 messages 等长的历史数组；没有可用字段的消息为 null。 */
export const projectMessageHistory = (
  input: MessageHistoryInput,
): (HarnessMessageHistory | null)[] => {
  const durations = projectDurations(input.branch, input.runMetrics)
  const thinkingLevels = projectThinkingLevels(input.branch)
  return input.messages.map((message, index) => {
    if (message.role !== 'assistant') return null
    const entryId = input.messageEntryIds[index]
    if (!entryId) return null
    const durationMs = durations.get(entryId)
    const thinkingLevel = thinkingLevels.get(entryId)
    if (durationMs === undefined && thinkingLevel === undefined) return null
    return {
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(thinkingLevel !== undefined ? { thinkingLevel } : {}),
    }
  })
}
