import assert from 'node:assert/strict'
import test from 'node:test'
import { TRIP_ROUTES, findPhotoGroup, keepPhotoOrder, onlyPlanId, tagClusterPhoto, tripRecordType, pruneTripFilter, tripDays, tripFilterChoices, tripFilterOptions, tripFilterSummary, tripStats, tripViewFilter } from '../../src/lib/recordMapTripView.js'
import { buildHomeMapLayers } from '../../src/lib/recordMapHomeLayers.js'
import { buildTravelJourneyDays, matchesTravelJourneyDay, sortTravelJourneyPhotos } from '../../src/lib/travelJourney.js'

const at = (latitude, longitude) => ({ latitude, longitude })
const jeju = { planId: 1, planName: '제주 여행' }
const kyoto = { planId: 2, planName: '교토 여행' }
const loose = { planId: null, planName: '' }

// 옛 화면이 받던 overview 모양. 날짜 없음, 좌표 없음, 여행 없음, 나라 없음이 섞여 있다.
const OVERVIEW = {
  markers: [
    { id: 11, ...jeju, ...at(33.5, 126.5), country: '대한민국', region: '제주시', memoryDate: '2026-10-01', title: '공항' },
    { id: 12, ...jeju, ...at(33.2, 126.3), country: '대한민국', region: '서귀포시', memoryDate: '2026-10-02' },
    { id: 13, ...jeju, country: '대한민국', region: '제주시', memoryDate: '2026-10-02', title: '좌표 없는 기록' },
    { id: 21, ...kyoto, ...at(35, 135.7), country: '일본', region: '교토', memoryDate: '2026-11-03' },
    { id: 22, ...kyoto, ...at(34.6, 135.5), country: '일본', region: '오사카', title: '날짜 없는 기록' },
    { id: 31, ...loose, ...at(37.5, 127), memoryDate: '2026-12-01' },
  ],
  photoPins: [
    { mediaId: 10, clusterId: 5, ...jeju, ...at(33.5, 126.5), country: '대한민국', region: '제주시', memoryDate: '2026-10-01', memoryTime: '09:00', photoUrl: '/10.jpg' },
    { mediaId: 9, clusterId: 5, ...jeju, ...at(33.5, 126.5), country: '대한민국', region: '제주시', memoryDate: '2026-10-01', memoryTime: '09:00', photoUrl: '/9.jpg' },
    { mediaId: 8, clusterId: 6, ...jeju, ...at(33.2, 126.3), country: '대한민국', region: '서귀포시', memoryDate: '2026-10-02', memoryTime: '08:00', photoUrl: '/8.jpg' },
    { mediaId: 20, clusterId: 7, ...kyoto, ...at(35, 135.7), country: '일본', region: '교토', memoryDate: '2026-11-03', photoUrl: '/20.jpg' },
    { mediaId: 30, clusterId: 8, ...loose, photoUrl: '/30.jpg' },
  ],
  photoClusters: [
    { id: 5, ...jeju, ...at(33.5, 126.5), country: '대한민국', region: '제주시', memoryDate: '2026-10-01', photoCount: 2, representativeMediaId: 10 },
    { id: 6, ...jeju, ...at(33.2, 126.3), country: '대한민국', region: '서귀포시', memoryDate: '2026-10-02', photoCount: 1 },
    { id: 7, ...kyoto, ...at(35, 135.7), country: '일본', region: '교토', memoryDate: '2026-11-03', photoCount: 1 },
    { id: 8, ...loose, photoCount: 1 },
  ],
  routes: [
    { id: 101, ...jeju, routeDate: '2026-10-01', distanceKm: 2.5, points: [at(33.5, 126.5), at(33.51, 126.51)] },
    { id: 102, ...jeju, routeDate: '2026-10-03', distanceKm: '1.25', points: [] },
    { id: 201, ...kyoto, routeDate: '2026-11-03', distanceKm: 4 },
    { id: 301, ...loose, distanceKm: null },
  ],
}
const PLANS = [{ id: 1, name: '제주 여행' }, { id: 2, name: '교토 여행' }, { id: 3, name: '빈 여행' }]
const SHARED = {
  items: [{ shareId: 4, planId: 1, name: '친구의 제주', records: [{ id: 11, ...at(33.4, 126.4), date: '2026-10-01' }],
    photos: [{ id: 10, ...at(33.4, 126.4), contentUrl: '/s.jpg' }], routes: [{ id: 101, date: '2026-10-01', points: [at(33, 126), at(34, 127)] }] }],
}
const PLACES = { places: [{ id: 1, name: '내 장소', latitude: 37, longitude: 127, visits: [] }] }
const HOME = buildHomeMapLayers(PLACES, OVERVIEW, { myPlaces: true, myTrips: true, sharedTrips: true }, SHARED)

