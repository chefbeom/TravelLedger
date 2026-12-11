<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UnifiedRecordMapCanvas from './UnifiedRecordMapCanvas.vue'
import RecordMapRouteEditor from './RecordMapRouteEditor.vue'
import TravelPhotoLightbox from './TravelPhotoLightbox.vue'
import PersonalRecordMapsPanel from './record-map/PersonalRecordMapsPanel.vue'
import { usePersonalRecordMaps, filterPersonalMap } from '../lib/personalRecordMaps.js'
import { recordMapApi } from '../lib/recordMapApi.js'
import { fetchLayoutSetting, saveLayoutSetting, fetchTravelMyMapOverview, fetchTravelMyMapPhotoCluster, fetchTravelPortfolio, fetchCalendarPlaceSource, requestRecordMap } from '../lib/api.js'
import { normalizeTravelMapPhoto, travelMapRouteSummary } from '../lib/travelMapDetails.js'
import { formatDate } from '../lib/uiFormat.js'
import { HOME_DEFAULTS, HOME_SCOPE, normalizeHomePreferences, toCanvasLayers, fromCanvasLayers, buildHomeMapLayers, normalizeHomeViewport, runHomeRequest } from '../lib/recordMapHomeLayers.js'

const props = defineProps({ currentUser: { type: Object, default: null }, pendingShares: { type: Number, default: 0 }, picking: Boolean, dockOpen: Boolean })
const emit = defineEmits(['open-places', 'open-travel', 'open-shares', 'add-place', 'add-photo', 'add-route', 'start-pick', 'cancel-pick', 'pick-location', 'travel-action', 'advanced-playback'])
const preferences = ref({ ...HOME_DEFAULTS })
const viewPreset = ref('all')
const viewPresets = ['all', 'routes', 'cluster', 'pin', 'places']
const showPlaces = computed(() => viewPreset.value === 'places' || (viewPreset.value !== 'routes' && preferences.value.myPlaces))
const places = ref(null), trips = ref(null), sharedTrips = ref([]), sharedLimited = ref(false)
const travelPlans = ref([])
const personalOpen = ref(false), hydrated = ref({ places: [], visits: [] })
const catalog = computed(() => ({ PLACE: [...new Map([...(overviewPlaces?.places || []), ...(places.value?.places || []), ...hydrated.value.places].map(row => [String(row.id), row])).values()], COLLECTION: overviewPlaces?.collections || places.value?.collections || [], TRAVEL_PLAN: travelPlans.value, INDEPENDENT_ROUTE: independentRoutes.value }))
const personal = usePersonalRecordMaps({ getCatalog: () => catalog.value })
const { maps: personalMaps, selectedMapId: personalMapId, busy: personalBusy, error: personalError, notice: personalNotice } = personal
const selectedPersonalMap = computed(() => personalMaps.value.find(row => String(row.id) === String(personalMapId.value)) || null)
const personalFilter = computed(() => filterPersonalMap(selectedPersonalMap.value, catalog.value))
const quickAdd = computed(() => {
  const item = selection.value?.item
  if (item?.sourceLayer === 'myPlaces' && item.recordMapPlaceId != null) return { type: 'PLACE', sourceId: String(item.recordMapPlaceId) }
  if (item?.sourceLayer === 'myTrips' && item.planId != null) return { type: 'TRAVEL_PLAN', sourceId: String(item.planId) }
  if (item?.sourceLayer === 'independent' && item.sourceId != null) return { type: 'INDEPENDENT_ROUTE', sourceId: String(item.sourceId) }
  return null
})
let hydrationSequence = 0
let overviewPlaces = null
const independentRoutes = ref([]), routeEditing = ref(false), editingRoute = ref(null), routeSaving = ref(false), routeError = ref(''), routeDirty = ref(false)
const errors = ref({}), loading = ref(false), saving = ref(false)
const fitKey = ref(0), displayMode = ref('cluster'), addOpen = ref(false)
const effectiveDisplayMode = computed(() => ['pin', 'cluster'].includes(viewPreset.value) ? viewPreset.value : displayMode.value)
const selectedMarkerId = ref(null), selectedPhotoId = ref(null), selectedClusterId = ref(null)
const selection = ref(null), mapElement = ref(null), mapHeight = ref(360)
const photoInput = ref(null)
const homeRoot = ref(null)
const mapFullscreen = ref(false)
const savedView = ref(null)
const viewerPhoto = ref(null), viewerPhotos = ref([])
const viewerUpload = ref(null)
let viewerTrigger = null, viewerRequest = 0, uploadTarget = null
const canEditViewerPhoto = computed(() => Boolean(ownedPhotoTarget(viewerPhoto.value)))

