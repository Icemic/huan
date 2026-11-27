import type {
  HarnessClient,
  HarnessHostInfo,
  HarnessHostInteractionSnapshot,
  HarnessQuestionnaireRequest,
  HarnessThreadSnapshot,
} from '@huan/protocol'
import { HARNESS_PROTOCOL_VERSION } from '@huan/protocol'
import { createHarnessBrowser, type HarnessBrowser } from '@huan/react'
import { describe, expect, it, vi } from 'vitest'
import { createHostFeatureStore } from './host-store'

const hostInfo: HarnessHostInfo = {
  workspacePath: '/workspace',
  agentDir: '/agent',
  agentDirSource: 'settings',
  protocolVersion: HARNESS_PROTOCOL_VERSION,
  sessionStorage: {
    mode: 'grouped',
    root: '/sessions',
    directory: '/sessions',
    source: 'settings',
  },
  defaultModel: {
    providerSource: 'env',
    modelIdSource: 'env',
    readiness: { state: 'missing-model', message: 'none' },
  },
  diagnostics: [],
}

const snapshotOf = (): HarnessHostInteractionSnapshot => ({
  seq: 1,
  requests: [
    {
      id: 'confirm-1',
      scope: { kind: 'project', cwd: '/workspace' },
      kind: 'confirm',
      title: '允许？',
      message: '执行项目扩展',
      createdAt: 1,
    },
    {
      id: 'select-1',
      scope: { kind: 'project', cwd: '/workspace' },
      kind: 'select',
      title: '选择',
      options: ['a', 'b'],
      createdAt: 2,
    },
    {
      id: 'input-1',
      scope: { kind: 'project', cwd: '/workspace' },
      kind: 'input',
      title: '输入',
      placeholder: '值',
      createdAt: 3,
    },
    {
      id: 'editor-1',
      scope: { kind: 'project', cwd: '/workspace' },
      kind: 'editor',
      title: '编辑',
      prefill: '第一行\n第二行',
      createdAt: 4,
    },
  ],
  notifications: [
    {
      id: 'n1',
      scope: { kind: 'project', cwd: '/workspace' },
      message: '提示',
      type: 'info',
      createdAt: 5,
    },
  ],
})

const threadSnapshot = (): HarnessThreadSnapshot => ({
  metadata: { id: 't1', status: 'running', workspacePath: '/workspace' },
  messages: [],
  messageEntryIds: [],
  seq: 1,
  hostUiRequests: [
    {
      id: 'tool-request',
      kind: 'editor',
      title: '工具交互',
      prefill: '工具预填\n多行',
      toolCallId: 'tool-1',
    },
    { id: 'free-request', kind: 'input', title: '游离输入' },
  ],
})

const createFakeClient = () => {
  const client = {
    getHostInfo: vi.fn(async () => hostInfo),
    getProviderAuth: vi.fn(async () => ({
      seq: 1,
      authRevision: 1,
      providers: [],
      operations: [],
    })),
    getMcpAuth: vi.fn(async () => ({ seq: 1, authRevision: 1, operations: [] })),
    respondToHostInteraction: vi.fn(async () => ({ accepted: true })),
    respondToHostUiRequest: vi.fn(async () => true),
    subscribeProviderAuth: vi.fn(() => () => {}),
    subscribeHostInteractions: vi.fn(() => () => {}),
  } as unknown as HarnessClient
  return client
}

const createBrowser = (client: HarnessClient): HarnessBrowser =>
  createHarnessBrowser({ client, connectionKey: 'test', windowId: 'window-a', storage: null })