// ---- HEAD TravelMyMapWorkspace.vue 933–1170행의 필터를 그대로 옮긴 기준 구현 ----
function oldScreen(data, { mode = 'all', planKeys = [], country = 'all', region = 'all', dayKey = '' } = {}) {
  const norm = v => String(v ?? '').trim()
  const planKey = s => {
    const id = s?.planId ?? s?.travelPlanId ?? s?.plan?.id
    if (id !== undefined && id !== null && String(id).trim()) return `plan:${id}`
    const name = norm(s?.planName || s?.plan?.name)
    return name ? `name:${name}` : 'name:unassigned'
  }
  const countryOf = s => norm(s?.country) || 'unknown-country'
  const regionOf = s => `${countryOf(s)}::${norm(s?.region) || '지역 미입력'}`
  const index = new Map()
  ;[...data.photoPins, ...data.markers, ...data.photoClusters].forEach(item => {
    const key = planKey(item)
    const current = index.get(key) ?? { c: new Set(), r: new Set() }
    current.c.add(countryOf(item))
    current.r.add(regionOf(item))
    index.set(key, current)
  })
  const match = s => {
    if (mode === 'plans' && planKeys.length && !planKeys.includes(planKey(s))) return false
    if (mode === 'country' && country !== 'all' && countryOf(s) !== country && !index.get(planKey(s))?.c.has(country)) return false
    if (mode === 'region' && region !== 'all' && regionOf(s) !== region && !index.get(planKey(s))?.r.has(region)) return false
    return true
  }
  const clusters = data.photoClusters.filter(match)
  const pins = data.photoPins.filter(match)
  const markers = data.markers.filter(match)
  const routes = data.routes.filter(match)
  const days = buildTravelJourneyDays(pins, [...markers, ...routes])
  const day = days.find(item => item.key === dayKey) ?? null
  const onDay = item => matchesTravelJourneyDay(item, day)
  const keys = new Set([...pins, ...markers, ...routes, ...clusters].map(planKey))
  return {
    view: {
      markers: day ? markers.filter(onDay) : markers,
      photoPins: day ? sortTravelJourneyPhotos(pins.filter(onDay)) : pins,
      photoClusters: day ? [] : clusters,
      routes: day ? routes.filter(onDay) : routes,
    },
    days,
    summary: {
      includedPlanCount: keys.size,
      markerCount: markers.length,
      photoMarkerCount: pins.length,
      photoClusterCount: clusters.length,
      routeCount: routes.length,
      totalDistanceKm: routes.reduce((total, route) => total + (Number.isFinite(Number(route?.distanceKm)) ? Number(route.distanceKm) : 0), 0),
    },
  }
}

// 홈의 합성 id를 원래 id로 되돌려 옛 결과와 비교한다.
const ids = map => ({
  markers: map.markers.map(row => String(row.sourceId ?? row.sourceRecordId ?? row.id)),
  photoPins: map.photoPins.map(row => String(row.sourceMediaId ?? row.mediaId)),
  photoClusters: map.photoClusters.map(row => String(row.sourceId ?? row.id)),
  routes: map.routes.map(row => String(row.sourceId ?? row.id)),
})

function sameAsBefore(options, old, label) {
  const expected = oldScreen(OVERVIEW, old)
  for (const [name, rows] of [['overview', OVERVIEW], ['home', HOME]]) {
    const actual = tripViewFilter(rows, options)
    assert.deepEqual(ids(actual), ids(expected.view), `${label} ${name} rows`)
    const { day, ...withoutDay } = options
    const { label: _label, ...stats } = tripStats(tripViewFilter(rows, withoutDay))
    assert.deepEqual(stats, expected.summary, `${label} ${name} stats`)
    assert.deepEqual(tripDays(tripViewFilter(rows, withoutDay)), expected.days, `${label} ${name} days`)
  }
  return expected
}

