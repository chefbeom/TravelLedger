<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UnifiedRecordMapCanvas from './UnifiedRecordMapCanvas.vue'
import RecordMapRouteEditor from './RecordMapRouteEditor.vue'
import TravelPhotoLightbox from './TravelPhotoLightbox.vue'
import PersonalRecordMapsPanel from './record-map/PersonalRecordMapsPanel.vue'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import MapSearchBox from './record-map/MapSearchBox.vue'
import MapAddMenu from './record-map/MapAddMenu.vue'
import PlaceQuickCard from './record-map/PlaceQuickCard.vue'
import PlaceCard from './record-map/PlaceCard.vue'
import RecordListPanel from './record-map/RecordListPanel.vue'
import { placeRows, routeRows, selectionKey, tripBounds, tripRows } from '../lib/recordMapList.js'
import { createDraft, draftMarkers, draftToMemoryPayload, draftToPlacePayload, DRAFT_MARKER_ID } from '../lib/placeDraft.js'
import { SEARCH_COPY, searchNear } from '../lib/diaryPlaceSearch.js'
import { pushEscape, runTopEscape } from '../lib/integratedCalendarEscape.js'
import { buildLocationMarkers } from '../lib/recordMapView.js'
import { usePersonalRecordMaps, filterPersonalMap } from '../lib/personalRecordMaps.js'
import { recordMapApi } from '../lib/recordMapApi.js'
import { fetchLayoutSetting, saveLayoutSetting, fetchTravelMyMapOverview, fetchTravelMyMapPhotoCluster, fetchTravelPortfolio, fetchCalendarPlaceSource, createTravelMemory, requestRecordMap } from '../lib/api.js'
import { normalizeTravelMapPhoto } from '../lib/travelMapDetails.js'
import { HOME_DEFAULTS, HOME_SCOPE, normalizeHomePreferences, toCanvasLayers, fromCanvasLayers, resolveSavedView, HOME_VIEW_PRESETS, buildHomeMapLayers, normalizeHomeViewport, runHomeRequest } from '../lib/recordMapHomeLayers.js'

