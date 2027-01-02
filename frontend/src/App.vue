<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { isPreferenceNavigationAllowed } from './lib/calendarPersonalization'
import PinPadInput from './components/PinPadInput.vue'
import AmountPrivacyControl from './components/AmountPrivacyControl.vue'
import ScreenModeSettings from './components/ScreenModeSettings.vue'
import { MOBILE_LAYOUT_QUERY, resolveLayoutMode } from './lib/responsiveLayout'
import { createModalMutationFilter } from './lib/modalMutationFilter'
import { createMobileModalHistory } from './lib/mobileModalHistory'
import { kakaoCallbackMessage } from './lib/kakaoSignup'
import { bootstrapAuthentication } from './lib/sessionBootstrap'
import { separateRequestsByUser } from './lib/requestCoordinator'
import './styles/socialAuth.css'
import {
  acceptInvite,
  completeKakaoRegistration,
  fetchCurrentUser,
  fetchInvite,
  fetchRegistrationOptions,
  login,
  logout as logoutRequest,
  register,
  resendEmailVerification,
} from './lib/sessionApi'
const AdminWorkspace = defineAsyncComponent(() => import('./components/AdminWorkspace.vue'))
const HouseholdWorkspace = defineAsyncComponent(() => import('./components/HouseholdWorkspace.vue'))
const MainDashboardWorkspace = defineAsyncComponent(() => import('./components/MainDashboardWorkspace.vue'))
const IntegratedCalendarWorkspace = defineAsyncComponent(() => import('./components/IntegratedCalendarWorkspace.vue'))
const CalenDriveWorkspace = defineAsyncComponent(() => import('./components/CalenDriveWorkspace.vue'))
const ProfileWorkspace = defineAsyncComponent(() => import('./components/ProfileWorkspace.vue'))
const TravelWorkspace = defineAsyncComponent(() => import('./components/RecordMapHubWorkspace.vue'))
const RecordMapWorkspace = defineAsyncComponent(() => import('./components/RecordMapWorkspace.vue'))
const TravelPublicMapShareWorkspace = defineAsyncComponent(() => import('./components/TravelPublicMapShareWorkspace.vue'))
const LoginTravelMapPreview = defineAsyncComponent(() => import('./components/LoginTravelMapPreview.vue'))
const PetCompanion = defineAsyncComponent(() => import('./components/PetCompanion.vue'))
const PublicRegistrationWorkspace = defineAsyncComponent(() => import('./components/PublicRegistrationWorkspace.vue'))
const EmailVerificationWorkspace = defineAsyncComponent(() => import('./components/EmailVerificationWorkspace.vue'))
const KakaoRegistrationWorkspace = defineAsyncComponent(() => import('./components/KakaoRegistrationWorkspace.vue'))
const KakaoWithdrawalRecoveryWorkspace = defineAsyncComponent(() => import('./components/KakaoWithdrawalRecoveryWorkspace.vue'))

const legacyFeatureItems = [
  {
    key: 'household',
    number: '1',
    title: '가계부',
    description: '가계부, 통계, 검색, 일정 기반 입력을 한 화면에서 관리합니다.',
  },
  {
    key: 'travel-money',
    number: '2',
    title: '여행 가계부',
    description: '여행 예산과 실제 지출을 연결해서 기록합니다.',
  },
  {
    key: 'travel-log',
    number: '3',
    title: '여행 기록',
    description: '여행 경로, 방문지, GPX, 사진 기록을 정리합니다.',
  },
  {
    key: 'photo-album',
    number: '4',
    title: '사진 앨범',
    description: '기록과 연결된 사진을 모아봅니다.',
  },
  {
    key: 'family-album',
    number: '5',
    title: '가족 앨범',
    description: '가족 사진과 영상을 앨범으로 관리합니다.',
  },
  {
    key: 'my-map',
    number: '6',
    title: '기록 지도',
    description: '여행과 사진 위치를 지도에서 확인합니다.',
  },
  {
    key: 'drive',
    number: '4',
    title: 'CalenDrive',
    description: 'Cloud drive, sharing, trash, and admin tools in one workspace.',
  },
]

const featureItems = [
  {
    key: 'household',
    number: '1',
    title: '가계부',
    description: '가계부, 통계, 검색, 일정 기반 입력을 한 화면에서 관리합니다.',
  },
  {
    key: 'travel',
    number: '2',
    title: '기록·지도',
    description: '일상 기록과 장소 모음을 지도에 남기고, 기존 여행·경로·예산도 관리합니다.',
  },
  {
    key: 'drive',
    number: '4',
    title: 'CalenDrive',
    description: 'Cloud drive, sharing, trash, and admin tools in one workspace.',
  },
]

const adminFeatureItem = {
  key: 'admin',
  number: '7',
  title: '관리자',
  description: '로그인 기록, 접속 IP, 사용자 상태, 초대 현황을 관리합니다.',
}

const THEME_STORAGE_KEY = 'calen-theme-mode'
const LAYOUT_MODE_STORAGE_KEY = 'calen-layout-mode'
const ROUTE_LEAVE_GUARD_EVENT = 'calen-route-leave-guard'
const DEFAULT_ROUTE_LEAVE_GUARD_MESSAGE = '페이지를 벗어나면 작성 중인 내용이 사라질 수 있습니다.'
const MOBILE_MODAL_SCROLL_LOCK_QUERY = '(max-width: 760px), (hover: none) and (pointer: coarse)'
const MODAL_SCROLL_LOCK_SELECTOR = [
  '[role="dialog"][aria-modal="true"]',
  '[role="alertdialog"][aria-modal="true"]',
  '.travel-modal',
  '.ledger-ai-modal',
  '.drive-version-overlay',
  '.receipt-ocr-modal',
  '.transaction-sheet-modal',
  '.transaction-sheet-settings-modal',
  '.ai-result-modal',
  '.profile-security-modal',
  '.profile-privacy-modal',
  '.profile-workspace-modal',
  '.admin-ops-modal',
  '.admin-support-modal',
  '.admin-access-control-modal',
  '.main-photo-frame-modal',
  '.public-map-share-photo-modal',
  '.drive-preview-modal',
].join(', ')
const isModalStackMutation = createModalMutationFilter(`${MODAL_SCROLL_LOCK_SELECTOR}, .travel-map--fullscreen`)

