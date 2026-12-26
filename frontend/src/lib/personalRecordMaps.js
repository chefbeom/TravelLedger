import { ref } from 'vue'
import { requestRecordMap } from './api.js'

// Catalogs contain only the current owner's records; they are not an authorization mechanism.
export const PERSONAL_MAP_TYPES = Object.freeze(['PLACE', 'COLLECTION', 'TRAVEL_PLAN', 'INDEPENDENT_ROUTE'])
export const PERSONAL_MAP_MAX_LAYERS = 500
const idString = value => (typeof value === 'string' && value.trim() ? value : Number.isSafeInteger(value) ? String(value) : '')
const key = (type, id) => JSON.stringify([type, idString(id)])
const rows = value => Array.isArray(value) ? value : []

export function personalMapApi(request = requestRecordMap) {
  const base = '/personal-maps'
  const path = id => `${base}/${encodeURIComponent(idString(id))}`
  return {
    list: () => request(base, { cache: 'no-store' }),
    get: id => request(path(id), { cache: 'no-store' }),
    create: body => request(base, { method: 'POST', body: JSON.stringify(body) }),
    update: (id, body) => request(path(id), { method: 'PUT', body: JSON.stringify(body) }),
    remove: (id, revision) => request(`${path(id)}?expectedRevision=${encodeURIComponent(revision)}`, { method: 'DELETE' }),
  }
}

// Output is per-type, ordered and deduplicated. A missing map means ordinary View mode.
// COLLECTION expands only through the supplied owned places' collectionIds.
// Callers must use these IDs to intersect their own authenticated source data; never
// render data from layer labels or interpret a stored reference as access permission.
export function filterPersonalMap(map, catalog = {}) {
  if (!map) return null
  const allowed = new Map(PERSONAL_MAP_TYPES.map(type => [type, new Set(rows(catalog[type]).map(item => idString(item?.id)).filter(Boolean))]))
  const result = Object.fromEntries(PERSONAL_MAP_TYPES.map(type => [type, []]))
  const seen = new Set()
  for (const layer of rows(map.layers)) {
    const id = idString(layer?.sourceId), type = layer?.type, k = key(type, id)
    if (!id || !allowed.has(type) || !allowed.get(type).has(id) || layer.visible === false || seen.has(k)) continue
    seen.add(k); result[type].push(id)
  }
  const collections = new Set(result.COLLECTION), places = new Set(result.PLACE)
  for (const place of rows(catalog.PLACE)) {
    const id = idString(place?.id)
    if (id && rows(place.collectionIds).some(value => collections.has(idString(value))) && !places.has(id)) {
      places.add(id); result.PLACE.push(id)
    }
  }
  return result
}

function payloadLayers(layers) {
  if (!Array.isArray(layers) || layers.length > PERSONAL_MAP_MAX_LAYERS) throw new Error(`레이어는 최대 ${PERSONAL_MAP_MAX_LAYERS}개까지 가능합니다.`)
  const seen = new Set()
  return layers.map(layer => {
    const sourceId = idString(layer?.sourceId), type = layer?.type, k = key(type, sourceId)
    if (!PERSONAL_MAP_TYPES.includes(type) || !sourceId || sourceId.length > 128 || seen.has(k)) throw new Error('레이어 정보가 올바르지 않습니다.')
    seen.add(k)
    return { type, sourceId, visible: layer.visible !== false }
  })
}
function validName(name) {
  const value = typeof name === 'string' ? name.trim() : ''
  if (!value || value.length > 100) throw new Error('지도 이름은 1~100자로 입력해 주세요.')
  return value
}

