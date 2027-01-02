<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { buildThumbnailUrl } from '../lib/mediaPreview'
import { extractPhotoMetadata, reverseGeocode } from '../lib/photoMetadata'
import { useChosenPhotos } from '../lib/useChosenPhotos'
import { searchTravelLocations } from '../lib/useTravelImport'
import { IMPORT_CATEGORIES } from '../lib/travelImport'
import { formatDate, formatDateTime, toIsoDate, toNullableNumber, todayIso } from '../lib/uiFormat'
import TravelMapPanel from './TravelMapPanel.vue'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import ChosenPhotosNotice from './ChosenPhotosNotice.vue'
import PhotoUploadSizeChoice from './PhotoUploadSizeChoice.vue'

const ROUTE_LEAVE_GUARD_EVENT = 'calen-route-leave-guard'
const DEFAULT_UPLOAD_LEAVE_WARNING = '페이지를 벗어나면 다시 처음부터 업로드 해야합니다.'

const pinPresetOptions = [
  { key: 'general', label: '📍 기본 핀', category: '장소', iconText: '📍' },
  { key: 'lodging', label: '🏠 숙소', category: '숙소', iconText: '🏠' },
  { key: 'food', label: '🍽 음식점', category: '음식점', iconText: '🍽' },
  { key: 'cafe', label: '☕ 카페', category: '카페', iconText: '☕' },
  { key: 'museum', label: '🏛 박물관', category: '박물관', iconText: '🏛' },
  { key: 'sightseeing', label: '📸 관광지', category: '관광지', iconText: '📸' },
  { key: 'shopping', label: '🛍 쇼핑', category: '쇼핑', iconText: '🛍' },
  { key: 'transit', label: '🚌 교통', category: '이동', iconText: '🚌' },
]

const props = defineProps({
  travelPlan: {
    type: Object,
    default: null,
  },
  categoryOptions: {
    type: Array,
    default: () => [],
  },
  isSubmitting: {
    type: Boolean,
    default: false,
  },
  activeSubmit: {
    type: String,
    default: '',
  },
  refreshKey: {
    type: Number,
    default: 0,
  },
  focusRequest: {
    type: Object,
    default: null,
  },
  uploadProgress: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['save-memory', 'delete-memory', 'delete-media', 'open-import', 'open-record-photos'])

const photoPickerInput = ref(null)
let photoPickRecordId = ''

function pickPhotos(recordId, event) {
  photoPickRecordId = recordId ? String(recordId) : ''
  event?.currentTarget?.focus?.()
  photoPickerInput.value?.click() // must stay synchronous inside the click handler
}

function onPhotosPicked(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  const recordId = photoPickRecordId
  photoPickRecordId = ''
  if (!files.length) return
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  if (recordId) emit('open-record-photos', { recordId, files })
  else emit('open-import', { mode: 'photos', files })
}

const activeDayDate = ref('')
const showGpxRoutes = ref(false)

function resolveDefaultMemoryDate() {
  return activeDayDate.value || props.travelPlan?.startDate || todayIso()
}

function createDefaultForm() {
  return {
    memoryDate: resolveDefaultMemoryDate(),
    memoryTime: '',
    category: '장소',
    title: '',
    country: '',
    region: '',
    placeName: '',
    latitude: '',
    longitude: '',
    sharedWithCommunity: false,
    memo: '',
  }
}

function resolvePinPreset(category) {
  const text = String(category || '').trim().toLowerCase()

  if (!text) return pinPresetOptions[0]
  if (text.includes('숙소') || text.includes('호텔') || text.includes('hotel') || text.includes('hostel')) return pinPresetOptions.find((item) => item.key === 'lodging')
  if (text.includes('음식') || text.includes('식당') || text.includes('맛집') || text.includes('food') || text.includes('restaurant')) return pinPresetOptions.find((item) => item.key === 'food')
  if (text.includes('카페') || text.includes('coffee') || text.includes('cafe')) return pinPresetOptions.find((item) => item.key === 'cafe')
  if (text.includes('박물관') || text.includes('전시') || text.includes('museum')) return pinPresetOptions.find((item) => item.key === 'museum')
  if (text.includes('관광') || text.includes('명소') || text.includes('landmark') || text.includes('sight')) return pinPresetOptions.find((item) => item.key === 'sightseeing')
  if (text.includes('쇼핑') || text.includes('shopping') || text.includes('mall')) return pinPresetOptions.find((item) => item.key === 'shopping')
  if (text.includes('이동') || text.includes('교통') || text.includes('transit') || text.includes('버스') || text.includes('지하철') || text.includes('택시')) return pinPresetOptions.find((item) => item.key === 'transit')
  return pinPresetOptions[0]
}

const form = reactive(createDefaultForm())
const editingMemoryId = ref(null)
const isEditorOpen = ref(false)
const { files: photoFiles, refused: refusedPhotos, checking: checkingPhotos, add: addPhotoFiles, reset: resetPhotoFiles } = useChosenPhotos()
const photoCaption = ref('')
const queuedCategory = ref('장소')
const pendingPoint = ref(null)
const locationFilter = reactive({
  country: '',
  region: '',
  placeName: '',
})
const pendingLocation = reactive({
  status: 'idle',
  country: '',
  region: '',
  placeName: '',
  latitude: '',
  longitude: '',
  message: '',
})
const autofillState = reactive({
  status: 'idle',
  message: '사진을 고르면 EXIF 정보가 있을 때 날짜, 시간, GPS 좌표를 자동으로 채워줍니다.',
  fileName: '',
})

const defaultAutofillMessage = '사진을 고르면 EXIF 정보가 있을 때 날짜, 시간, GPS 좌표를 자동으로 채워줍니다.'
autofillState.message = defaultAutofillMessage

let pendingLookupToken = 0

function trimLocationText(value) {
  const normalized = String(value || '').trim()
  return normalized || ''
}

const memoryRecords = computed(() => props.travelPlan?.memoryRecords ?? [])
const memoryMediaItems = computed(() =>
  (props.travelPlan?.mediaItems ?? []).filter((item) => item.recordType === 'MEMORY' && item.mediaType === 'PHOTO'),
)
const tripDays = computed(() => {
  if (!props.travelPlan?.startDate && !props.travelPlan?.endDate) return []
  const startText = props.travelPlan?.startDate || todayIso()
  const endText = props.travelPlan?.endDate || startText
  const start = new Date(`${startText}T00:00:00`)
  const end = new Date(`${endText}T00:00:00`)

  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    return [{ index: 1, date: startText, label: '1일차' }]
  }

  const days = []
  const cursor = new Date(start)
  let index = 1

  while (cursor <= end) {
    days.push({
      index,
      date: toIsoDate(cursor),
      label: `${index}일차`,
    })
    cursor.setDate(cursor.getDate() + 1)
    index += 1
  }

  return days.length ? days : [{ index: 1, date: startText, label: '1일차' }]
})
const activeDay = computed(() => tripDays.value.find((day) => day.date === activeDayDate.value) || null)
const activeDayLabel = computed(() => activeDay.value?.label || '전체 일정')
const scopedMemoryRecords = computed(() =>
  memoryRecords.value.filter((item) => !activeDayDate.value || item.memoryDate === activeDayDate.value),
)

