// Pure helpers for the admin "AI 연결" screen. No DOM, no network: the panel
// component owns state and calls these to build drafts, validate and diff them.
// Secrets are write-only: a draft only ever holds a key the admin just typed,
// never a value read back from the server.

export const AI_SERVER_LIMIT = 6
export const LEGACY_PRESETS_STORAGE_KEY = 'travelledger:admin-ai-control-presets:v1'
export const LEGACY_CANDIDATES_STORAGE_KEY = 'travelledger:admin-ai-control-candidates:v1'
export const SHARED_HOSTS_MAX_LENGTH = 4000

export const AI_FEATURES = [
  { key: 'ledger', label: '가계부 분석', configKey: 'ledgerAnalysis', statusKey: 'aiServer' },
  { key: 'image', label: '이미지 분석', configKey: 'imageAnalysis', statusKey: 'imageAiServer' },
  { key: 'excel', label: '엑셀 가져오기', configKey: 'excelImport', statusKey: 'excelAiServer' },
  {
    key: 'diary',
    label: '일기 도움',
    configKey: 'diaryAssist',
    statusKey: 'diaryAiServer',
    startsOff: true,
    hint: '켜면 사용자가 ‘초안 만들기’를 누를 때 메모, 키워드와 고른 기록이 이 서버로 전송됩니다.',
  },
  {
    key: 'diary-intense',
    label: '일기 도움 · 진하게 전용',
    configKey: 'diaryAssistIntense',
    statusKey: 'diaryIntenseAiServer',
    startsOff: true,
    // An older server has no field for this feature and rejects its key on save.
    optionalOnServer: true,
    hint: '분위기가 ‘진하게’인 초안만 이 서버로 보냅니다. 연결하지 않거나 끄면 ‘진하게’도 ‘일기 도움’ 서버를 씁니다. 켠 뒤 이 서버에서 오류가 나면 다른 서버로 넘기지 않고 오류를 알립니다.',
  },
]

export const AI_PROVIDERS = {
  lmstudio: {
    label: 'LM Studio', baseUrl: '', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', autoModel: true,
  },
  openai: {
    label: 'OpenAI', baseUrl: 'https://api.openai.com', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', autoModel: false, keyRequired: true,
  },
  ollama: {
    label: 'Ollama', baseUrl: 'http://localhost:11434', chatPath: '/api/chat', modelsPath: '/api/tags', autoModel: true,
  },
}

export const AI_PROVIDER_KEYS = Object.keys(AI_PROVIDERS)

export const AI_FEATURE_SOURCES = ['SERVER', 'KEEP', 'NONE']

