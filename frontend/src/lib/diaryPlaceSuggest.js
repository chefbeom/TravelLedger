// Pure helpers and Korean copy for the AI place finder of the diary map. No DOM access.
// The model only names places; coordinates come from the user's own records or from the user.
import { assistErrorMessage } from './diaryAssist.js'
import { similarName } from './diaryPins.js'

export const SUGGEST_COPY = Object.freeze({
  button: 'AI로 장소 찾기',
  busy: '찾는 중…',
  cancel: '취소',
  again: '다시 찾기',
  title: 'AI 장소 추천',
  found: n => `예상 방문 장소 ${n}곳`,
  foundLive: n => `예상 방문 장소 ${n}곳을 찾았습니다.`,
  sendSummary: '보낼 내용',
  sendWithLedger: n => `본문 + 가계부 ${n}건`,
  sendTextOnly: '본문만',
  includeLedger: n => `이날 가계부 지출 내역도 보내기 (${n}건)`,
  notice: '‘AI로 장소 찾기’를 누르면 일기 본문과, 고르면 이날 가계부 지출의 시간·이름·분류가 관리자가 연결한 AI 서버로 전송됩니다. 금액과 메모는 보내지 않습니다. 추천은 틀릴 수 있으니 확인한 뒤 추가해 주세요. 위치를 모르는 장소는 장소 이름만 장소 검색 서비스로 찾아봅니다.',
  evidenceText: quote => `본문 ‘${quote}’`,
  evidenceLedger: (time, title) => `가계부 ${[time, title].filter(Boolean).join(' ')}`,
  evidenceLedgerPlain: '가계부 내역',
  locationTravel: '결제와 연결된 여행 기록 위치',
  locationDay: label => `이날 기록 ‘${label}’ 위치`,
  locationMine: label => `내 장소 ‘${label}’ 위치`,
  locationUnknown: '위치를 모릅니다. 지도에서 정해 주세요.',
  locationSearch: '지도 검색에서 찾은 위치입니다. 맞는 곳을 골라 주세요.',
  searchByName: '지도에서 검색',
  locationChoose: '같은 이름의 내 장소가 여러 곳입니다. 하나를 고르세요.',
  linkTo: quote => `본문 ‘${quote}’에 연결`,
  addPin: '핀으로 추가',
  dismiss: '무시',
  placeOnMap: '지도에서 위치 찍기',
  addAllKnown: n => `위치를 아는 ${n}곳 모두 추가`,
  hiddenCount: n => `이미 핀이 있는 ${n}곳은 뺐습니다.`,
  none: '방문한 장소를 찾지 못했습니다. 위에서 검색하거나 지도를 눌러 직접 추가해 보세요.',
  truncated: '본문이 길어 앞부분 6,000자만 보냈습니다.',
  linkFailed: quote => `본문이 바뀌어 ‘${quote}’에 연결하지 못했습니다. 핀만 추가했습니다.`,
  privacyCancelled: '금액 숨김이 켜져 요청을 취소했습니다.',
  noInput: '일기 본문을 쓰거나 가계부 내역이 있어야 장소를 찾을 수 있습니다.',
  manualStillWorks: '직접 핀을 추가하는 기능은 그대로 쓸 수 있습니다.',
  checking: 'AI 연결 상태를 확인하는 중입니다.',
})

export const PLACE_ERROR_OVERRIDES = Object.freeze({
  DIARY_ASSIST_BUSY: '이미 장소를 찾는 중입니다. 잠시 후 다시 시도해 주세요.',
  DIARY_ASSIST_BAD_OUTPUT: 'AI가 사용할 수 없는 결과를 보냈습니다. 다시 찾아 주세요.',
  DIARY_ASSIST_TIMEOUT: 'AI 응답이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해 주세요.',
  CANCELLED: '장소 찾기를 취소했습니다.',
})
export const PLACE_ERROR_FALLBACK = '장소를 찾지 못했습니다. 잠시 후 다시 시도해 주세요.'
const MANUAL_NOTE_CODES = new Set(['DIARY_ASSIST_DISABLED', 'DIARY_ASSIST_NOT_CONNECTED'])

export function buildPlaceSuggestPayload({ text, includeLedger, hideAmounts }) {
  return { text: String(text ?? ''), includeLedger: !hideAmounts && Boolean(includeLedger) }
}
export function expenseCount(daySources) {
  return (daySources?.ledger || []).filter(entry => entry && entry.entryType === 'EXPENSE' && !entry.cancelledAt && !entry.adjustmentType).length
}
export function canSuggest({ text, includeLedger, hideAmounts, ledgerCount }) {
  return String(text ?? '').trim() !== '' || (!hideAmounts && Boolean(includeLedger) && Number(ledgerCount) > 0)
}

