/**
 * GUI 提问卡片：一次提交 1～4 道题的单选/多选/开放题。
 *
 * 组合官方 Collapsible、Tabs、RadioGroup、Checkbox、Textarea、Button：
 * - 收起只保留单行标题与答题进度；
 * - 单题不显示页签，跨题草稿合并在同一个 store 草稿里；
 * - 整组校验通过后才允许提交，取消走问卷 declined（不是通用 dismissed）；
 * - 表单区域内滚动并限制高度，避免挤压输入框与消息区。
 *
 * 卡片不抢输入焦点、不注册全局 Escape：键盘操作只来自官方组件自身语义。
 */
import type {
  HarnessQuestion,
  HarnessQuestionnaireAnswer,
  HarnessQuestionnaireReply,
  HarnessQuestionnaireRequest,
  HarnessQuestionOption,
} from '@huan/protocol'
import { HARNESS_QUESTIONNAIRE_LIMITS, validateQuestionnaireReply } from '@huan/protocol'
import { Trans } from '@lingui/react/macro'
import { ChevronDownIcon } from 'lucide-react'
import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Field, FieldLabel } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useChatStore, useHostStore } from '@/state/app-context'
import { type QuestionnaireAnswerDraft, threadAnswerKey } from '@/state/host-store'

/** 单题当前草稿 → 提交用的回答；未完成时返回 undefined。 */
const answerOf = (
  question: HarnessQuestion,
  draft: QuestionnaireAnswerDraft | undefined,
): HarnessQuestionnaireAnswer | undefined => {
  const text = draft?.text.trim() ?? ''
  const optionIds = draft?.optionIds ?? []
  if (question.kind === 'text') {
    return text ? { questionId: question.id, text } : undefined
  }
  if (question.kind === 'single') {
    // 单选：选项与自由文字二选一，二者都填或都空都不算完成。
    if (optionIds.length === 1 && !text) return { questionId: question.id, optionIds }
    if (optionIds.length === 0 && text) return { questionId: question.id, text }
    return undefined
  }
  if (optionIds.length === 0 && !text) return undefined
  return {
    questionId: question.id,
    ...(optionIds.length > 0 ? { optionIds } : {}),
    ...(text ? { text } : {}),
  }
}

/** 顶部进度：已完整作答的题数。 */
const answeredCountOf = (
  request: HarnessQuestionnaireRequest,
  draft: { answers: Readonly<Record<string, QuestionnaireAnswerDraft>> } | undefined,
): number =>
  request.questions.filter(
    (question) => answerOf(question, draft?.answers[question.id]) !== undefined,
  ).length

/** 单个选项行：选项标题 + 可换行的说明。 */
function OptionBody({ option, htmlFor }: { option: HarnessQuestionOption; htmlFor: string }) {
  return (
    <FieldLabel
      htmlFor={htmlFor}
      className="min-w-0 flex-1 cursor-pointer flex-col items-start gap-0.5 font-normal leading-snug"
    >
      <span className="text-sm break-words">{option.label}</span>
      {option.description ? (
        <span className="text-muted-foreground text-xs break-words whitespace-pre-wrap">
          {option.description}
        </span>
      ) : null}
    </FieldLabel>
  )
}

