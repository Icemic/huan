/**
 * 内置文件/命令工具的参数与结果形状解析。
 *
 * 只做纯转换：主要字段可读即生成展示模型，未知或非法可选值留给“其他参数/
 * 其他详情”回退；主要字段形状不符时返回 undefined，由调用方继续使用通用
 * 工具展示。这里不读取磁盘，也不根据工具名猜测缺失内容。
 */

import stripAnsi from 'strip-ansi'
import { parseDiff } from './code-diff'

export interface ReadToolInput {
  path: string
  offset?: number
  limit?: number
}

export interface WriteToolInput {
  path: string
  content: string
}

export interface EditSegment {
  oldText: string
  newText: string
}

export interface EditToolInput {
  path: string
  segments: EditSegment[]
}

export interface BashToolInput {
  command: string
  timeout?: number
}

export interface EditDetails {
  /** 优先 details.patch，其次 details.diff；不可识别时缺失。 */
  diff?: string
  firstChangedLine?: number
  /** 已经专门展示的字段之外的原始详情。 */
  other?: unknown
}

export interface BashDetails {
  truncation?: string
  fullOutputPath?: string
  other?: unknown
}

export interface ReadDetails {
  truncation?: string
  other?: unknown
}

export interface LsToolInput {
  /** 缺省表示 SDK 使用会话起始目录，标题回落到 "."。 */
  path?: string
  limit?: number
}

export interface LsDetails {
  /** SDK 在返回条目达到上限时提前结束，并回传实际生效的上限值。 */
  entryLimitReached?: number
  truncation?: string
  other?: unknown
}

export interface LsListing {
  /** 输出行；全部是目录项名，目录带 SDK 的 "/" 后缀。 */
  entries: readonly string[]
  /** 输出为 SDK 的空目录哨兵，或没有任何条目。 */
  empty: boolean
  /** SDK 追加在输出末尾的提示文本（方括号已去掉）；不属于条目。 */
  notices: readonly string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const nonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0

const nonNegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0

const finiteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** timeout 只在正有限数时进入展示模型；其他值继续留在其他参数。 */
const positiveFiniteNumber = (value: unknown): value is number => finiteNumber(value) && value > 0

const hasKeys = (value: Record<string, unknown>): boolean => Object.keys(value).length > 0

const withoutKeys = (
  value: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> | undefined => {
  const rest: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value)) {
    if (!keys.includes(key)) rest[key] = item
  }
  return hasKeys(rest) ? rest : undefined
}

/**
 * 读取工具参数；主要 path 可读即专门展示，可选 offset/limit 仅在为非负整数时
 * 进入展示模型，null 或错误值继续留在“其他参数”。
 */
export const readToolInputOf = (args: Record<string, unknown>): ReadToolInput | undefined => {
  const { path, offset, limit } = args
  if (!nonEmptyString(path)) return undefined
  return {
    path,
    ...(nonNegativeInteger(offset) ? { offset } : {}),
    ...(nonNegativeInteger(limit) ? { limit } : {}),
  }
}

/** 写入工具参数；空字符串是明确内容，不是缺失。 */
export const writeToolInputOf = (args: Record<string, unknown>): WriteToolInput | undefined => {
  const { path, content } = args
  if (!nonEmptyString(path) || typeof content !== 'string') return undefined
  return { path, content }
}

const editSegmentOf = (value: unknown): EditSegment | undefined => {
  if (!isRecord(value) || typeof value.oldText !== 'string' || typeof value.newText !== 'string') {
    return undefined
  }
  return { oldText: value.oldText, newText: value.newText }
}

/**
 * 编辑工具参数：对齐 SDK 的 prepareEditArguments。
 *
 * edits 可以是数组、单个替换对象或 JSON 字符串；完整的历史 oldText/newText
 * 会追加在有效 edits 之后。数组中出现畸形段时整体回退，不展示部分替换；
 * JSON 无法解析时仅在存在完整历史段时使用历史段。这里不修改原参数。
 */
