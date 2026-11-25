/**
 * 消息操作栏：整轮/最终响应复制、历史统计与助手回复分叉。
 *
 * 使用真实 Pi SDK 与隔离用户空间；脚本化模型只决定工具轮次与用量，工具由
 * 真实 e2e-wrap 执行。统计耗时来自 sidecar，刷新后走冷快照，不依赖内存。
 */
import { expect, test } from '@playwright/test'
import { E2E_HOST_URL } from './config.js'
import {
  assistantMessages,
  chooseSessionAction,
  configureStream,
  finishStream,
  messageInput,
  openApp,
  releaseSegment,
  resetStream,
  selectModel,
  sendMessage,
  startNewSession,
  streamState,
  threadListItem,
  userMessages,
  waitForApp,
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

const normalizedClipboard = async (page: import('@playwright/test').Page): Promise<string> =>
  (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')

const selectThinking = async (page: import('@playwright/test').Page, level: string) => {
  const composer = page.locator('[data-slot="huan-composer"]')
  await composer.getByRole('button', { name: '选择思考强度' }).click()
  const menu = page.locator('[data-slot="thinking-selector-content"]')
  await menu.getByRole('menuitemradio', { name: level, exact: true }).click()
  await expect(composer.locator('[data-slot="thinking-selector-value"]')).toHaveText(level)
}

test('助手整轮/最终响应复制与历史统计在刷新后保留', async ({ page, request }, testInfo) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const run = Date.now().toString(36)
  const userText = `消息操作问题-${run}`
  const finalText = `最终响应-${run}`
  const toolMarker = `工具标记-${run}`

  await openApp(page)
  await startNewSession(page, 'workspace')
  await selectModel(page)
  await selectThinking(page, 'high')
  await scriptTurns(request, [
    {
      tool: { name: 'e2e-wrap', args: { note: toolMarker } },
      inputTokens: 20,
      cacheRead: 10,
      cacheWrite: 10,
      outputTokens: 2,
    },
    { text: finalText, inputTokens: 20, cacheRead: 20, cacheWrite: 20, outputTokens: 5 },
  ])
  await sendMessage(page, userText)

  const assistant = assistantMessages(page).last()
  await expect(assistant).toContainText(finalText)
  await expect(assistant.getByRole('button', { name: '下载此消息的 Markdown' })).toHaveCount(0)

  // 用户复制仍只取自身正文。
  const user = userMessages(page).last()
  await user.hover()
  await user.getByRole('button', { name: '复制消息' }).click()
  expect(await normalizedClipboard(page)).toBe(userText)

  // 助手整轮复制包含工具结果与最终正文，不包含上一用户消息。
  await assistant.hover()
  await assistant.getByRole('button', { name: '复制本轮回复' }).click()
  const wholeTurn = await normalizedClipboard(page)
  expect(wholeTurn).toContain(finalText)
  expect(wholeTurn).toContain(`OUTPUT:${toolMarker}`)
  expect(wholeTurn).not.toContain(userText)

  // 最终响应只复制最后一条完整 stop 的正文。
  await assistant.getByRole('button', { name: '复制最终响应' }).click()
  expect(await normalizedClipboard(page)).toBe(finalText)

  const stats = assistant.locator('[data-slot="huan-message-stats"]')
  await expect(stats).toHaveCount(1)
  await expect(stats).toContainText('↑40 ↓7 tokens')
  await expect(stats).toContainText(/30\.0% · \d+(?:\.\d+)? tok\/s · huan-test/)
  await expect(stats).toContainText('huan-test')
  await expect(stats).toHaveText(/ · high$/)
  await expect(stats).toHaveText(/(?:ms| s)/)
  await expect(stats).toHaveCSS('font-weight', '400')

  // 离开按钮焦点和悬停区域后隐藏统计，行高保持不变。
  await messageInput(page).focus()
  await page.mouse.move(0, 0)
  await expect(stats).not.toBeVisible()
  await expect
    .poll(async () => stats.evaluate((element) => getComputedStyle(element).opacity))
    .toBe('0')
  const footer = assistant.locator('[data-slot="message-footer"]')
  const heightBefore = (await footer.boundingBox())?.height
  await footer.hover()
  await expect(stats).toBeVisible()
  await expect
    .poll(async () => stats.evaluate((element) => getComputedStyle(element).opacity))
    .toBe('1')
  const heightAfter = (await footer.boundingBox())?.height
  expect(heightAfter).toBe(heightBefore)
  await footer.screenshot({ path: testInfo.outputPath('message-actions.png') })

  // 刷新后从冷快照取得 sidecar 耗时与当前分支思考历史。
  await expect(threadListItem(page, userText)).toBeVisible()
  await page.reload()
  await waitForApp(page)
  await threadListItem(page, userText).click()
  const coldAssistant = assistantMessages(page).last()
  await expect(coldAssistant).toContainText(finalText)
  const coldStats = coldAssistant.locator('[data-slot="huan-message-stats"]')
  await expect(coldStats).toContainText('↑40 ↓7 tokens')
  await expect(coldStats).toContainText(/30\.0% · \d+(?:\.\d+)? tok\/s · huan-test/)
  await expect(coldStats).toContainText('huan-test')
  await expect(coldStats).toHaveText(/ · high$/)
  await expect(coldStats).toHaveText(/(?:ms| s)/)
  await expect(coldStats).toHaveCSS('font-weight', '400')
})

test('助手仅在已结算回复处 at 分叉，对话框与普通克隆区分', async ({ page, request }) => {
  const run = Date.now().toString(36)
  const userText = `助手分叉问题-${run}`
  const reply = `助手分叉回复-${run}`

  await openApp(page)
  await startNewSession(page, 'workspace')
  await selectModel(page)
  await configureStream(request, [reply])
  await sendMessage(page, userText)
  await expect.poll(async () => (await streamState(request)).active).toBe(true)
  await releaseSegment(request)
  const streaming = assistantMessages(page).last()
  await expect(streaming).toContainText(reply)

  // 仍在流式（未结算）时不提供助手分叉。
  await streaming.hover()
  await expect(streaming.getByRole('button', { name: '从这条助手回复分叉' })).toHaveCount(0)

  await finishStream(request)
  const settled = assistantMessages(page).last()
  await expect(settled.getByRole('button', { name: '从这条助手回复分叉' })).toBeVisible()

  // 普通 clone 仍使用原文案。
  await chooseSessionAction(page, '克隆到新会话')
  const cloneDialog = page.getByRole('dialog', { name: '克隆当前会话' })
  await expect(cloneDialog).toBeVisible()
  await cloneDialog.getByRole('button', { name: '取消' }).click()
  await expect(cloneDialog).toHaveCount(0)

  await settled.hover()
  const fork = settled.getByRole('button', { name: '从这条助手回复分叉' })
  await expect(fork).toBeVisible()
  await fork.click()
  const forkDialog = page.getByRole('dialog', { name: '从这条助手回复分叉' })
  await expect(forkDialog).toBeVisible()
  await expect(forkDialog).toContainText('将这条助手回复及之前的对话复制到新会话。')
  await forkDialog.getByRole('button', { name: '创建独立分支' }).click()
  await expect(forkDialog).toHaveCount(0, { timeout: 20_000 })

  // `at` 分叉保留选中的助手回复；不会预填用户原文。
  await expect(userMessages(page)).toHaveCount(1)
  await expect(userMessages(page).first()).toContainText(userText)
  await expect(assistantMessages(page)).toHaveCount(1)
  await expect(assistantMessages(page).last()).toContainText(reply)
})
