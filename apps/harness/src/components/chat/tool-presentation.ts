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

export interface GrepToolInput {
  pattern: string
  /** 缺省表示 SDK 在会话起始目录搜索。 */
  path?: string
  glob?: string
  /** 与 SDK 默认值一致时也保留原始值，只有 true 才进入摘要。 */
  ignoreCase?: boolean
  literal?: boolean
  /** 0 表示不带上下文行，与默认一致。 */
  context?: number
  limit?: number
}

export interface FindToolInput {
  pattern: string
  /** 缺省表示 SDK 在会话起始目录搜索。 */
  path?: string
  limit?: number
}

export interface GrepDetails {
  /** SDK 达到匹配条数上限时提前结束搜索，并回传实际生效的上限值。 */
  matchLimitReached?: number
  truncation?: string
  /** SDK 把过长的匹配行截断为固定长度并追加标记。 */
  linesTruncated?: boolean
  other?: unknown
}

export interface FindDetails {
  /** SDK 在结果达到上限时提前结束搜索，并回传实际生效的上限值。 */
  resultLimitReached?: number
  truncation?: string
  other?: unknown
}

/** grep 单行：匹配行与上下文行在 SDK 里使用不同的分隔符。 */
export type GrepResultLineKind = 'match' | 'context'

export interface GrepResultLine {
  line: number
  text: string
  kind: GrepResultLineKind
}

export interface GrepFileResult {
  path: string
  /** 同一文件的（行号 → 内容）去重后按行号排列。 */
  lines: readonly GrepResultLine[]
}

export interface GrepResult {
  files: readonly GrepFileResult[]
  /** 匹配行数，不含上下文行。 */
  matchCount: number
  /** 无法识别的输出行，按原样展示。 */
  unparsed: readonly string[]
  /** SDK 追加在输出末尾的提示文本（方括号已去掉）。 */
  notices: readonly string[]
  /** SDK 的空结果哨兵，或没有任何可识别结果。 */
  empty: boolean
}

