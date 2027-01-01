<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AdminAiServerEditor from './AdminAiServerEditor.vue'
import { probeAdminAiServer, saveAdminAiConfig } from '../lib/api'
import {
  AI_FEATURES,
  AI_SERVER_LIMIT,
  appendAllowedHost,
  buildAiConfigPayload,
  buildProbePayload,
  cloneAiConfigDraft,
  clearLegacyPresetStorage,
  createAiConfigDraft,
  createServerDraft,
  diffAiConfig,
  featureConfigFor,
  featureNotice,
  featureStatus,
  formatProbeResult,
  hostOf,
  keepOptionFor,
  mapServerFieldErrors,
  mergeLegacyImports,
  pendingLegacyImports,
  providerLabel,
  sharedSummary,
  validateAiConfig,
  AI_CONFIG_COPY,
} from '../lib/adminAiConfig'

const props = defineProps({
  snapshot: { type: Object, default: null },
  loading: { type: Boolean, default: false },
})
const emit = defineEmits(['saved', 'dirty-change', 'close-confirmed', 'access-denied', 'reload'])

const NONE_VALUE = '__none'
const KEEP_VALUE = '__keep'

const root = ref(null)
const base = ref(null)
const draft = ref(null)
const editingKey = ref('')
const editStartCopy = ref(null)
const editIsNew = ref(false)
const deleteConfirmKey = ref('')
const touched = ref(new Set())
const serverErrors = ref({})
const showErrors = ref(false)
const probes = ref({})
const saving = ref(false)
const saveError = ref('')
const barMode = ref('idle')
const savedAt = ref(null)
const justSaved = ref(false)
const sharedOpen = ref(false)
const legacyPending = ref([])
const legacyImported = ref(false)
const legacyNotice = ref('')
const isMobile = ref(false)
let mediaQuery = null
let probeSequence = 0

function syncMobile() {
  isMobile.value = Boolean(mediaQuery?.matches)
}

onMounted(() => {
  mediaQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 47.99rem)') : null
  syncMobile()
  mediaQuery?.addEventListener?.('change', syncMobile)
})
onBeforeUnmount(() => {
  mediaQuery?.removeEventListener?.('change', syncMobile)
})

function readLegacy() {
  if (!draft.value) {
    legacyPending.value = []
    return
  }
  try {
    legacyPending.value = pendingLegacyImports(window.localStorage, draft.value)
  } catch {
    legacyPending.value = []
  }
}

function rebuild(snapshot) {
  if (!snapshot?.ai) return
  base.value = createAiConfigDraft(snapshot)
  draft.value = cloneAiConfigDraft(base.value)
  editingKey.value = ''
  editStartCopy.value = null
  editIsNew.value = false
  deleteConfirmKey.value = ''
  touched.value = new Set()
  serverErrors.value = {}
  showErrors.value = false
  barMode.value = 'idle'
  legacyNotice.value = ''
  if (!legacyImported.value) readLegacy()
  else legacyPending.value = []
}

const diff = computed(() => (base.value && draft.value ? diffAiConfig(base.value, draft.value) : { count: 0, changedServers: new Set(), changedFeatures: new Set(), sharedChanged: false }))
const dirty = computed(() => diff.value.count > 0)

watch(() => props.snapshot, (snapshot) => {
  if (!snapshot) return
  if (!draft.value || !dirty.value) rebuild(snapshot)
}, { immediate: true })

watch(dirty, (value) => {
  emit('dirty-change', value)
  if (!value && barMode.value !== 'idle') barMode.value = 'idle'
  if (value) justSaved.value = false
})

// Server-side field errors belong to the draft that produced them.
watch(draft, () => {
  if (Object.keys(serverErrors.value).length) serverErrors.value = {}
  if (barMode.value === 'discard') barMode.value = 'idle'
}, { deep: true })

const validation = computed(() => (draft.value ? validateAiConfig(draft.value) : { ok: true, errors: {}, firstErrorKey: '' }))

const fieldErrors = computed(() => {
  const out = {}
  const servers = draft.value?.servers || []
  for (const [key, message] of Object.entries(validation.value.errors)) {
    const match = /^servers\.(\d+)\./.exec(key)
    const server = match ? servers[Number(match[1])] : null
    const live = message === AI_CONFIG_COPY.allowlistMissing
    if (showErrors.value || live || (server && touched.value.has(server.presetKey))) out[key] = message
  }
  return { ...out, ...serverErrors.value }
})

function errorsForServer(index) {
  const prefix = `servers.${index}.`
  const out = {}
  for (const [key, message] of Object.entries(fieldErrors.value)) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = message
  }
  return out
}

function serverHasErrors(index) {
  return Object.keys(errorsForServer(index)).length > 0
}

const servers = computed(() => draft.value?.servers || [])
const serverCount = computed(() => servers.value.length)
const atLimit = computed(() => serverCount.value >= AI_SERVER_LIMIT)
const sharedText = computed(() => (draft.value ? sharedSummary(draft.value.shared) : ''))
const editingIndex = computed(() => servers.value.findIndex((server) => server.presetKey === editingKey.value))

function serverTitle(server) {
  return server.title?.trim() || '새 서버'
}

function serverDisplayName(server) {
  return server.title?.trim() || '이름 없는 서버'
}

function serverAddress(server) {
  const raw = server.baseUrl?.trim()
  if (!raw) return '주소 없음'
  if (!isMobile.value) return raw
  try { return new URL(raw).host } catch { return raw }
}

function usedByFeatures(key) {
  return AI_FEATURES
    .filter((feature) => draft.value?.features[feature.key].source === 'SERVER' && draft.value.features[feature.key].serverKey === key)
    .map((feature) => feature.label)
}