const finite = value => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null
function parseLocation(raw) {
  if (!raw || typeof raw !== 'object') return null
  const lat = finite(raw.lat), lng = finite(raw.lng)
  if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return {
    lat, lng, matchedBy: typeof raw.matchedBy === 'string' ? raw.matchedBy : '',
    sourceKind: typeof raw.sourceKind === 'string' ? raw.sourceKind : null,
    sourceId: raw.sourceId != null && Number(raw.sourceId) > 0 ? Number(raw.sourceId) : null,
    label: typeof raw.label === 'string' ? raw.label : '', region: typeof raw.region === 'string' ? raw.region : '',
    origin: raw.origin === 'SEARCH' ? 'SEARCH' : 'MY_PLACE',
  }
}
// Returns null for a response that is not the documented shape; bad items are dropped one by one.
export function parseSuggestResponse(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.suggestions)) return null
  const suggestions = raw.suggestions.flatMap((item, index) => {
    if (!item || typeof item !== 'object' || typeof item.name !== 'string' || !item.name.trim()) return []
    const ledgerIds = Array.isArray(item.ledgerIds) ? item.ledgerIds.map(Number).filter(Number.isFinite) : []
    const start = Number.isInteger(item.textStart) ? item.textStart : null, end = Number.isInteger(item.textEnd) ? item.textEnd : null
    const quote = typeof item.textQuote === 'string' && item.textQuote ? item.textQuote : null
    const alternatives = (Array.isArray(item.alternatives) ? item.alternatives : []).map(parseLocation).filter(Boolean).slice(0, 3)
    return [{
      key: typeof item.key === 'string' && item.key ? item.key : `s${index + 1}`, name: item.name.trim(), textQuote: quote,
      textStart: quote && start != null && end != null ? start : null, textEnd: quote && start != null && end != null ? end : null,
      ledgerIds, location: parseLocation(item.location), alternatives,
    }]
  })
  return { suggestions, usedLedgerCount: Number(raw.usedLedgerCount) || 0, textTruncated: raw.textTruncated === true }
}
// A suggestion is not offered again when the diary already has a pin for the same place.
export function splitSuggestions(suggestions, pins) {
  const visible = suggestions.filter(suggestion => !pins.some(pin => similarName(pin.name, suggestion.name)
    || (pin.sourceKind === 'LEDGER_ENTRY' && suggestion.ledgerIds.includes(Number(pin.sourceId)))))
  return { visible, hiddenCount: suggestions.length - visible.length }
}
export function findQuoteRange(text, quote, hintStart = null) {
  const source = String(text ?? '')
  if (!quote) return null
  if (Number.isInteger(hintStart) && hintStart >= 0 && source.startsWith(quote, hintStart)) return { start: hintStart, end: hintStart + quote.length }
  const index = source.indexOf(quote)
  return index < 0 ? null : { start: index, end: index + quote.length }
}
// -> input for createPin, or null when there is no position to use.
export function suggestionToPin(suggestion, { alternativeIndex = 0, center = null } = {}) {
  if (center) return { name: suggestion.name, lat: center.lat, lng: center.lng, source: 'AI', sourceKind: null, sourceId: null }
  const spot = suggestion.location || (suggestion.alternatives.length ? suggestion.alternatives[Math.min(Math.max(alternativeIndex, 0), suggestion.alternatives.length - 1)] : null)
  if (!spot) return null
  if (spot.origin === 'SEARCH') return { name: suggestion.name, lat: spot.lat, lng: spot.lng, source: 'AI', sourceKind: null, sourceId: null }
  return { name: suggestion.name, lat: spot.lat, lng: spot.lng, source: 'AI', sourceKind: spot.sourceKind, sourceId: spot.sourceId }
}
const clock = value => typeof value === 'string' ? value.slice(0, 5) : ''
export function evidenceLabels(suggestion, daySources, { hideAmounts = false } = {}) {
  const labels = []
  if (suggestion.textQuote) labels.push(SUGGEST_COPY.evidenceText(suggestion.textQuote))
  for (const id of suggestion.ledgerIds) {
    const entry = hideAmounts ? null : (daySources?.ledger || []).find(item => Number(item.id) === Number(id))
    const label = entry?.title ? SUGGEST_COPY.evidenceLedger(clock(entry.entryTime), entry.title) : SUGGEST_COPY.evidenceLedgerPlain
    if (!labels.includes(label)) labels.push(label)
  }
  return labels
}
export function locationLabel(suggestion) {
  const spot = suggestion.location
  if (!spot) {
    if (!suggestion.alternatives.length) return SUGGEST_COPY.locationUnknown
    return suggestion.alternatives[0]?.origin === 'SEARCH' ? SUGGEST_COPY.locationSearch : SUGGEST_COPY.locationChoose
  }
  if (spot.matchedBy === 'LEDGER_TRAVEL') return SUGGEST_COPY.locationTravel
  if (spot.matchedBy === 'DAY_RECORD') return SUGGEST_COPY.locationDay(spot.label || suggestion.name)
  return SUGGEST_COPY.locationMine(spot.label || suggestion.name)
}
export function alternativeLabel(alternative) { return [alternative.label, alternative.region].filter(Boolean).join(' · ') }
// -> { message, retryAfterSeconds, code, field }
export function placeErrorMessage(error, opts = {}) {
  const info = assistErrorMessage(error, opts)
  if (PLACE_ERROR_OVERRIDES[info.code]) return { ...info, message: PLACE_ERROR_OVERRIDES[info.code] }
  if (!info.code) return { ...info, message: PLACE_ERROR_FALLBACK }
  if (MANUAL_NOTE_CODES.has(info.code)) return { ...info, message: `${info.message} ${SUGGEST_COPY.manualStillWorks}` }
  return info
}
