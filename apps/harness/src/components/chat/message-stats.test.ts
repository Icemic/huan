import { describe, expect, it } from 'vitest'
import { messageStatsText } from './message-stats'

describe('助手消息统计文本', () => {
  it('按耗时、输入输出、实际模型与思考强度排列', () => {
    expect(
      messageStatsText({
        durationMs: 1234,
        inputTokens: 1200,
        outputTokens: 345,
        model: 'actual-model',
        thinkingLevel: 'high',
      }),
    ).toBe('1.23 s · ↑1.2K ↓345 tokens · actual-model · 思考 high')
  })

  it('缺项省略，不生成空段', () => {
    expect(messageStatsText({ model: 'actual-model' })).toBe('actual-model')
    expect(messageStatsText({})).toBeUndefined()
    expect(messageStatsText(undefined)).toBeUndefined()
  })
})
