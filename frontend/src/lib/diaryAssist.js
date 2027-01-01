// Pure helpers and Korean copy for the diary AI helper panel. No DOM access.
import { DIARY_MAX_LENGTH } from './calendarDiary.js'

export const DIARY_ASSIST_LIMITS = Object.freeze({ maxRows: 12, keywordMax: 40, detailMax: 300, notesMax: 4000, maxItems: 30, draftKeepMax: 6000 })
export const ASSIST_CLIENT_TIMEOUT_MS = 120000
export const ASSIST_STATUS_TTL_MS = 60000
export const ASSIST_STORAGE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000
export const ASSIST_STORAGE_PREFIX = 'calen:diary-assist:'

export const ASSIST_NOTICE = '‘초안 만들기’를 누르면 메모, 키워드, 고른 기록이 관리자가 연결한 AI 서버로 전송됩니다.'

export const ASSIST_MODES = Object.freeze([{ value: 'NEW', label: '새로 쓰기' }, { value: 'CONTINUE', label: '이어 쓰기' }])
export const ASSIST_TONES = Object.freeze([{ value: 'PLAIN', label: '담백하게' }, { value: 'WARM', label: '따뜻하게' }, { value: 'REFLECTIVE', label: '돌아보며' }, { value: 'INTENSE', label: '진하게' }])
export const ASSIST_LENGTHS = Object.freeze([
  { value: 'SHORT', label: '짧게 (약 300자)', short: '짧게' },
  { value: 'MEDIUM', label: '보통 (약 600자)', short: '보통' },
  { value: 'LONG', label: '길게 (약 1,000자)', short: '길게' },
])

export const ASSIST_COPY = Object.freeze({
  toggle: 'AI로 쓰기',
  title: 'AI 일기 도움',
  closeWide: 'AI 도움 닫기',
  closeStep: '일기로',
  keywordPlaceholder: '예: 동네 빵집',
  detailPlaceholder: '세부 내용 (선택)',
  keywordListLabel: '키워드 (일어난 순서)',
  addKeyword: '키워드 추가',
  rowLimit: '키워드는 12개까지 넣을 수 있습니다.',
  notesLabel: '전체 메모',
  notesHint: '적은 순서를 따라 일기로 정리합니다.',
  notesPlaceholder: '예: 아침에 동네 빵집에 들렀다. 오후에는 비가 와서 집에서 책을 읽었다. 조금 피곤했지만 마음은 편했다.',
  keywordsSummary: '키워드 (선택)',
  keywordsEmpty: '꼭 들어갈 낱말이 있을 때',
  keywordsCount: count => `${count}개`,
  optionsSummary: '방식·분량',
  modeLabel: '방식',
  toneLabel: '분위기',
  lengthLabel: '분량',
  includeItems: count => `오늘 기록 함께 보내기 (${count}개)`,
  itemsLoading: '기록을 불러오는 중입니다.',
  itemsEmpty: '이 날짜에 보낼 기록이 없습니다.',
  itemsTruncated: '기록이 많아 처음 30개만 보낼 수 있습니다.',
  includeAmounts: '금액도 함께 보내기',
  includeExisting: '지금까지 쓴 일기도 참고하기',
  continueNeedsText: '이어 쓰기에는 지금까지 쓴 일기가 필요합니다.',
  generate: '초안 만들기',
  generating: '만드는 중…',
  cancel: '취소',
  regenerate: '다시 만들기',
  insert: '일기에 넣기',
  append: '끝에 추가',
  appendContinue: '끝에 이어 붙이기',
  replace: '전체 바꾸기',
  discard: '초안 버리기',
  draftLabel: 'AI 초안',
  draftCount: count => `${count.toLocaleString('ko-KR')}자`,
  draftBusy: '초안을 만드는 중입니다.',
  draftReady: '초안이 준비되었습니다. 확인한 뒤 일기에 넣어 주세요.',
  draftDiscarded: '초안을 버렸습니다.',
  cancelled: '초안 만들기를 취소했습니다.',
  checking: 'AI 연결 상태를 확인하는 중입니다.',
  statusFailed: 'AI 연결 상태를 확인하지 못했습니다.',
  recheck: '다시 확인',
  offline: '오프라인 상태입니다. 연결된 뒤 다시 시도해 주세요.',
  disabled: '관리자가 일기 AI 도움을 꺼 두었습니다.',
  notConnected: '일기 AI 도움에 연결된 AI 서버가 없습니다.',
  misconfigured: 'AI 서버 설정을 확인해야 합니다.',
  adminHint: '관리자 페이지 › AI 및 서버 제어판 › AI 연결에서 ‘일기 도움’을 서버에 연결하고 켜 주세요.',
  toneUnavailable: label => `‘${label}’는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.`,
  toneAdminHint: '관리자 페이지 › AI 및 서버 제어판 › AI 연결에서 ‘일기 도움 · 진하게 전용’의 서버 설정을 확인하거나 꺼 주세요.',
  toneRefused: '고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.',
  keepNotice: '초안은 확인한 뒤에만 일기에 들어갑니다. 입력한 내용은 이 브라우저에만 임시 보관됩니다.',
  storageFailed: '이 브라우저에 입력을 보관하지 못했습니다.',
  blockedByConflict: '먼저 위의 저장 충돌을 해결해 주세요.',
  appendTooLong: '일기는 16,000자까지 쓸 수 있습니다. 초안을 줄이거나 ‘전체 바꾸기’를 사용해 주세요.',
  applyComposing: '입력 중인 글자를 완성한 뒤 넣어 주세요.',
  applyNotEmpty: '일기에 내용이 생겨 넣지 않았습니다. ‘끝에 추가’를 사용해 주세요.',
  applyUnavailable: '지금은 일기에 넣을 수 없습니다.',
  applied: 'AI 초안을 넣었습니다.',
  undo: '되돌리기',
  dismiss: '알림 닫기',
  undone: '넣기 전으로 되돌렸습니다.',
  undoImpossible: '그 뒤에 일기를 고쳐서 되돌릴 수 없습니다.',
  confirmTitle: '일기 전체를 바꿀까요?',
  confirmLabel: '전체 바꾸기',
  confirmMessage: (chars, linkCount) => `지금 쓴 일기 ${chars.toLocaleString('ko-KR')}자를 AI 초안으로 바꿉니다.${linkCount > 0 ? ` 연결된 기록 ${linkCount}개도 해제됩니다.` : ''} 바꾼 직후에는 ‘되돌리기’로 되돌릴 수 있습니다.`,
  errInputNeeded: '전체 메모나 키워드 중 하나는 입력해 주세요.',
  errKeywordFirst: '키워드를 먼저 입력해 주세요.',
  retryWait: seconds => `${formatRetryAfter(seconds)} 뒤에 다시 시도할 수 있습니다.`,
  moved: (from, to) => `키워드 ${from}${josaEulReul(from)} ${to}번째로 옮겼습니다.`,
  removed: n => `키워드 ${n}${josaEulReul(n)} 삭제했습니다.`,
})

