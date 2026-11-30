<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UnifiedRecordMapCanvas from './UnifiedRecordMapCanvas.vue'
import RecordMapRouteEditor from './RecordMapRouteEditor.vue'
import TravelPhotoLightbox from './TravelPhotoLightbox.vue'
import { recordMapApi } from '../lib/recordMapApi.js'
import { fetchLayoutSetting, saveLayoutSetting, fetchTravelMyMapOverview, requestRecordMap } from '../lib/api.js'
import { HOME_DEFAULTS, HOME_SCOPE, normalizeHomePreferences, toCanvasLayers, fromCanvasLayers, buildHomeMapLayers, normalizeHomeViewport, runHomeRequest } from '../lib/recordMapHomeLayers.js'

const props = defineProps({ currentUser: { type: Object, default: null }, pendingShares: { type: Number, default: 0 } })
const emit = defineEmits(['open-places', 'open-travel', 'open-shares', 'add-place', 'add-photo', 'add-route'])
const preferences = ref({ ...HOME_DEFAULTS })
const places = ref(null), trips = ref(null), sharedTrips = ref([]), sharedLimited = ref(false)
const independentRoutes = ref([]), routeEditing = ref(false), editingRoute = ref(null), routeSaving = ref(false), routeError = ref(''), routeDirty = ref(false)
const errors = ref({}), loading = ref(false), saving = ref(false)
const fitKey = ref(0), displayMode = ref('cluster'), addOpen = ref(false)
const selectedMarkerId = ref(null), selectedPhotoId = ref(null), selectedClusterId = ref(null)
const selection = ref(null), mapElement = ref(null), mapHeight = ref(360)
const photoInput = ref(null)
const mapFullscreen = ref(false)
const viewerPhoto = ref(null), viewerPhotos = ref([])
let viewerTrigger = null
function closeViewer() {
  viewerPhoto.value = null; viewerPhotos.value = []
  const trigger = viewerTrigger; viewerTrigger = null
  nextTick(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }) })
}
function openPhotoPreview(item) {
  const url = item?.representativePhotoUrl || item?.photoUrl || item?.contentUrl
  if (!url) { openSelection(); return }
  // Resolve the displayed image itself, not an unrelated representative in an
  // aggregate containing photos from multiple sources or shares.
  const pin = data.value.photoPins.find(row => row.photoUrl === url) || item
  const photo = { ...pin, id: pin.mediaId ?? item.representativeMediaId ?? item.id, contentUrl: url }
  const focused = document.activeElement
  viewerTrigger = focused && focused !== document.body
    ? focused
    : mapElement.value?.querySelector('.travel-map-preview__open')
  viewerPhotos.value = [photo]
  viewerPhoto.value = photo
  nextTick(() => {
    document.querySelector('#unified-map-home-dialog [data-map-photo-detail="true"] [data-modal-close]')?.focus({ preventScroll: true })
  })
}
const viewport = ref(null)
const selectedCollection = ref(''), selectedTrip = ref(''), selectedSharedTrip = ref('')
defineExpose({ viewport })
let epoch = 0, preferenceRevision = 0, resizeObserver = null, sharedSequence = 0, viewportSequence = 0, viewportTimer = null
const viewportLimited = ref(false)
const canvasLayers = computed(() => toCanvasLayers(preferences.value))
const tripOptions = computed(() => {
  const list = [...(trips.value?.markers || []), ...(trips.value?.photoPins || []), ...(trips.value?.photoClusters || []), ...(trips.value?.routes || [])]
  return [...new Map(list.filter(row => row.planId != null).map(row => [String(row.planId), { id: String(row.planId), name: row.planName || `여행 ${row.planId}` }])).values()]
})
const data = computed(() => {
  const filteredPlaces = !selectedCollection.value ? places.value : { ...places.value,
    places: (places.value?.places || []).filter(row => (row.collectionIds || []).some(id => String(id) === selectedCollection.value)) }
  const filteredTrips = !selectedTrip.value ? trips.value : Object.fromEntries(['markers', 'photoPins', 'photoClusters', 'routes'].map(key => [key, (trips.value?.[key] || []).filter(row => String(row.planId) === selectedTrip.value)]))
  const filteredShared = selectedSharedTrip.value ? sharedTrips.value.filter(row => String(row.shareId) === selectedSharedTrip.value) : sharedTrips.value
  const result = buildHomeMapLayers(filteredPlaces, filteredTrips, preferences.value, { items: filteredShared })
  if (preferences.value.myPlaces) result.routes.push(...independentRoutes.value.map(route => ({ ...route, sourceId: route.id, id: `independent:${route.id}`, sourceLayer: 'independent', lineColorHex: route.lineColor })))
  return result
})
const errorText = computed(() => Object.values(errors.value).filter(Boolean).join(' '))
function clearSelection() { selectedMarkerId.value = null; selectedPhotoId.value = null; selectedClusterId.value = null; selection.value = null }
function selectItem(kind, item) {
  if (!item || !['myPlaces', 'myTrips', 'independent', 'sharedTrips'].includes(item.sourceLayer)) return
  clearSelection()
  selection.value = { kind, item }
  if (kind === 'marker') selectedMarkerId.value = item.markerId ?? item.id
  if (kind === 'photo') selectedPhotoId.value = item.mediaId
  if (kind === 'cluster') selectedClusterId.value = item.id
}
function openSelection() {
  if (!selection.value) return
  const { kind, item } = selection.value
  if (item.sourceLayer === 'independent') { editingRoute.value = item; routeError.value = ''; routeEditing.value = true; return }
  if (item.sourceLayer === 'sharedTrips') { emit('open-shares', { shareId: item.shareId }); return }
  const target = { kind, sourceLayer: item.sourceLayer, id: item.sourceId ?? item.sourceMediaId ?? null,
    placeId: item.recordMapPlaceId ?? null, recordId: item.sourceRecordId ?? item.sourceRepresentativeRecordId ?? item.recordId ?? null,
    mediaId: item.sourceMediaId ?? null, clusterId: item.sourceClusterId ?? null, planId: item.planId ?? null }
  emit(item.sourceLayer === 'myPlaces' ? 'open-places' : 'open-travel', target)
}
function resizeMap() {
  if (!mapElement.value) return
  const documentTop = mapElement.value.getBoundingClientRect().top + window.scrollY
  mapHeight.value = Math.max(200, Math.floor(window.innerHeight - documentTop - 8))
}
function setLayers(value) { preferenceRevision++; preferences.value = fromCanvasLayers(value); clearSelection() }
function setError(key, value) { errors.value = { ...errors.value, [key]: value } }
function validUser(user) { return /^(?:[1-9]\d*)$/.test(String(user?.id ?? '')) }
function selectPhotos(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (files.length) emit('add-photo', files)
}