test('trip routes are the two hashes that open the trip view', () => {
  assert.deepEqual(TRIP_ROUTES, ['my-map', 'public-trips'])
})

test('no filter keeps every own row and the old numbers', () => {
  const expected = sameAsBefore({}, {}, 'all')
  assert.equal(expected.summary.markerCount, 6)
  assert.equal(expected.summary.totalDistanceKm, 7.75)
  assert.equal(tripStats(HOME).label, '여행 3개 · 사진 5장 · 기록 6개 · 경로 4개')
})

test('one trip and several trips match the old plan filter, with string or number ids', () => {
  sameAsBefore({ planId: 1 }, { mode: 'plans', planKeys: ['plan:1'] }, 'one')
  sameAsBefore({ planId: '2' }, { mode: 'plans', planKeys: ['plan:2'] }, 'string id')
  sameAsBefore({ planIds: [1, '2'] }, { mode: 'plans', planKeys: ['plan:1', 'plan:2'] }, 'several')
  sameAsBefore({ planIds: ['plan:2', 'name:unassigned'] }, { mode: 'plans', planKeys: ['plan:2', 'name:unassigned'] }, 'filter keys')
  sameAsBefore({ planId: 1, planIds: [2] }, { mode: 'plans', planKeys: ['plan:2'] }, 'planIds wins')
  sameAsBefore({ planId: '', planIds: [] }, {}, 'empty means all')
  sameAsBefore({ planId: 3 }, { mode: 'plans', planKeys: ['plan:3'] }, 'trip without records')
})

test('country filter keeps whole trips that touch the country, like before', () => {
  const expected = sameAsBefore({ country: '일본' }, { mode: 'country', country: '일본' }, 'japan')
  assert.deepEqual(ids(expected.view).routes, ['201'])
  sameAsBefore({ country: '대한민국' }, { mode: 'country', country: '대한민국' }, 'korea')
  sameAsBefore({ country: 'unknown-country' }, { mode: 'country', country: 'unknown-country' }, 'unknown')
  sameAsBefore({ country: 'all' }, { mode: 'country', country: 'all' }, 'all')
})

test('region filter matches the old one', () => {
  for (const region of ['대한민국::서귀포시', '일본::오사카', 'unknown-country::지역 미입력', 'all', '없는::곳']) {
    sameAsBefore({ region }, { mode: 'region', region }, region)
  }
})

test('a journey day matches the old screen, including pin order', () => {
  const days = oldScreen(OVERVIEW).days
  assert.equal(days.length, 5)
  for (const day of days) sameAsBefore({ day: day.key }, { dayKey: day.key }, day.label)
  const first = days.find(day => day.planId === 1 && day.dayNumber === 1)
  const view = tripViewFilter(HOME, { day: first })
  assert.deepEqual(ids(view).photoPins, ['9', '10'])
  assert.deepEqual(view.photoClusters, [])
  sameAsBefore({ planId: 1, day: first.key }, { mode: 'plans', planKeys: ['plan:1'], dayKey: first.key }, 'trip and day')
  sameAsBefore({ day: 'gone' }, { dayKey: 'gone' }, 'unknown day is ignored')
})

test('rows without dates or coordinates stay in the view but make no day', () => {
  const view = tripViewFilter(HOME, {})
  assert.ok(ids(view).markers.includes('13'))
  assert.ok(ids(view).markers.includes('22'))
  assert.ok(!tripDays(HOME).some(day => !day.date))
  const onDay = tripViewFilter(HOME, { day: tripDays(HOME, 2)[0].key })
  assert.ok(!ids(onDay).markers.includes('22'))
})

