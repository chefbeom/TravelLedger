import assert from 'node:assert/strict'
import test from 'node:test'
import { forgetRunningReceipt, rememberRunningReceipt, runningReceiptIds } from '../../src/lib/receiptRunning.js'

function memoryStorage() {
  const values = new Map()
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}

test('running receipts are kept per user until they finish', () => {
  const storage = memoryStorage()
  rememberRunningReceipt(1, 'a', { storage })
  rememberRunningReceipt(1, 'b', { storage })
  rememberRunningReceipt(1, 'a', { storage })
  rememberRunningReceipt(2, 'c', { storage })
  assert.deepEqual(runningReceiptIds(1, { storage }), ['b', 'a'])
  assert.deepEqual(runningReceiptIds(2, { storage }), ['c'])
  forgetRunningReceipt(1, 'a', { storage })
  forgetRunningReceipt(1, 'b', { storage })
  assert.deepEqual(runningReceiptIds(1, { storage }), [])
  assert.equal(storage.values.size, 1)
})

test('old, broken and missing records are ignored', () => {
  const storage = memoryStorage()
  rememberRunningReceipt(1, 'old', { storage, now: 0 })
  assert.deepEqual(runningReceiptIds(1, { storage, now: 25 * 60 * 60 * 1000 }), [])
  storage.setItem('calen-household-receipt-running:v1:1', '{broken')
  assert.deepEqual(runningReceiptIds(1, { storage }), [])
  storage.setItem('calen-household-receipt-running:v1:1', '[null,{"id":3},{"id":"x"}]')
  assert.deepEqual(runningReceiptIds(1, { storage }), [])
  assert.deepEqual(runningReceiptIds(undefined, { storage }), [])
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') }, removeItem() { throw new Error('blocked') } }
  rememberRunningReceipt(1, 'a', { storage: blocked })
  assert.deepEqual(runningReceiptIds(1, { storage: blocked }), [])
})
