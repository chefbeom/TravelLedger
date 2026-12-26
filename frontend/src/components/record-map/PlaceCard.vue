<script setup>
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import MapSheet from './MapSheet.vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { travelMapRouteSummary } from '../../lib/travelMapDetails.js'
import { formatDate } from '../../lib/uiFormat.js'
import { buildThumbnailUrl, THUMBNAIL_VARIANTS } from '../../lib/mediaPreview.js'

// 지도에서 고른 것 하나의 카드. 동작은 모두 부모에게 알리기만 한다.
const props = defineProps({
  item: { type: Object, required: true },
  kind: { type: String, default: 'marker', validator: value => ['marker', 'photo', 'cluster', 'route', 'place', 'trip'].includes(value) },
  activeMaps: { type: Array, default: () => [] },
  busy: { type: Boolean, default: false },
  // 여행 보기의 여행 기록: `사진 추가`. `여행 보기`는 그 여행 말고도 보일 때만 남긴다.
  canAddPhotos: { type: Boolean, default: false },
  showTripFocus: { type: Boolean, default: true },
})
const emit = defineEmits(['details', 'photos', 'add-photos', 'add-to-map', 'create-map', 'focus', 'play', 'delete-route', 'record-visit', 'close'])

const id = useId()
const title = ref(null), mapsBox = ref(null), addButton = ref(null), photosButton = ref(null)
const mapsOpen = ref(false)
let popEscape = null

const category = computed(() => {
  const layer = props.item.sourceLayer
  if (layer === 'sharedTrips') return 'shared'
  if (props.kind === 'route') return layer === 'myTrips' || (!layer && props.item.planId != null) ? 'trip-route' : 'own-route'
  if (layer === 'myPlaces' || (!layer && props.kind === 'place')) return 'place'
  return 'trip'
})
const thumbnail = computed(() => {
  const url = props.item.representativePhotoUrl || props.item.photoUrl || props.item.thumbnail
  return url ? buildThumbnailUrl(url, THUMBNAIL_VARIANTS.mini) : ''
})
const hasPhotos = computed(() => Boolean(thumbnail.value) || ['photo', 'cluster'].includes(props.kind) || Number(props.item.photoCount) > 0)
const name = computed(() => {
  const item = props.item
  // 내 장소의 마커·사진 제목에는 상태나 방문 제목이 붙으므로 장소 이름을 쓴다.
  const own = category.value === 'place' ? item.placeName || item.name : ''
  return own || item.title || item.placeName || item.name || '선택한 기록'
})
const meta = computed(() => {
  const item = props.item
  const date = value => value && formatDate(value)
  let parts
  if (props.kind === 'route') {
    parts = [category.value === 'own-route' ? '내 경로' : item.planName, date(item.routeDate || item.recordDate), travelMapRouteSummary(item)]
  } else if (category.value === 'place') {
    const count = Number(item.memoryCount ?? item.visitCount) || 0
    const wanted = item.visited === false || String(item.title || '').endsWith('가고 싶은 곳')
    parts = [item.region || item.country, count ? `방문 ${count}회` : wanted ? '가고 싶은 곳' : '방문한 곳']
  } else if (props.kind === 'trip') {
    parts = [item.secondary]
  } else {
    parts = [item.planName, item.region || item.country, date(item.memoryDate)]
  }
  return parts.filter(Boolean).join(' · ')
})

const layer = computed(() => {
  if (category.value === 'place') {
    const source = props.item.recordMapPlaceId ?? (props.kind === 'place' ? props.item.id : null)
    return source == null ? null : { type: 'PLACE', sourceId: String(source) }
  }
  if (category.value === 'own-route') {
    const source = props.item.sourceId ?? props.item.id
    return source == null ? null : { type: 'INDEPENDENT_ROUTE', sourceId: String(source) }
  }
  return null
})
const contains = map => Boolean(layer.value) && (map.layers || []).some(row => row.type === layer.value.type && String(row.sourceId) === layer.value.sourceId)