const routeMeta = {
  launcher: {
    title: '기능 선택',
    description: '오늘 사용할 기능 영역을 선택하세요.',
  },
  household: {
    title: '가계부',
    description: '가계부, 통계, 검색, 입력 기능을 관리합니다.',
  },
  travel: {
    title: '기록·지도',
    description: '일상 기록, 장소 모음, 여행 경로와 사진을 관리합니다.',
  },
  'integrated-calendar': {
    title: '통합 달력',
    description: '가계부와 기록, 여행과 개인 일정을 날짜별로 확인합니다.',
  },
  'record-map-share': {
    title: '공유된 기록 지도',
    description: '공개가 허용된 모음의 장소와 기록을 읽기 전용으로 봅니다.',
  },
  drive: {
    title: 'CalenDrive',
    description: '파일 업로드, 공유, 휴지통, 관리자 도구를 관리합니다.',
  },
  'travel-money': {
    title: '여행 가계부',
    description: '여행 예산과 실제 지출을 비교합니다.',
  },
  'travel-log': {
    title: '여행 기록',
    description: '여행 메모, 경로, 방문 기록을 확인합니다.',
  },
  'photo-album': {
    title: '사진 앨범',
    description: '기록과 연결된 사진을 모아봅니다.',
  },
  'family-album': {
    title: '가족 앨범',
    description: '가족 사진과 영상을 앨범으로 관리합니다.',
  },
  'my-map': {
    title: '기록 지도',
    description: '여행 경로와 사진 위치를 지도에서 확인합니다.',
  },
  admin: {
    title: '관리자',
    description: '사용자, 초대, 백업, 운영 상태를 관리합니다.',
  },
  profile: {
    title: '프로필',
    description: '계정 정보, 보안 설정, 개인정보 작업을 관리합니다.',
  },
  invite: {
    title: '초대 링크 가입',
    description: '초대 링크로 계정을 만들 수 있습니다.',
  },
  signup: {
    title: '회원가입',
    description: '공개 가입 정책이 켜진 경우 새 계정을 만들 수 있습니다.',
  },
  'verify-email': {
    title: '이메일 인증',
    description: '이메일 인증을 완료해 계정을 활성화합니다.',
  },
  'verify-profile-email': {
    title: '계정 이메일 인증',
    description: '계정에 등록할 이메일을 확인합니다.',
  },
  'withdraw-kakao': {
    title: '카카오 계정 탈퇴 확인',
    description: '인증 이메일과 2차 비밀번호로 탈퇴 요청을 확인합니다.',
  },
  'kakao-complete': {
    title: '카카오 회원가입',
    description: '카카오 계정과 TravelLedger 계정을 연결합니다.',
  },
}

const correctedFeatureItems = featureItems
const correctedAdminFeatureItem = adminFeatureItem
const correctedRouteMeta = routeMeta
const normalizedFeatureItems = featureItems
const normalizedAdminFeatureItem = adminFeatureItem
const normalizedRouteMeta = routeMeta
const initialRouteState = resolveRouteState(window.location.hash)

const authChecked = ref(false)
const isConnectionLost = ref(false)
let sessionRetryTimer = null
let isStartingSession = false
const currentUser = ref(null)
// Before any screen of the next user can ask for its data.
watch(() => currentUser.value?.id, separateRequestsByUser, { flush: 'sync' })
const isSubmitting = ref(false)
const activeSubmit = ref('')
const successMessage = ref('')
const errorMessage = ref(kakaoCallbackMessage(initialRouteState.kakaoError))
const initialProfileModalOpen = initialRouteState.route === 'profile'
const activeRoute = ref(initialProfileModalOpen ? 'launcher' : initialRouteState.route)
const profileModalOpen = ref(initialProfileModalOpen)
const petCompanionRef = ref(null)
let mobileModalObserver = null
let mobileModalHistory = null
let mobileModalScrollLockActive = false
let mobileModalScrollY = 0
let mobileModalScrollSyncQueued = false
let mobileModalScrollRestore = null
const inviteToken = ref(initialRouteState.token)
const householdInitialTab = ref('')
const calendarLedgerFocusRequest = ref(null)
const receiptCaptureRequest = ref(0)
const travelRecordFocusRequest = ref(null)
const calendarPlaceFocusRequest = ref(null)
const inviteInfo = ref(null)
const isInviteLoading = ref(false)
const registrationOptions = ref({ publicRegistrationEnabled: false, socialLoginProviders: [], withdrawalRecoveryAvailable: false })
const isRegistrationOptionsLoading = ref(false)
const registrationVerificationRequested = ref(false)
const themeMode = ref('default')
const layoutMode = ref('desktop')
const layoutPreference = ref('auto')
const routeLeaveGuard = reactive({
  active: false,
  message: DEFAULT_ROUTE_LEAVE_GUARD_MESSAGE,
})

const loginForm = reactive({
  loginId: '',
  password: '',
  secondaryPin: '',
  rememberDevice: true,
})

const inviteForm = reactive({
  loginId: '',
  displayName: '',
  password: '',
  secondaryPin: '',
  rememberDevice: true,
})

const travelRouteKeys = new Set(['travel', 'travel-money', 'travel-log', 'photo-album', 'my-map', 'public-trips'])
const travelHeaderRouteKeys = new Set(['travel', 'travel-money', 'travel-log', 'my-map', 'public-trips'])
const pageMeta = computed(() => {
  const routeKey = travelRouteKeys.has(activeRoute.value) ? 'travel' : activeRoute.value
  return normalizedRouteMeta[routeKey] || normalizedRouteMeta.launcher
})
const isLoginScreen = computed(() => authChecked.value && !currentUser.value && ![
  'record-map-share', 'travel-share', 'invite', 'verify-email', 'verify-profile-email', 'withdraw-kakao', 'kakao-complete', 'signup',
].includes(activeRoute.value))
const isTossTheme = computed(() => themeMode.value === 'toss')
const launcherItems = computed(() => {
  const featureItems = currentUser.value?.admin
    ? normalizedFeatureItems
    : normalizedFeatureItems.filter((item) => item.key !== 'drive')
  return currentUser.value?.admin
    ? [...featureItems, normalizedAdminFeatureItem]
    : featureItems
})
const headerNavItems = computed(() => {
  const items = [
    { key: 'launcher', label: '메뉴' },
    { key: 'household', label: '가계부' },
    { key: 'travel', label: '기록·지도' },
    { key: 'integrated-calendar', label: '통합 달력' },
  ]
  if (currentUser.value?.admin) {
    items.push({ key: 'drive', label: '드라이브' })
  }
  items.push({ key: 'photo-album', label: 'ALBUM' })
  if (currentUser.value?.admin) {
    items.push({ key: 'admin', label: '관리자' })
  }
  return items
})
const layoutModeOptions = [
  { value: 'auto', label: '자동' },
  { value: 'mobile', label: '모바일' },
  { value: 'desktop', label: '데스크톱' },
]

let inviteRequestSequence = 0

