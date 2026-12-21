import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PLACE_ERROR_FALLBACK, SUGGEST_COPY, buildPlaceSuggestPayload, canSuggest, evidenceLabels, expenseCount, findQuoteRange, locationLabel, parseSuggestResponse, placeErrorMessage,
  splitSuggestions, suggestionToPin,
} from '../../src/lib/diaryPlaceSuggest.js'
import { ASSIST_ERROR_COPY } from '../../src/lib/diaryAssist.js'

const known = { key: 's1', name: '메가박스 홍대', textQuote: '메가박스 홍대', textStart: 4, textEnd: 11, ledgerIds: [12], location: { lat: 37.556812, lng: 126.922401, matchedBy: 'MY_PLACE', sourceKind: 'RECORD_PLACE', sourceId: 40, label: '메가박스 홍대점' }, alternatives: [] }
const unknown = { key: 's2', name: '망원 한강공원', textQuote: '망원 한강공원', textStart: 27, textEnd: 34, ledgerIds: [], location: null, alternatives: [] }
const choice = { key: 's3', name: '동네 빵집', textQuote: null, textStart: null, textEnd: null, ledgerIds: [13], location: null, alternatives: [
  { lat: 37.1, lng: 127.1, label: '동네 빵집', region: '마포구', sourceKind: 'RECORD_PLACE', sourceId: 5 }, { lat: 37.2, lng: 127.2, label: '동네 빵집', region: '은평구', sourceKind: 'RECORD_PLACE', sourceId: 6 }] }

