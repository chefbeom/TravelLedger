export function parsePhotoCoordinate(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

export function photoMapPoint(latitude, longitude) {
  const lat = parsePhotoCoordinate(latitude)
  const lng = parsePhotoCoordinate(longitude)
  if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  return [lat, lng]
}

export function photoMapLocationLabel(title) {
  const location = String(title || '').trim()
  return !location || ['-', '사진 위치', '위치 정보 없음', '정보 없음'].includes(location) ? '' : location
}

export function photoMapCoordinates(point) {
  return `위도 ${point[0].toFixed(5)} · 경도 ${point[1].toFixed(5)}`
}
