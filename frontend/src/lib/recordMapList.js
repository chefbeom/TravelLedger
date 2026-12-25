// 지도 옆 `목록`의 행을 만드는 순수 함수. 입력을 바꾸지 않는다.
import { travelMapRouteSummary } from './travelMapDetails.js'

export const LIST_TABS = Object.freeze(['places', 'trips', 'routes'])

const list = value => Array.isArray(value) ? value : []
const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ')
const fold = value => clean(value).toLocaleLowerCase()
const matcher = query => {
  const needle = fold(query)
  return row => !needle || fold(row.title).includes(needle)
}

export function rowKey(row) {
  return row ? `${row.kind}:${row.id}` : ''
}

// 지도에서 고른 것(`{ kind, item }`)에 해당하는 목록 행의 키. 해당 행이 없으면 ''.
export function selectionKey(selection) {
  const item = selection?.item
  if (!item) return ''
  if (selection.kind === 'route') return `route:${item.id}`
  if (item.sourceLayer === 'myPlaces' && item.recordMapPlaceId != null) return `place:${item.recordMapPlaceId}`
  if (item.sourceLayer === 'myTrips' && item.planId != null) return `trip:${item.planId}`
  return ''
}

// `10.03`, `10.03–10.05`. 해가 다르면 연도까지 적는다.
function dayRange(start, end) {
  const parts = value => /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''))
  const from = parts(start) || parts(end), to = parts(end) || from
  if (!from) return ''
  const short = date => `${date[2]}.${date[3]}`
  if (from[0] === to[0]) return short(from)
  if (from[1] === to[1]) return `${short(from)}–${short(to)}`
  return `${from[1]}.${short(from)}–${to[1]}.${short(to)}`
}

function coordinate(value) {
  if (value?.latitude == null || value.longitude == null || value.latitude === '' || value.longitude === '') return null
  const latitude = Number(value.latitude), longitude = Number(value.longitude)
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? [latitude, longitude] : null
}

// overview: `recordMapApi.overview()`/`map()` 응답 `{ places, visits }`.
export function placeRows(overview, { query = '' } = {}) {
  const thumbnails = new Map()
  for (const visit of list(overview?.visits)) {
    const key = String(visit?.placeId)
    const url = list(visit?.photos).find(photo => photo?.photoUrl)?.photoUrl
    if (url && !thumbnails.has(key)) thumbnails.set(key, url)
  }
  return list(overview?.places).map(place => {
    const visits = Number(place.visitCount) || 0
    return {
      kind: 'place', id: place.id, title: clean(place.name) || '이름 없는 장소',
      secondary: [clean(place.region) || clean(place.country), !place.visited ? '가고 싶은 곳' : visits ? `방문 ${visits}회` : '방문한 곳'].filter(Boolean).join(' · '),
      thumbnail: thumbnails.get(String(place.id)) || '',
      latitude: coordinate(place)?.[0] ?? null, longitude: coordinate(place)?.[1] ?? null,
      raw: place,
    }
  }).filter(matcher(query))
}

// Leaflet `fitBounds`에 그대로 넘기는 `[[위도, 경도], …]`. 좌표가 없으면 빈 배열.
export function tripBounds(trips, planId) {
  if (planId == null || planId === '') return []
  const own = row => String(row?.planId) === String(planId)
  return [
    ...['markers', 'photoPins', 'photoClusters'].flatMap(key => list(trips?.[key]).filter(own)),
    ...list(trips?.routes).filter(own).flatMap(route => list(route.points)),
  ].map(coordinate).filter(Boolean)
}

// plans: `/api/travel/portfolio`의 plans, trips: `/api/travel/my-map` 응답.
// 지도에만 있는 여행(목록이 늦게 온 경우)도 빠뜨리지 않는다.
export function tripRows(plans, trips, { query = '' } = {}) {
  const found = new Map()
  for (const plan of list(plans)) if (plan?.id != null) found.set(String(plan.id), plan)
  for (const key of ['markers', 'photoPins', 'photoClusters', 'routes']) {
    for (const row of list(trips?.[key])) {
      if (row?.planId != null && !found.has(String(row.planId))) found.set(String(row.planId), { id: row.planId, name: row.planName, colorHex: row.planColorHex })
    }
  }
  return [...found].map(([id, plan]) => {
    const own = key => list(trips?.[key]).filter(row => String(row?.planId) === id)
    const records = plan.memoryRecordCount ?? new Set([...own('markers').map(row => row.id), ...own('photoPins').map(row => row.recordId)].filter(value => value != null).map(String)).size
    const routes = plan.routeSegmentCount ?? own('routes').length
    return {
      kind: 'trip', id, title: clean(plan.name) || `여행 ${id}`,
      secondary: [dayRange(plan.startDate, plan.endDate), `기록 ${records}`, `경로 ${routes}`].filter(Boolean).join(' · '),
      bounds: tripBounds(trips, id),
      raw: plan,
    }
  }).filter(matcher(query))
}

// 지도에 넘기는 경로(`sourceLayer`, `id`가 붙은 것)를 그대로 받는다.
// 순서: 내 경로, 내 여행별 묶음, 공유받은 여행별 묶음. 묶음 안은 날짜순.
export function routeRows(routes, { query = '' } = {}) {
  const groups = new Map()
  for (const route of list(routes)) {
    if (!route || route.id == null) continue
    const shared = route.sourceLayer === 'sharedTrips'
    const own = route.sourceLayer === 'independent' || (!route.sourceLayer && route.planId == null)
    const group = own ? 'own' : `${shared ? `shared:${route.shareId}` : 'trip'}:${route.planId}`
    if (!groups.has(group)) groups.set(group, { rank: own ? 0 : shared ? 2 : 1, rows: [] })
    const date = route.routeDate || route.recordDate || ''
    const planName = clean(route.planName)
    groups.get(group).rows.push({
      date, row: {
        kind: 'route', id: route.id, title: clean(route.title) || '이름 없는 경로',
        secondary: [own ? '내 경로' : shared ? `공유 · ${planName || '여행'}` : planName || `여행 ${route.planId}`, dayRange(date), travelMapRouteSummary(route)].filter(Boolean).join(' · '),
        raw: route,
      },
    })
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank)
    // 내 경로는 서버가 준 순서(최근 것부터)를 지킨다.
    .flatMap(group => (group.rank ? [...group.rows].sort((a, b) => String(a.date).localeCompare(String(b.date))) : group.rows).map(entry => entry.row))
    .filter(matcher(query))
}
