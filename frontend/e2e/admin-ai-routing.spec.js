import { expect, test } from '@playwright/test'

const FEATURES = [
  { key: 'ledger', label: '가계부 분석', config: 'ledgerAnalysis', status: 'aiServer' },
  { key: 'image', label: '이미지 분석', config: 'imageAnalysis', status: 'imageAiServer' },
  { key: 'excel', label: '엑셀 가져오기', config: 'excelImport', status: 'excelAiServer' },
  { key: 'diary', label: '일기 도움', config: 'diaryAssist', status: 'diaryAiServer' },
  { key: 'diary-intense', label: '일기 도움 · 진하게 전용', config: 'diaryAssistIntense', status: 'diaryIntenseAiServer' },
]

const EXISTING = { presetKey: 'existing', title: '기존 서버', provider: 'openai', model: 'model-a', baseUrl: 'https://old.example.test', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', temperature: 0.2, maxTokens: 4096 }

async function mockAdmin(page, { connections = {}, enabled = {}, unreachable = [], olderServer = false, legacyPreset = null, openModal = true } = {}) {
  // An older server knows nothing about the dedicated diary connection.
  const served = olderServer ? FEATURES.filter(f => f.key !== 'diary-intense') : FEATURES
  const only = map => Object.fromEntries(Object.entries(map).filter(([key]) => served.some(f => f.key === key)))
  const state = {
    shared: { enabled: true, enforce: true, hosts: 'localhost,127.0.0.1,old.example.test', connect: 3, read: 300 },
    candidates: [{ ...EXISTING }],
    connections: { ledger: '', image: '', excel: '', diary: '', 'diary-intense': '', ...connections },
    featureModels: {},
    featureEnabled: { ledger: true, image: true, excel: true, diary: false, 'diary-intense': false, ...enabled },
    secrets: new Map([['existing', 'stored-secret']]),
    configPuts: [],
    probes: [],
    putError: null,
    errors: [],
  }
  page.on('pageerror', error => state.errors.push(error.message))
  if (legacyPreset) {
    await page.addInitScript((preset) => {
      if (!localStorage.getItem('travelledger:admin-ai-control-presets:v1')) {
        localStorage.setItem('travelledger:admin-ai-control-presets:v1', JSON.stringify([preset]))
        localStorage.setItem('travelledger:admin-ai-control-candidates:v1', JSON.stringify([preset.key]))
      }
    }, legacyPreset)
  }
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  const snapshot = () => {
    const feature = (f) => {
      const key = state.connections[f.key]
      const server = state.candidates.find(item => item.presetKey === key)
      // Like the real server, an unconnected feature still reports the global default address.
      if (!server) return { enabled: false, configured: false, provider: 'lmstudio', model: '', baseUrl: 'https://default.example.test', statusMessage: 'not connected' }
      return { enabled: state.featureEnabled[f.key], configured: true, provider: server.provider, model: state.featureModels[f.key] || server.model, baseUrl: server.baseUrl, statusMessage: '' }
    }
    const ai = {
      enabled: state.shared.enabled,
      provider: 'openai',
      model: 'model-a',
      allowedProviderHosts: state.shared.hosts,
      enforceProviderUrlAllowlist: state.shared.enforce,
      connectTimeoutSeconds: state.shared.connect,
      readTimeoutSeconds: state.shared.read,
      routingConfigured: true,
      candidateServers: state.candidates.map(candidate => ({ ...candidate, apiKeyConfigured: state.secrets.has(candidate.presetKey) })),
      featureConnections: only(state.connections),
      featureModels: only(state.featureModels),
      featureEnabled: only(state.featureEnabled),
    }
    const out = { ai, dataServer: {} }
    for (const f of served) {
      ai[f.config] = feature(f)
      const reachable = ai[f.config].enabled && ai[f.config].configured && !unreachable.includes(f.key)
      out[f.status] = { reachable, baseUrl: ai[f.config].baseUrl, message: reachable ? 'ok' : 'probe failed', models: [] }
    }
    return out
  }
  await page.route('**/api/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    let json = []
    if (path === '/api/auth/me') json = { id: 1, loginId: 'admin', displayName: '관리자', admin: true, active: true }
    else if (path === '/api/auth/csrf') json = { token: 'fixture-csrf' }
    else if (path === '/api/admin/access/status') json = { verified: true }
    else if (path === '/api/admin/dashboard') json = { summary: {}, users: [], blockedIps: [], recentInvites: [] }
    else if (path === '/api/admin/registration-policy') json = { publicRegistrationEnabled: false }
    else if (path === '/api/admin/login-map-preview') json = { enabled: false }
    else if (path === '/api/admin/login-audit-logs') json = { content: [], page: 0, totalPages: 0 }
    else if (path === '/api/admin/ops-control/ai/config') {
      const body = req.postDataJSON()
      state.configPuts.push(body)
      if (state.putError) {
        const failure = state.putError
        state.putError = null
        return route.fulfill({ status: failure.status, json: failure.json })
      }
      const unknown = Object.keys(body.features).filter(key => !served.some(f => f.key === key))
      if (unknown.length) return route.fulfill({ status: 400, json: { status: 400, message: '입력 값을 확인해 주세요.', details: { [`features.${unknown[0]}`]: '지원하지 않는 기능입니다.' } } })
      state.shared = { enabled: body.shared.enabled, enforce: body.shared.enforceProviderUrlAllowlist, hosts: body.shared.allowedProviderHosts, connect: body.shared.connectTimeoutSeconds, read: body.shared.readTimeoutSeconds }
      const kept = new Set(body.servers.map(server => server.presetKey))
      for (const key of [...state.secrets.keys()]) if (!kept.has(key)) state.secrets.delete(key)
      for (const server of body.servers) {
        if (server.apiKey) state.secrets.set(server.presetKey, server.apiKey)
        if (server.clearApiKey) state.secrets.delete(server.presetKey)
      }
      state.candidates = body.servers.map(({ apiKey, clearApiKey, ...rest }) => rest)
      for (const f of served) {
        const value = body.features[f.key]
        state.connections[f.key] = value.source === 'SERVER' ? value.serverKey : ''
        state.featureModels[f.key] = value.model || ''
        state.featureEnabled[f.key] = value.enabled
      }
      json = snapshot()
    } else if (path === '/api/admin/ops-control/ai/probe') {
      const body = req.postDataJSON()
      state.probes.push(body)
      json = body.baseUrl.includes('bad.example.test')
        ? { reachable: false, latencyMillis: 5, models: [], message: 'connection refused' }
        : { reachable: true, latencyMillis: 42, models: ['model-a', 'model-b'], message: 'ok' }
    } else if (path === '/api/admin/ops-control') json = snapshot()
    else if (path === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    else if (path === '/api/dashboard') json = { quickStats: [], calendar: [], recentEntries: [] }
    return route.fulfill({ json })
  })
  await page.goto('/#admin')
  if (openModal) await openOpsModal(page)
  return state
}

async function openOpsModal(page) {
  await page.getByRole('button', { name: '관리자', exact: true }).click()
  await page.locator('.admin-command-card', { hasText: 'AI 및 서버 제어판' }).getByRole('button', { name: '열기', exact: true }).click()
  await expect(page.locator('.admin-ai-config')).toBeVisible()
}

async function addNewServer(modal, { title = '신규 서버', secret = 'fixture-secret', address = 'https://new.example.test', model = 'model-new' } = {}) {
  await modal.getByRole('button', { name: '+ 서버 추가' }).click()
  const editor = modal.locator('.admin-ai-editor')
  await editor.getByLabel('서버 이름', { exact: true }).fill(title)
  await editor.getByLabel('제공자', { exact: true }).selectOption('openai')
  await editor.getByLabel('주소', { exact: true }).fill(address)
  await editor.getByLabel('기본 모델', { exact: true }).fill(model)
  await editor.getByLabel('API 키', { exact: true }).fill(secret)
  return editor
}

const saveButton = modal => modal.locator('.admin-ai-config__bar').getByRole('button', { name: '저장', exact: true })
const statusCard = (modal, label) => modal.locator('.admin-ai-feature-status-card').filter({ has: modal.page().getByText(label, { exact: true }) })
const summaryCard = modal => modal.locator('.admin-ops-status-card', { hasText: 'AI 서버 연결' })

test('opens straight to feature mapping with five features', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await expect(page.locator('.theme-switcher')).toBeHidden()
  await expect(modal.getByRole('button', { name: 'AI 연결', exact: true })).toHaveAttribute('aria-pressed', 'true')
  for (const feature of FEATURES) {
    await expect(modal.getByLabel(`${feature.label} AI 서버`)).toBeVisible()
    await expect(modal.getByLabel(`${feature.label} AI 서버`)).toHaveValue('__none')
  }
  await expect(modal.getByText('작업할 기능을 선택하세요.')).toHaveCount(0)
  const bar = modal.locator('.admin-ai-config__bar')
  await expect(bar).toContainText('모든 설정이 적용되어 있습니다.')
  await expect(saveButton(modal)).toBeDisabled()
  await expect(modal.locator('.admin-ai-config__server', { hasText: '기존 서버' })).toContainText('키 설정됨')
  expect(state.errors).toEqual([])
})