export const ASSIST_ERROR_FALLBACK = '초안을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const ASSIST_ERROR_COPY = Object.freeze({
  DIARY_ASSIST_INVALID: '입력 내용을 확인해 주세요.',
  DIARY_ASSIST_DISABLED: '관리자가 일기 AI 도움을 꺼 두었습니다.',
  DIARY_ASSIST_NOT_CONNECTED: '일기 AI 도움에 연결된 AI 서버가 없습니다.',
  DIARY_ASSIST_RATE_LIMITED: '요청이 많습니다. {retry} 뒤에 다시 시도해 주세요.',
  DIARY_ASSIST_BUSY: '이미 초안을 만드는 중입니다. 잠시 후 다시 시도해 주세요.',
  DIARY_ASSIST_QUEUE_FULL: 'AI 서버가 바쁩니다. {retry} 뒤에 다시 시도해 주세요.',
  DIARY_ASSIST_TIMEOUT: 'AI 응답이 너무 오래 걸려 중단했습니다. 분량을 줄이거나 잠시 후 다시 시도해 주세요.',
  DIARY_ASSIST_PROVIDER_UNREACHABLE: 'AI 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  DIARY_ASSIST_PROVIDER_ERROR: 'AI 서버가 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  DIARY_ASSIST_BAD_OUTPUT: 'AI가 사용할 수 없는 결과를 보냈습니다. 다시 만들어 주세요.',
  UNAUTHORIZED: '로그인이 필요합니다. 다시 로그인해 주세요.',
  NETWORK: '서버에 연결하지 못했습니다. 연결을 확인해 주세요.',
  CANCELLED: '초안 만들기를 취소했습니다.',
})
const RETRY_FALLBACK = '잠시 후'

// "을/를" for a number written in digits: the last digit decides the final consonant.
function josaEulReul(n) { return [0, 1, 3, 6, 7, 8].includes(Math.abs(Number(n)) % 10) ? '을' : '를' }

