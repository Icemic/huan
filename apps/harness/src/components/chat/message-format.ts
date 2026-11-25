/**
 * 消息复制的纯文本与 Markdown 序列化。
 *
 * 用户复制只取可读正文；助手复制保留当前轮正文、思考、工具与数据回退。
 * 序列化只在点击时调用，不读取 store，也不改变权威消息；redacted 思考
 * 只使用展示占位，不读取原始签名。
 */

import type { HarnessMessageView, HarnessMessageViewPart } from '@huan/react'

const imageMarkdown = (part: Extract<HarnessMessageViewPart, { type: 'image' }>): string =>
  `![图片](${part.data})`

const fence = (value: string, language = 'text'): string => {
  let longest = 3
  for (const match of value.matchAll(/`+/g)) longest = Math.max(longest, match[0].length + 1)
  const marker = '`'.repeat(longest)
  return `${marker}${language}\n${value}\n${marker}`
}

const toolMarkdown = (part: Extract<HarnessMessageViewPart, { type: 'tool' }>): string => {
  const lines = [`**工具：${part.toolName}**（${part.status}）`]
  if (Object.keys(part.arguments).length > 0) {
    lines.push(fence(JSON.stringify(part.arguments, null, 2), 'json'))
  }
  if (part.output) lines.push(fence(part.output))
  if (part.outputImages?.length) lines.push(...part.outputImages.map(imageMarkdown))
  if (part.nestedCalls) {
    const calls = part.nestedCalls.calls
      .map((call) => `- ${call.name}（${call.status}）${call.error ? `：${call.error}` : ''}`)
      .join('\n')
    lines.push(`**子调用摘要**${part.nestedCalls.complete ? '' : '（不完整）'}\n${calls}`)
  }
  return lines.join('\n\n')
}

const partMarkdown = (part: HarnessMessageViewPart): string => {
  switch (part.type) {
    case 'text':
      return part.text
    case 'thinking':
      return `> **思考**\n> ${part.redacted ? '[reasoning redacted]' : part.text.replace(/\n/g, '\n> ')}`
    case 'image':
      return imageMarkdown(part)
    case 'tool':
      return toolMarkdown(part)
    case 'data':
      return `**数据：${part.name}**\n\n${fence(JSON.stringify(part.data, null, 2), 'json')}`
  }
}

/** 用户复制用正文：只取文本部分，图片与工具输出不拼进剪贴板。 */
export const textOfUserMessage = (view: HarnessMessageView): string =>
  view.parts
    .filter(
      (part): part is Extract<HarnessMessageViewPart, { type: 'text' }> => part.type === 'text',
    )
    .map((part) => part.text)
    .join('\n\n')

/**
 * 助手整轮复制用 Markdown：只包含当前展示消息的正文、思考、工具与数据。
 * 用户消息在另一个展示消息中，不会随本轮回复一起复制。
 */
export const markdownOfAssistantReply = (view: HarnessMessageView): string => {
  const body = view.parts.map(partMarkdown).filter(Boolean).join('\n\n')
  if (view.status.type !== 'incomplete') return body
  const reason =
    view.status.reason === 'cancelled'
      ? '已取消'
      : view.status.reason === 'length'
        ? '输出达到长度上限'
        : `运行失败${view.status.message ? `：${view.status.message}` : ''}`
  return `${body}\n\n> ${reason}`
}

/** 从上一条用户消息之后取到当前行，按展示顺序拼接。 */
export function markdownOfAssistantTurn(
  views: readonly HarnessMessageView[],
  current: HarnessMessageView,
): string {
  const end = views.indexOf(current)
  if (end < 0) return markdownOfAssistantReply(current)
  let start = end
  while (start > 0 && views[start - 1]?.role !== 'user') start--
  return views
    .slice(start, end + 1)
    .map(markdownOfAssistantReply)
    .filter(Boolean)
    .join('\n\n')
}
