import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { filterPersonalMap, personalMapApi, usePersonalRecordMaps } from '../../src/lib/personalRecordMaps.js'

const catalog = { PLACE: [{ id: 1, collectionIds: [8] }, { id: 2, collectionIds: [] }], COLLECTION: [{ id: 8 }], TRAVEL_PLAN: [{ id: 1 }], INDEPENDENT_ROUTE: [{ id: 3 }] }
const layer = (type, sourceId, visible = true) => ({ type, sourceId: String(sourceId), visible })

test('standalone panel script and template compile', async () => {
  const source = await readFile(new URL('../../src/components/record-map/PersonalRecordMapsPanel.vue', import.meta.url), 'utf8')
  const parsed = parse(source)
  assert.deepEqual(parsed.errors, [])
  const script = compileScript(parsed.descriptor, { id: 'personal-maps' })
  const template = compileTemplate({ source: parsed.descriptor.template.content, filename: 'PersonalRecordMapsPanel.vue', id: 'personal-maps', compilerOptions: { bindingMetadata: script.bindings } })
  assert.deepEqual(template.errors, [])
})

test('view mode and owner-scoped, deduplicated source filtering including collection expansion', () => {
  assert.equal(filterPersonalMap(null, catalog), null)
  const map = { layers: [layer('PLACE', 2), layer('PLACE', 2), layer('PLACE', 99), layer('COLLECTION', 8), layer('TRAVEL_PLAN', 1, false), layer('SHARED_TRIP', 1), layer('INDEPENDENT_ROUTE', 3)] }
  assert.deepEqual(filterPersonalMap(map, catalog), { PLACE: ['2', '1'], COLLECTION: ['8'], TRAVEL_PLAN: [], INDEPENDENT_ROUTE: ['3'] })
  assert.deepEqual(filterPersonalMap(map, {}), { PLACE: [], COLLECTION: [], TRAVEL_PLAN: [], INDEPENDENT_ROUTE: [] })
})

test('API uses dedicated paths, revisions, and JSON body', async () => {
  const calls = []; const api = personalMapApi(async (...args) => { calls.push(args) })
  await api.get('a/b'); await api.update('a/b', { name: 'x', expectedRevision: 2, layers: [] }); await api.remove('a/b', 2)
  assert.equal(calls[0][0], '/personal-maps/a%2Fb')
  assert.deepEqual(JSON.parse(calls[1][1].body), { name: 'x', expectedRevision: 2, layers: [] })
  assert.equal(calls[2][0], '/personal-maps/a%2Fb?expectedRevision=2')
})

test('mutations refresh before save, retain other layers and support order, visibility and removal', async () => {
  let server = { id: 'm', name: '지도', revision: 4, layers: [layer('PLACE', 1), layer('TRAVEL_PLAN', 1)] }
  const calls = []
  const api = { list: async () => [server], get: async () => { calls.push('get'); return structuredClone(server) }, update: async (id, body) => { calls.push(body); server = { id, ...body, revision: server.revision + 1 } } }
  const store = usePersonalRecordMaps({ api, getCatalog: () => catalog })
  assert.equal(await store.addLayer('m', 'INDEPENDENT_ROUTE', 3), true)
  assert.equal(calls[0], 'get'); assert.equal(calls[1].expectedRevision, 4); assert.equal(calls[1].layers.length, 3)
  await store.moveLayer('m', 'INDEPENDENT_ROUTE', 3, -1)
  assert.deepEqual(server.layers.map(x => x.type), ['PLACE', 'INDEPENDENT_ROUTE', 'TRAVEL_PLAN'])
  await store.setVisible('m', 'PLACE', 1, false); assert.equal(server.layers[0].visible, false)
  await store.removeLayer('m', 'PLACE', 1); assert.equal(server.layers.length, 2)
  assert.equal(await store.addLayer('m', 'TRAVEL_PLAN', 999), false)
  assert.match(store.error.value, /내 목록/)
  assert.equal(await store.addLayer('m', 'SHARED_TRIP', 1), false)
})

test('409 reloads without retrying or overwriting, and deleted selection falls back to view', async () => {
  let saves = 0
  const api = { get: async () => ({ id: 'm', revision: 1, name: 'old', layers: [] }), update: async () => { saves++; throw Object.assign(new Error('conflict'), { status: 409 }) }, list: async () => [] }
  const store = usePersonalRecordMaps({ api }); store.select('m')
  assert.equal(await store.rename('m', 'new'), false)
  assert.equal(saves, 1); assert.equal(store.selectedMapId.value, null); assert.match(store.error.value, /다른 곳/)
})

test('session change discards stale responses and queued mutations do not run', async () => {
  let resolve; let updates = 0
  const api = { get: () => new Promise(r => { resolve = r }), update: async () => { updates++ }, list: async () => [] }
  const store = usePersonalRecordMaps({ api })
  const pending = store.rename('m', 'new'); store.resetSession()
  resolve({ id: 'm', revision: 1, name: 'old', layers: [] })
  assert.equal(await pending, false); assert.equal(updates, 0); assert.deepEqual(store.maps.value, [])
})

