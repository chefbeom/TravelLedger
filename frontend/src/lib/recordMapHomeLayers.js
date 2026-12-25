import { buildRecordMapData } from './recordMap.js'

export const HOME_DEFAULTS = Object.freeze({ myPlaces: true, myTrips: true, sharedTrips: false })
export const HOME_SCOPE = 'record-map-display'

export function normalizeHomePreferences(value) {
  return Object.fromEntries(Object.keys(HOME_DEFAULTS).map(key => [key,
    typeof value?.[key] === 'boolean' ? value[key] : HOME_DEFAULTS[key]]))
}

export const HOME_VIEW_PRESETS = Object.freeze(['all', 'routes', 'cluster', 'pin', 'places'])

// Saved payloads may predate a field or point at a deleted collection or trip.
export function resolveSavedView(view, { collectionIds = [], tripIds = [] } = {}) {
  const known = (value, ids) => ids.includes(value) ? value : ''
  return {
    preferences: normalizeHomePreferences(view),
    selectedCollection: known(view?.selectedCollection, collectionIds),
    selectedTrip: known(view?.selectedTrip, tripIds),
    selectedSharedTrip: typeof view?.selectedSharedTrip === 'string' ? view.selectedSharedTrip : '',
    displayMode: ['cluster', 'pin'].includes(view?.displayMode) ? view.displayMode : null,
    viewPreset: HOME_VIEW_PRESETS.includes(view?.viewPreset) ? view.viewPreset : 'all',
  }
}

export function toCanvasLayers(value) {
  const p = normalizeHomePreferences(value)
  return { myPlaces: p.myPlaces, myTravels: p.myTrips, sharedTravels: p.sharedTrips }
}

export function fromCanvasLayers(value) {
  return normalizeHomePreferences({ myPlaces: value?.myPlaces, myTrips: value?.myTravels, sharedTrips: value?.sharedTravels })
}

// Only validate/store viewport here. The future authenticated bbox API owns querying.
export function normalizeHomeViewport(value) {
  const keys = ['south', 'west', 'north', 'east', 'zoom']
  if (!value || keys.some(key => typeof value[key] !== 'number' || !Number.isFinite(value[key]))) return null
  let { south, west, north, east, zoom } = value
  if (south > north || south > 90 || north < -90 || zoom < 0) return null
  south = Math.max(-90, south); north = Math.min(90, north)
  if (east - west >= 360) { west = -180; east = 180 }
  else {
    const wrap = n => ((n + 180) % 360 + 360) % 360 - 180
    west = wrap(west); east = wrap(east)
  }
  return { south, west, north, east, zoom }
}

// Check before starting as well as after settling, so a queued request cannot
// start under a newly authenticated user's credentials after a session switch.
export async function runHomeRequest(request, isCurrent, onSuccess, onFailure) {
  if (!isCurrent()) return
  try {
    const result = await request()
    if (isCurrent()) onSuccess(result)
  } catch (error) {
    if (isCurrent()) onFailure(error)
  }
}

// Prefix all map-facing IDs and references; retain originals for future detail navigation.
function tag(row, layer, fields) {
  const result = { ...row, sourceLayer: layer }
  for (const field of fields) {
    if (row[field] != null && row[field] !== '') {
      result[`source${field[0].toUpperCase()}${field.slice(1)}`] = row[field]
      result[field] = `${layer}:${String(row[field])}`
    }
  }
  return result
}

function validId(id) {
  return (typeof id === 'string' && id.trim() !== '') || (typeof id === 'number' && Number.isSafeInteger(id))
}

function point(value) {
  const lat = value?.latitude, lng = value?.longitude
  if (lat == null || lng == null || (typeof lat === 'string' && !lat.trim()) || (typeof lng === 'string' && !lng.trim()) || (typeof lat !== 'string' && typeof lat !== 'number') || (typeof lng !== 'string' && typeof lng !== 'number')) return null
  const latitude = Number(lat), longitude = Number(lng)
  return Number.isFinite(latitude) && Number.isFinite(longitude) && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude } : null
}

// A tuple encoding avoids delimiter collisions even when IDs are strings.
function sharedId(shareId, kind, id) {
  return `sharedTrips:${JSON.stringify([String(shareId), kind, String(id)])}`
}

