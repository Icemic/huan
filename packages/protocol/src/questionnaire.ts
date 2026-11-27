/**
 * GUI 提问工具（ask_user_question）的协议形状与纯校验。
 *
 * 一次请求最多四道题，题型为单选、多选或开放题；选择题必须给出 2～4 个
 * 带说明的选项。所有校验都是纯函数且不修改入参：校验失败时不产生任何
 * 部分写入，调用方（宿主、路由、工具）统一按返回值决定是否接受。
 *
 * 长度上限按 UTF-16 码元计，与协议其余文本限制口径一致。
 */

/** 上限常量；超出即拒绝，不做静默截断。 */
export const HARNESS_QUESTIONNAIRE_LIMITS = {
  /** 单次请求的题目数上限。 */
  questions: 4,
  /** 选择题的选项数上限。 */
  options: 4,
  /** 选择题的选项数下限。 */
  minOptions: 2,
  /** 题/选项 ID 长度。 */
  id: 64,
  /** 题目页签标题长度。 */
  header: 40,
  /** 题干长度。 */
  question: 600,
  /** 选项标题长度。 */
  label: 100,
  /** 选项说明长度。 */
  description: 300,
  /** 自由作答文本长度。 */
  answer: 2000,
} as const

/** 题目类型：单选、多选、开放文本。 */
export type HarnessQuestionKind = 'single' | 'multi' | 'text'

/** 一个选项；説明可选，用于补充代价或后果。 */
export type HarnessQuestionOption = {
  id: string
  label: string
  description?: string
}

/** 一道题。 */
export type HarnessQuestion = {
  id: string
  /** 页签上的短标题。 */
  header: string
  /** 题干原文，按纯文本展示。 */
  question: string
  kind: HarnessQuestionKind
  /** 仅选择题使用；开放题不提供选项。 */
  options?: readonly HarnessQuestionOption[]
}

/** 单题回答：选择题给选项，开放题给文本；单选/多选允许附加自由文本。 */
export type HarnessQuestionnaireAnswer = {
  questionId: string
  optionIds?: readonly string[]
  text?: string
}

/** 整份答复：全部回答后统一提交，或显式拒绝回答。 */
export type HarnessQuestionnaireReply =
  | { status: 'answered'; answers: readonly HarnessQuestionnaireAnswer[] }
  | { status: 'declined' }

