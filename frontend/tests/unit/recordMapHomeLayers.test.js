import test from 'node:test'
import assert from 'node:assert/strict'
import { HOME_DEFAULTS, normalizeHomePreferences, toCanvasLayers, fromCanvasLayers, buildHomeMapLayers, buildSharedTripMapLayers, normalizeHomeViewport, runHomeRequest } from '../../src/lib/recordMapHomeLayers.js'
import { buildTravelMapPhotoGroups } from '../../src/lib/travelMapPhotoGroups.js'

test('defaults are private and canvas layer keys map both ways', () => {
  assert.deepEqual(normalizeHomePreferences(null), { myPlaces: true, myTrips: true, sharedTrips: false })
  assert.deepEqual(toCanvasLayers(HOME_DEFAULTS), { myPlaces: true, myTravels: true, sharedTravels: false })
  assert.deepEqual(fromCanvasLayers({ myPlaces: false, myTravels: true, sharedTravels: true }), { myPlaces: false, myTrips: true, sharedTrips: true })
  assert.deepEqual(normalizeHomePreferences({ myTrips: 'false' }), HOME_DEFAULTS)
})

test('empty trips do not suppress places, including photos', () => {
  const places = { places: [{ id: 1, name: '서울', latitude: 37, longitude: 127 }], visits: [{ id: 3, placeId: 1, photos: [{ id: 7, photoUrl: '/photo' }] }] }
  const result = buildHomeMapLayers(places, null, HOME_DEFAULTS)
  assert.equal(result.photoPins.length, 1)
  assert.equal(result.photoClusters.length, 1)
  assert.equal(result.photoPins[0].clusterId, result.photoClusters[0].id)
  assert.equal(result.photoPins[0].mediaId, result.photoClusters[0].representativeMediaId)
})

test('colliding source IDs are scoped and input is unchanged', () => {
  const places = { places: [{ id: 1, name: 'A' }], visits: [] }
  const trips = { markers: [{ id: 'place:1' }], photoPins: [{ mediaId: 7, clusterId: 1 }], photoClusters: [{ id: 1, representativeMediaId: 7 }], routes: [{ id: 1 }] }
  const original = structuredClone(trips)
  const result = buildHomeMapLayers(places, trips, HOME_DEFAULTS)
  assert.notEqual(result.markers[0].id, result.markers[1].id)
  assert.equal(result.markers[1].sourceId, 'place:1')
  assert.equal(result.photoPins[0].clusterId, result.photoClusters[0].id)
  assert.equal(result.photoPins[0].mediaId, result.photoClusters[0].representativeMediaId)
  assert.deepEqual(trips, original)
})

test('layer toggles filter independently and nested non-API shared data is not accepted', () => {
  const places = { places: [{ id: 1, name: 'A' }] }
  const trips = { markers: [{ id: 1 }], sharedTravels: [{ id: 'private' }] }
  assert.equal(buildHomeMapLayers(places, trips, { myPlaces: false, myTrips: true, sharedTrips: true }).markers.length, 1)
  assert.equal(buildHomeMapLayers(places, trips, { myPlaces: true, myTrips: false, sharedTrips: true }).markers.length, 1)
  assert.equal(buildHomeMapLayers(places, trips, { myPlaces: false, myTrips: false, sharedTrips: true }).markers.length, 0)
})

test('shared API projection produces renderable markers, photo groups and routes', () => {
  const response = { items: [{ shareId: 5, planId: 9, name: '여행', colorHex: '#123456',
    records: [{ id: 4, title: '기록', placeName: '서울', date: '2026-01-02', latitude: 37, longitude: 127 }],
    photos: [{ id: 6, recordId: 4, latitude: 37, longitude: 127, contentUrl: '/api/travel/record-shares/5/media/6/content' }],
    routes: [{ id: 8, title: '길', date: '2026-01-02', colorHex: '#abcdef', lineStyle: 'DASHED', points: [{ latitude: 37, longitude: 127 }, { latitude: 38, longitude: 128 }] }],
  }], hasNext: true }
  const original = structuredClone(response)
  const result = buildSharedTripMapLayers(response)
  assert.equal(result.markers[0].shareId, 5)
  assert.equal(result.markers[0].sourceId, 4)
  assert.equal(result.markers[0].sourceLayer, 'sharedTrips')
  assert.equal(result.photoPins[0].recordId, 4)
  assert.equal(result.photoPins[0].sourceMediaId, 6)
  assert.equal(result.photoPins[0].photoUrl, response.items[0].photos[0].contentUrl)
  assert.equal(result.photoPins[0].clusterId, result.photoClusters[0].id)
  assert.equal(result.photoPins[0].mediaId, result.photoClusters[0].representativeMediaId)
  assert.equal(result.photoClusters[0].representativePhotoUrl, result.photoPins[0].photoUrl)
  assert.equal(buildTravelMapPhotoGroups(result.photoClusters, result.photoPins)[0].photos.length, 1)
  assert.equal(result.routes[0].lineColorHex, '#abcdef')
  assert.equal(result.routes[0].lineStyle, 'DASHED')
  assert.equal(result.routes[0].points.length, 2)
  assert.equal(result.routes[0].shareId, 5)
  assert.deepEqual(response, original)
})

