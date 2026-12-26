import test from 'node:test'
import assert from 'node:assert/strict'
import { LIST_TABS, TRIP_LIST_TABS, placeRows, tripRows, routeRows, tripRecordRows, tripRouteRows, tripBounds, rowKey, selectionKey } from '../../src/lib/recordMapList.js'
import { buildHomeMapLayers } from '../../src/lib/recordMapHomeLayers.js'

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

const tagged = freeze(buildHomeMapLayers(null, {
  markers: [
    { id: 9001, planId: 90, planName: '제주', title: '  해변   산책 ', memoryDate: '2026-10-02', latitude: 33.4, longitude: 126.5, photoUrl: '/m.jpg' },
    { id: 9002, planId: 90, planName: '제주', title: '', placeName: '', latitude: 33.4, longitude: 126.5 },
    { id: 9003, planId: null, planName: '', placeName: '항구', visitedDate: '2026-10-04', latitude: 33.4, longitude: 126.5 },
  ],
  photoPins: [
    { mediaId: 1, clusterId: 501, recordId: 9001, planId: 90, latitude: 33.4, longitude: 126.5 },
    { mediaId: 2, clusterId: 502, recordId: 7000, planId: 90, latitude: 33.4, longitude: 126.5 },
    { mediaId: 3, clusterId: 502, recordId: 9002, planId: 90, latitude: 33.4, longitude: 126.5 },
    { mediaId: 4, clusterId: 503, recordId: 8000, planId: 90, latitude: 33.4, longitude: 126.5 },
  ],
  photoClusters: [
    { id: 501, planId: 90, planName: '제주', representativeRecordId: 9001, representativeMediaId: 1 },
    { id: 502, planId: 90, planName: '제주', representativeRecordId: 7000, representativeMediaId: 2 },
    { id: 503, planId: 90, planName: '제주', title: '영수증 사진', memoryDate: '2026-10-03', representativeRecordId: 8000, representativeMediaId: 4, representativePhotoUrl: '/c.jpg' },
  ],
  routes: [
    { id: 1, planId: 90, planName: '제주', title: '첫째 날', routeDate: '2026-10-02', distanceKm: '4.20', durationMinutes: 65, stepCount: 6000, transportMode: '도보' },
    { id: 2, planId: 90, planName: '제주', title: '셋째 날', routeDate: '2026-10-04', distanceKm: 8.14, stepCount: 12200 },
    { id: 3, planId: 90, planName: '제주', title: '날짜 없는 길' },
    { id: 4, planId: 91, planName: '부산', title: '바닷길', routeDate: '2026-11-01', distanceKm: 1 },
    { id: 5, planName: '이름뿐인 여행', title: '골목길' },
    { id: 6, title: '' },
    { id: 7, planId: 92, planName: '가평', routeDate: '2026-10-04' },
  ],
}, { myTrips: true }))

test('여행 보기의 탭', () => {
  assert.deepEqual(TRIP_LIST_TABS, ['records', 'routes'])
})

test('기록 행은 마커와 마커가 없는 사진 묶음이고, 마커가 있는 묶음은 다시 나오지 않는다', () => {
  const rows = tripRecordRows(tagged)
  assert.deepEqual(rows.map(row => [row.kind, row.id, row.title, row.secondary, row.thumbnail]), [
    ['marker', 'myTrips:9001', '해변 산책', '제주 · 2026.10.02', '/m.jpg'],
    ['marker', 'myTrips:9002', '장소', '제주 · 날짜 정보 없음', ''],
    ['marker', 'myTrips:9003', '항구', '여행 미지정 · 2026.10.04', ''],
    // 501은 대표 기록이, 502는 묶인 사진의 기록이 이미 마커다.
    ['cluster', 'myTrips:503', '영수증 사진', '제주 · 2026.10.03', '/c.jpg'],
  ])
  assert.equal(rows[0].raw, tagged.markers[0])
  assert.equal(rows[3].raw.sourceId, 503)
  assert.deepEqual(tripRecordRows(tagged, { query: '영수증' }).map(row => row.id), ['myTrips:503'])
  // 검색으로 마커가 빠져도 그 묶음이 대신 나타나지 않는다.
  assert.deepEqual(tripRecordRows(tagged, { query: '없는 말' }), [])
  assert.deepEqual(tripRecordRows(null), [])
})

