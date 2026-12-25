import { searchDiaryPlaces } from './api.js'
import { parseSearchResponse } from './diaryPlaceSearch.js'
import { recordMapApi } from './recordMapApi.js'
import { normalizeLocationResults } from './recordMapLocationSearch.js'

// Every search goes through our own server, never straight to a third party.
// Order: the diary place search (Kakao when configured), then the server's Nominatim search,
// the latter only on an explicit action (submit).

export function regionFromAddress(address) {
  const [first = '', second = ''] = String(address ?? '').trim().split(/\s+/)
  return (/[시군구]$/.test(second) ? `${first} ${second}` : first).slice(0, 120)
}

// A diary search hit (key, lat, lng) or a normalized server location (id, latitude, longitude) -> one row shape.
export function hitToRow(hit, provider) {
  const kakao = provider === 'KAKAO'
  const address = String(hit.address || hit.displayName || '')
  return {
    id: hit.key ?? hit.id,
    name: hit.name,
    address,
    category: hit.category || '',
    country: hit.country || (kakao ? '대한민국' : ''),
    region: hit.region || (kakao ? regionFromAddress(address) : ''),
    latitude: Number(hit.latitude ?? hit.lat),
    longitude: Number(hit.longitude ?? hit.lng),
    provider,
  }
}

// -> { provider: 'KAKAO' | 'NOMINATIM' | '', rows, submitRequired }
// near: a searchNear() string. wide (with submit): skip Kakao and ask the server's Nominatim search directly.
export async function searchPlaces(q, { near = null, submit = false, wide = false, signal } = {}) {
  const options = signal ? { signal } : {}
  if (!(submit && wide)) {
    let parsed = null
    try {
      parsed = parseSearchResponse(await searchDiaryPlaces(q, { near, submit: false }, options))
      if (!parsed) throw new Error('Invalid search response')
    } catch (error) {
      // A rate limit is never worked around, and an aborted search never starts a second request.
      const limited = error?.status === 429 || error?.details?.code === 'PLACE_SEARCH_RATE_LIMITED'
      if (!submit || limited || signal?.aborted || error?.name === 'AbortError') throw error
    }
    const rows = parsed ? parsed.results.map((hit) => hitToRow(hit, parsed.provider)) : []
    if (parsed?.provider === 'KAKAO' && rows.length) return { provider: 'KAKAO', rows, submitRequired: false }
    if (!submit) return { provider: rows.length ? parsed.provider : '', rows, submitRequired: parsed.submitRequired || !rows.length }
  }
  const locations = normalizeLocationResults(await recordMapApi.searchLocations(q, options))
  return { provider: 'NOMINATIM', rows: locations.map((row) => hitToRow(row, 'NOMINATIM')), submitRequired: false }
}

// Explicit searches from forms and TravelMapPanel, which reads title / placeName / displayName.
export async function searchTravelLocations(q, options = {}) {
  const { rows } = await searchPlaces(q, { ...options, submit: true })
  return rows.map((row) => ({ ...row, title: row.name, placeName: row.name, displayName: row.address || row.name }))
}
