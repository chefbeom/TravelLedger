export function buildRecordMapData(overview = {}) {
  const places = overview.places || []
  const visits = overview.visits || []
  const visitsByPlace = new Map()
  const collectionsById = new Map((overview.collections || []).map((item, index) => [item.id, { item, index }]))
  for (const visit of visits) {
    if (!visitsByPlace.has(visit.placeId)) visitsByPlace.set(visit.placeId, [])
    visitsByPlace.get(visit.placeId).push(visit)
  }
  const photoPins = []
  const photoClusters = []
  const markers = []
  for (const place of places) {
    const rows = visitsByPlace.get(place.id) || []
    const firstCollection = (place.collectionIds || []).map(id => collectionsById.get(id)).filter(Boolean).reduce((first, match) => !first || match.index < first.index ? match : first, null)
    const color = firstCollection?.item.colorHex || (place.visited ? '#009E8C' : '#C88623')
    const common = { recordMap: true, recordMapPlaceId: place.id, planName: '내 장소', planColorHex: color,
      title: place.name, country: place.country, region: place.region, placeName: place.name,
      latitude: place.latitude, longitude: place.longitude }
    const firstPhotoIndex = photoPins.length
    for (const visit of rows) for (const photo of visit.photos || []) {
      photoPins.push({ ...common, mediaId: photo.id, clusterId: 'place:' + place.id, recordId: visit.id,
        memoryDate: visit.date, memoryTime: visit.time, title: visit.title, photoUrl: photo.photoUrl,
        planId: visit.travelPlanId, planName: visit.travelPlanName || '내 장소', originalFileName: photo.name })
    }
    const firstPhoto = photoPins[firstPhotoIndex]
    if (firstPhoto) {
      photoClusters.push({ ...common, id: 'place:' + place.id, photoCount: photoPins.length - firstPhotoIndex, memoryCount: rows.length,
        representativeMediaId: firstPhoto.mediaId, representativePhotoUrl: firstPhoto.photoUrl,
        memoryDate: firstPhoto.memoryDate, memoryTime: firstPhoto.memoryTime })
    } else {
      markers.push({ ...common, id: 'place:' + place.id, memoryDate: rows[0]?.date, memoryTime: rows[0]?.time,
        memoryCount: rows.length, title: place.name + (place.visited ? ' · 방문한 곳' : ' · 가고 싶은 곳') })
    }
  }
  return { markers, photoPins, photoClusters }
}

export function buildRecordMapJourney(overview = {}, day = '') {
  const byPlace = new Map((overview.places || []).map(p => [p.id, p]))
  return (overview.visits || []).filter(v => v.date && (!day || v.date === day) && byPlace.has(v.placeId))
    .flatMap(v => {
      const place = byPlace.get(v.placeId)
      const pictures = v.photos?.length ? v.photos : [null]
      return pictures.map(photo => ({ visitId: v.id, placeId: place.id, date: v.date, time: v.time || '',
        latitude: place.latitude, longitude: place.longitude, mediaId: photo?.id || null,
        photoUrl: photo?.photoUrl || '', title: v.title, markerId: 'place:' + place.id }))
    })
    .sort((a, b) => (a.date + ' ' + a.time).localeCompare(b.date + ' ' + b.time)
      || String(a.visitId).localeCompare(String(b.visitId), undefined, { numeric: true })
      || String(a.mediaId).localeCompare(String(b.mediaId), undefined, { numeric: true }))
}
