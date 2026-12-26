<script setup>
import { computed, defineAsyncComponent, markRaw, onMounted, reactive, ref, watch } from 'vue'
import { fetchTravelPortfolio } from '../lib/api'
import { formatImportNotice, formatRecordPhotoNotice } from '../lib/travelImport'
const TravelHubWorkspace = defineAsyncComponent(() => import('./TravelHubWorkspace.vue'))
const TravelMyMapWorkspace = defineAsyncComponent(() => import('./TravelMyMapWorkspace.vue'))
const TravelImportDialog = defineAsyncComponent(() => import('./travel-import/TravelImportDialog.vue'))
const TravelRecordEditDialog = defineAsyncComponent(() => import('./travel-import/TravelRecordEditDialog.vue'))

const props = defineProps({
  embedded: Boolean,
  // The home map shows the trips: this screen only reports what it should show.
  externalMap: { type: Boolean, default: false },
  initialAction: { type: String, default: '' },
  route: {
    type: String,
    default: 'travel',
  },
  recordFocusRequest: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['open-household-travel-ledger', 'record-focus-consumed', 'initial-action-consumed', 'records-changed', 'map-state'])
function recordsChanged(payload) {
  if (!props.embedded && !props.externalMap) return
  payload ? emit('records-changed', payload) : emit('records-changed')
}
function handlePlanCreated(payload) {
  if (payload?.id != null) recordsChanged({ kind: 'trip', id: payload.id })
}

const primaryTab = ref('map')
const workflowMode = ref('')
const workflowStartStep = ref(1)
const hubRoute = ref('travel-log')
const hubInitialLogTab = ref('overview')
const hubInitialMoneyTab = ref('records')
const financeLegacyOpen = ref(false)
const travelPortfolio = ref(null)
const currentPlanId = ref('')
// The trip the map shows; '' is every trip. createTravel() clears currentPlanId without changing it.
const mapPlanId = ref('')
watch(currentPlanId, id => { if (id) mapPlanId.value = String(id) }, { flush: 'sync' })
const travelSummaryLoading = ref(false)
const travelSummaryError = ref('')
const travelSummaryLoaded = ref(false)
const hubPlaceFocusRequest = ref(null)
const hubPhotoFocusRequest = ref(null)
const hubRouteFocusRequest = ref(null)
const hubRecordFocusRequest = ref(null)
const appliedRecordFocusToken = ref('')
const importDialog = reactive({ open: false, planId: '', mode: 'all', files: [] })
const recordEditor = reactive({ open: false, planId: '', recordId: '', files: [] })
const mapReloadKey = ref(0)
const hubRefreshKey = ref(0)
const importNotice = ref('')
const hubNotice = ref(null) // { token, message } for the setup screen

function showNotice(message) {
  importNotice.value = message
  if (primaryTab.value === 'setup') hubNotice.value = { token: Date.now(), message }
}

const travelModes = [
  {
    key: 'map',
    label: '기록 지도',
    meta: '사진, 방문 장소, 이동 경로',
    badge: 'MAP',
    actionLabel: '지도 열기',
  },
  {
    key: 'memories',
    label: '장소 기록',
    meta: '방문지와 메모',
    badge: 'VISIT',
    actionLabel: '기록 작성',
  },
  {
    key: 'routes',
    label: 'GPX 경로',
    meta: '이동 기록 정리',
    badge: 'GPX',
    actionLabel: '경로 관리',
  },
  {
    key: 'photos',
    label: '내 사진',
    meta: '업로드 사진첩',
    badge: 'PHOTO',
    actionLabel: '사진 보기',
  },
]

const travelRecordSummary = computed(() => {
  const portfolio = travelPortfolio.value || {}
  const plans = Array.isArray(portfolio.plans) ? portfolio.plans : []
  const memoryRecords = Array.isArray(portfolio.memoryRecords) ? portfolio.memoryRecords : []
  const routeSegments = Array.isArray(portfolio.routeSegments) ? portfolio.routeSegments : []
  const mediaItems = Array.isArray(portfolio.mediaItems) ? portfolio.mediaItems : []

  return {
    plans: readCount(portfolio.includedPlanCount, plans.length),
    memories: readCount(portfolio.memoryRecordCount, memoryRecords.length),
    photos: readCount(portfolio.mediaItemCount, mediaItems.length),
    routes: readCount(portfolio.routeSegmentCount, routeSegments.length),
  }
})

const hasTravelPlans = computed(() => {
  const plans = Array.isArray(travelPortfolio.value?.plans) ? travelPortfolio.value.plans : []
  return plans.length > 0 || travelRecordSummary.value.plans > 0
})

const travelSummaryText = computed(() => {
  const summary = travelRecordSummary.value
  return `여행 ${summary.plans}개 · 장소 기록 ${summary.memories}건 · 사진 ${summary.photos}장 · GPX ${summary.routes}개`
})

function readCount(value, fallback = 0) {
  const numericValue = Number(value)
  return Number.isFinite(numericValue) && numericValue >= 0 ? numericValue : fallback
}

function getModeMetric(modeKey) {
  const summary = travelRecordSummary.value
  switch (modeKey) {
    case 'map':
      return `여행 ${summary.plans}개`
    case 'memories':
      return `기록 ${summary.memories}건`
    case 'routes':
      return `경로 ${summary.routes}개`
    case 'photos':
      return `사진 ${summary.photos}장`
    default:
      return ''
  }
}

async function loadTravelSummary() {
  travelSummaryLoading.value = true
  travelSummaryError.value = ''
  try {
    travelPortfolio.value = await fetchTravelPortfolio()
    if (props.route === 'travel-log') {
      openTravelSetup({ mode: hasTravelPlans.value ? 'edit' : 'create', step: hasTravelPlans.value ? 2 : 1 })
    }
  } catch (error) {
    travelSummaryError.value = error.message || '여행 요약을 불러오지 못했습니다.'
  } finally {
    travelSummaryLoading.value = false
    travelSummaryLoaded.value = true
  }
}
function applyRouteState(route) {
  financeLegacyOpen.value = false
  workflowMode.value = ''
  switch (route) {
    case 'travel-log': {
      const hasPlans = hasTravelPlans.value
      openTravelSetup({ mode: hasPlans ? 'edit' : 'create', step: hasPlans ? 2 : 1 })
      break
    }
    case 'photo-album':
      primaryTab.value = 'photos'
      hubRoute.value = 'photo-album'
      break
    case 'my-map':
    case 'travel':
      openMap()
      break
    case 'public-trips':
      openMap()
      break
    case 'travel-money':
      primaryTab.value = 'finance'
      hubRoute.value = 'travel-money'
      hubInitialMoneyTab.value = 'records'
      break
    default:
      openMap()
      break
  }
}
function openTravelSetup({ mode = 'edit', step = 1 } = {}) {
  const hasPlans = hasTravelPlans.value
  const normalizedStep = [1, 2, 3, 4].includes(Number(step)) ? Number(step) : 1
  primaryTab.value = 'setup'
  hubRoute.value = 'travel-log'
  hubInitialLogTab.value = 'overview'
  financeLegacyOpen.value = false
  workflowMode.value = mode === 'edit' && hasPlans ? 'edit' : 'create'
  workflowStartStep.value = hasPlans ? normalizedStep : 1
}

function openFinance() {
  workflowMode.value = ''
  primaryTab.value = 'finance'
  hubRoute.value = 'travel-money'
  hubInitialMoneyTab.value = 'records'
  financeLegacyOpen.value = false
}

function openFinanceEditor(initialMoneyTab = 'records') {
  workflowMode.value = ''
  primaryTab.value = 'finance'
  hubRoute.value = 'travel-money'
  hubInitialMoneyTab.value = initialMoneyTab
  financeLegacyOpen.value = true
}

function openTravelManager() {
  openTravelSetup({ mode: hasTravelPlans.value ? 'edit' : 'create', step: 1 })
}
function createTravel() {
  currentPlanId.value = ''
  openTravelSetup({ mode: 'create', step: 1 })
}

function openMemories(clearPlaceFocus = true) {
  let createEntry = false
  let pickedPoint = null
  if (typeof clearPlaceFocus === 'object') {
    currentPlanId.value = String(clearPlaceFocus?.planId ?? currentPlanId.value ?? '')
    createEntry = Boolean(clearPlaceFocus?.create)
    pickedPoint = clearPlaceFocus?.point || null
    clearPlaceFocus = true
  }
  if (clearPlaceFocus) {
    hubPlaceFocusRequest.value = {
      type: createEntry ? 'create' : 'place',
      token: Date.now(),
      planId: currentPlanId.value,
      point: pickedPoint,
      country: '',
      region: '',
      placeName: '',
    }
  }
  openTravelSetup({ mode: hasTravelPlans.value ? 'edit' : 'create', step: 2 })
}

function openPhotoEditor(photo) {
  if (!photo?.recordId || !photo?.planId) {
    return
  }

  hubRecordFocusRequest.value = null
  if (String(photo.recordType || '').toUpperCase() === 'MEMORY') {
    currentPlanId.value = String(photo.planId)
    hubPlaceFocusRequest.value = {
      type: 'memory',
      id: String(photo.recordId),
      planId: currentPlanId.value,
      token: Date.now(),
    }
    openMemories(false)
    return
  }

  hubPlaceFocusRequest.value = null
  hubRecordFocusRequest.value = {
    type: 'record',
    recordId: String(photo.recordId),
    planId: String(photo.planId),
    token: Date.now(),
  }
  openFinanceEditor()
}

function openRoutes(focusRequest = null) {
  if (focusRequest?.planId) currentPlanId.value = String(focusRequest.planId)
  if (focusRequest?.routeId || focusRequest?.id) {
    hubRouteFocusRequest.value = {
      type: 'route',
      token: Date.now(),
      routeId: focusRequest.routeId || focusRequest.id || '',
      planId: focusRequest.planId || '',
      routeDate: focusRequest.routeDate || '',
    }
  } else hubRouteFocusRequest.value = null
  openTravelSetup({ mode: hasTravelPlans.value ? 'edit' : 'create', step: 3 })
}

function openMap() {
  hubPlaceFocusRequest.value = null
  workflowMode.value = ''
  primaryTab.value = 'map'
  hubRoute.value = 'travel-log'
  hubInitialLogTab.value = 'overview'
}

function openPhotos(focusRequest = null) {
  if (focusRequest) {
    hubPhotoFocusRequest.value = {
      type: 'photo',
      token: Date.now(),
      planId: focusRequest.planId || '',
      country: focusRequest.country || '',
      region: focusRequest.region || '',
      placeName: focusRequest.placeName || '',
    }
  }
  openTravelSetup({ mode: hasTravelPlans.value ? 'edit' : 'create', step: 2 })
}

async function handleWorkflowComplete(payload) {
  recordsChanged()
  const knownPlanIds = new Set((travelPortfolio.value?.plans || []).map((plan) => String(plan.id)))
  if (payload?.planId) currentPlanId.value = String(payload.planId)
  hubPlaceFocusRequest.value = null
  await loadTravelSummary()
  openMap()
  if (payload?.planId && !knownPlanIds.has(String(payload.planId))) {
    const created = (travelPortfolio.value?.plans || []).find((plan) => String(plan.id) === String(payload.planId))
    importNotice.value = `‘${created?.name || '새 여행'}’ 여행을 만들었습니다. ‘＋ 사진·GPX·장소 추가’로 채워 보세요.`
  }
}

function openImport(payload = {}) {
  importDialog.planId = String(payload?.planId || '')
  importDialog.mode = payload?.mode === 'photos' ? 'photos' : 'all'
  importDialog.files = markRaw(Array.from(payload?.files || []))
  importDialog.open = true
}

// loadTravelSummary() reopens the setup screen on the travel-log route, so only the portfolio is refreshed here.
async function refreshTravelPortfolio() {
  try {
    travelPortfolio.value = await fetchTravelPortfolio()
  } catch (error) {
    travelSummaryError.value = error.message || '여행 요약을 불러오지 못했습니다.'
  }
}

async function handleImportSaved(result) {
  recordsChanged()
  importDialog.open = false
  importDialog.files = []
  showNotice(formatImportNotice(result))
  // Refresh the plan list first: the map drops a plan filter whose plan it does not know yet.
  await refreshTravelPortfolio()
  if (result?.planId) currentPlanId.value = String(result.planId)
  mapReloadKey.value += 1
  hubRefreshKey.value += 1
}

function openRecordEditor({ planId, recordId, files } = {}) {
  if (!planId || !recordId) return
  recordEditor.planId = String(planId)
  recordEditor.recordId = String(recordId)
  recordEditor.files = markRaw(Array.from(files || []))
  recordEditor.open = true
}

async function handleRecordEdited(kind, payload) {
  recordsChanged()
  recordEditor.open = false
  recordEditor.files = []
  showNotice(kind === 'deleted' ? '기록을 삭제했습니다.' : formatRecordPhotoNotice(payload || {}))
  await refreshTravelPortfolio()
  mapReloadKey.value += 1
  hubRefreshKey.value += 1
}

function openRouteEditorFromImport({ planId }) {
  importDialog.open = false
  openRoutes({ planId })
}

async function closeTravelSetup() {
  recordsChanged()
  hubPlaceFocusRequest.value = null
  await loadTravelSummary()
  openMap()
}
function openMode(mode) {
  switch (mode) {
    case 'finance':
      openFinance()
      break
    case 'memories':
      openMemories()
      break
    case 'routes':
      openRoutes()
      break
    case 'photos':
      openPhotos()
      break
    case 'map':
    default:
      openMap()
      break
  }
}

function handleRequestOpenLog() {
  openMemories()
}

function handleRequestOpenFinance() {
  openFinance()
}

const isHubVisible = computed(() => (
  primaryTab.value === 'setup'
  || (
    primaryTab.value !== 'map'
    && (primaryTab.value !== 'finance' || financeLegacyOpen.value)
  )
))
const isIntegratedPhotoMode = computed(() => primaryTab.value === 'photos')
const shouldMountHub = ref(false)

watch(
  isHubVisible,
  (value) => {
    if (value) {
      shouldMountHub.value = true
    }
  },
  { immediate: true },
)

watch(
  () => props.route,
  (route) => {
    applyRouteState(route)
  },
  { immediate: true },
)

const mapState = computed(() => ({
  active: primaryTab.value === 'map',
  planId: mapPlanId.value,
  plans: travelPortfolio.value?.plans || [],
  plansLoaded: travelSummaryLoaded.value,
  reloadKey: mapReloadKey.value,
  notice: importNotice.value,
}))
// Registered after the route watcher, so the first report already has the screen of the route.
watch(mapState, value => { if (props.externalMap) emit('map-state', value) }, { immediate: true })

function selectPlan(id) { currentPlanId.value = String(id || ''); mapPlanId.value = String(id || '') }
function dismissNotice() { importNotice.value = '' }
defineExpose({ openImport, openRecordEditor, openMemories, openRoutes, openPhotos, openPhotoEditor,
  openTravelManager, openTravelSetup, createTravel, selectPlan, dismissNotice })

watch(
  () => [props.recordFocusRequest?.token, travelSummaryLoaded.value],
  ([token, summaryLoaded]) => {
    const normalizedToken = String(token || '')
    if (!normalizedToken || normalizedToken === appliedRecordFocusToken.value) {
      return
    }
    const request = props.recordFocusRequest
    if (request?.sourceType && !summaryLoaded) return
    appliedRecordFocusToken.value = normalizedToken
    if (request?.sourceType === 'memory') {
      openPhotoEditor({ planId: request.planId, recordId: request.recordId, recordType: 'MEMORY' })
      emit('record-focus-consumed', { token })
      return
    }
    if (request?.sourceType === 'route') {
      openRoutes({ planId: request.planId, routeId: request.routeId, routeDate: request.routeDate })
      emit('record-focus-consumed', { token })
      return
    }
    if (props.embedded && request?.sourceType === 'routes') {
      openRoutes(request)
      emit('record-focus-consumed', { token })
      return
    }
    if (props.embedded && request?.sourceType === 'memory-create') {
      openMemories({ planId: request.planId, create: true, point: request.point })
      emit('record-focus-consumed', { token })
      return
    }
    if (props.embedded && (request?.sourceType === 'import' || request?.sourceType === 'photos')) {
      if (request.planId) currentPlanId.value = String(request.planId)
      openImport({ ...request, mode: request.sourceType === 'photos' ? 'photos' : request.mode })
      emit('record-focus-consumed', { token })
      return
    }
    if (request?.sourceType === 'map' || request?.sourceType === 'photo-editor') {
      currentPlanId.value = String(request.planId)
      openMap()
      if (request.sourceType === 'photo-editor') openRecordEditor(request)
      emit('record-focus-consumed', { token })
      return
    }
    if (request?.sourceType === 'plan') {
      currentPlanId.value = String(request.planId)
      openTravelManager()
      emit('record-focus-consumed', { token })
      return
    }
    if (props.embedded && request?.sourceType === 'finance') {
      if (request.planId) currentPlanId.value = String(request.planId)
      openFinanceEditor()
      emit('record-focus-consumed', { token })
      return
    }
    openFinanceEditor()
  },
  { immediate: true },
)

onMounted(async () => {
  await loadTravelSummary()
  if (props.embedded && props.initialAction === 'create-plan' && !props.recordFocusRequest?.token) {
    createTravel()
    emit('initial-action-consumed')
  }
})
</script>

<template>
  <div class="workspace-stack travel-unified-shell" :class="{ 'travel-unified-shell--external-map': externalMap && !embedded && primaryTab === 'map' }">
    <section v-if="embedded && primaryTab === 'map'" class="panel">
      <div class="entry-editor__actions" aria-label="여행 기록 도구">
        <label>여행 선택 <select v-model="currentPlanId"><option value="">여행 선택</option><option v-for="plan in travelPortfolio?.plans || []" :key="plan.id" :value="String(plan.id)">{{ plan.name }}</option></select></label>
        <button class="button" type="button" @click="createTravel">여행 만들기</button>
        <button class="button" type="button" @click="openTravelManager">여행 관리</button>
        <button class="button" type="button" @click="openMemories({ planId: currentPlanId, create: true })">장소 기록</button>
        <button class="button" type="button" @click="openRoutes({ planId: currentPlanId })">경로 관리</button>
        <button class="button" type="button" @click="openImport({ planId: currentPlanId })">사진·GPX 가져오기</button>
        <button class="button" type="button" @click="openPhotos({ planId: currentPlanId })">사진 보기</button>
        <button class="button" type="button" @click="openFinance">여행 가계부</button>
      </div>
      <p v-if="travelSummaryError" role="alert">{{ travelSummaryError }}</p>
      <p v-if="importNotice" role="status">{{ importNotice }}</p>
    </section>
    <section v-if="!embedded && primaryTab !== 'map' && primaryTab !== 'setup'" class="panel travel-record-switcher">
      <div class="panel__header">
        <div>
          <h2>여행 기록</h2>
          <p>지도, 방문 장소, GPX 경로, 사진첩을 중심으로 여행을 정리합니다.</p>
        </div>
      </div>
      <div class="travel-record-switcher__grid">
        <button
          v-for="mode in travelModes"
          :key="mode.key"
          class="travel-record-switcher__card"
          :class="{ 'travel-record-switcher__card--active': primaryTab === mode.key }"
          type="button"
          :aria-label="`${mode.label}: ${mode.meta}`"
          @click="openMode(mode.key)"
        >
          <span>{{ mode.badge }}</span>
          <strong>{{ mode.label }}</strong>
          <small>{{ mode.meta }}</small>
          <em>{{ travelSummaryLoading ? '불러오는 중' : getModeMetric(mode.key) }}</em>
          <b class="travel-record-switcher__action">{{ mode.actionLabel }}</b>
        </button>
      </div>
      <div class="travel-record-switcher__summary">
        <span v-if="travelSummaryLoading">여행 기록 요약을 불러오는 중입니다.</span>
        <span v-else-if="travelSummaryError">{{ travelSummaryError }}</span>
        <span v-else>{{ travelSummaryText }}</span>
      </div>
      <div class="travel-record-switcher__finance-link">
        <div>
          <span>HOUSEHOLD LINK</span>
          <strong>여행 가계부는 가계부에서 이어서 관리합니다</strong>
          <small>여행 화면은 지도, 장소 방문, GPX, 사진 기록에 집중하고 여행 수입·지출은 가계부 검색/통계/수정 이력과 함께 사용합니다.</small>
        </div>
        <div class="travel-record-switcher__finance-actions">
          <button class="button button--primary" type="button" @click="emit('open-household-travel-ledger')">
            가계부에서 열기
          </button>
          <button class="button button--ghost" type="button" @click="openFinance">
            기존 예산 보기
          </button>
        </div>
      </div>
    </section>

    <div v-if="!embedded && !externalMap" v-show="primaryTab === 'map'" class="workspace-stack">
      <TravelMyMapWorkspace
        :active="primaryTab === 'map'"
        :plans="travelPortfolio?.plans || []"
        :preferred-plan-id="currentPlanId"
        :reload-key="mapReloadKey"
        :notice="importNotice"
        @select-plan="currentPlanId = $event"
        @create-travel="createTravel"
        @open-memories="openMemories"
        @open-routes="openRoutes"
        @open-photos="openPhotos"
        @open-travel-manager="openTravelManager"
        @open-photo-editor="openPhotoEditor"
        @open-import="openImport"
        @open-record-editor="openRecordEditor"
        @dismiss-notice="importNotice = ''"
      />
    </div>

    <section v-if="primaryTab === 'finance' && !financeLegacyOpen" class="panel travel-finance-bridge">
      <div class="panel__header">
        <div>
          <span class="panel__eyebrow">HOUSEHOLD LINK</span>
          <h2>여행 가계부는 가계부에서 관리합니다</h2>
          <p>여행 수입과 지출은 일반 가계부 데이터와 함께 저장하고, 여행 가계부 화면에서 따로 모아 봅니다.</p>
        </div>
        <span class="panel__badge">연계됨</span>
      </div>
      <div class="travel-finance-bridge__body">
        <article>
          <strong>새 여행 거래 입력</strong>
          <span>가계부의 거래 입력 흐름을 그대로 사용해서 여행 수입과 지출을 기록합니다.</span>
        </article>
        <article>
          <strong>기존 거래와 함께 집계</strong>
          <span>가계부 검색, 통계, 수정 이력과 같은 기존 기능을 그대로 사용할 수 있습니다.</span>
        </article>
        <article>
          <strong>기존 여행 예산 화면 유지</strong>
          <span>필요할 때만 기존 여행 예산/지출 보조 화면을 열 수 있습니다.</span>
        </article>
      </div>
      <div class="entry-editor__actions">
        <button class="button button--primary" type="button" @click="emit('open-household-travel-ledger')">
          가계부에서 여행 가계부 열기
        </button>
        <button class="button button--ghost" type="button" @click="financeLegacyOpen = true">
          기존 여행 예산/지출 보기
        </button>
        <button v-if="embedded" class="button button--ghost" type="button" @click="closeTravelSetup">여행 도구로 돌아가기</button>
      </div>
    </section>

    <div v-if="shouldMountHub" v-show="isHubVisible" class="workspace-stack">
      <TravelHubWorkspace
        :route="hubRoute"
        :integrated-mode="true"
        :integrated-photo-mode="isIntegratedPhotoMode"
        :initial-log-tab="hubInitialLogTab"
        :initial-money-tab="hubInitialMoneyTab"
        :workflow-mode="workflowMode"
        :workflow-start-step="workflowStartStep"
        :initial-plan-id="currentPlanId"
        :external-record-focus-request="hubRecordFocusRequest || (!recordFocusRequest?.sourceType || recordFocusRequest.sourceType === 'ledger' ? recordFocusRequest : null)"
        :external-memory-focus-request="hubPlaceFocusRequest"
        :external-photo-focus-request="hubPhotoFocusRequest"
        :external-route-focus-request="hubRouteFocusRequest"
        @request-open-finance="handleRequestOpenFinance"
        @request-open-log="handleRequestOpenLog"
        @workflow-complete="handleWorkflowComplete"
        @plan-created="handlePlanCreated"
        :external-refresh-key="hubRefreshKey"
        :external-notice="hubNotice"
        @request-open-import="openImport"
        @request-open-record-editor="openRecordEditor"
        @workflow-close="closeTravelSetup"
        @record-focus-consumed="emit('record-focus-consumed', $event)"
      />
    </div>

    <TravelImportDialog
      v-if="importDialog.open"
      :open="importDialog.open"
      :plans="travelPortfolio?.plans || []"
      :plan-id="importDialog.planId"
      :mode="importDialog.mode"
      :initial-files="importDialog.files"
      @close="importDialog.open = false; importDialog.files = []"
      @saved="handleImportSaved"
      @open-route-editor="openRouteEditorFromImport"
    />
    <TravelRecordEditDialog
      v-if="recordEditor.open"
      :open="recordEditor.open"
      :plan-id="recordEditor.planId"
      :record-id="recordEditor.recordId"
      :initial-files="recordEditor.files"
      @close="recordEditor.open = false; recordEditor.files = []"
      @saved="handleRecordEdited('saved', $event)"
      @deleted="handleRecordEdited('deleted', $event)"
    />
  </div>
</template>

<style scoped>
/* With the home map in its place this screen takes no room, not even a gap; its dialogs still open. */
.travel-unified-shell--external-map { display: contents; }
</style>
