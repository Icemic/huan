/**
 * 消息流第一轮验收：内置文件/命令工具的专门内容与用户 Shell 来源布局。
 *
 * 数据来自真实 Pi SDK：合成模型只决定工具调用，工具由隔离工作区内的真实
 * read/write/edit/bash 执行；不访问个人空间，也不使用付费模型。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, type Page, type TestInfo, test } from '@playwright/test'
import { E2E_HOST_URL } from './config.js'
import {
  assistantMessages,
  createProject,
  createWorkspaceApi,
  messageInput,
  openApp,
  resetStream,
  selectModel,
  sendMessage,
  startNewSession,
  threadListItem,
} from './helpers.js'

test.describe.configure({ mode: 'serial' })

test.afterEach(async ({ request }) => {
  await resetStream(request)
})

async function scriptTurns(
  request: import('@playwright/test').APIRequestContext,
  turns: unknown[],
): Promise<void> {
  const response = await request.post(`${E2E_HOST_URL}/__e2e__/model-turns`, {
    data: { turns },
  })
  expect(response.ok()).toBe(true)
}

/** 按标题文本定位工具折叠触发器（专门工具不再使用“已运行 xxx”）。 */
const toolTrigger = (page: Page, text: string) =>
  page
    .getByRole('button', { name: new RegExp(text.replaceAll('.', '\\.').replaceAll(' ', '\\s*')) })
    .last()

/** 活动组：只按类别定位，避免摘要文本变化导致选择器失效。 */
const activityGroup = (page: Page, category: 'read' | 'edit') =>
  page.locator(`[data-slot="huan-activity-group"][data-activity-category="${category}"]`).last()

const activityTrigger = (page: Page, category: 'read' | 'edit') =>
  activityGroup(page, category).locator('[data-slot="trace-collapsible-trigger"]').first()

/** 展开活动组；组默认折叠，展开后才渲染原有逐项工具卡片。 */
async function expandActivityGroup(page: Page, category: 'read' | 'edit'): Promise<void> {
  const trigger = activityTrigger(page, category)
  if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
}