test('shared trips and my places never enter the trip view, even with a colliding plan id', () => {
  assert.ok(HOME.markers.some(row => row.sourceLayer === 'sharedTrips'))
  assert.ok(HOME.markers.some(row => row.sourceLayer === 'myPlaces'))
  const view = tripViewFilter(HOME, { planId: 1 })
  for (const rows of Object.values(view)) assert.ok(rows.every(row => row.sourceLayer === 'myTrips'))
  assert.equal(tripStats(HOME).routeCount, OVERVIEW.routes.length)
  assert.deepEqual(tripDays(HOME), tripDays(OVERVIEW))
})

test('tripDays narrows to a plan given as an object or an id', () => {
  const all = tripDays(HOME)
  assert.deepEqual(tripDays(HOME, { id: 1 }), all.filter(day => day.planId === 1))
  assert.deepEqual(tripDays(HOME, '1'), tripDays(HOME, 1))
  assert.deepEqual(tripDays(HOME, ''), all)
  assert.deepEqual(tripDays(HOME, 3), [])
})

test('filter options keep the old counts, labels and order', () => {
  const options = tripFilterOptions(HOME, PLANS)
  assert.deepEqual(options, tripFilterOptions(OVERVIEW, PLANS))
  assert.deepEqual(options.plans.map(({ label, count, planId }) => [label, count, planId]), [
    ['교토 여행', 5, 2], ['빈 여행', 0, 3], ['여행 미지정', 4, null], ['제주 여행', 11, 1],
  ])
  assert.deepEqual(options.countries.map(({ label, count }) => [label, count]), [['대한민국', 9], ['일본', 4], ['국가 미입력', 3]])
  assert.equal(options.regions.at(-1).label, '지역 미입력')
  assert.ok(options.regions.some(option => option.label === '일본 / 오사카'))
})

test('nothing changes the input and missing collections are empty', () => {
  const freeze = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(freeze)
    return Object.freeze(value)
  }
  const rows = freeze(structuredClone(HOME))
  const before = JSON.stringify(rows)
  const view = tripViewFilter(rows, { planIds: [1], country: '대한민국', day: tripDays(rows)[0].key })
  tripStats(view)
  tripDays(rows, 1)
  tripFilterOptions(rows, freeze(structuredClone(PLANS)))
  assert.equal(JSON.stringify(rows), before)
  for (const empty of [undefined, null, {}]) {
    assert.deepEqual(tripViewFilter(empty, {}), { markers: [], photoPins: [], photoClusters: [], routes: [] })
    assert.equal(tripStats(empty).includedPlanCount, 0)
    assert.deepEqual(tripDays(empty), [])
  }
})

const spot = (id, planId, planName, country, region) => ({ id, planId, planName, country, region, latitude: 1, longitude: 1 })
const world = {
  markers: [spot(1, 1, '서울 여행', '대한민국', '서울'), spot(2, 2, '부산 여행', '대한민국', '부산'), spot(3, 3, '교토 여행', '일본', '교토'), spot(4, null, '이름만', '일본', '')],
  photoPins: [], photoClusters: [], routes: [],
}

test('only one numbered trip is reported to the travel screen', () => {
  assert.equal(onlyPlanId(['3']), '3')
  for (const ids of [[], ['1', '2'], ['name:이름만'], undefined]) assert.equal(onlyPlanId(ids), '')
})

test('menu choices: a trip without an id keeps its key, and the regions follow the country', () => {
  const all = tripFilterChoices(world, [{ id: 9, name: '빈 여행' }])
  assert.deepEqual(all.plans.map(option => option.value).sort(), ['1', '2', '3', '9', 'name:이름만'])
  assert.equal(all.regions.length, 4)
  assert.deepEqual(tripFilterChoices(world, [], { country: '대한민국' }).regions.map(option => option.key), ['대한민국::부산', '대한민국::서울'])
  assert.deepEqual(tripFilterChoices(world, [], { country: '일본' }).countries.map(option => option.key), ['대한민국', '일본'])
})

test('choices no record has any more are dropped, and an unchanged filter stays equal', () => {
  const filter = { planIds: ['1', '9', 'name:이름만'], country: '대한민국', region: '대한민국::서울' }
  assert.deepEqual(pruneTripFilter(filter, world, new Set(['1', '2', '3', '9'])), filter)
  assert.deepEqual(pruneTripFilter({ planIds: ['1', '7', 'name:없음'], country: '프랑스', region: '대한민국::광주' }, world, new Set(['1'])),
    { planIds: ['1'], country: '', region: '' })
  // A region without a country stays; one outside the country does not.
  assert.equal(pruneTripFilter({ planIds: [], country: '', region: '일본::교토' }, world, new Set()).region, '일본::교토')
  assert.equal(pruneTripFilter({ planIds: [], country: '대한민국', region: '일본::교토' }, world, new Set()).region, '')
})

