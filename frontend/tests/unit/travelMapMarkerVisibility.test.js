import test from 'node:test'
import assert from 'node:assert/strict'
import { filterRecordMarkersRepresentedByPhotos, photoGroupContainsRecord } from '../../src/lib/travelMapMarkerVisibility.js'

const marker = (id, planId = 1, extra = {}) => ({ representative: { markerId: id, planId, ...extra } })

test('hides only markers represented by visible photo records, not other records at the same point', () => {
  const groups = [{ photoCount: 2, representative: { representativeRecordId: 10, planId: 1 }, photoMembers: [{ recordId: 11, planId: 1 }] }]
  const markers = [marker(10), marker('11'), marker(11, 2), marker(12)]
  assert.deepEqual(filterRecordMarkersRepresentedByPhotos(markers, groups), [markers[2], markers[3]])
  assert.deepEqual(filterRecordMarkersRepresentedByPhotos(markers, []), markers)
  assert.deepEqual(filterRecordMarkersRepresentedByPhotos(markers, [{ photoCount: 0, representative: { representativeRecordId: 10, planId: 1 } }]), markers)
  assert.equal(photoGroupContainsRecord(groups[0], '11'), true)
  assert.equal(photoGroupContainsRecord(groups[0], null), false)
})

test('keeps location search pins and photo-free places while deduplicating matching saved places', () => {
  const groups = [{ photoCount: 1, representative: { recordMap: true, recordMapPlaceId: 3 }, photoMembers: [] }]
  const markers = [marker('place:3', null, { recordMap: true, recordMapPlaceId: 3 }),
    marker('place:4', null, { recordMap: true, recordMapPlaceId: 4 }),
    marker('location:3', null, { recordMap: true, recordMapPlaceId: 3, recordMapLocation: true })]
  assert.deepEqual(filterRecordMarkersRepresentedByPhotos(markers, groups), [markers[1], markers[2]])
  assert.equal(photoGroupContainsRecord(groups[0], 'place:3'), true)
})
