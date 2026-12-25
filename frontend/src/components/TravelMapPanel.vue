<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { buildThumbnailUrl, THUMBNAIL_VARIANTS } from '../lib/mediaPreview'
import { formatCurrency, formatCurrencyByCode, formatDate, formatTime } from '../lib/uiFormat'
import { searchTravelLocations } from '../lib/locationSearch'
import { SEARCH_COPY, searchErrorMessage } from '../lib/diaryPlaceSearch'
import { notifyOverlayLayout } from '../lib/overlayLayout'

const DEFAULT_CENTER = [37.5547, 126.9706]
const DEFAULT_ZOOM = 11

const iconPresetMap = {
  general: { label: '핀' },
  lodging: { label: '숙' },
  food: { label: '식' },
  cafe: { label: '카' },
  museum: { label: '관' },
  sightseeing: { label: '명' },
  shopping: { label: '쇼' },
  transit: { label: '차' },
  route: { label: '길' },
}

const props = defineProps({
  markers: {
    type: Array,
    default: () => [],
  },
  routes: {
    type: Array,
    default: () => [],
  },
  draftPath: {
    type: Array,
    default: () => [],
  },
  draftPathColorHex: {
    type: String,
    default: '#FF6B6B',
  },
  draftPathLineStyle: {
    type: String,
    default: 'SOLID',
  },
  showDraftPointMarkers: {
    type: Boolean,
    default: true,
  },
  selectedPoint: {
    type: Object,
    default: null,
  },
  enablePickLocation: {
    type: Boolean,
    default: true,
  },
  enableDrawRoute: {
    type: Boolean,
    default: false,
  },
  selectedMarkerId: {
    type: [String, Number],
    default: null,
  },
  preserveSelectedPopup: {
    type: Boolean,
    default: false,
  },
  markerRadius: {
    type: Number,
    default: 8,
  },
  hintTitle: {
    type: String,
    default: '지도 조작',
  },
  hintText: {
    type: String,
    default: '지도를 손가락으로 드래그하거나 핀을 눌러 위치와 사진을 확인할 수 있습니다.',
  },
  viewKey: {
    type: [String, Number],
    default: '',
  },
  draggableMarkers: {
    type: Boolean,
    default: false,
  },
  draggableDraftPath: {
    type: Boolean,
    default: false,
  },
  draggableSelectedPoint: {
    type: Boolean,
    default: false,
  },
  highlightedDraftIndex: {
    type: Number,
    default: -1,
  },
  initialMapSize: {
    type: String,
    default: 'default',
  },
  zoomAnimation: { type: Boolean, default: true },
  locationSearch: { type: Function, default: searchTravelLocations },
  autoFit: {
    type: Boolean,
    default: true,
  },
  isVisible: {
    type: Boolean,
    default: true,
  },
  // Phones only: folds the view, size and fit buttons behind `지도 설정`.
  compactToolbar: { type: Boolean, default: false },
})

const emit = defineEmits([
  'pick-location',
  'pick-route-point',
  'move-marker',
  'move-draft-point',
  'move-selected-point',
  'select-marker',
  'select-draft-point',
  'select-selected-point',
  'viewport-mode-change',
  'map-size-change',
])

const mapRootElement = ref(null)
const mapElement = ref(null)
const mapSize = ref(['compact', 'default', 'expanded'].includes(props.initialMapSize) ? props.initialMapSize : 'default')
const viewportMode = ref('keep')
const canFit = ref(false)
const isFullscreen = ref(false)
const searchQuery = ref('')
const searchResults = ref([])
const searchMessage = ref('')
const searchStatus = ref('idle')
const settingsBody = ref(null)
const narrowQuery = typeof window !== 'undefined' ? window.matchMedia?.('(max-width: 720px)') : null
const narrow = ref(Boolean(narrowQuery?.matches))
const foldSettings = computed(() => props.compactToolbar && narrow.value)
function syncNarrow() { narrow.value = Boolean(narrowQuery?.matches) }

let mapInstance = null
let markersLayer = null
let routesLayer = null
let draftLayer = null
let selectedLayer = null
let searchLayer = null
let hasFittedInitialView = false
let searchAbortController = null
let activePopupMarkerId = null
let activePopupOpen = false
let mapResizeFrame = 0