test('adds a server, maps diary with a model override and saves once', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  const editor = await addNewServer(modal)
  await expect(editor.getByText('허용 호스트 목록에 없는 주소입니다.')).toBeVisible()
  await editor.getByRole('button', { name: '허용 목록에 추가' }).click()
  await expect(editor.getByText('허용 호스트 목록에 없는 주소입니다.')).toHaveCount(0)
  await editor.getByRole('button', { name: '편집 완료' }).click()
  await expect(modal.locator('.admin-ai-editor')).toHaveCount(0)

  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '신규 서버' })
  await modal.getByLabel('일기 도움 모델').fill('model-b')
  // Diary assist stays off until the admin turns it on.
  await expect(modal.getByRole('switch', { name: '일기 도움 사용' })).not.toBeChecked()
  await modal.getByRole('switch', { name: '일기 도움 사용' }).check()
  await modal.getByLabel('가계부 분석 AI 서버').selectOption({ label: '기존 서버' })
  await expect(modal.getByRole('switch', { name: '가계부 분석 사용' })).toBeChecked()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('● 저장하지 않은 변경')

  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  expect(state.configPuts).toHaveLength(1)
  const body = state.configPuts[0]
  expect(body.servers).toHaveLength(2)
  const created = body.servers[1]
  expect(created).toMatchObject({ title: '신규 서버', provider: 'openai', baseUrl: 'https://new.example.test', model: 'model-new', apiKey: 'fixture-secret' })
  expect(body.features.diary).toEqual({ source: 'SERVER', serverKey: created.presetKey, model: 'model-b', enabled: true })
  expect(body.features.ledger.serverKey).toBe('existing')
  expect(body.features.excel).toEqual({ source: 'NONE', serverKey: null, model: '', enabled: false })
  expect(body.shared.allowedProviderHosts).toContain('new.example.test')

  const card = modal.locator('.admin-ai-config__server', { hasText: '신규 서버' })
  await expect(card).toContainText('키 설정됨')
  await expect(card).toContainText('사용 중: 일기 도움')
  await expect(saveButton(modal)).toBeDisabled()
  await card.getByRole('button', { name: '신규 서버 편집' }).click()
  await expect(modal.locator('.admin-ai-editor').getByLabel('API 키', { exact: true })).toHaveValue('')

  // Reopening reads the saved snapshot back.
  await modal.locator('.admin-ai-editor').getByRole('button', { name: '편집 취소' }).click()
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(modal).toHaveCount(0)
  await page.locator('.admin-command-card', { hasText: 'AI 및 서버 제어판' }).getByRole('button', { name: '열기', exact: true }).click()
  await expect(modal.getByLabel('일기 도움 AI 서버').locator('option:checked')).toHaveText('신규 서버')
  await expect(modal.getByLabel('일기 도움 모델')).toHaveValue('model-b')
  expect(state.errors).toEqual([])
})