test('buildPlaceSuggestPayload never sends the ledger while amounts are hidden', () => {
  assert.deepEqual(buildPlaceSuggestPayload({ text: '글', includeLedger: true, hideAmounts: false }), { text: '글', includeLedger: true })
  assert.deepEqual(buildPlaceSuggestPayload({ text: '글', includeLedger: true, hideAmounts: true }), { text: '글', includeLedger: false })
  assert.deepEqual(buildPlaceSuggestPayload({ text: null, includeLedger: 0, hideAmounts: false }), { text: '', includeLedger: false })
})
test('canSuggest needs text or an expense that will be sent', () => {
  assert.equal(canSuggest({ text: ' ', includeLedger: true, hideAmounts: false, ledgerCount: 0 }), false)
  assert.equal(canSuggest({ text: ' ', includeLedger: false, hideAmounts: false, ledgerCount: 3 }), false)
  assert.equal(canSuggest({ text: ' ', includeLedger: true, hideAmounts: true, ledgerCount: 3 }), false)
  assert.equal(canSuggest({ text: ' ', includeLedger: true, hideAmounts: false, ledgerCount: 3 }), true)
  assert.equal(canSuggest({ text: '빵집', includeLedger: false, hideAmounts: true, ledgerCount: 0 }), true)
})
test('expenseCount counts live expenses only', () => {
  assert.equal(expenseCount({ ledger: [
    { entryType: 'EXPENSE' }, { entryType: 'INCOME' }, { entryType: 'EXPENSE', cancelledAt: '2024-02-15T10:00' }, { entryType: 'EXPENSE', adjustmentType: 'REFUND' }, { entryType: 'EXPENSE' },
  ] }), 2)
  assert.equal(expenseCount(undefined), 0)
})
test('parseSuggestResponse keeps valid items and drops malformed ones', () => {
  assert.equal(parseSuggestResponse(null), null)
  assert.equal(parseSuggestResponse({ suggestions: 'x' }), null)
  const parsed = parseSuggestResponse({
    suggestions: [
      { ...known, extra: 'ignored' }, { name: '', key: 's9' }, null,
      { key: 's4', name: '좌표 이상', textQuote: '', ledgerIds: ['7', 'x'], location: { lat: 'abc', lng: 1 }, alternatives: [{ lat: 1, lng: 2, label: 'a' }, { lat: 'q', lng: 2 }] },
      { key: 's5', name: '인용 위치 없음', textQuote: '인용', textStart: null, textEnd: null },
    ],
    usedLedgerCount: 3, textTruncated: true,
  })
  assert.deepEqual(parsed.suggestions.map(s => s.key), ['s1', 's4', 's5'])
  assert.equal(parsed.usedLedgerCount, 3); assert.equal(parsed.textTruncated, true)
  assert.equal(parsed.suggestions[1].location, null)
  assert.deepEqual(parsed.suggestions[1].ledgerIds, [7])
  assert.equal(parsed.suggestions[1].alternatives.length, 1)
  assert.equal(parsed.suggestions[1].textQuote, null)
  assert.equal(parsed.suggestions[2].textStart, null)
  assert.equal(parsed.suggestions[0].location.sourceId, 40)
})
test('splitSuggestions hides places that already have a pin', () => {
  const pins = [{ name: '메가박스 홍대점', lat: 0, lng: 0 }]
  assert.deepEqual(splitSuggestions([known, unknown], pins), { visible: [unknown], hiddenCount: 1 })
  assert.deepEqual(splitSuggestions([choice], [{ name: '다른 곳', sourceKind: 'LEDGER_ENTRY', sourceId: 13 }]), { visible: [], hiddenCount: 1 })
  assert.deepEqual(splitSuggestions([choice], [{ name: '다른 곳', sourceKind: 'TRAVEL_RECORD', sourceId: 13 }]).hiddenCount, 0)
  assert.deepEqual(splitSuggestions([known, unknown], []), { visible: [known, unknown], hiddenCount: 0 })
})
test('findQuoteRange prefers the hint, then the first occurrence', () => {
  const text = '오후에 메가박스 홍대에서 영화를 봤다. 메가박스 홍대'
  assert.deepEqual(findQuoteRange(text, '메가박스 홍대', 4), { start: 4, end: 11 })
  assert.deepEqual(findQuoteRange(text, '메가박스 홍대', 30), { start: 4, end: 11 })
  assert.deepEqual(findQuoteRange(`앞에 글자 ${text}`, '메가박스 홍대', 4), { start: 10, end: 17 })
  assert.equal(findQuoteRange('다른 글', '메가박스 홍대', 4), null)
  assert.equal(findQuoteRange(text, null, 0), null)
})
test('suggestionToPin uses the known spot, the chosen alternative or the map centre', () => {
  assert.deepEqual(suggestionToPin(known), { name: '메가박스 홍대', lat: 37.556812, lng: 126.922401, source: 'AI', sourceKind: 'RECORD_PLACE', sourceId: 40 })
  assert.equal(suggestionToPin(choice, { alternativeIndex: 1 }).sourceId, 6)
  assert.equal(suggestionToPin(choice, { alternativeIndex: 9 }).sourceId, 6)
  assert.equal(suggestionToPin(choice).sourceId, 5)
  assert.equal(suggestionToPin(unknown), null)
  assert.deepEqual(suggestionToPin(unknown, { center: { lat: 37.5, lng: 127 } }), { name: '망원 한강공원', lat: 37.5, lng: 127, source: 'AI', sourceKind: null, sourceId: null })
})
test('evidenceLabels shows the quote and the ledger line, never amounts', () => {
  const daySources = { ledger: [{ id: 12, title: '메가박스 홍대점', entryTime: '14:20:00', amount: 15000 }] }
  assert.deepEqual(evidenceLabels(known, daySources), ['본문 ‘메가박스 홍대’', '가계부 14:20 메가박스 홍대점'])
  assert.deepEqual(evidenceLabels(known, daySources, { hideAmounts: true }), ['본문 ‘메가박스 홍대’', '가계부 내역'])
  assert.deepEqual(evidenceLabels({ ...unknown, ledgerIds: [99] }, daySources), ['본문 ‘망원 한강공원’', '가계부 내역'])
  assert.ok(!evidenceLabels(known, daySources).join().includes('15'))
})
test('locationLabel describes where the position came from', () => {
  assert.equal(locationLabel(known), '내 장소 ‘메가박스 홍대점’ 위치')
  assert.equal(locationLabel({ ...known, location: { ...known.location, matchedBy: 'LEDGER_TRAVEL' } }), '결제와 연결된 여행 기록 위치')
  assert.equal(locationLabel({ ...known, location: { ...known.location, matchedBy: 'DAY_RECORD', label: '서울 장소' } }), '이날 기록 ‘서울 장소’ 위치')
  assert.equal(locationLabel(unknown), '위치를 모릅니다. 지도에서 정해 주세요.')
  assert.equal(locationLabel(choice), '같은 이름의 내 장소가 여러 곳입니다. 하나를 고르세요.')
})
const fail = (status, details = {}, extra = {}) => Object.assign(new Error('x'), { status, details, ...extra })
test('placeErrorMessage follows the spec table', () => {
  assert.equal(placeErrorMessage(fail(400, { code: 'DIARY_ASSIST_INVALID', message: '일기 본문을 쓰거나 가계부 내역이 있어야 장소를 찾을 수 있습니다.' })).message, '일기 본문을 쓰거나 가계부 내역이 있어야 장소를 찾을 수 있습니다.')
  assert.equal(placeErrorMessage(fail(503, { code: 'DIARY_ASSIST_DISABLED' })).message, `${ASSIST_ERROR_COPY.DIARY_ASSIST_DISABLED} 직접 핀을 추가하는 기능은 그대로 쓸 수 있습니다.`)
  assert.equal(placeErrorMessage(fail(503, { code: 'DIARY_ASSIST_NOT_CONNECTED' })).message, `${ASSIST_ERROR_COPY.DIARY_ASSIST_NOT_CONNECTED} 직접 핀을 추가하는 기능은 그대로 쓸 수 있습니다.`)
  const limited = placeErrorMessage(fail(429, { code: 'DIARY_ASSIST_RATE_LIMITED', retryAfterSeconds: 30 }))
  assert.equal(limited.message, '요청이 많습니다. 30초 뒤에 다시 시도해 주세요.'); assert.equal(limited.retryAfterSeconds, 30)
  assert.match(placeErrorMessage(fail(503, { code: 'DIARY_ASSIST_QUEUE_FULL', retryAfterSeconds: 5 })).message, /5초/)
  assert.equal(placeErrorMessage(fail(409, { code: 'DIARY_ASSIST_BUSY' })).message, '이미 장소를 찾는 중입니다. 잠시 후 다시 시도해 주세요.')
  assert.equal(placeErrorMessage(fail(504, { code: 'DIARY_ASSIST_TIMEOUT' })).message, 'AI 응답이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해 주세요.')
  assert.equal(placeErrorMessage(fail(502, { code: 'DIARY_ASSIST_PROVIDER_UNREACHABLE' })).message, ASSIST_ERROR_COPY.DIARY_ASSIST_PROVIDER_UNREACHABLE)
  assert.equal(placeErrorMessage(fail(502, { code: 'DIARY_ASSIST_PROVIDER_ERROR' })).message, ASSIST_ERROR_COPY.DIARY_ASSIST_PROVIDER_ERROR)
  assert.equal(placeErrorMessage(fail(502, { code: 'DIARY_ASSIST_BAD_OUTPUT' })).message, 'AI가 사용할 수 없는 결과를 보냈습니다. 다시 찾아 주세요.')
  assert.equal(placeErrorMessage(fail(401)).message, ASSIST_ERROR_COPY.UNAUTHORIZED)
  assert.equal(placeErrorMessage(fail(0)).message, ASSIST_ERROR_COPY.NETWORK)
  assert.equal(placeErrorMessage(fail(500)).message, PLACE_ERROR_FALLBACK)
})
test('placeErrorMessage tells a cancel from a timeout', () => {
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
  const cancelled = placeErrorMessage(abort)
  assert.deepEqual([cancelled.code, cancelled.message], ['CANCELLED', '장소 찾기를 취소했습니다.'])
  const timedOut = placeErrorMessage(abort, { timedOut: true })
  assert.deepEqual([timedOut.code, timedOut.message], ['DIARY_ASSIST_TIMEOUT', 'AI 응답이 너무 오래 걸려 중단했습니다. 잠시 후 다시 시도해 주세요.'])
})
test('the notice promises no amounts or memos', () => {
  assert.match(SUGGEST_COPY.notice, /금액과 메모는 보내지 않습니다/)
})