function isTouchMapDevice() {
  if (typeof window === 'undefined') {
    return false
  }

  return Boolean(window.matchMedia?.('(pointer: coarse)').matches || navigator.maxTouchPoints > 0)
}

function createMapOptions() {
  const touchDevice = isTouchMapDevice()

  return {
    zoomControl: true,
    zoomAnimation: props.zoomAnimation,
    markerZoomAnimation: props.zoomAnimation,
    scrollWheelZoom: true,
    dragging: true,
    touchZoom: 'center',
    tap: true,
    keyboard: !touchDevice,
    inertia: true,
    bounceAtZoomLimits: false,
  }
}

function createPopupImage(sourceUrl, className, alt, variant = THUMBNAIL_VARIANTS.mini) {
  const image = document.createElement('img')
  let hasTriedOriginal = false

  image.className = className
  image.src = buildThumbnailUrl(sourceUrl, variant)
  image.alt = alt
  image.loading = 'eager'
  image.decoding = 'async'
  image.fetchPriority = 'high'
  image.addEventListener('error', () => {
    if (!hasTriedOriginal && sourceUrl) {
      hasTriedOriginal = true
      image.src = sourceUrl
      return
    }

    image.remove()
  })

  return image
}

function queueMapResize() {
  if (mapResizeFrame) {
    cancelAnimationFrame(mapResizeFrame)
  }

  mapResizeFrame = requestAnimationFrame(() => {
    mapResizeFrame = 0
    mapInstance?.invalidateSize(false)
  })
}

function cancelQueuedMapResize() {
  if (!mapResizeFrame) {
    return
  }

  cancelAnimationFrame(mapResizeFrame)
  mapResizeFrame = 0
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function normalizeColorHex(value, fallback = '#3182F6') {
  return /^#[0-9A-Fa-f]{6}$/.test(String(value || '').trim()) ? String(value).trim().toUpperCase() : fallback
}

function normalizeMarkerId(value) {
  if (value === null || value === undefined || value === '') {
    return null
  }

  return String(value)
}

function normalizeLineStyle(value) {
  const normalized = String(value || '').trim().toUpperCase()
  if (['SOLID', 'DASHED', 'DOTTED', 'LONG_DASH'].includes(normalized)) {
    return normalized
  }
  return 'SOLID'
}

function dashArrayForLineStyle(value) {
  switch (normalizeLineStyle(value)) {
    case 'DASHED':
      return '10 8'
    case 'DOTTED':
      return '3 10'
    case 'LONG_DASH':
      return '18 10'
    default:
      return undefined
  }
}

function buildPolylineOptions(colorHex, lineStyle, { draft = false } = {}) {
  const normalizedStyle = normalizeLineStyle(lineStyle)

  return {
    color: normalizeColorHex(colorHex, draft ? '#FF6B6B' : '#3182F6'),
    weight: draft ? 4 : 4,
    opacity: draft ? 0.9 : 0.85,
    dashArray: dashArrayForLineStyle(normalizedStyle),
    lineCap: normalizedStyle === 'DOTTED' ? 'round' : 'round',
    lineJoin: 'round',
  }
}

function normalizeIconKey(value) {
  const text = String(value || '').trim().toLowerCase()

  if (!text) return 'general'
  if (text.includes('숙소') || text.includes('호텔') || text.includes('hostel') || text.includes('hotel')) return 'lodging'
  if (text.includes('음식') || text.includes('식당') || text.includes('맛집') || text.includes('restaurant') || text.includes('food')) return 'food'
  if (text.includes('카페') || text.includes('coffee') || text.includes('cafe')) return 'cafe'
  if (text.includes('박물관') || text.includes('전시') || text.includes('museum')) return 'museum'
  if (text.includes('관광') || text.includes('명소') || text.includes('랜드마크') || text.includes('spot') || text.includes('sight')) return 'sightseeing'
  if (text.includes('쇼핑') || text.includes('shopping') || text.includes('mall')) return 'shopping'
  if (text.includes('교통') || text.includes('이동') || text.includes('버스') || text.includes('택시') || text.includes('지하철') || text.includes('transit')) return 'transit'
  if (text.includes('route')) return 'route'
  return 'general'
}

function iconLabelForKey(iconKey) {
  return iconPresetMap[iconKey]?.label || iconPresetMap.general.label
}

function normalizePoint(pointLike) {
  const latitude = Number(pointLike?.latitude ?? pointLike?.lat)
  const longitude = Number(pointLike?.longitude ?? pointLike?.lng)

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return null
  }

  return {
    latitude: Number(latitude.toFixed(7)),
    longitude: Number(longitude.toFixed(7)),
  }
}

