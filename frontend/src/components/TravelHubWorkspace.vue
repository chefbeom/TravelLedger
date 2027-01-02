<script setup>
import { computed, defineAsyncComponent, onMounted, reactive, ref, watch } from 'vue'
import {
  createTravelBudgetItem,
  createTravelMemory,
  createTravelPlan,
  createTravelRecord,
  createTravelRoute,
  deleteTravelBudgetItem,
  deleteTravelMedia,
  deleteTravelMemory,
  deleteTravelPlan,
  deleteTravelRecord,
  deleteTravelRoute,
  fetchTravelCategories,
  fetchTravelCommunityFeed,
  fetchTravelExchangeRates,
  fetchTravelPlan,
  fetchTravelPlanShares,
  fetchTravelPlans,
  fetchTravelPortfolio,
  fetchTravelSharedExhibit,
  fetchTravelSharedExhibits,
  deleteTravelShareGroup,
  cancelTravelPlanShare,
  fetchTravelShareGroups,
  updateTravelPlanPublicShare,
  updateTravelBudgetItem,
  updateTravelMemory,
  updateTravelPlan,
  updateTravelRecord,
  updateTravelRoute,
  reflectTravelRecordToLedger,
  searchTravelShareRecipients,
  saveTravelShareGroup,
  shareTravelPlan,
  uploadTravelMemoryMedia,
  uploadTravelRouteGpxFiles,
} from '../lib/api'
import {
  formatCurrency,
  formatCurrencyByCode,
  formatDate,
  formatDateTime,
  safeNumber,
  toNullableNumber,
  todayIso,
} from '../lib/uiFormat'
import { reverseGeocode } from '../lib/photoMetadata'
import { shrinksPhotos } from '../lib/photoUploadSize'
import { toImportErrorMessage } from '../lib/travelImport'
import { buildThumbnailUrl } from '../lib/mediaPreview'
import { useTableSelection } from '../lib/tableSelection'
import RecordShareDialog from './RecordShareDialog.vue'
const planToShare = ref(null)
const TravelCommunityWorkspace = defineAsyncComponent(() => import('./TravelCommunityWorkspace.vue'))
const TravelMapPanel = defineAsyncComponent(() => import('./TravelMapPanel.vue'))
const TravelMemoryPanel = defineAsyncComponent(() => import('./TravelMemoryPanel.vue'))
const TravelMyPhotosWorkspace = defineAsyncComponent(() => import('./TravelMyPhotosWorkspace.vue'))
const TravelOverviewWorkspace = defineAsyncComponent(() => import('./TravelOverviewWorkspace.vue'))
const TravelRouteWorkspace = defineAsyncComponent(() => import('./TravelRouteWorkspace.vue'))
const TravelSharedExhibitWorkspace = defineAsyncComponent(() => import('./TravelSharedExhibitWorkspace.vue'))

const props = defineProps({
  route: {
    type: String,
    required: true,
  },
  integratedMode: {
    type: Boolean,
    default: false,
  },
  integratedPhotoMode: {
    type: Boolean,
    default: false,
  },
  initialLogTab: {
    type: String,
    default: 'overview',
  },
  initialMoneyTab: {
    type: String,
    default: 'planner',
  },
  externalMemoryFocusRequest: {
    type: Object,
    default: null,
  },
  externalPhotoFocusRequest: {
    type: Object,
    default: null,
  },
  externalRecordFocusRequest: {
    type: Object,
    default: null,
  },
  externalRouteFocusRequest: {
    type: Object,
    default: null,
  },
  workflowMode: {
    type: String,
    default: '',
  },
  workflowStartStep: {
    type: Number,
    default: 1,
  },
  initialPlanId: { type: [String, Number], default: '' },
  externalRefreshKey: { type: Number, default: 0 },
  externalNotice: { type: Object, default: null },
})

const emit = defineEmits([
  'request-open-finance',
  'request-open-log',
  'request-open-public-trips',
  'record-focus-consumed',
  'workflow-complete',
  'plan-created',
  'workflow-close',
  'request-open-import',
  'request-open-record-editor',
])

const fallbackCategories = {
  planStatuses: ['PLANNED', 'COMPLETED', 'SAMPLE'],
  budgetCategories: ['교통', '숙소', '식비', '쇼핑', '체험', '기타'],
  expenseCategories: ['식비', '카페', '교통', '쇼핑', '입장권', '뽑기', '기타'],
  memoryCategories: ['장소', '식사', '카페', '이동', '숙소', '사진'],
  countries: [],
  regions: [],
  places: [],
}

const planStatusLabels = {
  PLANNED: '예정 여행',
  COMPLETED: '다녀온 여행',
  SAMPLE: '테스트 여행',
}

const workspaceMeta = computed(() => {
  switch (props.route) {
    case 'travel-money':
      return {
        title: '여행 돈 장부',
      }
    case 'travel-log':
      return {
        title: '여행 로그',
      }
    case 'travel-share':
      return {
        title: '여행 공유',
      }
    default:
      return {
        title: '사진첩',
      }
  }
})

const isLoading = ref(false)
const isSubmitting = ref(false)
const activeSubmit = ref('')
const feedback = ref('')
const errorMessage = ref('')

const travelPlans = ref([])
const selectedPlanId = ref('')
const travelPlan = ref(null)
const travelPortfolio = ref(null)
const isTravelPortfolioLoading = ref(false)
let travelPortfolioPromise = null
const travelRates = ref([])
const travelCategories = ref({ ...fallbackCategories })
const communityFeed = ref([])

const moneyTab = ref('planner')
const logTab = ref('overview')
const albumTab = ref('upload')
const planFormMode = ref('create')
const workflowStep = ref(1)
const editingBudgetItemId = ref(null)
const editingRecordId = ref(null)
const reflectingRecordId = ref(null)
const memoryRefreshKey = ref(0)
const routeRefreshKey = ref(0)
const memoryFocusRequest = ref(null)
const appliedExternalMemoryFocusToken = ref('')
const appliedExternalRecordFocusToken = ref('')
const memoryUploadProgress = reactive({
  active: false,
  title: '사진을 업로드하는 중입니다.',
  description: '선택한 사진을 저장소 서버로 업로드하고 있습니다.',
  current: 0,
  total: 0,
})
const sharedExhibitSummaries = ref([])
const selectedSharedExhibitId = ref('')
const selectedSharedExhibit = ref(null)
const shareForm = reactive({
  recipientLoginId: '',
  recipientSearchQuery: '',
  searchResults: [],
  selectedRecipients: [],
  groupName: '',
  selectedGroupName: '',
})
const travelPlanShares = ref([])
const shareGroups = ref([])

const planForm = reactive({
  name: '',
  destination: '',
  startDate: todayIso(),
  endDate: todayIso(),
  noPeriod: false,
  homeCurrency: 'KRW',
  headCount: 1,
  status: 'PLANNED',
  colorHex: '#3182F6',
  memo: '',
})

const budgetForm = reactive({
  category: '교통',
  title: '',
  amount: '',
  currencyCode: 'KRW',
  memo: '',
})
const budgetAmountInput = ref('')

const recordForm = reactive({
  expenseDate: todayIso(),
  expenseTime: '',
  category: '식비',
  title: '',
  amount: '',
  currencyCode: 'JPY',
  country: '',
  region: '',
  placeName: '',
  latitude: '',
  longitude: '',
  memo: '',
})
const recordAmountInput = ref('')

const recordGpsEnabled = ref(true)
const recordGpsLoading = ref(false)
const recordGpsRequestToken = ref(0)
const recordLocationAutofillToken = ref(0)
const recordAutofillMessage = ref('현재 위치(GPS) 자동 기록이 켜져 있습니다. 새 지출 기록에서 현재 위치를 위도/경도에 채워줍니다.')
const recordAutofillTone = ref('default')
const communityFeedPage = ref(0)
const communityFeedPageCount = ref(1)
const communityFeedTotal = ref(0)
const sharedExhibitPage = ref(0)
const sharedExhibitPageCount = ref(1)
const sharedExhibitTotal = ref(0)
const selectedRecordDate = ref('')
const photoAlbumGroupMode = ref('all')

const allowedLogTabs = new Set(['overview', 'memories', 'routes'])
const allowedMoneyTabs = new Set(['planner', 'budget', 'records', 'stats'])
const workflowSteps = [
  { key: 1, label: '여행 정보', description: '이름, 목적지, 기간을 정합니다.' },
  { key: 2, label: '사진 · GPS', description: '사진과 위치 기록을 함께 등록합니다.' },
  { key: 3, label: 'GPX 경로', description: '이동 경로 파일을 이어서 등록합니다.' },
  { key: 4, label: '완료', description: '등록한 내용을 여행 지도에서 확인합니다.' },
]
// Legacy member/community sharing is retired. Public map URLs use a separate route.
const LEGACY_TRAVEL_SHARING_ENABLED = false

const planStatusOptions = computed(() => travelCategories.value.planStatuses?.length ? travelCategories.value.planStatuses : fallbackCategories.planStatuses)
const budgetCategoryOptions = computed(() => travelCategories.value.budgetCategories?.length ? travelCategories.value.budgetCategories : fallbackCategories.budgetCategories)
const expenseCategoryOptions = computed(() => travelCategories.value.expenseCategories?.length ? travelCategories.value.expenseCategories : fallbackCategories.expenseCategories)
const memoryCategoryOptions = computed(() => travelCategories.value.memoryCategories?.length ? travelCategories.value.memoryCategories : fallbackCategories.memoryCategories)
const requiresExplicitPlanSelection = computed(() =>
  (props.route === 'travel-log' || props.route === 'photo-album')
  && (!props.integratedMode || !travelPlans.value.length)
)
const isSharedExhibitTab = computed(() => LEGACY_TRAVEL_SHARING_ENABLED && (props.route === 'travel-share' || (props.route === 'photo-album' && albumTab.value === 'shared')))
const isMyPhotosTab = computed(() => props.route === 'photo-album' && albumTab.value === 'my-photos')
const hasSharedExhibits = computed(() => LEGACY_TRAVEL_SHARING_ENABLED && sharedExhibitSummaries.value.length > 0)
const showAlbumUploadTab = computed(() => !props.integratedPhotoMode)
const photoAlbumTabChoices = computed(() => (
  props.integratedPhotoMode
    ? [
        { key: 'my-photos', label: '내 사진' },
        { key: 'gallery', label: '사진첩' },
      ]
    : [
        { key: 'upload', label: '업로드와 기록' },
        { key: 'my-photos', label: '내 사진' },
        { key: 'gallery', label: '지도 갤러리' },
      ]
))
const showPlanGate = computed(() =>
  requiresExplicitPlanSelection.value
  && !travelPlan.value
  && !isSharedExhibitTab.value
  && !isMyPhotosTab.value
  && !(props.route === 'photo-album' && hasSharedExhibits.value)
)
const canShareTravelPlan = computed(() => Boolean(travelPlan.value) && travelPlan.value.status === 'COMPLETED')
const isTravelSetupWorkflow = computed(() => ['create', 'edit'].includes(props.workflowMode))
const workflowTitle = computed(() => planFormMode.value === 'create' ? '새 여행 만들기'
  : ({ 1: '여행 정보', 2: '장소·사진 목록', 3: '이동 경로', 4: '여행 요약' }[workflowStep.value] || '여행 관리'))
const workflowDescription = computed(() => (
  planFormMode.value === 'edit'
    ? '필요한 항목을 선택해 수정하고 지도에서 확인하세요.'
    : '이름과 기간을 저장한 다음 지도에서 여행을 채워 보세요.'
))
const selectedShareGroup = computed(() =>
  shareGroups.value.find((group) => group.name === shareForm.selectedGroupName) || null,
)
const selectedShareTargets = computed(() => {
  const targets = new Map()
  shareForm.selectedRecipients.forEach((recipient) => {
    if (recipient?.loginId) {
      targets.set(recipient.loginId, recipient)
    }
  })
  ;(selectedShareGroup.value?.recipients ?? []).forEach((recipient) => {
    if (recipient?.loginId) {
      targets.set(recipient.loginId, recipient)
    }
  })
  const typedLoginId = shareForm.recipientLoginId.trim()
  if (typedLoginId) {
    targets.set(typedLoginId, {
      loginId: typedLoginId,
      displayName: typedLoginId,
    })
  }
  return [...targets.values()]
})
const canShareToSelectedTargets = computed(() =>
  canShareTravelPlan.value && selectedShareTargets.value.length > 0,
)
const shouldLoadSharedExhibits = computed(() => LEGACY_TRAVEL_SHARING_ENABLED && (props.route === 'photo-album' || props.route === 'travel-share'))
const emptyTravelPlanMessage = computed(() => {
  if (isMyPhotosTab.value) {
    return '내 사진 탭에서는 여행을 선택하지 않아도 지금까지 업로드한 사진을 전체 기준으로 볼 수 있습니다.'
  }
  if (isSharedExhibitTab.value) {
    return '공유 전시 탭에서는 여행 선택 없이도 공유받은 전시를 볼 수 있습니다.'
  }
  if (props.route === 'photo-album' && hasSharedExhibits.value) {
    return '공유받은 전시가 있어 여행 선택 없이도 공유 전시를 바로 볼 수 있습니다.'
  }
  if (showPlanGate.value) {
    return '계속하려면 먼저 여행 하나를 선택해주세요.'
  }
  return '먼저 여행을 만들어야 예산, 이동 경로, 사진첩 기능을 이어서 사용할 수 있습니다.'
})

function formatTravelPlanActivityMeta(plan) {
  if (!plan) {
    return ''
  }

  if (props.route === 'travel-money') {
    return `${planStatusLabel(plan.status)} / ${formatCurrency(plan.actualTotalKrw)}`
  }

  const memoryCount = Number(plan.memoryRecordCount || 0)
  const photoCount = Number(plan.mediaItemCount || 0)
  const routeCount = Number(plan.routeSegmentCount || 0)
  return `${planStatusLabel(plan.status)} / 기록 ${memoryCount}건 · 사진 ${photoCount}장 · 경로 ${routeCount}개`
}

function formatTravelPlanBannerMeta(plan) {
  if (!plan) {
    return ''
  }

  if (props.route === 'travel-money') {
    return `${planStatusLabel(plan.status)} / ${plan.headCount || 1}명 / ${plan.homeCurrency || 'KRW'}`
  }

  const memoryCount = Number(plan.memoryRecordCount || 0)
  const photoCount = Number(plan.mediaItemCount || 0)
  const routeCount = Number(plan.routeSegmentCount || 0)
  return `${planStatusLabel(plan.status)} / ${plan.headCount || 1}명 / 기록 ${memoryCount}건 · 사진 ${photoCount}장 · 경로 ${routeCount}개`
}

function parseIsoDate(value) {
  const [year, month, day] = String(value || '').split('-').map((item) => Number(item))
  if (!year || !month || !day) {
    return null
  }

  return new Date(year, month - 1, day)
}

