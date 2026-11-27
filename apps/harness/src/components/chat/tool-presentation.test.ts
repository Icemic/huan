import { describe, expect, it } from 'vitest'
import {
  bashDetailsOf,
  bashToolInputOf,
  commandSummaryOf,
  editDetailsOf,
  editToolInputOf,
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
  readDetailsOf,
  readRangeDetailOf,
  readRangeSummaryOf,
  readToolInputOf,
  shellExitLabelOf,
  shellPlainText,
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
