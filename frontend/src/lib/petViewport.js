const EDGE = 12
const LABEL_HEIGHT = 14
const COMPACT_FOOTROOM = 56
const POPOVER_GAP = 8

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

export function petViewportBounds(viewport, configuredSize) {
  // Keep the companion above compact screens' sticky action bars without adding a row.
  const compactFootroom = viewport.width <= 960 ? Math.min(COMPACT_FOOTROOM, Math.max(0, viewport.height - 100)) : 0
  // bottomInset covers map attribution and collapsed panels the companion must not sit on.
  const footroom = Math.min(Math.max(compactFootroom, viewport.bottomInset ?? 0), Math.max(0, viewport.height - 100))
  const headroom = Math.min(Math.max(0, viewport.topInset ?? 0), Math.max(0, viewport.height - footroom - 112))
  const size = Math.max(0, Math.min(configuredSize, viewport.width - EDGE * 2, viewport.height - headroom - footroom - EDGE * 2 - LABEL_HEIGHT))
  const left = viewport.left + EDGE
  const top = viewport.top + headroom + EDGE
  const right = Math.max(left, viewport.left + viewport.width - EDGE)
  const bottom = Math.max(top, viewport.top + viewport.height - footroom - EDGE)
  return { left, top, right, bottom, size, height: size + LABEL_HEIGHT }
}

export function clampPetPosition(position, bounds) {
  return {
    x: clamp(position.x, bounds.left, bounds.right - bounds.size),
    y: clamp(position.y, bounds.top, bounds.bottom - bounds.height),
  }
}

export function resolvePetPosition(saved, bounds) {
  if (Number.isFinite(saved?.x) && Number.isFinite(saved?.y)) return clampPetPosition(saved, bounds)
  return clampPetPosition({ x: bounds.right - bounds.size, y: bounds.bottom - bounds.height }, bounds)
}

export function nextPetWalk(origin, bounds, random = Math.random) {
  const candidate = clampPetPosition({ x: origin.x + (random() - 0.5) * 190, y: origin.y + (random() - 0.5) * 130 }, bounds)
  if (Math.hypot(candidate.x - origin.x, candidate.y - origin.y) >= 8) return candidate
  // A step out of a corner can be clamped to the current point; try inward instead.
  const x = origin.x + (origin.x + bounds.size / 2 > (bounds.left + bounds.right) / 2 ? -64 : 64)
  const y = origin.y + (origin.y + bounds.height / 2 > (bounds.top + bounds.bottom) / 2 ? -48 : 48)
  return clampPetPosition({ x, y }, bounds)
}

export function petPopoverStyle(position, bounds, requestedWidth) {
  const width = Math.min(requestedWidth, bounds.right - bounds.left)
  const left = clamp(position.x + bounds.size - width, bounds.left, bounds.right - width) - position.x
  const above = position.y - bounds.top - POPOVER_GAP
  const below = bounds.bottom - position.y - bounds.height - POPOVER_GAP
  // A very large pet can fill a short viewport. Keep the menu usable over it.
  if (Math.max(above, below) < 64) return {
    width: `${width}px`,
    left: `${left}px`,
    top: `${bounds.top - position.y}px`,
    maxHeight: `${bounds.bottom - bounds.top}px`,
  }
  return {
    width: `${width}px`,
    left: `${left}px`,
    maxHeight: `${Math.max(0, above, below)}px`,
    [above >= below ? 'bottom' : 'top']: `calc(100% + ${POPOVER_GAP}px)`,
  }
}
