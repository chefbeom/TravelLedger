import { afterEach, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { hitToRow, regionFromAddress, searchPlaces, searchTravelLocations } from '../../src/lib/locationSearch.js'

const originalFetch = globalThis.fetch
let calls, replies

const reply = (body, status = 200) => ({ body, status })
const kakaoHit = { key: 'k1', name: '서울역', address: '서울특별시 용산구 한강대로 405', category: '지하철역', lat: 37.556, lng: 126.971 }
const diary = (provider, results, submitRequired = false) => reply({ provider, results, submitRequired })
const nominatim = reply([{ name: 'Tokyo Station', displayName: 'Tokyo Station, Chiyoda, Japan', latitude: 35.681, longitude: 139.767, country: '일본', region: '도쿄' }])

beforeEach(() => {
  calls = []
  replies = {}
  globalThis.fetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url, 'http://test.local')
    const source = pathname === '/api/integrated-calendar/diary/places/search' ? 'diary' : pathname === '/api/record-map/locations/search' ? 'server' : pathname
    calls.push({ source, q: searchParams.get('q'), near: searchParams.get('near'), submit: searchParams.get('submit'), signal: init.signal })
    const { body, status } = replies[source]
    return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }
  }
})
afterEach(() => { globalThis.fetch = originalFetch })

const sources = () => calls.map((call) => call.source)

test('Kakao results end the search, even for an explicit one', async () => {
  replies.diary = diary('KAKAO', [kakaoHit])
  const result = await searchPlaces('서울역', { near: '37.55,126.97', submit: true })
  assert.deepEqual(sources(), ['diary'])
  assert.equal(calls[0].near, '37.55,126.97')
  assert.equal(calls[0].submit, null)
  assert.deepEqual(result, {
    provider: 'KAKAO', submitRequired: false,
    rows: [{ id: 'k1', name: '서울역', address: '서울특별시 용산구 한강대로 405', category: '지하철역', country: '대한민국', region: '서울특별시 용산구', latitude: 37.556, longitude: 126.971, provider: 'KAKAO' }],
  })
})

test('without submit nothing else is asked, and submitRequired is reported', async () => {
  replies.diary = diary('NOMINATIM', [], true)
  assert.deepEqual(await searchPlaces('서울역'), { provider: '', rows: [], submitRequired: true })
  replies.diary = diary('KAKAO', [])
  assert.deepEqual(await searchPlaces('Tokyo'), { provider: '', rows: [], submitRequired: true })
  replies.diary = diary('NOMINATIM', [kakaoHit])
  const cached = await searchPlaces('서울역')
  assert.equal(cached.provider, 'NOMINATIM')
  assert.equal(cached.submitRequired, false)
  assert.equal(cached.rows[0].country, '')
  assert.deepEqual(sources(), ['diary', 'diary', 'diary'])
})

test('an explicit search with no Kakao rows goes on to the server search', async () => {
  replies.diary = diary('KAKAO', [])
  replies.server = nominatim
  const result = await searchPlaces('Tokyo Station', { submit: true })
  assert.deepEqual(sources(), ['diary', 'server'])
  assert.equal(result.provider, 'NOMINATIM')
  assert.equal(result.submitRequired, false)
  assert.deepEqual(result.rows, [{ id: 'location:0', name: 'Tokyo Station', address: 'Tokyo Station, Chiyoda, Japan', category: '', country: '일본', region: '도쿄', latitude: 35.681, longitude: 139.767, provider: 'NOMINATIM' }])
})

test('429 from the first search is thrown and never replaced, even with submit', async () => {
  replies.diary = reply({ code: 'PLACE_SEARCH_RATE_LIMITED', retryAfterSeconds: 7 }, 429)
  replies.server = nominatim
  await assert.rejects(searchPlaces('서울역', { submit: true }), (error) => error.status === 429 && error.details.retryAfterSeconds === 7)
  assert.deepEqual(sources(), ['diary'])
})

test('other first-search errors fall back only for an explicit search', async () => {
  replies.diary = reply({}, 503)
  replies.server = nominatim
  await assert.rejects(searchPlaces('도쿄'), (error) => error.status === 503)
  assert.deepEqual(sources(), ['diary'])
  assert.equal((await searchPlaces('도쿄', { submit: true })).rows.length, 1)
  replies.diary = reply({})
  assert.equal((await searchPlaces('도쿄', { submit: true })).provider, 'NOMINATIM')
  assert.deepEqual(sources(), ['diary', 'diary', 'server', 'diary', 'server'])
})

test('when both searches fail the second error is thrown', async () => {
  replies.diary = reply({}, 503)
  replies.server = reply({}, 500)
  await assert.rejects(searchPlaces('도쿄', { submit: true }), (error) => error.status === 500)
})

test('an aborted search starts no second request', async () => {
  const controller = new AbortController()
  globalThis.fetch = async (url) => {
    calls.push(url)
    controller.abort()
    throw new DOMException('aborted', 'AbortError')
  }
  await assert.rejects(searchPlaces('도쿄', { submit: true, signal: controller.signal }), { name: 'AbortError' })
  assert.equal(calls.length, 1)
})

test('wide asks only the server search', async () => {
  replies.server = nominatim
  const result = await searchPlaces('도쿄', { submit: true, wide: true })
  assert.deepEqual(sources(), ['server'])
  assert.equal(result.provider, 'NOMINATIM')
})

test('address -> region', () => {
  for (const [address, region] of [
    ['서울특별시 마포구 양화로 45', '서울특별시 마포구'],
    ['경기 성남시 분당구 판교역로 1', '경기 성남시'],
    ['인천 강화군 강화읍', '인천 강화군'],
    ['세종특별자치시 한누리대로 2130', '세종특별자치시'],
    ['  제주특별자치도   서귀포시  중문동 ', '제주특별자치도 서귀포시'],
    ['', ''],
  ]) assert.equal(regionFromAddress(address), region, address)
  assert.equal(regionFromAddress('가'.repeat(200)).length, 120)
})

test('hitToRow keeps a server-provided region and country', () => {
  const row = hitToRow({ id: 'location:0', name: '역', latitude: '1', longitude: '2', country: '일본', region: '도쿄', displayName: '역, 도쿄' }, 'NOMINATIM')
  assert.deepEqual([row.country, row.region, row.address, row.latitude, row.longitude], ['일본', '도쿄', '역, 도쿄', 1, 2])
})

test('travel search rows carry title, place name, display name and provider', async () => {
  const controller = new AbortController()
  replies.diary = diary('KAKAO', [kakaoHit])
  const [row] = await searchTravelLocations('서울역', { signal: controller.signal })
  assert.equal(calls[0].signal, controller.signal)
  assert.deepEqual([row.title, row.placeName, row.displayName, row.provider], ['서울역', '서울역', '서울특별시 용산구 한강대로 405', 'KAKAO'])
})

test('travel search rows with missing or out-of-range coordinates are dropped', async () => {
  replies.diary = reply({})
  replies.server = reply([
    { name: '좌표 없음' },
    { name: '빈 좌표', latitude: '', longitude: 127 },
    { name: '숫자 아님', latitude: 'north', longitude: 127 },
    { name: '범위 밖', latitude: 91, longitude: 127 },
    { name: '정상', latitude: '37.5', longitude: '127' },
  ])
  const rows = await searchTravelLocations('좌표')
  assert.deepEqual(rows.map((row) => [row.title, row.displayName, row.latitude, row.longitude]), [['정상', '정상', 37.5, 127]])
})