function resolveRouteState(hash) {
  const route = String(hash || '').replace(/^#/, '').trim()
  if (route.startsWith('profile?')) return { route: 'profile', token: '' }
  if (route.startsWith('signup?')) {
    return { route: 'signup', token: '', kakaoError: new URLSearchParams(route.slice('signup?'.length)).get('kakao') }
  }
  if (route.toLowerCase().startsWith('record-map-share/')) {
    return {
      route: 'record-map-share',
      token: decodeURIComponent(route.slice('record-map-share/'.length)).trim(),
    }
  }
  if (route.toLowerCase().startsWith('invite/')) {
    return {
      route: 'invite',
      token: decodeURIComponent(route.slice('invite/'.length)).trim(),
    }
  }

  if (route.toLowerCase().startsWith('travel-share/')) {
    return {
      route: 'travel-share',
      token: decodeURIComponent(route.slice('travel-share/'.length)).trim(),
    }
  }

  if (route.toLowerCase().startsWith('verify-profile-email/')) {
    return { route: 'verify-profile-email', token: decodeURIComponent(route.slice('verify-profile-email/'.length)).trim() }
  }

  if (route.toLowerCase().startsWith('verify-email/')) {
    return {
      route: 'verify-email',
      token: decodeURIComponent(route.slice('verify-email/'.length)).trim(),
    }
  }

  if (route.toLowerCase().startsWith('withdraw-kakao/')) {
    return { route: 'withdraw-kakao', token: decodeURIComponent(route.slice('withdraw-kakao/'.length)).trim() }
  }

  if (route.toLowerCase() === 'oauth/kakao/complete') {
    return {
      route: 'kakao-complete',
      token: '',
    }
  }

  if (route === 'family-album') {
    return {
      route: 'travel',
      token: '',
    }
  }

  if (route === 'public-trips') {
    return {
      route: 'public-trips',
      token: '',
    }
  }

  return {
    route: normalizedRouteMeta[route] ? route : 'launcher',
    token: '',
  }
}

function formatDateTime(value) {
  if (!value) {
    return '-'
  }

  const normalized = new Date(value)
  if (Number.isNaN(normalized.getTime())) {
    return String(value)
  }

  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(normalized)
}

function setFeedback(message = '', error = '') {
  successMessage.value = message
  errorMessage.value = error
}

function isDriveRouteAllowed(user = currentUser.value) {
  return Boolean(user?.admin)
}

function redirectFromRestrictedDriveRoute() {
  if (activeRoute.value !== 'launcher') {
    activeRoute.value = 'launcher'
  }
  inviteToken.value = ''
  if (typeof window !== 'undefined' && window.location.hash !== '#launcher') {
    window.location.hash = 'launcher'
  }
  setFeedback('', '드라이브는 관리자만 사용할 수 있습니다.')
}

function applyHashRoute(hash) {
  const routeState = resolveRouteState(hash)
  if (routeState.kakaoError) setFeedback('', kakaoCallbackMessage(routeState.kakaoError))
  if (routeState.route === 'drive' && currentUser.value && !isDriveRouteAllowed()) {
    redirectFromRestrictedDriveRoute()
    return
  }
  if (routeState.route === 'profile') {
    profileModalOpen.value = true
    return
  }
  profileModalOpen.value = false
  activeRoute.value = routeState.route
  inviteToken.value = routeState.token
}

function applyTossThemePalette() {
  if (typeof document === 'undefined') {
    return
  }

  const palette = {
    '--toss-bg': '#151a1c',
    '--toss-surface': '#1d2427',
    '--toss-surface-panel-start': 'rgba(35, 44, 47, 0.980)',
    '--toss-surface-panel-end': 'rgba(27, 34, 37, 0.980)',
    '--toss-surface-elevated-start': '#2a3437',
    '--toss-surface-elevated-end': '#20292c',
    '--toss-surface-soft': '#263033',
    '--toss-surface-soft-strong': '#303b3e',
    '--toss-line': '#4a595d',
    '--toss-text-soft': '#d1d9da',
    '--toss-text-muted': '#909da0',
    '--toss-bg-glow': 'rgba(52, 78, 65, 0.035)',
    '--toss-bg-gradient-mid': '#111719',
    '--toss-bg-gradient-end': '#0d1113',
    '--toss-theme-toggle-bg': 'rgba(31, 39, 42, 0.960)',
    '--toss-theme-toggle-border': 'rgba(114, 167, 127, 0.320)',
    '--toss-theme-toggle-text': '#e4ecec',
    '--toss-calendar-size-toggle-bg': 'rgba(31, 39, 42, 0.960)',
    '--toss-resize-panel-bg': 'rgba(29, 38, 41, 0.960)',
  }

  const rootStyle = document.documentElement.style
  Object.entries(palette).forEach(([key, value]) => {
    rootStyle.setProperty(key, value)
  })
}

function applyTheme(mode) {
  const normalized = mode === 'toss' || mode === 'metal-dark' ? 'toss' : 'default'
  themeMode.value = normalized

  if (typeof document !== 'undefined') {
    if (normalized === 'toss') {
      document.documentElement.setAttribute('data-theme', 'toss')
      applyTossThemePalette()
    } else {
      document.documentElement.removeAttribute('data-theme')
    }
  }

  if (typeof window !== 'undefined') {
    window.localStorage.setItem(THEME_STORAGE_KEY, normalized)
  }
}

function normalizeLayoutMode(mode) {
  return mode === 'mobile' ? 'mobile' : 'desktop'
}

function resolveInitialLayoutMode() {
  if (typeof window === 'undefined') {
    return 'desktop'
  }

  const storedMode = window.localStorage.getItem(LAYOUT_MODE_STORAGE_KEY)
  return resolveLayoutMode(storedMode, Boolean(window.matchMedia?.(MOBILE_LAYOUT_QUERY).matches))
}

function applyLayoutMode(mode, persist = true) {
  if (mode === 'auto') {
    window.localStorage.removeItem(LAYOUT_MODE_STORAGE_KEY)
    applyLayoutMode(resolveInitialLayoutMode(), false)
    return
  }
  const normalized = normalizeLayoutMode(mode)
  layoutMode.value = normalized

  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-layout-mode', normalized)

    const viewportMeta = document.querySelector('meta[name="viewport"]')
    if (viewportMeta) {
      // Keep the layout tied to the actual device viewport in both modes.
      // A fixed 1280px desktop viewport caused the same dashboard to render
      // at different physical scales on displays with different pixel ratios.
      viewportMeta.setAttribute('content', 'width=device-width, initial-scale=1.0')
    }
  }

  if (persist && typeof window !== 'undefined') {
    window.localStorage.setItem(LAYOUT_MODE_STORAGE_KEY, normalized)
  }
  const preference = typeof window !== 'undefined' ? window.localStorage.getItem(LAYOUT_MODE_STORAGE_KEY) : null
  layoutPreference.value = preference === 'mobile' || preference === 'desktop' ? preference : 'auto'
}
function syncAutomaticLayoutMode() {
  const preference = window.localStorage.getItem(LAYOUT_MODE_STORAGE_KEY)
  if (preference !== 'mobile' && preference !== 'desktop') {
    applyLayoutMode(resolveInitialLayoutMode(), false)
  }
}
let layoutMediaQuery = null
function toggleTheme() {
  applyTheme(isTossTheme.value ? 'default' : 'toss')
}



