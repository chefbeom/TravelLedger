import test from 'node:test'
import assert from 'node:assert/strict'
import {
  adjustDiaryLinks, diaryDraftPrefix, diaryExcerpt, diaryHighlightSegments, diaryInitialMode, diaryLinkOptions, diarySegments, diaryStatusLabel, diaryTitle,
  formatClockTime, formatDiarySavedAt, shouldAnnounceDiaryStatus, validateDiaryLink,
} from '../../src/lib/calendarDiary.js'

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

test('title uses the day heading and omits the year only for the current year', () => {
  assert.equal(diaryTitle('2024-02-15', '2024-02-15'), '2월 15일 목요일 · 일기')
  assert.equal(diaryTitle('2023-02-15', '2024-02-15'), '2023년 2월 15일 수요일 · 일기')
})

test('saved-at text is cut from the KST string without Date parsing', () => {
  assert.equal(formatDiarySavedAt('2026-12-18T21:04:05.123', '2026-12-18'), '21:04')
  assert.equal(formatDiarySavedAt('2026-12-18T21:04:05.123', '2026-12-20'), '12월 18일 21:04')
  assert.equal(formatDiarySavedAt('2025-12-18T09:04:05', '2026-12-20'), '2025년 12월 18일 09:04')
  for (const bad of [null, undefined, '', '2026-12-18', 'yesterday', 12]) assert.equal(formatDiarySavedAt(bad, '2026-12-20'), '')
  assert.equal(formatClockTime(new Date(2026, 0, 2, 3, 4)), '03:04')
})

test('status labels cover every state', () => {
  assert.equal(diaryStatusLabel('loading'), '불러오는 중…')
  assert.equal(diaryStatusLabel('idle', { isNew: true }), '자동 저장')
  assert.equal(diaryStatusLabel('idle', { savedAt: '21:04' }), '마지막 저장 21:04')
  assert.equal(diaryStatusLabel('pending'), '저장 대기…')
  assert.equal(diaryStatusLabel('saving'), '저장 중…')
  assert.equal(diaryStatusLabel('saved', { savedAt: '12:04' }), '저장됨 12:04')
  assert.equal(diaryStatusLabel('failed'), '저장 실패 · 이 기기에 임시 보관')
  assert.equal(diaryStatusLabel('failed', { online: false }), '오프라인 · 이 기기에 임시 보관')
  assert.equal(diaryStatusLabel('conflict'), '버전 충돌 · 확인 필요')
  assert.equal(diaryStatusLabel('recovered'), '초안 복구됨 · 확인 필요')
  assert.equal(diaryStatusLabel('reloaded'), '서버 내용으로 되돌림')
  assert.equal(diaryStatusLabel('nope'), '')
})

test('screen readers hear problems and the recovery from them, not every keystroke', () => {
  for (const state of ['failed', 'conflict', 'recovered', 'reloaded']) assert.equal(shouldAnnounceDiaryStatus(state, ''), true)
  assert.equal(shouldAnnounceDiaryStatus('saved', 'failed'), true)
  assert.equal(shouldAnnounceDiaryStatus('saved', 'conflict'), true)
  assert.equal(shouldAnnounceDiaryStatus('saved', 'recovered'), true)
  assert.equal(shouldAnnounceDiaryStatus('saved', ''), false)
  assert.equal(shouldAnnounceDiaryStatus('saved', 'saved'), false)
  for (const state of ['pending', 'saving', 'idle', 'loading']) assert.equal(shouldAnnounceDiaryStatus(state, 'failed'), false)
})

test('initial mode is read only for a saved diary with content', () => {
  assert.equal(diaryInitialMode({ loaded: true, version: 3, text: '내용' }), 'read')
  assert.equal(diaryInitialMode({ loaded: true, version: null, text: '' }), 'edit')
  assert.equal(diaryInitialMode({ loaded: true, version: 0, text: '' }), 'edit')
  assert.equal(diaryInitialMode({ loaded: true, version: 0, text: ' \n ' }), 'edit')
  assert.equal(diaryInitialMode({ loaded: true, version: 1, text: '내용', restored: true }), 'edit')
  assert.equal(diaryInitialMode({ loaded: false, version: null, text: '' }), 'edit')
})

const SOURCES = {
  ledger: [{ id: 7, title: '아침 커피', amount: 4500, entryTime: '08:10:00', paymentMethodName: '카드' }, { id: null, title: '제외' }, { id: 8, title: '', amount: 9000 }],
  'travel-records': [{ id: 17, title: '', planName: '봄 여행' }],
  places: [{ id: 18, placeName: '동네 공원', title: '산책', time: '15:20', sourceKind: 'VISIT' }, { id: 19, placeName: '가져온 장소', sourceKind: 'TRAVEL_IMPORT' }],
}

