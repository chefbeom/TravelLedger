// Photo groups and record markers can both describe the same travel record.
// Match by identity, not by coordinates: separate records may share a location.
function addRecord(index, recordId, planId) {
  if (recordId == null || recordId === '') return
  const key = String(recordId)
  const plans = index.get(key) || new Set()
  plans.add(planId == null || planId === '' ? '' : String(planId))
  index.set(key, plans)
}

export function filterRecordMarkersRepresentedByPhotos(markers = [], photoGroups = []) {
  const recordPlans = new Map()
  const places = new Set()
  for (const group of photoGroups) {
    if (!(Number(group?.photoCount) > 0) && !group?.photoMembers?.length) continue
    const representative = group?.representative
    for (const photo of [representative, ...(group?.photoMembers || [])]) {
      if (!photo) continue
      if (photo.recordMap && photo.recordMapPlaceId != null) {
        places.add(String(photo.recordMapPlaceId))
      } else if (!photo.recordMap) {
        addRecord(recordPlans, photo.recordId ?? photo.representativeRecordId, photo.planId)
      }
    }
  }
  return markers.filter(item => {
    const marker = item?.representative
    if (!marker || marker.recordMapLocation) return true
    if (marker.recordMap) return marker.recordMapPlaceId == null || !places.has(String(marker.recordMapPlaceId))
    const plans = recordPlans.get(String(marker.markerId))
    if (!plans) return true
    const plan = marker.planId == null || marker.planId === '' ? '' : String(marker.planId)
    return !(plans.has('') || !plan || plans.has(plan))
  })
}

export function photoGroupContainsRecord(group, markerId) {
  if (markerId == null) return false
  const id = String(markerId)
  return [group?.representative, ...(group?.photoMembers || [])].some(photo => {
    if (!photo) return false
    if (photo.recordMap) return photo.recordMapPlaceId != null && id === `place:${photo.recordMapPlaceId}`
    return [photo.recordId, photo.representativeRecordId].some(value => value != null && String(value) === id)
  })
}
