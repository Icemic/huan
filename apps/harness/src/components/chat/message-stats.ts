/**
 * 助手操作行右侧的单条消息统计文本。
 *
 * 只拼接已存在的字段；模型与思考强度来自历史投影，不读取当前设置。
 */

import type { HarnessAssistantMessageStats } from '@huan/react'
import { formatContextTokenCount } from '@/lib/context-usage'
import { formatRunMetricsDuration } from '@/lib/run-metrics'

export const messageStatsText = (
  stats: HarnessAssistantMessageStats | undefined,
): string | undefined => {
  if (!stats) return undefined
  const parts: string[] = []
  if (stats.durationMs !== undefined && Number.isFinite(stats.durationMs)) {
    parts.push(formatRunMetricsDuration(stats.durationMs))
  }
  if (stats.inputTokens !== undefined || stats.outputTokens !== undefined) {
    const tokens = [
      stats.inputTokens !== undefined ? `↑${formatContextTokenCount(stats.inputTokens)}` : '',
      stats.outputTokens !== undefined ? `↓${formatContextTokenCount(stats.outputTokens)}` : '',
    ]
      .filter(Boolean)
      .join(' ')
    if (tokens) parts.push(`${tokens} tokens`)
  }
  if (stats.model) parts.push(stats.model)
  if (stats.thinkingLevel) parts.push(`思考 ${stats.thinkingLevel}`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}