function resolveInitialCenter() {
  const selectedPoint = normalizePoint(props.selectedPoint)
  if (selectedPoint) {
    return [selectedPoint.latitude, selectedPoint.longitude]
  }

  const firstMarker = props.markers
    .map((marker) => normalizePoint(marker))
    .find(Boolean)
  if (firstMarker) {
    return [firstMarker.latitude, firstMarker.longitude]
  }

  const firstRoutePoint = props.routes
    .flatMap((route) => route.points ?? [])
    .map((point) => normalizePoint(point))
    .find(Boolean)
  if (firstRoutePoint) {
    return [firstRoutePoint.latitude, firstRoutePoint.longitude]
  }

  const firstDraftPoint = props.draftPath
    .map((point) => normalizePoint(point))
    .find(Boolean)
  if (firstDraftPoint) {
    return [firstDraftPoint.latitude, firstDraftPoint.longitude]
  }

  return DEFAULT_CENTER
}

function thinLinePoints(points, maxPoints = 1200) {
  if (!Array.isArray(points) || points.length <= maxPoints) {
    return points
  }

  const reduced = []
  const step = Math.max(1, Math.ceil((points.length - 1) / (maxPoints - 1)))

  for (let index = 0; index < points.length; index += step) {
    reduced.push(points[index])
  }

  const lastPoint = points[points.length - 1]
  const reducedLastPoint = reduced[reduced.length - 1]
  if (reducedLastPoint !== lastPoint) {
    reduced.push(lastPoint)
  }

  return reduced
}

function createPopupContent(marker) {
  const root = document.createElement('div')
  root.className = 'travel-map__popup'

  const heroPhoto = marker.photoUrl || ''

  if (heroPhoto) {
    root.appendChild(createPopupImage(heroPhoto, 'travel-map__popup-image', marker.title || marker.placeName || '사진'))
  }

  const copy = document.createElement('div')
  copy.className = 'travel-map__popup-copy'

  const title = document.createElement('strong')
  title.textContent = marker.title || marker.placeName || '등록된 위치'
  copy.appendChild(title)

  const location = [marker.country, marker.region, marker.placeName].filter(Boolean).join(' / ')
  if (location) {
    const locationLine = document.createElement('span')
    locationLine.textContent = location
    copy.appendChild(locationLine)
  }

  const visitedAt = [formatDate(marker.visitedDate), marker.visitedTime ? formatTime(marker.visitedTime) : '']
    .filter((item) => item && item !== '-')
    .join(' ')
  if (visitedAt) {
    const dateLine = document.createElement('span')
    dateLine.textContent = visitedAt
    copy.appendChild(dateLine)
  }

  if (marker.amountKrw) {
    const amountLine = document.createElement('span')
    const originalAmount = marker.amount ? ` / ${formatCurrencyByCode(marker.amount, marker.currencyCode)}` : ''
    amountLine.textContent = `${formatCurrency(marker.amountKrw)}${originalAmount}`
    copy.appendChild(amountLine)
  }

  if (marker.uploadedBy) {
    const authorLine = document.createElement('span')
    authorLine.textContent = `작성자 ${marker.uploadedBy}`
    copy.appendChild(authorLine)
  }

  if (marker.isDetailLoading) {
    const loadingLine = document.createElement('span')
    loadingLine.textContent = '상세 정보를 불러오는 중입니다.'
    copy.appendChild(loadingLine)
    root.appendChild(copy)
    return root
  }

  if (marker.photoCount || marker.receiptCount) {
    const metaLine = document.createElement('span')
    metaLine.textContent = marker.receiptCount
      ? `사진 ${marker.photoCount || 0}장 / 영수증 ${marker.receiptCount || 0}장`
      : `사진 ${marker.photoCount || 0}장`
    copy.appendChild(metaLine)
  }

  root.appendChild(copy)
  return root
}

