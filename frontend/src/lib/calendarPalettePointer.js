const DRAG_THRESHOLD_PX = 4

// Own the browser event lifecycle independently of the editable/saved layout.
// Pointer, wheel and scroll use the same frame; release flushes the final point
// even when it happens before the queued frame or the last scroll event.
export function createPalettePointerController({ canStart, onStop, getView = () => window }) {
  let cancelActive = null

  function start(event, handlers) {
    if (cancelActive || !canStart() || event.button !== 0 || !event.isPrimary) return false

    const view = getView()
    const handle = event.currentTarget, pointerId = event.pointerId
    const origin = { x: event.clientX, y: event.clientY }
    const watchesScroll = handlers.updateOnScroll || handlers.autoScroll
    let point = origin, moved = false, pending = false, frame = null

    function preview() {
      pending = false
      handlers.move(point.x - origin.x, point.y - origin.y, point)
    }

    function requestFrame() {
      if (frame === null) frame = view.requestAnimationFrame(update)
    }

    function update() {
      frame = null
      const scrolled = handlers.autoScroll?.(point)
      if (pending || scrolled) preview()
      if (handlers.autoScroll && cancelActive === cancel) requestFrame()
    }

    function invalidate() {
      if (!moved) return
      pending = true
      requestFrame()
    }

    function move(next) {
      if (next.pointerId !== pointerId) return
      point = { x: next.clientX, y: next.clientY }
      moved ||= Math.hypot(point.x - origin.x, point.y - origin.y) > DRAG_THRESHOLD_PX
      invalidate()
    }

    function wheel(next) {
      if (!moved || next.ctrlKey || !next.cancelable || !next.deltaY) return
      next.preventDefault()
      const scale = next.deltaMode === 1 ? 16 : next.deltaMode === 2 ? view.innerHeight : 1
      view.scrollBy({ top: next.deltaY * scale, behavior: 'instant' })
      invalidate()
    }

    function stop(commit) {
      cancelActive = null
      if (frame !== null) view.cancelAnimationFrame(frame)
      view.removeEventListener('pointermove', move)
      view.removeEventListener('pointerup', end)
      view.removeEventListener('pointercancel', cancel)
      view.removeEventListener('blur', blur)
      view.removeEventListener('keydown', key, true)
      handle.removeEventListener('lostpointercapture', cancel)
      if (watchesScroll) view.removeEventListener('scroll', invalidate, true)
      if (handlers.scrollPageOnWheel) view.removeEventListener('wheel', wheel, true)
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
      try {
        if (commit) handlers.finish()
        else handlers.cancel?.()
      } finally {
        onStop()
      }
    }

    function end(next) {
      if (next.pointerId !== pointerId) return
      if (!moved) return stop(false)
      point = { x: next.clientX, y: next.clientY }
      let ready = false
      try {
        preview()
        ready = true
      } finally {
        stop(ready)
      }
    }

    function cancel(next) {
      if (!next || next.pointerId === pointerId) stop(false)
    }

    function blur() { cancel() }

    function key(next) {
      if (next.key !== 'Escape') return
      next.preventDefault()
      next.stopPropagation()
      cancel()
    }

    event.preventDefault()
    event.stopPropagation()
    handle.setPointerCapture?.(pointerId)
    cancelActive = cancel
    view.addEventListener('pointermove', move)
    view.addEventListener('pointerup', end)
    view.addEventListener('pointercancel', cancel)
    view.addEventListener('blur', blur)
    view.addEventListener('keydown', key, true)
    handle.addEventListener('lostpointercapture', cancel)
    if (watchesScroll) view.addEventListener('scroll', invalidate, { capture: true, passive: true })
    if (handlers.scrollPageOnWheel) view.addEventListener('wheel', wheel, { capture: true, passive: false })
    return true
  }

  return { start, cancel: () => cancelActive?.(), get active() { return cancelActive !== null } }
}

export function captureGridPointerOffset(grid, { columns, rowPitch, gap = 0 }) {
  const origin = grid.getBoundingClientRect()
  const columnPitch = (origin.width + gap) / columns
  return (dx, dy) => {
    const bounds = grid.getBoundingClientRect()
    return {
      columns: Math.round((dx + origin.left - bounds.left) / columnPitch),
      rows: Math.round((dy + origin.top - bounds.top) / rowPitch),
    }
  }
}

export function nearestVerticalPalette(elements, y) {
  let nearest = null, bestDistance = Infinity
  for (const element of elements) {
    const { top, bottom } = element.getBoundingClientRect()
    const distance = Math.max(top - y, y - bottom, 0)
    if (distance < bestDistance) {
      nearest = element
      bestDistance = distance
      if (!distance) break
    }
  }
  return nearest
}

export function scrollDuringPaletteMove(element, point, view = window) {
  if (element) {
    const rect = element.getBoundingClientRect(), before = element.scrollTop
    const delta = point.y < Math.max(80, rect.top) + 30 ? -16 : point.y > Math.min(view.innerHeight, rect.bottom) - 30 ? 16 : 0
    if (delta) element.scrollTop += delta
    if (element.scrollTop !== before) return true
  }
  const before = view.scrollY
  const delta = point.y < 100 ? -16 : point.y > view.innerHeight - 48 ? 16 : 0
  if (delta) view.scrollBy({ top: delta, behavior: 'instant' })
  return view.scrollY !== before
}