function ownedPhotoTarget(photo) {
  if (photo?.sourceLayer !== 'myTrips' || photo.recordType !== 'MEMORY') return null
  const recordId = photo.sourceRecordId ?? photo.sourceRepresentativeRecordId ?? photo.recordId
  return photo.planId != null && /^\d+$/.test(String(recordId ?? '')) ? { kind: 'photo-editor', planId: photo.planId, recordId } : null
}

function closeViewer() {
  viewerRequest++
  viewerPhoto.value = null; viewerPhotos.value = []
  const trigger = viewerTrigger; viewerTrigger = null
  nextTick(() => { if (trigger?.isConnected) trigger.focus({ preventScroll: true }) })
}
function openPhotoPreview(item) {
  const fallback = normalizeTravelMapPhoto(item)
  if (!fallback) { openSelection(); return }
  // Compare the scoped id as well as the URL: projections can contain the
  // same raw media id under several different owners or share grants.
  const pin = data.value.photoPins.find(row => row.mediaId === fallback.id && row.sourceLayer === item.sourceLayer && row.shareId === item.shareId)
  const photo = normalizeTravelMapPhoto(pin) ?? { ...fallback, sourceClusterId: item.sourceClusterId ?? (item.sourceRepresentativeMediaId ? item.sourceId : null) }
  const peers = data.value.photoPins.filter(row => row.sourceLayer === photo.sourceLayer && row.shareId === photo.shareId
    && (photo.sourceLayer !== 'myPlaces' || row.recordMapPlaceId === photo.recordMapPlaceId))
  viewerPhotos.value = [...new Map([...peers.map(normalizeTravelMapPhoto).filter(Boolean), photo].map(row => [String(row.id), row])).values()]
  const focused = document.activeElement
  viewerTrigger = focused && focused !== document.body
    ? focused
    : mapElement.value?.querySelector('.travel-map-preview__open')
  selectViewerPhoto(photo)
  nextTick(() => {
    homeRoot.value?.querySelector('[data-map-photo-detail="true"] [data-modal-close]')?.focus({ preventScroll: true })
  })
}

async function selectViewerPhoto(photo) {
  const sequence = ++viewerRequest
  viewerPhoto.value = photo
  const rawClusterId = photo.sourceClusterId
  const rawMediaId = photo.sourceMediaId ?? photo.sourceRepresentativeMediaId
  if (photo.sourceLayer !== 'myTrips' || !/^\d+$/.test(String(rawClusterId ?? '')) || !/^\d+$/.test(String(rawMediaId ?? ''))) return
  try {
    const detail = await fetchTravelMyMapPhotoCluster(rawClusterId, { size: 12, focusMediaId: rawMediaId })
    if (sequence !== viewerRequest) return
    const photos = new Map(viewerPhotos.value.map(row => [String(row.id), row]))
    for (const media of [detail?.representativePhoto, ...(detail?.photos ?? [])]) {
      if (!/^\d+$/.test(String(media?.id ?? ''))) continue
      const id = String(media.id) === String(rawMediaId) ? photo.id : `myTrips:${media.id}`
      const previous = photos.get(String(id))
      const contentUrl = previous?.contentUrl || media.contentUrl
      if (!contentUrl) continue
      photos.set(String(id), { ...previous, ...media, id, contentUrl,
        sourceLayer: 'myTrips', sourceClusterId: rawClusterId, sourceMediaId: media.id, sourceRecordId: media.recordId ?? previous?.sourceRecordId })
    }
    viewerPhotos.value = [...photos.values()]
    viewerPhoto.value = photos.get(String(photo.id)) ?? photo
  } catch { /* The already supplied photo and location remain usable. */ }
}

function editViewerPhoto(photo) {
  const target = ownedPhotoTarget(photo)
  if (target) emit('open-travel', target)
}

function pickViewerPhotos(photo) {
  uploadTarget = ownedPhotoTarget(photo)
  if (uploadTarget) viewerUpload.value?.click()
}

