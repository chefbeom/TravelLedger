import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ASSIST_COPY, ASSIST_TONES, DIARY_ASSIST_LIMITS, addKeywordRow, appendDiaryText, assistErrorMessage, assistFieldToErrorKey, assistStorageKey, buildAssistPayload, clearAssistState,
  createAssistForm, diaryAssistItemOptions, formatRetryAfter, isAssistStatePristine, moveKeywordRow, parseAssistState, pruneAssistStorage, removeKeywordRow,
  serializeAssistState, validateAssistForm,
} from '../../src/lib/diaryAssist.js'
import { adjustDiaryLinks, DIARY_MAX_LENGTH } from '../../src/lib/calendarDiary.js'

function fakeStorage(entries = {}) {
  const map = new Map(Object.entries(entries))
  return {
    get length() { return map.size },
    key: i => [...map.keys()][i] ?? null,
    getItem: key => map.has(key) ? map.get(key) : null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    keys: () => [...map.keys()],
  }
}
const filled = (...texts) => { let form = createAssistForm(); texts.forEach((t, i) => { if (!form.keywords[i]) form = addKeywordRow(form); form.keywords[i].text = t }); return form }

test('rows start at none, grow to twelve and shrink back to none', () => {
  let form = createAssistForm()
  assert.deepEqual(form.keywords, [])
  assert.equal(removeKeywordRow(form, 0), form)
  for (let i = 0; i < 20; i++) form = addKeywordRow(form)
  assert.equal(form.keywords.length, DIARY_ASSIST_LIMITS.maxRows)
  assert.equal(new Set(form.keywords.map(row => row.id)).size, DIARY_ASSIST_LIMITS.maxRows)
  assert.equal(removeKeywordRow(form, -1), form)
  assert.equal(removeKeywordRow(form, DIARY_ASSIST_LIMITS.maxRows), form)
  for (let i = 0; i < 20; i++) form = removeKeywordRow(form, 0)
  assert.deepEqual(form.keywords, [])
})

test('moving a row keeps ids and values, and stops at the edges', () => {
  let form = filled('a', 'b', 'c')
  const ids = form.keywords.map(row => row.id)
  const moved = moveKeywordRow(form, 2, -1)
  assert.deepEqual(moved.keywords.map(row => row.text), ['a', 'c', 'b'])
  assert.deepEqual(moved.keywords.map(row => row.id), [ids[0], ids[2], ids[1]])
  assert.equal(moveKeywordRow(form, 0, -1), form)
  assert.equal(moveKeywordRow(form, 2, 1), form)
  assert.deepEqual(form.keywords.map(row => row.text), ['a', 'b', 'c'], 'the input form is not mutated')
  assert.deepEqual(moveKeywordRow(form, 0, 1).keywords.map(row => row.text), ['b', 'a', 'c'])
})

test('validation: the memo or a keyword is needed, a detail alone points at its row, continue needs text', () => {
  let result = validateAssistForm(createAssistForm(), { editorText: '' })
  assert.equal(result.ok, false)
  assert.equal(result.firstErrorKey, 'notes')
  assert.deepEqual(result.errors, { notes: '전체 메모나 키워드 중 하나는 입력해 주세요.' })
  assert.equal(result.errors.notes, ASSIST_COPY.errInputNeeded)
  const blank = createAssistForm()
  blank.notes = '  \n\t '
  assert.equal(validateAssistForm(blank, {}).firstErrorKey, 'notes', 'blank characters are not a memo')
  const memo = createAssistForm()
  memo.notes = '동네 빵집에 들렀다.'
  assert.equal(validateAssistForm(memo, { editorText: '' }).ok, true, 'the memo alone is enough')
  const form = filled('', '')
  form.keywords[1].detail = '크루아상'
  form.notes = '메모가 있어도'
  result = validateAssistForm(form, {})
  assert.deepEqual(Object.keys(result.errors), ['keywords.1.text'])
  assert.equal(result.errors['keywords.1.text'], '키워드를 먼저 입력해 주세요.')
  form.notes = ''
  assert.deepEqual(Object.keys(validateAssistForm(form, {}).errors), ['keywords.1.text'])
  const ok = filled('동네 빵집')
  assert.equal(validateAssistForm(ok, { editorText: '' }).ok, true, 'one filled keyword is enough')
  ok.mode = 'CONTINUE'
  result = validateAssistForm(ok, { editorText: '  \n ' })
  assert.equal(result.firstErrorKey, 'mode')
  assert.equal(result.errors.mode, '이어 쓰기에는 지금까지 쓴 일기가 필요합니다.')
  assert.equal(validateAssistForm(ok, { editorText: '글' }).ok, true)
})

