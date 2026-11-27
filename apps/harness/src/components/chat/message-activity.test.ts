import type { HarnessMessageViewPart, HarnessToolViewPart } from '@huan/react'
import { i18n } from '@lingui/core'
import { describe, expect, it } from 'vitest'
import {
  activityCategoryOf,
  activityGroupKeyOf,
  activityGroupSummaryOf,
  thinkingHeadingOf,
  thinkingTitleOf,
  transcriptItemsOf,
} from './message-activity'

const source = { threadId: 't1', messageId: 'm1', nested: new Set<string>() }
i18n.loadAndActivate({ locale: 'zh-CN', messages: {} })

const tool = (
  toolCallId: string,
  toolName: string,
  args: Record<string, unknown> = {},
  extra: Partial<HarnessToolViewPart> = {},
): HarnessToolViewPart => ({
  type: 'tool',
  toolCallId,
  toolName,
  arguments: args,
  status: 'complete',
  ...extra,
})

const text = (value: string): HarnessMessageViewPart => ({ type: 'text', text: value })
const thinking = (value: string, redacted = false): HarnessMessageViewPart => ({
  type: 'thinking',
  text: value,
  ...(redacted ? { redacted: true } : {}),
})
const image: HarnessMessageViewPart = { type: 'image', data: 'AAAA', mimeType: 'image/png' }
const data: HarnessMessageViewPart = { type: 'data', name: 'pi-bash-execution', data: {} }

const kindsOf = (parts: readonly HarnessMessageViewPart[], nested = new Set<string>()) =>
  transcriptItemsOf(parts, { ...source, nested }).map((item) =>
    item.kind === 'group'
      ? `group:${item.members.map((m) => m.toolCallId).join(',')}`
      : item.part.type,
  )

describe('工具分类只覆盖实际注册的内置文件工具', () => {
  it('read/grep/find 归读取类，edit/write 归写入类', () => {
    expect(activityCategoryOf('read')).toBe('read')
    expect(activityCategoryOf('grep')).toBe('read')
    expect(activityCategoryOf('find')).toBe('read')
    expect(activityCategoryOf('edit')).toBe('edit')
    expect(activityCategoryOf('write')).toBe('edit')
  })

  it('bash、todo、问卷、子代理与未知工具不分类', () => {
    for (const name of [
      'bash',
      'todo',
      'ask_user_question',
      'subagent',
      'ls',
      'mcp__echo',
      'web_search',
      'web_fetch',
      '',
    ]) {
      expect(activityCategoryOf(name)).toBeUndefined()
    }
    expect(activityCategoryOf('constructor')).toBeUndefined()
  })
})

