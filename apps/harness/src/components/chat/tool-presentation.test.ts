import type { HarnessQuestion, HarnessTodoState } from '@huan/protocol'
import { describe, expect, it } from 'vitest'
import {
  bashDetailsOf,
  bashToolInputOf,
  codemodeDetailsOf,
  codemodeResultOf,
  codemodeScriptSummaryOf,
  codemodeToolInputOf,
  commandSummaryOf,
  editDetailsOf,
  editToolInputOf,
  findDetailsOf,
  findLimitTextOf,
  findOptionsSummaryOf,
  findResultOf,
  findToolInputOf,
  grepDetailsOf,
  grepLimitTextOf,
  grepOptionsSummaryOf,
  grepResultOf,
  grepToolInputOf,
  isShellFailureExit,
  isShellSuccessExit,
  lineCountOf,
  lsDetailsOf,
  lsLimitSummaryOf,
  lsLimitTextOf,
  lsListingOf,
  lsTargetOf,
  lsToolInputOf,
  otherArgumentsOf,
  questionnaireSummaryOf,
  questionnaireToolDetailsOf,
  questionnaireToolInputOf,
  questionnaireToolTitleOf,
  readDetailsOf,
  readRangeDetailOf,
  readRangeSummaryOf,
  readToolInputOf,
  searchScopeSummaryOf,
  shellExitLabelOf,
  shellPlainText,
  todoSummaryOf,
  todoToolDetailsOf,
  todoToolInputOf,
  todoToolTitleOf,
  toolSearchDetailsOf,
  toolSearchResultOf,
  toolSearchToolInputOf,
  truncationTextOf,
  writeToolInputOf,
} from './tool-presentation'

describe('read 参数与范围', () => {
  it('只把请求范围写进标题与展开信息', () => {
    const input = readToolInputOf({ path: 'src/app.tsx', offset: 20, limit: 61 })
    expect(input).toEqual({ path: 'src/app.tsx', offset: 20, limit: 61 })
    if (!input) throw new Error('read 参数应有效')
    expect(readRangeSummaryOf(input)).toBe('20–80 行')
    expect(readRangeDetailOf(input)).toBe('起始行 20 · 最多 61 行')
  })

  it('分别处理只有 offset 或只有 limit 的请求', () => {
    const offsetOnly = readToolInputOf({ path: 'a.ts', offset: 3 })
    const limitOnly = readToolInputOf({ path: 'a.ts', limit: 5 })
    if (!offsetOnly || !limitOnly) throw new Error('read 参数应有效')
    expect(readRangeSummaryOf(offsetOnly)).toBe('从第3行')
    expect(readRangeDetailOf(offsetOnly)).toBe('起始行 3')
    expect(readRangeSummaryOf(limitOnly)).toBe('前5行')
    expect(readRangeDetailOf(limitOnly)).toBe('最多 5 行')
    expect(readRangeSummaryOf({ path: 'a.ts' })).toBeUndefined()
  })

  it('offset 0 按首行展示，limit 0 不生成逆序范围', () => {
    const atStart = readToolInputOf({ path: 'a.ts', offset: 0 })
    const startWithLimit = readToolInputOf({ path: 'a.ts', offset: 0, limit: 5 })
    const zeroLimit = readToolInputOf({ path: 'a.ts', offset: 0, limit: 0 })
    const zeroLimitOnly = readToolInputOf({ path: 'a.ts', limit: 0 })
    const zeroLimitLater = readToolInputOf({ path: 'a.ts', offset: 20, limit: 0 })
    if (!atStart || !startWithLimit || !zeroLimit || !zeroLimitOnly || !zeroLimitLater) {
      throw new Error('read 参数应有效')
    }
    expect(readRangeSummaryOf(atStart)).toBe('从第1行')
    expect(readRangeDetailOf(atStart)).toBe('起始行 1（offset: 0）')
    expect(readRangeSummaryOf(startWithLimit)).toBe('1–5 行')
    expect(readRangeDetailOf(startWithLimit)).toBe('起始行 1（offset: 0） · 最多 5 行')
    expect(readRangeSummaryOf(zeroLimit)).toBe('最多 0 行')
    expect(readRangeDetailOf(zeroLimit)).toBe('起始行 1（offset: 0） · 最多 0 行')
    expect(readRangeSummaryOf(zeroLimitOnly)).toBe('最多 0 行')
    expect(readRangeDetailOf(zeroLimitOnly)).toBe('最多 0 行')
    expect(readRangeSummaryOf(zeroLimitLater)).toBe('最多 0 行')
    expect(readRangeDetailOf(zeroLimitLater)).toBe('起始行 20 · 最多 0 行')
  })

  it('path 不可读才整体回退，非法可选值仅留在其他参数', () => {
    expect(readToolInputOf({ path: '', offset: 1 })).toBeUndefined()
    expect(readToolInputOf({ offset: 1 })).toBeUndefined()
    expect(readToolInputOf({ path: 'a.ts', offset: -1 })).toEqual({ path: 'a.ts' })
    expect(readToolInputOf({ path: 'a.ts', offset: 1.5 })).toEqual({ path: 'a.ts' })
    expect(readToolInputOf({ path: 'a.ts', offset: '1' })).toEqual({ path: 'a.ts' })
    expect(readToolInputOf({ path: 'a.ts', limit: -1 })).toEqual({ path: 'a.ts' })
    expect(readToolInputOf({ path: 'a.ts', limit: 1.5 })).toEqual({ path: 'a.ts' })
    expect(readToolInputOf({ path: 'a.ts', limit: '0' })).toEqual({ path: 'a.ts' })
    expect(otherArgumentsOf({ path: 'a.ts', offset: 1, marker: true }, 'read')).toEqual({
      marker: true,
    })
    expect(otherArgumentsOf({ path: 'a.ts', offset: -1, marker: true }, 'read')).toEqual({
      offset: -1,
      marker: true,
    })
    expect(otherArgumentsOf({ path: 'a.ts', limit: '0' }, 'read')).toEqual({ limit: '0' })
    expect(otherArgumentsOf({ path: 'a.ts' }, 'read')).toBeUndefined()
  })

  it('接受非负整数，null 不进入模型但保留为其他参数', () => {
    expect(readToolInputOf({ path: 'a.ts', offset: 0 })).toEqual({ path: 'a.ts', offset: 0 })
    expect(readToolInputOf({ path: 'a.ts', offset: 0, limit: 0 })).toEqual({
      path: 'a.ts',
      offset: 0,
      limit: 0,
    })
    expect(readToolInputOf({ path: 'a.ts', offset: null, limit: null })).toEqual({
      path: 'a.ts',
    })
    expect(readToolInputOf({ path: 'a.ts', offset: undefined, limit: 2 })).toEqual({
      path: 'a.ts',
      limit: 2,
    })
    expect(
      otherArgumentsOf({ path: 'a.ts', offset: null, limit: null, marker: true }, 'read'),
    ).toEqual({ offset: null, limit: null, marker: true })
    expect(otherArgumentsOf({ path: 'a.ts', offset: null, limit: 3 }, 'read')).toEqual({
      offset: null,
    })
  })
})