function buildCurrentHashRoute() {
  if (activeRoute.value === 'withdraw-kakao' && inviteToken.value) {
    return `withdraw-kakao/${encodeURIComponent(inviteToken.value)}`
  }
  if (activeRoute.value === 'invite' && inviteToken.value) {
    return `invite/${encodeURIComponent(inviteToken.value)}`
  }
  if (activeRoute.value === 'travel-share' && inviteToken.value) {
    return `travel-share/${encodeURIComponent(inviteToken.value)}`
  }
  if (activeRoute.value === 'record-map-share' && inviteToken.value) {
    return `record-map-share/${encodeURIComponent(inviteToken.value)}`
  }
  return activeRoute.value || 'launcher'
}

function confirmRouteLeaveIfNeeded() {
  if (!isPreferenceNavigationAllowed()) return false
  if (!routeLeaveGuard.active || typeof window === 'undefined') {
    return true
  }

  return window.confirm(routeLeaveGuard.message || DEFAULT_ROUTE_LEAVE_GUARD_MESSAGE)
}

function handleRouteLeaveGuardChange(event) {
  routeLeaveGuard.active = Boolean(event?.detail?.active)
  routeLeaveGuard.message = String(event?.detail?.message || DEFAULT_ROUTE_LEAVE_GUARD_MESSAGE)
}

function handleBeforeUnload(event) {
  if (!routeLeaveGuard.active) {
    return
  }

  event.preventDefault()
  event.returnValue = ''
}

function openPetManager() {
  petCompanionRef.value?.openManager()
}

function handlePetAiAnalysisComplete(payload) {
  petCompanionRef.value?.announceAnalysisComplete(payload)
}
function openProfileModal() {
  profileModalOpen.value = true
}

function closeProfileModal() {
  profileModalOpen.value = false
  if (resolveRouteState(window.location.hash).route === 'profile') {
    window.location.hash = activeRoute.value
  }
}

function navigate(route, options = {}) {
  const nextRoute = normalizedRouteMeta[route] ? route : 'launcher'
  const previousRoute = activeRoute.value
  if (nextRoute === 'drive' && !isDriveRouteAllowed()) {
    redirectFromRestrictedDriveRoute()
    return
  }
  if (nextRoute === 'profile') {
    openProfileModal()
    return
  }
  if (nextRoute !== previousRoute && !confirmRouteLeaveIfNeeded()) {
    return
  }
  profileModalOpen.value = false
  if (nextRoute !== 'household' || !options.calendarFocus) calendarLedgerFocusRequest.value = null
  householdInitialTab.value = nextRoute === 'household' ? (options.householdTab || '') : ''
  receiptCaptureRequest.value = nextRoute === 'household' && options.receiptCapture ? Date.now() : 0
  activeRoute.value = nextRoute
  inviteToken.value = ''
  window.location.hash = nextRoute

  if (nextRoute !== previousRoute) {
    const petDestination = {
      launcher: 'menu',
      household: 'household',
      travel: 'travel',
      'travel-money': 'travel',
      'travel-log': 'travel',
      'photo-album': 'travel',
      'my-map': 'travel',
      'public-trips': 'travel',
      drive: 'drive',
      admin: 'admin',
    }[nextRoute]
    if (petDestination) {
      petCompanionRef.value?.announceNavigation(petDestination)
    }
  }
}
function navigateHouseholdTravelLedger() {
  navigate('household', { householdTab: 'travel-ledger' })
}

function navigateTravelRecordLocation(payload = {}) {
  const planId = String(payload?.travelPlanId || payload?.planId || '').trim()
  const recordId = String(payload?.travelRecordId || payload?.recordId || '').trim()
  if (planId && recordId) {
    travelRecordFocusRequest.value = {
      planId,
      recordId,
      token: Date.now(),
    }
  }
  navigate('travel-money')
}

function navigateCalendarTravelSource(payload = {}) {
  if (!payload.planId) return
  travelRecordFocusRequest.value = { ...payload, token: Date.now() }
  navigate('travel-money')
}

function navigateCalendarPlaceSource(payload = {}) {
  if (!payload.placeId) return
  calendarPlaceFocusRequest.value = { ...payload, token: Date.now() }
  navigate('travel')
}

function navigateCalendarLedgerSource(payload = {}) {
  if (!payload.date || !payload.entryId) return
  calendarLedgerFocusRequest.value = { ...payload, token: Date.now() }
  navigate('household', { householdTab: 'calendar', calendarFocus: true })
}

function clearTravelRecordFocusRequest(payload = {}) {
  const token = String(payload?.token || '')
  if (!token || token === String(travelRecordFocusRequest.value?.token || '')) {
    travelRecordFocusRequest.value = null
  }
}

function isHeaderNavActive(route) {
  if (route === 'travel') {
    return travelHeaderRouteKeys.has(activeRoute.value)
  }
  return activeRoute.value === route
}

function handleHashChange() {
  const nextState = resolveRouteState(window.location.hash)
  if (
    (nextState.route !== activeRoute.value || nextState.token !== inviteToken.value)
    && !confirmRouteLeaveIfNeeded()
  ) {
    window.location.hash = buildCurrentHashRoute()
    return
  }

  applyHashRoute(window.location.hash)
}

const SESSION_RETRY_MS = 5000
// A restarting server is answered for by the gateway in front of it.
const isConnectionProblem = error => Boolean(error.isNetworkError) || [502, 503, 504].includes(error.status)

async function restoreSession() {
  try {
    currentUser.value = await fetchCurrentUser()
  } catch (error) {
    // Losing the connection says nothing about the sign-in, so do not show the login screen for it.
    if (isConnectionProblem(error)) {
      isConnectionLost.value = true
      authChecked.value = false
      window.clearTimeout(sessionRetryTimer)
      sessionRetryTimer = window.setTimeout(retrySession, SESSION_RETRY_MS)
      return
    }
    currentUser.value = null
    if (error.status !== 401) {
      setFeedback('', error.message)
    }
  }
  isConnectionLost.value = false
  authChecked.value = true
}

async function startSession() {
  if (isStartingSession) return
  isStartingSession = true
  window.clearTimeout(sessionRetryTimer)
  try {
    await bootstrapAuthentication(restoreSession, async () => { if (!isConnectionLost.value) await loadRegistrationOptions() })
  } finally {
    isStartingSession = false
  }
}

function retrySession() {
  if (isConnectionLost.value && document.visibilityState !== 'hidden') void startSession()
}

async function loadRegistrationOptions() {
  isRegistrationOptionsLoading.value = true
  try {
    const response = await fetchRegistrationOptions()
    registrationOptions.value = {
      publicRegistrationEnabled: Boolean(response?.publicRegistrationEnabled),
      socialLoginProviders: Array.isArray(response?.socialLoginProviders) ? response.socialLoginProviders : [],
      withdrawalRecoveryAvailable: Boolean(response?.withdrawalRecoveryAvailable),
    }
  } catch {
    registrationOptions.value = { publicRegistrationEnabled: false, socialLoginProviders: [], withdrawalRecoveryAvailable: false }
  } finally {
    isRegistrationOptionsLoading.value = false
  }
}

