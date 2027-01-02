<script setup>
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import InviteAccessPanel from './InviteAccessPanel.vue'
import AdminImageAnalysisConcurrency from './AdminImageAnalysisConcurrency.vue'
import AdminAiConfigPanel from './AdminAiConfigPanel.vue'
import { AI_FEATURES, featureConfigFor } from '../lib/adminAiConfig'
import AdminWithdrawalMonitor from './AdminWithdrawalMonitor.vue'
import { buildThumbnailUrl } from '../lib/mediaPreview'
import {
  archiveAdminSupportInquiry,
  createAdminDataBackup,
  createAdminMinioBackup,
  createInvite,
  downloadAdminDataBackup,
  deleteAdminSupportInquiry,
  fetchAdminAccessStatus,
  fetchAdminDataManagement,
  fetchAdminDashboard,
  fetchAdminLoginMapPreview,
  fetchAdminRegistrationPolicy,
  fetchAdminLoginAuditLogs,
  fetchAdminOpsControl,
  fetchAdminSupportInquiries,
  promoteAdminUser,
  replyAdminSupportInquiry,
  restoreAdminDataBackup,
  restoreAdminUploadedBackup,
  unlockBlockedIp,
  updateAdminDataStorageControl,
  updateAdminLoginMapPreview,
  updateAdminRegistrationPolicy,
  updateAdminSupportInquiryStatus,
  updateAdminUserActive,
  verifyAdminAccess,
} from '../lib/api'

const props = defineProps({
  currentUser: {
    type: Object,
    required: true,
  },
})

const emit = defineEmits(['exit-admin-access'])
const aiConfigPanel = ref(null)

const PAGE_SIZE = 10

const state = reactive({
  loading: true,
  loadingLoginLogs: false,
  mutatingUserId: null,
  promotion: { target: null, secondaryPin: '', acknowledged: false, busy: false, error: '', message: '' },
  unlockingIp: '',
  savingReply: false,
  mutatingInquiryId: null,
  errorMessage: '',
  adminAccessReady: false,
  adminAccessVerified: false,
  verifyingAdminAccess: false,
  adminAccessCode: '',
  adminAccessError: '',
  summary: null,
  dataManagementOpen: false,
  loadingDataManagement: false,
  creatingDataBackup: false,
  creatingMinioBackup: false,
  downloadingDataBackup: false,
  restoringBackupFile: '',
  restoringUploadedBackup: false,
  restoreUploadFile: null,
  dataManagementError: '',
  dataManagement: null,
  opsControl: null,
  opsControlError: '',
  opsControlMessage: '',
  opsControlCheckedAt: '',
  opsControlModalOpen: false,
  opsControlModalView: 'ai',
  activeAdminPanel: '',
  loadingOpsControl: false,
  savingDataControl: false,
  dataControlForm: {
    minioStorageCapacityGb: 0,
  },
  recentLoginLogs: [],
  loginLogPage: { content: [], page: 0, size: 10, totalElements: 0, totalPages: 0 },
  blockedIps: [],
  blockedIpPage: 0,
  users: [],
  userPage: 0,
  accessModalOpen: false,
  accessModalView: 'invite',
  registrationPolicy: null,
  loadingRegistrationPolicy: false,
  savingRegistrationPolicy: false,
  registrationPolicyMessage: '',
  registrationPolicyForm: {
    publicRegistrationEnabled: false,
  },
  loginMapPreview: null,
  loadingLoginMapPreview: false,
  savingLoginMapPreview: false,
  loginMapPreviewMessage: '',
  loginMapPreviewForm: {
    enabled: false,
    shareLinkOrToken: '',
  },
  recentInvites: [],
  invitePage: 0,
  supportInquiries: [],
  supportModalOpen: false,
  supportTab: 'pending',
  supportPages: { pending: 0, processing: 0, done: 0 },
  selectedSupportInquiryId: null,
  supportReplyContent: '',
  creatingInvite: false,
  inviteManager: {
    expiresInHours: 72,
    generatedLink: '',
    generatedExpiresAt: '',
    feedbackMessage: '',
    errorMessage: '',
  },
})

const summaryCards = [
  { key: 'totalUsers', label: '전체 사용자' },
  { key: 'activeUsers', label: '활성 사용자' },
  { key: 'adminUsers', label: '관리자 계정' },
  { key: 'blockedIpCount', label: '차단 IP' },
  { key: 'pendingInvites', label: '미사용 초대' },
  { key: 'recentFailureCount', label: '24시간 실패' },
]

const loginStatusLabel = {
  SUCCESS: '성공',
  BLOCKED: '차단',
  FAILED: '인증 실패',
}

const inviteStatusLabel = {
  PENDING: '사용 가능',
  USED: '사용 완료',
  EXPIRED: '만료',
  REVOKED: '사용 중지',
}

const inquiryStatusLabel = {
  PENDING: '답변 대기',
  ANSWERED: '답변 완료',
}

function formatDateTime(value) {
  if (!value) {
    return '-'
  }

  const normalized = new Date(value)
  if (Number.isNaN(normalized.getTime())) {
    return value
  }

  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(normalized)
}

function clampPage(page, totalItems) {
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE))
  return Math.min(Math.max(page, 0), totalPages - 1)
}

function paginate(items, page) {
  const start = page * PAGE_SIZE
  return items.slice(start, start + PAGE_SIZE)
}

const pendingSupportInquiries = computed(() => (
  state.supportInquiries.filter((inquiry) => !inquiry.archived && inquiry.status === 'PENDING')
))

const processingSupportInquiries = computed(() => (
  state.supportInquiries.filter((inquiry) => !inquiry.archived && inquiry.status === 'IN_PROGRESS')
))

const completedSupportInquiries = computed(() => (
  state.supportInquiries.filter((inquiry) => inquiry.archived || inquiry.status === 'ANSWERED')
))

const inboxSupportInquiries = computed(() => ([
  ...pendingSupportInquiries.value,
  ...processingSupportInquiries.value,
]))

const archivedSupportInquiries = completedSupportInquiries

const supportTabOptions = computed(() => [
  { key: 'pending', label: '미확인', count: pendingSupportInquiries.value.length },
  { key: 'processing', label: '진행중', count: processingSupportInquiries.value.length },
  { key: 'done', label: '완료됨', count: completedSupportInquiries.value.length },
])

const currentSupportSource = computed(() => {
  if (state.supportTab === 'processing') {
    return processingSupportInquiries.value
  }
  if (state.supportTab === 'done') {
    return completedSupportInquiries.value
  }
  return pendingSupportInquiries.value
})

const currentSupportPage = computed(() => state.supportPages[state.supportTab] ?? 0)

const pagedSupportInquiries = computed(() => (
  paginate(currentSupportSource.value, currentSupportPage.value)
))

const supportPageCount = computed(() => Math.max(1, Math.ceil(currentSupportSource.value.length / PAGE_SIZE)))

const selectedSupportInquiry = computed(() => (
  state.supportInquiries.find((inquiry) => inquiry.id === state.selectedSupportInquiryId) ?? null
))

const pagedBlockedIps = computed(() => paginate(state.blockedIps, state.blockedIpPage))
const blockedIpPageCount = computed(() => Math.max(1, Math.ceil(state.blockedIps.length / PAGE_SIZE)))

const pagedUsers = computed(() => paginate(state.users, state.userPage))
const userPageCount = computed(() => Math.max(1, Math.ceil(state.users.length / PAGE_SIZE)))

const pagedInvites = computed(() => paginate(state.recentInvites, state.invitePage))
const invitePageCount = computed(() => Math.max(1, Math.ceil(state.recentInvites.length / PAGE_SIZE)))

const accessModalOptions = computed(() => [
  {
    key: 'invite',
    label: '초대 링크 생성',
    count: state.recentInvites.length,
  },
  {
    key: 'registration',
    label: '가입 정책',
    countLabel: state.registrationPolicy?.publicRegistrationEnabled ? '공개 가입' : '초대 전용',
  },
  {
    key: 'blocked',
    label: '차단된 IP 조회',
    count: state.blockedIps.length,
  },
  {
    key: 'logs',
    label: '최근 로그인 기록',
    count: state.loginLogPage.totalElements ?? state.recentLoginLogs.length,
  },
  {
    key: 'users',
    label: '사용자 상태',
    count: state.users.length,
  },
  ...(state.registrationPolicy?.withdrawalRecoveryAvailable
    ? [{ key: 'withdrawal', label: '탈퇴 정리 상태', countLabel: '격리 테스트' }]
    : []),
])

const adminPanelCards = computed(() => [
  {
    key: 'ops',
    eyebrow: 'AI / Server',
    title: 'AI 및 서버 제어판',
    metric: state.opsControl?.aiServer?.reachable ? 'AI 정상' : 'AI 점검 필요',
    detail: state.opsControl?.ai?.ledgerAnalysis?.model || state.opsControl?.ai?.model || '모델 미설정',
  },
  {
    key: 'support',
    eyebrow: 'Support',
    title: '문의 관리',
    metric: `${inboxSupportInquiries.value.length}건 대기`,
    detail: `보관 ${archivedSupportInquiries.value.length}건`,
  },
  {
    key: 'access',
    eyebrow: 'Access / Users',
    title: '접근 및 사용자 관리',
    metric: `${state.blockedIps.length}개 차단 IP`,
    detail: `미사용 초대 ${state.summary?.pendingInvites ?? 0}건`,
  },
])

function openAdminPanel(panel) {
  if (panel === 'ops') {
    openOpsControlModal('ai')
    return
  }
  if (panel === 'support') {
    openSupportModal('pending')
    return
  }
  if (panel === 'access') {
    openAccessModal('invite')
    return
  }
  state.activeAdminPanel = state.activeAdminPanel === panel ? '' : panel
}

function closeAdminPanel() {
  state.activeAdminPanel = ''
}

function openOpsControlModal(view = 'ai') {
  state.activeAdminPanel = ''
  state.opsControlModalOpen = true
  state.opsControlModalView = view
  if (!state.opsControl && !state.loadingOpsControl) {
    loadOpsControl()
  }
}

function finishCloseOpsControlModal() {
  state.opsControlModalOpen = false
  state.opsControlModalView = 'ai'
  state.opsControlError = ''
  state.opsControlMessage = ''
}

function closeOpsControlModal() {
  // Unsaved AI connection changes ask first, whichever tab is showing.
  if (aiConfigPanel.value && !aiConfigPanel.value.requestClose()) {
    state.opsControlModalView = 'ai'
    return
  }
  finishCloseOpsControlModal()
}

function selectOpsControlModalView(view) {
  state.opsControlModalView = view
  if (view === 'status') {
    handleCheckAiServerStatus()
  }
}