function createSearchPopup(result) {
  const root = document.createElement('div')
  root.className = 'travel-map__popup'

  const copy = document.createElement('div')
  copy.className = 'travel-map__popup-copy'

  const title = document.createElement('strong')
  title.textContent = result.title || '검색 결과'
  copy.appendChild(title)

  const locationLine = document.createElement('span')
  locationLine.textContent = result.displayName
  copy.appendChild(locationLine)

  const coordinateLine = document.createElement('span')
  coordinateLine.textContent = `${result.latitude.toFixed(5)}, ${result.longitude.toFixed(5)}`
  copy.appendChild(coordinateLine)

  root.appendChild(copy)
  return root
}

function buildMarkerIcon({
  type = 'memory',
  colorHex = '#3182F6',
  iconKey = 'general',
  iconText = '',
  active = false,
}) {
  const safeIconKey = normalizeIconKey(iconKey)
  const safeText = escapeHtml(String(iconText || iconLabelForKey(safeIconKey)).slice(0, 2))
  const size = type === 'route' ? [34, 34] : type === 'selected' ? [42, 52] : [40, 52]
  const iconAnchor = type === 'route' ? [17, 17] : [20, 50]

  return L.divIcon({
    className: 'travel-map__icon-root',
    html: `
      <div
        class="travel-map__marker-icon travel-map__marker-icon--${type} travel-map__marker-icon--${safeIconKey}${active ? ' is-active' : ''}"
        style="--marker-color:${normalizeColorHex(colorHex)}"
      >
        <span>${safeText}</span>
      </div>
    `,
    iconSize: size,
    iconAnchor,
    popupAnchor: [0, -28],
    tooltipAnchor: [0, -18],
  })
}

function createMarkerLayer(marker) {
  const point = normalizePoint(marker)
  if (!point) {
    return null
  }

  const markerId = normalizeMarkerId(marker.id)

  const layer = L.marker([point.latitude, point.longitude], {
    draggable: props.draggableMarkers,
    icon: buildMarkerIcon({
      type: 'memory',
      colorHex: marker.colorHex || '#3182F6',
      iconKey: marker.iconKey || marker.category,
      iconText: marker.iconText,
    }),
  })

  layer.bindPopup(() => createPopupContent(marker))
  layer.on('click', (event) => {
    if (event?.originalEvent) {
      L.DomEvent.stopPropagation(event.originalEvent)
      L.DomEvent.preventDefault(event.originalEvent)
    }

    if (props.preserveSelectedPopup && markerId) {
      activePopupMarkerId = markerId
      activePopupOpen = true
    }
    layer.openPopup()
    emit('select-marker', marker)
  })
  layer.on('popupopen', () => {
    if (props.preserveSelectedPopup && markerId) {
      activePopupMarkerId = markerId
      activePopupOpen = true
    }
  })
  layer.on('popupclose', () => {
    if (props.preserveSelectedPopup && markerId === activePopupMarkerId) {
      activePopupOpen = false
    }
  })

  if (props.draggableMarkers) {
    layer.on('dragend', (event) => {
      emit('move-marker', {
        marker,
        point: normalizePoint(event.target.getLatLng()),
      })
    })
  }

  return layer
}

function collectBounds() {
  const points = []

  props.markers.forEach((marker) => {
    const point = normalizePoint(marker)
    if (point) {
      points.push([point.latitude, point.longitude])
    }
  })

  props.routes.forEach((route) => {
    ;(route.points ?? []).forEach((point) => {
      const normalized = normalizePoint(point)
      if (normalized) {
        points.push([normalized.latitude, normalized.longitude])
      }
    })
  })

  props.draftPath.forEach((point) => {
    const normalized = normalizePoint(point)
    if (normalized) {
      points.push([normalized.latitude, normalized.longitude])
    }
  })

  const selected = normalizePoint(props.selectedPoint)
  if (selected) {
    points.push([selected.latitude, selected.longitude])
  }

  return points
}

function describeDraftPoint(index, total) {
  if (index === 0) return '출발'
  if (index === total - 1) return '도착'
  return `${index + 1}번 경유지`
}

function clearSearchMarker() {
  searchLayer?.clearLayers()
}

function clearSearchResults({ keepQuery = true } = {}) {
  searchResults.value = []
  searchStatus.value = 'idle'
  searchMessage.value = ''
  if (!keepQuery) {
    searchQuery.value = ''
  }
}