// Convert only the supplied authenticated projection; no lookup, cache, or fallback
// to another source. The caller owns pagination, revocation and session lifetime.
export function buildSharedTripMapLayers(response) {
  const map = { markers: [], photoPins: [], photoClusters: [], routes: [] }
  const seen = new Set()
  const items = Array.isArray(response?.items) ? response.items : []
  for (const trip of items) {
    if (!trip || !validId(trip.shareId)) continue
    const { shareId, planId } = trip
    const common = { sourceLayer: 'sharedTrips', shareId, planId, planName: trip.name || '', planColorHex: trip.colorHex || '' }
    const records = Array.isArray(trip.records) ? trip.records : []
    const recordById = new Map(records.filter(record => validId(record?.id)).map(record => [String(record.id), record]))
    const unique = (kind, id) => {
      if (!validId(id)) return null
      const key = sharedId(shareId, kind, id)
      if (seen.has(key)) return null
      seen.add(key)
      return key
    }
    for (const record of records) {
      const coordinates = point(record)
      if (!coordinates) continue
      const id = unique('record', record.id)
      if (!id) continue
      map.markers.push({ ...common, ...coordinates, id, sourceId: record.id, sourceRecordId: record.id, recordId: id,
        title: record.title || record.placeName || '', placeName: record.placeName || '', memoryDate: record.date || '' })
    }
    for (const photo of Array.isArray(trip.photos) ? trip.photos : []) {
      const coordinates = point(photo)
      if (!coordinates || typeof photo.contentUrl !== 'string' || !photo.contentUrl.trim()) continue
      const mediaId = unique('photo', photo.id)
      if (!mediaId) continue
      const clusterId = sharedId(shareId, 'photo-cluster', photo.id)
      const sourceRecordId = validId(photo.recordId) ? photo.recordId : null
      const recordId = sourceRecordId == null ? null : sharedId(shareId, 'record', sourceRecordId)
      const record = recordById.get(String(sourceRecordId))
      const details = { ...common, ...coordinates, recordId, sourceRecordId, sourceMediaId: photo.id,
        title: record?.title || record?.placeName || '', placeName: record?.placeName || '', memoryDate: record?.date || '' }
      map.photoPins.push({ ...details, mediaId, clusterId, photoUrl: photo.contentUrl })
      map.photoClusters.push({ ...details, id: clusterId, sourceId: photo.id, representativeRecordId: recordId,
        sourceRepresentativeRecordId: sourceRecordId, representativeMediaId: mediaId,
        representativePhotoUrl: photo.contentUrl, photoCount: 1, memoryCount: 1 })
    }
    for (const route of Array.isArray(trip.routes) ? trip.routes : []) {
      if (!route) continue
      const points = (Array.isArray(route.points) ? route.points : []).map(point).filter(Boolean)
      if (points.length < 2) continue
      const id = unique('route', route.id)
      if (!id) continue
      map.routes.push({ ...common, id, sourceId: route.id, title: route.title || '', routeDate: route.date || '',
        lineColorHex: route.colorHex || trip.colorHex || '', lineStyle: route.lineStyle || 'SOLID', points })
    }
  }
  return map
}

export function buildHomeMapLayers(places, trips, visible, sharedResponse = null) {
  const map = { markers: [], photoPins: [], photoClusters: [], routes: [] }
  function append(data, layer) {
    for (const type of Object.keys(map)) {
      const rows = Array.isArray(data?.[type]) ? data[type] : []
      const fields = type === 'photoPins' ? ['mediaId', 'clusterId'] : type === 'photoClusters' ? ['id', 'representativeMediaId'] : ['id']
      if (layer === 'myTrips') fields.push('recordId', 'representativeRecordId')
      map[type].push(...rows.filter(row => row && typeof row === 'object').map(row => {
        const tagged = tag(row, layer, fields)
        if (layer === 'myTrips' && type === 'markers' && tagged.sourceRecordId == null) tagged.sourceRecordId = row.id
        return tagged
      }))
    }
  }
  if (visible.myPlaces) append(buildRecordMapData(places || {}), 'myPlaces')
  if (visible.myTrips) append(trips, 'myTrips')
  if (visible.sharedTrips === true && sharedResponse) {
    const shared = buildSharedTripMapLayers(sharedResponse)
    for (const type of Object.keys(map)) map[type].push(...shared[type])
  }
  return map
}