test('the status sentence names what the toolbar does not show', () => {
  const choices = tripFilterChoices(world)
  const say = filter => tripFilterSummary({ planIds: [], country: '', region: '', ...filter }, choices)
  assert.equal(say({}), '')
  assert.equal(say({ planIds: ['1'] }), '')
  assert.equal(say({ planIds: ['1', '2'], country: '대한민국', region: '대한민국::부산' }), '여행 2개 · 대한민국 · 부산만 표시 중')
  assert.equal(say({ planIds: ['1'], country: '대한민국' }), '대한민국만 표시 중')
  assert.equal(say({ planIds: ['name:이름만'] }), '이름만만 표시 중')
  assert.equal(say({ region: '일본::교토' }), '일본 / 교토만 표시 중')
  assert.equal(say({ country: 'unknown-country' }), '국가 미입력만 표시 중')
})

test('a photo of a group gets the ids of the map and keeps the numbers for requests', () => {
  const photo = tagClusterPhoto({ id: 60, recordId: 501, contentUrl: '/p/60', recordType: 'MEMORY' }, { id: 'myTrips:7', sourceId: 7, planId: 90, planName: '가을 교토 여행' })
  assert.equal(photo.planName, '가을 교토 여행')
  assert.deepEqual([photo.id, photo.mediaId, photo.sourceMediaId, photo.clusterId, photo.sourceClusterId, photo.recordId, photo.sourceRecordId, photo.planId, photo.photoUrl],
    [60, 'myTrips:60', 60, 'myTrips:7', 7, 'myTrips:501', 501, 90, '/p/60'])
})

test('a pin without a record type is a memory: the server puts no other photo on the map', () => {
  assert.equal(tripRecordType({ sourceRecordId: 501 }), 'MEMORY')
  assert.equal(tripRecordType({ sourceRepresentativeRecordId: 501 }), 'MEMORY')
  assert.equal(tripRecordType({ sourceRecordId: 501, recordType: 'ledger' }), 'LEDGER')
  assert.equal(tripRecordType({}), '')
})

test('a group is found again by its saved photo, then by the group that holds it, then by id', () => {
  const clusters = [{ id: 'myTrips:1', sourceRepresentativeMediaId: 10 }, { id: 'myTrips:2', sourceRepresentativeMediaId: 20 }]
  const pins = [{ sourceMediaId: 21, clusterId: 'myTrips:2' }]
  assert.equal(findPhotoGroup(clusters, pins, { id: 'myTrips:1', mediaId: 20 }).id, 'myTrips:2')
  assert.equal(findPhotoGroup(clusters, pins, { id: 'myTrips:1', mediaId: 21 }).id, 'myTrips:2')
  assert.equal(findPhotoGroup(clusters, pins, { id: 'myTrips:1', mediaId: 99 }).id, 'myTrips:1')
  assert.equal(findPhotoGroup(clusters, pins, { id: 'myTrips:9', mediaId: 99 }), null)
})

test('photos of the same moment keep the order they were given, and others are untouched', () => {
  const at = (id, expenseTime) => ({ id, expenseDate: '2026-10-02', expenseTime })
  const list = [at('a', '09:00'), at('b', '10:00:00'), at('c', '10:00:00'), at('d', '10:00:00')]
  const kept = keepPhotoOrder(list)
  assert.equal(kept[0], list[0])
  assert.deepEqual(kept.slice(1).map(photo => photo.expenseTime), ['10:00:00.000', '10:00:00.001', '10:00:00.002'])
  const stamps = kept.map(photo => Date.parse(`${photo.expenseDate}T${photo.expenseTime}`))
  assert.deepEqual([...stamps].sort((a, b) => a - b), stamps)
  assert.equal(new Set(stamps).size, 4)
})