function handleAiConfigSaved(snapshot) {
  state.opsControl = snapshot
  syncDataControlForm()
  markOpsControlChecked()
  state.opsControlError = ''
  state.opsControlMessage = ''
}

function handleAiConfigAccessDenied(error) {
  handleAdminAccessRequired(error)
}

function syncSelection(preferredId = state.selectedSupportInquiryId) {
  state.supportPages.pending = clampPage(state.supportPages.pending, pendingSupportInquiries.value.length)
  state.supportPages.processing = clampPage(state.supportPages.processing, processingSupportInquiries.value.length)
  state.supportPages.done = clampPage(state.supportPages.done, completedSupportInquiries.value.length)

  const visibleList = currentSupportSource.value
  const preferred = visibleList.find((item) => item.id === preferredId)
  const fallback = pagedSupportInquiries.value[0] ?? visibleList[0] ?? null
  const nextInquiry = preferred ?? fallback
  state.selectedSupportInquiryId = nextInquiry?.id ?? null
  state.supportReplyContent = nextInquiry?.replyContent ?? ''
}

function openAccessModal(view = 'invite') {
  state.activeAdminPanel = ''
  state.accessModalOpen = true
  state.accessModalView = accessModalOptions.value.some((option) => option.key === view) ? view : 'invite'
}

function closeAccessModal() {
  if (state.promotion.busy) return
  resetPromotion()
  state.accessModalOpen = false
}

function selectAccessModalView(view) {
  if (state.promotion.busy) return
  resetPromotion()
  state.accessModalView = accessModalOptions.value.some((option) => option.key === view) ? view : 'invite'
}

function resetPromotion() {
  state.promotion.target = null
  state.promotion.secondaryPin = ''
  state.promotion.acknowledged = false
  state.promotion.error = ''
  state.promotion.message = ''
}

function openPromotion(user) {
  if (!user?.active || user.admin || state.promotion.busy) return
  resetPromotion()
  state.promotion.target = { id: user.id, displayName: user.displayName, loginId: user.loginId }
}

function cancelPromotion() {
  if (!state.promotion.busy) resetPromotion()
}

async function submitPromotion() {
  const promotion = state.promotion
  if (!promotion.target || promotion.busy) return
  promotion.error = ''
  if (!promotion.acknowledged) {
    promotion.error = '관리자 권한의 범위를 확인해 주세요.'
    return
  }
  if (!/^\d{8}$/.test(promotion.secondaryPin)) {
    promotion.error = '현재 관리자의 2차 비밀번호 숫자 8자리를 입력해 주세요.'
    return
  }
  promotion.busy = true
  try {
    const updatedUser = await promoteAdminUser(promotion.target.id, promotion.secondaryPin)
    state.users = state.users.map((user) => user.id === updatedUser.id ? updatedUser : user)
    if (state.summary) state.summary.adminUsers = (state.summary.adminUsers ?? 0) + 1
    const displayName = updatedUser.displayName
    resetPromotion()
    promotion.message = `${displayName}님을 관리자로 지정했습니다. 해당 사용자가 다시 로그인하면 권한이 적용됩니다.`
  } catch (error) {
    if (!handleAdminAccessRequired(error)) promotion.error = error.message
  } finally {
    promotion.secondaryPin = ''
    promotion.busy = false
  }
}

function supportTabForInquiry(inquiry) {
  if (!inquiry) {
    return 'pending'
  }
  if (inquiry.archived || inquiry.status === 'ANSWERED') {
    return 'done'
  }
  if (inquiry.status === 'IN_PROGRESS') {
    return 'processing'
  }
  return 'pending'
}

function openSupportModal(tab = state.supportTab || 'pending') {
  state.activeAdminPanel = ''
  state.supportModalOpen = true
  setSupportTab(tab)
}

function closeSupportModal() {
  state.supportModalOpen = false
}

function setSupportTab(tab) {
  state.supportTab = state.supportPages[tab] === undefined ? 'pending' : tab
  syncSelection()
}

function selectSupportInquiry(inquiry) {
  state.selectedSupportInquiryId = inquiry?.id ?? null
  state.supportReplyContent = inquiry?.replyContent ?? ''
}

function clearInviteManagerFeedback() {
  state.inviteManager.feedbackMessage = ''
  state.inviteManager.errorMessage = ''
}

function buildInviteUrl(token) {
  const path = window.location.pathname || '/'
  return `${window.location.origin}${path}#invite/${encodeURIComponent(token)}`
}

function handleAdminAccessRequired(error) {
  if (error?.status !== 403) {
    return false
  }
  state.adminAccessReady = true
  state.adminAccessVerified = false
  state.adminAccessError = '관리자 페이지 접근을 위해 2차 비밀번호를 다시 입력해 주세요.'
  state.loading = false
  state.loadingLoginLogs = false
  state.loadingOpsControl = false
  return true
}

async function initializeAdminWorkspace() {
  state.loading = true
  state.errorMessage = ''
  state.adminAccessError = ''

  try {
    const status = await fetchAdminAccessStatus()
    state.adminAccessReady = true
    state.adminAccessVerified = Boolean(status?.verified)
    if (state.adminAccessVerified) {
      await loadDashboard()
      return
    }
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.loading = false
  }
}

async function handleVerifyAdminAccess() {
  state.verifyingAdminAccess = true
  state.adminAccessError = ''

  try {
    await verifyAdminAccess(state.adminAccessCode)
    state.adminAccessVerified = true
    state.adminAccessCode = ''
    await loadDashboard()
  } catch (error) {
    state.adminAccessError = error.message
  } finally {
    state.verifyingAdminAccess = false
  }
}

function exitAdminAccess() {
  if (state.verifyingAdminAccess) {
    return
  }
  emit('exit-admin-access')
}

function handleAdminAccessKeydown(event) {
  if (event.key !== 'Escape') {
    return
  }
  if (!state.adminAccessReady || state.adminAccessVerified) {
    return
  }
  event.preventDefault()
  exitAdminAccess()
}

async function loadDashboard() {
  state.loading = true
  state.loadingRegistrationPolicy = true
  state.loadingLoginMapPreview = true
  state.errorMessage = ''

  try {
    const [dashboard, supportInquiries, loginLogPage, registrationPolicy, loginMapPreview] = await Promise.all([
      fetchAdminDashboard(),
      fetchAdminSupportInquiries(),
      fetchAdminLoginAuditLogs(0),
      fetchAdminRegistrationPolicy(),
      fetchAdminLoginMapPreview(),
    ])

    state.summary = dashboard.summary
    state.loginLogPage = loginLogPage
    state.recentLoginLogs = loginLogPage.content ?? []
    state.blockedIps = dashboard.blockedIps ?? []
    state.users = dashboard.users ?? []
    state.recentInvites = dashboard.recentInvites ?? []
    state.supportInquiries = supportInquiries ?? []
    state.registrationPolicy = registrationPolicy
    state.registrationPolicyForm.publicRegistrationEnabled = Boolean(registrationPolicy?.publicRegistrationEnabled)
    state.loginMapPreview = loginMapPreview
    state.loginMapPreviewForm.enabled = Boolean(loginMapPreview?.enabled)
    state.blockedIpPage = clampPage(state.blockedIpPage, state.blockedIps.length)
    state.userPage = clampPage(state.userPage, state.users.length)
    state.invitePage = clampPage(state.invitePage, state.recentInvites.length)
    syncSelection()
    await loadOpsControl()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.loading = false
    state.loadingRegistrationPolicy = false
    state.loadingLoginMapPreview = false
  }
}

async function loadLoginAuditLogs(page = 0) {
  state.loadingLoginLogs = true
  state.errorMessage = ''

  try {
    state.loginLogPage = await fetchAdminLoginAuditLogs(page)
    state.recentLoginLogs = state.loginLogPage.content ?? []
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.loadingLoginLogs = false
  }
}

async function toggleUserActive(user) {
  state.mutatingUserId = user.id
  state.errorMessage = ''

  try {
    const updatedUser = await updateAdminUserActive(user.id, !user.active)
    state.users = state.users.map((item) => (item.id === updatedUser.id ? updatedUser : item))
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.mutatingUserId = null
  }
}

async function handleUnlockIp(ip) {
  state.unlockingIp = ip
  state.errorMessage = ''

  try {
    await unlockBlockedIp(ip)
    state.blockedIps = state.blockedIps.filter((item) => item.clientIp !== ip)
    state.blockedIpPage = clampPage(state.blockedIpPage, state.blockedIps.length)
    if (state.summary) {
      state.summary = {
        ...state.summary,
        blockedIpCount: Math.max(0, (state.summary.blockedIpCount ?? 0) - 1),
      }
    }
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.unlockingIp = ''
  }
}

async function handleCreateInvite() {
  state.creatingInvite = true
  clearInviteManagerFeedback()

  try {
    const response = await createInvite({
      expiresInHours: state.inviteManager.expiresInHours,
    })

    state.inviteManager.generatedLink = buildInviteUrl(response.token)
    state.inviteManager.generatedExpiresAt = response.expiresAt
    state.inviteManager.feedbackMessage = '1회용 초대 링크를 만들었습니다. 복사해서 전달해주세요.'
    await loadDashboard()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.inviteManager.errorMessage = error.message
    }
  } finally {
    state.creatingInvite = false
  }
}

async function handleSaveRegistrationPolicy() {
  state.savingRegistrationPolicy = true
  state.registrationPolicyMessage = ''
  state.errorMessage = ''

  try {
    const response = await updateAdminRegistrationPolicy(state.registrationPolicyForm.publicRegistrationEnabled)
    state.registrationPolicy = response
    state.registrationPolicyForm.publicRegistrationEnabled = Boolean(response?.publicRegistrationEnabled)
    state.registrationPolicyMessage = response?.publicRegistrationEnabled
      ? '공개 회원가입을 켰습니다. 회원가입 페이지에서 새 계정을 만들 수 있습니다.'
      : '공개 회원가입을 껐습니다. 이제 초대 링크로만 가입할 수 있습니다.'
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.savingRegistrationPolicy = false
  }
}

async function handleSaveLoginMapPreview() {
  state.savingLoginMapPreview = true
  state.loginMapPreviewMessage = ''
  state.errorMessage = ''

  try {
    const response = await updateAdminLoginMapPreview({
      enabled: state.loginMapPreviewForm.enabled,
      shareLinkOrToken: state.loginMapPreviewForm.shareLinkOrToken.trim(),
      clearShareLink: false,
    })
    state.loginMapPreview = response
    state.loginMapPreviewForm.enabled = Boolean(response?.enabled)
    state.loginMapPreviewForm.shareLinkOrToken = ''
    state.loginMapPreviewMessage = response?.enabled
      ? '로그인 화면에 선택한 여행 지도를 표시합니다.'
      : '로그인 화면 지도 표시를 껐습니다.'
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.savingLoginMapPreview = false
  }
}

