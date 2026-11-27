/**
 * read / write / edit / bash / ls / grep / find / todo / ask_user_question / codemode /
 * tool_search 的专门展开内容。
 *
 * 标题由工具行统一生成；这里按固定顺序输出参数内容、执行结果、图片、
 * 子调用摘要与其他未知字段。主要字段不可读时调用方仍使用通用工具展示；
 * 可选元数据不可用只影响自身展示，原始值保留在其他参数。todo 与问卷只展示
 * 本次调用涉及的变化与问答记录，不复制清单面板或答题表单。
 */

import type { HarnessTodoStatus } from '@huan/protocol'
import type { HarnessToolViewPart } from '@huan/react'
import { Trans } from '@lingui/react/macro'
import { Fragment } from 'react'
import { useChatStore } from '@/state/app-context'
import { partOpenOf } from '@/state/chat-store'
import { languageOfPath } from './code-syntax'
import {
  BlockScroll,
  CodeText,
  CommandBlock,
  ContentBlockFrame,
  CopyIconButton,
  JsonDetails,
  OutputBlock,
  ShellOutputInfo,
} from './content-block'
import { HighlightedCodeContent } from './highlighted-code'
import { NestedCallsSummary, ToolImages } from './tool-attachments'
import {
  type BashDetails,
  type BashToolInput,
  bashDetailsOf,
  bashToolInputOf,
  type CodemodeDetails,
  type CodemodeToolInput,
  codemodeDetailsOf,
  codemodeResultOf,
  codemodeScriptSummaryOf,
  codemodeToolInputOf,
  commandSummaryOf,
  type EditDetails,
  type EditToolInput,
  editDetailsOf,
  editToolInputOf,
  type FindDetails,
  type FindToolInput,
  findDetailsOf,
  findLimitTextOf,
  findOptionsSummaryOf,
  findResultOf,
  findToolInputOf,
  type GrepDetails,
  type GrepToolInput,
  grepDetailsOf,
  grepLimitTextOf,
  grepOptionsSummaryOf,
  grepResultOf,
  grepToolInputOf,
  type LsDetails,
  type LsToolInput,
  lineCountOf,
  lsDetailsOf,
  lsLimitSummaryOf,
  lsLimitTextOf,
  lsListingOf,
  lsTargetOf,
  lsToolInputOf,
  otherArgumentsOf,
  type QuestionnaireSummaryRow,
  type QuestionnaireToolDetails,
  type QuestionnaireToolInput,
  questionnaireSummaryOf,
  questionnaireToolDetailsOf,
  questionnaireToolInputOf,
  questionnaireToolTitleOf,
  type ReadDetails,
  type ReadToolInput,
  readDetailsOf,
  readRangeDetailOf,
  readRangeSummaryOf,
  readToolInputOf,
  searchScopeSummaryOf,
  type TodoSummary,
  type TodoToolDetails,
  type TodoToolInput,
  type ToolSearchDetails,
  type ToolSearchToolInput,
  todoStatusTextOf,
  todoSummaryOf,
  todoToolDetailsOf,
  todoToolInputOf,
  todoToolTitleOf,
  toolSearchDetailsOf,
  toolSearchResultOf,
  toolSearchToolInputOf,
  type WriteToolInput,
  writeToolInputOf,
} from './tool-presentation'

export type SpecializedToolView =
  | { kind: 'read'; input: ReadToolInput; details: ReadDetails }
  | { kind: 'write'; input: WriteToolInput }
  | { kind: 'edit'; input: EditToolInput; details: EditDetails }
  | { kind: 'bash'; input: BashToolInput; details: BashDetails }
  | { kind: 'ls'; input: LsToolInput; details: LsDetails }
  | { kind: 'grep'; input: GrepToolInput; details: GrepDetails }
  | { kind: 'find'; input: FindToolInput; details: FindDetails }
  | { kind: 'todo'; input: TodoToolInput; details: TodoToolDetails }
  | { kind: 'questionnaire'; input: QuestionnaireToolInput; details: QuestionnaireToolDetails }
  | { kind: 'codemode'; input: CodemodeToolInput; details: CodemodeDetails }
  | { kind: 'tool-search'; input: ToolSearchToolInput; details: ToolSearchDetails }

/** 解析只需要调用名、参数、详情与状态，避免输出增量触发无谓重算。 */
export type SpecializedToolSource = Pick<
  HarnessToolViewPart,
  'toolName' | 'arguments' | 'details' | 'status'
>