const sources = () => ({
  events: [
    { id: 3, title: '팀 회의', startDate: '2024-02-15', endDate: '2024-02-15', startTime: '09:00:00', allDay: false },
    { id: 4, title: '연차', startDate: '2024-02-14', endDate: '2024-02-16', allDay: true },
    { id: 5, title: '다른 날', startDate: '2024-02-20', endDate: '2024-02-20', startTime: '10:00:00' },
  ],
  ledger: [{ id: 1, title: '점심', entryTime: '12:30', amount: 9000 }, { id: 2, title: '아침 커피', entryTime: '08:05', amount: 4500 }],
  'travel-records': [{ id: 17, title: '여행 원본', planName: '여행' }],
  places: [{ id: 17, sourceKind: 'TRAVEL_IMPORT', placeName: '서울 장소', title: '여행 원본' }, { id: 18, sourceKind: 'VISIT', placeName: '동네 공원', title: '산책', time: '15:10' }],
})

test('item options: four kinds, no amounts, only visits, timed first', () => {
  const { options, sourcesReady, truncated } = diaryAssistItemOptions(sources(), { date: '2024-02-15' })
  assert.equal(sourcesReady, true)
  assert.equal(truncated, false)
  assert.deepEqual(options.map(o => o.label), [
    '[가계부] 08:05 아침 커피', '[일정] 09:00 팀 회의', '[가계부] 12:30 점심', '[방문] 15:10 동네 공원 · 산책', '[일정] 종일 연차', '[여행] 여행 원본',
  ])
  assert.deepEqual(options.map(o => o.key), ['LEDGER_ENTRY:2', 'EVENT:3', 'LEDGER_ENTRY:1', 'PLACE_VISIT:18', 'EVENT:4', 'TRAVEL_RECORD:17'])
  assert.ok(options.every(o => !/\d,?\d{3}원|9000|4500/.test(o.label)))
})

test('item options: hidden amounts give nothing, 30 items max, sources not ready', () => {
  assert.deepEqual(diaryAssistItemOptions(sources(), { hideAmounts: true, date: '2024-02-15' }).options, [])
  const many = { events: [], ledger: Array.from({ length: 31 }, (_, i) => ({ id: i + 1, title: `거래 ${i + 1}`, entryTime: '10:00' })), 'travel-records': [], places: [] }
  const result = diaryAssistItemOptions(many, {})
  assert.equal(result.options.length, 30)
  assert.equal(result.truncated, true)
  const partial = diaryAssistItemOptions({ ledger: [{ id: 1, title: 'x' }], events: null, places: null }, {})
  assert.equal(partial.sourcesReady, false)
  assert.equal(partial.options.length, 1)
  assert.equal(diaryAssistItemOptions(undefined).sourcesReady, false)
})

