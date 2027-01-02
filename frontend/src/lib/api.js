import { createRequestCoordinator } from './requestCoordinator.js'
import { SECURITY_CHECK_ERROR_MESSAGE, fetchWithReadableError } from './networkError.js'
import { createUploadTransport } from './uploadTransport.js'

const API_BASE = '/api'
const CSRF_COOKIE_NAME = 'XSRF-TOKEN'
const CSRF_HEADER_NAME = 'X-XSRF-TOKEN'
const MAX_TRAVEL_MEDIA_FILE_SIZE = 15 * 1024 * 1024
const TRAVEL_MEDIA_PREPARATION_CONCURRENCY = 2
const TRAVEL_MEDIA_UPLOAD_CONCURRENCY = 5
const TRAVEL_THUMBNAIL_UPLOAD_CONCURRENCY = 4
let csrfTokenRequest = null

function getCookie(name) {
  return document.cookie
    .split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1) ?? ''
}

async function ensureCsrfToken() {
  const token = decodeURIComponent(getCookie(CSRF_COOKIE_NAME))
  if (token) {
    return token
  }
  // Parallel image requests must not race to replace the CSRF cookie.
  if (!csrfTokenRequest) csrfTokenRequest = fetchCsrfToken().finally(() => { csrfTokenRequest = null })
  return csrfTokenRequest
}

async function fetchCsrfToken() {
  let token = ''
  const response = await fetchWithReadableError(`${API_BASE}/auth/csrf`, {
    credentials: 'include',
  })

  if (!response.ok) {
    throw new Error(SECURITY_CHECK_ERROR_MESSAGE)
  }

  try {
    const body = await response.json()
    token = decodeURIComponent(getCookie(CSRF_COOKIE_NAME)) || body.token || ''
  } catch {
    token = decodeURIComponent(getCookie(CSRF_COOKIE_NAME))
  }

  if (!token) {
    throw new Error(SECURITY_CHECK_ERROR_MESSAGE)
  }

  return token
}

function buildUrl(path, params = {}) {
  const search = new URLSearchParams()

  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, value)
    }
  })

  const queryString = search.toString()
  return `${API_BASE}${path}${queryString ? `?${queryString}` : ''}`
}

function inferContentTypeFromFileName(fileName) {
  const normalizedName = String(fileName || '').trim().toLowerCase()
  if (normalizedName.endsWith('.jpg') || normalizedName.endsWith('.jpeg')) {
    return 'image/jpeg'
  }
  if (normalizedName.endsWith('.png')) {
    return 'image/png'
  }
  if (normalizedName.endsWith('.webp')) {
    return 'image/webp'
  }
  if (normalizedName.endsWith('.gif')) {
    return 'image/gif'
  }
  if (normalizedName.endsWith('.bmp')) {
    return 'image/bmp'
  }
  if (normalizedName.endsWith('.pdf')) {
    return 'application/pdf'
  }
  return 'application/octet-stream'
}

function resolveUploadContentType(file) {
  const declaredType = String(file?.type || '').trim().toLowerCase()
  if (declaredType) {
    return declaredType
  }
  return inferContentTypeFromFileName(file?.name)
}

function normalizeConcurrencyLimit(value, fallback = 1) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue) || numericValue < 1) {
    return fallback
  }
  return Math.max(1, Math.floor(numericValue))
}

function createLimiter(concurrency) {
  const limit = normalizeConcurrencyLimit(concurrency, 1)
  let active = 0
  const waiting = []

  // A released slot is handed straight to the next waiter, so a new caller
  // cannot take it in between and push the count over the limit.
  const release = () => {
    const next = waiting.shift()
    if (next) next()
    else active -= 1
  }

  return async function limited(task) {
    if (active >= limit) {
      await new Promise((resolve) => waiting.push(resolve))
    } else {
      active += 1
    }
    try {
      return await task()
    } finally {
      release()
    }
  }
}

// Shared limiters so several uploads (e.g. many small photo groups) can run
// together without exceeding the overall prepare / upload concurrency.
// One upload slot is one photo: its original first, then its small thumbnails together.
export function createTravelUploadScheduler({ prepareConcurrency = 2, uploadConcurrency = 5 } = {}) {
  return {
    prepare: createLimiter(prepareConcurrency),
    upload: createLimiter(uploadConcurrency),
  }
}