describe('write 行数与 edit 段数', () => {
  it('空内容为 0 行，末尾单个换行不多算，内部空行保留', () => {
    expect(lineCountOf('')).toBe(0)
    expect(lineCountOf('a')).toBe(1)
    expect(lineCountOf('a\n')).toBe(1)
    expect(lineCountOf('a\nb\n')).toBe(2)
    expect(lineCountOf('a\n\n')).toBe(2)
    expect(lineCountOf('\n')).toBe(1)
  })

  it('write 允许明确空内容', () => {
    expect(writeToolInputOf({ path: 'a.ts', content: '' })).toEqual({
      path: 'a.ts',
      content: '',
    })
    expect(writeToolInputOf({ path: 'a.ts' })).toBeUndefined()
    expect(writeToolInputOf({ path: 'a.ts', content: null })).toBeUndefined()
    expect(writeToolInputOf({ path: null, content: '' })).toBeUndefined()
    expect(writeToolInputOf({ content: '' })).toBeUndefined()
  })

  it('edit 优先 edits[]，兼容历史单段形状', () => {
    const multi = editToolInputOf({
      path: 'a.ts',
      edits: [
        { oldText: 'old-1', newText: 'new-1' },
        { oldText: 'old-2', newText: 'new-2' },
      ],
    })
    expect(multi?.segments).toHaveLength(2)
    expect(editToolInputOf({ path: 'a.ts', oldText: 'old', newText: 'new' })?.segments).toEqual([
      { oldText: 'old', newText: 'new' },
    ])
    expect(editToolInputOf({ path: 'a.ts', edits: [{ oldText: 'old' }] })).toBeUndefined()
    expect(editToolInputOf({ path: 'a.ts', edits: [] })).toBeUndefined()
  })

  it('识别单对象、JSON 对象/数组，并追加完整历史段', () => {
    const single = editToolInputOf({ path: 'a.ts', edits: { oldText: 'a', newText: 'b' } })
    const jsonSingle = editToolInputOf({
      path: 'a.ts',
      edits: '{"oldText":"a","newText":"b"}',
    })
    const jsonArray = editToolInputOf({
      path: 'a.ts',
      edits: '[{"oldText":"a","newText":"b"},{"oldText":"c","newText":"d"}]',
    })
    expect(single?.segments).toEqual([{ oldText: 'a', newText: 'b' }])
    expect(jsonSingle?.segments).toEqual([{ oldText: 'a', newText: 'b' }])
    expect(jsonArray?.segments).toEqual([
      { oldText: 'a', newText: 'b' },
      { oldText: 'c', newText: 'd' },
    ])

    const args = {
      path: 'a.ts',
      edits: [{ oldText: 'a', newText: 'b' }],
      oldText: 'legacy-old',
      newText: 'legacy-new',
    }
    const snapshot = structuredClone(args)
    expect(editToolInputOf(args)?.segments).toEqual([
      { oldText: 'a', newText: 'b' },
      { oldText: 'legacy-old', newText: 'legacy-new' },
    ])
    expect(args).toEqual(snapshot)
    expect(
      editToolInputOf({ path: 'a.ts', edits: [], oldText: 'only', newText: 'legacy' })?.segments,
    ).toEqual([{ oldText: 'only', newText: 'legacy' }])
    expect(
      editToolInputOf({ path: 'a.ts', edits: 'not json', oldText: 'only', newText: 'legacy' })
        ?.segments,
    ).toEqual([{ oldText: 'only', newText: 'legacy' }])
    expect(
      editToolInputOf({
        path: 'a.ts',
        edits: { oldText: 'a', newText: 'b' },
        oldText: 'legacy-old',
        newText: 'legacy-new',
      })?.segments,
    ).toEqual([
      { oldText: 'a', newText: 'b' },
      { oldText: 'legacy-old', newText: 'legacy-new' },
    ])
    expect(
      editToolInputOf({
        path: 'a.ts',
        edits: '[{"oldText":"a","newText":"b"}]',
        oldText: 'legacy-old',
        newText: 'legacy-new',
      })?.segments,
    ).toEqual([
      { oldText: 'a', newText: 'b' },
      { oldText: 'legacy-old', newText: 'legacy-new' },
    ])
    expect(
      editToolInputOf({
        path: 'a.ts',
        edits: { oldText: 'a' },
        oldText: 'only',
        newText: 'legacy',
      })?.segments,
    ).toEqual([{ oldText: 'only', newText: 'legacy' }])
  })

  it('畸形数组整体回退，无 legacy 的解析失败也回退', () => {
    expect(
      editToolInputOf({
        path: 'a.ts',
        edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c' }],
      }),
    ).toBeUndefined()
    expect(editToolInputOf({ path: 'a.ts', edits: [null] })).toBeUndefined()
    expect(editToolInputOf({ path: 'a.ts', edits: 'not json' })).toBeUndefined()
    expect(editToolInputOf({ path: 'a.ts', edits: '{"oldText":"a"}' })).toBeUndefined()
    expect(
      editToolInputOf({
        path: 'a.ts',
        edits: [{ oldText: 'a', newText: 'b' }, null],
        oldText: 'legacy',
        newText: 'legacy-new',
      }),
    ).toBeUndefined()
  })

  it('删除与空 old/new 仍是完整替换段', () => {
    expect(
      editToolInputOf({ path: 'a.ts', edits: [{ oldText: 'a', newText: '' }] })?.segments,
    ).toEqual([{ oldText: 'a', newText: '' }])
    expect(
      editToolInputOf({ path: 'a.ts', edits: [{ oldText: '', newText: 'b' }] })?.segments,
    ).toEqual([{ oldText: '', newText: 'b' }])
  })
})

describe('命令摘要与 Shell 状态', () => {
  it('多行命令只显示第一行并追加省略号', () => {
    expect(commandSummaryOf('pnpm typecheck')).toBe('pnpm typecheck')
    expect(commandSummaryOf('echo a\necho b')).toBe('echo a…')
    expect(commandSummaryOf('echo a\n')).toBe('echo a…')
  })

  it('退出码与取消按状态给出唯一标题文案', () => {
    expect(shellExitLabelOf(0, false)).toBe('退出码 0')
    expect(shellExitLabelOf(1, false)).toBe('退出码 1')
    expect(shellExitLabelOf(undefined, false)).toBe('退出码未知')
    expect(shellExitLabelOf(undefined, true)).toBe('已取消')
    expect(isShellSuccessExit(0, false)).toBe(true)
    expect(isShellSuccessExit(0, true)).toBe(false)
    expect(isShellFailureExit(1, false)).toBe(true)
    expect(isShellFailureExit(undefined, false)).toBe(false)
    expect(isShellFailureExit(1, true)).toBe(false)
  })

  it('bash 参数保留合法 timeout，非法值不进入模型', () => {
    expect(bashToolInputOf({ command: 'ls', timeout: 60 })).toEqual({
      command: 'ls',
      timeout: 60,
    })
    expect(bashToolInputOf({ command: 'ls' })).toEqual({ command: 'ls' })
    expect(bashToolInputOf({ command: 'ls', timeout: 0 })).toEqual({ command: 'ls' })
    expect(bashToolInputOf({ command: 'ls', timeout: -1 })).toEqual({ command: 'ls' })
    expect(bashToolInputOf({ command: 'ls', timeout: Number.NaN })).toEqual({ command: 'ls' })
    expect(bashToolInputOf({ command: 'ls', timeout: Number.POSITIVE_INFINITY })).toEqual({
      command: 'ls',
    })
    expect(bashToolInputOf({ command: 'ls', timeout: '60' })).toEqual({ command: 'ls' })
    expect(otherArgumentsOf({ command: 'ls', timeout: 0 }, 'bash')).toEqual({ timeout: 0 })
    expect(otherArgumentsOf({ command: 'ls', timeout: '60' }, 'bash')).toEqual({ timeout: '60' })
  })

  it('bash 允许空命令，非法 timeout 不进入模型但保留原值', () => {
    expect(bashToolInputOf({ command: '' })).toEqual({ command: '' })
    expect(bashToolInputOf({ command: '', timeout: null })).toEqual({ command: '' })
    expect(bashToolInputOf({ command: null })).toBeUndefined()
    expect(bashToolInputOf({ command: '', timeout: -1 })).toEqual({ command: '' })
    expect(otherArgumentsOf({ command: 'ls', timeout: null, marker: true }, 'bash')).toEqual({
      timeout: null,
      marker: true,
    })
    expect(otherArgumentsOf({ command: '', timeout: -1 }, 'bash')).toEqual({ timeout: -1 })
  })
})