test('payload: trims, drops empty rows and vanished keys, applies amount and existing-text rules', () => {
  const { options } = diaryAssistItemOptions(sources(), { date: '2024-02-15' })
  const form = filled('  동네 빵집 ', '', '공원 산책')
  form.keywords[0].detail = ' 크루아상 '
  form.notes = '  맑음 '
  let payload = buildAssistPayload(form, { editorText: '', hideAmounts: false, options })
  assert.deepEqual(payload.keywords, [{ text: '동네 빵집', detail: '크루아상' }, { text: '공원 산책', detail: '' }])
  assert.equal(payload.notes, '맑음')
  assert.deepEqual(payload.items, [])
  assert.equal(payload.includeAmounts, false)
  assert.equal(payload.existingText, null)
  assert.equal(payload.mode, 'NEW')

  form.includeItems = true
  form.selectedItemKeys = ['EVENT:3', 'LEDGER_ENTRY:1', 'GONE:9']
  form.includeAmounts = true
  payload = buildAssistPayload(form, { editorText: '', hideAmounts: false, options })
  assert.deepEqual(payload.items, [{ kind: 'EVENT', id: 3 }, { kind: 'LEDGER_ENTRY', id: 1 }], 'in option (time) order')
  assert.equal(payload.includeAmounts, true)

  form.selectedItemKeys = ['EVENT:3']
  assert.equal(buildAssistPayload(form, { options }).includeAmounts, false, 'no ledger or travel item selected')
  form.selectedItemKeys = ['EVENT:3', 'LEDGER_ENTRY:1']
  const hidden = buildAssistPayload(form, { hideAmounts: true, options })
  assert.deepEqual(hidden.items, [])
  assert.equal(hidden.includeAmounts, false)
  form.includeItems = false
  assert.equal(buildAssistPayload(form, { options }).includeAmounts, false)

  form.includeExistingText = true
  assert.equal(buildAssistPayload(form, { editorText: '지금까지', options }).existingText, '지금까지')
  assert.equal(buildAssistPayload(form, { editorText: '   ', options }).existingText, null)
  form.includeExistingText = false
  form.mode = 'CONTINUE'
  assert.equal(buildAssistPayload(form, { editorText: '지금까지', options }).existingText, '지금까지')
})

test('payload: a memo alone sends an empty keyword list', () => {
  const form = createAssistForm()
  form.notes = '  아침에 동네 빵집에 들렀다.\n오후에는 책을 읽었다.  '
  const payload = buildAssistPayload(form)
  assert.deepEqual(payload.keywords, [])
  assert.equal(payload.notes, '아침에 동네 빵집에 들렀다.\n오후에는 책을 읽었다.')
  assert.deepEqual(Object.keys(payload).sort(), ['existingText', 'includeAmounts', 'items', 'keywords', 'length', 'mode', 'notes', 'tone'])
})

test('tones: four choices in order, sent, stored and repaired', () => {
  assert.deepEqual(ASSIST_TONES.map(({ value, label }) => [value, label]), [['PLAIN', '담백하게'], ['WARM', '따뜻하게'], ['REFLECTIVE', '돌아보며'], ['INTENSE', '진하게']])
  for (const { value } of ASSIST_TONES) {
    const form = filled('동네 빵집')
    form.tone = value
    assert.equal(buildAssistPayload(form).tone, value)
    assert.equal(parseAssistState(serializeAssistState(form, '', 1707966000000)).form.tone, value)
  }
  for (const tone of ['x', 'intense', null, undefined]) {
    assert.equal(parseAssistState(JSON.stringify({ v: 1, keywords: [], tone })).form.tone, 'PLAIN', String(tone))
  }
})

test('appendDiaryText separators, limit and untouched prefix', () => {
  assert.equal(appendDiaryText('', 'AI'), 'AI')
  assert.equal(appendDiaryText('글', 'AI'), '글\n\nAI')
  assert.equal(appendDiaryText('글\n', 'AI'), '글\n\nAI')
  assert.equal(appendDiaryText('글\n\n', 'AI'), '글\n\nAI')
  assert.equal(appendDiaryText('가'.repeat(DIARY_MAX_LENGTH), '나'), null)
  assert.equal(appendDiaryText('가'.repeat(DIARY_MAX_LENGTH - 2), '나'), null, 'the separator counts')
  assert.equal(appendDiaryText('가'.repeat(DIARY_MAX_LENGTH - 3), '나')?.length, DIARY_MAX_LENGTH, 'exactly the limit is fine')
  const text = '아침에 동네 빵집에서 커피를 마셨다.'
  assert.ok(appendDiaryText(text, '오후에는 공원을 걸었다.').startsWith(text))
})

