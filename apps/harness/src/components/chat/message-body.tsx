/**
 * 一条助手消息的内容分派：正文、Thinking、工具、图片与数据回退。
 *
 * 工具父子关系在渲染层按 parentToolCallId 组树；子调用不再重复占据顶层
 * 顺序。投影仍负责权威顺序与数据，这里只改变折叠内的呈现层级。相邻的
 * 同类内置文件工具（read/grep/find、edit/write）折叠为活动组，展开后仍是
 * 原有逐项工具卡片；其他工具、正文、图片与数据部分保持单项展示。
 */

import type { HarnessMessageView, HarnessMessageViewPart, HarnessToolViewPart } from '@huan/react'
import { FilePenLineIcon, Loader2Icon, SearchIcon } from 'lucide-react'
import { Fragment, useMemo } from 'react'
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace'
import { cn } from '@/lib/utils'
import { useChatStore } from '@/state/app-context'
import { partOpenOf } from '@/state/chat-store'
import { DataPart } from './data-part'
import { MarkdownText } from './markdown'
import {
  activityGroupSummaryOf,
  type TranscriptActivityItem,
  transcriptItemsOf,
} from './message-activity'
import { MessageImage } from './message-image'
import { ThinkingPart, type ToolNode, ToolPart } from './tool-part'

const toolTreeOf = (
  parts: readonly HarnessMessageViewPart[],
  messageId: string,
): { roots: ToolNode[]; nodes: ReadonlyMap<string, ToolNode>; nested: ReadonlySet<string> } => {
  const toolParts = parts.filter((part): part is HarnessToolViewPart => part.type === 'tool')
  const nodes = new Map<string, ToolNode>()
  const roots: ToolNode[] = []
  const nested = new Set<string>()
  for (const part of toolParts) {
    nodes.set(part.toolCallId, {
      key: `${messageId}:tool:${part.toolCallId}`,
      part,
      children: [],
    })
  }
  for (const part of toolParts) {
    const node = nodes.get(part.toolCallId)
    if (!node) continue
    const parentId = part.parentToolCallId
    const parent = parentId ? nodes.get(parentId) : undefined
    // 父调用存在时归入父节点；自引用/环回或父项不在本消息时保留为根。
    if (parent && parent !== node && !isDescendant(nodes, parent, node)) {
      parent.children.push(node)
      nested.add(part.toolCallId)
    } else {
      roots.push(node)
    }
  }
  return { roots, nodes, nested }
}

const isDescendant = (
  nodes: ReadonlyMap<string, ToolNode>,
  candidate: ToolNode,
  node: ToolNode,
): boolean => {
  let current: ToolNode | undefined = candidate
  const seen = new Set<string>()
  while (current) {
    if (current === node) return true
    if (seen.has(current.key)) return false
    seen.add(current.key)
    const parentId: string | undefined = current.part.parentToolCallId
    current = parentId ? nodes.get(parentId) : undefined
  }
  return false
}

/** 活动组图标：读取类用内容/检索，写入类用文件编辑。 */
function ActivityGroupIcon({ category }: { category: 'read' | 'edit' }) {
  if (category === 'edit') return <FilePenLineIcon />
  return <SearchIcon />
}

/**
 * 连续同类工具的活动组：折叠时显示动作、数量与目标，展开后复用原有工具行。
 *
 * 折叠状态只在本窗口 chat feature store 中按组 key 保留；默认始终折叠，
 * 错误摘要留在组外，避免只显示成功状态或一次性展开整组大结果。
 */
