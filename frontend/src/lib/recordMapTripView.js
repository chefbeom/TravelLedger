// 여행 보기의 필터·요약·일자 계산. 옛 TravelMyMapWorkspace의 computed를 순수 함수로 옮긴 것이다.
// rows는 지도에 그리는 모양 { markers, photoPins, photoClusters, routes }이며 어느 함수도 바꾸지 않는다.
// 홈 지도의 rows를 그대로 넣어도 내 여행(myTrips)만 센다. 옛 화면에는 공유받은 여행과 내 장소가 없었다.
import { buildTravelJourneyDays, matchesTravelJourneyDay, sortTravelJourneyPhotos } from './travelJourney.js'
import { safeNumber } from './uiFormat.js'

export const TRIP_ROUTES = ['my-map', 'public-trips']

const ownRows = list => (Array.isArray(list) ? list : []).filter(row => row && (!row.sourceLayer || row.sourceLayer === 'myTrips'))
const ownMap = rows => ({
  markers: ownRows(rows?.markers),
  photoPins: ownRows(rows?.photoPins),
  photoClusters: ownRows(rows?.photoClusters),
  routes: ownRows(rows?.routes),
})

const text = value => String(value ?? '').trim()

function planKey(source) {
  const planId = source?.planId ?? source?.travelPlanId ?? source?.plan?.id
  if (planId !== undefined && planId !== null && String(planId).trim()) return `plan:${planId}`
  const planName = text(source?.planName || source?.plan?.name)
  return planName ? `name:${planName}` : 'name:unassigned'
}
const planLabel = source => text(source?.planName || source?.plan?.name) || '여행 미지정'
const countryKey = source => text(source?.country) || 'unknown-country'
const countryLabel = key => key === 'unknown-country' ? '국가 미입력' : key
const regionKey = source => `${countryKey(source)}::${text(source?.region) || '지역 미입력'}`
function regionLabel(key) {
  if (!key || key === 'unknown-country::지역 미입력') return '지역 미입력'
  const [country, region] = String(key).split('::')
  return `${countryLabel(country)} / ${region || '지역 미입력'}`
}

// 여행 id나 옛 필터 키(`plan:3`, `name:…`) 어느 쪽이든 키로 바꾼다.
const toPlanKey = value => /^(plan|name):/.test(String(value)) ? String(value) : `plan:${value}`

/**
 * planIds(여러 여행)가 있으면 planId보다 앞선다. country/region은 '' 또는 'all'이면 거르지 않는다.
 * day는 tripDays()가 준 key 또는 그 객체다. 없는 key는 무시한다(옛 화면도 선택을 풀었다).
 * 일자를 고르면 사진 묶음은 비고 사진 핀은 촬영 순서로 정렬된다.
 */
export function tripViewFilter(rows, { planId, planIds, country, region, day } = {}) {
  const source = ownMap(rows)
  const picked = Array.isArray(planIds) && planIds.length ? planIds : [planId]
  const planKeys = new Set(picked.filter(value => value != null && value !== '').map(toPlanKey))

  // 나라·지역은 그 곳에 기록이 하나라도 있는 여행 전체를 남긴다(옛 동작). 경로는 위치 색인에 넣지 않는다.
  const locations = new Map()
  for (const item of [...source.photoPins, ...source.markers, ...source.photoClusters]) {
    const key = planKey(item)
    if (!locations.has(key)) locations.set(key, { countries: new Set(), regions: new Set() })
    locations.get(key).countries.add(countryKey(item))
    locations.get(key).regions.add(regionKey(item))
  }
  const matches = item => {
    const key = planKey(item)
    if (planKeys.size && !planKeys.has(key)) return false
    if (country && country !== 'all' && countryKey(item) !== country && !locations.get(key)?.countries.has(country)) return false
    if (region && region !== 'all' && regionKey(item) !== region && !locations.get(key)?.regions.has(region)) return false
    return true
  }
  const result = {
    markers: source.markers.filter(matches),
    photoPins: source.photoPins.filter(matches),
    photoClusters: source.photoClusters.filter(matches),
    routes: source.routes.filter(matches),
  }

  if (!day) return result
  const selected = typeof day === 'object' ? day : tripDays(result).find(item => item.key === day)
  if (!selected) return result
  const onDay = item => matchesTravelJourneyDay(item, selected)
  return {
    markers: result.markers.filter(onDay),
    photoPins: sortTravelJourneyPhotos(result.photoPins.filter(onDay)),
    photoClusters: [],
    routes: result.routes.filter(onDay),
  }
}