function formatTravelDayBadge(value, index) {
  const parsed = parseIsoDate(value)
  if (!parsed) {
    return `${index + 1}일차`
  }

  return `${index + 1}일차 · ${parsed.getMonth() + 1}/${parsed.getDate()}`
}

function buildTravelDateRange(startDate, endDate) {
  const start = parseIsoDate(startDate)
  const end = parseIsoDate(endDate)
  if (!start || !end || start > end) {
    return []
  }

  const dates = []
  const cursor = new Date(start)
  while (cursor <= end && dates.length < 400) {
    const year = cursor.getFullYear()
    const month = String(cursor.getMonth() + 1).padStart(2, '0')
    const day = String(cursor.getDate()).padStart(2, '0')
    dates.push(`${year}-${month}-${day}`)
    cursor.setDate(cursor.getDate() + 1)
  }
  return dates
}

function normalizeTravelRecordTime(value) {
  const normalized = String(value || '').trim()
  return normalized || '00:00'
}

function sanitizeTravelAmountInput(value, { allowDecimal = false } = {}) {
  const source = String(value || '').replace(/,/g, '')
  if (!allowDecimal) {
    return source.replace(/[^0-9]/g, '')
  }

  const cleaned = source.replace(/[^0-9.]/g, '')
  const dotIndex = cleaned.indexOf('.')
  if (dotIndex < 0) {
    return cleaned
  }

  const integerPart = cleaned.slice(0, dotIndex).replace(/\./g, '')
  const decimalPart = cleaned.slice(dotIndex + 1).replace(/\./g, '')
  return `${integerPart}.${decimalPart}`
}

function formatTravelAmountInput(value, { allowDecimal = false } = {}) {
  const sanitized = sanitizeTravelAmountInput(value, { allowDecimal })
  if (!sanitized) {
    return ''
  }

  if (!allowDecimal) {
    return Number(sanitized).toLocaleString('ko-KR')
  }

  const hasDot = sanitized.includes('.')
  const [rawIntegerPart = '', rawDecimalPart = ''] = sanitized.split('.', 2)
  const normalizedInteger = rawIntegerPart.replace(/^0+(?=\d)/, '') || '0'
  const formattedInteger = Number(normalizedInteger).toLocaleString('ko-KR')

  if (!hasDot) {
    return formattedInteger
  }

  return `${formattedInteger}.${rawDecimalPart}`
}

function handleBudgetAmountInput(value) {
  const sanitized = sanitizeTravelAmountInput(value)
  budgetForm.amount = sanitized ? String(Number(sanitized)) : ''
  budgetAmountInput.value = formatTravelAmountInput(sanitized)
}

function handleRecordAmountInput(value) {
  const sanitized = sanitizeTravelAmountInput(value, { allowDecimal: true })
  const normalized = sanitized === '.' ? '0.' : sanitized
  recordForm.amount = normalized
  recordAmountInput.value = formatTravelAmountInput(normalized, { allowDecimal: true })
}

function formatTravelLocationLabel(record) {
  const locationLabel = [record?.country, record?.region, record?.placeName]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' / ')
  if (locationLabel) {
    return locationLabel
  }

  const latitude = Number(record?.latitude)
  const longitude = Number(record?.longitude)
  if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
    return `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`
  }

  return '-'
}

const actualByCategory = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.records ?? []).forEach((record) => {
    const key = record.category || '기타'
    const current = bucket.get(key) ?? { label: key, totalKrw: 0, count: 0 }
    current.totalKrw += safeNumber(record.amountKrw)
    current.count += 1
    bucket.set(key, current)
  })
  return [...bucket.values()].sort((left, right) => right.totalKrw - left.totalKrw)
})

const budgetByCategory = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.budgetItems ?? []).forEach((item) => {
    const key = item.category || '기타'
    const current = bucket.get(key) ?? { label: key, totalKrw: 0, count: 0 }
    current.totalKrw += safeNumber(item.amountKrw)
    current.count += 1
    bucket.set(key, current)
  })
  return [...bucket.values()].sort((left, right) => right.totalKrw - left.totalKrw)
})

const spendingLocations = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.records ?? []).forEach((record) => {
    const label = formatTravelLocationLabel(record) === '-' ? '위치 미입력' : formatTravelLocationLabel(record)
    const key = label
    const current = bucket.get(key) ?? {
      key,
      label,
      totalKrw: 0,
      count: 0,
    }
    current.totalKrw += safeNumber(record.amountKrw)
    current.count += 1
    bucket.set(key, current)
  })
  return [...bucket.values()].sort((left, right) => right.totalKrw - left.totalKrw)
})

const travelSummaryCards = computed(() => {
  const plan = travelPlan.value
  if (!plan) {
    return []
  }

  if (props.route === 'travel-money') {
    return [
      {
        key: 'planned-total',
        label: '예산안',
        value: formatCurrency(plan.plannedTotalKrw),
        meta: `${plan.budgetItemCount || 0}개 항목`,
      },
      {
        key: 'actual-total',
        label: '실사용 금액',
        value: formatCurrency(plan.actualTotalKrw),
        meta: `${plan.recordCount || 0}개 지출 기록`,
      },
      {
        key: 'money-records',
        label: '장소 기록',
        value: `${plan.recordCount || 0}건`,
        meta: '위치가 있는 지출 기록 기준',
      },
      {
        key: 'money-distance',
        label: '이동량',
        value: `${Number(plan.totalDistanceKm || 0).toFixed(2)} km`,
        meta: `${plan.totalDurationMinutes || 0}분 / ${Number(plan.totalStepCount || 0).toLocaleString('ko-KR')}걸음`,
      },
    ]
  }

  return [
    {
      key: 'memories',
      label: '장소 방문 기록',
      value: `${plan.memoryRecordCount || 0}건`,
      meta: '여행 메모와 방문지 기록',
    },
    {
      key: 'photos',
      label: '사진',
      value: `${plan.mediaItemCount || 0}장`,
      meta: '업로드한 여행 사진',
    },
    {
      key: 'routes',
      label: 'GPX / 이동 경로',
      value: `${plan.routeSegmentCount || 0}개`,
      meta: '직접 그린 경로와 GPX 기록',
    },
    {
      key: 'distance',
      label: '총 이동량',
      value: `${Number(plan.totalDistanceKm || 0).toFixed(2)} km`,
      meta: `${plan.totalDurationMinutes || 0}분 / ${Number(plan.totalStepCount || 0).toLocaleString('ko-KR')}걸음`,
    },
  ]
})

const recordPhotoSummaryMap = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.mediaItems ?? []).forEach((item) => {
    if (item.recordType === 'MEMORY' || item.mediaType !== 'PHOTO') {
      return
    }
    const key = String(item.recordId)
    const current = bucket.get(key) ?? { photos: 0, heroPhotoUrl: '' }
    current.photos += 1
    if (!current.heroPhotoUrl) {
      current.heroPhotoUrl = item.contentUrl || ''
    }
    bucket.set(key, current)
  })
  return bucket
})

const tripDateRange = computed(() => buildTravelDateRange(travelPlan.value?.startDate, travelPlan.value?.endDate))
const recordSummaryByDate = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.records ?? []).forEach((record) => {
    const dateKey = String(record.expenseDate || '').trim()
    if (!dateKey) {
      return
    }

    const current = bucket.get(dateKey) ?? {
      totalKrw: 0,
      count: 0,
      photoCount: 0,
      currencies: new Set(),
    }
    current.totalKrw += safeNumber(record.amountKrw)
    current.count += 1
    current.photoCount += recordPhotoSummaryMap.value.get(String(record.id))?.photos || 0
    if (record.currencyCode) {
      current.currencies.add(String(record.currencyCode).toUpperCase())
    }
    bucket.set(dateKey, current)
  })
  return bucket
})

const tripRecordDays = computed(() =>
  tripDateRange.value.map((date, index) => {
    const summary = recordSummaryByDate.value.get(date)
    return {
      date,
      dayLabel: formatTravelDayBadge(date, index),
      totalKrw: summary?.totalKrw || 0,
      count: summary?.count || 0,
      photoCount: summary?.photoCount || 0,
      currencyLabel: [...(summary?.currencies ?? [])].join(', '),
    }
  }),
)

const filteredTravelRecords = computed(() => {
  const records = travelPlan.value?.records ?? []
  if (!selectedRecordDate.value) {
    return records
  }
  return records.filter((record) => String(record.expenseDate || '') === selectedRecordDate.value)
})
const planTableSelection = useTableSelection(computed(() => travelPlans.value))
const budgetItemSelection = useTableSelection(computed(() => travelPlan.value?.budgetItems ?? []))
const travelRecordSelection = useTableSelection(filteredTravelRecords)

const recordMarkers = computed(() =>
  filteredTravelRecords.value
    .filter((record) => record.latitude !== null && record.latitude !== undefined && record.longitude !== null && record.longitude !== undefined)
    .map((record) => {
      const photoSummary = recordPhotoSummaryMap.value.get(String(record.id))
      return {
      id: record.id,
      planId: record.planId,
      planName: record.planName,
      colorHex: record.planColorHex || travelPlan.value?.colorHex || '#3182F6',
      latitude: Number(record.latitude),
      longitude: Number(record.longitude),
      country: record.country,
      region: record.region,
      placeName: record.placeName,
      title: record.title,
      amount: record.amount,
      currencyCode: record.currencyCode,
      amountKrw: record.amountKrw,
      visitedDate: record.expenseDate,
      visitedTime: record.expenseTime,
      photoCount: photoSummary?.photos || 0,
      receiptCount: 0,
      photoUrl: photoSummary?.heroPhotoUrl || '',
      }
    }),
)

const memoryById = computed(() => new Map((travelPlan.value?.memoryRecords ?? []).map((item) => [String(item.id), item])))
const memoryPhotoSummaryMap = computed(() => {
  const bucket = new Map()
  ;(travelPlan.value?.mediaItems ?? []).forEach((item) => {
    if (item.recordType !== 'MEMORY' || item.mediaType !== 'PHOTO') {
      return
    }
    const key = String(item.recordId)
    const current = bucket.get(key) ?? {
      count: 0,
      heroPhoto: null,
      heroPhotoUrl: '',
      caption: '',
      uploadedAt: '',
    }
    current.count += 1
    if (!current.heroPhoto) {
      current.heroPhoto = item
      current.heroPhotoUrl = item.contentUrl || ''
      current.caption = item.caption || item.originalFileName || ''
      current.uploadedAt = item.uploadedAt || ''
    }
    bucket.set(key, current)
  })
  return bucket
})
const photoAlbumPhotoCount = computed(() => [...memoryPhotoSummaryMap.value.values()].reduce((total, item) => total + item.count, 0))
const photoAlbumCards = computed(() =>
  [...memoryPhotoSummaryMap.value.entries()]
    .map(([recordId, photoSummary]) => {
      const memory = memoryById.value.get(recordId)
      if (!memory) return null
      const heroPhoto = photoSummary.heroPhoto
      return {
        id: `album-${recordId}`,
        memoryId: memory.id,
        planName: memory.planName || travelPlan.value?.name || '여행',
        title: memory.title || memory.placeName || '제목 없는 기록',
        memoryDate: memory.memoryDate,
        memoryTime: memory.memoryTime,
        country: memory.country,
        region: memory.region,
        placeName: memory.placeName,
        latitude: memory.latitude,
        longitude: memory.longitude,
        memo: memory.memo,
        colorHex: memory.planColorHex || travelPlan.value?.colorHex || '#3182F6',
        photoCount: photoSummary.count,
        heroPhoto,
        heroPhotoUrl: photoSummary.heroPhotoUrl,
        caption: photoSummary.caption,
        locationLabel: [memory.country, memory.region, memory.placeName].filter(Boolean).join(' / ') || '위치 미설정',
        sortKey: `${photoSummary.uploadedAt || ''} ${memory.memoryDate || ''} ${memory.memoryTime || '99:99'} ${String(memory.id).padStart(12, '0')}`,
      }
    })
    .filter(Boolean)
    .sort((left, right) => right.sortKey.localeCompare(left.sortKey)),
)
const recordAutofillMessageClass = computed(() => ({
  'travel-autofill-note--filled': recordAutofillTone.value === 'filled',
  'travel-autofill-note--manual': recordAutofillTone.value === 'manual',
}))
const photoAlbumMarkers = computed(() =>
  photoAlbumCards.value
    .filter((item) => item.latitude !== null && item.latitude !== undefined && item.longitude !== null && item.longitude !== undefined)
    .map((item) => ({
      id: item.id,
      planId: travelPlan.value?.id,
      planName: item.planName,
      colorHex: item.colorHex,
      latitude: Number(item.latitude),
      longitude: Number(item.longitude),
      country: item.country,
      region: item.region,
      placeName: item.placeName,
      title: item.title,
      visitedDate: item.memoryDate,
      visitedTime: item.memoryTime,
      photoCount: item.photoCount,
      receiptCount: 0,
      photoUrl: item.heroPhotoUrl,
  })),
)

const photoAlbumGroups = computed(() => {
  const bucket = new Map()

  photoAlbumCards.value.forEach((item) => {
    let groupKey = 'all'
    let label = '전체 보기'

    switch (photoAlbumGroupMode.value) {
      case 'time':
        groupKey = item.memoryDate || 'unknown-date'
        label = item.memoryDate ? `${formatDate(item.memoryDate)} 일정` : '날짜 미지정'
        break
      case 'country':
        groupKey = item.country || 'unknown-country'
        label = item.country || '국가 미지정'
        break
      case 'region':
        groupKey = `${item.country || ''}__${item.region || 'unknown-region'}`
        label = [item.country, item.region].filter(Boolean).join(' / ') || '지역 미지정'
        break
      case 'travel':
        groupKey = item.planName || 'unknown-plan'
        label = item.planName || '여행 미지정'
        break
      default:
        break
    }

    const current = bucket.get(groupKey) ?? { key: groupKey, label, items: [] }
    current.items.push(item)
    bucket.set(groupKey, current)
  })

  return [...bucket.values()]
})

watch(
  () => [travelPlan.value?.id, travelPlan.value?.startDate, travelPlan.value?.endDate],
  () => {
    const availableDates = tripRecordDays.value.map((item) => item.date)
    if (!availableDates.length) {
      selectedRecordDate.value = ''
      return
    }

    if (availableDates.includes(selectedRecordDate.value)) {
      return
    }

    const latestRecordedDate = [...recordSummaryByDate.value.keys()]
      .filter((date) => availableDates.includes(date))
      .sort((left, right) => left.localeCompare(right))
      .at(-1)

    selectedRecordDate.value = latestRecordedDate || availableDates[0]
  },
  { immediate: true },
)

watch(
  isMyPhotosTab,
  (visible) => {
    if (visible) {
      loadTravelPortfolio()
    }
  },
  { immediate: true },
)

