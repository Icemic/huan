/**
 * 会话 Todo 协议守卫：上限、ID 与版本约束。
 *
 * 非法状态必须被整体忽略（不裁剪、不部分采纳），否则模型与 GUI 会看到与
 * 分支不一致的清单。
 */
import { describe, expect, it } from 'vitest'
import { HARNESS_TODO_LIMITS, type HarnessTodoState, isHarnessTodoState } from './todo.js'
import { isThreadSnapshot } from './wire-validation.js'

const state: HarnessTodoState = {
  version: 1,
  nextId: 3,
  tasks: [
    { id: 1, subject: '读协议层', status: 'completed' },
    { id: 2, subject: '接入工具', activeForm: '正在接入工具', status: 'in_progress' },
  ],
}

describe('会话 Todo 状态守卫', () => {
  it('接受空清单与正常清单', () => {
    expect(isHarnessTodoState({ version: 1, nextId: 1, tasks: [] })).toBe(true)
    expect(isHarnessTodoState(state)).toBe(true)
  })

  it('拒绝版本、ID 与列表形状错误', () => {
    expect(isHarnessTodoState({ ...state, version: 2 })).toBe(false)
    expect(isHarnessTodoState({ ...state, nextId: 0 })).toBe(false)
    expect(isHarnessTodoState({ ...state, nextId: 1.5 })).toBe(false)
    expect(isHarnessTodoState({ ...state, tasks: 'x' })).toBe(false)
    // ID 必须小于 nextId 且唯一。
    expect(isHarnessTodoState({ ...state, nextId: 2 })).toBe(false)
    expect(
      isHarnessTodoState({
        version: 1,
        nextId: 3,
        tasks: [
          { id: 1, subject: 'a', status: 'pending' },
          { id: 1, subject: 'b', status: 'pending' },
        ],
      }),
    ).toBe(false)
    expect(
      isHarnessTodoState({
        version: 1,
        nextId: 3,
        tasks: [{ id: 0, subject: 'a', status: 'pending' }],
      }),
    ).toBe(false)
  })

  it('拒绝空白或超长文本、未知状态与非法进行中文案', () => {
    const withTask = (task: unknown) => isHarnessTodoState({ version: 1, nextId: 2, tasks: [task] })
    expect(withTask({ id: 1, subject: '   ', status: 'pending' })).toBe(false)
    expect(
      withTask({ id: 1, subject: 'x'.repeat(HARNESS_TODO_LIMITS.subject + 1), status: 'pending' }),
    ).toBe(false)
    expect(withTask({ id: 1, subject: 'ok', status: 'doing' })).toBe(false)
    expect(withTask({ id: 1, subject: 'ok', status: 'pending', activeForm: '' })).toBe(false)
    expect(
      withTask({
        id: 1,
        subject: 'ok',
        status: 'pending',
        activeForm: 'x'.repeat(HARNESS_TODO_LIMITS.activeForm + 1),
      }),
    ).toBe(false)
  })

  it('拒绝超过总项数上限的清单', () => {
    const tasks = Array.from({ length: HARNESS_TODO_LIMITS.tasks + 1 }, (_, index) => ({
      id: index + 1,
      subject: `任务 ${index + 1}`,
      status: 'pending' as const,
    }))
    expect(isHarnessTodoState({ version: 1, nextId: tasks.length + 1, tasks })).toBe(false)
  })

  it('快照中的 todo 字段按同一守卫校验', () => {
    const metadata = { id: 't1', status: 'idle' }
    expect(isThreadSnapshot({ metadata, messages: [], todo: state })).toBe(true)
    expect(isThreadSnapshot({ metadata, messages: [] })).toBe(true)
    expect(isThreadSnapshot({ metadata, messages: [], todo: { ...state, version: 9 } })).toBe(false)
  })
})
