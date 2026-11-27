/**
 * 内置工具的调用记录展示：todo、ask_user_question、codemode 与 tool_search。
 *
 * 导入固定 JSONL：真实工具结果的 details 形状（成功、拒答、取消、失败、损坏、
 * 已加载工具名）不依赖运行中的工具执行；实时用例由脚本化模型真实调用内置工具，
 * 覆盖运行中/待答状态、刷新后恢复以及与输入区问卷的关联。消息流只展示调用
 * 记录摘要，不复刻输入区 todo 面板或答题表单。
 */
import { writeFile } from 'node:fs/promises'
import { expect, type Page, type TestInfo, test } from '@playwright/test'
import { E2E_HOST_URL } from './config.js'
import {
  assistantMessages,
  createProject,
  createWorkspaceApi,
  openApp,
  resetStream,
  selectModel,
  sendMessage,
  startNewSession,
  waitForApp,
  workspaceGroup,
} from './helpers.js'

test.describe.configure({ mode: 'serial' })

test.afterEach(async ({ request }) => {
  await resetStream(request)
})

/** 参与记录展示的工具名；四者都不进入 read/edit 活动组。 */
type RecordToolName = 'todo' | 'ask_user_question' | 'codemode' | 'tool_search'

/** 按工具名定位消息流工具卡。 */
const recordParts = (page: Page, toolName: RecordToolName) =>
  page
    .locator('[data-slot="huan-tool-part"]')
    .filter({ has: page.locator(`[data-tool-name="${toolName}"]`) })

const recordTrigger = (page: Page, toolName: RecordToolName, index: number) =>
  recordParts(page, toolName).nth(index).locator('[data-slot="trace-collapsible-trigger"]').first()