watch(
  () => [props.route, props.integratedPhotoMode],
  ([route, integratedPhotoMode]) => {
    const allowedTabs = photoAlbumTabChoices.value.map((item) => item.key)
    if (route === 'photo-album' && integratedPhotoMode && !allowedTabs.includes(albumTab.value)) {
      albumTab.value = 'my-photos'
    }
    if (route !== 'photo-album' && integratedPhotoMode && photoAlbumGroupMode.value !== 'all') {
      photoAlbumGroupMode.value = 'all'
    }
  },
  { immediate: true },
)

watch(
  () => [props.route, props.initialLogTab, props.initialMoneyTab],
  ([route, initialLogTab, initialMoneyTab]) => {
    if (route === 'travel-log' && allowedLogTabs.has(initialLogTab)) {
      logTab.value = initialLogTab
    }
    if (route === 'travel-money' && allowedMoneyTabs.has(initialMoneyTab)) {
      moneyTab.value = initialMoneyTab
    }
  },
  { immediate: true },
)

function handleSelectRecordDate(date) {
  selectedRecordDate.value = String(date || '')
  if (!editingRecordId.value && selectedRecordDate.value) {
    recordForm.expenseDate = selectedRecordDate.value
  }
}

function setFeedback(message = '', error = '') {
  feedback.value = message
  errorMessage.value = error
}

function normalizeShareRecipient(recipient) {
  const loginId = String(recipient?.loginId || recipient?.recipientLoginId || '').trim()
  if (!loginId) {
    return null
  }
  return {
    userId: recipient?.userId ?? recipient?.recipientUserId ?? null,
    loginId,
    displayName: String(recipient?.displayName || recipient?.recipientDisplayName || loginId).trim(),
  }
}

async function loadTravelShareGroups() {
  try {
    const groups = await fetchTravelShareGroups()
    shareGroups.value = Array.isArray(groups)
      ? groups
          .map((group) => ({
            id: group?.id ?? null,
            name: String(group?.name || '').trim(),
            recipients: Array.isArray(group?.recipients)
              ? group.recipients.map(normalizeShareRecipient).filter(Boolean)
              : [],
          }))
          .filter((group) => group.id && group.name && group.recipients.length)
      : []
  } catch {
    shareGroups.value = []
  }
}

function addShareRecipient(recipient) {
  const normalized = normalizeShareRecipient(recipient)
  if (!normalized) {
    return
  }

  if (!shareForm.selectedRecipients.some((item) => item.loginId === normalized.loginId)) {
    shareForm.selectedRecipients.push(normalized)
  }
  shareForm.recipientLoginId = ''
}

function removeShareRecipient(loginId) {
  shareForm.selectedRecipients = shareForm.selectedRecipients.filter((item) => item.loginId !== loginId)
}

async function saveCurrentShareGroup() {
  const groupName = shareForm.groupName.trim()
  if (!groupName || !shareForm.selectedRecipients.length) {
    setFeedback('', '그룹 이름과 그룹에 넣을 사용자를 선택해주세요.')
    return
  }

  try {
    const savedGroup = await saveTravelShareGroup({
      name: groupName,
      recipientLoginIds: shareForm.selectedRecipients
        .map((recipient) => normalizeShareRecipient(recipient)?.loginId)
        .filter(Boolean),
    })
    await loadTravelShareGroups()
    shareForm.groupName = ''
    shareForm.selectedGroupName = savedGroup?.name || groupName
    setFeedback(`'${savedGroup?.name || groupName}' 공유 그룹을 저장했습니다.`)
  } catch (error) {
    setFeedback('', error.message)
  }
}

async function deleteShareGroup(groupName) {
  const group = shareGroups.value.find((item) => item.name === groupName)
  if (!group?.id) {
    return
  }

  try {
    await deleteTravelShareGroup(group.id)
    shareGroups.value = shareGroups.value.filter((item) => item.id !== group.id)
    if (shareForm.selectedGroupName === groupName) {
      shareForm.selectedGroupName = ''
    }
    setFeedback(`'${groupName}' 공유 그룹을 삭제했습니다.`)
  } catch (error) {
    setFeedback('', error.message)
  }
}

function resetMemoryUploadProgress() {
  memoryUploadProgress.active = false
  memoryUploadProgress.title = '사진을 업로드하는 중입니다.'
  memoryUploadProgress.description = '선택한 사진을 저장소 서버로 업로드하고 있습니다.'
  memoryUploadProgress.current = 0
  memoryUploadProgress.total = 0
}

function startMemoryUploadProgress(total, description = '선택한 사진을 저장소 서버로 업로드하고 있습니다.') {
  memoryUploadProgress.active = total > 0
  memoryUploadProgress.title = '사진을 업로드하는 중입니다.'
  memoryUploadProgress.description = description
  memoryUploadProgress.current = 0
  memoryUploadProgress.total = total
}

function updateMemoryUploadProgress({ current, total, description }) {
  if (Number.isFinite(total)) {
    memoryUploadProgress.total = total
  }
  if (Number.isFinite(current)) {
    memoryUploadProgress.current = current
  }
  if (description) {
    memoryUploadProgress.description = description
  }
}

function planStatusLabel(status) {
  return planStatusLabels[status] || status || '미정'
}

function collectCurrencyCodes() {
  const codes = new Set(['KRW', 'USD', 'JPY', 'EUR'])
  if (travelPlan.value?.homeCurrency) codes.add(String(travelPlan.value.homeCurrency).toUpperCase())
  ;(travelPlan.value?.budgetItems ?? []).forEach((item) => codes.add(String(item.currencyCode || 'KRW').toUpperCase()))
  ;(travelPlan.value?.records ?? []).forEach((item) => codes.add(String(item.currencyCode || 'KRW').toUpperCase()))
  ;(travelPlans.value ?? []).forEach((item) => codes.add(String(item.homeCurrency || 'KRW').toUpperCase()))
  return [...codes]
}

function resetPlanForm() {
  planFormMode.value = 'create'
  planForm.name = ''
  planForm.destination = ''
  planForm.startDate = todayIso()
  planForm.endDate = todayIso()
  planForm.noPeriod = false
  planForm.homeCurrency = 'KRW'
  planForm.headCount = 1
  planForm.status = 'PLANNED'
  planForm.colorHex = '#3182F6'
  planForm.memo = ''
}

function fillPlanForm(plan) {
  if (!plan) return
  planFormMode.value = 'edit'
  planForm.name = plan.name || ''
  planForm.destination = plan.destination || ''
  planForm.startDate = plan.startDate || todayIso()
  planForm.endDate = plan.endDate || todayIso()
  planForm.noPeriod = !plan.startDate && !plan.endDate
  planForm.homeCurrency = plan.homeCurrency || 'KRW'
  planForm.headCount = Number(plan.headCount || 1)
  planForm.status = plan.status || 'PLANNED'
  planForm.colorHex = plan.colorHex || '#3182F6'
  planForm.memo = plan.memo || ''
}

function resetBudgetForm() {
  editingBudgetItemId.value = null
  budgetForm.category = budgetCategoryOptions.value[0] || '교통'
  budgetForm.title = ''
  budgetForm.amount = ''
  budgetAmountInput.value = ''
  budgetForm.currencyCode = travelPlan.value?.homeCurrency || 'KRW'
  budgetForm.memo = ''
}

function normalizeWorkflowStep(value) {
  const normalized = Number(value)
  return workflowSteps.some((step) => step.key === normalized) ? normalized : 1
}

function selectWorkflowStep(step) {
  setFeedback()
  const normalized = normalizeWorkflowStep(step)
  if (normalized > 1 && !travelPlan.value) {
    setFeedback('', '사진과 GPX를 등록하려면 먼저 여행 정보를 저장해주세요.')
    workflowStep.value = 1
    return
  }
  workflowStep.value = normalized
}

function startNewPlanInWorkflow() {
  selectedPlanId.value = ''
  travelPlan.value = null
  travelPlanShares.value = []
  memoryFocusRequest.value = null
  resetPlanForm()
  workflowStep.value = 1
  setFeedback()
}

function fillBudgetForm(item) {
  editingBudgetItemId.value = item.id
  budgetForm.category = item.category || budgetCategoryOptions.value[0] || '교통'
  budgetForm.title = item.title || ''
  budgetForm.amount = String(item.amount || '')
  budgetAmountInput.value = formatTravelAmountInput(budgetForm.amount)
  budgetForm.currencyCode = item.currencyCode || travelPlan.value?.homeCurrency || 'KRW'
  budgetForm.memo = item.memo || ''
}

function resetRecordForm() {
  editingRecordId.value = null
  cancelRecordGpsRequest()
  cancelRecordLocationAutofill()
  recordForm.expenseDate = selectedRecordDate.value || travelPlan.value?.startDate || todayIso()
  recordForm.expenseTime = ''
  recordForm.category = expenseCategoryOptions.value[0] || '식비'
  recordForm.title = ''
  recordForm.amount = ''
  recordAmountInput.value = ''
  recordForm.currencyCode = travelPlan.value?.homeCurrency === 'KRW' ? 'JPY' : travelPlan.value?.homeCurrency || 'JPY'
  recordForm.country = ''
  recordForm.region = ''
  recordForm.placeName = ''
  recordForm.latitude = ''
  recordForm.longitude = ''
  recordForm.memo = ''
  refreshRecordGpsAutofill({ overwrite: true })
}

function fillRecordForm(record) {
  editingRecordId.value = record.id
  recordForm.expenseDate = record.expenseDate || travelPlan.value?.startDate || todayIso()
  recordForm.expenseTime = record.expenseTime || '00:00'
  recordForm.category = record.category || expenseCategoryOptions.value[0] || '식비'
  recordForm.title = record.title || ''
  recordForm.amount = String(record.amount || '')
  recordAmountInput.value = formatTravelAmountInput(recordForm.amount, { allowDecimal: true })
  recordForm.currencyCode = record.currencyCode || 'KRW'
  recordForm.country = record.country || ''
  recordForm.region = record.region || ''
  recordForm.placeName = record.placeName || ''
  recordForm.latitude = record.latitude != null ? String(record.latitude) : ''
  recordForm.longitude = record.longitude != null ? String(record.longitude) : ''
  recordForm.memo = record.memo || ''
  cancelRecordGpsRequest()
  cancelRecordLocationAutofill()
  if (recordGpsEnabled.value) {
    recordAutofillMessage.value = '현재 위치(GPS) 자동 기록은 켜져 있지만, 수정 중에는 저장된 좌표를 그대로 유지합니다.'
    recordAutofillTone.value = 'manual'
  } else {
    recordAutofillMessage.value = '현재 위치(GPS) 자동 기록이 꺼져 있습니다. 저장된 좌표를 직접 수정하거나 지도에서 다시 찍을 수 있습니다.'
    recordAutofillTone.value = 'manual'
  }
}

function buildPlanPayload() {
  return {
    name: planForm.name.trim(),
    destination: planForm.destination.trim() || null,
    startDate: planForm.noPeriod ? null : planForm.startDate,
    endDate: planForm.noPeriod ? null : planForm.endDate,
    noPeriod: planForm.noPeriod,
    homeCurrency: String(planForm.homeCurrency || 'KRW').trim().toUpperCase(),
    headCount: Number(planForm.headCount || 1),
    status: planForm.status,
    colorHex: planForm.colorHex,
    memo: planForm.memo.trim() || null,
  }
}

function buildBudgetPayload() {
  return {
    category: budgetForm.category.trim(),
    title: budgetForm.title.trim(),
    amount: Number(budgetForm.amount),
    currencyCode: String(budgetForm.currencyCode || 'KRW').trim().toUpperCase(),
    memo: budgetForm.memo.trim() || null,
  }
}

function buildRecordPayload() {
  return {
    expenseDate: recordForm.expenseDate,
    expenseTime: normalizeTravelRecordTime(recordForm.expenseTime),
    category: recordForm.category.trim(),
    title: recordForm.title.trim(),
    amount: Number(recordForm.amount),
    currencyCode: String(recordForm.currencyCode || 'KRW').trim().toUpperCase(),
    country: recordForm.country.trim() || null,
    region: recordForm.region.trim() || null,
    placeName: recordForm.placeName.trim() || null,
    latitude: toNullableNumber(recordForm.latitude),
    longitude: toNullableNumber(recordForm.longitude),
    memo: recordForm.memo.trim() || null,
  }
}

function applyRecordPickedLocation(point) {
  if (!point) {
    return
  }

  cancelRecordGpsRequest()
  cancelRecordLocationAutofill()
  recordForm.latitude = String(point.latitude)
  recordForm.longitude = String(point.longitude)

  const country = String(point.country || '').trim()
  const region = String(point.region || '').trim()
  const placeName = String(point.placeName || point.title || point.displayName || '').trim()

  if (country) {
    recordForm.country = country
  }
  if (region) {
    recordForm.region = region
  }
  if (placeName) {
    recordForm.placeName = placeName
  }
  if (!placeName) {
    autofillRecordPlaceNameFromCoordinates()
  }

  recordAutofillMessage.value = '지도에서 선택한 위치로 위도와 경도를 입력했습니다.'
  recordAutofillTone.value = 'manual'
}

function handleMoveSelectedRecordPoint(point) {
  if (!point) {
    return
  }

  cancelRecordGpsRequest()
  cancelRecordLocationAutofill()
  recordForm.latitude = String(point.latitude)
  recordForm.longitude = String(point.longitude)
  if (!String(recordForm.placeName || '').trim()) {
    autofillRecordPlaceNameFromCoordinates()
  }
  recordAutofillMessage.value = '지도에서 현재 선택 핀을 옮겨 위치를 조정했습니다.'
  recordAutofillTone.value = 'manual'
}

function cancelRecordGpsRequest() {
  recordGpsRequestToken.value += 1
  recordGpsLoading.value = false
}

function cancelRecordLocationAutofill() {
  recordLocationAutofillToken.value += 1
}

async function autofillRecordPlaceNameFromCoordinates({ overwritePlaceName = false } = {}) {
  const latitude = toNullableNumber(recordForm.latitude)
  const longitude = toNullableNumber(recordForm.longitude)
  if (latitude === null || longitude === null) {
    return null
  }

  if (!overwritePlaceName && String(recordForm.placeName || '').trim()) {
    return null
  }

  const requestToken = recordLocationAutofillToken.value + 1
  recordLocationAutofillToken.value = requestToken

  try {
    const location = await reverseGeocode(latitude, longitude)
    if (recordLocationAutofillToken.value !== requestToken) {
      return null
    }

    const country = String(location?.country || '').trim()
    const region = String(location?.region || '').trim()
    const placeName = String(location?.placeName || '').trim()

    if (!recordForm.country.trim() && country) {
      recordForm.country = country
    }
    if (!recordForm.region.trim() && region) {
      recordForm.region = region
    }
    if ((!recordForm.placeName.trim() || overwritePlaceName) && placeName) {
      recordForm.placeName = placeName
    }

    return {
      country,
      region,
      placeName,
    }
  } catch {
    if (recordLocationAutofillToken.value !== requestToken) {
      return null
    }
    return null
  }
}

