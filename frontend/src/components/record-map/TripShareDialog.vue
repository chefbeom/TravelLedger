<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import AmountPrivacySlot from '../AmountPrivacySlot.vue'
import { createTravelMapShare, fetchTravelMyMapOverview } from '../../lib/api'
import { formatDate } from '../../lib/uiFormat'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { tripFilterOptions } from '../../lib/recordMapTripView.js'

// TravelMyMapWorkspace의 여행 지도 공유 대화상자. 공개 링크를 만드는 화면이라 문구·요청·토큰 처리를 그대로 둔다.
const props = defineProps({
  open: { type: Boolean, default: false },
  plans: { type: Array, default: () => [] },
  // 지금 보고 있는 여행. 여러 여행을 거르는 중이면 id 배열. 비우면 모두 고른 채 연다.
  planId: { type: [String, Number, Array], default: '' },
})
const emit = defineEmits(['close', 'changed'])

const root = ref(null)
const titleInput = ref(null)
const overview = shallowRef(null)
const loading = ref(false)
const loadError = ref('')
const shareDialog = reactive({
  title: '',
  selectedPlanIds: [],
  excludedRecordIds: [],
  excludedMediaIds: [],
  excludedRouteIds: [],
  saving: false,
  error: '',
  generatedUrl: '',
})
let loadSequence = 0
let popEscape = null
let opener = null

const markers = computed(() => overview.value?.markers ?? [])
const photoPins = computed(() => overview.value?.photoPins ?? [])
const routes = computed(() => overview.value?.routes ?? [])
const sharePlanOptions = computed(() => tripFilterOptions(overview.value, props.plans).plans.filter((plan) => plan.planId != null))
const shareSelectedPlanIdSet = computed(() => new Set(shareDialog.selectedPlanIds.map((id) => String(id))))
const shareExcludedRecordIdSet = computed(() => new Set(shareDialog.excludedRecordIds.map((id) => String(id))))
const shareExcludedMediaIdSet = computed(() => new Set(shareDialog.excludedMediaIds.map((id) => String(id))))
const shareExcludedRouteIdSet = computed(() => new Set(shareDialog.excludedRouteIds.map((id) => String(id))))
const shareCandidateMarkers = computed(() => markers.value.filter((item) => shareSelectedPlanIdSet.value.has(String(item?.planId))))
const shareCandidatePhotoPins = computed(() => photoPins.value.filter((item) => shareSelectedPlanIdSet.value.has(String(item?.planId))))
const shareCandidateRoutes = computed(() => routes.value.filter((item) => shareSelectedPlanIdSet.value.has(String(item?.planId))))
// 제외할 항목을 보지 못한 채 링크를 만들지 않도록, 목록을 읽기 전에는 생성할 수 없다.
const ready = computed(() => !loading.value && !loadError.value && Boolean(overview.value))

function buildTravelShareUrl(token) {
  const base = `${window.location.origin}${window.location.pathname}`
  return `${base}#travel-share/${encodeURIComponent(token)}`
}

function selectInitialPlans() {
  const options = sharePlanOptions.value.map((plan) => plan.planId)
  const picked = [].concat(props.planId ?? []).map(Number).filter((id) => options.includes(id))
  shareDialog.selectedPlanIds = picked.length ? picked : options
}

async function loadOverview() {
  const sequence = ++loadSequence
  loading.value = true
  loadError.value = ''
  overview.value = null
  shareDialog.selectedPlanIds = []
  try {
    const next = await fetchTravelMyMapOverview()
    if (sequence !== loadSequence) return
    overview.value = next ?? {}
    selectInitialPlans()
  } catch (error) {
    if (sequence === loadSequence) loadError.value = error.message || '여행 지도 데이터를 불러오지 못했습니다.'
  } finally {
    if (sequence === loadSequence) loading.value = false
  }
}

function closeShareDialog() {
  emit('close')
}

// Esc는 머리글의 금액 설정이 펼쳐져 있으면 그것부터 접는다.
function onEscape() {
  const privacy = root.value?.querySelector('.amount-privacy-control[open]')
  if (privacy) {
    privacy.open = false
    privacy.querySelector('summary')?.focus()
    return
  }
  closeShareDialog()
}

function start() {
  opener = document.activeElement
  popEscape = pushEscape(onEscape)
  shareDialog.title = ''
  shareDialog.excludedRecordIds = []
  shareDialog.excludedMediaIds = []
  shareDialog.excludedRouteIds = []
  shareDialog.error = ''
  shareDialog.generatedUrl = ''
  loadOverview()
  nextTick(() => titleInput.value?.focus({ preventScroll: true }))
}