const countChars = value => Array.from(String(value ?? '')).length
const clip = (value, max) => Array.from(String(value ?? '')).slice(0, max).join('')

export function formatRetryAfter(seconds) {
  const n = Math.max(1, Math.ceil(Number(seconds) || 0))
  return n < 60 ? `${n}초` : `${Math.ceil(n / 60)}분`
}

// ---- form -----------------------------------------------------------------
let rowSeq = 0
const newRow = (text = '', detail = '') => ({ id: ++rowSeq, text, detail })

export function createAssistForm() {
  return {
    keywords: [],
    notes: '', mode: 'NEW', tone: 'PLAIN', length: 'MEDIUM',
    includeItems: false, selectedItemKeys: [], includeAmounts: false, includeExistingText: false,
  }
}
export function addKeywordRow(form) {
  if (form.keywords.length >= DIARY_ASSIST_LIMITS.maxRows) return form
  return { ...form, keywords: [...form.keywords, newRow()] }
}
export function removeKeywordRow(form, index) {
  if (index < 0 || index >= form.keywords.length) return form
  return { ...form, keywords: form.keywords.filter((_, i) => i !== index) }
}
export function moveKeywordRow(form, index, delta) {
  const to = index + delta
  if (index < 0 || index >= form.keywords.length || to < 0 || to >= form.keywords.length || !delta) return form
  const keywords = [...form.keywords]
  const [row] = keywords.splice(index, 1)
  keywords.splice(to, 0, row)
  return { ...form, keywords }
}

export function validateAssistForm(form, { editorText = '' } = {}) {
  const errors = {}
  let filled = 0
  form.keywords.forEach((row, index) => {
    const hasText = String(row.text ?? '').trim() !== '', hasDetail = String(row.detail ?? '').trim() !== ''
    if (hasText) filled++
    else if (hasDetail) errors[`keywords.${index}.text`] = ASSIST_COPY.errKeywordFirst
  })
  // The memo or one keyword is enough; a detail without its keyword is reported on that row first.
  if (!filled && !Object.keys(errors).length && !String(form.notes ?? '').trim()) errors.notes = ASSIST_COPY.errInputNeeded
  if (form.mode === 'CONTINUE' && !String(editorText ?? '').trim()) errors.mode = ASSIST_COPY.continueNeedsText
  return { ok: !Object.keys(errors).length, errors, firstErrorKey: Object.keys(errors)[0] ?? null }
}

// ---- day items ------------------------------------------------------------
const clock = value => typeof value === 'string' ? value.slice(0, 5) : ''
const KIND_ORDER = ['EVENT', 'LEDGER_ENTRY', 'TRAVEL_RECORD', 'PLACE_VISIT']

// Labels never contain amounts. Only the current day's own sources are offered.
export function diaryAssistItemOptions(daySources, { hideAmounts = false, date = '' } = {}) {
  const src = daySources || {}
  const sourcesReady = ['events', 'ledger', 'travel-records', 'places'].every(key => Array.isArray(src[key]))
  if (hideAmounts) return { options: [], sourcesReady, truncated: false }
  const make = (kind, id, prefix, time, rest) => ({ key: `${kind}:${id}`, kind, id, label: [prefix, time, rest].filter(Boolean).join(' '), sortTime: time && time !== '종일' ? time : '' })
  const all = [
    ...(src.events || []).filter(x => !date || typeof x.startDate !== 'string' || (x.startDate <= date && (x.endDate || x.startDate) >= date))
      .map(x => make('EVENT', x.id, '[일정]', x.allDay ? '종일' : clock(x.startTime), x.title || '일정')),
    ...(src.ledger || []).map(x => make('LEDGER_ENTRY', x.id, '[가계부]', clock(x.entryTime), x.title || '가계부 거래')),
    ...(src['travel-records'] || []).map(x => make('TRAVEL_RECORD', x.id, '[여행]', clock(x.time || x.recordTime), x.title || '여행 기록')),
    ...(src.places || []).filter(x => x.sourceKind === 'VISIT')
      .map(x => make('PLACE_VISIT', x.id, '[방문]', clock(x.time), [x.placeName, x.title].filter(Boolean).join(' · ') || '위치 기록')),
  ].filter(x => x.id != null && Number(x.id) > 0)
  // Timed items first (ascending), then the rest; the kind order is kept inside a time (stable sort).
  const rank = item => item.sortTime ? 0 : 1
  const sorted = all.map((item, index) => ({ item, index })).sort((a, b) => rank(a.item) - rank(b.item)
    || (a.item.sortTime < b.item.sortTime ? -1 : a.item.sortTime > b.item.sortTime ? 1 : 0)
    || KIND_ORDER.indexOf(a.item.kind) - KIND_ORDER.indexOf(b.item.kind) || a.index - b.index).map(x => x.item)
  return { options: sorted.slice(0, DIARY_ASSIST_LIMITS.maxItems), sourcesReady, truncated: sorted.length > DIARY_ASSIST_LIMITS.maxItems }
}