/** 一道题的完整作答区（选择题 + 可选自由文字 / 开放题）。 */
function QuestionBody({
  threadId,
  request,
  question,
  draft,
  busy,
}: {
  threadId: string
  request: HarnessQuestionnaireRequest
  question: HarnessQuestion
  draft: QuestionnaireAnswerDraft | undefined
  busy: boolean
}) {
  const setAnswer = useHostStore((state) => state.setQuestionnaireAnswer)
  const optionIds = draft?.optionIds ?? []
  const text = draft?.text ?? ''
  const idPrefix = useId()
  const idOf = (index: number) => `${idPrefix}-${index}`

  return (
    <div className="flex flex-col gap-3">
      <p
        data-slot="huan-questionnaire-question"
        className="text-sm break-words whitespace-pre-wrap"
      >
        {question.question}
      </p>
      {question.kind === 'single' ? (
        <>
          <RadioGroup
            value={optionIds[0] ?? null}
            disabled={busy}
            aria-label={question.header}
            className="gap-1"
            onValueChange={(value) => {
              if (typeof value !== 'string') return
              // 选中选项即清空自定义答案，保证单选语义只有一份来源。
              setAnswer(threadId, request.id, question.id, { optionIds: [value], text: '' })
            }}
          >
            {(question.options ?? []).map((option, index) => (
              <Field
                key={option.id}
                orientation="horizontal"
                className="hover:bg-accent items-start gap-2 rounded-lg px-2 py-1.5"
              >
                <RadioGroupItem id={idOf(index)} value={option.id} className="mt-1" />
                <OptionBody option={option} htmlFor={idOf(index)} />
              </Field>
            ))}
          </RadioGroup>
          <Textarea
            value={text}
            disabled={busy}
            rows={2}
            maxLength={HARNESS_QUESTIONNAIRE_LIMITS.answer}
            aria-label={`自定义答案：${question.header}`}
            className="min-h-16 text-sm"
            onChange={(event) => {
              const next = event.target.value
              setAnswer(threadId, request.id, question.id, {
                text: next,
                ...(next.trim() ? { optionIds: [] } : {}),
              })
            }}
          />
        </>
      ) : null}
      {question.kind === 'multi' ? (
        <>
          <div className="flex flex-col gap-1">
            {(question.options ?? []).map((option, index) => (
              <Field
                key={option.id}
                orientation="horizontal"
                className="hover:bg-accent items-start gap-2 rounded-lg px-2 py-1.5"
              >
                <Checkbox
                  id={idOf(index)}
                  className="mt-1"
                  checked={optionIds.includes(option.id)}
                  disabled={busy}
                  onCheckedChange={(checked) => {
                    const next =
                      checked === true
                        ? [...optionIds.filter((id) => id !== option.id), option.id]
                        : optionIds.filter((id) => id !== option.id)
                    setAnswer(threadId, request.id, question.id, { optionIds: next })
                  }}
                />
                <OptionBody option={option} htmlFor={idOf(index)} />
              </Field>
            ))}
          </div>
          <Textarea
            value={text}
            disabled={busy}
            rows={2}
            maxLength={HARNESS_QUESTIONNAIRE_LIMITS.answer}
            aria-label={`补充说明：${question.header}`}
            className="min-h-16 text-sm"
            onChange={(event) => {
              setAnswer(threadId, request.id, question.id, { text: event.target.value })
            }}
          />
        </>
      ) : null}
      {question.kind === 'text' ? (
        <Textarea
          value={text}
          disabled={busy}
          rows={3}
          maxLength={HARNESS_QUESTIONNAIRE_LIMITS.answer}
          aria-label={`回答：${question.header}`}
          className="min-h-20 text-sm"
          onChange={(event) => {
            setAnswer(threadId, request.id, question.id, { text: event.target.value })
          }}
        />
      ) : null}
    </div>
  )
}