function stop() {
  if (!popEscape) return
  popEscape()
  popEscape = null
  loadSequence += 1
  const target = opener
  opener = null
  nextTick(() => {
    if (target?.isConnected && target !== document.body) target.focus({ preventScroll: true })
  })
}

watch(() => props.open, (open) => {
  if (open) start()
  else stop()
}, { immediate: true })
onBeforeUnmount(stop)

function toggleSharePlan(planId) {
  const normalizedId = Number(planId)
  if (!Number.isFinite(normalizedId)) {
    return
  }
  shareDialog.generatedUrl = ''
  const exists = shareSelectedPlanIdSet.value.has(String(normalizedId))
  shareDialog.selectedPlanIds = exists
    ? shareDialog.selectedPlanIds.filter((id) => String(id) !== String(normalizedId))
    : [...shareDialog.selectedPlanIds, normalizedId]
  const nextPlanSet = new Set(shareDialog.selectedPlanIds.map((id) => String(id)))
  shareDialog.excludedRecordIds = shareDialog.excludedRecordIds.filter((id) => {
    const marker = markers.value.find((item) => String(item.id) === String(id))
    return marker && nextPlanSet.has(String(marker.planId))
  })
  shareDialog.excludedMediaIds = shareDialog.excludedMediaIds.filter((id) => {
    const pin = photoPins.value.find((item) => String(item.mediaId) === String(id))
    return pin && nextPlanSet.has(String(pin.planId))
  })
  shareDialog.excludedRouteIds = shareDialog.excludedRouteIds.filter((id) => {
    const route = routes.value.find((item) => String(item.id) === String(id))
    return route && nextPlanSet.has(String(route.planId))
  })
}

function toggleId(listName, id) {
  const normalizedId = Number(id)
  if (!Number.isFinite(normalizedId)) {
    return
  }
  shareDialog.generatedUrl = ''
  const list = shareDialog[listName]
  shareDialog[listName] = list.some((item) => String(item) === String(normalizedId))
    ? list.filter((item) => String(item) !== String(normalizedId))
    : [...list, normalizedId]
}

async function createShareLink() {
  if (!shareDialog.selectedPlanIds.length) {
    shareDialog.error = '공유할 여행을 하나 이상 선택해 주세요.'
    return
  }
  shareDialog.saving = true
  shareDialog.error = ''
  shareDialog.generatedUrl = ''
  try {
    const response = await createTravelMapShare({
      title: shareDialog.title,
      planIds: shareDialog.selectedPlanIds,
      excludedRecordIds: shareDialog.excludedRecordIds,
      excludedMediaIds: shareDialog.excludedMediaIds,
      excludedRouteIds: shareDialog.excludedRouteIds,
    })
    shareDialog.generatedUrl = buildTravelShareUrl(response.token)
    emit('changed')
  } catch (error) {
    shareDialog.error = error.message || '공유 링크를 만들지 못했습니다.'
  } finally {
    shareDialog.saving = false
  }
}

async function copyShareUrl() {
  if (!shareDialog.generatedUrl) {
    return
  }
  try {
    await navigator.clipboard?.writeText(shareDialog.generatedUrl)
  } catch {
    shareDialog.error = '클립보드 복사에 실패했습니다. 링크를 직접 복사해 주세요.'
  }
}
</script>