export const editToolInputOf = (args: Record<string, unknown>): EditToolInput | undefined => {
  const { path, edits, oldText, newText } = args
  if (!nonEmptyString(path)) return undefined

  let candidates: unknown[] | undefined
  if (Array.isArray(edits)) {
    candidates = edits
  } else if (typeof edits === 'string') {
    try {
      const parsed: unknown = JSON.parse(edits)
      if (Array.isArray(parsed)) candidates = parsed
      else if (editSegmentOf(parsed) !== undefined) candidates = [parsed]
    } catch {
      // 无法解析的字符串交给历史段判断。
    }
  } else if (editSegmentOf(edits) !== undefined) {
    candidates = [edits]
  }

  const legacy =
    typeof oldText === 'string' && typeof newText === 'string' ? { oldText, newText } : undefined

  if (candidates !== undefined) {
    const segments: EditSegment[] = []
    for (const candidate of candidates) {
      const segment = editSegmentOf(candidate)
      if (segment === undefined) return undefined
      segments.push(segment)
    }
    if (legacy !== undefined) segments.push(legacy)
    return segments.length > 0 ? { path, segments } : undefined
  }
  return legacy === undefined ? undefined : { path, segments: [legacy] }
}

/** 命令工具参数；空命令仍是明确输入，可读即专门展示。 */
export const bashToolInputOf = (args: Record<string, unknown>): BashToolInput | undefined => {
  const { command, timeout } = args
  if (typeof command !== 'string') return undefined
  return {
    command,
    ...(positiveFiniteNumber(timeout) ? { timeout } : {}),
  }
}

/** 收起时展示的读取范围；只描述请求，不声称实际返回行数。 */
export const readRangeSummaryOf = (input: ReadToolInput): string | undefined => {
  const { offset, limit } = input
  if (offset !== undefined && limit !== undefined) {
    if (limit === 0) return '最多 0 行'
    const start = Math.max(1, offset)
    return `${start}–${start + limit - 1} 行`
  }
  if (offset !== undefined) return `从第${Math.max(1, offset)}行`
  if (limit !== undefined) return limit === 0 ? '最多 0 行' : `前${limit}行`
  return undefined
}

