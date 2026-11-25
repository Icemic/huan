import type { HarnessRunMetrics } from '@huan/protocol'
import { describe, expect, it } from 'vitest'
import { type MessageHistoryBranchEntry, projectMessageHistory } from './message-history.js'

const user = (id: string): MessageHistoryBranchEntry => ({
  id,
  type: 'message',
  message: { role: 'user' },
})

const assistant = (id: string): MessageHistoryBranchEntry => ({
  id,
  type: 'message',
  message: { role: 'assistant' },
})

const toolResult = (id: string): MessageHistoryBranchEntry => ({
  id,
  type: 'message',
  message: { role: 'toolResult' },
})

const thinking = (id: string, level: string): MessageHistoryBranchEntry => ({
  id,
  type: 'thinking_level_change',
  thinkingLevel: level,
})

const metrics = (durationMs: number): HarnessRunMetrics => ({
  status: 'completed',
  outputTokens: 1,
  durationMs,
})

const project = (input: {
  branch: MessageHistoryBranchEntry[]
  messages: { role?: string }[]
  entryIds: (string | null)[]
  records?: Array<[string, HarnessRunMetrics]>
}) =>
  projectMessageHistory({
    branch: input.branch,
    messages: input.messages,
    messageEntryIds: input.entryIds,
    runMetrics: new Map(input.records ?? []),
  })

describe('消息历史投影', () => {
  it('耗时记录叶可以是工具结果，并归到同区间最后一条助手消息', () => {
    const history = project({
      branch: [user('u1'), assistant('a1'), toolResult('t1')],
      messages: [{ role: 'user' }, { role: 'assistant' }],
      entryIds: ['u1', 'a1'],
      records: [['t1', metrics(1200)]],
    })
    expect(history).toEqual([null, { durationMs: 1200 }])
  })

  it('记录叶是非消息条目时仍可匹配；没有助手回复的区间不回填', () => {
    const history = project({
      branch: [user('u1'), assistant('a1'), { id: 'label-1', type: 'label' }, user('u2')],
      messages: [{ role: 'user' }, { role: 'assistant' }, { role: 'user' }],
      entryIds: ['u1', 'a1', 'u2'],
      records: [['label-1', metrics(800)]],
    })
    expect(history).toEqual([null, { durationMs: 800 }, null])
  })

  it('上一用户区间的记录不会回填到下一轮助手', () => {
    const history = project({
      branch: [
        thinking('level-1', 'high'),
        user('u1'),
        assistant('a1'),
        user('u2'),
        thinking('level-2', 'low'),
        assistant('a2'),
      ],
      messages: [{ role: 'user' }, { role: 'assistant' }, { role: 'user' }, { role: 'assistant' }],
      entryIds: ['u1', 'a1', 'u2', 'a2'],
      records: [['a1', metrics(1000)]],
    })
    expect(history).toEqual([
      null,
      { durationMs: 1000, thinkingLevel: 'high' },
      null,
      { thinkingLevel: 'low' },
    ])
  })

  it('同一区间内旧运行的记录不归到后续助手消息', () => {
    const history = project({
      branch: [user('u1'), assistant('a1'), assistant('a2')],
      messages: [{ role: 'user' }, { role: 'assistant' }],
      entryIds: ['u1', 'a2'],
      records: [['a1', metrics(500)]],
    })
    expect(history).toEqual([null, null])
  })

  it('思考强度取助手条目之前最近一次历史设置，缺失省略', () => {
    const history = project({
      branch: [
        assistant('a0'),
        thinking('level-1', 'off'),
        assistant('a1'),
        thinking('level-2', 'xhigh'),
        toolResult('t1'),
        assistant('a2'),
      ],
      messages: [{ role: 'assistant' }, { role: 'assistant' }, { role: 'assistant' }],
      entryIds: ['a0', 'a1', 'a2'],
    })
    expect(history).toEqual([null, { thinkingLevel: 'off' }, { thinkingLevel: 'xhigh' }])
  })
})