<template>
  <div v-if="open" ref="root" class="travel-modal travel-map-share-modal trip-share" @click.stop @dblclick.stop @pointerdown.stop @wheel.stop @touchstart.stop>
    <div class="travel-modal__dialog travel-map-share-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="travel-map-share-title">
      <div class="travel-modal__header">
        <div>
          <span class="panel__eyebrow">PUBLIC MAP SHARE</span>
          <h2 id="travel-map-share-title">여행 지도 공유</h2>
          <p>공개 URL을 가진 사람은 로그인 없이 선택한 여행 지도를 읽기 전용으로 볼 수 있습니다.</p>
        </div>
        <AmountPrivacySlot />
        <button class="button button--ghost" type="button" data-modal-close @click="closeShareDialog">닫기</button>
      </div>

      <div class="travel-modal__body travel-map-share-modal__body">
        <label class="field">
          <span class="field__label">공유 제목</span>
          <input ref="titleInput" v-model="shareDialog.title" type="text" placeholder="예: 2026 외가 가족 여행 공유 지도" />
        </label>

        <p v-if="loading" class="panel__empty" role="status">사진 지도 데이터를 불러오는 중입니다...</p>
        <div v-else-if="loadError" class="trip-share__load-error">
          <p class="form-error" role="alert">{{ loadError }}</p>
          <button class="button button--secondary" type="button" @click="loadOverview">다시 시도</button>
        </div>

        <template v-if="ready">
          <section class="travel-map-share-section">
            <div class="travel-map-share-section__header">
              <h3>공유할 여행</h3>
              <span>{{ shareDialog.selectedPlanIds.length }}개 선택</span>
            </div>
            <div class="travel-map-share-chip-grid">
              <button
                v-for="plan in sharePlanOptions"
                :key="plan.planId"
                class="travel-map-share-chip"
                :class="{ 'is-active': shareSelectedPlanIdSet.has(String(plan.planId)) }"
                type="button"
                :aria-pressed="shareSelectedPlanIdSet.has(String(plan.planId))"
                @click="toggleSharePlan(plan.planId)"
              >
                <strong>{{ plan.label }}</strong>
                <span>{{ plan.count }}개 항목</span>
              </button>
            </div>
          </section>

          <section class="travel-map-share-section">
            <div class="travel-map-share-section__header">
              <h3>공유에서 제외할 항목</h3>
              <span>장소 {{ shareDialog.excludedRecordIds.length }} · 사진 {{ shareDialog.excludedMediaIds.length }} · 경로 {{ shareDialog.excludedRouteIds.length }}</span>
            </div>
            <div class="travel-map-share-exclusion-grid">
              <div class="travel-map-share-exclusion-list">
                <strong>장소/핀</strong>
                <button
                  v-for="marker in shareCandidateMarkers"
                  :key="marker.id"
                  class="travel-map-share-exclusion-item"
                  :class="{ 'is-excluded': shareExcludedRecordIdSet.has(String(marker.id)) }"
                  type="button"
                  :aria-pressed="shareExcludedRecordIdSet.has(String(marker.id))"
                  @click="toggleId('excludedRecordIds', marker.id)"
                >
                  <span>{{ marker.title || marker.placeName || '장소' }}</span>
                  <small>{{ marker.planName }} · {{ formatDate(marker.memoryDate) }}</small>
                </button>
                <p v-if="!shareCandidateMarkers.length" class="panel__empty">선택한 여행에 장소 핀이 없습니다.</p>
              </div>

              <div class="travel-map-share-exclusion-list">
                <strong>사진</strong>
                <button
                  v-for="pin in shareCandidatePhotoPins"
                  :key="pin.mediaId"
                  class="travel-map-share-exclusion-item"
                  :class="{ 'is-excluded': shareExcludedMediaIdSet.has(String(pin.mediaId)) }"
                  type="button"
                  :aria-pressed="shareExcludedMediaIdSet.has(String(pin.mediaId))"
                  @click="toggleId('excludedMediaIds', pin.mediaId)"
                >
                  <span>{{ pin.title || pin.placeName || '사진' }}</span>
                  <small>{{ pin.planName }} · {{ formatDate(pin.memoryDate) }}</small>
                </button>
                <p v-if="!shareCandidatePhotoPins.length" class="panel__empty">선택한 여행에 위치 사진이 없습니다.</p>
              </div>

              <div class="travel-map-share-exclusion-list">
                <strong>경로</strong>
                <button
                  v-for="route in shareCandidateRoutes"
                  :key="route.id"
                  class="travel-map-share-exclusion-item"
                  :class="{ 'is-excluded': shareExcludedRouteIdSet.has(String(route.id)) }"
                  type="button"
                  :aria-pressed="shareExcludedRouteIdSet.has(String(route.id))"
                  @click="toggleId('excludedRouteIds', route.id)"
                >
                  <span>{{ route.title || '이동 경로' }}</span>
                  <small>{{ route.planName }} · {{ formatDate(route.routeDate) }}</small>
                </button>
                <p v-if="!shareCandidateRoutes.length" class="panel__empty">선택한 여행에 경로가 없습니다.</p>
              </div>
            </div>
          </section>
        </template>

        <div v-if="shareDialog.generatedUrl" class="travel-map-share-result">
          <strong>공유 URL</strong>
          <input :value="shareDialog.generatedUrl" readonly aria-label="공유 URL" />
          <div class="travel-map-share-result__actions">
            <button class="button button--secondary" type="button" @click="copyShareUrl">복사</button>
            <a class="button button--primary" :href="shareDialog.generatedUrl" target="_blank" rel="noopener noreferrer">열기</a>
          </div>
        </div>
        <p v-if="shareDialog.error" class="form-error" role="alert">{{ shareDialog.error }}</p>
      </div>

      <div class="travel-modal__footer">
        <button class="button button--ghost" type="button" @click="closeShareDialog">취소</button>
        <button class="button button--primary" type="button" :disabled="!ready || shareDialog.saving || !shareDialog.selectedPlanIds.length" @click="createShareLink">
          {{ shareDialog.saving ? '생성 중...' : '공유 URL 생성' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style>
.trip-share__load-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.trip-share__load-error p { flex: 1 1 12rem; min-width: 0; margin: 0; overflow-wrap: anywhere; }
/* 본문이 옆을 잘라 첫 입력의 초점 테두리가 반만 보이지 않게 한다. */
html body .app-shell .trip-share .travel-map-share-modal__body { padding: 4px; }
/* 금액 설정과 닫기는 머리글 오른쪽에 나란히 둔다. */
.trip-share .travel-modal__header > div { flex: 1 1 auto; min-width: 0; }

/* 옛 전역 규칙은 긴 이름을 말줄임으로 자른다. 무엇을 공개하는지 끝까지 읽을 수 있어야 한다. */
html body .app-shell .trip-share :is(.travel-map-share-chip, .travel-map-share-exclusion-item) { min-width: 0; height: auto; }
html body .app-shell .trip-share :is(.travel-map-share-chip, .travel-map-share-exclusion-item) :is(strong, span, small) { display: block; overflow: visible; white-space: normal; overflow-wrap: anywhere; -webkit-line-clamp: none; line-clamp: none; }
/* 좁은 목록이 눌려 글자가 겹치지 않게 한다. */
.trip-share .travel-map-share-exclusion-list { grid-auto-rows: max-content; }

/* 전역 규칙이 고른 여행의 배경만 진하게 바꿔 글자가 묻힌다. 배경과 글자색을 함께 정한다. */
html body .app-shell .trip-share button.travel-map-share-chip.is-active:not(#_) { border: 2px solid #3a5a40 !important; background: #3a5a40 !important; color: #fff !important; -webkit-text-fill-color: #fff !important; }
:root[data-theme='toss'] body .app-shell .trip-share button.travel-map-share-chip.is-active:not(#_) { border-color: #9bd3a3 !important; background: #24463a !important; }
html body .app-shell .trip-share button.travel-map-share-chip.is-active :is(strong, span):not(#_) { color: inherit !important; -webkit-text-fill-color: currentColor !important; opacity: 1 !important; text-shadow: none !important; }
html body .app-shell .trip-share :is(button.button--primary, a.button--primary):not(#_) { border: 1px solid #3a5a40 !important; background: #3a5a40 !important; color: #fff !important; -webkit-text-fill-color: #fff !important; text-shadow: none !important; }
:root[data-theme='toss'] body .app-shell .trip-share :is(button.button--primary, a.button--primary):not(#_) { border-color: #9bd3a3 !important; background: #9bd3a3 !important; color: #0f1517 !important; -webkit-text-fill-color: #0f1517 !important; }
html body .app-shell .trip-share button.button--primary:disabled:not(#_) { opacity: .55 !important; cursor: default; }
/* 전역 규칙에 가려 제외 표시가 보이지 않는다. 테두리와 취소선으로 알린다. */
html body .app-shell .trip-share button.travel-map-share-exclusion-item.is-excluded:not(#_) { border: 2px dashed #a3402c !important; opacity: 1; }
html body .app-shell .trip-share button.travel-map-share-exclusion-item.is-excluded span:not(#_) { text-decoration: line-through; }
:root[data-theme='toss'] body .app-shell .trip-share button.travel-map-share-exclusion-item.is-excluded:not(#_) { border-color: #f09a8b !important; }

@media (max-width: 760px) {
  html body .app-shell .trip-share :is(button.button, a.button, input[type='text'], input[readonly], button.travel-map-share-chip, button.travel-map-share-exclusion-item) { min-height: 44px !important; }
  .trip-share a.button { display: inline-flex; align-items: center; justify-content: center; }
  html body .app-shell .trip-share .travel-modal__header { flex-direction: row; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 8px; }
  html body .app-shell .trip-share .travel-modal__header > div { flex: 1 1 100%; }
}
</style>