/** 解析内置工具；不是这些工具或参数形状不符时返回 undefined。 */
export const specializedToolViewOf = (
  part: SpecializedToolSource,
): SpecializedToolView | undefined => {
  switch (part.toolName) {
    case 'read': {
      const input = readToolInputOf(part.arguments)
      return input ? { kind: 'read', input, details: readDetailsOf(part.details) } : undefined
    }
    case 'write': {
      const input = writeToolInputOf(part.arguments)
      return input ? { kind: 'write', input } : undefined
    }
    case 'edit': {
      const input = editToolInputOf(part.arguments)
      const showDiff = part.status === 'complete'
      return input
        ? { kind: 'edit', input, details: editDetailsOf(part.details, { showDiff }) }
        : undefined
    }
    case 'bash': {
      const input = bashToolInputOf(part.arguments)
      return input ? { kind: 'bash', input, details: bashDetailsOf(part.details) } : undefined
    }
    case 'ls': {
      const input = lsToolInputOf(part.arguments)
      return input ? { kind: 'ls', input, details: lsDetailsOf(part.details) } : undefined
    }
    case 'grep': {
      const input = grepToolInputOf(part.arguments)
      return input ? { kind: 'grep', input, details: grepDetailsOf(part.details) } : undefined
    }
    case 'find': {
      const input = findToolInputOf(part.arguments)
      return input ? { kind: 'find', input, details: findDetailsOf(part.details) } : undefined
    }
    case 'todo': {
      const input = todoToolInputOf(part.arguments)
      if (!input) return undefined
      const deletedId =
        input.action === 'delete' && part.status === 'complete' ? input.id : undefined
      return { kind: 'todo', input, details: todoToolDetailsOf(part.details, deletedId) }
    }
    case 'ask_user_question': {
      const input = questionnaireToolInputOf(part.arguments)
      return input
        ? { kind: 'questionnaire', input, details: questionnaireToolDetailsOf(part.details) }
        : undefined
    }
    case 'codemode': {
      const input = codemodeToolInputOf(part.arguments)
      return input
        ? { kind: 'codemode', input, details: codemodeDetailsOf(part.details) }
        : undefined
    }
    case 'tool_search': {
      const input = toolSearchToolInputOf(part.arguments)
      return input
        ? { kind: 'tool-search', input, details: toolSearchDetailsOf(part.details) }
        : undefined
    }
    default:
      return undefined
  }
}

/** 标题中的对象与元数据；动作和状态由工具行按状态生成。 */
export const specializedToolTitleOf = (
  view: SpecializedToolView,
): { object: string; meta?: string } => {
  switch (view.kind) {
    case 'read': {
      const meta = readRangeSummaryOf(view.input)
      return { object: view.input.path, ...(meta === undefined ? {} : { meta }) }
    }
    case 'write':
      return { object: view.input.path, meta: `${lineCountOf(view.input.content)} 行` }
    case 'edit':
      return { object: view.input.path, meta: `${view.input.segments.length} 处` }
    case 'bash':
      return { object: commandSummaryOf(view.input.command) }
    case 'ls': {
      const meta = lsLimitSummaryOf(view.input)
      return { object: lsTargetOf(view.input), ...(meta === undefined ? {} : { meta }) }
    }
    case 'grep':
    case 'find': {
      // 模式是查找的主对象；搜索范围作为元数据，默认目录不占宽度。
      const meta = searchScopeSummaryOf(view.input.path)
      return { object: view.input.pattern, ...(meta === undefined ? {} : { meta }) }
    }
    case 'todo':
      return todoToolTitleOf(view.input, view.details)
    case 'questionnaire':
      return questionnaireToolTitleOf(view.input, view.details)
    case 'codemode': {
      // 脚本内容本身就是调用对象；行数作为与 write 一致的规模提示。
      const object = codemodeScriptSummaryOf(view.input.code) ?? '空脚本'
      return { object, meta: `${lineCountOf(view.input.code)} 行` }
    }
    case 'tool-search': {
      const { query, limit } = view.input
      return {
        object: query.length > 0 ? query : '空查询',
        ...(limit === undefined ? {} : { meta: `最多 ${limit} 个` }),
      }
    }
  }
}

/** 只看展开时需要渲染图片或嵌套等附加内容；不解析大段文本。 */
export const specializedHasAttachments = (part: HarnessToolViewPart): boolean =>
  (part.outputImages?.length ?? 0) > 0 || (part.nestedCalls?.calls.length ?? 0) > 0

/** 展示类型 → 实际工具名；问卷与工具发现类的展示类型名与工具名不同。 */
export const otherArgumentsToolOf = (
  kind: SpecializedToolView['kind'],
): Parameters<typeof otherArgumentsOf>[1] => {
  if (kind === 'questionnaire') return 'ask_user_question'
  if (kind === 'tool-search') return 'tool_search'
  return kind
}

function OtherFields({
  part,
  kind,
  otherDetails,
}: {
  part: HarnessToolViewPart
  kind: SpecializedToolView['kind']
  otherDetails: unknown
}) {
  const otherArguments = otherArgumentsOf(part.arguments, otherArgumentsToolOf(kind))
  return (
    <>
      {otherArguments === undefined ? null : (
        <JsonDetails label={<Trans>其他参数</Trans>} value={otherArguments} />
      )}
      {otherDetails === undefined ? null : (
        <JsonDetails label={<Trans>其他详情</Trans>} value={otherDetails} />
      )}
    </>
  )
}

function ReadToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'read' }>
}) {
  const { input, details } = view
  const range = readRangeDetailOf(input)
  const output = part.output
  const error = part.status === 'error'
  const hasImages = (part.outputImages?.length ?? 0) > 0
  const language = languageOfPath(input.path)
  const pathLine = (
    <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs leading-[18px]">
      <span className="min-w-0 flex-1 break-all font-mono">
        {input.path}
        {range ? ` · ${range}` : ''}
      </span>
      <CopyIconButton value={input.path} label="复制路径" />
    </div>
  )

  return (
    <>
      {error ? (
        <>
          {pathLine}
          <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
            {output && output.length > 0 ? output : <Trans>无输出</Trans>}
          </p>
        </>
      ) : output !== undefined ? (
        <ContentBlockFrame
          title={input.path}
          titleClassName="whitespace-normal! break-all font-mono"
          dataSlot="huan-read-content"
          actions={
            <>
              <CopyIconButton value={input.path} label="复制路径" />
              <CopyIconButton value={output} label="复制读取内容" />
            </>
          }
        >
          {range ? (
            <p className="text-muted-foreground px-2 pb-1.5 text-xs leading-[18px]">{range}</p>
          ) : null}
          <BlockScroll>
            <CodeText
              value={output}
              language={language}
              emptyText={<Trans>空内容</Trans>}
              className={range ? 'pt-1' : undefined}
            />
          </BlockScroll>
        </ContentBlockFrame>
      ) : hasImages ? (
        pathLine
      ) : part.status === 'running' ? null : (
        <>
          {pathLine}
          <p className="text-muted-foreground text-sm">
            <Trans>无输出</Trans>
          </p>
        </>
      )}
      {details.truncation ? (
        <p className="text-muted-foreground text-xs leading-[18px]">{details.truncation}</p>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="read" otherDetails={details.other} />
    </>
  )
}

function WriteToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'write' }>
}) {
  const { input } = view
  const output = part.output
  const error = part.status === 'error'
  const language = languageOfPath(input.path)
  return (
    <>
      {error && output && output.length > 0 ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output}
        </p>
      ) : null}
      <ContentBlockFrame
        title={input.path}
        titleClassName="whitespace-normal! break-all font-mono"
        dataSlot="huan-write-content"
        meta={`${lineCountOf(input.content)} 行`}
        actions={
          <>
            <CopyIconButton value={input.path} label="复制路径" />
            <CopyIconButton value={input.content} label="复制写入内容" />
          </>
        }
      >
        <BlockScroll>
          <CodeText
            value={input.content}
            language={language}
            lineNumbers
            emptyText={<Trans>空内容 · 0 行</Trans>}
          />
        </BlockScroll>
      </ContentBlockFrame>
      {!error && output && output.length > 0 ? (
        <div className="text-muted-foreground max-h-[108px] overflow-auto text-xs leading-[18px] break-words whitespace-pre-wrap">
          {output}
        </div>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="write" otherDetails={part.details} />
    </>
  )
}

function EditSegments({
  input,
  running,
  defaultOpen,
  storeKey,
}: {
  input: EditToolInput
  running: boolean
  defaultOpen: boolean
  storeKey: string
}) {
  const expanded = useChatStore((state) => partOpenOf(state, storeKey, defaultOpen))
  const setOpen = useChatStore((state) => state.setPartOpen)
  const language = languageOfPath(input.path)
  return (
    <>
      {running ? (
        <p className="text-muted-foreground text-xs leading-[18px]">
          <Trans>待应用</Trans>
        </p>
      ) : null}
      <details className="text-xs" open={expanded}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: summary 是原生交互元素，只记录显式选择 */}
        <summary
          className="text-muted-foreground cursor-pointer"
          onClick={(event) => {
            const details = event.currentTarget.parentElement
            // 只把用户点击记为显式选择；默认值变化（运行中→成功）不能偷偷覆盖。
            if (details instanceof HTMLDetailsElement) {
              event.preventDefault()
              setOpen(storeKey, !details.open)
            }
          }}
        >
          <Trans>替换内容 · {input.segments.length} 处</Trans>
        </summary>
        {expanded ? (
          <div className="mt-2 flex min-w-0 flex-col gap-2">
            {input.segments.map((segment, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 替换段没有独立 ID，顺序来自执行请求
              <Fragment key={`${index}:${segment.oldText.length}`}>
                <ContentBlockFrame
                  title={<Trans>替换前 · {index + 1}</Trans>}
                  dataSlot="huan-edit-before"
                  actions={<CopyIconButton value={segment.oldText} label="复制替换前内容" />}
                >
                  <BlockScroll>
                    <CodeText
                      value={segment.oldText}
                      language={language}
                      emptyText={<Trans>空内容</Trans>}
                    />
                  </BlockScroll>
                </ContentBlockFrame>
                <ContentBlockFrame
                  title={<Trans>替换后 · {index + 1}</Trans>}
                  dataSlot="huan-edit-after"
                  actions={<CopyIconButton value={segment.newText} label="复制替换后内容" />}
                >
                  <BlockScroll>
                    <CodeText
                      value={segment.newText}
                      language={language}
                      emptyText={<Trans>空内容</Trans>}
                    />
                  </BlockScroll>
                </ContentBlockFrame>
              </Fragment>
            ))}
          </div>
        ) : null}
      </details>
    </>
  )
}