const memoryMediaMap = computed(() => {
  const bucket = new Map()
  memoryMediaItems.value.forEach((media) => {
    const key = String(media.recordId)
    const current = bucket.get(key) ?? []
    current.push(media)
    bucket.set(key, current)
  })
  return bucket
})

const memoryPhotoSummaryMap = computed(() => {
  const bucket = new Map()
  memoryMediaItems.value.forEach((media) => {
    const key = String(media.recordId)
    const current = bucket.get(key) ?? {
      count: 0,
      heroPhotoUrl: '',
      heroPhotoName: '',
      heroPhotoUploadedAt: '',
    }

    current.count += 1
    if (!current.heroPhotoUrl) {
      current.heroPhotoUrl = media.contentUrl || ''
      current.heroPhotoName = media.originalFileName || ''
      current.heroPhotoUploadedAt = media.uploadedAt || ''
    }

    bucket.set(key, current)
  })
  return bucket
})

const countryOptions = computed(() => {
  const values = new Set(scopedMemoryRecords.value.map((item) => item.country).filter(Boolean))
  return [...values].sort((left, right) => left.localeCompare(right))
})

const regionOptions = computed(() => {
  const selectedCountry = String(locationFilter.country || '').trim()
  const values = new Set(
    scopedMemoryRecords.value
      .filter((item) => !selectedCountry || item.country === selectedCountry)
      .map((item) => item.region)
      .filter(Boolean),
  )
  return [...values].sort((left, right) => left.localeCompare(right))
})

const placeNameOptions = computed(() => {
  const selectedCountry = String(locationFilter.country || '').trim()
  const selectedRegion = String(locationFilter.region || '').trim()
  const values = new Set(
    scopedMemoryRecords.value
      .filter((item) => !selectedCountry || item.country === selectedCountry)
      .filter((item) => !selectedRegion || item.region === selectedRegion)
      .map((item) => item.placeName)
      .filter(Boolean),
  )
  return [...values].sort((left, right) => left.localeCompare(right))
})

const filteredMemoryRecords = computed(() =>
  scopedMemoryRecords.value
    .filter((item) => !locationFilter.country || item.country === locationFilter.country)
    .filter((item) => !locationFilter.region || item.region === locationFilter.region)
    .filter((item) => !locationFilter.placeName || item.placeName === locationFilter.placeName)
    .map((item) => ({
      ...item,
      photoCount: memoryPhotoSummaryMap.value.get(String(item.id))?.count || 0,
    }))
    .slice()
    .sort((left, right) => {
      const leftKey = `${left.memoryDate || ''} ${left.memoryTime || '99:99'} ${String(left.id).padStart(12, '0')}`
      const rightKey = `${right.memoryDate || ''} ${right.memoryTime || '99:99'} ${String(right.id).padStart(12, '0')}`
      return rightKey.localeCompare(leftKey)
    }),
)

const MEMORY_RECORD_PAGE_SIZE = 10
const memoryRecordPage = ref(0)
const memoryRecordPageCount = computed(() =>
  Math.max(1, Math.ceil(filteredMemoryRecords.value.length / MEMORY_RECORD_PAGE_SIZE)),
)
const pagedFilteredMemoryRecords = computed(() => {
  const start = memoryRecordPage.value * MEMORY_RECORD_PAGE_SIZE
  return filteredMemoryRecords.value.slice(start, start + MEMORY_RECORD_PAGE_SIZE)
})

const activeOperationProgress = computed(() => (props.uploadProgress?.active ? props.uploadProgress : null))
const shouldBlockNavigation = computed(() => Boolean(activeOperationProgress.value?.active))

function dispatchRouteLeaveGuard(active) {
  if (typeof window === 'undefined') {
    return
  }

  window.dispatchEvent(new CustomEvent(ROUTE_LEAVE_GUARD_EVENT, {
    detail: {
      active,
      message: DEFAULT_UPLOAD_LEAVE_WARNING,
    },
  }))
}

