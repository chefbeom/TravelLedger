// Pure helpers and Korean copy for diary map pins. No DOM access.
// Pins travel with the diary text and links (same autosave, draft and conflict path).
import { validateDiaryLink } from './calendarDiary.js'

export const DIARY_PIN_LIMITS = Object.freeze({ maxPins: 30, nameMax: 60 })
export const DEFAULT_MAP_VIEW = Object.freeze({ lat: 37.5665, lng: 126.978, zoom: 11 })
export const PLACE_REUSE_METERS = 150
export const PIN_SOURCES = Object.freeze(['MANUAL', 'AI', 'DAY_RECORD', 'MY_PLACE', 'SEARCH'])
export const PIN_SOURCE_KINDS = Object.freeze(['LEDGER_ENTRY', 'TRAVEL_RECORD', 'PLACE_VISIT', 'RECORD_PLACE'])
const MAX_ID_EXCLUSIVE = 2 ** 48

export const PIN_COPY = Object.freeze({
  toggle: '지도',
  title: '일기 지도',
  notice: '핀과 위치는 나만 볼 수 있습니다. 저장 전에는 일기 초안과 함께 이 브라우저에 임시 보관됩니다. 장소를 검색하면 검색어와 대략적인 지도 위치(약 1km 단위)가 서버를 거쳐 장소 검색 서비스(카카오, 설정되지 않은 서버는 OpenStreetMap)로 전송되며 일기 내용은 보내지 않습니다. 지도 그림은 OpenStreetMap에서 불러옵니다.',
  closeColumn: '지도 닫기',
  closeStep: '일기로',
  countEdit: n => `핀 ${n} / ${DIARY_PIN_LIMITS.maxPins}`,
  countRead: n => `핀 ${n}`,
  addFromDay: '이날 기록에서 추가',
  newPinLabel: '새 핀 이름',
  newPinPlaceholder: '장소 이름',
  newPinSubmit: '핀 추가',
  draftGroup: '새 핀',
  cancel: '취소',
  nameEmpty: '장소 이름을 입력해 주세요.',
  nameTooLong: '장소 이름은 60자까지 쓸 수 있습니다.',
  nameInvalid: '장소 이름에 사용할 수 없는 문자가 있습니다.',
  limit: '핀은 30개까지 남길 수 있습니다.',
  dayLoading: '이날 기록을 불러오는 중입니다.',
  dayEmpty: '이날 위치가 있는 기록이 없습니다.',
  dayError: '이날 기록의 위치를 불러오지 못했습니다.',
  retry: '다시 시도',
  pinned: '핀 있음',
  sources: Object.freeze({ MANUAL: '직접 추가', AI: 'AI 추천', DAY_RECORD: '이날 기록', MY_PLACE: '내 장소', SEARCH: '지도 검색' }),
  candidatePrefix: Object.freeze({ TRAVEL_RECORD: '[여행]', PLACE_VISIT: '[방문]', LEDGER_ENTRY: '[가계부]' }),
  showText: '본문 위치',
  quote: phrase => `본문 ‘${phrase}’`,
  linkDisabledHint: '일기 본문에서 글자를 고른 뒤 누르세요.',
  linkStepHint: '일기 화면에서 글자를 고른 뒤 ‘기록 연결’에서 핀을 고르세요.',
  saveToPlace: '장소 기록에도 추가',
  statePending: '저장하면 장소 기록에 방문으로 추가됩니다.',
  stateLinked: '장소 기록에 추가됨',
  stateLinkedHelp: '지우려면 장소 기록 화면에서 삭제하세요.',
  stateMissing: '장소 기록에서 삭제된 방문입니다.',
  stateInSource: '이미 장소 기록에 있는 방문입니다.',
  readInPlaces: '장소 기록에 있음',
  renameNote: '이름을 바꿔도 장소 기록의 이름은 바뀌지 않습니다.',
  placingNew: name => `‘${name}’의 위치를 지도에서 누르거나 위에서 검색해 고르세요.`,
  placingMove: name => `‘${name}’의 새 위치를 지도에서 누르거나 위에서 검색해 고르세요.`,
  emptyEdit: '오늘 들른 곳을 핀으로 남겨 보세요. 위에서 가게 이름을 검색하거나 지도를 눌러 추가할 수 있습니다.',
  emptyRead: '이 일기에는 핀이 없습니다.',
  mapHint: '지도를 누르면 그 자리에 핀을 놓을 수 있습니다.',
  mapLoading: '지도를 불러오는 중입니다.',
  mapFailed: '지도를 불러오지 못했습니다. 아래 목록으로 핀을 관리할 수 있습니다.',
  canvasLabel: '일기 지도. 화살표 키로 이동하고 +, - 키로 확대·축소합니다. Enter를 누르면 지도 가운데에 핀을 놓습니다.',
  marker: (n, name) => `핀 ${n}: ${name}`,
  more: name => `${name} 더 보기`,
  menuLabel: name => `${name} 핀 메뉴`,
  menuRename: '이름 바꾸기',
  menuMove: '위치 옮기기',
  menuShowText: '본문 위치 보기',
  menuUnlink: '본문 연결 해제',
  menuRemove: '삭제',
  menuLinkName: q => `본문 ‘${q}’에 연결`,
  menuLinkSelection: q => `고른 글자 ‘${q}’에 연결`,
  linkShort: '연결',
  linkAria: name => `${name} 본문에 연결`,
  showTextAria: name => `${name} 본문 위치 보기`,
  renameInput: name => `${name} 새 이름`,
  renameSave: '이름 저장',
  renameCancel: '이름 바꾸기 취소',
  undo: '되돌리기',
  undoDismiss: '알림 닫기',
  undone: '되돌렸습니다.',
  undoAdded: name => `‘${name}’ 핀을 추가했습니다.`,
  undoRemoved: name => `‘${name}’ 핀을 삭제했습니다.`,
  undoMoved: name => `‘${name}’ 핀 위치를 옮겼습니다.`,
  undoRemovedPlace: ' 장소 기록의 방문은 남아 있습니다.',
  undoMovedPlace: ' 장소 기록의 위치는 바뀌지 않습니다.',
  undoLinkLost: '본문이 바뀌어 연결은 되돌리지 못했습니다.',
  liveAdded: name => `‘${name}’ 핀을 추가했습니다.`,
  liveRemoved: name => `‘${name}’ 핀을 삭제했습니다.`,
  liveMoved: name => `‘${name}’ 핀 위치를 옮겼습니다.`,
  liveRenamed: name => `‘${name}’ 핀 이름을 바꿨습니다.`,
  liveLinked: name => `‘${name}’ 핀을 본문에 연결했습니다.`,
  liveUnlinked: name => `‘${name}’ 핀의 본문 연결을 해제했습니다.`,
  amountHidden: '금액 숨김 중에는 이날 기록 목록과 본문 연결을 쓸 수 없고, AI 장소 찾기에는 일기 본문만 보냅니다.',
  refuseComposing: '입력 중인 글자를 완성한 뒤 다시 시도해 주세요.',
  refuseUnavailable: '지금은 핀을 바꿀 수 없습니다.',
  findAfterDraft: '지도에 장소 찾기',
  pinLinkMeta: n => `지도 핀 ${n}`,
  pinKindLabel: '핀',
})

