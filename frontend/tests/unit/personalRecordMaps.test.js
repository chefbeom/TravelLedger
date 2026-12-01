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