function serverByKey(key) {
  return servers.value.find((server) => server.presetKey === key) || null
}

function keyStatus(server) {
  const stored = server.apiKeyConfigured && server.keyProvider === server.provider && !server.clearApiKey
  if (server.apiKey?.trim()) return '키 입력됨 (저장 전)'
  return stored ? '키 설정됨' : '키 없음'
}

// ---- feature rows ----

function featureSelectValue(featureKey) {
  const feature = draft.value.features[featureKey]
  if (feature.source === 'SERVER') return feature.serverKey
  return feature.source === 'KEEP' ? KEEP_VALUE : NONE_VALUE
}

function keepOption(featureKey) {
  const current = draft.value?.features[featureKey]
  const option = keepOptionFor(featureKey, props.snapshot)
  if (option) return option
  return current?.source === 'KEEP' ? { label: '기존 설정 유지' } : null
}

function setFeatureServer(featureKey, value) {
  const feature = draft.value.features[featureKey]
  if (value === NONE_VALUE) {
    Object.assign(feature, { source: 'NONE', serverKey: null, model: '', enabled: false })
  } else if (value === KEEP_VALUE) {
    Object.assign(feature, { source: 'KEEP', serverKey: null, model: '', enabled: true })
  } else {
    const was = feature.source
    const changedServer = feature.serverKey !== value
    feature.source = 'SERVER'
    feature.serverKey = value
    if (changedServer) feature.model = ''
    // The diary connections send private text, so only the admin's own click turns them on.
    if (was !== 'SERVER') feature.enabled = !AI_FEATURES.find((item) => item.key === featureKey)?.startsOff
  }
}

function featureRowStatus(featureKey) {
  return featureStatus(featureKey, base.value.features[featureKey], draft.value.features[featureKey], props.snapshot)
}

function featureModelPlaceholder(featureKey) {
  const feature = draft.value.features[featureKey]
  if (feature.source === 'SERVER') {
    const server = serverByKey(feature.serverKey)
    return `서버 기본 (${server?.model?.trim() || '-'})`
  }
  if (feature.source === 'KEEP') return `서버 기본 (${featureConfigFor(props.snapshot, featureKey)?.model || '-'})`
  return '—'
}

function featureModelSuggestions(featureKey) {
  const feature = draft.value.features[featureKey]
  const own = probes.value[`feature:${featureKey}`]?.models
  const fromServer = feature.serverKey ? probes.value[`server:${feature.serverKey}`]?.models : null
  return (own?.length ? own : fromServer || []).slice(0, 50)
}

function featureError(featureKey, field) {
  return fieldErrors.value[`features.${featureKey}.${field}`] || ''
}

function featureProbe(featureKey) {
  return probes.value[`feature:${featureKey}`] || null
}

function canTestFeature(featureKey) {
  const feature = draft.value.features[featureKey]
  return feature.source === 'SERVER' && Boolean(serverByKey(feature.serverKey))
}

// ---- probing ----

async function runProbe(id, server, expectedModel, listModels) {
  const token = ++probeSequence
  probes.value = { ...probes.value, [id]: { state: 'loading', token, ui: null, models: probes.value[id]?.models || [] } }
  let entry
  try {
    const result = await probeAdminAiServer(buildProbePayload(draft.value, server))
    entry = { state: 'done', token, ui: formatProbeResult(result, expectedModel, { listModels }), models: Array.isArray(result?.models) ? result.models : [] }
  } catch (error) {
    if (error?.status === 403) emit('access-denied', error)
    entry = { state: 'done', token, ui: { tone: 'error', text: `✗ 연결 실패: ${error?.message || '요청을 처리하지 못했습니다.'}` }, models: [] }
  }
  if (probes.value[id]?.token === token) probes.value = { ...probes.value, [id]: entry }
}

function testServer(server) {
  runProbe(`server:${server.presetKey}`, server, server.model, true)
}

function testFeature(featureKey) {
  const feature = draft.value.features[featureKey]
  const server = serverByKey(feature.serverKey)
  if (!server) return
  runProbe(`feature:${featureKey}`, server, feature.model?.trim() || server.model, false)
}

function probeFor(server) {
  return probes.value[`server:${server.presetKey}`] || null
}

function editorProbe(server) {
  const entry = probeFor(server)
  return entry ? { ...(entry.ui || {}), models: entry.models || [] } : null
}

// ---- server list ----

function focusField(selector) {
  nextTick(() => {
    const element = root.value?.querySelector(selector)
    if (!element) return
    let details = element.closest('details')
    while (details) {
      details.open = true
      details = details.parentElement?.closest('details')
    }
    element.focus?.()
  })
}

function addServer() {
  if (atLimit.value) return
  const server = createServerDraft('lmstudio')
  if (editingKey.value) touched.value = new Set([...touched.value, editingKey.value])
  draft.value.servers.push(server)
  editingKey.value = server.presetKey
  editStartCopy.value = null
  editIsNew.value = true
  focusField(`[data-server-key="${server.presetKey}"] [data-field="title"]`)
}

function editServer(server) {
  if (editingKey.value && editingKey.value !== server.presetKey) touched.value = new Set([...touched.value, editingKey.value])
  editingKey.value = server.presetKey
  editStartCopy.value = cloneAiConfigDraft(server)
  editIsNew.value = false
  deleteConfirmKey.value = ''
  focusField(`[data-server-key="${server.presetKey}"] [data-field="title"]`)
}

function cancelEdit() {
  const key = editingKey.value
  if (!key) return
  const index = servers.value.findIndex((server) => server.presetKey === key)
  if (editIsNew.value) {
    if (index >= 0) draft.value.servers.splice(index, 1)
  } else if (editStartCopy.value && index >= 0) {
    draft.value.servers.splice(index, 1, editStartCopy.value)
  }
  const next = new Set(touched.value)
  next.delete(key)
  touched.value = next
  editingKey.value = ''
  editStartCopy.value = null
  editIsNew.value = false
}