const activePinPreset = computed(() => resolvePinPreset(isEditorOpen.value ? form.category : queuedCategory.value))
const editorTitle = computed(() => (editingMemoryId.value ? '여행 기록 수정' : '새 여행 기록 작성'))

const selectedPoint = computed(() => {
  if (isEditorOpen.value) {
    const latitude = Number(form.latitude)
    const longitude = Number(form.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return null
    }

    return {
      latitude,
      longitude,
      iconKey: activePinPreset.value.key,
      iconText: activePinPreset.value.iconText,
      colorHex: props.travelPlan?.colorHex || '#111827',
    }
  }

  if (!pendingPoint.value) {
    return null
  }

  const preset = resolvePinPreset(queuedCategory.value)
  return {
    latitude: pendingPoint.value.latitude,
    longitude: pendingPoint.value.longitude,
    iconKey: preset.key,
    iconText: preset.iconText,
    colorHex: props.travelPlan?.colorHex || '#111827',
  }
})

const mapMarkers = computed(() =>
  filteredMemoryRecords.value
    .filter((item) => item.latitude !== null && item.latitude !== undefined && item.longitude !== null && item.longitude !== undefined)
    .map((item) => {
      const preset = resolvePinPreset(item.category)
      const photoSummary = memoryPhotoSummaryMap.value.get(String(item.id))
      return {
        id: item.id,
        planId: item.planId,
        planName: item.planName,
        colorHex: item.planColorHex || props.travelPlan?.colorHex || '#3182F6',
        latitude: Number(item.latitude),
        longitude: Number(item.longitude),
        country: item.country,
        region: item.region,
        placeName: item.placeName,
        title: item.title,
        visitedDate: item.memoryDate,
        visitedTime: item.memoryTime,
        photoCount: photoSummary?.count || 0,
        receiptCount: 0,
        photoUrl: photoSummary?.heroPhotoUrl || '',
        iconKey: preset.key,
        iconText: preset.iconText,
      }
    }),
)

const mapRoutes = computed(() =>
  (props.travelPlan?.routeSegments ?? [])
    .filter((route) => !activeDayDate.value || route.routeDate === activeDayDate.value)
    .map((route) => ({
      ...route,
      lineColorHex: route.lineColorHex || route.planColorHex || props.travelPlan?.colorHex || '#3182F6',
      lineStyle: route.lineStyle || 'SOLID',
    })),
)

const mergedCategoryOptions = computed(() => [...new Set([...(props.categoryOptions || []), ...IMPORT_CATEGORIES])])

const editingPhotos = computed(() => memoryMediaMap.value.get(String(editingMemoryId.value)) ?? [])

const pendingLocationLabel = computed(() => {
  return [pendingLocation.country, pendingLocation.region, pendingLocation.placeName].filter(Boolean).join(' / ') || '좌표만 선택됨'
})

watch(
  () => props.travelPlan?.id,
  () => {
    resetForm()
    clearPendingPoint()
    isEditorOpen.value = false
    activeDayDate.value = ''
    showGpxRoutes.value = false
    queuedCategory.value = '장소'
    locationFilter.country = ''
    locationFilter.region = ''
  },
  { immediate: true },
)

watch(
  () => props.refreshKey,
  () => {
    resetForm()
    clearPendingPoint()
    isEditorOpen.value = false
  },
)

watch(
  () => [activeDayDate.value, locationFilter.country, locationFilter.region, locationFilter.placeName],
  () => {
    memoryRecordPage.value = 0
  },
)

watch(filteredMemoryRecords, (items) => {
  const maxPage = Math.max(0, Math.ceil(items.length / MEMORY_RECORD_PAGE_SIZE) - 1)
  if (memoryRecordPage.value > maxPage) {
    memoryRecordPage.value = maxPage
  }
})

watch(
  shouldBlockNavigation,
  (active) => {
    dispatchRouteLeaveGuard(active)
  },
  { immediate: true },
)

watch(
  tripDays,
  (days) => {
    if (activeDayDate.value && !days.some((day) => day.date === activeDayDate.value)) {
      activeDayDate.value = ''
    }
  },
  { deep: true },
)

let appliedFocusToken = ''
watch(
  () => [props.focusRequest?.token, props.travelPlan?.id],
  () => {
    const requestToken = String(props.focusRequest?.token || '')
    if (!requestToken || requestToken === appliedFocusToken) {
      return
    }
    const requestPlanId = props.focusRequest?.planId
    if (requestPlanId && String(requestPlanId) !== String(props.travelPlan?.id)) {
      return
    }
    appliedFocusToken = requestToken
    if (props.focusRequest?.type === 'create') {
      clearPendingPoint()
      openBlankEditor()
      const point = props.focusRequest.point
      if (Number.isFinite(point?.latitude) && Number.isFinite(point?.longitude)) {
        form.latitude = String(point.latitude)
        form.longitude = String(point.longitude)
      }
      return
    }
    if (props.focusRequest?.type === 'place') {
      applyPlaceFocusRequest(props.focusRequest)
      return
    }

    const targetId = props.focusRequest?.id
    if (!targetId) {
      return
    }

    const targetMemory = memoryRecords.value.find((item) => String(item.id) === String(targetId))
    if (targetMemory) {
      openMemoryForEdit(targetMemory)
    }
  },
  { immediate: true },
)

function applyPlaceFocusRequest(request = {}) {
  activeDayDate.value = ''
  locationFilter.country = String(request.country || '').trim()
  locationFilter.region = String(request.region || '').trim()
  locationFilter.placeName = String(request.placeName || '').trim()
  memoryRecordPage.value = 0
}