describe('相邻同类工具才聚合', () => {
  it('连续读取合并为一组，组 key 使用首个 toolCallId', () => {
    const items = transcriptItemsOf(
      [
        tool('c1', 'read', { path: 'a.ts' }),
        tool('c2', 'grep', { pattern: 'TODO' }),
        tool('c3', 'find', { pattern: '*.ts' }),
      ],
      source,
    )
    expect(items).toHaveLength(1)
    const group = items[0]
    if (group?.kind !== 'group') throw new Error('应聚合为一组')
    expect(group.category).toBe('read')
    expect(group.members.map((member) => member.toolCallId)).toEqual(['c1', 'c2', 'c3'])
    expect(group.key).toBe(activityGroupKeyOf('t1', 'm1', 'c1'))
    expect(group.key).toContain('c1')
  })

  it('单项不成组，仍按原始下标展示', () => {
    const items = transcriptItemsOf([tool('c1', 'read', { path: 'a.ts' })], source)
    expect(items).toHaveLength(1)
    expect(items[0]?.kind).toBe('part')
    if (items[0]?.kind !== 'part') throw new Error('应保持单项')
    expect(items[0].index).toBe(0)
  })

  it('edit 与 write 合为一组，读取类不跨类合并', () => {
    expect(
      kindsOf([
        tool('c1', 'edit', { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] }),
        tool('c2', 'write', { path: 'c.ts', content: 'x\n' }),
      ]),
    ).toEqual(['group:c1,c2'])
    expect(
      kindsOf([
        tool('c1', 'read', { path: 'a.ts' }),
        tool('c2', 'edit', { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] }),
      ]),
    ).toEqual(['tool', 'tool'])
  })

  it('正文、Thinking、Bash、未知工具、图片与数据部分都会结束当前组', () => {
    const breakers: HarnessMessageViewPart[] = [
      text('说明'),
      thinking('思考'),
      tool('b1', 'bash', { command: 'ls' }),
      tool('x1', 'e2e-wrap', {}),
      tool('s1', 'subagent', {}),
      tool('t1', 'todo', { action: 'list' }),
      tool('q1', 'ask_user_question', {}),
      image,
      data,
    ]
    for (const breaker of breakers) {
      expect(
        kindsOf([
          tool('c1', 'read', { path: 'a.ts' }),
          breaker,
          tool('c2', 'read', { path: 'b.ts' }),
        ]),
      ).toEqual(['tool', breaker.type, 'tool'])
    }
  })

  it('嵌套子调用随父项展示，既不单独成项也不打断相邻关系', () => {
    const parts = [
      tool('c1', 'read', { path: 'a.ts' }),
      tool('c2', 'read', { path: 'child.ts' }, { parentToolCallId: 'c1' }),
      tool('c3', 'read', { path: 'b.ts' }),
    ]
    expect(kindsOf(parts, new Set(['c2']))).toEqual(['group:c1,c3'])
  })

  it('重复调用 ID 仍生成稳定组 key', () => {
    const items = transcriptItemsOf(
      [tool('dup', 'read', { path: 'a.ts' }), tool('dup', 'read', { path: 'b.ts' })],
      source,
    )
    expect(items[0]?.kind).toBe('group')
    if (items[0]?.kind !== 'group') throw new Error('应聚合为一组')
    expect(items[0].key).toBe(activityGroupKeyOf('t1', 'm1', 'dup'))
  })
})

