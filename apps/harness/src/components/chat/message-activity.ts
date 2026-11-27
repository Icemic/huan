/**
 * 消息流活动分组的纯展示规则：工具分类、组摘要与 Thinking 语义标题。
 *
 * 只使用调用名与已投影的参数/详情，不读磁盘、不推断缺失内容。
 * 具名工具按类别聚合，未知工具沿用独立展示。
 */

import type { HarnessMessageViewPart, HarnessToolViewPart } from '@huan/react'
import { i18n } from '@lingui/core'
import stripAnsi from 'strip-ansi'
import {
  editDiffSummaryOf,
  editToolInputOf,
  lineCountOf,
  readRangeSummaryOf,
  readToolInputOf,
  writeToolInputOf,
} from './tool-presentation'

/** 已注册工具的分组类别。 */
export type ActivityCategory = 'read' | 'edit'

/** 键为 Pi 实际注册的工具名；未知名字不分类。 */
const ACTIVITY_CATEGORIES = new Map<string, ActivityCategory>([
  ['read', 'read'],
  ['grep', 'read'],
  ['find', 'read'],
  ['edit', 'edit'],
  ['write', 'edit'],
])

/** 工具调用名 → 聚合类别；未识别返回 undefined，调用方保持单项展示。 */
export const activityCategoryOf = (toolName: string): ActivityCategory | undefined =>
  ACTIVITY_CATEGORIES.get(toolName)

/**
 * 组 key：线程、消息与组内首个稳定 toolCallId。
 *
 * 不使用数组下标，避免流式追加或重排后把用户的手动折叠状态落到别的组。
 */
export const activityGroupKeyOf = (
  threadId: string | undefined,
  messageId: string,
  firstToolCallId: string,
): string => `${threadId ?? 'none'}:${messageId}:activity:${firstToolCallId}`

/** 展示项：单个原始部分，或一组连续的同类工具调用。 */
export type TranscriptActivityItem =
  | { kind: 'part'; index: number; part: HarnessMessageViewPart }
  | {
      kind: 'group'
      category: ActivityCategory
      key: string
      members: readonly HarnessToolViewPart[]
    }

export interface TranscriptActivitySource {
  threadId: string | undefined
  messageId: string
  /** 已归入父工具项的子调用；它们随父项展示，不算独立边界。 */
  nested: ReadonlySet<string>
}

/**
 * 按 parts 原始顺序切分展示项。
 *
 * 只有相邻、同类且非嵌套的工具调用合并；正文、Thinking、Bash、未知工具、
 * 图片与数据部分都会结束当前组。单项不成组，仍按原样展示。
 */
type PendingActivity = {
  category: ActivityCategory
  index: number
  members: HarnessToolViewPart[]
}

export const transcriptItemsOf = (
  parts: readonly HarnessMessageViewPart[],
  source: TranscriptActivitySource,
): TranscriptActivityItem[] => {
  const items: TranscriptActivityItem[] = []
  let pending: PendingActivity | undefined

  const flush = () => {
    const current = pending
    if (!current) return
    pending = undefined
    const first = current.members[0]
    if (!first) return
    if (current.members.length === 1) {
      items.push({ kind: 'part', index: current.index, part: first })
      return
    }
    items.push({
      kind: 'group',
      category: current.category,
      key: activityGroupKeyOf(source.threadId, source.messageId, first.toolCallId),
      members: current.members,
    })
  }

  for (const [index, part] of parts.entries()) {
    if (part.type === 'tool') {
      // 嵌套子调用属于父工具项，既不单独成项，也不打断相邻关系。
      if (source.nested.has(part.toolCallId)) continue
      const category = activityCategoryOf(part.toolName)
      if (category !== undefined) {
        if (pending && pending.category === category) {
          pending.members.push(part)
          continue
        }
        flush()
        pending = { category, index, members: [part] }
        continue
      }
    }
    flush()
    items.push({ kind: 'part', index, part })
  }
  flush()
  return items
}