test('tests a server and a feature before saving', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByRole('button', { name: '기존 서버 연결 테스트' }).click()
  await expect(modal.locator('.admin-ai-config__server', { hasText: '기존 서버' })).toContainText('✓ 응답 42ms · 모델 2개')
  expect(state.probes[0]).toMatchObject({ presetKey: 'existing', provider: 'openai', baseUrl: 'https://old.example.test', modelsPath: '/v1/models', apiKey: null })

  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '기존 서버' })
  await modal.getByRole('button', { name: '일기 도움 연결 테스트' }).click()
  await expect(modal.getByText('✓ 응답 42ms · 모델 ‘model-a’ 사용 가능')).toBeVisible()
  expect(state.probes[1].presetKey).toBe('existing')
  await modal.getByLabel('일기 도움 모델').fill('missing-model')
  await modal.getByRole('button', { name: '일기 도움 연결 테스트' }).click()
  await expect(modal.getByText('⚠ 응답 42ms · 모델 목록에 ‘missing-model’가 없습니다')).toBeVisible()
  expect(state.configPuts).toHaveLength(0)
})

test('shows field errors from the server and keeps the draft', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByLabel('가계부 분석 AI 서버').selectOption({ label: '기존 서버' })
  state.putError = { status: 400, json: { status: 400, message: '입력 값을 확인해 주세요.', details: { 'servers[0].baseUrl': '허용 호스트 목록에 없는 주소입니다.' } } }
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-editor')).toContainText('허용 호스트 목록에 없는 주소입니다.')
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('저장하지 못했습니다')
  const back = modal.getByRole('button', { name: '목록으로' })
  if (await back.count()) await back.click()
  await expect(modal.getByLabel('가계부 분석 AI 서버').locator('option:checked')).toHaveText('기존 서버')
  await expect(saveButton(modal)).toBeEnabled()
})

