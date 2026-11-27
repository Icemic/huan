/**
 * 内置 GUI 提问工具（`ask_user_question`）。
 *
 * 一次调用提出 1～4 道单选/多选/开放题，答案在浏览器侧整组收集后统一提交；
 * 工具只负责参数校验、线程通道等待与可读结果，不伪造用户消息、不触发后续
 * 模型调用。请求进入线程通道后与宿主快照一致：收起工具卡片、切换会话或
 * 刷新页面都不会丢失待答状态。
 *
 * 与四种扩展请求的边界：问卷不是 Pi 扩展 UI 能力，启动期/子任务通道都不
 * 接受问卷答复；工具只能运行在已发布的主会话 record 上。
 */
import type {
  AgentToolResult,
  ExtensionAPI,
  InlineExtension,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent'
import {
  HARNESS_QUESTIONNAIRE_LIMITS,
  type HarnessQuestion,
  type HarnessQuestionnaireAnswer,
  type HarnessQuestionnaireDetails,
  isHarnessQuestions,
  validateQuestionnaireReply,
} from '@huan/protocol'
import { type Static, Type } from 'typebox'
import type { ThreadRecord } from './host/shared.js'

/** 工具宿主注入：只读取当前已发布会话记录。 */
export type AskUserQuestionHost = {
  /** 主会话发布后才有记录；子会话/装配期返回 undefined。 */
  getRecord: () => ThreadRecord | undefined
}

const questionOptionSchema = Type.Object({
  id: Type.String({
    description: 'Stable option id used in the answer; unique within the question.',
  }),
  label: Type.String({ description: 'Short option label shown to the user.' }),
  description: Type.Optional(
    Type.String({ description: 'One line explaining consequences or scope of this option.' }),
  ),
})

const questionSchema = Type.Object({
  id: Type.String({ description: 'Stable question id; unique within the request.' }),
  header: Type.String({ description: 'Very short tab title (a few words).' }),
  question: Type.String({ description: 'The question text, shown as plain text.' }),
  kind: Type.Union([Type.Literal('single'), Type.Literal('multi'), Type.Literal('text')], {
    description:
      'single: pick exactly one option or type a custom answer; multi: pick any options and optionally add text; text: free-form answer only.',
  }),
  options: Type.Optional(
    Type.Array(questionOptionSchema, {
      minItems: 2,
      maxItems: 4,
      description: 'Required for single/multi (2-4 options, unique ids); omit for text questions.',
    }),
  ),
})

/** 工具参数：标题 + 1～4 道题。 */
export const askUserQuestionParameters = Type.Object({
  title: Type.String({ description: 'Short title for the questionnaire, e.g. "Confirm scope".' }),
  questions: Type.Array(questionSchema, {
    minItems: 1,
    maxItems: HARNESS_QUESTIONNAIRE_LIMITS.questions,
    description: 'All questions in one batch; the user answers them together.',
  }),
})

/** 工具参数静态类型。 */
export type AskUserQuestionParams = Static<typeof askUserQuestionParameters>

const resultOf = (
  details: HarnessQuestionnaireDetails,
  text: string,
): AgentToolResult<HarnessQuestionnaireDetails> => ({
  content: [{ type: 'text', text }],
  details,
})

/**
 * 出错时仍保存题目（无答案），便于之后阅读工具结果。
 * 状态用 cancelled 表示「问卷未完成」；isError 标记真实的失败原因。
 */
const failureOf = (
  title: string,
  questions: readonly HarnessQuestion[],
  text: string,
): AgentToolResult<HarnessQuestionnaireDetails> => ({
  content: [{ type: 'text', text }],
  details: { title, status: 'cancelled', questions, answers: [] },
  isError: true,
})

/** 选项 ID 集合 → 可读标签列表（保持题目中给出的顺序）。 */
const labelsOf = (question: HarnessQuestion, optionIds: readonly string[]): string[] =>
  optionIds.map(
    (optionId) => question.options?.find((option) => option.id === optionId)?.label ?? optionId,
  )

/** 把整份答复格式化为工具结果正文；题目与选项标签都来自原请求。 */
const formatAnswers = (
  questions: readonly HarnessQuestion[],
  answers: readonly HarnessQuestionnaireAnswer[],
): string => {
  const lines: string[] = ['用户已回答：']
  for (const question of questions) {
    const answer = answers.find((item) => item.questionId === question.id)
    lines.push(`${question.header}：${question.question}`)
    const labels = labelsOf(question, answer?.optionIds ?? [])
    if (labels.length > 0) lines.push(`- 选择：${labels.join('、')}`)
    if (answer?.text !== undefined) lines.push(`- 文字：${answer.text}`)
  }
  return lines.join('\n')
}

/** 创建可注册的提问工具定义；测试与宿主装配共用同一入口。 */
export function createAskUserQuestionToolDefinition(
  host: AskUserQuestionHost,
): ToolDefinition<typeof askUserQuestionParameters, HarnessQuestionnaireDetails> {
  return {
    name: 'ask_user_question',
    label: 'Ask User Question',
    description: [
      'Ask the user 1-4 questions in one questionnaire and wait for answers.',
      'Use it when a decision or preference is genuinely required and cannot be inferred from the repository or the conversation: scope choices, trade-offs, or missing details.',
      'Do not use it for trivial confirmations, for information you can look up, or to ask for approval to run a tool.',
      'Each question is single (one option or a custom answer), multi (any options plus optional text), or text (free-form).',
      'Choice questions need 2-4 options with unique ids and labels; add a short description when the trade-off is not obvious.',
      'All questions are answered before a single submit; the user may decline the whole questionnaire.',
    ].join(' '),
    promptSnippet: 'Ask the user a short questionnaire when a decision is needed',
    promptGuidelines: [
      'Batch related questions into one ask_user_question call (max 4) instead of several calls.',
      'Ask only when the answer changes what you do next; prefer reading files or the conversation first.',
      'Provide 2-4 options for single/multi questions and explain non-obvious consequences in option descriptions.',
      'The user may answer a single-choice question with custom text or decline the whole questionnaire.',
    ],
    parameters: askUserQuestionParameters,

    async execute(
      toolCallId: string,
      params: AskUserQuestionParams,
      signal: AbortSignal | undefined,
    ): Promise<AgentToolResult<HarnessQuestionnaireDetails>> {
      const title = params.title?.trim() ?? ''
      const questions = params.questions
      if (!title) return failureOf(title, questions ?? [], '问卷标题不能为空。')
      if (!isHarnessQuestions(questions)) {
        return failureOf(
          title,
          Array.isArray(questions) ? questions : [],
          '问卷题目不合法：请检查 1～4 道题、选择题 2～4 个唯一选项、题内 ID 唯一，以及各文本长度上限。',
        )
      }

      const record = host.getRecord()
      const bridge = record?.uiBridge
      if (!record || !bridge) {
        // 通道不可用时明确失败，绝不把「没问过」记成用户拒答。
        return failureOf(title, questions, '提问通道不可用：会话尚未发布或当前不支持问卷。')
      }

      const reply = await bridge.askQuestionnaire(
        { title, questions, toolCallId },
        { ...(signal ? { signal } : {}) },
      )
      if (!reply) {
        return resultOf(
          { title, status: 'cancelled', questions, answers: [] },
          '运行已取消，问卷未回答。',
        )
      }
      if (reply.status === 'declined') {
        return resultOf(
          { title, status: 'declined', questions, answers: [] },
          '用户选择不回答本次问卷。',
        )
      }
      // 桥层已按原请求校验；这里再校验一次保证不会把非法答案交给模型。
      const invalid = validateQuestionnaireReply(questions, reply)
      if (invalid) {
        return failureOf(title, questions, `问卷答复不合法：${invalid}`)
      }
      return resultOf(
        { title, status: 'answered', questions, answers: reply.answers },
        formatAnswers(questions, reply.answers),
      )
    },
  }
}

/** 创建内置扩展；`builtin: true` 使资源名为 `builtin:ask-user-question`。 */
export function createAskUserQuestionToolExtension(host: AskUserQuestionHost): InlineExtension {
  return {
    name: 'ask-user-question',
    builtin: true,
    factory: (pi: ExtensionAPI) => {
      pi.registerTool(createAskUserQuestionToolDefinition(host))
    },
  }
}
