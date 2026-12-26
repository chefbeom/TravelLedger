<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch, shallowRef } from 'vue'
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
import TripToolbar from './record-map/TripToolbar.vue'
import TripShareDialog from './record-map/TripShareDialog.vue'
import { findPhotoGroup, keepPhotoOrder, onlyPlanId, pruneTripFilter, tagClusterPhoto, tripFilterChoices, tripFilterSummary, tripRecordType, tripStats, tripViewFilter } from '../lib/recordMapTripView.js'
import TripPhotosSheet from './record-map/TripPhotosSheet.vue'
import TripPlaybackBar from './record-map/TripPlaybackBar.vue'
import { useTravelJourneyPlayback } from '../lib/useTravelJourneyPlayback.js'
import { sortTravelJourneyPhotos } from '../lib/travelJourney.js'
import { LIST_TABS, TRIP_LIST_TABS, placeRows, routeRows, selectionKey, tripBounds, tripRecordRows, tripRouteRows, tripRows } from '../lib/recordMapList.js'
import { createDraft, draftMarkers, draftToMemoryPayload, draftToPlacePayload, DRAFT_MARKER_ID } from '../lib/placeDraft.js'
import { SEARCH_COPY, searchNear } from '../lib/diaryPlaceSearch.js'
import { pushEscape, runTopEscape } from '../lib/integratedCalendarEscape.js'
import { buildLocationMarkers } from '../lib/recordMapView.js'
import { usePersonalRecordMaps, filterPersonalMap } from '../lib/personalRecordMaps.js'
import { recordMapApi } from '../lib/recordMapApi.js'
import { fetchLayoutSetting, saveLayoutSetting, fetchTravelMyMapOverview, fetchTravelMyMapPhotoCluster, updateTravelMyMapPhotoClusterRepresentative, fetchTravelPortfolio, fetchCalendarPlaceSource, createTravelMemory, requestRecordMap } from '../lib/api.js'
import { normalizeTravelMapPhoto } from '../lib/travelMapDetails.js'
import { notifyOverlayLayout } from '../lib/overlayLayout.js'
import { HOME_DEFAULTS, HOME_SCOPE, normalizeHomePreferences, toCanvasLayers, fromCanvasLayers, resolveSavedView, HOME_VIEW_PRESETS, buildHomeMapLayers, normalizeHomeViewport, runHomeRequest } from '../lib/recordMapHomeLayers.js'

const props = defineProps({
  currentUser: { type: Object, default: null }, pendingShares: { type: Number, default: 0 }, dockOpen: Boolean,
  // False while another travel screen is shown in its place; the map stays as it was.
  active: { type: Boolean, default: true },
  view: { type: String, default: 'all', validator: value => ['all', 'trip'].includes(value) },
  // What the travel screen reports: { planId, plans, plansLoaded, reloadKey, notice }.
  trip: { type: Object, default: null },
  // 여정 재생 asked for on #travel: { token, planId }.
  playRequest: { type: Object, default: null },
})
// trip-action: { type, payload } for a function of the travel screen.
const emit = defineEmits(['open-places', 'open-travel', 'open-shares', 'add-place', 'add-photo', 'travel-action', 'advanced-playback', 'trip-action', 'play-request-consumed'])
// ---- the trip view: its own state. preferences, viewPreset, displayMode and selectedTrip belong to the all view. ----
const mapView = ref(props.view) // follows props.view only while the map is shown
const tripView = computed(() => mapView.value === 'trip')
const emptyTripFilter = () => ({ planIds: [], country: '', region: '' })
const tripFilter = ref(emptyTripFilter())
const tripDisplayMode = ref('cluster')
const preferences = ref({ ...HOME_DEFAULTS })
const viewPreset = ref('all')
const showPlaces = computed(() => viewPreset.value === 'places' || (viewPreset.value !== 'routes' && preferences.value.myPlaces))
const places = ref(null), trips = ref(null), sharedTrips = ref([]), sharedLimited = ref(false)
const travelPlans = ref([])
// The records ticked in 내 지도 관리; closing the panel, for example by a tap on the map, keeps them.
const personalTicks = reactive(new Map())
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
const tripAction = (type, payload) => emit('trip-action', { type, payload })
let viewerTrigger = null, viewerTriggerPopup = '', viewerRequest = 0, uploadTarget = null
// The same photo's button in a pin popup, also after the popup was drawn anew.
const popupSignature = button => button?.closest('.travel-map-pin-popup')
  ? `${(button.querySelector('img')?.getAttribute('src') || '').split('?')[0]}|${button.textContent.trim()}` : ''
const savedViewActive = ref(false), mapNotice = ref('')
let personalFitPending = false, sharedRequest = null
// The trip view's viewer: 'all' the photos on the map, 'group' those of the open photo group.
const viewerScope = ref('')
const canAddViewerPhoto = computed(() => Boolean(ownedPhotoTarget(viewerPhoto.value)))
// In the trip view a ledger photo is edited on the ledger screen; a photo of unknown kind offers nothing.
const canEditViewerPhoto = computed(() => {
  const photo = viewerPhoto.value
  if (!viewerScope.value) return canAddViewerPhoto.value
  return Boolean(photo?.recordType && photo.planId != null && photo.sourceRecordId != null)
})

function ownedPhotoTarget(photo) {
  if (photo?.sourceLayer !== 'myTrips' || photo.recordType !== 'MEMORY') return null
  const recordId = photo.sourceRecordId ?? photo.sourceRepresentativeRecordId ?? photo.recordId
  return photo.planId != null && /^\d+$/.test(String(recordId ?? '')) ? { kind: 'photo-editor', planId: photo.planId, recordId } : null
}