describe('ls 目录列表', () => {
  it('path 可省略，limit 只在非负整数时进入展示模型', () => {
    expect(lsToolInputOf({ path: 'src', limit: 20 })).toEqual({ path: 'src', limit: 20 })
    expect(lsToolInputOf({})).toEqual({})
    expect(lsToolInputOf({ limit: 0 })).toEqual({ limit: 0 })
    expect(lsToolInputOf({ path: 'src', limit: -1 })).toEqual({ path: 'src' })
    expect(lsToolInputOf({ path: 'src', limit: 1.5 })).toEqual({ path: 'src' })
    expect(lsToolInputOf({ path: 'src', limit: '20' })).toEqual({ path: 'src' })
    expect(lsToolInputOf({ path: 'src', limit: null })).toEqual({ path: 'src' })
    // path 显式给出但不可读时整体回退到通用展示。
    expect(lsToolInputOf({ path: '' })).toBeUndefined()
    expect(lsToolInputOf({ path: 42 })).toBeUndefined()
    expect(lsToolInputOf({ path: null })).toBeUndefined()
  })

  it('标题用 "." 代替省略的路径，limit 作为元数据', () => {
    expect(lsTargetOf({ path: 'src/app' })).toBe('src/app')
    expect(lsTargetOf({})).toBe('.')
    expect(lsLimitSummaryOf({ limit: 20 })).toBe('最多 20 项')
    expect(lsLimitSummaryOf({ limit: 0 })).toBe('最多 0 项')
    expect(lsLimitSummaryOf({ path: 'src' })).toBeUndefined()
  })

  it('按行拆分条目，末尾提示与空目录哨兵都不算条目', () => {
    expect(lsListingOf('.env\nsrc/\nREADME.md')).toEqual({
      entries: ['.env', 'src/', 'README.md'],
      empty: false,
      notices: [],
    })
    expect(lsListingOf('a.ts\nsrc/\n\n[2 entries limit reached. Use limit=4 for more]')).toEqual({
      entries: ['a.ts', 'src/'],
      empty: false,
      notices: ['2 entries limit reached. Use limit=4 for more'],
    })
    expect(lsListingOf('(empty directory)')).toEqual({ entries: [], empty: true, notices: [] })
    expect(lsListingOf('(empty directory)\n')).toEqual({ entries: [], empty: true, notices: [] })
    expect(lsListingOf('')).toEqual({ entries: [], empty: true, notices: [] })
    expect(lsListingOf(undefined)).toEqual({ entries: [], empty: true, notices: [] })
    // 只有 SDK 提示行才从条目中剔除；同为方括号包裹的目录项名仍是条目。
    expect(lsListingOf('a.ts\n[bracket].ts')).toEqual({
      entries: ['a.ts', '[bracket].ts'],
      empty: false,
      notices: [],
    })
    // ANSI 残留不影响条目文本。
    expect(lsListingOf('\u001b[32ma.ts\u001b[0m').entries).toEqual(['a.ts'])
  })

  it('详情优先使用结构化上限与截断，原始值保留在其他详情', () => {
    const truncation = {
      truncated: true,
      truncatedBy: 'bytes',
      outputLines: 2,
      outputBytes: 2048,
      totalBytes: 10240,
      maxBytes: 51200,
    }
    const details = lsDetailsOf({ entryLimitReached: 20, truncation, marker: 1 })
    expect(details).toEqual({
      entryLimitReached: 20,
      truncation: '已显示 2 行 · 2.0 KB/10 KB · 上限 50 KB',
      other: { marker: 1, truncation },
    })
    expect(lsDetailsOf(undefined)).toEqual({})
    expect(lsDetailsOf(null)).toEqual({ other: null })
    expect(lsDetailsOf('bad')).toEqual({ other: 'bad' })
    // 非法上限值不进入专门字段，但仍可查。
    expect(lsDetailsOf({ entryLimitReached: '20' })).toEqual({
      other: { entryLimitReached: '20' },
    })
    expect(lsDetailsOf({ truncation: { truncated: false } }).other).toEqual({
      truncation: { truncated: false },
    })
  })

  it('上限提示只用一种来源，详情缺失时回落到输出提示', () => {
    const notices = ['2 entries limit reached. Use limit=4 for more']
    expect(lsLimitTextOf({ entryLimitReached: 2 }, notices)).toBe(
      '已达 2 项上限，调大 limit 可查看更多',
    )
    expect(
      lsLimitTextOf({ entryLimitReached: 2, truncation: '已显示 2/9 行 · 上限 9 行' }, notices),
    ).toBe('已达 2 项上限，调大 limit 可查看更多 · 已显示 2/9 行 · 上限 9 行')
    expect(lsLimitTextOf({}, notices)).toBe(notices[0])
    expect(lsLimitTextOf({}, [])).toBeUndefined()
  })

  it('其他参数只保留未进入展示模型的字段', () => {
    expect(otherArgumentsOf({ path: 'src', limit: 20, marker: true }, 'ls')).toEqual({
      marker: true,
    })
    expect(otherArgumentsOf({ path: 'src' }, 'ls')).toBeUndefined()
    expect(otherArgumentsOf({}, 'ls')).toBeUndefined()
    expect(otherArgumentsOf({ limit: -1 }, 'ls')).toEqual({ limit: -1 })
    expect(otherArgumentsOf({ path: 42 }, 'ls')).toEqual({ path: 42 })
  })
})