// ---- names (same table as the Java DiaryPlaceNames) ---------------------------
const codepoints = value => Array.from(String(value ?? ''))

export function placeNameKey(name) {
  let value = String(name ?? '').normalize('NFKC').toLowerCase()
  value = value.replace(/\(주\)|㈜|주식회사/g, '')
  value = value.replace(/[\s\p{P}\p{S}]/gu, '')
  let chars = codepoints(value)
  if (chars.length >= 2 && chars.slice(-2).join('') === '지점' && chars.length - 2 >= 2) chars = chars.slice(0, -2)
  else if (chars.at(-1) === '점' && chars.length - 1 >= 2) chars = chars.slice(0, -1)
  return chars.join('')
}
export function sameName(a, b) {
  const ka = placeNameKey(a)
  return ka !== '' && ka === placeNameKey(b)
}
export function similarName(a, b) {
  const ka = placeNameKey(a), kb = placeNameKey(b)
  if (!ka || !kb) return false
  if (ka === kb) return true
  const [short, long] = ka.length <= kb.length ? [ka, kb] : [kb, ka]
  return codepoints(short).length >= 4 && long.includes(short)
}
export function distanceMeters(a, b) {
  const rad = degrees => degrees * Math.PI / 180
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

// ---- pins ---------------------------------------------------------------------
export function cryptoRandom48() {
  const words = new Uint32Array(2)
  globalThis.crypto.getRandomValues(words)
  const value = (words[0] & 0xFFFF) * 2 ** 32 + words[1]
  return value === 0 ? 1 : value
}
// Ids are random (not a counter) so two devices never hand out the same number.
export function newPinId(existingPins = [], random = cryptoRandom48) {
  const used = new Set(existingPins.map(pin => String(pin.id)))
  for (let attempt = 0; attempt < 1000; attempt++) {
    const id = Number(random())
    if (Number.isSafeInteger(id) && id >= 1 && id < MAX_ID_EXCLUSIVE && !used.has(String(id))) return id
  }
  throw new Error('Could not allocate a pin id')
}
export function roundCoord(value) {
  const n = Number(value)
  return Math.sign(n) * Math.round(Math.abs(n) * 1e6) / 1e6 || 0
}
const UNSAFE_NAME = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/
export function validatePinName(name) {
  const trimmed = String(name ?? '').trim()
  if (!trimmed) return PIN_COPY.nameEmpty
  if (UNSAFE_NAME.test(trimmed)) return PIN_COPY.nameInvalid
  if (codepoints(trimmed).length > DIARY_PIN_LIMITS.nameMax) return PIN_COPY.nameTooLong
  return ''
}
export function createPin({ name, lat, lng, source = 'MANUAL', sourceKind = null, sourceId = null }, pins = []) {
  return {
    id: newPinId(pins), name: String(name ?? '').trim(), lat: roundCoord(lat), lng: roundCoord(lng),
    source, sourceKind: sourceKind || null, sourceId: sourceKind && sourceId != null ? Number(sourceId) : null, saveToPlace: false,
  }
}
export function addPins(pins, newPins) {
  if (pins.length + newPins.length > DIARY_PIN_LIMITS.maxPins) return { ok: false, message: PIN_COPY.limit }
  return { ok: true, pins: [...pins, ...newPins] }
}
export function updatePin(pins, id, patch) {
  return pins.map(pin => {
    if (String(pin.id) !== String(id)) return pin
    const next = { ...pin }
    if (patch.name !== undefined) next.name = String(patch.name).trim()
    if (patch.lat !== undefined) next.lat = roundCoord(patch.lat)
    if (patch.lng !== undefined) next.lng = roundCoord(patch.lng)
    if (patch.saveToPlace !== undefined) next.saveToPlace = Boolean(patch.saveToPlace)
    return next
  })
}
// A pin and the links that point at it always leave together, or the server rejects the save.
export function removePin({ pins, links }, id) {
  return {
    pins: pins.filter(pin => String(pin.id) !== String(id)),
    links: links.filter(link => !(link.kind === 'DIARY_PIN' && String(link.id) === String(id))),
  }
}
export function linkPin({ text, links, range, pinId }) {
  const problem = validateDiaryLink(text, links, range, { kind: 'DIARY_PIN', id: pinId })
  if (problem) return { error: problem }
  return { links: [...links, { start: range.start, end: range.end, kind: 'DIARY_PIN', id: pinId }].sort((a, b) => a.start - b.start) }
}
export function unlinkPin(links, pinId) {
  return links.filter(link => !(link.kind === 'DIARY_PIN' && String(link.id) === String(pinId)))
}
export function pinLinkOptions(pins) {
  return pins.map((pin, index) => ({
    kind: 'DIARY_PIN', id: pin.id, key: `DIARY_PIN:${pin.id}`, kindLabel: PIN_COPY.pinKindLabel, icon: 'places',
    title: pin.name, meta: PIN_COPY.pinLinkMeta(index + 1), amountText: '',
  }))
}
const SERVER_FIELDS = ['placeId', 'placeVisitId', 'placeRecord']
export function pinsForSave(pins) {
  return pins.map(pin => {
    const copy = { ...pin }
    for (const field of SERVER_FIELDS) delete copy[field]
    copy.lat = roundCoord(copy.lat); copy.lng = roundCoord(copy.lng)
    return copy
  })
}
export function parsePins(raw) {
  if (!Array.isArray(raw)) return []
  const seen = new Set()
  return raw.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const id = Number(item.id), lat = Number(item.lat), lng = Number(item.lng)
    if (!Number.isSafeInteger(id) || id < 1 || typeof item.name !== 'string' || !item.name.trim()) return []
    if (item.lat == null || item.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return []
    if (seen.has(id)) return []
    seen.add(id)
    const pin = {
      id, name: item.name, lat, lng,
      source: PIN_SOURCES.includes(item.source) ? item.source : 'MANUAL',
      sourceKind: PIN_SOURCE_KINDS.includes(item.sourceKind) && Number(item.sourceId) > 0 ? item.sourceKind : null,
      sourceId: PIN_SOURCE_KINDS.includes(item.sourceKind) && Number(item.sourceId) > 0 ? Number(item.sourceId) : null,
      saveToPlace: item.saveToPlace === true,
    }
    if (item.placeId != null) pin.placeId = item.placeId
    if (item.placeVisitId != null) pin.placeVisitId = item.placeVisitId
    if (typeof item.placeRecord === 'string') pin.placeRecord = item.placeRecord
    return [pin]
  })
}
// Copies only what the server manages; the local name, position and checkbox stay as typed.
// Returns the same array when nothing changed so no extra render or save is triggered.
export function mergePinServerFields(local, serverPins) {
  if (!Array.isArray(serverPins) || !serverPins.length) return local
  const byId = new Map(serverPins.filter(pin => pin && pin.id != null).map(pin => [String(pin.id), pin]))
  let changed = false
  const next = local.map(pin => {
    const server = byId.get(String(pin.id))
    if (!server) return pin
    const patch = {}
    for (const field of SERVER_FIELDS) if (server[field] !== undefined && server[field] !== pin[field]) patch[field] = server[field]
    if (!Object.keys(patch).length) return pin
    changed = true
    return { ...pin, ...patch }
  })
  return changed ? next : local
}
export function linkedPinIds(pins) {
  return new Set(pins.filter(pin => pin.placeRecord === 'LINKED').map(pin => pin.id))
}
export function pinDisplayState(pin) {
  switch (pin?.placeRecord) {
    case 'LINKED': return 'linked'
    case 'MISSING': return 'missing'
    case 'IN_SOURCE': return 'inSource'
    default: return pin?.saveToPlace ? 'pending' : 'none'
  }
}
export function pinQuote(text, links, pinId) {
  const link = links.find(item => item.kind === 'DIARY_PIN' && String(item.id) === String(pinId))
  if (!link || link.end > text.length || link.start >= link.end) return ''
  const chars = codepoints(text.slice(link.start, link.end).replace(/\s+/g, ' ').trim())
  return chars.length > 12 ? `${chars.slice(0, 12).join('')}…` : chars.join('')
}
export function candidateAlreadyPinned(candidate, pins) {
  const point = { lat: Number(candidate.lat), lng: Number(candidate.lng) }
  return pins.some(pin => (pin.sourceKind && pin.sourceKind === candidate.kind && String(pin.sourceId) === String(candidate.id))
    || (sameName(pin.name, candidate.name) && distanceMeters({ lat: pin.lat, lng: pin.lng }, point) <= PLACE_REUSE_METERS))
}
export function mapInitialView(pins, candidates = []) {
  if (pins.length) return { bounds: pins.map(pin => [pin.lat, pin.lng]) }
  if (candidates.length) return { bounds: candidates.map(item => [item.lat, item.lng]) }
  return { center: [DEFAULT_MAP_VIEW.lat, DEFAULT_MAP_VIEW.lng], zoom: DEFAULT_MAP_VIEW.zoom }
}
export function mapIncludeLedgerKey(userId) { return `calen:diary-places:${encodeURIComponent(String(userId))}:include-ledger` }
export function mapOpenKey(userId) { return `calen:diary-map:${encodeURIComponent(String(userId))}:open` }
export function markerLetter(index) { return String.fromCharCode(65 + (((Number(index) || 0) % 15) + 15) % 15) }