function fakeServer(layers = [], { catalogRows = catalog } = {}) {
  const server = { map: { id: 'm', name: '지도', revision: 1, layers }, calls: [] }
  const api = {
    list: async () => [structuredClone(server.map)],
    get: async () => { server.calls.push('get'); return structuredClone(server.map) },
    update: async (id, body) => { server.calls.push(body); server.map = { id, name: body.name, layers: body.layers, revision: server.map.revision + 1 } },
  }
  server.store = usePersonalRecordMaps({ api, getCatalog: () => catalogRows })
  return server
}
const item = (type, sourceId) => ({ type, sourceId: String(sourceId) })

test('addLayers saves several records with one GET and one PUT, after the existing order', async () => {
  const server = fakeServer([layer('TRAVEL_PLAN', 1)])
  const result = await server.store.addLayers('m', [item('PLACE', 2), item('PLACE', 1), item('PLACE', 2), item('COLLECTION', 8), item('TRAVEL_PLAN', 1), { type: 'INDEPENDENT_ROUTE', sourceId: 3 }])
  assert.deepEqual(result, { added: 4, skipped: 1 })
  assert.deepEqual(server.calls.map(call => typeof call === 'string' ? call : 'put'), ['get', 'put'])
  assert.deepEqual(server.calls[1].layers, [layer('TRAVEL_PLAN', 1), layer('PLACE', 2), layer('PLACE', 1), layer('COLLECTION', 8), layer('INDEPENDENT_ROUTE', 3)])
  assert.equal(server.calls[1].expectedRevision, 1)
  assert.equal(server.store.notice.value, '4개를 담았습니다. 이미 있던 1개는 건너뛰었습니다.')
  assert.deepEqual(await server.store.addLayers('m', [item('PLACE', 1)]), { added: 0, skipped: 1 })
})

test('addLayers sends nothing when every record is already in the map', async () => {
  const server = fakeServer([layer('PLACE', 1), layer('PLACE', 2, false)])
  // The local list does not know yet: the server is asked, nothing is written, the fresh copy is kept.
  server.store.maps.value = [{ id: 'm', name: '지도', revision: 0, layers: [] }]
  assert.deepEqual(await server.store.addLayers('m', [item('PLACE', 1), item('PLACE', 2)]), { added: 0, skipped: 2 })
  assert.deepEqual(server.calls, ['get'])
  assert.equal(server.store.maps.value[0].layers.length, 2)
  assert.equal(server.store.notice.value, '모두 이미 담긴 기록입니다.')
  // Now it is known locally: no request at all.
  assert.deepEqual(await server.store.addLayers('m', [item('PLACE', 1)]), { added: 0, skipped: 1 })
  assert.deepEqual(server.calls, ['get'])
  assert.equal(server.store.notice.value, '모두 이미 담긴 기록입니다.')
})

test('addLayers refuses the whole batch for a foreign record or past 500 layers', async () => {
  const server = fakeServer()
  assert.equal(await server.store.addLayers('m', [item('PLACE', 1), item('PLACE', 99)]), false)
  assert.match(server.store.error.value, /내 목록/)
  assert.equal(await server.store.addLayers('m', [item('SHARED_TRIP', 1)]), false)
  assert.equal(server.calls.filter(call => typeof call !== 'string').length, 0)

  const many = { PLACE: Array.from({ length: 502 }, (_, index) => ({ id: index + 1 })) }
  const full = fakeServer(Array.from({ length: 499 }, (_, index) => layer('PLACE', index + 1)), { catalogRows: many })
  assert.equal(await full.store.addLayers('m', [item('PLACE', 500), item('PLACE', 501)]), false)
  assert.equal(full.store.error.value, '한 지도에는 500개까지 담을 수 있습니다.')
  assert.deepEqual(full.calls, ['get'])
  assert.deepEqual(await full.store.addLayers('m', [item('PLACE', 500)]), { added: 1, skipped: 0 })
  assert.equal(full.map.layers.length, 500)
})

test('addLayers reports a conflict as false without retrying', async () => {
  let saves = 0
  const api = { get: async () => ({ id: 'm', revision: 1, name: '지도', layers: [] }), update: async () => { saves++; throw Object.assign(new Error('conflict'), { status: 409 }) }, list: async () => [{ id: 'm', revision: 2, name: '지도', layers: [] }] }
  const store = usePersonalRecordMaps({ api, getCatalog: () => catalog })
  assert.equal(await store.addLayers('m', [item('PLACE', 1), item('PLACE', 2)]), false)
  assert.equal(saves, 1); assert.match(store.error.value, /다른 곳/)
})