describe('grep 参数与匹配结果', () => {
  it('pattern 必读，path 不可读时整体回退，其余选项非法只留在其他参数', () => {
    expect(grepToolInputOf({ pattern: 'TODO' })).toEqual({ pattern: 'TODO' })
    expect(
      grepToolInputOf({
        pattern: 'TODO',
        path: 'src',
        glob: '*.ts',
        ignoreCase: true,
        literal: false,
        context: 2,
        limit: 20,
      }),
    ).toEqual({
      pattern: 'TODO',
      path: 'src',
      glob: '*.ts',
      ignoreCase: true,
      literal: false,
      context: 2,
      limit: 20,
    })
    // context 0 与默认一致但仍保留；limit 0 与 SDK 实际取值不一致，不进模型。
    expect(grepToolInputOf({ pattern: 'p', context: 0, limit: 0 })).toEqual({
      pattern: 'p',
      context: 0,
    })
    expect(grepToolInputOf({ pattern: 'p', limit: -1, glob: '' })).toEqual({ pattern: 'p' })
    expect(grepToolInputOf({ pattern: 'p', limit: 1.5, context: -1 })).toEqual({ pattern: 'p' })
    expect(grepToolInputOf({ pattern: 'p', ignoreCase: 'yes' })).toEqual({ pattern: 'p' })
    expect(grepToolInputOf({ pattern: '' })).toEqual({ pattern: '' })
    expect(grepToolInputOf({ pattern: 42 })).toBeUndefined()
    expect(grepToolInputOf({ pattern: 'p', path: '' })).toEqual({ pattern: 'p', path: '' })
    expect(grepToolInputOf({ pattern: 'p', path: 42 })).toBeUndefined()
  })

  it('参数摘要只包含会改变搜索行为的显式选项', () => {
    expect(
      grepOptionsSummaryOf({
        pattern: 'TODO',
        path: 'src',
        glob: '*.ts',
        ignoreCase: true,
        literal: true,
        context: 2,
        limit: 20,
      }),
    ).toBe('路径 src · glob *.ts · 忽略大小写 · 字面量 · 上下文 2 行 · 最多 20 条匹配')
    // 显式 false 与默认一致，不值得占一行摘要。
    expect(
      grepOptionsSummaryOf({ pattern: 'p', ignoreCase: false, literal: false }),
    ).toBeUndefined()
    expect(grepOptionsSummaryOf({ pattern: 'p', context: 0 })).toBeUndefined()
    expect(grepOptionsSummaryOf({ pattern: 'p', limit: 10 })).toBe('最多 10 条匹配')
    expect(searchScopeSummaryOf('src')).toBe('src')
    expect(searchScopeSummaryOf(undefined)).toBeUndefined()
    expect(searchScopeSummaryOf('.')).toBeUndefined()
  })

  it('无上下文时逐行拆分匹配行，路径与文本分别保留', () => {
    const result = grepResultOf(
      'src/a.ts:3: const a = 1\nsrc/b.ts:9: time: 12:30\nlib/c.ts:1: arr[0]',
    )
    expect(result).toEqual({
      files: [
        { path: 'src/a.ts', lines: [{ line: 3, text: 'const a = 1', kind: 'match' }] },
        { path: 'src/b.ts', lines: [{ line: 9, text: 'time: 12:30', kind: 'match' }] },
        { path: 'lib/c.ts', lines: [{ line: 1, text: 'arr[0]', kind: 'match' }] },
      ],
      matchCount: 3,
      unparsed: [],
      notices: [],
      empty: false,
    })
  })

  it('上下文行按所属路径解析，重叠块去重且匹配行优先', () => {
    // SDK 为每个匹配单独输出一个块，context: 2 时相邻匹配的上下文会重叠。
    const output = [
      'src/a.ts-1- a',
      'src/a.ts-2- b',
      'src/a.ts:3: TODO1',
      'src/a.ts-4- c',
      'src/a.ts-5- e',
      'src/a.ts-3- TODO1',
      'src/a.ts-4- c',
      'src/a.ts:5: TODO2',
      'src/a.ts-6- f -12- g',
    ].join('\n')
    const result = grepResultOf(output)
    expect(result.matchCount).toBe(2)
    expect(result.files).toEqual([
      {
        path: 'src/a.ts',
        lines: [
          { line: 1, text: 'a', kind: 'context' },
          { line: 2, text: 'b', kind: 'context' },
          { line: 3, text: 'TODO1', kind: 'match' },
          { line: 4, text: 'c', kind: 'context' },
          { line: 5, text: 'TODO2', kind: 'match' },
          { line: 6, text: 'f -12- g', kind: 'context' },
        ],
      },
    ])
  })

  it('多个文件的前置上下文行归属各自的匹配块', () => {
    // 每个块的首行是上下文行，此时还不知道所属文件，需要等匹配行出现。
    const result = grepResultOf(
      ['src/a.ts-1- first', 'src/a.ts:2: hit', 'src/b.ts-4- ctx', 'src/b.ts:5: hit'].join('\n'),
    )
    expect(result.matchCount).toBe(2)
    expect(result.unparsed).toEqual([])
    expect(result.files).toEqual([
      {
        path: 'src/a.ts',
        lines: [
          { line: 1, text: 'first', kind: 'context' },
          { line: 2, text: 'hit', kind: 'match' },
        ],
      },
      {
        path: 'src/b.ts',
        lines: [
          { line: 4, text: 'ctx', kind: 'context' },
          { line: 5, text: 'hit', kind: 'match' },
        ],
      },
    ])
  })

  it('同文件不同匹配保持行号顺序，空文本保留为空', () => {
    const result = grepResultOf('a.ts:9: nine\na.ts:2: \na.ts:5: five')
    const file = result.files[0]
    if (file?.path !== 'a.ts') throw new Error('应识别同一个文件')
    expect(file.lines).toEqual([
      { line: 2, text: '', kind: 'match' },
      { line: 5, text: 'five', kind: 'match' },
      { line: 9, text: 'nine', kind: 'match' },
    ])
  })

  it('末尾提示块单独拆出，空结果哨兵与无法识别的行不丢失', () => {
    const result = grepResultOf(
      'src/a.ts:3: hit\n\n[100 matches limit reached. Use limit=200 for more]',
    )
    expect(result.matchCount).toBe(1)
    expect(result.notices).toEqual(['100 matches limit reached. Use limit=200 for more'])
    // 空行加方括号行才当作提示；文本里出现的方括号仍属于结果。
    expect(grepResultOf('a.ts:1: [x]').notices).toEqual([])
    expect(grepResultOf('No matches found')).toEqual({
      files: [],
      matchCount: 0,
      unparsed: [],
      notices: [],
      empty: true,
    })
    expect(grepResultOf(undefined).empty).toBe(true)
    expect(grepResultOf('').empty).toBe(true)
    const mixed = grepResultOf('\u001b[32msrc/a.ts:3: hit\u001b[0m\n(unable to read file)')
    expect(mixed.files[0]?.path).toBe('src/a.ts')
    expect(mixed.unparsed).toEqual(['(unable to read file)'])
    expect(mixed.empty).toBe(false)
  })

  it('详情优先展示上限、字节截断与行截断，原始值仍在其他详情', () => {
    const truncation = {
      truncated: true,
      truncatedBy: 'bytes',
      outputLines: 40,
      outputBytes: 2048,
      totalBytes: 10240,
      maxBytes: 51200,
    }
    const details = grepDetailsOf({
      matchLimitReached: 100,
      truncation,
      linesTruncated: true,
      vendor: 'grep',
    })
    expect(details).toEqual({
      matchLimitReached: 100,
      truncation: '已显示 40 行 · 2.0 KB/10 KB · 上限 50 KB',
      linesTruncated: true,
      other: { vendor: 'grep', truncation },
    })
    expect(grepLimitTextOf(details, [])).toBe(
      '已达 100 条匹配上限，调大 limit 可查看更多 · 已显示 40 行 · 2.0 KB/10 KB · 上限 50 KB · 部分匹配行已截断，用 read 查看完整内容',
    )
    // 非法上限值或非 true 的行截断标记只留在其他详情。
    expect(grepDetailsOf({ matchLimitReached: '100', linesTruncated: false })).toEqual({
      other: { matchLimitReached: '100', linesTruncated: false },
    })
    expect(grepDetailsOf(undefined)).toEqual({})
    expect(grepDetailsOf(null)).toEqual({ other: null })
    // 详情缺失时才回落到 SDK 输出提示。
    expect(grepLimitTextOf({}, ['100 matches limit reached'])).toBe('100 matches limit reached')
    expect(grepLimitTextOf({}, [])).toBeUndefined()
    expect(otherArgumentsOf({ pattern: 'p', limit: 10, path: 'src', marker: 1 }, 'grep')).toEqual({
      marker: 1,
    })
    expect(otherArgumentsOf({ pattern: 'p', limit: 0, context: -1 }, 'grep')).toEqual({
      limit: 0,
      context: -1,
    })
    expect(otherArgumentsOf({ pattern: 'p', ignoreCase: false }, 'grep')).toBeUndefined()
  })
})