export interface FindResult {
  /** SDK 输出的相对路径；目录带尾部 "/"。 */
  paths: readonly string[]
  notices: readonly string[]
  empty: boolean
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

/** 上限类参数在 0 或负值时行为与默认不一致，只用正整数进入展示模型。 */
const positiveInteger = (value: unknown): value is number => nonNegativeInteger(value) && value > 0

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
  tool: 'read' | 'write' | 'edit' | 'bash' | 'ls' | 'grep' | 'find',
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
    grep: [
      'pattern',
      ...(nonEmptyString(args.path) ? ['path'] : []),
      ...(nonEmptyString(args.glob) ? ['glob'] : []),
      // 显式 false 与 SDK 默认一致，不在摘要里重复，但也不算未知字段。
      ...(typeof args.ignoreCase === 'boolean' ? ['ignoreCase'] : []),
      ...(typeof args.literal === 'boolean' ? ['literal'] : []),
      ...(nonNegativeInteger(args.context) ? ['context'] : []),
      ...(positiveInteger(args.limit) ? ['limit'] : []),
    ],
    find: [
      'pattern',
      ...(nonEmptyString(args.path) ? ['path'] : []),
      ...(positiveInteger(args.limit) ? ['limit'] : []),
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

/**
 * grep 参数：对齐 SDK 的 grep schema。
 *
 * pattern 是主字段，不可读则整体回退到通用展示；path 决定搜索范围，显式
 * 给出但不可读时也不猜测，直接回退。glob 与布尔、行数类选项不可读时只留在
 * “其他参数”。limit 仅在正整数时进入展示模型，因为 0 与 SDK 的取值行为不同。
 */
export const grepToolInputOf = (args: Record<string, unknown>): GrepToolInput | undefined => {
  const { pattern, path, glob, ignoreCase, literal, context, limit } = args
  if (typeof pattern !== 'string') return undefined
  if (path !== undefined && typeof path !== 'string') return undefined
  return {
    pattern,
    ...(path === undefined ? {} : { path }),
    ...(nonEmptyString(glob) ? { glob } : {}),
    ...(typeof ignoreCase === 'boolean' ? { ignoreCase } : {}),
    ...(typeof literal === 'boolean' ? { literal } : {}),
    ...(nonNegativeInteger(context) ? { context } : {}),
    ...(positiveInteger(limit) ? { limit } : {}),
  }
}

/** find 参数：对齐 SDK 的 find schema，规则与 grep 一致。 */
export const findToolInputOf = (args: Record<string, unknown>): FindToolInput | undefined => {
  const { pattern, path, limit } = args
  if (typeof pattern !== 'string') return undefined
  if (path !== undefined && typeof path !== 'string') return undefined
  return {
    pattern,
    ...(path === undefined ? {} : { path }),
    ...(positiveInteger(limit) ? { limit } : {}),
  }
}

/** 标题元数据：只标注非默认的搜索范围，"." 即会话起始目录。 */
export const searchScopeSummaryOf = (path: string | undefined): string | undefined =>
  path === undefined || path.length === 0 || path === '.' ? undefined : path

/** grep 参数摘要：只列出会改变搜索行为的显式选项。 */
export const grepOptionsSummaryOf = (input: GrepToolInput): string | undefined => {
  const parts: string[] = []
  if (input.path !== undefined && input.path.length > 0) parts.push(`路径 ${input.path}`)
  if (input.glob !== undefined) parts.push(`glob ${input.glob}`)
  if (input.ignoreCase === true) parts.push('忽略大小写')
  if (input.literal === true) parts.push('字面量')
  // context: 0 与 SDK 默认一致，不占摘要宽度。
  if (input.context !== undefined && input.context > 0) parts.push(`上下文 ${input.context} 行`)
  if (input.limit !== undefined) parts.push(`最多 ${input.limit} 条匹配`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** find 参数摘要：搜索目录与结果上限。 */
export const findOptionsSummaryOf = (input: FindToolInput): string | undefined => {
  const parts: string[] = []
  if (input.path !== undefined && input.path.length > 0) parts.push(`路径 ${input.path}`)
  if (input.limit !== undefined) parts.push(`最多 ${input.limit} 个结果`)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** SDK 空结果哨兵；只用于识别，不翻译原始输出。 */
const SDK_GREP_EMPTY = 'No matches found'
const SDK_FIND_EMPTY = 'No files found matching pattern'

/**
 * SDK 追加在输出末尾的提示块：固定是「空行 + 方括号行」。
 *
 * 同时要求前一行是空行，避免把恰好叫 `[x]` 的最后一条结果当成提示。
 */
const SEARCH_NOTICE_PATTERN = /^\[(.*)\]$/

const searchOutputLinesOf = (output: string): { lines: string[]; notices: string[] } => {
  const lines = stripAnsi(output).split('\n')
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  const notices: string[] = []
  const last = lines[lines.length - 1]
  const notice = last === undefined ? null : SEARCH_NOTICE_PATTERN.exec(last)
  if (notice !== null && lines[lines.length - 2] === '') {
    const inner = notice[1]
    if (inner !== undefined) notices.push(inner)
    lines.pop()
    lines.pop()
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  }
  return { lines, notices }
}

/**
 * 匹配行形如 `路径:行号: 文本`；路径不含 `:数字: `，非贪婪取第一处分隔符。
 * 分隔符后的空格是 SDK 固定输出的一部分，文本自带缩进仍原样保留。
 */
const GREP_MATCH_PATTERN = /^(.*?):(\d+):(?: (.*))?$/
/** 上下文行去掉已知路径前缀后形如 `行号- 文本`。 */
const GREP_CONTEXT_REST_PATTERN = /^(\d+)-(?: (.*))?$/

/** 上下文行必须与所属匹配块共用路径前缀，避免文本里的分隔符干扰解析。 */
const grepContextLineOf = (
  line: string,
  path: string,
): { line: number; text: string } | undefined => {
  const prefix = `${path}-`
  if (!line.startsWith(prefix)) return undefined
  const rest = GREP_CONTEXT_REST_PATTERN.exec(line.slice(prefix.length))
  if (rest === null) return undefined
  const lineNumber = Number(rest[1])
  if (!(lineNumber >= 1)) return undefined
  return { line: lineNumber, text: rest[2] ?? '' }
}

const emptyGrepResult = (): GrepResult => ({
  files: [],
  matchCount: 0,
  unparsed: [],
  notices: [],
  empty: true,
})

/**
 * grep 输出：逐行拆出匹配行与上下文行，并按文件、行号归并。
 *
 * SDK 在带上下文时为每个匹配单独输出一个块，上下文行可以出现在所属匹配行
 * 之前，且相邻匹配的重叠上下文会重复。已知当前文件后可直接按路径前缀拆开；
 * 新文件的开头几行先挂起，等它的匹配行出现后再按路径归属，仍不匹配才按原样
 * 交给调用方展示。同一文件同一行号只对应一行内容，因此按行号归并不丢信息；
 * 同一位置既当上下文又当匹配时保留匹配。
 */
export const grepResultOf = (output: string | undefined): GrepResult => {
  if (output === undefined || output.length === 0) return emptyGrepResult()
  const normalized = stripAnsi(output)
  if (normalized === SDK_GREP_EMPTY) return emptyGrepResult()
  const { lines, notices } = searchOutputLinesOf(normalized)
  const files = new Map<string, Map<number, GrepResultLine>>()
  const unparsed: string[] = []
  let pending: string[] = []
  let current: string | undefined
  let matchCount = 0

  const addRow = (path: string, row: GrepResultLine): void => {
    let rows = files.get(path)
    if (rows === undefined) {
      rows = new Map()
      files.set(path, rows)
    }
    // 上下文行不覆盖已存在的同一位置，匹配行总是覆盖。
    if (row.kind === 'match' || !rows.has(row.line)) rows.set(row.line, row)
  }

  for (const line of lines) {
    if (current !== undefined) {
      const context = grepContextLineOf(line, current)
      if (context !== undefined) {
        addRow(current, { line: context.line, text: context.text, kind: 'context' })
        continue
      }
    }
    const match = GREP_MATCH_PATTERN.exec(line)
    const path = match?.[1]
    const lineNumber = match === null ? Number.NaN : Number(match[2])
    if (path === undefined || path.length === 0 || !(lineNumber >= 1)) {
      // 暂时无法归属：可能是下一个文件匹配块的前置上下文行。
      pending.push(line)
      continue
    }
    if (pending.length > 0) {
      for (const raw of pending) {
        const context = grepContextLineOf(raw, path)
        if (context === undefined) unparsed.push(raw)
        else addRow(path, { line: context.line, text: context.text, kind: 'context' })
      }
      pending = []
    }
    matchCount += 1
    addRow(path, { line: lineNumber, text: match?.[3] ?? '', kind: 'match' })
    current = path
  }
  unparsed.push(...pending)
  return {
    files: [...files].map(([path, rows]) => ({
      path,
      lines: [...rows.values()].sort((a, b) => a.line - b.line),
    })),
    matchCount,
    unparsed,
    notices,
    empty: matchCount === 0 && unparsed.length === 0,
  }
}

/** find 输出：每行一个相对路径，末尾可能追加提示块。 */
export const findResultOf = (output: string | undefined): FindResult => {
  if (output === undefined || output.length === 0) {
    return { paths: [], notices: [], empty: true }
  }
  const normalized = stripAnsi(output)
  if (normalized === SDK_FIND_EMPTY) return { paths: [], notices: [], empty: true }
  const { lines, notices } = searchOutputLinesOf(normalized)
  // SDK 已跳过空行；这里只丢弃真正的空行，不改写文件名，重复结果也按原序保留。
  const paths = lines.filter((line) => line.length > 0)
  return { paths, notices, empty: paths.length === 0 }
}

/** grep 详情：上限、字节截断与行截断转信息行，原始详情继续可查。 */
export const grepDetailsOf = (details: unknown): GrepDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { matchLimitReached, truncation, linesTruncated, ...rest } = details
  const limit = positiveInteger(matchLimitReached) ? matchLimitReached : undefined
  const truncationText = truncationTextOf(truncation)
  const lineTruncated = linesTruncated === true ? true : undefined
  const other: Record<string, unknown> = { ...rest }
  // 原始字段与非法值不属于专门展示内容，始终保留可查。
  if (truncation !== undefined) other.truncation = truncation
  if (matchLimitReached !== undefined && limit === undefined) {
    other.matchLimitReached = matchLimitReached
  }
  if (linesTruncated !== undefined && lineTruncated === undefined) {
    other.linesTruncated = linesTruncated
  }
  return {
    ...(limit === undefined ? {} : { matchLimitReached: limit }),
    ...(truncationText === undefined ? {} : { truncation: truncationText }),
    ...(lineTruncated === undefined ? {} : { linesTruncated: lineTruncated }),
    ...(hasKeys(other) ? { other } : {}),
  }
}

/** find 详情：结果上限与字节截断转信息行，原始详情继续可查。 */
export const findDetailsOf = (details: unknown): FindDetails => {
  if (details === undefined) return {}
  if (!isRecord(details)) return { other: details }
  const { resultLimitReached, truncation, ...rest } = details
  const limit = positiveInteger(resultLimitReached) ? resultLimitReached : undefined
  const truncationText = truncationTextOf(truncation)
  const other: Record<string, unknown> = { ...rest }
  if (truncation !== undefined) other.truncation = truncation
  if (resultLimitReached !== undefined && limit === undefined) {
    other.resultLimitReached = resultLimitReached
  }
  return {
    ...(limit === undefined ? {} : { resultLimitReached: limit }),
    ...(truncationText === undefined ? {} : { truncation: truncationText }),
    ...(hasKeys(other) ? { other } : {}),
  }
}

/** grep 上限提示：详情优先，仅在详情缺失时回落到输出提示。 */
export const grepLimitTextOf = (
  details: GrepDetails,
  notices: readonly string[],
): string | undefined => {
  const parts: string[] = []
  if (details.matchLimitReached !== undefined) {
    parts.push(`已达 ${details.matchLimitReached} 条匹配上限，调大 limit 可查看更多`)
  }
  if (details.truncation !== undefined) parts.push(details.truncation)
  if (details.linesTruncated) parts.push('部分匹配行已截断，用 read 查看完整内容')
  if (parts.length === 0) parts.push(...notices)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** find 上限提示：详情优先，仅在详情缺失时回落到输出提示。 */
export const findLimitTextOf = (
  details: FindDetails,
  notices: readonly string[],
): string | undefined => {
  const parts: string[] = []
  if (details.resultLimitReached !== undefined) {
    parts.push(`已达 ${details.resultLimitReached} 个结果上限，调大 limit 可查看更多`)
  }
  if (details.truncation !== undefined) parts.push(details.truncation)
  if (parts.length === 0) parts.push(...notices)
  return parts.length > 0 ? parts.join(' · ') : undefined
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
