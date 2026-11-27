/**
 * 输入区上方的会话 Todo 只读进度。
 *
 * 数据来自选中会话的权威运行数据，不复制清单；
 * 展开/收起是本窗口的视图状态，键包含线程 ID，切换会话不串用。清单为空时
 * 不渲染。任务面板初次默认折叠，已完成分组默认折叠，状态用图标加文字表达，
 * 不只依赖颜色。按钮保持原生可聚焦与键盘操作，不抢输入焦点。
 */

import type { HarnessTodoItem, HarnessTodoStatus } from '@huan/protocol'
import { useServiceStore } from '@huan/react'
import { Trans, useLingui } from '@lingui/react/macro'
import {
  ChevronDownIcon,
  CircleCheckIcon,
  CircleDotIcon,
  CircleIcon,
  ListTodoIcon,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { useChatStore } from '@/state/app-context'
import { partOpenOf } from '@/state/chat-store'

/** 折叠键：任务面板与完成分组各自独立，按线程隔离。 */
const panelKey = (threadId: string): string => `todo:${threadId}`
const completedKey = (threadId: string): string => `todo-completed:${threadId}`

/** 每行左侧状态图标；进行中用实心点，待做用空心圈。 */
function StatusIcon({ status }: { status: HarnessTodoStatus }) {
  if (status === 'completed') {
    return (
      <CircleCheckIcon aria-hidden className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
    )
  }
  if (status === 'in_progress') {
    return <CircleDotIcon aria-hidden className="text-primary mt-0.5 size-3.5 shrink-0" />
  }
  return <CircleIcon aria-hidden className="text-muted-foreground/70 mt-0.5 size-3.5 shrink-0" />
}

function TaskRow({ task, completed }: { task: HarnessTodoItem; completed: boolean }) {
  const { t } = useLingui()
  const status = completed ? t`已完成` : task.status === 'in_progress' ? t`进行中` : t`待做`
  return (
    <li
      data-slot="huan-todo-item"
      data-todo-id={task.id}
      data-status={task.status}
      className="flex items-start gap-2 text-sm"
    >
      <StatusIcon status={task.status} />
      <span
        className={cn(
          'min-w-0 flex-1 break-words whitespace-pre-wrap',
          completed && 'text-muted-foreground line-through',
        )}
      >
        {task.subject}
      </span>
      <span className="text-muted-foreground shrink-0 text-xs">{status}</span>
    </li>
  )
}

/** 会话 Todo 进度行；`threadId` 已选定，无清单时返回 null。 */
export function TodoProgress({ threadId }: { threadId: string }) {
  const { t } = useLingui()
  const todo = useServiceStore((state) => state.sessionDataById[threadId]?.todo)
  const open = useChatStore((state) => partOpenOf(state, panelKey(threadId), false))
  const completedOpen = useChatStore((state) => partOpenOf(state, completedKey(threadId), false))
  const setPartOpen = useChatStore((state) => state.setPartOpen)

  const tasks = todo?.tasks ?? []
  if (tasks.length === 0) return null
  const completed = tasks.filter((task) => task.status === 'completed')
  // 未完成项按清单顺序展示；只把进行中的一项用于顶栏摘要。
  const unfinished = tasks.filter((task) => task.status !== 'completed')
  const active = tasks.find((task) => task.status === 'in_progress')

  return (
    <div
      data-slot="huan-todo-progress"
      data-count={tasks.length}
      data-completed={completed.length}
      className="border-border bg-background rounded-md border"
    >
      <Collapsible open={open} onOpenChange={(next) => setPartOpen(panelKey(threadId), next)}>
        {/* 收起后只留紧凑一行：名称、计数与当前任务。 */}
        <CollapsibleTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={open ? t`收起任务进度` : t`展开任务进度`}
              className="h-auto w-full justify-start gap-2 rounded-md px-2 py-1.5 font-normal"
            />
          }
        >
          <ListTodoIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="shrink-0 text-sm font-medium">
            <Trans>任务进度</Trans>
          </span>
          <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
            {completed.length}/{tasks.length}
          </span>
          {active ? (
            <span className="text-muted-foreground shrink-0 text-xs" aria-hidden>
              ·
            </span>
          ) : null}
          {active ? (
            <span
              data-slot="huan-todo-active"
              className="text-muted-foreground min-w-0 flex-1 truncate text-left text-xs"
              title={active.activeForm ?? active.subject}
            >
              {active.activeForm ?? active.subject}
            </span>
          ) : (
            <span className="flex-1" />
          )}
          <ChevronDownIcon
            aria-hidden
            className={cn(
              'text-muted-foreground size-3.5 shrink-0 transition-transform',
              !open && '-rotate-90',
            )}
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          {/* 独立滚动：任务多时只占有限高度，输入框与消息区仍可用。 */}
          <ScrollArea className="border-t *:data-[slot=scroll-area-viewport]:max-h-[min(30vh,12rem)]">
            <div className="px-2 py-1.5">
              {unfinished.length > 0 ? (
                <ul data-slot="huan-todo-unfinished" className="flex flex-col gap-1">
                  {unfinished.map((task) => (
                    <TaskRow key={task.id} task={task} completed={false} />
                  ))}
                </ul>
              ) : null}
              {completed.length > 0 ? (
                <Collapsible
                  open={completedOpen}
                  onOpenChange={(next) => setPartOpen(completedKey(threadId), next)}
                  className={unfinished.length > 0 ? 'mt-1.5' : undefined}
                >
                  <CollapsibleTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        aria-label={completedOpen ? t`收起已完成任务` : t`展开已完成任务`}
                        className="text-muted-foreground w-full justify-start gap-1 px-1 font-normal"
                      />
                    }
                  >
                    <ChevronDownIcon
                      aria-hidden
                      className={cn('size-3 transition-transform', !completedOpen && '-rotate-90')}
                    />
                    <Trans>已完成 {completed.length} 项</Trans>
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <ul data-slot="huan-todo-completed" className="mt-1 flex flex-col gap-1">
                      {completed.map((task) => (
                        <TaskRow key={task.id} task={task} completed />
                      ))}
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              ) : null}
            </div>
          </ScrollArea>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
