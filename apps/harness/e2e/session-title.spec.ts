/**
 * 会话标题：首条消息自动生成、菜单手动刷新、刷新后持久化、第二轮不自动启动。
 *
 * 由 `pnpm test:e2e:titles` 运行，使用专用的隔离后端配置。
 */
import { expect, test } from '@playwright/test'
import {
  assistantMessages,
  chooseSessionAction,
  configureStream,
  controlInfo,
  createProject,
  createWorkspaceApi,
  DEFAULT_REPLY,
  finishStream,
  openApp,
  releaseSegment,
  resetStream,
  selectModel,
  sendMessage,
  startNewSession,
  streamState,
  threadListItem,
  waitForApp,
} from './helpers.js'

test.describe.configure({ mode: 'serial' })

test.afterEach(async ({ request }) => {
  await resetStream(request)
})

test('首条自动生成、菜单刷新、刷新后持久化且第二轮不自动启动', async ({
  page,
  request,
}, testInfo) => {
  expect((await controlInfo(request)).automaticTitles).toBe(true)

  const run = Date.now().toString(36)
  const project = await createProject(request, `标题-${run}`)
  const workspaceName = `标题工作区-${run}`
  await createWorkspaceApi(request, workspaceName, [{ alias: 'p', path: project.path }])

  await openApp(page)
  await startNewSession(page, workspaceName)
  await selectModel(page)
  const before = (await streamState(request)).titleRequests

  // 首条用户文本后自动生成一次：标题来自确定性标题响应，不是首条消息预览。
  await configureStream(request, [DEFAULT_REPLY])
  await sendMessage(page, `自动标题问题-${run}`)
  await expect.poll(async () => (await streamState(request)).active).toBe(true)
  const firstTitle = `E2E 标题 ${before + 1}`
  await expect(threadListItem(page, firstTitle)).toBeVisible()
  await expect.poll(async () => (await streamState(request)).titleRequests).toBe(before + 1)
  await releaseSegment(request)
  await finishStream(request)
  await expect(assistantMessages(page).last()).toContainText(DEFAULT_REPLY)
  await expect(page.getByRole('button', { name: '停止当前运行' })).toHaveCount(0)

  // 菜单重新生成：按当前分支最近对话替换已有标题。
  await chooseSessionAction(page, '重新生成标题')
  const secondTitle = `E2E 标题 ${before + 2}`
  await expect(threadListItem(page, secondTitle)).toBeVisible()
  await expect.poll(async () => (await streamState(request)).titleRequests).toBe(before + 2)
  await page.screenshot({ path: testInfo.outputPath('session-title.png') })
  await page.reload()
  await waitForApp(page)
  await threadListItem(page, secondTitle).click()
  await expect(assistantMessages(page).last()).toContainText(DEFAULT_REPLY)

  // 第二轮不自动启动：标题请求数不变。
  await sendMessage(page, `第二轮问题-${run}`)
  await expect(assistantMessages(page).last()).toContainText(DEFAULT_REPLY)
  await expect.poll(async () => (await streamState(request)).titleRequests).toBe(before + 2)
})