const normalizedClipboard = async (page: Page): Promise<string> =>
  (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')

test('内置 read/write/edit/bash 使用专门内容并保留原文复制', async ({ page, request }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `消息流-${run}`)
  const workspaceName = `消息流工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  await writeFile(
    join(project.path, 'sample.ts'),
    ['line-1', 'line-2', 'line-3', ''].join('\n'),
    'utf8',
  )

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)

  // write：标题显示写入行数，内容逐行带行号，空行与末尾换行不丢失。
  const content = 'export const a = 1\nexport const b = 2\nexport const c = 3\n'
  await scriptTurns(request, [
    { tool: { name: 'write', args: { path: 'sample.ts', content } } },
    { text: '写入完成' },
  ])
  await sendMessage(page, `写入工具-${run}`)
  await expect(assistantMessages(page).last()).toContainText('写入完成')
  const writeTrigger = toolTrigger(page, '写入 sample.ts')
  await expect(writeTrigger).toContainText('3 行')
  await writeTrigger.click()
  const writeCard = page.locator('[data-slot="huan-write-content"]').last()
  await expect(writeCard).toContainText('export const b = 2')
  await expect(writeCard.locator('[data-slot="code-block-line"]')).toHaveCount(3)
  await expect(writeCard.locator('[style*="--shiki-light"]').first()).toBeVisible()
  await writeCard.hover()
  await writeCard.getByRole('button', { name: '复制写入内容' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe(content)

  await writeFile(
    join(project.path, 'read-sample.ts'),
    'const one = 1\nconst two = 2\nconst three = 3\n',
    'utf8',
  )

  // read：标题只描述请求范围，展开显示精确起始行与最多行数。
  await scriptTurns(request, [
    { tool: { name: 'read', args: { path: 'read-sample.ts', offset: 1, limit: 2 } } },
    { text: '读取完成' },
  ])
  await sendMessage(page, `读取工具-${run}`)
  await expect(assistantMessages(page).last()).toContainText('读取完成')
  const readTrigger = toolTrigger(page, '读取 read-sample.ts')
  await expect(readTrigger).toContainText('1–2 行')
  await readTrigger.click()
  const readCard = page.locator('[data-slot="huan-read-content"]').last()
  await expect(readCard).toContainText('起始行 1 · 最多 2 行')
  await expect(readCard).toContainText('const one = 1')
  await expect(readCard).toContainText('const two = 2')
  await expect(readCard).not.toContainText('const three = 3')
  await expect(readCard).toContainText('more lines in file. Use offset=3 to continue.')
  await expect(
    readCard
      .locator('.huan-syntax-token')
      .filter({ hasText: /^const$/ })
      .first(),
  ).toBeVisible()
  await readCard.hover()
  await readCard.getByRole('button', { name: '复制读取内容' }).click()
  await expect.poll(() => normalizedClipboard(page)).toContain('const one = 1\nconst two = 2\n\n[')

  // edit：成功后展示实际补丁，并保留默认收起的完整替换段。
  await scriptTurns(request, [
    {
      tool: {
        name: 'edit',
        args: {
          path: 'sample.ts',
          edits: [{ oldText: 'export const b = 2', newText: 'export const b = 20' }],
        },
      },
    },
    { text: '编辑完成' },
  ])
  await sendMessage(page, `编辑工具-${run}`)
  await expect(assistantMessages(page).last()).toContainText('编辑完成')
  const editTrigger = toolTrigger(page, '编辑 sample.ts')
  await expect(editTrigger).toContainText('1 处')
  await editTrigger.click()
  const diffCard = page.locator('[data-slot="huan-edit-diff"]').last()
  await expect(diffCard).toContainText('首处第2行')
  await expect(diffCard).toContainText('export const b = 2')
  await expect(diffCard).toContainText('export const b = 20')
  await expect(diffCard.locator('.huan-syntax-token').first()).toBeVisible()
  await expect(diffCard.locator('[data-variant="added"]').first()).toContainText('+')
  await diffCard.hover()
  await diffCard.getByRole('button', { name: '复制补丁' }).click()
  await expect.poll(() => normalizedClipboard(page)).toContain('+export const b = 20')
  const editCard = page
    .locator('[data-slot="trace"]')
    .filter({ has: page.locator('[data-tool-name="edit"]') })
    .last()
  const segments = editCard.locator('summary').filter({ hasText: '替换内容' })
  await expect(segments).toBeVisible()
  await segments.click()
  await expect(page.locator('[data-slot="huan-edit-before"]').last()).toContainText(
    'export const b = 2',
  )
  await expect(page.locator('[data-slot="huan-edit-after"]').last()).toContainText(
    'export const b = 20',
  )

  const beforeCode = page.locator('[data-slot="huan-edit-before"]').last()
  await expect(beforeCode.locator('[style*="--shiki-light"]').first()).toBeVisible()
  const afterCode = page.locator('[data-slot="huan-edit-after"]').last()
  await expect(afterCode.locator('[style*="--shiki-light"]').first()).toBeVisible()
  await afterCode.hover()
  await afterCode.getByRole('button', { name: '复制替换后内容' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe('export const b = 20')

  // bash：命令与输出分成两块，显式 timeout 只显示传入值。
  await scriptTurns(request, [
    { tool: { name: 'bash', args: { command: 'cat sample.ts', timeout: 60 } } },
    { text: '命令完成' },
  ])
  await sendMessage(page, `命令工具-${run}`)
  await expect(assistantMessages(page).last()).toContainText('命令完成')
  const bashTrigger = toolTrigger(page, '执行 cat sample.ts')
  await bashTrigger.click()
  const bashCard = page
    .locator('[data-slot="trace"]')
    .filter({ has: page.locator('[data-tool-name="bash"]') })
    .last()
  await expect(bashCard.locator('[data-slot="huan-command-block"]')).toContainText('超时 60s')
  await expect(
    bashCard.locator('[data-slot="huan-command-block"] .huan-syntax-token').first(),
  ).toBeVisible()
  await expect(bashCard.locator('[data-slot="huan-output-block"]')).toContainText(
    'export const b = 20',
  )

  await expect(writeCard.locator('pre')).toHaveCSS('font-size', '14px')
  await expect(writeCard.locator('[data-slot="code-block-line"]').first()).toHaveCSS(
    'line-height',
    '22px',
  )

  // 空写入、失败多段替换均来自真实工具，失败时仍能查看完整请求。
  await scriptTurns(request, [
    { tool: { name: 'write', args: { path: 'empty.ts', content: '' } } },
    {
      tool: {
        name: 'edit',
        args: {
          path: 'sample.ts',
          edits: [
            { oldText: 'missing-one', newText: 'new-one' },
            { oldText: 'missing-two', newText: 'new-two' },
          ],
        },
      },
    },
    { text: '边界验证完成' },
  ])
  await sendMessage(page, `边界工具-${run}`)
  await expect(assistantMessages(page).last()).toContainText('边界验证完成')
  // 连续的 write 与 edit 折叠为写入组；摘要保留文件名、行数与失败状态。
  const boundaryGroup = activityGroup(page, 'edit')
  await expect(boundaryGroup).toContainText('2 项')
  await expect(boundaryGroup).toContainText('empty.ts（0 行）')
  await expect(boundaryGroup).toContainText('sample.ts（2 处）')
  await expect(boundaryGroup).toContainText('1 个失败')
  await expect(boundaryGroup.locator('[data-slot="huan-activity-error"]')).toContainText('edits[0]')
  await expect(boundaryGroup.locator('[data-slot="huan-tool-part"]')).toHaveCount(0)
  await expandActivityGroup(page, 'edit')
  await toolTrigger(page, '写入 empty.ts').click()
  const emptyCard = page.locator('[data-slot="huan-write-content"]').last()
  await expect(emptyCard).toContainText('空内容 · 0 行')
  const failedEdit = toolTrigger(page, '编辑 sample.ts').last()
  await expect(failedEdit).toHaveAttribute('aria-expanded', 'true')
  const failedBody = failedEdit.locator('..')
  await expect(failedBody).toContainText('missing-one')
  await expect(failedBody).toContainText('missing-two')
  await expect(failedBody.locator('[data-slot="huan-edit-diff"]')).toHaveCount(0)
  await expect(failedBody.locator('[data-slot="huan-edit-before"]')).toHaveCount(2)
  await failedEdit.click()
  await expect(failedEdit).toHaveAttribute('aria-expanded', 'false')

  // 窄屏隐藏标题范围元数据；展开内容不受影响。
  await page.setViewportSize({ width: 390, height: 900 })
  await expect(readTrigger).toBeVisible()
  await expect(readTrigger.getByText('1–2 行')).toBeHidden()
  await expect(readCard).toContainText('起始行 1 · 最多 2 行')
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  await page.screenshot({
    path: test.info().outputPath('message-stream-narrow.png'),
    fullPage: true,
  })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({
    path: test.info().outputPath('message-stream-light.png'),
    fullPage: true,
  })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: test.info().outputPath('message-stream-dark.png'), fullPage: true })

  // 重开历史后专门内容仍来自持久结果，不依赖内存执行状态。
  await page.reload()
  await threadListItem(page, `写入工具-${run}`).click()
  await toolTrigger(page, '执行 cat sample.ts').click()
  await expect(page.locator('[data-slot="huan-output-block"]').last()).toContainText(
    'export const b = 20',
  )
})

test('用户 Shell 右对齐展示来源，命令/输出完整且不提供消息动作', async ({ page }) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  await openApp(page)
  await startNewSession(page, 'workspace')
  await selectModel(page)
  await sendMessage(page, `建立 Shell 会话-${run}`)
  await expect(assistantMessages(page).last()).toBeVisible()

  const command = `printf 'shell-source-${run}\\n'`
  await messageInput(page).fill(`!${command}`)
  await messageInput(page).press('Enter')
  const card = page.locator('[data-slot="huan-bash-message"]').last()
  await expect(card).toContainText(command)
  await expect(card).toContainText('退出码 0')
  const message = page
    .locator('[data-slot="huan-message"][data-role="assistant"]')
    .filter({ has: card })
    .last()
  await expect(message).toHaveAttribute('data-align', 'end')
  // Shell 专用消息不显示助手复制/下载栏。
  await expect(message.getByRole('button', { name: '复制消息' })).toHaveCount(0)
  await expect(message.getByRole('button', { name: '下载此消息的 Markdown' })).toHaveCount(0)

  await expect(message).toHaveCSS('font-size', '14px')
  await card.getByRole('button').first().focus()
  await page.keyboard.press('Enter')
  const commandBlock = page.locator('[data-slot="huan-user-shell-command"]').last()
  const outputBlock = page.locator('[data-slot="huan-user-shell-output"]').last()
  await expect(commandBlock).toContainText(command)
  await expect(outputBlock).toContainText(`shell-source-${run}`)
  await commandBlock.hover()
  await commandBlock.getByRole('button', { name: '复制命令' }).click()
  // 复制命令不含装饰性 `!`。
  await expect.poll(() => normalizedClipboard(page)).toBe(command)

  // !!：保留提示符与上下文排除说明，展开后仍显示完整命令与输出。
  const excluded = `echo shell-excluded-${run}`
  await messageInput(page).fill(`!!${excluded}`)
  await messageInput(page).press('Enter')
  const excludedCard = page.locator('[data-slot="huan-bash-message"]').last()
  await expect(excludedCard).toContainText(`!! ${excluded}`)
  await excludedCard.getByRole('img', { name: '不进入模型上下文' }).hover()
  await expect(page.getByRole('tooltip')).toHaveText('不进入模型上下文')
  await expect(excludedCard.getByRole('img', { name: '不进入模型上下文' })).toBeVisible()
  await excludedCard.getByRole('button').first().click()
  await expect(page.locator('[data-slot="huan-user-shell-command"]').last()).toContainText(excluded)
  await expect(page.locator('[data-slot="huan-user-shell-output"]').last()).toContainText(
    `shell-excluded-${run}`,
  )

  // 非零退出默认展开，标题保留错误退出码。
  const failure = `node -e "console.log('shell-fail-${run}'); process.exit(3)"`
  await messageInput(page).fill(`!${failure}`)
  await messageInput(page).press('Enter')
  const failureCard = page.locator('[data-slot="huan-bash-message"]').last()
  await expect(failureCard).toContainText('退出码 3')
  await expect(failureCard.locator('[data-slot="huan-user-shell-output"]')).toContainText(
    `shell-fail-${run}`,
  )
  await page.setViewportSize({ width: 390, height: 900 })
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  await page.screenshot({ path: test.info().outputPath('user-shell-narrow.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({ path: test.info().outputPath('user-shell-light.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: test.info().outputPath('user-shell-dark.png'), fullPage: true })
})

test('导入历史保留零值、空值及 SDK 支持的工具参数形状', async ({ page, request }, testInfo) => {
  const project = await createProject(request, `参数边界-${Date.now().toString(36)}`)
  const workspaceName = `参数边界工作区-${Date.now().toString(36)}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  const cases = [
    { name: 'read', args: { path: 'zero.ts', offset: 0, limit: 200 }, output: 'ZERO-READ' },
    { name: 'read', args: { path: 'null.ts', offset: null, limit: null }, output: 'NULL-READ' },
    { name: 'read', args: { path: 'limit-zero.ts', limit: 0 }, output: '' },
    { name: 'bash', args: { command: 'echo null', timeout: null }, output: 'NULL-TIMEOUT' },
    { name: 'bash', args: { command: '' }, output: '' },
    { name: 'write', args: { path: 'empty.ts', content: '' }, output: 'EMPTY-WRITE' },
    {
      name: 'edit',
      args: { path: 'object.ts', edits: { oldText: 'before-object', newText: '' } },
      output: 'OBJECT-EDIT',
    },
    {
      name: 'edit',
      args: { path: 'json.ts', edits: '[{"oldText":"before-json","newText":"after-json"}]' },
      output: 'JSON-EDIT',
    },
    {
      name: 'edit',
      args: { path: 'legacy.ts', oldText: 'before-legacy', newText: '' },
      output: 'LEGACY-EDIT',
    },
  ]
  const timestamp = Date.now()
  const entries: unknown[] = [
    {
      type: 'session',
      version: 3,
      id: `edges-${timestamp}`,
      timestamp: new Date(timestamp).toISOString(),
      cwd: project.path,
    },
  ]
  let parentId: string | null = null
  for (const [index, item] of cases.entries()) {
    const callId = `call-${index}`
    const assistantId = `assistant-${index}`
    const resultId = `result-${index}`
    entries.push(
      {
        type: 'message',
        id: assistantId,
        parentId,
        timestamp: new Date(timestamp + index * 2 + 1).toISOString(),
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', id: callId, name: item.name, arguments: item.args }],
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
          timestamp: timestamp + index * 2 + 1,
        },
      },
      {
        type: 'message',
        id: resultId,
        parentId: assistantId,
        timestamp: new Date(timestamp + index * 2 + 2).toISOString(),
        message: {
          role: 'toolResult',
          toolCallId: callId,
          toolName: item.name,
          content: [{ type: 'text', text: item.output }],
          isError: false,
          timestamp: timestamp + index * 2 + 2,
        },
      },
    )
    parentId = resultId
  }
  const sourcePath = testInfo.outputPath('tool-parameter-edges.jsonl')
  await writeFile(sourcePath, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`)
  await openApp(page)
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

  // 相邻同类调用已折叠为活动组；展开后仍是原有逐项工具卡片。
  await expandActivityGroup(page, 'read')
  await expandActivityGroup(page, 'edit')

  for (const [index, item] of cases.entries()) {
    const card = page.locator('[data-slot="huan-tool-part"]').filter({
      has: page.locator(`[data-tool-call-id="call-${index}"]`),
    })
    const trigger = card.locator('[data-slot="trace-collapsible-trigger"]').first()
    await expect(trigger).not.toContainText('已运行')
    await trigger.click()
    if (item.output) await expect(card).toContainText(item.output)
    if (index === 0) {
      await expect(trigger).toContainText('1–200 行')
      await expect(card).toContainText('起始行 1（offset: 0）')
    }
    if (index === 1 || index === 3) {
      await card.getByText('其他参数', { exact: true }).click()
      await expect(card).toContainText('null')
    }
    if (index === 2) {
      await expect(trigger).toContainText('最多 0 行')
      await expect(card).toContainText('空内容')
    }
    if (index === 4) await expect(card.locator('[data-slot="huan-command-block"]')).toBeVisible()
    if (index >= 6) await expect(card.locator('[data-slot="huan-edit-before"]')).toBeVisible()
  }
})

test('活动组按类别折叠，摘要、错误与面板归属保持', async ({ page, request }, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `活动组-${run}`)
  const workspaceName = `活动组工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  await writeFile(
    join(project.path, 'activity.ts'),
    ['const one = 1', 'const two = 2', ''].join('\n'),
    'utf8',
  )
  const finalReply = `活动组完成-${run}`
  const taskSubject = `分组任务-${run}`

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)

  await scriptTurns(request, [
    { tool: { name: 'read', args: { path: 'activity.ts' } } },
    { tool: { name: 'read', args: { path: 'missing-activity.ts' } } },
    // Bash 运行期间读取组已存在且仍折叠：手动展开后不会被后续事件重置。
    { tool: { name: 'bash', args: { command: 'node -e "setTimeout(()=>{},2000)"' } } },
    { tool: { name: 'todo', args: { action: 'create', tasks: [{ subject: taskSubject }] } } },
    {
      tool: {
        name: 'edit',
        args: {
          path: 'activity.ts',
          edits: [{ oldText: 'const two = 2', newText: 'const two = 20' }],
        },
      },
    },
    {
      tool: {
        name: 'write',
        args: { path: 'activity-new.ts', content: 'export const added = true\n' },
      },
    },
    {
      tool: {
        name: 'ask_user_question',
        args: {
          title: '是否继续',
          questions: [
            {
              id: 'go',
              header: '继续',
              question: '是否继续执行？',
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
  ])
  await sendMessage(page, `活动组-${run}`)

  // 读取：连续两次调用折叠为一组，摘要含目标与失败状态。
  const readGroup = activityGroup(page, 'read')
  await expect(readGroup).toContainText('读取')
  await expect(readGroup).toContainText('2 项')
  await expect(readGroup).toContainText('activity.ts')
  await expect(readGroup).toContainText('missing-activity.ts')
  await expect(readGroup).toContainText('1 个失败')
  const readError = readGroup.locator('[data-slot="huan-activity-error"]')
  await expect(readError).toBeVisible()
  await expect(readError).toContainText('no such file')
  // 折叠时成员工具行不在组外重复绘制。
  await expect(readGroup.locator('[data-slot="huan-tool-part"]')).toHaveCount(0)

  // 折叠态截图：组头摘要与组外错误短摘要可见。
  await page.screenshot({ path: testInfo.outputPath('activity-group-collapsed-light.png') })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: testInfo.outputPath('activity-group-collapsed-dark.png') })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // 运行中手动展开：后续工具、问卷与结算事件不得重置选择。
  const readTrigger = activityTrigger(page, 'read')
  await readTrigger.click()
  await expect(readTrigger).toHaveAttribute('aria-expanded', 'true')
  await expect(readGroup.locator('[data-slot="huan-tool-part"]')).toHaveCount(2)
  await expect(readGroup.locator('[data-tool-name="read"]')).toHaveCount(2)
  // 组内仍保留“错误默认展开”的逐项语义。
  await expect(
    readGroup.locator('[data-slot="huan-tool-part"] [aria-expanded="true"]'),
  ).toHaveCount(1)
  const questionnaire = page.locator('[data-slot="huan-questionnaire"]')
  await expect(questionnaire).toBeVisible()
  await expect(readTrigger).toHaveAttribute('aria-expanded', 'true')

  // 收起后错误摘要仍然可见，不会因为折叠而隐藏失败信息。
  await readTrigger.click()
  await expect(readTrigger).toHaveAttribute('aria-expanded', 'false')
  await expect(readGroup.locator('[data-slot="huan-tool-part"]')).toHaveCount(0)
  await expect(readError).toBeVisible()

  // Bash 与问卷保持单项工具行，不进入活动组。
  await expect(
    page.locator('[data-slot="huan-activity-group"] [data-tool-name="bash"]'),
  ).toHaveCount(0)
  await expect(page.locator('[data-tool-name="bash"]')).toHaveCount(1)
  await expect(
    page.locator('[data-slot="huan-activity-group"] [data-tool-name="ask_user_question"]'),
  ).toHaveCount(0)

  // Todo 仍在输入区上方的固定面板，不进入消息组。
  const todo = page.locator('[data-slot="huan-todo-progress"]')
  await expect(todo).toBeVisible()
  await expect(todo).toHaveAttribute('data-count', '1')
  await expect(todo).toHaveAttribute('data-completed', '0')
  await expect(
    page.locator('[data-slot="huan-chat-messages"] [data-slot="huan-todo-progress"]'),
  ).toHaveCount(0)

  // 写入组：摘要保留每个文件名与已投影的行数/差异计数。
  const editGroup = activityGroup(page, 'edit')
  await expect(editGroup).toContainText('编辑与写入')
  await expect(editGroup).toContainText('2 项')
  await expect(editGroup).toContainText('activity.ts（+1 −1）')
  await expect(editGroup).toContainText('activity-new.ts（1 行）')
  await expect(editGroup.locator('[data-slot="huan-tool-part"]')).toHaveCount(0)

  // 作答问卷后本轮结束，展开写入组显示原有逐项卡片与差异内容。
  await questionnaire.getByRole('radio', { name: /继续/ }).click()
  await questionnaire.getByRole('button', { name: '提交' }).click()
  await expect(questionnaire).toHaveCount(0)
  await expect(assistantMessages(page).last()).toContainText(finalReply)
  await expandActivityGroup(page, 'edit')
  await toolTrigger(page, '编辑 activity.ts').click()
  await expect(page.locator('[data-slot="huan-edit-diff"]').last()).toContainText('const two = 20')
  await toolTrigger(page, '写入 activity-new.ts').click()
  await expect(page.locator('[data-slot="huan-write-content"]').last()).toContainText(
    'export const added = true',
  )
  await expect(readTrigger).toHaveAttribute('aria-expanded', 'false')

  // 窄列换行：两个文件名都在摘要里，且不产生横向滚动。
  await page.setViewportSize({ width: 390, height: 900 })
  await expect(editGroup).toContainText('activity-new.ts')
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({
    path: testInfo.outputPath('activity-groups-light.png'),
    fullPage: true,
  })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: testInfo.outputPath('activity-groups-dark.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // 冷读后组按默认折叠恢复，不跨窗口保留手动状态。
  await page.reload()
  await threadListItem(page, `活动组-${run}`).click()
  await expect(activityTrigger(page, 'read')).toHaveAttribute('aria-expanded', 'false')
  await expect(activityGroup(page, 'read').locator('[data-slot="huan-tool-part"]')).toHaveCount(0)
  await expect(
    activityGroup(page, 'read').locator('[data-slot="huan-activity-error"]'),
  ).toContainText('no such file')
  await expandActivityGroup(page, 'read')
  await expect(activityGroup(page, 'read').locator('[data-slot="huan-tool-part"]')).toHaveCount(2)
})

/** 按发生顺序定位 ls 工具卡；同路径多次调用靠序号区分。 */
const lsParts = (page: Page) =>
  page
    .locator('[data-slot="huan-tool-part"]')
    .filter({ has: page.locator('[data-tool-name="ls"]') })

const lsTrigger = (page: Page, index: number) =>
  lsParts(page).nth(index).locator('[data-slot="trace-collapsible-trigger"]').first()

test('ls 显示路径、条目与上限提示，错误与空目录保持可读', async ({ page, request }, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `目录列表-${run}`)
  const workspaceName = `目录列表工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  await mkdir(join(project.path, 'src', 'nested'), { recursive: true })
  await mkdir(join(project.path, 'empty-dir'), { recursive: true })
  await writeFile(join(project.path, 'src', '.env'), 'KEY=1\n', 'utf8')
  await writeFile(join(project.path, 'src', 'app.ts'), 'export const a = 1\n', 'utf8')
  await writeFile(join(project.path, 'src', 'b.ts'), 'export const b = 2\n', 'utf8')
  const sessionTitle = `目录列表-${run}`
  const finalReply = `目录列表完成-${run}`

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    { tool: { name: 'ls', args: { path: 'src' } } },
    { tool: { name: 'ls', args: { path: 'src', limit: 2 } } },
    { tool: { name: 'ls', args: { path: 'missing-dir' } } },
    { tool: { name: 'ls', args: { path: 'empty-dir' } } },
    { tool: { name: 'ls', args: {} } },
    { text: finalReply },
  ])
  await sendMessage(page, sessionTitle)
  await expect(assistantMessages(page).last()).toContainText(finalReply)

  // 每个 ls 调用仍是独立工具行，不进入活动组。
  await expect(lsParts(page)).toHaveCount(5)
  await expect(page.locator('[data-slot="huan-activity-group"] [data-tool-name="ls"]')).toHaveCount(
    0,
  )

  // 无 limit：标题只显示路径，展开后按行列出条目、目录带 `/` 后缀。
  await expect(lsTrigger(page, 0)).toContainText('列出')
  await expect(lsTrigger(page, 0)).toContainText('src')
  await lsTrigger(page, 0).click()
  const listing = page.locator('[data-slot="huan-ls-listing"]').last()
  await expect(listing).toContainText('4 项')
  await expect(listing).toContainText('.env')
  await expect(listing).toContainText('app.ts')
  await expect(listing).toContainText('b.ts')
  await expect(listing.locator('li').last()).toHaveText('nested/')
  await listing.hover()
  await listing.getByRole('button', { name: '复制目录列表' }).click()
  // 复制的是 SDK 原始输出，不是重新拼装后的列表。
  await expect.poll(() => normalizedClipboard(page)).toBe('.env\napp.ts\nb.ts\nnested/')

  // 显式 limit：标题标注上限，展开后给出条目数与上限提示；
  // SDK 追加在输出末尾的提示行不作为条目重复展示。
  await expect(lsTrigger(page, 1)).toContainText('最多 2 项')
  await lsTrigger(page, 1).click()
  const limitedPart = lsParts(page).nth(1)
  const limited = page.locator('[data-slot="huan-ls-listing"]').last()
  await expect(limited).toContainText('2 项')
  await expect(limitedPart).toContainText('已达 2 项上限')
  // SDK 提示行已转为中文上限提示，不在列表里重复出现。
  await expect(limitedPart).not.toContainText('entries limit reached')
  await limited.hover()
  await limited.getByRole('button', { name: '复制目录列表' }).click()
  await expect
    .poll(() => normalizedClipboard(page))
    .toMatch(/^\.env\napp\.ts\n[\s\S]*entries limit reached/)

  // 失败：默认展开并显示 SDK 错误原文，不生成目录列表块。
  const failed = lsParts(page).nth(2)
  await expect(lsTrigger(page, 2)).toHaveAttribute('aria-expanded', 'true')
  await expect(lsTrigger(page, 2)).toContainText('失败')
  await expect(failed).toContainText('missing-dir')
  await expect(failed).toContainText('Path not found')
  await expect(failed.locator('[data-slot="huan-ls-listing"]')).toHaveCount(0)

  // 空目录：显示空状态，不把 SDK 哨兵文本当成条目。
  await lsTrigger(page, 3).click()
  const empty = page.locator('[data-slot="huan-ls-listing"]').last()
  await expect(empty).toContainText('空目录')
  await expect(empty).toContainText('0 项')
  await expect(empty).not.toContainText('empty directory')

  // 省略 path：标题用 "." 表示会话起始目录。
  await expect(lsTrigger(page, 4)).toContainText('.')
  await lsTrigger(page, 4).click()
  const rootListing = page.locator('[data-slot="huan-ls-listing"]').last()
  await expect(rootListing).toContainText('empty-dir/')
  await expect(rootListing).toContainText('src/')
  await expect(rootListing).toContainText('2 项')

  // 窄屏时侧栏仍保留可用宽度，目录项应正常换行且不产生页面横向滚动。
  await page.setViewportSize({ width: 640, height: 900 })
  await expect(lsTrigger(page, 1).getByText('最多 2 项')).toBeHidden()
  await expect(limitedPart).toContainText('已达 2 项上限')
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  await page.screenshot({ path: testInfo.outputPath('ls-narrow-640.png'), fullPage: true })
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('ls-light.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: testInfo.outputPath('ls-dark.png'), fullPage: true })

  // 重开历史后列表仍来自持久结果。
  await page.reload()
  await threadListItem(page, sessionTitle).click()
  await lsTrigger(page, 0).click()
  await expect(page.locator('[data-slot="huan-ls-listing"]').last()).toContainText('nested/')
})

test('导入的 ls 结果按详情展示截断，损坏参数回落通用 JSON', async ({ page, request }, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `导入目录-${run}`)
  const workspaceName = `导入目录工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  const truncation = {
    truncated: true,
    truncatedBy: 'bytes',
    outputLines: 2,
    outputBytes: 2048,
    totalBytes: 10240,
    maxBytes: 51200,
    lastLinePartial: false,
  }
  const timestamp = Date.now()
  const entries: unknown[] = [
    {
      type: 'session',
      version: 3,
      id: `ls-import-${timestamp}`,
      timestamp: new Date(timestamp).toISOString(),
      cwd: project.path,
    },
  ]
  const cases = [
    {
      args: { path: 'truncated-dir' },
      output: 'first-entry.ts\nsecond-entry.ts',
      details: { entryLimitReached: 500, truncation },
    },
    // path 明确不可读：保留通用参数/输出 JSON，不猜测目录。
    { args: { path: 42 }, output: 'PATTERN-LESS', details: undefined },
  ]
  let parentId: string | null = null
  for (const [index, item] of cases.entries()) {
    const callId = `ls-call-${index}`
    const assistantId = `ls-assistant-${index}`
    const resultId = `ls-result-${index}`
    entries.push(
      {
        type: 'message',
        id: assistantId,
        parentId,
        timestamp: new Date(timestamp + index * 2 + 1).toISOString(),
        message: {
          role: 'assistant',
          content: [{ type: 'toolCall', id: callId, name: 'ls', arguments: item.args }],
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
          timestamp: timestamp + index * 2 + 1,
        },
      },
      {
        type: 'message',
        id: resultId,
        parentId: assistantId,
        timestamp: new Date(timestamp + index * 2 + 2).toISOString(),
        message: {
          role: 'toolResult',
          toolCallId: callId,
          toolName: 'ls',
          content: [{ type: 'text', text: item.output }],
          ...(item.details === undefined ? {} : { details: item.details }),
          isError: false,
          timestamp: timestamp + index * 2 + 2,
        },
      },
    )
    parentId = resultId
  }
  const sourcePath = testInfo.outputPath('ls-import.jsonl')
  await writeFile(sourcePath, `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`)

  await openApp(page)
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

  // 详情内的条目上限与字节截断各出现一次，原始详情仍可查。
  await lsTrigger(page, 0).click()
  const card = lsParts(page).nth(0)
  await expect(card.locator('[data-slot="huan-ls-listing"]')).toContainText('2 项')
  await expect(card).toContainText('已达 500 项上限')
  await expect(card).toContainText('上限 50 KB')
  await card.getByText('其他详情', { exact: true }).click()
  await expect(card).toContainText('truncatedBy')

  // 损坏参数：标题回到通用文案，参数以 JSON 展示。
  const fallback = lsParts(page).nth(1)
  const fallbackTrigger = fallback.locator('[data-slot="trace-collapsible-trigger"]').first()
  await expect(fallbackTrigger).toContainText('已运行 ls')
  await fallbackTrigger.click()
  await expect(fallback).toContainText('参数')
  await expect(fallback).toContainText('42')
  await expect(fallback).toContainText('PATTERN-LESS')
  await expect(fallback.locator('[data-slot="huan-ls-listing"]')).toHaveCount(0)
})

/** 按工具名定位查找类工具卡；活动组展开后才渲染成员卡片。 */
const searchParts = (page: Page, toolName: 'grep' | 'find') =>
  page
    .locator('[data-slot="huan-tool-part"]')
    .filter({ has: page.locator(`[data-tool-name="${toolName}"]`) })

const searchTrigger = (page: Page, toolName: 'grep' | 'find', index: number) =>
  searchParts(page, toolName).nth(index).locator('[data-slot="trace-collapsible-trigger"]').first()

interface ImportedToolCall {
  name: 'grep' | 'find'
  args: unknown
  output: string
  details?: unknown
  isError?: boolean
}

/**
 * 构造导入用的会话条目：起始会话 + 逐条工具调用与结果。
 *
 * grep / find 依赖外部 rg、fd 二进制，浏览器验收改为导入固定输出，避免每次
 * 运行时下载工具；输出文本与详情严格按 Pi SDK 1.4.0 的实际格式书写。
 */
const importedSearchSessionOf = (
  cwd: string,
  id: string,
  calls: readonly ImportedToolCall[],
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
  let sequence = 0
  for (const [index, call] of calls.entries()) {
    const callId = `${id}-call-${index}`
    const assistantId = `${id}-assistant-${index}`
    const resultId = `${id}-result-${index}`
    const callTime = timestamp + sequence * 2 + 1
    const resultTime = callTime + 1
    sequence += 1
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
async function importSearchSession(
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

test('grep 显示查询摘要与匹配块，无匹配、失败与损坏参数保持可读', async ({
  page,
  request,
}, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `内容查找-${run}`)
  const workspaceName = `内容查找工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  // SDK 带上下文时：匹配行 `路径:行号: 文本`，上下文行 `路径-行号- 文本`，
  // 同一匹配块里上下文行会出现在匹配行之前。
  const matched = [
    'src/a.ts-2- export const b = 2',
    'src/a.ts:3: // TODO fix',
    'src/a.ts-4- export const c = 3',
    'src/b.ts-7- const y = 2',
    'src/b.ts:8: // TODO here',
    '',
    '[2 matches limit reached. Use limit=4 for more, or refine pattern. 50.0KB limit reached]',
  ].join('\n')
  const truncation = {
    truncated: true,
    truncatedBy: 'bytes',
    outputLines: 5,
    outputBytes: 2048,
    totalBytes: 10240,
    maxBytes: 51200,
    lastLinePartial: false,
  }
  const entries = importedSearchSessionOf(project.path, `grep-import-${run}`, [
    {
      name: 'grep',
      args: {
        pattern: 'TODO',
        path: 'src',
        glob: '*.ts',
        ignoreCase: true,
        context: 1,
        limit: 2,
      },
      output: matched,
      details: { matchLimitReached: 2, linesTruncated: true, truncation },
    },
    { name: 'grep', args: { pattern: 'NOPE' }, output: 'No matches found' },
    {
      name: 'grep',
      args: { pattern: 'TODO', path: 'missing' },
      output: 'Path not found: /missing',
      isError: true,
    },
    // pattern 明确不可读：保留通用参数/输出 JSON，不猜测搜索内容。
    { name: 'grep', args: { pattern: 42 }, output: 'PATTERN-LESS' },
  ])

  await openApp(page)
  await importSearchSession(page, testInfo, workspaceName, `grep-import-${run}.jsonl`, entries)

  // 活动分组逻辑不变：连续排查类调用仍归入同一个读取组，展开后才渲染成员。
  await expect(activityTrigger(page, 'read')).toContainText('查找')
  await expandActivityGroup(page, 'read')
  await expect(
    page.locator('[data-slot="huan-activity-group"] [data-tool-name="grep"]'),
  ).toHaveCount(4)
  await expect(searchParts(page, 'grep')).toHaveCount(4)

  // 首条：标题显示动作、模式与搜索范围；展开后先给出完整查询摘要。
  await expect(searchTrigger(page, 'grep', 0)).toContainText('搜索')
  await expect(searchTrigger(page, 'grep', 0)).toContainText('TODO')
  await expect(searchTrigger(page, 'grep', 0)).toContainText('src')
  await searchTrigger(page, 'grep', 0).click()
  const first = searchParts(page, 'grep').nth(0)
  await expect(first).toContainText(
    '路径 src · glob *.ts · 忽略大小写 · 上下文 1 行 · 最多 2 条匹配',
  )
  const results = first.locator('[data-slot="huan-grep-results"]')
  await expect(results).toContainText('2 条匹配')
  // 按文件分组，匹配行与上下文行分别标注。
  await expect(results).toContainText('src/a.ts')
  await expect(results).toContainText('src/b.ts')
  await expect(results.locator('[data-kind="match"]')).toHaveCount(2)
  await expect(results.locator('[data-kind="context"]')).toHaveCount(3)
  await expect(results).toContainText('// TODO here')
  await expect(results.locator('[data-kind="context"]').first()).toContainText('export const b = 2')
  // 上限、字节截断与行截断各自出现一次，SDK 的原始提示行不再重复展示。
  await expect(first).toContainText('已达 2 条匹配上限')
  await expect(first).toContainText('上限 50 KB')
  await expect(first).toContainText('部分匹配行已截断')
  await expect(first).not.toContainText('matches limit reached')
  await results.hover()
  await results.getByRole('button', { name: '复制原始输出' }).click()
  // 复制的是 SDK 原始输出，包含提示块。
  await expect.poll(() => normalizedClipboard(page)).toBe(matched)

  // 无匹配：保留原输出可复制，只显示空状态。
  await searchTrigger(page, 'grep', 1).click()
  const empty = searchParts(page, 'grep').nth(1)
  await expect(empty.locator('[data-slot="huan-grep-results"]')).toContainText('0 条匹配')
  await expect(empty.locator('[data-slot="huan-grep-results"]')).toContainText('无匹配')
  await expect(empty).not.toContainText('No matches found')

  // 失败：默认展开并显示 SDK 错误原文，不生成结果块。
  const failed = searchParts(page, 'grep').nth(2)
  await expect(searchTrigger(page, 'grep', 2)).toHaveAttribute('aria-expanded', 'true')
  await expect(searchTrigger(page, 'grep', 2)).toContainText('失败')
  await expect(failed).toContainText('Path not found: /missing')
  await expect(failed.locator('[data-slot="huan-grep-results"]')).toHaveCount(0)

  // 损坏参数：标题回到通用文案，参数以 JSON 展示。
  const fallback = searchParts(page, 'grep').nth(3)
  await expect(searchTrigger(page, 'grep', 3)).toContainText('已运行 grep')
  await searchTrigger(page, 'grep', 3).click()
  await expect(fallback).toContainText('参数')
  await expect(fallback).toContainText('42')
  await expect(fallback).toContainText('PATTERN-LESS')
  await expect(fallback.locator('[data-slot="huan-grep-results"]')).toHaveCount(0)

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('grep-light.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.add('dark'))
  await page.screenshot({ path: testInfo.outputPath('grep-dark.png'), fullPage: true })
  await page.evaluate(() => document.documentElement.classList.remove('dark'))

  // 窄屏：查询摘要与长文本换行，不产生页面横向滚动。
  await page.setViewportSize({ width: 640, height: 900 })
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    .toBe(true)
  await page.screenshot({ path: testInfo.outputPath('grep-narrow-640.png'), fullPage: true })
})

test('find 显示文件结果与上限提示，空结果保持可读', async ({ page, request }, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const project = await createProject(request, `文件查找-${run}`)
  const workspaceName = `文件查找工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  // SDK 输出相对路径（目录带 "/"），末尾追加空行 + 方括号提示块。
  const matched = [
    'a.ts',
    'nested/b.ts',
    '',
    '[2 results limit reached. Use limit=4 for more]',
  ].join('\n')
  const entries = importedSearchSessionOf(project.path, `find-import-${run}`, [
    {
      name: 'find',
      args: { pattern: '*.ts', path: 'src', limit: 2 },
      output: matched,
      details: { resultLimitReached: 2 },
    },
    { name: 'find', args: { pattern: '*.md' }, output: 'No files found matching pattern' },
  ])

  await openApp(page)
  await importSearchSession(page, testInfo, workspaceName, `find-import-${run}.jsonl`, entries)

  await expandActivityGroup(page, 'read')
  await expect(
    page.locator('[data-slot="huan-activity-group"] [data-tool-name="find"]'),
  ).toHaveCount(2)

  await expect(searchTrigger(page, 'find', 0)).toContainText('查找')
  await expect(searchTrigger(page, 'find', 0)).toContainText('*.ts')
  await expect(searchTrigger(page, 'find', 0)).toContainText('src')
  await searchTrigger(page, 'find', 0).click()
  const first = searchParts(page, 'find').nth(0)
  await expect(first).toContainText('路径 src · 最多 2 个结果')
  const results = first.locator('[data-slot="huan-find-results"]')
  await expect(results).toContainText('2 个文件')
  await expect(results.locator('li')).toHaveText(['a.ts', 'nested/b.ts'])
  // 上限提示来自详情，SDK 原始提示行不重复展示。
  await expect(first).toContainText('已达 2 个结果上限')
  await expect(first).not.toContainText('results limit reached')
  await results.hover()
  await results.getByRole('button', { name: '复制原始输出' }).click()
  await expect.poll(() => normalizedClipboard(page)).toBe(matched)

  // 空结果：显示空状态而不是 SDK 哨兵文本。
  await searchTrigger(page, 'find', 1).click()
  const empty = searchParts(page, 'find').nth(1)
  await expect(empty.locator('[data-slot="huan-find-results"]')).toContainText('0 个文件')
  await expect(empty.locator('[data-slot="huan-find-results"]')).toContainText('无匹配文件')
  await expect(empty).not.toContainText('No files found matching pattern')

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.screenshot({ path: testInfo.outputPath('find-light.png'), fullPage: true })
})