test('blocks saving until client validation passes', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByRole('button', { name: '+ 서버 추가' }).click()
  await modal.getByRole('button', { name: '편집 완료' }).click()
  await expect(modal.getByText('서버 이름을 입력해 주세요.')).toBeVisible()
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('입력 오류')
  expect(state.configPuts).toHaveLength(0)
})

test('unsaved changes block close until discarded', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '기존 서버' })
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(modal).toBeVisible()
  await expect(modal.getByRole('alert').filter({ hasText: '저장하지 않은 변경이 있습니다.' })).toBeVisible()
  await modal.getByRole('button', { name: '계속 편집' }).click()
  await expect(modal).toBeVisible()
  await expect(modal.getByLabel('일기 도움 AI 서버').locator('option:checked')).toHaveText('기존 서버')
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await modal.getByRole('button', { name: '저장하지 않고 닫기' }).click()
  await expect(modal).toHaveCount(0)
  expect(state.configPuts).toHaveLength(0)
})

test('discarding changes restores the saved state after confirmation', async ({ page }) => {
  await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '기존 서버' })
  await modal.getByRole('button', { name: '변경 취소' }).click()
  await expect(modal.getByText('저장하지 않은 변경을 모두 버릴까요?')).toBeVisible()
  await modal.getByRole('button', { name: '계속 편집' }).click()
  await expect(modal.getByLabel('일기 도움 AI 서버').locator('option:checked')).toHaveText('기존 서버')
  await modal.getByRole('button', { name: '변경 취소' }).click()
  await modal.getByRole('button', { name: '버리기', exact: true }).click()
  await expect(modal.getByLabel('일기 도움 AI 서버').locator('option:checked')).toHaveText('연결 안 함')
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('모든 설정이 적용되어 있습니다.')
})

test('imports browser-only presets once', async ({ page }) => {
  const state = await mockAdmin(page, {
    legacyPreset: { key: 'legacy-1', title: '브라우저 서버', provider: 'lmstudio', model: 'auto', lmStudioBaseUrl: 'http://localhost:1234', lmStudioChatPath: '/v1/chat/completions', lmStudioModelsPath: '/v1/models', temperature: 0.2, maxTokens: 4096, credentialConfigured: false },
  })
  const modal = page.locator('.admin-ops-modal__dialog')
  await expect(modal.getByText('이 브라우저에만 저장된 서버 1개가 있습니다.')).toBeVisible()
  await modal.getByRole('button', { name: '목록으로 가져오기' }).click()
  await expect(modal.locator('.admin-ai-config__server', { hasText: '브라우저 서버' })).toBeVisible()
  await expect(modal.getByText('이 브라우저에만 저장된 서버')).toHaveCount(0)
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('● 저장하지 않은 변경')
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  expect(state.configPuts[0].servers.map(server => server.presetKey)).toEqual(['existing', 'legacy-1'])
  const stored = await page.evaluate(() => [localStorage.getItem('travelledger:admin-ai-control-presets:v1'), localStorage.getItem('travelledger:admin-ai-control-candidates:v1')])
  expect(stored).toEqual([null, null])
})

