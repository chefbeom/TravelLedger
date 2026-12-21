import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_MAP_VIEW, PIN_COPY, addPins, candidateAlreadyPinned, createPin, diaryWorkspaceLayout, distanceMeters, linkPin, linkedPinIds, mapIncludeLedgerKey, mapInitialView,
  mergePinServerFields, newPinId, parseCandidates, parsePins, pinDisplayState, pinLinkOptions, pinQuote, pinsForSave, placeNameKey, removePin, roundCoord, sameName,
  similarName, updatePin, validatePinName, mapOpenKey, markerLetter, nameLinkRange, pinPrefillName, restorePin, selectionLabel,
} from '../../src/lib/diaryPins.js'
import { validateDiaryLink } from '../../src/lib/calendarDiary.js'

const NAME_TABLE = [
  ['메가박스 홍대', '메가박스홍대'], ['메가박스 홍대점', '메가박스홍대'], ['메가박스홍대 지점', '메가박스홍대'], ['(주)메가박스중앙 홍대점', '메가박스중앙홍대'],
  ['㈜동네빵집', '동네빵집'], ['Starbucks 홍대역점', 'starbucks홍대역'], ['ＣＵ  편의점', 'cu편의'], ['본점', '본점'], ['점', '점'], ['카페·베이커리!', '카페베이커리'], ['  ', ''],
]
for (const [input, key] of NAME_TABLE) test(`placeNameKey(${JSON.stringify(input)}) is ${JSON.stringify(key)}`, () => assert.equal(placeNameKey(input), key))

test('sameName and similarName follow the shared rules', () => {
  assert.ok(sameName('메가박스 홍대', '메가박스 홍대점'))
  assert.ok(!sameName('', ''))
  assert.ok(similarName('메가박스 홍대', '메가박스 홍대점 2관'))
  assert.ok(!similarName('빵집', '동네 빵집'), 'a three letter containment is not similar')
  assert.ok(similarName('동네빵집', '우리 동네빵집'), 'four letters are')
  assert.ok(!similarName('카페', '스타벅스'))
})
test('distanceMeters is haversine metres', () => {
  const a = { lat: 37.5665, lng: 126.978 }
  assert.ok(Math.abs(distanceMeters(a, { lat: 37.5665 + 0.00135, lng: 126.978 }) - 150) < 3)
  assert.ok(Math.abs(distanceMeters(a, { lat: 37.5665 + 0.0018, lng: 126.978 }) - 200) < 3)
  assert.equal(distanceMeters(a, a), 0)
})

const LAYOUT_ROWS = [
  // compact column triple map assist -> variant layout assistLayout mapLayout exclusive
  [{ column: false, mapOpen: true, assistOpen: true }, 'wide', 'step-map', 'step', 'step'],
  [{ column: false, mapOpen: false, assistOpen: true }, 'wide', 'step-assist', 'step', 'step'],
  [{ column: false, mapOpen: false, assistOpen: false }, 'wide', 'editor', 'step', 'step'],
  [{ compact: true, column: false, mapOpen: true }, 'fullscreen', 'step-map', 'step', 'step'],
  [{ compact: true, column: false }, 'fullscreen', 'editor', 'step', 'step'],
  [{ column: true, mapOpen: true, assistOpen: true }, 'split', 'editor-assist', 'split', 'column'],
  [{ column: true, mapOpen: true, assistOpen: false }, 'split', 'map-editor', 'split', 'column'],
  [{ column: true, mapOpen: false, assistOpen: false }, 'wide', 'editor', 'split', 'column'],
  [{ column: true, triple: true, mapOpen: true, assistOpen: true }, 'split-wide', 'map-editor-assist', 'split', 'column'],
  [{ column: true, triple: true, mapOpen: true, assistOpen: false }, 'split', 'map-editor', 'split', 'column'],
  [{ column: true, triple: true, mapOpen: false, assistOpen: true }, 'split', 'editor-assist', 'split', 'column'],
  [{ column: true, triple: true, mapOpen: false, assistOpen: false }, 'wide', 'editor', 'split', 'column'],
]
LAYOUT_ROWS.forEach(([input, variant, layout, assistLayout, mapLayout], index) => test(`diaryWorkspaceLayout row ${index + 1}: ${layout}`, () => {
  const result = diaryWorkspaceLayout(input)
  assert.deepEqual([result.variant, result.layout, result.assistLayout, result.mapLayout], [variant, layout, assistLayout, mapLayout])
  assert.equal(result.exclusive, !input.triple)
  assert.equal(result.showEditor, !['step-map', 'step-assist'].includes(layout))
  assert.equal(result.showMap, layout.includes('map'))
  assert.equal(result.showAssist, layout.includes('assist'))
}))

