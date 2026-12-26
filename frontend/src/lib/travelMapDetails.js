import { safeNumber } from './uiFormat.js'

export function normalizeTravelMapPhoto(pin) {
  if (!pin) return null
  const id = pin.mediaId ?? pin.representativeMediaId ?? pin.id
  const contentUrl = pin.photoUrl || pin.representativePhotoUrl || pin.contentUrl
  if (id == null || !contentUrl) return null
  return {
    ...pin, id, contentUrl,
    recordType: pin.recordType || 'MEMORY',
    originalFileName: pin.originalFileName || pin.title || null,
    caption: pin.caption || pin.title || null,
    expenseDate: pin.expenseDate || pin.memoryDate,
    expenseTime: pin.expenseTime || pin.memoryTime,
    gpsLatitude: pin.gpsLatitude ?? pin.latitude,
    gpsLongitude: pin.gpsLongitude ?? pin.longitude,
  }
}

export const TRANSPORT_OPTIONS = [
  { value: 'WALK', label: '도보' },
  { value: 'BUS', label: '버스' },
  { value: 'TAXI', label: '택시' },
  { value: 'TRAIN', label: '기차' },
  { value: 'SUBWAY', label: '지하철' },
  { value: 'CAR', label: '자동차' },
  { value: 'FLIGHT', label: '항공' },
  { value: 'ETC', label: '기타' },
]

export function transportLabel(mode) {
  return TRANSPORT_OPTIONS.find(option => option.value === mode)?.label || mode || '기타'
}

export function travelMapRouteSummary(route) {
  const distanceKm = safeNumber(route?.distanceKm)
  const durationMinutes = safeNumber(route?.durationMinutes)
  const stepCount = safeNumber(route?.stepCount)
  return [
    route?.transportMode ? transportLabel(route.transportMode) : '',
    distanceKm ? `${distanceKm.toFixed(2)}km` : '',
    durationMinutes ? `${durationMinutes}분` : '',
    stepCount ? `${stepCount.toLocaleString('ko-KR')}걸음` : '',
  ].filter(Boolean).join(' / ')
}