function focusSearchResult(result) {
  if (!mapInstance) {
    return
  }

  clearSearchMarker()

  const marker = L.marker([result.latitude, result.longitude], {
    icon: buildMarkerIcon({
      type: 'selected',
      colorHex: '#0F172A',
      iconKey: 'general',
      iconText: '🔎',
      active: true,
    }),
  })

  marker.bindPopup(createSearchPopup(result))
  marker.addTo(searchLayer)
  marker.openPopup()
  mapInstance.setView([result.latitude, result.longitude], Math.max(mapInstance.getZoom(), 15))
  requestAnimationFrame(() => mapInstance?.invalidateSize(false))
}

async function submitSearch() {
  // The server accepts 2-100 characters. A selected result can leave a longer display name here.
  const query = searchQuery.value.trim().slice(0, 100)

  searchAbortController?.abort()
  searchAbortController = null

  if (query.length < 2) {
    clearSearchMarker()
    clearSearchResults({ keepQuery: true })
    searchMessage.value = query ? '두 글자 이상 입력해 주세요.' : '검색어를 입력해 주세요.'
    return
  }

  const controller = new AbortController()
  searchAbortController = controller
  searchStatus.value = 'loading'
  searchMessage.value = ''
  searchResults.value = []

  try {
    const payload = await props.locationSearch(query, { signal: controller.signal })
    if (controller.signal.aborted) return

    searchResults.value = (Array.isArray(payload) ? payload : [])
      .map((item, index) => ({
        ...item,
        id: 'location:' + index,
        title: item.title || item.name || query,
        placeName: item.placeName || item.name || '',
      }))
      .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude))

    searchStatus.value = 'done'
    if (!searchResults.value.length) {
      searchMessage.value = '검색 결과가 없습니다. 한글 또는 영어로 다시 검색해 보세요.'
    } else {
      searchMessage.value = '검색 결과를 누르면 해당 위치로 지도가 이동합니다.'
    }
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'AbortError') {
      return
    }
    searchStatus.value = 'error'
    // A rate limit says how long to wait; other failures keep the panel's own wording.
    const rateLimited = error?.status === 429 || String(error?.details?.code || '').startsWith('PLACE_SEARCH_')
    searchMessage.value = rateLimited
      ? searchErrorMessage(error)
      : error?.status === 401
        ? '로그인 후 검색할 수 있습니다.'
        : '검색 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.'
  } finally {
    if (searchAbortController === controller) searchAbortController = null
  }
}

function selectSearchResult(result) {
  searchQuery.value = result.displayName
  searchResults.value = []
  searchStatus.value = 'idle'
  searchMessage.value = '검색한 위치로 이동했습니다.'
  focusSearchResult(result)
}

function selectSearchLocationResult(result) {
  searchQuery.value = result.displayName
  searchResults.value = []
  searchStatus.value = 'idle'

  if (props.enablePickLocation) {
    clearSearchMarker()
    mapInstance?.setView([result.latitude, result.longitude], Math.max(mapInstance?.getZoom?.() || DEFAULT_ZOOM, 15))
    requestAnimationFrame(() => mapInstance?.invalidateSize(false))
    searchMessage.value = '검색한 위치를 기록 위치로 선택했습니다.'
    emit('pick-location', {
      latitude: result.latitude,
      longitude: result.longitude,
      country: result.country || '',
      region: result.region || '',
      placeName: result.placeName || result.title || '',
      displayName: result.displayName || '',
    })
    return
  }

  searchMessage.value = '검색한 위치로 이동했습니다.'
  focusSearchResult(result)
}

function fitToAll() {
  if (!mapInstance) {
    return
  }

  const bounds = collectBounds()
  canFit.value = bounds.length > 0

  if (bounds.length) {
    mapInstance.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 })
  } else {
    mapInstance.setView(resolveInitialCenter(), DEFAULT_ZOOM)
  }

  hasFittedInitialView = true
  requestAnimationFrame(() => mapInstance?.invalidateSize(false))
}