function submitViewerPhotos(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  const target = uploadTarget
  uploadTarget = null
  if (target && files.length) emit('open-travel', { ...target, files })
}
const viewport = ref(null)
const mapCanvas = ref(null)
const selectedCollection = ref(''), selectedTrip = ref(''), selectedSharedTrip = ref('')
defineExpose({ viewport, refresh, captureMapTarget, linkCreated, linkSkipped })
let epoch = 0, preferenceRevision = 0, resizeObserver = null, sharedSequence = 0, viewportSequence = 0, viewportTimer = null, refreshSequence = 0
const viewportLimited = ref(false)
const canvasLayers = computed(() => toCanvasLayers(preferences.value))
const tripOptions = computed(() => {
  const list = [...(trips.value?.markers || []), ...(trips.value?.photoPins || []), ...(trips.value?.photoClusters || []), ...(trips.value?.routes || [])]
  return [...new Map([...list.filter(row => row.planId != null).map(row => [String(row.planId), { id: String(row.planId), name: row.planName || `여행 ${row.planId}` }]), ...travelPlans.value.map(row => [String(row.id), { id: String(row.id), name: row.name || `여행 ${row.id}` }])]).values()]
})
const placeMap = computed(() => {
  if (!showPlaces.value) return buildHomeMapLayers(null, null, {})
  const filter = personalFilter.value
  const configuredPlaces = filter && new Set(filter.PLACE)
  const placeRows = [...new Map([...(places.value?.places || []), ...(filter ? hydrated.value.places : [])].map(row => [String(row.id), row])).values()]
  const visits = [...new Map([...(places.value?.visits || []), ...(filter ? hydrated.value.visits : [])].map(row => [String(row.id), row])).values()]
  const filteredPlaces = { ...places.value, places: placeRows.filter(row => (!selectedCollection.value || (row.collectionIds || []).some(id => String(id) === selectedCollection.value)) && (!configuredPlaces || configuredPlaces.has(String(row.id)))), visits }
  return buildHomeMapLayers(filteredPlaces, null, { myPlaces: true })
})
// Viewport changes replace places, not all trip photo projections and routes.
// Depend on the configured map, not the current viewport's place catalogue.
const tripMap = computed(() => {
  const owned = selectedPersonalMap.value && new Set(travelPlans.value.map(plan => String(plan.id)))
  const ids = selectedPersonalMap.value && new Set((selectedPersonalMap.value.layers || []).filter(layer => layer.type === 'TRAVEL_PLAN' && layer.visible !== false && owned.has(String(layer.sourceId))).map(layer => String(layer.sourceId)))
  const filtered = Object.fromEntries(['markers', 'photoPins', 'photoClusters', 'routes'].map(key => [key, (trips.value?.[key] || []).filter(row => (!selectedTrip.value || String(row.planId) === selectedTrip.value) && (!ids || ids.has(String(row.planId))))]))
  return buildHomeMapLayers(null, filtered, { myTrips: preferences.value.myTrips })
})
const sharedMap = computed(() => buildHomeMapLayers(null, null, { sharedTrips: preferences.value.sharedTrips && !selectedPersonalMap.value }, { items: selectedSharedTrip.value ? sharedTrips.value.filter(row => String(row.shareId) === selectedSharedTrip.value) : sharedTrips.value }))
const showRoutes = computed(() => ['all', 'routes'].includes(viewPreset.value))
const visibleRoutes = computed(() => {
  if (!showRoutes.value) return []
  const ids = selectedPersonalMap.value && new Set((selectedPersonalMap.value.layers || []).filter(layer => layer.type === 'INDEPENDENT_ROUTE' && layer.visible !== false).map(layer => String(layer.sourceId)))
  const independent = preferences.value.myPlaces ? independentRoutes.value.filter(route => !ids || ids.has(String(route.id))).map(route => ({ ...route, sourceId: route.id, id: `independent:${route.id}`, sourceLayer: 'independent', lineColorHex: route.lineColor })) : []
  return [...tripMap.value.routes, ...sharedMap.value.routes, ...independent]
})
const data = computed(() => {
  if (viewPreset.value === 'routes') return { markers: [], photoPins: [], photoClusters: [], routes: visibleRoutes.value }
  if (viewPreset.value === 'places') return { ...placeMap.value, routes: visibleRoutes.value }
  return Object.assign(Object.fromEntries(['markers', 'photoPins', 'photoClusters'].map(key => [key, [...placeMap.value[key], ...tripMap.value[key], ...sharedMap.value[key]]])), { routes: visibleRoutes.value })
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
    mediaId: item.sourceMediaId ?? null, clusterId: item.sourceClusterId ?? null, planId: item.planId ?? null, routeDate: item.routeDate }
  emit(item.sourceLayer === 'myPlaces' ? 'open-places' : 'open-travel', target)
}
function resizeMap() {
  if (!mapElement.value) return
  const documentTop = mapElement.value.getBoundingClientRect().top + window.scrollY
  mapHeight.value = Math.max(200, Math.floor(window.innerHeight - documentTop - 8))
}
function setLayers(value) { preferenceRevision++; preferences.value = fromCanvasLayers(value); clearSelection() }
function setViewPreset(value) {
  if (!viewPresets.includes(value)) return
  preferenceRevision++; viewPreset.value = value
  closeViewer(); clearSelection()
}
function setDisplayMode(value) {
  preferenceRevision++; displayMode.value = value
  if (viewPreset.value === 'pin' || viewPreset.value === 'cluster') viewPreset.value = value
}
async function fitCurrentView() {
  // The viewport query can replace the place layer with a local subset. Fit
  // from the overview again so a far-away place can be found from a zoomed map.
  if (showPlaces.value && overviewPlaces) {
    viewportSequence++
    clearTimeout(viewportTimer)
    places.value = overviewPlaces
    viewportLimited.value = Boolean(overviewPlaces.visitsLimited)
  }
  await nextTick()
  mapCanvas.value?.fitAll()
}
async function showOwnedOverview() {
  preferenceRevision++
  personal.select(null)
  preferences.value = { ...HOME_DEFAULTS }
  viewPreset.value = 'all'
  selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''
  clearSelection()
  await fitCurrentView()
}
async function restoreSavedView() {
  if (!savedView.value) return
  preferenceRevision++
  personal.select(null)
  const view = savedView.value
  preferences.value = normalizeHomePreferences(view)
  selectedCollection.value = (places.value?.collections || []).some(row => String(row.id) === view.selectedCollection) ? view.selectedCollection : ''
  selectedTrip.value = tripOptions.value.some(row => row.id === view.selectedTrip) ? view.selectedTrip : ''
  selectedSharedTrip.value = typeof view.selectedSharedTrip === 'string' ? view.selectedSharedTrip : ''
  if (['cluster', 'pin'].includes(view.displayMode)) displayMode.value = view.displayMode
  if (viewPresets.includes(view.viewPreset)) setViewPreset(view.viewPreset)
  else viewPreset.value = 'all'
  clearSelection()
  await fitCurrentView()
}
function setError(key, value) { errors.value = { ...errors.value, [key]: value } }
function validUser(user) { return /^(?:[1-9]\d*)$/.test(String(user?.id ?? '')) }
function captureMapTarget() {
  return validUser(props.currentUser) && selectedPersonalMap.value
    ? { id: String(selectedPersonalMap.value.id), name: selectedPersonalMap.value.name, userId: String(props.currentUser.id), session: epoch } : null
}
function linkSkipped() { setError('link', '원본은 저장했으며 지도 연결은 건너뛰었습니다. 내 지도 관리에서 나중에 추가할 수 있습니다.') }
let photoCreateTarget = null
function choosePhotos() { photoCreateTarget = captureMapTarget(); photoInput.value?.click() }
async function linkCreated(target, type, id) {
  if (!target) return
  const valid = () => target.session === epoch && validUser(props.currentUser) && String(props.currentUser.id) === target.userId
  if (!valid()) return
  try {
  if (!personalMaps.value.some(map => String(map.id) === target.id)) {
    setError('link', '원본은 저장했지만 대상 지도가 없어 연결하지 못했습니다. 내 지도 관리에서 확인해 주세요.')
    return
  }
  setError('link', '')
  await refresh()
  if (!valid()) return
  if (type === 'PLACE' && !catalog.value.PLACE.some(row => String(row.id) === String(id))) {
    try {
      const source = await fetchCalendarPlaceSource(id)
      if (!valid()) return
      if (source?.place && String(source.place.id) === String(id)) hydrated.value = { ...hydrated.value, places: [...hydrated.value.places, source.place] }
    } catch { /* addLayer checks the owned catalog and reports a safe failure */ }
  }
  if (!valid()) return
  const ok = await personal.addLayer(target.id, type, id)
  if (!valid()) return
  if (!ok) setError('link', `원본은 저장했지만 ‘${target.name}’ 지도에 연결하지 못했습니다. ${personalError.value || '지도 관리에서 다시 추가해 주세요.'}`)
  } catch {
    if (valid()) setError('link', `원본은 저장했지만 ‘${target.name}’ 지도에 연결하지 못했습니다. 내 지도 관리에서 확인해 주세요.`)
  }
}
function selectPhotos(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (files.length) emit('add-photo', files, photoCreateTarget)
  photoCreateTarget = null
}