// ---- linking by name, undo and draft names ------------------------------------------
// First verbatim occurrence of the pin name that does not touch an existing link.
export function nameLinkRange(text, links, name) {
  const needle = String(name ?? '').trim()
  const source = String(text ?? '')
  if (codepoints(needle).length < 2) return null
  let from = 0
  while (from <= source.length) {
    const start = source.indexOf(needle, from)
    if (start < 0) return null
    const end = start + needle.length
    if (!links.some(link => start < link.end && link.start < end)) return { start, end }
    from = start + 1
  }
  return null
}
// The trimmed one-line slice of a selection, or '' when it is multi-line or not 1-60 code points.
export function selectionLabel(text, range) {
  if (!range || !Number.isInteger(range.start) || !Number.isInteger(range.end) || range.end <= range.start || range.end > String(text ?? '').length) return ''
  const slice = String(text).slice(range.start, range.end).trim()
  if (!slice || /[\r\n]/.test(slice)) return ''
  const length = codepoints(slice).length
  return length >= 1 && length <= DIARY_PIN_LIMITS.nameMax ? slice : ''
}
export function pinPrefillName({ nearby = '', query = '', selectionText = '' } = {}) {
  const pick = [nearby, query, selectionText].map(value => String(value ?? '').trim()).find(Boolean) || ''
  return codepoints(pick).slice(0, DIARY_PIN_LIMITS.nameMax).join('')
}
// removed = { pin, index, link, quote }; link is the DIARY_PIN link the pin had (or null).
export function restorePin({ pins, links, text }, removed) {
  if (!removed?.pin) return { ok: false, message: PIN_COPY.refuseUnavailable }
  if (pins.length >= DIARY_PIN_LIMITS.maxPins) return { ok: false, message: PIN_COPY.limit }
  if (pins.some(pin => String(pin.id) === String(removed.pin.id))) return { ok: false, message: PIN_COPY.refuseUnavailable }
  const index = Math.min(Math.max(Number(removed.index) || 0, 0), pins.length)
  const nextPins = [...pins.slice(0, index), removed.pin, ...pins.slice(index)]
  let nextLinks = links, linkLost = false
  if (removed.link) {
    const range = { start: removed.link.start, end: removed.link.end }
    const intact = validateDiaryLink(text, links, range, { kind: 'DIARY_PIN', id: removed.pin.id }) === null && text.slice(range.start, range.end) === removed.quote
    if (intact) nextLinks = [...links, { ...range, kind: 'DIARY_PIN', id: removed.pin.id }].sort((a, b) => a.start - b.start)
    else linkLost = true
  }
  return { ok: true, pins: nextPins, links: nextLinks, linkLost }
}