test('appending keeps existing links in place', () => {
  const text = '아침에 동네 빵집에서 커피를 마셨다.'
  const links = [{ start: 7, end: 9, kind: 'LEDGER_ENTRY', id: 1 }]
  const next = appendDiaryText(text, '오후에는 공원을 걸었다.')
  const adjusted = adjustDiaryLinks(text, next, links, { start: text.length, end: text.length, type: 'insertText' })
  assert.deepEqual(adjusted, links)
})

test('storage: a draft saved by the previous version loads with its memo, keywords and tone', () => {
  assert.equal(DIARY_ASSIST_LIMITS.notesMax, 4000)
  const old = {
    v: 1, savedAt: 1707966000000, keywords: [{ text: '동네 빵집', detail: '크루아상' }, { text: '', detail: '' }], notes: '맑음\n조금 피곤했다.',
    mode: 'NEW', tone: 'INTENSE', length: 'MEDIUM', includeItems: false, selectedItemKeys: [], includeExistingText: false, lastDraft: '',
  }
  const { form } = parseAssistState(JSON.stringify(old))
  assert.deepEqual(form.keywords.map(({ text, detail }) => ({ text, detail })), [{ text: '동네 빵집', detail: '크루아상' }])
  assert.equal(form.notes, '맑음\n조금 피곤했다.')
  assert.equal(form.tone, 'INTENSE')
  const blankRows = parseAssistState(JSON.stringify({ ...old, keywords: [{ text: '', detail: '' }, { text: '  ', detail: '' }] }))
  assert.deepEqual(blankRows.form.keywords, [])
  const detailOnly = parseAssistState(JSON.stringify({ ...old, keywords: [{ text: '', detail: '세부만' }] }))
  assert.deepEqual(detailOnly.form.keywords.map(row => row.detail), ['세부만'])
  assert.equal(parseAssistState(JSON.stringify({ ...old, notes: '가'.repeat(5000) })).form.notes, '가'.repeat(4000))
})

test('storage: round trip never restores amounts and repairs rows', () => {
  const form = filled('동네 빵집', '공원 산책')
  form.keywords[0].detail = '크루아상'
  form.includeItems = true; form.selectedItemKeys = ['EVENT:3']; form.includeAmounts = true; form.tone = 'WARM'; form.length = 'LONG'
  const raw = serializeAssistState(form, '초안', 1707966000000)
  assert.equal(JSON.parse(raw).includeAmounts, undefined)
  const parsed = parseAssistState(raw)
  assert.equal(parsed.savedAt, 1707966000000)
  assert.equal(parsed.lastDraft, '초안')
  assert.deepEqual(parsed.form.keywords.map(({ text, detail }) => ({ text, detail })), [{ text: '동네 빵집', detail: '크루아상' }, { text: '공원 산책', detail: '' }])
  assert.equal(parsed.form.includeAmounts, false)
  assert.equal(parsed.form.tone, 'WARM')
  assert.equal(parsed.form.length, 'LONG')
  assert.deepEqual(parsed.form.selectedItemKeys, ['EVENT:3'])

  assert.equal(parseAssistState('{broken'), null)
  assert.equal(parseAssistState('null'), null)
  assert.equal(parseAssistState(JSON.stringify({ v: 2, keywords: [] })), null)
  assert.equal(parseAssistState(JSON.stringify({ v: 1, keywords: 'x' })), null)

  assert.equal(parseAssistState(JSON.stringify({ v: 1, keywords: [{ text: 'a' }] })).form.keywords.length, 1, 'no rows are added')
  assert.deepEqual(parseAssistState(JSON.stringify({ v: 1, keywords: [null, {}] })).form.keywords, [])
  const crowded = { v: 1, keywords: Array.from({ length: 20 }, (_, i) => ({ text: `k${i}`, detail: '' })), mode: 'BOGUS', tone: 'x', length: 9, lastDraft: 'x'.repeat(7000), notes: 'n'.repeat(5000) }
  const repaired = parseAssistState(JSON.stringify(crowded))
  assert.equal(repaired.form.keywords.length, 12)
  assert.equal(repaired.form.mode, 'NEW')
  assert.equal(repaired.form.tone, 'PLAIN')
  assert.equal(repaired.form.length, 'MEDIUM')
  assert.equal(repaired.lastDraft.length, 6000)
  assert.equal(repaired.form.notes.length, 4000)
  assert.equal(serializeAssistState(form, 'x'.repeat(7000)).includes('x'.repeat(6001)), false)
})

