// One temporary history entry protects the whole modal stack. Back consumes it,
// performs the topmost modal's own back/close action, then reinstates it if a
// parent modal or an earlier step remains open. No form state is serialized.
export function createMobileModalHistory({ win, doc, selector, enabled, afterRender }) {
  const marker = `calen-modal-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const stateKey = '__calenModalHistory'
  let armed = false
  let handlingBack = false
  let discarding = false
  let disposed = false

  function visible(element) {
    const style = win.getComputedStyle(element)
    return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0
  }

  function topModal() {
    const modals = [...doc.querySelectorAll(selector)].filter(visible)
    const z = element => {
      let highest = 0
      for (let node = element; node && node !== doc.body; node = node.parentElement) {
        const value = Number.parseInt(win.getComputedStyle(node).zIndex, 10)
        if (Number.isFinite(value)) highest = Math.max(highest, value)
      }
      return highest
    }
    return modals.sort((a, b) => {
      if (a.contains(b)) return 1
      if (b.contains(a)) return -1
      // Native modal dialogs live in the browser's top layer, above z-index.
      const native = Number(b.matches('dialog:modal')) - Number(a.matches('dialog:modal'))
      if (native) return native
      return z(b) - z(a) || (a.compareDocumentPosition(b) & 4 ? 1 : -1)
    }).at(0) || null
  }

  function arm() {
    if (armed || disposed) return
    const previous = win.history.state
    const state = previous && typeof previous === 'object' ? { ...previous } : {}
    win.history.pushState({ ...state, [stateKey]: marker }, '', win.location.href)
    armed = true
  }

  function sync() {
    if (disposed || handlingBack || discarding) return
    const modal = enabled() && topModal()
    if (modal) {
      if (!armed || win.history.state?.[stateKey] !== marker) { armed = false; arm() }
    } else if (armed) {
      armed = false
      // Ordinary in-app close removes only our own current entry; never go
      // back over a route change or an entry created by another component.
      if (win.history.state?.[stateKey] === marker) {
        discarding = true
        win.history.back()
      }
    }
  }

  function performBack(modal) {
    const buttons = [...modal.querySelectorAll('button')].filter(button => !button.disabled && visible(button))
    const back = buttons.find(button => button.hasAttribute('data-modal-back'))
    if (back) { back.click(); return }
    // Native dialog owners can reject cancellation (busy/unsaved changes).
    // Let that handler decide, rather than clicking an unrelated form button.
    if (modal.matches('dialog')) { modal.dispatchEvent(new win.Event('cancel', { cancelable: true })); return }
    const action = buttons.find(button => button.hasAttribute('data-modal-close'))
      || buttons.find(button => /^(닫기|취소)$/.test(String(button.getAttribute('aria-label') || button.textContent || '').trim()))
    if (action) { action.click(); return }
  }

  function onPopState() {
    if (disposed) return
    if (discarding) {
      discarding = false
      afterRender(sync)
      return
    }
    if (!armed) return
    armed = false
    const modal = enabled() && topModal()
    if (!modal) return
    handlingBack = true
    performBack(modal)
    afterRender(() => { handlingBack = false; sync() })
  }

  win.addEventListener('popstate', onPopState)
  return { sync, dispose() { disposed = true; win.removeEventListener('popstate', onPopState) } }
}