/** 组内单个成员的目标与元数据；主要字段不可读时返回 undefined。 */
export const activityTargetOf = (
  part: HarnessToolViewPart,
): { target: string; meta?: string } | undefined => {
  switch (part.toolName) {
    case 'read': {
      const input = readToolInputOf(part.arguments)
      if (!input) return undefined
      const meta = readRangeSummaryOf(input)
      return { target: input.path, ...(meta === undefined ? {} : { meta }) }
    }
    case 'grep':
    case 'find': {
      const pattern = part.arguments.pattern
      if (typeof pattern !== 'string' || pattern.length === 0) return undefined
      const path = part.arguments.path
      // 空值与 "." 是“整个起始目录”，不必占摘要宽度。
      const scope = typeof path === 'string' && path.length > 0 && path !== '.' ? path : undefined
      return { target: pattern, ...(scope === undefined ? {} : { meta: scope }) }
    }
    case 'edit': {
      const input = editToolInputOf(part.arguments)
      if (!input) return undefined
      const count = input.segments.length
      const meta =
        (part.status === 'complete' ? editDiffSummaryOf(part.details) : undefined) ?? `${count} 处`
      return { target: input.path, meta }
    }
    case 'write': {
      const input = writeToolInputOf(part.arguments)
      if (!input) return undefined
      const count = lineCountOf(input.content)
      return {
        target: input.path,
        meta: `${count} 行`,
      }
    }
    default:
      return undefined
  }
}

/** 读取类组最多并列的目标数；其余只保留数量，避免摘要无限增长。 */
const READ_TARGET_LIMIT = 3
/** 错误摘要的最大字符数，超出以省略号收尾。 */
const ERROR_TEXT_LIMIT = 60

export interface ActivityGroupSummary {
  /** 组头动作词。 */
  label: string
  /** 组内调用总数。 */
  count: number
  /** 目标文本（含元数据）；读取类有上限，写入类保留每个不重复文件名。 */
  targets: readonly string[]
  /** 目标之后仍有未展示成员。 */
  truncated: boolean
  /** 失败成员数。 */
  failed: number
  /** 首个失败成员的短摘要；组折叠时显示在组外。 */
  errorText?: string
  /** 仍有成员在运行。 */
  running: boolean
}

const targetTextOf = (
  found: { target: string; meta?: string } | undefined,
  toolName: string,
): string => {
  if (!found) return toolName
  return found.meta === undefined ? found.target : `${found.target}（${found.meta}）`
}

const labelOf = (category: ActivityCategory, names: ReadonlySet<string>): string => {
  if (category === 'read') {
    const reads = names.has('read')
    const searches = names.has('grep') || names.has('find')
    if (reads && searches) return i18n._({ id: '读取与查找', message: '读取与查找' })
    return searches
      ? i18n._({ id: '查找', message: '查找' })
      : i18n._({ id: '读取', message: '读取' })
  }
  const edits = names.has('edit')
  const writes = names.has('write')
  if (edits && writes) return i18n._({ id: '编辑与写入', message: '编辑与写入' })
  return writes ? i18n._({ id: '写入', message: '写入' }) : i18n._({ id: '编辑', message: '编辑' })
}

/** 首个失败成员的短错误摘要：取输出首行并限制长度。 */
export const activityErrorTextOf = (part: HarnessToolViewPart): string | undefined => {
  if (part.status !== 'error') return undefined
  const firstLine = stripAnsi(part.output ?? '')
    .trim()
    .split('\n', 1)[0]
    ?.trim()
  if (!firstLine) return i18n._({ id: '工具调用失败', message: '工具调用失败' })
  const characters = Array.from(firstLine)
  return characters.length > ERROR_TEXT_LIMIT
    ? `${characters.slice(0, ERROR_TEXT_LIMIT).join('')}…`
    : firstLine
}