test('alternatives keep their origin and SEARCH alternatives never carry a source record', () => {
  const parsed = parseSuggestResponse({ suggestions: [
    { key: 's1', name: '메가박스 홍대', location: null, alternatives: [{ lat: 37.55, lng: 126.92, label: '메가박스 홍대점', region: '서울 마포구', sourceKind: 'RECORD_PLACE', sourceId: 9, origin: 'SEARCH' }, { lat: 37.56, lng: 126.93, label: 'b', origin: 'ODD' }, { lat: 1, lng: 2, label: 'c' }] },
  ] })
  const item = parsed.suggestions[0]
  assert.deepEqual(item.alternatives.map(alt => alt.origin), ['SEARCH', 'MY_PLACE', 'MY_PLACE'])
  assert.equal(locationLabel(item), '지도 검색에서 찾은 위치입니다. 맞는 곳을 골라 주세요.')
  assert.deepEqual(suggestionToPin(item), { name: '메가박스 홍대', lat: 37.55, lng: 126.92, source: 'AI', sourceKind: null, sourceId: null })
  const mine = { ...item, alternatives: [{ ...item.alternatives[0], origin: 'MY_PLACE' }] }
  assert.equal(locationLabel(mine), '같은 이름의 내 장소가 여러 곳입니다. 하나를 고르세요.')
  assert.equal(suggestionToPin(mine).sourceKind, 'RECORD_PLACE')
})
test('the suggestion copy points to the search box instead of the map centre', () => {
  assert.equal(SUGGEST_COPY.searchByName, '지도에서 검색')
  assert.equal(SUGGEST_COPY.placeAtCenter, undefined)
  assert.match(SUGGEST_COPY.notice, /장소 이름만 장소 검색 서비스로/)
})