// 옛 화면의 요약은 일자 선택을 반영하지 않는다. day 없이 거른 rows를 넣는다.
export function tripStats(rows) {
  const { markers, photoPins, photoClusters, routes } = ownMap(rows)
  const stats = {
    includedPlanCount: new Set([...photoPins, ...markers, ...routes, ...photoClusters].map(planKey)).size,
    markerCount: markers.length,
    photoMarkerCount: photoPins.length,
    photoClusterCount: photoClusters.length,
    routeCount: routes.length,
    totalDistanceKm: routes.reduce((total, route) => total + safeNumber(route?.distanceKm), 0),
  }
  stats.label = `여행 ${stats.includedPlanCount}개 · 사진 ${stats.photoMarkerCount}장 · 기록 ${stats.markerCount}개 · 경로 ${stats.routeCount}개`
  return stats
}

// plan(객체 또는 id)을 주면 그 여행의 일자만 남긴다. 기록이 없는 날은 만들지 않는다.
export function tripDays(rows, plan) {
  const { markers, photoPins, routes } = ownMap(rows)
  const days = buildTravelJourneyDays(photoPins, [...markers, ...routes])
  const planId = plan && typeof plan === 'object' ? plan.id : plan
  return planId == null || planId === '' ? days : days.filter(day => String(day.planId) === String(planId))
}

function addCount(map, key, label, amount = 1) {
  const current = map.get(key) ?? { key, label, count: 0 }
  current.count += Math.max(1, Number(amount) || 1)
  if (!current.label || current.label.includes('미지정') || current.label.includes('미입력')) current.label = label || current.label
  map.set(key, current)
}

// 거르기 전의 rows를 넣는다. 여행 선택지의 planId는 양의 숫자 id가 아니면 null이다.
export function tripFilterOptions(rows, plans = []) {
  const { markers, photoPins, photoClusters, routes } = ownMap(rows)

  const planOptions = new Map()
  for (const plan of plans || []) {
    if (plan?.id != null) planOptions.set(`plan:${plan.id}`, { key: `plan:${plan.id}`, label: plan.name || '여행', count: 0 })
  }
  for (const item of [...photoPins, ...markers, ...routes]) addCount(planOptions, planKey(item), planLabel(item))
  for (const cluster of photoClusters) addCount(planOptions, planKey(cluster), planLabel(cluster), cluster?.photoCount || 1)

  const countries = new Map()
  const regions = new Map()
  for (const item of [...photoPins, ...markers, ...photoClusters]) {
    addCount(countries, countryKey(item), countryLabel(countryKey(item)), item?.photoCount || 1)
    addCount(regions, regionKey(item), regionLabel(regionKey(item)), item?.photoCount || 1)
  }
  const unknownLast = isUnknown => (left, right) => {
    if (isUnknown(left.key)) return 1
    if (isUnknown(right.key)) return -1
    return left.label.localeCompare(right.label, 'ko')
  }

  return {
    plans: [...planOptions.values()]
      .sort((left, right) => left.label.localeCompare(right.label, 'ko') || left.key.localeCompare(right.key))
      .map(option => {
        const numeric = option.key.startsWith('plan:') ? Number(option.key.slice(5)) : NaN
        return { ...option, planId: Number.isFinite(numeric) && numeric > 0 ? numeric : null }
      }),
    countries: [...countries.values()].sort(unknownLast(key => key === 'unknown-country')),
    regions: [...regions.values()].sort(unknownLast(key => key.startsWith('unknown-country::'))),
  }
}