async function initialize(user) {
  viewPreset.value = 'all'
  personal.resetSession(); hydrationSequence++; hydrated.value = { places: [], visits: [] }; personalOpen.value = false; photoCreateTarget = null
  closeViewer(); uploadTarget = null; overviewPlaces = null
  const session = ++epoch; refreshSequence++; travelPlans.value = []
  preferenceRevision++
  preferences.value = { ...HOME_DEFAULTS }; savedView.value = null; displayMode.value = 'cluster'; selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''; places.value = null; trips.value = null; independentRoutes.value = []; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); viewportLimited.value = false; sharedTrips.value = []; sharedLimited.value = false; routeEditing.value = false; routeDirty.value = false
  errors.value = {}; loading.value = false; saving.value = false; addOpen.value = false; viewport.value = null; clearSelection()
  if (!validUser(user)) return
  loading.value = true
  const initialRevision = preferenceRevision
  const pref = fetchLayoutSetting(HOME_SCOPE).then(result => {
    if (session !== epoch || preferenceRevision !== initialRevision) return
    if (result?.scope === HOME_SCOPE && result.version === 1) {
      savedView.value = result.payload && typeof result.payload === 'object' ? result.payload : null
      if (['cluster', 'pin'].includes(result.payload?.displayMode)) displayMode.value = result.payload.displayMode
    }
  }).catch(() => { if (session === epoch) setError('settings', '기본 표시 설정을 불러오지 못했습니다.') })
  const load = (key, request, assign) => runHomeRequest(request, () => session === epoch, assign,
    () => setError(key, key === 'places' ? '내 장소를 불러오지 못했습니다.' : key === 'routes' ? '독립 경로를 불러오지 못했습니다.' : '내 여행을 불러오지 못했습니다.'))
  await Promise.all([pref, personal.refresh(), load('places', () => recordMapApi.map({ state: 'ALL' }), value => { overviewPlaces = value; places.value = value }),
    load('trips', fetchTravelMyMapOverview, value => { trips.value = value }),
    load('portfolio', fetchTravelPortfolio, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }),
    load('routes', () => requestRecordMap('/routes'), value => { independentRoutes.value = Array.isArray(value) ? value : [] })])
  if (session !== epoch) return
  loading.value = false
  // Only initial load requests a fit; layer toggles and late individual responses do not.
  fitKey.value++
  nextTick(() => scheduleViewport())
}

