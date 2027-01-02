const TEMPORARY_STATUSES = new Set([408, 425, 429, 502, 503, 504])

// The analysis keeps running on the server, so a lost connection only delays the answer.
export function isTemporaryPollError(error) {
  if (!error || error.name === 'AbortError') return false
  return Boolean(error.isNetworkError) || error.name === 'TypeError' || TEMPORARY_STATUSES.has(Number(error.status))
}

function abortError() {
  return new DOMException('Aborted', 'AbortError')
}

// Ends early when the phone is online again or the user returns to this page.
export function waitForNextPoll(ms, signal, { target = window, page = document } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError())
      return
    }
    const finish = (settle, value) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      target.removeEventListener('online', onReturn)
      page.removeEventListener('visibilitychange', onVisible)
      settle(value)
    }
    const onAbort = () => finish(reject, abortError())
    const onReturn = () => finish(resolve)
    const onVisible = () => { if (page.visibilityState === 'visible') finish(resolve) }
    const timer = setTimeout(onReturn, ms)
    signal?.addEventListener('abort', onAbort)
    target.addEventListener('online', onReturn)
    page.addEventListener('visibilitychange', onVisible)
  })
}

// A request that was open when the phone slept or changed networks may never answer.
export async function readWithTimeout(read, signal, timeoutMs) {
  if (signal?.aborted) throw abortError()
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort()
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, timeoutMs)
  signal?.addEventListener('abort', onAbort)
  try {
    return await read(controller.signal)
  } catch (error) {
    if (!timedOut || signal?.aborted) throw error
    const timeout = new TypeError('The status request timed out.')
    timeout.isNetworkError = true
    throw timeout
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Reads until `settle` returns something other than undefined. Returns null when the work is no longer
 * wanted and undefined when all attempts are used up. Temporary failures do not end the wait.
 */
export async function pollUntilSettled({ read, settle, isActive = () => true, onConnectionChange = () => {},
  signal, attempts, intervalMs, requestTimeoutMs = 20000, wait = waitForNextPoll }) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!isActive()) return null
    let value
    let connected = true
    try {
      value = await readWithTimeout(read, signal, requestTimeoutMs)
    } catch (error) {
      if (!isTemporaryPollError(error)) throw error
      connected = false
    }
    if (!isActive()) return null
    onConnectionChange(connected)
    // Outside the try: a mistake while handling the answer must not look like a lost connection.
    const settled = connected ? settle(value) : undefined
    if (settled !== undefined) return settled
    await wait(intervalMs, signal)
  }
  return undefined
}
