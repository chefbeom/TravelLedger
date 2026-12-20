import { ref } from 'vue'

// This is a display preference on this browser, not an access-control mechanism.
export const AMOUNT_PRIVACY_STORAGE_KEY = 'calen-amount-privacy:v1'
const MAX_TIMER_DELAY = 2_147_483_647

export function parseAmountPrivacyState(value, now = Date.now()) {
  try {
    const state = JSON.parse(value || 'null')
    if (!state || state.hidden !== true) return { hidden: false, expiresAt: null }
    if (state.expiresAt === null) return { hidden: true, expiresAt: null }
    if (!Number.isFinite(state.expiresAt) || state.expiresAt <= now) return { hidden: false, expiresAt: null }
    return { hidden: true, expiresAt: state.expiresAt }
  } catch {
    return { hidden: false, expiresAt: null }
  }
}

export function createAmountPrivacyController({ storage, events, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const hidden = ref(false)
  const expiresAt = ref(null)
  let timer
  function read() {
    try { return storage?.getItem(AMOUNT_PRIVACY_STORAGE_KEY) } catch { return null }
  }
  function write() {
    try { storage?.setItem(AMOUNT_PRIVACY_STORAGE_KEY, JSON.stringify({ hidden: hidden.value, expiresAt: expiresAt.value })) } catch { /* State still works in this tab. */ }
  }
  function apply(state) {
    hidden.value = state.hidden
    expiresAt.value = state.expiresAt
    if (timer) clearTimer(timer)
    timer = undefined
    if (state.hidden && state.expiresAt !== null) {
      timer = setTimer(() => {
        if (expiresAt.value !== null && expiresAt.value <= now()) {
          apply({ hidden: false, expiresAt: null })
          write()
        } else {
          apply({ hidden: hidden.value, expiresAt: expiresAt.value })
        }
      }, Math.min(MAX_TIMER_DELAY, Math.max(1, state.expiresAt - now())))
    }
  }
  function hide(hours = null) {
    if (hours !== null && (!Number.isFinite(hours) || hours <= 0 || hours > 8760)) throw new RangeError('시간은 0보다 크고 8760 이하여야 합니다.')
    apply({ hidden: true, expiresAt: hours === null ? null : now() + hours * 3_600_000 })
    write()
  }
  function show() { apply({ hidden: false, expiresAt: null }); write() }
  function refresh() { apply(parseAmountPrivacyState(read(), now())) }
  const onStorage = event => { if (event.key === AMOUNT_PRIVACY_STORAGE_KEY) apply(parseAmountPrivacyState(event.newValue, now())) }
  const onVisibility = () => { if (hidden.value && expiresAt.value !== null && expiresAt.value <= now()) show() }
  refresh()
  events?.addEventListener('storage', onStorage)
  events?.addEventListener('focus', onVisibility)
  return { hidden, expiresAt, hide, show, refresh, dispose() { if (timer) clearTimer(timer); events?.removeEventListener('storage', onStorage); events?.removeEventListener('focus', onVisibility) } }
}

let browserController
export function useAmountPrivacy() {
  if (!browserController) {
    let storage
    try { storage = window.localStorage } catch { /* Storage may be disabled. */ }
    browserController = createAmountPrivacyController({ storage, events: window })
  }
  return browserController
}