function renderMapLayers({ shouldFit = false } = {}) {
  if (!mapInstance) {
    return
  }

  let activeMarkerLayer = null
  const selectedPopupId = props.preserveSelectedPopup
    ? normalizeMarkerId(props.selectedMarkerId) || activePopupMarkerId
    : null

  markersLayer.clearLayers()
  routesLayer.clearLayers()
  draftLayer.clearLayers()
  selectedLayer.clearLayers()

  props.markers.forEach((marker) => {
    const layer = createMarkerLayer(marker)
    if (layer) {
      layer.addTo(markersLayer)
      if (selectedPopupId && normalizeMarkerId(marker.id) === selectedPopupId) {
        activeMarkerLayer = layer
      }
    }
  })

  props.routes.forEach((route) => {
    const linePoints = thinLinePoints(
      (route.points ?? [])
        .map((point) => normalizePoint(point))
        .filter(Boolean),
    ).map((point) => [point.latitude, point.longitude])

    if (linePoints.length < 2) {
      return
    }

    const polyline = L.polyline(linePoints, buildPolylineOptions(route.lineColorHex || route.colorHex || route.planColorHex, route.lineStyle))

    if (route.title) {
      const label = document.createElement('span')
      label.textContent = route.title
      polyline.bindTooltip(label)
    }

    polyline.addTo(routesLayer)
  })

  const draftPoints = props.draftPath
    .map((point) => normalizePoint(point))
    .filter(Boolean)

  if (draftPoints.length >= 2) {
    L.polyline(
      thinLinePoints(draftPoints).map((point) => [point.latitude, point.longitude]),
      buildPolylineOptions(props.draftPathColorHex, props.draftPathLineStyle, { draft: true }),
    ).addTo(draftLayer)
  }

  if (props.showDraftPointMarkers) {
    draftPoints.forEach((point, index) => {
      const isActive = props.highlightedDraftIndex === index
      const marker = L.marker([point.latitude, point.longitude], {
        draggable: props.draggableDraftPath,
        icon: buildMarkerIcon({
          type: 'route',
          colorHex: isActive ? '#111827' : '#FF6B6B',
          iconKey: 'route',
          iconText: String(index + 1),
          active: isActive,
        }),
      })

      marker.bindTooltip(describeDraftPoint(index, draftPoints.length))
      marker.on('click', () => emit('select-draft-point', index))

      if (props.draggableDraftPath) {
        marker.on('dragend', (event) => {
          emit('move-draft-point', {
            index,
            point: normalizePoint(event.target.getLatLng()),
          })
        })
      }

      marker.addTo(draftLayer)
    })
  }

  const selectedPoint = normalizePoint(props.selectedPoint)
  if (selectedPoint) {
    const marker = L.marker([selectedPoint.latitude, selectedPoint.longitude], {
      draggable: props.draggableSelectedPoint,
      icon: buildMarkerIcon({
        type: 'selected',
        colorHex: props.selectedPoint?.colorHex || '#111827',
        iconKey: props.selectedPoint?.iconKey || 'general',
        iconText: props.selectedPoint?.iconText || '📍',
        active: true,
      }),
    })

    marker.bindTooltip('현재 선택한 위치')
    marker.on('click', () => emit('select-selected-point', { ...props.selectedPoint, ...selectedPoint }))

    if (props.draggableSelectedPoint) {
      marker.on('dragend', (event) => {
        emit('move-selected-point', normalizePoint(event.target.getLatLng()))
      })
    }

    marker.addTo(selectedLayer)
  }

  canFit.value = collectBounds().length > 0

  if (!hasFittedInitialView) {
    hasFittedInitialView = true

    if (shouldFit) {
      fitToAll()
    } else {
      mapInstance.setView(resolveInitialCenter(), DEFAULT_ZOOM)
      requestAnimationFrame(() => mapInstance?.invalidateSize(false))
    }
    return
  }

  if (shouldFit) {
    fitToAll()
    return
  }

  if (props.preserveSelectedPopup && activePopupOpen && activeMarkerLayer) {
    requestAnimationFrame(() => activeMarkerLayer.openPopup())
  }

  requestAnimationFrame(() => mapInstance?.invalidateSize(false))
}

function handleMapClick(event) {
  const point = normalizePoint(event.latlng)
  if (!point) {
    return
  }

  clearSearchMarker()
  clearSearchResults({ keepQuery: true })

  let handled = false

  if (props.enableDrawRoute) {
    emit('pick-route-point', point)
    handled = true
  }

  if (props.enablePickLocation) {
    emit('pick-location', point)
    handled = true
  }

  if (handled && viewportMode.value === 'follow') {
    mapInstance?.panTo([point.latitude, point.longitude], { animate: true, duration: 0.35 })
  }
}

