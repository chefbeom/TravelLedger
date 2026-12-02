export function gridRectanglesOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

// Half-open rectangles: touching edges are legal. Every iteration moves below
// at least one blocker, so a legacy collision cannot produce an endless scan.
export function firstAvailableGridRow(rect, occupied) {
  let y = rect.y
  while (true) {
    const proposed = { ...rect, y }
    let next = y
    for (const other of occupied) if (gridRectanglesOverlap(proposed, other)) next = Math.max(next, other.y + other.h)
    if (next === y) return y
    y = next
  }
}

// Keep the top-left anchor. Shrink first so a narrower rectangle can make use
// of free rows (and vice versa). Width gets priority on a diagonal expansion.
export function fitGridResize(before, size, occupied, columns) {
  const w = Math.min(size.w, columns - before.x)
  const h = size.h
  const fitted = { ...before, w: Math.min(before.w, w), h: Math.min(before.h, h) }
  while (fitted.w < w && !occupied.some(other => gridRectanglesOverlap({ ...fitted, w: fitted.w + 1 }, other))) fitted.w++
  while (fitted.h < h && !occupied.some(other => gridRectanglesOverlap({ ...fitted, h: fitted.h + 1 }, other))) fitted.h++
  return fitted
}