describe('find 参数与文件结果', () => {
  it('pattern 必读，path 不可读时整体回退，limit 只接受正整数', () => {
    expect(findToolInputOf({ pattern: '*.ts' })).toEqual({ pattern: '*.ts' })
    expect(findToolInputOf({ pattern: '*.ts', path: 'src', limit: 50 })).toEqual({
      pattern: '*.ts',
      path: 'src',
      limit: 50,
    })
    expect(findToolInputOf({ pattern: '*.ts', limit: 0 })).toEqual({ pattern: '*.ts' })
    expect(findToolInputOf({ pattern: '*.ts', limit: -1, path: '' })).toEqual({
      pattern: '*.ts',
      path: '',
    })
    expect(findToolInputOf({ pattern: 42 })).toBeUndefined()
  })

  it('参数摘要与标题范围只展示显式值', () => {
    expect(findOptionsSummaryOf({ pattern: '*.ts', path: 'src', limit: 20 })).toBe(
      '路径 src · 最多 20 个结果',
    )
    expect(findOptionsSummaryOf({ pattern: '*.ts' })).toBeUndefined()
    expect(otherArgumentsOf({ pattern: '*.ts', path: 'src', marker: true }, 'find')).toEqual({
      marker: true,
    })
    expect(otherArgumentsOf({ pattern: '*.ts', limit: '20' }, 'find')).toEqual({ limit: '20' })
  })

  it('按行拆分相对路径，目录尾巴与重复路径归一', () => {
    const result = findResultOf('src/a.ts\nsrc/nested/\nsrc/a.ts\n\n[1000 results limit reached]')
    expect(result).toEqual({
      paths: ['src/a.ts', 'src/nested/', 'src/a.ts'],
      notices: ['1000 results limit reached'],
      empty: false,
    })
    expect(findResultOf('No files found matching pattern')).toEqual({
      paths: [],
      notices: [],
      empty: true,
    })
    // 去重/修剪会篡改 SDK 输出的路径，保留原始行序与空白。
    expect(findResultOf(' path.ts \n path.ts \n').paths).toEqual([' path.ts ', ' path.ts '])
    // 不存在末尾空行时，方括号行仍是结果路径而不是提示。
    expect(findResultOf('a.ts\n[x]').notices).toEqual([])
    expect(findResultOf(undefined).empty).toBe(true)
  })

  it('详情优先展示结果上限与字节截断，原始值保留', () => {
    const truncation = {
      truncated: true,
      truncatedBy: 'bytes',
      outputLines: 12,
      outputBytes: 4096,
      totalBytes: 8192,
      maxBytes: 51200,
    }
    const details = findDetailsOf({ resultLimitReached: 1000, truncation, marker: 1 })
    expect(details).toEqual({
      resultLimitReached: 1000,
      truncation: '已显示 12 行 · 4.0 KB/8.0 KB · 上限 50 KB',
      other: { marker: 1, truncation },
    })
    expect(findLimitTextOf(details, [])).toBe(
      '已达 1000 个结果上限，调大 limit 可查看更多 · 已显示 12 行 · 4.0 KB/8.0 KB · 上限 50 KB',
    )
    expect(findDetailsOf({ resultLimitReached: 0 })).toEqual({
      other: { resultLimitReached: 0 },
    })
    expect(findLimitTextOf({}, ['1000 results limit reached'])).toBe('1000 results limit reached')
    expect(findLimitTextOf({}, [])).toBeUndefined()
  })
})

describe('终端复制文本', () => {
  it('剥除前景、背景、字体与光标控制序列', () => {
    expect(shellPlainText('\u001b[31m红\u001b[0m \u001b[1;48;2;1;2;3m背景\u001b[0m')).toBe(
      '红 背景',
    )
    expect(shellPlainText('\u001b[2K\u001b[1Gprogress')).toBe('progress')
  })

  it('剥除 OSC 超链接但保留显示文本与换行', () => {
    expect(
      shellPlainText('a\u001b]8;;https://example.com\u0007链接\u001b]8;;\u0007b\n\t结束'),
    ).toBe('a链接b\n\t结束')
  })

  it('普通文本、命令与不完整控制序列原样保留', () => {
    expect(shellPlainText('echo [31m\npath\\file')).toBe('echo [31m\npath\\file')
  })
})

describe('工具详情映射', () => {
  it('edit 优先 patch，diff 仍进入其他详情', () => {
    const details = editDetailsOf({
      patch: '--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b',
      diff: '+1 b',
      firstChangedLine: 4,
      extra: { note: true },
    })
    expect(details.diff).toBe('--- a\n+++ b\n@@ -1 +1 @@\n-a\n+b')
    expect(details.firstChangedLine).toBe(4)
    expect(details.other).toMatchObject({
      diff: '+1 b',
      extra: { note: true },
    })
  })

  it('edit 缺少 patch 时使用 diff，空 patch 不冒充差异', () => {
    expect(editDetailsOf({ diff: '+1 b' }).diff).toBe('+1 b')
    expect(editDetailsOf({ patch: '   ', diff: '+1 b' }).diff).toBe('+1 b')
    expect(editDetailsOf({ patch: '   ' }).diff).toBeUndefined()
    expect(editDetailsOf({ diff: '+1 b' }).other).toBeUndefined()
  })

  it('edit details 的空值、空 patch 与非法首行仍可查', () => {
    expect(editDetailsOf(undefined)).toEqual({})
    expect(editDetailsOf(null)).toEqual({ other: null })
    expect(editDetailsOf('bad')).toEqual({ other: 'bad' })
    expect(editDetailsOf({ patch: '' })).toEqual({ other: { patch: '' } })
    expect(editDetailsOf({ patch: '   ', firstChangedLine: 2, marker: true })).toEqual({
      other: { patch: '   ', firstChangedLine: 2, marker: true },
    })
    expect(editDetailsOf({ diff: '+1 b', firstChangedLine: 0 })).toEqual({
      diff: '+1 b',
      other: { firstChangedLine: 0 },
    })
    expect(editDetailsOf({ diff: '+1 b', firstChangedLine: 3 })).toEqual({
      diff: '+1 b',
      firstChangedLine: 3,
    })
  })

  it('失败时不将旧差异当结果展示，原始详情仍保留', () => {
    const original = { patch: 'patch', diff: '+1 b', firstChangedLine: 2, marker: true }
    expect(editDetailsOf(original, { showDiff: false })).toEqual({ other: original })
  })

  it('read 与 bash 的截断和完整输出路径专门展示，其余字段保留', () => {
    const truncation = {
      truncated: true,
      truncatedBy: 'lines',
      outputLines: 10,
      totalLines: 100,
      maxLines: 10,
      maxBytes: 51200,
      lastLinePartial: false,
    }
    expect(truncationTextOf(truncation)).toBe('已显示 10/100 行 · 上限 10 行')
    expect(readDetailsOf({ truncation, marker: 1 })).toMatchObject({
      truncation: '已显示 10/100 行 · 上限 10 行',
      other: { marker: 1 },
    })
    expect(
      bashDetailsOf({
        truncation: {
          truncated: true,
          truncatedBy: 'bytes',
          outputLines: 3,
          outputBytes: 2048,
          totalBytes: 10240,
          maxBytes: 51200,
        },
        fullOutputPath: '/tmp/pi-bash.log',
        marker: 2,
      }),
    ).toEqual({
      truncation: '已显示 3 行 · 2.0 KB/10 KB · 上限 50 KB',
      fullOutputPath: '/tmp/pi-bash.log',
      other: {
        marker: 2,
        truncation: {
          truncated: true,
          truncatedBy: 'bytes',
          outputLines: 3,
          outputBytes: 2048,
          totalBytes: 10240,
          maxBytes: 51200,
        },
      },
    })
    expect(truncationTextOf({ truncated: false })).toBeUndefined()
    expect(truncationTextOf(null)).toBeUndefined()
  })

  it('未知截断字段、替换段字段及未采用参数均能取得', () => {
    expect(readDetailsOf({ truncation: { truncated: false, vendor: 'read' } }).other).toEqual({
      truncation: { truncated: false, vendor: 'read' },
    })
    expect(bashDetailsOf({ truncation: { vendor: 'bash' } }).other).toEqual({
      truncation: { vendor: 'bash' },
    })
    const args = {
      path: 'a.ts',
      edits: [{ oldText: 'a', newText: 'b', reason: 'keep' }],
      oldText: 'unused',
    }
    expect(otherArgumentsOf(args, 'edit')).toEqual({
      oldText: 'unused',
      edits: [{ index: 1, fields: { reason: 'keep' } }],
    })
  })

  it('edit 其他参数保留原始 edits 形状、段内字段与 legacy', () => {
    const args = {
      path: 'a.ts',
      edits: [{ oldText: 'a', newText: 'b', index: 9, reason: 'keep' }],
      oldText: 'legacy-old',
      newText: 'legacy-new',
      marker: true,
    }
    expect(otherArgumentsOf(args, 'edit')).toEqual({
      marker: true,
      oldText: 'legacy-old',
      newText: 'legacy-new',
      edits: [{ index: 1, fields: { index: 9, reason: 'keep' } }],
    })
    const jsonArgs = {
      path: 'a.ts',
      edits: '[{"oldText":"a","newText":"b"}]',
      oldText: 'legacy',
      newText: 'legacy-new',
    }
    expect(otherArgumentsOf(jsonArgs, 'edit')).toEqual({ edits: jsonArgs.edits })
    const singleArgs = { path: 'a.ts', edits: { oldText: 'a', newText: 'b', reason: 'keep' } }
    expect(otherArgumentsOf(singleArgs, 'edit')).toEqual({ edits: singleArgs.edits })
    expect(otherArgumentsOf({ ...singleArgs, oldText: 'incomplete' }, 'edit')).toEqual({
      edits: singleArgs.edits,
      oldText: 'incomplete',
    })
    const badJsonArgs = {
      path: 'a.ts',
      edits: 'not json',
      oldText: 'only',
      newText: 'legacy',
    }
    expect(otherArgumentsOf(badJsonArgs, 'edit')).toEqual({ edits: badJsonArgs.edits })
  })

  it('首行超限与末行不完整给出可读原因', () => {
    expect(
      truncationTextOf({
        truncated: true,
        truncatedBy: 'bytes',
        firstLineExceedsLimit: true,
        maxBytes: 51200,
      }),
    ).toBe('首行超过 50 KB 限制')
    expect(
      truncationTextOf({
        truncated: true,
        truncatedBy: 'bytes',
        lastLinePartial: true,
      }),
    ).toBe('末行不完整')
  })
})