function setViewportMode(mode) {
  viewportMode.value = mode === 'follow' ? 'follow' : 'keep'
}

function setMapSize(size) {
  if (['compact', 'default', 'expanded'].includes(size)) {
    mapSize.value = size
  }
}

function syncFullscreenState() {
  isFullscreen.value = document.fullscreenElement === mapRootElement.value
}

async function toggleFullscreen() {
  const element = mapRootElement.value
  if (!element || typeof element.requestFullscreen !== 'function') {
    return
  }

  try {
    if (document.fullscreenElement === element) {
      await document.exitFullscreen()
    } else {
      await element.requestFullscreen()
    }
  } catch (error) {
    console.error('Failed to toggle map fullscreen.', error)
  } finally {
    syncFullscreenState()
    queueMapResize()
  }
}

function handleFullscreenChange() {
  syncFullscreenState()
  queueMapResize()
}

onMounted(() => {
  document.addEventListener('fullscreenchange', handleFullscreenChange)

  mapInstance = L.map(mapElement.value, {
    ...createMapOptions(),
  }).setView(resolveInitialCenter(), DEFAULT_ZOOM)

  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors',
  }).addTo(mapInstance)

  markersLayer = L.layerGroup().addTo(mapInstance)
  routesLayer = L.layerGroup().addTo(mapInstance)
  draftLayer = L.layerGroup().addTo(mapInstance)
  selectedLayer = L.layerGroup().addTo(mapInstance)
  searchLayer = L.layerGroup().addTo(mapInstance)

  mapInstance.on('click', handleMapClick)
  narrowQuery?.addEventListener?.('change', syncNarrow)
  renderMapLayers({ shouldFit: props.autoFit })
  nextTick(notifyOverlayLayout)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', handleFullscreenChange)
  narrowQuery?.removeEventListener?.('change', syncNarrow)
  cancelQueuedMapResize()

  if (searchAbortController) {
    searchAbortController.abort()
    searchAbortController = null
  }

  if (mapInstance) {
    mapInstance.off('click', handleMapClick)
    mapInstance.remove()
    mapInstance = null
    nextTick(notifyOverlayLayout)
  }
})

watch(
  () => [
    props.markers,
    props.routes,
    props.draftPath,
    props.draftPathColorHex,
    props.draftPathLineStyle,
    props.showDraftPointMarkers,
    props.selectedPoint,
    props.highlightedDraftIndex,
    props.markerRadius,
  ],
  () => {
    renderMapLayers()
  },
)

watch(
  () => props.selectedMarkerId,
  (value) => {
    if (!props.preserveSelectedPopup) {
      return
    }

    activePopupMarkerId = normalizeMarkerId(value)
    activePopupOpen = Boolean(activePopupMarkerId)
  },
)

watch(
  () => props.viewKey,
  async () => {
    hasFittedInitialView = false
    clearSearchMarker()
    clearSearchResults({ keepQuery: false })
    await nextTick()
    renderMapLayers({ shouldFit: props.autoFit })
  },
)

watch(
  () => props.autoFit,
  async (value) => {
    if (!mapInstance) {
      return
    }
    hasFittedInitialView = false
    await nextTick()
    renderMapLayers({ shouldFit: value })
  },
)

watch(
  () => props.isVisible,
  async (value) => {
    if (!value || !mapInstance) {
      return
    }

    await nextTick()
    if (props.autoFit && canFit.value) {
      fitToAll()
      return
    }

    queueMapResize()
  },
)

watch(
  () => props.initialMapSize,
  (value) => {
    if (['compact', 'default', 'expanded'].includes(value)) {
      mapSize.value = value
    }
  },
)

watch(mapSize, async () => {
  await nextTick()
  emit('map-size-change', mapSize.value)
  queueMapResize()
})

watch(viewportMode, (mode) => {
  emit('viewport-mode-change', mode)
})
</script>