async function loadInviteDetails(token) {
  const requestId = ++inviteRequestSequence

  if (!token) {
    inviteInfo.value = null
    isInviteLoading.value = false
    setFeedback('', '초대 링크가 올바르지 않습니다.')
    return
  }

  isInviteLoading.value = true
  inviteInfo.value = null
  setFeedback()

  try {
    const response = await fetchInvite(token)
    if (requestId !== inviteRequestSequence) {
      return
    }
    inviteInfo.value = response
  } catch (error) {
    if (requestId !== inviteRequestSequence) {
      return
    }
    inviteInfo.value = null
    setFeedback('', error.message)
  } finally {
    if (requestId === inviteRequestSequence) {
      isInviteLoading.value = false
    }
  }
}

async function handleLogin() {
  isSubmitting.value = true
  activeSubmit.value = 'login'
  setFeedback()

  try {
    currentUser.value = await login({
      loginId: loginForm.loginId.trim(),
      password: loginForm.password,
      secondaryPin: loginForm.secondaryPin,
      rememberDevice: loginForm.rememberDevice,
    })
    loginForm.password = ''
    loginForm.secondaryPin = ''
    navigate('launcher')
    setFeedback('로그인되었습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handlePublicRegistration(payload) {
  if (!registrationOptions.value.publicRegistrationEnabled) {
    setFeedback('', '현재는 초대 링크로만 가입할 수 있습니다.')
    return
  }

  isSubmitting.value = true
  activeSubmit.value = 'register'
  setFeedback()

  try {
    await register(payload)
    registrationVerificationRequested.value = true
    setFeedback('인증 메일을 보냈습니다. 이메일의 링크를 열어 가입을 완료해 주세요.')
  } catch (error) {
    setFeedback('', error.message)
    await loadRegistrationOptions()
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleResendEmailVerification(email) {
  if (!email) {
    setFeedback('', '이메일을 입력해 주세요.')
    return
  }
  isSubmitting.value = true
  activeSubmit.value = 'resend-email'
  setFeedback()
  try {
    await resendEmailVerification({ email })
    setFeedback('인증 메일 재전송 요청을 처리했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

function handleSocialLogin(provider) {
  if (provider !== 'KAKAO') {
    return
  }
  window.location.assign('/api/auth/oauth/kakao/start')
}

async function handleKakaoRegistration(payload) {
  isSubmitting.value = true
  activeSubmit.value = 'kakao'
  setFeedback()
  try {
    currentUser.value = await completeKakaoRegistration(payload)
    navigate('launcher')
    setFeedback('카카오 계정으로 가입하고 로그인했습니다.')
  } catch (error) {
    setFeedback('', error.status === 403 ? kakaoCallbackMessage('registration-closed') : error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleAcceptInvite() {
  if (!inviteInfo.value || !inviteToken.value) {
    setFeedback('', '유효한 초대 링크를 다시 열어주세요.')
    return
  }

  isSubmitting.value = true
  activeSubmit.value = 'invite'
  setFeedback()

  const normalizedLoginId = inviteForm.loginId.trim()
  const normalizedDisplayName = inviteForm.displayName.trim()

  try {
    await acceptInvite({
      token: inviteToken.value,
      loginId: normalizedLoginId,
      displayName: normalizedDisplayName,
      password: inviteForm.password,
      secondaryPin: inviteForm.secondaryPin,
    })

    currentUser.value = await login({
      loginId: normalizedLoginId,
      password: inviteForm.password,
      secondaryPin: inviteForm.secondaryPin,
      rememberDevice: inviteForm.rememberDevice,
    })

    inviteForm.loginId = ''
    inviteForm.displayName = ''
    inviteForm.password = ''
    inviteForm.secondaryPin = ''
    navigate('launcher')
    setFeedback('초대 링크로 계정을 만들고 바로 로그인했습니다.')
  } catch (error) {
    setFeedback('', error.message)
  } finally {
    isSubmitting.value = false
    activeSubmit.value = ''
  }
}

async function handleLogout() {
  try {
    await logoutRequest()
  } catch {
    // Keep the UI consistent even when the logout request fails.
  }

  currentUser.value = null
  loginForm.password = ''
  loginForm.secondaryPin = ''
  inviteForm.password = ''
  inviteForm.secondaryPin = ''
  navigate('launcher')
  setFeedback('로그아웃되었습니다.')
}

function handleWithdrawalRequested() {
  currentUser.value = null
  loginForm.password = ''
  loginForm.secondaryPin = ''
  inviteForm.password = ''
  inviteForm.secondaryPin = ''
  profileModalOpen.value = false
  navigate('launcher')
  setFeedback('탈퇴 요청을 접수했습니다. 자료 정리 완료는 별도로 확인해야 합니다.')
}

watch([authChecked, activeRoute, inviteToken], ([checked, route, token]) => {
  if (!checked) return
  if (route === 'invite') {
    loadInviteDetails(token)
    return
  }

  inviteRequestSequence += 1
  inviteInfo.value = null
  isInviteLoading.value = false
}, { immediate: true })

watch([currentUser, activeRoute], ([user, route]) => {
  if (route === 'admin' && !(user && user.admin)) {
    navigate('launcher')
    return
  }
  if (route === 'drive' && user && !user.admin) {
    redirectFromRestrictedDriveRoute()
  }
}, { immediate: true })

function isMobileModalScrollLockRequired() {
  // Large result tables and animated map/pet nodes mutate frequently. Desktop
  // must not scan the whole document for a mobile-only scroll lock each frame.
  if (typeof window === 'undefined' || !window.matchMedia(MOBILE_MODAL_SCROLL_LOCK_QUERY).matches) {
    return false
  }
  const modal = typeof document === 'undefined'
    ? null
    : document.querySelector(MODAL_SCROLL_LOCK_SELECTOR)
  const fullscreenMap = typeof document === 'undefined'
    ? null
    : document.querySelector('.travel-map--fullscreen')

  return Boolean(modal)
    // A photo detail dialog inside a fullscreen map does not need to lock the
    // page behind it. On mobile, fixing the body here changes the visual
    // viewport repeatedly and makes the rendered photo flash.
    && !(fullscreenMap && modal && fullscreenMap.contains(modal))
}

function lockMobileModalBackgroundScroll() {
  if (mobileModalScrollLockActive || typeof document === 'undefined') {
    return
  }

  const root = document.documentElement
  const body = document.body
  mobileModalScrollY = window.scrollY || root.scrollTop || 0
  mobileModalScrollRestore = {
    rootOverflow: root.style.overflow,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyOverflow: body.style.overflow,
  }
  root.style.overflow = 'hidden'
  body.style.position = 'fixed'
  body.style.top = `-${mobileModalScrollY}px`
  body.style.left = '0'
  body.style.right = '0'
  body.style.width = '100%'
  body.style.overflow = 'hidden'
  mobileModalScrollLockActive = true
}

function unlockMobileModalBackgroundScroll() {
  if (!mobileModalScrollLockActive || typeof document === 'undefined') {
    return
  }

  const root = document.documentElement
  const body = document.body
  const restore = mobileModalScrollRestore || {}
  root.style.overflow = restore.rootOverflow || ''
  body.style.position = restore.bodyPosition || ''
  body.style.top = restore.bodyTop || ''
  body.style.left = restore.bodyLeft || ''
  body.style.right = restore.bodyRight || ''
  body.style.width = restore.bodyWidth || ''
  body.style.overflow = restore.bodyOverflow || ''
  mobileModalScrollLockActive = false
  mobileModalScrollRestore = null
  window.scrollTo(0, mobileModalScrollY)
}

function syncMobileModalBackgroundScroll() {
  mobileModalScrollSyncQueued = false
  if (isMobileModalScrollLockRequired()) {
    lockMobileModalBackgroundScroll()
    return
  }
  unlockMobileModalBackgroundScroll()
}

const MODAL_ESCAPE_SELECTOR = [
  '.travel-modal',
  '.ledger-ai-modal',
  '.ai-result-modal',
  '.receipt-ocr-modal',
  '.transaction-sheet-modal',
  '.transaction-sheet-settings-modal',
  '.main-photo-frame-modal',
  '.public-map-share-photo-modal',
  '.drive-version-overlay',
  '[role="dialog"][aria-modal="true"]',
  '[role="alertdialog"][aria-modal="true"]',
].join(',')

function isVisibleModal(element) {
  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden'
}

function modalStackOrder(element) {
  // The browser draws an open native dialog above every z-index, also above an expanded map.
  // One opened inside a panel still closes together with that panel.
  if (element.matches('dialog[open]') && !element.parentElement?.closest('[aria-modal="true"]')) return Infinity
  const value = Number.parseInt(window.getComputedStyle(element).zIndex, 10)
  return Number.isFinite(value) ? value : 0
}

function handleGlobalModalEscape(event) {
  if (event.key !== 'Escape') {
    return
  }

  const privacy = event.target.closest?.('.amount-privacy-control[open]')
  if (privacy) {
    event.preventDefault()
    event.stopImmediatePropagation()
    privacy.open = false
    privacy.querySelector('summary')?.focus()
    return
  }

  const modal = [...document.querySelectorAll(MODAL_ESCAPE_SELECTOR)]
    .filter(isVisibleModal)
    .sort((left, right) => Math.sign(modalStackOrder(left) - modalStackOrder(right)) || 0)
    .at(-1)
  if (!modal) {
    return
  }

  const closeAction = modal.querySelector('[data-modal-close]') || [...modal.querySelectorAll('button')].find((button) => {
    const label = String(button.getAttribute('aria-label') || button.textContent || '').trim()
    return !button.disabled && /^(닫기|취소)$/.test(label)
  })
  if (!closeAction) {
    return
  }

  event.preventDefault()
  event.stopImmediatePropagation()
  closeAction.click()
}
function queueMobileModalBackgroundScrollSync() {
  if (mobileModalScrollSyncQueued || typeof window === 'undefined') {
    return
  }
  mobileModalScrollSyncQueued = true
  window.requestAnimationFrame(syncMobileModalBackgroundScroll)
}
onMounted(() => {
  if (typeof window !== 'undefined') {
    applyLayoutMode(resolveInitialLayoutMode(), false)
    applyTheme(window.localStorage.getItem(THEME_STORAGE_KEY) || 'default')
    layoutMediaQuery = window.matchMedia(MOBILE_LAYOUT_QUERY)
    layoutMediaQuery.addEventListener('change', syncAutomaticLayoutMode)
  }
  window.addEventListener('hashchange', handleHashChange)
  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener(ROUTE_LEAVE_GUARD_EVENT, handleRouteLeaveGuardChange)
  document.addEventListener('keydown', handleGlobalModalEscape, true)
  mobileModalHistory = createMobileModalHistory({
    win: window,
    doc: document,
    selector: MODAL_ESCAPE_SELECTOR,
    enabled: () => window.matchMedia(MOBILE_MODAL_SCROLL_LOCK_QUERY).matches,
    afterRender: callback => nextTick(callback),
  })
  window.addEventListener('resize', queueMobileModalBackgroundScrollSync)
  window.addEventListener('orientationchange', queueMobileModalBackgroundScrollSync)
  if (typeof MutationObserver !== 'undefined') {
    mobileModalObserver = new MutationObserver(records => {
      if (isModalStackMutation(records)) {
        queueMobileModalBackgroundScrollSync()
        mobileModalHistory?.sync()
      }
    })
    mobileModalObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['class', 'role', 'aria-modal', 'open'],
    })
  }
  queueMobileModalBackgroundScrollSync()
  mobileModalHistory.sync()
  window.addEventListener('online', retrySession)
  document.addEventListener('visibilitychange', retrySession)
  void startSession()
})

onBeforeUnmount(() => {
  window.clearTimeout(sessionRetryTimer)
  window.removeEventListener('online', retrySession)
  document.removeEventListener('visibilitychange', retrySession)
  layoutMediaQuery?.removeEventListener('change', syncAutomaticLayoutMode)
  window.removeEventListener('hashchange', handleHashChange)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.removeEventListener(ROUTE_LEAVE_GUARD_EVENT, handleRouteLeaveGuardChange)
  document.removeEventListener('keydown', handleGlobalModalEscape, true)
  window.removeEventListener('resize', queueMobileModalBackgroundScrollSync)
  window.removeEventListener('orientationchange', queueMobileModalBackgroundScrollSync)
  mobileModalObserver?.disconnect()
  mobileModalObserver = null
  mobileModalHistory?.dispose()
  mobileModalHistory = null
  unlockMobileModalBackgroundScroll()
})
</script>

<template>
  <div class="app-shell" :class="{ 'app-shell--login': isLoginScreen }" :data-layout-mode="layoutMode">
    <AmountPrivacyControl />
    <div class="theme-switcher">
      <div class="theme-switcher__actions">
        <div class="layout-mode-toggle" role="group" aria-label="보기 환경 전환">
          <button
            v-for="option in layoutModeOptions"
            :key="option.value"
            class="layout-mode-toggle__button"
            :class="{ 'layout-mode-toggle__button--active': layoutPreference === option.value }"
            type="button"
            :aria-pressed="layoutPreference === option.value"
            @click="applyLayoutMode(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
        <button class="theme-toggle" type="button" @click="toggleTheme">
          {{ isTossTheme ? '기본 테마' : '다크 테마' }}
        </button>
      </div>



    </div>

    <button v-if="false" class="theme-toggle" type="button" @click="toggleTheme">
      {{ isTossTheme ? '기본 테마' : '다크 테마' }}
    </button>

    <section v-if="isConnectionLost" class="connection-wait panel" role="status">
      <h1>연결을 기다리고 있습니다</h1>
      <p>서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. 연결되면 자동으로 이어집니다.</p>
      <button type="button" class="button button--primary" @click="retrySession">다시 시도</button>
    </section>

    <div v-else-if="!authChecked" class="loading-overlay">인증 확인 중입니다...</div>

    <template v-else-if="activeRoute === 'record-map-share'">
      <RecordMapWorkspace :token="inviteToken" public-view />
    </template>

    <template v-else-if="activeRoute === 'travel-share'">
      <TravelPublicMapShareWorkspace :token="inviteToken" />
    </template>

    <template v-else-if="activeRoute === 'invite'">
      <section class="auth-shell">
        <div class="auth-copy">
          <span class="auth-copy__badge">초대 링크 가입</span>
          <h1>초대 링크로 계정을 만들고 바로 로그인할 수 있습니다.</h1>
          <p>링크가 유효하면 로그인 ID, 표시 이름, 비밀번호, 2차 비밀번호를 입력해 계정을 만들고 바로 로그인할 수 있습니다.</p>
          <p v-if="currentUser" class="auth-copy__hint">
            현재 {{ currentUser.displayName }} ({{ currentUser.loginId }}) 계정으로 로그인 중입니다. 가입이 끝나면 새 계정으로 전환됩니다.
          </p>
        </div>

        <div class="auth-grid">
          <article class="auth-card">
            <h2>초대 상태</h2>
            <div class="stack-form stack-form--readonly">
              <p v-if="isInviteLoading">초대 링크를 확인하는 중입니다...</p>
              <template v-else-if="inviteInfo">
                <p><strong>{{ inviteInfo.inviterDisplayName }}</strong> 님이 만든 초대 링크입니다.</p>
                <p>만료 시간: {{ formatDateTime(inviteInfo.expiresAt) }}</p>
              </template>
              <p v-else>이 링크로는 계정을 만들 수 없습니다.</p>
            </div>
          </article>

          <article class="auth-card">
            <h2>초대 계정 만들기</h2>
            <form class="stack-form" @submit.prevent="handleAcceptInvite">
              <input
                v-model="inviteForm.loginId"
                type="text"
                placeholder="로그인 ID"
                autocomplete="username"
                :disabled="isSubmitting || isInviteLoading || !inviteInfo"
              />
              <input
                v-model="inviteForm.displayName"
                type="text"
                placeholder="표시 이름"
                autocomplete="name"
                :disabled="isSubmitting || isInviteLoading || !inviteInfo"
              />
              <input
                v-model="inviteForm.password"
                type="password"
                placeholder="비밀번호(8자 이상)"
                autocomplete="new-password"
                :disabled="isSubmitting || isInviteLoading || !inviteInfo"
              />
              <PinPadInput
                v-model="inviteForm.secondaryPin"
                label="2차 비밀번호"
                hint="가입 후 로그인할 때 사용할 숫자 8자리 이상을 입력합니다."
                :disabled="isSubmitting || isInviteLoading || !inviteInfo"
              />
              <label class="checkbox-row">
                <input
                  v-model="inviteForm.rememberDevice"
                  type="checkbox"
                  :disabled="isSubmitting || isInviteLoading || !inviteInfo"
                />
                <span>이 기기에서 로그인 상태 유지</span>
              </label>
              <button class="button button--primary" type="submit" :disabled="isSubmitting || isInviteLoading || !inviteInfo">
                {{ isSubmitting && activeSubmit === 'invite' ? '계정 생성 중...' : '계정 만들고 로그인' }}
              </button>
            </form>
          </article>
        </div>
      </section>

      <div v-if="successMessage" class="feedback feedback--success auth-feedback">{{ successMessage }}</div>
      <div v-if="errorMessage" class="feedback feedback--error auth-feedback">{{ errorMessage }}</div>
    </template>

    <template v-else-if="activeRoute === 'verify-email' || activeRoute === 'verify-profile-email'">
      <EmailVerificationWorkspace
        :token="inviteToken"
        :profile-mode="activeRoute === 'verify-profile-email'"
        @verified="restoreSession"
        @go-login="navigate('launcher')"
        @go-signup="navigate('signup')"
      />
      <div v-if="successMessage" class="feedback feedback--success auth-feedback">{{ successMessage }}</div>
      <div v-if="errorMessage" class="feedback feedback--error auth-feedback">{{ errorMessage }}</div>
    </template>

    <template v-else-if="activeRoute === 'withdraw-kakao'">
      <KakaoWithdrawalRecoveryWorkspace :token="inviteToken" :authenticated="Boolean(currentUser)"
        @go-login="navigate('launcher')" @logout="handleLogout" @withdrawal-requested="handleWithdrawalRequested" />
    </template>

    <template v-else-if="activeRoute === 'kakao-complete'">
      <KakaoRegistrationWorkspace
        :submitting="isSubmitting && activeSubmit === 'kakao'"
        @complete="handleKakaoRegistration"
        @restart="handleSocialLogin('KAKAO')"
        @go-login="navigate('launcher')"
      />
      <div v-if="successMessage" class="feedback feedback--success auth-feedback">{{ successMessage }}</div>
      <div v-if="errorMessage" class="feedback feedback--error auth-feedback">{{ errorMessage }}</div>
    </template>

    <template v-else-if="activeRoute === 'signup'">
      <PublicRegistrationWorkspace
        :options="registrationOptions"
        :loading="isRegistrationOptionsLoading"
        :submitting="isSubmitting && activeSubmit === 'register'"
        :resending="isSubmitting && activeSubmit === 'resend-email'"
        :verification-requested="registrationVerificationRequested"
        @register="handlePublicRegistration"
        @resend-email="handleResendEmailVerification"
        @social-login="handleSocialLogin"
        @go-login="navigate('launcher')"
      />
      <div v-if="successMessage" class="feedback feedback--success auth-feedback">{{ successMessage }}</div>
      <div v-if="errorMessage" class="feedback feedback--error auth-feedback">{{ errorMessage }}</div>
    </template>

    <template v-else-if="!currentUser">
      <section class="auth-shell auth-shell--travel-preview">
        <LoginTravelMapPreview />
        <div class="auth-travel-panel">
          <div class="auth-travel-brand">
            <span class="auth-travel-brand__mark">TL</span>
            <div>
              <span class="auth-travel-brand__eyebrow">PERSONAL DATA PLATFORM</span>
              <h1>TravelLedger</h1>
              <p>여행과 일상의 기록을 나만의 지도로.</p>
            </div>
          </div>
          <article class="auth-card auth-card--travel-login">
            <div class="auth-travel-login__heading">
              <span>ACCOUNT ACCESS</span>
              <h2>로그인</h2>
            </div>
            <form class="stack-form stack-form--login" @submit.prevent="handleLogin">
              <label class="login-field">
                <span>아이디</span>
                <input v-model="loginForm.loginId" type="text" placeholder="아이디" autocomplete="username" />
              </label>
              <label class="login-field">
                <span>비밀번호</span>
                <input v-model="loginForm.password" type="password" placeholder="비밀번호" autocomplete="current-password" />
              </label>
              <PinPadInput
                v-model="loginForm.secondaryPin"
                label="2차 비밀번호"
                hint="보안을 위해 숫자 8자리를 입력해 주세요."
                :disabled="isSubmitting"
                login-appearance
              />
              <label class="checkbox-row">
                <input v-model="loginForm.rememberDevice" type="checkbox" />
                <span>이 기기에서 로그인 상태 유지</span>
              </label>
              <button class="button button--primary button--login-primary" type="submit" :disabled="isSubmitting">
                {{ isSubmitting && activeSubmit === 'login' ? '로그인 중...' : '로그인' }}
              </button>
              <button
                v-if="registrationOptions.socialLoginProviders.includes('KAKAO')"
                class="button button--ghost button--kakao"
                type="button"
                :disabled="isSubmitting"
                @click="handleSocialLogin('KAKAO')"
              >
                카카오로 계속
              </button>
              <button v-if="registrationOptions.withdrawalRecoveryAvailable" class="button button--ghost" type="button"
                :disabled="isSubmitting" @click="navigate('withdraw-kakao')">카카오 연결 해제 후 탈퇴 확인</button>
            </form>
            <div v-if="successMessage" class="feedback feedback--success auth-feedback" role="status">{{ successMessage }}</div>
            <div v-if="errorMessage" class="feedback feedback--error auth-feedback" role="alert">{{ errorMessage }}</div>
            <aside class="auth-signup-note" aria-label="회원가입 안내">
              <div>
                <strong>{{ registrationOptions.publicRegistrationEnabled ? '처음 방문하셨나요?' : '계정이 필요하신가요?' }}</strong>
                <span v-if="isRegistrationOptionsLoading">가입 방법을 확인하고 있습니다.</span>
                <span v-else-if="registrationOptions.publicRegistrationEnabled">공개 회원가입이 열려 있습니다.</span>
                <span v-else>현재는 초대 링크로만 가입할 수 있습니다.</span>
              </div>
              <button
                v-if="!isRegistrationOptionsLoading && registrationOptions.publicRegistrationEnabled"
                class="button button--ghost"
                type="button"
                @click="navigate('signup')"
              >
                회원가입
              </button>
            </aside>
          </article>
        </div>
      </section>
    </template>

    <template v-else>
      <div class="main-shell main-shell--standalone" :class="{ 'main-shell--dashboard': activeRoute === 'launcher' }">
        <header class="topbar">
          <div class="topbar__copy">
            <div class="topbar__identity" aria-label="TravelLedger">
              <span class="topbar__brand">TRAVELLEDGER</span>
              <span class="topbar__context">PERSONAL DATA PLATFORM</span>
            </div>
            <p class="topbar__eyebrow">{{ pageMeta.title }}</p>
            <h1 class="topbar__title">{{ activeRoute === "launcher" ? "Dashboard" : pageMeta.title }}</h1>
            <p class="topbar__description">{{ pageMeta.description }}</p>
          </div>
          <nav class="topbar__nav" aria-label="주요 기능">
            <button
              v-for="item in headerNavItems"
              :key="item.key"
              class="topbar__nav-button"
              :class="{ 'topbar__nav-button--active': isHeaderNavActive(item.key), 'topbar__nav-button--admin': item.key === 'admin' }"
              :aria-current="isHeaderNavActive(item.key) ? 'page' : undefined"
              type="button"
              @click="navigate(item.key)"
            >
              {{ item.label }}
            </button>
            <button class="topbar__nav-button" type="button" @click="openPetManager">펫</button>
          </nav>
          <div class="topbar__actions">
            <button v-if="!profileModalOpen" class="button button--ghost" @click="openProfileModal">프로필</button>
            <button class="button button--ghost" @click="handleLogout">로그아웃</button>
          </div>
        </header>

        <div v-if="successMessage" class="feedback feedback--success">{{ successMessage }}</div>
        <div v-if="errorMessage" class="feedback feedback--error">{{ errorMessage }}</div>

        <div v-if="activeRoute === 'launcher'" class="workspace-stack">
          <MainDashboardWorkspace
            :current-user="currentUser"
            :items="launcherItems"
            @navigate="navigate"
          />
        </div>
        <AdminWorkspace v-else-if="activeRoute === 'admin'" :current-user="currentUser" @exit-admin-access="navigate('launcher')" />
        <IntegratedCalendarWorkspace v-else-if="activeRoute === 'integrated-calendar'" :key="currentUser.id" :user-id="currentUser.id" @navigate="navigate" @open-travel-source="navigateCalendarTravelSource" @open-place-source="navigateCalendarPlaceSource" @open-ledger-source="navigateCalendarLedgerSource" />

        <HouseholdWorkspace
          v-else-if="activeRoute === 'household'"
          :current-user="currentUser"
          :initial-tab="householdInitialTab"
          :initial-calendar-focus="calendarLedgerFocusRequest"
          :receipt-capture-request="receiptCaptureRequest"
          @receipt-capture-opened="receiptCaptureRequest = 0"
          @open-travel-record-location="navigateTravelRecordLocation"
          @ai-analysis-complete="handlePetAiAnalysisComplete"
        />
        <CalenDriveWorkspace v-else-if="activeRoute === 'drive' && currentUser?.admin" :current-user="currentUser" />
        <TravelWorkspace
          v-else-if="travelRouteKeys.has(activeRoute)"
          :route="activeRoute"
          :current-user="currentUser"
          :record-focus-request="travelRecordFocusRequest"
          :place-focus-request="calendarPlaceFocusRequest"
          @open-household-travel-ledger="navigateHouseholdTravelLedger"
          @record-focus-consumed="clearTravelRecordFocusRequest"
          @place-focus-consumed="calendarPlaceFocusRequest = null"
        />

        <PetCompanion
          v-if="currentUser"
          ref="petCompanionRef"
          :error-message="errorMessage"
          :is-admin="Boolean(currentUser?.admin)"
        />
        <div v-if="profileModalOpen" class="travel-modal profile-workspace-modal" @keydown.esc="closeProfileModal">
          <section class="travel-modal__dialog profile-workspace-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="profile-modal-title">
            <header class="travel-modal__header profile-workspace-modal__header">
              <div>
                <h2 id="profile-modal-title">프로필</h2>
              </div>
              <button class="button button--ghost" type="button" @click="closeProfileModal">닫기</button>
            </header>
            <div class="travel-modal__body profile-workspace-modal__body">
              <ProfileWorkspace :current-user="currentUser" embedded @withdrawal-requested="handleWithdrawalRequested">
                <template #screen-mode>
                  <ScreenModeSettings :options="layoutModeOptions" :layout-preference="layoutPreference" :dark-theme="isTossTheme" @layout-change="applyLayoutMode" @theme-toggle="toggleTheme" />
                </template>
              </ProfileWorkspace>
            </div>
          </section>
        </div>
      </div>
    </template>
    <!-- Phones hide the buttons at the top, and the sign-in screens have no profile to open. -->
    <ScreenModeSettings class="screen-mode-settings--page" :options="layoutModeOptions" :layout-preference="layoutPreference" :dark-theme="isTossTheme" @layout-change="applyLayoutMode" @theme-toggle="toggleTheme" />
  </div>
</template>
