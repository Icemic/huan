/**
 * 会话 Todo 浏览器验收。
 *
 * 由隔离后端的脚本化模型真实调用内置 `todo` 工具：运行中即可看到进度，
 * 完成项默认折叠且可展开回看，续一轮不删除清单，刷新后从会话分支恢复，
 * 清空后整行隐藏。最后一步用待答问卷保持运行未结算，避免「运行中可见」
 * 变成事后断言。
 */
import { expect, test } from '@playwright/test'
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

/** 脚本化模型轮次（与 /__e2e__/model-turns 入口一致）。 */
async function scriptTurns(
  request: import('@playwright/test').APIRequestContext,
  turns: unknown[],
): Promise<void> {
  const response = await request.post(`${E2E_HOST_URL}/__e2e__/model-turns`, { data: { turns } })
  expect(response.ok()).toBe(true)
}

const todo = (page: import('@playwright/test').Page) =>
  page.locator('[data-slot="huan-todo-progress"]')

const unfinished = (page: import('@playwright/test').Page, text: string) =>
  page.locator('[data-slot="huan-todo-item"]').filter({ hasText: text })

test('运行中可见、完成折叠、续轮保留、刷新恢复与清空隐藏', async ({ page, request }, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `任务-${run}`)
  const workspaceName = `任务工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  const finalReply = `任务清点完成-${run}`

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    {
      tool: {
        name: 'todo',
        args: {
          action: 'create',
          tasks: [{ subject: '读协议层', activeForm: '正在读协议层' }, { subject: '接入工具' }],
        },
      },
    },
    { tool: { name: 'todo', args: { action: 'update', id: 1, status: 'completed' } } },
    { tool: { name: 'todo', args: { action: 'update', id: 2, status: 'in_progress' } } },
    // 用待答问卷把运行保持在未结算状态，下面的进度断言发生在运行中。
    {
      tool: {
        name: 'ask_user_question',
        args: {
          title: '继续验证',
          questions: [
            {
              id: 'next',
              header: '下一步',
              question: '是否继续验证？',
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
  await sendMessage(page, `请跟踪任务-${run}`)

  // 先确认本轮确实停在待答问卷，再检查实时任务进度。
  const card = page.locator('[data-slot="huan-questionnaire"]')
  await expect(card).toBeVisible()
  await expect(todo(page)).toBeVisible()
  await expect(todo(page)).toHaveAttribute('data-count', '2')
  await expect(todo(page)).toHaveAttribute('data-completed', '1')
  await expect(todo(page)).toContainText('1/2')
  await expect(todo(page).locator('[data-slot="huan-todo-active"]')).toHaveText('接入工具')
  await expect(page.locator('[data-slot="huan-todo-unfinished"]')).toBeHidden()
  await page.screenshot({ path: testInfo.outputPath('todo-running.png') })

  // 应答问卷让本轮继续到文本结算；清单保留。
  await card.getByRole('radio', { name: /继续/ }).click()
  await card.getByRole('button', { name: '提交' }).click()
  await expect(card).toHaveCount(0)
  await expect(assistantMessages(page).last()).toContainText(finalReply)
  await expect(todo(page)).toHaveAttribute('data-completed', '1')

  // 展开面板：未完成项可见，已完成项默认收在独立分组里。
  await todo(page).getByRole('button', { name: '展开任务进度' }).click()
  await expect(unfinished(page, '接入工具')).toBeVisible()
  await expect(page.locator('[data-slot="huan-todo-completed"]')).toBeHidden()
  await page
    .locator('[data-slot="huan-todo-progress"]')
    .getByRole('button', { name: '展开已完成任务' })
    .click()
  await expect(unfinished(page, '读协议层')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('todo-expanded.png') })

  // 刷新后从会话分支恢复清单；面板与分组回到默认折叠。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  await expect(todo(page)).toHaveAttribute('data-count', '2')
  await expect(todo(page)).toContainText('1/2')
  await expect(page.locator('[data-slot="huan-todo-unfinished"]')).toBeHidden()

  // 续一轮只读清单：已完成项保留，不因新消息而删除。
  await scriptTurns(request, [
    { tool: { name: 'todo', args: { action: 'list' } } },
    { text: `续轮保留-${run}` },
  ])
  await sendMessage(page, `继续一轮-${run}`)
  await expect(assistantMessages(page).last()).toContainText(`续轮保留-${run}`)
  await expect(todo(page)).toHaveAttribute('data-count', '2')
  await expect(todo(page)).toHaveAttribute('data-completed', '1')

  // 清空后整行隐藏。
  await scriptTurns(request, [
    { tool: { name: 'todo', args: { action: 'clear' } } },
    { text: `已清空-${run}` },
  ])
  await sendMessage(page, `清空任务-${run}`)
  await expect(assistantMessages(page).last()).toContainText(`已清空-${run}`)
  await expect(todo(page)).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('todo-cleared.png') })
})
