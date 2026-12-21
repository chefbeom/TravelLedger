import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SEARCH_COPY, dayResults, mergeSearchGroups, mineResults, normalizeQuery, parseSearchResponse, queryTooShort, resultToPinInput, searchErrorMessage, searchHitOptions, searchNear,
} from '../../src/lib/diaryPlaceSearch.js'

test('normalizeQuery trims and collapses spaces; queryTooShort counts code points', () => {
  assert.equal(normalizeQuery('  메가박스   홍대점 '), '메가박스 홍대점')
  assert.equal(normalizeQuery(null), '')
  assert.equal(queryTooShort(''), true)
  assert.equal(queryTooShort('가'), true)
  assert.equal(queryTooShort('😀'), true, 'one emoji is one code point')
  assert.equal(queryTooShort('가나'), false)
  assert.equal(queryTooShort('😀😀'), false)
})

test('searchNear needs a map center and zoom 10 or more, and rounds to 0.01 degree', () => {
  assert.equal(searchNear({ lat: 37.5665, lng: 126.978 }, 11), '37.57,126.98')
  assert.equal(searchNear({ lat: 37.5665, lng: 126.978 }, 10), '37.57,126.98')
  assert.equal(searchNear({ lat: 37.5665, lng: 126.978 }, 9), null)
  assert.equal(searchNear(null, 14), null)
  assert.equal(searchNear({ lat: 37.5, lng: 127 }, null), null)
  assert.equal(searchNear({ lat: -33.8688, lng: -70.6693 }, 12), '-33.87,-70.67')
  assert.equal(searchNear({ lat: NaN, lng: 1 }, 12), null)
})

const hit = (key, extra = {}) => ({ key, name: `장소 ${key}`, address: '서울', category: '영화관', lat: 37.5, lng: 127, ...extra })
test('parseSearchResponse validates the provider and drops bad items', () => {
  assert.equal(parseSearchResponse(null), null)
  assert.equal(parseSearchResponse({ provider: 'GOOGLE', results: [] }), null)
  assert.equal(parseSearchResponse({ provider: 'KAKAO' }), null)
  const parsed = parseSearchResponse({ provider: 'KAKAO', submitRequired: false, results: [
    hit('KAKAO:1'), { key: 'x', name: '  ', lat: 1, lng: 2 }, hit('KAKAO:2', { lat: 91 }), hit('KAKAO:3', { lng: 'abc' }), hit('KAKAO:4', { lat: '37.5', lng: '127.1' }), { name: 'no key', lat: 1, lng: 2 }, null,
  ] })
  assert.deepEqual(parsed.results.map(item => item.key), ['KAKAO:1', 'KAKAO:4'])
  assert.equal(parsed.results[1].lat, 37.5)
  assert.equal(parsed.submitRequired, false)
  const many = parseSearchResponse({ provider: 'NOMINATIM', results: Array.from({ length: 40 }, (_, i) => hit(`OSM:${i}`)) })
  assert.equal(many.results.length, 15)
  assert.equal(parseSearchResponse({ provider: 'NOMINATIM', results: [], submitRequired: true }).submitRequired, true)
})

test('mineResults and dayResults are capped at five', () => {
  const places = Array.from({ length: 9 }, (_, i) => ({ id: i + 1, name: `메가박스 ${i}`, region: '마포구', latitude: 37.5 + i / 1000, longitude: 127 }))
  const mine = mineResults({ places: [...places, { id: 99, name: '좌표 없음' }] })
  assert.equal(mine.length, 5)
  assert.deepEqual(mine[0], { key: 'mine:1', group: 'mine', id: 1, name: '메가박스 0', secondary: '마포구', lat: 37.5, lng: 127 })
  assert.deepEqual(mineResults(null), [])
  const candidates = Array.from({ length: 8 }, (_, i) => ({ key: `PLACE_VISIT:${i}`, kind: 'PLACE_VISIT', id: i, name: `메가박스 홍대점 ${i}관`, time: '10:30', lat: 37.5, lng: 127 }))
  const day = dayResults([...candidates, { key: 'TRAVEL_RECORD:1', kind: 'TRAVEL_RECORD', id: 1, name: '동네 빵집', time: '', lat: 37.5, lng: 127 }], '메가박스 홍대점')
  assert.equal(day.length, 5)
  assert.equal(day[0].group, 'day'); assert.equal(day[0].secondary, '[방문] 10:30'); assert.equal(day[0].candidateKey, 'PLACE_VISIT:0')
  assert.deepEqual(dayResults(candidates, 'zzz'), [])
  assert.equal(dayResults([{ key: 'TRAVEL_RECORD:1', kind: 'TRAVEL_RECORD', id: 1, name: '동네 빵집', time: '', lat: 37.5, lng: 127 }], '빵집')[0].secondary, '[여행]')
})

