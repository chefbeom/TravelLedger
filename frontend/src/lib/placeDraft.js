// 새 장소 초안(지도 탭·검색 결과·지도 가운데)과 저장 요청 변환. 순수 함수만 둔다.
import { buildLocationMarkers } from './recordMapView.js'
import { buildMemoryPayload, createPlaceDraft } from './travelImport.js'

export const DRAFT_MARKER_ID = 'location:draft'
export const PLACE_NAME_MAX = 160
const COUNTRY_MAX = 80
const REGION_MAX = 120
const SOURCES = ['tap', 'search', 'center']

function text(value, max) {
  return String(value ?? '').trim().slice(0, max).trim()
}

function coordinate(value, limit) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null
  const number = Number(value)
  if (!Number.isFinite(number) || Math.abs(number) > limit) return null
  return Number(number.toFixed(7))
}

function requireName(draft) {
  const name = text(draft?.name, PLACE_NAME_MAX)
  if (!name) throw new Error('이름을 입력해 주세요.')
  return name
}

// 좌표가 올바르지 않으면 null. 이름은 비어 있을 수 있다(저장할 때 확인한다).
export function createDraft({ latitude, longitude, name = '', country = '', region = '', address = '', source } = {}) {
  const lat = coordinate(latitude, 90)
  const lng = coordinate(longitude, 180)
  if (lat === null || lng === null) return null
  return {
    latitude: lat,
    longitude: lng,
    name: text(name, PLACE_NAME_MAX),
    country: text(country, COUNTRY_MAX),
    region: text(region, REGION_MAX),
    address: String(address ?? '').trim(),
    source: SOURCES.includes(source) ? source : 'tap',
  }
}

export function draftToPlacePayload(draft) {
  return {
    name: requireName(draft),
    memo: '',
    country: draft.country || '',
    region: draft.region || '',
    latitude: draft.latitude,
    longitude: draft.longitude,
    visited: false,
    collectionIds: [],
  }
}

export function draftToMemoryPayload(draft, date) {
  const name = requireName(draft)
  if (!date) throw new Error('날짜를 선택해 주세요.')
  const place = createPlaceDraft(
    { id: 'quick-place', latitude: draft.latitude, longitude: draft.longitude, name, country: draft.country, region: draft.region },
    { fallbackDate: date, source: draft.source === 'search' ? 'search' : 'map' },
  )
  return buildMemoryPayload(place)
}

// 여행 기간 안이면 오늘, 아니면 시작일. 기간이 없으면 오늘.
export function defaultTripDate(plan, today) {
  const start = plan?.startDate
  if (!start) return today
  const end = plan.endDate || start
  return today >= start && today <= end ? today : start
}

export function draftMarkers(draft) {
  if (!draft) return []
  const [marker] = buildLocationMarkers([{
    id: DRAFT_MARKER_ID,
    name: draft.name || '새 장소',
    address: draft.address,
    country: draft.country,
    region: draft.region,
    latitude: draft.latitude,
    longitude: draft.longitude,
  }])
  delete marker.searchResultNumber
  return [{ ...marker, category: '새', planName: '저장 전' }]
}