watch(personalMapId, id => {
  selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''; clearSelection()
  if (id != null) { preferenceRevision++; preferences.value = { ...preferences.value, myPlaces: true, myTrips: true } }
}, { flush: 'sync' })
watch(selectedPersonalMap, async map => {
  const sequence = ++hydrationSequence, session = epoch
  hydrated.value = { places: [], visits: [] }
  setError('personalHydration', '')
  if (!map) return
  const layers = (map.layers || []).filter(layer => layer.visible !== false)
  const existing = new Map([...(overviewPlaces?.places || []), ...(places.value?.places || [])].map(row => [String(row.id), row]))
  const reused = layers.filter(layer => layer.type === 'PLACE' && existing.has(String(layer.sourceId))).map(layer => existing.get(String(layer.sourceId)))
  const requests = layers.filter(layer => layer.type === 'PLACE' && !existing.has(String(layer.sourceId))).map(layer => () => fetchCalendarPlaceSource(layer.sourceId).then(source => ({ places: source?.place ? [source.place] : [], visits: [] })))
  requests.push(...layers.filter(layer => layer.type === 'COLLECTION').map(layer => () => recordMapApi.map({ state: 'ALL', collectionId: layer.sourceId })))
  const results = []; let next = 0
  const valid = () => sequence === hydrationSequence && session === epoch
  async function worker() {
    while (valid() && next < requests.length) {
      const request = requests[next++]
      try { results.push({ status: 'fulfilled', value: await request() }) }
      catch { results.push({ status: 'rejected' }) }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, requests.length) }, worker))
  if (sequence !== hydrationSequence || session !== epoch) return
  hydrated.value = { places: [...reused, ...results.flatMap(result => result.status === 'fulfilled' ? result.value?.places || [] : [])], visits: results.flatMap(result => result.status === 'fulfilled' ? result.value?.visits || [] : []) }
  setError('personalHydration', results.some(result => result.status === 'rejected' || result.value?.placesLimited || result.value?.visitsLimited) ? '일부 지도 항목을 불러오지 못했거나 표시 범위가 제한됩니다.' : '')
}, { deep: true })