test('mergeSearchGroups drops a map hit within 150 m of the same name and assigns letters in order', () => {
  const day = [{ key: 'day:a', group: 'day', name: '메가박스 홍대점', lat: 37.5, lng: 127 }]
  const mine = [{ key: 'mine:1', group: 'mine', name: '동네 빵집', lat: 37.6, lng: 127 }]
  const search = searchHitOptions({ results: [
    hit('K1', { name: '메가박스 홍대', lat: 37.5 + 0.0013, lng: 127 }), // 145 m: same name, dropped
    hit('K2', { name: '메가박스 홍대', lat: 37.5 + 0.0018, lng: 127 }), // 200 m: kept
    hit('K3', { name: '동네 빵집', lat: 37.6, lng: 127 }), // same as mine: dropped
    hit('K4', { name: '전혀 다른 곳', lat: 37.5, lng: 127 }),
  ] })
  const { groups, flat } = mergeSearchGroups({ day, mine, search })
  assert.deepEqual(groups.map(group => [group.id, group.label, group.options.length]), [['day', '이날 기록', 1], ['mine', '내 장소', 1], ['search', '지도 검색', 2]])
  assert.deepEqual(flat.map(option => [option.letter, option.key]), [['A', 'day:a'], ['B', 'mine:1'], ['C', 'search:K2'], ['D', 'search:K4']])
})
test('mergeSearchGroups never needs more than fifteen letters', () => {
  const search = searchHitOptions({ results: Array.from({ length: 15 }, (_, i) => hit(`K${i}`, { name: `이름 ${i}`, lat: 37 + i / 10 })) })
  const day = Array.from({ length: 5 }, (_, i) => ({ key: `day:${i}`, group: 'day', name: `다른 ${i}`, lat: 30 + i, lng: 120 }))
  const { flat } = mergeSearchGroups({ day, mine: [], search })
  assert.equal(flat.length, 15)
  assert.equal(new Set(flat.map(option => option.letter)).size, 15)
})

test('resultToPinInput maps each group to the pin source', () => {
  assert.deepEqual(resultToPinInput({ group: 'search', name: '메가박스 홍대', lat: 1, lng: 2 }), { name: '메가박스 홍대', lat: 1, lng: 2, source: 'SEARCH', sourceKind: null, sourceId: null })
  assert.deepEqual(resultToPinInput({ group: 'mine', id: 40, name: 'a', lat: 1, lng: 2 }), { name: 'a', lat: 1, lng: 2, source: 'MY_PLACE', sourceKind: 'RECORD_PLACE', sourceId: 40 })
  assert.deepEqual(resultToPinInput({ group: 'day', kind: 'PLACE_VISIT', id: 7, name: 'b', lat: 1, lng: 2 }), { name: 'b', lat: 1, lng: 2, source: 'DAY_RECORD', sourceKind: 'PLACE_VISIT', sourceId: 7 })
})

test('searchErrorMessage uses the retry time, the server text for place search codes, or the fallback', () => {
  const fail = (status, details) => Object.assign(new Error('x'), { status, details })
  assert.equal(searchErrorMessage(fail(429, { code: 'PLACE_SEARCH_RATE_LIMITED', retryAfterSeconds: 12 })), '검색이 너무 잦습니다. 12초 뒤에 다시 시도해 주세요.')
  assert.equal(searchErrorMessage(fail(503, { code: 'PLACE_SEARCH_UNAVAILABLE', message: '장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' })), '장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  assert.equal(searchErrorMessage(fail(500, { message: 'secret internals' })), SEARCH_COPY.error)
  assert.equal(searchErrorMessage(new Error('network')), SEARCH_COPY.error)
  assert.equal(searchErrorMessage(null), SEARCH_COPY.error)
})
