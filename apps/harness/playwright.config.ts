import { defineConfig, devices } from '@playwright/test'
import { E2E_APP_URL } from './e2e/config.js'

/**
 * 浏览器验收：真实页面 + 真实宿主路由 + 真实 Pi SDK。
 *
 * 首期只跑 Chromium；失败保留截图与 trace，产物目录已忽略入 Git。
 * 启动器（e2e/server.ts）使用独立端口与临时用户空间，见该文件说明。
 */
// 会话标题用例需要隔离后端开启自动命名；常规套件默认关闭（避免标题变化
// 与额外模型请求污染其他断言）。只有命令行显式筛中该文件时才注入 opt-in。
const automaticTitlesOptIn = process.argv.some((argument) => argument.includes('session-title'))

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  testIgnore: automaticTitlesOptIn ? undefined : '**/session-title.spec.ts',
  globalTeardown: './e2e/global-teardown.ts',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  outputDir: process.env.HUAN_E2E_OUTPUT_DIR ?? 'test-results',
  use: {
    baseURL: E2E_APP_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm exec tsx e2e/server.ts',
    url: E2E_APP_URL,
    timeout: 120_000,
    reuseExistingServer: false,
    stdout: 'pipe',
    stderr: 'pipe',
    ...(automaticTitlesOptIn ? { env: { HUAN_E2E_AUTO_TITLES: '1' } } : {}),
  },
})