// Call resetSession on every identity/session change. An in-flight server mutation
// cannot be undone; the host must bind authentication to requests and abort on logout.
// API revision checks are required for cross-tab/device write concurrency.
export function usePersonalRecordMaps({ api = personalMapApi(), getCatalog = () => ({}) } = {}) {
  const maps = ref([]), selectedMapId = ref(null), busy = ref(false), error = ref(''), notice = ref('')
  let generation = 0, locked = false
  function resetSession() { generation++; maps.value = []; selectedMapId.value = null; busy.value = false; error.value = ''; notice.value = ''; locked = false }
  function select(id) { selectedMapId.value = id == null ? null : idString(id) }
  function install(list) {
    if (!Array.isArray(list)) throw new Error('지도 목록 응답이 올바르지 않습니다.')
    maps.value = list
    if (selectedMapId.value && !list.some(map => idString(map.id) === selectedMapId.value)) selectedMapId.value = null
  }
  async function run(operation) {
    if (locked) return false
    const session = generation; locked = true; busy.value = true; error.value = ''; notice.value = ''
    const current = () => session === generation
    try { await operation(current); return current() }
    catch (e) {
      if (current()) {
        if (e?.status === 409) {
          try { const list = await api.list(); if (current()) install(list) } catch { /* keep the original conflict visible */ }
          if (current()) error.value = '다른 곳에서 지도가 변경되었습니다. 최신 내용을 확인한 뒤 다시 시도해 주세요.'
        } else error.value = e?.message || '요청을 처리하지 못했습니다.'
      }
      return false
    } finally { if (current()) { locked = false; busy.value = false } }
  }
  const refresh = () => run(async current => { const list = await api.list(); if (current()) install(list) })
  const create = name => run(async current => {
    const body = { name: validName(name) }
    const created = await api.create(body); if (!current()) return
    const list = await api.list(); if (!current()) return
    install(list); selectedMapId.value = idString(created?.id) || null; notice.value = '지도를 만들었습니다.'
  })
  const mutate = (id, transform) => run(async current => {
    const map = await api.get(id); if (!current()) return
    if (!map || idString(map.id) !== idString(id) || map.revision == null) throw new Error('최신 지도 정보를 확인할 수 없습니다.')
    const changed = transform(map)
    // A null transform means there is nothing to write; keep the fresh copy we just read.
    if (!changed) { maps.value = maps.value.map(row => idString(row.id) === idString(map.id) ? map : row); return }
    const body = { name: validName(changed.name), expectedRevision: map.revision, layers: payloadLayers(changed.layers) }
    await api.update(id, body); if (!current()) return
    const list = await api.list(); if (!current()) return
    install(list); notice.value = '지도를 저장했습니다.'
  })
  const rename = (id, name) => mutate(id, map => ({ ...map, name }))
  const addLayer = (id, type, sourceId) => mutate(id, map => {
    const source = idString(sourceId)
    if (!PERSONAL_MAP_TYPES.includes(type) || !rows(getCatalog()?.[type]).some(item => idString(item?.id) === source && source)) throw new Error('내 목록에 있는 항목만 추가할 수 있습니다.')
    if (rows(map.layers).some(layer => key(layer.type, layer.sourceId) === key(type, source))) throw new Error('이미 추가된 항목입니다.')
    return { ...map, layers: [...rows(map.layers), { type, sourceId: source, visible: true }] }
  })
  // Several records in one GET and one PUT; records already in the map are skipped.
  const addLayers = async (id, items) => {
    const wanted = [...new Map(rows(items).map(item => [key(item?.type, item?.sourceId), { type: item?.type, sourceId: idString(item?.sourceId) }])).values()]
    if (!wanted.length) return false
    // Checked now, before any await: the catalog may change while the request is in flight.
    const owned = getCatalog() || {}
    const allOwned = wanted.every(({ type, sourceId }) => PERSONAL_MAP_TYPES.includes(type) && sourceId && rows(owned[type]).some(item => idString(item?.id) === sourceId))
    const missing = map => {
      const have = new Set(rows(map?.layers).map(layer => key(layer.type, layer.sourceId)))
      return wanted.filter(item => !have.has(key(item.type, item.sourceId)))
    }
    const nothingNew = '모두 이미 담긴 기록입니다.'
    const local = maps.value.find(map => idString(map.id) === idString(id))
    let result = { added: 0, skipped: wanted.length }
    const check = () => { if (!allOwned) throw new Error('내 목록에 있는 항목만 추가할 수 있습니다.') }
    let ok
    if (allOwned && local && !missing(local).length) {
      ok = await run(async () => { notice.value = nothingNew })
    } else {
      ok = await mutate(id, map => {
        check()
        const added = missing(map)
        result = { added: added.length, skipped: wanted.length - added.length }
        if (!added.length) return null
        const layers = [...rows(map.layers), ...added.map(item => ({ ...item, visible: true }))]
        if (layers.length > PERSONAL_MAP_MAX_LAYERS) throw new Error(`한 지도에는 ${PERSONAL_MAP_MAX_LAYERS}개까지 담을 수 있습니다.`)
        return { ...map, layers }
      })
      if (ok) notice.value = !result.added ? nothingNew : `${result.added}개를 담았습니다.${result.skipped ? ` 이미 있던 ${result.skipped}개는 건너뛰었습니다.` : ''}`
    }
    return ok ? result : false
  }
  const removeLayer = (id, type, sourceId) => mutate(id, map => ({ ...map, layers: rows(map.layers).filter(layer => key(layer.type, layer.sourceId) !== key(type, sourceId)) }))
  const setVisible = (id, type, sourceId, visible) => mutate(id, map => ({ ...map, layers: rows(map.layers).map(layer => key(layer.type, layer.sourceId) === key(type, sourceId) ? { ...layer, visible: Boolean(visible) } : layer) }))
  const moveLayer = (id, type, sourceId, direction) => mutate(id, map => {
    const layers = [...rows(map.layers)]
    const index = layers.findIndex(layer => key(layer.type, layer.sourceId) === key(type, sourceId))
    const target = index + direction
    if (index < 0 || ![-1, 1].includes(direction) || target < 0 || target >= layers.length) throw new Error('레이어를 이동할 수 없습니다.')
    ;[layers[index], layers[target]] = [layers[target], layers[index]]
    return { ...map, layers }
  })
  const remove = id => run(async current => {
    const map = await api.get(id); if (!current()) return
    if (!map || idString(map.id) !== idString(id) || map.revision == null) throw new Error('최신 지도 정보를 확인할 수 없습니다.')
    await api.remove(id, map.revision); if (!current()) return
    const list = await api.list(); if (!current()) return
    install(list); notice.value = '지도만 삭제했습니다. 원본 기록은 남아 있습니다.'
  })
  return { maps, selectedMapId, busy, error, notice, resetSession, select, refresh, create, rename, addLayer, addLayers, removeLayer, setVisible, moveLayer, remove }
}
