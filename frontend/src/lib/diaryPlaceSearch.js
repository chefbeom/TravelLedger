// Pure helpers and Korean copy for the diary map place search. No DOM access.
// Only the typed query and a coarse (0.01 degree) map center ever leave the browser.
import { PIN_COPY, distanceMeters, sameName, similarName } from './diaryPins.js'

export const SEARCH_COPY = Object.freeze({
  label: '장소 검색',
  placeholder: '가게·장소 이름 (예: 메가박스 홍대점)',
  listLabel: '장소 검색 결과',
  short: '두 글자 이상 입력해 주세요.',
  loading: '찾는 중…',
  empty: q => `‘${q}’와 맞는 장소가 없습니다. 지도를 눌러 직접 놓을 수도 있습니다.`,
  error: '장소를 검색하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  mineError: '내 장소를 찾지 못했습니다.',
  rateLimited: s => `검색이 너무 잦습니다. ${s}초 뒤에 다시 시도해 주세요.`,
  submitHint: 'Enter를 누르면 지도에서 찾습니다.',
  submitButton: '지도에서 찾기',
  groups: Object.freeze({ day: '이날 기록', mine: '내 장소', search: '지도 검색' }),
  credit: Object.freeze({ KAKAO: '검색: 카카오', NOMINATIM: '검색: OpenStreetMap' }),
  privacy: '검색어와 대략적인 지도 위치만 장소 검색 서비스로 보냅니다. 일기 내용은 보내지 않습니다.',
  resultsLive: n => `검색 결과 ${n}곳`,
  markerLabel: (letter, name) => `검색 결과 ${letter}: ${name}`,
  clear: '검색어 지우기',
})

export const SEARCH_LIMITS = Object.freeze({ day: 5, mine: 5, search: 10, flat: 15, response: 15, minChars: 2 })
export const SEARCH_MIN_ZOOM = 10
export const DEDUPE_METERS = 150

const codepoints = value => Array.from(String(value ?? ''))
const finite = value => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null

export function normalizeQuery(raw) { return String(raw ?? '').replace(/\s+/g, ' ').trim() }
export function queryTooShort(q) { return codepoints(q).length < SEARCH_LIMITS.minChars }

// 'lat,lng' rounded to 0.01 degree, or null when the map is not ready or zoomed out too far.
export function searchNear(center, zoom) {
  if (!center || !Number.isFinite(Number(zoom)) || Number(zoom) < SEARCH_MIN_ZOOM) return null
  const lat = Number(center.lat), lng = Number(center.lng)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  return `${lat.toFixed(2)},${lng.toFixed(2)}`
}

export function parseSearchResponse(raw) {
  if (!raw || typeof raw !== 'object' || !['KAKAO', 'NOMINATIM'].includes(raw.provider) || !Array.isArray(raw.results)) return null
  const results = raw.results.flatMap(item => {
    const lat = finite(item?.lat), lng = finite(item?.lng)
    if (!item || typeof item.key !== 'string' || !item.key || typeof item.name !== 'string' || !item.name.trim()) return []
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return []
    return [{
      key: item.key, name: item.name.trim(), address: typeof item.address === 'string' ? item.address : '',
      category: typeof item.category === 'string' ? item.category : '', lat, lng,
    }]
  }).slice(0, SEARCH_LIMITS.response)
  return { provider: raw.provider, results, submitRequired: raw.submitRequired === true }
}

// -> [{ key, group: 'mine', id, name, secondary, lat, lng }] from the record map overview response.
export function mineResults(response) {
  const places = Array.isArray(response?.places) ? response.places : []
  return places.flatMap(place => {
    const lat = Number(place?.latitude), lng = Number(place?.longitude)
    if (place?.id == null || typeof place.name !== 'string' || !place.name.trim() || place.latitude == null || place.longitude == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return []
    return [{
      key: `mine:${place.id}`, group: 'mine', id: Number(place.id), name: place.name, secondary: typeof place.region === 'string' ? place.region : '', lat, lng,
    }]
  }).slice(0, SEARCH_LIMITS.mine)
}

export function dayResults(candidates, q) {
  const query = normalizeQuery(q)
  if (!query || !Array.isArray(candidates)) return []
  return candidates.filter(item => item.name.includes(query) || similarName(query, item.name)).slice(0, SEARCH_LIMITS.day).map(item => ({
    key: `day:${item.key}`, group: 'day', candidateKey: item.key, kind: item.kind, id: item.id, name: item.name,
    secondary: [PIN_COPY.candidatePrefix[item.kind], item.time].filter(Boolean).join(' '), lat: item.lat, lng: item.lng,
  }))
}
export function searchHitOptions(response) {
  return (response?.results || []).map(hit => ({
    key: `search:${hit.key}`, group: 'search', name: hit.name,
    secondary: [hit.category, hit.address].filter(Boolean).join(' · '), lat: hit.lat, lng: hit.lng,
  }))
}

// Drops a 지도 검색 hit that duplicates a shown 이날 기록 / 내 장소 result, then assigns marker letters in flat order.
export function mergeSearchGroups({ day = [], mine = [], search = [] } = {}) {
  const own = [...day, ...mine]
  const room = Math.max(0, SEARCH_LIMITS.flat - own.length)
  const hits = search
    .filter(hit => !own.some(item => sameName(item.name, hit.name) && distanceMeters(item, hit) <= DEDUPE_METERS))
    .slice(0, Math.min(SEARCH_LIMITS.search, room))
  const sets = { day, mine, search: hits }
  let index = 0
  const groups = ['day', 'mine', 'search'].map(id => ({
    id, label: SEARCH_COPY.groups[id],
    options: sets[id].map(option => ({ ...option, letter: String.fromCharCode(65 + index++ % 15) })),
  }))
  return { groups, flat: groups.flatMap(group => group.options) }
}

// -> input for createPin
export function resultToPinInput(option) {
  const base = { name: option.name, lat: option.lat, lng: option.lng }
  if (option.group === 'mine') return { ...base, source: 'MY_PLACE', sourceKind: 'RECORD_PLACE', sourceId: option.id }
  if (option.group === 'day') return { ...base, source: 'DAY_RECORD', sourceKind: option.kind, sourceId: option.id }
  return { ...base, source: 'SEARCH', sourceKind: null, sourceId: null }
}

export function searchErrorMessage(error) {
  const details = error?.details
  if (error?.status === 429 || details?.code === 'PLACE_SEARCH_RATE_LIMITED') {
    const seconds = Number(details?.retryAfterSeconds)
    return Number.isFinite(seconds) && seconds > 0 ? SEARCH_COPY.rateLimited(Math.ceil(seconds)) : SEARCH_COPY.error
  }
  if (typeof details?.code === 'string' && details.code.startsWith('PLACE_SEARCH_') && typeof details.message === 'string' && details.message) return details.message
  return SEARCH_COPY.error
}