test('link options keep the legacy set and order, hide amounts on request and report readiness', () => {
  const { options, sourcesReady } = diaryLinkOptions(SOURCES)
  assert.equal(sourcesReady, true)
  assert.deepEqual(options.map(o => o.key), ['LEDGER_ENTRY:7', 'LEDGER_ENTRY:8', 'TRAVEL_RECORD:17', 'PLACE_VISIT:18'])
  assert.deepEqual([options[0].kindLabel, options[0].icon, options[0].meta, options[0].amountText], ['가계부', 'ledger', '08:10 · 카드', '4,500원'])
  assert.equal(options[1].title, '가계부 거래')
  assert.equal(options[2].title, '여행 기록')
  assert.equal(options[2].meta, '봄 여행')
  assert.deepEqual([options[3].title, options[3].meta, options[3].icon], ['동네 공원 · 산책', '15:20', 'places'])
  assert.equal(diaryLinkOptions(SOURCES, { hideAmounts: true }).options[0].amountText, '금액 숨김')
  assert.equal(diaryLinkOptions({ ledger: [], 'travel-records': null, places: [] }).sourcesReady, false)
  assert.equal(diaryLinkOptions({}).options.length, 0)
})

test('link validation keeps the legacy messages', () => {
  const option = { kind: 'LEDGER_ENTRY', id: 1 }
  assert.equal(validateDiaryLink('가나다라', [], { start: 0, end: 2 }, option), null)
  assert.equal(validateDiaryLink('가나다라', [], null, option), 'invalid')
  assert.equal(validateDiaryLink('가나다라', [], { start: 0, end: 9 }, option), 'invalid')
  assert.equal(validateDiaryLink('가나다라', [], { start: 0, end: 2 }, null), 'invalid')
  const emoji = 'a😀b'
  assert.equal(validateDiaryLink(emoji, [], { start: 2, end: 3 }, option), '이모지 등 문자를 나누지 않도록 전체 문자를 선택해 주세요.')
  assert.equal(validateDiaryLink(emoji, [], { start: 0, end: 2 }, option), '이모지 등 문자를 나누지 않도록 전체 문자를 선택해 주세요.')
  assert.equal(validateDiaryLink(emoji, [], { start: 1, end: 3 }, option), null)
  const duplicate = '같은 기록은 한 번만 연결할 수 있으며 최대 100개까지 연결할 수 있습니다.'
  assert.equal(validateDiaryLink('가나다라', [{ start: 2, end: 4, kind: 'LEDGER_ENTRY', id: '1' }], { start: 0, end: 1 }, option), duplicate)
  const many = Array.from({ length: 100 }, (_, i) => ({ start: i, end: i + 1, kind: 'TRAVEL_RECORD', id: i }))
  assert.equal(validateDiaryLink('x'.repeat(200), many, { start: 150, end: 151 }, option), duplicate)
  assert.equal(validateDiaryLink('가나다라', [{ start: 1, end: 3, kind: 'PLACE_VISIT', id: 2 }], { start: 2, end: 4 }, option), '이미 연결된 텍스트와 겹칠 수 없습니다.')
})

test('highlight segments mark links and a pending range and keep the trailing line visible', () => {
  const link = { start: 3, end: 5, kind: 'PLACE_VISIT', id: 18 }
  assert.deepEqual(diaryHighlightSegments('ab cd ef', [link, { start: 4, end: 99, kind: 'X', id: 1 }]), [
    { text: 'ab ' }, { text: 'cd', link, linkIndex: 0, key: 'PLACE_VISIT:18' }, { text: ' ef' },
  ])
  assert.deepEqual(diaryHighlightSegments('', []), [{ text: '\u200b' }])
  assert.deepEqual(diaryHighlightSegments('줄\n', []), [{ text: '줄\n' }, { text: '\u200b' }])
  assert.deepEqual(diaryHighlightSegments('ab cd ef', [link], { pending: { start: 6, end: 8 } }), [
    { text: 'ab ' }, { text: 'cd', link, linkIndex: 0, key: 'PLACE_VISIT:18' }, { text: ' ' }, { text: 'ef', pending: true },
  ])
  assert.deepEqual(diaryHighlightSegments('ab cd ef', [], { pending: { start: 0, end: 2 } }).map(s => [s.text, Boolean(s.pending)]), [['ab', true], [' cd ef', false]])
  // A pending range that touches a link, is empty or runs past the text is ignored.
  for (const pending of [{ start: 4, end: 7 }, { start: 2, end: 2 }, { start: 5, end: 99 }]) {
    assert.equal(diaryHighlightSegments('ab cd ef', [link], { pending }).some(s => s.pending), false)
  }
})

test('excerpt collapses whitespace and cuts on code points', () => {
  assert.equal(diaryExcerpt('  아침에\n\n동네   빵집  '), '아침에 동네 빵집')
  assert.equal(diaryExcerpt('abcdef', 6), 'abcdef')
  assert.equal(diaryExcerpt('abcdefg', 6), 'abcdef…')
  assert.equal(diaryExcerpt('😀😀😀😀', 2), '😀😀…')
  assert.equal(diaryExcerpt(null), '')
})