test('newPinId redraws on collision and stays inside [1, 2^48)', () => {
  const draws = [5, 5, 6]
  assert.equal(newPinId([{ id: 5 }], () => draws.shift()), 6)
  assert.equal(draws.length, 0)
  for (let i = 0; i < 50; i++) { const id = newPinId([]); assert.ok(Number.isSafeInteger(id) && id >= 1 && id < 2 ** 48) }
  assert.equal(newPinId([], () => 1), 1)
  assert.throws(() => newPinId([], () => 0))
})
test('roundCoord rounds to six places away from zero', () => {
  assert.equal(roundCoord(37.56654321987), 37.566543)
  assert.equal(roundCoord(-126.9780005), -126.978001)
  assert.equal(roundCoord(0.0000004), 0)
})
test('validatePinName trims, counts code points and rejects control characters', () => {
  assert.equal(validatePinName('  동네 빵집 '), '')
  assert.equal(validatePinName('   '), PIN_COPY.nameEmpty)
  assert.equal(validatePinName('가'.repeat(60)), '')
  assert.equal(validatePinName('가'.repeat(61)), PIN_COPY.nameTooLong)
  assert.equal(validatePinName('😀'.repeat(60)), '', 'emoji count as one character')
  assert.equal(validatePinName('a\u0007b'), PIN_COPY.nameInvalid)
  assert.equal(validatePinName('a\u202Eb'), PIN_COPY.nameInvalid)
})
test('createPin trims, rounds and starts unchecked', () => {
  const pin = createPin({ name: ' 동네 빵집 ', lat: 37.5665123456, lng: 126.9780987654 }, [])
  assert.equal(pin.name, '동네 빵집'); assert.equal(pin.lat, 37.566512); assert.equal(pin.lng, 126.978099)
  assert.deepEqual([pin.source, pin.sourceKind, pin.sourceId, pin.saveToPlace], ['MANUAL', null, null, false])
  const mine = createPin({ name: 'a', lat: 1, lng: 2, source: 'MY_PLACE', sourceKind: 'RECORD_PLACE', sourceId: '40' }, [pin])
  assert.deepEqual([mine.source, mine.sourceKind, mine.sourceId], ['MY_PLACE', 'RECORD_PLACE', 40])
  assert.notEqual(mine.id, pin.id)
})
test('addPins refuses the 31st pin', () => {
  const pins = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }))
  assert.deepEqual(addPins(pins, [{ id: 99 }]), { ok: false, message: PIN_COPY.limit })
  assert.equal(addPins(pins.slice(1), [{ id: 99 }]).pins.length, 30)
})
test('updatePin changes only name, position and checkbox', () => {
  const pins = [{ id: 1, name: 'a', lat: 1, lng: 2, saveToPlace: false, placeRecord: 'NONE' }, { id: 2, name: 'b', lat: 3, lng: 4 }]
  const next = updatePin(pins, 1, { name: ' c ', lat: 1.23456789, saveToPlace: true, id: 9, placeRecord: 'LINKED' })
  assert.deepEqual(next[0], { id: 1, name: 'c', lat: 1.234568, lng: 2, saveToPlace: true, placeRecord: 'NONE' })
  assert.equal(next[1], pins[1])
})
test('removePin removes only that pin link', () => {
  const links = [{ start: 0, end: 2, kind: 'DIARY_PIN', id: 1 }, { start: 3, end: 5, kind: 'DIARY_PIN', id: 2 }, { start: 6, end: 8, kind: 'LEDGER_ENTRY', id: 1 }]
  const result = removePin({ pins: [{ id: 1 }, { id: 2 }], links }, 1)
  assert.deepEqual(result.pins, [{ id: 2 }])
  assert.deepEqual(result.links.map(l => `${l.kind}:${l.id}`), ['DIARY_PIN:2', 'LEDGER_ENTRY:1'])
})
test('linkPin uses the same messages as validateDiaryLink and keeps links sorted', () => {
  const text = '아침에 동네 빵집에서 커피를 마시고 공원으로 걸어갔다'
  const at = word => text.indexOf(word)
  const existing = [{ start: at('공원'), end: at('공원') + 2, kind: 'LEDGER_ENTRY', id: 1 }]
  const ok = linkPin({ text, links: existing, range: { start: at('동네'), end: at('동네') + 5 }, pinId: 7 })
  assert.deepEqual(ok.links.map(l => l.start), [at('동네'), at('공원')])
  const clash = { start: at('공원') - 1, end: at('공원') + 3 }
  const overlap = linkPin({ text, links: existing, range: clash, pinId: 7 })
  assert.equal(overlap.error, validateDiaryLink(text, existing, clash, { kind: 'DIARY_PIN', id: 7 }))
  assert.match(overlap.error, /겹칠 수 없습니다/)
  const emoji = linkPin({ text: 'a😀b', links: [], range: { start: 2, end: 3 }, pinId: 1 })
  assert.match(emoji.error, /문자를 나누지 않도록/)
  const twice = linkPin({ text, links: ok.links, range: { start: at('커피'), end: at('커피') + 2 }, pinId: 7 })
  assert.match(twice.error, /한 번만/)
  assert.equal(linkPin({ text, links: [], range: null, pinId: 1 }).error, 'invalid')
})
test('pinLinkOptions feeds the link menu', () => {
  assert.deepEqual(pinLinkOptions([{ id: 5, name: '동네 빵집' }]), [{ kind: 'DIARY_PIN', id: 5, key: 'DIARY_PIN:5', kindLabel: '핀', icon: 'places', title: '동네 빵집', meta: '지도 핀 1', amountText: '' }])
})
test('pinsForSave drops server fields and does not mutate', () => {
  const pin = { id: 1, name: 'a', lat: 1.1234567, lng: 2, source: 'AI', saveToPlace: true, placeId: 9, placeVisitId: 8, placeRecord: 'LINKED' }
  const [saved] = pinsForSave([pin])
  assert.deepEqual(Object.keys(saved).sort(), ['id', 'lat', 'lng', 'name', 'saveToPlace', 'source'])
  assert.equal(saved.lat, 1.123457)
  assert.equal(pin.placeId, 9)
})
test('parsePins drops malformed entries and keeps server fields', () => {
  assert.deepEqual(parsePins(null), [])
  assert.deepEqual(parsePins({}), [])
  const parsed = parsePins([
    { id: 1, name: '좋은 핀', lat: 37.5, lng: 127, source: 'AI', sourceKind: 'RECORD_PLACE', sourceId: 4, saveToPlace: true, placeId: 4, placeVisitId: 8, placeRecord: 'LINKED' },
    { id: 'x', name: 'bad id', lat: 1, lng: 2 }, { id: 2, name: '', lat: 1, lng: 2 }, { id: 3, name: 'n', lat: 'NaN', lng: 2 }, { id: 4, name: 'n', lat: 91, lng: 2 },
    { id: 5, name: 'n', lat: null, lng: 2 }, { id: 1, name: '중복', lat: 1, lng: 2 }, null, { id: 6, name: '모르는 출처', lat: 1, lng: 2, source: 'X', sourceKind: 'Y' },
  ])
  assert.deepEqual(parsed.map(p => p.id), [1, 6])
  assert.equal(parsed[0].placeRecord, 'LINKED'); assert.equal(parsed[0].placeVisitId, 8)
  assert.deepEqual([parsed[1].source, parsed[1].sourceKind, parsed[1].sourceId], ['MANUAL', null, null])
})
test('mergePinServerFields copies only server fields and keeps identity when unchanged', () => {
  const local = [{ id: 1, name: '내가 고친 이름', lat: 1, lng: 2, saveToPlace: true }, { id: 2, name: 'b', lat: 3, lng: 4, saveToPlace: false }]
  const merged = mergePinServerFields(local, [{ id: 1, name: '서버 이름', lat: 9, lng: 9, saveToPlace: false, placeId: 4, placeVisitId: 7, placeRecord: 'LINKED' }, { id: 2, name: 'b', placeRecord: 'NONE' }])
  assert.deepEqual(merged[0], { id: 1, name: '내가 고친 이름', lat: 1, lng: 2, saveToPlace: true, placeId: 4, placeVisitId: 7, placeRecord: 'LINKED' })
  assert.equal(merged[1].placeRecord, 'NONE')
  assert.equal(mergePinServerFields(merged, [{ id: 1, placeId: 4, placeVisitId: 7, placeRecord: 'LINKED' }]), merged)
  assert.equal(mergePinServerFields(local, undefined), local)
  assert.equal(mergePinServerFields(local, [{ id: 99, placeRecord: 'LINKED' }]), local)
  assert.deepEqual([...linkedPinIds(merged)], [1])
})
test('pinDisplayState follows the spec table', () => {
  assert.equal(pinDisplayState({ saveToPlace: false }), 'none')
  assert.equal(pinDisplayState({ saveToPlace: false, placeRecord: 'NONE' }), 'none')
  assert.equal(pinDisplayState({ saveToPlace: true }), 'pending')
  assert.equal(pinDisplayState({ saveToPlace: true, placeRecord: 'NONE' }), 'pending')
  assert.equal(pinDisplayState({ saveToPlace: true, placeRecord: 'LINKED' }), 'linked')
  assert.equal(pinDisplayState({ saveToPlace: true, placeRecord: 'MISSING' }), 'missing')
  assert.equal(pinDisplayState({ saveToPlace: true, placeRecord: 'IN_SOURCE' }), 'inSource')
})
test('pinQuote shortens a long phrase to twelve characters', () => {
  const text = '아침에 동네 빵집에서 매우매우매우매우매우 긴 구절을 골랐다'
  assert.equal(pinQuote(text, [{ start: 4, end: 9, kind: 'DIARY_PIN', id: 1 }], 1), '동네 빵집')
  assert.equal(pinQuote(text, [{ start: 9, end: text.length, kind: 'DIARY_PIN', id: 1 }], 1), '에서 매우매우매우매우매…')
  assert.equal(pinQuote(text, [], 1), '')
  assert.equal(pinQuote(text, [{ start: 4, end: 9, kind: 'LEDGER_ENTRY', id: 1 }], 1), '')
})
test('candidateAlreadyPinned matches by source or by same name within 150 m', () => {
  const candidate = { kind: 'LEDGER_ENTRY', id: 12, name: '메가박스 홍대점', lat: 37.5568, lng: 126.9224 }
  assert.ok(candidateAlreadyPinned(candidate, [{ name: '아무거나', lat: 0, lng: 0, sourceKind: 'LEDGER_ENTRY', sourceId: 12 }]))
  assert.ok(candidateAlreadyPinned(candidate, [{ name: '메가박스 홍대', lat: 37.5569, lng: 126.9224 }]))
  assert.ok(!candidateAlreadyPinned(candidate, [{ name: '메가박스 홍대', lat: 37.5600, lng: 126.9224 }]), 'same name but 350 m away')
  assert.ok(!candidateAlreadyPinned(candidate, [{ name: '다른 가게', lat: 37.5568, lng: 126.9224 }]))
  assert.ok(!candidateAlreadyPinned(candidate, [{ name: 'x', lat: 0, lng: 0, sourceKind: 'TRAVEL_RECORD', sourceId: 12 }]))
})
test('mapInitialView prefers pins, then candidates, then Seoul city hall', () => {
  assert.deepEqual(mapInitialView([{ lat: 1, lng: 2 }, { lat: 3, lng: 4 }], [{ lat: 9, lng: 9 }]), { bounds: [[1, 2], [3, 4]] })
  assert.deepEqual(mapInitialView([], [{ lat: 9, lng: 8 }]), { bounds: [[9, 8]] })
  assert.deepEqual(mapInitialView([], []), { center: [DEFAULT_MAP_VIEW.lat, DEFAULT_MAP_VIEW.lng], zoom: 11 })
  assert.deepEqual([DEFAULT_MAP_VIEW.lat, DEFAULT_MAP_VIEW.lng], [37.5665, 126.978])
})
test('parseCandidates validates the day candidate array', () => {
  assert.equal(parseCandidates({}), null)
  const parsed = parseCandidates([
    { key: 'TRAVEL_RECORD:17', kind: 'TRAVEL_RECORD', id: 17, name: '서울 장소', time: '10:30', lat: 37.5, lng: 127, inPlaceRecords: true },
    { kind: 'PLACE_VISIT', id: 18, name: '동네 공원', time: null, lat: 37.55, lng: 126.91 },
    { kind: 'NOPE', id: 1, name: 'x', lat: 1, lng: 2 }, { kind: 'PLACE_VISIT', id: 2, name: 'y', lat: null, lng: 2 },
  ])
  assert.deepEqual(parsed.map(c => c.key), ['TRAVEL_RECORD:17', 'PLACE_VISIT:18'])
  assert.equal(parsed[1].time, '')
})
test('mapIncludeLedgerKey encodes the user id', () => {
  assert.equal(mapIncludeLedgerKey(2), 'calen:diary-places:2:include-ledger')
  assert.equal(mapIncludeLedgerKey('a/b'), 'calen:diary-places:a%2Fb:include-ledger')
})

