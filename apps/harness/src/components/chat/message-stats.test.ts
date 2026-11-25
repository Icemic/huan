import { describe, expect, it } from 'vitest'
import { messageStatsText } from './message-stats'

describe('助手消息统计文本', () => {
  it('按耗时、输入输出、缓存命中、实际模型与思考强度排列', () => {
    expect(
      messageStatsText({
        durationMs: 1234,
        inputTokens: 1200,
        outputTokens: 345,
        cacheReadTokens: 300,
        cacheWriteTokens: 100,
        model: 'actual-model',
        thinkingLevel: 'high',
      }),
    ).toBe('1.23 s · ↑1.2K ↓345 tokens · 缓存命中 18.8% · actual-model · 思考 high')
  })

  it('先合计多次响应再算缓存命中，正分母零命中显示 0.0%', () => {
    expect(
      messageStatsText({
        inputTokens: 40,
        outputTokens: 7,
        cacheReadTokens: 30,
        cacheWriteTokens: 30,
      }),
    ).toBe('↑40 ↓7 tokens · 缓存命中 30.0%')
    expect(messageStatsText({ inputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 })).toBe(
      '↑10 tokens · 缓存命中 0.0%',
    )
  })

  it('缓存分母为零时省略命中段', () => {
    expect(messageStatsText({ cacheReadTokens: 0, cacheWriteTokens: 0 })).toBeUndefined()
  })

  it('缺项省略，不生成空段', () => {
    expect(messageStatsText({ model: 'actual-model' })).toBe('actual-model')
    expect(messageStatsText({})).toBeUndefined()
    expect(messageStatsText(undefined)).toBeUndefined()
  })
})
