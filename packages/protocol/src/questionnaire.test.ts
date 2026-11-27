/**
 * GUI 提问工具协议：题目与答复的纯校验。
 *
 * 覆盖结构上限、题内/整组 ID 唯一、题型与选项约束，以及答复与请求的
 * 逐题匹配；全部失败用例都必须不产生部分写入（返回值即结论）。
 */
import { describe, expect, it } from 'vitest'
import {
  HARNESS_QUESTIONNAIRE_LIMITS,
  type HarnessQuestion,
  type HarnessQuestionnaireReply,
  isHarnessQuestionnaireReply,
  isHarnessQuestions,
  validateQuestionnaireReply,
} from './questionnaire.js'
import { isHostUiRequest } from './wire-validation.js'

const single: HarnessQuestion = {
  id: 'scope',
  header: '范围',
  question: '这次改动覆盖哪些模块？',
  kind: 'single',
  options: [
    { id: 'core', label: 'core', description: '运行时与宿主' },
    { id: 'ui', label: 'ui' },
  ],
}

const multi: HarnessQuestion = {
  id: 'checks',
  header: '验证',
  question: '需要运行哪些检查？',
  kind: 'multi',
  options: [
    { id: 'unit', label: '单测' },
    { id: 'types', label: '类型' },
    { id: 'lingui', label: '文案' },
  ],
}

const text: HarnessQuestion = {
  id: 'notes',
  header: '备注',
  question: '还有什么要补充的？',
  kind: 'text',
}

const answered = (
  answers: { questionId: string; optionIds?: string[]; text?: string }[],
): HarnessQuestionnaireReply => ({ status: 'answered', answers })

describe('题目校验', () => {
  it('接受三种题型的合法组合', () => {
    expect(isHarnessQuestions([single, multi, text])).toBe(true)
    expect(
      validateQuestionnaireReply([single], answered([{ questionId: 'scope', optionIds: ['ui'] }])),
    ).toBeUndefined()
  })

  it('拒绝对空/超量/重复题目', () => {
    expect(isHarnessQuestions([])).toBe(false)
    expect(isHarnessQuestions([single, single])).toBe(false)
    expect(
      isHarnessQuestions(
        Array.from({ length: HARNESS_QUESTIONNAIRE_LIMITS.questions + 1 }, (_, index) => ({
          ...text,
          id: `q${index}`,
        })),
      ),
    ).toBe(false)
  })

  it('拒绝空白必填与越界长度', () => {
    expect(isHarnessQuestions([{ ...text, header: '   ' }])).toBe(false)
    expect(isHarnessQuestions([{ ...text, question: '' }])).toBe(false)
    expect(
      isHarnessQuestions([{ ...text, id: 'x'.repeat(HARNESS_QUESTIONNAIRE_LIMITS.id + 1) }]),
    ).toBe(false)
    expect(
      isHarnessQuestions([
        {
          ...single,
          options: [
            { id: 'a', label: 'x'.repeat(HARNESS_QUESTIONNAIRE_LIMITS.label + 1) },
            { id: 'b', label: 'b' },
          ],
        },
      ]),
    ).toBe(false)
    expect(
      isHarnessQuestions([
        {
          ...single,
          options: [
            {
              id: 'a',
              label: 'a',
              description: 'x'.repeat(HARNESS_QUESTIONNAIRE_LIMITS.description + 1),
            },
            { id: 'b', label: 'b' },
          ],
        },
      ]),
    ).toBe(false)
  })

  it('选择题要求 2～4 个唯一选项，开放题不接受选项', () => {
    expect(isHarnessQuestions([{ ...single, options: [{ id: 'a', label: 'a' }] }])).toBe(false)
    expect(
      isHarnessQuestions([
        {
          ...single,
          options: Array.from({ length: HARNESS_QUESTIONNAIRE_LIMITS.options + 1 }, (_, index) => ({
            id: `o${index}`,
            label: `o${index}`,
          })),
        },
      ]),
    ).toBe(false)
    expect(
      isHarnessQuestions([
        {
          ...single,
          options: [
            { id: 'a', label: 'a' },
            { id: 'a', label: 'b' },
          ],
        },
      ]),
    ).toBe(false)
    expect(isHarnessQuestions([{ ...text, options: [{ id: 'a', label: 'a' }] }])).toBe(false)
  })
})

