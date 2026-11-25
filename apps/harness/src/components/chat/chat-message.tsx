/**
 * 单条消息：用户右侧 muted 气泡，助手开放正文，动作在消息底部。
 *
 * 消息内容来自纯投影；动作只调用会话树/fork 与剪贴板，不复制消息到本地
 * store。用户 Shell 数据消息在分派处交给右对齐的专用组合，不套用助手消息
 * 动作。来源 entryId 缺失时隐藏树定位与分叉，不猜测节点。
 */

import type { HarnessMessageView, HarnessMessageViewPart } from '@huan/react'
import { Trans } from '@lingui/react/macro'
import {
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  GitForkIcon,
  Loader2Icon,
  LocateFixedIcon,
} from 'lucide-react'
import { memo, type ReactNode } from 'react'
import { TooltipIconButton } from '@/components/tooltip-icon-button'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Message, MessageContent, MessageFooter } from '@/components/ui/message'
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard'
import { cn } from '@/lib/utils'
import { useSessionsStore } from '@/state/app-context'
import { AssistantMessageParts } from './message-body'
import { markdownOfAssistantReply, textOfUserMessage } from './message-format'
import { MessageImage } from './message-image'
import { messageStatsText } from './message-stats'
import { UserShellMessage, userShellDataPartOf } from './user-shell-message'

const userImages = (parts: readonly HarnessMessageViewPart[]) =>
  parts.flatMap((part) => (part.type === 'image' ? [part] : []))

/** 按钮点击时才序列化；渲染期不生成整轮文本。 */
function MessageCopyButton({
  label,
  copiedLabel,
  icon,
  disabled,
  value,
}: {
  label: string
  copiedLabel: string
  icon: ReactNode
  disabled: boolean
  value: () => string
}) {
  const { isCopied, copyToClipboard } = useCopyToClipboard()
  return (
    <TooltipIconButton
      tooltip={isCopied ? '已复制' : label}
      side="bottom"
      size="icon-xs"
      aria-label={isCopied ? copiedLabel : label}
      disabled={disabled}
      onClick={() => {
        if (disabled) return
        const text = value()
        if (text) copyToClipboard(text)
      }}
    >
      {isCopied ? <CheckIcon aria-hidden /> : icon}
    </TooltipIconButton>
  )
}

const MessageStatus = ({ view }: { view: HarnessMessageView }) => {
  if (view.status.type !== 'incomplete') return null
  const text =
    view.status.reason === 'cancelled'
      ? '本轮已取消。'
      : view.status.reason === 'length'
        ? '输出达到长度上限，内容可能不完整。'
        : `运行失败${view.status.message ? `：${view.status.message}` : ''}`
  return (
    <p
      role="status"
      data-slot="huan-message-status"
      data-reason={view.status.reason}
      className={
        view.status.reason === 'error'
          ? 'text-destructive border-destructive/20 bg-destructive/5 rounded-md border px-2.5 py-1.5 text-xs whitespace-pre-wrap'
          : 'text-muted-foreground text-xs whitespace-pre-wrap'
      }
    >
      {text}
    </p>
  )
}