async function initialize(user) {
  closeViewer()
  const session = ++epoch
  preferenceRevision++
  preferences.value = { ...HOME_DEFAULTS }; displayMode.value = 'cluster'; selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''; places.value = null; trips.value = null; independentRoutes.value = []; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); viewportLimited.value = false; sharedTrips.value = []; sharedLimited.value = false; routeEditing.value = false; routeDirty.value = false
  errors.value = {}; loading.value = false; saving.value = false; addOpen.value = false; viewport.value = null; clearSelection()
  if (!validUser(user)) return
  loading.value = true
  const initialRevision = preferenceRevision
  const pref = fetchLayoutSetting(HOME_SCOPE).then(result => {
    if (session !== epoch || preferenceRevision !== initialRevision) return
    if (result?.scope === HOME_SCOPE && result.version === 1) {
      preferences.value = normalizeHomePreferences(result.payload)
      if (['cluster', 'pin'].includes(result.payload?.displayMode)) displayMode.value = result.payload.displayMode
      if (typeof result.payload?.selectedCollection === 'string') selectedCollection.value = result.payload.selectedCollection
      if (typeof result.payload?.selectedTrip === 'string') selectedTrip.value = result.payload.selectedTrip
      if (typeof result.payload?.selectedSharedTrip === 'string') selectedSharedTrip.value = result.payload.selectedSharedTrip
    }
  }).catch(() => { if (session === epoch) setError('settings', '기본 표시 설정을 불러오지 못했습니다.') })
  const load = (key, request, assign) => runHomeRequest(request, () => session === epoch, assign,
    () => setError(key, key === 'places' ? '내 장소를 불러오지 못했습니다.' : key === 'routes' ? '독립 경로를 불러오지 못했습니다.' : '내 여행을 불러오지 못했습니다.'))
  await Promise.all([pref, load('places', () => recordMapApi.map({ state: 'ALL' }), value => { places.value = value }),
    load('trips', fetchTravelMyMapOverview, value => { trips.value = value }),
    load('routes', () => requestRecordMap('/routes'), value => { independentRoutes.value = Array.isArray(value) ? value : [] })])
  if (session !== epoch) return
  loading.value = false
  // Only initial load requests a fit; layer toggles and late individual responses do not.
  fitKey.value++
  nextTick(() => scheduleViewport())
}