async function refresh() {
  if (!validUser(props.currentUser)) return
  const session = epoch, sequence = ++refreshSequence
  const valid = () => session === epoch && sequence === refreshSequence
  await Promise.all([
    runHomeRequest(() => recordMapApi.map({ state: 'ALL' }), valid, value => { overviewPlaces = value; if (!viewport.value) places.value = value }, () => setError('places', '내 장소를 새로고침하지 못했습니다.')),
    runHomeRequest(fetchTravelMyMapOverview, valid, value => { trips.value = value }, () => setError('trips', '내 여행을 새로고침하지 못했습니다.')),
    runHomeRequest(fetchTravelPortfolio, valid, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }, () => setError('portfolio', '여행 목록을 새로고침하지 못했습니다.')),
    runHomeRequest(() => requestRecordMap('/routes'), valid, value => { independentRoutes.value = Array.isArray(value) ? value : [] }, () => setError('routes', '독립 경로를 새로고침하지 못했습니다.')),
  ])
  if (valid()) { scheduleViewport(); if (preferences.value.sharedTrips) refreshShared() }
}

function scheduleViewport() {
  const seq = ++viewportSequence
  clearTimeout(viewportTimer)
  if (!viewport.value || !showPlaces.value || loading.value) return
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
    const target = routeCreateTarget.value; routeCreateTarget.value = null
    if (!id && target && result?.id != null) await linkCreated(target, 'INDEPENDENT_ROUTE', result.id)
  } catch (error) { if (session === epoch) routeError.value = error.message || '경로를 저장하지 못했습니다.' }
  finally { if (session === epoch) routeSaving.value = false }
}
const routeCreateTarget = ref(null)
function beginRouteCreate() { personalOpen.value = false; addOpen.value = false; editingRoute.value = null; routeError.value = ''; routeCreateTarget.value = captureMapTarget(); routeEditing.value = true }
watch(() => props.dockOpen, open => { if (open) { personalOpen.value = false; routeEditing.value = false; routeDirty.value = false; routeCreateTarget.value = null } })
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
watch([viewport, showPlaces], scheduleViewport)

async function saveDefaults() {
  if (!validUser(props.currentUser) || saving.value) return
  preferenceRevision++
  const session = epoch, payload = { ...normalizeHomePreferences(preferences.value), displayMode: displayMode.value, viewPreset: viewPreset.value,
    selectedCollection: selectedCollection.value, selectedTrip: selectedTrip.value, selectedSharedTrip: selectedSharedTrip.value }
  saving.value = true; setError('save', '')
  try {
    await saveLayoutSetting(HOME_SCOPE, payload, 1)
    if (session === epoch) savedView.value = payload
  }
  catch { if (session === epoch) setError('save', '기본 표시 설정을 저장하지 못했습니다.') }
  finally { if (session === epoch) saving.value = false }
}
watch([() => props.currentUser, () => props.currentUser?.id], ([user]) => { initialize(user); nextTick(() => { resizeMap(); if (mapElement.value?.parentElement) resizeObserver?.observe(mapElement.value.parentElement) }) }, { immediate: true, flush: 'sync' })
watch([addOpen, selection, () => places.value?.placesLimited, () => places.value?.visitsLimited, () => preferences.value.sharedTrips], async () => { await nextTick(); resizeMap() })
onMounted(() => { resizeMap(); window.addEventListener('resize', resizeMap); window.addEventListener('focus', revalidateShared); window.addEventListener('record-shares-changed', revalidateShared); if (typeof ResizeObserver !== 'undefined') { resizeObserver = new ResizeObserver(resizeMap); if (mapElement.value?.parentElement) resizeObserver.observe(mapElement.value.parentElement) } })
onBeforeUnmount(() => { epoch++; viewerRequest++; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); window.removeEventListener('resize', resizeMap); window.removeEventListener('focus', revalidateShared); window.removeEventListener('record-shares-changed', revalidateShared); resizeObserver?.disconnect(); window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: false } })) })
</script>

