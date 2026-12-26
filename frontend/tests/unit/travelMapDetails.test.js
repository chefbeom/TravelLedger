import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { normalizeTravelMapPhoto, transportLabel, travelMapRouteSummary } from '../../src/lib/travelMapDetails.js'

test('a map thumbnail keeps its scoped media id and maps recorded time and GPS to the travel viewer', () => {
  const contentUrl = '/api/travel/record-shares/15/media/4/content'
  const photo = normalizeTravelMapPhoto({ representativeMediaId: 'share:15:4', sourceLayer: 'sharedTrips',
    representativePhotoUrl: contentUrl, title: '여행 사진', memoryDate: '2026-10-01', memoryTime: '12:23', latitude: 37.5, longitude: 127 })
  assert.equal(photo.id, 'share:15:4')
  assert.equal(photo.contentUrl, contentUrl)
  assert.equal(photo.expenseDate, '2026-10-01')
  assert.equal(photo.expenseTime, '12:23')
  assert.equal(photo.gpsLatitude, 37.5)
  assert.equal(photo.gpsLongitude, 127)
  assert.equal(normalizeTravelMapPhoto({ id: 'place:4' }), null)
})

test('route summary uses stored travel stats without inventing missing values', () => {
  assert.equal(travelMapRouteSummary({ transportMode: '도보', distanceKm: '2.5', durationMinutes: 40, stepCount: 3200 }), '도보 / 2.50km / 40분 / 3,200걸음')
  assert.equal(travelMapRouteSummary({ title: '날짜 없는 경로' }), '')
})

test('the way of travelling is written in Korean, not as the stored code', () => {
  assert.equal(travelMapRouteSummary({ transportMode: 'WALK', distanceKm: 2 }), '도보 / 2.00km')
  assert.equal(travelMapRouteSummary({ distanceKm: 2 }), '2.00km')
  assert.equal(transportLabel('SUBWAY'), '지하철')
  assert.equal(transportLabel('자전거'), '자전거')
  assert.equal(transportLabel(''), '기타')
})