const props = defineProps({ currentUser: { type: Object, default: null }, pendingShares: { type: Number, default: 0 }, dockOpen: Boolean })
const emit = defineEmits(['open-places', 'open-travel', 'open-shares', 'add-place', 'add-photo', 'travel-action', 'advanced-playback'])
const preferences = ref({ ...HOME_DEFAULTS })
const viewPreset = ref('all')
const showPlaces = computed(() => viewPreset.value === 'places' || (viewPreset.value !== 'routes' && preferences.value.myPlaces))
const places = ref(null), trips = ref(null), sharedTrips = ref([]), sharedLimited = ref(false)
const travelPlans = ref([])
const personalOpen = ref(false), hydrated = ref({ places: [], visits: [] })
// Places saved or chosen from the search just now; they may lie outside the current viewport answer.
const PINNED_MAX = 20
const pinnedPlaces = ref([]), revealedPlace = ref(null)
// Places found by the search of the personal map panel; they may be on no page loaded here.
const searchedPlaces = ref([])
const catalog = computed(() => ({ PLACE: [...new Map([...(overviewPlaces?.places || []), ...(places.value?.places || []), ...searchedPlaces.value, ...hydrated.value.places, ...pinnedPlaces.value].map(row => [String(row.id), row])).values()], COLLECTION: overviewPlaces?.collections || places.value?.collections || [], TRAVEL_PLAN: travelPlans.value, INDEPENDENT_ROUTE: independentRoutes.value }))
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
const overviewHasPlaces = ref(false)
function setOverview(value) { overviewPlaces = value; overviewHasPlaces.value = Boolean(value?.places?.length) }
const independentRoutes = ref([]), routeEditing = ref(false), editingRoute = ref(null), routeSaving = ref(false), routeError = ref(''), routeDirty = ref(false)
const errors = ref({}), loading = ref(false), saving = ref(false)
const fitKey = ref(0), displayMode = ref('cluster'), addOpen = ref(false)
const effectiveDisplayMode = computed(() => ['pin', 'cluster'].includes(viewPreset.value) ? viewPreset.value : displayMode.value)
const selectedMarkerId = ref(null), selectedPhotoId = ref(null), selectedClusterId = ref(null)
const selection = ref(null), mapElement = ref(null), mapHeight = ref(360)
// The unsaved new place, the search result pins and the camera request that goes with them.
const draft = ref(null), draftKey = ref(0), draftName = ref(''), draftPlanId = ref(null)
const draftSaving = ref(false), draftError = ref('')
const searchRows = ref([]), focusedSearchId = ref(null), focusTarget = ref(null), picking = ref(false)
// A pin of an unsaved place or of a search result must never start the first automatic fit.
const autoFitHold = ref(false)
const quickCard = ref(null), searchBox = ref(null), personalPanel = ref(null), centerButton = ref(null)
const awaitingTrip = ref(false)
const homeRoot = ref(null)
const mapFullscreen = ref(false)
const savedView = ref(null)
const viewerPhoto = ref(null), viewerPhotos = ref([])
const viewerUpload = ref(null)
let viewerTrigger = null, viewerRequest = 0, uploadTarget = null
const savedViewActive = ref(false), mapNotice = ref('')
let personalFitPending = false, sharedRequest = null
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
defineExpose({ viewport, refresh, captureMapTarget, linkCreated, linkSkipped, tripCreated })
let epoch = 0, preferenceRevision = 0, resizeObserver = null, sharedSequence = 0, viewportSequence = 0, viewportTimer = null, refreshSequence = 0
const viewportLimited = ref(false)
const canvasLayers = computed(() => toCanvasLayers(preferences.value))
const tripOptions = computed(() => {
  const list = [...(trips.value?.markers || []), ...(trips.value?.photoPins || []), ...(trips.value?.photoClusters || []), ...(trips.value?.routes || [])]
  return [...new Map([...list.filter(row => row.planId != null).map(row => [String(row.planId), { id: String(row.planId), name: row.planName || `여행 ${row.planId}` }]), ...travelPlans.value.map(row => [String(row.id), { id: String(row.id), name: row.name || `여행 ${row.id}` }])]).values()]
})
// The saved-place pages of the list. Never search results or drafts.
const emptyPlaceList = () => ({ places: [], visits: [], total: null, pages: 0, totalPages: 0 })
const placeList = ref(emptyPlaceList())
const placeMap = computed(() => {
  if (!showPlaces.value) return buildHomeMapLayers(null, null, {})
  const filter = personalFilter.value
  const configuredPlaces = filter && new Set(filter.PLACE)
  const placeRows = [...new Map([...(places.value?.places || []), ...(filter ? hydrated.value.places : []), ...pinnedPlaces.value].map(row => [String(row.id), row])).values()]
  const pinnedIds = new Set(pinnedPlaces.value.map(row => String(row.id)))
  const visits = [...new Map([...placeList.value.visits.filter(row => pinnedIds.has(String(row.placeId))), ...(places.value?.visits || []), ...(filter ? hydrated.value.visits : [])].map(row => [String(row.id), row])).values()]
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
const recordData = computed(() => {
  if (viewPreset.value === 'routes') return { markers: [], photoPins: [], photoClusters: [], routes: visibleRoutes.value }
  if (viewPreset.value === 'places') return { ...placeMap.value, routes: visibleRoutes.value }
  return Object.assign(Object.fromEntries(['markers', 'photoPins', 'photoClusters'].map(key => [key, [...placeMap.value[key], ...tripMap.value[key], ...sharedMap.value[key]]])), { routes: visibleRoutes.value })
})
// What is on the map: the records, then the pins that are not records (yet).
const data = computed(() => {
  const extra = [...revealedMarkers.value, ...searchMarkers.value, ...newPlaceMarkers.value]
  return extra.length ? { ...recordData.value, markers: [...recordData.value.markers, ...extra] } : recordData.value
})
// A place chosen from the search is shown even when a filter or the personal map would hide it.
const revealedMarkers = computed(() => {
  const place = revealedPlace.value
  const shown = row => row.sourceLayer === 'myPlaces' && String(row.recordMapPlaceId) === String(place?.id)
  if (!place || ['markers', 'photoPins', 'photoClusters'].some(key => recordData.value[key].some(shown))) return []
  return buildHomeMapLayers({ places: [place], visits: [] }, null, { myPlaces: true }).markers
})
const searchMarkers = computed(() => buildLocationMarkers(searchRows.value.map(row => ({ ...row, id: searchMarkerId(row), searchRow: row })), focusedSearchId.value))
function searchMarkerId(row) { return `location:search:${row.provider}:${row.id}` }
// '새' is the pin text; searchResultFocused keeps the pin above its neighbours.
const newPlaceMarkers = computed(() => draftMarkers(draft.value).map(marker => ({ ...marker, searchResultNumber: '새', searchResultFocused: true })))
const searchCredit = computed(() => SEARCH_COPY.credit[searchRows.value[0]?.provider] || '')
const errorText = computed(() => Object.values(errors.value).filter(Boolean).join(' '))
// The map data may be a viewport subset, so ask the overview before saying there is nothing yet.
const hasOwnedRecords = computed(() => overviewHasPlaces.value || independentRoutes.value.length > 0
  || ['markers', 'photoPins', 'photoClusters', 'routes'].some(key => trips.value?.[key]?.length > 0))
const viewNarrowed = computed(() => viewPreset.value !== 'all' || Boolean(selectedCollection.value || selectedTrip.value || selectedSharedTrip.value)
  || !preferences.value.myPlaces || !preferences.value.myTrips)
const emptyState = computed(() => {
  if (draft.value || searchRows.value.length || picking.value) return ''
  if (loading.value || errorText.value || selectedPersonalMap.value || !Object.values(preferences.value).some(Boolean) || hasMapData()) return ''
  if (!hasOwnedRecords.value) return 'none'
  return viewNarrowed.value ? 'filtered' : ''
})
function clearSelection() { selectedMarkerId.value = null; selectedPhotoId.value = null; selectedClusterId.value = null; selection.value = null; revealedPlace.value = null }
function selectItem(kind, item) {
  if (item?.recordMapLocation) {
    // The draft pin itself does nothing; a search pin becomes the draft.
    if (item.id !== DRAFT_MARKER_ID && item.searchRow && chooseLocation(item.searchRow)) searchBox.value?.clear()
    return
  }
  if (!item || !['myPlaces', 'myTrips', 'independent', 'sharedTrips'].includes(item.sourceLayer)) return
  if (!closeDraft()) return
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
// Any change the user makes wins over a saved view that is still loading.
function userChangedView() { preferenceRevision++; savedViewActive.value = false; mapNotice.value = '' }
function setLayers(value) { userChangedView(); preferences.value = fromCanvasLayers(value); clearSelection() }
function changeFilter() { userChangedView(); clearSelection() }
function setViewPreset(value) {
  if (!HOME_VIEW_PRESETS.includes(value)) return
  userChangedView(); viewPreset.value = value
  closeViewer(); clearSelection()
}
function setDisplayMode(value) {
  userChangedView(); displayMode.value = value
  if (viewPreset.value === 'pin' || viewPreset.value === 'cluster') viewPreset.value = value
}
function useOverviewPlaces() {
  // The viewport query can replace the place layer with a local subset. Fit
  // from the overview again so a far-away place can be found from a zoomed map.
  if (showPlaces.value && overviewPlaces) {
    viewportSequence++
    clearTimeout(viewportTimer)
    places.value = overviewPlaces
    viewportLimited.value = Boolean(overviewPlaces.visitsLimited)
  }
}
// Leaflet drops a zoom requested while another one is still animating, for
// example when two personal maps are chosen in quick succession.
async function fitMap() {
  for (let wait = 0; wait < 30 && mapElement.value?.querySelector('.leaflet-zoom-anim'); wait++) await new Promise(resolve => setTimeout(resolve, 50))
  mapCanvas.value?.fitAll()
}
async function fitCurrentView() {
  useOverviewPlaces()
  await nextTick()
  await fitMap()
}
function hasMapData() { return Object.values(recordData.value).some(rows => rows.length > 0) }
// Choosing another personal map is an explicit request to see it, so this fit
// also applies after the user has moved the map. An empty map keeps the camera.
async function fitPersonalMap(map) {
  // The initial load ends with its own fit.
  if (loading.value) return
  useOverviewPlaces()
  await nextTick()
  if (hasMapData()) await fitMap()
  else if (map) mapNotice.value = '이 지도에는 아직 기록이 없습니다. 내 지도 관리에서 담아 주세요.'
}
async function showOwnedOverview() {
  userChangedView()
  personal.select(null)
  // Fitted below; the selection watcher must not fit a second time.
  personalFitPending = false
  preferences.value = { ...HOME_DEFAULTS }
  viewPreset.value = 'all'
  selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''
  clearSelection()
  await fitCurrentView()
}
// The caller handles the revision, selection and camera.
function applySavedView(view) {
  const next = resolveSavedView(view, { collectionIds: (places.value?.collections || []).map(row => String(row.id)), tripIds: tripOptions.value.map(row => row.id) })
  preferences.value = next.preferences
  selectedCollection.value = next.selectedCollection
  selectedTrip.value = next.selectedTrip
  selectedSharedTrip.value = next.selectedSharedTrip
  dropMissingSharedTrip()
  if (next.displayMode) displayMode.value = next.displayMode
  viewPreset.value = next.viewPreset
}
// An empty list means it has not arrived yet; refreshShared checks again then.
function dropMissingSharedTrip(loaded = sharedTrips.value.length > 0) {
  if (loaded && selectedSharedTrip.value && !sharedTrips.value.some(row => String(row.shareId) === selectedSharedTrip.value)) selectedSharedTrip.value = ''
}
async function restoreSavedView() {
  if (!savedView.value) return
  userChangedView()
  personal.select(null)
  personalFitPending = false
  closeViewer()
  applySavedView(savedView.value)
  savedViewActive.value = true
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
async function initialize(user) {
  viewPreset.value = 'all'
  personal.resetSession(); personalFitPending = false; savedViewActive.value = false; mapNotice.value = ''; sharedRequest = null; hydrationSequence++; hydrated.value = { places: [], visits: [] }; personalOpen.value = false
  resetPlaceFlow()
  resetList()
  closeViewer(); uploadTarget = null; setOverview(null)
  const session = ++epoch; refreshSequence++; travelPlans.value = []
  preferenceRevision++
  preferences.value = { ...HOME_DEFAULTS }; savedView.value = null; displayMode.value = 'cluster'; selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''; places.value = null; trips.value = null; independentRoutes.value = []; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); viewportLimited.value = false; sharedTrips.value = []; sharedLimited.value = false; routeEditing.value = false; routeDirty.value = false
  errors.value = {}; loading.value = false; saving.value = false; addOpen.value = false; viewport.value = null; clearSelection()
  if (!validUser(user)) return
  loading.value = true
  const initialRevision = preferenceRevision
  const pref = fetchLayoutSetting(HOME_SCOPE).then(result => {
    // A view saved while this request was pending is newer than its response.
    if (session !== epoch || savedView.value) return
    if (result?.scope === HOME_SCOPE && result.version === 1) savedView.value = result.payload && typeof result.payload === 'object' ? result.payload : null
  }).catch(() => { if (session === epoch) setError('settings', '기본 표시 설정을 불러오지 못했습니다.') })
  const load = (key, request, assign) => runHomeRequest(request, () => session === epoch, assign,
    () => setError(key, key === 'places' ? '내 장소를 불러오지 못했습니다.' : key === 'routes' ? '내 경로를 불러오지 못했습니다.' : '내 여행을 불러오지 못했습니다.'))
  await Promise.all([pref, personal.refresh(), load('places', () => recordMapApi.map({ state: 'ALL' }), value => { setOverview(value); places.value = value }),
    load('trips', fetchTravelMyMapOverview, value => { trips.value = value }),
    load('portfolio', fetchTravelPortfolio, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }),
    load('routes', () => requestRecordMap('/routes'), value => { independentRoutes.value = Array.isArray(value) ? value : [] })])
  if (session !== epoch) return
  // Applied after the data so that deleted collections and trips can be dropped.
  if (preferenceRevision === initialRevision && savedView.value) {
    applySavedView(savedView.value)
    savedViewActive.value = true
    // Shared trips start loading from their watcher; wait before judging emptiness.
    await nextTick()
    if (preferences.value.sharedTrips) await sharedRequest
    if (session !== epoch) return
    if (savedViewActive.value && !hasMapData()) {
      await showOwnedOverview()
      if (session !== epoch) return
      mapNotice.value = '저장한 보기에 표시할 기록이 없어 전체를 보여 줍니다.'
    }
  }
  loading.value = false
  // Only initial load requests a fit; layer toggles and late individual responses do not.
  fitKey.value++
  nextTick(() => scheduleViewport())
}

watch(personalMapId, id => {
  personalFitPending = true; mapNotice.value = ''
  selectedCollection.value = ''; selectedTrip.value = ''; selectedSharedTrip.value = ''; clearSelection()
  if (id != null) { userChangedView(); preferences.value = { ...preferences.value, myPlaces: true, myTrips: true } }
}, { flush: 'sync' })
async function fitPendingPersonalMap(map) {
  if (!personalFitPending) return
  personalFitPending = false
  await fitPersonalMap(map)
}
watch(selectedPersonalMap, async map => {
  const sequence = ++hydrationSequence, session = epoch
  hydrated.value = { places: [], visits: [] }
  setError('personalHydration', '')
  if (!map) { await fitPendingPersonalMap(map); return }
  // Layer edits can turn an empty map into a filled one.
  if (!personalFitPending) mapNotice.value = ''
  const layers = (map.layers || []).filter(layer => layer.visible !== false)
  const existing = new Map([...(overviewPlaces?.places || []), ...(places.value?.places || []), ...searchedPlaces.value, ...pinnedPlaces.value].map(row => [String(row.id), row]))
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
  await fitPendingPersonalMap(map)
}, { deep: true })

async function refresh() {
  if (!validUser(props.currentUser)) return
  const session = epoch, sequence = ++refreshSequence
  listRevision.value++
  const valid = () => session === epoch && sequence === refreshSequence
  const pinnedBefore = new Set(pinnedPlaces.value.map(row => String(row.id)))
  await Promise.all([
    runHomeRequest(() => recordMapApi.map({ state: 'ALL' }), valid, value => { setOverview(value); reconcilePinned(value, pinnedBefore); if (!viewport.value) places.value = value }, () => setError('places', '내 장소를 새로고침하지 못했습니다.')),
    runHomeRequest(fetchTravelMyMapOverview, valid, value => { trips.value = value }, () => setError('trips', '내 여행을 새로고침하지 못했습니다.')),
    runHomeRequest(fetchTravelPortfolio, valid, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }, () => setError('portfolio', '여행 목록을 새로고침하지 못했습니다.')),
    runHomeRequest(() => requestRecordMap('/routes'), valid, value => { independentRoutes.value = Array.isArray(value) ? value : [] }, () => setError('routes', '내 경로를 새로고침하지 못했습니다.')),
  ])
  if (valid()) { scheduleViewport(); if (preferences.value.sharedTrips) refreshShared() }
}

// Places edited or deleted elsewhere follow the server. A complete list is the only proof of a deletion.
function reconcilePinned(value, asked) {
  const byId = new Map((value?.places || []).map(row => [String(row.id), row]))
  const complete = Array.isArray(value?.places) && !value.placesLimited
  pinnedPlaces.value = pinnedPlaces.value.flatMap(row => byId.has(String(row.id)) ? [byId.get(String(row.id))] : complete && asked.has(String(row.id)) ? [] : [row])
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
    dropMissingSharedTrip(true)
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
function beginRouteCreate() { if (!closeDraft()) return; personalOpen.value = false; addOpen.value = false; picking.value = false; editingRoute.value = null; routeError.value = ''; routeCreateTarget.value = captureMapTarget(); routeEditing.value = true }
watch(() => props.dockOpen, open => {
  if (!open) { awaitingTrip.value = false; return }
  personalOpen.value = false; routeEditing.value = false; routeDirty.value = false; routeCreateTarget.value = null
  addOpen.value = false; picking.value = false; mapCanvas.value?.closeMenus()
})
async function deleteRoute() {
  const id = selection.value?.item?.sourceId
  if (!id || routeSaving.value || !window.confirm('이 내 경로를 삭제할까요?')) return
  const session = epoch
  routeSaving.value = true; setError('routes', '')
  try {
    await requestRecordMap(`/routes/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (session === epoch) { independentRoutes.value = independentRoutes.value.filter(row => String(row.id) !== String(id)); clearSelection() }
  } catch (error) { if (session === epoch) setError('routes', error.message || '경로를 삭제하지 못했습니다.') }
  finally { if (session === epoch) routeSaving.value = false }
}
watch(routeDirty, value => window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: value, message: '작성 중인 경로를 저장하지 않고 나갈까요?' } })))

// ---- new place: map taps, search, the add menu and the quick save card ----
const TAP_WAIT = 260, DOUBLE_TAP = 400, UNDO_WINDOW = 800
let tapTimer = 0, tapState = null, lastTap = null, tapUndo = null, focusSequence = 0

const draftDirty = computed(() => {
  const typed = draftName.value.trim()
  return Boolean(draft.value && typed && typed !== draft.value.name)
})
// While another screen creates the trip the typed name stays with us, so leaving is safe.
watch(() => draftDirty.value && !props.dockOpen && !awaitingTrip.value, active => {
  window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active, message: '작성 중인 장소를 지울까요?' } }))
}, { flush: 'sync' })

function resetPlaceFlow() {
  cancelTap(); tapState = null; lastTap = null; tapUndo = null
  draft.value = null; draftName.value = ''; draftPlanId.value = null; draftSaving.value = false; draftError.value = ''
  searchRows.value = []; focusedSearchId.value = null; focusTarget.value = null; picking.value = false; autoFitHold.value = false
  pinnedPlaces.value = []; revealedPlace.value = null; awaitingTrip.value = false
}
function midpoint(bounds) {
  if (!bounds) return null
  let longitude = (bounds.west + bounds.east + (bounds.west > bounds.east ? 360 : 0)) / 2
  if (longitude > 180) longitude -= 360
  return { latitude: (bounds.south + bounds.north) / 2, longitude }
}
const near = computed(() => {
  const center = midpoint(viewport.value)
  return center ? searchNear({ lat: center.latitude, lng: center.longitude }, viewport.value.zoom) : null
})
function focusOn(point, options = {}) {
  focusTarget.value = { requestId: ++focusSequence, latitude: point.latitude, longitude: point.longitude, duration: .5, ...options }
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
// The camera only moves when the new pin would be behind the card or another control.
async function keepDraftVisible() {
  const current = draft.value
  let pin = null
  for (let step = 0; step < 20; step++) {
    await pause(50)
    if (draft.value !== current) return
    pin = mapElement.value?.querySelector('.leaflet-marker-icon[title^="검색 후보 새"]')
    if (pin && !mapElement.value.querySelector('.leaflet-zoom-anim')) break
  }
  const canvas = mapElement.value?.querySelector('.travel-map__canvas')
  if (!pin || !canvas) return
  const rect = pin.getBoundingClientRect(), frame = canvas.getBoundingClientRect()
  const covers = [...mapElement.value.querySelectorAll('.travel-map__toolbar, [data-map-overlay], .leaflet-control-attribution')].some(element => {
    const other = element.getBoundingClientRect()
    return other.width && other.height && rect.left < other.right && rect.right > other.left && rect.top < other.bottom && rect.bottom > other.top
  })
  if (covers || rect.left < frame.left || rect.right > frame.right || rect.top < frame.top || rect.bottom > frame.bottom) focusOn(current, { keepZoom: true })
}
// A card that grows (a date row, an error) may reach the pin, so look again.
let cardObserver = null
watch(() => quickCard.value?.$el, element => {
  cardObserver?.disconnect(); cardObserver = null
  if (!(element instanceof Element) || typeof ResizeObserver === 'undefined') return
  let height = element.offsetHeight
  cardObserver = new ResizeObserver(() => {
    if (element.offsetHeight === height) return
    height = element.offsetHeight
    keepDraftVisible()
  })
  cardObserver.observe(element)
}, { flush: 'post' })
function openDraft(values) {
  const next = createDraft(values)
  if (!next) return false
  draft.value = next; draftKey.value++; draftName.value = next.name; draftError.value = ''; draftPlanId.value = null
  autoFitHold.value = true; picking.value = false; addOpen.value = false; personalOpen.value = false; mapNotice.value = ''
  mapCanvas.value?.closeMenus()
  closeViewer(); clearSelection()
  return true
}
function discardDraft() {
  const hadFocus = Boolean(quickCard.value?.$el?.contains?.(document.activeElement))
  draft.value = null; draftName.value = ''; draftError.value = ''; draftPlanId.value = null; tapUndo = null
  if (hadFocus) restoreLostFocus()
}
// The card returns focus to its opener; when that button is gone, 전체 보기 takes it.
function restoreLostFocus() {
  setTimeout(() => { if (!document.activeElement || document.activeElement === document.body) mapCanvas.value?.focusFitAll() }, 0)
}
// false: the save is running, or the user chose to keep what they typed.
function closeDraft() {
  if (!draft.value) return true
  if (draftSaving.value) return false
  if (quickCard.value) return quickCard.value.requestClose()
  if (draftDirty.value && !window.confirm('작성 중인 장소를 지울까요?')) return false
  discardDraft()
  return true
}

function cancelTap() { clearTimeout(tapTimer); tapTimer = 0 }
function searchInput() { return homeRoot.value?.querySelector('.map-search') }
function onMapPointerDown(event) {
  if (!event.target.closest?.('.travel-map__canvas')) return
  // What was open when this press started; the press itself may close some of it.
  tapState = {
    x: event.clientX, y: event.clientY,
    menu: addOpen.value || personalOpen.value || Boolean(mapCanvas.value?.hasOpenMenu()) || Boolean(homeRoot.value?.querySelector('.map-search__popup')?.getClientRects().length),
    selection: Boolean(selection.value) || Boolean(mapElement.value?.querySelector('.travel-map-pin-popup')),
    draft: Boolean(draft.value),
    // On a phone the list is a sheet over the map; on a desktop it is a panel beside it.
    list: phone.value && listShown.value,
  }
  if (homeRoot.value?.querySelector('.record-list-manage [aria-expanded="true"]')) tapState.menu = true
}
function onMapDoubleClick(event) {
  if (!event.target.closest?.('.travel-map__canvas') || event.target.closest('.leaflet-popup')) return
  // The second click of a double click may land on the pin the first one has just placed.
  const marker = event.target.closest('.leaflet-marker-icon')
  if (marker && !marker.title.startsWith('검색 후보 새')) return
  // A double click zooms. Drop the waiting tap and take back a pin its first click already placed.
  cancelTap()
  const undo = tapUndo
  tapUndo = null
  if (!undo || performance.now() - undo.at > UNDO_WINDOW || draftName.value.trim() || draftSaving.value) return
  if (undo.previous) draft.value = undo.previous
  else discardDraft()
}
function onMapTap(point) {
  const state = tapState || {}
  tapState = null
  // The map keeps the press from moving focus, so the search box gives it up here.
  const search = searchInput()
  if (search?.contains(document.activeElement)) document.activeElement.blur()
  const now = performance.now()
  const again = lastTap && now - lastTap.at < DOUBLE_TAP && Math.hypot((state.x ?? 0) - lastTap.x, (state.y ?? 0) - lastTap.y) < 30
  lastTap = { at: now, x: state.x ?? 0, y: state.y ?? 0 }
  if (tapTimer || again) { cancelTap(); return }
  if (draftSaving.value) return
  if (state.menu || state.selection || state.list) {
    if (state.list) hideList()
    addOpen.value = false; personalOpen.value = false; mapCanvas.value?.closeMenus()
    clearSelection()
    return
  }
  if (state.draft && draft.value && draftName.value.trim()) { closeDraft(); return }
  const longitude = ((point.longitude + 180) % 360 + 360) % 360 - 180
  const session = epoch
  tapTimer = setTimeout(() => {
    tapTimer = 0
    if (session !== epoch || props.dockOpen || routeEditing.value || viewerPhoto.value || draftSaving.value) return
    placePin({ latitude: point.latitude, longitude }, 'tap')
  }, TAP_WAIT)
}
// A card without a name moves its pin; otherwise a new card opens.
function placePin(point, source) {
  const previous = draft.value
  if (previous && !draftName.value.trim()) {
    const next = createDraft({ ...point, source })
    if (!next) return
    draft.value = next; draftError.value = ''; picking.value = false
  } else {
    if (!closeDraft() || !openDraft({ ...point, source })) return
    searchRows.value = []; searchBox.value?.clear()
  }
  tapUndo = source === 'tap' ? { at: performance.now(), previous } : null
  keepDraftVisible()
}

function chooseLocation(row) {
  if (draftSaving.value || !closeDraft()) return false
  searchRows.value = []
  if (!openDraft({ ...row, source: 'search' })) return false
  // The card mounts first, so that the camera keeps the pin clear of it.
  const current = draft.value
  nextTick(() => { if (draft.value === current) focusOn(current) })
  return true
}
async function chooseMine(place) {
  if (draftSaving.value || !closeDraft()) return
  const session = epoch
  let row = catalog.value.PLACE.find(item => String(item.id) === String(place.id))
  if (!row) {
    try { row = (await fetchCalendarPlaceSource(place.id))?.place } catch { row = null }
    if (session !== epoch) return
  }
  row ||= { id: place.id, name: place.name, latitude: place.latitude, longitude: place.longitude, collectionIds: [] }
  await showPlace(row)
}
// Chosen from the search or the list: pinned and revealed, so no viewport answer or filter hides it.
async function showPlace(row) {
  const session = epoch
  searchRows.value = []; picking.value = false; autoFitHold.value = true; mapNotice.value = ''
  clearSelection()
  pinPlace(row)
  revealedPlace.value = row
  await nextTick()
  if (session !== epoch) return
  selectPlacePin(row.id)
  focusOn(row)
}
function pinPlace(place) {
  pinnedPlaces.value = [...pinnedPlaces.value.filter(row => String(row.id) !== String(place.id)), place].slice(-PINNED_MAX)
}
function selectPlacePin(id) {
  return selectSavedPin(row => row.sourceLayer === 'myPlaces' && String(row.recordMapPlaceId) === String(id))
}
// A place with photos is drawn as a thumbnail instead of a plain pin.
function selectSavedPin(match) {
  const photos = effectiveDisplayMode.value === 'pin' ? ['photo', data.value.photoPins] : ['cluster', data.value.photoClusters]
  for (const [kind, rows] of [['marker', data.value.markers], photos]) {
    const item = rows.find(match)
    if (!item) continue
    selection.value = { kind, item }
    if (kind === 'marker') selectedMarkerId.value = item.markerId ?? item.id
    if (kind === 'photo') selectedPhotoId.value = item.mediaId
    if (kind === 'cluster') selectedClusterId.value = item.id
    return true
  }
  return false
}

function onFocusResult(row) { focusedSearchId.value = searchMarkerId(row) }
function onSearchResults(rows) {
  searchRows.value = rows; focusedSearchId.value = null
  if (rows.length) autoFitHold.value = true
  if (rows.length && phone.value) hideList()
}

function toggleAdd() { addOpen.value = !addOpen.value }
function startPicking() {
  if (!closeDraft()) return
  clearSelection(); searchRows.value = []; searchBox.value?.clear()
  picking.value = true
  // After the menu has handed its focus back.
  setTimeout(() => centerButton.value?.focus({ preventScroll: true }), 0)
}
function cancelPicking() {
  picking.value = false
  nextTick(() => mapElement.value?.querySelector('.unified-map__add-button')?.focus({ preventScroll: true }))
}
function placeAtCenter() {
  const center = midpoint(viewport.value)
  if (center) placePin(center, 'center')
}
let popPicking = null
watch(picking, active => {
  popPicking?.(); popPicking = null
  if (active) popPicking = pushEscape(cancelPicking)
})
function addPhotos({ planId, files }) {
  if (!closeDraft()) return
  picking.value = false
  if (planId == null) emit('add-photo', files, captureMapTarget())
  else emit('open-travel', { kind: 'photos', planId, files })
}
function addRoute({ planId }) {
  if (planId == null) { beginRouteCreate(); return }
  if (!closeDraft()) return
  picking.value = false
  emit('travel-action', { action: 'routes', planId })
}
function createTrip() {
  if (!closeDraft()) return
  picking.value = false
  emit('travel-action', { action: 'create-plan' })
}
// From the card: the draft waits while the travel screen creates the trip.
function createTripForDraft() {
  awaitingTrip.value = true
  emit('travel-action', { action: 'create-plan' })
}
// The host calls this when a trip was created. true: go back to the card.
function tripCreated(id) {
  if (!awaitingTrip.value || !draft.value) return false
  draftPlanId.value = id
  return true
}

async function saveDraft({ name, planId, date, linkToMap }, { openEditor = false } = {}) {
  if (draftSaving.value || !draft.value) return
  const session = epoch, current = { ...draft.value, name }
  const mapTarget = captureMapTarget()
  draftSaving.value = true; draftError.value = ''
  let saved
  try {
    saved = planId == null
      ? await recordMapApi.place(null, draftToPlacePayload(current))
      : await createTravelMemory(planId, draftToMemoryPayload(current, date))
  } catch (error) {
    if (session !== epoch) return
    draftSaving.value = false
    draftError.value = error.message || '장소를 저장하지 못했습니다.'
    return
  }
  if (session !== epoch) return
  autoFitHold.value = true
  if (planId == null && saved?.id != null) pinPlace({ collectionIds: [], ...saved })
  discardDraft()
  draftSaving.value = false
  restoreLostFocus()
  if (planId == null && linkToMap && mapTarget && saved?.id != null) await linkCreated(mapTarget, 'PLACE', saved.id)
  else await refresh()
  if (session !== epoch) return
  if (openEditor && saved?.id != null) emit('open-travel', { kind: 'photo-editor', planId, recordId: saved.id })
  await nextTick()
  if (session !== epoch) return
  const match = planId == null
    ? row => row.sourceLayer === 'myPlaces' && String(row.recordMapPlaceId) === String(saved?.id)
    : row => row.sourceLayer === 'myTrips' && String(row.sourceRecordId) === String(saved?.id)
  const shown = saved?.id != null && data.value.markers.some(match)
  // Another card or selection the user opened meanwhile stays as it is.
  if (shown && !draft.value && !selection.value && !openEditor) selectSavedPin(match)
  mapNotice.value = shown || saved?.id == null ? `‘${name}’을(를) 저장했습니다.`
    : selectedPersonalMap.value ? '저장했습니다. 지금 보는 지도에는 담지 않아 표시되지 않습니다.'
      : `‘${name}’을(를) 저장했습니다. 지금 보기에는 표시되지 않습니다.`
}
// 자세히: the place goes to the full form unsaved; a trip record is saved first, then edited.
function openDetails(payload) {
  if (!draft.value || draftSaving.value) return
  if (payload.planId != null) { saveDraft(payload, { openEditor: true }); return }
  const { latitude, longitude, country, region } = draft.value
  const target = payload.linkToMap ? captureMapTarget() : null
  discardDraft()
  emit('add-place', { name: payload.name, latitude, longitude, country, region }, target)
}

// ---- screens reached from the home map never drop a typed name silently ----
function leaveTo(event, payload) {
  if (!closeDraft()) return
  picking.value = false
  emit(event, payload)
}
async function openPersonal({ create = false } = {}) {
  if (!closeDraft()) return
  mapCanvas.value?.closeMenus()
  addOpen.value = false; picking.value = false; personalOpen.value = true
  await nextTick(); await nextTick()
  if (create) personalPanel.value?.focusCreate()
  else homeRoot.value?.querySelector('.record-map-home__personal header button')?.focus({ preventScroll: true })
}
function closePersonal() {
  personalOpen.value = false
  nextTick(() => mapElement.value?.querySelector('.unified-map__menu--maps > summary')?.focus({ preventScroll: true }))
}
// A pointer choice closes the menu; arrow keys keep it open to move through the list.
function chooseMap(id) { personal.select(id) }
function onMapChoiceClick(event) { if (event.detail > 0) setTimeout(() => mapCanvas.value?.closeMenus(), 0) }

// ---- the list beside the map and the one card for whatever is chosen ----
const phoneQuery = window.matchMedia('(max-width: 760px)')
const phone = ref(phoneQuery.matches)
function onPhoneChange(event) { phone.value = event.matches }
phoneQuery.addEventListener('change', onPhoneChange)
const PAGE_SIZE = 30
const listOpen = ref(!phoneQuery.matches), listTab = ref('places'), listQuery = ref('')
const listLoading = ref(false), listError = ref(''), listRevision = ref(0)
const listPanel = ref(null), placeCard = ref(null), listButton = ref(null)
let listSequence = 0, listTimer = 0, listLoadedKey = '', listScroll = 0, reopenList = false, pickedFromList = false

// The host dock, the route editor and the personal map panel take the list's place.
const listShown = computed(() => listOpen.value && !props.dockOpen && !routeEditing.value && !personalOpen.value)
const cardShown = computed(() => Boolean(selection.value) && !draft.value && !props.dockOpen && !routeEditing.value && !(phone.value && personalOpen.value))

function resetList() {
  clearTimeout(listTimer); listSequence++; listLoadedKey = ''; listScroll = 0; reopenList = false
  placeList.value = emptyPlaceList(); searchedPlaces.value = []; listRevision.value++
  listOpen.value = !phoneQuery.matches; listTab.value = 'places'; listQuery.value = ''; listLoading.value = false; listError.value = ''
}
async function loadPlaces(from, to) {
  const sequence = ++listSequence, session = epoch, q = listQuery.value.trim()
  const valid = () => sequence === listSequence && session === epoch
  listLoading.value = true; listError.value = ''
  const next = from ? { ...placeList.value } : emptyPlaceList()
  try {
    for (let page = from; page < to; page++) {
      const result = await recordMapApi.overview({ q, page, size: PAGE_SIZE, state: 'ALL' })
      if (!valid()) return
      next.places = [...new Map([...next.places, ...(result?.places || [])].map(row => [String(row.id), row])).values()]
      next.visits = [...new Map([...next.visits, ...(result?.visits || [])].map(row => [String(row.id), row])).values()]
      next.totalPages = Number(result?.totalPages) || 0
      next.total = result?.totalPlaces ?? next.places.length
      next.pages = page + 1
      if (next.pages >= next.totalPages) break
    }
    placeList.value = next
  } catch {
    if (valid()) { listError.value = '장소 목록을 불러오지 못했습니다.'; listLoadedKey = '' }
  } finally { if (valid()) listLoading.value = false }
}
// Loaded while the list is on screen; a new word or a refresh of the records loads again.
watch(() => [listShown.value, listQuery.value.trim(), listRevision.value, props.currentUser?.id], () => {
  if (!listShown.value || !validUser(props.currentUser)) return
  const key = `${epoch}:${listRevision.value}:${listQuery.value.trim()}`
  if (key === listLoadedKey) return
  const sameQuery = listLoadedKey.split(':').slice(2).join(':') === listQuery.value.trim()
  const pages = sameQuery && listLoadedKey ? Math.max(1, placeList.value.pages) : 1
  listLoadedKey = key
  clearTimeout(listTimer); listSequence++; listLoading.value = true
  listTimer = setTimeout(() => loadPlaces(0, pages), 250)
})
function morePlaces() { if (!listLoading.value) loadPlaces(placeList.value.pages, placeList.value.pages + 1) }
function retryPlaces() { loadPlaces(0, Math.max(1, placeList.value.pages)) }

// With a personal map chosen the list shows only what is on that map.
const listRows = computed(() => {
  const filter = personalFilter.value, query = listQuery.value
  let placeItems
  if (filter) {
    const ids = new Set(filter.PLACE)
    placeItems = placeRows({ places: catalog.value.PLACE.filter(row => ids.has(String(row.id))), visits: hydrated.value.visits }, { query })
  } else placeItems = placeRows(placeList.value)
  const planIds = filter && new Set(filter.TRAVEL_PLAN)
  const tripItems = tripRows(travelPlans.value, trips.value, { query }).filter(row => !planIds || planIds.has(row.id))
  return { places: placeItems, trips: tripItems, routes: routeRows(visibleRoutes.value, { query }) }
})
const listCounts = computed(() => ({
  places: personalFilter.value ? listRows.value.places.length : placeList.value.total,
  trips: listRows.value.trips.length, routes: listRows.value.routes.length,
}))

// The panel searched the server: keep what it found so that adding it passes the ownership check.
function addCatalogPlaces(found) {
  searchedPlaces.value = [...new Map([...searchedPlaces.value, ...found].map(row => [String(row.id), row])).values()]
}

function setListTab(tab) { listTab.value = tab; listScroll = 0 }
function setListQuery(query) { listQuery.value = query; listScroll = 0 }
function openList() {
  reopenList = false; listOpen.value = true
  nextTick(() => listPanel.value?.focus())
}
function hideList() { reopenList = false; listOpen.value = false }
function closeList() {
  hideList()
  nextTick(() => listButton.value?.focus({ preventScroll: true }))
}
// Saved before the list leaves the screen and put back when it returns.
watch(listShown, async shown => {
  if (!shown) { listScroll = listPanel.value?.getScrollTop() ?? listScroll; return }
  await nextTick()
  listPanel.value?.setScrollTop(listScroll)
})
// On a phone the list and a card are never open together.
watch(() => phone.value && Boolean(selection.value || draft.value || picking.value), async busy => {
  if (busy) {
    if (!listOpen.value) return
    listScroll = listPanel.value?.getScrollTop() ?? listScroll
    reopenList = pickedFromList
    listOpen.value = false
    return
  }
  if (!reopenList) return
  reopenList = false; listOpen.value = true
  const key = pickedFromList
  await nextTick(); await nextTick()
  if (key) listPanel.value?.focusRow(key)
})

async function selectRow(row) {
  if (!closeDraft()) return
  picking.value = false
  pickedFromList = `${row.kind}:${row.id}`
  const session = epoch
  if (row.kind === 'place') await showPlace(row.raw)
  else if (row.kind === 'route') {
    clearSelection(); closeViewer()
    selectItem('route', row.raw)
    autoFitHold.value = true; mapNotice.value = ''
    await nextTick()
    if (session === epoch) mapCanvas.value?.focusRoute(row.raw)
  } else {
    clearSelection(); closeViewer(); searchRows.value = []
    selection.value = { kind: 'trip', item: { id: `trip:${row.id}`, sourceLayer: 'myTrips', planId: row.id, title: row.title, secondary: row.secondary } }
    autoFitHold.value = true; mapNotice.value = ''
    await nextTick()
    if (session === epoch) fitTrip(row.id)
  }
  if (session !== epoch || !phone.value) return
  await nextTick()
  placeCard.value?.focus()
}
// A pin chosen on the map is not a list choice: closing its card must not bring the list back.
function selectPin(kind, item) { pickedFromList = false; selectItem(kind, item) }

function fitTrip(planId) {
  const bounds = tripBounds(trips.value, planId)
  if (!bounds.length) return
  autoFitHold.value = true
  mapCanvas.value?.fitBounds(bounds)
}
function focusSelection() {
  const { kind, item } = selection.value || {}
  if (kind === 'route') mapCanvas.value?.focusRoute(item)
  else if (item) fitTrip(item.planId)
}
function closeCard() {
  const hadFocus = Boolean(placeCard.value?.$el?.contains?.(document.activeElement))
  clearSelection()
  if (hadFocus) restoreLostFocus()
}
async function addSelectionToMap(mapId) {
  const source = quickAdd.value, map = personalMaps.value.find(row => String(row.id) === String(mapId))
  if (!source || !map) return
  const session = epoch
  setError('link', ''); mapNotice.value = ''
  const ok = await personal.addLayer(map.id, source.type, source.sourceId)
  await nextTick()
  if (session !== epoch) return
  if (ok) mapNotice.value = `‘${map.name}’ 지도에 담았습니다.`
  else setError('link', personalError.value || `‘${map.name}’ 지도에 담지 못했습니다.`)
}
// Escape closes the photo viewer before the card or the list under it.
let popViewer = null
watch(() => Boolean(viewerPhoto.value), open => {
  popViewer?.(); popViewer = null
  if (open) popViewer = pushEscape(closeViewer)
})

// In fullscreen the map's own Escape handler runs first and would leave fullscreen
// with a card or a menu still open. This listener is registered before the map's.
function onEscapeEarly(event) {
  if (event.key !== 'Escape' || !mapFullscreen.value || event.repeat) return
  if (document.querySelector('[data-map-photo-detail="true"]') || !runTopEscape()) return
  event.preventDefault()
  event.stopImmediatePropagation()
}
window.addEventListener('keydown', onEscapeEarly, true)
watch(() => preferences.value.sharedTrips, () => { sharedRequest = refreshShared() })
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
watch([selection, () => places.value?.placesLimited, () => places.value?.visitsLimited, () => preferences.value.sharedTrips], async () => { await nextTick(); resizeMap() })
onMounted(() => { resizeMap(); window.addEventListener('resize', resizeMap); window.addEventListener('focus', revalidateShared); window.addEventListener('record-shares-changed', revalidateShared); if (typeof ResizeObserver !== 'undefined') { resizeObserver = new ResizeObserver(resizeMap); if (mapElement.value?.parentElement) resizeObserver.observe(mapElement.value.parentElement) } })
onBeforeUnmount(() => { epoch++; clearTimeout(listTimer); popViewer?.(); phoneQuery.removeEventListener('change', onPhoneChange); cancelTap(); cardObserver?.disconnect(); popPicking?.(); window.removeEventListener('keydown', onEscapeEarly, true); viewerRequest++; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); window.removeEventListener('resize', resizeMap); window.removeEventListener('focus', revalidateShared); window.removeEventListener('record-shares-changed', revalidateShared); resizeObserver?.disconnect(); window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: false } })) })
</script>

<template>
  <section ref="homeRoot" class="record-map-home" aria-label="통합 기록 지도">
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-controls">
    <div v-if="picking" class="record-map-home__add record-map-home__picking" role="group" aria-label="새 장소 위치 고르기" data-map-overlay data-pet-keepout>
      <p role="status">지도를 누르거나 위에서 검색하세요.</p>
      <button ref="centerButton" type="button" @click="placeAtCenter">지도 가운데에 놓기</button>
      <button type="button" @click="cancelPicking">취소</button>
    </div>
    <button v-if="!listOpen && !picking" ref="listButton" type="button" class="record-map-home__list-button" data-map-overlay data-pet-keepout @click="openList"><span aria-hidden="true">☰ </span>목록</button>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog">
      <aside v-if="personalOpen" class="record-map-home__personal" data-map-overlay data-map-sheet>
        <header><strong>내 지도 관리</strong><button type="button" @click="closePersonal">닫기</button></header>
        <PersonalRecordMapsPanel ref="personalPanel" :maps="personalMaps" :selected-map-id="personalMapId" :catalog="catalog" :quick-add="quickAdd" :busy="personalBusy" :error="personalError" :notice="personalNotice" @select="personal.select" @create="personal.create" @rename="personal.rename" @remove-map="personal.remove" @add-layer="personal.addLayer" @add-layers="personal.addLayers" @catalog-places="addCatalogPlaces" @remove-layer="personal.removeLayer" @set-visible="personal.setVisible" @move-layer="personal.moveLayer" />
      </aside>
    </Teleport>
    <p v-if="preferences.sharedTrips && sharedLimited" role="status">공유 여행이 많거나 경로가 길어 일부만 표시됩니다. 전체 내용은 공유받은 여행에서 확인하세요.</p>
    <p v-if="errors.link" role="alert">{{ errors.link }}</p>
    <div v-if="preferences.myPlaces && (places?.placesLimited || places?.visitsLimited)" role="status">
      <p v-if="places.placesLimited || viewportLimited">현재 지도 범위에 표시할 장소 또는 방문 기록이 많아 일부만 표시됩니다. 확대하거나 장소 상세에서 확인하세요.</p>
    </div>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
      <TravelPhotoLightbox v-if="viewerPhoto" :photo="viewerPhoto" :photos="viewerPhotos"
        :show-edit-action="canEditViewerPhoto" :show-add-photo-action="canEditViewerPhoto"
        @close="closeViewer" @select-photo="selectViewerPhoto" @edit-photo="editViewerPhoto" @add-photos="pickViewerPhotos" />
      <input ref="viewerUpload" type="file" accept="image/*" multiple hidden @change="submitViewerPhotos" />
    </Teleport>
    <Teleport defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
    <div v-if="routeEditing" class="travel-modal" role="dialog" aria-modal="true" aria-label="지도 경로 편집">
      <section class="travel-modal__dialog record-map-home__editor">
        <header class="record-map-home__editor-header"><strong>경로 편집</strong><AmountPrivacySlot /></header>
        <p v-if="routeCreateTarget" role="status">저장 후 ‘{{ routeCreateTarget.name }}’ 지도에 연결합니다. 원본 경로는 별도로 유지됩니다.</p>
        <p v-if="routeError" class="feedback feedback--error" role="alert">{{ routeError }}</p>
        <RecordMapRouteEditor :initial-route="editingRoute" :saving="routeSaving" @dirty-change="routeDirty = $event" @save="saveRoute" @cancel="routeEditing = false; routeDirty = false; editingRoute = null; routeCreateTarget = null" />
      </section>
    </div>
    </Teleport>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog"><slot name="workspace-panel" /></Teleport>
    <div v-if="currentUser && validUser(currentUser)" ref="mapElement" class="record-map-home__map" :style="{ height: `${mapHeight}px` }" @pointerdown.capture="onMapPointerDown" @dblclick.capture="onMapDoubleClick">
      <UnifiedRecordMapCanvas :key="currentUser.id" ref="mapCanvas" v-bind="data" :layers="canvasLayers" :loading="loading" :error="errorText"
        :saving-defaults="saving" :display-mode="effectiveDisplayMode" :fit-request-key="fitKey"
        :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
        :enable-pick-location="!routeEditing && !dockOpen && !viewerPhoto" @pick-location="onMapTap"
        :focus-target="focusTarget" :auto-fit-hold="autoFitHold" :add-open="addOpen" :map-name="selectedPersonalMap?.name || '전체 기록'"
        @update:layers="setLayers" @save-defaults="saveDefaults" @add="toggleAdd" @menu-open="addOpen = false" @fit-all="fitCurrentView"
        @update:display-mode="setDisplayMode" @clear-selection="clearSelection"
        @select-marker="selectPin('marker', $event)" @select-photo-pin="selectPin('photo', $event)"
        @select-cluster="selectPin('cluster', $event)" @select-route="selectPin('route', $event)"
        @preview-cluster="openPhotoPreview"
        @fullscreen-change="mapFullscreen = $event"
        @viewport-change="viewport = normalizeHomeViewport($event)">
        <template #search>
          <MapSearchBox ref="searchBox" :near="near" :disabled="dockOpen || routeEditing" @select-mine="chooseMine" @select-location="chooseLocation" @results="onSearchResults" @focus-result="onFocusResult" @clear="searchRows = []" />
        </template>
        <template #map-select>
          <fieldset class="record-map-home__map-choices">
            <legend>내 지도</legend>
            <label @click="onMapChoiceClick"><input type="radio" name="record-home-personal-map" :checked="personalMapId == null" @change="chooseMap(null)"><span>전체 기록</span></label>
            <label v-for="map in personalMaps" :key="map.id" @click="onMapChoiceClick"><input type="radio" name="record-home-personal-map" :checked="String(map.id) === String(personalMapId)" @change="chooseMap(map.id)"><span>{{ map.name }}</span></label>
          </fieldset>
          <button type="button" @click="openPersonal({ create: true })">새 지도 만들기</button>
          <button type="button" @click="openPersonal()">내 지도 관리</button>
        </template>
        <template #shares>
          <button type="button" class="record-map-home__shares" @click="leaveTo('open-shares')"><span class="record-map-home__shares-text">공유받은 여행</span><span v-if="pendingShares" class="record-share-badge" :aria-label="`승인 대기 ${pendingShares}건`">{{ pendingShares }}</span></button>
        </template>
        <template #add-menu>
          <MapAddMenu v-if="currentUser && validUser(currentUser)" :open="addOpen" :plans="travelPlans" :default-plan-id="selectedTrip || null"
            @place="startPicking" @photos="addPhotos" @route="addRoute" @create-trip="createTrip" @close="addOpen = false" />
        </template>
        <template #quick-view>
          <select class="unified-map__quick-view" aria-label="지도 빠른 보기" :value="viewPreset" :disabled="loading" @change="setViewPreset($event.target.value)">
            <option value="all">모두 보기</option><option value="routes">경로만</option><option value="pin">핀</option><option value="cluster">사진 묶음</option><option value="places">내 장소만</option>
          </select>
        </template>
        <template #status>
          <div v-if="savedViewActive" class="record-map-home__status" data-map-overlay>
            <span>저장한 보기 적용 중</span>
            <button type="button" @click="showOwnedOverview">내 기록 전체</button>
          </div>
          <p v-if="mapNotice" class="record-map-home__status" data-map-overlay role="status">{{ mapNotice }}</p>
          <p v-if="searchCredit" class="record-map-home__status record-map-home__credit" data-map-overlay>{{ searchCredit }}</p>
        </template>
        <template #empty>
          <div v-if="emptyState" class="record-map-home__empty" role="status">
            <template v-if="emptyState === 'none'">
              <p>아직 지도에 기록이 없습니다.</p>
              <button type="button" @click="startPicking">장소 추가</button>
            </template>
            <template v-else>
              <p>지금 보기에 표시할 기록이 없습니다.</p>
              <button type="button" @click="showOwnedOverview">내 기록 전체</button>
            </template>
          </div>
        </template>
        <template #view-actions>
          <button type="button" @click="showOwnedOverview">내 기록 전체</button>
          <button v-if="savedView" type="button" @click="restoreSavedView">저장한 보기 적용</button>
        </template>
        <template #filters>
          <label v-if="preferences.myPlaces">모음<select v-model="selectedCollection" @change="changeFilter"><option value="">모든 모음</option><option v-for="item in places?.collections || []" :key="item.id" :value="String(item.id)">{{ item.name }}</option></select></label>
          <label v-if="preferences.myTrips">내 여행 선택<select v-model="selectedTrip" @change="changeFilter"><option value="">모든 여행</option><option v-for="item in tripOptions" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
          <label v-if="preferences.sharedTrips">공유 여행 선택<select v-model="selectedSharedTrip" @change="changeFilter"><option value="">모든 공유 여행</option><option v-for="item in sharedTrips" :key="item.shareId" :value="String(item.shareId)">{{ item.name }}</option></select></label>
        </template>
        <template #sheet>
          <RecordListPanel v-if="listShown && currentUser && validUser(currentUser)" ref="listPanel" :tab="listTab" :rows="listRows[listTab]" :counts="listCounts" :query="listQuery"
            :selected-key="selectionKey(selection)" :loading="listTab === 'places' ? listLoading && !personalFilter : loading"
            :has-more="listTab === 'places' && !personalFilter && placeList.pages < placeList.totalPages" :error="listTab === 'places' ? listError : ''"
            @update:tab="setListTab" @update:query="setListQuery" @select="selectRow" @more="morePlaces" @retry="retryPlaces"
            @manage="leaveTo($event === 'places' ? 'open-places' : 'open-travel')" @create-trip="createTrip" @close="closeList" />
          <PlaceCard v-if="cardShown" ref="placeCard" data-pet-keepout :item="selection.item" :kind="selection.kind" :active-maps="personalMaps" :busy="personalBusy || routeSaving"
            @details="openSelection" @photos="openPhotoPreview(selection.item)" @record-visit="openSelection" @focus="focusSelection"
            @play="emit('advanced-playback', { planId: selection.item.planId })" @delete-route="deleteRoute"
            @add-to-map="addSelectionToMap" @create-map="openPersonal({ create: true })" @close="closeCard" />
          <PlaceQuickCard v-if="draft && !dockOpen && !routeEditing" :key="draftKey" ref="quickCard" :draft="draft" :initial-name="draftName" :plans="travelPlans"
            :active-map="selectedPersonalMap" :default-plan-id="draftPlanId ?? (selectedTrip || null)" :saving="draftSaving" :error="draftError"
            @update:name="draftName = $event" @save="saveDraft" @details="openDetails" @create-trip="createTripForDraft" @close="discardDraft" />
        </template>
      </UnifiedRecordMapCanvas>
    </div>
  </section>
</template>

<style scoped>
.record-map-home { width: 100%; min-width: 0; }
.record-map-home__add { position: relative; z-index: 1101; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 8px; pointer-events: auto; background: var(--panel-bg, #fff); color: var(--text, #17202a); border-radius: 6px; padding: 8px; }
.record-map-home__list-button { min-height: 44px !important; min-width: 72px; padding: 8px 12px; pointer-events: auto; background: var(--panel-bg, #fff); color: var(--text, #17202a); border: 1px solid var(--line, #cbd5e1); border-radius: 9px; box-shadow: 0 4px 18px #0002; cursor: pointer; }
.record-map-home__shares { position: relative; }
.record-map-home__shares .record-share-badge { position: absolute; top: -10px; right: -8px; margin: 0; }
/* In fullscreen the map is a dialog, whose span colour would make the count unreadable. */
:global(html body .app-shell .record-map-home .record-map-home__shares .record-share-badge) { color: #fff !important; -webkit-text-fill-color: #fff !important; }
.record-map-home__picking { margin: 0; }
.record-map-home__picking p { flex: 1 0 100%; margin: 0; }
.record-map-home__picking button { min-height: 44px; padding: 8px 12px; }
.record-map-home__map-choices label { display: flex !important; align-items: center; gap: 8px !important; min-height: 44px; overflow-wrap: anywhere; cursor: pointer; }
.record-map-home__map-choices input { flex: 0 0 20px; }
.record-map-home__map-choices ~ button { min-height: 44px; }
.record-map-home__map-choices span { min-width: 0; }
.record-map-home__credit { width: fit-content; }
@media (max-width: 760px) { .record-map-home__status { max-width: calc(100% - 60px); } }
.record-map-home__status, .record-map-home__empty { box-sizing: border-box; background: var(--panel-bg, #fff); color: var(--text, #17202a); border: 1px solid var(--line, #cbd5e1); border-radius: 9px; overflow-wrap: anywhere; }
.record-map-home__status { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px; margin: 6px 0 0; padding: 6px 8px; font-size: .85rem; pointer-events: auto; }
.record-map-home__empty { display: grid; justify-items: center; gap: 6px; padding: 10px 14px; text-align: center; box-shadow: 0 4px 18px #0002; }
.record-map-home__empty p { margin: 0; }
.record-map-home__status button, .record-map-home__empty button { min-height: 44px; padding: 8px 12px; color: var(--text, #17202a); background: var(--panel-bg, #fff); border: 1px solid var(--line, #cbd5e1); border-radius: 9px; cursor: pointer; pointer-events: auto; }
.record-map-home__editor-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.record-map-home__personal header button { min-height: 44px; padding: 8px 12px; }
.record-map-home__personal { position: absolute; z-index: 1090; left: 0; top: 0; width: min(27rem, 45vw); max-height: 100%; overflow: auto; overscroll-behavior: contain; pointer-events: auto; background: var(--panel-bg, #fff); box-shadow: 0 0 24px #0003; }
.record-map-home__personal header { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between; padding: 8px; background: var(--panel-bg, #fff); }
/* Short enough to leave room for the fitted records above it and the map credit below it. */
@media (max-width: 760px) { .record-map-home__personal { top: auto; bottom: 1.25rem; width: 100%; max-height: 40dvh; border-radius: 16px 16px 0 0; } }
.record-map-home__add button { min-height: 44px; padding: 8px 12px; }
.record-map-home__map { width: 100%; min-width: 0; }
.record-map-home__editor { width: min(96vw, 75rem); max-height: 94dvh; overflow: auto; }
</style>