async function handleClearLoginMapPreview() {
  state.savingLoginMapPreview = true
  state.loginMapPreviewMessage = ''
  state.errorMessage = ''

  try {
    const response = await updateAdminLoginMapPreview({
      enabled: false,
      shareLinkOrToken: '',
      clearShareLink: true,
    })
    state.loginMapPreview = response
    state.loginMapPreviewForm.enabled = false
    state.loginMapPreviewForm.shareLinkOrToken = ''
    state.loginMapPreviewMessage = '로그인 화면 공개 지도 연결을 해제했습니다.'
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.savingLoginMapPreview = false
  }
}

async function copyInviteLink() {
  if (!state.inviteManager.generatedLink) {
    return
  }

  clearInviteManagerFeedback()

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(state.inviteManager.generatedLink)
    } else {
      const element = document.createElement('textarea')
      element.value = state.inviteManager.generatedLink
      element.setAttribute('readonly', 'readonly')
      element.style.position = 'absolute'
      element.style.left = '-9999px'
      document.body.appendChild(element)
      element.select()
      document.execCommand('copy')
      element.remove()
    }

    state.inviteManager.feedbackMessage = '초대 링크를 클립보드에 복사했습니다.'
  } catch {
    state.inviteManager.errorMessage = '브라우저에서 자동 복사를 지원하지 않아 직접 복사해야 합니다.'
  }
}

async function handleReplySupportInquiry() {
  if (!selectedSupportInquiry.value) {
    return
  }

  state.savingReply = true
  state.errorMessage = ''

  try {
    const updatedInquiry = await replyAdminSupportInquiry(
      selectedSupportInquiry.value.id,
      state.supportReplyContent,
    )
    state.supportInquiries = state.supportInquiries.map((item) => (
      item.id === updatedInquiry.id ? updatedInquiry : item
    ))
    state.supportTab = 'done'
    syncSelection(updatedInquiry.id)
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.savingReply = false
  }
}

async function handleUpdateSupportStatus(inquiry, status) {
  state.mutatingInquiryId = inquiry.id
  state.errorMessage = ''

  try {
    const updatedInquiry = await updateAdminSupportInquiryStatus(inquiry.id, status)
    state.supportInquiries = state.supportInquiries.map((item) => (
      item.id === updatedInquiry.id ? updatedInquiry : item
    ))
    state.supportTab = supportTabForInquiry(updatedInquiry)
    syncSelection(updatedInquiry.id)
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.mutatingInquiryId = null
  }
}

async function handleArchiveToggle(inquiry, archived) {
  state.mutatingInquiryId = inquiry.id
  state.errorMessage = ''

  try {
    const updatedInquiry = await archiveAdminSupportInquiry(inquiry.id, archived)
    state.supportInquiries = state.supportInquiries.map((item) => (
      item.id === updatedInquiry.id ? updatedInquiry : item
    ))
    state.supportTab = archived ? 'done' : supportTabForInquiry(updatedInquiry)
    syncSelection(updatedInquiry.id)
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.mutatingInquiryId = null
  }
}

async function handleDeleteSupportInquiry(inquiry) {
  state.mutatingInquiryId = inquiry.id
  state.errorMessage = ''

  try {
    await deleteAdminSupportInquiry(inquiry.id)
    state.supportInquiries = state.supportInquiries.filter((item) => item.id !== inquiry.id)
    syncSelection()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.errorMessage = error.message
    }
  } finally {
    state.mutatingInquiryId = null
  }
}

