import test from 'node:test'
import assert from 'node:assert/strict'
import { LIST_TABS, placeRows, tripRows, routeRows, tripBounds, rowKey, selectionKey } from '../../src/lib/recordMapList.js'

// 입력을 바꾸면 바로 실패하도록 얼린다.
function freeze(value) {
  if (value && typeof value === 'object') Object.values(value).forEach(freeze)
  return Object.freeze(value)
}

const overview = freeze({
  places: [
    { id: 1, name: '  동네   빵집 ', region: '마포구', country: '대한민국', latitude: 37.5, longitude: 126.9, visited: true, visitCount: 2 },
    { id: 2, name: 'Blue Bottle', region: '', country: '일본', latitude: '35.6', longitude: '139.7', visited: false, visitCount: 0 },
    { id: 3, name: '', latitude: null, longitude: null, visited: true, visitCount: 0 },
  ],
  visits: [
    { id: 10, placeId: 1, photos: [] },
    { id: 11, placeId: 1, photos: [{ id: 'photo:1', photoUrl: '/a.jpg' }, { id: 'photo:2', photoUrl: '/b.jpg' }] },
  ],
})

const trips = freeze({
  markers: [{ id: 21, planId: 5, planName: '제주', latitude: 33.4, longitude: 126.5 }, { id: 22, planId: 6, planName: '부산', latitude: 35.1, longitude: 129 }],
  photoPins: [{ mediaId: 1, recordId: 21, planId: 5, latitude: 33.5, longitude: 126.6 }],
  photoClusters: [],
  routes: [{ id: 105, planId: 5, points: [{ latitude: 33.2, longitude: 126.2 }, { latitude: null, longitude: 126 }] }],
})

test('탭 이름과 행 키', () => {
  assert.deepEqual(LIST_TABS, ['places', 'trips', 'routes'])
  assert.equal(rowKey({ kind: 'place', id: 3 }), 'place:3')
  assert.equal(rowKey(null), '')
})

test('장소 행은 이름·지역·방문·대표 사진을 담고 원본을 유지한다', () => {
  const rows = placeRows(overview)
  assert.deepEqual(rows.map(row => [row.title, row.secondary, row.thumbnail, row.latitude, row.longitude]), [
    ['동네 빵집', '마포구 · 방문 2회', '/a.jpg', 37.5, 126.9],
    ['Blue Bottle', '일본 · 가고 싶은 곳', '', 35.6, 139.7],
    ['이름 없는 장소', '방문한 곳', '', null, null],
  ])
  assert.equal(rows[0].raw, overview.places[0])
  assert.equal(rows[0].kind, 'place')
  assert.deepEqual(placeRows(null), [])
})

test('이름 거르기는 공백을 정리하고 대소문자를 무시한다', () => {
  assert.deepEqual(placeRows(overview, { query: '  동네    빵 ' }).map(row => row.id), [1])
  assert.deepEqual(placeRows(overview, { query: 'blue BOTTLE' }).map(row => row.id), [2])
  assert.deepEqual(placeRows(overview, { query: '마포' }), [])
  assert.equal(placeRows(overview, { query: '   ' }).length, 3)
})

test('여행 행은 기간·기록·경로 수와 범위를 담고, 지도에만 있는 여행도 보인다', () => {
  const plans = freeze([
    { id: 5, name: '가을 제주', startDate: '2026-10-03', endDate: '2026-10-05', memoryRecordCount: 12, routeSegmentCount: 2 },
    { id: 7, name: '해넘이', startDate: '2026-12-31', endDate: '2027-01-02' },
    { id: 8, name: '당일', startDate: '2026-10-03', endDate: '2026-10-03' },
  ])
  const rows = tripRows(plans, trips)
  assert.deepEqual(rows.map(row => [row.id, row.title, row.secondary]), [
    ['5', '가을 제주', '10.03–10.05 · 기록 12 · 경로 2'],
    ['7', '해넘이', '2026.12.31–2027.01.02 · 기록 0 · 경로 0'],
    ['8', '당일', '10.03 · 기록 0 · 경로 0'],
    ['6', '부산', '기록 1 · 경로 0'],
  ])
  assert.deepEqual(rows[0].bounds, [[33.4, 126.5], [33.5, 126.6], [33.2, 126.2]])
  assert.deepEqual(rows[1].bounds, [])
  assert.deepEqual(tripRows(plans, trips, { query: '부 산' }), [])
  assert.deepEqual(tripRows(plans, trips, { query: '부산' }).map(row => row.id), ['6'])
  // 목록에 없는 여행은 사진·기록 id로 센다.
  assert.equal(tripRows([], trips)[0].secondary, '기록 1 · 경로 1')
  assert.deepEqual(tripRows(null, null), [])
})

test('tripBounds는 그 여행의 점만 모은다', () => {
  assert.deepEqual(tripBounds(trips, 6), [[35.1, 129]])
  assert.deepEqual(tripBounds(trips, '5').length, 3)
  assert.deepEqual(tripBounds(trips, 99), [])
  assert.deepEqual(tripBounds(trips, ''), [])
  assert.deepEqual(tripBounds(null, 5), [])
})

test('경로 행은 내 경로가 먼저이고 여행별로 묶어 날짜순이다', () => {
  const routes = freeze([
    { id: 'myTrips:2', sourceLayer: 'myTrips', planId: 'x', planName: '제주', title: '둘째 날', routeDate: '2026-10-04', transportMode: '도보', distanceKm: 2.5 },
    { id: 'myTrips:3', sourceLayer: 'myTrips', planId: 'y', planName: '부산', title: '바닷길', routeDate: '2026-09-01' },
    { id: 'sharedTrips:s', sourceLayer: 'sharedTrips', shareId: 3, planId: 2, planName: '친구 여행', title: '' },
    { id: 'independent:1', sourceLayer: 'independent', title: '저녁 산책', recordDate: '2026-11-01' },
    { id: 'myTrips:1', sourceLayer: 'myTrips', planId: 'x', planName: '제주', title: '첫째 날', routeDate: '2026-10-03' },
  ])
  const rows = routeRows(routes)
  assert.deepEqual(rows.map(row => [row.title, row.secondary]), [
    ['저녁 산책', '내 경로 · 11.01'],
    ['첫째 날', '제주 · 10.03'],
    ['둘째 날', '제주 · 10.04 · 도보 / 2.50km'],
    ['바닷길', '부산 · 09.01'],
    ['이름 없는 경로', '공유 · 친구 여행'],
  ])
  assert.equal(rows[0].raw, routes[3])
  assert.equal(rowKey(rows[0]), 'route:independent:1')
  assert.deepEqual(routeRows(routes, { query: '산책' }).map(row => row.id), ['independent:1'])
  assert.deepEqual(routeRows(null), [])
})

test('지도 선택을 목록 행 키로 바꾼다', () => {
  assert.equal(selectionKey({ kind: 'marker', item: { sourceLayer: 'myPlaces', recordMapPlaceId: 1, id: 'place:1' } }), 'place:1')
  assert.equal(selectionKey({ kind: 'photo', item: { sourceLayer: 'myTrips', planId: 5 } }), 'trip:5')
  assert.equal(selectionKey({ kind: 'route', item: { sourceLayer: 'independent', id: 'independent:1' } }), 'route:independent:1')
  assert.equal(selectionKey({ kind: 'marker', item: { sourceLayer: 'sharedTrips' } }), '')
  assert.equal(selectionKey(null), '')
})