describe('答复校验', () => {
  const questions = [single, multi, text]

  it('接受完整回答与拒答', () => {
    expect(
      validateQuestionnaireReply(questions, {
        status: 'answered',
        answers: [
          { questionId: 'scope', text: '只改协议' },
          { questionId: 'checks', optionIds: ['unit'], text: '另外跑 Lingui' },
          { questionId: 'notes', text: '没有补充' },
        ],
      }),
    ).toBeUndefined()
    expect(validateQuestionnaireReply(questions, { status: 'declined' })).toBeUndefined()
  })

  it('拒绝缺题、重复题与未知题', () => {
    expect(
      validateQuestionnaireReply(questions, {
        status: 'answered',
        answers: [
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'checks', optionIds: ['unit'] },
        ],
      }),
    ).toContain('恰好回答')
    expect(
      validateQuestionnaireReply(questions, {
        status: 'answered',
        answers: [
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'checks', optionIds: ['unit'] },
        ],
      }),
    ).toContain('重复回答')
    expect(
      validateQuestionnaireReply(questions, {
        status: 'answered',
        answers: [
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'checks', optionIds: ['unit'] },
          { questionId: 'other', text: 'x' },
        ],
      }),
    ).toContain('未知题目')
  })

  it('单选取一项或自由文字，二者不能同时给出', () => {
    expect(
      validateQuestionnaireReply(
        [single],
        answered([{ questionId: 'scope', optionIds: ['core', 'ui'] }]),
      ),
    ).toContain('只能选一项')
    expect(
      validateQuestionnaireReply(
        [single],
        answered([{ questionId: 'scope', optionIds: ['ui'], text: '补充' }]),
      ),
    ).toContain('二选一')
    expect(
      validateQuestionnaireReply([single], answered([{ questionId: 'scope', text: '自定义' }])),
    ).toBeUndefined()
    expect(validateQuestionnaireReply([single], answered([{ questionId: 'scope' }]))).toContain(
      '必须选择',
    )
  })

  it('多选至少一项或文字，开放题只接受文字', () => {
    expect(validateQuestionnaireReply([multi], answered([{ questionId: 'checks' }]))).toContain(
      '至少选择',
    )
    expect(
      validateQuestionnaireReply([multi], answered([{ questionId: 'checks', text: '只看类型' }])),
    ).toBeUndefined()
    expect(
      validateQuestionnaireReply([text], answered([{ questionId: 'notes', optionIds: ['unit'] }])),
    ).toContain('不接受选项')
    expect(validateQuestionnaireReply([text], answered([{ questionId: 'notes' }]))).toContain(
      '需要填写',
    )
  })

  it('拒绝不存在的选项与重复选项', () => {
    expect(
      validateQuestionnaireReply(
        [single],
        answered([{ questionId: 'scope', optionIds: ['nope'] }]),
      ),
    ).toContain('不存在')
    expect(
      validateQuestionnaireReply(
        [multi],
        answered([{ questionId: 'checks', optionIds: ['unit', 'unit'] }]),
      ),
    ).toContain('超出长度限制')
  })

  it('拒绝空白与超长文字，以及结构不符的答复', () => {
    expect(
      validateQuestionnaireReply([text], answered([{ questionId: 'notes', text: '   ' }])),
    ).toContain('超出长度限制')
    expect(
      validateQuestionnaireReply(
        [text],
        answered([
          { questionId: 'notes', text: 'x'.repeat(HARNESS_QUESTIONNAIRE_LIMITS.answer + 1) },
        ]),
      ),
    ).toContain('超出长度限制')
    expect(validateQuestionnaireReply([text], { status: 'declined', answers: [] })).toContain(
      '拒答',
    )
    expect(isHarnessQuestionnaireReply({ status: 'declined', answers: [] })).toBe(false)
    expect(isHarnessQuestionnaireReply({ status: 'answered', answers: [] })).toBe(false)
    expect(
      isHarnessQuestionnaireReply({
        status: 'answered',
        answers: [
          { questionId: 'notes', text: 'ok' },
          { questionId: 'notes', text: 'dup' },
        ],
      }),
    ).toBe(false)
  })
})

describe('wire 请求守卫', () => {
  it('接受带题目的问卷请求，拒绝缺少工具关联或题目非法的请求', () => {
    expect(
      isHostUiRequest({
        id: 'r1',
        kind: 'questionnaire',
        title: '确认范围',
        questions: [single],
        toolCallId: 'call_1',
      }),
    ).toBe(true)
    expect(
      isHostUiRequest({
        id: 'r1',
        kind: 'questionnaire',
        title: '确认范围',
        questions: [single],
      }),
    ).toBe(false)
    expect(
      isHostUiRequest({
        id: 'r1',
        kind: 'questionnaire',
        title: '确认范围',
        questions: [{ ...single, options: [] }],
        toolCallId: 'call_1',
      }),
    ).toBe(false)
  })

  it('原有四种请求语义不变', () => {
    expect(isHostUiRequest({ id: 'r1', kind: 'confirm', title: 't', message: 'm' })).toBe(true)
    expect(isHostUiRequest({ id: 'r1', kind: 'select', title: 't', options: ['a'] })).toBe(true)
    expect(isHostUiRequest({ id: 'r1', kind: 'input', title: 't' })).toBe(true)
    expect(isHostUiRequest({ id: 'r1', kind: 'editor', title: 't', prefill: 'x' })).toBe(true)
    expect(isHostUiRequest({ id: 'r1', kind: 'select', title: 't' })).toBe(false)
  })
})