test('storage keys never collide with diary drafts and pristine state is detected', () => {
  assert.equal(assistStorageKey(2, '2024-02-15'), 'calen:diary-assist:2:2024-02-15')
  assert.equal(assistStorageKey('a:b', '2024-02-15'), 'calen:diary-assist:a%3Ab:2024-02-15')
  assert.ok(!assistStorageKey(2, '2024-02-15').startsWith('calen:diary-draft:'))
  assert.equal(isAssistStatePristine(createAssistForm(), ''), true)
  assert.equal(isAssistStatePristine(addKeywordRow(createAssistForm()), ''), true, 'an opened, still empty keyword row is not worth keeping')
  assert.equal(isAssistStatePristine(filled('빵집'), ''), false)
  assert.equal(isAssistStatePristine(createAssistForm(), '초안'), false)
})

test('pruneAssistStorage removes only this user\'s expired helper keys', () => {
  const now = Date.UTC(2024, 1, 15)
  const day = 24 * 60 * 60 * 1000
  const state = savedAt => JSON.stringify({ v: 1, savedAt, keywords: [] })
  const storage = fakeStorage({
    'calen:diary-assist:2:2024-01-01': state(now - 31 * day),
    'calen:diary-assist:2:2024-02-10': state(now - 5 * day),
    'calen:diary-assist:2:2023-12-01': 'not json',
    'calen:diary-assist:20:2024-01-01': state(now - 90 * day),
    'calen:diary-draft:2:2024-02-15:abc': JSON.stringify({ text: 'x', links: [], savedAt: 1 }),
    other: 'keep',
  })
  assert.equal(pruneAssistStorage(storage, 2, now), 2)
  assert.deepEqual(storage.keys().sort(), ['calen:diary-assist:20:2024-01-01', 'calen:diary-assist:2:2024-02-10', 'calen:diary-draft:2:2024-02-15:abc', 'other'])
  clearAssistState(storage, 2, '2024-02-10')
  assert.equal(storage.getItem('calen:diary-assist:2:2024-02-10'), null)
  assert.equal(storage.keys().length, 3)
})

