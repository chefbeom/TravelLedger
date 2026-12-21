import { ref } from 'vue'

// This is a display preference on this browser, not an access-control mechanism.
export const AMOUNT_PRIVACY_STORAGE_KEY = 'calen-amount-privacy:v1'
const MAX_TIMER_DELAY = 2_147_483_647

export function parseAmountPrivacyState(value, now = Date.now()) {
  if (value === null || value === undefined) return { hidden: false, expiresAt: null }
  const failClosed = { hidden: true, expiresAt: null }
  try {
    const state = JSON.parse(value)
    if (!state || typeof state !== 'object' || Array.isArray(state)) return failClosed
    if (state.hidden === false && state.expiresAt === null) return { hidden: false, expiresAt: null }
    if (state.hidden !== true) return failClosed
    if (state.expiresAt === null) return { hidden: true, expiresAt: null }
    if (!Number.isFinite(state.expiresAt)) return failClosed
    if (state.expiresAt <= now) return { hidden: false, expiresAt: null }
    return { hidden: true, expiresAt: state.expiresAt }
  } catch {
    return failClosed
  }
}

export function createAmountPrivacyController({ storage, events, visibilityEvents = events?.document, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const hidden = ref(false)
  const expiresAt = ref(null)
  const storageAvailable = ref(Boolean(storage))
  let timer
  let generation = 0
  let localOnly = false
  function read() {
    try {
      if (!storage) throw new Error('Storage unavailable')
      const value = storage.getItem(AMOUNT_PRIVACY_STORAGE_KEY)
      return { ok: true, value }
    } catch { storageAvailable.value = false; return { ok: false } }
  }
  function write() {
    try {
      if (!storage) throw new Error('Storage unavailable')
      storage.setItem(AMOUNT_PRIVACY_STORAGE_KEY, JSON.stringify({ hidden: hidden.value, expiresAt: expiresAt.value }))
      storageAvailable.value = true
      localOnly = false
    } catch { storageAvailable.value = false; localOnly = true }
  }
  function apply(state) {
    hidden.value = state.hidden
    expiresAt.value = state.expiresAt
    generation += 1
    if (timer !== undefined) clearTimer(timer)
    timer = undefined
    if (state.hidden && state.expiresAt !== null) {
      const currentGeneration = generation
      timer = setTimer(() => {
        if (currentGeneration !== generation) return
        refresh()
      }, Math.min(MAX_TIMER_DELAY, Math.max(1, state.expiresAt - now())))
    }
  }
  function hide(hours = null) {
    if (hours !== null && (!Number.isFinite(hours) || hours <= 0 || hours > 8760)) throw new RangeError('시간은 0보다 크고 8760 이하여야 합니다.')
    apply({ hidden: true, expiresAt: hours === null ? null : now() + hours * 3_600_000 })
    write()
  }
  function show() { apply({ hidden: false, expiresAt: null }); write() }
  function refresh() {
    const result = localOnly ? { ok: false } : read()
    if (result.ok) {
      const state = parseAmountPrivacyState(result.value, now())
      const wasExpired = hidden.value && expiresAt.value !== null && expiresAt.value <= now()
      apply(state)
      if (wasExpired && !state.hidden) write()
    } else if (hidden.value && expiresAt.value !== null && expiresAt.value <= now()) {
      apply({ hidden: false, expiresAt: null })
    } else {
      apply({ hidden: hidden.value, expiresAt: expiresAt.value })
    }
  }
  const onStorage = event => {
    if (event.key !== AMOUNT_PRIVACY_STORAGE_KEY && event.key !== null) return
    if (localOnly) return
    refresh()
  }
  const onVisibility = () => refresh()
  refresh()
  events?.addEventListener('storage', onStorage)
  events?.addEventListener('focus', onVisibility)
  events?.addEventListener('pageshow', onVisibility)
  visibilityEvents?.addEventListener('visibilitychange', onVisibility)
  return { hidden, expiresAt, storageAvailable, hide, show, refresh, dispose() { generation += 1; if (timer !== undefined) clearTimer(timer); events?.removeEventListener('storage', onStorage); events?.removeEventListener('focus', onVisibility); events?.removeEventListener('pageshow', onVisibility); visibilityEvents?.removeEventListener('visibilitychange', onVisibility) } }
}

let browserController
export function useAmountPrivacy() {
  if (!browserController) {
    let storage
    try { storage = globalThis.window?.localStorage } catch { /* Storage may be disabled. */ }
    browserController = createAmountPrivacyController({ storage, events: globalThis.window })
  }
  return browserController
}