function scheduleViewport() {
  const seq = ++viewportSequence
  clearTimeout(viewportTimer)
  if (!viewport.value || !preferences.value.myPlaces || loading.value) return
  const bounds = { ...viewport.value }, session = epoch
  viewportTimer = setTimeout(async () => {
    const placesById = new Map(), visitsById = new Map()
    let metadata = null, limited = false
    try {
      for (let page = 0; page < 50; page++) {
        if (seq !== viewportSequence || session !== epoch) return
        const params = new URLSearchParams({ south: bounds.south, west: bounds.west, north: bounds.north, east: bounds.east, page, size: 100 })
        const result = await requestRecordMap(`/viewport?${params}`)
        if (seq !== viewportSequence || session !== epoch) return
        metadata = result
        for (const row of result.places || []) placesById.set(String(row.id), row)
        for (const row of result.visits || []) visitsById.set(String(row.id), row)
        limited ||= Boolean(result.visitsLimited)
        if (page + 1 >= Number(result.totalPages || 0)) break
        if (page === 49) limited = true
      }
      if (!metadata || seq !== viewportSequence || session !== epoch) return
      places.value = { ...metadata, places: [...placesById.values()], visits: [...visitsById.values()], placesLimited: limited, visitsLimited: limited }
      viewportLimited.value = limited; setError('places', '')
    } catch {
      if (seq === viewportSequence && session === epoch) setError('places', '장소 범위를 불러오지 못했습니다. 지도를 이동하거나 다시 열어 주세요.')
    }
  }, 180)
}

async function refreshShared() {
  if (viewerPhoto.value?.sourceLayer === 'sharedTrips') closeViewer()
  const sequence = ++sharedSequence, session = epoch
  sharedTrips.value = []; sharedLimited.value = false; setError('shared', '')
  if (selection.value?.item?.sourceLayer === 'sharedTrips') clearSelection()
  if (!preferences.value.sharedTrips || !validUser(props.currentUser)) return
  const items = []
  try {
    for (let page = 0; page < 20; page++) {
      if (sequence !== sharedSequence || session !== epoch || !preferences.value.sharedTrips) return
      const result = await requestRecordMap(`/home/shared-trips?page=${page}&size=5`)
      if (sequence !== sharedSequence || session !== epoch || !preferences.value.sharedTrips) return
      items.push(...(Array.isArray(result.items) ? result.items : []))
      sharedLimited.value ||= Boolean(result.paginationTruncated || (result.items || []).some(item => item.routesTruncated || item.recordsTruncated || item.photosTruncated || item.routes?.some(route => route.pointsTruncated || route.reducedSnapshot)))
      if (!result.hasNext) break
      if (page === 19) sharedLimited.value = true
    }
    sharedTrips.value = items
  } catch {
    if (sequence === sharedSequence && session === epoch) { sharedTrips.value = []; setError('shared', '공유 여행을 불러오지 못했습니다. 공유 권한을 확인해 주세요.') }
  }
}
function revalidateShared() { if (preferences.value.sharedTrips) refreshShared() }

