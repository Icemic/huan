/**
 * GUI 提问工具（ask_user_question）浏览器验收。
 *
 * 由隔离后端脚本化模型真实调用内置工具，验证单选/多选/开放题作答、
 * 页签切换与折叠、刷新后待答恢复、提交后继续，以及拒答与停止运行的
 * 不同结局；截图输出供主 agent 查看。
 */
import { expect, test } from '@playwright/test'
import { E2E_HOST_URL } from './config.js'
import {
  assistantMessages,
  createProject,
  createWorkspaceApi,
  DEFAULT_REPLY,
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

const card = (page: import('@playwright/test').Page) =>
  page.locator('[data-slot="huan-questionnaire"]')

const progress = (page: import('@playwright/test').Page) =>
  card(page).locator('[data-slot="huan-questionnaire-progress"]')

/** 展开指定工具的结果区（工具卡片默认收起）；按工具名定位，不再依赖标题文案。 */
async function expandTool(page: import('@playwright/test').Page, toolName: string) {
  const row = page
    .locator('[data-slot="huan-tool-part"]')
    .filter({ has: page.locator(`[data-tool-name="${toolName}"]`) })
    .last()
  await row.getByRole('button').first().click()
  return row
}

const threeQuestions = [
  {
    id: 'scope',
    header: '范围',
    question: '改动覆盖哪些模块？',
    kind: 'single',
    options: [
      { id: 'core', label: 'core', description: '运行时与宿主' },
      { id: 'ui', label: 'ui', description: '组件与样式' },
    ],
  },
  {
    id: 'checks',
    header: '验证',
    question: '运行哪些检查？',
    kind: 'multi',
    options: [
      { id: 'unit', label: '单测' },
      { id: 'types', label: '类型' },
      { id: 'lingui', label: '文案' },
    ],
  },
  { id: 'notes', header: '备注', question: '还有什么要补充的？', kind: 'text' },
]

test('单选自定义答案、多选加文字、开放题与刷新恢复后提交', async ({ page, request }, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `问卷-${run}`)
  const workspaceName = `问卷工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  const finalReply = `问卷已完成-${run}`

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    {
      tool: {
        name: 'ask_user_question',
        args: { title: '确认改动范围', questions: threeQuestions },
      },
    },
    { text: finalReply },
  ])
  await sendMessage(page, `请用问卷确认-${run}`)

  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText('确认改动范围')
  // 标题行显示题目数量（进度 已答/总数）。
  await expect(progress(page)).toHaveText('0/3')
  // 跨题页签存在；单题时不存在（另一用例覆盖）。
  const tabs = card(page).getByRole('tab')
  await expect(tabs).toHaveCount(3)

  // 单选：用自定义文字代替选项。
  const single = card(page).getByRole('radiogroup', { name: '范围' })
  const core = single.getByRole('radio', { name: /core/ })
  await core.focus()
  await core.press('Space')
  await expect(core).toBeChecked()
  await core.press('ArrowDown')
  await expect(single.getByRole('radio', { name: /ui/ })).toBeChecked()
  await card(page).getByRole('textbox', { name: '自定义答案：范围' }).fill('只改协议层')
  await expect(single.getByRole('radio', { name: /ui/ })).not.toBeChecked()
  await expect(progress(page)).toHaveText('1/3')

  // 多选 + 文字：先切换到「验证」页签。
  await card(page).getByRole('tab', { name: '验证' }).click()
  await card(page).getByRole('checkbox', { name: /单测/ }).click()
  await card(page).getByRole('checkbox', { name: /类型/ }).click()
  await card(page).getByRole('textbox', { name: '补充说明：验证' }).fill('另外跑文案提取')
  await expect(progress(page)).toHaveText('2/3')

  // 开放题。
  await card(page).getByRole('tab', { name: '备注' }).click()
  await card(page).getByRole('textbox', { name: '回答：备注' }).fill('没有其他补充')
  await expect(progress(page)).toHaveText('3/3')

  // 折叠后只留单行（标题与进度仍可见），再展开继续。
  await card(page).getByRole('button', { name: '收起问卷' }).click()
  await expect(card(page).getByRole('textbox', { name: '回答：备注' })).toBeHidden()
  await expect(progress(page)).toHaveText('3/3')
  await card(page).getByRole('button', { name: '展开问卷' }).click()
  await expect(card(page).getByRole('textbox', { name: '回答：备注' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('questionnaire-filled.png') })

  // 刷新后待答请求仍可接管；未提交草稿只在原窗口运行期间保留。
  await page.reload()
  await waitForApp(page)
  await workspaceGroup(page, workspaceName)
    .locator('[data-slot="huan-session-trigger"]')
    .first()
    .click()
  await expect(card(page)).toBeVisible()
  await expect(card(page)).toContainText('确认改动范围')
  await expect(progress(page)).toHaveText('0/3')

  // 重新作答并提交。
  await card(page).getByRole('textbox', { name: '自定义答案：范围' }).fill('只改协议层')
  await card(page).getByRole('tab', { name: '验证' }).click()
  await card(page).getByRole('checkbox', { name: /单测/ }).click()
  await card(page).getByRole('textbox', { name: '补充说明：验证' }).fill('另外跑文案提取')
  await card(page).getByRole('tab', { name: '备注' }).click()
  await card(page).getByRole('textbox', { name: '回答：备注' }).fill('没有其他补充')
  await expect(progress(page)).toHaveText('3/3')
  await card(page).getByRole('button', { name: '提交' }).click()

  await expect(card(page)).toHaveCount(0)
  await expect(assistantMessages(page).last()).toContainText(finalReply)
  // 提交后继续运行：工具结果记录了选择与自由文字。
  const toolRow = await expandTool(page, 'ask_user_question')
  await expect(toolRow).toContainText('只改协议层')
  await expect(toolRow).toContainText('另外跑文案提取')
  await expect(toolRow).toContainText('没有其他补充')
  await page.screenshot({ path: testInfo.outputPath('questionnaire-submitted.png') })
})

test('拒答与停止运行分别结束问卷', async ({ page, request }, testInfo) => {
  const run = Date.now().toString(36)
  const project = await createProject(request, `问卷结束-${run}`)
  const workspaceName = `问卷结束工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])
  // 第二个工作区在打开页面前创建，避免侧栏需要额外刷新。
  const stopWorkspaceName = `问卷停止工作区-${run}`
  await createWorkspaceApi(request, stopWorkspaceName, [{ alias: 'p', path: project.path }])
  const declineReply = `已收到拒答-${run}`

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    {
      tool: {
        name: 'ask_user_question',
        args: { title: '确认是否继续', questions: [threeQuestions[0]] },
      },
    },
    { text: declineReply },
  ])
  await sendMessage(page, `请确认-${run}`)
  await expect(card(page)).toBeVisible()
  // 单题不显示页签。
  await expect(card(page).getByRole('tab')).toHaveCount(0)
  await card(page).getByRole('button', { name: '不回答' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(assistantMessages(page).last()).toContainText(declineReply)

  // 第二个会话：待答时停止运行，问卷消失且不产生用户答复。
  await startNewSession(page, stopWorkspaceName)
  await selectModel(page)
  await scriptTurns(request, [
    {
      tool: {
        name: 'ask_user_question',
        args: { title: '继续执行吗', questions: [threeQuestions[2]] },
      },
    },
    { text: DEFAULT_REPLY },
  ])
  await sendMessage(page, `请再次确认-${run}`)
  await expect(card(page)).toBeVisible()
  await page.getByRole('button', { name: '停止当前运行' }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: '停止当前运行' })).toHaveCount(0)
  // 工具结果说明运行取消，而不是用户拒答。
  const toolRow = await expandTool(page, 'ask_user_question')
  await expect(toolRow).toContainText('运行已取消')
  await page.screenshot({ path: testInfo.outputPath('questionnaire-cancelled.png') })
})
