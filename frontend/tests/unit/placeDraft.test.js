import test from 'node:test'
import assert from 'node:assert/strict'
import { createDraft, defaultTripDate, draftMarkers, draftToMemoryPayload, draftToPlacePayload, DRAFT_MARKER_ID } from '../../src/lib/placeDraft.js'

const base = { latitude: 37.55631234567, longitude: '126.92201239', source: 'search' }

test('createDraft rounds coordinates, trims text and keeps the source', () => {
  assert.deepEqual(createDraft({ ...base, name: '  동네 빵집  ', country: '대한민국', region: '서울특별시 마포구', address: ' 서울특별시 마포구 1 ' }), {
    latitude: 37.5563123, longitude: 126.9220124, name: '동네 빵집', country: '대한민국', region: '서울특별시 마포구', address: '서울특별시 마포구 1', source: 'search',
  })
  assert.equal(createDraft({ latitude: 0, longitude: 0 }).source, 'tap')
  assert.equal(createDraft({ latitude: 0, longitude: 0, source: 'center' }).source, 'center')
  assert.equal(createDraft({ latitude: 1, longitude: 1, name: 'a'.repeat(200) }).name.length, 160)
  assert.equal(createDraft({ latitude: 1, longitude: 1, name: null, country: null }).name, '')
})

test('createDraft rejects coordinates that are missing, not finite or out of range', () => {
  for (const [latitude, longitude] of [[null, 0], ['', 0], [undefined, 0], [true, 0], ['x', 0], [NaN, 0], [Infinity, 0], [90.1, 0], [0, -180.1], [0, null]]) {
    assert.equal(createDraft({ latitude, longitude }), null, `${latitude},${longitude}`)
  }
  assert.ok(createDraft({ latitude: -90, longitude: 180 }))
  assert.equal(createDraft(), null)
})

test('draftToPlacePayload has the record-map place shape and requires a name', () => {
  const draft = createDraft({ ...base, name: '동네 빵집', region: '서울특별시 마포구' })
  assert.deepEqual(draftToPlacePayload({ ...draft, name: '  빵집 ' }), {
    name: '빵집', memo: '', country: '', region: '서울특별시 마포구', latitude: 37.5563123, longitude: 126.9220124, visited: false, collectionIds: [],
  })
  assert.throws(() => draftToPlacePayload({ ...draft, name: '   ' }), /이름을 입력해 주세요/)
})

test('draftToMemoryPayload reuses the travel import payload', () => {
  const draft = createDraft({ ...base, name: '동네 빵집', country: '대한민국' })
  assert.deepEqual(draftToMemoryPayload(draft, '2026-10-05'), {
    memoryDate: '2026-10-05', memoryTime: null, category: '장소', title: '동네 빵집', country: '대한민국', region: null, placeName: '동네 빵집',
    latitude: 37.5563123, longitude: 126.9220124, sharedWithCommunity: false, memo: null,
  })
  const long = draftToMemoryPayload({ ...draft, name: '가'.repeat(160) }, '2026-10-05')
  assert.equal(long.title.length, 120)
  assert.equal(long.placeName.length, 160)
  assert.throws(() => draftToMemoryPayload(draft, ''), /날짜/)
  assert.throws(() => draftToMemoryPayload({ ...draft, name: '' }, '2026-10-05'), /이름/)
})

test('defaultTripDate picks today inside the period, otherwise the start date', () => {
  const plan = { startDate: '2026-10-03', endDate: '2026-10-07' }
  for (const today of ['2026-10-03', '2026-10-05', '2026-10-07']) assert.equal(defaultTripDate(plan, today), today)
  assert.equal(defaultTripDate(plan, '2026-10-02'), '2026-10-03')
  assert.equal(defaultTripDate(plan, '2026-12-24'), '2026-10-03')
  assert.equal(defaultTripDate({ startDate: '2026-10-03', endDate: null }, '2026-10-04'), '2026-10-03')
  assert.equal(defaultTripDate({ startDate: null, endDate: null }, '2026-12-24'), '2026-12-24')
  assert.equal(defaultTripDate(null, '2026-12-24'), '2026-12-24')
})

test('draftMarkers makes one unsaved search-style pin labelled 새', () => {
  assert.deepEqual(draftMarkers(null), [])
  const markers = draftMarkers(createDraft(base))
  assert.equal(markers.length, 1)
  const [marker] = markers
  assert.equal(marker.id, DRAFT_MARKER_ID)
  assert.equal(marker.category, '새')
  assert.equal('searchResultNumber' in marker, false)
  assert.equal(marker.recordMapLocation, true)
  assert.equal(marker.title, '새 장소')
  assert.equal(marker.latitude, 37.5563123)
})