test('shared IDs cannot collide across shares, kinds, or private layers', () => {
  const trip = shareId => ({ shareId, records: [{ id: 1, latitude: 0, longitude: 0 }],
    photos: [{ id: 1, recordId: 1, latitude: 0, longitude: 0, contentUrl: '/private' }],
    routes: [{ id: 1, points: [{ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 1 }] }] })
  const response = { items: [trip('1:record'), trip('1'), trip('1')] }
  const result = buildHomeMapLayers({ places: [{ id: 1, name: 'A' }] }, { markers: [{ id: 1 }] },
    { myPlaces: true, myTrips: true, sharedTrips: true }, response)
  assert.equal(result.markers.length, 4)
  const ids = [...result.markers.map(x => x.id), ...result.photoPins.map(x => x.mediaId), ...result.photoClusters.map(x => x.id), ...result.routes.map(x => x.id)]
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual(result.photoPins.map(x => x.shareId), ['1:record', '1'])
})

test('shared data is opt-in, stateless and rejects invalid items and locations', () => {
  const response = { items: [
    { records: [{ id: 1, latitude: 1, longitude: 2 }] },
    { shareId: 7, records: [{ id: 1, latitude: null, longitude: 2 }, { id: 2, latitude: 91, longitude: 2 }, { id: 3, latitude: ' ', longitude: 2 }],
      photos: [{ id: 1, latitude: 1, longitude: 2, contentUrl: '' }], routes: [{ id: 1, points: [{ latitude: 1, longitude: 2 }] }] },
  ] }
  assert.deepEqual(buildSharedTripMapLayers(response), { markers: [], photoPins: [], photoClusters: [], routes: [] })
  const valid = { items: [{ shareId: 7, records: [{ id: 1, latitude: 1, longitude: 2 }] }] }
  assert.equal(buildHomeMapLayers(null, null, HOME_DEFAULTS, valid).markers.length, 0)
  assert.equal(buildHomeMapLayers(null, null, { ...HOME_DEFAULTS, sharedTrips: true }, valid).markers.length, 1)
  assert.equal(buildSharedTripMapLayers({ items: [] }).markers.length, 0)
  assert.equal(buildSharedTripMapLayers(null).markers.length, 0)
})

test('viewport boundary validates numbers and preserves antimeridian crossings', () => {
  const value = { south: -10, west: 170, north: 20, east: -170, zoom: 4 }
  assert.deepEqual(normalizeHomeViewport(value), value)
  assert.equal(normalizeHomeViewport({ ...value, south: 91 }), null)
  assert.equal(normalizeHomeViewport({ ...value, zoom: NaN }), null)
  assert.equal(normalizeHomeViewport({ ...value, west: '170' }), null)
})

test('responses and errors from an old login are discarded, including same-user relogin', async () => {
  let epoch = 1, resolve, reject
  const seen = []
  const started = epoch
  const pending = runHomeRequest(() => new Promise(r => { resolve = r }), () => epoch === started, x => seen.push(x), x => seen.push(x))
  const failure = runHomeRequest(() => new Promise((_, r) => { reject = r }), () => epoch === started, x => seen.push(x), x => seen.push(x))
  epoch++
  resolve('private data'); reject(new Error('old error'))
  await Promise.all([pending, failure])
  assert.deepEqual(seen, [])
  let called = false
  await runHomeRequest(() => { called = true }, () => false, () => {}, () => {})
  assert.equal(called, false)
})

test('one source failure does not block another source', async () => {
  const seen = []
  await Promise.all([
    runHomeRequest(() => Promise.reject(new Error('failed')), () => true, () => {}, () => seen.push('error')),
    runHomeRequest(() => Promise.resolve([]), () => true, value => seen.push(value), () => {}),
  ])
  assert.deepEqual(seen, ['error', []])
})
