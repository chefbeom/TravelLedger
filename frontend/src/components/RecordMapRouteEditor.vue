<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import TravelMapPanel from './TravelMapPanel.vue'

// Public contract: initialRoute and save use { title, recordDate, memo, lineColor, points }.
// The parent owns the route ID, persistence, error handling, and closing this editor.
const props = defineProps({
  initialRoute: { type: Object, default: null },
  saving: { type: Boolean, default: false },
})
const emit = defineEmits(['save', 'cancel', 'dirty-change'])
const MAX_POINTS = 1000
const MAX_FILE_BYTES = 2 * 1024 * 1024
const title = ref('')
const recordDate = ref('')
const memo = ref('')
const lineColor = ref('#3182f6')
const points = ref([])
const message = ref('')
const selectedIndex = ref(-1)
const reading = ref(false)
let readVersion = 0
let baseline = ''
// Phones fold the less used fields; wider screens always show them.
const phoneQuery = window.matchMedia('(max-width: 720px)')
const phone = ref(phoneQuery.matches)
const metaOpen = ref(false), gpxOpen = ref(false)
function syncPhone() { phone.value = phoneQuery.matches }

function snapshot() {
  return JSON.stringify({ title: title.value, recordDate: recordDate.value, memo: memo.value, lineColor: lineColor.value, points: points.value })
}
const dirty = computed(() => snapshot() !== baseline)
watch(dirty, value => emit('dirty-change', value), { immediate: true })
const busy = computed(() => props.saving || reading.value)
function load(route) {
  title.value = route?.title ?? ''
  recordDate.value = route?.recordDate ?? ''
  memo.value = route?.memo ?? ''
  lineColor.value = route?.lineColor ?? '#3182f6'
  points.value = Array.isArray(route?.points) ? route.points.map(p => ({ latitude: p?.latitude, longitude: p?.longitude })) : []
  selectedIndex.value = -1
  message.value = ''
  baseline = snapshot()
}
load(props.initialRoute)
watch(() => props.initialRoute, (route) => {
  if (!dirty.value && !busy.value) load(route)
  else message.value = '편집 중에는 다른 초기 경로로 변경할 수 없습니다. 저장 또는 취소 후 다시 열어 주세요.'
})
function beforeUnload(event) {
  if (dirty.value || reading.value) { event.preventDefault(); event.returnValue = '' }
}
onMounted(() => { window.addEventListener('beforeunload', beforeUnload); phoneQuery.addEventListener('change', syncPhone) })
onBeforeUnmount(() => { readVersion += 1; window.removeEventListener('beforeunload', beforeUnload); phoneQuery.removeEventListener('change', syncPhone) })

function validPoint(p) {
  return typeof p?.latitude === 'number' && Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90
    && typeof p?.longitude === 'number' && Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180
}
function coordinate(point) {
  if (!validPoint(point)) return null
  return { latitude: Number(point.latitude.toFixed(7)), longitude: Number(point.longitude.toFixed(7)) }
}
function addPoint(point) {
  if (busy.value) return
  const next = coordinate(point)
  if (!next) { message.value = '좌표 범위가 올바르지 않습니다.'; return }
  if (points.value.length >= MAX_POINTS) { message.value = `경로 점은 최대 ${MAX_POINTS}개입니다.`; return }
  points.value = [...points.value, next]
  message.value = ''
}
function movePoint({ index, point }) {
  if (busy.value) return
  const next = coordinate(point)
  if (!next || index < 0 || index >= points.value.length) return
  points.value = points.value.map((p, i) => i === index ? next : p)
}
function removePoint(index) {
  if (busy.value || index < 0 || index >= points.value.length) return
  points.value = points.value.filter((_, i) => i !== index)
  selectedIndex.value = -1
}
function clearPoints() {
  if (!busy.value && points.value.length && window.confirm('경로의 모든 점을 지울까요?')) {
    points.value = []; selectedIndex.value = -1
  }
}

