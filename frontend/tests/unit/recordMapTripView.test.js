import assert from 'node:assert/strict'
import test from 'node:test'
import { TRIP_ROUTES, tripDays, tripFilterOptions, tripStats, tripViewFilter } from '../../src/lib/recordMapTripView.js'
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