<template>
  <div ref="mapRootElement" class="travel-map" :class="[`travel-map--${mapSize}`, { 'travel-map--fullscreen': isFullscreen }]">
    <div class="travel-map__toolbar" @click.stop>
      <div class="travel-map__search">
        <form class="travel-map__search-form" @submit.stop.prevent="submitSearch">
          <input
            v-model="searchQuery"
            class="travel-map__search-input"
            type="search"
            placeholder="장소 검색: 서울역, 오사카성, Tokyo Station"
          />
          <button class="travel-map__toolbar-button travel-map__search-button" type="submit" :disabled="searchStatus === 'loading'">
            {{ searchStatus === 'loading' ? '검색 중...' : '검색' }}
          </button>
        </form>

        <div v-if="searchMessage || searchResults.length" class="travel-map__search-results">
          <p v-if="searchMessage" class="travel-map__search-message">{{ searchMessage }}</p>
          <button
            v-for="result in searchResults"
            :key="result.id"
            class="travel-map__search-result"
            type="button"
            @click="selectSearchLocationResult(result)"
          >
            <strong>{{ result.title }}</strong>
            <span>{{ result.displayName }}</span>
          </button>
          <p v-if="searchResults.length" class="travel-map__search-message travel-map__search-credit">{{ SEARCH_COPY.credit[searchResults[0]?.provider] || SEARCH_COPY.credit.NOMINATIM }}</p>
        </div>
      </div>

      <details v-if="foldSettings" class="travel-map__settings">
        <summary>지도 설정</summary>
        <div ref="settingsBody" class="travel-map__settings-body"></div>
      </details>
      <Teleport defer :to="settingsBody" :disabled="!foldSettings || !settingsBody">
      <div class="travel-map__toolbar-group">
        <span class="travel-map__toolbar-label">시야</span>
        <button
          class="travel-map__toolbar-button"
          :class="{ 'is-active': viewportMode === 'keep' }"
          type="button"
          @click="setViewportMode('keep')"
        >
          고정
        </button>
        <button
          class="travel-map__toolbar-button"
          :class="{ 'is-active': viewportMode === 'follow' }"
          type="button"
          @click="setViewportMode('follow')"
        >
          따라가기
        </button>
      </div>

      <div class="travel-map__toolbar-group">
        <span class="travel-map__toolbar-label">크기</span>
        <button
          class="travel-map__toolbar-button"
          :class="{ 'is-active': mapSize === 'compact' }"
          type="button"
          @click="setMapSize('compact')"
        >
          작게
        </button>
        <button
          class="travel-map__toolbar-button"
          :class="{ 'is-active': mapSize === 'default' }"
          type="button"
          @click="setMapSize('default')"
        >
          보통
        </button>
        <button
          class="travel-map__toolbar-button"
          :class="{ 'is-active': mapSize === 'expanded' }"
          type="button"
          @click="setMapSize('expanded')"
        >
          크게
        </button>
      </div>

      <div class="travel-map__toolbar-group">
        <button class="travel-map__toolbar-button" type="button" :disabled="!canFit" @click="fitToAll">전체 보기</button>
        <button class="travel-map__toolbar-button" type="button" @click="toggleFullscreen">
          {{ isFullscreen ? '전체 화면 종료' : '전체 화면' }}
        </button>
      </div>
      </Teleport>

      <slot
        name="toolbar"
        :map-size="mapSize"
        :viewport-mode="viewportMode"
        :set-map-size="setMapSize"
        :set-viewport-mode="setViewportMode"
        :fit-to-all="fitToAll"
      />
    </div>

    <!-- A parent that fills this adds a grid row: it must widen grid-template-rows to match. -->
    <slot name="above-map" />

    <div class="travel-map__stage">
      <div ref="mapElement" class="travel-map__canvas" />
    </div>

    <div class="travel-map__hint">
      <strong>{{ hintTitle }}</strong>
      <span>{{ hintText }}</span>
    </div>
  </div>
</template>

<style scoped>
.travel-map__search-credit {
  font-size: 0.72rem;
}

.travel-map__settings {
  border: 1px solid var(--map-toolbar-border);
  background: var(--map-toolbar-bg);
}

.travel-map__settings summary {
  box-sizing: border-box;
  min-height: 44px;
  padding: 0 10px;
  line-height: 42px;
  font-size: 0.85rem;
  font-weight: 700;
  white-space: nowrap;
  cursor: pointer;
}

.travel-map__settings[open] {
  flex-basis: 100%;
}

.travel-map__settings-body {
  display: grid;
  gap: 8px;
  padding: 8px;
}

.travel-map__settings-body .travel-map__toolbar-button {
  min-height: 44px;
}
</style>