function finishEdit(force) {
  const key = editingKey.value
  const index = editingIndex.value
  if (!key || index < 0) return
  touched.value = new Set([...touched.value, key])
  const own = Object.keys(validateAiConfig(draft.value).errors).filter((errorKey) => errorKey.startsWith(`servers.${index}.`))
  if (own.length && !force) {
    revealAndFocus(own[0])
    return
  }
  editingKey.value = ''
  editStartCopy.value = null
  editIsNew.value = false
}

function updateServer(index, value) {
  draft.value.servers.splice(index, 1, value)
}

function allowHost(index) {
  const host = hostOf(draft.value.servers[index]?.baseUrl)
  if (!host) return
  draft.value.shared.allowedProviderHosts = appendAllowedHost(draft.value.shared.allowedProviderHosts, host)
}

function requestDelete(server) {
  deleteConfirmKey.value = server.presetKey
}

function confirmDelete(server) {
  const index = servers.value.findIndex((item) => item.presetKey === server.presetKey)
  if (index < 0) return
  draft.value.servers.splice(index, 1)
  for (const feature of AI_FEATURES) {
    const value = draft.value.features[feature.key]
    if (value.source === 'SERVER' && value.serverKey === server.presetKey) {
      Object.assign(value, { source: 'NONE', serverKey: null, model: '', enabled: false })
    }
  }
  if (editingKey.value === server.presetKey) {
    editingKey.value = ''
    editStartCopy.value = null
    editIsNew.value = false
  }
  deleteConfirmKey.value = ''
}

function deleteWarning(server) {
  const used = usedByFeatures(server.presetKey)
  const effect = used.length ? `‘${used.join(', ')}’ 연결이 ‘연결 안 함’으로 바뀝니다. ` : ''
  return `${effect}저장하면 저장된 API 키도 지워집니다.`
}

// ---- legacy browser presets ----

function importLegacy() {
  const result = mergeLegacyImports(draft.value.servers, legacyPending.value)
  draft.value.servers = result.servers
  legacyImported.value = true
  legacyNotice.value = result.skipped ? `${result.skipped}개는 자리가 없어 가져오지 못했습니다.` : ''
  legacyPending.value = []
}

function ignoreLegacy() {
  try { clearLegacyPresetStorage(window.localStorage) } catch { /* storage unavailable */ }
  legacyPending.value = []
  legacyNotice.value = ''
}

// ---- saving ----

async function revealAndFocus(key) {
  if (key.startsWith('servers.')) {
    const [, index, field] = key.split('.')
    const server = draft.value.servers[Number(index)]
    if (!server) return
    if (editingKey.value !== server.presetKey) {
      editingKey.value = server.presetKey
      editStartCopy.value = cloneAiConfigDraft(server)
      editIsNew.value = false
    }
    focusField(`[data-server-key="${server.presetKey}"] [data-field="${field}"]`)
    return
  }
  if (key.startsWith('shared.')) sharedOpen.value = true
  focusField(`[data-field="${key}"]`)
}

function clockText(date) {
  return date.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
}

async function save() {
  if (!dirty.value || saving.value || !draft.value) return
  barMode.value = 'idle'
  saveError.value = ''
  const result = validateAiConfig(draft.value)
  if (!result.ok) {
    showErrors.value = true
    saveError.value = `입력 오류 ${Object.keys(result.errors).length}개를 고쳐 주세요.`
    revealAndFocus(result.firstErrorKey)
    return
  }
  saving.value = true
  try {
    const snapshot = await saveAdminAiConfig(buildAiConfigPayload(draft.value))
    if (legacyImported.value) clearLegacyPresetStorage(window.localStorage)
    legacyImported.value = false
    rebuild(snapshot)
    savedAt.value = new Date()
    justSaved.value = true
    emit('saved', snapshot)
  } catch (error) {
    if (error?.status === 403) emit('access-denied', error)
    const details = error?.details?.details
    if (details && typeof details === 'object') {
      serverErrors.value = mapServerFieldErrors(details)
      const first = Object.keys(serverErrors.value)[0]
      if (first) revealAndFocus(first)
    }
    saveError.value = `저장하지 못했습니다: ${error?.message || '요청을 처리하지 못했습니다.'}`
  } finally {
    saving.value = false
  }
}

function askDiscard() {
  barMode.value = 'discard'
}

function keepEditing() {
  barMode.value = 'idle'
}

function discard() {
  rebuild(props.snapshot)
  saveError.value = ''
  justSaved.value = false
}

function requestClose() {
  if (!dirty.value) return true
  barMode.value = 'closeWarn'
  saveError.value = ''
  nextTick(() => root.value?.querySelector('.admin-ai-config__bar [role="alert"]')?.scrollIntoView?.({ block: 'nearest' }))
  return false
}

function discardAndClose() {
  rebuild(props.snapshot)
  saveError.value = ''
  emit('close-confirmed')
}

defineExpose({ requestClose, discardAndClose })

const statusText = computed(() => {
  if (saving.value) return '저장 중…'
  if (barMode.value === 'closeWarn' || barMode.value === 'discard' || saveError.value) return ''
  if (dirty.value) return `● 저장하지 않은 변경 ${diff.value.count}개`
  if (justSaved.value && savedAt.value) return `✓ 적용됨 · ${clockText(savedAt.value)}`
  return `모든 설정이 적용되어 있습니다.${savedAt.value ? ` · ${clockText(savedAt.value)} 적용됨` : ''}`
})