describe('todo 参数、详情与摘要', () => {
  const state: HarnessTodoState = {
    version: 1,
    nextId: 5,
    tasks: [
      { id: 1, subject: '读协议层', status: 'completed' },
      { id: 2, subject: '读协议层', status: 'pending' },
      { id: 3, subject: '读协议层', status: 'pending' },
      { id: 4, subject: '接入工具', activeForm: '正在接入', status: 'pending' },
    ],
  }

  it('解析动作与可选任务字段，非法值留给其他参数', () => {
    expect(todoToolInputOf({ action: 'create', subject: '单项' })).toEqual({
      action: 'create',
      subject: '单项',
    })
    expect(
      todoToolInputOf({
        action: 'create',
        tasks: [{ subject: 'A' }, { subject: 'B', activeForm: '正在 B' }],
      }),
    ).toEqual({
      action: 'create',
      tasks: [{ subject: 'A' }, { subject: 'B', activeForm: '正在 B' }],
    })
    expect(todoToolInputOf({ action: 'bogus' })).toBeUndefined()
    expect(todoToolInputOf({ action: 'update', id: 0, status: 'unknown', subject: '' })).toEqual({
      action: 'update',
    })
    // 批次里出现畸形项时整体不解析，避免只展示一部分创建请求。
    expect(
      todoToolInputOf({ action: 'create', tasks: [{ subject: 'A' }, { subject: 1 }] }),
    ).toEqual({
      action: 'create',
    })
  })

  it('详情只采用通过协议校验的结果清单', () => {
    expect(todoToolDetailsOf({ action: 'create', todo: state })).toEqual({
      action: 'create',
      state,
    })
    const broken = { version: 1, nextId: 2, tasks: [{ id: 1, subject: 'A', status: 'done' }] }
    expect(todoToolDetailsOf({ action: 'update', todo: broken })).toEqual({
      action: 'update',
      other: { todo: broken },
    })
    expect(todoToolDetailsOf('raw')).toEqual({ other: 'raw' })
    expect(todoToolDetailsOf(undefined)).toEqual({})
  })

  it('创建摘要按结果尾段顺序匹配 ID，不混淆同名任务', () => {
    const input = todoToolInputOf({
      action: 'create',
      tasks: [{ subject: '读协议层' }, { subject: '接入工具', activeForm: '正在接入' }],
    })
    if (!input) throw new Error('todo 参数应有效')
    expect(todoToolTitleOf(input, { state })).toEqual({ object: '读协议层', meta: '2 项' })
    const summary = todoSummaryOf(input, { state })
    expect(summary.request).toBe('创建 2 项任务')
    // 同标题历史项存在时，采用结果末尾新增的两项。
    expect(summary.rows).toEqual([
      { kind: 'created', subject: '读协议层', id: 3, status: 'pending' },
      { kind: 'created', subject: '接入工具', activeForm: '正在接入', id: 4, status: 'pending' },
    ])
    const duplicateInput = todoToolInputOf({
      action: 'create',
      tasks: [{ subject: ' 同名 ' }, { subject: '同名' }],
    })
    if (!duplicateInput) throw new Error('todo 参数应有效')
    const duplicateState: HarnessTodoState = {
      ...state,
      tasks: state.tasks.map((task) =>
        task.id >= 3 ? { id: task.id, subject: '同名', status: 'pending' } : task,
      ),
    }
    expect(
      todoSummaryOf(duplicateInput, { state: duplicateState }).rows.map((row) => row.id),
    ).toEqual([3, 4])
    expect(
      todoSummaryOf(input, { state: { ...state, tasks: state.tasks.slice(0, 3) } }).rows,
    ).toEqual([
      { kind: 'created', subject: '读协议层' },
      { kind: 'created', subject: '接入工具', activeForm: '正在接入' },
    ])
  })

  it('运行中与失败只保留请求行，不声称已改动', () => {
    const input = todoToolInputOf({ action: 'update', id: 2, status: 'completed' })
    if (!input) throw new Error('todo 参数应有效')
    const running = todoSummaryOf(input, {}, { running: true })
    expect(running.rows).toEqual([])
    expect(running.request).toBe('更新 #2')
    const failed = todoSummaryOf(input, { state }, { failed: true })
    expect(failed.rows).toEqual([])
    // 快照里没有目标时不把请求里的新标题当成结果。
    const renamed = todoToolInputOf({ action: 'update', id: 3, subject: '未来改名' })
    if (!renamed) throw new Error('todo 参数应有效')
    const empty: HarnessTodoState = { version: 1, nextId: 5, tasks: [] }
    expect(todoSummaryOf(renamed, { state: empty }).object).toBe('#3')
    expect(todoSummaryOf(renamed, { state: empty }, { failed: true }).object).toBe('#3')
    expect(todoSummaryOf(renamed, { state }, { failed: true }).request).toBe('更新 读协议层')
  })

  it('更新、查看与删除只给出本次涉及的任务', () => {
    const update = todoToolInputOf({ action: 'update', id: 4, status: 'completed' })
    const get = todoToolInputOf({ action: 'get', id: 1 })
    const remove = todoToolInputOf({ action: 'delete', id: 2 })
    if (!update || !get || !remove) throw new Error('todo 参数应有效')
    // 结果详情是更新后的清单：本次目标取结果中的状态，不另建清单视图。
    const updatedState = {
      ...state,
      tasks: state.tasks.map((task) =>
        task.id === 4 ? { ...task, status: 'completed' as const } : task,
      ),
    }
    const updateSummary = todoSummaryOf(update, { state: updatedState })
    // 标题主体是当次快照里的任务标题，编号与状态退到元数据。
    expect(updateSummary.object).toBe('接入工具')
    expect(updateSummary.meta).toBe('#4 · 已完成')
    expect(updateSummary.rows).toEqual([
      { kind: 'updated', id: 4, subject: '接入工具', activeForm: '正在接入', status: 'completed' },
    ])
    const getSummary = todoSummaryOf(get, { state })
    expect(getSummary.object).toBe('读协议层')
    expect(getSummary.meta).toBe('#1 · 已完成')
    expect(getSummary.rows).toEqual([
      { kind: 'shown', id: 1, subject: '读协议层', status: 'completed' },
    ])
    expect(todoSummaryOf(remove, { state }).rows).toEqual([{ kind: 'removed', id: 2 }])
    const updateWithoutId = todoToolInputOf({ action: 'update' })
    if (!updateWithoutId) throw new Error('todo 参数应有效')
    expect(todoSummaryOf(updateWithoutId, { state }).rows).toEqual([])
  })

  it('删除标题只来自配对的当次任务，旧记录与错配只留编号', () => {
    const remove = todoToolInputOf({ action: 'delete', id: 2 })
    if (!remove) throw new Error('todo 参数应有效')
    const deleted = { id: 2, subject: '读协议层', status: 'pending' as const }
    const paired = todoToolDetailsOf({ action: 'delete', todo: state, deletedTask: deleted }, 2)
    expect(paired.deletedTask).toEqual(deleted)
    expect(todoToolTitleOf(remove, paired)).toEqual({ object: '读协议层', meta: '#2' })
    expect(todoSummaryOf(remove, paired).rows).toEqual([
      { kind: 'removed', id: 2, subject: '读协议层' },
    ])

    // 旧记录没有该字段：只报编号，不读清单也不读其他调用的标题。
    expect(todoToolTitleOf(remove, { action: 'delete', state })).toEqual({ object: '#2' })

    // 动作不是 delete：即使形状合法也不采用。
    expect(todoToolDetailsOf({ action: 'update', todo: state, deletedTask: deleted }, 2)).toEqual({
      action: 'update',
      state,
      other: { deletedTask: deleted },
    })

    // 形状合法但编号与调用不一致：保留在详情里，展示时回退编号。
    const mismatched = todoToolDetailsOf(
      { action: 'delete', todo: state, deletedTask: { ...deleted, id: 1 } },
      2,
    )
    expect(mismatched.other).toEqual({ deletedTask: { ...deleted, id: 1 } })
    expect(todoToolTitleOf(remove, mismatched)).toEqual({ object: '#2' })
    expect(todoSummaryOf(remove, mismatched).rows).toEqual([{ kind: 'removed', id: 2 }])

    // 结构不合法：归入其他详情，不参与展示。
    expect(todoToolDetailsOf({ action: 'delete', todo: state, deletedTask: { id: 0 } })).toEqual({
      action: 'delete',
      state,
      other: { deletedTask: { id: 0 } },
    })
  })

  it('清空给出结果结论，列出只给调用时计数', () => {
    const empty: HarnessTodoState = { version: 1, nextId: 5, tasks: [] }
    const clear = todoToolInputOf({ action: 'clear' })
    if (!clear) throw new Error('todo 参数应有效')
    expect(todoSummaryOf(clear, { state: empty }).note).toBe('清单已清空')
    expect(todoSummaryOf(clear, {}).note).toBeUndefined()

    const list = todoToolInputOf({ action: 'list' })
    if (!list) throw new Error('todo 参数应有效')
    const listSummary = todoSummaryOf(list, { state })
    expect(listSummary.object).toBe('全部任务')
    expect(listSummary.rows).toEqual([])
    expect(listSummary.counts).toEqual({ total: 4, completed: 1, inProgress: 0 })
  })

  it('其他参数只排除已采用的字段', () => {
    expect(
      otherArgumentsOf({ action: 'update', id: 2, status: 'completed' }, 'todo'),
    ).toBeUndefined()
    expect(otherArgumentsOf({ action: 'update', id: 0, status: 'done' }, 'todo')).toEqual({
      id: 0,
      status: 'done',
    })
    const tasks = [{ subject: 'A' }, { subject: null }]
    expect(otherArgumentsOf({ action: 'create', tasks }, 'todo')).toEqual({ tasks })
  })
})