// A single GPX track segment or route is accepted; disconnected segments must
// not silently become one continuous line. Do not resolve DTD/entity content.
function parseGpx(text) {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('DTD 또는 엔터티가 포함된 GPX는 사용할 수 없습니다.')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (doc.querySelector('parsererror') || doc.documentElement?.localName !== 'gpx') throw new Error('올바른 GPX XML 파일이 아닙니다.')
  const all = Array.from(doc.getElementsByTagName('*'))
  const containers = all.filter(el => el.localName === 'trkseg' || el.localName === 'rte')
  const pointElements = all.filter(el => el.localName === 'trkpt' || el.localName === 'rtept')
  if (containers.length !== 1 || pointElements.some(el => el.parentElement !== containers[0])
    || pointElements.some(el => el.localName !== (containers[0].localName === 'rte' ? 'rtept' : 'trkpt'))) {
    throw new Error('하나의 트랙 구간 또는 경로가 포함된 GPX만 가져올 수 있습니다. 여러 구간은 먼저 분리해 주세요.')
  }
  if (pointElements.length < 2 || pointElements.length > MAX_POINTS) throw new Error(`GPX 경로 점은 2~${MAX_POINTS}개여야 합니다. 점을 자동으로 줄이지 않습니다.`)
  return pointElements.map(el => {
    const lat = el.getAttribute('lat')?.trim()
    const lon = el.getAttribute('lon')?.trim()
    if (!lat || !lon || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(lat) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(lon)) throw new Error('GPX에 잘못된 좌표가 있습니다.')
    const result = coordinate({ latitude: Number(lat), longitude: Number(lon) })
    if (!result) throw new Error('GPX 좌표가 허용 범위를 벗어났습니다.')
    return result
  })
}
async function importFile(event) {
  const input = event.target
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  if (!/\.gpx$/i.test(file.name)) { message.value = 'GPX 파일을 선택해 주세요.'; return }
  if (!file.size || file.size > MAX_FILE_BYTES) { message.value = 'GPX 파일은 비어 있지 않은 2MB 이하 파일이어야 합니다.'; return }
  const version = ++readVersion
  reading.value = true
  try {
    const imported = parseGpx(await file.text())
    if (version !== readVersion) return
    if (points.value.length && !window.confirm('현재 경로 점을 가져온 GPX 점으로 교체할까요? 이 작업은 되돌릴 수 없습니다.')) return
    points.value = imported
    selectedIndex.value = -1
    message.value = `${imported.length}개 점을 가져왔습니다. 좌표는 소수점 7자리로 반올림됩니다.`
  } catch (error) {
    if (version === readVersion) message.value = error?.message || 'GPX 파일을 읽지 못했습니다.'
  } finally { if (version === readVersion) reading.value = false }
}
function save() {
  if (busy.value) return
  const trimmed = title.value.trim()
  if (!trimmed || trimmed.length > 120) { message.value = '제목은 공백을 제외하고 1~120자로 입력해 주세요.'; return }
  if (memo.value.length > 500) { message.value = '메모는 500자 이내로 입력해 주세요.'; return }
  if (recordDate.value && (!/^\d{4}-\d{2}-\d{2}$/.test(recordDate.value) || Number.isNaN(Date.parse(`${recordDate.value}T00:00:00Z`)) || new Date(`${recordDate.value}T00:00:00Z`).toISOString().slice(0, 10) !== recordDate.value)) { message.value = '올바른 날짜를 선택해 주세요.'; return }
  if (!/^#[0-9a-f]{6}$/i.test(lineColor.value)) { message.value = '올바른 색상을 선택해 주세요.'; return }
  if (points.value.length < 2 || points.value.length > MAX_POINTS || !points.value.every(validPoint)) { message.value = `유효한 경로 점을 2~${MAX_POINTS}개 선택해 주세요.`; return }
  // Reject precision loss in initial data rather than silently rounding it on save.
  if (points.value.some(p => coordinate(p).latitude !== p.latitude || coordinate(p).longitude !== p.longitude)) { message.value = '기존 좌표가 소수점 7자리를 초과합니다. 손실 방지를 위해 저장하지 않았습니다.'; return }
  message.value = ''
  emit('save', { title: trimmed, recordDate: recordDate.value || null, memo: memo.value, lineColor: lineColor.value.toUpperCase(), points: points.value.map(p => ({ ...p })) })
}
function cancel() {
  if (busy.value) return
  if (!dirty.value || window.confirm('변경한 내용을 버리고 취소할까요?')) emit('cancel')
}
</script>

<template>
  <section class="route-editor" aria-label="내 경로 편집">
    <div class="route-editor__head">
      <label class="route-editor__title">제목 <input v-model="title" form="route-editor-form" :disabled="busy" maxlength="120" required autocomplete="off" placeholder="경로 제목"></label>
      <div class="route-editor__actions route-editor__submit">
        <button type="submit" form="route-editor-form" :disabled="busy">{{ saving ? '저장 중…' : '저장' }}</button>
        <button type="button" :disabled="busy" @click="cancel">취소</button>
      </div>
      <p v-if="message" class="route-editor__message" role="status">{{ message }}</p>
    </div>
    <div class="route-editor__map">
      <TravelMapPanel compact-toolbar :draft-path="points" :draft-path-color-hex="lineColor" :enable-draw-route="!busy" :enable-pick-location="false" :draggable-draft-path="!busy" :highlighted-draft-index="selectedIndex" :show-draft-point-markers="points.length <= 200" hint-title="경로 그리기" hint-text="지도를 눌러 점을 추가하세요. 점을 눌러 선택하거나 드래그해 이동할 수 있습니다." @pick-route-point="addPoint" @move-draft-point="movePoint" @select-draft-point="selectedIndex = $event" />
      <p>{{ phone ? '지도를 눌러 점 추가 · 점을 눌러 선택·이동.' : '지도에서 점을 차례대로 찍어 선을 만드세요.' }} {{ points.length }} / {{ MAX_POINTS }}개</p>
      <p v-if="points.length > 200">점이 많아 마커를 숨겼습니다. 마지막 점 삭제는 가능합니다.</p>
      <div class="route-editor__actions route-editor__points">
        <button type="button" :disabled="busy || !points.length" @click="removePoint(points.length - 1)">마지막 점 삭제</button>
        <button type="button" :disabled="busy || selectedIndex < 0" @click="removePoint(selectedIndex)">선택한 점 삭제</button>
        <button type="button" :disabled="busy || !points.length" @click="clearPoints">전체 점 지우기</button>
      </div>
    </div>
    <form id="route-editor-form" class="route-editor__form" @submit.prevent="save">
      <details class="route-editor__group" :open="!phone || metaOpen" @toggle="phone && (metaOpen = $event.target.open)">
        <summary>날짜·메모·색상</summary>
        <label>날짜 (선택) <input v-model="recordDate" :disabled="busy" type="date"></label>
        <label>메모 (선택) <textarea v-model="memo" :disabled="busy" maxlength="500" rows="4" placeholder="메모를 입력하세요"></textarea></label>
        <label>경로 색상 <input v-model="lineColor" :disabled="busy" type="color"></label>
      </details>
      <details class="route-editor__group" :open="!phone || gpxOpen" @toggle="phone && (gpxOpen = $event.target.open)">
        <summary>GPX 가져오기</summary>
        <label>GPX 가져오기 <input type="file" accept=".gpx,application/gpx+xml" :disabled="busy" @change="importFile"></label>
        <p>2MB 이하, 단일 경로 또는 단일 트랙 구간, 최대 1,000점. 기존 점을 교체하며 원본 파일은 저장하지 않습니다.</p>
      </details>
    </form>
  </section>
</template>

<style scoped>
/* Wide: map on the left; title, the other fields and the save buttons stacked on the right. */
.route-editor { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(260px, 1fr); grid-template-rows: auto auto auto 1fr; grid-template-areas: "map title" "map form" "map message" "map submit" ; column-gap: 1rem; row-gap: .8rem; min-width: 0; align-content: start; }
.route-editor__head { display: contents; }
.route-editor__title { grid-area: title; min-width: 0; }
.route-editor__message { grid-area: message; }
.route-editor__submit { grid-area: submit; align-self: start; }
.route-editor__map { grid-area: map; min-width: 0; }
.route-editor__form { grid-area: form; min-width: 0; display: flex; flex-direction: column; gap: .8rem; }
.route-editor__group { display: flex; flex-direction: column; min-width: 0; }
.route-editor__group > summary { display: none; }
.route-editor__group > label { margin-bottom: .8rem; }
.route-editor__group > label:last-child { margin-bottom: 0; }
.route-editor label { display: grid; gap: .35rem; font-weight: 600; }
.route-editor input:not([type='color']), .route-editor textarea { box-sizing: border-box; width: 100%; min-width: 0; padding: .65rem; font: inherit; }
.route-editor input[type='color'] { width: 4rem; height: 2.75rem; }
.route-editor p { margin: .5rem 0; font-size: .875rem; line-height: 1.5; }
/* The panel's alert token stays readable on both themes. */
.route-editor p.route-editor__message { margin: 0; overflow-wrap: anywhere; font-weight: 700; }
:global(html body .app-shell .route-editor p.route-editor__message) { color: var(--route-editor-alert) !important; -webkit-text-fill-color: var(--route-editor-alert) !important; }
.route-editor { --route-editor-alert: #b42318; }
:global(html[data-theme="toss"] .route-editor) { --route-editor-alert: #ffb4ab; }
.route-editor__actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.route-editor button { min-height: 44px; padding: .55rem .8rem; cursor: pointer; }
.route-editor button:disabled { cursor: not-allowed; }
@media (max-width: 720px) {
  .route-editor { display: flex; flex-direction: column; gap: .5rem; }
  /* Title and save stay on screen while the rest scrolls. */
  .route-editor__head { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; position: sticky; top: 0; z-index: 1100; padding: .25rem 0; background: var(--panel-bg, #fff); }
  .route-editor__title { flex: 1 1 10rem; grid-template-columns: auto minmax(0, 1fr); align-items: center; }
  .route-editor__title input { min-height: 44px; }
  .route-editor__submit { flex: 0 0 auto; flex-wrap: nowrap; }
  .route-editor__head .route-editor__message { flex-basis: 100%; }
  .route-editor__map p { margin: .35rem 0; }
  .route-editor__points { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .35rem; }
  .route-editor__points button { padding: .35rem; }
  .route-editor__map :deep(.travel-map) { display: block; height: auto; }
  .route-editor__map :deep(.travel-map__toolbar) { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .35rem; margin-bottom: .35rem; inset: auto !important; }
  .route-editor__map :deep(.travel-map__stage) { height: auto !important; min-height: 0 !important; }
  .route-editor__map :deep(.travel-map__search) { flex: 1 1 0; min-width: 0; }
  .route-editor__map :deep(.travel-map__search-form) { display: flex; flex-wrap: nowrap; gap: .35rem; }
  .route-editor__map :deep(.travel-map__search-input) { flex: 1 1 0; width: 0; min-width: 0; min-height: 44px; }
  .route-editor__map :deep(.travel-map__search-button) { flex: 0 0 auto; width: auto; min-height: 44px; }
  .route-editor__map :deep(.travel-map__search-result) { min-height: 44px; }
  .route-editor__map :deep(.travel-map__canvas) { height: min(52dvh, 420px) !important; min-height: 0 !important; }
  .route-editor__map :deep(.travel-map__hint) { display: none; }
  .route-editor__group > summary { display: block; min-height: 44px; line-height: 44px; font-weight: 700; cursor: pointer; }
  .route-editor__group input[type='file'], .route-editor__group input[type='date'] { min-height: 44px; }
}
</style>