// Valid candidates only: the server contract is an array of { kind, id, name, time, lat, lng }.
export function parseCandidates(raw) {
  if (!Array.isArray(raw)) return null
  return raw.flatMap(item => {
    const lat = Number(item?.lat), lng = Number(item?.lng)
    if (!item || !PIN_SOURCE_KINDS.includes(item.kind) || item.id == null || typeof item.name !== 'string' || !item.name.trim() || item.lat == null || item.lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return []
    return [{ key: item.key || `${item.kind}:${item.id}`, kind: item.kind, id: Number(item.id), name: item.name, time: typeof item.time === 'string' ? item.time.slice(0, 5) : '', lat, lng, inPlaceRecords: item.inPlaceRecords === true }]
  })
}
export function candidateLabel(candidate) {
  return [PIN_COPY.candidatePrefix[candidate.kind], candidate.time, candidate.name].filter(Boolean).join(' ')
}

// ---- workspace layout (spec 2.2 table) -------------------------------------------
export function diaryWorkspaceLayout({ compact = false, column = false, triple = false, mapOpen = false, assistOpen = false } = {}) {
  const exclusive = !triple
  const flags = (variant, layout, assistLayout, mapLayout) => ({
    variant, layout, showEditor: !['step-map', 'step-assist'].includes(layout),
    showMap: layout.includes('map'), showAssist: layout.includes('assist'), assistLayout, mapLayout, exclusive,
  })
  if (!column) {
    const variant = compact ? 'fullscreen' : 'wide'
    return flags(variant, mapOpen ? 'step-map' : assistOpen ? 'step-assist' : 'editor', 'step', 'step')
  }
  if (triple) {
    if (mapOpen && assistOpen) return flags('split-wide', 'map-editor-assist', 'split', 'column')
    if (mapOpen) return flags('split', 'map-editor', 'split', 'column')
    if (assistOpen) return flags('split', 'editor-assist', 'split', 'column')
    return flags('wide', 'editor', 'split', 'column')
  }
  if (assistOpen) return flags('split', 'editor-assist', 'split', 'column')
  if (mapOpen) return flags('split', 'map-editor', 'split', 'column')
  return flags('wide', 'editor', 'split', 'column')
}