describe('ask_user_question 参数、详情与摘要', () => {
  const questions: HarnessQuestion[] = [
    {
      id: 'scope',
      header: '范围',
      question: '改动覆盖哪些模块？',
      kind: 'single',
      options: [
        { id: 'core', label: 'core', description: '运行时与宿主' },
        { id: 'ui', label: 'ui' },
      ],
    },
    { id: 'notes', header: '备注', question: '还有什么要补充的？', kind: 'text' },
  ]

  it('标题与题目结构都可读才解析', () => {
    expect(questionnaireToolInputOf({ title: '  确认范围  ', questions })).toEqual({
      title: '确认范围',
      questions,
    })
    expect(questionnaireToolInputOf({ title: '   ', questions })).toBeUndefined()
    expect(questionnaireToolInputOf({ title: 'T', questions: [] })).toBeUndefined()
    expect(
      questionnaireToolInputOf({ title: 'T', questions: [questions[0], questions[0]] }),
    ).toBeUndefined()
  })

  it('详情分别校验状态、题目与回答，损坏字段留在其他详情', () => {
    const answers = [
      { questionId: 'scope', optionIds: ['ui'] },
      { questionId: 'notes', text: '没有' },
    ]
    expect(
      questionnaireToolDetailsOf({ title: '确认范围', status: 'answered', questions, answers }),
    ).toEqual({ title: '确认范围', status: 'answered', questions, answers })
    expect(questionnaireToolDetailsOf({ status: 'unknown' })).toEqual({
      other: { status: 'unknown' },
    })
    expect(
      questionnaireToolDetailsOf({ status: 'declined', answers: [{ questionId: 'scope' }] }),
    ).toEqual({ status: 'declined', other: { answers: [{ questionId: 'scope' }] } })
    expect(questionnaireToolDetailsOf(undefined)).toEqual({})
  })

  it('回答按题目还原选项标签，未知 ID 保留原值', () => {
    const input = questionnaireToolInputOf({ title: '确认范围', questions })
    if (!input) throw new Error('问卷参数应有效')
    const details = questionnaireToolDetailsOf({
      status: 'answered',
      questions,
      answers: [
        { questionId: 'scope', optionIds: ['ui', 'unknown'] },
        { questionId: 'notes', text: '补充说明' },
      ],
    })
    const summary = questionnaireSummaryOf(input, details)
    expect(summary.questionCount).toBe(2)
    expect(summary.rows[0]).toEqual({
      questionId: 'scope',
      header: '范围',
      question: '改动覆盖哪些模块？',
      optionLabels: ['ui', 'unknown'],
    })
    expect(summary.rows[1]).toEqual({
      questionId: 'notes',
      header: '备注',
      question: '还有什么要补充的？',
      optionLabels: [],
      text: '补充说明',
    })
  })

  it('拒答、取消与运行中不生成回答摘要', () => {
    const input = questionnaireToolInputOf({ title: '确认范围', questions })
    if (!input) throw new Error('问卷参数应有效')
    for (const status of ['declined', 'cancelled'] as const) {
      const summary = questionnaireSummaryOf(
        input,
        questionnaireToolDetailsOf({ status, questions }),
      )
      expect(summary.rows).toHaveLength(2)
      expect(
        summary.rows.every((row) => row.optionLabels.length === 0 && row.text === undefined),
      ).toBe(true)
    }
    expect(questionnaireSummaryOf(input, {}).rows).toHaveLength(2)
  })

  it('标题与题数优先采用结果记录，缺失时回退参数', () => {
    const input = questionnaireToolInputOf({ title: '参数标题', questions })
    if (!input) throw new Error('问卷参数应有效')
    expect(questionnaireToolTitleOf(input, {})).toEqual({ object: '参数标题', meta: '2 题' })
    const first = questions[0]
    if (!first) throw new Error('题目应存在')
    expect(questionnaireToolTitleOf(input, { title: '记录标题', questions: [first] })).toEqual({
      object: '记录标题',
      meta: '1 题',
    })
  })

  it('其他参数只排除已采用的标题与题目', () => {
    expect(otherArgumentsOf({ title: 'T', questions }, 'ask_user_question')).toBeUndefined()
    expect(otherArgumentsOf({ title: 'T', questions, extra: 1 }, 'ask_user_question')).toEqual({
      extra: 1,
    })
    expect(otherArgumentsOf({ title: ' ', questions: [] }, 'ask_user_question')).toEqual({
      title: ' ',
      questions: [],
    })
  })
})