export function buildAssistPayload(form, { editorText = '', hideAmounts = false, options = [] } = {}) {
  const keywords = form.keywords
    .map(row => ({ text: String(row.text ?? '').trim(), detail: String(row.detail ?? '').trim() }))
    .filter(row => row.text)
  const selected = new Set(form.selectedItemKeys)
  const chosen = hideAmounts || !form.includeItems ? [] : options.filter(option => selected.has(option.key))
  const hasMoney = chosen.some(option => option.kind === 'LEDGER_ENTRY' || option.kind === 'TRAVEL_RECORD')
  const withExisting = (form.mode === 'CONTINUE' || form.includeExistingText) && String(editorText ?? '').trim()
  return {
    mode: form.mode,
    keywords,
    notes: String(form.notes ?? '').trim(),
    tone: form.tone,
    length: form.length,
    items: chosen.map(option => ({ kind: option.kind, id: option.id })),
    includeAmounts: Boolean(!hideAmounts && form.includeItems && form.includeAmounts && hasMoney),
    existingText: withExisting ? editorText : null,
  }
}

// Appends after the existing text without touching a single existing character (links stay valid).
export function appendDiaryText(text, addition, max = DIARY_MAX_LENGTH) {
  const base = String(text ?? '')
  const separator = base === '' || base.endsWith('\n\n') ? '' : base.endsWith('\n') ? '\n' : '\n\n'
  const next = `${base}${separator}${addition}`
  return next.length > max ? null : next
}

// ---- local storage (this browser only) --------------------------------------
export function assistStoragePrefix(userId) { return `${ASSIST_STORAGE_PREFIX}${encodeURIComponent(String(userId))}:` }
export function assistStorageKey(userId, date) { return `${assistStoragePrefix(userId)}${date}` }

export function isAssistStatePristine(form, lastDraft = '') {
  const base = createAssistForm()
  return !lastDraft && !form.notes && form.mode === base.mode && form.tone === base.tone && form.length === base.length
    && !form.includeItems && !form.includeExistingText && form.keywords.every(row => !row.text && !row.detail)
}

export function serializeAssistState(form, lastDraft = '', now = Date.now()) {
  return JSON.stringify({
    v: 1, savedAt: now,
    keywords: form.keywords.map(row => ({ text: row.text, detail: row.detail })),
    notes: form.notes, mode: form.mode, tone: form.tone, length: form.length,
    includeItems: Boolean(form.includeItems), selectedItemKeys: [...form.selectedItemKeys],
    includeExistingText: Boolean(form.includeExistingText),
    lastDraft: clip(lastDraft, DIARY_ASSIST_LIMITS.draftKeepMax),
  })
}

export function parseAssistState(raw) {
  let value
  try { value = JSON.parse(raw) } catch { return null }
  if (!value || typeof value !== 'object' || value.v !== 1 || !Array.isArray(value.keywords)) return null
  const pick = (candidate, list, fallback) => list.some(item => item.value === candidate) ? candidate : fallback
  // Blank rows are not kept (earlier versions always saved at least two); a row with only a detail is.
  const keywords = value.keywords
    .filter(row => String(row?.text ?? '').trim() || String(row?.detail ?? '').trim())
    .slice(0, DIARY_ASSIST_LIMITS.maxRows)
    .map(row => newRow(clip(row?.text, DIARY_ASSIST_LIMITS.keywordMax), clip(row?.detail, DIARY_ASSIST_LIMITS.detailMax)))
  return {
    savedAt: Number(value.savedAt) || 0,
    lastDraft: typeof value.lastDraft === 'string' ? clip(value.lastDraft, DIARY_ASSIST_LIMITS.draftKeepMax) : '',
    form: {
      keywords,
      notes: clip(value.notes, DIARY_ASSIST_LIMITS.notesMax),
      mode: pick(value.mode, ASSIST_MODES, 'NEW'), tone: pick(value.tone, ASSIST_TONES, 'PLAIN'), length: pick(value.length, ASSIST_LENGTHS, 'MEDIUM'),
      includeItems: value.includeItems === true,
      selectedItemKeys: Array.isArray(value.selectedItemKeys) ? value.selectedItemKeys.filter(key => typeof key === 'string' && key.length <= 40).slice(0, 200) : [],
      includeAmounts: false, // never restored: consent is asked again for every request
      includeExistingText: value.includeExistingText === true,
    },
  }
}