async function mapWithConcurrency(items, concurrency, worker) {
  const normalizedItems = Array.isArray(items) ? items : []
  if (!normalizedItems.length) {
    return []
  }

  const results = new Array(normalizedItems.length)
  const limit = Math.min(
    normalizedItems.length,
    normalizeConcurrencyLimit(concurrency, 1),
  )
  let nextIndex = 0
  let abortedError = null

  async function runWorker() {
    while (!abortedError) {
      const currentIndex = nextIndex
      nextIndex += 1

      if (currentIndex >= normalizedItems.length) {
        return
      }

      try {
        results[currentIndex] = await worker(normalizedItems[currentIndex], currentIndex)
      } catch (error) {
        abortedError = error
        throw error
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()))
  return results
}

async function performRequest(path, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const method = String(options.method || 'GET').toUpperCase()
  const needsCsrf = !['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)
  const csrfToken = needsCsrf ? await ensureCsrfToken() : ''
  const headers = {
    ...(!isFormData && options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(csrfToken ? { [CSRF_HEADER_NAME]: csrfToken } : {}),
    ...(options.headers ?? {}),
  }

  const { onUploadProgress, ...requestOptions } = options
  const send = onUploadProgress ? createUploadTransport(onUploadProgress) : fetchWithReadableError
  const response = await send(`${API_BASE}${path}`, {
    credentials: 'include',
    ...requestOptions,
    headers,
  })

  if (!response.ok) {
    let message = '서버 요청을 처리하지 못했습니다.'
    let details = null

    try {
      const body = await response.json()
      message = body.message ?? message
      details = body
    } catch {
      // Keep the generic message when the body is not JSON.
    }

    const error = new Error(message)
    error.status = response.status
    error.details = details
    throw error
  }

  if (response.status === 204) {
    return null
  }

  const text = await response.text()
  if (!text) {
    return null
  }

  return JSON.parse(text)
}

const request = createRequestCoordinator(performRequest)

export function requestRecordMap(path, options = {}) {
  return request(`/record-map${path}`, options)
}

export function fetchCurrentUser() {
  return request('/auth/me')
}

export function fetchKakaoLinkStatus() {
  return request('/auth/oauth/kakao/link', { cache: 'no-store' })
}

export function startKakaoAccountLink(secondaryPin) {
  return request('/auth/oauth/kakao/link/start', {
    method: 'POST',
    body: JSON.stringify({ secondaryPin }),
  })
}

export function requestProfileEmailVerification(email, secondaryPin) {
  return request('/auth/profile/email-verification', {
    method: 'POST',
    body: JSON.stringify({ email, secondaryPin }),
  })
}

export function previewAccountWithdrawal(secondaryPin) {
  return request('/privacy/withdrawal/preview', {
    method: 'POST',
    body: JSON.stringify({ secondaryPin }),
  })
}

export function startAccountWithdrawal(payload) {
  return request('/privacy/withdrawal', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function requestKakaoWithdrawalRecovery(email) {
  return request('/auth/withdrawal-recovery/request', { method: 'POST', body: JSON.stringify({ email }) })
}

export function previewKakaoWithdrawalRecovery(token, secondaryPin) {
  return request('/auth/withdrawal-recovery/preview', { method: 'POST', body: JSON.stringify({ token, secondaryPin }) })
}

export function startKakaoWithdrawalRecovery(token, withdrawal) {
  return request('/auth/withdrawal-recovery/start', { method: 'POST', body: JSON.stringify({ token, withdrawal }) })
}

export function login(payload) {
  return request('/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function logout() {
  return request('/auth/logout', {
    method: 'POST',
  })
}

export function createInvite(payload) {
  return request('/invites', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminDashboard() {
  return request('/admin/dashboard')
}

export function fetchAdminWithdrawalMonitor(page = 0) {
  return request(`/admin/withdrawal-monitor?page=${encodeURIComponent(page)}`)
}

export function fetchAdminWithdrawalTasks(requestId, page = 0) {
  return request(`/admin/withdrawal-monitor/${encodeURIComponent(requestId)}/tasks?page=${encodeURIComponent(page)}`)
}

export function fetchAdminWithdrawalEmbeddingStatus(requestId) {
  return request(`/admin/withdrawal-monitor/${encodeURIComponent(requestId)}/embedding-status`, { cache: 'no-store' })
}

export function retryAdminWithdrawalTask(requestId, taskId, secondaryPin) {
  return request(`/admin/withdrawal-monitor/${encodeURIComponent(requestId)}/tasks/${encodeURIComponent(taskId)}/retry`, {
    method: 'POST', body: JSON.stringify({ secondaryPin }),
  })
}

export function fetchAdminRegistrationPolicy() {
  return request('/admin/registration-policy')
}

export function updateAdminRegistrationPolicy(publicRegistrationEnabled) {
  return request('/admin/registration-policy', {
    method: 'PUT',
    body: JSON.stringify({ publicRegistrationEnabled }),
  })
}

export function fetchAdminLoginMapPreview() {
  return request('/admin/login-map-preview')
}

export function updateAdminLoginMapPreview(payload) {
  return request('/admin/login-map-preview', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function fetchAdminDataManagement() {
  return request('/admin/data-management')
}

export function fetchAdminOpsControl() {
  return request('/admin/ops-control')
}

export function updateAdminAiControl(payload) {
  return request('/admin/ops-control/ai', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}
export function saveAdminAiServerProfile(payload) {
  return request('/admin/ops-control/ai/preset', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}
export function updateAdminAiRouting(payload) {
  return request('/admin/ops-control/ai/routing', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}
export function deleteAdminAiControlPresetSecret(presetKey) {
  return request(`/admin/ops-control/ai/preset-secret?presetKey=${encodeURIComponent(presetKey)}`, {
    method: 'DELETE',
  })
}
// Saves shared settings, servers and feature connections in one request.
export function saveAdminAiConfig(payload) {
  return request('/admin/ops-control/ai/config', { method: 'PUT', body: JSON.stringify(payload) })
}
// Tests a server before it is saved. Unreachable hosts return 200 with reachable: false.
export function probeAdminAiServer(payload) {
  return request('/admin/ops-control/ai/probe', { method: 'POST', body: JSON.stringify(payload) })
}
export function updateAdminDataStorageControl(payload) {
  return request('/admin/ops-control/data-storage', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function createAdminDataBackup() {
  return request('/admin/data-management/backup', {
    method: 'POST',
  })
}

export function createAdminMinioBackup() {
  return request('/admin/data-management/minio-backup', {
    method: 'POST',
  })
}

export async function downloadAdminDataBackup() {
  const csrfToken = await ensureCsrfToken()
  const response = await fetchWithReadableError(`${API_BASE}/admin/data-management/backup/download`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      [CSRF_HEADER_NAME]: csrfToken,
    },
  })

  if (!response.ok) {
    let message = '서버 요청을 처리하지 못했습니다.'

    try {
      const body = await response.json()
      message = body.message ?? message
    } catch {
      // Keep the generic message when the body is not JSON.
    }

    const error = new Error(message)
    error.status = response.status
    throw error
  }

  const disposition = response.headers.get('Content-Disposition') || ''
  const fileNameMatch = disposition.match(/filename=\"?([^\";]+)\"?/)
  const fileName = fileNameMatch?.[1] || 'calen-backup.sql.gz'
  const blob = await response.blob()
  return { blob, fileName }
}

export function restoreAdminDataBackup(fileName) {
  return request('/admin/data-management/restore', {
    method: 'POST',
    body: JSON.stringify({ fileName }),
  })
}

export function restoreAdminUploadedBackup(file) {
  const formData = new FormData()
  formData.append('file', file)
  return request('/admin/data-management/restore/upload', {
    method: 'POST',
    body: formData,
  })
}

export function fetchAdminAccessStatus() {
  return request('/admin/access/status')
}

export function verifyAdminAccess(code) {
  return request('/admin/access/verify', {
    method: 'POST',
    body: JSON.stringify({ code }),
  })
}

export function fetchAdminLoginAuditLogs(page = 0) {
  return request(`/admin/login-audit-logs?page=${page}`)
}

export function updateAdminUserActive(userId, active) {
  return request(`/admin/users/${userId}/active`, {
    method: 'PATCH',
    body: JSON.stringify({ active }),
  })
}

export function promoteAdminUser(userId, secondaryPin) {
  return request(`/admin/users/${encodeURIComponent(userId)}/administrator`, {
    method: 'POST',
    body: JSON.stringify({ secondaryPin }),
  })
}

export function unlockBlockedIp(ip) {
  return request(`/admin/blocked-ips?ip=${encodeURIComponent(ip)}`, {
    method: 'DELETE',
  })
}

export function fetchAdminSupportInquiries() {
  return request('/admin/support-inquiries')
}

export function replyAdminSupportInquiry(inquiryId, content) {
  return request(`/admin/support-inquiries/${inquiryId}/reply`, {
    method: 'PUT',
    body: JSON.stringify({ content }),
  })
}

export function archiveAdminSupportInquiry(inquiryId, archived) {
  return request(`/admin/support-inquiries/${inquiryId}/archive`, {
    method: 'PATCH',
    body: JSON.stringify({ archived }),
  })
}

export function updateAdminSupportInquiryStatus(inquiryId, status) {
  return request(`/admin/support-inquiries/${inquiryId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export function deleteAdminSupportInquiry(inquiryId) {
  return request(`/admin/support-inquiries/${inquiryId}`, {
    method: 'DELETE',
  })
}

export function fetchInvite(token) {
  return request(`/invites/${encodeURIComponent(token)}`)
}

export function acceptInvite(payload) {
  return request('/invites/accept', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchMySupportInquiries(page = 0, size = 5) {
  return request(buildUrl('/support/inquiries/me', { page, size }).replace(API_BASE, ''))
}

export function createSupportInquiry(formData) {
  return request('/support/inquiries', {
    method: 'POST',
    body: formData,
  })
}

export function verifyProfileSecondaryPin(secondaryPin) {
  return request('/auth/profile/verify-secondary-pin', {
    method: 'POST',
    body: JSON.stringify({ secondaryPin }),
  })
}

export function verifyProfilePrivacyAccess(payload) {
  return request('/auth/profile/verify-privacy-access', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}
export function changeProfilePassword(payload) {
  return request('/auth/profile/password', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function changeProfileSecondaryPin(payload) {
  return request('/auth/profile/secondary-pin', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function fetchDashboard(anchorDate) {
  return request(buildUrl('/dashboard', { anchorDate }).replace(API_BASE, ''))
}

export function fetchOverview(from, to) {
  return request(buildUrl('/statistics/overview', { from, to }).replace(API_BASE, ''))
}

export function fetchCategoryBreakdown(from, to, entryType) {
  return request(buildUrl('/statistics/category-breakdown', { from, to, entryType }).replace(API_BASE, ''))
}

export function fetchPaymentBreakdown(from, to) {
  return request(buildUrl('/statistics/payment-breakdown', { from, to }).replace(API_BASE, ''))
}

export function fetchCompare(anchorDate, unit, periods) {
  return request(buildUrl('/statistics/compare', { anchorDate, unit, periods }).replace(API_BASE, ''))
}

export function fetchLedgerAiAnalysisStatus() {
  return request('/statistics/ai-analysis/status')
}

function withLedgerAiClientRequestId(payload = {}) {
  const source = payload && typeof payload === 'object' ? payload : {}
  const requestId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ledger-ai-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  return {
    ...source,
    clientRequestId: source.clientRequestId || requestId,
  }
}
export function analyzeLedgerSpending(payload) {
  return request('/statistics/ai-analysis', {
    method: 'POST',
    body: JSON.stringify(withLedgerAiClientRequestId(payload)),
  })
}

export function fetchLedgerAiAnalysisHistories(params = {}) {
  return request(buildUrl('/statistics/ai-analysis/history', params).replace(API_BASE, ''))
}

export function fetchLedgerAiAnalysisHistory(historyId) {
  return request(`/statistics/ai-analysis/history/${historyId}`)
}

export function rerunLedgerAiAnalysis(historyId) {
  return request(`/statistics/ai-analysis/history/${historyId}/rerun`, {
    method: 'POST',
  })
}

export function fetchLatestLedgerAiAnalysis(payload) {
  return request('/statistics/ai-analysis/latest', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchLatestWeeklySpendingDigest() {
  return request('/statistics/ai-analysis/weekly-digest/latest')
}

export function requestWeeklySpendingDigest() {
  return request('/statistics/ai-analysis/weekly-digest/run', {
    method: 'POST',
  })
}

export function deleteLedgerAiAnalysisHistory(historyId) {
  return request(`/statistics/ai-analysis/history/${encodeURIComponent(historyId)}`, {
    method: 'DELETE',
  })
}
export function fetchEntries(from, to) {
  return request(buildUrl('/entries', { from, to }).replace(API_BASE, ''))
}

export function fetchCalendarSummary(source, params) {
  return request(buildUrl(`/integrated-calendar/summary/${encodeURIComponent(source)}`, params).replace(API_BASE, ''), { cache: 'no-store' })
}

export function fetchCalendarEvents(date) {
  return request(buildUrl('/integrated-calendar/events', { from: date, to: date }).replace(API_BASE, ''), { cache: 'no-store' })
}

export function fetchCalendarDiary(date) { return request(`/integrated-calendar/diary/${encodeURIComponent(date)}`, { cache: 'no-store' }) }
export function fetchCalendarDiaryDates(from, to) { return request(buildUrl('/integrated-calendar/diary', { from, to }).replace(API_BASE, ''), { cache: 'no-store' }) }
export function saveCalendarDiary(date, draft, options = {}) { return request(`/integrated-calendar/diary/${encodeURIComponent(date)}`, { method: 'PUT', body: JSON.stringify(draft), ...options }) }
export function deleteCalendarDiary(date, version) { return request(buildUrl(`/integrated-calendar/diary/${encodeURIComponent(date)}`, { version }).replace(API_BASE, ''), { method: 'DELETE' }) }
export function fetchDiaryAssistStatus() { return request('/integrated-calendar/diary/assist/status', { cache: 'no-store' }) }
export function generateDiaryAssist(date, payload, options = {}) { return request(`/integrated-calendar/diary/${encodeURIComponent(date)}/assist`, { method: 'POST', body: JSON.stringify(payload), ...options }) }
export function fetchDiaryPlaceCandidates(date, options = {}) { return request(`/integrated-calendar/diary/${encodeURIComponent(date)}/places/candidates`, { cache: 'no-store', ...options }) }
export function searchMyRecordPlaces(q, options = {}) { return requestRecordMap(`/overview?${new URLSearchParams({ q, size: '20', state: 'ALL' })}`, { cache: 'no-store', ...options }) }
export function searchDiaryPlaces(q, { near = null, submit = false } = {}, options = {}) {
  const params = new URLSearchParams({ q })
  if (near) params.set('near', near)
  if (submit) params.set('submit', 'true')
  return request(`/integrated-calendar/diary/places/search?${params}`, { cache: 'no-store', ...options })
}
export function suggestDiaryPlaces(date, payload, options = {}) { return request(`/integrated-calendar/diary/${encodeURIComponent(date)}/places/suggest`, { method: 'POST', body: JSON.stringify(payload), ...options }) }

export function fetchCalendarPlaceSource(placeId, visitId) {
  return request(buildUrl(`/integrated-calendar/day/place-source/${encodeURIComponent(placeId)}`, { visitId }).replace(API_BASE, ''), { cache: 'no-store' })
}
export function fetchCalendarMapOptions(page = 0) { return request(buildUrl('/integrated-calendar/shared-map/options', { page }).replace(API_BASE, ''), { cache: 'no-store' }) }
export function addCalendarMapLink(token) { return request('/integrated-calendar/shared-map/links', { method: 'POST', body: JSON.stringify({ token }) }) }
export function setCalendarMapSelection(id, selected) { return request(`/integrated-calendar/shared-map/selections/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ selected }) }) }
export function fetchCalendarMapSummary(id, from, to) { return request(buildUrl(`/integrated-calendar/shared-map/${encodeURIComponent(id)}/summary`, { from, to }).replace(API_BASE, ''), { cache: 'no-store' }) }
export function fetchCalendarMapDay(id, date) { return request(buildUrl(`/integrated-calendar/shared-map/${encodeURIComponent(id)}/day`, { date }).replace(API_BASE, ''), { cache: 'no-store' }) }
export function fetchCalendarMapView(id, view, params) { return request(buildUrl(`/integrated-calendar/shared-map/${encodeURIComponent(id)}/${view}`, params).replace(API_BASE, ''), { cache: 'no-store' }) }
export function fetchCalendarSharedPlace(id, placeId, params) { return request(buildUrl(`/integrated-calendar/shared-map/${encodeURIComponent(id)}/place-source/${encodeURIComponent(placeId)}`, params).replace(API_BASE, ''), { cache: 'no-store' }) }

export function fetchCalendarDay(source, date, filters = {}) {
  return request(buildUrl(`/integrated-calendar/day/${encodeURIComponent(source)}`, { date, ...filters }).replace(API_BASE, ''), { cache: 'no-store' })
}

export function fetchCalendarUndated(params = {}) {
  return request(buildUrl('/integrated-calendar/undated', params).replace(API_BASE, ''), { cache: 'no-store' })
}

export function fetchCalendarSharedOptions(type, page = 0) {
  return request(buildUrl(`/integrated-calendar/shared/options/${encodeURIComponent(type)}`, { page }).replace(API_BASE, ''), { cache: 'no-store' })
}

export function setCalendarSharedSelection(type, id, selected) {
  return request(`/integrated-calendar/shared/selections/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ selected }) })
}

export function fetchCalendarSharedSummary(type, id, params) {
  return request(buildUrl(`/integrated-calendar/shared/summary/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, params).replace(API_BASE, ''), { cache: 'no-store' })
}

export function fetchCalendarSharedDay(type, id, date) {
  return request(buildUrl(`/integrated-calendar/shared/day/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { date }).replace(API_BASE, ''), { cache: 'no-store' })
}

export function saveCalendarEvent(id, draft) {
  return request(`/integrated-calendar/events${id ? `/${encodeURIComponent(id)}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(draft) })
}

export function deleteCalendarEvent(id, version) {
  return request(buildUrl(`/integrated-calendar/events/${encodeURIComponent(id)}`, { version }).replace(API_BASE, ''), { method: 'DELETE' })
}

export function fetchEntrySearchPage(params) {
  return request(buildUrl('/entries/search', params).replace(API_BASE, ''))
}

export function fetchAdvancedEntrySearchPage(payload) {
  return request('/entries/search', { method: 'POST', body: JSON.stringify(payload) })
}

export function fetchEntryDateRange() {
  return request('/entries/date-range')
}

export function fetchLedgerExchangeRate(currencyCode, entryDate, entryDateTime = '') {
  return request(buildUrl('/entries/exchange-rate', { currencyCode, entryDate, entryDateTime }).replace(API_BASE, ''))
}

export function fetchDeletedEntryPage(params = {}) {
  return request(buildUrl('/entries/trash', params).replace(API_BASE, ''))
}

export function emptyDeletedEntries() {
  return request('/entries/trash', {
    method: 'DELETE',
  })
}

function resolveDownloadFileName(response, fallback) {
  const disposition = response.headers.get('Content-Disposition') || ''
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1])
  }
  const basicMatch = disposition.match(/filename=\"?([^\";]+)\"?/i)
  return basicMatch?.[1] || fallback
}

async function downloadFile(path, fallbackFileName, options = {}) {
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData
  const method = String(options.method || 'GET').toUpperCase()
  const needsCsrf = !['GET', 'HEAD', 'OPTIONS', 'TRACE'].includes(method)
  const csrfToken = needsCsrf ? await ensureCsrfToken() : ''
  const headers = {
    ...(!isFormData && options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(csrfToken ? { [CSRF_HEADER_NAME]: csrfToken } : {}),
    ...(options.headers ?? {}),
  }

  const response = await fetchWithReadableError(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers,
  })

  if (!response.ok) {
    let message = '서버 요청을 처리하지 못했습니다.'

    try {
      const body = await response.json()
      message = body.message ?? message
    } catch {
      // Keep the generic message when the body is not JSON.
    }

    const error = new Error(message)
    error.status = response.status
    throw error
  }

  const blob = await response.blob()
  const fileName = resolveDownloadFileName(response, fallbackFileName)
  const objectUrl = window.URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.URL.revokeObjectURL(objectUrl)
}

export function downloadLedgerCsv(from, to, secondaryPin) {
  const fallbackFileName = from && to
    ? `ledger-${from}_to_${to}.csv.zip`
    : 'ledger-all.csv.zip'
  return downloadFile(
    '/entries/export/csv',
    fallbackFileName,
    {
      method: 'POST',
      body: JSON.stringify({
        from,
        to,
        secondaryPin,
      }),
    },
  )
}

export function createEntry(payload) {
  return request('/entries', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function createLedgerAdjustment(entryId, payload) {
  return request(`/entries/${encodeURIComponent(entryId)}/adjustments`, { method: 'POST', body: JSON.stringify(payload) })
}

export function createSplitLedgerPayment(payload) {
  return request('/entries/split-payments', { method: 'POST', body: JSON.stringify(payload) })
}

export function fetchSplitLedgerPayment(groupId) {
  return request(`/entries/split-payments/${encodeURIComponent(groupId)}`)
}

export function updateSplitLedgerPayment(groupId, payload) {
  return request(`/entries/split-payments/${encodeURIComponent(groupId)}`, { method: 'PUT', body: JSON.stringify(payload) })
}

export function fetchLedgerAdjustments(entryId) {
  return request(`/entries/${encodeURIComponent(entryId)}/adjustments`)
}

export function fetchLedgerAdjustmentGroup(entryId) {
  return request(`/entries/${encodeURIComponent(entryId)}/adjustment-group`)
}

export function revertLedgerAdjustment(adjustmentId) {
  return request(`/entries/${encodeURIComponent(adjustmentId)}/adjustments/revert`, { method: 'POST' })
}

export function fetchRecordShareGroups() {
  return request('/record-shares/groups')
}

export function fetchRecordShareCounts() {
  return request('/record-shares/counts')
}

export function fetchRecordShares(params) {
  return request(buildUrl('/record-shares', params).replace(API_BASE, ''))
}

export function createRecordShare(payload) {
  return request('/record-shares', { method: 'POST', body: JSON.stringify(payload) })
}

export function respondToRecordShare(id, action, payload) {
  return request(`/record-shares/${id}/${action}`, {
    method: 'POST',
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  })
}

export function fetchRecordSharedTravel(id) {
  return request(`/record-shares/${id}/travel`)
}

export function updateEntry(id, payload) {
  return request(`/entries/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function bulkUpdateEntries(payload) {
  return request('/entries/bulk', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export function fetchLedgerEntryHistories(params = {}) {
  return request(buildUrl('/entries/history', params).replace(API_BASE, ''))
}

export function fetchLedgerEntryHistory(historyId) {
  return request(`/entries/history/${historyId}`)
}

export function restoreLedgerEntryHistory(historyId) {
  return request(`/entries/history/${historyId}/restore`, {
    method: 'POST',
  })
}

export function deleteEntry(id, { permanent = false } = {}) {
  const suffix = permanent ? '?permanent=true' : ''
  return request(`/entries/${id}${suffix}`, {
    method: 'DELETE',
  })
}

export function restoreEntry(id) {
  return request(`/entries/${id}/restore`, {
    method: 'POST',
  })
}

export function analyzeLedgerReceipt(file, options = {}) {
  const formData = new FormData()
  formData.append('file', file)
  if (options.documentType) {
    formData.append('documentType', options.documentType)
  }
  if (options.clientRequestId) {
    formData.append('clientRequestId', options.clientRequestId)
  }
  if (options.prompt) {
    formData.append('prompt', options.prompt)
  }
  if (options.useExistingEntryStyle) {
    formData.append('useExistingEntryStyle', 'true')
    if (options.existingEntryStyleMode) {
      formData.append('existingEntryStyleMode', options.existingEntryStyleMode)
    }
    if (options.existingEntryStyleReferenceDate) {
      formData.append('existingEntryStyleReferenceDate', options.existingEntryStyleReferenceDate)
    }
  }

  return request('/ledger/image-analysis/analyze', {
    method: 'POST',
    body: formData,
    signal: options.signal,
    onUploadProgress: options.onUploadProgress,
  })
}
export function fetchLedgerImageAnalysisHistories(params = {}, options = {}) {
  return request(buildUrl('/ledger/image-analysis/history', params).replace(API_BASE, ''), options)
}

export function fetchLedgerImageAnalysisHistory(historyId, options = {}) {
  return request(`/ledger/image-analysis/history/${historyId}`, options)
}

export function fetchLedgerImageAnalysisHistoryByClientRequestId(clientRequestId, options = {}) {
  return request(`/ledger/image-analysis/history/client/${encodeURIComponent(clientRequestId)}`, options)
}

export function fetchLedgerImageReviewSummary(options = {}) {
  return request('/ledger/image-analysis/history/review-summary', options)
}

export function fetchLedgerImageConcurrency(options = {}) {
  return request('/ledger/image-analysis/settings', options)
}

export function fetchAdminImageConcurrency() {
  return request('/admin/ops-control/image-analysis', { cache: 'no-store' })
}

export function updateAdminImageConcurrency(maxConcurrent) {
  return request('/admin/ops-control/image-analysis', { method: 'PATCH', body: JSON.stringify({ maxConcurrent }) })
}

export function buildLedgerImageAnalysisImageUrl(historyId) {
  return `${API_BASE}/ledger/image-analysis/history/${encodeURIComponent(historyId)}/image`
}

export function rerunLedgerImageAnalysisHistory(historyId, options = {}) {
  const formData = new FormData()
  if (options.file) formData.append('file', options.file)
  if (options.documentType) {
    formData.append('documentType', options.documentType)
  }
  if (options.prompt) {
    formData.append('prompt', options.prompt)
  }
  if (options.useExistingEntryStyle) {
    formData.append('useExistingEntryStyle', 'true')
    if (options.existingEntryStyleMode) {
      formData.append('existingEntryStyleMode', options.existingEntryStyleMode)
    }
    if (options.existingEntryStyleReferenceDate) {
      formData.append('existingEntryStyleReferenceDate', options.existingEntryStyleReferenceDate)
    }
  }
  return request(`/ledger/image-analysis/history/${encodeURIComponent(historyId)}/rerun`, {
    method: 'POST',
    body: formData,
    signal: options.signal,
    onUploadProgress: options.file ? options.onUploadProgress : undefined,
  })
}

// For an entry that was saved through the entry form: marks the suggestion as used and links the photo.
export function markLedgerImageAnalysisEntryApproved(historyId, entryIndex, entryId) {
  return request(`/ledger/image-analysis/history/${encodeURIComponent(historyId)}/entries/${encodeURIComponent(entryIndex)}/approve?entryId=${encodeURIComponent(entryId)}`, {
    method: 'POST',
  })
}

// Saves the reviewed entry and its approval mark in one request, so repeating it cannot store the entry twice.
export function approveLedgerImageAnalysisEntry(historyId, entryIndex, payload) {
  return request(`/ledger/image-analysis/history/${encodeURIComponent(historyId)}/entries/${encodeURIComponent(entryIndex)}/ledger-entry`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function cancelLedgerImageAnalysisHistory(historyId) {
  return request(`/ledger/image-analysis/history/${historyId}/cancel`, {
    method: 'POST',
  })
}

export function deleteLedgerImageAnalysisHistory(historyId) {
  return request(`/ledger/image-analysis/history/${encodeURIComponent(historyId)}`, {
    method: 'DELETE',
  })
}

export function cancelLedgerImageAnalysisClientRequest(clientRequestId) {
  return request(`/ledger/image-analysis/history/client/${encodeURIComponent(clientRequestId)}/cancel`, {
    method: 'POST',
  })
}
export function fetchCategories(entryType, options = {}) {
  return request(buildUrl('/categories', {
    entryType,
    includeInactive: options.includeInactive ? true : '',
  }).replace(API_BASE, ''))
}

export function createCategoryGroup(payload) {
  return request('/categories/groups', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function createCategoryDetail(payload) {
  return request('/categories/details', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function reorderCategoryGroups(orderedIds) {
  return request('/categories/groups/order', {
    method: 'PUT',
    body: JSON.stringify({ orderedIds }),
  })
}

export function reorderCategoryDetails(groupId, orderedIds) {
  return request(`/categories/groups/${groupId}/details/order`, {
    method: 'PUT',
    body: JSON.stringify({ orderedIds }),
  })
}

export function deactivateCategoryGroup(id) {
  return request(`/categories/groups/${id}`, { method: 'DELETE' })
}

export function activateCategoryGroup(id) {
  return request(`/categories/groups/${id}/activate`, { method: 'PATCH' })
}

export function fetchCategoryGroupUsage(id) {
  return request(`/categories/groups/${id}/usage`)
}

export function deleteCategoryGroupPermanently(id, payload = {}) {
  return request(`/categories/groups/${id}/delete`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function deactivateCategoryDetail(id) {
  return request(`/categories/details/${id}`, { method: 'DELETE' })
}

export function activateCategoryDetail(id) {
  return request(`/categories/details/${id}/activate`, { method: 'PATCH' })
}

export function fetchCategoryDetailUsage(id) {
  return request(`/categories/details/${id}/usage`)
}

export function deleteCategoryDetailPermanently(id, payload = {}) {
  return request(`/categories/details/${id}/delete`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchPaymentMethods(options = {}) {
  return request(buildUrl('/payment-methods', {
    includeInactive: options.includeInactive ? true : '',
  }).replace(API_BASE, ''))
}

export function fetchHouseholdAggregatePreferences() {
  return request('/account/preferences/household-aggregates')
}

export function fetchHouseholdPersonalization() {
  return request('/account/preferences/household-personalization')
}

export function saveHouseholdPersonalization(payload) {
  return request('/account/preferences/household-personalization', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function saveHouseholdAggregatePreferences(widgets) {
  return request('/account/preferences/household-aggregates', {
    method: 'PUT',
    body: JSON.stringify({ widgets }),
  })
}

export function fetchLayoutSetting(scope) {
  return request(`/account/preferences/layout-settings/${encodeURIComponent(scope)}`)
}

export function saveLayoutSetting(scope, payload, version = 1) {
  return request(`/account/preferences/layout-settings/${encodeURIComponent(scope)}`, {
    method: 'PUT',
    body: JSON.stringify({ version, payload }),
  })
}

export function createPaymentMethod(payload) {
  return request('/payment-methods', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function reorderPaymentMethods(orderedIds) {
  return request('/payment-methods/order', {
    method: 'PUT',
    body: JSON.stringify({ orderedIds }),
  })
}

export function deactivatePaymentMethod(id) {
  return request(`/payment-methods/${id}`, { method: 'DELETE' })
}

export function activatePaymentMethod(id) {
  return request(`/payment-methods/${id}/activate`, { method: 'PATCH' })
}

export function fetchPaymentMethodUsage(id) {
  return request(`/payment-methods/${id}/usage`)
}

export function deletePaymentMethodPermanently(id, payload = {}) {
  return request(`/payment-methods/${id}/delete`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function previewLedgerExcelImport(file) {
  const formData = new FormData()
  formData.append('file', file)

  return request('/entries/imports/excel/preview', {
    method: 'POST',
    body: formData,
  })
}


export function inspectLedgerAiExcelImport(file) {
  const formData = new FormData()
  formData.append('file', file)
  return request('/entries/imports/excel/preview-ai/inspect', { method: 'POST', body: formData })
}

export async function previewLedgerAiExcelImport(file, sheets = null, retryOf = null, correction = null) {
  const formData = new FormData()
  formData.append('file', file)
  if (sheets?.length) formData.append('sheets', sheets.join(','))
  if (retryOf) formData.append('retryOf', retryOf)
  if (correction) formData.append('correction', new Blob([JSON.stringify(correction)], { type: 'application/json' }))

  const job = await request('/entries/imports/excel/preview-ai/jobs', {
    method: 'POST',
    body: formData,
  })
  const deadline = Date.now() + 30 * 60 * 1000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2000))
    const status = await request(`/entries/imports/excel/preview-ai/jobs/${encodeURIComponent(job.jobId)}`)
    if (status.status === 'COMPLETED' && status.result) return { ...status.result, analysisJobId: job.jobId }
    if (status.status === 'COMPLETED') throw new Error('Excel 분석 결과를 읽을 수 없습니다.')
    if (status.status === 'FAILED') throw new Error(status.errorMessage || 'Excel AI 분석에 실패했습니다.')
  }
  throw new Error(`Excel 분석이 지연되고 있습니다. 작업 번호: ${job.jobId}`)
}
export function commitLedgerExcelImport(rows, analysisJobId = null) {
  return request('/entries/imports/excel/commit', {
    method: 'POST',
    body: JSON.stringify({ rows, ...(analysisJobId ? { analysisJobId } : {}) }),
  })
}

export function fetchDriveFileVersions(fileId) {
  return request(`/file/${fileId}/versions`)
}

export function restoreDriveFileVersion(fileId, versionId) {
  return request(`/file/${fileId}/versions/${versionId}/restore`, {
    method: 'PATCH',
  })
}
export function fetchTravelPlans() {
  return request('/travel/plans')
}

export function fetchTravelPhotoFrameMedia() {
  return request('/travel/photo-frame-media')
}

export function fetchTravelPlan(planId) {
  return request(`/travel/plans/${planId}`)
}

export function fetchTravelPortfolio() {
  return request('/travel/portfolio')
}

export function fetchTravelMyMapOverview() {
  return request('/travel/my-map')
}

export function fetchTravelMyMapMarkerDetails(markerId) {
  return request(`/travel/my-map/markers/${markerId}`)
}

export function fetchTravelMyMapPhotoCluster(clusterId, params = {}) {
  return request(buildUrl(`/travel/my-map/photo-clusters/${clusterId}`, params).replace(API_BASE, ''))
}

export function createTravelMapShare(payload) {
  return request('/travel/map-shares', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchTravelPublicMapShare(token) {
  return request(`/travel/public/map-shares/${encodeURIComponent(token)}`)
}

export function fetchTravelLoginMapPreview() {
  return request('/travel/public/login-map-preview')
}

export function fetchTravelPublicMapSharePhotoCluster(token, clusterId, params = {}) {
  return request(buildUrl(`/travel/public/map-shares/${encodeURIComponent(token)}/photo-clusters/${clusterId}`, params).replace(API_BASE, ''))
}

export function fetchTravelPublicTrips() {
  return request('/travel/public-trips')
}

export function fetchTravelPublicTripPhotoCluster(clusterId, params = {}) {
  return request(buildUrl(`/travel/public-trips/photo-clusters/${clusterId}`, params).replace(API_BASE, ''))
}

export function updateTravelMyMapPhotoClusterRepresentative(clusterId, mediaId) {
  return request(`/travel/my-map/photo-clusters/${clusterId}/representative`, {
    method: 'PUT',
    body: JSON.stringify({ mediaId }),
  })
}

export function createTravelPlan(payload) {
  return request('/travel/plans', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateTravelPlan(planId, payload) {
  return request(`/travel/plans/${planId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function updateTravelPlanPublicShare(planId, publicShared) {
  return request(`/travel/plans/${planId}/public-share`, {
    method: 'PUT',
    body: JSON.stringify({ publicShared }),
  })
}

export function fetchTravelPlanShares(planId) {
  return request(`/travel/plans/${planId}/shares`)
}

export function cancelTravelPlanShare(planId, shareId) {
  return request(`/travel/plans/${planId}/shares/${shareId}`, {
    method: 'DELETE',
  })
}

export function searchTravelShareRecipients(query) {
  return request(buildUrl('/travel/share-recipients', { q: query }).replace(API_BASE, ''))
}

export function fetchTravelShareGroups() {
  return request('/travel/share-groups')
}

export function saveTravelShareGroup(payload) {
  return request('/travel/share-groups', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function deleteTravelShareGroup(groupId) {
  return request(`/travel/share-groups/${groupId}`, {
    method: 'DELETE',
  })
}

export function deleteTravelPlan(planId) {
  return request(`/travel/plans/${planId}`, {
    method: 'DELETE',
  })
}

export function createTravelBudgetItem(planId, payload) {
  return request(`/travel/plans/${planId}/budget-items`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateTravelBudgetItem(itemId, payload) {
  return request(`/travel/budget-items/${itemId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteTravelBudgetItem(itemId) {
  return request(`/travel/budget-items/${itemId}`, {
    method: 'DELETE',
  })
}

export function createTravelRecord(planId, payload) {
  return request(`/travel/plans/${planId}/records`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function createTravelMemory(planId, payload) {
  return request(`/travel/plans/${planId}/memories`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateTravelRecord(recordId, payload) {
  return request(`/travel/records/${recordId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function reflectTravelRecordToLedger(recordId) {
  return request(`/travel/records/${recordId}/ledger-entry`, {
    method: 'POST',
  })
}

export function linkLedgerEntryToTravelRecord(planId, entryId) {
  return request(`/travel/plans/${planId}/ledger-entries/${entryId}/record`, {
    method: 'POST',
  })
}

export function updateTravelMemory(memoryId, payload) {
  return request(`/travel/memories/${memoryId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteTravelRecord(recordId) {
  return request(`/travel/records/${recordId}`, {
    method: 'DELETE',
  })
}

export function deleteTravelMemory(memoryId) {
  return request(`/travel/memories/${memoryId}`, {
    method: 'DELETE',
  })
}

async function uploadPresignedTravelMediaFile(target, file) {
  const response = await fetch(target.uploadUrl, {
    method: target.method || 'PUT',
    headers: (target?.contentType || file?.type)
      ? {
          'Content-Type': target?.contentType || file?.type,
        }
      : {},
    body: file,
  })

  if (!response.ok) {
    throw new Error('File upload failed.')
  }
}

function uploadPresignedTravelMediaFileWithProgress(target, file) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(target.method || 'PUT', target.uploadUrl, true)

    if (target?.contentType || file?.type) {
      xhr.setRequestHeader('Content-Type', target?.contentType || file?.type)
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }

      reject(new Error('File upload failed.'))
    }
    xhr.onerror = () => reject(new Error('File upload failed.'))
    xhr.onabort = () => reject(new Error('File upload failed.'))
    xhr.send(file)
  })
}

async function prepareTravelMediaUploadEntries(files, onProgress, scheduler = null, shrinkPhotos = false) {
  const selectedFiles = [...(files ?? [])].filter(Boolean)
  const preparedEntries = new Array(selectedFiles.length)
  let preparedCount = 0

  onProgress?.({
    phase: 'preparing',
    current: 0,
    total: selectedFiles.length,
  })

  const prepareOne = async (file, index) => {
    const contentType = resolveUploadContentType(file)
    const normalizedFileType = String(file?.type || '').trim().toLowerCase()
    const sourceFile =
      normalizedFileType === contentType
        ? file
        : new File([file], file.name, { type: contentType, lastModified: file.lastModified })

    const preparedImage = contentType.startsWith('image/')
      ? await import('./mediaPreview').then(({ prepareClientImageUpload }) => prepareClientImageUpload(sourceFile))
      : {
          gpsLatitude: null,
          gpsLongitude: null,
          thumbnails: [],
          orientedThumbnails: false,
        }

    // The position and the thumbnails above always come from the original.
    const uploadFile = shrinkPhotos && contentType.startsWith('image/')
      ? await import('./photoShrink').then(({ shrinkPhotoForUpload }) => shrinkPhotoForUpload(sourceFile))
      : file

    preparedEntries[index] = {
      uploadFile,
      originalFileName: file.name,
      contentType,
      fileSize: uploadFile.size,
      gpsLatitude: preparedImage.gpsLatitude,
      gpsLongitude: preparedImage.gpsLongitude,
      thumbnails: preparedImage.thumbnails,
      orientedThumbnails: preparedImage.orientedThumbnails === true,
    }

    preparedCount += 1
    onProgress?.({
      phase: 'preparing',
      current: preparedCount,
      total: selectedFiles.length,
      fileName: file?.name || '',
    })
  }

  if (scheduler) {
    await Promise.all(selectedFiles.map((file, index) => scheduler.prepare(() => prepareOne(file, index))))
  } else {
    await mapWithConcurrency(selectedFiles, TRAVEL_MEDIA_PREPARATION_CONCURRENCY, prepareOne)
  }

  return preparedEntries
}

async function uploadPreparedTravelMediaEntry(uploadTarget, preparedEntry) {
  if (!preparedEntry) {
    throw new Error('Prepared travel media upload is incomplete.')
  }

  const thumbnailTargets = Array.isArray(uploadTarget?.thumbnails) ? uploadTarget.thumbnails : []
  if (thumbnailTargets.length !== preparedEntry.thumbnails.length) {
    throw new Error('Prepared thumbnail upload is incomplete.')
  }
  const thumbnailUploads = thumbnailTargets.map((target) => {
    const localThumbnail = preparedEntry.thumbnails.find((thumbnail) => thumbnail.variant === target.variant)
    if (!localThumbnail) {
      throw new Error('Prepared thumbnail upload is incomplete.')
    }
    return { target, blob: localThumbnail.blob }
  })

  await uploadPresignedTravelMediaFileWithProgress(uploadTarget, preparedEntry.uploadFile)
  // The thumbnails of one photo do not depend on each other. One failure still fails the whole photo.
  await mapWithConcurrency(thumbnailUploads, TRAVEL_THUMBNAIL_UPLOAD_CONCURRENCY, ({ target, blob }) =>
    uploadPresignedTravelMediaFile(target, blob),
  )
}

async function uploadTravelMediaWithPresignedUrls({
  preparePath,
  completePath,
  mediaType,
  files,
  caption = '',
  onProgress,
  scheduler = null,
  shrinkPhotos = false,
}) {
  const selectedFiles = [...(files ?? [])].filter(Boolean)
  if (!selectedFiles.length) {
    return []
  }

  const preparedEntries = await prepareTravelMediaUploadEntries(selectedFiles, onProgress, scheduler, shrinkPhotos)

  const prepared = await request(preparePath, {
    method: 'POST',
    body: JSON.stringify({
      mediaType,
      caption,
      files: preparedEntries.map((entry) => ({
        originalFileName: entry.originalFileName,
        contentType: entry.contentType,
        fileSize: entry.fileSize,
        thumbnails: entry.thumbnails.map((thumbnail) => ({
          variant: thumbnail.variant,
          contentType: thumbnail.contentType,
          fileSize: thumbnail.fileSize,
        })),
      })),
    }),
  })

  if (
    prepared?.uploadMode !== 'PRESIGNED' ||
    !Array.isArray(prepared.uploads) ||
    prepared.uploads.length !== selectedFiles.length
  ) {
    throw new Error('Presigned travel media upload is unavailable.')
  }

  onProgress?.({
    phase: 'uploading',
    current: 0,
    total: prepared.uploads.length,
  })

  let uploadedCount = 0
  const uploadOne = async (uploadTarget, index) => {
    const preparedEntry = preparedEntries[index]
    await uploadPreparedTravelMediaEntry(uploadTarget, preparedEntry)

    uploadedCount += 1
    onProgress?.({
      phase: 'uploading',
      current: uploadedCount,
      total: prepared.uploads.length,
      fileName: preparedEntry.originalFileName || uploadTarget?.originalFileName || '',
    })
  }
  if (scheduler) {
    await Promise.all(prepared.uploads.map((uploadTarget, index) => scheduler.upload(() => uploadOne(uploadTarget, index))))
  } else {
    await mapWithConcurrency(prepared.uploads, TRAVEL_MEDIA_UPLOAD_CONCURRENCY, uploadOne)
  }

  onProgress?.({
    phase: 'finalizing',
    current: prepared.uploads.length,
    total: prepared.uploads.length,
  })

  return request(completePath, {
    method: 'POST',
    body: JSON.stringify({
      mediaType,
      caption,
      files: prepared.uploads.map((upload, index) => ({
        objectKey: upload.objectKey,
        originalFileName: upload.originalFileName,
        contentType: upload.contentType,
        fileSize: upload.fileSize,
        thumbnails: (Array.isArray(upload.thumbnails) ? upload.thumbnails : []).map((thumbnail) => ({
          variant: thumbnail.variant,
          objectKey: thumbnail.objectKey,
          contentType: thumbnail.contentType,
          fileSize: thumbnail.fileSize,
        })),
        gpsLatitude: preparedEntries[index]?.gpsLatitude,
        gpsLongitude: preparedEntries[index]?.gpsLongitude,
        orientedThumbnails: preparedEntries[index]?.orientedThumbnails === true,
      })),
    }),
  })
}

async function uploadTravelMediaInternal({
  preparePath,
  completePath,
  mediaType,
  files,
  caption = '',
  onProgress,
  scheduler = null,
  shrinkPhotos = false,
}) {
  const selectedFiles = [...(files ?? [])].filter(Boolean)
  if (!selectedFiles.length) {
    return []
  }

  const oversizedFile = selectedFiles.find((file) => Number(file?.size || 0) > MAX_TRAVEL_MEDIA_FILE_SIZE)
  if (oversizedFile) {
    const error = new Error('File upload failed.')
    error.status = 400
    error.code = 'travel-media-too-large'
    throw error
  }

  if (preparePath && completePath) {
    return uploadTravelMediaWithPresignedUrls({
      preparePath,
      completePath,
      mediaType,
      files: selectedFiles,
      caption,
      onProgress,
      scheduler,
      shrinkPhotos,
    })
  }

  throw new Error('Travel media uploads require presigned object storage.')
}

export async function uploadTravelRecordMedia(recordId, mediaType, files, caption = '', options = {}) {
  return uploadTravelMediaInternal({
    preparePath: `/travel/records/${recordId}/media/presign`,
    completePath: `/travel/records/${recordId}/media/complete`,
    mediaType,
    files,
    caption,
    onProgress: options.onProgress,
  })
}

export async function uploadTravelMemoryMedia(memoryId, files, caption = '', options = {}) {
  return uploadTravelMediaInternal({
    preparePath: `/travel/memories/${memoryId}/media/presign`,
    completePath: `/travel/memories/${memoryId}/media/complete`,
    mediaType: 'PHOTO',
    files,
    caption,
    onProgress: options.onProgress,
    scheduler: options.scheduler,
    shrinkPhotos: options.shrinkPhotos === true,
  })
}

export function deleteTravelMedia(mediaId) {
  return request(`/travel/media/${mediaId}`, {
    method: 'DELETE',
  })
}

export function fetchTravelExchangeRates(currencies = []) {
  return request(buildUrl('/travel/exchange-rates', {
    currencies: currencies.filter(Boolean).join(','),
  }).replace(API_BASE, ''))
}

export function fetchTravelCategories() {
  return request('/travel/categories')
}

export function fetchTravelCommunityFeed(page = 0, size = 10) {
  return request(buildUrl('/travel/community-feed', { page, size }).replace(API_BASE, ''))
}

export function shareTravelPlan(planId, payload) {
  return request(`/travel/plans/${planId}/shares`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchTravelSharedExhibits(page = 0, size = 5) {
  return request(buildUrl('/travel/shared-exhibits', { page, size }).replace(API_BASE, ''))
}

export function fetchTravelSharedExhibit(shareId) {
  return request(`/travel/shared-exhibits/${shareId}`)
}

export function createTravelRoute(planId, payload) {
  return request(`/travel/plans/${planId}/routes`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateTravelRoute(routeId, payload) {
  return request(`/travel/routes/${routeId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export async function uploadTravelRouteGpxFiles(routeId, files) {
  const selectedFiles = [...(files ?? [])].filter(Boolean)
  if (!selectedFiles.length) {
    return []
  }

  const prepared = await request(`/travel/routes/${routeId}/gpx-files/presign`, {
    method: 'POST',
    body: JSON.stringify({
      files: selectedFiles.map((file) => ({
        originalFileName: file.name,
        contentType: 'application/gpx+xml',
        fileSize: file.size,
      })),
    }),
  })

  if (prepared?.uploadMode !== 'PRESIGNED' || !Array.isArray(prepared.uploads)
    || prepared.uploads.length !== selectedFiles.length) {
    throw new Error('Presigned GPX upload is unavailable.')
  }

  try {
    await Promise.all(prepared.uploads.map((target, index) =>
      uploadPresignedTravelMediaFile(target, selectedFiles[index]),
    ))

    return await request(`/travel/routes/${routeId}/gpx-files/complete`, {
      method: 'POST',
      body: JSON.stringify({
        files: prepared.uploads.map((target) => ({
          objectKey: target.objectKey,
          originalFileName: target.originalFileName,
          contentType: target.contentType,
          fileSize: target.fileSize,
        })),
      }),
    })
  } catch (error) {
    await request(`/travel/routes/${routeId}/gpx-files/abort`, {
      method: 'POST',
      body: JSON.stringify({
        objectKeys: prepared.uploads.map((target) => target.objectKey),
      }),
    }).catch(() => {})
    throw error
  }
}

export function deleteTravelRoute(routeId) {
  return request(`/travel/routes/${routeId}`, {
    method: 'DELETE',
  })
}

export function fetchFamilyAlbumBootstrap() {
  return request('/family-album/bootstrap')
}

export function fetchFamilyCategoryMediaPage(categoryId, page = 0, size = 10) {
  return request(buildUrl(`/family-album/categories/${categoryId}/media`, { page, size }).replace(API_BASE, ''))
}

export function fetchFamilyAlbumMediaPage(albumId, page = 0, size = 10) {
  return request(buildUrl(`/family-album/albums/${albumId}/media`, { page, size }).replace(API_BASE, ''))
}

export function searchFamilyUsers(query) {
  return request(buildUrl('/family-album/users/search', { q: query }).replace(API_BASE, ''))
}

export function createFamilyCategory(payload) {
  return request('/family-album/categories', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function uploadFamilyMedia(categoryId, files, caption = '') {
  const selectedFiles = [...(files ?? [])].filter(Boolean)
  if (!selectedFiles.length) {
    return []
  }

  const prepared = await request(`/family-album/media/presign?categoryId=${encodeURIComponent(categoryId)}`, {
    method: 'POST',
    body: JSON.stringify({
      files: selectedFiles.map((file) => ({
        originalFileName: file.name,
        contentType: resolveUploadContentType(file),
        fileSize: file.size,
      })),
    }),
  })

  if (prepared?.uploadMode !== 'PRESIGNED' || !Array.isArray(prepared.uploads)
    || prepared.uploads.length !== selectedFiles.length) {
    throw new Error('Presigned family media upload is unavailable.')
  }

  try {
    await Promise.all(prepared.uploads.map((target, index) =>
      uploadPresignedTravelMediaFile(target, selectedFiles[index]),
    ))

    return await request(`/family-album/media/complete?categoryId=${encodeURIComponent(categoryId)}`, {
      method: 'POST',
      body: JSON.stringify({
        caption,
        files: prepared.uploads.map((target) => ({
          objectKey: target.objectKey,
          originalFileName: target.originalFileName,
          contentType: target.contentType,
          fileSize: target.fileSize,
        })),
      }),
    })
  } catch (error) {
    await request(`/family-album/media/abort?categoryId=${encodeURIComponent(categoryId)}`, {
      method: 'POST',
      body: JSON.stringify({
        objectKeys: prepared.uploads.map((target) => target.objectKey),
      }),
    }).catch(() => {})
    throw error
  }
}

export function createFamilyAlbum(payload) {
  return request('/family-album/albums', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchDriveHomeSummary() {
  return request('/file/home-summary')
}

export function fetchDrivePage(params = {}) {
  return request(buildUrl('/file/list/page', params).replace(API_BASE, ''))
}

export function fetchDriveRecentFiles() {
  return request('/file/recent')
}

export function fetchDrivePhotos(params = {}) {
  return request(buildUrl('/file/photos', params).replace(API_BASE, ''))
}

export function fetchDriveFolderDestinations() {
  return request('/file/folders')
}

export function fetchTravelDriveFolderDestinations() {
  return request('/file/travel-folders')
}

export function fetchDriveTrashFiles() {
  return request('/file/trash')
}

export function initializeDriveUpload(files, parentId = null) {
  return request('/file/upload', {
    method: 'POST',
    body: JSON.stringify((files ?? []).map((file) => ({
      fileOriginName: file.name,
      fileFormat: file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() || '' : '',
      fileSize: file.size ?? 0,
      contentType: file.type || 'application/octet-stream',
      parentId,
      relativePath: file.driveRelativePath || file.webkitRelativePath || '',
      lastModified: file.lastModified ?? null,
    }))),
  })
}

export function completeDriveUpload(payload) {
  return request('/file/upload/complete', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function abortDriveUpload(payload) {
  return request('/file/upload/abort', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function uploadDriveFileWithProgress(target, file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', target.presignedUploadUrl, true)
    if (file?.type) {
      xhr.setRequestHeader('Content-Type', file.type)
    }
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable) {
        return
      }
      onProgress?.({
        loaded: event.loaded,
        total: event.total,
        percent: Math.round((event.loaded / event.total) * 100),
      })
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve()
        return
      }
      reject(new Error('File upload failed.'))
    }
    xhr.onerror = () => reject(new Error('File upload failed.'))
    xhr.onabort = () => reject(new Error('File upload failed.'))
    xhr.send(file)
  })
}

export function createDriveFolder(payload) {
  return request('/file/folder', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function renameDriveItem(fileId, fileName) {
  return request(`/file/${fileId}/rename`, {
    method: 'PATCH',
    body: JSON.stringify({ fileName }),
  })
}

export function updateDriveItemLock(fileId, locked) {
  return request(`/file/${fileId}/lock`, {
    method: 'PATCH',
    body: JSON.stringify({ locked }),
  })
}

export function moveDriveItemToTrash(fileId) {
  return request(`/file/${fileId}/trash`, {
    method: 'PATCH',
  })
}

export function restoreDriveItem(fileId) {
  return request(`/file/${fileId}/restore`, {
    method: 'PATCH',
  })
}

export function deleteDriveItem(fileId) {
  return request(`/file/${fileId}`, {
    method: 'DELETE',
  })
}

export function clearDriveTrash() {
  return request('/file/trash', {
    method: 'DELETE',
  })
}

export function moveDriveItem(fileId, targetParentId) {
  return request(`/file/${fileId}/move`, {
    method: 'PATCH',
    body: JSON.stringify({ targetParentId }),
  })
}

export function moveDriveItems(fileIds, targetParentId) {
  return request('/file/move', {
    method: 'PATCH',
    body: JSON.stringify({ fileIds, targetParentId }),
  })
}

export function restoreDriveItems(fileIds) {
  return request('/file/restore', {
    method: 'PATCH',
    body: JSON.stringify({ fileIds }),
  })
}

export function downloadDriveItems(fileIds) {
  return downloadFile('/file/download', 'calendrive-selection.zip', {
    method: 'POST',
    body: JSON.stringify({ fileIds }),
  })
}

export function fetchDriveSharedReceived() {
  return request('/file/share/shared/list')
}

export function fetchDriveSharedSent() {
  return request('/file/share/sent/list')
}

export function searchDriveShareRecipients(query) {
  return request(buildUrl('/file/share/search-users', { q: query }).replace(API_BASE, ''))
}

export function fetchDriveShareInfo(fileId) {
  return request(`/file/share/${fileId}`)
}

export function createDriveDownloadLink(fileId, payload) {
  return request(`/file/${fileId}/download-links`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchDriveDownloadLinks(fileId) {
  return request(`/file/${fileId}/download-links`)
}

export function revokeDriveDownloadLink(linkId) {
  return request(`/file/download-links/${linkId}`, {
    method: 'DELETE',
  })
}

export function shareDriveFiles(fileIds, recipientLoginId) {
  return request('/file/share', {
    method: 'POST',
    body: JSON.stringify({ fileIds, recipientLoginId }),
  })
}

export function cancelDriveShare(fileIds, recipientLoginId) {
  return request('/file/share/cancel', {
    method: 'POST',
    body: JSON.stringify({ fileIds, recipientLoginId }),
  })
}

export function cancelAllDriveShares(fileIds) {
  return request('/file/share/cancel-all', {
    method: 'POST',
    body: JSON.stringify({ fileIds }),
  })
}

export function saveSharedDriveFile(fileId, parentId = null) {
  return request(`/file/share/shared/${fileId}/save`, {
    method: 'POST',
    body: JSON.stringify({ targetParentId: parentId }),
  })
}

export function fetchDriveAdminDashboard() {
  return request('/administrator/dashboard')
}

export function fetchDriveStorageAnalytics() {
  return request('/administrator/storage-analytics')
}

export function updateDriveUserStatus(userId, active) {
  return request(`/administrator/users/${userId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ active }),
  })
}

export function updateDriveStorageCapacity(providerCapacityBytes) {
  return request('/administrator/storage-capacity', {
    method: 'PATCH',
    body: JSON.stringify({ providerCapacityBytes }),
  })
}

export function fetchDriveProfileSettings() {
  return request('/feater/settings/me')
}

export function updateDriveProfileSettings(payload) {
  return request('/feater/settings/me', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function uploadDriveProfileImage(file) {
  const formData = new FormData()
  formData.append('image', file)
  return request('/feater/settings/me/profile-image', {
    method: 'POST',
    body: formData,
  })
}

export function deletePrivacyAiAnalysisHistory() {
  return request('/privacy/ai-analysis-history', {
    method: 'DELETE',
  })
}

export function revokePrivacyPublicDownloadLinks() {
  return request('/privacy/public-download-links', {
    method: 'DELETE',
  })
}

export function revokePrivacyTravelPublicMediaShares() {
  return request('/privacy/travel-public-media-shares', {
    method: 'DELETE',
  })
}

export function removePrivacyPhotoLocationMetadata() {
  return request('/privacy/photo-location-metadata', {
    method: 'DELETE',
  })
}

export function cleanupPrivacySensitiveData() {
  return request('/privacy/cleanup', {
    method: 'POST',
  })
}

export function downloadPrivacyDataExport({ from, to, secondaryPin } = {}) {
  const payload = { secondaryPin }
  if (from) {
    payload.from = from
  }
  if (to) {
    payload.to = to
  }

  const fallbackFileName = from && to
    ? `calen-data-export-${from}_to_${to}.zip`
    : 'calen-data-export.zip'

  return downloadFile('/privacy/data-export', fallbackFileName, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchRecurringLedgerRules() {
  return request('/recurring-ledger/rules')
}

export function createRecurringLedgerRule(payload) {
  return request('/recurring-ledger/rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateRecurringLedgerRule(id, payload) {
  return request('/recurring-ledger/rules/' + id, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteRecurringLedgerRule(id) {
  return request('/recurring-ledger/rules/' + id + '/permanent', {
    method: 'DELETE',
  })
}

export function fetchRecurringLedgerOccurrences() {
  return request('/recurring-ledger/occurrences/pending')
}

export function approveRecurringLedgerOccurrence(id) {
  return request('/recurring-ledger/occurrences/' + id + '/approve', {
    method: 'POST',
  })
}

export function skipRecurringLedgerOccurrence(id) {
  return request('/recurring-ledger/occurrences/' + id + '/skip', {
    method: 'POST',
  })
}
