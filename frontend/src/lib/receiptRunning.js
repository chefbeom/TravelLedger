// Remembers which photos are still being analysed, so a reload or a visit to another page can pick them up again.
// Only request ids are stored: no photo, amount or text.
const KEY_PREFIX = 'calen-household-receipt-running:v1:'
const MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAX_ITEMS = 50

function read(userId, storage, now) {
  try {
    const saved = JSON.parse(storage.getItem(KEY_PREFIX + userId) || '[]')
    return (Array.isArray(saved) ? saved : [])
      .filter(item => typeof item?.id === 'string' && item.id && now - Number(item.at) < MAX_AGE_MS)
  } catch {
    return []
  }
}

function write(userId, items, storage) {
  try {
    if (items.length) storage.setItem(KEY_PREFIX + userId, JSON.stringify(items.slice(-MAX_ITEMS)))
    else storage.removeItem(KEY_PREFIX + userId)
  } catch {
    // Without browser storage the analysis still finishes and can be opened from the history.
  }
}

export function runningReceiptIds(userId, { storage = window.localStorage, now = Date.now() } = {}) {
  return userId ? read(userId, storage, now).map(item => item.id) : []
}

export function rememberRunningReceipt(userId, clientRequestId, { storage = window.localStorage, now = Date.now() } = {}) {
  if (!userId || !clientRequestId) return
  write(userId, [...read(userId, storage, now).filter(item => item.id !== clientRequestId), { id: clientRequestId, at: now }], storage)
}

export function forgetRunningReceipt(userId, clientRequestId, { storage = window.localStorage, now = Date.now() } = {}) {
  if (!userId || !clientRequestId) return
  write(userId, read(userId, storage, now).filter(item => item.id !== clientRequestId), storage)
}