const normalizedClipboard = async (page: Page): Promise<string> =>
  (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')

/** 展开指定工具卡；已展开时保持现状，避免第二次点击收起内容。 */
async function expandRecord(page: Page, toolName: RecordToolName, index: number) {
  const trigger = recordTrigger(page, toolName, index)
  if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  return recordParts(page, toolName).nth(index)
}

async function scriptTurns(
  request: import('@playwright/test').APIRequestContext,
  turns: unknown[],
): Promise<void> {
  const response = await request.post(`${E2E_HOST_URL}/__e2e__/model-turns`, {
    data: { turns },
  })
  expect(response.ok()).toBe(true)
}

interface ImportedCall {
  name: RecordToolName
  args: unknown
  output: string
  details?: unknown
  /** SDK 在同一结果消息上记录的有界嵌套调用摘要。 */
  nestedCalls?: unknown
  isError?: boolean
}

/** 起始会话 + 逐条工具调用与结果；顺序与真实 JSONL 一致。 */
const importedRecordSessionOf = (
  cwd: string,
  id: string,
  calls: readonly ImportedCall[],
): unknown[] => {
  const timestamp = Date.now()
  const entries: unknown[] = [
    {
      type: 'session',
      version: 3,
      id,
      timestamp: new Date(timestamp).toISOString(),
      cwd,
    },
  ]
  let parentId: string | null = null
  for (const [index, call] of calls.entries()) {
    const callId = `${id}-call-${index}`
    const assistantId = `${id}-assistant-${index}`
    const resultId = `${id}-result-${index}`
    const callTime = timestamp + index * 2 + 1
    const resultTime = callTime + 1
    entries.push(
      {
        type: 'message',
        id: assistantId,
        parentId,
        timestamp: new Date(callTime).toISOString(),
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', id: callId, name: call.name, arguments: call.args }],
          api: 'openai-completions',
          provider: 'huan-test',
          model: 'test-model-a',
          usage: {
            input: 0,
            output: 0,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 0,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'toolUse',
          timestamp: callTime,
        },
      },
      {
        type: 'message',
        id: resultId,
        parentId: assistantId,
        timestamp: new Date(resultTime).toISOString(),
        message: {
          role: 'toolResult',
          toolCallId: callId,
          toolName: call.name,
          content: [{ type: 'text', text: call.output }],
          ...(call.details === undefined ? {} : { details: call.details }),
          ...(call.nestedCalls === undefined ? {} : { nestedCalls: call.nestedCalls }),
          isError: call.isError === true,
          timestamp: resultTime,
        },
      },
    )
    parentId = resultId
  }
  return entries
}

/** 通过导入对话框打开构造好的会话。 */
async function importRecordSession(
  page: Page,
  testInfo: TestInfo,
  workspaceName: string,
  fileName: string,
  entries: readonly unknown[],
): Promise<void> {
  const sourcePath = testInfo.outputPath(fileName)
  await writeFile(sourcePath, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`)
  await page.getByRole('button', { name: '导入 JSONL', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '导入 JSONL 会话' })
  await dialog.getByRole('combobox', { name: '目标工作区' }).click()
  await page.getByRole('option', { name: workspaceName, exact: true }).click()
  await dialog.getByLabel('服务端 JSONL 绝对路径').fill(sourcePath)
  await dialog.getByRole('button', { name: '预览导入' }).click()
  await expect(dialog.locator('[data-slot="huan-import-preview"]')).toBeVisible()
  await dialog.getByRole('button', { name: '确认导入' }).click()
  await expect(dialog.getByRole('status')).toContainText('会话已导入')
  await dialog.getByRole('button', { name: '打开已导入会话' }).click()
  await expect(dialog).toHaveCount(0)
}

test('导入记录按动作与回答摘要展示，损坏形状回落通用 JSON', async ({ page, request }, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `记录-${run}`)
  const workspaceName = `记录工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])

  const questions = [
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
  // 结果详情是调用后的快照：首项与本次动作无关，不应出现在消息流。
  const afterCreate = {
    version: 1,
    nextId: 4,
    tasks: [
      { id: 1, subject: '准备', status: 'completed' },
      { id: 2, subject: '读协议层', activeForm: '正在读协议层', status: 'pending' },
      { id: 3, subject: '接入工具', status: 'pending' },
    ],
  }
  const afterUpdate = {
    ...afterCreate,
    tasks: afterCreate.tasks.map((task) =>
      task.id === 2 ? { ...task, status: 'completed' } : task,
    ),
  }
  const empty = { version: 1, nextId: 4, tasks: [] }
  // 之后的改名与删除只影响各自的记录卡，历史调用卡仍用当次快照。
  const renamed = {
    ...afterUpdate,
    tasks: afterUpdate.tasks.map((task) =>
      task.id === 2 ? { ...task, subject: '读协议层（改名）' } : task,
    ),
  }
  const calls: ImportedCall[] = [
    {
      name: 'todo',
      args: {
        action: 'create',
        tasks: [{ subject: '读协议层', activeForm: '正在读协议层' }, { subject: '接入工具' }],
      },
      output: '已添加 2 项任务。\n- #2 [待做] 读协议层（正在读协议层）\n- #3 [待做] 接入工具',
      details: { action: 'create', todo: afterCreate },
    },
    {
      name: 'todo',
      args: { action: 'update', id: 2, status: 'completed' },
      output: '已更新任务。\n- #2 [已完成] 读协议层（正在读协议层）',
      details: { action: 'update', todo: afterUpdate },
    },
    {
      name: 'todo',
      args: { action: 'delete', id: 3 },
      output: '已删除任务 #3。',
      details: { action: 'delete', todo: { ...empty, tasks: afterCreate.tasks.slice(0, 2) } },
    },
    {
      name: 'todo',
      args: { action: 'clear' },
      output: '已清空 2 项任务。',
      details: { action: 'clear', todo: empty },
    },
    {
      name: 'todo',
      args: { action: 'list' },
      output: '当前任务（2/2 已完成）：\n- #1 [已完成] 准备\n- #2 [已完成] 读协议层',
      details: { action: 'list', todo: afterUpdate },
    },
    {
      name: 'todo',
      args: { action: 'get', id: 2 },
      output: '任务 2/2 · 读协议层\n- #2 [已完成] 读协议层',
      details: { action: 'get', todo: afterUpdate },
    },

    // 失败时不展示任何变化行，错误原文由通用错误摘要与正文给出。
    {
      name: 'todo',
      args: { action: 'update', id: 99, status: 'completed' },
      output: '没有 ID 为 99 的任务。',
      details: { action: 'update', todo: empty },
      isError: true,
    },
    // 未知动作：主要字段不可读，保留通用参数/输出 JSON。
    { name: 'todo', args: { action: 'archive', id: 1 }, output: 'UNKNOWN-ACTION' },
    // 改名：标题与行内信息取当次结果快照。
    {
      name: 'todo',
      args: { action: 'update', id: 2, subject: '读协议层（改名）' },
      output: '已更新任务。\n- #2 [已完成] 读协议层（改名）',
      details: { action: 'update', todo: renamed },
    },
    // 删除成功：details 带删除前的任务，标题不再只报编号。
    {
      name: 'todo',
      args: { action: 'delete', id: 2 },
      output: '已删除任务 #2。',
      details: {
        action: 'delete',
        todo: { version: 1, nextId: 4, tasks: renamed.tasks.filter((task) => task.id !== 2) },
        deletedTask: { id: 2, subject: '读协议层（改名）', status: 'completed' },
      },
    },
    // 旧写入方或错配导入：deletedTask 编号与调用不一致，只展示编号。
    {
      name: 'todo',
      args: { action: 'delete', id: 4 },
      output: '已删除任务 #4。',
      details: {
        action: 'delete',
        todo: { version: 1, nextId: 4, tasks: afterCreate.tasks.slice(0, 3) },
        deletedTask: { id: 1, subject: '准备', status: 'completed' },
      },
    },
    {
      name: 'ask_user_question',
      args: { title: '确认改动范围', questions },
      output:
        '用户已回答：\n范围：改动覆盖哪些模块？\n- 选择：ui\n备注：还有什么要补充的？\n- 文字：补充说明',
      details: {
        title: '确认改动范围',
        status: 'answered',
        questions,
        answers: [
          { questionId: 'scope', optionIds: ['ui'] },
          { questionId: 'notes', text: '补充说明' },
        ],
      },
    },
    {
      name: 'ask_user_question',
      args: { title: '确认改动范围', questions },
      output: '用户选择不回答本次问卷。',
      details: { title: '确认改动范围', status: 'declined', questions, answers: [] },
    },
    {
      name: 'ask_user_question',
      args: { title: '确认改动范围', questions },
      output: '运行已取消，问卷未回答。',
      details: { title: '确认改动范围', status: 'cancelled', questions, answers: [] },
    },
    {
      name: 'ask_user_question',
      args: { title: '确认改动范围', questions },
      output: '问卷答复不合法：题目 notes 未回答。',
      details: { title: '确认改动范围', status: 'cancelled', questions, answers: [] },
      isError: true,
    },
    // 题目类型不可读：整体回退通用参数/输出。
    {
      name: 'ask_user_question',
      args: {
        title: '坏问卷',
        questions: [{ id: 'q', header: 'h', question: 'q', kind: 'select' }],
      },
      output: 'DAMAGED-QUESTIONNAIRE',
    },
  ]

  await openApp(page)
  await importRecordSession(
    page,
    testInfo,
    workspaceName,
    `tool-records-import-${run}.jsonl`,
    importedRecordSessionOf(project.path, `records-import-${run}`, calls),
  )

  await expect(recordParts(page, 'todo')).toHaveCount(11)
  await expect(recordParts(page, 'ask_user_question')).toHaveCount(5)
  // 导入历史不含待答请求：消息流里没有第二份答题表单或 todo 面板。
  await expect(page.locator('[data-slot="huan-questionnaire"]')).toHaveCount(0)
  await expect(
    page.locator('[data-slot="huan-chat-messages"] [data-slot="huan-todo-progress"]'),
  ).toHaveCount(0)

  // 创建：标题取自参数，逐项变化只含本次创建的任务与结果 ID。
  await expect(recordTrigger(page, 'todo', 0)).toContainText('创建')
  await expect(recordTrigger(page, 'todo', 0)).toContainText('读协议层')
  await expect(recordTrigger(page, 'todo', 0)).toContainText('2 项')
  const created = await expandRecord(page, 'todo', 0)
  await expect(created).toContainText('创建 2 项任务')
  await expect(created.locator('[data-slot="huan-todo-tool-changes"] li')).toHaveCount(2)
  await expect(created.locator('[data-kind="created"]').first()).toContainText('#2')
  await expect(created.locator('[data-kind="created"]').first()).toHaveAttribute(
    'data-status',
    'pending',
  )
  // 与本次动作无关的历史任务不进入消息流，清单仍以输入区面板为准。
  await expect(created).not.toContainText('准备')
  await created.screenshot({ path: testInfo.outputPath('tool-records-todo-create.png') })
  await created.getByRole('button', { name: '复制工具输出' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe(calls[0]?.output)

  // 更新：标题给出目标任务与结果状态，行内采用结果详情中的标题。
  await expect(recordTrigger(page, 'todo', 1)).toContainText('更新')
  await expect(recordTrigger(page, 'todo', 1)).toContainText('#2')
  await expect(recordTrigger(page, 'todo', 1)).toContainText('已完成')
  const updated = await expandRecord(page, 'todo', 1)
  await expect(updated.locator('[data-kind="updated"]')).toContainText('读协议层')
  await expect(updated.locator('[data-kind="updated"]')).toContainText('#2')
  await expect(updated.locator('[data-kind="updated"]')).toHaveAttribute('data-status', 'completed')
  // 展开行已直接给出任务标题，不再重复只有编号的请求行。
  await expect(updated).not.toContainText('更新 #2')
  await updated.screenshot({ path: testInfo.outputPath('tool-records-todo-update.png') })

  // 删除与清空只给动作和目标；旧删除记录仍只有编号，不虚构已删任务的标题。
  await expect(recordTrigger(page, 'todo', 2)).toContainText('#3')
  await expect(recordTrigger(page, 'todo', 2)).not.toContainText('接入工具')
  const removed = await expandRecord(page, 'todo', 2)
  await expect(recordTrigger(page, 'todo', 2)).toContainText('删除')
  await expect(removed.locator('[data-kind="removed"]')).toHaveText('#3')
  const cleared = await expandRecord(page, 'todo', 3)
  await expect(cleared).toContainText('清空清单')
  await expect(cleared).toContainText('清单已清空')

  // 列出：只给调用时计数，不复制清单条目。
  const listed = await expandRecord(page, 'todo', 4)
  await expect(listed).toContainText('列出全部任务')
  await expect(listed.locator('[data-slot="huan-todo-tool-counts"]')).toContainText('调用时')
  await expect(listed.locator('[data-slot="huan-todo-tool-counts"]')).toContainText('2 项已完成')
  await expect(listed).not.toContainText('准备')
  await expect(listed).not.toContainText('读协议层')

  // 查看单项：只显示目标与结果中的这一项。
  await expect(recordTrigger(page, 'todo', 5)).toContainText('查看')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('#2')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('已完成')
  const shown = await expandRecord(page, 'todo', 5)
  await expect(shown.locator('[data-kind="shown"]')).toContainText('读协议层')
  await expect(shown.locator('[data-kind="shown"]')).toContainText('#2')
  await expect(shown.locator('[data-kind="shown"]')).toHaveAttribute('data-status', 'completed')
  await expect(shown).not.toContainText('查看 #2')
  await expect(shown).not.toContainText('准备')

  // 失败：默认展开并保留错误原文，不出现变化行。
  const failedTodo = recordParts(page, 'todo').nth(6)
  await expect(recordTrigger(page, 'todo', 6)).toHaveAttribute('aria-expanded', 'true')
  await expect(recordTrigger(page, 'todo', 6)).toContainText('失败')
  await expect(recordTrigger(page, 'todo', 6)).toContainText('更新')
  await expect(recordTrigger(page, 'todo', 6)).toContainText('#99')
  await expect(failedTodo).toContainText('没有 ID 为 99 的任务。')
  await expect(failedTodo.locator('[data-slot="huan-todo-tool-changes"]')).toHaveCount(0)

  // 损坏动作：标题回到通用文案，参数以 JSON 展示。
  await expect(recordTrigger(page, 'todo', 7)).toContainText('已运行 todo')
  const damagedTodo = await expandRecord(page, 'todo', 7)
  await expect(damagedTodo).toContainText('参数')
  await expect(damagedTodo).toContainText('archive')
  await expect(damagedTodo).toContainText('UNKNOWN-ACTION')
  await expect(damagedTodo.locator('[data-slot="huan-todo-tool"]')).toHaveCount(0)

  // 改名不改写历史调用卡：每条记录只用自己那一次的结果快照。
  await expect(recordTrigger(page, 'todo', 1)).toContainText('读协议层')
  await expect(recordTrigger(page, 'todo', 1)).not.toContainText('改名')
  await expect(recordTrigger(page, 'todo', 8)).toContainText('更新')
  await expect(recordTrigger(page, 'todo', 8)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 8)).toContainText('#2')
  const renamedTodo = await expandRecord(page, 'todo', 8)
  await expect(renamedTodo.locator('[data-kind="updated"]')).toContainText('读协议层（改名）')
  await expect(renamedTodo).not.toContainText('更新 #2')
  await renamedTodo.screenshot({ path: testInfo.outputPath('tool-records-todo-rename.png') })

  // 删除成功：标题与展开行给出删除前的任务，编号作为次要信息。
  await expect(recordTrigger(page, 'todo', 9)).toContainText('删除')
  await expect(recordTrigger(page, 'todo', 9)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 9)).toContainText('#2')
  const titledDelete = await expandRecord(page, 'todo', 9)
  await expect(titledDelete.locator('[data-kind="removed"]')).toContainText('读协议层（改名）')
  await expect(titledDelete).not.toContainText('删除 #2')
  await titledDelete.screenshot({ path: testInfo.outputPath('tool-records-todo-delete.png') })

  // 编号对不上的 deletedTask（损坏导入）：不采用，只展示编号。
  await expect(recordTrigger(page, 'todo', 10)).toContainText('删除')
  await expect(recordTrigger(page, 'todo', 10)).toContainText('#4')
  await expect(recordTrigger(page, 'todo', 10)).not.toContainText('准备')
  const mismatchedDelete = await expandRecord(page, 'todo', 10)
  await expect(mismatchedDelete.locator('[data-kind="removed"]')).toHaveText('#4')
  const rawDetails = mismatchedDelete.locator('details').filter({ hasText: '其他详情' })
  await expect(rawDetails.locator('[data-slot="code-block-content"]')).toBeHidden()
  await rawDetails.locator('summary').click()
  const rawContent = rawDetails.locator('[data-slot="code-block-content"]')
  await expect(rawContent).toBeVisible()
  await expect(rawContent).toContainText('准备')

  // 已完成问卷：标题、题数、题目与逐题回答都可读，且不含答题控件。
  await expect(recordTrigger(page, 'ask_user_question', 0)).toContainText('提问')
  await expect(recordTrigger(page, 'ask_user_question', 0)).toContainText('确认改动范围')
  await expect(recordTrigger(page, 'ask_user_question', 0)).toContainText('2 题')
  const answered = await expandRecord(page, 'ask_user_question', 0)
  const answeredQuestions = answered.locator('[data-slot="huan-questionnaire-tool-questions"]')
  await expect(answeredQuestions.locator('li')).toHaveCount(2)
  await expect(answeredQuestions).toContainText('改动覆盖哪些模块？')
  await expect(answeredQuestions).toContainText('还有什么要补充的？')
  await expect(answeredQuestions).toContainText('选择：ui')
  await expect(answeredQuestions).toContainText('文字：补充说明')
  await expect(answered.locator('input, textarea, [role="radio"], [role="checkbox"]')).toHaveCount(
    0,
  )
  await expect(answered.getByRole('button', { name: '提交' })).toHaveCount(0)
  await answered.screenshot({
    path: testInfo.outputPath('tool-records-questionnaire-answered.png'),
  })
  await expect(answered.locator('[data-slot="huan-questionnaire-tool"]')).toHaveAttribute(
    'data-questionnaire-status',
    'answered',
  )

  // 拒答与取消：保留题目，不声称有回答。
  const declined = await expandRecord(page, 'ask_user_question', 1)
  await expect(declined).toContainText('用户选择不回答')
  await expect(declined).toContainText('改动覆盖哪些模块？')
  await expect(declined).not.toContainText('选择：')
  await expect(declined.locator('[data-slot="huan-questionnaire-tool"]')).toHaveAttribute(
    'data-questionnaire-status',
    'declined',
  )
  const cancelled = await expandRecord(page, 'ask_user_question', 2)
  await expect(cancelled).toContainText('运行已取消')
  await expect(cancelled.locator('[data-slot="huan-questionnaire-tool"]')).toHaveAttribute(
    'data-questionnaire-status',
    'cancelled',
  )

  // 失败：默认展开显示错误原文；损坏题目回退通用 JSON。
  const failedQuestion = recordParts(page, 'ask_user_question').nth(3)
  await expect(recordTrigger(page, 'ask_user_question', 3)).toHaveAttribute('aria-expanded', 'true')
  await expect(failedQuestion).toContainText('问卷答复不合法')
  await expect(recordTrigger(page, 'ask_user_question', 4)).toContainText(
    '已运行 ask_user_question',
  )
  const damagedQuestion = await expandRecord(page, 'ask_user_question', 4)
  await expect(damagedQuestion).toContainText('select')
  await expect(damagedQuestion).toContainText('DAMAGED-QUESTIONNAIRE')

  await page.screenshot({
    path: testInfo.outputPath('tool-records-import-light.png'),
    fullPage: true,
  })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  // 深色下单独截取任务与问卷卡片，便于核对对比度。
  await recordParts(page, 'todo')
    .nth(0)
    .screenshot({ path: testInfo.outputPath('tool-records-todo-dark.png') })
  await recordParts(page, 'todo')
    .nth(9)
    .screenshot({ path: testInfo.outputPath('tool-records-todo-delete-dark.png') })
  await recordParts(page, 'ask_user_question')
    .nth(0)
    .screenshot({ path: testInfo.outputPath('tool-records-questionnaire-dark.png') })
  await page.screenshot({
    path: testInfo.outputPath('tool-records-import-dark.png'),
    fullPage: true,
  })

  // 刷新后重新打开会话：记录仍按持久 details 展示。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  await expect(
    (await expandRecord(page, 'ask_user_question', 0)).locator(
      '[data-slot="huan-questionnaire-tool-questions"]',
    ),
  ).toContainText('文字：补充说明')
  await expect(recordTrigger(page, 'todo', 1)).toContainText('已完成')
  // 刷新后删除卡仍读持久详情里的被删任务，不依赖当前清单。
  await expect(recordTrigger(page, 'todo', 9)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 9)).toContainText('#2')
})