test('ignoring browser-only presets clears them', async ({ page }) => {
  await mockAdmin(page, {
    legacyPreset: { key: 'legacy-2', title: '버릴 서버', provider: 'ollama', model: 'auto', ollamaBaseUrl: 'http://localhost:11434', temperature: 0.2, maxTokens: 4096 },
  })
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByRole('button', { name: '무시', exact: true }).click()
  await expect(modal.getByText('이 브라우저에만 저장된 서버')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('travelledger:admin-ai-control-presets:v1'))).toBeNull()
})

test('deleting a used server disconnects features after confirmation', async ({ page }) => {
  const state = await mockAdmin(page, { connections: { ledger: 'existing' } })
  const modal = page.locator('.admin-ops-modal__dialog')
  await expect(modal.getByLabel('가계부 분석 AI 서버').locator('option:checked')).toHaveText('기존 서버')
  await modal.getByRole('button', { name: '기존 서버 삭제' }).click()
  const card = modal.locator('.admin-ai-config__server', { hasText: '기존 서버' })
  await expect(card).toContainText('가계부 분석')
  await expect(card).toContainText('연결 안 함')
  await card.getByRole('button', { name: '삭제', exact: true }).click()
  await expect(modal.getByLabel('가계부 분석 AI 서버').locator('option:checked')).toHaveText('연결 안 함')
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  expect(state.configPuts[0].servers).toEqual([])
  expect(state.configPuts[0].features.ledger.source).toBe('NONE')
})

test('server limit disables adding more servers', async ({ page }) => {
  await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  const add = modal.getByRole('button', { name: '+ 서버 추가' })
  for (let index = 0; index < 5; index += 1) {
    await add.click()
    const back = modal.getByRole('button', { name: '목록으로' })
    if (await back.count()) await back.click()
  }
  await expect(modal.getByRole('heading', { name: 'AI 서버 (6 / 6)' })).toBeVisible()
  await expect(add).toBeDisabled()
  await expect(modal.getByText('AI 서버는 6개까지 등록할 수 있습니다.')).toBeVisible()
})

test('mobile back walks server editor and then closes', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile browser history')
  await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  const initialUrl = page.url()
  await modal.getByRole('button', { name: '+ 서버 추가' }).click()
  await expect(modal.locator('.admin-ai-editor')).toBeVisible()
  await page.goBack()
  await expect(modal.locator('.admin-ai-editor')).toHaveCount(0)
  await expect(modal.locator('.admin-ai-config__server', { hasText: '이름 없는 서버' })).toBeVisible()
  await page.goBack()
  await expect(modal.getByRole('alert').filter({ hasText: '저장하지 않은 변경이 있습니다.' })).toBeVisible()
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: '저장하지 않고 닫기' }).click()
  await expect(modal).toHaveCount(0)
  expect(page.url()).toBe(initialUrl)
})

test('mobile back closes a clean panel directly', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile browser history')
  await mockAdmin(page)
  const initialUrl = page.url()
  await page.goBack()
  await expect(page.locator('.admin-ops-modal__dialog')).toHaveCount(0)
  expect(page.url()).toBe(initialUrl)
})

test('closing a mobile modal does not leave an extra history stop', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile browser history')
  await page.goto('/?back-fixture=1#household')
  await mockAdmin(page)
  const routeBeforeClose = page.url()
  await page.locator('.admin-ops-modal__dialog').getByRole('button', { name: '닫기', exact: true }).click()
  await expect(page.locator('.admin-ops-modal__dialog')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => Boolean(history.state?.__calenModalHistory))).toBe(false)
  await page.goBack()
  await expect.poll(() => page.url()).not.toBe(routeBeforeClose)
})