const alertText = computed(() => {
  if (saving.value) return ''
  if (barMode.value === 'closeWarn') return '저장하지 않은 변경이 있습니다.'
  if (barMode.value === 'discard') return '저장하지 않은 변경을 모두 버릴까요?'
  return saveError.value
})

const mobileEditing = computed(() => isMobile.value && editingIndex.value >= 0)
</script>

<template>
  <div id="admin-ai-config" ref="root" class="admin-ai-config">
    <p v-if="!draft && loading" class="admin-ai-config__loading" role="status">AI 연결 정보를 불러오는 중입니다. 서버 상태를 점검하느라 시간이 걸릴 수 있습니다.</p>
    <div v-else-if="!draft" class="admin-ai-config__loading">
      <p>AI 연결 정보를 불러오지 못했습니다.</p>
      <button type="button" class="button button--secondary" @click="emit('reload')">다시 불러오기</button>
    </div>

    <template v-else>
      <div v-if="!mobileEditing && legacyPending.length" class="admin-ai-config__banner" role="status">
        <p>이 브라우저에만 저장된 서버 {{ legacyPending.length }}개가 있습니다.</p>
        <div class="admin-ai-config__banner-actions">
          <button type="button" class="button button--secondary" @click="importLegacy">목록으로 가져오기</button>
          <button type="button" class="button button--ghost" @click="ignoreLegacy">무시</button>
        </div>
      </div>
      <p v-if="!mobileEditing && legacyNotice" class="admin-ai-config__note" role="status">{{ legacyNotice }}</p>

      <!-- Mobile: the editor takes the place of the whole list. -->
      <section v-if="mobileEditing" class="admin-ai-config__section" aria-label="서버 편집">
        <div :data-server-key="servers[editingIndex].presetKey">
          <AdminAiServerEditor
            :model-value="servers[editingIndex]"
            :errors="errorsForServer(editingIndex)"
            :probe="editorProbe(servers[editingIndex])"
            :probing="probeFor(servers[editingIndex])?.state === 'loading'"
            mobile
            @update:model-value="updateServer(editingIndex, $event)"
            @done="finishEdit($event)"
            @cancel="cancelEdit"
            @test="testServer(servers[editingIndex])"
            @allow-host="allowHost(editingIndex)"
          />
        </div>
      </section>

      <template v-else>
        <section class="admin-ai-config__section" aria-labelledby="admin-ai-features-title">
          <h3 id="admin-ai-features-title">기능별 연결</h3>

          <table v-if="!isMobile" class="admin-ai-config__table">
            <caption class="sr-only">기능별 AI 서버 연결</caption>
            <thead>
              <tr>
                <th scope="col">기능</th>
                <th scope="col">AI 서버</th>
                <th scope="col">모델</th>
                <th scope="col">사용</th>
                <th scope="col">상태</th>
                <th scope="col"><span class="sr-only">연결 테스트</span></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="feature in AI_FEATURES" :key="feature.key">
                <tr :data-feature="feature.key">
                  <th scope="row" class="admin-ai-config__feature-name">{{ feature.label }}</th>
                  <td>
                    <select
                      :value="featureSelectValue(feature.key)"
                      :aria-label="`${feature.label} AI 서버`"
                      :data-field="`features.${feature.key}.serverKey`"
                      :aria-invalid="featureError(feature.key, 'serverKey') ? 'true' : undefined"
                      @change="setFeatureServer(feature.key, $event.target.value)"
                    >
                      <option :value="NONE_VALUE">연결 안 함</option>
                      <option v-if="keepOption(feature.key)" :value="KEEP_VALUE">{{ keepOption(feature.key).label }}</option>
                      <option v-for="server in servers" :key="server.presetKey" :value="server.presetKey">{{ serverDisplayName(server) }}</option>
                    </select>
                  </td>
                  <td>
                    <input
                      v-model="draft.features[feature.key].model"
                      type="text"
                      maxlength="200"
                      autocomplete="off"
                      :aria-label="`${feature.label} 모델`"
                      :data-field="`features.${feature.key}.model`"
                      :list="`admin-ai-models-${feature.key}`"
                      :placeholder="featureModelPlaceholder(feature.key)"
                      :disabled="draft.features[feature.key].source === 'NONE'"
                    />
                    <datalist :id="`admin-ai-models-${feature.key}`">
                      <option v-for="name in featureModelSuggestions(feature.key)" :key="name" :value="name" />
                    </datalist>
                  </td>
                  <td>
                    <label class="admin-ai-switch">
                      <input
                        v-model="draft.features[feature.key].enabled"
                        type="checkbox"
                        role="switch"
                        :aria-label="`${feature.label} 사용`"
                        :disabled="draft.features[feature.key].source === 'NONE'"
                      />
                    </label>
                  </td>
                  <td>
                    <span class="admin-ai-config__status" :data-kind="featureRowStatus(feature.key).kind" :title="featureRowStatus(feature.key).title || undefined">{{ featureRowStatus(feature.key).label }}</span>
                  </td>
                  <td>
                    <button
                      type="button"
                      class="button button--secondary"
                      :aria-label="`${feature.label} 연결 테스트`"
                      :disabled="!canTestFeature(feature.key) || featureProbe(feature.key)?.state === 'loading'"
                      @click="testFeature(feature.key)"
                    >테스트</button>
                  </td>
                </tr>
                <tr v-if="feature.hint || featureProbe(feature.key) || featureError(feature.key, 'serverKey') || featureError(feature.key, 'model')" class="admin-ai-config__row-extra">
                  <td></td>
                  <td colspan="5">
                    <p v-if="featureError(feature.key, 'serverKey')" class="admin-ai-error">{{ featureError(feature.key, 'serverKey') }}</p>
                    <p v-if="featureError(feature.key, 'model')" class="admin-ai-error">{{ featureError(feature.key, 'model') }}</p>
                    <p v-if="featureProbe(feature.key)" class="admin-ai-probe" :data-tone="featureProbe(feature.key).ui?.tone" role="status">{{ featureProbe(feature.key).state === 'loading' ? '테스트 중…' : featureProbe(feature.key).ui?.text }}</p>
                    <p v-if="featureNotice(feature.key, draft)" class="admin-ai-probe" data-tone="warn">{{ featureNotice(feature.key, draft) }}</p>
                    <p v-if="feature.hint" class="admin-ai-config__hint">{{ feature.hint }}</p>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>

          <ul v-else class="admin-ai-config__cards" aria-label="기능별 AI 서버 연결">
            <li v-for="feature in AI_FEATURES" :key="feature.key" class="admin-ai-config__card" :data-feature="feature.key">
              <div class="admin-ai-config__card-head">
                <strong>{{ feature.label }}</strong>
                <span class="admin-ai-config__status" :data-kind="featureRowStatus(feature.key).kind" :title="featureRowStatus(feature.key).title || undefined">{{ featureRowStatus(feature.key).label }}</span>
              </div>
              <label class="field">
                <span class="field__label">AI 서버</span>
                <select
                  :value="featureSelectValue(feature.key)"
                  :aria-label="`${feature.label} AI 서버`"
                  :data-field="`features.${feature.key}.serverKey`"
                  @change="setFeatureServer(feature.key, $event.target.value)"
                >
                  <option :value="NONE_VALUE">연결 안 함</option>
                  <option v-if="keepOption(feature.key)" :value="KEEP_VALUE">{{ keepOption(feature.key).label }}</option>
                  <option v-for="server in servers" :key="server.presetKey" :value="server.presetKey">{{ serverDisplayName(server) }}</option>
                </select>
              </label>
              <label class="field">
                <span class="field__label">모델</span>
                <input
                  v-model="draft.features[feature.key].model"
                  type="text"
                  maxlength="200"
                  autocomplete="off"
                  :aria-label="`${feature.label} 모델`"
                  :data-field="`features.${feature.key}.model`"
                  :list="`admin-ai-models-${feature.key}`"
                  :placeholder="featureModelPlaceholder(feature.key)"
                  :disabled="draft.features[feature.key].source === 'NONE'"
                />
                <datalist :id="`admin-ai-models-${feature.key}`">
                  <option v-for="name in featureModelSuggestions(feature.key)" :key="name" :value="name" />
                </datalist>
              </label>
              <div class="admin-ai-config__card-foot">
                <label class="admin-ai-switch admin-ai-switch--labelled">
                  <span>사용</span>
                  <input
                    v-model="draft.features[feature.key].enabled"
                    type="checkbox"
                    role="switch"
                    :aria-label="`${feature.label} 사용`"
                    :disabled="draft.features[feature.key].source === 'NONE'"
                  />
                </label>
                <button
                  type="button"
                  class="button button--secondary"
                  :aria-label="`${feature.label} 연결 테스트`"
                  :disabled="!canTestFeature(feature.key) || featureProbe(feature.key)?.state === 'loading'"
                  @click="testFeature(feature.key)"
                >테스트</button>
              </div>
              <p v-if="featureError(feature.key, 'serverKey')" class="admin-ai-error">{{ featureError(feature.key, 'serverKey') }}</p>
              <p v-if="featureError(feature.key, 'model')" class="admin-ai-error">{{ featureError(feature.key, 'model') }}</p>
              <p v-if="featureProbe(feature.key)" class="admin-ai-probe" :data-tone="featureProbe(feature.key).ui?.tone" role="status">{{ featureProbe(feature.key).state === 'loading' ? '테스트 중…' : featureProbe(feature.key).ui?.text }}</p>
              <p v-if="featureNotice(feature.key, draft)" class="admin-ai-probe" data-tone="warn">{{ featureNotice(feature.key, draft) }}</p>
              <p v-if="feature.hint" class="admin-ai-config__hint">{{ feature.hint }}</p>
            </li>
          </ul>
        </section>

        <section class="admin-ai-config__section" aria-labelledby="admin-ai-servers-title">
          <div class="admin-ai-config__section-head">
            <h3 id="admin-ai-servers-title">AI 서버 ({{ serverCount }} / {{ AI_SERVER_LIMIT }})</h3>
            <button type="button" class="button button--secondary" :disabled="atLimit" @click="addServer">+ 서버 추가</button>
          </div>
          <p v-if="atLimit" class="admin-ai-config__hint">AI 서버는 {{ AI_SERVER_LIMIT }}개까지 등록할 수 있습니다.</p>
          <p v-if="!servers.length" class="admin-ai-config__empty">등록된 AI 서버가 없습니다. ‘+ 서버 추가’로 서버를 등록한 뒤 위에서 기능에 연결하세요.</p>

          <ul class="admin-ai-config__servers">
            <li v-for="(server, index) in servers" :key="server.presetKey" class="admin-ai-config__server" :data-server-key="server.presetKey" :data-editing="editingKey === server.presetKey ? 'true' : undefined">
              <div class="admin-ai-config__server-head">
                <strong>{{ serverDisplayName(server) }}</strong>
                <span class="admin-ai-config__server-meta">{{ providerLabel(server.provider) }} · {{ serverAddress(server) }} · {{ server.model || '모델 없음' }} · {{ keyStatus(server) }}</span>
              </div>
              <p class="admin-ai-config__used">{{ usedByFeatures(server.presetKey).length ? `사용 중: ${usedByFeatures(server.presetKey).join(', ')}` : '사용하는 기능 없음' }}</p>
              <p v-if="serverHasErrors(index) && editingKey !== server.presetKey" class="admin-ai-error">입력 오류가 있습니다. ‘편집’에서 확인해 주세요.</p>

              <div v-if="deleteConfirmKey === server.presetKey" class="admin-ai-config__confirm" role="alert">
                <p><strong>이 서버를 삭제할까요?</strong> {{ deleteWarning(server) }}</p>
                <div class="admin-ai-config__confirm-actions">
                  <button type="button" class="button button--danger" @click="confirmDelete(server)">삭제</button>
                  <button type="button" class="button button--ghost" @click="deleteConfirmKey = ''">취소</button>
                </div>
              </div>
              <div v-else class="admin-ai-config__server-actions">
                <button type="button" class="button button--secondary" :aria-label="`${serverDisplayName(server)} 연결 테스트`" :disabled="probeFor(server)?.state === 'loading'" @click="testServer(server)">연결 테스트</button>
                <button v-if="editingKey !== server.presetKey" type="button" class="button button--secondary" :aria-label="`${serverDisplayName(server)} 편집`" @click="editServer(server)">편집</button>
                <button type="button" class="button button--ghost" :aria-label="`${serverDisplayName(server)} 삭제`" @click="requestDelete(server)">삭제</button>
              </div>

              <p v-if="probeFor(server)" class="admin-ai-probe" :data-tone="probeFor(server).ui?.tone" role="status">{{ probeFor(server).state === 'loading' ? '테스트 중…' : probeFor(server).ui?.text }}</p>

              <AdminAiServerEditor
                v-if="editingKey === server.presetKey"
                :model-value="server"
                :errors="errorsForServer(index)"
                :probe="editorProbe(server)"
                :probing="probeFor(server)?.state === 'loading'"
                @update:model-value="updateServer(index, $event)"
                @done="finishEdit($event)"
                @cancel="cancelEdit"
                @test="testServer(server)"
                @allow-host="allowHost(index)"
              />
            </li>
          </ul>
        </section>

        <details class="admin-ai-config__shared" :open="sharedOpen" @toggle="sharedOpen = $event.target.open">
          <summary><strong>공통 설정</strong> <span>({{ sharedText }})</span></summary>
          <div class="admin-ai-config__shared-grid">
            <label class="admin-ai-switch admin-ai-switch--labelled">
              <span>AI 기능 전체 사용</span>
              <input v-model="draft.shared.enabled" type="checkbox" role="switch" />
            </label>
            <label class="admin-ai-switch admin-ai-switch--labelled">
              <span>허용 호스트만 연결</span>
              <input v-model="draft.shared.enforceProviderUrlAllowlist" type="checkbox" role="switch" />
            </label>
            <div class="admin-ai-config__shared-wide">
              <label class="field">
                <span class="field__label">허용 호스트</span>
                <textarea
                  v-model="draft.shared.allowedProviderHosts"
                  rows="2"
                  maxlength="4000"
                  data-field="shared.allowedProviderHosts"
                  :aria-invalid="fieldErrors['shared.allowedProviderHosts'] ? 'true' : undefined"
                  placeholder="localhost, 127.0.0.1, api.example.test"
                ></textarea>
              </label>
              <p class="admin-ai-config__hint">쉼표나 줄바꿈으로 구분합니다. 서버 주소의 호스트가 이 목록에 있어야 연결됩니다.</p>
              <p v-if="fieldErrors['shared.allowedProviderHosts']" class="admin-ai-error">{{ fieldErrors['shared.allowedProviderHosts'] }}</p>
            </div>
            <div>
              <label class="field">
                <span class="field__label">연결 제한 시간(초)</span>
                <input v-model="draft.shared.connectTimeoutSeconds" type="number" min="1" max="600" step="1" inputmode="numeric" data-field="shared.connectTimeoutSeconds" :aria-invalid="fieldErrors['shared.connectTimeoutSeconds'] ? 'true' : undefined" />
              </label>
              <p v-if="fieldErrors['shared.connectTimeoutSeconds']" class="admin-ai-error">{{ fieldErrors['shared.connectTimeoutSeconds'] }}</p>
            </div>
            <div>
              <label class="field">
                <span class="field__label">응답 제한 시간(초)</span>
                <input v-model="draft.shared.readTimeoutSeconds" type="number" min="1" max="600" step="1" inputmode="numeric" data-field="shared.readTimeoutSeconds" :aria-invalid="fieldErrors['shared.readTimeoutSeconds'] ? 'true' : undefined" />
              </label>
              <p v-if="fieldErrors['shared.readTimeoutSeconds']" class="admin-ai-error">{{ fieldErrors['shared.readTimeoutSeconds'] }}</p>
            </div>
          </div>
        </details>
      </template>

      <div class="admin-ai-config__bar">
        <div class="admin-ai-config__bar-text">
          <div role="status" aria-live="polite" class="admin-ai-config__bar-status" :data-dirty="dirty ? 'true' : undefined">{{ statusText }}</div>
          <p v-if="alertText" class="admin-ai-config__bar-alert" role="alert">{{ alertText }}</p>
        </div>
        <div class="admin-ai-config__bar-actions">
          <template v-if="barMode === 'closeWarn'">
            <button type="button" class="button button--secondary" @click="discardAndClose">저장하지 않고 닫기</button>
            <button type="button" class="button button--primary" @click="keepEditing">계속 편집</button>
          </template>
          <template v-else-if="barMode === 'discard'">
            <button type="button" class="button button--secondary" @click="discard">버리기</button>
            <button type="button" class="button button--primary" @click="keepEditing">계속 편집</button>
          </template>
          <template v-else>
            <button type="button" class="button button--ghost" :disabled="!dirty || saving" @click="askDiscard">변경 취소</button>
            <button type="button" class="button button--primary" :disabled="!dirty || saving" @click="save">저장</button>
          </template>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.admin-ai-config { --admin-ai-warn: #b45309; --admin-ai-on: #ffffff; display: grid; gap: 1.25rem; min-width: 0; align-content: start; }
:global(:root[data-theme='toss'] .admin-ai-config) { --admin-ai-warn: #fbbf24; --admin-ai-on: #06210f; }
.admin-ai-config h3 { margin: 0; font-size: 1.05rem; }
.admin-ai-config__section { display: grid; gap: 0.75rem; min-width: 0; }
.admin-ai-config__section-head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; }
.admin-ai-config__loading { padding: 1.5rem; text-align: center; }
.admin-ai-config__banner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.75rem 1rem; border-radius: 0.75rem; border: 1px solid var(--modal-border, var(--line)); background: var(--modal-surface-soft, var(--surface-soft)); }
.admin-ai-config__banner p, .admin-ai-config__note { margin: 0; }
.admin-ai-config__banner-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.admin-ai-config__hint { margin: 0; font-size: 0.85rem; color: var(--modal-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--modal-text-soft, var(--text-soft)); }
.admin-ai-config__empty { margin: 0; padding: 1rem; border: 1px dashed var(--modal-border-strong, var(--line)); border-radius: 0.75rem; color: var(--modal-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--modal-text-soft, var(--text-soft)); }