/** 组摘要：动作、数量、目标与错误状态；只读取成员已有字段。 */
export const activityGroupSummaryOf = (
  members: readonly HarnessToolViewPart[],
): ActivityGroupSummary => {
  const category = activityCategoryOf(members[0]?.toolName ?? '') ?? 'read'
  const names = new Set(members.map((member) => member.toolName))
  const limit = category === 'edit' ? Number.POSITIVE_INFINITY : READ_TARGET_LIMIT
  const targets: string[] = []
  const seen = new Set<string>()
  let truncated = false
  let failed = 0
  let errorText: string | undefined
  let running = false
  for (const member of members) {
    if (member.status === 'running') running = true
    if (member.status === 'error') {
      failed += 1
      errorText ??= activityErrorTextOf(member)
    }
    const found = activityTargetOf(member)
    // 写入类按文件名去重：重复编辑同一文件只保留一条，但仍计入调用数。
    const key = found?.target ?? member.toolName
    if (seen.has(key)) continue
    seen.add(key)
    if (targets.length >= limit) {
      truncated = true
      continue
    }
    targets.push(targetTextOf(found, member.toolName))
  }
  return {
    label: labelOf(category, names),
    count: members.length,
    targets,
    truncated,
    failed,
    ...(errorText === undefined ? {} : { errorText }),
    running,
  }
}

/** Thinking 标题长度上限；标题只用于折叠行，展开仍是原文。 */
const THINKING_TITLE_LIMIT = 40

/** 去掉常见 Markdown 标记，保留可读文字。 */
const plainMarkdownOf = (value: string): string =>
  value
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()

const ATX_HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/
const BOLD_HEADING = /^\s*\*\*(.+?)\s*[:：]?\s*\*\*\s*$/

/**
 * 提取最近的明确标题：最后一行 Markdown `#` 标题或整行粗体标题。
 *
 * 只认整行标题，正文中的强调不会被当成标题。
 */
const lastHeadingOf = (text: string): string | undefined => {
  let found: string | undefined
  for (const line of text.split('\n')) {
    const match = ATX_HEADING.exec(line) ?? BOLD_HEADING.exec(line)
    const title = match?.[1] ? plainMarkdownOf(match[1]) : ''
    if (title.length > 0) found = title
  }
  return found
}

/** 无明确标题时取最后一个非空段落的首行。 */
const lastParagraphOf = (text: string): string | undefined => {
  const paragraphs = text.split(/\n\s*\n/)
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const paragraph = paragraphs[index]
    if (paragraph === undefined) continue
    const firstLine = paragraph.split('\n').find((line) => line.trim().length > 0)
    const title = firstLine === undefined ? '' : plainMarkdownOf(firstLine)
    if (title.length > 0) return title
  }
  return undefined
}

/** 从 Thinking 文本推导语义标题；没有可用文字时返回 undefined。 */
export const thinkingHeadingOf = (text: string): string | undefined => {
  const source = text.trim()
  if (source.length === 0) return undefined
  const title = lastHeadingOf(source) ?? lastParagraphOf(source)
  if (title === undefined) return undefined
  const characters = Array.from(title)
  return characters.length > THINKING_TITLE_LIMIT
    ? `${characters.slice(0, THINKING_TITLE_LIMIT).join('')}…`
    : title
}

/**
 * Thinking 折叠行标题：语义标题优先，被过滤或为空时如实说明。
 *
 * 不根据上下文臆造总结；无法提取标题时退回通用用语。
 */
export const thinkingTitleOf = (
  part: { text: string; redacted?: boolean | undefined },
  running: boolean,
): string => {
  if (part.redacted) return i18n._({ id: '思考内容已隐藏', message: '思考内容已隐藏' })
  if (part.text.trim().length === 0 && !running) {
    return i18n._({ id: '思考内容不可用', message: '思考内容不可用' })
  }
  return (
    thinkingHeadingOf(part.text) ??
    (running
      ? i18n._({ id: '思考中', message: '思考中' })
      : i18n._({ id: '思考', message: '思考' }))
  )
}
