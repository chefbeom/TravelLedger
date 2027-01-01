import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AI_FEATURES, AI_SERVER_LIMIT, LEGACY_CANDIDATES_STORAGE_KEY, LEGACY_PRESETS_STORAGE_KEY,
  appendAllowedHost, buildAiConfigPayload, buildProbePayload, clearLegacyPresetStorage, createAiConfigDraft, createServerDraft,
  diffAiConfig, featureNotice, featureStatus, formatProbeResult, hostOf, keepOptionFor, mapServerFieldErrors, mergeLegacyImports, parseHosts,
  pendingLegacyImports, providerChangePatch, readLegacyLocalPresets, serverErrorKeyToDraftKey, validateAiConfig,
} from '../../src/lib/adminAiConfig.js'

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
    has: (key) => data.has(key),
  }
}

const candidate = {
  presetKey: 'existing', title: '기존 서버', provider: 'openai', model: 'model-a', baseUrl: 'https://old.example.test',
  chatPath: '/v1/chat/completions', modelsPath: '/v1/models', temperature: 0.2, maxTokens: 4096, apiKeyConfigured: true,
}

function snapshot(overrides = {}) {
  return {
    ai: {
      enabled: true,
      enforceProviderUrlAllowlist: true,
      allowedProviderHosts: 'localhost,old.example.test',
      connectTimeoutSeconds: 3,
      readTimeoutSeconds: 600,
      routingConfigured: true,
      candidateServers: [candidate],
      featureConnections: { ledger: 'existing', image: '', excel: '', diary: '', 'diary-intense': '' },
      featureModels: {},
      featureEnabled: {},
      imageAnalysis: { enabled: true, configured: true, provider: 'lmstudio', model: 'auto' },
      excelImport: { enabled: false, configured: false },
      diaryAssist: { enabled: false, configured: false },
      diaryAssistIntense: { enabled: false, configured: false },
      ...overrides,
    },
  }
}

/** What a server without the dedicated diary connection sends. */
function olderSnapshot(overrides = {}) {
  const value = snapshot({ featureConnections: { ledger: 'existing', image: '', excel: '', diary: '' }, ...overrides })
  delete value.ai.diaryAssistIntense
  return value
}

function validDraft() {
  const draft = createAiConfigDraft(snapshot())
  draft.servers[0].apiKeyConfigured = true
  return draft
}