describe('host feature：Host 级请求答案与通知', () => {
  it('editor 预填多行；每个请求独立答案，提交一个不清除另一个', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyHostInteractions({
      type: 'snapshot',
      seq: 1,
      snapshot: snapshotOf(),
    })

    expect(store.getState().interactionDrafts['editor-1']?.text).toBe('第一行\n第二行')
    expect(store.getState().interactionDrafts['input-1']?.text).toBe('')

    store.getState().setInteractionAnswer('input-1', '输入值')
    store.getState().setInteractionAnswer('editor-1', '编辑后的多行\n继续')
    await store.getState().respondInteraction('input-1')

    expect(client.respondToHostInteraction).toHaveBeenCalledWith({
      requestId: 'input-1',
      value: '输入值',
    })
    expect(store.getState().interactionDrafts['input-1']?.text).toBe('')
    expect(store.getState().interactionDrafts['editor-1']?.text).toBe('编辑后的多行\n继续')
  })

  it('confirm/select 保持原始应答形状，不转换为 approval', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyHostInteractions({
      type: 'snapshot',
      seq: 1,
      snapshot: snapshotOf(),
    })

    await store.getState().respondInteraction('confirm-1', {
      requestId: 'confirm-1',
      confirmed: false,
    })
    await store.getState().respondInteraction('select-1', {
      requestId: 'select-1',
      value: 'b',
    })
    expect(client.respondToHostInteraction).toHaveBeenNthCalledWith(1, {
      requestId: 'confirm-1',
      confirmed: false,
    })
    expect(client.respondToHostInteraction).toHaveBeenNthCalledWith(2, {
      requestId: 'select-1',
      value: 'b',
    })
  })

  it('忽略通知只影响本窗口，快照收敛后清理', () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyHostInteractions({
      type: 'snapshot',
      seq: 1,
      snapshot: snapshotOf(),
    })
    store.getState().dismissNotification('n1')
    expect(store.getState().dismissedNotifications.has('n1')).toBe(true)

    browser.serviceStore.getState().applyHostInteractions({
      type: 'snapshot',
      seq: 2,
      snapshot: { seq: 2, requests: [], notifications: [] },
    })
    expect(store.getState().dismissedNotifications.size).toBe(0)
  })
})

/** 一道单选、一道多选、一道开放题：覆盖问卷草稿的三种题型。 */
const questionnaireRequest: HarnessQuestionnaireRequest = {
  id: 'q-1',
  kind: 'questionnaire',
  title: '确认范围',
  toolCallId: 'tool-1',
  questions: [
    {
      id: 'scope',
      header: '范围',
      question: '改动覆盖哪些模块？',
      kind: 'single',
      options: [
        { id: 'core', label: 'core' },
        { id: 'ui', label: 'ui' },
      ],
    },
    {
      id: 'checks',
      header: '检查',
      question: '运行哪些检查？',
      kind: 'multi',
      options: [
        { id: 'unit', label: '单测' },
        { id: 'types', label: '类型' },
      ],
    },
    { id: 'notes', header: '备注', question: '补充说明？', kind: 'text' },
  ],
}

describe('host feature：会话级请求与宿主刷新', () => {
  it('工具关联请求无可见工具也保留待答入口与 prefill', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyThreadSnapshot('t1', threadSnapshot())
    const requests = browser.serviceStore.getState().sessionDataById.t1?.hostUiRequests ?? []
    store.getState().syncThreadRequests('t1', requests)

    expect(store.getState().threadAnswers['t1:tool-request']?.text).toBe('工具预填\n多行')

    store.getState().setThreadAnswer('t1', 'tool-request', '提交工具答案')
    expect(store.getState().threadAnswers['t1:tool-request']?.text).toBe('提交工具答案')
    await store.getState().respondThreadRequest('t1', 'tool-request')
    expect(client.respondToHostUiRequest).toHaveBeenCalledWith('t1', {
      requestId: 'tool-request',
      value: '提交工具答案',
    })
    // 另一个游离请求的答案草稿仍存在。
    expect(store.getState().threadAnswers['t1:free-request']).toMatchObject({
      threadId: 't1',
      text: '',
    })
  })

  it('认证 revision 变化后重新读取宿主信息', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    await store.getState().refreshHostInfo()
    expect(client.getHostInfo).toHaveBeenCalledTimes(1)

    browser.serviceStore.getState().applyProviderAuth({
      seq: 2,
      authRevision: 2,
      providers: [],
      operations: [],
    })
    await vi.waitFor(() => expect(client.getHostInfo).toHaveBeenCalledTimes(2))
  })
})

