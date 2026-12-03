export function gridRectanglesOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
}

// Half-open rectangles: touching edges are legal. Every iteration moves below
// at least one blocker, so a legacy collision cannot produce an endless scan.
function firstAvailableGridRow(rect, occupied) {
  let y = rect.y
  while (true) {
    const proposed = { ...rect, y }
    let next = y
    for (const other of occupied) if (gridRectanglesOverlap(proposed, other)) next = Math.max(next, other.y + other.h)
    if (next === y) return y
    y = next
  }
}

// Preserve valid anchors. If a collision would exceed the saved range,
// try unused rows from the top. Compact only when the available space is too
// fragmented for the incoming rectangle. Both calendar grids can hold all
// their maximum-size items in a compact stack within the saved limits.
export function restoreGridAnchors(ordered, columns, maxStartRow) {
  const placed = []
  for (const rect of ordered) {
    let y = firstAvailableGridRow(rect, placed)
    if (y > maxStartRow) y = firstAvailableGridRow({ ...rect, y: 0 }, placed)
    if (y > maxStartRow) return compactGridColumns(ordered, columns)
    placed.push({ ...rect, y })
  }
  return placed
}

// A move compacts from the top in the specified order without changing any
// item's size or columns. Reading/repairing saved anchors uses a different rule.
export function compactGridColumns(ordered, columns) {
  const bottoms = Array(columns).fill(0)
  return ordered.map(rect => {
    const end = rect.x + rect.w
    let y = 0
    for (let x = rect.x; x < end; x++) y = Math.max(y, bottoms[x])
    bottoms.fill(y + rect.h, rect.x, end)
    return { ...rect, y }
  })
}

export function occupiedGridRows(rectangles) {
  let rows = 0
  for (const rect of rectangles) rows = Math.max(rows, rect.y + rect.h)
  return rows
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
