import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePhotoCoordinate, photoMapCoordinates, photoMapLocationLabel, photoMapPoint } from '../../src/lib/photoMapLocation.js'

test('photo map requires a valid coordinate pair and preserves zero', () => {
  assert.equal(parsePhotoCoordinate(null), null)
  assert.equal(parsePhotoCoordinate(' '), null)
  assert.equal(parsePhotoCoordinate('0'), 0)
  assert.deepEqual(photoMapPoint(0, 0), [0, 0])
  assert.deepEqual(photoMapPoint('35.1', '139.2'), [35.1, 139.2])
  for (const pair of [[null, null], ['', '139'], [91, 0], [0, -181], ['x', 3]]) {
    assert.equal(photoMapPoint(...pair), null)
  }
})

test('photo map distinguishes unknown location names and formats coordinates', () => {
  assert.equal(photoMapLocationLabel('위치 정보 없음'), '')
  assert.equal(photoMapLocationLabel(' - '), '')
  assert.equal(photoMapLocationLabel(' 일본 · 하코네 '), '일본 · 하코네')
  assert.equal(photoMapCoordinates([35.123456, -139.5]), '위도 35.12346 · 경도 -139.50000')
})
