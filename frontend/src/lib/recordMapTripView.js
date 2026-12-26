// 여행 보기의 필터·요약·일자 계산. 옛 TravelMyMapWorkspace의 computed를 순수 함수로 옮긴 것이다.
// rows는 지도에 그리는 모양 { markers, photoPins, photoClusters, routes }이며 어느 함수도 바꾸지 않는다.
// 홈 지도의 rows를 그대로 넣어도 내 여행(myTrips)만 센다. 옛 화면에는 공유받은 여행과 내 장소가 없었다.
import { buildTravelJourneyDays, matchesTravelJourneyDay, sortTravelJourneyPhotos } from './travelJourney.js'
import { safeNumber } from './uiFormat.js'

export const TRIP_ROUTES = ['my-map', 'public-trips']
export const isTripRoute = route => TRIP_ROUTES.includes(route)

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

// 여행 하나만 골랐고 번호가 있는 여행이면 그 id, 아니면 ''. 여행 화면에 알려 주는 값이다.
export const onlyPlanId = planIds => planIds?.length === 1 && /^\d+$/.test(String(planIds[0])) ? String(planIds[0]) : ''

// 보기 메뉴의 선택지. 거르기 전의 rows를 넣는다. 여행의 value는 planIds에 넣는 값(id 또는 `name:…`)이고,
// 나라를 골랐으면 지역은 그 나라의 것만 남는다.
export function tripFilterChoices(rows, plans = [], { country = '' } = {}) {
  const options = tripFilterOptions(rows, plans)
  return {
    plans: options.plans.map(({ key, label, count, planId }) => ({ value: planId == null ? key : String(planId), label, count })),
    countries: options.countries,
    regions: country ? options.regions.filter(option => option.key.startsWith(`${country}::`)) : options.regions,
  }
}

// 자료가 바뀌어 없어진 선택을 뺀다. 번호가 있는 여행은 knownPlanIds(목록과 지도 어느 쪽에든 있는 id)로 본다.
export function pruneTripFilter(filter, rows, knownPlanIds) {
  const source = ownMap(rows)
  const planKeys = new Set([...source.markers, ...source.photoPins, ...source.photoClusters, ...source.routes].map(planKey))
  const options = tripFilterOptions(rows)
  const planIds = filter.planIds.filter(id => /^\d+$/.test(id) ? knownPlanIds.has(id) : planKeys.has(toPlanKey(id)))
  const country = options.countries.some(option => option.key === filter.country) ? filter.country : ''
  const region = options.regions.some(option => option.key === filter.region) && (!country || filter.region.startsWith(`${country}::`))
    ? filter.region : ''
  return { planIds, country, region }
}

// 상태 줄의 문장. 번호가 있는 여행 하나만 고른 것은 도구 줄에 보이므로 적지 않는다. 거른 것이 없으면 ''.
export function tripFilterSummary({ planIds = [], country = '', region = '' } = {}, choices) {
  const parts = []
  if (planIds.length > 1) parts.push(`여행 ${planIds.length}개`)
  else if (planIds.length && !onlyPlanId(planIds)) parts.push(choices?.plans.find(option => option.value === planIds[0])?.label || '여행 미지정')
  if (country) parts.push(countryLabel(country))
  if (region) parts.push(country ? region.split('::')[1] : regionLabel(region))
  return parts.length ? `${parts.join(' · ')}만 표시 중` : ''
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

// ---- 사진: 묶음 시트와 큰 사진 ----
// 묶음 상세 응답의 사진(번호 id)을 지도와 같은 모양으로 바꾼다. 사진에 `myTrips:`를 붙이는 곳은 여기뿐이다.
export function tagClusterPhoto(photo, cluster) {
  return {
    ...photo, sourceLayer: 'myTrips', mediaId: `myTrips:${photo.id}`, sourceMediaId: photo.id,
    clusterId: cluster.id, sourceClusterId: cluster.sourceId,
    recordId: photo.recordId == null ? null : `myTrips:${photo.recordId}`, sourceRecordId: photo.recordId ?? null,
    planId: photo.planId ?? cluster.planId,
    // The group's answer names no trip; the viewer shows the one of the group.
    planName: photo.planName || cluster.planName, photoUrl: photo.contentUrl,
  }
}

// 지도 사진의 기록 종류. 서버의 사진 핀에는 recordType이 없지만, 서버는 여행 기록의 사진만 핀과 묶음에 넣는다.
// 좌표가 없는 기록의 사진도 사진의 GPS로 지도에 나오므로 마커가 있는지로 판단하지 않는다.
export function tripRecordType(row) {
  const recordId = row?.sourceRecordId ?? row?.sourceRepresentativeRecordId
  return String(row?.recordType || '').toUpperCase() || (recordId != null ? 'MEMORY' : '')
}

// 저장이나 새로고침 뒤 보던 묶음: 그 사진이 대표인 묶음, 그 사진이 든 묶음, 같은 id의 묶음 순서로 찾는다.
export function findPhotoGroup(clusters, pins, { id, mediaId }) {
  const media = String(mediaId ?? '')
  const holder = pins.find(pin => String(pin.sourceMediaId) === media)?.clusterId
  return clusters.find(row => String(row.sourceRepresentativeMediaId) === media)
    ?? clusters.find(row => holder != null && row.id === holder)
    ?? clusters.find(row => row.id === id) ?? null
}

// 큰 사진은 촬영 시각으로 다시 정렬하는데 같은 시각끼리는 순서가 뒤집힌다. 이미 정렬한 목록의 순서를
// 지키도록 같은 시각의 사진에 화면에는 보이지 않는 1/1000초를 차례로 더한다.
export function keepPhotoOrder(photos) {
  const stamp = photo => photo.expenseDate && photo.expenseTime ? `${photo.expenseDate} ${photo.expenseTime}` : ''
  const counts = new Map()
  for (const photo of photos) if (stamp(photo)) counts.set(stamp(photo), (counts.get(stamp(photo)) || 0) + 1)
  const seen = new Map()
  return photos.map(photo => {
    const key = stamp(photo)
    if (!(counts.get(key) > 1)) return photo
    const index = seen.get(key) || 0
    seen.set(key, index + 1)
    const time = `${String(photo.expenseTime).slice(0, 8)}${String(photo.expenseTime).length === 5 ? ':00' : ''}`
    return { ...photo, expenseTime: `${time}.${String(Math.min(index, 999)).padStart(3, '0')}` }
  })
}