watch(
  () => locationFilter.country,
  () => {
    if (!regionOptions.value.includes(locationFilter.region)) {
      locationFilter.region = ''
    }
  },
)

watch(
  () => [locationFilter.country, locationFilter.region],
  () => {
    if (placeNameOptions.value.length && locationFilter.placeName && !placeNameOptions.value.includes(locationFilter.placeName)) {
      locationFilter.placeName = ''
    }
  },
)

watch(
  countryOptions,
  (options) => {
    if (locationFilter.country && !options.includes(locationFilter.country)) {
      locationFilter.country = ''
      locationFilter.region = ''
    }
  },
  { deep: true },
)

function resetAutofillMessage() {
  autofillState.status = 'idle'
  autofillState.fileName = ''
  autofillState.message = defaultAutofillMessage
}

function resetPendingFiles() {
  resetPhotoFiles()
  photoCaption.value = ''
  autofillState.status = 'idle'
  autofillState.fileName = ''
  autofillState.message = '사진을 고르면 EXIF 정보가 있을 때 날짜, 시간, GPS 좌표를 자동으로 채워줍니다.'
}

function resetForm() {
  Object.assign(form, createDefaultForm())
  editingMemoryId.value = null
  resetPendingFiles()
  resetAutofillMessage()
}

function selectAllDays() {
  activeDayDate.value = ''
}

function selectTripDay(day) {
  activeDayDate.value = day.date
  if (!editingMemoryId.value) {
    form.memoryDate = day.date
  }
}

function clearPendingPoint() {
  pendingLookupToken += 1
  pendingPoint.value = null
  pendingLocation.status = 'idle'
  pendingLocation.country = ''
  pendingLocation.region = ''
  pendingLocation.placeName = ''
  pendingLocation.latitude = ''
  pendingLocation.longitude = ''
  pendingLocation.message = ''
}

function fillForm(memory) {
  editingMemoryId.value = memory.id
  form.memoryDate = memory.memoryDate || todayIso()
  form.memoryTime = memory.memoryTime || ''
  form.category = memory.category || '장소'
  form.title = memory.title || ''
  form.country = memory.country || ''
  form.region = memory.region || ''
  form.placeName = memory.placeName || ''
  form.latitude = memory.latitude != null ? String(memory.latitude) : ''
  form.longitude = memory.longitude != null ? String(memory.longitude) : ''
  form.sharedWithCommunity = Boolean(memory.sharedWithCommunity)
  form.memo = memory.memo || ''
  queuedCategory.value = form.category
  resetPendingFiles()
  resetAutofillMessage()
}

function buildPayload() {
  return {
    memoryDate: form.memoryDate,
    memoryTime: form.memoryTime || null,
    category: form.category.trim(),
    title: form.title.trim(),
    country: form.country.trim() || null,
    region: form.region.trim() || null,
    placeName: form.placeName.trim() || null,
    latitude: toNullableNumber(form.latitude),
    longitude: toNullableNumber(form.longitude),
    sharedWithCommunity: Boolean(form.sharedWithCommunity),
    memo: form.memo.trim() || null,
  }
}

function applyPendingLocationToForm() {
  if (!pendingPoint.value) {
    return
  }

  form.latitude = String(pendingPoint.value.latitude)
  form.longitude = String(pendingPoint.value.longitude)
  form.country = pendingLocation.country || ''
  form.region = pendingLocation.region || ''
  form.placeName = pendingLocation.placeName || ''

  if (!form.title && pendingLocation.placeName) {
    form.title = pendingLocation.placeName
  }
}

function openBlankEditor() {
  const nextCategory = queuedCategory.value || '장소'
  resetForm()
  form.category = nextCategory
  applyPendingLocationToForm()
  isEditorOpen.value = true
}

function closeEditor() {
  if (shouldBlockNavigation.value) {
    return
  }
  resetForm()
  isEditorOpen.value = false
}

function openMemoryForEdit(memory) {
  clearPendingPoint()
  fillForm(memory)
  isEditorOpen.value = true
}

async function populatePendingLocation(point) {
  pendingLocation.status = 'loading'
  pendingLocation.country = ''
  pendingLocation.region = ''
  pendingLocation.placeName = ''
  pendingLocation.latitude = String(point.latitude)
  pendingLocation.longitude = String(point.longitude)
  pendingLocation.message = '선택한 좌표의 나라와 도시 정보를 불러오는 중입니다.'

  const currentToken = ++pendingLookupToken

  try {
    const location = await reverseGeocode(point.latitude, point.longitude)
    if (currentToken !== pendingLookupToken) {
      return
    }

    pendingLocation.status = 'ready'
    pendingLocation.country = location.country || ''
    pendingLocation.region = location.region || ''
    pendingLocation.placeName = location.placeName || ''
    pendingLocation.message =
      pendingLocation.country || pendingLocation.region || pendingLocation.placeName
        ? '지도의 핀을 한 번 더 누르면 이 위치로 기록 입력 모달이 열립니다.'
        : '좌표는 선택되었습니다. 핀을 한 번 더 누르면 기록 입력 모달이 열립니다.'
  } catch {
    if (currentToken !== pendingLookupToken) {
      return
    }

    pendingLocation.status = 'error'
    pendingLocation.message = '위치 이름을 가져오지 못했습니다. 좌표는 유지되며 핀을 한 번 더 눌러 기록을 작성할 수 있습니다.'
  }
}