function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B'
  }

  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unitIndex = 0

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unitIndex]}`
}

function formatAiServerModelList(models) {
  if (!Array.isArray(models) || !models.length) {
    return '조회된 모델 없음'
  }
  return models.join(', ')
}
function aiFeatureProviderLabel(feature) {
  const provider = aiFeatureConfigFor(feature)?.provider
  if (provider === 'openai') return 'OpenAI API'
  if (provider === 'ollama') return 'Ollama'
  if (provider === 'lmstudio') return 'LM Studio'
  return '-'
}

const AI_FEATURE_KEYS = AI_FEATURES.map((feature) => feature.key)

function aiFeatureConfigFor(feature, control = state.opsControl) {
  const ai = control?.ai
  if (!ai) {
    return null
  }
  return featureConfigFor(control, feature) || null
}

function aiFeatureServerStatusFor(feature, control = state.opsControl) {
  const key = AI_FEATURES.find((item) => item.key === feature)?.statusKey || 'aiServer'
  return control?.[key]
}

// A switched-off connection is not a broken one. A loaded snapshot without a config
// for a feature comes from a server that does not have it, so it is not in use either.
function isAiFeatureOff(feature) {
  const config = aiFeatureConfigFor(feature)
  return config ? config.enabled === false : Boolean(state.opsControl?.ai)
}

function usedAiFeatureCount() {
  return AI_FEATURE_KEYS
    .filter((feature) => !isAiFeatureOff(feature))
    .length
}

function reachableAiFeatureCount() {
  return AI_FEATURE_KEYS
    .filter((feature) => !isAiFeatureOff(feature) && aiFeatureServerStatusFor(feature)?.reachable)
    .length
}

function aiFeatureLabel(feature) {
  if (feature === 'image') return '이미지 분석 / OCR'
  if (feature === 'excel') return 'AI 엑셀 추출'
  if (feature === 'diary') return '일기 도움'
  if (feature === 'diary-intense') return '일기 도움 · 진하게 전용'
  return '가계부 AI 분석'
}

async function handleCheckAiServerStatus() {
  await loadOpsControl()
}

async function loadOpsControl() {
  state.loadingOpsControl = true
  state.opsControlError = ''
  state.opsControlMessage = ''

  try {
    state.opsControl = await fetchAdminOpsControl()
    syncDataControlForm()
    markOpsControlChecked()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.opsControlError = error.message || 'AI 및 서버 제어판 정보를 불러오지 못했습니다.'
    }
  } finally {
    state.loadingOpsControl = false
  }
}

function aiFeatureServerStateLabel(feature) {
  const status = aiFeatureServerStatusFor(feature)
  if (!status) return '점검 전'
  if (isAiFeatureOff(feature)) return '꺼짐'
  return status.reachable ? '정상 연결' : '확인 필요'
}

function syncDataControlForm(control = state.opsControl) {
  const capacityBytes = Number(control?.dataServer?.minioStorage?.capacityBytes ?? 0)
  state.dataControlForm = {
    minioStorageCapacityGb: bytesToGb(capacityBytes),
  }
}
function markOpsControlChecked() {
  state.opsControlCheckedAt = new Date().toISOString()
}

function formatOpsControlCheckedAt(value) {
  if (!value) {
    return '-'
  }
  return new Intl.DateTimeFormat('ko-KR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value))
}
async function handleSaveDataControl() {
  state.savingDataControl = true
  state.opsControlError = ''
  state.opsControlMessage = ''

  try {
    state.opsControl = await updateAdminDataStorageControl({
      minioStorageCapacityBytes: gbToBytes(state.dataControlForm.minioStorageCapacityGb),
    })
    syncDataControlForm()
    markOpsControlChecked()
    state.opsControlMessage = '데이터 서버 설정이 적용되었습니다. 설정 저장소 상태를 확인하세요.'
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.opsControlError = error.message || '데이터 서버 설정을 저장하지 못했습니다.'
    }
  } finally {
    state.savingDataControl = false
  }
}

function bytesToGb(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Number((value / 1024 / 1024 / 1024).toFixed(2))
}

function gbToBytes(gb) {
  const value = Number(gb)
  if (!Number.isFinite(value) || value <= 0) {
    return 0
  }
  return Math.round(value * 1024 * 1024 * 1024)
}
function formatPercent(value) {
  const numberValue = Number(value)
  if (!Number.isFinite(numberValue)) {
    return '0%'
  }
  return `${numberValue.toFixed(numberValue >= 10 ? 0 : 1)}%`
}
async function loadDataManagement() {
  state.loadingDataManagement = true
  state.dataManagementError = ''

  try {
    state.dataManagement = await fetchAdminDataManagement()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.loadingDataManagement = false
  }
}

async function openDataManagement() {
  state.dataManagementOpen = true
  await loadDataManagement()
}

function closeDataManagement() {
  state.dataManagementOpen = false
  state.dataManagementError = ''
  state.restoreUploadFile = null
}

async function handleCreateDataBackup() {
  state.creatingDataBackup = true
  state.dataManagementError = ''

  try {
    await createAdminDataBackup()
    await loadDataManagement()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.creatingDataBackup = false
  }
}

async function handleCreateMinioBackup() {
  state.creatingMinioBackup = true
  state.dataManagementError = ''

  try {
    await createAdminMinioBackup()
    await loadDataManagement()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.creatingMinioBackup = false
  }
}

async function handleDownloadDataBackup() {
  state.downloadingDataBackup = true
  state.dataManagementError = ''

  try {
    const { blob, fileName } = await downloadAdminDataBackup()
    const url = window.URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = fileName
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.URL.revokeObjectURL(url)
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.downloadingDataBackup = false
  }
}

function handleRestoreUploadSelection(event) {
  state.restoreUploadFile = event.target.files?.[0] ?? null
}

async function handleRestoreDataBackup(backup) {
  if (!backup?.fileName) {
    return
  }

  const confirmed = window.confirm(
    `선택한 백업(${backup.fileName})으로 현재 데이터를 복구합니다. 현재 데이터는 덮어써지며, 복구 후에는 즉시 되돌릴 수 없습니다. 계속할까요?`,
  )
  if (!confirmed) {
    return
  }

  state.restoringBackupFile = backup.fileName
  state.dataManagementError = ''

  try {
    await restoreAdminDataBackup(backup.fileName)
    await loadDataManagement()
    await loadDashboard()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.restoringBackupFile = ''
  }
}

async function handleRestoreUploadedBackup() {
  if (!state.restoreUploadFile) {
    return
  }

  const confirmed = window.confirm(
    `업로드한 백업(${state.restoreUploadFile.name})으로 현재 데이터를 복구합니다. 현재 데이터는 덮어써지며, 복구 후에는 즉시 되돌릴 수 없습니다. 계속할까요?`,
  )
  if (!confirmed) {
    return
  }

  state.restoringUploadedBackup = true
  state.dataManagementError = ''

  try {
    await restoreAdminUploadedBackup(state.restoreUploadFile)
    state.restoreUploadFile = null
    await loadDataManagement()
    await loadDashboard()
  } catch (error) {
    if (!handleAdminAccessRequired(error)) {
      state.dataManagementError = error.message
    }
  } finally {
    state.restoringUploadedBackup = false
  }
}

onMounted(() => {
  initializeAdminWorkspace()
  window.addEventListener('keydown', handleAdminAccessKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleAdminAccessKeydown)
})
</script>

<template>
  <section class="workspace-stack admin-workspace">
    <div v-if="state.adminAccessReady && !state.adminAccessVerified" class="travel-modal">
      <div class="travel-modal__dialog profile-security-modal admin-access-modal">
        <div class="travel-modal__header">
          <div>
            <h2>관리자 추가 인증</h2>
            <p>관리자 페이지를 열려면 로그인에 사용하는 8자리 2차 비밀번호를 다시 입력해야 합니다.</p>
          </div>
        </div>
        <form class="travel-modal__body" @submit.prevent="handleVerifyAdminAccess">
          <div v-if="state.adminAccessError" class="feedback feedback--error">{{ state.adminAccessError }}</div>
          <label class="field">
            <span class="field__label">2차 비밀번호 재확인</span>
            <input
              v-model="state.adminAccessCode"
              type="password"
              inputmode="numeric"
              maxlength="8"
              autocomplete="off"
              placeholder="숫자 8자리"
              :disabled="state.verifyingAdminAccess"
            />
          </label>
        </form>
        <div class="travel-modal__footer">
          <button
            class="button button--ghost"
            type="button"
            :disabled="state.verifyingAdminAccess"
            @click="exitAdminAccess"
          >
            메인으로 나가기 (Esc)
          </button>
          <button
            class="button button--primary"
            type="button"
            :disabled="state.verifyingAdminAccess || state.adminAccessCode.length !== 8"
            @click="handleVerifyAdminAccess"
          >
            {{ state.verifyingAdminAccess ? '확인 중...' : '확인' }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="state.dataManagementOpen" class="travel-modal">
      <div class="travel-modal__dialog admin-data-modal">
        <div class="travel-modal__header">
          <div>
            <h2>데이터 백업/복구</h2>
          </div>
          <button class="button button--ghost" type="button" @click="closeDataManagement">
            닫기
          </button>
        </div>
        <div class="travel-modal__body">
          <div v-if="state.dataManagementError" class="feedback feedback--error">{{ state.dataManagementError }}</div>

          <section class="panel panel--compact">
            <div class="panel__header">
              <div>
                <h2>현재 데이터 통계</h2>
              </div>
              <button class="button button--ghost" type="button" :disabled="state.loadingDataManagement" @click="loadDataManagement">
                {{ state.loadingDataManagement ? '불러오는 중...' : '통계 새로고침' }}
              </button>
            </div>
            <div v-if="state.dataManagement?.stats?.sections?.length" class="admin-data-stats">
              <section
                v-for="section in state.dataManagement.stats.sections"
                :key="section.key"
                class="admin-data-stats__section"
              >
                <h3>{{ section.title }}</h3>
                <div class="sheet-table-wrap">
                  <table class="sheet-table">
                    <tbody>
                      <tr v-for="item in section.items" :key="`${section.key}-${item.label}`">
                        <th>{{ item.label }}</th>
                        <td>{{ item.value }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
            <p v-else class="panel__empty">
              {{ state.loadingDataManagement ? '현재 데이터 통계를 불러오는 중입니다.' : '표시할 데이터 통계가 없습니다.' }}
            </p>
          </section>

          <section class="panel panel--compact">
            <div class="panel__header">
              <div>
                <h2>파일 백업/복구</h2>
              </div>
            </div>
            <div class="admin-data-upload-row">
              <button
                class="button button--secondary"
                type="button"
                :disabled="state.downloadingDataBackup || state.dataManagement?.busy"
                @click="handleDownloadDataBackup"
              >
                {{ state.downloadingDataBackup ? '백업 파일 준비 중...' : '현재 데이터 파일로 다운로드' }}
              </button>
              <label class="field admin-data-upload-field">
                <span class="field__label">복구할 SQL 파일</span>
                <input
                  type="file"
                  accept=".sql"
                  :disabled="state.restoringUploadedBackup || state.dataManagement?.busy"
                  @change="handleRestoreUploadSelection"
                />
              </label>
              <button
                class="button button--ghost"
                type="button"
                :disabled="!state.restoreUploadFile || state.restoringUploadedBackup || state.dataManagement?.busy"
                @click="handleRestoreUploadedBackup"
              >
                {{ state.restoringUploadedBackup ? '업로드 복구 중...' : '업로드 파일로 복구' }}
              </button>
            </div>
            <p v-if="state.restoreUploadFile" class="field__hint">
              선택한 파일: {{ state.restoreUploadFile.name }}
            </p>
          </section>

          <section class="panel panel--compact">
            <div class="panel__header">
              <div>
                <h2>수동 백업</h2>
              </div>
              <div class="admin-data-status">
                <span v-if="state.dataManagement?.busy" class="entry-type-pill entry-type-pill--expense">
                  {{ state.dataManagement?.runningOperation === 'restore' ? '복구 진행 중' : '백업 진행 중' }}
                </span>
                <button
                  class="button button--primary"
                  type="button"
                  :disabled="state.creatingDataBackup || state.loadingDataManagement || state.dataManagement?.busy"
                  @click="handleCreateDataBackup"
                >
                  {{ state.creatingDataBackup ? '백업 생성 중...' : '지금 백업하기' }}
                </button>
              </div>
            </div>
          </section>

          <section class="panel panel--compact">
            <div class="panel__header">
              <div>
                <h2>백업 목록</h2>
              </div>
            </div>
            <div v-if="state.dataManagement?.backupsError" class="feedback feedback--error">
              {{ state.dataManagement.backupsError }}
            </div>
            <div class="sheet-table-wrap">
              <table class="sheet-table">
                <thead>
                  <tr>
                    <th>파일명</th>
                    <th>수정 시각</th>
                    <th>크기</th>
                    <th>관리</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!(state.dataManagement?.backups?.length)">
                    <td colspan="4" class="sheet-table__empty">
                      {{ state.loadingDataManagement ? '백업 목록을 불러오는 중입니다.' : '표시할 백업 파일이 없습니다.' }}
                    </td>
                  </tr>
                  <tr v-for="backup in state.dataManagement?.backups ?? []" :key="backup.fileName">
                    <td>{{ backup.fileName }}</td>
                    <td>{{ formatDateTime(backup.modifiedAt) }}</td>
                    <td>{{ formatFileSize(backup.sizeBytes) }}</td>
                    <td>
                      <button
                        class="button button--ghost"
                        type="button"
                        :disabled="state.restoringBackupFile === backup.fileName || state.dataManagement?.busy"
                        @click="handleRestoreDataBackup(backup)"
                      >
                        {{ state.restoringBackupFile === backup.fileName ? '복구 중...' : '이 시점으로 복구' }}
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section class="panel panel--compact">
            <div class="panel__header">
              <div>
                <h2>MinIO 파일 백업</h2>
              </div>
              <div class="admin-data-status">
                <span v-if="state.dataManagement?.minioStorage" class="field__hint">
                  버킷 {{ state.dataManagement.minioStorage.bucketName || '-' }} · 파일 {{ state.dataManagement.minioStorage.objectCount ?? 0 }}개 · {{ formatFileSize(state.dataManagement.minioStorage.totalSizeBytes ?? 0) }}
                </span>
                <button
                  class="button button--primary"
                  type="button"
                  :disabled="state.creatingMinioBackup || state.loadingDataManagement || state.dataManagement?.busy"
                  @click="handleCreateMinioBackup"
                >
                  {{ state.creatingMinioBackup ? 'MinIO 백업 생성 중...' : '지금 MinIO 백업하기' }}
                </button>
              </div>
            </div>
            <div v-if="state.dataManagement?.minioStorage?.errorMessage" class="feedback feedback--error">
              {{ state.dataManagement.minioStorage.errorMessage }}
            </div>
            <div v-if="state.dataManagement?.minioBackupsError" class="feedback feedback--error">
              {{ state.dataManagement.minioBackupsError }}
            </div>
            <div class="sheet-table-wrap">
              <table class="sheet-table">
                <thead>
                  <tr>
                    <th>파일명</th>
                    <th>수정 시각</th>
                    <th>크기</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-if="!(state.dataManagement?.minioBackups?.length)">
                    <td colspan="3" class="sheet-table__empty">
                      {{ state.loadingDataManagement ? 'MinIO 백업 목록을 불러오는 중입니다.' : '표시할 MinIO 백업 파일이 없습니다.' }}
                    </td>
                  </tr>
                  <tr v-for="backup in state.dataManagement?.minioBackups ?? []" :key="`minio-${backup.fileName}`">
                    <td>{{ backup.fileName }}</td>
                    <td>{{ formatDateTime(backup.modifiedAt) }}</td>
                    <td>{{ formatFileSize(backup.sizeBytes) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </div>

    <template v-if="state.adminAccessVerified">
      <div v-if="state.errorMessage" class="feedback feedback--error">{{ state.errorMessage }}</div>

      <section class="panel">
        <div class="panel__header">
          <div>
            <h2>관리자 페이지</h2>
          </div>
          <div class="admin-toolbar">
            <button class="button button--ghost" type="button" :disabled="state.loading" @click="openDataManagement">
              데이터 백업/복구
            </button>
            <button class="button button--ghost" type="button" :disabled="state.loading" @click="loadDashboard">
              {{ state.loading ? '불러오는 중...' : '새로고침' }}
            </button>
          </div>
        </div>
      </section>

      <section class="summary-grid">
        <article v-for="card in summaryCards" :key="card.key" class="summary-card">
          <span>{{ card.label }}</span>
          <strong>{{ state.summary?.[card.key] ?? 0 }}</strong>
        </article>
      </section>

      <section class="admin-command-center">
        <div class="admin-command-center__header">
          <div>
            <span class="admin-command-center__eyebrow">Admin Control Hub</span>
            <h2>관리 기능 요약 대시보드</h2>
          </div>
          <div class="admin-toolbar">
            <button class="button button--ghost" type="button" :disabled="state.loading" @click="loadDashboard">
              {{ state.loading ? '불러오는 중...' : '요약 새로고침' }}
            </button>
          </div>
        </div>
        <div class="admin-command-grid">
          <article
            v-for="panel in adminPanelCards"
            :key="panel.key"
            class="admin-command-card"
            :class="{ 'is-active': state.activeAdminPanel === panel.key }"
          >
            <span>{{ panel.eyebrow }}</span>
            <strong>{{ panel.title }}</strong>
            <div class="admin-command-card__meta">
              <b>{{ panel.metric }}</b>
            </div>
            <button class="button button--primary" type="button" @click="openAdminPanel(panel.key)">
              {{ state.activeAdminPanel === panel.key ? '닫기' : '열기' }}
            </button>
          </article>
        </div>
      </section>

      <div v-if="state.opsControlModalOpen" class="travel-modal admin-ops-modal" @keydown.esc="closeOpsControlModal">
        <div class="travel-modal__dialog admin-ops-modal__dialog">
          <div class="travel-modal__header admin-ops-modal__header">
            <div>
              <span class="admin-command-center__eyebrow">AI / Server</span>
              <h2>AI 및 서버 제어판</h2>
            </div>
            <button class="button button--ghost" type="button" @click="closeOpsControlModal">닫기</button>
          </div>

          <div class="travel-modal__body admin-ops-modal__body">
            <div v-if="state.opsControlError" class="feedback feedback--error" role="alert">{{ state.opsControlError }}</div>
            <div v-if="state.opsControlMessage" class="feedback feedback--success" role="status" aria-live="polite">{{ state.opsControlMessage }}</div>

            <div id="admin-ops-tabs" class="admin-ops-tabs">
              <div class="admin-ops-tabs__buttons" role="group" aria-label="AI 및 서버 제어판 기능 선택">
                <button type="button" :class="['button', state.opsControlModalView === 'ai' ? 'button--primary' : 'button--secondary']" :aria-pressed="state.opsControlModalView === 'ai' ? 'true' : 'false'" @click="selectOpsControlModalView('ai')">AI 연결</button>
                <button type="button" :class="['button', state.opsControlModalView === 'status' ? 'button--primary' : 'button--secondary']" :aria-pressed="state.opsControlModalView === 'status' ? 'true' : 'false'" @click="selectOpsControlModalView('status')">서버 상태</button>
                <button type="button" :class="['button', state.opsControlModalView === 'image-concurrency' ? 'button--primary' : 'button--secondary']" :aria-pressed="state.opsControlModalView === 'image-concurrency' ? 'true' : 'false'" @click="selectOpsControlModalView('image-concurrency')">이미지 분석 동시 수 설정</button>
              </div>
              <span v-if="state.opsControlCheckedAt" class="admin-ops-tabs__checked">최근 점검 {{ formatOpsControlCheckedAt(state.opsControlCheckedAt) }}</span>
            </div>

            <button v-if="state.opsControlModalView === 'status' || state.opsControlModalView === 'image-concurrency'" type="button" class="button button--ghost admin-ops-tabs__back" data-modal-back @click="selectOpsControlModalView('ai')">이전 화면</button>

            <AdminAiConfigPanel
              ref="aiConfigPanel"
              v-show="state.opsControlModalView === 'ai'"
              :snapshot="state.opsControl"
              :loading="state.loadingOpsControl"
              @saved="handleAiConfigSaved"
              @close-confirmed="finishCloseOpsControlModal"
              @access-denied="handleAiConfigAccessDenied"
              @reload="loadOpsControl"
            />

            <AdminImageAnalysisConcurrency v-if="state.opsControlModalView === 'image-concurrency'" />

            <section v-if="state.opsControlModalView === 'status'" class="admin-ops-panel">
              <div class="panel__header">
                <div>
                  <h3>서버 상태 확인</h3>
                </div>
                <button class="button button--primary" type="button" :disabled="state.loadingOpsControl" @click="handleCheckAiServerStatus">
                  {{ state.loadingOpsControl ? '테스트 중...' : '테스트 연결' }}
                </button>
              </div>
              <p v-if="state.opsControlCheckedAt" class="field__hint">최근 점검: {{ formatOpsControlCheckedAt(state.opsControlCheckedAt) }}</p>
              <p v-if="state.opsControl?.persistenceMessage" class="field__hint">설정 저장소: {{ state.opsControl.persistenceMessage }}</p>
              <div class="summary-grid admin-ops-status-grid">
                <article class="summary-card admin-ops-status-card">
                  <span class="admin-ops-status-card__label">AI 기능</span>
                  <strong class="admin-ops-status-card__value">{{ state.opsControl?.ai?.enabled ? '켜짐' : '꺼짐' }}</strong>
                  <small class="admin-ops-status-card__hint">가계부, 이미지/OCR, 엑셀 추출, 일기 도움(진하게 전용 포함) 기능별 서버를 별도 점검합니다.</small>
                </article>
                <article class="summary-card admin-ops-status-card">
                  <span class="admin-ops-status-card__label">AI 서버 연결</span>
                  <strong class="admin-ops-status-card__value">{{ reachableAiFeatureCount() }} / {{ usedAiFeatureCount() }} 정상</strong>
                  <small class="admin-ops-status-card__hint">가계부: {{ aiFeatureServerStateLabel('ledger') }}<br>이미지/OCR: {{ aiFeatureServerStateLabel('image') }}<br>엑셀: {{ aiFeatureServerStateLabel('excel') }}<br>일기 도움: {{ aiFeatureServerStateLabel('diary') }}<br>진하게 전용: {{ aiFeatureServerStateLabel('diary-intense') }}</small>
                </article>
                <article class="summary-card admin-ops-status-card">
                  <span class="admin-ops-status-card__label">DB 서버</span>
                  <strong class="admin-ops-status-card__value">{{ state.opsControl?.dataServer?.databaseReachable ? '정상' : '확인 필요' }}</strong>
                  <small class="admin-ops-status-card__hint">{{ state.opsControl?.dataServer?.databaseHost || '-' }}</small>
                </article>
                <article class="summary-card admin-ops-status-card">
                  <span class="admin-ops-status-card__label">MinIO 여유</span>
                  <strong class="admin-ops-status-card__value">{{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.remainingBytes || 0) }}</strong>
                  <small class="admin-ops-status-card__hint">{{ formatPercent(state.opsControl?.dataServer?.minioStorage?.usedPercent || 0) }} 사용</small>
                </article>
              </div>
              <div class="admin-ai-feature-status-grid admin-ai-feature-status-grid--probe">
                <article v-for="feature in AI_FEATURE_KEYS" :key="feature" class="admin-ai-feature-status-card">
                  <span>{{ aiFeatureLabel(feature) }}</span>
                  <strong>{{ aiFeatureServerStateLabel(feature) }}</strong>
                  <!-- The server reports its global default address for a switched-off feature, so show none of it. -->
                  <template v-if="isAiFeatureOff(feature)">
                    <small>-</small>
                    <small>사용하지 않는 연결입니다.</small>
                  </template>
                  <template v-else>
                    <small>{{ aiFeatureProviderLabel(feature) }} · {{ aiFeatureConfigFor(feature)?.model || '모델 미설정' }}</small>
                    <small>{{ aiFeatureServerStatusFor(feature)?.baseUrl || aiFeatureConfigFor(feature)?.baseUrl || '서버 주소 미설정' }}</small>
                    <small>{{ aiFeatureServerStatusFor(feature)?.message || '테스트 연결 전' }}</small>
                  </template>
                </article>
              </div>

              <div class="sheet-table-wrap">
                <table class="sheet-table">
                  <thead>
                    <tr>
                      <th>대상</th>
                      <th>상태</th>
                      <th>연결 정보</th>
                      <th>측정값</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="feature in AI_FEATURE_KEYS" :key="feature">
                      <td>{{ aiFeatureLabel(feature) }} 서버</td>
                      <td>{{ aiFeatureServerStateLabel(feature) }}</td>
                      <template v-if="isAiFeatureOff(feature)">
                        <td>-</td>
                        <td>-</td>
                      </template>
                      <template v-else>
                        <td>{{ aiFeatureServerStatusFor(feature)?.baseUrl || aiFeatureConfigFor(feature)?.baseUrl || '-' }} {{ aiFeatureServerStatusFor(feature)?.modelsPath || aiFeatureConfigFor(feature)?.modelsPath || '' }}</td>
                        <td>{{ aiFeatureServerStatusFor(feature)?.latencyMillis || 0 }} ms / {{ formatAiServerModelList(aiFeatureServerStatusFor(feature)?.models) }}</td>
                      </template>
                    </tr>
                    <tr>
                      <td>DB 서버</td>
                      <td>{{ state.opsControl?.dataServer?.databaseReachable ? '정상' : '확인 필요' }}</td>
                      <td>{{ state.opsControl?.dataServer?.databaseProduct || '-' }} @ {{ state.opsControl?.dataServer?.databaseHost || '-' }}</td>
                      <td>{{ state.opsControl?.dataServer?.databaseMessage || '-' }}</td>
                    </tr>
                    <tr>
                      <td>MinIO 스토리지</td>
                      <td>{{ state.opsControl?.dataServer?.minioStorage?.available ? '정상' : '확인 필요' }}</td>
                      <td>버킷 {{ state.opsControl?.dataServer?.minioStorage?.bucketName || '-' }}, 객체 {{ state.opsControl?.dataServer?.minioStorage?.objectCount || 0 }}개</td>
                      <td>{{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.totalSizeBytes || 0) }} 사용</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>

          </div>
        </div>
      </div>

      <div v-if="state.supportModalOpen" class="travel-modal admin-support-modal" @keydown.esc="closeSupportModal">
        <div class="travel-modal__dialog admin-support-modal__dialog">
          <div class="travel-modal__header admin-support-modal__header">
            <div>
              <span class="admin-command-center__eyebrow">Support</span>
              <h2>문의 관리</h2>
            </div>
            <button class="button button--ghost" type="button" @click="closeSupportModal">닫기</button>
          </div>

          <div class="travel-modal__body admin-support-modal__body">
            <div v-if="state.errorMessage" class="feedback feedback--error">{{ state.errorMessage }}</div>
            <div class="admin-support-tabs" role="tablist" aria-label="문의 상태 필터">
              <button
                v-for="tab in supportTabOptions"
                :key="tab.key"
                type="button"
                :class="['admin-support-tab', { 'is-active': state.supportTab === tab.key }]"
                @click="setSupportTab(tab.key)"
              >
                <strong>{{ tab.label }}</strong>
                <span>{{ tab.count }}건</span>
              </button>
            </div>

            <div class="admin-support-workspace">
              <section class="admin-support-list-panel">
                <div class="panel__header admin-support-list-panel__header">
                  <div>
                    <h3>{{ supportTabOptions.find((tab) => tab.key === state.supportTab)?.label || '문의' }}</h3>
                  </div>
                  <button class="button button--ghost" type="button" :disabled="state.loading" @click="loadDashboard">
                    {{ state.loading ? '새로고침 중...' : '새로고침' }}
                  </button>
                </div>
                <div class="admin-support-list">
                  <button
                    v-for="inquiry in pagedSupportInquiries"
                    :key="inquiry.id"
                    type="button"
                    :class="['admin-support-row', { 'is-selected': inquiry.id === state.selectedSupportInquiryId }]"
                    @click="selectSupportInquiry(inquiry)"
                  >
                    <span class="admin-support-row__meta">
                      <b>{{ inquiry.senderDisplayName }} ({{ inquiry.senderLoginId }})</b>
                      <small>{{ formatDateTime(inquiry.createdAt) }}</small>
                    </span>
                    <strong>{{ inquiry.title }}</strong>
                    <span class="admin-support-row__footer">
                      <span :class="['entry-type-pill', inquiry.status === 'ANSWERED' ? 'entry-type-pill--income' : inquiry.status === 'IN_PROGRESS' ? 'entry-type-pill--neutral' : 'entry-type-pill--expense']">
                        {{ inquiryStatusLabel[inquiry.status] ?? inquiry.status }}
                      </span>
                      <small>{{ inquiry.attachmentFileName ? '첨부 있음' : '첨부 없음' }}</small>
                    </span>
                  </button>
                  <p v-if="!pagedSupportInquiries.length" class="panel__empty">현재 탭에 표시할 문의가 없습니다.</p>
                </div>
                <div class="panel__actions admin-support-pagination">
                  <button
                    class="button button--ghost"
                    type="button"
                    :disabled="currentSupportPage <= 0"
                    @click="state.supportPages[state.supportTab] = currentSupportPage - 1"
                  >
                    이전
                  </button>
                  <span>{{ currentSupportPage + 1 }} / {{ supportPageCount }}</span>
                  <button
                    class="button button--ghost"
                    type="button"
                    :disabled="currentSupportPage + 1 >= supportPageCount"
                    @click="state.supportPages[state.supportTab] = currentSupportPage + 1"
                  >
                    다음
                  </button>
                </div>
              </section>

              <section class="admin-support-detail-panel">
                <template v-if="selectedSupportInquiry">
                  <div class="support-inquiry-card admin-support-detail-card">
                    <div class="support-inquiry-meta">
                      <strong>{{ selectedSupportInquiry.title }}</strong>
                      <span :class="['entry-type-pill', selectedSupportInquiry.status === 'ANSWERED' ? 'entry-type-pill--income' : selectedSupportInquiry.status === 'IN_PROGRESS' ? 'entry-type-pill--neutral' : 'entry-type-pill--expense']">
                        {{ inquiryStatusLabel[selectedSupportInquiry.status] ?? selectedSupportInquiry.status }}
                      </span>
                    </div>
                    <small>{{ selectedSupportInquiry.senderDisplayName }} ({{ selectedSupportInquiry.senderLoginId }}) · {{ formatDateTime(selectedSupportInquiry.createdAt) }}</small>
                    <p class="support-inquiry-content">{{ selectedSupportInquiry.content }}</p>
                    <div v-if="selectedSupportInquiry.attachmentUrl" class="support-inquiry-attachment admin-support-attachment">
                      <a class="button button--ghost" :href="selectedSupportInquiry.attachmentUrl" target="_blank" rel="noreferrer">
                        첨부 파일 보기
                      </a>
                      <img
                        v-if="selectedSupportInquiry.attachmentContentType?.startsWith('image/')"
                        :src="buildThumbnailUrl(selectedSupportInquiry.attachmentUrl)"
                        :alt="selectedSupportInquiry.attachmentFileName || selectedSupportInquiry.title"
                        loading="eager"
                        fetchpriority="high"
                        decoding="async"
                        class="support-inquiry-preview admin-support-preview"
                      />
                    </div>
                  </div>

                  <div class="support-inquiry-card admin-support-reply-card">
                    <div class="support-inquiry-reply__header">
                      <strong>답변 및 처리</strong>
                    </div>
                    <textarea
                      v-model="state.supportReplyContent"
                      rows="8"
                      placeholder="사용자에게 전달할 답변을 입력하세요."
                      :disabled="state.savingReply || state.mutatingInquiryId === selectedSupportInquiry.id"
                    />
                    <div class="support-inquiry-actions admin-support-actions">
                      <button
                        v-if="selectedSupportInquiry.status === 'PENDING' && !selectedSupportInquiry.archived"
                        class="button button--secondary"
                        type="button"
                        :disabled="state.mutatingInquiryId === selectedSupportInquiry.id"
                        @click="handleUpdateSupportStatus(selectedSupportInquiry, 'IN_PROGRESS')"
                      >
                        처리중으로 이동
                      </button>
                      <button
                        v-if="selectedSupportInquiry.status === 'IN_PROGRESS' && !selectedSupportInquiry.archived"
                        class="button button--ghost"
                        type="button"
                        :disabled="state.mutatingInquiryId === selectedSupportInquiry.id"
                        @click="handleUpdateSupportStatus(selectedSupportInquiry, 'PENDING')"
                      >
                        미확인으로 되돌리기
                      </button>
                      <button
                        v-if="selectedSupportInquiry.archived || selectedSupportInquiry.status === 'ANSWERED'"
                        class="button button--secondary"
                        type="button"
                        :disabled="state.mutatingInquiryId === selectedSupportInquiry.id"
                        @click="handleUpdateSupportStatus(selectedSupportInquiry, 'IN_PROGRESS')"
                      >
                        처리중으로 되돌리기
                      </button>
                      <button
                        class="button button--ghost"
                        type="button"
                        :disabled="state.mutatingInquiryId === selectedSupportInquiry.id"
                        @click="handleArchiveToggle(selectedSupportInquiry, true)"
                      >
                        완료 보관
                      </button>
                      <button
                        v-if="selectedSupportInquiry.archived"
                        class="button button--danger"
                        type="button"
                        :disabled="state.mutatingInquiryId === selectedSupportInquiry.id"
                        @click="handleDeleteSupportInquiry(selectedSupportInquiry)"
                      >
                        삭제
                      </button>
                      <button
                        class="button button--primary"
                        type="button"
                        :disabled="state.savingReply"
                        @click="handleReplySupportInquiry"
                      >
                        {{ state.savingReply ? '저장 중...' : selectedSupportInquiry.replyContent ? '답변 저장' : '답변 등록' }}
                      </button>
                    </div>
                  </div>
                </template>
                <p v-else class="panel__empty">왼쪽 목록에서 처리할 문의를 선택하세요.</p>
              </section>
            </div>
          </div>
        </div>
      </div>

      <div v-if="state.accessModalOpen" class="travel-modal admin-access-control-modal" @keydown.esc="closeAccessModal">
        <div class="travel-modal__dialog admin-access-control-modal__dialog">
          <div class="travel-modal__header admin-access-control-modal__header">
            <div>
              <span class="admin-command-center__eyebrow">Access / Users</span>
              <h2>접근 및 사용자 관리</h2>
            </div>
            <button class="button button--ghost" type="button" @click="closeAccessModal">닫기</button>
          </div>

          <div class="travel-modal__body admin-access-control-modal__body">
            <div v-if="state.errorMessage" class="feedback feedback--error">{{ state.errorMessage }}</div>
            <div v-if="state.inviteManager.feedbackMessage && state.accessModalView === 'invite'" class="feedback feedback--success">{{ state.inviteManager.feedbackMessage }}</div>
            <div v-if="state.inviteManager.errorMessage && state.accessModalView === 'invite'" class="feedback feedback--error">{{ state.inviteManager.errorMessage }}</div>

            <div class="admin-access-control-nav" aria-label="접근 및 사용자 관리 기능 선택">
              <button
                v-for="option in accessModalOptions"
                :key="option.key"
                type="button"
                :disabled="state.promotion.busy"
                :class="['admin-access-control-card', { 'is-active': state.accessModalView === option.key }]"
                @click="selectAccessModalView(option.key)"
              >
                <strong>{{ option.label }}</strong>
                <span>{{ option.countLabel ?? `${option.count}건` }}</span>
              </button>
            </div>

            <section v-if="state.accessModalView === 'invite'" class="admin-access-control-panel admin-access-control-panel--invite">
              <div class="admin-access-invite-grid">
                <InviteAccessPanel
                  :expires-in-hours="state.inviteManager.expiresInHours"
                  :generated-link="state.inviteManager.generatedLink"
                  :generated-expires-at="state.inviteManager.generatedExpiresAt"
                  :is-creating="state.creatingInvite"
                  :feedback-message="state.inviteManager.feedbackMessage"
                  :error-message="state.inviteManager.errorMessage"
                  @change-expiry="state.inviteManager.expiresInHours = $event"
                  @create-invite="handleCreateInvite"
                  @copy-invite="copyInviteLink"
                />
                <div class="support-inquiry-card admin-access-recent-card">
                  <div class="support-inquiry-reply__header">
                    <strong>최근 초대 링크 상태</strong>
                  </div>
                  <div class="sheet-table-wrap">
                    <table class="sheet-table">
                      <thead>
                        <tr>
                          <th>생성 시각</th>
                          <th>생성자</th>
                          <th>만료 시각</th>
                          <th>상태</th>
                          <th>사용자</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-if="!pagedInvites.length">
                          <td colspan="5" class="sheet-table__empty">초대 링크 기록이 없습니다.</td>
                        </tr>
                        <tr v-for="invite in pagedInvites" :key="invite.id">
                          <td>{{ formatDateTime(invite.createdAt) }}</td>
                          <td>
                            <template v-if="invite.createdByLoginId">{{ invite.createdByDisplayName }} ({{ invite.createdByLoginId }})</template>
                            <template v-else>탈퇴한 사용자</template>
                          </td>
                          <td>{{ formatDateTime(invite.expiresAt) }}</td>
                          <td>{{ inviteStatusLabel[invite.status] ?? invite.status }}</td>
                          <td>
                            <template v-if="invite.usedByLoginId">
                              {{ invite.usedByDisplayName }} ({{ invite.usedByLoginId }})
                            </template>
                            <template v-else>-</template>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div class="panel__actions admin-access-pagination">
                    <button class="button button--ghost" type="button" :disabled="state.invitePage <= 0" @click="state.invitePage -= 1">이전</button>
                    <span>{{ state.invitePage + 1 }} / {{ invitePageCount }}</span>
                    <button class="button button--ghost" type="button" :disabled="state.invitePage + 1 >= invitePageCount" @click="state.invitePage += 1">다음</button>
                  </div>
                </div>
              </div>
            </section>

            <section v-else-if="state.accessModalView === 'registration'" class="admin-access-control-panel">
              <div class="support-inquiry-card">
                <div class="panel__header">
                  <div>
                    <h3>가입 정책</h3>
                  </div>
                  <span :class="['entry-type-pill', state.registrationPolicy?.publicRegistrationEnabled ? 'entry-type-pill--income' : 'entry-type-pill--expense']">
                    {{ state.registrationPolicy?.publicRegistrationEnabled ? '공개 가입' : '초대 전용' }}
                  </span>
                </div>
                <p v-if="state.loadingRegistrationPolicy" class="form-hint">가입 정책을 불러오는 중입니다...</p>
                <template v-else>
                  <p class="form-hint">공개 가입을 끄면 관리자 초대 링크로만 가입할 수 있습니다. 이미 생성한 초대 링크와 기존 계정에는 영향을 주지 않습니다.</p>
                  <label class="field field--inline">
                    <input v-model="state.registrationPolicyForm.publicRegistrationEnabled" type="checkbox" :disabled="state.savingRegistrationPolicy" />
                    <span class="field__label">공개 회원가입 허용</span>
                  </label>
                  <p v-if="state.registrationPolicy?.socialLoginProviders?.includes('KAKAO')" class="form-hint" role="status">카카오 로그인 설정이 감지되었습니다. 공개 가입을 켜면 카카오 신규 가입을 받을 수 있습니다. 기존 연결 계정은 공개 가입을 꺼도 로그인할 수 있습니다. 실제 카카오 인증 성공 여부는 별도 검증이 필요합니다.</p>
                  <p v-else class="form-hint" role="status">카카오 로그인은 비활성 상태이거나 연결 설정이 누락되었습니다. 서버의 APP_AUTH_KAKAO_ENABLED, REST API 키, Redirect URI, 프런트엔드 주소를 확인해 주세요. 키 값은 이 화면에 표시하지 않습니다.</p>
                  <div class="panel__actions">
                    <button class="button button--primary" type="button" :disabled="state.savingRegistrationPolicy" @click="handleSaveRegistrationPolicy">
                      {{ state.savingRegistrationPolicy ? '저장 중...' : '가입 정책 저장' }}
                    </button>
                  </div>
                  <p v-if="state.registrationPolicyMessage" class="feedback feedback--success" role="status">{{ state.registrationPolicyMessage }}</p>
                </template>
              </div>
              <div class="support-inquiry-card admin-login-map-preview-card">
                <div class="panel__header">
                  <div>
                    <h3>로그인 화면 여행 지도</h3>
                    <p class="form-hint">기존 공개 지도 공유 링크 중 하나를 로그인 전 미리보기로 연결합니다.</p>
                  </div>
                  <span :class="['entry-type-pill', state.loginMapPreview?.enabled ? 'entry-type-pill--income' : 'entry-type-pill--expense']">
                    {{ state.loginMapPreview?.enabled ? '표시 중' : state.loginMapPreview?.configured ? '연결됨 · 숨김' : '미설정' }}
                  </span>
                </div>
                <p v-if="state.loadingLoginMapPreview" class="form-hint">공개 지도 설정을 불러오는 중입니다...</p>
                <template v-else>
                  <p class="form-hint admin-login-map-preview-card__warning">
                    로그인 화면은 누구나 볼 수 있습니다. 미리보기에는 선택한 공유 범위의 경로가 표시되며, 사진·장소명·날짜·사용자 정보는 보내지 않고 좌표는 약 100m 단위로 반올림합니다. 원본 공유 링크도 별도로 계속 유효해 링크 방문자는 상세 공유 지도를 볼 수 있으니, 공유 링크를 만들 때 집·숙소 등 민감한 경로를 제외했는지 확인하세요.
                  </p>
                  <label class="field field--inline">
                    <input v-model="state.loginMapPreviewForm.enabled" type="checkbox" :disabled="state.savingLoginMapPreview" />
                    <span class="field__label">로그인 화면에 지도 표시</span>
                  </label>
                  <label class="field">
                    <span class="field__label">여행 지도 공유 링크 또는 토큰</span>
                    <input
                      v-model="state.loginMapPreviewForm.shareLinkOrToken"
                      type="text"
                      autocomplete="off"
                      autocapitalize="off"
                      spellcheck="false"
                      placeholder="여행 지도 공유 링크를 붙여넣기 (선택 시 교체)"
                      :disabled="state.savingLoginMapPreview"
                    />
                  </label>
                  <p class="form-hint">링크는 여행 &gt; 내 지도에서 공개 범위를 확인해 만든 공유 링크를 붙여넣으세요. 저장 후 토큰은 다시 화면에 표시되지 않습니다.</p>
                  <div class="panel__actions">
                    <button class="button button--primary" type="button" :disabled="state.savingLoginMapPreview" @click="handleSaveLoginMapPreview">
                      {{ state.savingLoginMapPreview ? '저장 중...' : '지도 미리보기 저장' }}
                    </button>
                    <button class="button button--ghost" type="button" :disabled="state.savingLoginMapPreview || !state.loginMapPreview?.configured" @click="handleClearLoginMapPreview">
                      링크 해제
                    </button>
                  </div>
                  <p v-if="state.loginMapPreviewMessage" class="feedback feedback--success" role="status">{{ state.loginMapPreviewMessage }}</p>
                </template>
              </div>
            </section>

            <AdminWithdrawalMonitor v-else-if="state.accessModalView === 'withdrawal' && state.registrationPolicy?.withdrawalRecoveryAvailable" />

            <section v-else-if="state.accessModalView === 'blocked'" class="admin-access-control-panel">
              <div class="panel__header">
                <div>
                  <h3>차단된 IP 조회</h3>
                </div>
              </div>
              <div class="sheet-table-wrap">
                <table class="sheet-table">
                  <thead>
                    <tr>
                      <th>IP</th>
                      <th>실패 횟수</th>
                      <th>차단 해제 예정</th>
                      <th>관리</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="!pagedBlockedIps.length">
                      <td colspan="4" class="sheet-table__empty">현재 차단된 IP가 없습니다.</td>
                    </tr>
                    <tr v-for="blockedIp in pagedBlockedIps" :key="blockedIp.clientIp">
                      <td>{{ blockedIp.clientIp }}</td>
                      <td>{{ blockedIp.failureCount }}회</td>
                      <td>{{ formatDateTime(blockedIp.lockedUntil) }}</td>
                      <td>
                        <button
                          class="button button--ghost"
                          type="button"
                          :disabled="state.unlockingIp === blockedIp.clientIp"
                          @click="handleUnlockIp(blockedIp.clientIp)"
                        >
                          {{ state.unlockingIp === blockedIp.clientIp ? '해제 중...' : '차단 해제' }}
                        </button>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="panel__actions admin-access-pagination">
                <button class="button button--ghost" type="button" :disabled="state.blockedIpPage <= 0" @click="state.blockedIpPage -= 1">이전</button>
                <span>{{ state.blockedIpPage + 1 }} / {{ blockedIpPageCount }}</span>
                <button class="button button--ghost" type="button" :disabled="state.blockedIpPage + 1 >= blockedIpPageCount" @click="state.blockedIpPage += 1">다음</button>
              </div>
            </section>

            <section v-else-if="state.accessModalView === 'logs'" class="admin-access-control-panel">
              <div class="panel__header">
                <div>
                  <h3>최근 로그인 기록</h3>
                  <p class="form-hint">미등록 아이디의 로그인 실패와 탈퇴자의 기록은 식별 정보를 익명화합니다. 별도의 차단 목록에는 IP가 일시적으로 저장되며, 차단은 24시간 유지됩니다.</p>
                </div>
                <button class="button button--ghost" type="button" :disabled="state.loadingLoginLogs" @click="loadLoginAuditLogs(state.loginLogPage.page || 0)">
                  {{ state.loadingLoginLogs ? '조회 중...' : '기록 새로고침' }}
                </button>
              </div>
              <div class="sheet-table-wrap">
                <table class="sheet-table">
                  <thead>
                    <tr>
                      <th>시각</th>
                      <th>상태</th>
                      <th>로그인 ID</th>
                      <th>표시 이름</th>
                      <th>IP</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="!state.recentLoginLogs.length">
                      <td colspan="5" class="sheet-table__empty">아직 기록된 로그인 로그가 없습니다.</td>
                    </tr>
                    <tr v-for="log in state.recentLoginLogs" :key="log.id">
                      <td>{{ formatDateTime(log.attemptedAt) }}</td>
                      <td>
                        <span :class="['entry-type-pill', log.success ? 'entry-type-pill--income' : 'entry-type-pill--expense']">
                          {{ loginStatusLabel[log.status] ?? log.status }}
                        </span>
                      </td>
                      <td>{{ log.loginId }}</td>
                      <td>{{ log.displayName || '-' }}</td>
                      <td>{{ log.clientIp }}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="panel__actions admin-access-pagination">
                <button
                  class="button button--ghost"
                  type="button"
                  :disabled="state.loadingLoginLogs || state.loginLogPage.page <= 0"
                  @click="loadLoginAuditLogs(state.loginLogPage.page - 1)"
                >
                  이전
                </button>
                <span>{{ state.loginLogPage.page + 1 }} / {{ Math.max(state.loginLogPage.totalPages, 1) }}</span>
                <button
                  class="button button--ghost"
                  type="button"
                  :disabled="state.loadingLoginLogs || state.loginLogPage.page + 1 >= Math.max(state.loginLogPage.totalPages, 1)"
                  @click="loadLoginAuditLogs(state.loginLogPage.page + 1)"
                >
                  다음
                </button>
              </div>
            </section>

            <section v-else-if="state.accessModalView === 'users'" class="admin-access-control-panel admin-access-control-panel--users">
              <div class="panel__header">
                <div>
                  <h3>사용자 상태</h3>
                </div>
              </div>
              <p v-if="state.promotion.message" class="feedback feedback--success" role="status">{{ state.promotion.message }}</p>
              <form v-if="state.promotion.target" class="support-inquiry-card stack-form" aria-labelledby="admin-promotion-title" @submit.prevent="submitPromotion" @keydown.esc.stop="cancelPromotion">
                <strong id="admin-promotion-title">{{ state.promotion.target.displayName }} ({{ state.promotion.target.loginId }})님을 관리자로 지정</strong>
                <p>관리자는 사용자와 서비스 설정, 백업·복원 등 관리 기능에 접근할 수 있습니다. 지정 후 현재 화면에서는 관리자 권한을 회수할 수 없습니다.</p>
                <label class="field field--inline">
                  <input v-model="state.promotion.acknowledged" type="checkbox" :disabled="state.promotion.busy" />
                  <span>대상 사용자와 관리자 권한 범위를 확인했습니다.</span>
                </label>
                <label class="field">
                  <span class="field__label">현재 관리자의 2차 비밀번호</span>
                  <input v-model.trim="state.promotion.secondaryPin" type="password" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="숫자 8자리" :disabled="state.promotion.busy" />
                </label>
                <p v-if="state.promotion.error" class="feedback feedback--error" role="alert">{{ state.promotion.error }}</p>
                <div class="panel__actions">
                  <button class="button button--ghost" type="button" :disabled="state.promotion.busy" @click="cancelPromotion">취소</button>
                  <button class="button button--primary" type="submit" :disabled="state.promotion.busy">{{ state.promotion.busy ? '지정 중...' : '관리자로 지정' }}</button>
                </div>
              </form>
              <div class="sheet-table-wrap">
                <table class="sheet-table">
                  <thead>
                    <tr>
                      <th>로그인 ID</th>
                      <th>이름</th>
                      <th>권한</th>
                      <th>상태</th>
                      <th>관리</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="!pagedUsers.length">
                      <td colspan="5" class="sheet-table__empty">사용자 정보가 없습니다.</td>
                    </tr>
                    <tr v-for="user in pagedUsers" :key="user.id">
                      <td>{{ user.loginId }}</td>
                      <td>{{ user.displayName }}</td>
                      <td>
                        <span :class="['entry-type-pill', user.admin ? 'entry-type-pill--income' : 'entry-type-pill--expense']">
                          {{ user.admin ? '관리자' : '일반 사용자' }}
                        </span>
                      </td>
                      <td>{{ user.active ? '활성' : '비활성' }}</td>
                      <td>
                        <template v-if="user.admin">-</template>
                        <div v-else class="panel__actions">
                          <button class="button button--ghost" type="button" :disabled="state.mutatingUserId !== null || state.promotion.busy" @click="toggleUserActive(user)">
                            {{ state.mutatingUserId === user.id ? '처리 중...' : user.active ? '비활성화' : '활성화' }}
                          </button>
                          <button v-if="user.active" class="button button--ghost" type="button" :disabled="state.mutatingUserId !== null || state.promotion.busy" @click="openPromotion(user)">관리자 지정</button>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div class="panel__actions admin-access-pagination">
                <button class="button button--ghost" type="button" :disabled="state.userPage <= 0" @click="state.userPage -= 1">이전</button>
                <span>{{ state.userPage + 1 }} / {{ userPageCount }}</span>
                <button class="button button--ghost" type="button" :disabled="state.userPage + 1 >= userPageCount" @click="state.userPage += 1">다음</button>
              </div>
            </section>
          </div>
        </div>
      </div>

      <section v-if="!state.activeAdminPanel" class="panel admin-empty-state">
        <div>
          <strong>관리할 기능을 선택하세요.</strong>
        </div>
      </section>

      <template v-if="state.activeAdminPanel === 'ops'">
      <section class="panel admin-panel-section">
        <div class="panel__header">
          <div>
            <h2>AI 및 서버 제어판</h2>
          </div>
          <div class="admin-toolbar">
            <button class="button button--ghost" type="button" :disabled="state.loadingOpsControl" @click="loadOpsControl">
              {{ state.loadingOpsControl ? '점검 중...' : '상태 새로고침' }}
            </button>
          </div>
        </div>

        <div v-if="state.opsControlError" class="feedback feedback--error" role="alert">{{ state.opsControlError }}</div>
        <div v-if="state.opsControlMessage" class="feedback feedback--success" role="status" aria-live="polite">{{ state.opsControlMessage }}</div>
        <p v-if="state.opsControlCheckedAt" class="field__hint">최근 점검: {{ formatOpsControlCheckedAt(state.opsControlCheckedAt) }}</p>
        <p v-if="state.opsControl?.persistenceMessage" class="field__hint">설정 저장소: {{ state.opsControl.persistenceMessage }}</p>

        <div class="summary-grid">
          <article class="summary-card">
            <span>AI 기능</span>
            <strong>{{ state.opsControl?.ai?.enabled ? '켜짐' : '꺼짐' }}</strong>
            <small>가계부 AI: {{ aiFeatureServerStateLabel('ledger') }} · 이미지 OCR: {{ aiFeatureServerStateLabel('image') }}</small>
          </article>
          <article class="summary-card">
            <span>가계부 AI 서버</span>
            <strong>{{ state.opsControl?.aiServer?.reachable ? '정상' : '확인 필요' }}</strong>
            <small>{{ state.opsControl?.aiServer?.message || '-' }}</small>
          </article>
          <article class="summary-card">
            <span>DB 서버</span>
            <strong>{{ state.opsControl?.dataServer?.databaseReachable ? '정상' : '확인 필요' }}</strong>
            <small>{{ state.opsControl?.dataServer?.databaseHost || '-' }}</small>
          </article>
          <article class="summary-card">
            <span>데이터 스토리지 잔여</span>
            <strong>{{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.remainingBytes || 0) }}</strong>
            <small>
              {{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.totalSizeBytes || 0) }} / {{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.capacityBytes || 0) }} 사용
            </small>
          </article>
        </div>

        <form class="support-detail-grid" @submit.prevent="handleSaveDataControl">
          <div class="support-inquiry-card">
            <div class="support-inquiry-reply__header">
              <strong>데이터 서버 제어</strong>
            </div>
            <label class="field">
              <span class="field__label">스토리지 기준 용량(GB)</span>
              <input v-model.number="state.dataControlForm.minioStorageCapacityGb" type="number" min="0" max="1048576" step="1" />
            </label>
            <p class="form-hint">
              현재 사용량 {{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.totalSizeBytes || 0) }}, 남은 용량 {{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.remainingBytes || 0) }}입니다.
            </p>
            <div class="panel__actions">
              <button class="button button--primary" type="submit" :disabled="state.savingDataControl">
                {{ state.savingDataControl ? '저장 중...' : '스토리지 기준 저장' }}
              </button>
            </div>
          </div>

          <div class="support-inquiry-card">
            <div class="support-inquiry-reply__header">
              <strong>운영 참고</strong>
            </div>
            <p class="form-hint">
              백업, 여행 미디어, 드라이브 파일이 같은 버킷을 사용하면 이 기준값을 실제 서버 디스크/오브젝트 스토리지 한도에 맞춰 관리하세요.
            </p>
          </div>
        </form>
        <div class="sheet-table-wrap">
          <table class="sheet-table">
            <thead>
              <tr>
                <th>대상</th>
                <th>상태</th>
                <th>상세</th>
                <th>측정값</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>가계부 AI 서버</td>
                <td>{{ state.opsControl?.aiServer?.reachable ? '정상' : '확인 필요' }}</td>
                <td>{{ state.opsControl?.aiServer?.baseUrl || '-' }} {{ state.opsControl?.aiServer?.modelsPath || '' }}</td>
                <td>{{ state.opsControl?.aiServer?.latencyMillis || 0 }} ms / {{ state.opsControl?.aiServer?.models?.join(', ') || '모델 없음' }}</td>
              </tr>
              <tr>
                <td>DB 서버</td>
                <td>{{ state.opsControl?.dataServer?.databaseReachable ? '정상' : '확인 필요' }}</td>
                <td>{{ state.opsControl?.dataServer?.databaseProduct || '-' }} @ {{ state.opsControl?.dataServer?.databaseHost || '-' }}</td>
                <td>{{ state.opsControl?.dataServer?.databaseMessage || '-' }}</td>
              </tr>
              <tr>
                <td>MinIO 스토리지</td>
                <td>{{ state.opsControl?.dataServer?.minioStorage?.available ? '정상' : '확인 필요' }}</td>
                <td>버킷 {{ state.opsControl?.dataServer?.minioStorage?.bucketName || '-' }}, 객체 {{ state.opsControl?.dataServer?.minioStorage?.objectCount || 0 }}개</td>
                <td>{{ formatPercent(state.opsControl?.dataServer?.minioStorage?.usedPercent || 0) }} 사용, {{ formatFileSize(state.opsControl?.dataServer?.minioStorage?.remainingBytes || 0) }} 남음</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      </template>

    </template>
  </section>
</template>

<style scoped>
.admin-ops-tabs { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; min-width: 0; }
.admin-ops-tabs__buttons { display: flex; gap: 0.5rem; min-width: 0; max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; padding-bottom: 2px; }
.admin-ops-tabs__buttons .button { flex: 0 0 auto; min-height: 2.75rem; white-space: nowrap; }
.admin-ops-tabs__checked { font-size: 0.85rem; color: var(--modal-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--modal-text-soft, var(--text-soft)); }
.admin-ops-tabs__back { justify-self: start; min-height: 2.75rem; }
/* The selected tab must stay obvious in both themes; global button rules force their own colours. */
.admin-ops-tabs { --admin-tab-on: #ffffff; }
:global(:root[data-theme='toss'] .admin-ops-tabs) { --admin-tab-on: #06210f; }
/* A selected tab is filled by the shared button rule, whose light green is too pale for small text. */
html body .app-shell.app-shell :is(.admin-support-tab, .admin-access-control-card).is-active { --modal-accent: var(--interactive-contrast-bg, #3a5a40); --fern: var(--interactive-contrast-bg, #3a5a40); }
html body .app-shell.app-shell :is(.admin-support-tab, .admin-access-control-card).is-active :is(strong, span, small) { color: #ffffff !important; -webkit-text-fill-color: #ffffff !important; }
html body .app-shell #admin-ops-tabs .admin-ops-tabs__buttons .button[aria-pressed='true'] { background: var(--modal-accent, #047857) !important; border-color: var(--modal-accent, #047857) !important; color: var(--admin-tab-on) !important; -webkit-text-fill-color: var(--admin-tab-on) !important; }
@media (max-width: 47.99rem) {
  .admin-ops-tabs { flex-wrap: nowrap; flex-direction: column; align-items: stretch; }
  /* Wrap the tabs instead of hiding the last one behind a horizontal scroll. */
  .admin-ops-tabs__buttons { flex-wrap: wrap; overflow-x: visible; }
  /* Keep the title and close button on one short row so the content starts higher. */
  html body .app-shell .admin-ops-modal__header { display: flex; flex-direction: row; flex-wrap: nowrap; align-items: center; justify-content: space-between; gap: 0.75rem; padding-bottom: 0.5rem; text-align: left; }
  html body .app-shell .admin-ops-modal__header .admin-command-center__eyebrow { display: none; }
  html body .app-shell .admin-ops-modal__header h2 { margin: 0; font-size: 1.25rem; }
  html body .app-shell .admin-ops-modal__header .button { flex: 0 0 auto; min-height: 2.75rem; }
}
@media (max-width: 960px) {
  /* Keep the selected work area reachable even when the navigation has many cards. */
  .admin-access-control-nav {
    display: flex;
    flex: 0 0 auto;
    max-width: 100%;
    overflow-x: auto;
    overscroll-behavior-x: contain;
  }

  .admin-access-control-card {
    flex: 0 0 9rem;
    min-height: 4rem;
    padding: 0.65rem;
  }

  .admin-access-control-panel--users {
    align-content: start;
    grid-auto-rows: max-content;
    overflow-y: auto;
  }
}
</style>