/** 展开后的精确请求范围；offset 为 0 时注明原始值。 */
export const readRangeDetailOf = (input: ReadToolInput): string | undefined => {
  const parts: string[] = []
  if (input.offset !== undefined) {
    parts.push(input.offset === 0 ? '起始行 1（offset: 0）' : `起始行 ${input.offset}`)
  }
  if (input.limit !== undefined) parts.push(`最多 ${input.limit} 行`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** 写入行数：空内容为 0，末尾单个换行不多算一行。 */
export const lineCountOf = (content: string): number => {
  if (content.length === 0) return 0
  const withoutTrailingNewline = content.endsWith('\n') ? content.slice(0, -1) : content
  return withoutTrailingNewline.split('\n').length
}

/** 已完成编辑的增删行摘要；只采用结果中的可识别补丁。 */
export const editDiffSummaryOf = (details: unknown): string | undefined => {
  const diff = editDetailsOf(details).diff
  if (!diff) return undefined
  const parsed = parseDiff(diff)
  if (parsed.hunks.length === 0) return undefined
  let added = 0
  let removed = 0
  for (const line of parsed.lines) {
    if (line.kind === 'added') added += 1
    if (line.kind === 'removed') removed += 1
  }
  return `+${added} −${removed}`
}

/** 收起的命令只显示第一行；存在后续行时追加省略号。 */
export const commandSummaryOf = (command: string): string => {
  const newline = command.indexOf('\n')
  return newline === -1 ? command : `${command.slice(0, newline)}…`
}

/** 标准参数之外的未知字段；没有剩余字段时返回 undefined。 */
export const otherArgumentsOf = (
  args: Record<string, unknown>,
  tool: 'read' | 'write' | 'edit' | 'bash' | 'ls',
): unknown => {
  const known: Record<typeof tool, readonly string[]> = {
    read: [
      'path',
      ...(nonNegativeInteger(args.offset) ? ['offset'] : []),
      ...(nonNegativeInteger(args.limit) ? ['limit'] : []),
    ],
    write: ['path', 'content'],
    edit: Array.isArray(args.edits)
      ? ['path', 'edits']
      : typeof args.oldText === 'string' && typeof args.newText === 'string'
        ? ['path', 'oldText', 'newText']
        : ['path'],
    bash: ['command', ...(positiveFiniteNumber(args.timeout) ? ['timeout'] : [])],
    ls: [
      ...(nonEmptyString(args.path) ? ['path'] : []),
      ...(nonNegativeInteger(args.limit) ? ['limit'] : []),
    ],
  }
  // 只有实际进入展示模型的值才算已知；null 与非法值继续留在其他参数。
  const rest = withoutKeys(args, known[tool]) ?? {}
  if (tool === 'edit' && Array.isArray(args.edits)) {
    const extraSegments = args.edits.flatMap((edit, index) => {
      if (!isRecord(edit)) return []
      const extra = withoutKeys(edit, ['oldText', 'newText'])
      // 序号与扩展字段分开保存，避免扩展字段自带 index 时丢失原值。
      return extra ? [{ index: index + 1, fields: extra }] : []
    })
    if (extraSegments.length > 0) rest.edits = extraSegments
  }
  return hasKeys(rest) ? rest : undefined
}

const bytesText = (value: unknown): string | undefined => {
  if (!finiteNumber(value) || value < 0) return undefined
  if (value < 1024) return `${value} B`
  const kilobytes = value / 1024
  return `${kilobytes >= 10 ? Math.round(kilobytes) : kilobytes.toFixed(1)} KB`
}

/** 把 SDK 截断详情压缩成一行 12px 信息；原文仍逐字保留。 */
export const truncationTextOf = (value: unknown): string | undefined => {
  if (!isRecord(value) || value.truncated !== true) return undefined
  const parts: string[] = []
  const outputLines = finiteNumber(value.outputLines) ? value.outputLines : undefined
  const totalLines = finiteNumber(value.totalLines) ? value.totalLines : undefined
  if (value.firstLineExceedsLimit === true) {
    parts.push(`首行超过 ${bytesText(value.maxBytes) ?? '大小'} 限制`)
  } else if (value.truncatedBy === 'lines') {
    if (outputLines !== undefined && totalLines !== undefined) {
      parts.push(`已显示 ${outputLines}/${totalLines} 行`)
    }
    const outputBytes = bytesText(value.outputBytes)
    const totalBytes = bytesText(value.totalBytes)
    if (outputBytes && totalBytes) parts.push(`${outputBytes}/${totalBytes}`)
    const maxLines = finiteNumber(value.maxLines) ? value.maxLines : undefined
    if (maxLines !== undefined) parts.push(`上限 ${maxLines} 行`)
  } else if (value.truncatedBy === 'bytes') {
    if (outputLines !== undefined) parts.push(`已显示 ${outputLines} 行`)
    const outputBytes = bytesText(value.outputBytes)
    const totalBytes = bytesText(value.totalBytes)
    if (outputBytes && totalBytes) parts.push(`${outputBytes}/${totalBytes}`)
    const maxBytes = bytesText(value.maxBytes)
    if (maxBytes) parts.push(`上限 ${maxBytes}`)
  }
  if (value.lastLinePartial === true) parts.push('末行不完整')
  return parts.length > 0 ? parts.join(' · ') : '内容已截断'
}

/** 读取详情：truncation 转信息行，其余字段继续可查。 */
export const readDetailsOf = (details: unknown): ReadDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { truncation, ...rest } = details
  const truncationText = truncationTextOf(truncation)
  // 原始截断详情包含未单独展示的限制、布尔值和扩展字段，始终保留可查。
  if (truncation !== undefined) rest.truncation = truncation
  return {
    ...(truncationText === undefined ? {} : { truncation: truncationText }),
    ...(hasKeys(rest) ? { other: rest } : {}),
  }
}

/**
 * 编辑详情：成功时只展示一种差异，firstChangedLine 进块头。
 *
 * 失败时调用方传入 `showDiff: false`：完整错误与请求片段已足以表达原因，
 * 旧 partialResult 的差异不作为实际结果展示，原始详情继续保留可查。
 */
export const editDetailsOf = (
  details: unknown,
  options: { showDiff?: boolean } = {},
): EditDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { patch, diff, firstChangedLine, ...rest } = details
  if (options.showDiff === false) {
    return hasKeys(details) ? { other: details } : {}
  }
  const patchText = typeof patch === 'string' && patch.trim().length > 0 ? patch : undefined
  const diffText = typeof diff === 'string' && diff.trim().length > 0 ? diff : undefined
  const display = patchText ?? diffText
  const firstLine =
    finiteNumber(firstChangedLine) && firstChangedLine > 0 ? firstChangedLine : undefined
  const other: Record<string, unknown> = { ...rest }
  // 未被采用的差异格式仍必须可取得，已采用的字段不重复出现。
  if (patch !== undefined && patchText === undefined) other.patch = patch
  if (diff !== undefined && diffText === undefined) other.diff = diff
  if (patchText !== undefined && diff !== undefined) other.diff = diff
  if (firstChangedLine !== undefined && (firstLine === undefined || display === undefined)) {
    other.firstChangedLine = firstChangedLine
  }
  return {
    ...(display === undefined ? {} : { diff: display }),
    ...(firstLine === undefined || display === undefined ? {} : { firstChangedLine: firstLine }),
    ...(hasKeys(other) ? { other } : {}),
  }
}