async function populateSelectedLocation(point) {
  const searchCountry = trimLocationText(point?.country)
  const searchRegion = trimLocationText(point?.region)
  const searchPlaceName = trimLocationText(point?.placeName || point?.title || point?.displayName)

  if (!searchCountry && !searchRegion && !searchPlaceName) {
    await populatePendingLocation(point)
    return
  }

  const currentToken = ++pendingLookupToken

  pendingLocation.status = 'ready'
  pendingLocation.country = searchCountry
  pendingLocation.region = searchRegion
  pendingLocation.placeName = searchPlaceName
  pendingLocation.latitude = String(point.latitude)
  pendingLocation.longitude = String(point.longitude)
  pendingLocation.message = '검색한 위치 정보를 기록에 연결했습니다. 핀을 한 번 더 누르면 기록 입력 모달이 열립니다.'

  if (searchCountry && searchRegion && searchPlaceName) {
    return
  }

  try {
    const location = await reverseGeocode(point.latitude, point.longitude)
    if (currentToken !== pendingLookupToken) {
      return
    }

    pendingLocation.status = 'ready'
    pendingLocation.country = pendingLocation.country || location.country || ''
    pendingLocation.region = pendingLocation.region || location.region || ''
    pendingLocation.placeName = pendingLocation.placeName || location.placeName || ''
  } catch {
    if (currentToken !== pendingLookupToken) {
      return
    }
  }
}

async function handlePhotoSelection(event) {
  const input = event.target
  const chosen = [...(input.files ?? [])]
  resetPhotoFiles()

  if (!chosen.length) {
    resetPendingFiles()
    return
  }

  if (!await addPhotoFiles(chosen)) return
  const files = photoFiles.value
  if (files.length < chosen.length) showFilesInInput(input, files)
  if (!files.length) {
    resetAutofillMessage()
    return
  }

  const fieldLabels = {
    date: '날짜',
    time: '시간',
    latitude: '위도',
    longitude: '경도',
    country: '국가',
    region: '지역',
    place: '장소',
  }

  try {
    const metadata = await extractPhotoMetadata(files[0])
    autofillState.fileName = files[0].name

    if (!metadata) {
      autofillState.status = 'manual'
      autofillState.message = '읽을 수 있는 EXIF 정보가 없어 위치와 날짜를 직접 입력해야 합니다.'
      return
    }

    const applied = []
    if (metadata.date) {
      form.memoryDate = metadata.date
      applied.push(fieldLabels.date)
    }
    if (metadata.time) {
      form.memoryTime = metadata.time
      applied.push(fieldLabels.time)
    }
    if (metadata.latitude !== null && metadata.latitude !== undefined) {
      form.latitude = String(metadata.latitude)
      applied.push(fieldLabels.latitude)
    }
    if (metadata.longitude !== null && metadata.longitude !== undefined) {
      form.longitude = String(metadata.longitude)
      applied.push(fieldLabels.longitude)
    }
    if (metadata.country && !form.country.trim()) {
      form.country = metadata.country
      applied.push(fieldLabels.country)
    }
    if (metadata.region && !form.region.trim()) {
      form.region = metadata.region
      applied.push(fieldLabels.region)
    }
    if (metadata.placeName && !form.placeName.trim()) {
      form.placeName = metadata.placeName
      applied.push(fieldLabels.place)
    }

    autofillState.status = applied.length ? 'filled' : 'manual'
    autofillState.message = applied.length
      ? `자동 입력된 항목: ${applied.join(', ')}`
      : '사진 메타데이터에 위치 정보가 충분하지 않아 일부 항목은 직접 입력해야 합니다.'
  } catch (error) {
    autofillState.status = 'manual'
    autofillState.fileName = files[0].name
    autofillState.message = error?.message || '사진 메타데이터를 읽지 못했습니다.'
  }
}

// The browser writes the chosen names next to the button, so refused files have to leave the input too.
function showFilesInInput(input, files) {
  const transfer = new DataTransfer()
  files.forEach((file) => transfer.items.add(file))
  input.files = transfer.files
}

function handlePickLocation(point) {
  if (!point) {
    return
  }

  isEditorOpen.value = false
  resetForm()
  pendingPoint.value = {
    latitude: point.latitude,
    longitude: point.longitude,
    country: trimLocationText(point.country),
    region: trimLocationText(point.region),
    placeName: trimLocationText(point.placeName || point.title || point.displayName),
  }
  populateSelectedLocation(point)
}

function handleSelectSelectedPoint() {
  if (!pendingPoint.value || isEditorOpen.value) {
    return
  }

  openBlankEditor()
}

function handleMoveSelectedPoint(point) {
  if (!point) {
    return
  }

  if (isEditorOpen.value) {
    form.latitude = String(point.latitude)
    form.longitude = String(point.longitude)
    return
  }

  pendingPoint.value = {
    latitude: point.latitude,
    longitude: point.longitude,
    country: trimLocationText(point.country),
    region: trimLocationText(point.region),
    placeName: trimLocationText(point.placeName || point.title || point.displayName),
  }
  populateSelectedLocation(point)
}

function handleMoveMarker(payload) {
  const targetMemory = memoryRecords.value.find((item) => String(item.id) === String(payload?.marker?.id))
  if (!targetMemory || !payload?.point) {
    return
  }

  clearPendingPoint()
  fillForm(targetMemory)
  form.latitude = String(payload.point.latitude)
  form.longitude = String(payload.point.longitude)
  isEditorOpen.value = true
}

function handleSelectMarker(marker) {
  const targetMemory = memoryRecords.value.find((item) => String(item.id) === String(marker?.id))
  if (targetMemory) {
    openMemoryForEdit(targetMemory)
  }
}

function handleWindowKeydown(event) {
  if (event.key === 'Escape' && isEditorOpen.value && !shouldBlockNavigation.value) {
    closeEditor()
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleWindowKeydown)
})