.admin-ai-config__table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; border: 1px solid var(--modal-border, var(--line)); border-radius: 0.75rem; overflow: hidden; }
.admin-ai-config__table th, .admin-ai-config__table td { padding: 0.6rem 0.75rem; text-align: left; vertical-align: middle; border-bottom: 1px solid var(--modal-border, var(--line)); min-width: 0; }
.admin-ai-config__table thead th { font-size: 0.82rem; font-weight: 700; background: var(--modal-surface-muted, var(--surface-soft)); color: var(--modal-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--modal-text-soft, var(--text-soft)); }
.admin-ai-config__table tbody tr:last-child td, .admin-ai-config__table tbody tr:last-child th { border-bottom: 0; }
.admin-ai-config__table col:nth-child(1) { width: 9rem; }
.admin-ai-config__table th:nth-child(1) { width: 8.5rem; }
.admin-ai-config__table th:nth-child(4) { width: 4.5rem; }
.admin-ai-config__table th:nth-child(5) { width: 9.5rem; }
.admin-ai-config__table th:nth-child(6) { width: 7rem; }
.admin-ai-config__table td .button { white-space: nowrap; padding-inline: 0.6rem; width: 100%; }
.admin-ai-config__feature-name { font-weight: 700; word-break: keep-all; }
.admin-ai-config__table select, .admin-ai-config__table input[type='text'], .admin-ai-config__card select, .admin-ai-config__card input[type='text'],
.admin-ai-config__shared textarea, .admin-ai-config__shared input[type='number'] { width: 100%; box-sizing: border-box; min-height: 2.75rem; min-width: 0; }
.admin-ai-config__row-extra td { padding-top: 0; padding-bottom: 0.6rem; }
.admin-ai-config__row-extra p { margin: 0.15rem 0 0; }
.admin-ai-config__table tbody tr:has(+ .admin-ai-config__row-extra) > td, .admin-ai-config__table tbody tr:has(+ .admin-ai-config__row-extra) > th { border-bottom: 0; }

