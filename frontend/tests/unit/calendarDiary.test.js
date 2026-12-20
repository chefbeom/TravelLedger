import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustDiaryLinks, diaryDraftPrefix, diarySegments } from '../../src/lib/calendarDiary.js'

test('edits shift links or conservatively remove overlapping links', () => {
  const links = [{ start: 2, end: 4, kind: 'LEDGER', id: 1 }]
  assert.deepEqual(adjustDiaryLinks('abcdef', 'Xabcdef', links), [{ ...links[0], start: 3, end: 5 }])
  assert.deepEqual(adjustDiaryLinks('abcdef', 'abcXdef', links), [])
  assert.deepEqual(adjustDiaryLinks('abcdef', 'abcdZef', links), links)
  assert.deepEqual(adjustDiaryLinks('가나다라', '가나다', [{ start: 1, end: 3, kind: 'PLACE', id: 2 }]), [{ start: 1, end: 3, kind: 'PLACE', id: 2 }])
  assert.deepEqual(adjustDiaryLinks('aaaa', 'aaaaa', [{ start: 0, end: 2 }], { start: 1, end: 1, type: 'insertText' }), [])
  assert.deepEqual(adjustDiaryLinks('a😀b', 'ab', [{ start: 3, end: 4 }], { start: 3, end: 3, type: 'deleteContentBackward' }), [{ start: 1, end: 2 }])
})

test('segments safely reject malformed, overlapping and out of range offsets', () => {
  const link = { start: 1, end: 3, kind: 'TRAVEL', id: 1 }
  assert.deepEqual(diarySegments('<b>&', [link, { start: 2, end: 100 }]), [{ text: '<' }, { text: 'b>', link }, { text: '&' }])
})

test('draft namespace isolates accounts and dates', () => {
  assert.notEqual(diaryDraftPrefix('1', '2026-01-01'), diaryDraftPrefix('2', '2026-01-01'))
  assert.notEqual(diaryDraftPrefix('1', '2026-01-01'), diaryDraftPrefix('1', '2026-01-02'))
})