describe('组摘要', () => {
  it('读取类显示动作、数量与目标范围', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'read', { path: 'src/a.ts', offset: 1, limit: 2 }),
      tool('c2', 'read', { path: 'src/b.ts' }),
    ])
    expect(summary.label).toBe('读取')
    expect(summary.count).toBe(2)
    expect(summary.targets).toEqual(['src/a.ts（1–2 行）', 'src/b.ts'])
    expect(summary.truncated).toBe(false)
    expect(summary.failed).toBe(0)
    expect(summary.running).toBe(false)
  })

  it('检索与读取混合时如实描述动作，Grep/Find 使用模式与目录', () => {
    expect(
      activityGroupSummaryOf([
        tool('c1', 'grep', { pattern: 'TODO', path: 'src' }),
        tool('c2', 'find', { pattern: '*.ts', path: '.' }),
      ]).label,
    ).toBe('查找')
    expect(
      activityGroupSummaryOf([
        tool('c1', 'grep', { pattern: 'TODO', path: 'src' }),
        tool('c2', 'read', { path: 'src/a.ts' }),
      ]).label,
    ).toBe('读取与查找')
    expect(
      activityGroupSummaryOf([
        tool('c1', 'grep', { pattern: 'TODO', path: 'src' }),
        tool('c2', 'find', { pattern: '*.ts', path: '.' }),
      ]).targets,
    ).toEqual(['TODO（src）', '*.ts'])
  })

  it('读取类目标有上限，超出只保留数量', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'read', { path: 'a.ts' }),
      tool('c2', 'read', { path: 'b.ts' }),
      tool('c3', 'read', { path: 'c.ts' }),
      tool('c4', 'read', { path: 'd.ts' }),
    ])
    expect(summary.count).toBe(4)
    expect(summary.targets).toHaveLength(3)
    expect(summary.truncated).toBe(true)
  })

  it('写入类保留每个文件名与已投影的差异/行数摘要', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'edit', {
        path: 'src/a.ts',
        edits: [
          { oldText: 'a', newText: 'b' },
          { oldText: 'c', newText: 'd' },
        ],
      }),
      tool('c2', 'write', { path: 'src/c.ts', content: 'x\ny\n' }),
    ])
    expect(summary.label).toBe('编辑与写入')
    expect(summary.count).toBe(2)
    expect(summary.targets).toEqual(['src/a.ts（2 处）', 'src/c.ts（2 行）'])
    expect(summary.truncated).toBe(false)
  })

  it('编辑摘要优先显示已投影 Diff 的增删数量', () => {
    const summary = activityGroupSummaryOf([
      tool(
        'c1',
        'edit',
        { path: 'src/a.ts', edits: [{ oldText: 'a', newText: 'b' }] },
        { details: { diff: '--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b' } },
      ),
      tool('c2', 'write', { path: 'src/c.ts', content: 'x\ny\n' }),
    ])
    expect(summary.targets).toEqual(['src/a.ts（+1 −1）', 'src/c.ts（2 行）'])
  })

  it('同一文件重复写入只保留一条目标但仍计入调用数', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'edit', { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] }),
      tool('c2', 'edit', { path: 'a.ts', edits: [{ oldText: 'c', newText: 'd' }] }),
    ])
    expect(summary.count).toBe(2)
    expect(summary.targets).toEqual(['a.ts（1 处）'])
  })

  it('参数不可读时退回工具名，不臆造目标', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'read', {}),
      tool('c2', 'write', { path: '' }),
    ])
    expect(summary.targets).toEqual(['read', 'write'])
  })

  it('错误保留数量与短摘要，运行中标记不丢失', () => {
    const failed = activityGroupSummaryOf([
      tool('c1', 'read', { path: 'a.ts' }),
      tool('c2', 'read', { path: 'missing.ts' }, { status: 'error', output: 'ENOENT\nat read' }),
    ])
    expect(failed.failed).toBe(1)
    expect(failed.errorText).toBe('ENOENT')
    expect(failed.running).toBe(false)
    expect(
      activityGroupSummaryOf([tool('c1', 'read', { path: 'a.ts' }, { status: 'running' })]).running,
    ).toBe(true)
  })

  it('错误没有可读输出时给通用短文案，不假装成功', () => {
    const summary = activityGroupSummaryOf([
      tool('c1', 'read', { path: 'a.ts' }, { status: 'error' }),
      tool('c2', 'read', { path: 'b.ts' }, { status: 'error' }),
    ])
    expect(summary.errorText).toBe('工具调用失败')
    expect(summary.failed).toBe(2)
  })

  it('长错误只保留首行并限制长度', () => {
    const summary = activityGroupSummaryOf([
      tool(
        'c1',
        'read',
        { path: 'a.ts' },
        { status: 'error', output: `${'x'.repeat(200)}\n第二行` },
      ),
      tool('c2', 'read', { path: 'b.ts' }),
    ])
    expect(summary.errorText?.endsWith('…')).toBe(true)
    expect(summary.errorText).toHaveLength(61)
    expect(summary.errorText).not.toContain('第二行')
  })
})

describe('Thinking 语义标题', () => {
  it('使用最近的 Markdown 标题并去掉标记', () => {
    expect(thinkingHeadingOf('# 第一步\n\n分析')).toBe('第一步')
    expect(thinkingHeadingOf('## 甲\n\n正文\n\n### 乙\n\n正文')).toBe('乙')
    expect(thinkingHeadingOf('**结论**\n\n正文')).toBe('结论')
    expect(thinkingHeadingOf('**结论：**')).toBe('结论')
  })

  it('没有标题时取最后一个非空段落的首行', () => {
    expect(thinkingHeadingOf('前置段落\n\n最后 **强调** [链接](https://example.com)\n第二行')).toBe(
      '最后 强调 链接',
    )
    expect(thinkingHeadingOf('\n\n  \n')).toBeUndefined()
    expect(thinkingHeadingOf('***')).toBeUndefined()
  })

  it('标题限制为单行并有长度上限', () => {
    const title = thinkingHeadingOf(`# ${'长'.repeat(80)}`)
    expect(title).toHaveLength(41)
    expect(title?.endsWith('…')).toBe(true)
    expect(thinkingHeadingOf('# 标题\n正文第二行')).toBe('标题')
  })

  it('被过滤或为空时如实说明，无法提取时用通用用语', () => {
    expect(thinkingTitleOf({ text: '[reasoning redacted]', redacted: true }, false)).toBe(
      '思考内容已隐藏',
    )
    expect(thinkingTitleOf({ text: '' }, false)).toBe('思考内容不可用')
    expect(thinkingTitleOf({ text: '***' }, true)).toBe('思考中')
    expect(thinkingTitleOf({ text: '***' }, false)).toBe('思考')
  })
})