export const AI_CONFIG_COPY = {
  allowlistMissing: '허용 호스트 목록에 없는 주소입니다.',
  titleRequired: '서버 이름을 입력해 주세요.',
  titleDuplicate: '같은 이름의 서버가 이미 있습니다.',
  urlInvalid: 'http:// 또는 https:// 주소를 입력해 주세요.',
  urlCredentials: '주소에 사용자 이름이나 비밀번호를 넣을 수 없습니다.',
  modelRequired: '모델 이름을 입력해 주세요.',
  modelTooLong: '모델 이름은 200자까지 입력할 수 있습니다.',
  openAiAuto: 'OpenAI는 auto 대신 모델 이름을 정확히 입력해야 합니다.',
  openAiKey: 'OpenAI는 API 키가 필요합니다.',
  path: '/로 시작하는 경로를 입력해 주세요.',
  temperature: '0에서 2 사이 숫자를 입력해 주세요.',
  maxTokens: '128에서 8192 사이 정수를 입력해 주세요.',
  seconds: '1에서 600 사이 정수를 입력해 주세요.',
  hostsTooLong: '허용 호스트는 4,000자까지 입력할 수 있습니다.',
  serverRequired: '연결할 AI 서버를 선택해 주세요.',
  serverLimit: 'AI 서버는 6개까지 등록할 수 있습니다.',
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function text(value) {
  return value == null ? '' : String(value)
}

export function normalizeProvider(provider) {
  const value = text(provider).trim().toLowerCase()
  return AI_PROVIDERS[value] ? value : 'lmstudio'
}

export function providerLabel(provider) {
  const value = text(provider).trim().toLowerCase()
  if (AI_PROVIDERS[value]) return AI_PROVIDERS[value].label
  return value === 'n8n' ? 'n8n' : (value || '-')
}

export function createServerKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `ai-server-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function createServerDraft(provider = 'lmstudio', presetKey = createServerKey()) {
  const kind = normalizeProvider(provider)
  const defaults = AI_PROVIDERS[kind]
  return {
    presetKey,
    title: '',
    provider: kind,
    model: defaults.autoModel ? 'auto' : '',
    baseUrl: defaults.baseUrl,
    chatPath: defaults.chatPath,
    modelsPath: defaults.modelsPath,
    temperature: 0.2,
    maxTokens: 4096,
    apiKey: '',
    clearApiKey: false,
    apiKeyConfigured: false,
    keyProvider: '',
  }
}

function serverFromCandidate(candidate) {
  const provider = normalizeProvider(candidate?.provider)
  const defaults = AI_PROVIDERS[provider]
  return {
    presetKey: text(candidate?.presetKey).trim(),
    title: text(candidate?.title),
    provider,
    model: text(candidate?.model) || (defaults.autoModel ? 'auto' : ''),
    baseUrl: text(candidate?.baseUrl),
    chatPath: text(candidate?.chatPath) || defaults.chatPath,
    modelsPath: text(candidate?.modelsPath) || defaults.modelsPath,
    temperature: Number(candidate?.temperature ?? 0.2),
    maxTokens: Number(candidate?.maxTokens ?? 4096),
    apiKey: '',
    clearApiKey: false,
    apiKeyConfigured: Boolean(candidate?.apiKeyConfigured),
    // A stored key belongs to one provider type; switching provider needs a new key.
    keyProvider: provider,
  }
}

export function featureConfigFor(snapshot, featureKey) {
  const feature = AI_FEATURES.find((item) => item.key === featureKey)
  return feature ? snapshot?.ai?.[feature.configKey] || null : null
}

export function keepOptionFor(featureKey, snapshot) {
  const ai = snapshot?.ai
  if (!ai) return null
  if (text(ai.featureConnections?.[featureKey]).trim()) return null
  const config = featureConfigFor(snapshot, featureKey)
  if (!config || !config.enabled || !config.configured) return null
  return { label: `기존 설정 유지 (${providerLabel(config.provider)} · ${text(config.model) || '-'})` }
}

export function createAiConfigDraft(snapshot) {
  const ai = snapshot?.ai || {}
  const servers = (Array.isArray(ai.candidateServers) ? ai.candidateServers : [])
    .map(serverFromCandidate)
    .filter((server) => server.presetKey)
    .slice(0, AI_SERVER_LIMIT)
  const serverKeys = new Set(servers.map((server) => server.presetKey))
  const features = {}
  for (const feature of AI_FEATURES) {
    const connection = text(ai.featureConnections?.[feature.key]).trim()
    const config = featureConfigFor(snapshot, feature.key)
    const model = text(ai.featureModels?.[feature.key])
    if (connection && serverKeys.has(connection)) {
      const enabledValue = typeof ai.featureEnabled?.[feature.key] === 'boolean'
        ? ai.featureEnabled[feature.key]
        : (typeof config?.enabled === 'boolean' ? config.enabled : true)
      features[feature.key] = { source: 'SERVER', serverKey: connection, model, enabled: enabledValue }
    } else if (keepOptionFor(feature.key, snapshot)) {
      features[feature.key] = { source: 'KEEP', serverKey: null, model: '', enabled: true }
    } else {
      features[feature.key] = { source: 'NONE', serverKey: null, model: '', enabled: false }
    }
  }
  const notOnServer = AI_FEATURES
    .filter((feature) => feature.optionalOnServer && !featureConfigFor(snapshot, feature.key))
    .map((feature) => feature.key)
  return {
    notOnServer,
    shared: {
      enabled: ai.enabled !== false,
      enforceProviderUrlAllowlist: ai.enforceProviderUrlAllowlist !== false,
      allowedProviderHosts: text(ai.allowedProviderHosts),
      connectTimeoutSeconds: Number(ai.connectTimeoutSeconds ?? 3),
      readTimeoutSeconds: Number(ai.readTimeoutSeconds ?? 600),
    },
    servers,
    features,
  }
}

export function cloneAiConfigDraft(draft) {
  return clone(draft)
}

/** Lower-case unique host tokens from a comma / whitespace separated list. */
export function parseHosts(csv) {
  const seen = new Set()
  const hosts = []
  for (const token of text(csv).split(/[\s,]+/)) {
    const host = token.trim().toLowerCase()
    if (host && !seen.has(host)) {
      seen.add(host)
      hosts.push(host)
    }
  }
  return hosts
}

export function appendAllowedHost(csv, host) {
  const hosts = parseHosts(csv)
  const next = text(host).trim().toLowerCase()
  if (next && !hosts.includes(next)) hosts.push(next)
  return hosts.join(',')
}

/** Host of an http(s) URL without credentials, or '' when the URL is unusable. */
export function hostOf(url) {
  try {
    const parsed = new URL(text(url).trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    if (parsed.username || parsed.password) return ''
    return parsed.hostname.toLowerCase()
  } catch {
    return ''
  }
}

const SERVER_COMPARE_FIELDS = ['title', 'provider', 'model', 'baseUrl', 'chatPath', 'modelsPath', 'temperature', 'maxTokens']

function serverChanged(before, after) {
  if (text(after.apiKey).trim() || after.clearApiKey) return true
  return SERVER_COMPARE_FIELDS.some((field) => text(before[field]).trim() !== text(after[field]).trim())
}

function featureChanged(before, after) {
  return before.source !== after.source
    || text(before.serverKey) !== text(after.serverKey)
    || text(before.model).trim() !== text(after.model).trim()
    || Boolean(before.enabled) !== Boolean(after.enabled)
}

function sharedChanged(before, after) {
  return Boolean(before.enabled) !== Boolean(after.enabled)
    || Boolean(before.enforceProviderUrlAllowlist) !== Boolean(after.enforceProviderUrlAllowlist)
    || parseHosts(before.allowedProviderHosts).join(',') !== parseHosts(after.allowedProviderHosts).join(',')
    || Number(before.connectTimeoutSeconds) !== Number(after.connectTimeoutSeconds)
    || Number(before.readTimeoutSeconds) !== Number(after.readTimeoutSeconds)
}

export function diffAiConfig(base, draft) {
  const changedServers = new Set()
  const changedFeatures = new Set()
  const baseServers = new Map((base?.servers || []).map((server) => [server.presetKey, server]))
  const draftKeys = new Set()
  let count = 0
  for (const server of draft?.servers || []) {
    draftKeys.add(server.presetKey)
    const before = baseServers.get(server.presetKey)
    if (!before || serverChanged(before, server)) {
      changedServers.add(server.presetKey)
      count += 1
    }
  }
  for (const key of baseServers.keys()) {
    if (!draftKeys.has(key)) {
      changedServers.add(key)
      count += 1
    }
  }
  for (const feature of AI_FEATURES) {
    const before = base?.features?.[feature.key]
    const after = draft?.features?.[feature.key]
    if (before && after && featureChanged(before, after)) {
      changedFeatures.add(feature.key)
      count += 1
    }
  }
  const shared = Boolean(base?.shared && draft?.shared && sharedChanged(base.shared, draft.shared))
  if (shared) count += 1
  return { count, changedServers, changedFeatures, sharedChanged: shared }
}

function isInteger(value, min, max) {
  if (value === '' || value == null) return false
  const number = Number(value)
  return Number.isInteger(number) && number >= min && number <= max
}

function validateServer(server, index, draft, errors, titles) {
  const prefix = `servers.${index}`
  const title = text(server.title).trim()
  if (!title || title.length > 120) errors[`${prefix}.title`] = AI_CONFIG_COPY.titleRequired
  else if (titles.has(title.toLowerCase())) errors[`${prefix}.title`] = AI_CONFIG_COPY.titleDuplicate
  titles.add(title.toLowerCase())

  const baseUrl = text(server.baseUrl).trim()
  let parsed = null
  try { parsed = new URL(baseUrl) } catch { parsed = null }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    errors[`${prefix}.baseUrl`] = AI_CONFIG_COPY.urlInvalid
  } else if (parsed.username || parsed.password) {
    errors[`${prefix}.baseUrl`] = AI_CONFIG_COPY.urlCredentials
  } else if (draft.shared?.enforceProviderUrlAllowlist && !parseHosts(draft.shared.allowedProviderHosts).includes(parsed.hostname.toLowerCase())) {
    errors[`${prefix}.baseUrl`] = AI_CONFIG_COPY.allowlistMissing
  }

  const provider = normalizeProvider(server.provider)
  const model = text(server.model).trim()
  if (!model) errors[`${prefix}.model`] = AI_CONFIG_COPY.modelRequired
  else if (model.length > 200) errors[`${prefix}.model`] = AI_CONFIG_COPY.modelTooLong
  else if (provider === 'openai' && model.toLowerCase() === 'auto') errors[`${prefix}.model`] = AI_CONFIG_COPY.openAiAuto

  if (AI_PROVIDERS[provider].keyRequired) {
    const stored = Boolean(server.apiKeyConfigured) && server.keyProvider === provider && !server.clearApiKey
    if (!stored && !text(server.apiKey).trim()) errors[`${prefix}.apiKey`] = AI_CONFIG_COPY.openAiKey
  }
  if (text(server.apiKey).length > 4000) errors[`${prefix}.apiKey`] = 'API 키가 너무 깁니다.'

  if (!text(server.chatPath).trim().startsWith('/')) errors[`${prefix}.chatPath`] = AI_CONFIG_COPY.path
  if (!text(server.modelsPath).trim().startsWith('/')) errors[`${prefix}.modelsPath`] = AI_CONFIG_COPY.path
  const temperature = server.temperature
  if (temperature === '' || temperature == null || !Number.isFinite(Number(temperature)) || Number(temperature) < 0 || Number(temperature) > 2) {
    errors[`${prefix}.temperature`] = AI_CONFIG_COPY.temperature
  }
  if (!isInteger(server.maxTokens, 128, 8192)) errors[`${prefix}.maxTokens`] = AI_CONFIG_COPY.maxTokens
}

export function validateAiConfig(draft) {
  const errors = {}
  const servers = draft?.servers || []
  const keys = new Set(servers.map((server) => server.presetKey))
  for (const feature of AI_FEATURES) {
    const value = draft?.features?.[feature.key]
    if (!value) continue
    if (value.source === 'SERVER' && !keys.has(value.serverKey)) errors[`features.${feature.key}.serverKey`] = AI_CONFIG_COPY.serverRequired
    if (text(value.model).trim().length > 200) errors[`features.${feature.key}.model`] = AI_CONFIG_COPY.modelTooLong
  }
  if (servers.length > AI_SERVER_LIMIT) errors.servers = AI_CONFIG_COPY.serverLimit
  const titles = new Set()
  servers.forEach((server, index) => validateServer(server, index, draft, errors, titles))
  const shared = draft?.shared || {}
  if (text(shared.allowedProviderHosts).length > SHARED_HOSTS_MAX_LENGTH) errors['shared.allowedProviderHosts'] = AI_CONFIG_COPY.hostsTooLong
  if (!isInteger(shared.connectTimeoutSeconds, 1, 600)) errors['shared.connectTimeoutSeconds'] = AI_CONFIG_COPY.seconds
  if (!isInteger(shared.readTimeoutSeconds, 1, 600)) errors['shared.readTimeoutSeconds'] = AI_CONFIG_COPY.seconds
  const keysInOrder = Object.keys(errors)
  return { ok: keysInOrder.length === 0, errors, firstErrorKey: keysInOrder[0] || '' }
}

export function buildAiConfigPayload(draft) {
  const shared = draft.shared
  const features = {}
  for (const feature of AI_FEATURES) {
    const value = draft.features[feature.key]
    const none = value.source === 'NONE'
    if (none && draft.notOnServer?.includes(feature.key)) continue
    features[feature.key] = {
      source: value.source,
      serverKey: value.source === 'SERVER' ? value.serverKey : null,
      model: none ? '' : text(value.model).trim(),
      enabled: none ? false : Boolean(value.enabled),
    }
  }
  return {
    shared: {
      enabled: Boolean(shared.enabled),
      enforceProviderUrlAllowlist: Boolean(shared.enforceProviderUrlAllowlist),
      allowedProviderHosts: parseHosts(shared.allowedProviderHosts).join(','),
      connectTimeoutSeconds: Number(shared.connectTimeoutSeconds),
      readTimeoutSeconds: Number(shared.readTimeoutSeconds),
    },
    servers: draft.servers.map((server) => ({
      presetKey: server.presetKey,
      title: text(server.title).trim(),
      provider: normalizeProvider(server.provider),
      model: text(server.model).trim(),
      baseUrl: text(server.baseUrl).trim(),
      chatPath: text(server.chatPath).trim(),
      modelsPath: text(server.modelsPath).trim(),
      temperature: Number(server.temperature),
      maxTokens: Number(server.maxTokens),
      apiKey: server.clearApiKey ? null : (text(server.apiKey).trim() || null),
      clearApiKey: Boolean(server.clearApiKey),
    })),
    features,
  }
}

export function buildProbePayload(draft, server) {
  return {
    presetKey: server.presetKey,
    provider: normalizeProvider(server.provider),
    baseUrl: text(server.baseUrl).trim(),
    modelsPath: text(server.modelsPath).trim(),
    apiKey: text(server.apiKey).trim() || null,
    enforceProviderUrlAllowlist: Boolean(draft.shared.enforceProviderUrlAllowlist),
    allowedProviderHosts: parseHosts(draft.shared.allowedProviderHosts).join(','),
  }
}

export function serverErrorKeyToDraftKey(key) {
  return text(key).replace(/\[(\d+)\]/g, '.$1')
}

export function mapServerFieldErrors(details) {
  const errors = {}
  if (details && typeof details === 'object') {
    for (const [key, message] of Object.entries(details)) errors[serverErrorKeyToDraftKey(key)] = text(message)
  }
  return errors
}

/**
 * Patch to apply when the provider of a server changes. Paths and the address
 * are only replaced while they still hold an untouched provider default.
 */
export function providerChangePatch(server, nextProvider) {
  const next = normalizeProvider(nextProvider)
  const previous = normalizeProvider(server.provider)
  const defaults = AI_PROVIDERS[next]
  const patch = { provider: next }
  const untouched = (value, field) => {
    const current = text(value).trim()
    return !current || AI_PROVIDER_KEYS.some((key) => AI_PROVIDERS[key][field] === current)
  }
  if (untouched(server.chatPath, 'chatPath')) patch.chatPath = defaults.chatPath
  if (untouched(server.modelsPath, 'modelsPath')) patch.modelsPath = defaults.modelsPath
  if (untouched(server.baseUrl, 'baseUrl')) patch.baseUrl = defaults.baseUrl
  const model = text(server.model).trim().toLowerCase()
  if (next === 'openai' && (!model || model === 'auto')) patch.model = ''
  if (next !== 'openai' && previous === 'openai' && !model) patch.model = 'auto'
  return patch
}

export function formatProbeResult(result, expectedModel = '', { listModels = false } = {}) {
  if (!result || !result.reachable) {
    return { tone: 'error', text: `✗ 연결 실패: ${text(result?.message) || '응답이 없습니다.'}` }
  }
  const ms = Number(result.latencyMillis ?? 0)
  const models = Array.isArray(result.models) ? result.models.filter(Boolean) : []
  if (!models.length) return { tone: 'warn', text: '⚠ 응답했지만 모델 목록이 비어 있습니다' }
  const wanted = text(expectedModel).trim()
  const auto = !wanted || wanted.toLowerCase() === 'auto'
  if (!auto && !models.includes(wanted)) {
    return { tone: 'warn', text: `⚠ 응답 ${ms}ms · 모델 목록에 ‘${wanted}’가 없습니다` }
  }
  if (listModels) {
    const shown = models.slice(0, 3).join(', ')
    return { tone: 'ok', text: `✓ 응답 ${ms}ms · 모델 ${models.length}개: ${shown}${models.length > 3 ? ', …' : ''}` }
  }
  if (auto) return { tone: 'ok', text: `✓ 응답 ${ms}ms · 자동 선택 (첫 모델 ‘${models[0]}’)` }
  return { tone: 'ok', text: `✓ 응답 ${ms}ms · 모델 ‘${wanted}’ 사용 가능` }
}

/** Snapshot-based status chip for one feature row. */
export function featureStatus(featureKey, baseFeature, draftFeature, snapshot) {
  if (baseFeature && draftFeature && featureChanged(baseFeature, draftFeature)) {
    return { kind: 'pending', label: '저장 후 적용', title: '' }
  }
  const source = baseFeature?.source || 'NONE'
  if (source === 'NONE') return { kind: 'none', label: '○ 연결 안 함', title: '' }
  const config = featureConfigFor(snapshot, featureKey)
  if (!config) return { kind: 'unknown', label: '○ 확인 전', title: '' }
  if (!config.enabled) return { kind: 'off', label: '○ 꺼짐', title: '' }
  if (config.configured) return { kind: 'ok', label: '● 연결됨', title: '' }
  return { kind: 'warn', label: '⚠ 설정 확인 필요', title: text(config.statusMessage) }
}

/** A connection that is switched on but not used right now. '' when there is nothing to say. */
export function featureNotice(featureKey, draft) {
  if (featureKey !== 'diary-intense') return ''
  const own = draft?.features?.['diary-intense']
  const base = draft?.features?.diary
  if (!own || own.source === 'NONE' || !own.enabled) return ''
  return base && base.source !== 'NONE' && base.enabled ? '' : '‘일기 도움’이 꺼져 있어 이 연결은 쓰이지 않습니다. ‘일기 도움’을 먼저 켜 주세요.'
}

export function sharedSummary(shared) {
  const hosts = parseHosts(shared?.allowedProviderHosts).length
  return `AI 전체 ${shared?.enabled ? '켜짐' : '꺼짐'} · 허용 호스트 ${hosts}개${shared?.enforceProviderUrlAllowlist ? '' : '(제한 없음)'} · 연결 ${shared?.connectTimeoutSeconds}초/응답 ${shared?.readTimeoutSeconds}초`
}

// ---- browser-only presets from the previous UI (one-time import) ----

export function legacyPresetAddress(preset) {
  if (preset?.provider === 'openai') return preset.openAiBaseUrl || ''
  if (preset?.provider === 'ollama') return preset.ollamaBaseUrl || ''
  return preset?.lmStudioBaseUrl || preset?.workflowUrl || ''
}

function legacyPresetKeyFor(preset) {
  return [
    preset.provider, preset.model, preset.workflowUrl,
    preset.lmStudioBaseUrl, preset.lmStudioChatPath, preset.lmStudioModelsPath,
    preset.openAiBaseUrl, preset.openAiChatPath, preset.openAiModelsPath,
    preset.ollamaBaseUrl, preset.ollamaChatPath, preset.ollamaModelsPath,
  ].join('|')
}

export function readLegacyLocalPresets(storage) {
  try {
    const parsed = JSON.parse(storage?.getItem(LEGACY_PRESETS_STORAGE_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    const usedKeys = new Set()
    return parsed
      .filter((item) => item && legacyPresetAddress(item))
      .map((item) => {
        let key = String(item.key || '').trim() || legacyPresetKeyFor(item)
        // Duplicate endpoints stay independent so credentials cannot overwrite each other.
        if (usedKeys.has(key)) key = createServerKey()
        usedKeys.add(key)
        return { ...item, key, credentialConfigured: Boolean(item.credentialConfigured) }
      })
      .slice(0, 12)
  } catch {
    return []
  }
}

export function legacyPresetToServer(preset) {
  const provider = normalizeProvider(preset?.provider)
  const defaults = AI_PROVIDERS[provider]
  const chatPath = provider === 'ollama' ? preset.ollamaChatPath : provider === 'openai' ? preset.openAiChatPath : preset.lmStudioChatPath
  const modelsPath = provider === 'ollama' ? preset.ollamaModelsPath : provider === 'openai' ? preset.openAiModelsPath : preset.lmStudioModelsPath
  return {
    presetKey: text(preset?.key).trim() || createServerKey(),
    title: text(preset?.title) || text(preset?.model) || 'AI 서버',
    provider,
    model: text(preset?.model) || (defaults.autoModel ? 'auto' : ''),
    baseUrl: legacyPresetAddress(preset),
    chatPath: text(chatPath) || defaults.chatPath,
    modelsPath: text(modelsPath) || defaults.modelsPath,
    temperature: Number(preset?.temperature ?? 0.2),
    maxTokens: Number(preset?.maxTokens ?? 4096),
    apiKey: '',
    clearApiKey: false,
    apiKeyConfigured: Boolean(preset?.credentialConfigured),
    keyProvider: provider,
  }
}

function endpointSignature(server) {
  return [normalizeProvider(server.provider), text(server.baseUrl).trim().toLowerCase().replace(/\/+$/, ''), text(server.model).trim().toLowerCase()].join('|')
}

/** Legacy presets (feature-compatible providers only) that the server list does not hold yet. */
export function pendingLegacyImports(storage, draft) {
  const keys = new Set((draft?.servers || []).map((server) => server.presetKey))
  const signatures = new Set((draft?.servers || []).map(endpointSignature))
  const pending = []
  for (const preset of readLegacyLocalPresets(storage)) {
    if (!['lmstudio', 'openai', 'ollama'].includes(text(preset.provider).toLowerCase())) continue
    const server = legacyPresetToServer(preset)
    if (keys.has(server.presetKey) || signatures.has(endpointSignature(server))) continue
    signatures.add(endpointSignature(server))
    pending.push(server)
  }
  return pending
}

/** Add as many pending servers as fit; returns the new list and how many were left out. */
export function mergeLegacyImports(servers, pending) {
  const room = Math.max(0, AI_SERVER_LIMIT - servers.length)
  return { servers: [...servers, ...pending.slice(0, room)], skipped: Math.max(0, pending.length - room) }
}

export function clearLegacyPresetStorage(storage) {
  try {
    storage?.removeItem(LEGACY_PRESETS_STORAGE_KEY)
    storage?.removeItem(LEGACY_CANDIDATES_STORAGE_KEY)
  } catch {
    // Storage can be unavailable (private mode); nothing else depends on it.
  }
}