function storageKeys(storage) {
  const keys = []
  for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key != null) keys.push(key) }
  return keys
}
// Removes this user's saved helper inputs older than maxAgeMs. Other users' keys and diary drafts are untouched.
export function pruneAssistStorage(storage, userId, now = Date.now(), maxAgeMs = ASSIST_STORAGE_MAX_AGE_MS) {
  const prefix = assistStoragePrefix(userId)
  let removed = 0
  for (const key of storageKeys(storage)) {
    if (!key.startsWith(prefix)) continue
    let savedAt = NaN
    try { savedAt = Number(JSON.parse(storage.getItem(key))?.savedAt) } catch { /* unreadable: treated as expired */ }
    if (!Number.isFinite(savedAt) || now - savedAt > maxAgeMs) { storage.removeItem(key); removed++ }
  }
  return removed
}
export function clearAssistState(storage, userId, date) { storage.removeItem(assistStorageKey(userId, date)) }

// ---- errors ---------------------------------------------------------------
// -> { message, retryAfterSeconds, code, field }
export function assistErrorMessage(error, { timedOut = false } = {}) {
  const details = error?.details && typeof error.details === 'object' ? error.details : {}
  const status = Number(error?.status) || 0
  const retry = Number(details.retryAfterSeconds)
  const retryAfterSeconds = Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : null
  const field = typeof details.field === 'string' && details.field ? details.field : null
  const render = template => retryAfterSeconds ? template.replace('{retry}', formatRetryAfter(retryAfterSeconds)) : template.replace('{retry} 뒤에', RETRY_FALLBACK)
  if (error?.name === 'AbortError') {
    return timedOut
      ? { message: ASSIST_ERROR_COPY.DIARY_ASSIST_TIMEOUT, retryAfterSeconds: null, code: 'DIARY_ASSIST_TIMEOUT', field: null }
      : { message: ASSIST_ERROR_COPY.CANCELLED, retryAfterSeconds: null, code: 'CANCELLED', field: null }
  }
  let code = typeof details.code === 'string' ? details.code : ''
  if (!ASSIST_ERROR_COPY[code]) code = ''
  if (!code) {
    if (status === 401 || status === 403) code = 'UNAUTHORIZED'
    else if (status === 429) code = 'DIARY_ASSIST_RATE_LIMITED'
    else if (status === 504) code = 'DIARY_ASSIST_TIMEOUT'
    else if (!status) code = 'NETWORK'
  }
  if (!code) return { message: ASSIST_ERROR_FALLBACK, retryAfterSeconds, code: '', field }
  if (code === 'DIARY_ASSIST_INVALID') {
    const serverMessage = typeof details.message === 'string' && details.message.trim() ? details.message.trim() : ''
    return { message: serverMessage || ASSIST_ERROR_COPY[code], retryAfterSeconds: null, code, field }
  }
  // Only the chosen tone is refused: the other tones still work.
  if (code === 'DIARY_ASSIST_NOT_CONNECTED' && field === 'tone') return { message: ASSIST_COPY.toneRefused, retryAfterSeconds, code, field }
  return { message: render(ASSIST_ERROR_COPY[code]), retryAfterSeconds, code, field }
}

// Server field ("keywords[1].text") -> form error key ("keywords.1.text"). The server counts the
// keywords that were sent (empty rows are dropped), so rowIndexes maps them back to form rows.
export function assistFieldToErrorKey(field, rowIndexes = null) {
  if (typeof field !== 'string' || !field) return null
  const keyword = /^keywords\[(\d+)\]\.(text|detail)$/.exec(field)
  if (keyword) return `keywords.${rowIndexes ? rowIndexes[Number(keyword[1])] ?? keyword[1] : keyword[1]}.${keyword[2]}`
  if (field === 'keywords') return null // there may be no row at all: the alert alone reports it
  if (field === 'notes' || field === 'mode') return field
  if (field === 'existingText') return 'mode'
  return null
}

export { countChars as assistCharCount }