test('parsePins keeps the SEARCH source and maps unknown sources to MANUAL', () => {
  const base = { id: 1, name: 'a', lat: 1, lng: 2 }
  assert.equal(parsePins([{ ...base, source: 'SEARCH' }])[0].source, 'SEARCH')
  assert.equal(parsePins([{ ...base, source: 'FUTURE' }])[0].source, 'MANUAL')
  assert.equal(PIN_COPY.sources.SEARCH, '지도 검색')
})
test('nameLinkRange finds the first free verbatim occurrence of the pin name', () => {
  const text = '동네 빵집에 갔고 또 동네 빵집에 들렀다'
  assert.deepEqual(nameLinkRange(text, [], '동네 빵집'), { start: 0, end: 5 })
  assert.deepEqual(nameLinkRange(text, [{ start: 0, end: 5, kind: 'LEDGER_ENTRY', id: 1 }], '동네 빵집'), { start: 12, end: 17 })
  assert.equal(nameLinkRange(text, [{ start: 0, end: 5 }, { start: 12, end: 17 }], '동네 빵집'), null)
  assert.equal(nameLinkRange(text, [], '없는 곳'), null)
  assert.equal(nameLinkRange(text, [], '동'), null, 'a one letter name is too short')
  assert.equal(nameLinkRange(text, [], '  '), null)
})
test('restorePin puts the pin back at its index with its link', () => {
  const text = '아침에 동네 빵집에 갔다'
  const pin = { id: 5, name: '동네 빵집', lat: 1, lng: 2, source: 'MANUAL', sourceKind: null, sourceId: null, saveToPlace: false }
  const pins = [{ id: 1 }, { id: 2 }]
  const link = { start: 4, end: 9, kind: 'DIARY_PIN', id: 5 }
  const result = restorePin({ pins, links: [], text }, { pin, index: 1, link, quote: '동네 빵집' })
  assert.equal(result.ok, true)
  assert.deepEqual(result.pins.map(p => p.id), [1, 5, 2])
  assert.deepEqual(result.links, [link])
  assert.equal(result.linkLost, false)
  assert.deepEqual(restorePin({ pins, links: [], text }, { pin, index: 99, link: null, quote: '' }).pins.map(p => p.id), [1, 2, 5])
})
test('restorePin drops a link whose text changed or is taken', () => {
  const pin = { id: 5, name: 'a', lat: 1, lng: 2 }
  const link = { start: 4, end: 9, kind: 'DIARY_PIN', id: 5 }
  const changed = restorePin({ pins: [], links: [], text: '아침에 다른 글자가 있다' }, { pin, index: 0, link, quote: '동네 빵집' })
  assert.equal(changed.ok, true); assert.equal(changed.linkLost, true); assert.deepEqual(changed.links, [])
  const taken = restorePin({ pins: [], links: [{ start: 3, end: 6, kind: 'LEDGER_ENTRY', id: 1 }], text: '아침에 동네 빵집에 갔다' }, { pin, index: 0, link, quote: '동네 빵집' })
  assert.equal(taken.linkLost, true); assert.equal(taken.links.length, 1)
  const beyond = restorePin({ pins: [], links: [], text: '짧다' }, { pin, index: 0, link, quote: '동네 빵집' })
  assert.equal(beyond.linkLost, true)
})
test('restorePin refuses at 30 pins and for a pin that is already there', () => {
  const pins = Array.from({ length: 30 }, (_, i) => ({ id: i + 1 }))
  assert.deepEqual(restorePin({ pins, links: [], text: '' }, { pin: { id: 99 }, index: 0, link: null, quote: '' }), { ok: false, message: PIN_COPY.limit })
  assert.equal(restorePin({ pins: [{ id: 5 }], links: [], text: '' }, { pin: { id: 5 }, index: 0, link: null, quote: '' }).ok, false)
})
test('pinPrefillName prefers a nearby result, then the query, then the selection', () => {
  assert.equal(pinPrefillName({ nearby: '메가박스 홍대', query: '메가', selectionText: '영화관' }), '메가박스 홍대')
  assert.equal(pinPrefillName({ nearby: '', query: ' 메가 ', selectionText: '영화관' }), '메가')
  assert.equal(pinPrefillName({ selectionText: '영화관' }), '영화관')
  assert.equal(pinPrefillName({}), '')
  assert.equal(Array.from(pinPrefillName({ query: '가'.repeat(80) })).length, 60)
})
test('selectionLabel keeps only a one line 1-60 code point selection', () => {
  const text = '아침에 동네 빵집에 갔다.\n둘째 줄'
  assert.equal(selectionLabel(text, { start: 4, end: 9 }), '동네 빵집')
  assert.equal(selectionLabel(text, { start: 4, end: 20 }), '', 'multi line')
  assert.equal(selectionLabel('가'.repeat(61), { start: 0, end: 61 }), '')
  assert.equal(selectionLabel('가'.repeat(61), { start: 0, end: 60 }).length, 60)
  assert.equal(selectionLabel(text, null), '')
  assert.equal(selectionLabel('   ', { start: 0, end: 3 }), '')
})
test('mapOpenKey encodes the user id and markerLetter runs A to O', () => {
  assert.equal(mapOpenKey('a b'), 'calen:diary-map:a%20b:open')
  assert.equal(mapOpenKey(2), 'calen:diary-map:2:open')
  assert.equal([0, 1, 14].map(markerLetter).join(''), 'ABO')
})