onBeforeUnmount(() => {
  pendingLookupToken += 1
  dispatchRouteLeaveGuard(false)
  window.removeEventListener('keydown', handleWindowKeydown)
})

function submitMemory() {
  if (!props.travelPlan) {
    return
  }

  queuedCategory.value = form.category.trim() || queuedCategory.value

  emit('save-memory', {
    id: editingMemoryId.value,
    payload: buildPayload(),
    files: photoFiles.value,
    caption: photoCaption.value.trim(),
  })
}
</script>

<template>
  <div v-if="travelPlan" class="workspace-stack">
    <input
      ref="photoPickerInput"
      class="travel-memory-photo-picker"
      type="file"
      accept="image/*"
      multiple
      tabindex="-1"
      aria-hidden="true"
      data-photo-picker="list"
      @change="onPhotosPicked"
    />
    <section class="panel panel--map-fill travel-memory-map-panel">
      <div class="panel__header">
        <div>
          <h2>기록 지도</h2>
          <p>사진은 ‘사진 추가’로 올리세요(여러 장 가능). 사진 없이 장소만 남기려면 ‘새 기록’을 누르거나 지도를 눌러 임시 핀을 만든 뒤 한 번 더 누르세요.</p>
        </div>
        <div class="travel-memory-map-panel__actions">
          <span class="panel__badge">{{ mapMarkers.length }}개 핀</span>
          <button class="button button--primary" type="button" @click="pickPhotos(null, $event)">사진 추가</button>
          <button class="button button--secondary" type="button" @click="openBlankEditor()">새 기록</button>
        </div>
      </div>

      <div v-if="tripDays.length" class="travel-day-tabs">
        <button
          class="travel-day-tabs__button"
          :class="{ 'is-active': !activeDayDate }"
          type="button"
          @click="selectAllDays"
        >
          <strong>전체 일정</strong>
          <small>모든 날짜</small>
        </button>
        <button
          v-for="day in tripDays"
          :key="day.date"
          class="travel-day-tabs__button"
          :class="{ 'is-active': activeDayDate === day.date }"
          type="button"
          @click="selectTripDay(day)"
        >
          <strong>{{ day.label }}</strong>
          <small>{{ formatDate(day.date) }}</small>
        </button>
      </div>

      <TravelMapPanel
        :markers="mapMarkers"
        :routes="showGpxRoutes ? mapRoutes : []"
        :selected-point="selectedPoint"
        :enable-pick-location="true"
        :enable-draw-route="false"
        :draggable-markers="true"
        :draggable-selected-point="true"
        :location-search="searchTravelLocations"
        :view-key="travelPlan.id || 'memory-map'"
        initial-map-size="expanded"
        :auto-fit="false"
        hint-title="지도 클릭으로 핀 먼저 만들기"
        hint-text="지도를 누르면 임시 핀이 생기고, 그 핀을 다시 누르면 장소 기록을 쓸 수 있습니다. 사진은 ‘사진 추가’(패널 머리 또는 지도 도구 줄)를 쓰세요."
        @pick-location="handlePickLocation"
        @select-selected-point="handleSelectSelectedPoint"
        @move-selected-point="handleMoveSelectedPoint"
        @move-marker="handleMoveMarker"
        @select-marker="handleSelectMarker"
      >
        <template #toolbar>
        <div class="travel-map__toolbar-group travel-memory-map-toolbar-photo">
          <button
            class="travel-map__toolbar-button travel-memory-map-toolbar-photo__button"
            type="button"
            aria-label="사진 추가 (지도 도구)"
            @click="pickPhotos(null, $event)"
          >사진 추가</button>
        </div>
        <div class="travel-map__toolbar-group">
          <span class="travel-map__toolbar-label">GPX 경로</span>
          <button
            class="travel-map__toolbar-button"
            :class="{ 'is-active': showGpxRoutes }"
            type="button"
            :aria-pressed="showGpxRoutes"
            :disabled="!mapRoutes.length"
            @click="showGpxRoutes = !showGpxRoutes"
          >
            {{ showGpxRoutes ? '숨김' : `표시 ${mapRoutes.length}개` }}
          </button>
        </div>
        </template>
      </TravelMapPanel>

      <div v-if="pendingPoint" class="travel-memory-pending">
        <div class="travel-memory-pending__header">
          <div>
            <strong>{{ pendingLocation.placeName || '새 핀 준비됨' }}</strong>
            <p>{{ pendingLocation.message }}</p>
          </div>
          <span class="chip chip--neutral">{{ queuedCategory }}</span>
        </div>

        <div class="travel-memory-pending__grid">
          <div>
            <span>국가</span>
            <strong>{{ pendingLocation.country || '-' }}</strong>
          </div>
          <div>
            <span>도시 / 지역</span>
            <strong>{{ pendingLocation.region || '-' }}</strong>
          </div>
          <div>
            <span>장소명</span>
            <strong>{{ pendingLocation.placeName || '-' }}</strong>
          </div>
          <div>
            <span>좌표</span>
            <strong>{{ pendingLocation.latitude || '-' }}, {{ pendingLocation.longitude || '-' }}</strong>
          </div>
        </div>

        <p class="travel-memory-pending__caption">현재 선택 위치: {{ pendingLocationLabel }}</p>
      </div>
    </section>

    <section class="panel">
      <div class="panel__header">
        <div>
          <h2>{{ activeDayLabel }} 여행 기록</h2>
          <p>국가와 지역으로 걸러보고, 저장된 기록을 다시 열어 메모와 사진, 공유 여부, 좌표까지 이어서 수정할 수 있습니다.</p>
        </div>
        <span class="panel__badge">{{ filteredMemoryRecords.length }}건</span>
      </div>

      <div class="travel-location-filter">
        <label class="field">
          <span class="field__label">국가 필터</span>
          <select v-model="locationFilter.country">
            <option value="">전체 국가</option>
            <option v-for="option in countryOptions" :key="option" :value="option">{{ option }}</option>
          </select>
        </label>
        <label class="field">
          <span class="field__label">지역 필터</span>
          <select v-model="locationFilter.region">
            <option value="">전체 지역</option>
            <option v-for="option in regionOptions" :key="option" :value="option">{{ option }}</option>
          </select>
        </label>
        <label class="field">
          <span class="field__label">장소 필터</span>
          <select v-model="locationFilter.placeName">
            <option value="">전체 장소</option>
            <option v-for="option in placeNameOptions" :key="option" :value="option">{{ option }}</option>
          </select>
        </label>
      </div>

      <div class="sheet-table-wrap">
        <table class="sheet-table">
          <thead>
            <tr>
              <th>날짜</th>
              <th>분류</th>
              <th>제목</th>
              <th>위치</th>
              <th>사진</th>
              <th>작업</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="memory in pagedFilteredMemoryRecords" :key="memory.id">
              <td>{{ formatDateTime(memory.memoryDate, memory.memoryTime) }}</td>
              <td>{{ memory.category }}</td>
              <td>{{ memory.title }}</td>
              <td>{{ [memory.country, memory.region, memory.placeName].filter(Boolean).join(' / ') || '-' }}</td>
              <td>{{ memory.photoCount }}</td>
              <td class="sheet-table__actions">
                <button class="button button--ghost" @click="openMemoryForEdit(memory)">수정</button>
                <button class="button button--ghost" type="button" :aria-label="`${memory.title || '기록'}에 사진 추가`" @click="pickPhotos(memory.id, $event)">사진 추가</button>
                <button class="button button--danger" @click="emit('delete-memory', memory)">삭제</button>
              </td>
            </tr>
            <tr v-if="!filteredMemoryRecords.length">
              <td colspan="6" class="sheet-table__empty">이 여행에 등록된 기록이 아직 없습니다.</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-if="filteredMemoryRecords.length > MEMORY_RECORD_PAGE_SIZE" class="panel__actions">
        <button
          class="button button--ghost"
          type="button"
          :disabled="memoryRecordPage <= 0"
          @click="memoryRecordPage -= 1"
        >
          이전
        </button>
        <span>{{ memoryRecordPage + 1 }} / {{ memoryRecordPageCount }}</span>
        <button
          class="button button--ghost"
          type="button"
          :disabled="memoryRecordPage + 1 >= memoryRecordPageCount"
          @click="memoryRecordPage += 1"
        >
          다음
        </button>
      </div>
    </section>

    <div v-if="isEditorOpen" class="travel-modal" @keydown.esc="closeEditor">
      <div class="travel-modal__dialog" role="dialog" aria-modal="true" :aria-label="editorTitle">
        <div class="travel-modal__header">
          <div>
            <h2>{{ editorTitle }}</h2>
            <p>지도의 핀 좌표를 기준으로 장소 정보와 메모, 사진을 입력합니다. ESC를 누르면 저장하지 않고 닫을 수 있습니다.</p>
          </div>
          <!-- The amount control docks here instead of floating over the footer buttons. -->
          <AmountPrivacySlot />
          <button class="button button--ghost" type="button" @click="closeEditor">닫기</button>
        </div>

        <div class="travel-modal__body">
          <div class="travel-form-grid">
            <label class="field">
              <span class="field__label">날짜</span>
              <input v-model="form.memoryDate" type="date" />
            </label>
            <label class="field">
              <span class="field__label">시간</span>
              <input v-model="form.memoryTime" type="time" />
            </label>
            <label class="field">
              <span class="field__label">분류</span>
              <input v-model="form.category" list="memory-category-options" type="text" placeholder="숙소, 음식점, 박물관, 관광지" />
            </label>
            <label class="field field--full">
              <span class="field__label">제목</span>
              <input v-model="form.title" type="text" maxlength="120" placeholder="이 장소에서 무엇을 했는지 적어보세요." />
            </label>
            <label class="field">
              <span class="field__label">국가</span>
              <input v-model="form.country" list="memory-country-options" type="text" placeholder="예: 일본" />
            </label>
            <label class="field">
              <span class="field__label">지역 / 도시</span>
              <input v-model="form.region" list="memory-region-options" type="text" placeholder="예: 오사카" />
            </label>
            <label class="field field--full">
              <span class="field__label">장소명</span>
              <input v-model="form.placeName" type="text" placeholder="예: 우메다 스카이빌딩" />
            </label>
            <label class="field">
              <span class="field__label">위도</span>
              <input v-model="form.latitude" type="number" step="0.0000001" placeholder="37.5547" />
            </label>
            <label class="field">
              <span class="field__label">경도</span>
              <input v-model="form.longitude" type="number" step="0.0000001" placeholder="126.9706" />
            </label>
            <label class="field field--full">
              <span class="field__label">메모 <small>{{ form.memo.length }}/500</small></span>
              <textarea v-model="form.memo" rows="4" maxlength="500" placeholder="1~2줄 정도로 장소, 이동, 인상 등을 적어보세요." />
            </label>
          </div>

          <datalist id="memory-category-options">
            <option v-for="option in mergedCategoryOptions" :key="option" :value="option" />
          </datalist>
          <datalist id="memory-country-options">
            <option v-for="option in countryOptions" :key="option" :value="option" />
          </datalist>
          <datalist id="memory-region-options">
            <option v-for="option in regionOptions" :key="option" :value="option" />
          </datalist>

          <div class="travel-form-grid travel-form-grid--compact">
            <div v-if="!editingMemoryId" class="field field--full">
              <button type="button" class="button button--ghost" @click="emit('open-import')">여러 장 한 번에 가져오기</button>
            </div>
            <label class="field field--full">
              <span class="field__label">사진 업로드</span>
              <input accept="image/*" multiple type="file" @change="handlePhotoSelection" />
              <small v-if="!editingMemoryId" class="field__hint">여기서 고른 사진은 모두 이 기록 하나에 붙습니다. 장소별로 나누려면 ‘여러 장 한 번에 가져오기’를 쓰세요.</small>
            </label>
            <div v-if="checkingPhotos || refusedPhotos.length" class="field--full">
              <ChosenPhotosNotice :checking="checkingPhotos" :refused="refusedPhotos" />
            </div>
            <div v-if="photoFiles.length" class="field--full">
              <PhotoUploadSizeChoice :disabled="isSubmitting" />
            </div>
            <label class="field field--full">
              <span class="field__label">사진 설명</span>
              <input v-model="photoCaption" type="text" placeholder="업로드할 사진에 붙일 짧은 설명" />
            </label>
          </div>

          <p
            class="travel-autofill-note"
            :class="{
              'travel-autofill-note--filled': autofillState.status === 'filled',
              'travel-autofill-note--manual': autofillState.status === 'manual',
            }"
          >
            <strong v-if="autofillState.fileName">{{ autofillState.fileName }}</strong>
            <span>{{ autofillState.message }}</span>
          </p>

          <div v-if="editingPhotos.length" class="travel-media-grid">
            <article v-for="(media, index) in editingPhotos" :key="media.id" class="travel-media-card">
              <img
                :src="buildThumbnailUrl(media.contentUrl)"
                :alt="media.originalFileName"
                :loading="index < 2 ? 'eager' : 'lazy'"
                :fetchpriority="index < 2 ? 'high' : 'auto'"
                decoding="async"
                class="travel-media-thumb"
              />
              <div class="travel-media-copy">
                <strong>{{ media.caption || media.originalFileName }}</strong>
                <small>{{ [media.country, media.region, media.placeName].filter(Boolean).join(' / ') || '-' }}</small>
              </div>
              <div class="travel-media-actions">
                <a class="button button--ghost" :href="media.contentUrl" target="_blank" rel="noreferrer">열기</a>
                <button class="button button--danger" @click="emit('delete-media', media)">삭제</button>
              </div>
            </article>
          </div>
        </div>

        <div class="travel-modal__footer">
          <button class="button button--ghost" type="button" @click="closeEditor">취소</button>
          <button class="button button--primary" :disabled="isSubmitting || checkingPhotos" @click="submitMemory">
            {{ isSubmitting && activeSubmit === 'memory' ? '저장 중...' : editingMemoryId ? '기록 수정' : '기록 저장' }}
          </button>
        </div>
      </div>
    </div>
    <div v-if="activeOperationProgress" class="travel-progress-modal" role="status" aria-live="polite" aria-modal="true">
      <div class="travel-progress-modal__dialog">
        <div class="travel-progress-modal__spinner" aria-hidden="true" />
        <strong>{{ activeOperationProgress.title }}</strong>
        <p>{{ activeOperationProgress.description }}</p>
        <div class="travel-progress-modal__count">[{{ activeOperationProgress.current || 0 }}/{{ activeOperationProgress.total || 0 }}]</div>
        <small>페이지를 벗어나면 다시 처음부터 업로드 해야합니다.</small>
      </div>
    </div>
  </div>

  <section v-else class="panel">
    <p class="panel__empty">먼저 여행을 만들거나 선택해 주세요.</p>
  </section>