function refreshRecordGpsAutofill({ overwrite = false, force = false } = {}) {
  if (!recordGpsEnabled.value) {
    cancelRecordGpsRequest()
    cancelRecordLocationAutofill()
    recordAutofillMessage.value = '현재 위치(GPS) 자동 기록이 꺼져 있습니다. 지도나 검색으로 위치를 직접 지정할 수 있습니다.'
    recordAutofillTone.value = 'manual'
    return
  }

  if (!selectedPlanId.value || editingRecordId.value) {
    cancelRecordGpsRequest()
    recordAutofillMessage.value = '현재 위치(GPS) 자동 기록이 켜져 있습니다. 새 지출 기록에서 현재 위치를 자동으로 채워줍니다.'
    recordAutofillTone.value = 'default'
    return
  }

  if (!force && !overwrite && String(recordForm.latitude || '').trim() && String(recordForm.longitude || '').trim()) {
    return
  }

  if (typeof window === 'undefined' || !window.navigator?.geolocation) {
    recordAutofillMessage.value = '이 브라우저에서는 현재 위치(GPS)를 사용할 수 없습니다. 지도나 검색으로 위치를 직접 지정해 주세요.'
    recordAutofillTone.value = 'manual'
    return
  }

  const requestToken = recordGpsRequestToken.value + 1
  recordGpsRequestToken.value = requestToken
  recordGpsLoading.value = true
  recordAutofillMessage.value = '현재 위치(GPS)를 확인하고 있습니다.'
  recordAutofillTone.value = 'default'

  window.navigator.geolocation.getCurrentPosition(
    (position) => {
      if (recordGpsRequestToken.value !== requestToken) {
        return
      }
      recordGpsLoading.value = false
      recordForm.latitude = String(position.coords.latitude)
      recordForm.longitude = String(position.coords.longitude)
      autofillRecordPlaceNameFromCoordinates().then((location) => {
        if (recordGpsRequestToken.value !== requestToken) {
          return
        }
        recordAutofillMessage.value = location?.placeName
          ? `현재 위치(GPS)를 위도와 경도에 자동 입력했고, 장소명도 '${location.placeName}'로 채웠습니다.`
          : '현재 위치(GPS)를 위도와 경도에 자동 입력했습니다. 필요하면 지도에서 다시 조정할 수 있습니다.'
        recordAutofillTone.value = 'filled'
      })
    },
    (error) => {
      if (recordGpsRequestToken.value !== requestToken) {
        return
      }
      recordGpsLoading.value = false
      if (error?.code === error.PERMISSION_DENIED) {
        recordAutofillMessage.value = '현재 위치(GPS) 권한이 없어 자동 입력하지 못했습니다. 위치를 직접 입력하거나 지도에서 선택해 주세요.'
      } else if (error?.code === error.TIMEOUT) {
        recordAutofillMessage.value = '현재 위치(GPS)를 가져오는 시간이 오래 걸렸습니다. 잠시 후 다시 시도하거나 지도에서 직접 지정해 주세요.'
      } else {
        recordAutofillMessage.value = '현재 위치(GPS)를 읽지 못했습니다. 위치를 직접 입력하거나 지도에서 선택해 주세요.'
      }
      recordAutofillTone.value = 'manual'
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 60000,
    },
  )
}

function setRecordGpsEnabled(enabled) {
  const normalized = Boolean(enabled)
  if (recordGpsEnabled.value === normalized) {
    if (normalized) {
      refreshRecordGpsAutofill({ overwrite: true, force: true })
    }
    return
  }

  recordGpsEnabled.value = normalized
  if (normalized) {
    refreshRecordGpsAutofill({ overwrite: true, force: true })
  } else {
    cancelRecordGpsRequest()
    cancelRecordLocationAutofill()
    recordAutofillMessage.value = '현재 위치(GPS) 자동 기록이 꺼져 있습니다. 지도나 검색으로 위치를 직접 지정할 수 있습니다.'
    recordAutofillTone.value = 'manual'
  }
}

async function loadTravelCategoriesSafe() {
  try {
    travelCategories.value = await fetchTravelCategories()
  } catch {
    travelCategories.value = { ...fallbackCategories }
  }
}

async function loadTravelCommunityFeed(page = communityFeedPage.value) {
  try {
    const response = await fetchTravelCommunityFeed(page, 10)
    communityFeed.value = response.items ?? []
    communityFeedPage.value = response.page ?? page ?? 0
    communityFeedPageCount.value = Math.max(response.totalPages ?? 1, 1)
    communityFeedTotal.value = response.totalElements ?? communityFeed.value.length
  } catch (error) {
    communityFeed.value = []
    communityFeedPage.value = 0
    communityFeedPageCount.value = 1
    communityFeedTotal.value = 0
    setFeedback('', error.message)
  }
}

async function loadSharedExhibits(preferredShareId = selectedSharedExhibitId.value, page = sharedExhibitPage.value) {
  try {
    const response = await fetchTravelSharedExhibits(page, 5)
    const exhibits = response.items ?? []
    sharedExhibitSummaries.value = exhibits
    sharedExhibitPage.value = response.page ?? page ?? 0
    sharedExhibitPageCount.value = Math.max(response.totalPages ?? 1, 1)
    sharedExhibitTotal.value = response.totalElements ?? exhibits.length

    const requestedShareId = String(preferredShareId || '').trim()
    const nextShareId = exhibits.some((item) => String(item.id) === requestedShareId)
      ? requestedShareId
      : (exhibits[0] ? String(exhibits[0].id) : '')
    selectedSharedExhibitId.value = nextShareId
    selectedSharedExhibit.value = nextShareId ? await fetchTravelSharedExhibit(nextShareId) : null
    if (props.route === 'photo-album' && !travelPlan.value && exhibits.length) {
      albumTab.value = 'shared'
    }
  } catch (error) {
    sharedExhibitSummaries.value = []
    sharedExhibitPage.value = 0
    sharedExhibitPageCount.value = 1
    sharedExhibitTotal.value = 0
    selectedSharedExhibitId.value = ''
    selectedSharedExhibit.value = null
    setFeedback('', error.message)
  }
}

async function handleChangeCommunityFeedPage(page) {
  await loadTravelCommunityFeed(page)
}

async function handleChangeSharedExhibitPage(page) {
  await loadSharedExhibits('', page)
}

async function loadTravelPortfolio(force = false) {
  if (!force && travelPortfolio.value) {
    return travelPortfolio.value
  }
  if (travelPortfolioPromise) {
    return travelPortfolioPromise
  }

  isTravelPortfolioLoading.value = true
  travelPortfolioPromise = fetchTravelPortfolio()
    .then((value) => {
      travelPortfolio.value = value
      return value
    })
    .finally(() => {
      travelPortfolioPromise = null
      isTravelPortfolioLoading.value = false
    })
  return travelPortfolioPromise
}

async function loadTravelRates() {
  try {
    travelRates.value = await fetchTravelExchangeRates(collectCurrencyCodes())
  } catch {
    travelRates.value = []
  }
}

async function refreshTravelData(preferredPlanId = selectedPlanId.value, includeCommunity = props.route === 'photo-album') {
  isLoading.value = true
  try {
    const [, plans] = await Promise.all([
      loadTravelCategoriesSafe(),
      fetchTravelPlans(),
    ])
    travelPlans.value = plans
    const requestedPlanId = String(preferredPlanId || '').trim()
    const currentPlanId = String(selectedPlanId.value || '').trim()
    let nextPlanId = ''

    if (plans.some((item) => String(item.id) === requestedPlanId)) {
      nextPlanId = requestedPlanId
    } else if (!requiresExplicitPlanSelection.value && plans.some((item) => String(item.id) === currentPlanId)) {
      nextPlanId = currentPlanId
    } else if (!requiresExplicitPlanSelection.value && plans[0]) {
      nextPlanId = String(plans[0].id)
    }

    selectedPlanId.value = nextPlanId
    const [selectedPlan] = await Promise.all([
      selectedPlanId.value ? fetchTravelPlan(selectedPlanId.value) : Promise.resolve(null),
      LEGACY_TRAVEL_SHARING_ENABLED ? loadTravelPlanShares(selectedPlanId.value) : Promise.resolve(),
    ])
    travelPlan.value = selectedPlan
    await Promise.all([
      loadTravelRates(),
      LEGACY_TRAVEL_SHARING_ENABLED && includeCommunity ? loadTravelCommunityFeed() : Promise.resolve(),
      shouldLoadSharedExhibits.value ? loadSharedExhibits(selectedSharedExhibitId.value) : Promise.resolve(),
      isMyPhotosTab.value ? loadTravelPortfolio(true) : Promise.resolve(),
    ])
    if (!travelPlan.value) {
      resetPlanForm()
      resetBudgetForm()
      resetRecordForm()
      memoryFocusRequest.value = null
    }
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isLoading.value = false
  }
}

async function handleSelectSharedExhibit(shareId) {
  const normalizedShareId = String(shareId || '').trim()
  selectedSharedExhibitId.value = normalizedShareId
  if (!normalizedShareId) {
    selectedSharedExhibit.value = null
    return
  }

  isLoading.value = true
  try {
    selectedSharedExhibit.value = await fetchTravelSharedExhibit(normalizedShareId)
  } catch (error) {
    selectedSharedExhibitId.value = ''
    selectedSharedExhibit.value = null
    setFeedback('', error.message)
  } finally {
    isLoading.value = false
  }
}

watch(
  () => props.route,
  async (route, previousRoute) => {
    if (!props.integratedMode && route !== previousRoute && (route === 'travel-log' || route === 'photo-album')) {
      selectedPlanId.value = ''
      travelPlan.value = null
      memoryFocusRequest.value = null
    }
    const preferredPlanId = (
      route === 'travel-money' || props.integratedMode
        ? selectedPlanId.value
        : ''
    )
    await refreshTravelData(preferredPlanId, route === 'photo-album')
  },
)

watch(
  () => [props.workflowMode, props.workflowStartStep],
  ([workflowMode, requestedStep]) => {
    if (!['create', 'edit'].includes(workflowMode)) {
      return
    }
    setFeedback()
    workflowStep.value = normalizeWorkflowStep(requestedStep)
    if (workflowMode === 'create') {
      resetPlanForm()
      return
    }
    if (travelPlan.value) {
      fillPlanForm(travelPlan.value)
    }
  },
  { immediate: true },
)

watch(
  () => travelPlan.value?.id,
  () => {
    if (isTravelSetupWorkflow.value && props.workflowMode === 'edit' && travelPlan.value) {
      fillPlanForm(travelPlan.value)
    }
  },
)

watch(() => [props.workflowMode, props.initialPlanId], async ([mode, planId]) => {
  if (mode !== 'edit' || !planId || !travelPlans.value.length || String(selectedPlanId.value) === String(planId)) return
  await refreshTravelData(String(planId), props.route === 'photo-album')
})

watch(() => props.externalNotice?.token, (token) => {
  if (token) setFeedback(props.externalNotice.message)
})

watch(() => props.externalRefreshKey, () => {
  refreshTravelData(props.initialPlanId || selectedPlanId.value, props.route === 'photo-album')
})

watch(
  () => [props.externalMemoryFocusRequest?.token, travelPlans.value.length],
  async () => {
    if (!props.externalMemoryFocusRequest?.token) {
      if (String(memoryFocusRequest.value?.token || '') === String(appliedExternalMemoryFocusToken.value || '')) {
        memoryFocusRequest.value = null
      }
      return
    }
    await applyExternalMemoryFocusRequest(props.externalMemoryFocusRequest)
  },
  { immediate: true },
)

watch(
  () => props.externalPhotoFocusRequest?.token,
  (token) => {
    if (token && props.route === 'photo-album') {
      albumTab.value = 'my-photos'
    }
  },
  { immediate: true },
)

watch(
  () => [props.externalRecordFocusRequest?.token, travelPlans.value.length],
  async () => {
    await applyExternalRecordFocusRequest(props.externalRecordFocusRequest)
  },
  { immediate: true },
)

watch(
  () => [props.externalRouteFocusRequest?.token, travelPlans.value.length],
  async () => {
    await applyExternalRouteFocusRequest(props.externalRouteFocusRequest)
  },
  { immediate: true },
)

watch(
  () => [moneyTab.value, selectedPlanId.value, recordGpsEnabled.value, editingRecordId.value],
  ([tab, planId, gpsEnabled, editingRecordId]) => {
    if (tab !== 'records' || !planId || !gpsEnabled || editingRecordId) {
      return
    }
    refreshRecordGpsAutofill()
  },
)

onMounted(async () => {
  await loadTravelShareGroups()
  await refreshTravelData(props.initialPlanId || undefined)
})

async function handleSelectPlan(planId) {
  selectedPlanId.value = String(planId || '')
  memoryFocusRequest.value = null
  await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
  resetBudgetForm()
  resetRecordForm()
  if (isTravelSetupWorkflow.value && travelPlan.value) {
    fillPlanForm(travelPlan.value)
    workflowStep.value = 1
  }
}

async function applyExternalMemoryFocusRequest(request) {
  const token = String(request?.token || '')
  if (!token || token === appliedExternalMemoryFocusToken.value) {
    return
  }

  const targetPlanId = String(request?.planId || '').trim()
  if (targetPlanId) {
    if (!travelPlans.value.length) {
      return
    }
    if (!travelPlans.value.some((item) => String(item.id) === targetPlanId)) {
      return
    }
    if (String(selectedPlanId.value || '') !== targetPlanId) {
      selectedPlanId.value = targetPlanId
      await refreshTravelData(targetPlanId, props.route === 'photo-album')
    }
  }

  logTab.value = 'memories'
  if (props.route === 'photo-album') {
    albumTab.value = 'upload'
  }
  memoryFocusRequest.value = {
    ...request,
    type: request?.type || 'place',
    token,
  }
  appliedExternalMemoryFocusToken.value = token
}

async function applyExternalRecordFocusRequest(request) {
  const token = String(request?.token || '')
  if (!token || token === appliedExternalRecordFocusToken.value) {
    return
  }

  const targetPlanId = String(request?.planId || request?.travelPlanId || '').trim()
  const targetRecordId = String(request?.recordId || request?.travelRecordId || '').trim()
  if (!targetPlanId || !targetRecordId) {
    appliedExternalRecordFocusToken.value = token
    emit('record-focus-consumed', { token })
    return
  }
  if (!travelPlans.value.length) {
    return
  }
  if (!travelPlans.value.some((item) => String(item.id) === targetPlanId)) {
    appliedExternalRecordFocusToken.value = token
    setFeedback('', '연결된 여행을 찾지 못했습니다.')
    emit('record-focus-consumed', { token })
    return
  }

  if (String(selectedPlanId.value || '') !== targetPlanId || !travelPlan.value) {
    selectedPlanId.value = targetPlanId
    await refreshTravelData(targetPlanId, false)
  }

  moneyTab.value = 'records'
  const targetRecord = (travelPlan.value?.records ?? []).find((record) => String(record.id) === targetRecordId)
  if (!targetRecord) {
    appliedExternalRecordFocusToken.value = token
    setFeedback('', '연결된 여행 지출 기록을 찾지 못했습니다.')
    emit('record-focus-consumed', { token })
    return
  }

  selectedRecordDate.value = targetRecord.expenseDate || ''
  fillRecordForm(targetRecord)
  appliedExternalRecordFocusToken.value = token
  setFeedback('연결된 가계부 지출을 여행 위치 설정 화면으로 열었습니다. 지도에서 위치를 찍거나 GPS 좌표를 저장할 수 있습니다.')
  emit('record-focus-consumed', { token })
}

