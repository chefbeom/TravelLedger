import test from 'node:test'
import assert from 'node:assert/strict'
import { AMOUNT_PRIVACY_STORAGE_KEY, createAmountPrivacyController, parseAmountPrivacyState } from '../../src/lib/amountPrivacy.js'

test('expired and malformed states do not remain hidden', () => {
  assert.deepEqual(parseAmountPrivacyState('{', 100), { hidden: false, expiresAt: null })
  assert.deepEqual(parseAmountPrivacyState('{"hidden":true,"expiresAt":100}', 100), { hidden: false, expiresAt: null })
  assert.deepEqual(parseAmountPrivacyState('{"hidden":true,"expiresAt":null}', 100), { hidden: true, expiresAt: null })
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