describe('host feature：问卷草稿', () => {
  const sync = (store: ReturnType<typeof createHostFeatureStore>, requests: readonly unknown[]) => {
    store.getState().syncThreadRequests('t1', requests as never)
  }

  it('问卷草稿与 text 草稿隔离，按题局部更新并在重同步后保留', () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyThreadSnapshot('t1', {
      ...threadSnapshot(),
      hostUiRequests: [
        { id: 'free-request', kind: 'input', title: '游离输入' },
        questionnaireRequest,
      ],
    })
    sync(store, [{ id: 'free-request', kind: 'input', title: '游离输入' }, questionnaireRequest])

    const draft = store.getState().threadQuestionnaires['t1:q-1']
    expect(draft).toMatchObject({ activeQuestionId: 'scope', collapsed: false, busy: false })
    expect(draft?.answers).toEqual({
      scope: { optionIds: [], text: '' },
      checks: { optionIds: [], text: '' },
      notes: { optionIds: [], text: '' },
    })
    // 普通 text 草稿不为问卷建立。
    expect(store.getState().threadAnswers['t1:q-1']).toBeUndefined()

    store.getState().setQuestionnaireAnswer('t1', 'q-1', 'scope', { optionIds: ['ui'] })
    store.getState().setQuestionnaireAnswer('t1', 'q-1', 'checks', { text: '另外跑文案' })
    store.getState().setQuestionnaireActive('t1', 'q-1', 'checks')
    store.getState().setQuestionnaireCollapsed('t1', 'q-1', true)

    sync(store, [{ id: 'free-request', kind: 'input', title: '游离输入' }, questionnaireRequest])
    expect(store.getState().threadQuestionnaires['t1:q-1']).toMatchObject({
      activeQuestionId: 'checks',
      collapsed: true,
      answers: {
        scope: { optionIds: ['ui'], text: '' },
        checks: { optionIds: [], text: '另外跑文案' },
      },
    })
  })

  it('提交整份问卷：成功解除忙碌，失败保留输入并记录错误', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    browser.serviceStore.getState().applyThreadSnapshot('t1', {
      ...threadSnapshot(),
      hostUiRequests: [questionnaireRequest],
    })
    sync(store, [questionnaireRequest])
    store.getState().setQuestionnaireAnswer('t1', 'q-1', 'scope', { optionIds: ['core'] })

    await store.getState().respondThreadQuestionnaire('t1', 'q-1', {
      status: 'declined',
    })
    expect(client.respondToHostUiRequest).toHaveBeenCalledWith('t1', {
      requestId: 'q-1',
      questionnaire: { status: 'declined' },
    })
    expect(store.getState().threadQuestionnaires['t1:q-1']).toMatchObject({
      busy: false,
      error: undefined,
      answers: { scope: { optionIds: ['core'], text: '' } },
    })

    vi.mocked(client.respondToHostUiRequest).mockRejectedValueOnce(new Error('冲突'))
    const accepted = await store.getState().respondThreadQuestionnaire('t1', 'q-1', {
      status: 'declined',
    })
    expect(accepted).toBe(false)
    expect(store.getState().threadQuestionnaires['t1:q-1']).toMatchObject({
      busy: false,
      error: '冲突',
      answers: { scope: { optionIds: ['core'], text: '' } },
    })
  })

  it('请求被移除后异步结果不重建草稿，切走会话丢弃旧草稿', async () => {
    const client = createFakeClient()
    const browser = createBrowser(client)
    const store = createHostFeatureStore({ browser })
    let resolveResponse: ((value: boolean) => void) | undefined
    vi.mocked(client.respondToHostUiRequest).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          resolveResponse = resolve
        }),
    )
    browser.serviceStore.getState().applyThreadSnapshot('t1', {
      ...threadSnapshot(),
      hostUiRequests: [questionnaireRequest],
    })
    sync(store, [questionnaireRequest])

    const pending = store.getState().respondThreadQuestionnaire('t1', 'q-1', { status: 'declined' })
    expect(store.getState().threadQuestionnaires['t1:q-1']?.busy).toBe(true)

    // SSE 已移除请求：同步收敛清空草稿。
    sync(store, [])
    expect(store.getState().threadQuestionnaires['t1:q-1']).toBeUndefined()

    resolveResponse?.(true)
    await pending
    // 异步成功返回不得复活已移除的请求草稿。
    expect(store.getState().threadQuestionnaires['t1:q-1']).toBeUndefined()

    // 切换会话时另一个会话的问卷草稿保留；只收敛当前会话自己的请求。
    browser.serviceStore.getState().applyThreadSnapshot('t2', {
      ...threadSnapshot(),
      metadata: { id: 't2', status: 'running' },
      hostUiRequests: [{ ...questionnaireRequest, id: 'q-2' }],
    })
    store.getState().syncThreadRequests('t2', [{ ...questionnaireRequest, id: 'q-2' }])
    expect(store.getState().threadQuestionnaires['t2:q-2']).toBeDefined()
    sync(store, [])
    expect(store.getState().threadQuestionnaires['t2:q-2']).toBeDefined()
    // 回到 t2 且请求已结算：收敛后清除。
    store.getState().syncThreadRequests('t2', [])
    expect(store.getState().threadQuestionnaires['t2:q-2']).toBeUndefined()
  })
})
