import test from 'node:test'
import assert from 'node:assert/strict'
import { isTemporaryPollError, pollUntilSettled, readWithTimeout, waitForNextPoll } from '../../src/lib/receiptPolling.js'

const offline = () => Object.assign(new TypeError('연결 실패'), { isNetworkError: true })
const status = code => Object.assign(new Error(`HTTP ${code}`), { status: code })
const settle = value => value === 'PROCESSING' ? undefined : value
const noWait = async (_, signal) => { if (signal?.aborted) throw new DOMException('Aborted', 'AbortError') }

function reader(...answers) {
  const read = async () => {
    read.calls += 1
    const answer = answers.length > 1 ? answers.shift() : answers[0]
    if (answer instanceof Error) throw answer
    return answer
  }
  read.calls = 0
  return read
}

test('a short connection loss or server restart does not end the wait', async () => {
  const connection = []
  const read = reader('PROCESSING', offline(), offline(), status(502), 'PROCESSING', 'COMPLETED')
  const result = await pollUntilSettled({ read, settle, attempts: 20, intervalMs: 1, wait: noWait, onConnectionChange: value => connection.push(value) })
  assert.equal(result, 'COMPLETED')
  assert.equal(read.calls, 6)
  assert.deepEqual(connection, [true, false, false, false, true, true])
})

test('real failures, cancellation and a failed analysis end the wait at once', async () => {
  for (const error of [status(401), status(404), status(500)]) {
    const read = reader(error)
    await assert.rejects(pollUntilSettled({ read, settle, attempts: 20, intervalMs: 1, wait: noWait }), error)
    assert.equal(read.calls, 1)
  }
  const failed = new Error('사진이 흐립니다.')
  await assert.rejects(pollUntilSettled({ read: reader('FAILED'), settle: () => { throw failed }, attempts: 20, intervalMs: 1, wait: noWait }), failed)
  const mistake = new TypeError('code error while handling the answer')
  await assert.rejects(pollUntilSettled({ read: reader('COMPLETED'), settle: () => { throw mistake }, attempts: 20, intervalMs: 1, wait: noWait }), mistake)
  const controller = new AbortController()
  const read = async () => { controller.abort(); throw new DOMException('Aborted', 'AbortError') }
  await assert.rejects(pollUntilSettled({ read, settle, signal: controller.signal, attempts: 20, intervalMs: 1, wait: noWait }), { name: 'AbortError' })
})

test('the wait stops when the item is removed or the attempts run out', async () => {
  let active = true
  const read = async () => { active = false; return 'COMPLETED' }
  assert.equal(await pollUntilSettled({ read, settle, isActive: () => active, attempts: 5, intervalMs: 1, wait: noWait }), null)
  const endless = reader(offline())
  assert.equal(await pollUntilSettled({ read: endless, settle, attempts: 3, intervalMs: 1, wait: noWait }), undefined)
  assert.equal(endless.calls, 3)
})

test('a request that never answers is dropped and counted as a temporary failure', async () => {
  const hang = signal => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))
  await assert.rejects(readWithTimeout(hang, undefined, 5), isTemporaryPollError)
  const controller = new AbortController()
  const pending = readWithTimeout(hang, controller.signal, 1000)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('coming back online or to the page checks again immediately and leaves no listeners', async () => {
  const page = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  const target = new EventTarget()
  let waiting = true
  const wait = waitForNextPoll(60_000, undefined, { target, page }).then(() => { waiting = false })
  page.dispatchEvent(new Event('visibilitychange'))
  await Promise.resolve()
  assert.equal(waiting, true)
  page.visibilityState = 'visible'
  page.dispatchEvent(new Event('visibilitychange'))
  await wait
  const online = waitForNextPoll(60_000, undefined, { target, page })
  target.dispatchEvent(new Event('online'))
  await online
  const controller = new AbortController()
  const aborted = waitForNextPoll(60_000, controller.signal, { target, page })
  controller.abort()
  await assert.rejects(aborted, { name: 'AbortError' })
})