async function saveRoute(payload) {
  if (routeSaving.value) return
  const session = epoch, id = editingRoute.value?.sourceId
  routeSaving.value = true; routeError.value = ''
  try {
    const result = await requestRecordMap(id ? `/routes/${encodeURIComponent(id)}` : '/routes', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) })
    if (session !== epoch) return
    independentRoutes.value = [result, ...independentRoutes.value.filter(row => String(row.id) !== String(result.id))]
    routeEditing.value = false; routeDirty.value = false; editingRoute.value = null; clearSelection()
  } catch (error) { if (session === epoch) routeError.value = error.message || '경로를 저장하지 못했습니다.' }
  finally { if (session === epoch) routeSaving.value = false }
}
async function deleteRoute() {
  const id = selection.value?.item?.sourceId
  if (!id || routeSaving.value || !window.confirm('이 독립 경로를 삭제할까요?')) return
  const session = epoch
  routeSaving.value = true; setError('routes', '')
  try {
    await requestRecordMap(`/routes/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (session === epoch) { independentRoutes.value = independentRoutes.value.filter(row => String(row.id) !== String(id)); clearSelection() }
  } catch (error) { if (session === epoch) setError('routes', error.message || '경로를 삭제하지 못했습니다.') }
  finally { if (session === epoch) routeSaving.value = false }
}
watch(routeDirty, value => window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: value, message: '작성 중인 경로를 저장하지 않고 나갈까요?' } })))
watch(() => preferences.value.sharedTrips, refreshShared)
watch(() => [preferences.value.myPlaces, preferences.value.myTrips, preferences.value.sharedTrips], () => {
  if (viewerPhoto.value && !preferences.value[viewerPhoto.value.sourceLayer]) closeViewer()
})
watch([viewport, () => preferences.value.myPlaces], scheduleViewport)

async function saveDefaults() {
  if (!validUser(props.currentUser) || saving.value) return
  preferenceRevision++
  const session = epoch, payload = { ...normalizeHomePreferences(preferences.value), displayMode: displayMode.value,
    selectedCollection: selectedCollection.value, selectedTrip: selectedTrip.value, selectedSharedTrip: selectedSharedTrip.value }
  saving.value = true; setError('save', '')
  try { await saveLayoutSetting(HOME_SCOPE, payload, 1) }
  catch { if (session === epoch) setError('save', '기본 표시 설정을 저장하지 못했습니다.') }
  finally { if (session === epoch) saving.value = false }
}
watch([() => props.currentUser, () => props.currentUser?.id], ([user]) => { initialize(user); nextTick(() => { resizeMap(); if (mapElement.value?.parentElement) resizeObserver?.observe(mapElement.value.parentElement) }) }, { immediate: true, flush: 'sync' })
watch([addOpen, selection, () => places.value?.placesLimited, () => places.value?.visitsLimited, () => preferences.value.sharedTrips], async () => { await nextTick(); resizeMap() })
onMounted(() => { resizeMap(); window.addEventListener('resize', resizeMap); window.addEventListener('focus', revalidateShared); window.addEventListener('record-shares-changed', revalidateShared); if (typeof ResizeObserver !== 'undefined') { resizeObserver = new ResizeObserver(resizeMap); if (mapElement.value?.parentElement) resizeObserver.observe(mapElement.value.parentElement) } })
onBeforeUnmount(() => { epoch++; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); window.removeEventListener('resize', resizeMap); window.removeEventListener('focus', revalidateShared); window.removeEventListener('record-shares-changed', revalidateShared); resizeObserver?.disconnect(); window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: false } })) })
</script>

<template>
  <section class="record-map-home" aria-label="통합 기록 지도">
    <nav v-show="!mapFullscreen" class="record-map-home__nav" aria-label="기록 관리">
      <button type="button" @click="emit('open-places')">장소 관리</button>
      <button type="button" @click="emit('open-travel')">여행 관리</button>
      <button type="button" @click="emit('open-shares')">공유받은 여행<span v-if="pendingShares" class="record-share-badge" :aria-label="`승인 대기 ${pendingShares}건`">{{ pendingShares }}</span></button>
    </nav>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-controls">
    <div v-if="addOpen" class="record-map-home__add" aria-label="추가 메뉴">
      <button type="button" @click="addOpen = false; emit('add-place')">장소 추가</button>
      <button type="button" @click="photoInput?.click()">사진 추가</button>
      <input ref="photoInput" type="file" accept="image/*" multiple hidden @change="selectPhotos" />
      <button type="button" @click="addOpen = false; editingRoute = null; routeError = ''; routeEditing = true">경로 추가</button>
    </div>
    </Teleport>
    <p v-if="preferences.sharedTrips && sharedLimited" role="status">공유 여행이 많거나 경로가 길어 일부만 표시됩니다. 전체 내용은 공유받은 여행에서 확인하세요.</p>
    <div v-if="preferences.myPlaces && (places?.placesLimited || places?.visitsLimited)" role="status">
      <p v-if="places.placesLimited || viewportLimited">현재 지도 범위에 표시할 장소 또는 방문 기록이 많아 일부만 표시됩니다. 확대하거나 장소 상세에서 확인하세요.</p>
    </div>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-controls">
    <div v-if="selection" class="record-map-home__selection" data-map-selection-controls role="region" aria-label="선택한 지도 항목">
      <span>{{ selection.item.title || selection.item.placeName || '선택한 기록' }}</span>
      <button type="button" @click="openSelection">상세 보기 및 관리</button>
      <button v-if="selection.item.sourceLayer === 'independent'" type="button" :disabled="routeSaving" @click="deleteRoute">경로 삭제</button>
      <button type="button" @click="clearSelection">닫기</button>
    </div>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog">
      <TravelPhotoLightbox v-if="viewerPhoto" :photo="viewerPhoto" :photos="viewerPhotos" @close="closeViewer" @select-photo="viewerPhoto = $event" />
    </Teleport>
    <Teleport defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
    <div v-if="routeEditing" class="travel-modal" role="dialog" aria-modal="true" aria-label="지도 경로 편집">
      <section class="travel-modal__dialog record-map-home__editor">
        <p v-if="routeError" class="feedback feedback--error" role="alert">{{ routeError }}</p>
        <RecordMapRouteEditor :initial-route="editingRoute" :saving="routeSaving" @dirty-change="routeDirty = $event" @save="saveRoute" @cancel="routeEditing = false; routeDirty = false; editingRoute = null" />
      </section>
    </div>
    </Teleport>
    <div v-if="currentUser && validUser(currentUser)" ref="mapElement" class="record-map-home__map" :style="{ height: `${mapHeight}px` }">
      <UnifiedRecordMapCanvas v-bind="data" :layers="canvasLayers" :loading="loading" :error="errorText"
        :saving-defaults="saving" :display-mode="displayMode" :fit-request-key="fitKey"
        :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
        @update:layers="setLayers" @save-defaults="saveDefaults" @add="addOpen = !addOpen"
        @update:display-mode="preferenceRevision++; displayMode = $event" @clear-selection="clearSelection"
        @select-marker="selectItem('marker', $event)" @select-photo-pin="selectItem('photo', $event)"
        @select-cluster="selectItem('cluster', $event)" @select-route="selectItem('route', $event)"
        @preview-cluster="openPhotoPreview"
        @fullscreen-change="mapFullscreen = $event"
        @viewport-change="viewport = normalizeHomeViewport($event)">
        <template #filters>
          <label v-if="preferences.myPlaces">장소 모음<select v-model="selectedCollection" @change="preferenceRevision++; clearSelection()"><option value="">모든 모음</option><option v-for="item in places?.collections || []" :key="item.id" :value="String(item.id)">{{ item.name }}</option></select></label>
          <label v-if="preferences.myTrips">내 여행 선택<select v-model="selectedTrip" @change="preferenceRevision++; clearSelection()"><option value="">모든 여행</option><option v-for="item in tripOptions" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
          <label v-if="preferences.sharedTrips">공유 여행 선택<select v-model="selectedSharedTrip" @change="preferenceRevision++; clearSelection()"><option value="">모든 공유 여행</option><option v-for="item in sharedTrips" :key="item.shareId" :value="String(item.shareId)">{{ item.name }}</option></select></label>
        </template>
      </UnifiedRecordMapCanvas>
    </div>
  </section>
</template>

<style scoped>
.record-map-home { width: 100%; min-width: 0; }
.record-map-home__nav, .record-map-home__add, .record-map-home__selection { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; }
.record-map-home__nav, .record-map-home__add, .record-map-home__selection { position: relative; z-index: 1101; }
.record-map-home__add, .record-map-home__selection { pointer-events: auto; background: var(--panel-bg, #fff); color: var(--text, #17202a); border-radius: 6px; padding: 8px; }
.record-map-home__nav button, .record-map-home__add button, .record-map-home__selection button { min-height: 44px; padding: 8px 12px; }
.record-map-home__map { width: 100%; min-width: 0; }
.record-map-home__editor { width: min(96vw, 75rem); max-height: 94dvh; overflow: auto; }
</style>