test('待答问卷只显示等待状态并关联输入区，提交后给出回答摘要', async ({
  page,
  request,
}, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `实时记录-${run}`)
  const workspaceName = `实时记录工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  const finalReply = `记录完成-${run}`
  const renameReply = `记录改名-${run}`
  const question = '是否继续验证？'

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    {
      tool: {
        name: 'todo',
        args: {
          action: 'create',
          tasks: [
            { subject: '读协议层', activeForm: '正在读协议层' },
            { subject: '接入工具', activeForm: '正在接入' },
          ],
        },
      },
    },
    { tool: { name: 'todo', args: { action: 'update', id: 1, status: 'completed' } } },
    { tool: { name: 'todo', args: { action: 'update', id: 2, status: 'in_progress' } } },
    {
      tool: {
        name: 'ask_user_question',
        args: {
          title: '继续验证',
          questions: [
            {
              id: 'go',
              header: '继续',
              question,
              kind: 'single',
              options: [
                { id: 'yes', label: '继续' },
                { id: 'no', label: '停止' },
              ],
            },
          ],
        },
      },
    },
    { text: finalReply },
    // 同一会话继续：真实工具重命名、查看与删除，详情按当次结果记录。
    { tool: { name: 'todo', args: { action: 'update', id: 1, subject: '读协议层（改名）' } } },
    { tool: { name: 'todo', args: { action: 'get', id: 1 } } },
    { tool: { name: 'todo', args: { action: 'delete', id: 2 } } },
    { text: renameReply },
  ])
  await sendMessage(page, `实时记录-${run}`)

  // 待答时：输入区问卷仍是唯一答题入口，消息流只显示等待与关联标识。
  const questionnaire = page.locator('[data-slot="huan-questionnaire"]')
  await expect(questionnaire).toBeVisible()
  const requestId = await questionnaire.getAttribute('data-tool-call-id')
  expect(requestId).toBeTruthy()
  await expect(recordParts(page, 'ask_user_question')).toHaveCount(1)
  const waitingTrigger = recordTrigger(page, 'ask_user_question', 0)
  await expect(waitingTrigger).toContainText('等待交互')
  const waitingCard = await expandRecord(page, 'ask_user_question', 0)
  const waitingBody = waitingCard.locator('[data-slot="huan-questionnaire-tool"]')
  await expect(waitingBody).toHaveAttribute('data-tool-call-id', requestId ?? '')
  await expect(waitingBody).toContainText('在输入区上方的问卷中作答')
  // 不复制题目与答题控件，避免第二个应答入口。
  await expect(waitingBody).not.toContainText(question)
  await expect(waitingCard.locator('textarea, [role="radio"], [role="checkbox"]')).toHaveCount(0)
  await expect(waitingCard.getByRole('button', { name: '提交' })).toHaveCount(0)
  await waitingCard.screenshot({ path: testInfo.outputPath('tool-records-waiting-card.png') })
  await page.screenshot({ path: testInfo.outputPath('tool-records-waiting.png'), fullPage: true })

  // 刷新后待答状态与关联标识仍来自宿主快照。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  await expect(questionnaire).toBeVisible()
  await expect(
    (await expandRecord(page, 'ask_user_question', 0)).locator(
      '[data-slot="huan-questionnaire-tool"]',
    ),
  ).toHaveAttribute(
    'data-tool-call-id',
    (await questionnaire.getAttribute('data-tool-call-id')) ?? '',
  )

  // 提交后：同一工具卡改为回答摘要，不再是等待说明。
  await questionnaire.getByRole('radio', { name: /继续/ }).click()
  await questionnaire.getByRole('button', { name: '提交' }).click()
  await expect(questionnaire).toHaveCount(0)
  await expect(assistantMessages(page).last()).toContainText(finalReply)
  const answeredCard = await expandRecord(page, 'ask_user_question', 0)
  await expect(answeredCard).toContainText(question)
  await expect(answeredCard).toContainText('选择：继续')
  await expect(answeredCard.locator('[data-slot="huan-questionnaire-tool"]')).toHaveAttribute(
    'data-questionnaire-status',
    'answered',
  )

  // todo 记录只描述每次调用；创建卡仍保留当时的待做状态，权威清单在输入区面板。
  await expect(recordTrigger(page, 'todo', 0)).toContainText('创建')
  const created = await expandRecord(page, 'todo', 0)
  await expect(created).toContainText('创建 2 项任务')
  await expect(created.locator('[data-kind="created"]')).toHaveCount(2)
  await expect(created.locator('[data-kind="created"]').first()).toContainText('待做')
  await expect(created).not.toContainText('进行中')
  await expect(recordTrigger(page, 'todo', 2)).toContainText('更新')
  await expect(recordTrigger(page, 'todo', 2)).toContainText('#2')
  await expect(recordTrigger(page, 'todo', 2)).toContainText('进行中')
  // 进行中文案只在状态为进行中时展示，与输入区面板的用词一致。
  const progressed = await expandRecord(page, 'todo', 2)
  await expect(progressed.locator('[data-kind="updated"]')).toContainText('正在接入')
  await expect(page.locator('[data-slot="huan-todo-progress"]')).toHaveAttribute(
    'data-completed',
    '1',
  )
  await page.screenshot({ path: testInfo.outputPath('tool-records-live.png'), fullPage: true })

  // 重命名、查看与删除：标题取自当次结果快照，编号是次要信息。
  await sendMessage(page, `继续记录-${run}`)
  await expect(assistantMessages(page).last()).toContainText(renameReply)

  await expect(recordTrigger(page, 'todo', 3)).toContainText('更新')
  await expect(recordTrigger(page, 'todo', 3)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 3)).toContainText('#1')
  const renamed = await expandRecord(page, 'todo', 3)
  await expect(renamed.locator('[data-kind="updated"]')).toContainText('读协议层（改名）')

  await expect(recordTrigger(page, 'todo', 4)).toContainText('查看')
  await expect(recordTrigger(page, 'todo', 4)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 4)).toContainText('#1')

  // 删除：标题与展开行都来自删除前的任务，不再只报编号。
  await expect(recordTrigger(page, 'todo', 5)).toContainText('删除')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('接入工具')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('#2')
  const liveDelete = await expandRecord(page, 'todo', 5)
  await expect(liveDelete.locator('[data-kind="removed"]')).toContainText('接入工具')
  await liveDelete.screenshot({ path: testInfo.outputPath('tool-records-todo-delete-live.png') })
  await page.screenshot({
    path: testInfo.outputPath('tool-records-live-titles.png'),
    fullPage: true,
  })

  // 刷新后重开：标题来自持久详情，不依赖输入区当前清单。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  await expect(recordTrigger(page, 'todo', 3)).toContainText('读协议层（改名）')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('接入工具')
  await expect(recordTrigger(page, 'todo', 5)).toContainText('#2')
  await recordParts(page, 'todo')
    .nth(5)
    .screenshot({ path: testInfo.outputPath('tool-records-todo-delete-reloaded.png') })
})

test('codemode 与 tool_search 展示脚本、原始输出与已加载工具', async ({
  page,
  request,
}, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `发现-${run}`)
  const workspaceName = `发现工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])

  // 纯算术与本地文本读取：脚本不会在浏览器执行，导入只回放已有记录。
  const successCode = [
    '// @options: {"timeout_ms": 60000}',
    'const text = await tools.read({ path: "sample.txt" })',
    'return text.trim().length * 2',
  ].join('\n')
  const successOutput = 'Script completed\nWall time 0.2 seconds\nOutput:\n84'
  const failedCode = [
    'const missing = await tools.read({ path: "missing.txt" })',
    'return missing.length',
  ].join('\n')
  const failedOutput =
    'Script failed\nWall time 0.1 seconds\nOutput:\nScript error:\nError: ENOENT: missing.txt'
  const searchOutput = [
    'Loaded 2 tools. They are available from your next call:',
    '- mcp__docs__read: Read a page',
    '- mcp__docs__search: Search the docs',
  ].join('\n')
  const damagedSearchOutput = [
    'Loaded 1 tools. They are available from your next call:',
    '- legacy_tool: Damaged-details entry',
  ].join('\n')

  const calls: ImportedCall[] = [
    {
      name: 'codemode',
      args: { code: successCode },
      output: successOutput,
      // SDK 详情里的 calls 与消息上的 nestedCalls 是同一批子调用。
      details: {
        calls: [
          {
            id: 'run/call-1',
            name: 'read',
            args: '{"path":"sample.txt"}',
            status: 'ok',
            durationMs: 4,
          },
        ],
      },
      nestedCalls: {
        complete: true,
        calls: [
          {
            id: 'run/call-1',
            name: 'read',
            arguments: { path: 'sample.txt' },
            status: 'ok',
            durationMs: 4,
          },
        ],
      },
    },
    {
      name: 'codemode',
      args: { code: failedCode },
      output: failedOutput,
      details: { calls: [] },
      isError: true,
    },
    // 只有 script 别名：主要字段不可读，保留通用参数/输出 JSON。
    { name: 'codemode', args: { script: 'const a = 1' }, output: 'DAMAGED-CODEMODE' },
    {
      name: 'tool_search',
      args: { query: 'docs search', limit: 2 },
      output: searchOutput,
      // 名称权威在详情，故意与输出行顺序相反。
      details: { loaded: ['mcp__docs__search', 'mcp__docs__read'] },
    },
    {
      name: 'tool_search',
      args: { query: 'nonexistent' },
      output: 'No matching tools found.',
      details: { loaded: [] },
    },
    // 非法 limit 由 SDK 拒绝，错误正文即结果输出。
    {
      name: 'tool_search',
      args: { query: 'docs', limit: 0 },
      output: 'limit must be a positive integer',
      isError: true,
    },
    // 结果详情损坏：只展示原始输出，不按文本推断已加载工具。
    {
      name: 'tool_search',
      args: { query: 'legacy tools' },
      output: damagedSearchOutput,
      details: { loaded: 'legacy_tool' },
    },
  ]

  await openApp(page)
  await importRecordSession(
    page,
    testInfo,
    workspaceName,
    `tool-records-discovery-${run}.jsonl`,
    importedRecordSessionOf(project.path, `discovery-import-${run}`, calls),
  )

  await expect(recordParts(page, 'codemode')).toHaveCount(3)
  await expect(recordParts(page, 'tool_search')).toHaveCount(4)

  // codemode 成功：标题取首个非空行，脚本逐字高亮，输出不重复头部。
  await expect(recordTrigger(page, 'codemode', 0)).toContainText('执行')
  await expect(recordTrigger(page, 'codemode', 0)).toContainText('// @options:')
  await expect(recordTrigger(page, 'codemode', 0)).toContainText('3 行')
  const scriptCard = await expandRecord(page, 'codemode', 0)
  const codeFrame = scriptCard.locator('[data-slot="huan-codemode-code"]')
  await expect(codeFrame.locator('[data-slot="code-block-line"]')).toHaveCount(3)
  await expect(codeFrame).toContainText('const text = await tools.read({ path: "sample.txt" })')
  await expect(codeFrame).toContainText('return text.trim().length * 2')
  await expect(codeFrame.locator('.huan-syntax-token').first()).toBeVisible()
  await codeFrame.hover()
  await codeFrame.getByRole('button', { name: '复制脚本' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe(successCode)
  await scriptCard.screenshot({ path: testInfo.outputPath('tool-records-codemode-light.png') })

  const outputFrame = scriptCard.locator('[data-slot="huan-codemode-output"]')
  await expect(outputFrame).toContainText('84')
  await expect(outputFrame).toContainText('0.2s')
  // 头部只用于状态与耗时，不在正文重复；复制仍给完整原始输出。
  await expect(outputFrame).not.toContainText('Wall time')
  await expect(outputFrame).not.toContainText('Script completed')
  await outputFrame.hover()
  await outputFrame.getByRole('button', { name: '复制原始输出' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe(successOutput)

  // 子调用仅有一个摘要；没有投影的原始详情仍可在“其他详情”查看。
  const nested = scriptCard.locator('[data-slot="huan-nested-calls"]')
  await expect(nested.locator('li')).toHaveCount(1)
  await expect(nested).toContainText('read')
  await expect(scriptCard.locator('[data-slot="huan-nested-tools"]')).toHaveCount(0)
  await expect(scriptCard.getByText('其他详情')).toHaveCount(1)

  // 失败：默认展开，脚本与错误原文都可读，原始输出仍可复制。
  await expect(recordTrigger(page, 'codemode', 1)).toHaveAttribute('aria-expanded', 'true')
  await expect(recordTrigger(page, 'codemode', 1)).toContainText('失败')
  const failedCard = recordParts(page, 'codemode').nth(1)
  await expect(failedCard.locator('[data-slot="huan-codemode-code"]')).toContainText('missing.txt')
  await expect(failedCard).toContainText('Script error:')
  await expect(failedCard).toContainText('ENOENT')
  await expect(failedCard.locator('[data-slot="huan-codemode-output"]')).toHaveCount(0)
  await expect(failedCard.getByRole('button', { name: '复制原始输出' })).toHaveCount(1)
  await failedCard.screenshot({ path: testInfo.outputPath('tool-records-codemode-failed.png') })

  // 损坏参数：标题回到通用文案，参数与输出以 JSON 展示。
  await expect(recordTrigger(page, 'codemode', 2)).toContainText('已运行 codemode')
  const damagedCode = await expandRecord(page, 'codemode', 2)
  await expect(damagedCode).toContainText('script')
  await expect(damagedCode).toContainText('DAMAGED-CODEMODE')
  await expect(damagedCode.locator('[data-slot="huan-codemode-tool"]')).toHaveCount(0)

  // tool_search 命中：查询与 limit 可读，名称与顺序以结果详情为准。
  await expect(recordTrigger(page, 'tool_search', 0)).toContainText('查找工具')
  await expect(recordTrigger(page, 'tool_search', 0)).toContainText('docs search')
  await expect(recordTrigger(page, 'tool_search', 0)).toContainText('最多 2 个')
  const searchCard = await expandRecord(page, 'tool_search', 0)
  await expect(searchCard).toContainText('最多 2 个工具')
  const loadedRows = searchCard.locator('[data-slot="huan-tool-search-loaded"] li')
  await expect(loadedRows).toHaveCount(2)
  await expect(loadedRows.nth(0)).toContainText('mcp__docs__search')
  await expect(loadedRows.nth(0)).toContainText('Search the docs')
  await expect(loadedRows.nth(1)).toContainText('mcp__docs__read')
  await expect(loadedRows.nth(1)).toContainText('Read a page')
  await searchCard.screenshot({
    path: testInfo.outputPath('tool-records-tool-search-light.png'),
  })

  // 空结果：只给明确结论，不列空清单；原文仍可复制。
  const emptySearch = await expandRecord(page, 'tool_search', 1)
  await expect(emptySearch).toContainText('没有匹配的工具')
  await expect(emptySearch.locator('[data-slot="huan-tool-search-loaded"]')).toHaveCount(0)
  await emptySearch.getByRole('button', { name: '复制原始输出' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe('No matching tools found.')

  // 失败：默认展开并显示 SDK 错误原文。
  await expect(recordTrigger(page, 'tool_search', 2)).toHaveAttribute('aria-expanded', 'true')
  const failedSearch = recordParts(page, 'tool_search').nth(2)
  await expect(failedSearch).toContainText('limit must be a positive integer')

  // 损坏详情：展示原始输出，“其他详情”保留损坏的 loaded 值。
  const rawSearch = await expandRecord(page, 'tool_search', 3)
  const rawFrame = rawSearch.locator('[data-slot="huan-tool-search-output"]')
  await expect(rawFrame).toContainText('Loaded 1 tools')
  await expect(rawFrame).toContainText('legacy_tool')
  await expect(rawSearch.locator('[data-slot="huan-tool-search-loaded"]')).toHaveCount(0)
  await expect(rawSearch.getByText('其他详情')).toHaveCount(1)
  await rawSearch.screenshot({ path: testInfo.outputPath('tool-records-tool-search-raw.png') })

  await page.screenshot({
    path: testInfo.outputPath('tool-records-discovery-light.png'),
    fullPage: true,
  })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  // 深色下单独截取两种卡片，便于核对对比度。
  await recordParts(page, 'codemode')
    .nth(0)
    .screenshot({ path: testInfo.outputPath('tool-records-codemode-dark.png') })
  await recordParts(page, 'tool_search')
    .nth(0)
    .screenshot({ path: testInfo.outputPath('tool-records-tool-search-dark.png') })
  await page.screenshot({
    path: testInfo.outputPath('tool-records-discovery-dark.png'),
    fullPage: true,
  })

  // 刷新后重新打开会话：脚本、嵌套摘要与已加载工具仍来自持久记录。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  const reloadedCode = await expandRecord(page, 'codemode', 0)
  await expect(reloadedCode.locator('[data-slot="huan-codemode-code"]')).toContainText(
    'const text = await tools.read',
  )
  await expect(reloadedCode.locator('[data-slot="huan-codemode-output"]')).toContainText('84')
  await expect(reloadedCode.locator('[data-slot="huan-nested-calls"] li')).toHaveCount(1)
  const reloadedSearch = await expandRecord(page, 'tool_search', 0)
  await expect(reloadedSearch.locator('[data-slot="huan-tool-search-loaded"] li')).toHaveCount(2)
})