/** 命令详情：截断信息与完整输出路径专门展示，其余字段继续可查。 */
export const bashDetailsOf = (details: unknown): BashDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { truncation, fullOutputPath, ...rest } = details
  const path = nonEmptyString(fullOutputPath) ? fullOutputPath : undefined
  const other: Record<string, unknown> = { ...rest }
  if (truncation !== undefined) other.truncation = truncation
  if (fullOutputPath !== undefined && path === undefined) other.fullOutputPath = fullOutputPath
  const truncationText = truncationTextOf(truncation)
  return {
    ...(truncationText === undefined ? {} : { truncation: truncationText }),
    ...(path === undefined ? {} : { fullOutputPath: path }),
    ...(hasKeys(other) ? { other } : {}),
  }
}

/**
 * 目录列表参数：对齐 SDK 的 ls schema。
 *
 * path 可省略（用会话起始目录）；显式 path 必须是可读字符串，否则整体回退到
 * 通用展示。limit 仅在非负整数时进入展示模型，其他值留在“其他参数”。
 */
export const lsToolInputOf = (args: Record<string, unknown>): LsToolInput | undefined => {
  const { path, limit } = args
  if (path !== undefined && !nonEmptyString(path)) return undefined
  return {
    ...(path === undefined ? {} : { path }),
    ...(nonNegativeInteger(limit) ? { limit } : {}),
  }
}

/** 标题对象：省略 path 时 SDK 列出会话起始目录，展示为 "."。 */
export const lsTargetOf = (input: LsToolInput): string => input.path ?? '.'

/** 标题元数据：只在显式传入 limit 时标注条目上限。 */
export const lsLimitSummaryOf = (input: LsToolInput): string | undefined =>
  input.limit === undefined ? undefined : `最多 ${input.limit} 项`