describe('codemode 脚本与输出', () => {
  const code =
    '// @options: {"timeout_ms": 60000}\nconst r = await tools.read({ path: "a.ts" })\nreturn r'

  it('只接受 SDK 的 code 字符串，原样保留', () => {
    expect(codemodeToolInputOf({ code })).toEqual({ code })
    expect(codemodeToolInputOf({ code: '' })).toEqual({ code: '' })
    // 别名与代码块都不归一，避免展示与执行内容不一致。
    expect(codemodeToolInputOf({ script: code })).toBeUndefined()
    expect(codemodeToolInputOf({ code: 42 })).toBeUndefined()
    expect(otherArgumentsOf({ code, marker: 1 }, 'codemode')).toEqual({ marker: 1 })
  })

  it('标题摘要取首个非空行并截断，不改动脚本本体', () => {
    expect(code.split('\n')[0]).toBe('// @options: {"timeout_ms": 60000}')
    expect(codemodeScriptSummaryOf(code)).toBe('// @options: {"timeout_ms": 60000}')
    expect(codemodeScriptSummaryOf('\n\n  const a = 1  \nconst b = 2')).toBe('const a = 1')
    expect(codemodeScriptSummaryOf('   \n\n')).toBeUndefined()
    const truncated = codemodeScriptSummaryOf(`const x = ${'1'.repeat(100)}`)
    expect(truncated).toHaveLength(81)
    expect(truncated?.endsWith('…')).toBe(true)
  })

  it('剥离 SDK 头部，正文与错误段逐字保留', () => {
    const completed = codemodeResultOf(
      'Script completed\nWall time 0.4 seconds\nOutput:\n12\n==> text 1/1 <==',
    )
    expect(completed).toEqual({
      wallTime: '0.4s',
      body: '12\n==> text 1/1 <==',
    })
    const failed = codemodeResultOf(
      'Script failed\nWall time 12.0 seconds\nOutput:\npartial\nScript error:\nReferenceError: x is not defined',
    )
    expect(failed.wallTime).toBe('12.0s')
    expect(failed.body).toBe('partial\nScript error:\nReferenceError: x is not defined')
    // 没有头部（选项校验失败等）时整段按原文展示。
    expect(codemodeResultOf('invalid codemode options: timeout_ms')).toEqual({
      body: 'invalid codemode options: timeout_ms',
    })
    expect(codemodeResultOf(undefined)).toEqual({ body: '' })
  })

  it('详情提取输出路径，保留未投影的调用原文', () => {
    const calls = [{ id: 'call-1', name: 'read', status: 'ok', cost: 0.02 }]
    expect(codemodeDetailsOf({ calls, fullOutputPath: '/tmp/full.txt', extra: 1 })).toEqual({
      fullOutputPath: '/tmp/full.txt',
      other: { calls, extra: 1 },
    })
    expect(codemodeDetailsOf({ calls: [] })).toEqual({})
    expect(codemodeDetailsOf({ fullOutputPath: 42, calls: 'broken' })).toEqual({
      other: { fullOutputPath: 42, calls: 'broken' },
    })
    expect(codemodeDetailsOf(undefined)).toEqual({})
    expect(codemodeDetailsOf(null)).toEqual({ other: null })
  })
})

describe('tool_search 查询与已加载工具', () => {
  const output =
    'Loaded 2 tools. They are available from your next call:\n- mcp__docs__search: Search the docs\n- mcp__docs__read: Read a page'

  it('query 必读，limit 只接受正整数', () => {
    expect(toolSearchToolInputOf({ query: 'docs search' })).toEqual({ query: 'docs search' })
    expect(toolSearchToolInputOf({ query: 'docs', limit: 3 })).toEqual({ query: 'docs', limit: 3 })
    expect(toolSearchToolInputOf({ query: 'docs', limit: 0 })).toEqual({ query: 'docs' })
    expect(toolSearchToolInputOf({ query: 'docs', limit: '3' })).toEqual({ query: 'docs' })
    expect(toolSearchToolInputOf({ q: 'docs' })).toBeUndefined()
    expect(otherArgumentsOf({ query: 'docs', limit: 3, marker: 1 }, 'tool_search')).toEqual({
      marker: 1,
    })
    expect(otherArgumentsOf({ query: 'docs', limit: -1 }, 'tool_search')).toEqual({ limit: -1 })
  })

  it('名称与顺序来自 details.loaded，说明只在名称对应时采用', () => {
    const details = toolSearchDetailsOf({ loaded: ['mcp__docs__read', 'mcp__docs__search'] })
    expect(details).toEqual({ loaded: ['mcp__docs__read', 'mcp__docs__search'] })
    expect(toolSearchResultOf(details, output)).toEqual({
      loaded: [
        { name: 'mcp__docs__read', description: 'Read a page' },
        { name: 'mcp__docs__search', description: 'Search the docs' },
      ],
      unparsed: [],
      empty: false,
    })
  })

  it('名称对不上的行按原文保留，不从文本推断已加载工具', () => {
    const details = toolSearchDetailsOf({ loaded: ['mcp__docs__search'] })
    const mixed = toolSearchResultOf(
      details,
      'Loaded 3 tools. They are available from your next call:\n- mcp__docs__search: Search the docs\n- mcp__other: Other tool',
    )
    expect(mixed.loaded).toEqual([{ name: 'mcp__docs__search', description: 'Search the docs' }])
    expect(mixed.unparsed).toEqual([
      'Loaded 3 tools. They are available from your next call:',
      '- mcp__other: Other tool',
    ])
  })

  it('空结果、损坏详情与空输出回退', () => {
    expect(toolSearchResultOf({ loaded: [] }, 'No matching tools found.')).toEqual({
      loaded: [],
      unparsed: [],
      empty: true,
    })
    // 详情不可读：不解析文本，由调用方展示原始输出。
    const damaged = toolSearchDetailsOf({ loaded: ['mcp__docs__search', 42], note: 'x' })
    expect(damaged).toEqual({ other: { loaded: ['mcp__docs__search', 42], note: 'x' } })
    expect(toolSearchResultOf(damaged, output)).toEqual({ unparsed: [], empty: false })
    expect(toolSearchDetailsOf({ loaded: ['a', 'a'] })).toEqual({ other: { loaded: ['a', 'a'] } })
    expect(toolSearchDetailsOf(undefined)).toEqual({})
    expect(toolSearchDetailsOf(null)).toEqual({ other: null })
    expect(toolSearchResultOf({}, 'No matching tools found.')).toEqual({
      unparsed: [],
      empty: true,
    })
    expect(toolSearchResultOf({ loaded: ['a'] }, undefined)).toEqual({
      loaded: [{ name: 'a' }],
      unparsed: [],
      empty: false,
    })
  })
})