.admin-ai-config__status { display: inline-flex; align-items: center; min-height: 1.75rem; padding: 0 0.6rem; border-radius: 999px; font-size: 0.82rem; font-weight: 700; white-space: nowrap; border: 1px solid var(--modal-border, var(--line)); background: var(--modal-surface-soft, var(--surface-soft)); }
html body .app-shell.app-shell.app-shell .admin-ai-config__status[data-kind='ok'] { color: var(--modal-accent, #047857) !important; -webkit-text-fill-color: var(--modal-accent, #047857) !important; border-color: currentColor; }
html body .app-shell.app-shell.app-shell .admin-ai-config__status[data-kind='warn'] { color: var(--admin-ai-warn) !important; -webkit-text-fill-color: var(--admin-ai-warn) !important; border-color: currentColor; }
.admin-ai-config__status[data-kind='pending'] { border-style: dashed; }

.admin-ai-switch { display: inline-flex; align-items: center; justify-content: center; min-height: 2.75rem; min-width: 2.75rem; gap: 0.6rem; cursor: pointer; }
.admin-ai-switch--labelled { justify-content: space-between; width: 100%; padding: 0 0.1rem; }
.admin-ai-switch input[role='switch'] { appearance: none; -webkit-appearance: none; position: relative; flex: 0 0 auto; width: 2.6rem !important; min-width: 2.6rem; height: 1.5rem !important; min-height: 1.5rem !important; margin: 0; padding: 0 !important; border-radius: 999px !important; border: 1px solid var(--modal-border-strong, #94a3b8) !important; background: var(--modal-surface-muted, #cbd5e1) !important; cursor: pointer; transition: background 120ms ease; box-shadow: none !important; }
.admin-ai-switch input[role='switch']::after { content: ''; position: absolute; top: 50%; left: 0.14rem; width: 1.1rem; height: 1.1rem; border-radius: 50%; background: var(--modal-text-soft, #4e5968); transform: translateY(-50%); transition: left 120ms ease, background 120ms ease; }
.admin-ai-switch input[role='switch']:checked { background: var(--modal-accent, #047857) !important; border-color: var(--modal-accent, #047857) !important; }
.admin-ai-switch input[role='switch']:checked::after { left: 1.26rem; background: #ffffff; }
.admin-ai-switch input[role='switch']:disabled { opacity: 0.45; cursor: not-allowed; }
.admin-ai-switch input[role='switch']:focus-visible { outline: 3px solid var(--modal-accent, #047857); outline-offset: 2px; }

.admin-ai-config__cards, .admin-ai-config__servers { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; min-width: 0; }
.admin-ai-config__card, .admin-ai-config__server { display: grid; gap: 0.6rem; min-width: 0; padding: 0.9rem 1rem; border-radius: 0.75rem; border: 1px solid var(--modal-border, var(--line)); background: var(--modal-surface-soft, var(--surface-soft)); }
.admin-ai-config__card .field { margin: 0; min-width: 0; }
.admin-ai-config__card-head, .admin-ai-config__card-foot { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; }
.admin-ai-config__card-foot .admin-ai-switch--labelled { width: auto; flex: 1 1 8rem; }
.admin-ai-config__server-head { display: grid; gap: 0.2rem; min-width: 0; }
.admin-ai-config__server-meta { font-size: 0.88rem; color: var(--modal-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--modal-text-soft, var(--text-soft)); overflow-wrap: anywhere; }
.admin-ai-config__used { margin: 0; font-size: 0.88rem; }
.admin-ai-config__server-actions, .admin-ai-config__confirm-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.admin-ai-config__server-actions .button, .admin-ai-config__confirm-actions .button, .admin-ai-config__banner-actions .button,
.admin-ai-config__section-head .button, .admin-ai-config__card .button { min-height: 2.75rem; }
.admin-ai-config__confirm { display: grid; gap: 0.5rem; padding: 0.75rem; border-radius: 0.6rem; border: 1px solid var(--modal-danger, #b42318); }
.admin-ai-config__confirm p { margin: 0; }
.admin-ai-config__server[data-editing='true'] { border-color: var(--modal-accent, #047857); }

.admin-ai-probe { margin: 0; font-size: 0.88rem; overflow-wrap: anywhere; }
html body .app-shell.app-shell.app-shell .admin-ai-probe[data-tone='ok'] { color: var(--modal-accent, #047857) !important; -webkit-text-fill-color: var(--modal-accent, #047857) !important; }
html body .app-shell.app-shell.app-shell .admin-ai-probe[data-tone='warn'] { color: var(--admin-ai-warn) !important; -webkit-text-fill-color: var(--admin-ai-warn) !important; }
html body .app-shell.app-shell.app-shell .admin-ai-probe[data-tone='error'] { color: var(--modal-danger, #b42318) !important; -webkit-text-fill-color: var(--modal-danger, #b42318) !important; }
.admin-ai-error { margin: 0.2rem 0 0; font-size: 0.85rem; font-weight: 600; }
html body .app-shell.app-shell.app-shell .admin-ai-config .admin-ai-error { color: var(--modal-danger, #b42318) !important; -webkit-text-fill-color: var(--modal-danger, #b42318) !important; }

.admin-ai-config__shared { border: 1px solid var(--modal-border, var(--line)); border-radius: 0.75rem; padding: 0 1rem; }
.admin-ai-config__shared > summary { cursor: pointer; display: flex; flex-wrap: wrap; gap: 0.4rem; align-items: center; min-height: 2.75rem; padding: 0.3rem 0; }
html body .app-shell #admin-ai-config .admin-ai-config__shared > summary { background: transparent !important; }
.admin-ai-config__shared[open] > summary { border-bottom: 1px solid var(--modal-border, var(--line)); margin-bottom: 0.75rem; }
.admin-ai-config__shared-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem 1.25rem; padding-bottom: 1rem; min-width: 0; }
.admin-ai-config__shared-grid > * { min-width: 0; }
.admin-ai-config__shared-wide { grid-column: 1 / -1; display: grid; gap: 0.35rem; }
.admin-ai-config__shared .field { margin: 0; }

.admin-ai-config__bar { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; margin-top: 0.25rem; padding: 0.75rem 1rem; border-radius: 0.75rem; border: 1px solid var(--modal-border, var(--line)); background: var(--modal-surface, var(--surface)); box-shadow: 0 -8px 18px rgba(15, 23, 42, 0.12); }
.admin-ai-config__bar-text { display: grid; gap: 0.25rem; min-width: 0; flex: 1 1 14rem; }
.admin-ai-config__bar-status { font-weight: 600; min-height: 1.2em; }
html body .app-shell.app-shell.app-shell .admin-ai-config__bar-status[data-dirty='true'] { color: var(--modal-accent, #047857) !important; -webkit-text-fill-color: var(--modal-accent, #047857) !important; }
.admin-ai-config__bar-alert { margin: 0; font-weight: 700; overflow-wrap: anywhere; }
html body .app-shell.app-shell.app-shell .admin-ai-config__bar-alert { color: var(--modal-danger, #b42318) !important; -webkit-text-fill-color: var(--modal-danger, #b42318) !important; }
.admin-ai-config__bar-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: flex-end; }
.admin-ai-config__bar-actions .button { min-height: 2.75rem; }
/* An id outranks the theme's long :not() chains, which otherwise flatten every button to one colour. */
html body .app-shell #admin-ai-config .admin-ai-config__bar-actions .button--primary:not(:disabled) { background: var(--modal-accent, #047857) !important; border-color: var(--modal-accent, #047857) !important; color: var(--admin-ai-on) !important; -webkit-text-fill-color: var(--admin-ai-on) !important; }
html body .app-shell #admin-ai-config .admin-ai-config__bar-actions .button:disabled { opacity: 0.5; cursor: not-allowed; }

@media (max-width: 47.99rem) {
  .admin-ai-config__shared-grid { grid-template-columns: minmax(0, 1fr); }
  .admin-ai-config__bar { padding: 0.6rem 0.75rem; }
  .admin-ai-config__bar-actions { flex: 1 1 auto; }
  .admin-ai-config__bar-actions .button { flex: 1 1 auto; }
}
</style>
