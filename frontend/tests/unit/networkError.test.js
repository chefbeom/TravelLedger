import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchCurrentUser } from '../../src/lib/sessionApi.js'
import { fetchLedgerImageAnalysisHistory } from '../../src/lib/api.js'
import { NETWORK_ERROR_MESSAGE } from '../../src/lib/networkError.js'

async function withFetch(fetch, run) {
  const original = globalThis.fetch
  globalThis.fetch = fetch
  try { await run() } finally { globalThis.fetch = original }
}

test('a lost connection is explained in Korean and still looks like a network error', async () => {
  for (const message of ['Failed to fetch', 'Load failed']) {
    await withFetch(async () => { throw new TypeError(message) }, async () => {
      for (const call of [fetchCurrentUser, () => fetchLedgerImageAnalysisHistory(1)]) {
        await assert.rejects(call(), error => {
          assert.equal(error.message, NETWORK_ERROR_MESSAGE)
          assert.ok(error instanceof TypeError)
          assert.equal(error.isNetworkError, true)
          assert.equal(error.cause.message, message)
          return true
        })
      }
    })
  }
})

test('cancelling a request and server answers keep their own errors', async () => {
  await withFetch(async () => { throw new DOMException('Aborted', 'AbortError') }, async () => {
    await assert.rejects(fetchLedgerImageAnalysisHistory(1), { name: 'AbortError' })
  })
  await withFetch(async () => Response.json({ message: '권한이 없습니다.' }, { status: 403 }), async () => {
    await assert.rejects(fetchLedgerImageAnalysisHistory(1), error => error.status === 403 && error.message === '권한이 없습니다.' && !error.isNetworkError)
  })
})