async function applyExternalRouteFocusRequest(request) {
  const token = String(request?.token || '')
  if (!token) {
    return
  }

  const targetPlanId = String(request?.planId || '').trim()
  if (targetPlanId) {
    if (!travelPlans.value.length) {
      return
    }
    if (!travelPlans.value.some((item) => String(item.id) === targetPlanId)) {
      return
    }
    if (String(selectedPlanId.value || '') !== targetPlanId) {
      selectedPlanId.value = targetPlanId
      await refreshTravelData(targetPlanId, false)
    }
  }

  logTab.value = 'routes'
}

async function handleShareTravelPlan() {
  if (!selectedPlanId.value || !canShareToSelectedTargets.value) return
  isSubmitting.value = true
  activeSubmit.value = 'share-plan'
  setFeedback()
  try {
    const responses = []
    for (const recipient of selectedShareTargets.value) {
      responses.push(await shareTravelPlan(selectedPlanId.value, {
        loginId: recipient.loginId,
      }))
    }
    shareForm.recipientLoginId = ''
    shareForm.selectedRecipients = []
    shareForm.selectedGroupName = ''
    await loadTravelPlanShares(selectedPlanId.value)
    setFeedback(`${responses.length}명에게 여행 전시를 공유했습니다. 공유받은 사람의 여행 공유 지도에도 표시됩니다.`)
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleCancelPlanShare(share) {
  if (!selectedPlanId.value || !share?.id) return
  isSubmitting.value = true
  activeSubmit.value = `share-cancel-${share.id}`
  setFeedback()
  try {
    await cancelTravelPlanShare(selectedPlanId.value, share.id)
    await loadTravelPlanShares(selectedPlanId.value)
    setFeedback(`${share.recipientDisplayName || share.recipientLoginId} 님 공유를 해제했습니다.`)
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function loadTravelPlanShares(planId = selectedPlanId.value) {
  const normalizedPlanId = String(planId || '').trim()
  if (!normalizedPlanId) {
    travelPlanShares.value = []
    return
  }

  try {
    travelPlanShares.value = await fetchTravelPlanShares(normalizedPlanId)
  } catch {
    travelPlanShares.value = []
  }
}

async function searchTravelRecipients() {
  const query = shareForm.recipientSearchQuery.trim()
  if (!query) {
    shareForm.searchResults = []
    return
  }

  try {
    shareForm.searchResults = await searchTravelShareRecipients(query)
  } catch (error) {
    shareForm.searchResults = []
    setFeedback('', error.message)
  }
}

async function handleTogglePublicShare(nextPublicShared) {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'public-share'
  setFeedback()
  try {
    await updateTravelPlanPublicShare(selectedPlanId.value, Boolean(nextPublicShared))
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    setFeedback(nextPublicShared ? '이 여행을 공개 여행 지도에 공개했습니다.' : '이 여행의 퍼블릭 공개를 해제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

function handleOpenPublicTrips() {
  if (props.integratedMode) {
    emit('request-open-public-trips')
    return
  }
  window.location.hash = 'public-trips'
}

function handleOpenTravelPlanner() {
  resetPlanForm()
  moneyTab.value = 'planner'
  if (props.integratedMode) {
    emit('request-open-finance')
    return
  }
  if (!props.integratedMode) {
    window.location.hash = 'travel-money'
  }
}

async function handleSubmitPlan() {
  if (planFormMode.value === 'edit' && planForm.noPeriod && (travelPlan.value?.startDate || travelPlan.value?.endDate)
      && !window.confirm('기간 없음으로 저장하면 여행의 시작일과 종료일이 삭제됩니다. 장소·사진·경로에 저장된 날짜는 유지됩니다. 계속할까요?')) return
  isSubmitting.value = true
  activeSubmit.value = 'plan'
  setFeedback()
  try {
    let preferredPlanId = selectedPlanId.value
    if (planFormMode.value === 'edit' && selectedPlanId.value) {
      await updateTravelPlan(selectedPlanId.value, buildPlanPayload())
      preferredPlanId = selectedPlanId.value
      setFeedback('여행 정보를 수정했습니다.')
    } else {
      const created = await createTravelPlan(buildPlanPayload())
      preferredPlanId = String(created.id)
      if (created.id != null) emit('plan-created', { id: created.id })
      setFeedback('새 여행을 만들었습니다.')
    }
    await refreshTravelData(preferredPlanId, props.route === 'photo-album')
    if (isTravelSetupWorkflow.value && travelPlan.value) {
      fillPlanForm(travelPlan.value)
      emit('workflow-complete', { planId: preferredPlanId })
    } else {
      resetPlanForm()
    }
    resetBudgetForm()
    resetRecordForm()
  } catch (error) {
    if (planForm.noPeriod && error.status === 400 && error.message === '저장 가능한 길이와 형식으로 입력값을 확인해 주세요.') {
      setFeedback('', '기간 없음 저장 중 데이터베이스 제약 오류가 발생했습니다. 관리자에게 여행 기간 열 설정과 입력값 확인을 요청해 주세요.')
    } else {
      setFeedback('', error.message)
    }
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleDeletePlan() {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'delete-plan'
  setFeedback()
  try {
    await deleteTravelPlan(selectedPlanId.value)
    await refreshTravelData('', props.route === 'photo-album')
    if (isTravelSetupWorkflow.value && travelPlan.value) {
      fillPlanForm(travelPlan.value)
    } else {
      resetPlanForm()
    }
    if (isTravelSetupWorkflow.value) {
      workflowStep.value = 1
    }
    resetBudgetForm()
    resetRecordForm()
    memoryFocusRequest.value = null
    setFeedback('여행을 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleSubmitBudgetItem() {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'budget'
  setFeedback()
  try {
    if (editingBudgetItemId.value) {
      await updateTravelBudgetItem(editingBudgetItemId.value, buildBudgetPayload())
      setFeedback('예산 항목을 수정했습니다.')
    } else {
      await createTravelBudgetItem(selectedPlanId.value, buildBudgetPayload())
      setFeedback('예산 항목을 추가했습니다.')
    }
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    resetBudgetForm()
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleDeleteBudgetItem(item) {
  isSubmitting.value = true
  activeSubmit.value = 'budget-delete'
  setFeedback()
  try {
    await deleteTravelBudgetItem(item.id)
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    if (editingBudgetItemId.value === item.id) resetBudgetForm()
    setFeedback('예산 항목을 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleSubmitRecord() {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'record'
  setFeedback()
  try {
    if (!String(recordForm.placeName || '').trim()) {
      await autofillRecordPlaceNameFromCoordinates()
    }
    if (editingRecordId.value) {
      await updateTravelRecord(editingRecordId.value, buildRecordPayload())
      setFeedback('지출 장부를 수정했습니다.')
    } else {
      await createTravelRecord(selectedPlanId.value, buildRecordPayload())
      setFeedback('지출 장부를 추가했습니다.')
    }
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    resetRecordForm()
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleDeleteRecord(record) {
  isSubmitting.value = true
  activeSubmit.value = 'record-delete'
  setFeedback()
  try {
    await deleteTravelRecord(record.id)
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    if (editingRecordId.value === record.id) resetRecordForm()
    setFeedback('지출 장부를 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleReflectRecordToLedger(record) {
  if (!record?.id || reflectingRecordId.value) return
  reflectingRecordId.value = record.id
  setFeedback()
  try {
    await reflectTravelRecordToLedger(record.id)
    setFeedback('여행 지출을 가계부에 반영했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    reflectingRecordId.value = null
  }
}

async function handleDeleteMedia(media) {
  if (!media?.id) return
  if (!window.confirm('이 사진을 삭제할까요? 되돌릴 수 없습니다.')) return
  isSubmitting.value = true
  activeSubmit.value = 'media-delete'
  setFeedback()
  try {
    await deleteTravelMedia(media.id)
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    setFeedback('첨부 파일을 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleSaveMemory(submission) {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'memory'
  setFeedback()
  try {
    let saved
    if (submission.id) {
      saved = await updateTravelMemory(submission.id, submission.payload)
      setFeedback('여행 기록을 수정했습니다.')
    } else {
      saved = await createTravelMemory(selectedPlanId.value, submission.payload)
      setFeedback('여행 기록을 저장했습니다.')
    }
    if (submission.files?.length) {
      startMemoryUploadProgress(submission.files.length)
      await uploadTravelMemoryMedia(saved.id, submission.files, submission.caption || '', {
        shrinkPhotos: shrinksPhotos(),
        onProgress: ({ phase, current, total, fileName }) => {
          if (phase === 'finalizing') {
            updateMemoryUploadProgress({
              current,
              total,
              description: '업로드한 사진을 기록에 연결하고 있습니다.',
            })
            return
          }

          updateMemoryUploadProgress({
            current,
            total,
            description: fileName
              ? `${fileName} 업로드를 진행하고 있습니다.`
              : '선택한 사진을 저장소 서버로 업로드하고 있습니다.',
          })
        },
      })
    }
    await refreshTravelData(selectedPlanId.value, true)
    memoryRefreshKey.value += 1
  } catch (error) {
    setFeedback('', toImportErrorMessage(error))
  } finally {
    resetMemoryUploadProgress()
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleDeleteMemory(memory) {
  if (!window.confirm(`“${memory?.title || '이 기록'}” 기록과 첨부 사진을 삭제할까요? 되돌릴 수 없습니다.`)) return
  isSubmitting.value = true
  activeSubmit.value = 'memory-delete'
  setFeedback()
  try {
    await deleteTravelMemory(memory.id)
    await refreshTravelData(selectedPlanId.value, true)
    if (String(memoryFocusRequest.value?.id || '') === String(memory.id)) memoryFocusRequest.value = null
    memoryRefreshKey.value += 1
    setFeedback('여행 기록을 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleSaveRoute(payload) {
  if (!selectedPlanId.value) return
  isSubmitting.value = true
  activeSubmit.value = 'route'
  setFeedback()
  try {
    const { id, gpxFiles = [], ...routePayload } = payload || {}
    const savedRoute = id
      ? await updateTravelRoute(id, routePayload)
      : await createTravelRoute(selectedPlanId.value, routePayload)
    if (gpxFiles.length) {
      await uploadTravelRouteGpxFiles(savedRoute.id, gpxFiles)
    }
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    routeRefreshKey.value += 1
    setFeedback('이동 경로를 저장했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleDeleteRoute(route) {
  if (!window.confirm(`“${route?.title || '이 경로'}” 경로를 삭제할까요? 되돌릴 수 없습니다.`)) return
  isSubmitting.value = true
  activeSubmit.value = 'route-delete'
  setFeedback()
  try {
    await deleteTravelRoute(route.id)
    await refreshTravelData(selectedPlanId.value, props.route === 'photo-album')
    routeRefreshKey.value += 1
    setFeedback('이동 경로를 삭제했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

function openMemoryEditor(memoryId) {
  if (!memoryId) return
  logTab.value = 'memories'
  memoryFocusRequest.value = {
    id: String(memoryId),
    token: Date.now(),
  }
  if (props.integratedPhotoMode) {
    emit('request-open-log')
    return
  }
  albumTab.value = 'upload'
}

async function openPortfolioMemoryEditor(payload) {
  const planId = String(payload?.planId || '')
  if (planId && planId !== String(selectedPlanId.value || '')) {
    selectedPlanId.value = planId
    await refreshTravelData(planId, props.route === 'photo-album')
  }
  openMemoryEditor(payload?.memoryId)
}
</script>

<template>
  <div class="workspace-stack">
    <div v-if="feedback" class="feedback feedback--success" role="status">{{ feedback }}</div>
    <div v-if="errorMessage" class="feedback feedback--error">{{ errorMessage }}</div>
    <RecordShareDialog v-if="planToShare" kind="TRAVEL" :source="planToShare" @close="planToShare = null" @shared="planToShare = null; setFeedback('여행 공유 요청을 보냈습니다.')" />

    <template v-if="isTravelSetupWorkflow">
      <section class="panel travel-setup-workflow">
        <div class="panel__header travel-setup-workflow__header">
          <div>
            <span class="panel__eyebrow">TRAVEL SETUP</span>
            <h2>{{ workflowTitle }}</h2>
            <p>{{ workflowDescription }}</p>
          </div>
          <div class="travel-setup-workflow__header-actions">
            <span v-if="travelPlan && planFormMode !== 'create'" class="panel__badge">{{ travelPlan.name }}</span>
            <button v-if="travelPlans.length" class="button button--ghost" type="button" @click="emit('workflow-close')">종합 보기</button>
          </div>
        </div>

        <div class="travel-setup-workflow__toolbar">
          <label v-if="travelPlans.length && planFormMode !== 'create'" class="field travel-toolbar__select">
            <span class="field__label">작업할 여행</span>
            <select :value="selectedPlanId" @change="handleSelectPlan($event.target.value)">
              <option v-for="plan in travelPlans" :key="plan.id" :value="String(plan.id)">
                {{ plan.name }} / {{ plan.destination || '목적지 미정' }}
              </option>
            </select>
          </label>
          <div class="travel-setup-workflow__toolbar-actions">
            <button
              class="button button--secondary"
              type="button"
              @click="planFormMode === 'create' && travelPlans.length ? handleSelectPlan(String(travelPlans[0].id)) : startNewPlanInWorkflow"
            >
              {{ planFormMode === 'create' && travelPlans.length ? '기존 여행 수정' : '새 여행 만들기' }}
            </button>
            <button class="button button--ghost" type="button" :disabled="isLoading || planFormMode === 'create'" @click="refreshTravelData(selectedPlanId)">새로고침</button>
          </div>
        </div>

        <div v-if="planFormMode !== 'create' || workflowStep !== 1" class="travel-setup-workflow__steps" role="tablist" aria-label="여행 등록 단계">
          <button
            v-for="step in workflowSteps"
            :key="step.key"
            class="travel-setup-workflow__step"
            :class="{ 'travel-setup-workflow__step--active': workflowStep === step.key }"
            type="button"
            :disabled="step.key > 1 && !travelPlan"
            :aria-current="workflowStep === step.key ? 'step' : undefined"
            @click="selectWorkflowStep(step.key)"
          >
            <strong>{{ step.label }}</strong>
            <small>{{ step.description }}</small>
          </button>
        </div>

        <section v-if="workflowStep === 1" class="travel-setup-workflow__stage">
          <div class="travel-setup-workflow__stage-header">
            <div>
              <h3>여행 기본 정보</h3>
              <p>이름과 기간을 정한 뒤 지도에서 장소, 사진, 경로를 추가하세요.</p>
            </div>
          </div>
          <div class="travel-form-grid">
            <label class="field field--full"><span class="field__label">여행 이름</span><input v-model="planForm.name" type="text" placeholder="봄 일본 여행" /></label>
            <label class="checkbox-row field--full"><input v-model="planForm.noPeriod" type="checkbox" /> <span>기간 없음</span></label>
            <label v-if="!planForm.noPeriod" class="field"><span class="field__label">시작일</span><input v-model="planForm.startDate" type="date" /></label>
            <label v-if="!planForm.noPeriod" class="field"><span class="field__label">종료일</span><input v-model="planForm.endDate" type="date" /></label>
            <small v-else class="field--full">일차별 일정은 표시하지 않으며, 각 장소·사진·경로에 기록된 날짜는 유지됩니다.</small>
          </div>
          <details class="travel-setup-workflow__advanced"><summary>상세 설정 · 목적지, 인원, 통화 등</summary><div class="travel-form-grid">
            <label class="field field--full"><span class="field__label">목적지</span><input v-model="planForm.destination" type="text" placeholder="오사카, 교토, 도쿄" /></label>
            <label class="field"><span class="field__label">기준 통화</span><input v-model="planForm.homeCurrency" type="text" maxlength="3" placeholder="KRW" /></label>
            <label class="field"><span class="field__label">인원 수</span><input v-model="planForm.headCount" type="number" min="1" step="1" /></label>
            <label class="field"><span class="field__label">상태</span><select v-model="planForm.status"><option v-for="option in planStatusOptions" :key="option" :value="option">{{ planStatusLabel(option) }}</option></select></label>
            <label class="field"><span class="field__label">표시 색상</span><input v-model="planForm.colorHex" type="color" /></label>
            <label class="field field--full"><span class="field__label">메모</span><textarea v-model="planForm.memo" rows="3" placeholder="동행자, 여행 테마, 준비 메모를 적어두세요." /></label>
          </div></details>
          <div class="entry-editor__actions">
            <button class="button button--ghost" type="button" @click="planFormMode === 'edit' && travelPlan ? fillPlanForm(travelPlan) : resetPlanForm()">되돌리기</button>
            <button class="button button--primary" type="button" :disabled="isSubmitting" @click="handleSubmitPlan">
              {{ isSubmitting && activeSubmit === 'plan' ? '저장 중...' : planFormMode === 'edit' ? '저장하고 지도 열기' : '만들고 지도 열기' }}
            </button>
            <button v-if="planFormMode === 'edit'" class="button button--danger" type="button" :disabled="!travelPlan || isSubmitting" @click="handleDeletePlan">선택 여행 삭제</button>
          </div>
        </section>

        <section v-else-if="!travelPlan" class="travel-setup-workflow__empty">
          <h3>여행 정보를 먼저 저장해주세요</h3>
          <p>사진의 GPS 정보와 GPX 경로는 특정 여행에 연결되어 저장됩니다.</p>
          <button class="button button--primary" type="button" @click="selectWorkflowStep(1)">여행 정보 입력으로 돌아가기</button>
        </section>

        <section v-else-if="workflowStep === 2" class="travel-setup-workflow__stage">
          <div class="travel-setup-workflow__stage-header">
            <div>
              <h3>사진 · 장소 · GPS 등록</h3>
              <p>사진을 올리면 EXIF의 날짜·시간·GPS를 읽어 기록에 채웁니다. 부족한 위치는 지도에서 바로 보완할 수 있습니다.</p>
            </div>
            <button class="button button--secondary" type="button" @click="selectWorkflowStep(3)">경로 관리</button>
          </div>
          <TravelMemoryPanel
            :travel-plan="travelPlan"
            :category-options="memoryCategoryOptions"
            :is-submitting="isSubmitting"
            :active-submit="activeSubmit"
            :refresh-key="memoryRefreshKey"
            :focus-request="memoryFocusRequest"
            :upload-progress="memoryUploadProgress"
            @save-memory="handleSaveMemory"
            @delete-memory="handleDeleteMemory"
            @delete-media="handleDeleteMedia"
            @open-import="payload => emit('request-open-import', { ...(payload || {}), planId: selectedPlanId })"
            @open-record-photos="payload => emit('request-open-record-editor', { planId: selectedPlanId, recordId: payload.recordId, files: payload.files })"
          />
          <div class="entry-editor__actions travel-setup-workflow__stage-actions">
            <button class="button button--ghost" type="button" @click="selectWorkflowStep(1)">여행 정보</button>
            <button class="button button--primary" type="button" @click="emit('workflow-complete', { planId: selectedPlanId })">지도에서 확인</button>
          </div>
        </section>

        <section v-else-if="workflowStep === 3" class="travel-setup-workflow__stage">
          <div class="travel-setup-workflow__stage-header">
            <div>
              <h3>GPX 이동 경로 등록</h3>
              <p>여러 GPX 파일을 한 번에 올리거나, 지도에서 직접 경로를 그려 같은 여행에 저장할 수 있습니다.</p>
            </div>
            <button class="button button--secondary" type="button" @click="selectWorkflowStep(4)">여행 요약</button>
          </div>
          <TravelRouteWorkspace
            :travel-plan="travelPlan"
            :is-submitting="isSubmitting"
            :active-submit="activeSubmit"
            :refresh-key="routeRefreshKey"
            :focus-request="externalRouteFocusRequest"
            @save-route="handleSaveRoute"
            @delete-route="handleDeleteRoute"
          />
          <div class="entry-editor__actions travel-setup-workflow__stage-actions">
            <button class="button button--ghost" type="button" @click="selectWorkflowStep(2)">장소 · 사진</button>
            <button class="button button--primary" type="button" @click="emit('workflow-complete', { planId: selectedPlanId })">지도에서 확인</button>
          </div>
        </section>

        <section v-else class="travel-setup-workflow__complete">
          <div>
            <h3>여행 요약</h3>
            <p>사진 위치와 GPX 경로는 여행 지도에서 함께 확인할 수 있습니다. 언제든 이 작업 화면으로 돌아와 내용을 보완할 수 있습니다.</p>
          </div>
          <div class="travel-summary-grid">
            <article v-for="card in travelSummaryCards" :key="card.key" class="travel-stat-card">
              <span>{{ card.label }}</span>
              <strong>{{ card.value }}</strong>
              <small>{{ card.meta }}</small>
            </article>
          </div>
          <div class="entry-editor__actions">
            <button class="button button--ghost" type="button" @click="selectWorkflowStep(2)">사진 · GPS 더 추가</button>
            <button class="button button--ghost" type="button" @click="selectWorkflowStep(3)">GPX 경로 더 추가</button>
            <button class="button button--primary" type="button" @click="emit('workflow-complete')">여행 종합 보기</button>
          </div>
        </section>
      </section>
    </template>
    <template v-else>
    <section class="panel">
      <div class="panel__header">
        <div>
          <h2>{{ workspaceMeta.title }}</h2>
        </div>
        <span v-if="travelPlan" class="panel__badge">{{ travelPlan.name }}</span>
      </div>

      <div class="travel-toolbar">
        <label class="field travel-toolbar__select">
          <span class="field__label">선택한 여행</span>
          <select :value="selectedPlanId" @change="handleSelectPlan($event.target.value)">
            <option value="">여행 선택</option>
            <option v-for="plan in travelPlans" :key="plan.id" :value="String(plan.id)">
              {{ plan.name }} / {{ plan.destination || '목적지 미정' }} / {{ planStatusLabel(plan.status) }}
            </option>
          </select>
        </label>

        <div class="travel-toolbar__actions">
          <button class="button button--ghost" type="button" :disabled="isLoading" @click="refreshTravelData(selectedPlanId, route === 'photo-album')">여행 목록 새로고침</button>
          <button class="button button--secondary" type="button" @click="route === 'travel-money' ? resetPlanForm() : handleOpenTravelPlanner()">{{ route === 'travel-money' ? '새 여행 만들기' : '새 여행 만들기 화면 열기' }}</button>
          <button class="button button--ghost" type="button" :disabled="!travelPlan" @click="fillPlanForm(travelPlan)">선택 여행 수정</button>
          <button class="button button--ghost" type="button" :disabled="!travelPlan" @click="planToShare = travelPlan">그룹에 여행 공유</button>
        </div>
      </div>

      <div v-if="travelPlan" class="travel-plan-banner" :style="{ '--travel-plan-color': travelPlan.colorHex || '#3182F6' }">
        <strong>{{ travelPlan.destination || '목적지 미정' }}</strong>
        <span>{{ travelPlan.startDate ? `${travelPlan.startDate} - ${travelPlan.endDate}` : '기간 없음' }}</span>
        <small>{{ formatTravelPlanBannerMeta(travelPlan) }}</small>
      </div>
      <p v-else class="panel__empty">{{ emptyTravelPlanMessage }}</p>
    </section>

    <template v-if="showPlanGate">
      <section v-if="travelPlans.length" class="panel">
        <div class="panel__header">
          <div>
            <h2>여행 선택</h2>
            <p>여행 로그를 열기 전에 이번에 볼 여행을 먼저 골라주세요.</p>
          </div>
          <span class="panel__badge">{{ travelPlans.length }}개 여행</span>
        </div>
        <div class="travel-plan-picker-grid">
          <button
            v-for="plan in travelPlans"
            :key="plan.id"
            class="travel-plan-picker-card"
            type="button"
            @click="handleSelectPlan(plan.id)"
          >
            <strong>{{ plan.name }}</strong>
            <span>{{ plan.destination || '목적지 미정' }}</span>
            <small>{{ plan.startDate ? `${formatDate(plan.startDate)} - ${formatDate(plan.endDate)}` : '기간 없음' }}</small>
            <small>{{ formatTravelPlanActivityMeta(plan) }}</small>
          </button>
        </div>
      </section>

      <section v-else class="panel">
        <div class="panel__header">
          <div>
            <h2>여행이 아직 없습니다</h2>
            <p>먼저 여행을 하나 만든 뒤 여행 로그, 경로, 사진 화면을 사용할 수 있습니다.</p>
          </div>
        </div>
        <div class="travel-plan-picker-empty">
          <p class="panel__empty">등록된 여행이 없어서 선택할 수 있는 항목이 없습니다.</p>
          <button class="button button--primary" type="button" @click="handleOpenTravelPlanner">여행 만들러 가기</button>
        </div>
      </section>
    </template>

    <template v-else>
    <section v-if="travelPlan" class="travel-summary-grid">
      <article v-for="card in travelSummaryCards" :key="card.key" class="travel-stat-card">
        <span>{{ card.label }}</span>
        <strong>{{ card.value }}</strong>
        <small>{{ card.meta }}</small>
      </article>
    </section>

    <template v-if="route === 'travel-money'">
      <section class="panel">
        <div class="scope-toggle">
          <button class="button" :class="{ 'button--primary': moneyTab === 'planner' }" @click="moneyTab = 'planner'">여행 설정</button>
          <button class="button" :class="{ 'button--primary': moneyTab === 'budget' }" @click="moneyTab = 'budget'">예약·예산</button>
          <button class="button" :class="{ 'button--primary': moneyTab === 'records' }" @click="moneyTab = 'records'">여행 가계부</button>
          <button class="button" :class="{ 'button--primary': moneyTab === 'stats' }" @click="moneyTab = 'stats'">통계</button>
        </div>
      </section>

      <div v-if="moneyTab === 'planner'" class="content-grid content-grid--travel">
        <section class="panel">
          <div class="panel__header"><div><h2>{{ planFormMode === 'edit' ? '여행 수정' : '여행 만들기' }}</h2><p>예정 여행, 다녀온 여행, 테스트 여행으로 상태를 나눠 관리할 수 있습니다.</p></div></div>
          <div class="travel-form-grid">
            <label class="field field--full"><span class="field__label">여행 이름</span><input v-model="planForm.name" type="text" placeholder="봄 일본 여행" /></label>
            <label class="field field--full"><span class="field__label">목적지</span><input v-model="planForm.destination" type="text" placeholder="오사카, 교토, 도쿄" /></label>
            <label class="checkbox-row field--full"><input v-model="planForm.noPeriod" type="checkbox" /> <span>기간 없음</span></label>
            <label v-if="!planForm.noPeriod" class="field"><span class="field__label">시작일</span><input v-model="planForm.startDate" type="date" /></label>
            <label v-if="!planForm.noPeriod" class="field"><span class="field__label">종료일</span><input v-model="planForm.endDate" type="date" /></label>
            <label class="field"><span class="field__label">기준 통화</span><input v-model="planForm.homeCurrency" type="text" maxlength="3" placeholder="KRW" /></label>
            <label class="field"><span class="field__label">인원 수</span><input v-model="planForm.headCount" type="number" min="1" step="1" /></label>
            <label class="field"><span class="field__label">상태</span><select v-model="planForm.status"><option v-for="option in planStatusOptions" :key="option" :value="option">{{ planStatusLabel(option) }}</option></select></label>
            <label class="field"><span class="field__label">색상</span><input v-model="planForm.colorHex" type="color" /></label>
            <label class="field field--full"><span class="field__label">메모</span><textarea v-model="planForm.memo" rows="3" placeholder="동행자, 여행 테마, 준비 메모를 적어두세요." /></label>
          </div>
          <div class="entry-editor__actions">
            <button class="button button--ghost" @click="resetPlanForm">초기화</button>
            <button class="button button--primary" :disabled="isSubmitting" @click="handleSubmitPlan">{{ isSubmitting && activeSubmit === 'plan' ? '저장 중...' : planFormMode === 'edit' ? '여행 수정 저장' : '여행 만들기' }}</button>
            <button class="button button--danger" :disabled="!travelPlan || isSubmitting" @click="handleDeletePlan">선택한 여행 삭제</button>
          </div>
        </section>

        <section class="panel">
          <div class="panel__header"><div><h2>여행 목록</h2><p>여행별로 목적지, 상태, 예산, 실제 사용 금액을 묶어서 비교할 수 있습니다.</p></div></div>
          <div class="sheet-table-wrap">
            <table class="sheet-table">
              <thead><tr><th class="sheet-table__select"><input class="sheet-table__checkbox" type="checkbox" :checked="planTableSelection.allVisibleSelected" :indeterminate.prop="planTableSelection.someVisibleSelected" @change="planTableSelection.toggleAllVisible()" /></th><th>이름</th><th>목적지</th><th>상태</th><th>예산안</th><th>실사용</th><th>여행 기간</th></tr></thead>
              <tbody>
                <tr v-for="plan in travelPlans" :key="plan.id" @click="handleSelectPlan(plan.id)">
                  <td class="sheet-table__select" @click.stop><input class="sheet-table__checkbox" type="checkbox" :checked="planTableSelection.isSelected(plan)" @change="planTableSelection.toggleItem(plan)" /></td><td>{{ plan.name }}</td><td>{{ plan.destination || '-' }}</td><td>{{ planStatusLabel(plan.status) }}</td><td>{{ formatCurrency(plan.plannedTotalKrw) }}</td><td>{{ formatCurrency(plan.actualTotalKrw) }}</td><td>{{ plan.startDate ? `${formatDate(plan.startDate)} - ${formatDate(plan.endDate)}` : '기간 없음' }}</td>
                </tr>
                <tr v-if="!travelPlans.length"><td colspan="7" class="sheet-table__empty">등록된 여행이 아직 없습니다.</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div v-else-if="moneyTab === 'budget'" class="content-grid content-grid--travel">
        <section class="panel">
          <div class="panel__header"><div><h2>{{ editingBudgetItemId ? '예산 항목 수정' : '예산 항목 추가' }}</h2><p>교통, 숙소, 식비, 쇼핑 등 예상 비용을 항목별로 먼저 잡아둘 수 있습니다.</p></div></div>
          <div class="travel-form-grid">
            <label class="field"><span class="field__label">분류</span><input v-model="budgetForm.category" list="budget-category-options" type="text" /></label>
            <label class="field"><span class="field__label">통화</span><input v-model="budgetForm.currencyCode" type="text" maxlength="3" /></label>
            <label class="field field--full"><span class="field__label">항목명</span><input v-model="budgetForm.title" type="text" placeholder="호텔, JR 패스, 현지 유심" /></label>
            <label class="field"><span class="field__label">금액</span><input :value="budgetAmountInput" type="text" inputmode="numeric" placeholder="0" @input="handleBudgetAmountInput($event.target.value)" /></label>
            <label class="field field--full"><span class="field__label">메모</span><textarea v-model="budgetForm.memo" rows="3" placeholder="예산 항목에 대한 간단한 설명을 남겨두세요." /></label>
          </div>
          <datalist id="budget-category-options"><option v-for="option in budgetCategoryOptions" :key="option" :value="option" /></datalist>
          <div class="entry-editor__actions">
            <button class="button button--ghost" @click="resetBudgetForm">초기화</button>
            <button class="button button--primary" :disabled="isSubmitting || !travelPlan" @click="handleSubmitBudgetItem">{{ isSubmitting && activeSubmit === 'budget' ? '저장 중...' : editingBudgetItemId ? '예산 수정' : '예산 추가' }}</button>
          </div>
        </section>

        <section class="panel">
          <div class="panel__header"><div><h2>예산안 표</h2><p>각 예산 항목은 원래 통화와 KRW 환산 금액을 함께 보관해서 비교하기 쉽습니다.</p></div></div>
          <div class="sheet-table-wrap">
            <table class="sheet-table">
              <thead><tr><th class="sheet-table__select"><input class="sheet-table__checkbox" type="checkbox" :checked="budgetItemSelection.allVisibleSelected" :indeterminate.prop="budgetItemSelection.someVisibleSelected" @change="budgetItemSelection.toggleAllVisible()" /></th><th>분류</th><th>항목명</th><th>원통화</th><th>KRW</th><th>메모</th><th>작업</th></tr></thead>
              <tbody>
                <tr v-for="item in travelPlan?.budgetItems ?? []" :key="item.id"><td class="sheet-table__select"><input class="sheet-table__checkbox" type="checkbox" :checked="budgetItemSelection.isSelected(item)" @change="budgetItemSelection.toggleItem(item)" /></td><td>{{ item.category }}</td><td>{{ item.title }}</td><td>{{ formatCurrencyByCode(item.amount, item.currencyCode) }}</td><td>{{ formatCurrency(item.amountKrw) }}</td><td>{{ item.memo || '-' }}</td><td class="sheet-table__actions"><button class="button button--ghost" @click="fillBudgetForm(item)">수정</button><button class="button button--danger" @click="handleDeleteBudgetItem(item)">삭제</button></td></tr>
                <tr v-if="!(travelPlan?.budgetItems ?? []).length"><td colspan="7" class="sheet-table__empty">예산 항목이 아직 없습니다.</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>      <div v-else-if="moneyTab === 'records'" class="workspace-stack travel-money-records">
        <section class="panel travel-money-records__summary">
          <div class="panel__header">
            <div>
              <h2>여행 날짜 가계부</h2>
              <p>월 달력 대신 선택한 여행 기간만큼 날짜를 펼쳐 두고, 이동 중에는 하루 단위로 바로 지출을 적을 수 있게 구성했습니다.</p>
            </div>
            <span class="panel__badge">{{ tripRecordDays.length }}일</span>
          </div>
          <div class="scope-toggle scope-toggle--wrap">
            <button class="button" :class="{ 'button--primary': !selectedRecordDate }" @click="handleSelectRecordDate('')">전체 보기</button>
            <button
              v-for="day in tripRecordDays"
              :key="day.date"
              class="button"
              :class="{ 'button--primary': selectedRecordDate === day.date }"
              @click="handleSelectRecordDate(day.date)"
            >
              {{ day.dayLabel }}
            </button>
          </div>
          <div v-if="tripRecordDays.length" class="travel-ledger-grid">
            <button
              v-for="day in tripRecordDays"
              :key="`ledger-${day.date}`"
              type="button"
              class="travel-ledger-card"
              :class="{ 'travel-ledger-card--active': selectedRecordDate === day.date }"
              @click="handleSelectRecordDate(day.date)"
            >
              <small>{{ day.dayLabel }}</small>
              <strong>{{ formatCurrency(day.totalKrw) }}</strong>
              <span>지출 {{ day.count }}건</span>
              <span>{{ day.currencyLabel || 'KRW 환산 기준' }}</span>
            </button>
          </div>
          <p v-else class="panel__empty">선택한 여행의 기간 정보가 없어서 날짜형 장부를 만들 수 없습니다.</p>
        </section>
        <div class="content-grid content-grid--travel content-grid--travel-records travel-money-records__entry">
          <section class="panel travel-money-records__form">
            <div class="panel__header"><div><h2>{{ editingRecordId ? '지출 기록 수정' : '지출 기록 추가' }}</h2><p>언제 어디서 얼마를 썼는지와 위치를 함께 기록해 여행 지출 장부를 정리합니다.</p></div></div>
            <div class="travel-form-grid travel-form-grid--record">
              <label class="field"><span class="field__label">날짜</span><input v-model="recordForm.expenseDate" type="date" /></label>
              <label class="field"><span class="field__label">시간</span><input v-model="recordForm.expenseTime" type="time" /><small class="field__hint">비워두면 00:00으로 저장됩니다.</small></label>
              <label class="field"><span class="field__label">분류</span><input v-model="recordForm.category" list="expense-category-options" type="text" /></label>
              <label class="field"><span class="field__label">통화</span><input v-model="recordForm.currencyCode" type="text" maxlength="3" /></label>
              <label class="field field--full"><span class="field__label">항목명</span><input v-model="recordForm.title" type="text" placeholder="도톤보리 점심, 지하철 충전, 기념품 구매" /></label>
              <label class="field"><span class="field__label">금액</span><input :value="recordAmountInput" type="text" inputmode="decimal" placeholder="0" @input="handleRecordAmountInput($event.target.value)" /></label>
              <label class="field field--full"><span class="field__label">장소명</span><input v-model="recordForm.placeName" list="travel-place-options" type="text" placeholder="도톤보리" /></label>
              <label class="field"><span class="field__label">위도</span><input v-model="recordForm.latitude" type="number" step="0.0000001" /></label>
              <label class="field"><span class="field__label">경도</span><input v-model="recordForm.longitude" type="number" step="0.0000001" /></label>
              <div class="field field--full">
                <span class="field__label">현재 위치(GPS)</span>
                <div class="scope-toggle">
                  <button type="button" class="button" :class="{ 'button--primary': recordGpsEnabled }" @click="setRecordGpsEnabled(true)">
                    {{ recordGpsLoading && recordGpsEnabled ? '위치 확인 중...' : '위치 켜짐' }}
                  </button>
                  <button type="button" class="button" :class="{ 'button--primary': !recordGpsEnabled }" @click="setRecordGpsEnabled(false)">위치 꺼짐</button>
                </div>
                <small class="field__hint">기본값은 켜짐이며, 새 지출 기록에서 현재 위치를 위도와 경도에 자동 입력합니다.</small>
              </div>
              <label class="field field--full"><span class="field__label">메모</span><textarea v-model="recordForm.memo" rows="3" placeholder="쿠폰 사용 여부, 결제 메모, 지출 이유를 남겨두세요." /></label>
            </div>
            <datalist id="expense-category-options"><option v-for="option in expenseCategoryOptions" :key="option" :value="option" /></datalist>
            <datalist id="travel-place-options"><option v-for="option in travelCategories.places" :key="option" :value="option" /></datalist>
            <p class="travel-autofill-note" :class="recordAutofillMessageClass">{{ recordAutofillMessage }}</p>
            <div class="entry-editor__actions">
              <button class="button button--ghost" @click="resetRecordForm">초기화</button>
              <button class="button button--primary" :disabled="isSubmitting || !travelPlan" @click="handleSubmitRecord">{{ isSubmitting && activeSubmit === 'record' ? '저장 중...' : editingRecordId ? '지출 기록 수정' : '지출 기록 추가' }}</button>
            </div>
          </section>

          <section class="panel panel--map-fill travel-money-records__map">
            <div class="panel__header"><div><h2>지출 지도</h2><p>지출이 발생한 도시와 장소를 핀으로 남겨 어디에서 돈을 많이 썼는지 빠르게 볼 수 있습니다.</p></div></div>
            <TravelMapPanel :markers="recordMarkers" :selected-point="recordForm.latitude && recordForm.longitude ? { latitude: Number(recordForm.latitude), longitude: Number(recordForm.longitude) } : null" :enable-pick-location="true" :enable-draw-route="false" :draggable-selected-point="true" :view-key="travelPlan?.id || 'travel-record-map'" hint-title="지출 위치 찍기" hint-text="지도를 눌러 지출 위치를 저장하거나, 현재 선택 핀을 드래그해 세부 위치를 맞출 수 있습니다." @pick-location="applyRecordPickedLocation" @move-selected-point="handleMoveSelectedRecordPoint" />
          </section>
        </div>

        <section class="panel travel-money-records__table">
          <div class="panel__header"><div><h2>지출 장부 표</h2><p>금액, 분류, 장소를 함께 정리해 이후 통계 화면에서 바로 집계할 수 있습니다.</p></div></div>
          <div class="sheet-table-wrap">
            <table class="sheet-table">
              <thead><tr><th class="sheet-table__select"><input class="sheet-table__checkbox" type="checkbox" :checked="travelRecordSelection.allVisibleSelected" :indeterminate.prop="travelRecordSelection.someVisibleSelected" @change="travelRecordSelection.toggleAllVisible()" /></th><th>날짜</th><th>분류</th><th>항목명</th><th>장소</th><th>원통화</th><th>KRW</th><th>작업</th></tr></thead>
              <tbody>
                <tr v-for="record in filteredTravelRecords" :key="record.id">
                  <td class="sheet-table__select">
                    <input class="sheet-table__checkbox" type="checkbox" :checked="travelRecordSelection.isSelected(record)" @change="travelRecordSelection.toggleItem(record)" />
                  </td>
                  <td>{{ formatDateTime(record.expenseDate, record.expenseTime) }}</td>
                  <td>{{ record.category }}</td>
                  <td>{{ record.title }}</td>
                  <td>{{ formatTravelLocationLabel(record) }}</td>
                  <td>{{ formatCurrencyByCode(record.amount, record.currencyCode) }}</td>
                  <td>{{ formatCurrency(record.amountKrw) }}</td>
                  <td class="sheet-table__actions">
                    <button class="button button--secondary" :disabled="reflectingRecordId === record.id" @click="handleReflectRecordToLedger(record)">
                      {{ reflectingRecordId === record.id ? '반영 중...' : '가계부 반영' }}
                    </button>
                    <button class="button button--ghost" @click="fillRecordForm(record)">수정</button>
                    <button class="button button--danger" @click="handleDeleteRecord(record)">삭제</button>
                  </td>
                </tr>
                <tr v-if="!filteredTravelRecords.length"><td colspan="8" class="sheet-table__empty">{{ selectedRecordDate ? '선택한 날짜에는 지출 기록이 없습니다.' : '지출 기록이 아직 없습니다.' }}</td></tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <div v-else class="workspace-stack">
        <div class="content-grid content-grid--travel">
          <section class="panel"><div class="panel__header"><div><h2>카테고리별 예산안과 실제 사용 금액</h2><p>같은 여행 안에서 예산 항목과 실제 지출 항목을 묶어 초과 지출 여부를 바로 확인할 수 있습니다.</p></div></div><div class="sheet-table-wrap"><table class="sheet-table"><thead><tr><th>카테고리</th><th>예산안</th><th>실사용</th></tr></thead><tbody><tr v-for="row in budgetByCategory" :key="row.label"><td>{{ row.label }}</td><td>{{ formatCurrency(row.totalKrw) }}</td><td>{{ formatCurrency(actualByCategory.find((item) => item.label === row.label)?.totalKrw || 0) }}</td></tr><tr v-if="!budgetByCategory.length && !actualByCategory.length"><td colspan="3" class="sheet-table__empty">카테고리별 데이터가 아직 없습니다.</td></tr></tbody></table></div></section>
          <section class="panel"><div class="panel__header"><div><h2>장소별 지출</h2><p>입력한 장소명이나 좌표를 기준으로 어느 곳에서 얼마나 썼는지 집계합니다.</p></div></div><div class="sheet-table-wrap"><table class="sheet-table"><thead><tr><th>장소</th><th>KRW 합계</th><th>건수</th></tr></thead><tbody><tr v-for="row in spendingLocations" :key="row.key"><td>{{ row.label }}</td><td>{{ formatCurrency(row.totalKrw) }}</td><td>{{ row.count }}</td></tr><tr v-if="!spendingLocations.length"><td colspan="3" class="sheet-table__empty">장소별 지출 데이터가 아직 없습니다.</td></tr></tbody></table></div></section>
        </div>
        <section class="panel"><div class="panel__header"><div><h2>여행 돈 장부 환율 정보</h2><p>예산안과 지출 장부에 사용된 통화는 백엔드에서 KRW 환산 환율을 계산해 함께 보여줍니다.</p></div></div><div class="travel-rate-grid"><article v-for="rate in travelRates" :key="rate.currencyCode" class="travel-rate-card"><strong>{{ rate.currencyCode }}</strong><span>{{ rate.available ? '사용 가능' : '없음' }}</span><small>{{ rate.rateToKrw ? `${formatCurrency(rate.rateToKrw)} / 1단위` : '-' }}</small></article></div></section>
      </div>
    </template>

    <template v-else-if="LEGACY_TRAVEL_SHARING_ENABLED && route === 'travel-share'">
      <section class="panel">
        <div class="panel__header">
          <div>
            <h2>여행 공유 범위 설정</h2>
            <p>전체 공개로 커뮤니티 지도에 올리거나, 선택한 사람과 그룹에게만 여행 지도와 사진을 공유합니다.</p>
          </div>
          <span class="panel__badge">{{ canShareTravelPlan ? '공유 가능' : '완성 후 공유' }}</span>
        </div>
        <div class="travel-share-scope-grid">
          <article class="travel-share-scope-card">
            <div class="travel-share-scope-card__head">
              <div>
                <strong>선택 공유</strong>
                <small>아이디 검색으로 사람을 고르거나 저장한 그룹을 선택합니다.</small>
              </div>
              <span>{{ selectedShareTargets.length }}명 선택</span>
            </div>
            <div class="travel-share-search">
              <label class="field">
                <span class="field__label">사용자 검색</span>
                <input
                  v-model="shareForm.recipientSearchQuery"
                  type="search"
                  placeholder="이름 또는 아이디"
                  @keyup.enter="searchTravelRecipients"
                />
              </label>
              <button class="button button--ghost" type="button" @click="searchTravelRecipients">검색</button>
            </div>
            <div v-if="shareForm.searchResults.length" class="travel-share-recipient-results">
              <button
                v-for="candidate in shareForm.searchResults"
                :key="candidate.loginId"
                type="button"
                @click="addShareRecipient(candidate)"
              >
                <strong>{{ candidate.displayName }}</strong>
                <small>{{ candidate.loginId }}</small>
              </button>
            </div>
            <label class="field">
              <span class="field__label">직접 아이디 추가</span>
              <input v-model="shareForm.recipientLoginId" type="text" placeholder="예: minsu" />
            </label>
            <div v-if="shareForm.selectedRecipients.length" class="travel-share-chip-list">
              <button
                v-for="recipient in shareForm.selectedRecipients"
                :key="recipient.loginId"
                class="chip chip--neutral"
                type="button"
                @click="removeShareRecipient(recipient.loginId)"
              >
                {{ recipient.displayName }} · {{ recipient.loginId }} ×
              </button>
            </div>
            <div class="travel-share-group-row">
              <label class="field">
                <span class="field__label">그룹 이름</span>
                <input v-model="shareForm.groupName" type="text" placeholder="예: 가족, 여행친구" />
              </label>
              <button class="button button--secondary" type="button" @click="saveCurrentShareGroup">그룹 저장</button>
            </div>
            <div v-if="shareGroups.length" class="travel-share-group-list">
              <button
                v-for="group in shareGroups"
                :key="group.name"
                class="button"
                :class="{ 'button--primary': shareForm.selectedGroupName === group.name }"
                type="button"
                @click="shareForm.selectedGroupName = shareForm.selectedGroupName === group.name ? '' : group.name"
              >
                {{ group.name }} · {{ group.recipients.length }}명
              </button>
              <button
                v-if="selectedShareGroup"
                class="button button--ghost"
                type="button"
                @click="deleteShareGroup(selectedShareGroup.name)"
              >
                선택 그룹 삭제
              </button>
            </div>
            <button
              class="button button--primary"
              type="button"
              :disabled="isSubmitting || !canShareToSelectedTargets"
              @click="handleShareTravelPlan"
            >
              {{ isSubmitting && activeSubmit === 'share-plan' ? '공유 중...' : '선택 대상에게 공유' }}
            </button>
          </article>

          <article class="travel-share-scope-card">
            <div class="travel-share-scope-card__head">
              <div>
                <strong>전체 공개</strong>
                <small>
                  {{
                    travelPlan?.publicShared
                      ? `전체 공개 중${travelPlan.publicSharedAt ? ` · ${formatDateTime(travelPlan.publicSharedAt)}` : ''}`
                      : '가입한 사용자가 공개 여행 지도에서 볼 수 있도록 공개합니다.'
                  }}
                </small>
              </div>
              <span>{{ travelPlan?.publicShared ? 'PUBLIC' : 'PRIVATE' }}</span>
            </div>
            <div class="travel-public-share-box__actions">
              <button
                v-if="travelPlan?.publicShared"
                class="button button--secondary"
                type="button"
                @click="handleOpenPublicTrips"
              >
                공개 지도에서 보기
              </button>
              <button
                class="button"
                :class="travelPlan?.publicShared ? 'button--danger' : 'button--primary'"
                type="button"
                :disabled="isSubmitting || !travelPlan"
                @click="handleTogglePublicShare(!travelPlan?.publicShared)"
              >
                {{
                  isSubmitting && activeSubmit === 'public-share'
                    ? '변경 중...'
                    : travelPlan?.publicShared
                      ? '전체 공개 해제'
                      : '전체 공개'
                }}
              </button>
            </div>
          </article>
        </div>
        <div v-if="travelPlanShares.length" class="travel-share-current-list">
          <strong>현재 선택 공유 대상</strong>
          <article v-for="share in travelPlanShares" :key="share.id" class="travel-share-current-item">
            <span>{{ share.recipientDisplayName }} · {{ share.recipientLoginId }}</span>
            <small>{{ formatDateTime(share.sharedAt) }}</small>
            <button
              class="button button--ghost"
              type="button"
              :disabled="isSubmitting"
              @click="handleCancelPlanShare(share)"
            >
              {{ activeSubmit === `share-cancel-${share.id}` ? '해제 중' : '공유 해제' }}
            </button>
          </article>
        </div>
      </section>
      <TravelSharedExhibitWorkspace
        v-if="sharedExhibitSummaries.length"
        :exhibits="sharedExhibitSummaries"
        :exhibit-page="sharedExhibitPage"
        :exhibit-page-count="sharedExhibitPageCount"
        :exhibit-total="sharedExhibitTotal"
        :selected-exhibit-id="selectedSharedExhibitId"
        :selected-exhibit="selectedSharedExhibit"
        :is-loading="isLoading"
        @select-exhibit="handleSelectSharedExhibit"
        @change-exhibit-page="handleChangeSharedExhibitPage"
      />
      <section v-else class="panel">
        <div class="panel__header">
          <div>
            <h2>공유받은 여행</h2>
            <p>다른 사용자가 나에게 공유한 여행은 이 영역에 표시됩니다.</p>
          </div>
          <span class="panel__badge">0개</span>
        </div>
        <p class="panel__empty">아직 공유받은 여행이 없습니다.</p>
      </section>
    </template>

    <template v-else-if="route === 'travel-log'">
      <section v-if="!integratedMode" class="panel">
        <div class="scope-toggle">
          <button class="button" :class="{ 'button--primary': logTab === 'overview' }" @click="logTab = 'overview'">여행 보기</button>
          <button class="button" :class="{ 'button--primary': logTab === 'memories' }" @click="logTab = 'memories'">여행 기록</button>
          <button class="button" :class="{ 'button--primary': logTab === 'routes' }" @click="logTab = 'routes'">이동 경로</button>
        </div>
      </section>
      <TravelOverviewWorkspace v-if="logTab === 'overview' && !integratedMode" :travel-plan="travelPlan" />
      <TravelMemoryPanel v-else-if="logTab === 'memories'" :travel-plan="travelPlan" :category-options="memoryCategoryOptions" :is-submitting="isSubmitting" :active-submit="activeSubmit" :refresh-key="memoryRefreshKey" :focus-request="memoryFocusRequest" :upload-progress="memoryUploadProgress" @save-memory="handleSaveMemory" @delete-memory="handleDeleteMemory" @delete-media="handleDeleteMedia" @open-import="payload => emit('request-open-import', { ...(payload || {}), planId: selectedPlanId })" @open-record-photos="payload => emit('request-open-record-editor', { planId: selectedPlanId, recordId: payload.recordId, files: payload.files })" />
      <TravelRouteWorkspace v-else :travel-plan="travelPlan" :is-submitting="isSubmitting" :active-submit="activeSubmit" :refresh-key="routeRefreshKey" :focus-request="externalRouteFocusRequest" @save-route="handleSaveRoute" @delete-route="handleDeleteRoute" />
    </template>

    <template v-else-if="route === 'photo-album'">
      <section class="panel">
        <div class="scope-toggle scope-toggle--wrap">
          <button
            v-for="item in photoAlbumTabChoices"
            :key="item.key"
            class="button"
            :class="{ 'button--primary': albumTab === item.key }"
            @click="albumTab = item.key"
          >
            {{ item.label }}
          </button>
        </div>
        <small v-if="integratedPhotoMode" class="field__hint">사진 업로드와 기록 편집은 여행 로그에서 하고, 여기서는 지도와 사진첩 중심으로 다시 모아 봅니다.</small>
      </section>
      <TravelMemoryPanel v-if="showAlbumUploadTab && albumTab === 'upload'" :travel-plan="travelPlan" :category-options="memoryCategoryOptions" :is-submitting="isSubmitting" :active-submit="activeSubmit" :refresh-key="memoryRefreshKey" :focus-request="memoryFocusRequest" :upload-progress="memoryUploadProgress" @save-memory="handleSaveMemory" @delete-memory="handleDeleteMemory" @delete-media="handleDeleteMedia" @open-import="payload => emit('request-open-import', { ...(payload || {}), planId: selectedPlanId })" @open-record-photos="payload => emit('request-open-record-editor', { planId: selectedPlanId, recordId: payload.recordId, files: payload.files })" />
      <TravelMyPhotosWorkspace v-else-if="albumTab === 'my-photos'" :portfolio="travelPortfolio" :plans="travelPlans" :is-loading="isLoading || isTravelPortfolioLoading" :focus-request="externalPhotoFocusRequest" @open-memory-editor="openPortfolioMemoryEditor" />
      <div v-else-if="albumTab === 'gallery'" class="workspace-stack">
        <section class="panel panel--map-fill"><div class="panel__header"><div><h2>사진첩 지도</h2><p>선택한 여행의 사진 기록이 위치별로 묶여 큰 지도에 표시됩니다.</p></div><span class="panel__badge">{{ photoAlbumPhotoCount }}장</span></div><TravelMapPanel :markers="photoAlbumMarkers" :selected-point="null" :enable-pick-location="false" :enable-draw-route="false" :view-key="travelPlan?.id || 'photo-album-map'" hint-title="사진 핀 보기" hint-text="여행 기록에 연결된 사진을 위치별로 묶어 보여줍니다." /></section>
        <section class="panel">
          <div class="panel__header">
            <div>
              <h2>사진첩 카드</h2>
              <p>여행 로그에서 올린 사진을 여행, 시간, 국가, 지역 기준으로 다시 묶어 보고 필요할 때만 여행 로그 편집으로 이동합니다.</p>
            </div>
          </div>
          <div class="scope-toggle scope-toggle--wrap">
            <button class="button" :class="{ 'button--primary': photoAlbumGroupMode === 'all' }" @click="photoAlbumGroupMode = 'all'">전체 보기</button>
            <button class="button" :class="{ 'button--primary': photoAlbumGroupMode === 'travel' }" @click="photoAlbumGroupMode = 'travel'">여행별</button>
            <button class="button" :class="{ 'button--primary': photoAlbumGroupMode === 'time' }" @click="photoAlbumGroupMode = 'time'">시간순</button>
            <button class="button" :class="{ 'button--primary': photoAlbumGroupMode === 'country' }" @click="photoAlbumGroupMode = 'country'">국가별</button>
            <button class="button" :class="{ 'button--primary': photoAlbumGroupMode === 'region' }" @click="photoAlbumGroupMode = 'region'">지역별</button>
          </div>
          <div v-if="photoAlbumCards.length" class="travel-photo-groups">
            <section v-for="group in photoAlbumGroups" :key="group.key" class="travel-photo-group">
              <div class="travel-photo-group__header">
                <strong>{{ group.label }}</strong>
                <small>{{ group.items.length }}개 기록 / 사진 {{ group.items.reduce((total, item) => total + item.photoCount, 0) }}장</small>
              </div>
              <div class="travel-media-grid travel-media-grid--gallery">
                <article v-for="(item, index) in group.items" :key="item.id" class="travel-media-card">
                  <img v-if="item.heroPhotoUrl" :src="buildThumbnailUrl(item.heroPhotoUrl)" :alt="item.caption || item.title" :loading="index < 2 ? 'eager' : 'lazy'" :fetchpriority="index < 2 ? 'high' : 'auto'" decoding="async" class="travel-media-thumb" />
                  <div v-else class="travel-media-thumb travel-media-thumb--receipt">사진 없음</div>
                  <div class="travel-media-copy">
                    <div class="travel-media-tags">
                      <span class="chip chip--neutral">{{ item.planName || '여행' }}</span>
                      <span class="chip chip--neutral">사진 {{ item.photoCount }}장</span>
                    </div>
                    <strong>{{ item.title }}</strong>
                    <small>{{ formatDateTime(item.memoryDate, item.memoryTime) }}</small>
                    <small>{{ item.locationLabel }}</small>
                    <small>{{ item.memo || '메모 없음' }}</small>
                  </div>
                  <div class="travel-media-actions">
                    <button class="button button--primary" @click="openMemoryEditor(item.memoryId)">기록 편집</button>
                    <a v-if="item.heroPhotoUrl" class="button button--ghost" :href="item.heroPhotoUrl" target="_blank" rel="noreferrer">대표 사진 열기</a>
                    <button class="button button--danger" :disabled="!item.heroPhoto" @click="handleDeleteMedia(item.heroPhoto)">대표 사진 삭제</button>
                  </div>
                </article>
              </div>
            </section>
          </div>
          <p v-else class="panel__empty">사진첩에 표시할 사진이 아직 없습니다.</p>
        </section>
      </div>
      <TravelSharedExhibitWorkspace v-else-if="LEGACY_TRAVEL_SHARING_ENABLED && albumTab === 'shared'" :exhibits="sharedExhibitSummaries" :exhibit-page="sharedExhibitPage" :exhibit-page-count="sharedExhibitPageCount" :exhibit-total="sharedExhibitTotal" :selected-exhibit-id="selectedSharedExhibitId" :selected-exhibit="selectedSharedExhibit" :is-loading="isLoading" @select-exhibit="handleSelectSharedExhibit" @change-exhibit-page="handleChangeSharedExhibitPage" />
      <TravelCommunityWorkspace v-else-if="LEGACY_TRAVEL_SHARING_ENABLED && albumTab === 'community'" :travel-plan="travelPlan" :community-feed="communityFeed" :community-page="communityFeedPage" :community-page-count="communityFeedPageCount" :community-total="communityFeedTotal" @change-community-page="handleChangeCommunityFeedPage" />
    </template>
    </template>
    </template>
  </div>
</template>

<style scoped>
.travel-setup-workflow__advanced { margin-top: 1rem; border:1px solid var(--line); padding:.75rem; }
.travel-setup-workflow__advanced summary { cursor:pointer; font-weight:700; }
.travel-setup-workflow__advanced .travel-form-grid { margin-top:.75rem; }
.travel-setup-workflow .travel-setup-workflow__stage > .workspace-stack { grid-template-columns: minmax(0, 1fr) !important; min-width: 0; }
</style>