function EditToolBody({
  part,
  view,
  storeKey,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'edit' }>
  storeKey: string
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const running = part.status === 'running'
  const defaultSegmentsOpen = running || error || details.diff === undefined

  return (
    <>
      {error ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output && output.length > 0 ? output : <Trans>无输出</Trans>}
        </p>
      ) : details.diff ? (
        <ContentBlockFrame
          title={input.path}
          titleClassName="whitespace-normal! break-all font-mono"
          meta={
            <span className="flex flex-wrap gap-x-2">
              <span>{input.segments.length} 处</span>
              {details.firstChangedLine === undefined ? null : (
                <span>首处第{details.firstChangedLine}行</span>
              )}
            </span>
          }
          dataSlot="huan-edit-diff"
          actions={
            <>
              <CopyIconButton value={input.path} label="复制路径" />
              <CopyIconButton value={details.diff} label="复制补丁" />
            </>
          }
        >
          <BlockScroll>
            <HighlightedCodeContent
              value={details.diff}
              language={languageOfPath(input.path)}
              diff
              className="px-3 pt-2 pb-3 leading-[22px]"
            />
          </BlockScroll>
        </ContentBlockFrame>
      ) : null}
      {!error && output && output.length > 0 ? (
        <div className="text-muted-foreground max-h-[108px] overflow-auto text-xs leading-[18px] break-words whitespace-pre-wrap">
          {output}
        </div>
      ) : null}
      {!details.diff || error ? (
        <div className="flex min-w-0 items-start gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 break-all font-mono">{input.path}</span>
          <CopyIconButton value={input.path} label="复制路径" />
        </div>
      ) : null}
      <EditSegments
        input={input}
        running={running}
        defaultOpen={defaultSegmentsOpen}
        storeKey={`${storeKey}:segments`}
      />
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="edit" otherDetails={details.other} />
    </>
  )
}

function BashToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'bash' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const running = part.status === 'running'
  // 运行中尚未收到输出时不显示空框；结束后保留“无输出”提示。
  const showOutput = running ? output !== undefined && output.length > 0 : true
  return (
    <>
      <CommandBlock command={input.command} timeout={input.timeout} />
      {showOutput ? (
        <OutputBlock
          output={output ?? ''}
          partial={running || part.isPreliminary === true}
          destructive={error}
          emptyText={<Trans>无输出</Trans>}
        />
      ) : null}
      {details.truncation ? (
        <p className="text-xs text-muted-foreground leading-[18px]">{details.truncation}</p>
      ) : null}
      {details.fullOutputPath ? <ShellOutputInfo fullOutputPath={details.fullOutputPath} /> : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="bash" otherDetails={details.other} />
    </>
  )
}

function LsToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'ls' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const target = lsTargetOf(input)
  const limit = lsLimitSummaryOf(input)
  // 展开后才渲染，这里只做一次有界行拆分，不持有额外状态。
  const listing = lsListingOf(output)
  const limitText = lsLimitTextOf(details, listing.notices)
  const pathActions =
    input.path === undefined ? null : <CopyIconButton value={input.path} label="复制路径" />
  const pathLine = (
    <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs leading-[18px]">
      <span className="min-w-0 flex-1 break-all font-mono">
        {target}
        {limit === undefined ? '' : ` · ${limit}`}
      </span>
      {pathActions}
    </div>
  )

  return (
    <>
      {error ? (
        <>
          {pathLine}
          <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
            {output && output.length > 0 ? output : <Trans>无输出</Trans>}
          </p>
        </>
      ) : output !== undefined ? (
        <ContentBlockFrame
          title={target}
          titleClassName="whitespace-normal! break-all font-mono"
          meta={`${listing.entries.length} 项`}
          dataSlot="huan-ls-listing"
          actions={
            <>
              {pathActions}
              <CopyIconButton value={output} label="复制目录列表" />
            </>
          }
        >
          {listing.empty ? (
            <p className="text-muted-foreground px-3 pt-2 pb-3 font-mono text-sm leading-[22px]">
              <Trans>空目录</Trans>
            </p>
          ) : (
            <BlockScroll>
              <ul className="px-3 pt-2 pb-3 font-mono text-sm leading-[22px] text-foreground">
                {listing.entries.map((entry) => (
                  <li
                    key={entry}
                    className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"
                  >
                    {entry.endsWith('/') ? (
                      <>
                        {entry.slice(0, -1)}
                        <span className="text-muted-foreground">/</span>
                      </>
                    ) : (
                      entry
                    )}
                  </li>
                ))}
              </ul>
            </BlockScroll>
          )}
        </ContentBlockFrame>
      ) : part.status === 'running' ? (
        pathLine
      ) : (
        <>
          {pathLine}
          <p className="text-muted-foreground text-sm">
            <Trans>无输出</Trans>
          </p>
        </>
      )}
      {limitText ? (
        <p className="text-muted-foreground text-xs leading-[18px]">{limitText}</p>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="ls" otherDetails={details.other} />
    </>
  )
}

/** 参数摘要行：固定 12px 次要文字，长路径与模式允许换行。 */
function ToolOptionsLine({ text }: { text: string | undefined }) {
  if (text === undefined) return null
  return <p className="text-muted-foreground text-xs leading-[18px] break-words">{text}</p>
}

function GrepToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'grep' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  // 展开后才渲染，这里只做一次有界行拆分，不持有额外状态。
  const result = grepResultOf(output)
  const limitText = grepLimitTextOf(details, result.notices)
  return (
    <>
      <ToolOptionsLine text={grepOptionsSummaryOf(input)} />
      {error ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output && output.length > 0 ? output : <Trans>无输出</Trans>}
        </p>
      ) : output !== undefined ? (
        <ContentBlockFrame
          title={<Trans>匹配结果</Trans>}
          meta={`${result.matchCount} 条匹配`}
          dataSlot="huan-grep-results"
          actions={<CopyIconButton value={output} label="复制原始输出" />}
        >
          {result.empty ? (
            <p className="text-muted-foreground px-3 pt-2 pb-3 text-sm leading-[22px]">
              <Trans>无匹配</Trans>
            </p>
          ) : (
            <BlockScroll>
              <ul className="px-3 pt-2 pb-3 font-mono text-sm leading-[22px]">
                {result.files.map((file) => (
                  <li key={file.path} className="min-w-0">
                    <div className="text-muted-foreground text-xs leading-[18px] break-all">
                      {file.path}
                    </div>
                    <ul>
                      {file.lines.map((row) => (
                        <li key={row.line} data-kind={row.kind} className="flex min-w-0 gap-2">
                          <span className="text-muted-foreground shrink-0 tabular-nums">
                            {row.line}
                          </span>
                          <span
                            className={
                              row.kind === 'match'
                                ? 'text-foreground min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]'
                                : 'text-muted-foreground min-w-0 break-words whitespace-pre-wrap [overflow-wrap:anywhere]'
                            }
                          >
                            {row.text.length > 0 ? row.text : ' '}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </BlockScroll>
          )}
          {result.unparsed.length > 0 ? (
            <div className="text-muted-foreground px-3 pb-3 text-xs leading-[18px] whitespace-pre-wrap break-words">
              {result.unparsed.join('\n')}
            </div>
          ) : null}
        </ContentBlockFrame>
      ) : part.status === 'running' ? null : (
        <p className="text-muted-foreground text-sm">
          <Trans>无输出</Trans>
        </p>
      )}
      {limitText ? (
        <p className="text-muted-foreground text-xs leading-[18px]">{limitText}</p>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="grep" otherDetails={details.other} />
    </>
  )
}

function FindToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'find' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const result = findResultOf(output)
  const limitText = findLimitTextOf(details, result.notices)
  return (
    <>
      <ToolOptionsLine text={findOptionsSummaryOf(input)} />
      {error ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output && output.length > 0 ? output : <Trans>无输出</Trans>}
        </p>
      ) : output !== undefined ? (
        <ContentBlockFrame
          title={<Trans>文件结果</Trans>}
          meta={`${result.paths.length} 个文件`}
          dataSlot="huan-find-results"
          actions={<CopyIconButton value={output} label="复制原始输出" />}
        >
          {result.empty ? (
            <p className="text-muted-foreground px-3 pt-2 pb-3 text-sm leading-[22px]">
              <Trans>无匹配文件</Trans>
            </p>
          ) : (
            <BlockScroll>
              <ul className="px-3 pt-2 pb-3 font-mono text-sm leading-[22px]">
                {result.paths.map((path, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 按原始输出保留重复路径与顺序
                  <Fragment key={`${index}:${path}`}>
                    <li className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {path}
                    </li>
                  </Fragment>
                ))}
              </ul>
            </BlockScroll>
          )}
        </ContentBlockFrame>
      ) : part.status === 'running' ? null : (
        <p className="text-muted-foreground text-sm">
          <Trans>无输出</Trans>
        </p>
      )}
      {limitText ? (
        <p className="text-muted-foreground text-xs leading-[18px]">{limitText}</p>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="find" otherDetails={details.other} />
    </>
  )
}

/** 任务状态小字；与输入区进度面板用词一致，只用于本次调用涉及的条目。 */
function TodoStatusLabel({ status }: { status: HarnessTodoStatus }) {
  return <span className="text-muted-foreground shrink-0 text-xs">{todoStatusTextOf(status)}</span>
}

/** 逐项变化：标题是主体，编号与状态是次要信息；不是可编辑清单。 */
function TodoSummaryList({ summary }: { summary: TodoSummary }) {
  if (summary.rows.length === 0) return null
  // 同一调用内条目按参数顺序排列，可能出现重复标题：键里保留序号。
  const rows = summary.rows.map((row, index) => ({
    row,
    key: `${index}:${row.id ?? row.subject ?? ''}`,
  }))
  return (
    <ul data-slot="huan-todo-tool-changes" className="flex min-w-0 flex-col gap-1">
      {rows.map(({ row, key }) => (
        <li
          key={key}
          data-kind={row.kind}
          data-status={row.status}
          className="flex min-w-0 items-start gap-2 text-sm leading-[22px]"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            {row.subject ? (
              <span className="break-words whitespace-pre-wrap">{row.subject}</span>
            ) : row.id === undefined ? null : (
              // 旧记录或不可核实的调用只留编号，不再向上文猜测标题。
              <span className="text-muted-foreground text-xs leading-[22px] tabular-nums">
                #{row.id}
              </span>
            )}
            {row.activeForm && row.status === 'in_progress' ? (
              <span className="text-muted-foreground text-xs leading-[18px] break-words whitespace-pre-wrap">
                {row.activeForm}
              </span>
            ) : null}
          </span>
          {row.subject !== undefined && row.id !== undefined ? (
            <span className="text-muted-foreground shrink-0 text-xs leading-[22px] tabular-nums">
              #{row.id}
            </span>
          ) : null}
          {row.status === undefined ? null : <TodoStatusLabel status={row.status} />}
        </li>
      ))}
    </ul>
  )
}

/** 请求摘要行：动作与目标，末尾保留原始输出的复制按钮。 */
function TodoRequestLine({ request, output }: { request: string; output?: string }) {
  return (
    <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs leading-[18px]">
      <span className="min-w-0 flex-1 break-words">{request}</span>
      {output ? <CopyIconButton value={output} label="复制工具输出" className="shrink-0" /> : null}
    </div>
  )
}

function TodoToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'todo' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const summary = todoSummaryOf(input, details, {
    running: part.status === 'running',
    failed: error,
  })
  const singleTask =
    input.action !== 'create' && summary.rows.length === 1 && summary.rows[0]?.id !== undefined
  return (
    <div
      data-slot="huan-todo-tool"
      data-action={input.action}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {!singleTask ? <TodoRequestLine request={summary.request} output={output} /> : null}
      {error ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output && output.length > 0 ? output : <Trans>无输出</Trans>}
        </p>
      ) : (
        <>
          {singleTask ? (
            <div className="flex min-w-0 items-start gap-2 [&>ul]:flex-1">
              <TodoSummaryList summary={summary} />
              {output ? (
                <CopyIconButton value={output} label="复制工具输出" className="shrink-0" />
              ) : null}
            </div>
          ) : (
            <TodoSummaryList summary={summary} />
          )}
          {summary.counts ? (
            <p
              data-slot="huan-todo-tool-counts"
              className="text-muted-foreground text-xs leading-[18px]"
            >
              <Trans>调用时</Trans> {summary.counts.total} 项
              {summary.counts.completed > 0 ? ` · ${summary.counts.completed} 项已完成` : null}
              {summary.counts.inProgress > 0 ? ` · ${summary.counts.inProgress} 项进行中` : null}
            </p>
          ) : null}
          {summary.note ? (
            <p className="text-muted-foreground text-xs leading-[18px]">{summary.note}</p>
          ) : null}
        </>
      )}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="todo" otherDetails={details.other} />
    </div>
  )
}

/** 单题问答：题干与回答摘要；不含任何输入控件。 */
function QuestionnaireRowView({
  row,
  answered,
}: {
  row: QuestionnaireSummaryRow
  answered: boolean
}) {
  const hasAnswer = row.optionLabels.length > 0 || row.text !== undefined
  return (
    <li data-question-id={row.questionId} className="flex min-w-0 flex-col gap-0.5">
      <span className="text-muted-foreground text-xs leading-[18px]">{row.header}</span>
      <span className="text-sm leading-[22px] break-words whitespace-pre-wrap">{row.question}</span>
      {row.optionLabels.length > 0 ? (
        <span className="text-sm leading-[22px] break-words whitespace-pre-wrap">
          <span className="text-muted-foreground">
            <Trans>选择</Trans>：
          </span>
          {row.optionLabels.join('、')}
        </span>
      ) : null}
      {row.text !== undefined ? (
        <span className="text-sm leading-[22px] break-words whitespace-pre-wrap">
          <span className="text-muted-foreground">
            <Trans>文字</Trans>：
          </span>
          {row.text}
        </span>
      ) : null}
      {answered && !hasAnswer ? (
        <span className="text-muted-foreground text-xs leading-[18px]">
          <Trans>未回答</Trans>
        </span>
      ) : null}
    </li>
  )
}

function QuestionnaireToolBody({
  part,
  view,
  pending,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'questionnaire' }>
  pending: boolean
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const summary = questionnaireSummaryOf(input, details)
  const status = details.status
  return (
    <div
      data-slot="huan-questionnaire-tool"
      data-tool-call-id={part.toolCallId}
      data-questionnaire-status={status ?? (part.status === 'running' ? 'pending' : 'unknown')}
      className="flex min-w-0 flex-col gap-1.5"
    >
      {pending ? (
        // 只指向输入区上方的待答问卷，不复制题目或答题控件。
        <p className="text-muted-foreground text-xs leading-[18px]">
          <Trans>在输入区上方的问卷中作答</Trans>
        </p>
      ) : error ? (
        <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
          {output && output.length > 0 ? output : <Trans>无输出</Trans>}
        </p>
      ) : (
        <>
          {status === 'declined' ? (
            <p className="text-muted-foreground text-xs leading-[18px]">
              <Trans>用户选择不回答</Trans>
            </p>
          ) : null}
          {status === 'cancelled' ? (
            // 取消原因由工具结果正文给出（如运行被停止），没有正文时才用通用说法。
            <p className="text-muted-foreground text-xs leading-[18px] break-words whitespace-pre-wrap">
              {output && output.length > 0 ? output : <Trans>问卷未完成</Trans>}
            </p>
          ) : null}
          {status === undefined && part.status === 'complete' ? (
            <p className="text-muted-foreground text-xs leading-[18px]">
              <Trans>结果详情不可读</Trans>
            </p>
          ) : null}
          {summary.rows.length > 0 ? (
            <ul
              data-slot="huan-questionnaire-tool-questions"
              className="flex min-w-0 flex-col gap-2"
            >
              {summary.rows.map((row) => (
                <QuestionnaireRowView
                  key={row.questionId}
                  row={row}
                  answered={status === 'answered'}
                />
              ))}
            </ul>
          ) : null}
        </>
      )}
      {output ? (
        <div className="flex justify-end">
          <CopyIconButton value={output} label="复制工具输出" />
        </div>
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="questionnaire" otherDetails={details.other} />
    </div>
  )
}

/**
 * codemode：脚本源码与脚本输出。
 *
 * 源码逐字交给既有高亮组合，不执行、不重写、不去掉 `// @options:` 行；输出头部
 * 调用状态留在 Trace 标题；完整原文可复制。工具树和子调用摘要仍用通用投影。
 */
function CodemodeToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'codemode' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const running = part.status === 'running'
  const result = codemodeResultOf(output)
  const hasOutput = output !== undefined && output.length > 0
  return (
    <div data-slot="huan-codemode-tool" className="flex min-w-0 flex-col gap-2">
      <ContentBlockFrame
        title={<Trans>脚本</Trans>}
        meta={`${lineCountOf(input.code)} 行`}
        dataSlot="huan-codemode-code"
        actions={<CopyIconButton value={input.code} label="复制脚本" />}
      >
        <BlockScroll>
          <CodeText value={input.code} language="javascript" emptyText={<Trans>空脚本</Trans>} />
        </BlockScroll>
      </ContentBlockFrame>
      {error ? (
        <>
          <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
            {result.body || (hasOutput ? output : <Trans>无输出</Trans>)}
          </p>
          {output === undefined ? null : (
            <div className="flex justify-end">
              <CopyIconButton value={output} label="复制原始输出" />
            </div>
          )}
        </>
      ) : hasOutput ? (
        <ContentBlockFrame
          title={<Trans>输出</Trans>}
          meta={result.wallTime}
          dataSlot="huan-codemode-output"
          actions={<CopyIconButton value={output} label="复制原始输出" />}
        >
          <BlockScroll>
            <CodeText
              value={result.body}
              emptyText={<Trans>无输出</Trans>}
              className="text-foreground"
            />
          </BlockScroll>
        </ContentBlockFrame>
      ) : running ? null : (
        <p className="text-muted-foreground text-sm">
          <Trans>无输出</Trans>
        </p>
      )}
      {details.fullOutputPath ? (
        <ShellOutputInfo truncated fullOutputPath={details.fullOutputPath} />
      ) : null}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="codemode" otherDetails={details.other} />
    </div>
  )
}

/** 已加载工具行：名称来自结果详情，说明只在能与 SDK 文本对应时给出。 */
function ToolSearchLoadedList({
  loaded,
}: {
  loaded: readonly { name: string; description?: string }[]
}) {
  return (
    <ul
      data-slot="huan-tool-search-loaded"
      className="text-foreground flex flex-col gap-1 px-3 pt-2 pb-3"
    >
      {loaded.map((tool) => (
        <li key={tool.name} className="flex min-w-0 flex-col gap-0.5">
          <span className="font-mono text-sm leading-[22px] break-words whitespace-pre-wrap [overflow-wrap:anywhere]">
            {tool.name}
          </span>
          {tool.description ? (
            <span className="text-muted-foreground text-xs leading-[18px] break-words whitespace-pre-wrap">
              {tool.description}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/**
 * tool_search：查询、limit 与已加载工具。
 *
 * 名称权威来自结果详情；结果详情不可读时只展示原始输出，不按文本猜测已加载的
 * 工具。搜索本身已经由工具执行完成，这里不提供重试或编辑查询的入口。
 */
function ToolSearchToolBody({
  part,
  view,
}: {
  part: HarnessToolViewPart
  view: Extract<SpecializedToolView, { kind: 'tool-search' }>
}) {
  const { input, details } = view
  const output = part.output
  const error = part.status === 'error'
  const result = toolSearchResultOf(details, output)
  const loaded = result.loaded
  // 空结果与失败的原文只通过复制保留，正文给结论；已加载列表的复制在块头。
  const rawOutputCopy =
    output === undefined ? null : (
      <div className="flex justify-end">
        <CopyIconButton value={output} label="复制原始输出" />
      </div>
    )
  return (
    <div data-slot="huan-tool-search-tool" className="flex min-w-0 flex-col gap-1.5">
      <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs leading-[18px]">
        <span className="min-w-0 flex-1 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">
          {input.query}
        </span>
        <CopyIconButton value={input.query} label="复制查询" />
      </div>
      <ToolOptionsLine
        text={input.limit === undefined ? undefined : `最多 ${input.limit} 个工具`}
      />
      {error ? (
        <>
          <p className="text-destructive min-w-0 text-sm leading-[22px] whitespace-pre-wrap break-words">
            {output && output.length > 0 ? output : <Trans>无输出</Trans>}
          </p>
          {rawOutputCopy}
        </>
      ) : loaded === undefined || (result.empty && result.unparsed.length > 0) ? (
        output === undefined ? (
          part.status === 'running' ? null : (
            <p className="text-muted-foreground text-sm">
              <Trans>无输出</Trans>
            </p>
          )
        ) : (
          <ContentBlockFrame
            title={<Trans>原始输出</Trans>}
            dataSlot="huan-tool-search-output"
            actions={<CopyIconButton value={output} label="复制原始输出" />}
          >
            <BlockScroll>
              <CodeText
                value={output}
                emptyText={<Trans>无输出</Trans>}
                wrap
                className="text-foreground"
              />
            </BlockScroll>
          </ContentBlockFrame>
        )
      ) : result.empty ? (
        <>
          <p className="text-muted-foreground text-sm leading-[22px]">
            <Trans>没有匹配的工具</Trans>
          </p>
          {rawOutputCopy}
        </>
      ) : (
        <ContentBlockFrame
          title={<Trans>已加载工具</Trans>}
          meta={`${loaded.length} 个`}
          dataSlot="huan-tool-search-loaded-frame"
          actions={
            output === undefined ? undefined : (
              <CopyIconButton value={output} label="复制原始输出" />
            )
          }
        >
          <ToolSearchLoadedList loaded={loaded} />
          {result.unparsed.length > 0 ? (
            <div className="text-muted-foreground px-3 pb-3 text-xs leading-[18px] whitespace-pre-wrap break-words">
              {result.unparsed.join('\n')}
            </div>
          ) : null}
        </ContentBlockFrame>
      )}
      <ToolImages part={part} />
      <NestedCallsSummary part={part} />
      <OtherFields part={part} kind="tool-search" otherDetails={details.other} />
    </div>
  )
}

/** 专门工具的展开内容；调用方只在展开时渲染。 */
export function SpecializedToolBody({
  part,
  view,
  storeKey,
  pending,
}: {
  part: HarnessToolViewPart
  view: SpecializedToolView
  storeKey: string
  pending: boolean
}) {
  switch (view.kind) {
    case 'read':
      return <ReadToolBody part={part} view={view} />
    case 'write':
      return <WriteToolBody part={part} view={view} />
    case 'edit':
      return <EditToolBody part={part} view={view} storeKey={storeKey} />
    case 'bash':
      return <BashToolBody part={part} view={view} />
    case 'ls':
      return <LsToolBody part={part} view={view} />
    case 'grep':
      return <GrepToolBody part={part} view={view} />
    case 'find':
      return <FindToolBody part={part} view={view} />
    case 'todo':
      return <TodoToolBody part={part} view={view} />
    case 'questionnaire':
      return <QuestionnaireToolBody part={part} view={view} pending={pending} />
    case 'codemode':
      return <CodemodeToolBody part={part} view={view} />
    case 'tool-search':
      return <ToolSearchToolBody part={part} view={view} />
  }
}
