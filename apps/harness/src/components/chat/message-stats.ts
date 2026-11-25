/**
 * 助手操作行右侧的单条消息统计文本。
 *
 * 只拼接已存在的字段；缓存命中率由消息用量派生，模型与思考强度来自
 * 历史投影，不读取当前设置。
 */

import type { HarnessAssistantMessageStats } from '@huan/react'
import {
  contextUsageCacheHitRate,
  formatContextPercent,
  formatContextTokenCount,
} from '@/lib/context-usage'
import { formatRunMetricsDuration, formatRunMetricsSpeed, runMetricsSpeed } from '@/lib/run-metrics'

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
  // 与输入区浮窗同口径：先合计各次响应的缓存读写，再求命中比例。
  const cacheHitRate = contextUsageCacheHitRate({
    input: stats.inputTokens ?? 0,
    cacheRead: stats.cacheReadTokens ?? 0,
    cacheWrite: stats.cacheWriteTokens ?? 0,
  })
  if (cacheHitRate !== undefined) {
    parts.push(`${formatContextPercent(cacheHitRate * 100)}`)
  }
  const speed = runMetricsSpeed(stats)
  if (speed !== undefined) parts.push(formatRunMetricsSpeed(speed))
  if (stats.model) parts.push(stats.model)
  if (stats.thinkingLevel) parts.push(`${stats.thinkingLevel}`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}