test('errors map to Korean copy', () => {
  const err = (status, details, extra = {}) => Object.assign(new Error('x'), { status, details, ...extra })
  assert.equal(assistErrorMessage(err(400, { code: 'DIARY_ASSIST_INVALID', message: '키워드는 40자까지 입력할 수 있습니다.', field: 'keywords[1].text' })).message, '키워드는 40자까지 입력할 수 있습니다.')
  assert.equal(assistErrorMessage(err(400, { code: 'DIARY_ASSIST_INVALID', field: 'notes' })).message, '입력 내용을 확인해 주세요.')
  assert.equal(assistErrorMessage(err(400, { code: 'DIARY_ASSIST_INVALID', field: 'notes' })).field, 'notes')
  assert.equal(assistErrorMessage(err(503, { code: 'DIARY_ASSIST_DISABLED' })).message, '관리자가 일기 AI 도움을 꺼 두었습니다.')
  assert.equal(assistErrorMessage(err(503, { code: 'DIARY_ASSIST_NOT_CONNECTED' })).message, '일기 AI 도움에 연결된 AI 서버가 없습니다.')
  const tone = assistErrorMessage(err(503, { code: 'DIARY_ASSIST_NOT_CONNECTED', field: 'tone', message: 'server text' }))
  assert.equal(tone.message, '고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.')
  assert.equal(tone.code, 'DIARY_ASSIST_NOT_CONNECTED')
  assert.equal(tone.field, 'tone')
  const limited = assistErrorMessage(err(429, { code: 'DIARY_ASSIST_RATE_LIMITED', retryAfterSeconds: 120 }))
  assert.equal(limited.message, '요청이 많습니다. 2분 뒤에 다시 시도해 주세요.')
  assert.equal(limited.retryAfterSeconds, 120)
  assert.equal(assistErrorMessage(err(429, { code: 'DIARY_ASSIST_BUSY', retryAfterSeconds: 5 })).message, '이미 초안을 만드는 중입니다. 잠시 후 다시 시도해 주세요.')
  assert.equal(assistErrorMessage(err(429, { code: 'DIARY_ASSIST_QUEUE_FULL', retryAfterSeconds: 30 })).message, 'AI 서버가 바쁩니다. 30초 뒤에 다시 시도해 주세요.')
  assert.equal(assistErrorMessage(err(429, { code: 'DIARY_ASSIST_QUEUE_FULL' })).message, 'AI 서버가 바쁩니다. 잠시 후 다시 시도해 주세요.')
  assert.match(assistErrorMessage(err(504, { code: 'DIARY_ASSIST_TIMEOUT' })).message, /너무 오래 걸려/)
  assert.match(assistErrorMessage(err(502, { code: 'DIARY_ASSIST_PROVIDER_UNREACHABLE' })).message, /연결하지 못했습니다/)
  assert.match(assistErrorMessage(err(502, { code: 'DIARY_ASSIST_PROVIDER_ERROR' })).message, /처리하지 못했습니다/)
  assert.match(assistErrorMessage(err(502, { code: 'DIARY_ASSIST_BAD_OUTPUT' })).message, /다시 만들어 주세요/)
  assert.match(assistErrorMessage(err(401, null)).message, /로그인이 필요합니다/)
  assert.match(assistErrorMessage(err(403, { message: 'no' })).message, /로그인이 필요합니다/)
  assert.match(assistErrorMessage(new TypeError('Failed to fetch')).message, /서버에 연결하지 못했습니다/)
  assert.equal(assistErrorMessage(err(500, { message: 'boom' })).message, '초안을 만들지 못했습니다. 잠시 후 다시 시도해 주세요.')
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' })
  assert.equal(assistErrorMessage(abort).code, 'CANCELLED')
  assert.equal(assistErrorMessage(abort).message, '초안 만들기를 취소했습니다.')
  assert.equal(assistErrorMessage(abort, { timedOut: true }).code, 'DIARY_ASSIST_TIMEOUT')
})

test('retry formatting and field mapping', () => {
  assert.equal(formatRetryAfter(1), '1초')
  assert.equal(formatRetryAfter(59), '59초')
  assert.equal(formatRetryAfter(60), '1분')
  assert.equal(formatRetryAfter(120), '2분')
  assert.equal(formatRetryAfter(121), '3분')
  assert.equal(formatRetryAfter(0), '1초')
  assert.equal(assistFieldToErrorKey('keywords[1].detail'), 'keywords.1.detail')
  assert.equal(assistFieldToErrorKey('keywords[1].text', [0, 2]), 'keywords.2.text')
  assert.equal(assistFieldToErrorKey('keywords'), null, 'there may be no row to point at')
  assert.equal(assistFieldToErrorKey('notes'), 'notes')
  assert.equal(assistFieldToErrorKey('existingText'), 'mode')
  assert.equal(assistFieldToErrorKey('tone'), null)
  assert.equal(assistFieldToErrorKey(null), null)
})

test('copy helpers', () => {
  assert.equal(ASSIST_COPY.moved(2, 1), '키워드 2를 1번째로 옮겼습니다.')
  assert.equal(ASSIST_COPY.removed(3), '키워드 3을 삭제했습니다.')
  assert.equal(ASSIST_COPY.removed(12), '키워드 12를 삭제했습니다.')
  assert.equal(ASSIST_COPY.includeItems(4), '오늘 기록 함께 보내기 (4개)')
  assert.equal(ASSIST_COPY.keywordsCount(2), '2개')
  assert.equal(ASSIST_COPY.toneUnavailable('진하게'), '‘진하게’는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.')
  assert.match(ASSIST_COPY.confirmMessage(1234, 2), /1,234자.*연결된 기록 2개도 해제됩니다/)
  assert.doesNotMatch(ASSIST_COPY.confirmMessage(10, 0), /연결된 기록/)
})