/** 待答问卷卡片；草稿仍在时才渲染（请求被移除后不再重建）。 */
export function QuestionnaireCard({
  threadId,
  request,
}: {
  threadId: string
  request: HarnessQuestionnaireRequest
}) {
  const key = threadAnswerKey(threadId, request.id)
  const draft = useHostStore((state) => state.threadQuestionnaires[key])
  const setCollapsed = useHostStore((state) => state.setQuestionnaireCollapsed)
  const setActive = useHostStore((state) => state.setQuestionnaireActive)
  const respond = useHostStore((state) => state.respondThreadQuestionnaire)
  const markAnswered = useChatStore((state) => state.markRequestAnswered)
  if (!draft) return null

  const busy = draft.busy
  const total = request.questions.length
  const answeredCount = answeredCountOf(request, draft)
  const answers: HarnessQuestionnaireAnswer[] = []
  for (const question of request.questions) {
    const answer = answerOf(question, draft.answers[question.id])
    if (answer) answers.push(answer)
  }
  const reply: HarnessQuestionnaireReply | undefined =
    answers.length === total ? { status: 'answered', answers } : undefined
  const canSubmit =
    !busy &&
    reply !== undefined &&
    validateQuestionnaireReply(request.questions, reply) === undefined

  const submit = (value: HarnessQuestionnaireReply) => {
    void respond(threadId, request.id, value).then((accepted) => {
      if (accepted) markAnswered(request.id)
    })
  }

  const activeQuestion =
    request.questions.find((question) => question.id === draft.activeQuestionId) ??
    request.questions[0]

  return (
    <div
      data-slot="huan-questionnaire"
      data-request-id={request.id}
      data-tool-call-id={request.toolCallId}
      data-collapsed={draft.collapsed ? 'true' : undefined}
      className="border-primary/25 bg-background rounded-md border"
    >
      <Collapsible
        open={!draft.collapsed}
        onOpenChange={(open) => setCollapsed(threadId, request.id, !open)}
      >
        {/* 收起后只留这一行：展开/收起、标题与进度。 */}
        <div className="flex items-center gap-2 px-2 py-1.5" data-slot="huan-questionnaire-header">
          <CollapsibleTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={draft.collapsed ? '展开问卷' : '收起问卷'}
              />
            }
          >
            <ChevronDownIcon
              aria-hidden
              className={cn('size-3.5 transition-transform', draft.collapsed && '-rotate-90')}
            />
          </CollapsibleTrigger>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{request.title}</span>
          <span
            data-slot="huan-questionnaire-progress"
            title={`已答 ${answeredCount} / ${total}`}
            className="text-muted-foreground text-xs tabular-nums"
          >
            {answeredCount}/{total}
          </span>
        </div>
        <CollapsibleContent>
          {/* 表单区域独立滚动：最多半屏或 20rem，保持输入框与消息区可用。 */}
          <ScrollArea className="border-t *:data-[slot=scroll-area-viewport]:max-h-[min(50vh,20rem)]">
            <div className="p-3">
              {total === 1 && activeQuestion ? (
                <QuestionBody
                  threadId={threadId}
                  request={request}
                  question={activeQuestion}
                  draft={draft.answers[activeQuestion.id]}
                  busy={busy}
                />
              ) : (
                <Tabs
                  value={activeQuestion?.id ?? ''}
                  onValueChange={(value) => {
                    if (typeof value === 'string') setActive(threadId, request.id, value)
                  }}
                >
                  <TabsList variant="line" aria-label="问题" className="mb-2 max-w-full flex-wrap">
                    {request.questions.map((question) => (
                      <TabsTrigger
                        key={question.id}
                        value={question.id}
                        data-answered={
                          answerOf(question, draft.answers[question.id]) ? 'true' : undefined
                        }
                      >
                        {question.header}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                  {request.questions.map((question) => (
                    <TabsContent key={question.id} value={question.id}>
                      <QuestionBody
                        threadId={threadId}
                        request={request}
                        question={question}
                        draft={draft.answers[question.id]}
                        busy={busy}
                      />
                    </TabsContent>
                  ))}
                </Tabs>
              )}
            </div>
          </ScrollArea>
          <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
            <Button
              type="button"
              size="sm"
              disabled={!canSubmit}
              onClick={() => {
                if (reply) submit(reply)
              }}
            >
              <Trans>提交</Trans>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => submit({ status: 'declined' })}
            >
              <Trans>不回答</Trans>
            </Button>
            {draft.error ? (
              <span className="text-destructive text-xs" data-slot="huan-questionnaire-error">
                {draft.error}
              </span>
            ) : null}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