</template>

<style scoped>
.travel-memory-photo-picker { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
.travel-memory-map-panel__actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; }
@media (max-width: 760px) {
  .travel-memory-map-panel__actions .button { min-height: 44px; }
}
/* The :not(#id) only raises specificity above the global dark-theme !important button rules (record_map_ux_workplan 3.6). */
:global(:root body .app-shell .record-map-hub .travel-memory-map-panel .travel-map__toolbar-button.travel-memory-map-toolbar-photo__button:not(#rm-specificity-boost)) { border-color: var(--rm-accent, #3a5a40) !important; box-shadow: inset 3px 0 0 var(--rm-accent, #3a5a40) !important; font-weight: 800 !important; }
:global(:root[data-theme='toss'] body .app-shell .record-map-hub .travel-memory-map-panel__actions .button--primary:not(#rm-specificity-boost)) { background: var(--rm-accent, #9bd3a3) !important; border-color: var(--rm-accent, #9bd3a3) !important; color: var(--rm-accent-contrast, #0f1517) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #0f1517) !important; }
:global(html body .app-shell .record-map-hub .travel-day-tabs .travel-day-tabs__button.is-active) { box-shadow: inset 0 -3px 0 var(--rm-accent) !important; border-color: var(--rm-accent) !important; }
:global(html body .app-shell .record-map-hub .travel-day-tabs .travel-day-tabs__button.is-active :is(strong, small)) { color: var(--rm-accent-contrast) !important; -webkit-text-fill-color: var(--rm-accent-contrast) !important; }
:global(:root[data-theme='toss'] body .app-shell .record-map-hub .travel-day-tabs .travel-day-tabs__button.is-active :is(strong, small)) { color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important; }
</style>