/** SDK 空目录输出哨兵；只用于识别，不翻译原始输出。 */
const LS_EMPTY_OUTPUT = '(empty directory)'

/**
 * 输出末尾的 SDK 提示行：形如 `[500 entries limit reached. Use limit=1000 for more]`。
 *
 * 同时要求内容含 `limit reached`，避免把名为 `[x]` 的最后一条目录项当成提示。
 * 词条不匹配时该行仍按条目展示，不丢信息。
 */
const LS_NOTICE_PATTERN = /^\[(.*limit reached.*)\]$/i

/**
 * 目录列表输出：每行一个条目，末尾可能追加一段提示。
 *
 * 提示行与空目录哨兵都不是条目。原始输出仍由调用方单独保留并复制，
 * 这里只做展示拆分，不推断缺失条目或目录总数。
 */
export const lsListingOf = (output: string | undefined): LsListing => {
  if (output === undefined || output.length === 0) return { entries: [], empty: true, notices: [] }
  const lines = stripAnsi(output).split('\n')
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const notices: string[] = []
  const last = lines[lines.length - 1]
  const notice = last === undefined ? null : LS_NOTICE_PATTERN.exec(last)
  if (notice !== null) {
    const inner = notice[1]
    if (inner !== undefined) notices.push(inner)
    lines.pop()
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  }
  const sentinel = lines.length === 1 && lines[0] === LS_EMPTY_OUTPUT
  const entries = sentinel ? [] : lines
  return { entries, empty: entries.length === 0, notices }
}

/**
 * 上限/截断提示：优先使用详情里的结构化字段，仅在详情缺失时回落到输出提示。
 *
 * 两者通常描述同一件事，同时展示会重复；原始提示文本仍保存在输出与详情中。
 */
export const lsLimitTextOf = (
  details: LsDetails,
  notices: readonly string[],
): string | undefined => {
  const parts: string[] = []
  if (details.entryLimitReached !== undefined) {
    parts.push(`已达 ${details.entryLimitReached} 项上限，调大 limit 可查看更多`)
  }
  if (details.truncation !== undefined) parts.push(details.truncation)
  if (parts.length === 0) parts.push(...notices)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** 目录详情：条目上限与字节截断转信息行，原始详情继续可查。 */
export const lsDetailsOf = (details: unknown): LsDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { entryLimitReached, truncation, ...rest } = details
  const entryLimit = nonNegativeInteger(entryLimitReached) ? entryLimitReached : undefined
  const truncationText = truncationTextOf(truncation)
  const other: Record<string, unknown> = { ...rest }
  // 原始截断详情与非法上限值不属于专门展示字段，始终保留可查。
  if (truncation !== undefined) other.truncation = truncation
  if (entryLimitReached !== undefined && entryLimit === undefined) {
    other.entryLimitReached = entryLimitReached
  }
  return {
    ...(entryLimit === undefined ? {} : { entryLimitReached: entryLimit }),
    ...(truncationText === undefined ? {} : { truncation: truncationText }),
    ...(hasKeys(other) ? { other } : {}),
  }
}

/** 复制终端可读文本，ANSI解析使用维护中的标准实现。 */
export const shellPlainText = stripAnsi

/** 用户 Shell 标题里的退出结果；取消优先于未知退出码。 */
export const shellExitLabelOf = (exitCode: number | undefined, cancelled: boolean): string => {
  if (cancelled) return '已取消'
  return exitCode === undefined ? '退出码未知' : `退出码 ${exitCode}`
}

/** 只有已知成功退出码才在窄屏隐藏标题状态，展开输出标题补回。 */
export const isShellSuccessExit = (exitCode: number | undefined, cancelled: boolean): boolean =>
  !cancelled && exitCode === 0

/** 非零退出码默认展开，取消保持收起。 */
export const isShellFailureExit = (exitCode: number | undefined, cancelled: boolean): boolean =>
  !cancelled && exitCode !== undefined && exitCode !== 0