test('경로 행은 여행마다 머리 줄을 두고, 마지막 날짜가 늦은 여행부터 늘어놓는다', () => {
  const rows = tripRouteRows(tagged, [{ id: 90, name: '목록의 제주' }])
  assert.deepEqual(rows.map(row => [row.kind, row.id, row.title, row.secondary]), [
    ['heading', 'plan:91', '부산', '11.01 · 경로 1개 · 1.00km'],
    ['route', 'myTrips:4', '바닷길', '11.01 · 1.00km'],
    // 마지막 날짜가 같으면 이름순이다.
    ['heading', 'plan:92', '가평', '10.04 · 경로 1개'],
    ['route', 'myTrips:7', '이름 없는 경로', '10.04'],
    ['heading', 'plan:90', '제주', '10.02–10.04 · 경로 3개 · 12.34km · 18,200걸음'],
    ['route', 'myTrips:2', '셋째 날', '10.04 · 8.14km / 12,200걸음'],
    ['route', 'myTrips:1', '첫째 날', '10.02 · 도보 / 4.20km / 65분 / 6,000걸음'],
    ['route', 'myTrips:3', '날짜 없는 길', '날짜 정보 없음'],
    ['heading', 'name:unassigned', '여행 미지정', '날짜 정보 없음 · 경로 1개'],
    ['route', 'myTrips:6', '이름 없는 경로', '날짜 정보 없음'],
    ['heading', 'name:이름뿐인 여행', '이름뿐인 여행', '날짜 정보 없음 · 경로 1개'],
    ['route', 'myTrips:5', '골목길', '날짜 정보 없음'],
  ])
  assert.equal(rows[1].raw, tagged.routes[3])
  assert.equal(new Set(rows.map(rowKey)).size, rows.length)
})

test('지도 행에 이름이 없으면 여행 목록의 이름을 쓴다', () => {
  const rows = tripRouteRows({ routes: [{ id: 'myTrips:8', planId: 93 }] }, [{ id: 93, name: '  목록의  여행 ' }])
  assert.equal(rows[0].title, '목록의 여행')
})

test('검색으로 경로가 다 빠진 여행은 머리 줄도 없고, 남은 머리 줄의 합계는 그 여행 전체다', () => {
  const rows = tripRouteRows(tagged, [], { query: '셋째' })
  assert.deepEqual(rows.map(row => row.id), ['plan:90', 'myTrips:2'])
  assert.equal(rows[0].secondary, '10.02–10.04 · 경로 3개 · 12.34km · 18,200걸음')
  assert.deepEqual(tripRouteRows(tagged, [], { query: '제주' }), [])
  assert.deepEqual(tripRouteRows(null, null), [])
})

test('여행 보기에서 고른 것은 기록·경로 행을 가리킨다', () => {
  const options = { tripView: true }
  const marker = { kind: 'marker', item: tagged.markers[0] }
  assert.equal(selectionKey(marker, options), 'marker:myTrips:9001')
  assert.equal(selectionKey({ kind: 'route', item: tagged.routes[0] }, options), 'route:myTrips:1')
  assert.equal(selectionKey({ kind: 'photo', item: tagged.photoPins[0] }, options), 'marker:myTrips:9001')
  assert.equal(selectionKey({ kind: 'cluster', item: tagged.photoClusters[2] }, options), 'cluster:myTrips:503')
  assert.equal(selectionKey(null, options), '')
  // 행을 주면 실제로 있는 행을 고른다.
  const rows = tripRecordRows(tagged)
  const pick = (kind, item) => selectionKey({ kind, item }, { ...options, rows })
  assert.equal(pick('photo', tagged.photoPins[3]), 'cluster:myTrips:503')
  assert.equal(pick('cluster', tagged.photoClusters[0]), 'marker:myTrips:9001')
  assert.equal(pick('cluster', tagged.photoClusters[2]), 'cluster:myTrips:503')
  assert.equal(pick('route', tagged.routes[0]), '')
  // 전체 보기의 키는 그대로다.
  assert.equal(selectionKey(marker), 'trip:90')
})