test('status and concurrency tabs keep the draft and return to the AI view', async ({ page }) => {
  await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '기존 서버' })
  await modal.getByRole('button', { name: '서버 상태', exact: true }).click()
  await expect(modal.getByRole('button', { name: '서버 상태', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(modal.getByText('일기 도움 서버')).toBeVisible()
  await modal.getByRole('button', { name: '이전 화면' }).click()
  await expect(modal.getByLabel('일기 도움 AI 서버').locator('option:checked')).toHaveText('기존 서버')
  await modal.getByRole('button', { name: '이미지 분석 동시 수 설정', exact: true }).click()
  await expect(modal.getByRole('region', { name: '이미지 분석 동시 수' })).toBeVisible()
  await modal.getByRole('button', { name: '이전 화면' }).click()
  await expect(modal.locator('.admin-ai-config')).toBeVisible()
})

test('maps a dedicated server for the intense diary tone', async ({ page }) => {
  const state = await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  const editor = await addNewServer(modal, { title: '진하게 서버', address: 'https://intense.example.test', model: 'intense-model' })
  await editor.getByRole('button', { name: '허용 목록에 추가' }).click()
  await editor.getByRole('button', { name: '편집 완료' }).click()

  const row = modal.locator('[data-feature="diary-intense"]')
  const server = modal.getByLabel('일기 도움 · 진하게 전용 AI 서버')
  const use = modal.getByRole('switch', { name: '일기 도움 · 진하게 전용 사용' })
  const notice = modal.getByText('‘일기 도움’을 먼저 켜 주세요.')
  await expect(modal.getByText('분위기가 ‘진하게’인 초안만 이 서버로 보냅니다.')).toBeVisible()
  await server.selectOption({ label: '진하게 서버' })
  // Choosing a server does not switch the connection on.
  await expect(use).not.toBeChecked()
  await expect(notice).toHaveCount(0)
  await use.check()
  await expect(notice).toBeVisible()
  await modal.getByLabel('일기 도움 AI 서버').selectOption({ label: '기존 서버' })
  await expect(modal.getByRole('switch', { name: '일기 도움 사용' })).not.toBeChecked()
  await expect(notice).toBeVisible()
  await modal.getByRole('switch', { name: '일기 도움 사용' }).check()
  await expect(notice).toHaveCount(0)

  await modal.getByRole('button', { name: '일기 도움 · 진하게 전용 연결 테스트' }).click()
  await expect(modal.getByText('모델 목록에 ‘intense-model’가 없습니다')).toBeVisible()
  expect(state.probes).toHaveLength(1)
  expect(state.probes[0].baseUrl).toBe('https://intense.example.test')

  await expect(row).toContainText('저장 후 적용')
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  const created = state.configPuts[0].servers[1]
  const dedicated = { source: 'SERVER', serverKey: created.presetKey, model: '', enabled: true }
  expect(state.configPuts[0].features['diary-intense']).toEqual(dedicated)
  expect(state.configPuts[0].features.diary).toEqual({ source: 'SERVER', serverKey: 'existing', model: '', enabled: true })
  await expect(row).toContainText('● 연결됨')
  await expect(modal.locator('.admin-ai-config__server', { hasText: '진하게 서버' })).toContainText('사용 중: 일기 도움 · 진하게 전용')

  // Saving a change to another feature sends the dedicated connection back unchanged.
  await modal.getByLabel('가계부 분석 AI 서버').selectOption({ label: '기존 서버' })
  await saveButton(modal).click()
  await expect.poll(() => state.configPuts.length).toBe(2)
  expect(state.configPuts[1].features['diary-intense']).toEqual(dedicated)

  await use.uncheck()
  await saveButton(modal).click()
  await expect(row).toContainText('○ 꺼짐')
  expect(state.configPuts[2].features['diary-intense']).toEqual({ ...dedicated, enabled: false })
  expect(state.errors).toEqual([])
})

const ALL_BUT_INTENSE = {
  connections: { ledger: 'existing', image: 'existing', excel: 'existing', diary: 'existing' },
  enabled: { diary: true },
}

test('status tab shows a switched-off connection as off, not broken', async ({ page }) => {
  const state = await mockAdmin(page, ALL_BUT_INTENSE)
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByRole('button', { name: '서버 상태', exact: true }).click()
  await expect(summaryCard(modal)).toContainText('4 / 4 정상')
  await expect(summaryCard(modal)).toContainText('진하게 전용: 꺼짐')
  const card = statusCard(modal, '일기 도움 · 진하게 전용')
  await expect(card).toContainText('꺼짐')
  await expect(card).toContainText('사용하지 않는 연결입니다.')
  await expect(card).not.toContainText('default.example.test')
  await expect(card).not.toContainText('LM Studio')
  const row = modal.locator('.sheet-table tbody tr', { hasText: '일기 도움 · 진하게 전용 서버' })
  await expect(row.locator('td')).toHaveText(['일기 도움 · 진하게 전용 서버', '꺼짐', '-', '-'])
  await expect(statusCard(modal, '일기 도움')).toContainText('정상 연결')
  expect(state.errors).toEqual([])
})

test('status tab still reports a switched-on connection that fails', async ({ page }) => {
  await mockAdmin(page, {
    connections: { ...ALL_BUT_INTENSE.connections, 'diary-intense': 'existing' },
    enabled: { diary: true, 'diary-intense': true },
    unreachable: ['diary-intense'],
  })
  const modal = page.locator('.admin-ops-modal__dialog')
  await modal.getByRole('button', { name: '서버 상태', exact: true }).click()
  await expect(summaryCard(modal)).toContainText('4 / 5 정상')
  await expect(summaryCard(modal)).toContainText('진하게 전용: 확인 필요')
  const card = statusCard(modal, '일기 도움 · 진하게 전용')
  await expect(card).toContainText('확인 필요')
  await expect(card).toContainText('https://old.example.test')
  await expect(card).toContainText('probe failed')
})

test('works with a server that does not know the dedicated diary connection', async ({ page }) => {
  const state = await mockAdmin(page, { ...ALL_BUT_INTENSE, olderServer: true })
  const modal = page.locator('.admin-ops-modal__dialog')
  for (const feature of FEATURES.slice(0, 4)) {
    await expect(modal.getByLabel(`${feature.label} AI 서버`).locator('option:checked')).toHaveText('기존 서버')
  }
  await expect(modal.getByLabel('일기 도움 · 진하게 전용 AI 서버')).toHaveValue('__none')
  await modal.getByLabel('가계부 분석 모델').fill('model-b')
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  expect(Object.keys(state.configPuts[0].features)).toEqual(['ledger', 'image', 'excel', 'diary'])
  await modal.getByRole('button', { name: '서버 상태', exact: true }).click()
  await expect(summaryCard(modal)).toContainText('4 / 4 정상')
  expect(state.errors).toEqual([])
})

test('no secrets are rendered', async ({ page }) => {
  await mockAdmin(page)
  const modal = page.locator('.admin-ops-modal__dialog')
  const editor = await addNewServer(modal)
  await editor.getByRole('button', { name: '허용 목록에 추가' }).click()
  await editor.getByRole('button', { name: '편집 완료' }).click()
  await modal.getByLabel('일기 도움 · 진하게 전용 AI 서버').selectOption({ label: '신규 서버' })
  await modal.getByRole('switch', { name: '일기 도움 · 진하게 전용 사용' }).check()
  await saveButton(modal).click()
  await expect(modal.locator('.admin-ai-config__bar')).toContainText('✓ 적용됨')
  await modal.getByRole('button', { name: '일기 도움 · 진하게 전용 연결 테스트' }).click()
  await expect(modal.locator('.admin-ai-probe[data-tone]').filter({ hasText: '응답' })).toBeVisible()
  await modal.getByRole('button', { name: '신규 서버 편집' }).click()
  await modal.getByRole('button', { name: '서버 상태', exact: true }).click()
  await modal.getByRole('button', { name: '이전 화면' }).click()
  const leaked = await page.evaluate(() => {
    const secrets = ['fixture-secret', 'stored-secret']
    const values = [...document.querySelectorAll('input, textarea')].map(element => element.value).join('\n')
    const stored = JSON.stringify({ ...localStorage, ...sessionStorage })
    return secrets.some(secret => document.body.innerText.includes(secret) || document.body.innerHTML.includes(secret) || values.includes(secret) || stored.includes(secret))
  })
  expect(leaked).toBe(false)
})
