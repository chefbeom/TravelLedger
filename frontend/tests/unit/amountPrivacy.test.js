import test from 'node:test'
import assert from 'node:assert/strict'
import { AMOUNT_PRIVACY_STORAGE_KEY, createAmountPrivacyController, parseAmountPrivacyState } from '../../src/lib/amountPrivacy.js'

test('malformed persisted values fail closed while absent and expired states remain visible', () => {
  for (const value of ['{', '', 'null', '[]', 'true', '{}', '{"hidden":true}', '{"hidden":true,"expiresAt":"100"}', '{"hidden":false,"expiresAt":100}']) {
    assert.deepEqual(parseAmountPrivacyState(value, 100), { hidden: true, expiresAt: null }, value)
  }
  assert.deepEqual(parseAmountPrivacyState(null, 100), { hidden: false, expiresAt: null })
  assert.deepEqual(parseAmountPrivacyState(undefined, 100), { hidden: false, expiresAt: null })
  assert.deepEqual(parseAmountPrivacyState('{"hidden":true,"expiresAt":100}', 100), { hidden: false, expiresAt: null })
  assert.deepEqual(parseAmountPrivacyState('{"hidden":true,"expiresAt":null}', 100), { hidden: true, expiresAt: null })
})

test('initial missing storage stays null and is not written until the user changes the preference', () => {
  let value = null
  const writes = []
  const controller = createAmountPrivacyController({ storage: { getItem: () => value, setItem: (_key, next) => { value = next; writes.push(next) } } })
  assert.equal(controller.hidden.value, false)
  assert.equal(value, null)
  assert.deepEqual(writes, [])
  controller.refresh()
  assert.equal(value, null)
  assert.deepEqual(writes, [])
  controller.hide()
  assert.deepEqual(JSON.parse(value), { hidden: true, expiresAt: null })
  controller.dispose()
})

test('stale timers cannot override a newer manual hide or show', () => {
  let time = 1000
  let value = null
  const callbacks = []
  const storage = { getItem: () => value, setItem: (_key, next) => { value = next } }
  const controller = createAmountPrivacyController({ storage, now: () => time, setTimer: fn => { callbacks.push(fn); return callbacks.length }, clearTimer: () => {} })
  controller.hide(1)
  const first = callbacks[0]
  controller.hide(2)
  time += 3600000
  first()
  assert.equal(controller.hidden.value, true)
  assert.equal(controller.expiresAt.value, 1000 + 7200000)
  assert.equal(JSON.parse(value).hidden, true)
  const second = callbacks[1]
  controller.show()
  second()
  assert.equal(controller.hidden.value, false)
  assert.deepEqual(JSON.parse(value), { hidden: false, expiresAt: null })
  controller.dispose()
})

test('an expiry timer re-reads a newer state written by another tab', () => {
  let time = 1000
  let value = null
  let scheduled
  const storage = { getItem: () => value, setItem: (_key, next) => { value = next } }
  const controller = createAmountPrivacyController({ storage, now: () => time, setTimer: fn => { scheduled = fn; return 1 }, clearTimer: () => {} })
  controller.hide(1)
  const stale = scheduled
  value = JSON.stringify({ hidden: true, expiresAt: null })
  time += 3600000
  stale()
  assert.equal(controller.hidden.value, true)
  assert.equal(controller.expiresAt.value, null)
  assert.deepEqual(JSON.parse(value), { hidden: true, expiresAt: null })
  controller.dispose()
})

test('timed hiding persists, restores and expires', () => {
  let time = 1_000
  let scheduled
  const data = new Map()
  const storage = { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) }
  const options = { storage, now: () => time, setTimer: fn => { scheduled = fn; return 1 }, clearTimer: () => {} }
  const controller = createAmountPrivacyController(options)
  controller.hide(12)
  assert.equal(controller.expiresAt.value, time + 12 * 3_600_000)
  assert.equal(JSON.parse(data.get(AMOUNT_PRIVACY_STORAGE_KEY)).hidden, true)
  const restored = createAmountPrivacyController(options)
  assert.equal(restored.hidden.value, true)
  time += 12 * 3_600_000
  scheduled()
  assert.equal(restored.hidden.value, false)
  assert.equal(JSON.parse(data.get(AMOUNT_PRIVACY_STORAGE_KEY)).hidden, false)
  controller.dispose()
  restored.dispose()
})

test('manual show, invalid duration and unavailable storage', () => {
  const controller = createAmountPrivacyController({ storage: { getItem() { throw Error() }, setItem() { throw Error() } } })
  assert.throws(() => controller.hide(0), RangeError)
  assert.throws(() => controller.hide(Infinity), RangeError)
  controller.hide()
  assert.equal(controller.hidden.value, true)
  controller.show()
  assert.equal(controller.hidden.value, false)
  controller.dispose()
})
