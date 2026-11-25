import type { HarnessMessageView } from '@huan/react'
import { describe, expect, it } from 'vitest'
import {
  markdownOfAssistantReply,
  markdownOfAssistantTurn,
  textOfUserMessage,
} from './message-format'

const view = (overrides: Partial<HarnessMessageView>): HarnessMessageView => ({
  id: 'm1',
  role: 'assistant',
  createdAt: 1,
  status: { type: 'complete', reason: 'stop' },
  parts: [],
  ...overrides,
})

describe('消息复制序列化', () => {
  it('用户只复制正文，不拼接图片', () => {
    const text = textOfUserMessage(
      view({
        role: 'user',
        parts: [
          { type: 'text', text: '第一段' },
          { type: 'image', data: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
          { type: 'text', text: '第二段' },
        ],
      }),
    )
    expect(text).toBe('第一段\n\n第二段')
    expect(text).not.toContain('base64')
  })

  it('助手整轮复制包含正文、思考与工具结果，不包含用户内容', () => {
    const text = markdownOfAssistantReply(
      view({
        parts: [
          { type: 'text', text: '中间正文' },
          { type: 'thinking', text: '推理', redacted: true },
          {
            type: 'tool',
            toolCallId: 'tc1',
            toolName: 'read',
            arguments: { path: 'a.txt' },
            status: 'complete',
            output: '工具输出',
          },
          { type: 'data', name: 'pi-custom-message', data: { marker: 'data' } },
        ],
      }),
    )
    expect(text).toContain('中间正文')
    expect(text).toContain('> **思考**')
    expect(text).toContain('工具输出')
    expect(text).toContain('pi-custom-message')
    expect(text).not.toContain('用户问题')
  })

  it('redacted 思考不使用原始签名，只保留展示占位', () => {
    const text = markdownOfAssistantReply(
      view({
        parts: [
          {
            type: 'thinking',
            text: '[reasoning redacted]',
            redacted: true,
            thinkingSignature: 'SECRET-SIGNATURE',
          } as HarnessMessageView['parts'][number],
        ],
      }),
    )
    expect(text).toContain('[reasoning redacted]')
    expect(text).not.toContain('SECRET-SIGNATURE')
  })

  it('跨展示行复制到当前位置，跳过上一条用户消息和前后轮内容', () => {
    const row = (text: string, role: HarnessMessageView['role'] = 'assistant') =>
      view({ role, parts: [{ type: 'text', text }] })
    const current = row('当前回答')
    const views = [row('前轮'), row('用户问题', 'user'), row('中间输出'), current, row('后续')]
    expect(markdownOfAssistantTurn(views, current)).toBe('中间输出\n\n当前回答')
  })

  it('未完成状态在末尾保留原因', () => {
    const text = markdownOfAssistantReply(
      view({
        status: { type: 'incomplete', reason: 'length' },
        parts: [{ type: 'text', text: '未完成正文' }],
      }),
    )
    expect(text).toBe('未完成正文\n\n> 输出达到长度上限')
  })
})