<template>
  <section ref="homeRoot" class="record-map-home" aria-label="통합 기록 지도">
    <nav v-show="!mapFullscreen" class="record-map-home__nav" aria-label="기록 관리">
      <button type="button" @click="emit('open-places')">장소 관리</button>
      <button type="button" @click="emit('open-travel')">여행 관리</button>
      <button type="button" @click="emit('open-shares')">공유받은 여행<span v-if="pendingShares" class="record-share-badge" :aria-label="`승인 대기 ${pendingShares}건`">{{ pendingShares }}</span></button>
    </nav>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-controls">
    <div class="record-map-home__personal-button"><button type="button" data-map-overlay :disabled="dockOpen || routeEditing" @click="personalOpen = !personalOpen">내 지도 관리</button></div>
    <div v-if="addOpen" class="record-map-home__add" aria-label="추가 메뉴">
      <button type="button" @click="addOpen = false; emit('add-place')">장소 추가</button>
      <button type="button" @click="addOpen = false; emit('start-pick')">지도에서 장소 선택</button>
      <button type="button" @click="addOpen = false; emit('travel-action', { action: 'create-plan' })">새 여행 만들기</button>
      <button type="button" @click="choosePhotos">내 장소 사진 추가</button>
      <input ref="photoInput" type="file" accept="image/*" multiple hidden @change="selectPhotos" />
      <button type="button" @click="addOpen = false; emit('travel-action', { action: 'photos', planId: selectedTrip })">여행 사진 · 기록 추가</button>
      <button type="button" aria-label="경로 추가" @click="beginRouteCreate">경로 추가 <span aria-hidden="true">(독립 GPX)</span></button>
      <button type="button" @click="addOpen = false; emit('travel-action', { action: 'routes', planId: selectedTrip })">여행 GPX · 경로 추가</button>
    </div>
    <div v-if="picking" class="record-map-home__add" role="status">지도에서 장소 위치를 선택하세요. <button type="button" @click="emit('cancel-pick')">취소</button><button type="button" @click="emit('cancel-pick'); emit('add-place')">직접 입력</button></div>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog">
      <aside v-if="personalOpen" class="record-map-home__personal">
        <header><strong>내 지도 관리</strong><button type="button" @click="personalOpen = false">닫기</button></header>
        <PersonalRecordMapsPanel :maps="personalMaps" :selected-map-id="personalMapId" :catalog="catalog" :quick-add="quickAdd" :busy="personalBusy" :error="personalError" :notice="personalNotice" @select="personal.select" @create="personal.create" @rename="personal.rename" @remove-map="personal.remove" @add-layer="personal.addLayer" @remove-layer="personal.removeLayer" @set-visible="personal.setVisible" @move-layer="personal.moveLayer" />
      </aside>
    </Teleport>
    <p v-if="preferences.sharedTrips && sharedLimited" role="status">공유 여행이 많거나 경로가 길어 일부만 표시됩니다. 전체 내용은 공유받은 여행에서 확인하세요.</p>
    <p v-if="errors.link" role="alert">{{ errors.link }}</p>
    <div v-if="preferences.myPlaces && (places?.placesLimited || places?.visitsLimited)" role="status">
      <p v-if="places.placesLimited || viewportLimited">현재 지도 범위에 표시할 장소 또는 방문 기록이 많아 일부만 표시됩니다. 확대하거나 장소 상세에서 확인하세요.</p>
    </div>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-controls">
    <div v-if="selection" class="record-map-home__selection" data-map-selection-controls role="region" aria-label="선택한 지도 항목">
      <div class="record-map-home__selection-copy">
        <strong>{{ selection.item.title || selection.item.placeName || '선택한 기록' }}</strong>
        <small v-if="selection.kind === 'route'">{{ [selection.item.planName, selection.item.routeDate && formatDate(selection.item.routeDate), travelMapRouteSummary(selection.item)].filter(Boolean).join(' · ') }}</small>
      </div>
      <button v-if="selection.kind === 'route' && selection.item.points?.length >= 2" type="button" @click="mapCanvas?.focusRoute(selection.item)">지도에서 보기</button>
      <button v-if="selection.kind === 'route' && selection.item.sourceLayer === 'myTrips' && selection.item.planId" type="button" @click="emit('advanced-playback', { planId: selection.item.planId })">고급 여행 지도·재생 열기</button>
      <button type="button" @click="openSelection">상세 보기 및 관리</button>
      <button v-if="selection.item.sourceLayer === 'independent'" type="button" :disabled="routeSaving" @click="deleteRoute">경로 삭제</button>
      <button type="button" @click="clearSelection">닫기</button>
    </div>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
      <TravelPhotoLightbox v-if="viewerPhoto" :photo="viewerPhoto" :photos="viewerPhotos"
        :show-edit-action="canEditViewerPhoto" :show-add-photo-action="canEditViewerPhoto"
        @close="closeViewer" @select-photo="selectViewerPhoto" @edit-photo="editViewerPhoto" @add-photos="pickViewerPhotos" />
      <input ref="viewerUpload" type="file" accept="image/*" multiple hidden @change="submitViewerPhotos" />
    </Teleport>
    <Teleport defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
    <div v-if="routeEditing" class="travel-modal" role="dialog" aria-modal="true" aria-label="지도 경로 편집">
      <section class="travel-modal__dialog record-map-home__editor">
        <p v-if="routeCreateTarget" role="status">저장 후 ‘{{ routeCreateTarget.name }}’ 지도에 연결합니다. 원본 경로는 별도로 유지됩니다.</p>
        <p v-if="routeError" class="feedback feedback--error" role="alert">{{ routeError }}</p>
        <RecordMapRouteEditor :initial-route="editingRoute" :saving="routeSaving" @dirty-change="routeDirty = $event" @save="saveRoute" @cancel="routeEditing = false; routeDirty = false; editingRoute = null; routeCreateTarget = null" />
      </section>
    </div>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog"><slot name="workspace-panel" /></Teleport>
    <div v-if="currentUser && validUser(currentUser)" ref="mapElement" class="record-map-home__map" :style="{ height: `${mapHeight}px` }">
      <UnifiedRecordMapCanvas :key="currentUser.id" ref="mapCanvas" v-bind="data" :layers="canvasLayers" :loading="loading" :error="errorText"
        :saving-defaults="saving" :display-mode="effectiveDisplayMode" :fit-request-key="fitKey"
        :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
        :enable-pick-location="picking" @pick-location="emit('pick-location', $event)"
        @update:layers="setLayers" @save-defaults="saveDefaults" @add="addOpen = !addOpen" @fit-all="fitCurrentView"
        @update:display-mode="setDisplayMode" @clear-selection="clearSelection"
        @select-marker="selectItem('marker', $event)" @select-photo-pin="selectItem('photo', $event)"
        @select-cluster="selectItem('cluster', $event)" @select-route="selectItem('route', $event)"
        @preview-cluster="openPhotoPreview"
        @fullscreen-change="mapFullscreen = $event"
        @viewport-change="viewport = normalizeHomeViewport($event)">
        <template #quick-view>
          <select class="unified-map__quick-view" aria-label="지도 빠른 보기" :value="viewPreset" :disabled="loading" @change="setViewPreset($event.target.value)">
            <option value="all">모두 보기</option><option value="routes">경로만</option><option value="pin">핀만</option><option value="cluster">사진 클러스터</option><option value="places">내 장소만</option>
          </select>
        </template>
        <template #filters>
          <button type="button" @click="showOwnedOverview">내 기록 전체</button>
          <button v-if="savedView" type="button" @click="restoreSavedView">저장한 보기 적용</button>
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
.record-map-home__personal-button { pointer-events: auto; }
.record-map-home__personal-button button, .record-map-home__personal header button { min-height: 44px; padding: 8px 12px; }
.record-map-home__personal { position: absolute; z-index: 1090; left: 0; top: 0; width: min(27rem, 45vw); max-height: 100%; overflow: auto; overscroll-behavior: contain; pointer-events: auto; background: var(--panel-bg, #fff); box-shadow: 0 0 24px #0003; }
.record-map-home__personal header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; padding: 8px; background: var(--panel-bg, #fff); }
@media (max-width: 760px) { .record-map-home__personal { top: auto; bottom: 0; width: 100%; max-height: 55dvh; border-radius: 16px 16px 0 0; } }
.record-map-home__nav button, .record-map-home__add button, .record-map-home__selection button { min-height: 44px; padding: 8px 12px; }
.record-map-home__nav { justify-content: center; }
.record-map-home__nav > button, .record-map-home__personal-button > button {
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel-bg);
  color: var(--text);
}
.record-map-home__nav > :first-child { background: var(--brand-soft); font-weight: 750; }
.record-map-home__nav > button:hover, .record-map-home__personal-button > button:hover { background: var(--surface-soft-strong); }
.record-map-home__personal-button > button { border-style: dashed; }
.record-map-home__selection-copy { flex: 1 0 100%; display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.record-map-home__map { width: 100%; min-width: 0; }
.record-map-home__editor { width: min(96vw, 75rem); max-height: 94dvh; overflow: auto; }
</style>
