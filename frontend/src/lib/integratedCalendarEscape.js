// One Escape handler for every dialog and popover of the integrated calendar.
//
// The application registers its own capture-phase Escape handler that clicks a
// "close" button of whichever aria-modal dialog it finds last, which is wrong for
// stacked overlays (an alertdialog above a sheet, a menu inside a dialog). The
// calendar therefore keeps a stack of open layers and closes only the newest one.
const stack = []

// An open modal dialog that lies over the element without belonging to it, for example the travel
// screen's import dialog over a sheet of the map. Such a dialog closes itself.
export function dialogOver(element) {
  if (!element) return null
  return [...document.querySelectorAll('dialog[open], [role="dialog"][aria-modal="true"]')]
    .find(dialog => !dialog.contains(element) && !element.contains(dialog) && dialog.getClientRects().length > 0) ?? null
}
const topEntry = () => {
  const entry = stack.at(-1)
  return entry && !dialogOver(entry.element?.()) ? entry : null
}

function onKeydown(event) {
  const entry = event.key === 'Escape' ? topEntry() : null
  if (!entry) return
  event.preventDefault()
  event.stopImmediatePropagation()
  // A held key closes one layer, not all of them.
  if (!event.repeat) entry.close()
}

// element: a function giving the layer's element, for a layer that may stay open under a dialog
// that is not in this stack.
export function pushEscape(close, { element } = {}) {
  if (!stack.length) window.addEventListener('keydown', onKeydown, true)
  const entry = { close, element }
  stack.push(entry)
  return () => {
    const index = stack.indexOf(entry)
    if (index >= 0) stack.splice(index, 1)
    if (!stack.length) window.removeEventListener('keydown', onKeydown, true)
  }
}

// For a host whose window listener runs before this one (the home map in fullscreen).
export function runTopEscape() {
  const entry = topEntry()
  if (!entry) return false
  entry.close()
  return true
}