function ToolActivityGroup({
  item,
  nodes,
  threadId,
}: {
  item: Extract<TranscriptActivityItem, { kind: 'group' }>
  nodes: ReadonlyMap<string, ToolNode>
  threadId: string | undefined
}) {
  const summary = useMemo(() => activityGroupSummaryOf(item.members), [item.members])
  const open = useChatStore((state) => partOpenOf(state, item.key, false))
  const setOpen = useChatStore((state) => state.setPartOpen)
  const failed = summary.failed > 0
  return (
    <Trace
      className="min-w-0"
      data-slot="huan-activity-group"
      data-activity-category={item.category}
    >
      <TraceCollapsible open={open} onOpenChange={(next) => setOpen(item.key, next)}>
        <TraceCollapsibleTrigger className="gap-2">
          <TraceLine
            status={failed ? 'error' : summary.running ? 'running' : undefined}
            className="min-h-7 items-baseline"
          >
            <TraceIcon>
              {summary.running ? (
                <Loader2Icon className="animate-spin" />
              ) : (
                <ActivityGroupIcon category={item.category} />
              )}
            </TraceIcon>
            <TraceTitle className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 whitespace-normal">
              <span
                className={cn('shrink-0', failed ? 'text-destructive' : 'text-muted-foreground')}
              >
                {summary.label}
              </span>
              <span className="shrink-0 tabular-nums">{summary.count} 项</span>
              {summary.targets.map((text) => (
                <span key={text} className="min-w-0 font-mono break-all">
                  {text}
                </span>
              ))}
              {summary.truncated ? <span className="shrink-0">…</span> : null}
            </TraceTitle>
            {failed ? (
              <span className="text-destructive shrink-0">{summary.failed} 个失败</span>
            ) : null}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent className="text-foreground">
          {open ? (
            <div className="flex min-w-0 flex-col gap-3">
              {item.members.map((member) => {
                const node = nodes.get(member.toolCallId)
                return node ? (
                  <ToolPart
                    key={member.toolCallId}
                    node={node}
                    threadId={threadId}
                    showErrorSummary={false}
                  />
                ) : null
              })}
            </div>
          ) : null}
        </TraceCollapsibleContent>
      </TraceCollapsible>
      {summary.errorText ? (
        <p
          data-slot="huan-activity-error"
          className="text-destructive max-w-full min-w-0 text-xs leading-[18px] break-words whitespace-pre-wrap"
        >
          {summary.errorText}
        </p>
      ) : null}
    </Trace>
  )
}

/** 助手消息正文；按 part 顺序保留，工具子项在父项折叠中递归。 */
export function AssistantMessageParts({
  view,
  threadId,
}: {
  view: HarnessMessageView
  threadId: string | undefined
}) {
  const tree = useMemo(
    () => toolTreeOf(view.parts, `${threadId ?? 'none'}:${view.id}`),
    [threadId, view.id, view.parts],
  )
  const items = useMemo(
    () =>
      transcriptItemsOf(view.parts, {
        threadId,
        messageId: view.id,
        nested: tree.nested,
      }),
    [threadId, view.id, view.parts, tree],
  )
  const running = view.status.type === 'running'
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {items.map((item) => {
        if (item.kind === 'group') {
          return (
            <ToolActivityGroup key={item.key} item={item} nodes={tree.nodes} threadId={threadId} />
          )
        }
        const { part, index } = item
        const key = `${view.id}:${part.type}:${index}`
        switch (part.type) {
          case 'text':
            return part.text.trim() ? <MarkdownText key={key} text={part.text} /> : null
          case 'thinking':
            return (
              <ThinkingPart
                key={key}
                part={part}
                partKey={`${threadId ?? 'none'}:${view.id}:thinking:${index}`}
                running={running}
              />
            )
          case 'tool': {
            const node = tree.nodes.get(part.toolCallId)
            return node ? <ToolPart key={key} node={node} threadId={threadId} /> : null
          }
          case 'image':
            return (
              <MessageImage key={key} src={part.data} alt="助手消息中的图片" className="max-h-80" />
            )
          case 'data':
            return (
              <Fragment key={key}>
                <DataPart part={part} />
              </Fragment>
            )
          default:
            return null
        }
      })}
    </div>
  )
}