const actions = computed(() => {
  const item = props.item
  const details = { label: '자세히', event: 'details' }
  const photos = hasPhotos.value && { label: '사진', event: 'photos' }
  const showOnMap = (item.points?.length ?? 0) >= 2 && { label: '지도에서 보기', event: 'focus' }
  const addToMap = layer.value && { label: '지도에 담기', event: 'maps' }
  const addPhotos = props.canAddPhotos && { label: '사진 추가', event: 'add-photos' }
  return ({
    place: [details, photos, { label: '방문 기록', event: 'record-visit' }, addToMap],
    trip: [details, photos, addPhotos, props.showTripFocus && { label: '여행 보기', event: 'focus' }],
    'trip-route': [showOnMap, item.planId != null && { label: '여정 재생', event: 'play' }, details],
    'own-route': [showOnMap, details, { label: '경로 삭제', event: 'delete-route', disabled: props.busy }, addToMap],
    shared: [details],
  })[category.value].filter(Boolean)
})

function closeMaps(refocus = false) {
  if (!mapsOpen.value) return
  mapsOpen.value = false
  popEscape?.(); popEscape = null
  if (refocus) nextTick(() => addButton.value?.focus({ preventScroll: true }))
}
function toggleMaps() {
  if (mapsOpen.value) { closeMaps(); return }
  mapsOpen.value = true
  popEscape = pushEscape(() => closeMaps(true))
  nextTick(() => mapsBox.value?.querySelector('button:not(:disabled)')?.focus({ preventScroll: true }))
}
function run(action, event) {
  if (action.event === 'maps') { toggleMaps(); return }
  // Safari는 누른 버튼에 초점을 주지 않는다. 파일 선택창과 뒤의 대화상자가 여기로 돌아온다.
  if (action.event === 'add-photos') event.currentTarget.focus({ preventScroll: true })
  emit(action.event)
}
function addTo(map) {
  closeMaps(true)
  emit('add-to-map', map.id)
}
function createMap() {
  closeMaps(true)
  emit('create-map')
}
const setActionButton = (element, action) => {
  if (action.event === 'maps') addButton.value = element
  if (action.event === 'photos') photosButton.value = element
}

// 다른 것을 고르면 펼친 지도 목록은 접는다. 새로고침으로 객체만 바뀐 경우는 그대로 둔다.
watch(() => `${props.kind}:${props.item.sourceLayer}:${props.item.mediaId ?? props.item.id}`, () => closeMaps())
onBeforeUnmount(() => closeMaps())

defineExpose({
  focus: () => title.value?.focus({ preventScroll: true }),
  focusPhotos: () => (photosButton.value || title.value)?.focus({ preventScroll: true }),
})
</script>

<template>
  <MapSheet class="map-item-card" label="선택한 지도 항목" data-map-selection-controls @close="emit('close')">
    <template #header>
      <div class="map-item-card-head">
        <img v-if="thumbnail" class="map-item-card-thumb" :src="thumbnail" alt="">
        <h2 ref="title" class="map-item-card-title" tabindex="-1" :title="name">{{ name }}</h2>
      </div>
    </template>

    <p v-if="meta" class="map-item-card-meta">{{ meta }}</p>
    <div v-show="mapsOpen" :id="`${id}-maps`" ref="mapsBox" class="map-item-card-maps" role="group" aria-label="담을 지도">
      <ul v-if="activeMaps.length" class="map-item-card-map-list">
        <li v-for="map in activeMaps" :key="map.id">
          <button type="button" class="map-item-card-map" :disabled="busy || contains(map)" @click="addTo(map)">
            <span class="map-item-card-map-name">{{ map.name }}</span>
            <span v-if="contains(map)" class="map-item-card-map-state">담김</span>
          </button>
        </li>
      </ul>
      <template v-else>
        <p class="map-item-card-meta">아직 만든 지도가 없습니다.</p>
        <button type="button" class="map-item-card-map" :disabled="busy" @click="createMap">새 지도 만들기</button>
      </template>
    </div>

    <template #footer>
      <div class="map-item-card-actions" :class="{ 'map-item-card-actions--three': canAddPhotos }">
        <button v-for="(action, index) in actions" :key="action.event" :ref="element => setActionButton(element, action)" type="button"
          class="map-item-card-action" :class="{ 'map-item-card-action--primary': index === 0, 'map-item-card-action--danger': action.event === 'delete-route' }"
          :disabled="action.disabled" :aria-expanded="action.event === 'maps' ? mapsOpen : null" :aria-controls="action.event === 'maps' ? `${id}-maps` : null"
          @click="run(action, $event)">{{ action.label }}</button>
      </div>
    </template>
  </MapSheet>