function closeViewer() {
  viewerRequest++
  viewerPhoto.value = null; viewerPhotos.value = []; viewerScope.value = ''
  const trigger = viewerTrigger, popup = viewerTriggerPopup, request = viewerRequest; viewerTrigger = null; viewerTriggerPopup = ''
  const popupButton = () => trigger?.isConnected ? trigger
    : [...(mapElement.value?.querySelectorAll('.travel-map-pin-popup .travel-map-preview__open') || [])].find(button => popupSignature(button) === popup)
  nextTick(() => {
    if (!popup) { if (trigger?.isConnected) trigger.focus({ preventScroll: true }); return }
    popupButton()?.focus({ preventScroll: true })
    // Leaflet lays the popup out again once the dialog is gone, which drops the focus: give it back
    // while nothing else has taken it.
    for (const delay of [100, 400]) setTimeout(() => {
      if (request === viewerRequest && document.activeElement === document.body) popupButton()?.focus({ preventScroll: true })
    }, delay)
  })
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
  viewerTriggerPopup = popupSignature(viewerTrigger)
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

// The dock of #travel edits the record there; in the trip view the travel screen does, over the map.
function openPhotoTarget(target) {
  if (!tripView.value) { emit('open-travel', target); return }
  closeViewer()
  tripAction('openRecordEditor', { planId: target.planId, recordId: target.recordId, files: target.files })
}
function editViewerPhoto(photo) {
  if (viewerScope.value && photo.recordType !== 'MEMORY') {
    closeViewer()
    fromToolbar('openPhotoEditor', { planId: photo.planId, recordId: photo.sourceRecordId, recordType: photo.recordType })
    return
  }
  const target = ownedPhotoTarget(photo)
  if (target) openPhotoTarget(target)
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
  if (target && files.length) openPhotoTarget({ ...target, files })
}
const viewport = ref(null)
const mapCanvas = ref(null)
const selectedCollection = ref(''), selectedTrip = ref(''), selectedSharedTrip = ref('')
defineExpose({ viewport, refresh, markStale, captureMapTarget, linkCreated, linkSkipped, tripCreated, endJourney })
let epoch = 0, preferenceRevision = 0, resizeObserver = null, sharedSequence = 0, viewportSequence = 0, viewportTimer = null, refreshSequence = 0, tripsSequence = 0
// Set when the records changed, or only the trips were reloaded, while the home map could not show it.
let homeStale = false
// Requests for the trips that are not answered yet; nothing about a missing trip is decided meanwhile.
const tripsFetching = ref(0)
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
// Every row of the chosen trips; the summary and the playback read these.
const tripRowsAll = computed(() => tripViewFilter(trips.value || {}, tripFilter.value))
const tripTagged = computed(() => buildHomeMapLayers(null, tripRowsAll.value, { myTrips: true }))
// ---- journey playback (the trip view). The bar is open while journeyOpen; timers are the composable's. ----
const journeyOpen = ref(false), playBar = ref(null)
// The display mode and the list as they were before the bar was opened.
let journeyBefore = { displayMode: 'cluster', list: false }
// A start still waiting for the camera is dropped by anything that stops or ends the journey.
let journeyStart = 0, fitChosenDay = false, journeyPlanId = null
const playback = useTravelJourneyPlayback({
  photos: () => tripTagged.value.photoPins,
  markers: () => tripTagged.value.markers,
  routes: () => tripTagged.value.routes,
  active: () => props.active && tripView.value,
  focusTarget,
  displayMode: tripDisplayMode,
  resolvePhotoLeg: (...args) => mapCanvas.value?.prepareJourneyLeg(...args),
  cancelPhotoLeg: () => mapCanvas.value?.cancelJourneyLeg(),
  resetSelection: clearSelection,
  clearPlaybackDetails: () => { closeViewer(); closeGroup(); closeCard() },
  requestFit: () => { if (fitChosenDay) nextTick(fitDay) },
})
const { journeyDays, selectedJourneyDay, journeyPhotoPins, journeyPhotoIndex, isJourneyPlaying, activeJourneyPhotoId } = playback
const playDisabled = computed(() => !journeyDays.value.some(day => day.photoCount > 0))
// What is drawn: the chosen trips, or only the day being played.
const tripShownTagged = computed(() => {
  const day = tripView.value ? selectedJourneyDay.value : null
  return day ? buildHomeMapLayers(null, tripViewFilter(trips.value || {}, { ...tripFilter.value, day }), { myTrips: true }) : tripTagged.value
})
const recordData = computed(() => {
  if (tripView.value) return tripShownTagged.value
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
// The trip view says nothing about places, shared trips or routes, which it does not show.
const errorText = computed(() => Object.entries(errors.value)
  .filter(([key, message]) => message && (!tripView.value || ['trips', 'link', 'save'].includes(key))).map(([, message]) => message).join(' '))
// The trip view can be drawn as soon as the trips are there.
const canvasLoading = computed(() => loading.value && (!tripView.value || (trips.value === null && !errors.value.trips)))
const canvasDisplayMode = computed(() => tripView.value ? tripDisplayMode.value : effectiveDisplayMode.value)
const hasTripRows = computed(() => ['markers', 'photoPins', 'photoClusters', 'routes'].some(key => trips.value?.[key]?.length > 0))
// The map data may be a viewport subset, so ask the overview before saying there is nothing yet.
const hasOwnedRecords = computed(() => overviewHasPlaces.value || independentRoutes.value.length > 0
  || ['markers', 'photoPins', 'photoClusters', 'routes'].some(key => trips.value?.[key]?.length > 0))
const viewNarrowed = computed(() => viewPreset.value !== 'all' || Boolean(selectedCollection.value || selectedTrip.value || selectedSharedTrip.value)
  || !preferences.value.myPlaces || !preferences.value.myTrips)
const emptyState = computed(() => {
  if (draft.value || searchRows.value.length || picking.value) return ''
  if (tripView.value) {
    if (canvasLoading.value || errorText.value || !trips.value) return ''
    if (!hasTripRows.value) return 'trip'
    return tripFilterLine.value && !hasMapData() ? 'trip-filtered' : ''
  }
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
  if (tripView.value && item.sourceLayer === 'myTrips') { openTripRecord(kind, item); return }
  if (item.sourceLayer === 'independent') { editingRoute.value = item; routeError.value = ''; routeEditing.value = true; return }
  if (item.sourceLayer === 'sharedTrips') { emit('open-shares', { shareId: item.shareId }); return }
  const target = { kind, sourceLayer: item.sourceLayer, id: item.sourceId ?? item.sourceMediaId ?? null,
    placeId: item.recordMapPlaceId ?? null, recordId: item.sourceRecordId ?? item.sourceRepresentativeRecordId ?? item.recordId ?? null,
    mediaId: item.sourceMediaId ?? null, clusterId: item.sourceClusterId ?? null, planId: item.planId ?? null, routeDate: item.routeDate }
  emit(item.sourceLayer === 'myPlaces' ? 'open-places' : 'open-travel', target)
}
function resizeMap() {
  if (!props.active || !mapElement.value) return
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
  if (tripView.value) {
    const mode = value === 'pin' ? 'pin' : 'cluster'
    if (journeyOpen.value) {
      // A choice made here is kept when the bar closes; a day is drawn as pins, so grouping ends it.
      journeyBefore.displayMode = mode
      if (mode === 'cluster' && selectedJourneyDay.value) selectJourneyDay('')
    }
    tripDisplayMode.value = mode
    return
  }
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
  if (tripView.value) { await fitMap(); return }
  useOverviewPlaces()
  await nextTick()
  await fitMap()
}
function hasMapData() { return Object.values(recordData.value).some(rows => rows.length > 0) }
// Choosing another personal map is an explicit request to see it, so this fit
// also applies after the user has moved the map. An empty map keeps the camera.
async function fitPersonalMap(map) {
  // The initial load ends with its own fit. The trip view does not apply the personal map.
  if (loading.value || tripView.value) return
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
  return !tripView.value && validUser(props.currentUser) && selectedPersonalMap.value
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
  personal.resetSession(); personalTicks.clear(); personalFitPending = false; savedViewActive.value = false; mapNotice.value = ''; sharedRequest = null; hydrationSequence++; hydrated.value = { places: [], visits: [] }; personalOpen.value = false
  resetPlaceFlow()
  resetList()
  resetTripView()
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
  tripsFetching.value++
  const tripsLoad = load('trips', fetchTravelMyMapOverview, value => { trips.value = value })
    .finally(() => { if (session === epoch) tripsFetching.value-- })
  await Promise.all([pref, personal.refresh(), load('places', () => recordMapApi.map({ state: 'ALL' }), value => { setOverview(value); places.value = value }),
    tripsLoad,
    // Opened as the trip map, the travel screen beside it reads the same list: what it already has is
    // taken over. While its request is still on the way, the two share it (requestCoordinator).
    tripView.value && props.trip?.plans?.length ? (travelPlans.value = props.trip.plans)
      : load('portfolio', fetchTravelPortfolio, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }),
    load('routes', () => requestRecordMap('/routes'), value => { independentRoutes.value = Array.isArray(value) ? value : [] })])
  if (session !== epoch) return
  // Applied after the data so that deleted collections and trips can be dropped.
  if (preferenceRevision === initialRevision && savedView.value) {
    // The trip view shows no saved view; the first visit of the all view applies it.
    if (tripView.value) savedViewPending = true
    else if (!await applyFirstSavedView(session)) return
  }
  loading.value = false
  // Only initial load requests a fit; layer toggles and late individual responses do not.
  // The trip view fits by the chosen trip instead.
  if (!tripView.value) fitKey.value++
  nextTick(() => scheduleViewport())
}
// false: another user signed in meanwhile.
async function applyFirstSavedView(session) {
  savedViewPending = false
  applySavedView(savedView.value)
  savedViewActive.value = true
  // Shared trips start loading from their watcher; wait before judging emptiness.
  await nextTick()
  if (preferences.value.sharedTrips) await sharedRequest
  if (session !== epoch) return false
  if (props.active && !tripView.value && savedViewActive.value && !hasMapData()) {
    await showOwnedOverview()
    if (session !== epoch) return false
    mapNotice.value = '저장한 보기에 표시할 기록이 없어 전체를 보여 줍니다.'
  }
  return true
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

function markStale() { homeStale = true }
async function refresh() {
  if (!validUser(props.currentUser)) return
  if (!props.active) { markStale(); return }
  const session = epoch, sequence = ++refreshSequence, tripsRequest = ++tripsSequence
  homeStale = false
  listRevision.value++
  const valid = () => session === epoch && sequence === refreshSequence
  tripsFetching.value++
  const pinnedBefore = new Set(pinnedPlaces.value.map(row => String(row.id)))
  await Promise.all([
    runHomeRequest(() => recordMapApi.map({ state: 'ALL' }), valid, value => { setOverview(value); reconcilePinned(value, pinnedBefore); if (!viewport.value) places.value = value }, () => setError('places', '내 장소를 새로고침하지 못했습니다.')),
    runHomeRequest(fetchTravelMyMapOverview, () => valid() && tripsRequest === tripsSequence, value => { trips.value = value; setError('trips', '') }, () => setError('trips', '내 여행을 새로고침하지 못했습니다.'))
      .finally(() => { if (session === epoch) tripsFetching.value-- }),
    runHomeRequest(fetchTravelPortfolio, valid, value => { travelPlans.value = Array.isArray(value?.plans) ? value.plans : [] }, () => setError('portfolio', '여행 목록을 새로고침하지 못했습니다.')),
    runHomeRequest(() => requestRecordMap('/routes'), valid, value => { independentRoutes.value = Array.isArray(value) ? value : [] }, () => setError('routes', '내 경로를 새로고침하지 못했습니다.')),
  ])
  if (!valid()) return
  // The trip the all view was narrowed to is gone: every trip is shown again.
  if (selectedTrip.value && !errors.value.portfolio && !tripOptions.value.some(row => row.id === selectedTrip.value)) selectedTrip.value = ''
  scheduleViewport()
  if (preferences.value.sharedTrips) refreshShared()
}

// The trip view only needs the trips; the rest follows when the all view is shown again.
async function refreshTrips() {
  if (!validUser(props.currentUser) || !props.active) return
  const session = epoch, sequence = ++tripsSequence
  homeStale = true
  tripsFetching.value++
  try {
    await runHomeRequest(fetchTravelMyMapOverview, () => session === epoch && sequence === tripsSequence,
      value => { trips.value = value; setError('trips', ''); resyncSelection() },
      () => setError('trips', '내 여행을 새로고침하지 못했습니다.'))
  } finally { if (session === epoch) tripsFetching.value-- }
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
  if (!props.active || tripView.value || !viewport.value || !showPlaces.value || loading.value) return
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
  // Loaded again by the refresh that runs when the map is shown.
  if (!props.active) return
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
function revalidateShared() { if (props.active && !tripView.value && preferences.value.sharedTrips) refreshShared() }

async function saveRoute(payload) {
  if (routeSaving.value) return
  const session = epoch, id = editingRoute.value?.sourceId
  routeSaving.value = true; routeError.value = ''
  try {
    const result = await requestRecordMap(id ? `/routes/${encodeURIComponent(id)}` : '/routes', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) })
    if (session !== epoch) return
    independentRoutes.value = [result, ...independentRoutes.value.filter(row => String(row.id) !== String(result.id))]
    routeEditing.value = false; routeDirty.value = false; editingRoute.value = null; clearSelection()
    // The trip view does not draw own routes, so say where it went.
    if (tripView.value) { homeStale = true; mapNotice.value = '‘내 경로’에 저장했습니다.' }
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
// Whether leaving the home map asked about the draft; a hidden map never asks.
let guardOn = false
watch(() => props.active && draftDirty.value && !props.dockOpen && !awaitingTrip.value, on => {
  if (props.active) guardOn = on
  window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: on, message: '작성 중인 장소를 지울까요?' } }))
}, { flush: 'sync' })

function resetPlaceFlow() {
  cancelTap(); tapState = null; lastTap = null; tapUndo = null
  draft.value = null; draftName.value = ''; draftPlanId.value = null; draftSaving.value = false; draftError.value = ''
  searchRows.value = []; focusedSearchId.value = null; focusTarget.value = null; picking.value = false; autoFitHold.value = false
  pinnedPlaces.value = []; revealedPlace.value = null; awaitingTrip.value = false; keptCard.value = null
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
  if (!props.active) return
  let pin = null
  for (let step = 0; step < 20; step++) {
    await pause(50)
    if (draft.value !== current) return
    pin = mapElement.value?.querySelector('.leaflet-marker-icon[title^="새 장소 · "]')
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
  endJourney()
  mapCanvas.value?.closeMenus()
  closeViewer(); clearSelection()
  return true
}
function discardDraft() {
  const hadFocus = Boolean(quickCard.value?.$el?.contains?.(document.activeElement))
  draft.value = null; draftName.value = ''; draftError.value = ''; draftPlanId.value = null; tapUndo = null; keptCard.value = null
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
  if (homeRoot.value?.querySelector('.record-list-manage [aria-expanded="true"], .trip-bar__menu[data-map-sheet]')) tapState.menu = true
}
function onMapDoubleClick(event) {
  if (!event.target.closest?.('.travel-map__canvas') || event.target.closest('.leaflet-popup')) return
  // The second click of a double click may land on the pin the first one has just placed.
  const marker = event.target.closest('.leaflet-marker-icon')
  if (marker && !marker.title.startsWith('새 장소 · ')) return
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
  endJourney()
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
  endJourney()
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
  endJourney()
  picking.value = false
  if (tripView.value && planId != null) tripAction('openImport', { planId, mode: 'photos', files })
  else if (planId == null) emit('add-photo', files, captureMapTarget())
  else emit('open-travel', { kind: 'photos', planId, files })
}
function addRoute({ planId }) {
  if (planId == null) { beginRouteCreate(); return }
  if (!closeDraft()) return
  endJourney()
  picking.value = false
  if (tripView.value) tripAction('openRoutes', { planId })
  else emit('travel-action', { action: 'routes', planId })
}
function askForNewTrip() {
  if (tripView.value) { leftForSettings = true; tripAction('createTravel') }
  else emit('travel-action', { action: 'create-plan' })
}
function createTrip() {
  if (!closeDraft()) return
  endJourney()
  picking.value = false
  askForNewTrip()
}
// From the card: the draft waits while the travel screen creates the trip.
function createTripForDraft() {
  awaitingTrip.value = true
  askForNewTrip()
}
// The host calls this when a trip was created. true: go back to the card.
function tripCreated(id) {
  if (!awaitingTrip.value || !draft.value) return false
  draftPlanId.value = id
  // A card put away while the trip was made must not come back with its old choice.
  keptCard.value = null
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
  else if (tripView.value) await refreshTrips()
  else await refresh()
  if (session !== epoch) return
  if (!props.active) { mapNotice.value = `‘${name}’을(를) 저장했습니다.`; return }
  if (openEditor && saved?.id != null) openPhotoTarget({ kind: 'photo-editor', planId, recordId: saved.id })
  await nextTick()
  if (session !== epoch) return
  const match = planId == null
    ? row => row.sourceLayer === 'myPlaces' && String(row.recordMapPlaceId) === String(saved?.id)
    : row => row.sourceLayer === 'myTrips' && String(row.sourceRecordId) === String(saved?.id)
  const shown = saved?.id != null && data.value.markers.some(match)
  // Another card or selection the user opened meanwhile stays as it is.
  if (shown && !draft.value && !selection.value && !openEditor) selectSavedPin(match)
  if (tripView.value) {
    // The saved place may not be among the trips shown, so name where it went.
    const destination = planId == null ? '내 장소' : knownPlans.value.find(plan => String(plan.id) === String(planId))?.name || '여행'
    mapNotice.value = `‘${destination}’에 저장했습니다.`
    return
  }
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
const listShown = computed(() => props.active && listOpen.value && !props.dockOpen && !routeEditing.value && !personalOpen.value)
// The open photo group takes the card's place; closing it brings the card back.
const cardShown = computed(() => props.active && Boolean(selection.value) && !group.value && !draft.value && !props.dockOpen && !routeEditing.value && !(phone.value && personalOpen.value))

function resetList() {
  clearTimeout(listTimer); listSequence++; listLoadedKey = ''; listScroll = 0; reopenList = false
  placeList.value = emptyPlaceList(); searchedPlaces.value = []; listRevision.value++
  listOpen.value = !phoneQuery.matches; listTab.value = 'places'; listQuery.value = ''; listLoading.value = false; listError.value = ''
}
// A list still being read is read again when it is wanted.
function stopListRead() {
  if (listLoading.value) listLoadedKey = ''
  listSequence++; clearTimeout(listTimer); listLoading.value = false
}
// The list of the all view (tab, word, scroll place, open or closed), kept while the trip view has its own.
let allList = null
// On a phone the list waits while an unsaved place or the picking of one is shown.
function setListOpen(open) {
  const busy = phone.value && Boolean(draft.value || picking.value)
  listOpen.value = open && !busy
  reopenList = open && busy; pickedFromList = false
}
function keepAllList() {
  // A list put away for a card counts as open: the card does not follow to the other view.
  const open = listOpen.value || reopenList
  allList = { tab: listTab.value, query: listQuery.value, scroll: listPanel.value?.getScrollTop() ?? listScroll, open }
  stopListRead()
  listTab.value = 'records'; listQuery.value = ''; listScroll = 0
  setListOpen(open)
}
function restoreAllList() {
  if (!allList) return
  const { tab, query, scroll, open } = allList
  allList = null
  listTab.value = tab; listQuery.value = query; listScroll = scroll
  setListOpen(open)
  nextTick(() => listPanel.value?.setScrollTop(scroll))
}
async function loadPlaces(from, to) {
  if (!props.active) { listLoadedKey = ''; return }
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
// The trip view lists the trips it already has and reads no places.
const placeListShown = computed(() => listShown.value && !tripView.value)
watch(() => [placeListShown.value, listQuery.value.trim(), listRevision.value, props.currentUser?.id], () => {
  if (!placeListShown.value || !validUser(props.currentUser)) return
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

// The trip view lists what is drawn.
const tripListRows = computed(() => ({
  records: tripRecordRows(tripShownTagged.value, { query: listQuery.value }),
  routes: tripRouteRows(tripShownTagged.value, knownPlans.value, { query: listQuery.value }),
}))
const panelRows = computed(() => (tripView.value ? tripListRows.value : listRows.value)[listTab.value] || [])
const panelCounts = computed(() => tripView.value
  ? { records: tripListRows.value.records.length, routes: tripListRows.value.routes.filter(row => row.kind === 'route').length }
  : listCounts.value)
const panelSelectedKey = computed(() => tripView.value
  ? selectionKey(selection.value, { tripView: true, rows: panelRows.value })
  : selectionKey(selection.value))
const TRIP_MANAGE_ITEMS = [
  { label: '기록 목록·편집', event: 'manage', value: 'memories' },
  { label: '경로 관리', event: 'manage', value: 'routes' },
  { label: '새 여행 만들기', event: 'create-trip' },
]
function onListManage(value) {
  if (!tripView.value) leaveTo(value === 'places' ? 'open-places' : 'open-travel')
  else if (value === 'memories') fromToolbar('openMemories', { planId: chosenPlanId.value })
  else fromToolbar('openRoutes')
}

// The panel searched the server: keep what it found so that adding it passes the ownership check.
function addCatalogPlaces(found) {
  searchedPlaces.value = [...new Map([...searchedPlaces.value, ...found].map(row => [String(row.id), row])).values()]
}

function setListTab(tab) { listTab.value = tab; listScroll = 0 }
function setListQuery(query) { listQuery.value = query; listScroll = 0 }
function openList() {
  endJourney()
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
  } else if (row.kind === 'marker' || row.kind === 'cluster') {
    // A record or a group of photos of the trip view.
    closeViewer(); searchRows.value = []
    selectItem(row.kind, row.raw)
    autoFitHold.value = true; mapNotice.value = ''
    await nextTick()
    if (session === epoch) focusOn(row.raw)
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
// The one way a photo is chosen on the map: the viewer's arrows and the playback share it. While the
// bar is open there is no card, only the pin, its popup and the playback's place.
function selectMapPhoto(pin) {
  clearSelection()
  if (journeyOpen.value) playback.selectJourneyPhoto(pin.mediaId)
  else selection.value = { kind: 'photo', item: pin }
  selectedPhotoId.value = pin.mediaId
}
// A pin chosen on the map is not a list choice: closing its card must not bring the list back.
function selectPin(kind, item) {
  pickedFromList = false
  if (!journeyOpen.value || item?.recordMapLocation) { selectItem(kind, item); return }
  pauseJourney()
  if (kind === 'photo') selectMapPhoto(item)
}
// The map itself was pressed, or a popup closed by hand. While the bar is open that only pauses.
function onClearSelection() {
  if (journeyOpen.value) pauseJourney()
  clearSelection()
}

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
  if (open) popViewer = pushEscape(dismissViewer)
})

// In fullscreen the map's own Escape handler runs first and would leave fullscreen
// with a card or a menu still open. This listener is registered before the map's.
function onEscapeEarly(event) {
  // With the playback bar open the map's popup is no layer of its own, so the layers answer first.
  if (!props.active || event.key !== 'Escape' || (!mapFullscreen.value && !journeyOpen.value) || event.repeat) return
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

// ---- kept alive behind the other travel screens ----
// What only the quick card holds, kept while the card is put away and given to the next one.
const keptCard = shallowRef(null)
function keepCardFields() {
  const fields = quickCard.value?.fields()
  if (!fields) return
  draftPlanId.value = fields.planId
  keptCard.value = fields
}
watch(quickCard, card => { if (card) keptCard.value = null }, { flush: 'post' })
// Runs before the map is hidden. A hidden home map keeps no Escape layer, dialog or sheet,
// sends no request and locks nothing; the camera, filters, list and selection stay.
function hideHome() {
  const asked = guardOn
  guardOn = false
  // Before the map is hidden: no timer may move it afterwards.
  pauseJourney()
  dropPlayRequest()
  cancelTap(); tapState = null; lastTap = null; tapUndo = null
  if (homeRoot.value?.contains(document.activeElement)) document.activeElement.blur()
  mapCanvas.value?.closeMenus()
  addOpen.value = false; personalOpen.value = false; picking.value = false
  searchBox.value?.clear()
  shareOpen.value = false; photoDrop.value = false
  closeGroup()
  tripsStale = true
  closeViewer(); uploadTarget = null
  // The leave question has been answered: what it was about is dropped.
  routeEditing.value = false; routeDirty.value = false; editingRoute.value = null; routeCreateTarget.value = null; routeError.value = ''
  if (asked && !draftSaving.value) discardDraft()
  else keepCardFields()
  viewportSequence++; clearTimeout(viewportTimer)
  stopListRead()
}
// A chosen trip record follows the reloaded data, and is closed when it is gone.
function resyncSelection() {
  rehomeGroup()
  const { kind, item } = selection.value || {}
  if (errors.value.trips || !['myTrips', 'independent'].includes(item?.sourceLayer)) return
  if (kind === 'trip') {
    const row = listRows.value.trips.find(entry => String(entry.id) === String(item.planId))
    if (row) selection.value = { kind, item: { ...item, title: row.title, secondary: row.secondary } }
    else if (!tripOptions.value.some(entry => entry.id === String(item.planId))) clearSelection()
    return
  }
  const next = shownItem(kind, item)
  if (next) selection.value = { kind, item: next }
  else clearSelection()
}
// The same record among what is drawn now.
function shownItem(kind, item) {
  const rows = { marker: data.value.markers, photo: data.value.photoPins, cluster: data.value.photoClusters, route: recordData.value.routes }[kind]
  const key = row => String((kind === 'photo' ? row.mediaId : row.id) ?? row.markerId)
  return rows?.find(row => row.sourceLayer === item.sourceLayer && key(row) === key(item))
}
// Until now every visit built the map anew, so coming back must show what was changed elsewhere.
async function showHome() {
  await nextTick()
  if (!props.active) return
  resizeMap()
  if (tripView.value) {
    // Back from the screen that was making a trip: the typed name is guarded again.
    awaitingTrip.value = false
    const reading = refreshTrips()
    tripsStale = false
    if (leftForSettings) {
      leftForSettings = false
      if (!document.activeElement || document.activeElement === document.body) tripBar.value?.focus()
    }
    await reading
    return
  }
  tripsStale = false
  const session = epoch, revision = preferenceRevision
  await refresh()
  if (session !== epoch || !props.active) return
  await applyPendingView(revision)
  if (session !== epoch) return
  resyncSelection()
}
watch(() => props.active, active => { if (!active) hideHome() }, { flush: 'sync' })
// Read before the other props of the same change arrive: had the typed draft just been asked about?
let askedForView = false
watch(() => props.view, () => { askedForView = props.active && guardOn }, { flush: 'sync' })
watch(() => [props.active, props.view], ([active, view], [wasActive]) => {
  // The amount control and the pet keep their places by what is on screen.
  if (active !== wasActive) nextTick(notifyOverlayLayout)
  // A hidden map keeps its view; it changes when the map is shown.
  if (!active) return
  const changed = view !== mapView.value
  if (changed) {
    if (view === 'trip') enterTrip()
    else leaveTrip()
  }
  if (!wasActive) showHome()
  else if (changed && view === 'all') showAllView()
})

// ---- the trip view ----
const tripBar = ref(null), shareOpen = ref(false), photoDrop = ref(false), groupSheet = ref(null)
// The saved view still has to be applied to the all view.
let savedViewPending = false
// A change of the chosen trip waits for the data before the camera moves.
let pendingFit = false
// A trip asked for by the travel screen that no list knows yet.
let wantedPlanId = null
let leftForSettings = false
// The trips may be old until the map that was hidden has read them again.
let tripsStale = false
const knownPlans = computed(() => tripView.value ? props.trip?.plans ?? travelPlans.value : travelPlans.value)
const chosenPlanIds = computed(() => tripFilter.value.planIds)
// The one chosen trip, or '' for all of them or several.
const chosenPlanId = computed(() => chosenPlanIds.value.length === 1 && /^\d+$/.test(chosenPlanIds.value[0]) ? chosenPlanIds.value[0] : '')
function resetTripView() {
  endJourney()
  tripFilter.value = emptyTripFilter(); tripDisplayMode.value = 'cluster'
  shareOpen.value = false; photoDrop.value = false
  closeGroup(); groupSaving.value = null
  savedViewPending = false; leftForSettings = false; tripsStale = false; tripsFetching.value = 0
  wantedPlanId = tripView.value ? String(props.trip?.planId || '') || null : null
  pendingFit = tripView.value
  allList = null
  if (tripView.value) keepAllList()
}
// What neither view takes over from the other.
function leaveOtherView() {
  cancelTap(); tapState = null; lastTap = null; tapUndo = null
  // An unsaved place goes if the user was asked and agreed, or never typed in it. A typed name
  // that nobody asked about stays.
  if (draft.value && !draftSaving.value && (askedForView || !draftDirty.value)) discardDraft()
  askedForView = false
  awaitingTrip.value = false
  closeGroup(); closeViewer(); uploadTarget = null; clearSelection()
  searchRows.value = []; focusedSearchId.value = null; searchBox.value?.clear()
  mapCanvas.value?.closeMenus()
  addOpen.value = false; personalOpen.value = false; picking.value = false; mapNotice.value = ''
  routeEditing.value = false; routeDirty.value = false; editingRoute.value = null; routeCreateTarget.value = null; routeError.value = ''
}
// From the all view, which stays as it is. The trip view starts with every trip, or the one asked for.
function enterTrip() {
  leaveOtherView()
  keepAllList()
  tripFilter.value = emptyTripFilter(); tripDisplayMode.value = 'cluster'
  mapView.value = 'trip'
  wantedPlanId = String(props.trip?.planId || '') || null
  settleRequestedPlan()
  requestTripFit()
  // The home map could not read the trips: this visit tries again.
  if (errors.value.trips && !tripsFetching.value) refreshTrips()
}
// The camera stays where the trip view left it.
function leaveTrip() {
  endJourney()
  dropPlayRequest()
  leaveOtherView()
  shareOpen.value = false; photoDrop.value = false
  wantedPlanId = null; pendingFit = false; leftForSettings = false
  mapView.value = 'all'
  restoreAllList()
}
// Once the all view is shown again: the places it did not read meanwhile, and the saved view.
async function showAllView() {
  const session = epoch, revision = preferenceRevision
  if (homeStale || errors.value.trips) await refresh()
  else { scheduleViewport(); revalidateShared() }
  if (session === epoch) await applyPendingView(revision)
}
// A saved view that arrived while the trip view was shown; a change made since then wins.
async function applyPendingView(revision) {
  if (tripView.value || !props.active || loading.value || !savedViewPending || !savedView.value) return
  if (revision !== preferenceRevision) { savedViewPending = false; return }
  const session = epoch
  if (await applyFirstSavedView(session) && savedViewActive.value) await fitCurrentView()
}
// Every change of the filter: what is no longer drawn is closed and the camera follows. A typed
// new place is never touched.
function applyTripFilter(next) {
  const current = tripFilter.value
  if (next.country === current.country && next.region === current.region && next.planIds.length === current.planIds.length
    && next.planIds.every((id, index) => id === current.planIds[index])) return false
  pauseJourney()
  tripFilter.value = next
  mapNotice.value = ''
  closeGroup()
  closeViewer()
  const { kind, item } = selection.value || {}
  if (item?.sourceLayer === 'myTrips' && !shownItem(kind, item)) closeCard()
  requestTripFit()
  return true
}
const setTripPlans = planIds => applyTripFilter({ ...tripFilter.value, planIds })
// Chosen here; the travel screen is told, and its answer changes nothing.
function chooseTripPlans(planIds) {
  wantedPlanId = null
  tripAction('selectPlan', onlyPlanId(planIds))
  setTripPlans(planIds)
}
// From the toolbar or a card: one trip, or '' for every trip.
function chooseTrip(id) { chooseTripPlans(id ? [String(id)] : []) }
function toggleTripPlan(value, checked) {
  const others = chosenPlanIds.value.filter(id => id !== value)
  chooseTripPlans(checked ? [...others, value] : others)
}
function setTripCountry(country) {
  const { region } = tripFilter.value
  applyTripFilter({ ...tripFilter.value, country, region: !country || region.startsWith(`${country}::`) ? region : '' })
}
function setTripRegion(region) { applyTripFilter({ ...tripFilter.value, region }) }
function resetTripFilter(event) {
  const menu = event.currentTarget.closest('.unified-map__menu-content')
  wantedPlanId = null
  tripAction('selectPlan', '')
  applyTripFilter(emptyTripFilter())
  // The button goes away with the filter.
  nextTick(() => (menu?.querySelector('input[type="checkbox"]') || mapElement.value?.querySelector('.unified-map__menu--view > summary'))?.focus({ preventScroll: true }))
}
const tripChoices = computed(() => tripFilterChoices(trips.value || {}, knownPlans.value, tripFilter.value))
const tripSummary = computed(() => tripStats(tripRowsAll.value))
const tripFiltered = computed(() => Boolean(chosenPlanIds.value.length || tripFilter.value.country || tripFilter.value.region))
const tripFilterLine = computed(() => tripFilterSummary(tripFilter.value, tripChoices.value))
function knownPlanIds() {
  const rows = ['markers', 'photoPins', 'photoClusters', 'routes'].flatMap(key => trips.value?.[key] || [])
  return new Set([...(props.trip?.plans || []).map(plan => String(plan.id)), ...rows.filter(row => row.planId != null).map(row => String(row.planId))])
}
// Applies the trip the travel screen asked for and drops trips that no longer exist. A trip may
// be in one list before the other, so it is only given up when both have answered without it.
function settleRequestedPlan() {
  if (!tripView.value) return
  const known = knownPlanIds()
  if (wantedPlanId && known.has(wantedPlanId)) {
    const planId = wantedPlanId
    wantedPlanId = null
    // A trip asked for by the travel screen must not stay hidden behind a country or region,
    // as on the old map, where choosing a trip replaced them.
    if (chosenPlanIds.value.length !== 1 || chosenPlanIds.value[0] !== planId) applyTripFilter({ ...emptyTripFilter(), planIds: [planId] })
  }
  if (!props.active || tripsStale || tripsFetching.value || !trips.value || errors.value.trips || !props.trip?.plansLoaded) return
  // The trip being played was deleted.
  if (journeyOpen.value && journeyPlanId != null && !known.has(String(journeyPlanId))) endJourney()
  const kept = pruneTripFilter(tripFilter.value, trips.value, known)
  const lost = Boolean(wantedPlanId) || kept.planIds.length !== chosenPlanIds.value.length
  // Also a country or region that no record has any more.
  if (!lost) { applyTripFilter(kept); return }
  wantedPlanId = null
  const gone = id => id != null && !known.has(String(id))
  if (selection.value && gone(selection.value.item.planId)) closeCard()
  if (gone(draftPlanId.value)) draftPlanId.value = null
  applyTripFilter(kept)
  if (kept.planIds.length < 2) tripAction('selectPlan', onlyPlanId(kept.planIds))
}
function requestTripFit() { pendingFit = true; settleTripFit() }
const tripFitReady = () => pendingFit && tripView.value && props.active && !tripsStale && !tripsFetching.value && trips.value && !wantedPlanId
async function settleTripFit() {
  if (!tripFitReady()) return
  const session = epoch
  await nextTick()
  for (let wait = 0; wait < 30 && mapElement.value?.querySelector('.leaflet-zoom-anim'); wait++) await pause(50)
  // Asked again here: a save reports the new trip and the reload of its records together.
  if (session !== epoch || !tripFitReady()) return
  pendingFit = false
  const planId = chosenPlanId.value
  // While a day is chosen only that day is drawn.
  if (selectedJourneyDay.value) { mapCanvas.value?.fitAll(); return }
  // The camera stays when there is nothing to look at.
  if (planId && !tripBounds(trips.value, planId).length) mapNotice.value = '이 여행에는 아직 위치가 있는 기록이 없습니다.'
  else if (!hasMapData()) return
  else if (planId) fitTrip(planId)
  else mapCanvas.value?.fitAll()
}
// The travel screen chose a trip: '' is every trip. With several checked here, '' is our own answer.
watch(() => props.trip ? String(props.trip.planId || '') : null, planId => {
  if (planId === null || !tripView.value) return
  if (planId) {
    if (chosenPlanIds.value.length === 1 && chosenPlanIds.value[0] === planId) { wantedPlanId = null; return }
    wantedPlanId = planId
    settleRequestedPlan()
    return
  }
  wantedPlanId = null
  if (chosenPlanIds.value.length >= 2 || chosenPlanIds.value[0]?.startsWith('name:')) return
  setTripPlans([])
})
watch([trips, () => props.trip?.plans, () => props.trip?.plansLoaded, tripsFetching], () => { settleRequestedPlan(); settleTripFit() }, { flush: 'post' })
// Something was saved on the travel screen.
watch(() => props.trip?.reloadKey, (key, previous) => {
  if (previous === undefined || key === undefined || !tripView.value) return
  if (props.active) refreshTrips()
})

// TripToolbar. Screens that take the map's place or cover it ask about an unsaved place first.
function fromToolbar(type, payload) {
  if (!closeDraft()) return
  pauseJourney()
  picking.value = false
  // The settings screens open on the trip shown here, also after a new trip was given up.
  if (['openTravelManager', 'openRoutes'].includes(type) && !payload?.planId && chosenPlanId.value) tripAction('selectPlan', chosenPlanId.value)
  if (['openMemories', 'openRoutes', 'openTravelManager', 'createTravel', 'openPhotoEditor'].includes(type)) leftForSettings = true
  tripAction(type, payload)
}
function addTripPhotos({ planId, mode, files }) { fromToolbar('openImport', { planId: planId || chosenPlanId.value, mode, files }) }
// 여정 재생 of a route's card: on #travel the host takes it to the trip view first.
function playFromCard(planId) {
  if (!tripView.value) { emit('advanced-playback', { planId }); return }
  chooseTrip(planId)
  startJourney()
}
function openTripRecord(kind, item) {
  if (kind === 'route') { fromToolbar('openRoutes', { planId: item.planId, routeId: item.sourceId, routeDate: item.routeDate }); return }
  fromToolbar('openRecordEditor', { planId: item.planId, recordId: item.sourceRecordId ?? item.sourceRepresentativeRecordId })
}
// Files dropped on the map go to the chosen trip.
const dropPlanName = computed(() => knownPlans.value.find(plan => String(plan.id) === chosenPlanId.value)?.name || '여행')
const takesDrop = event => tripView.value && !shareOpen.value && Array.from(event.dataTransfer?.types || []).includes('Files')
function onMapDragOver(event) {
  if (!takesDrop(event)) return
  event.preventDefault()
  photoDrop.value = true
}
function onMapDragLeave(event) {
  if (event.currentTarget?.contains?.(event.relatedTarget)) return
  photoDrop.value = false
}
function onMapDrop(event) {
  if (!takesDrop(event)) return
  event.preventDefault()
  photoDrop.value = false
  const files = Array.from(event.dataTransfer?.files || [])
  if (!files.length) return
  const gpx = files.some(file => /\.gpx$/i.test(file.name || ''))
  fromToolbar('openImport', { planId: chosenPlanId.value, mode: gpx ? 'all' : 'photos', files })
}

// ---- the trip view's photos: the group sheet and the viewer ----
const GROUP_PAGE = 12
// The open group; the answers for an earlier one are dropped. null: the sheet is closed.
const group = ref(null)
// The representative photo being saved, also when its sheet was closed meanwhile.
const groupSaving = ref(null)
const groupSummary = computed(() => tripTagged.value.photoClusters.find(row => row.id === group.value?.id) ?? group.value?.summary ?? null)
// The photos on the map in the order they were taken (of the chosen day only, once a day is chosen).
const mapPhotos = computed(() => sortTravelJourneyPhotos(tripShownTagged.value.photoPins))
const selectionId = () => {
  const { kind, item } = selection.value || {}
  return item ? `${kind}:${item.sourceLayer}:${item.mediaId ?? item.id}` : ''
}

function openGroup(summary) {
  if (!summary) return
  if (group.value?.id === summary.id) { nextTick(() => groupSheet.value?.focus()); return }
  if (!selection.value) selectPin('cluster', summary)
  if (!selection.value) return
  closeViewer(); mapCanvas.value?.closeMenus()
  const media = summary.sourceRepresentativeMediaId
  group.value = { id: summary.id, sourceId: summary.sourceId, summary, owner: selectionId(), focus: media, selected: null,
    photos: [], total: 0, page: 0, hasNext: false, shifted: false, request: 0, loading: false, loadingMore: false, error: '', retry: null }
  loadGroup(group.value)
  nextTick(() => groupSheet.value?.focus())
}
function closeGroup() {
  if (!group.value) return
  group.value = null
  if (viewerScope.value === 'group') closeViewer()
  // A photo stepped to in the viewer gives the map back to the selection it came from.
  if (selection.value?.kind !== 'photo') selectedPhotoId.value = null
}
// Closed by the user: back to the card, on the button that opens the photos.
async function dismissGroup() {
  closeGroup()
  await nextTick(); await nextTick()
  if (placeCard.value) placeCard.value.focusPhotos()
  else restoreLostFocus()
}
// Choosing something else puts the sheet away.
watch(selectionId, key => { if (group.value && key !== group.value.owner) closeGroup() })

// One more try before the failure is told.
async function fetchGroupPage(sourceId, params, current) {
  try { return await fetchTravelMyMapPhotoCluster(sourceId, params) }
  catch (error) {
    if (!current()) throw error
    return fetchTravelMyMapPhotoCluster(sourceId, params)
  }
}
const groupPhotos = (detail, target) => (detail?.photos ?? []).map(photo => tagClusterPhoto(photo, { ...target.summary, id: target.id, sourceId: target.sourceId })).filter(photo => photo.contentUrl)
function showGroupPage(target, detail, append) {
  const next = groupPhotos(detail, target)
  const known = new Set(append ? target.photos.map(photo => photo.mediaId) : [])
  target.photos = append ? [...target.photos, ...next.filter(photo => !known.has(photo.mediaId))] : next
  target.page = Number(detail?.page) || 0
  target.total = Number(detail?.totalPhotoCount) || target.photos.length
  target.hasNext = Boolean(detail?.hasNext)
}
async function loadGroup(target, more = false) {
  if (more && (target.loadingMore || target.loading || !target.hasNext)) return
  const request = ++target.request, session = epoch
  const current = () => session === epoch && group.value === target && target.request === request
  target.error = ''; target.retry = null
  target.loading = !more; target.loadingMore = more
  try {
    if (more && target.shifted) {
      const again = await fetchGroupPage(target.sourceId, { page: target.page, size: GROUP_PAGE }, current)
      if (!current()) return
      showGroupPage(target, again, true)
      target.shifted = false
      if (!target.hasNext) return
    }
    const detail = await fetchGroupPage(target.sourceId, more ? { page: target.page + 1, size: GROUP_PAGE }
      : { page: 0, size: GROUP_PAGE, focusMediaId: target.focus }, current)
    if (current()) showGroupPage(target, detail, more)
  } catch (error) {
    if (current()) { target.error = error.message || '사진을 불러오지 못했습니다.'; target.retry = () => loadGroup(target, more) }
  } finally { if (current()) { target.loading = false; target.loadingMore = false } }
}
// After a reload the group may have another id; one that is gone closes the sheet.
function rehomeGroup() {
  const target = group.value
  if (!target) return
  const { photoClusters, photoPins } = tripTagged.value
  const saved = groupSaving.value?.group === target ? groupSaving.value.media : null
  if (saved == null && photoClusters.some(row => row.id === target.id)) return
  const next = findPhotoGroup(photoClusters, photoPins, { id: target.id, mediaId: saved ?? target.focus })
  if (!next) { closeGroup(); return }
  const moved = next.id !== target.id
  target.id = next.id; target.sourceId = next.sourceId; target.summary = next; target.focus = next.sourceRepresentativeMediaId
  if (!moved) return
  for (const photo of target.photos) { photo.clusterId = next.id; photo.sourceClusterId = next.sourceId }
  if (selection.value?.kind === 'cluster') {
    selection.value = { kind: 'cluster', item: next }
    selectedClusterId.value = next.id
  }
  target.owner = selectionId()
}
// Photos added or deleted elsewhere: the group is read again.
watch(() => group.value && groupSummary.value?.photoCount, (count, previous) => {
  const target = group.value
  if (!target || previous == null || count == null || count === previous || target.loading || count === target.total) return
  if (groupSaving.value?.group !== target) loadGroup(target)
})

async function saveRepresentative(photo) {
  const target = group.value
  if (!target || groupSaving.value) return
  const session = epoch, saving = { group: target, id: photo.mediaId, media: photo.sourceMediaId }
  groupSaving.value = saving
  target.error = ''; target.retry = null
  let detail
  try {
    detail = await updateTravelMyMapPhotoClusterRepresentative(target.sourceId, photo.sourceMediaId)
  } catch (error) {
    if (session !== epoch) return
    groupSaving.value = null
    if (group.value !== target) return
    target.error = error.message || '대표 사진을 바꾸지 못했습니다.'
    target.retry = () => saveRepresentative(photo)
    // The error and its retry are in the sheet, under the viewer.
    if (viewerScope.value === 'group') dismissViewer()
    return
  }
  if (session !== epoch) return
  const before = { id: target.sourceId, total: target.total }
  await refreshTrips()
  if (session !== epoch) return
  if (group.value === target) {
    // Also when the map could not be read again.
    rehomeGroup()
    // The loaded pages stay when the group is the same; otherwise the answer's first page is shown.
    if (group.value === target && (String(detail?.id) !== String(before.id) || Number(detail?.totalPhotoCount) !== before.total)) {
      target.request++
      target.loading = false; target.loadingMore = false; target.shifted = false
      showGroupPage(target, detail, false)
      // The server lists the representative first, so the borders of its pages moved by one photo:
      // the last page is read once more before the next one.
    } else target.shifted = true
    if (errors.value.trips) {
      target.error = '대표 사진은 저장했지만 지도를 새로고침하지 못했습니다.'
      target.retry = async () => {
        target.error = ''; target.retry = null
        groupSaving.value = saving
        await refreshTrips()
        if (session !== epoch) return
        rehomeGroup()
        groupSaving.value = null
        if (group.value === target && errors.value.trips) target.error = errors.value.trips
      }
    }
  }
  groupSaving.value = null
  // The pressed button of the viewer is locked now; the focus stays in the viewer.
  await nextTick()
  if (viewerScope.value === 'group' && (!document.activeElement || document.activeElement === document.body)) focusViewer()
}
function retryGroup() {
  group.value?.retry?.()
  // `다시 시도` leaves with the error it stood beside.
  nextTick(() => { if (!document.activeElement || document.activeElement === document.body) groupSheet.value?.focus() })
}

// The two lists of the viewer: everything on the map, or the open group.
const viewerEntry = row => ({ ...normalizeTravelMapPhoto(row), recordType: tripRecordType(row) })
const mapViewerPhotos = () => keepPhotoOrder(mapPhotos.value.filter(row => row.photoUrl || row.contentUrl).map(viewerEntry))
const groupViewerPhotos = () => keepPhotoOrder(sortTravelJourneyPhotos(group.value?.photos ?? []).map(viewerEntry))
function openTripViewer(scope, mediaId) {
  if (journeyOpen.value) { pauseJourney(); playback.selectJourneyPhoto(mediaId) }
  const photos = scope === 'group' ? groupViewerPhotos() : mapViewerPhotos()
  const photo = photos.find(row => row.id === mediaId)
  if (!photo) return
  mapCanvas.value?.closeMenus()
  const focused = document.activeElement
  viewerTrigger = focused && focused !== document.body ? focused : null
  viewerScope.value = scope
  viewerPhotos.value = photos
  showViewerPhoto(photo)
  nextTick(focusViewer)
}
function focusViewer() { homeRoot.value?.querySelector('[data-map-photo-detail="true"] [data-modal-close]')?.focus({ preventScroll: true }) }
// The details the map pins do not carry (file name, upload time, kind of record).
async function showViewerPhoto(photo) {
  const sequence = ++viewerRequest, session = epoch
  viewerPhoto.value = photo
  if (viewerScope.value === 'group') {
    const index = viewerPhotos.value.findIndex(row => row.id === photo.id)
    // The pages come representative and newest first, so either end may have more beyond it.
    if (group.value && (index === 0 || index === viewerPhotos.value.length - 1)) loadGroup(group.value, true)
    return
  }
  if (!/^\d+$/.test(String(photo.sourceClusterId ?? '')) || !/^\d+$/.test(String(photo.sourceMediaId ?? ''))) return
  try {
    const detail = await fetchTravelMyMapPhotoCluster(photo.sourceClusterId, { size: GROUP_PAGE, focusMediaId: photo.sourceMediaId })
    if (sequence !== viewerRequest || session !== epoch) return
    const found = [...(detail?.photos ?? []), detail?.representativePhoto].find(row => String(row?.id) === String(photo.sourceMediaId))
    if (!found) return
    const next = { ...photo, originalFileName: found.originalFileName || photo.originalFileName, caption: found.caption || photo.caption,
      uploadedAt: found.uploadedAt, uploadedBy: found.uploadedBy, recordType: found.recordType || photo.recordType }
    viewerPhotos.value = viewerPhotos.value.map(row => row.id === next.id ? next : row)
    viewerPhoto.value = next
  } catch { /* The photo and its place stay usable. */ }
}
// Previous or next in the viewer: the map follows without zooming.
function stepViewer(photo) {
  if (!viewerScope.value) { selectViewerPhoto(photo); return }
  pauseJourney()
  if (viewerScope.value === 'group') {
    if (group.value) { group.value.selected = photo.id; selectedPhotoId.value = photo.id }
  } else {
    const pin = mapPhotos.value.find(row => row.mediaId === photo.id)
    if (pin) selectMapPhoto(pin)
  }
  const latitude = Number(photo.gpsLatitude ?? photo.latitude), longitude = Number(photo.gpsLongitude ?? photo.longitude)
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) focusOn({ latitude, longitude }, { keepZoom: true })
  showViewerPhoto(photo)
}
// The group's pages and its saved representative reach an open viewer.
watch(() => group.value?.photos, () => {
  if (viewerScope.value !== 'group') return
  viewerPhotos.value = groupViewerPhotos()
  viewerPhoto.value = viewerPhotos.value.find(row => row.id === viewerPhoto.value?.id) ?? viewerPhoto.value
})
// Closed by the user. The pin popup that opened it may be drawn anew by now.
function dismissViewer() {
  const scope = viewerScope.value, trigger = viewerTrigger
  closeViewer()
  if (!scope) return
  nextTick(() => {
    if (trigger?.isConnected) return
    if (journeyOpen.value) playBar.value?.focus()
    else if (group.value) groupSheet.value?.focus()
    else if (placeCard.value) placeCard.value.focus()
    else restoreLostFocus()
  })
}
function selectGroupPhoto(photo) {
  group.value.selected = photo.mediaId
  openTripViewer('group', photo.mediaId)
}
// A swipe over the photo is a press of the previous or next button; the viewer has no gesture itself.
let swipeStart = null
function onViewerTouchStart(event) {
  const touch = event.touches[0]
  swipeStart = viewerScope.value && event.touches.length === 1 && event.target.closest?.('.travel-lightbox__media') ? { x: touch.clientX, y: touch.clientY } : null
}
function onViewerTouchEnd(event) {
  const start = swipeStart, touch = event.changedTouches[0]
  swipeStart = null
  if (!start || !touch) return
  const dx = touch.clientX - start.x, dy = touch.clientY - start.y
  if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
  event.currentTarget.querySelector(`.travel-lightbox__nav--${dx < 0 ? 'next' : 'prev'}`)?.click()
}

// The photos of one record on the map: its group when there are several, otherwise the photo.
function openRecordPhotos(marker) {
  const pin = mapPhotos.value.find(row => String(row.sourceRecordId) === String(marker.sourceRecordId))
  const found = pin && tripTagged.value.photoClusters.find(row => row.id === pin.clusterId)
  if (found && Number(found.photoCount) > 1) openGroup(found)
  else if (pin) openTripViewer('all', pin.mediaId)
  else openSelection()
}
// `사진` of the card and the photo of a pin popup. Only a group's summary names a representative.
function openTripPhotos(item) {
  if (!tripView.value || item.sourceLayer !== 'myTrips') { openPhotoPreview(item); return }
  // No group sheet over the playback bar: the popup's photo is opened large.
  if (journeyOpen.value) {
    pauseJourney()
    const media = item.mediaId ?? item.representativeMediaId
    if (media != null) openTripViewer('all', media)
    return
  }
  if (item.representativeMediaId != null) {
    // A group of one photo is that photo: there is nothing to choose in a sheet.
    const cluster = tripTagged.value.photoClusters.find(row => row.id === item.id)
    if (Number(cluster?.photoCount) === 1) openTripViewer('all', cluster.representativeMediaId)
    else openGroup(cluster)
  } else if (item.mediaId != null) openTripViewer('all', item.mediaId)
  else openRecordPhotos(item)
}
function previewPhotos(item) {
  if (tripView.value) openTripPhotos(item)
  else openPhotoPreview(item)
}

// `사진 추가` on the card: the record the card is about, when it is one trip record.
const cardPhotoTarget = computed(() => {
  const { kind, item } = selection.value || {}
  if (!tripView.value || item?.sourceLayer !== 'myTrips' || !['marker', 'photo', 'cluster'].includes(kind)) return null
  if (kind === 'cluster' && Number(item.memoryCount) > 1) return null
  const recordId = item.sourceRecordId ?? item.sourceRepresentativeRecordId
  if (tripRecordType(item) !== 'MEMORY' || item.planId == null || recordId == null) return null
  return { kind: 'photo-editor', planId: item.planId, recordId }
})
function addCardPhotos() {
  uploadTarget = cardPhotoTarget.value
  if (uploadTarget) viewerUpload.value?.click()
}
// `여행 보기` has something to do only while other trips are drawn too.
const otherTripsShown = computed(() => {
  const planId = String(selection.value?.item?.planId ?? '')
  return !tripView.value || ['markers', 'photoPins', 'photoClusters', 'routes'].some(key => tripShownTagged.value[key].some(row => String(row.planId ?? '') !== planId))
})

// ---- journey playback: start, stop, close ----
function pauseJourney() {
  journeyStart++
  playback.pauseJourneyPlayback()
}
// 여정 재생: the chosen day, or the first one with photos.
async function startJourney() {
  if (!tripView.value || !props.active || playDisabled.value || !closeDraft()) return
  if (!journeyOpen.value) journeyBefore = { displayMode: tripDisplayMode.value, list: listOpen.value || reopenList }
  closeViewer(); closeGroup(); clearSelection(); hideList()
  searchRows.value = []; focusedSearchId.value = null; searchBox.value?.clear()
  mapCanvas.value?.closeMenus(); tripBar.value?.closeMenu()
  addOpen.value = false; personalOpen.value = false; picking.value = false; shareOpen.value = false; mapNotice.value = ''
  // The playback moves the camera itself; a fit still waiting would pull it back.
  pendingFit = false
  journeyOpen.value = true
  const chosen = selectedJourneyDay.value
  const day = chosen?.photoCount > 0 ? chosen : journeyDays.value.find(entry => entry.photoCount > 0)
  if (day.key !== chosen?.key) playback.handleJourneyDayChange(day.key)
  else tripDisplayMode.value = 'pin'
  nextTick(() => playBar.value?.focus())
  if (isJourneyPlaying.value) return
  const request = ++journeyStart, session = epoch
  // Leaflet drops a camera move asked for while a zoom is still animating.
  for (let wait = 0; wait < 30 && mapElement.value?.querySelector('.leaflet-zoom-anim'); wait++) await pause(50)
  if (request !== journeyStart || session !== epoch || !journeyOpen.value || !props.active || isJourneyPlaying.value) return
  await playback.toggleJourneyPlayback()
}
// The button of the bar and of the large photo. Starting it puts the large photo away.
function toggleJourney() {
  journeyStart++
  const fromViewer = Boolean(viewerPhoto.value)
  playback.toggleJourneyPlayback()
  if (fromViewer && !viewerPhoto.value) nextTick(() => playBar.value?.focus())
}
function selectJourneyDay(key) {
  journeyStart++
  closeViewer()
  fitChosenDay = true
  playback.handleJourneyDayChange(key)
  fitChosenDay = false
}
async function fitDay() {
  for (let wait = 0; wait < 30 && mapElement.value?.querySelector('.leaflet-zoom-anim'); wait++) await pause(50)
  if (props.active && !isJourneyPlaying.value) mapCanvas.value?.fitAll()
}
// Back to every day and the display mode from before; the camera stays.
function endJourney() {
  if (!journeyOpen.value) return
  journeyStart++
  closeViewer()
  playback.resetJourneyPlayback()
  journeyOpen.value = false; journeyPlanId = null
  clearSelection()
  tripDisplayMode.value = journeyBefore.displayMode
}
// The bar's own close button, and Escape.
function closeJourneyBar() {
  const { list } = journeyBefore
  endJourney()
  if (list && !phone.value) { reopenList = false; listOpen.value = true }
  nextTick(() => [...(homeRoot.value?.querySelectorAll('.trip-bar__button') || [])].find(button => button.textContent.trim() === '여정 재생')?.focus({ preventScroll: true }))
}
watch(selectedJourneyDay, day => { if (day) journeyPlanId = day.planId })
// The records were read again: the playback stays on the same photo, and stops if it is gone.
watch(journeyPhotoPins, (next, previous) => {
  if (!journeyOpen.value) return
  const index = journeyPhotoIndex.value, id = previous?.[index]?.mediaId
  if (id == null || next[index]?.mediaId === id) return
  const at = next.findIndex(row => row.mediaId === id)
  if (at < 0) pauseJourney()
  const target = at < 0 ? Math.min(index, next.length - 1) : at
  playback.journeyPlaybackElapsedMs.value = Math.max(0, playback.journeyPlaybackElapsedMs.value + (target - index) * playback.journeySpeedSeconds.value * 1000)
  journeyPhotoIndex.value = target
})
// A tab in the background is not watched; it does not go on by itself afterwards.
function onVisibilityChange() { if (document.hidden && journeyOpen.value) pauseJourney() }
document.addEventListener('visibilitychange', onVisibilityChange)
// A request from #travel starts once, when its trip is chosen and its records are there.
let playedToken = null
function dropPlayRequest() {
  const token = props.playRequest?.token
  if (!token || token === playedToken || !tripView.value) return
  playedToken = token
  emit('play-request-consumed')
}
function settlePlayRequest() {
  const request = props.playRequest
  if (!request || request.token === playedToken || !tripView.value || !props.active) return
  if (tripsStale || tripsFetching.value || !trips.value || errors.value.trips || !props.trip?.plansLoaded) return
  const planId = String(request.planId)
  // A trip that no list has any more is given up; otherwise wait until it is the chosen one.
  if (chosenPlanId.value !== planId && knownPlanIds().has(planId)) return
  const ready = chosenPlanId.value === planId
  dropPlayRequest()
  if (ready) startJourney()
}
watch([() => props.playRequest?.token, chosenPlanId, trips, tripsFetching, () => props.trip?.plansLoaded, () => props.active, tripView], settlePlayRequest, { flush: 'post' })

async function saveDefaults() {
  if (tripView.value || !validUser(props.currentUser) || saving.value) return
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
onBeforeUnmount(() => { epoch++; journeyStart++; document.removeEventListener('visibilitychange', onVisibilityChange); clearTimeout(listTimer); popViewer?.(); phoneQuery.removeEventListener('change', onPhoneChange); cancelTap(); cardObserver?.disconnect(); popPicking?.(); window.removeEventListener('keydown', onEscapeEarly, true); viewerRequest++; sharedSequence++; viewportSequence++; clearTimeout(viewportTimer); window.removeEventListener('resize', resizeMap); window.removeEventListener('focus', revalidateShared); window.removeEventListener('record-shares-changed', revalidateShared); resizeObserver?.disconnect(); window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: false } })) })
</script>

<template>
  <section ref="homeRoot" class="record-map-home" aria-label="통합 기록 지도" :data-active="active">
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
        <PersonalRecordMapsPanel ref="personalPanel" :maps="personalMaps" :selected-map-id="personalMapId" :ticked="personalTicks" :catalog="catalog" :quick-add="quickAdd" :busy="personalBusy" :error="personalError" :notice="personalNotice" @select="personal.select" @create="personal.create" @rename="personal.rename" @remove-map="personal.remove" @add-layer="personal.addLayer" @add-layers="personal.addLayers" @catalog-places="addCatalogPlaces" @remove-layer="personal.removeLayer" @set-visible="personal.setVisible" @move-layer="personal.moveLayer" />
      </aside>
    </Teleport>
    <p v-if="!tripView && preferences.sharedTrips && sharedLimited" role="status">공유 여행이 많거나 경로가 길어 일부만 표시됩니다. 전체 내용은 공유받은 여행에서 확인하세요.</p>
    <p v-if="errors.link" role="alert">{{ errors.link }}</p>
    <div v-if="!tripView && preferences.myPlaces && (places?.placesLimited || places?.visitsLimited)" role="status">
      <p v-if="places.placesLimited || viewportLimited">현재 지도 범위에 표시할 장소 또는 방문 기록이 많아 일부만 표시됩니다. 확대하거나 장소 상세에서 확인하세요.</p>
    </div>
    <Teleport v-if="currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
      <div class="record-map-home__viewer" @touchstart.capture.passive="onViewerTouchStart" @touchend.capture.passive="onViewerTouchEnd">
        <TravelPhotoLightbox v-if="viewerPhoto" :photo="viewerPhoto" :photos="viewerPhotos"
          :show-edit-action="canEditViewerPhoto" :show-add-photo-action="canAddViewerPhoto"
          :show-representative-action="viewerScope === 'group'" :representative-media-id="groupSummary?.representativeMediaId ?? null"
          :is-representative-saving="Boolean(groupSaving)" :representative-updating-id="groupSaving?.id ?? null"
          @close="dismissViewer" @select-photo="stepViewer" @edit-photo="editViewerPhoto" @add-photos="pickViewerPhotos"
          :playback-state="journeyOpen ? playback.journeyPlaybackState.value : null"
          @toggle-journey-playback="toggleJourney" @journey-speed-change="playback.setJourneyPlaybackSpeed"
          @set-representative="saveRepresentative" />
      </div>
      <input ref="viewerUpload" type="file" accept="image/*" multiple hidden @change="submitViewerPhotos" />
    </Teleport>
    <Teleport v-if="tripView && currentUser && validUser(currentUser)" defer to="#unified-map-home-dialog" :disabled="!mapFullscreen">
      <TripShareDialog :open="shareOpen && active" :plans="trip?.plans || []" :plan-id="chosenPlanIds.filter(id => /^\d+$/.test(id))" @close="shareOpen = false" />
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
    <div v-if="currentUser && validUser(currentUser)" ref="mapElement" class="record-map-home__map" :style="{ height: `${mapHeight}px` }" @pointerdown.capture="onMapPointerDown" @dblclick.capture="onMapDoubleClick"
      @dragover="onMapDragOver" @dragleave="onMapDragLeave" @drop="onMapDrop">
      <p v-if="photoDrop" class="travel-map-drop-hint record-map-home__drop-hint" role="status">사진을 놓으면 ‘{{ dropPlanName }}’에 추가합니다.</p>
      <UnifiedRecordMapCanvas :key="currentUser.id" ref="mapCanvas" :active="active" v-bind="data" :layers="canvasLayers" :loading="canvasLoading" :error="errorText" :show-view-defaults="!tripView"
        :saving-defaults="saving" :display-mode="canvasDisplayMode" :fit-request-key="fitKey"
        :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
        :enable-pick-location="!routeEditing && !dockOpen && !viewerPhoto && !journeyOpen" @pick-location="onMapTap"
        :journey-photo-id="journeyOpen ? activeJourneyPhotoId : null" :journey-playback-active="journeyOpen && isJourneyPlaying"
        :focus-target="focusTarget" :auto-fit-hold="autoFitHold" :add-open="addOpen" :map-name="tripView ? null : selectedPersonalMap?.name || '전체 기록'"
        @update:layers="setLayers" @save-defaults="saveDefaults" @add="toggleAdd" @menu-open="addOpen = false" @fit-all="fitCurrentView"
        @update:display-mode="setDisplayMode" @clear-selection="onClearSelection"
        @select-marker="selectPin('marker', $event)" @select-photo-pin="selectPin('photo', $event)"
        @select-cluster="selectPin('cluster', $event)" @select-route="selectPin('route', $event)"
        @preview-cluster="previewPhotos"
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
          <a v-if="tripView" class="record-map-home__shares record-map-home__to-records" href="#travel">기록 지도</a>
          <button v-else type="button" class="record-map-home__shares" @click="leaveTo('open-shares')"><span class="record-map-home__shares-text">공유받은 여행</span><span v-if="pendingShares" class="record-share-badge" :aria-label="`승인 대기 ${pendingShares}건`">{{ pendingShares }}</span></button>
        </template>
        <template #add-menu>
          <MapAddMenu v-if="currentUser && validUser(currentUser)" :open="addOpen" :plans="knownPlans" :default-plan-id="(tripView ? chosenPlanId : selectedTrip) || null"
            @place="startPicking" @photos="addPhotos" @route="addRoute" @create-trip="createTrip" @close="addOpen = false" />
        </template>
        <template #quick-view>
          <select v-if="!tripView" class="unified-map__quick-view" aria-label="지도 빠른 보기" :value="viewPreset" :disabled="loading" @change="setViewPreset($event.target.value)">
            <option value="all">모두 보기</option><option value="routes">경로만</option><option value="pin">핀</option><option value="cluster">사진 묶음</option><option value="places">내 장소만</option>
          </select>
        </template>
        <template v-if="tripView" #toolbar>
          <TripToolbar v-if="active" ref="tripBar" :plans="trip?.plans || []" :plan-id="chosenPlanId" :notice="trip?.notice || ''"
            :play-disabled="playDisabled" @play="startJourney"
            @select-plan="chooseTrip" @add-photos="addTripPhotos" @share="pauseJourney(); shareOpen = true" @dismiss-notice="tripAction('dismissNotice')"
            @open-import="fromToolbar('openImport', $event)" @open-memories="fromToolbar('openMemories', $event)"
            @open-routes="fromToolbar('openRoutes')"
            @open-setup="fromToolbar('openTravelManager')" @create-travel="fromToolbar('createTravel')" />
        </template>
        <template #status>
          <p v-if="tripView && tripFilterLine && emptyState !== 'trip-filtered'" class="record-map-home__status record-map-home__filter-line" data-map-overlay role="status" :title="tripFilterLine">
            <span>{{ tripFilterLine }}</span>
            <button type="button" @click="resetTripFilter">필터 초기화</button>
          </p>
          <div v-if="savedViewActive && !tripView" class="record-map-home__status" data-map-overlay>
            <span>저장한 보기 적용 중</span>
            <button type="button" @click="showOwnedOverview">내 기록 전체</button>
          </div>
          <p v-if="mapNotice" class="record-map-home__status" data-map-overlay role="status">{{ mapNotice }}</p>
          <p v-if="searchCredit" class="record-map-home__status record-map-home__credit" data-map-overlay>{{ searchCredit }}</p>
        </template>
        <template #empty>
          <div v-if="emptyState" class="record-map-home__empty" role="status">
            <template v-if="emptyState === 'trip'">
              <p>아직 여행 기록이 없습니다. 사진을 추가해 보세요.</p>
              <button type="button" @click="addTripPhotos({ mode: 'photos' })">사진 추가</button>
            </template>
            <template v-else-if="emptyState === 'trip-filtered'">
              <p v-if="tripFilterLine">{{ tripFilterLine }}</p>
              <p>현재 보기 기준에 맞는 기록이 없습니다.</p>
              <button type="button" @click="resetTripFilter">필터 초기화</button>
            </template>
            <template v-else-if="emptyState === 'none'">
              <p>아직 지도에 기록이 없습니다.</p>
              <button type="button" @click="startPicking">장소 추가</button>
            </template>
            <template v-else>
              <p>지금 보기에 표시할 기록이 없습니다.</p>
              <button type="button" @click="showOwnedOverview">내 기록 전체</button>
            </template>
          </div>
        </template>
        <template v-if="!tripView" #view-actions>
          <button type="button" @click="showOwnedOverview">내 기록 전체</button>
          <button v-if="savedView" type="button" @click="restoreSavedView">저장한 보기 적용</button>
        </template>
        <template #filters>
          <template v-if="tripView">
            <div class="record-map-home__trip-summary">
              <dl>
                <div><dt>사진 핀</dt><dd>{{ tripSummary.photoMarkerCount }}</dd></div>
                <div><dt>묶음</dt><dd>{{ tripSummary.photoClusterCount }}</dd></div>
                <div><dt>장소 기록</dt><dd>{{ tripSummary.markerCount }}</dd></div>
                <div><dt>경로 거리</dt><dd>{{ tripSummary.totalDistanceKm.toFixed(2) }}km</dd></div>
              </dl>
              <p>{{ tripSummary.label }}</p>
            </div>
            <fieldset class="record-map-home__trip-choices">
              <legend>여행</legend>
              <div>
                <label v-for="option in tripChoices.plans" :key="option.value">
                  <input type="checkbox" :checked="chosenPlanIds.includes(option.value)" @change="toggleTripPlan(option.value, $event.target.checked)">
                  <span>{{ option.label }}</span><small>{{ option.count }}</small>
                </label>
              </div>
            </fieldset>
            <label>국가<select :value="tripFilter.country" @change="setTripCountry($event.target.value)"><option value="">전체 국가</option><option v-for="option in tripChoices.countries" :key="option.key" :value="option.key">{{ option.label }} ({{ option.count }})</option></select></label>
            <label>지역<select :value="tripFilter.region" @change="setTripRegion($event.target.value)"><option value="">전체 지역</option><option v-for="option in tripChoices.regions" :key="option.key" :value="option.key">{{ option.label }} ({{ option.count }})</option></select></label>
            <button v-if="tripFiltered" type="button" @click="resetTripFilter">필터 초기화</button>
          </template>
          <template v-else>
          <label v-if="preferences.myPlaces">모음<select v-model="selectedCollection" @change="changeFilter"><option value="">모든 모음</option><option v-for="item in places?.collections || []" :key="item.id" :value="String(item.id)">{{ item.name }}</option></select></label>
          <label v-if="preferences.myTrips">내 여행 선택<select v-model="selectedTrip" @change="changeFilter"><option value="">모든 여행</option><option v-for="item in tripOptions" :key="item.id" :value="item.id">{{ item.name }}</option></select></label>
          <label v-if="preferences.sharedTrips">공유 여행 선택<select v-model="selectedSharedTrip" @change="changeFilter"><option value="">모든 공유 여행</option><option v-for="item in sharedTrips" :key="item.shareId" :value="String(item.shareId)">{{ item.name }}</option></select></label>
          </template>
        </template>
        <template #sheet>
          <RecordListPanel v-if="listShown && currentUser && validUser(currentUser)" ref="listPanel" :tab="listTab" :rows="panelRows" :counts="panelCounts" :query="listQuery"
            :tabs="tripView ? TRIP_LIST_TABS : LIST_TABS" :manage-items="tripView ? TRIP_MANAGE_ITEMS : undefined"
            :selected-key="panelSelectedKey" :loading="tripView ? canvasLoading : listTab === 'places' ? listLoading && !personalFilter : loading"
            :has-more="listTab === 'places' && !personalFilter && placeList.pages < placeList.totalPages" :error="listTab === 'places' ? listError : ''"
            @update:tab="setListTab" @update:query="setListQuery" @select="selectRow" @more="morePlaces" @retry="retryPlaces"
            @manage="onListManage" @create-trip="createTrip" @close="closeList" />
          <TripPhotosSheet v-if="group && active" ref="groupSheet" data-pet-keepout :summary="groupSummary" :photos="group.photos" :total-count="group.total"
            :loading="group.loading" :loading-more="group.loadingMore" :can-load-more="group.hasNext" :error="group.error"
            :selected-photo-id="group.selected" :saving-id="groupSaving?.id ?? null"
            @select-photo="selectGroupPhoto" @more="loadGroup(group, true)" @set-representative="saveRepresentative" @retry="retryGroup" @close="dismissGroup" />
          <PlaceCard v-if="cardShown" ref="placeCard" data-pet-keepout :item="selection.item" :kind="selection.kind" :active-maps="personalMaps" :busy="personalBusy || routeSaving"
            :can-add-photos="Boolean(cardPhotoTarget)" :show-trip-focus="otherTripsShown" @add-photos="addCardPhotos"
            @details="openSelection" @photos="openTripPhotos(selection.item)" @record-visit="openSelection" @focus="focusSelection"
            @play="playFromCard(selection.item.planId)" @delete-route="deleteRoute"
            @add-to-map="addSelectionToMap" @create-map="openPersonal({ create: true })" @close="closeCard" />
          <TripPlaybackBar v-if="journeyOpen && active" ref="playBar" data-pet-keepout :days="journeyDays" :selected-day-key="playback.selectedJourneyDayKey.value"
            :is-playing="isJourneyPlaying" :photo-index="journeyPhotoIndex" :photo-count="journeyPhotoPins.length" :speed-seconds="playback.journeySpeedSeconds.value"
            :has-completed="journeyPhotoPins.length > 0 && journeyPhotoIndex === journeyPhotoPins.length - 1"
            :route-count="playback.journeyRouteCount.value" :route-distance-km="playback.journeyRouteDistanceKm.value" :route-follow-enabled="playback.journeyRouteFollowEnabled.value"
            :transition-countdown="playback.journeyTransitionCountdown.value" :transition-day-label="playback.journeyTransitionDay.value?.label ?? ''"
            @select-day="selectJourneyDay" @toggle="toggleJourney" @speed-change="playback.setJourneyPlaybackSpeed" @route-follow-change="playback.setJourneyRouteFollowEnabled"
            @close="closeJourneyBar" />
          <PlaceQuickCard v-if="active && draft && !dockOpen && !routeEditing" :key="draftKey" ref="quickCard" :draft="draft" :initial-name="draftName" :initial-fields="keptCard" :plans="knownPlans"
            :active-map="tripView ? null : selectedPersonalMap" :default-plan-id="draftPlanId ?? ((tripView ? chosenPlanId : selectedTrip) || null)" :saving="draftSaving" :error="draftError"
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
.record-map-home__to-records { box-sizing: border-box; text-decoration: none; }
/* The theme colours every link; this one stands among the map's menu buttons and reads like their summaries,
   which style.css paints a fixed colour in each theme. */
:global(html body .app-shell .record-map-home a.record-map-home__to-records) { color: #f6fff8 !important; -webkit-text-fill-color: #f6fff8 !important; }
:global(html:not([data-theme='toss']) body .app-shell .record-map-home a.record-map-home__to-records) { color: #082f22 !important; -webkit-text-fill-color: #082f22 !important; }
.record-map-home__viewer { display: contents; }
.record-map-home__drop-hint { position: absolute; z-index: 1200; top: 12px; left: 50%; transform: translateX(-50%); box-sizing: border-box; width: max-content; max-width: calc(100% - 32px); margin: 0; padding: 10px 16px; border: 2px solid var(--rm-accent, #3182f6); border-radius: 9px; background: var(--panel-bg, #fff); color: var(--text, #17202a); font-weight: 700; font-size: .9rem; text-align: center; pointer-events: none; overflow-wrap: anywhere; }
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
.record-map-home__filter-line span { min-width: 0; overflow-wrap: anywhere; }
.record-map-home__filter-line button { flex: 0 0 auto; }
/* One low row on a phone, so that the tools leave the map its room; the whole sentence stays in the
   text and the title. The button keeps its 44px: what is below the row reaches over the map. */
@media (max-width: 760px) {
  .record-map-home__status.record-map-home__filter-line { flex-wrap: nowrap; align-items: flex-start; height: 26px; margin-top: 1px; padding: 0 0 0 8px; }
  /* The toolbar over the row gives up some of its frame for it. */
  :global(.record-map-home .unified-map__overlays:has(.record-map-home__filter-line) .trip-bar) { padding-block: 2px; }
  /* With a sheet open the map buttons are a row under the tools, on the right, and below this row;
     its button, which reaches further down, goes to the left. */
  :global(.record-map-home .unified-map:has([data-map-sheet].map-sheet) .record-map-home__status.record-map-home__filter-line button) { order: -1; }
  /* The list gives up a little height, so that the map credit stays clear of the buttons above it. */
  :global(.record-map-home .unified-map:has(.record-map-home__filter-line) .record-list-panel.map-sheet--list) { height: min(calc(55dvh - 14px), 100%); }
  .record-map-home__filter-line span { flex: 1 1 auto; overflow: hidden; line-height: 24px; text-overflow: ellipsis; white-space: nowrap; }
  .record-map-home__status.record-map-home__filter-line button { display: flex; align-items: flex-start; height: 44px; margin: -1px 0 0; padding: 3px 8px 0; font-weight: 700; line-height: 1.4; text-decoration: underline; white-space: nowrap; }
  /* The theme paints every button; this one has only its words, so that nothing hangs below the row. */
  :global(html body .app-shell .record-map-home .record-map-home__filter-line button:not(#_):not(#_)) { background: transparent !important; border: 0 !important; box-shadow: none !important; }
}
/* A short phone has two columns of map buttons beside the row. */
@media (max-width: 760px) and (max-height: 700px) { .record-map-home__status.record-map-home__filter-line { max-width: calc(100% - 108px); } }
/* The shortest phone has no room for the toolbar, the popup of the photo being shown and the playback
   bar together: the toolbar waits until the bar is closed. */
@media (max-width: 760px) and (max-height: 700px) { :global(.record-map-home .unified-map:has(.trip-playback) .trip-bar) { display: none; } }
.record-map-home__trip-summary dl { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin: 0; }
.record-map-home__trip-summary dl div { min-width: 0; padding: 4px 8px; border: 1px solid var(--line, #cbd5e1); border-radius: 9px; }
.record-map-home__trip-summary dt { font-size: .75rem; }
.record-map-home__trip-summary dd { margin: 0; font-weight: 800; overflow-wrap: anywhere; }
.record-map-home__trip-summary p { margin: 6px 0 0; font-size: .8125rem; line-height: 1.5; word-break: keep-all; }
.record-map-home__trip-choices { min-width: 0; }
.record-map-home__trip-choices > div { max-height: 11rem; overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--line, #cbd5e1); border-radius: 9px; }
.record-map-home__trip-choices label { display: flex !important; align-items: center; gap: 8px !important; min-height: 44px; padding: 0 8px; cursor: pointer; }
.record-map-home__trip-choices input { flex: 0 0 20px; width: 20px; height: 20px; margin: 0; }
.record-map-home__trip-choices span { flex: 1 1 auto; min-width: 0; line-height: 1.35; word-break: keep-all; overflow-wrap: anywhere; }
.record-map-home__trip-choices small { flex: 0 0 auto; }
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
.record-map-home__map { position: relative; width: 100%; min-width: 0; }
.record-map-home__editor { width: min(96vw, 75rem); max-height: 94dvh; overflow: auto; }
</style>