function MessageActions({
  view,
  threadId,
  copyTurn,
}: {
  view: HarnessMessageView
  threadId: string | undefined
  copyTurn?: (view: HarnessMessageView) => string
}) {
  const openTree = useSessionsStore((state) => state.openTree)
  const selectTreeEntry = useSessionsStore((state) => state.selectTreeEntry)
  const openFork = useSessionsStore((state) => state.openFork)
  const sourceEntryId = view.sourceEntryId
  const canLocate = Boolean(threadId && sourceEntryId)
  const canForkUser = Boolean(threadId && sourceEntryId && view.role === 'user')
  // 助手只在已结算、且没有任何工具仍在运行时提供 at 分叉；不猜测保存节点。
  const canForkAssistant = Boolean(
    threadId &&
      sourceEntryId &&
      view.role === 'assistant' &&
      view.metadata?.stopReason !== undefined &&
      view.status.type === 'complete' &&
      view.status.reason === 'stop' &&
      !view.parts.some((part) => part.type === 'tool' && part.status === 'running'),
  )
  const userHasText = view.parts.some((part) => part.type === 'text' && part.text.length > 0)
  const assistantHasCopyable = view.parts.some(
    (part) => part.type !== 'text' || part.text.trim().length > 0,
  )
  const statsText = view.role === 'assistant' ? messageStatsText(view.stats) : undefined
  const assistant = view.role === 'assistant'

  return (
    <MessageFooter
      className={cn(
        'group/actions min-h-6 gap-0.5 px-0 opacity-70 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100',
        assistant && 'w-full justify-between',
      )}
    >
      <div className="flex min-w-0 shrink-0 items-center gap-0.5">
        {view.role === 'user' ? (
          <MessageCopyButton
            label="复制消息"
            copiedLabel="已复制消息"
            icon={<CopyIcon aria-hidden />}
            disabled={!userHasText}
            value={() => textOfUserMessage(view)}
          />
        ) : (
          <>
            <MessageCopyButton
              label="复制本轮回复"
              copiedLabel="已复制本轮回复"
              icon={<CopyIcon aria-hidden />}
              disabled={!assistantHasCopyable}
              value={() => copyTurn?.(view) ?? markdownOfAssistantReply(view)}
            />
            <MessageCopyButton
              label="复制最终响应"
              copiedLabel="已复制最终响应"
              icon={<FileTextIcon aria-hidden />}
              disabled={!view.finalText}
              value={() => view.finalText ?? ''}
            />
          </>
        )}
        {canLocate ? (
          <TooltipIconButton
            tooltip="在会话树中定位"
            side="bottom"
            size="icon-xs"
            aria-label="在会话树中定位此消息"
            onClick={() => {
              if (!threadId || !sourceEntryId) return
              openTree(threadId)
              selectTreeEntry(sourceEntryId)
            }}
          >
            <LocateFixedIcon aria-hidden />
          </TooltipIconButton>
        ) : null}
        {canForkUser || canForkAssistant ? (
          <TooltipIconButton
            tooltip={canForkUser ? '从这条用户消息分叉' : '从这条助手回复分叉'}
            side="bottom"
            size="icon-xs"
            aria-label={canForkUser ? '从这条用户消息分叉' : '从这条助手回复分叉'}
            onClick={() => {
              if (!threadId || !sourceEntryId) return
              openFork(
                canForkUser
                  ? { threadId, position: 'before', entryId: sourceEntryId }
                  : { threadId, position: 'at', entryId: sourceEntryId },
              )
            }}
          >
            <GitForkIcon aria-hidden />
          </TooltipIconButton>
        ) : null}
      </div>
      {statsText ? (
        <span
          data-slot="huan-message-stats"
          title={statsText}
          className="invisible min-w-0 truncate text-right font-normal tabular-nums opacity-0 transition-opacity group-focus-within/actions:visible group-focus-within/actions:opacity-100 group-hover/actions:visible group-hover/actions:opacity-100"
        >
          {statsText}
        </span>
      ) : null}
    </MessageFooter>
  )
}

function UserMessage({
  view,
  threadId,
  readOnly,
}: {
  view: HarnessMessageView
  threadId: string | undefined
  readOnly: boolean
}) {
  const images = userImages(view.parts)
  const text = textOfUserMessage(view)
  return (
    <Message align="end" data-slot="huan-message" data-role="user">
      <MessageContent className="items-end gap-2">
        {images.length > 0 ? (
          <div className="flex max-w-full flex-wrap justify-end gap-2">
            {images.map((image, index) => (
              <MessageImage
                // biome-ignore lint/suspicious/noArrayIndexKey: 用户图片没有独立业务 ID
                key={`${view.id}:image:${index}`}
                src={image.data}
                alt={`用户消息图片 ${index + 1}`}
                className="max-h-56"
              />
            ))}
          </div>
        ) : null}
        {text ? (
          <Bubble align="end" variant="muted">
            <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
          </Bubble>
        ) : null}
        {readOnly ? null : <MessageActions view={view} threadId={threadId} />}
      </MessageContent>
    </Message>
  )
}

function AssistantMessage({
  view,
  threadId,
  readOnly,
  copyTurn,
}: {
  view: HarnessMessageView
  threadId: string | undefined
  readOnly: boolean
  copyTurn?: (view: HarnessMessageView) => string
}) {
  const emptyRunning = view.status.type === 'running' && view.parts.length === 0
  return (
    <Message data-slot="huan-message" data-role="assistant">
      <MessageContent className="gap-2">
        {emptyRunning ? (
          <div className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2Icon aria-hidden className="size-4 animate-spin" />
            <Trans>正在等待模型输出…</Trans>
          </div>
        ) : (
          <AssistantMessageParts view={view} threadId={threadId} />
        )}
        <MessageStatus view={view} />
        {readOnly ? null : <MessageActions view={view} threadId={threadId} copyTurn={copyTurn} />}
      </MessageContent>
    </Message>
  )
}

/** 消息行：来源 entryId 保留在 DOM，便于树定位与回归断言。 */
export const ChatMessage = memo(function ChatMessage({
  view,
  threadId,
  readOnly = false,
  copyTurn,
}: {
  view: HarnessMessageView
  threadId: string | undefined
  copyTurn?: (view: HarnessMessageView) => string
  /** 只读子会话：保留正文/Thinking/工具，但不提供复制、树定位或分叉动作。 */
  readOnly?: boolean
}) {
  const shared = {
    'data-message-id': view.id,
    ...(view.sourceEntryId ? { 'data-source-entry-id': view.sourceEntryId } : {}),
    'data-status': view.status.type,
  }
  const shell = userShellDataPartOf(view)
  return (
    <div {...shared} className="@container/message min-w-0">
      {shell ? (
        <UserShellMessage view={view} part={shell} threadId={threadId} />
      ) : view.role === 'user' ? (
        <UserMessage view={view} threadId={threadId} readOnly={readOnly} />
      ) : (
        <AssistantMessage view={view} threadId={threadId} readOnly={readOnly} copyTurn={copyTurn} />
      )}
    </div>
  )
})