</template>

<style>
/* A heading that only receives focus from code is not a control. */
html body .app-shell .map-item-card h2.map-item-card-title:focus { outline: none !important; box-shadow: none !important; }
/* `place-card-`는 새 장소 카드(PlaceQuickCard)가 쓰므로 이 카드는 `map-item-card-`를 쓴다. */
.map-item-card-head { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 4px 0; }
.map-item-card-thumb { flex: 0 0 48px; width: 48px; height: 48px; object-fit: cover; border: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .map-item-card h2.map-item-card-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; flex: 1 1 auto; min-width: 0; margin: 0; overflow: hidden; font-size: 1rem; font-weight: 700; line-height: 1.4; overflow-wrap: anywhere;
  color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; }
html body .app-shell .map-item-card p.map-item-card-meta { margin: 0; font-size: .875rem; line-height: 1.5; overflow-wrap: anywhere;
  color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
.map-item-card-maps { display: grid; gap: 6px; margin-top: 8px; }
html body .app-shell .map-item-card ul.map-item-card-map-list { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.map-item-card-map-list li { margin: 0; padding: 0; }
.map-item-card-actions { display: flex; flex-wrap: wrap; gap: 8px; }
html body .app-shell .map-item-card.map-sheet button:is(.map-item-card-action, .map-item-card-map):not(#_) { box-sizing: border-box; min-height: 44px; margin: 0; padding: 8px 12px; font: inherit; font-size: .875rem; box-shadow: none !important; text-shadow: none !important; cursor: pointer;
  border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; background: transparent !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .map-item-card.map-sheet button.map-item-card-action:not(#_) { flex: 1 1 auto; font-weight: 700; white-space: nowrap; }
/* 한 줄에 세 개까지. */
html body .app-shell .map-item-card.map-sheet .map-item-card-actions--three button.map-item-card-action:not(#_) { flex: 1 1 28%; padding-inline: 6px; }
html body .app-shell .map-item-card.map-sheet button.map-item-card-action--primary:not(#_) { border-color: var(--rm-accent, #3a5a40) !important; background: var(--rm-accent, #3a5a40) !important; color: var(--rm-accent-contrast, #fff) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #fff) !important; }
html body .app-shell .map-item-card.map-sheet button.map-item-card-action--danger:not(#_) { color: var(--rm-danger-text, #a3402c) !important; -webkit-text-fill-color: var(--rm-danger-text, #a3402c) !important; }
:root[data-theme='toss'] body .app-shell .map-item-card.map-sheet button.map-item-card-action--danger:not(#_) { color: #f09a8b !important; -webkit-text-fill-color: #f09a8b !important; }
html body .app-shell .map-item-card.map-sheet button.map-item-card-map:not(#_) { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; text-align: left; }
.map-item-card-map-name { min-width: 0; overflow-wrap: anywhere; }
html body .app-shell .map-item-card span:is(.map-item-card-map-name, .map-item-card-map-state):not(#_) { color: inherit !important; -webkit-text-fill-color: currentColor !important; }
.map-item-card-map-state { flex: 0 0 auto; font-weight: 700; }
html body .app-shell .map-item-card.map-sheet button:is(.map-item-card-action, .map-item-card-map):disabled { opacity: .65; cursor: default; }
/* 휴대폰 카드는 낮으므로 긴 이름은 두 줄까지만 보이고 지도 목록에 자리를 남긴다. */
@media (max-width: 760px) { html body .app-shell .map-item-card h2.map-item-card-title { -webkit-line-clamp: 2; line-clamp: 2; } }
</style>