test('createAiConfigDraft follows the documented example', () => {
  const draft = createAiConfigDraft(snapshot())
  assert.equal(draft.servers.length, 1)
  assert.equal(draft.servers[0].apiKey, '')
  assert.equal(draft.servers[0].apiKeyConfigured, true)
  assert.deepEqual(draft.features.ledger, { source: 'SERVER', serverKey: 'existing', model: '', enabled: true })
  assert.deepEqual(draft.features.image, { source: 'KEEP', serverKey: null, model: '', enabled: true })
  assert.deepEqual(draft.features.excel, { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.deepEqual(draft.features.diary, { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.deepEqual(draft.features['diary-intense'], { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.equal(draft.shared.connectTimeoutSeconds, 3)
})

test('createAiConfigDraft keeps legacy deployments connected through KEEP', () => {
  const legacy = {
    ai: {
      enabled: true,
      routingConfigured: false,
      candidateServers: [],
      featureConnections: {},
      ledgerAnalysis: { enabled: true, configured: true, provider: 'lmstudio', model: 'qwen' },
      imageAnalysis: { enabled: true, configured: true, provider: 'openai', model: 'gpt' },
      excelImport: { enabled: true, configured: true, provider: 'ollama', model: 'llama' },
      diaryAssist: { enabled: false, configured: false },
    },
  }
  const draft = createAiConfigDraft(legacy)
  assert.deepEqual(['ledger', 'image', 'excel', 'diary', 'diary-intense'].map((key) => draft.features[key].source), ['KEEP', 'KEEP', 'KEEP', 'NONE', 'NONE'])
  assert.equal(keepOptionFor('ledger', legacy).label, '기존 설정 유지 (LM Studio · qwen)')
  assert.equal(keepOptionFor('diary', legacy), null)
  assert.equal(keepOptionFor('diary-intense', legacy), null)
  assert.equal(keepOptionFor('ledger', snapshot()), null)
})

test('feature model and enabled come from the saved routing maps', () => {
  const draft = createAiConfigDraft(snapshot({ featureModels: { ledger: 'model-b' }, featureEnabled: { ledger: false } }))
  assert.deepEqual(draft.features.ledger, { source: 'SERVER', serverKey: 'existing', model: 'model-b', enabled: false })
})

test('diffAiConfig counts servers, features and shared once each', () => {
  const base = createAiConfigDraft(snapshot())
  const draft = structuredClone(base)
  assert.equal(diffAiConfig(base, draft).count, 0)
  draft.servers[0].apiKey = 'typed-key'
  assert.equal(diffAiConfig(base, draft).count, 1)
  assert.ok(diffAiConfig(base, draft).changedServers.has('existing'))
  draft.servers[0].apiKey = ''
  draft.servers[0].clearApiKey = true
  assert.equal(diffAiConfig(base, draft).count, 1)
  draft.servers.push(createServerDraft('lmstudio', 'second'))
  draft.features.diary.source = 'SERVER'
  draft.features.diary.serverKey = 'second'
  draft.shared.readTimeoutSeconds = 30
  const diff = diffAiConfig(base, draft)
  assert.equal(diff.count, 4)
  assert.deepEqual([...diff.changedFeatures], ['diary'])
  assert.equal(diff.sharedChanged, true)
  const removed = structuredClone(base)
  removed.servers = []
  assert.equal(diffAiConfig(base, removed).count, 1)
  const hostsOnlyWhitespace = structuredClone(base)
  hostsOnlyWhitespace.shared.allowedProviderHosts = ' LOCALHOST ,\nold.example.test'
  assert.equal(diffAiConfig(base, hostsOnlyWhitespace).count, 0)
})

test('validateAiConfig reports every documented message', () => {
  const draft = validDraft()
  assert.equal(validateAiConfig(draft).ok, true)

  const bad = structuredClone(draft)
  bad.servers[0] = { ...bad.servers[0], title: ' ', baseUrl: 'ftp://x', model: '', chatPath: 'v1', modelsPath: '', temperature: 3, maxTokens: 64 }
  bad.shared.connectTimeoutSeconds = 0
  bad.shared.readTimeoutSeconds = 601
  const { errors, firstErrorKey } = validateAiConfig(bad)
  assert.equal(errors['servers.0.title'], '서버 이름을 입력해 주세요.')
  assert.equal(errors['servers.0.baseUrl'], 'http:// 또는 https:// 주소를 입력해 주세요.')
  assert.equal(errors['servers.0.model'], '모델 이름을 입력해 주세요.')
  assert.equal(errors['servers.0.chatPath'], '/로 시작하는 경로를 입력해 주세요.')
  assert.equal(errors['servers.0.modelsPath'], '/로 시작하는 경로를 입력해 주세요.')
  assert.equal(errors['servers.0.temperature'], '0에서 2 사이 숫자를 입력해 주세요.')
  assert.equal(errors['servers.0.maxTokens'], '128에서 8192 사이 정수를 입력해 주세요.')
  assert.equal(errors['shared.connectTimeoutSeconds'], '1에서 600 사이 정수를 입력해 주세요.')
  assert.equal(errors['shared.readTimeoutSeconds'], '1에서 600 사이 정수를 입력해 주세요.')
  assert.equal(firstErrorKey, 'servers.0.title')
})

test('validateAiConfig applies OpenAI, duplicate-name and allowlist rules', () => {
  const draft = validDraft()
  draft.servers[0].model = 'AUTO'
  assert.equal(validateAiConfig(draft).errors['servers.0.model'], 'OpenAI는 auto 대신 모델 이름을 정확히 입력해야 합니다.')
  draft.servers[0].model = 'model-a'

  draft.servers[0].clearApiKey = true
  assert.equal(validateAiConfig(draft).errors['servers.0.apiKey'], 'OpenAI는 API 키가 필요합니다.')
  draft.servers[0].apiKey = 'typed'
  assert.equal(validateAiConfig(draft).errors['servers.0.apiKey'], undefined)
  draft.servers[0].clearApiKey = false
  draft.servers[0].apiKey = ''

  // Stored keys belong to a provider: changing it requires a fresh key.
  draft.servers[0].provider = 'lmstudio'
  assert.equal(validateAiConfig(draft).errors['servers.0.apiKey'], undefined)
  draft.servers[0].provider = 'openai'
  draft.servers[0].keyProvider = 'ollama'
  assert.equal(validateAiConfig(draft).errors['servers.0.apiKey'], 'OpenAI는 API 키가 필요합니다.')
  draft.servers[0].keyProvider = 'openai'

  const second = createServerDraft('lmstudio', 'two')
  Object.assign(second, { title: ' 기존 서버 ', baseUrl: 'http://LOCALHOST:1234' })
  draft.servers.push(second)
  const errors = validateAiConfig(draft).errors
  assert.equal(errors['servers.1.title'], '같은 이름의 서버가 이미 있습니다.')
  assert.equal(errors['servers.1.baseUrl'], undefined, 'host comparison ignores case and port')

  second.baseUrl = 'http://other.example.test'
  assert.equal(validateAiConfig(draft).errors['servers.1.baseUrl'], '허용 호스트 목록에 없는 주소입니다.')
  draft.shared.enforceProviderUrlAllowlist = false
  assert.equal(validateAiConfig(draft).errors['servers.1.baseUrl'], undefined)
  second.baseUrl = 'http://user:pw@localhost:1234'
  assert.match(validateAiConfig(draft).errors['servers.1.baseUrl'], /사용자 이름/)
})

test('validateAiConfig checks feature connections', () => {
  const draft = validDraft()
  draft.features.diary = { source: 'SERVER', serverKey: 'missing', model: 'x'.repeat(201), enabled: true }
  const { errors } = validateAiConfig(draft)
  assert.ok(errors['features.diary.serverKey'])
  assert.ok(errors['features.diary.model'])
  assert.equal(Object.keys(errors)[0].startsWith('features.'), true, 'feature errors come first (document order)')
})

test('buildAiConfigPayload trims, nulls blank keys and always sends five features', () => {
  const draft = validDraft()
  draft.servers[0].apiKey = '  '
  draft.servers[0].title = ' 기존 서버 '
  draft.shared.allowedProviderHosts = 'Localhost,\n old.example.test , localhost'
  draft.features.diary = { source: 'SERVER', serverKey: 'existing', model: ' qwen ', enabled: true }
  draft.features.excel = { source: 'NONE', serverKey: 'stale', model: 'stale', enabled: true }
  const payload = buildAiConfigPayload(draft)
  assert.equal(payload.servers[0].apiKey, null)
  assert.equal(payload.servers[0].title, '기존 서버')
  assert.equal(payload.servers[0].clearApiKey, false)
  assert.equal(payload.shared.allowedProviderHosts, 'localhost,old.example.test')
  assert.deepEqual(Object.keys(payload.features), ['ledger', 'image', 'excel', 'diary', 'diary-intense'])
  assert.deepEqual(payload.features['diary-intense'], { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.deepEqual(payload.features.diary, { source: 'SERVER', serverKey: 'existing', model: 'qwen', enabled: true })
  assert.deepEqual(payload.features.excel, { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.deepEqual(payload.features.image, { source: 'KEEP', serverKey: null, model: '', enabled: true })
  draft.servers[0].apiKey = ' typed '
  assert.equal(buildAiConfigPayload(draft).servers[0].apiKey, 'typed')
  draft.servers[0].clearApiKey = true
  assert.equal(buildAiConfigPayload(draft).servers[0].apiKey, null)
  assert.equal(buildAiConfigPayload(draft).servers[0].clearApiKey, true)
  assert.equal(AI_FEATURES.length, 5)
})

test('both diary connections start off and the other three do not', () => {
  assert.deepEqual(AI_FEATURES.filter((feature) => feature.startsOff).map((feature) => feature.key), ['diary', 'diary-intense'])
})

test('changing another feature leaves the dedicated diary connection as saved', () => {
  const saved = snapshot({
    featureConnections: { ledger: 'existing', image: '', excel: '', diary: '', 'diary-intense': 'existing' },
    featureModels: { 'diary-intense': 'intense-model' },
    featureEnabled: { 'diary-intense': true },
    diaryAssistIntense: { enabled: true, configured: true },
  })
  const base = createAiConfigDraft(saved)
  const draft = structuredClone(base)
  draft.features.ledger.model = 'model-b'
  assert.deepEqual([...diffAiConfig(base, draft).changedFeatures], ['ledger'])
  assert.deepEqual(buildAiConfigPayload(draft).features['diary-intense'], { source: 'SERVER', serverKey: 'existing', model: 'intense-model', enabled: true })
})

test('a snapshot from an older server loads and saves without the dedicated diary key', () => {
  const base = createAiConfigDraft(olderSnapshot())
  assert.deepEqual(base.features['diary-intense'], { source: 'NONE', serverKey: null, model: '', enabled: false })
  assert.deepEqual(base.features.ledger, { source: 'SERVER', serverKey: 'existing', model: '', enabled: true })
  const draft = structuredClone(base)
  draft.features.ledger.model = 'model-b'
  assert.equal(diffAiConfig(base, draft).count, 1)
  assert.deepEqual(Object.keys(buildAiConfigPayload(draft).features), ['ledger', 'image', 'excel', 'diary'])
  // A connection the admin did choose is sent, so the server can say it does not support it.
  draft.features['diary-intense'] = { source: 'SERVER', serverKey: 'existing', model: '', enabled: false }
  assert.equal(buildAiConfigPayload(draft).features['diary-intense'].source, 'SERVER')
})

test('featureNotice speaks up only when the dedicated connection is on without the diary connection', () => {
  const on = { source: 'SERVER', serverKey: 'existing', model: '', enabled: true }
  const off = { ...on, enabled: false }
  const none = { source: 'NONE', serverKey: null, model: '', enabled: false }
  const notice = '‘일기 도움’이 꺼져 있어 이 연결은 쓰이지 않습니다. ‘일기 도움’을 먼저 켜 주세요.'
  const draft = (diary, intense) => ({ features: { diary, 'diary-intense': intense } })
  assert.equal(featureNotice('diary-intense', draft(off, on)), notice)
  assert.equal(featureNotice('diary-intense', draft(none, on)), notice)
  assert.equal(featureNotice('diary-intense', draft(on, on)), '')
  assert.equal(featureNotice('diary-intense', draft({ ...on, source: 'KEEP', serverKey: null }, on)), '')
  assert.equal(featureNotice('diary-intense', draft(off, off)), '')
  assert.equal(featureNotice('diary-intense', draft(off, none)), '')
  assert.equal(featureNotice('diary', draft(off, on)), '')
})

test('buildProbePayload sends the draft endpoint and shared allowlist, never the saved key', () => {
  const draft = validDraft()
  draft.servers[0].apiKey = 'typed'
  const payload = buildProbePayload(draft, draft.servers[0])
  assert.deepEqual(payload, {
    presetKey: 'existing', provider: 'openai', baseUrl: 'https://old.example.test', modelsPath: '/v1/models', apiKey: 'typed',
    enforceProviderUrlAllowlist: true, allowedProviderHosts: 'localhost,old.example.test',
  })
  draft.servers[0].apiKey = ''
  assert.equal(buildProbePayload(draft, draft.servers[0]).apiKey, null)
})

test('server error keys map to draft keys', () => {
  assert.equal(serverErrorKeyToDraftKey('servers[1].baseUrl'), 'servers.1.baseUrl')
  assert.equal(serverErrorKeyToDraftKey('features.diary.serverKey'), 'features.diary.serverKey')
  assert.deepEqual(mapServerFieldErrors({ 'servers[0].apiKey': '필요' }), { 'servers.0.apiKey': '필요' })
  assert.deepEqual(mapServerFieldErrors(null), {})
})

test('host helpers lower-case, strip ports and dedupe', () => {
  assert.deepEqual(parseHosts('Localhost, 127.0.0.1\nLOCALHOST'), ['localhost', '127.0.0.1'])
  assert.equal(hostOf('http://LocalHost:1234/v1'), 'localhost')
  assert.equal(hostOf('javascript:alert(1)'), '')
  assert.equal(hostOf('http://a:b@host'), '')
  assert.equal(appendAllowedHost('localhost', 'New.Example.test'), 'localhost,new.example.test')
  assert.equal(appendAllowedHost('localhost', 'LOCALHOST'), 'localhost')
})

test('legacy presets: read, filter, dedupe and cap at the server limit', () => {
  const preset = (key, title, address, extra = {}) => ({ key, title, provider: 'lmstudio', model: 'auto', lmStudioBaseUrl: address, credentialConfigured: true, ...extra })
  const storage = memoryStorage({
    [LEGACY_PRESETS_STORAGE_KEY]: JSON.stringify([
      preset('a', '하나', 'http://localhost:1234'),
      preset('a', '중복 키', 'http://localhost:4321'),
      preset('n8n', '워크플로', '', { provider: 'n8n', workflowUrl: 'https://n8n.example.test/hook' }),
      { key: 'blank', title: '주소 없음', provider: 'lmstudio' },
      preset('existing', '이미 있음', 'http://elsewhere.example.test'),
      preset('same-endpoint', '같은 주소', 'https://old.example.test', { provider: 'openai', model: 'model-a', lmStudioBaseUrl: '', openAiBaseUrl: 'https://old.example.test' }),
    ]),
    [LEGACY_CANDIDATES_STORAGE_KEY]: '["a"]',
  })
  const presets = readLegacyLocalPresets(storage)
  assert.equal(presets.length, 5)
  assert.notEqual(presets[0].key, presets[1].key, 'duplicate keys stay independent')
  const draft = createAiConfigDraft(snapshot())
  const pending = pendingLegacyImports(storage, draft)
  assert.deepEqual(pending.map((server) => server.title), ['하나', '중복 키'])
  assert.equal(pending[0].apiKeyConfigured, true)
  assert.equal(pending[0].apiKey, '')

  const full = Array.from({ length: AI_SERVER_LIMIT - 1 }, (_, index) => createServerDraft('lmstudio', `k${index}`))
  const merged = mergeLegacyImports(full, pending)
  assert.equal(merged.servers.length, AI_SERVER_LIMIT)
  assert.equal(merged.skipped, 1)

  clearLegacyPresetStorage(storage)
  assert.equal(storage.has(LEGACY_PRESETS_STORAGE_KEY), false)
  assert.equal(storage.has(LEGACY_CANDIDATES_STORAGE_KEY), false)
  assert.deepEqual(readLegacyLocalPresets(memoryStorage({ [LEGACY_PRESETS_STORAGE_KEY]: '{broken' })), [])
})

test('providerChangePatch only replaces untouched defaults', () => {
  const lm = { ...createServerDraft('lmstudio', 'k'), baseUrl: 'http://localhost:1234' }
  assert.deepEqual(providerChangePatch(lm, 'ollama'), { provider: 'ollama', chatPath: '/api/chat', modelsPath: '/api/tags' })
  const openai = createServerDraft('openai', 'o')
  assert.equal(providerChangePatch(openai, 'ollama').baseUrl, 'http://localhost:11434')
  const custom = { ...lm, chatPath: '/custom/chat', modelsPath: '/custom/models' }
  assert.deepEqual(providerChangePatch(custom, 'openai'), { provider: 'openai', model: '' })
  assert.equal(providerChangePatch({ ...lm, baseUrl: '' }, 'openai').baseUrl, 'https://api.openai.com')
  assert.equal(providerChangePatch({ ...openai, model: 'gpt-x' }, 'lmstudio').model, undefined)
})

test('formatProbeResult covers the five documented messages', () => {
  const ok = { reachable: true, latencyMillis: 132, models: ['qwen2.5-7b', 'llama-3.1-8b', 'c', 'd'] }
  assert.equal(formatProbeResult(ok, 'qwen2.5-7b').text, '✓ 응답 132ms · 모델 ‘qwen2.5-7b’ 사용 가능')
  assert.equal(formatProbeResult(ok, '').text, '✓ 응답 132ms · 자동 선택 (첫 모델 ‘qwen2.5-7b’)')
  assert.equal(formatProbeResult(ok, 'auto').tone, 'ok')
  assert.equal(formatProbeResult(ok, 'missing').text, '⚠ 응답 132ms · 모델 목록에 ‘missing’가 없습니다')
  assert.equal(formatProbeResult({ reachable: true, latencyMillis: 5, models: [] }, 'x').text, '⚠ 응답했지만 모델 목록이 비어 있습니다')
  assert.equal(formatProbeResult({ reachable: false, message: 'refused' }, 'x').text, '✗ 연결 실패: refused')
  assert.equal(formatProbeResult(ok, 'qwen2.5-7b', { listModels: true }).text, '✓ 응답 132ms · 모델 4개: qwen2.5-7b, llama-3.1-8b, c, …')
})

test('featureStatus reflects the saved snapshot and pending edits', () => {
  const snap = snapshot()
  const base = createAiConfigDraft(snap)
  const draft = structuredClone(base)
  assert.equal(featureStatus('image', base.features.image, draft.features.image, snap).label, '● 연결됨')
  assert.equal(featureStatus('excel', base.features.excel, draft.features.excel, snap).label, '○ 연결 안 함')
  draft.features.excel.source = 'SERVER'
  assert.equal(featureStatus('excel', base.features.excel, draft.features.excel, snap).label, '저장 후 적용')
  const off = snapshot({ imageAnalysis: { enabled: false, configured: true } })
  assert.equal(featureStatus('image', base.features.image, base.features.image, off).label, '○ 꺼짐')
  const broken = snapshot({ imageAnalysis: { enabled: true, configured: false, statusMessage: '허용 목록 위반' } })
  const status = featureStatus('image', base.features.image, base.features.image, broken)
  assert.equal(status.label, '⚠ 설정 확인 필요')
  assert.equal(status.title, '허용 목록 위반')
})