/** 工具结果里保存的可序列化问答记录（含运行取消，区别于拒答）。 */
export type HarnessQuestionnaireDetails = {
  title: string
  status: 'answered' | 'declined' | 'cancelled'
  questions: readonly HarnessQuestion[]
  answers: readonly HarnessQuestionnaireAnswer[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object'

const isBoundedText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max

const isOptionalBoundedText = (value: unknown, max: number): boolean =>
  value === undefined || (typeof value === 'string' && value.length <= max)

const isQuestionKind = (value: unknown): value is HarnessQuestionKind =>
  value === 'single' || value === 'multi' || value === 'text'

/** 选项结构：必填 id/label 非空白且有界，description 可选有界。 */
const isQuestionOption = (value: unknown): value is HarnessQuestionOption =>
  isRecord(value) &&
  isBoundedText(value.id, HARNESS_QUESTIONNAIRE_LIMITS.id) &&
  isBoundedText(value.label, HARNESS_QUESTIONNAIRE_LIMITS.label) &&
  isOptionalBoundedText(value.description, HARNESS_QUESTIONNAIRE_LIMITS.description)

/**
 * 题目结构守卫（含选择题选项数、题内选项 ID 与题 ID 唯一性）。
 *
 * 只做形状与去重，不负责答复校验；wire 校验与工具参数校验共用它。
 */
export const isHarnessQuestions = (value: unknown): value is HarnessQuestion[] => {
  if (!Array.isArray(value)) return false
  if (value.length === 0 || value.length > HARNESS_QUESTIONNAIRE_LIMITS.questions) return false
  const questionIds = new Set<string>()
  for (const question of value) {
    if (!isRecord(question)) return false
    if (!isBoundedText(question.id, HARNESS_QUESTIONNAIRE_LIMITS.id)) return false
    if (!isBoundedText(question.header, HARNESS_QUESTIONNAIRE_LIMITS.header)) return false
    if (!isBoundedText(question.question, HARNESS_QUESTIONNAIRE_LIMITS.question)) return false
    if (!isQuestionKind(question.kind)) return false
    if (questionIds.has(question.id)) return false
    questionIds.add(question.id)

    if (question.kind === 'text') {
      // 开放题不提供选项；显式给出选项（哪怕空数组之外）视为结构错误。
      if (question.options !== undefined && !Array.isArray(question.options)) return false
      if (Array.isArray(question.options) && question.options.length > 0) return false
      continue
    }

    const options = question.options
    if (!Array.isArray(options)) return false
    if (
      options.length < HARNESS_QUESTIONNAIRE_LIMITS.minOptions ||
      options.length > HARNESS_QUESTIONNAIRE_LIMITS.options
    ) {
      return false
    }
    const optionIds = new Set<string>()
    for (const option of options) {
      if (!isQuestionOption(option)) return false
      if (optionIds.has(option.id)) return false
      optionIds.add(option.id)
    }
  }
  return true
}

/** 单题回答字段守卫（不要求至少一项；逐题语义由整份校验负责）。 */
const isQuestionnaireAnswerShape = (value: unknown): value is HarnessQuestionnaireAnswer => {
  if (!isRecord(value)) return false
  if (!isBoundedText(value.questionId, HARNESS_QUESTIONNAIRE_LIMITS.id)) return false
  if (value.optionIds !== undefined) {
    if (!Array.isArray(value.optionIds) || value.optionIds.length === 0) return false
    const seen = new Set<string>()
    for (const optionId of value.optionIds) {
      if (!isBoundedText(optionId, HARNESS_QUESTIONNAIRE_LIMITS.id)) return false
      if (seen.has(optionId)) return false
      seen.add(optionId)
    }
  }
  if (value.text !== undefined) {
    if (!isBoundedText(value.text, HARNESS_QUESTIONNAIRE_LIMITS.answer)) return false
  }
  return true
}

/** 单题回答结构守卫：至少提供选项或文本，且各自有界、非空白。 */
const isQuestionnaireAnswer = (value: unknown): value is HarnessQuestionnaireAnswer =>
  isQuestionnaireAnswerShape(value) && (value.optionIds !== undefined || value.text !== undefined)

/**
 * 答复结构守卫（不含题目语义）。
 *
 * 路由层在不知道待答请求时用它区分「结构错误」（400）与「与请求不符」（409）；
 * 题目层面的合法性由宿主按原请求继续校验。
 */
export const isHarnessQuestionnaireReply = (value: unknown): value is HarnessQuestionnaireReply => {
  if (!isRecord(value)) return false
  if (value.status === 'declined') return value.answers === undefined
  if (value.status !== 'answered') return false
  if (!Array.isArray(value.answers)) return false
  if (value.answers.length === 0 || value.answers.length > HARNESS_QUESTIONNAIRE_LIMITS.questions) {
    return false
  }
  const questionIds = new Set<string>()
  for (const answer of value.answers) {
    if (!isQuestionnaireAnswer(answer)) return false
    if (questionIds.has(answer.questionId)) return false
    questionIds.add(answer.questionId)
  }
  return true
}

const optionIdsOf = (answer: HarnessQuestionnaireAnswer): readonly string[] =>
  answer.optionIds ?? []

/**
 * 按原请求校验整份答复；返回错误说明，合法时返回 undefined。
 *
 * 规则（对应产品约定）：每题恰好一次；单选恰一项选项或自由文字；多选
 * 至少一项或文字；开放题只接受文字；选项 ID 必须属于该题。
 */
export const validateQuestionnaireReply = (
  questions: readonly HarnessQuestion[],
  reply: unknown,
): string | undefined => {
  if (!isRecord(reply)) return '答复必须是对象。'
  if (reply.status === 'declined') {
    if (reply.answers !== undefined) return '拒答不应携带答案。'
    return undefined
  }
  if (reply.status !== 'answered') return '答复状态必须是 answered 或 declined。'
  if (!Array.isArray(reply.answers)) return '回答必须是数组。'
  if (reply.answers.length !== questions.length) return '必须恰好回答每一道题一次。'

  const byQuestion = new Map<string, HarnessQuestionnaireAnswer>()
  for (const raw of reply.answers) {
    if (!isRecord(raw) || typeof raw.questionId !== 'string') return '回答缺少题目 ID。'
    if (byQuestion.has(raw.questionId)) return `题目 ${raw.questionId} 被重复回答。`
    const question = questions.find((item) => item.id === raw.questionId)
    if (!question) return `未知题目 ${raw.questionId}。`
    if (!isQuestionnaireAnswerShape(raw)) {
      return `题目 ${raw.questionId} 的回答不完整或超出长度限制。`
    }
    byQuestion.set(raw.questionId, raw)
  }

  for (const question of questions) {
    const answer = byQuestion.get(question.id)
    if (!answer) return `题目 ${question.id} 未回答。`
    const optionIds = optionIdsOf(answer)
    const text = answer.text
    const hasText = typeof text === 'string'
    const optionSet = new Set((question.options ?? []).map((option) => option.id))

    if (question.kind === 'text') {
      // 开放题：只接受文本，不接受选项。
      if (optionIds.length > 0) return `题目 ${question.id} 是开放题，不接受选项。`
      if (!hasText) return `题目 ${question.id} 需要填写文字回答。`
      continue
    }

    for (const optionId of optionIds) {
      if (!optionSet.has(optionId)) return `题目 ${question.id} 的选项 ${optionId} 不存在。`
    }

    if (question.kind === 'single') {
      if (optionIds.length > 1) return `题目 ${question.id} 是单选，只能选一项。`
      if (optionIds.length === 1 && hasText) {
        return `题目 ${question.id} 是单选，选项与自由文字只能二选一。`
      }
      if (optionIds.length === 0 && !hasText) return `题目 ${question.id} 必须选择一项或填写文字。`
      continue
    }
    if (optionIds.length === 0 && !hasText) {
      return `题目 ${question.id} 至少选择一项或填写文字。`
    }
  }
  return undefined
}
