import { widgetFrame } from './calendarDirectEditing.js'
import { compactGridColumns, fitGridResize, occupiedGridRows, restoreGridAnchors } from './gridFootprint.js'

export const WIDGET_GRID_COLUMNS = 9
export const WIDGET_GRID_MAX_ROWS = 12
export const WIDGET_GRID_GAP = 8
const WIDGET_SLOT_COUNT = 6
const WIDGET_MAX_START_ROW = WIDGET_SLOT_COUNT * WIDGET_GRID_MAX_ROWS - 1
// Legacy pixel dimensions have no device-independent grid coordinates. Resolve
// them against one reference canvas instead of the current device width.
const LEGACY_REFERENCE_WIDTH = 1400
const LEGACY_REFERENCE_ROW_HEIGHT = 112

const dimension = (value, min, max) => Number.isFinite(Number(value)) && Number(value) > 0 ? Math.max(min, Math.min(max, Math.round(Number(value)))) : 0

// Zero means the optional grid override is absent: keep older pixel/automatic settings intact.
export function widgetGridSize(config = {}) {
  return {
    cardColumns: dimension(config.cardColumns, config.kind === 'MONTHLY_CUMULATIVE_CHART' ? 2 : 1, WIDGET_GRID_COLUMNS),
    cardRows: dimension(config.cardRows, 1, WIDGET_GRID_MAX_ROWS),
  }
}

export function widgetGridStyle(config, rowHeight) {
  const { cardColumns, cardRows } = widgetGridSize(config)
  return {
    ...(cardColumns ? { '--calendar-widget-width': `calc(${cardColumns * 100 / WIDGET_GRID_COLUMNS}% + ${WIDGET_GRID_GAP * cardColumns / WIDGET_GRID_COLUMNS - WIDGET_GRID_GAP}px)`, '--calendar-widget-min-width': '0px' } : {}),
    ...(cardRows ? { '--calendar-widget-height': `${cardRows * rowHeight - WIDGET_GRID_GAP}px`, '--calendar-widget-min-height': '0px' } : {}),
  }
}

export function resizedWidgetGrid(origin, dx, dy, availableWidth, rowHeight, chart = false) {
  const columnPitch = (Math.max(1, availableWidth) + WIDGET_GRID_GAP) / WIDGET_GRID_COLUMNS
  return widgetGridSize({
    kind: chart ? 'MONTHLY_CUMULATIVE_CHART' : 'TOTAL',
    cardColumns: Math.max(1, Math.round((origin.width + dx + WIDGET_GRID_GAP) / columnPitch)),
    cardRows: Math.max(1, Math.round((origin.height + dy + WIDGET_GRID_GAP) / Math.max(1, rowHeight))),
  })
}
// Legacy pixels remain stored, but their rendered frame must obey the very same
// cells as explicitly configured cards. Reading never migrates account data.
export function resolvedWidgetGrid(config) {
  const saved = widgetGridSize(config), legacy = widgetFrame(config)
  const width = legacy.cardWidth || (config.kind === 'MONTHLY_CUMULATIVE_CHART'
    ? 480 + Math.max(0, (Number(config.layoutW) || 2) - 2) * 120
    : { SMALL: 240, MEDIUM: 260, LARGE: 360 }[config.displaySize] || 260)
  const inferred = resizedWidgetGrid({ width, height: legacy.cardHeight || 160 }, 0, 0,
    LEGACY_REFERENCE_WIDTH, LEGACY_REFERENCE_ROW_HEIGHT,
    config.kind === 'MONTHLY_CUMULATIVE_CHART')
  return { cardColumns: saved.cardColumns || inferred.cardColumns, cardRows: saved.cardRows || inferred.cardRows }
}

// Optional desktop anchors are indexed by widget slot, not by visual order.
// Legacy accounts retain their original automatic packing until the first move.
export function normalizeDesktopWidgetPositions(value) {
  if (!Array.isArray(value) || value.length !== WIDGET_SLOT_COUNT || value.some(position => position !== null && (
    !Number.isInteger(position?.x) || position.x < 0 || position.x >= WIDGET_GRID_COLUMNS
    || !Number.isInteger(position.y) || position.y < 0 || position.y > WIDGET_MAX_START_ROW
  ))) return null
  return value.some(Boolean) ? value.map(position => position && { x: position.x, y: position.y }) : null
}

export function packWidgetGrid(frames, mobile = false, positions = [], movingIndex = -1) {
  const occupied = new Set()
  const cells = new Array(frames.length)
  const sizes = frames.map(frame => {
    const size = widgetGridSize(frame)
    return { w: mobile ? WIDGET_GRID_COLUMNS : size.cardColumns || 1, h: size.cardRows || 1 }
  })
  const reserve = (index, x, y, w, h) => {
    cells[index] = { x, y, w, h }
    for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) occupied.add(row * WIDGET_GRID_COLUMNS + column)
  }
  const withAnchors = !mobile && positions.some(Boolean)
  let anchoredOrder = []
  if (withAnchors) {
    const ordered = sizes.flatMap(({ w, h }, index) => {
      const position = positions[index]
      return position ? [{ index, w, h, x: Math.max(0, Math.min(WIDGET_GRID_COLUMNS - w, position.x)), y: position.y, oldX: position.x }] : []
    }).sort((a, b) => a.y - b.y || Number(b.index === movingIndex) - Number(a.index === movingIndex) || a.oldX - b.oldX || a.index - b.index)
    anchoredOrder = ordered
    // Only an explicit move compacts rows. Read mode repairs anchors without
    // repositioning unrelated cards, just like the surrounding palette grid.
    const placed = movingIndex >= 0 ? compactGridColumns(ordered, WIDGET_GRID_COLUMNS) : restoreGridAnchors(ordered, WIDGET_GRID_COLUMNS, WIDGET_MAX_START_ROW)
    for (const { index, x, y, w, h } of placed) {
      reserve(index, x, y, w, h)
    }
  }
  function firstFree(w, h) {
    for (let y = 0; ; y++) {
      nextColumn: for (let x = 0; x <= WIDGET_GRID_COLUMNS - w; x++) {
        for (let row = y; row < y + h; row++) for (let column = x; column < x + w; column++) {
          if (occupied.has(row * WIDGET_GRID_COLUMNS + column)) continue nextColumn
        }
        return { x, y }
      }
    }
  }
  for (const [index, { w, h }] of sizes.entries()) {
    if (cells[index]) continue
    const { x, y } = firstFree(w, h)
    if (withAnchors && y > WIDGET_MAX_START_ROW) {
      // A new, unanchored widget may not fit between otherwise valid slots.
      // Compact as a last resort instead of saving an out-of-range position.
      const free = sizes.flatMap((size, slot) => positions[slot] ? [] : [{ ...size, index: slot, x: cells[slot]?.x ?? 0 }])
      for (const cell of compactGridColumns([...anchoredOrder, ...free], WIDGET_GRID_COLUMNS)) {
        cells[cell.index] = { x: cell.x, y: cell.y, w: cell.w, h: cell.h }
      }
      return cells
    }
    reserve(index, x, y, w, h)
  }
  return cells
}

export function moveWidgetGrid(cells, index, target, swapIndex = -1) {
  if (!cells[index] || (cells[index].x === target.x && cells[index].y === target.y)) return cells
  const positions = cells.map((cell, i) => i === index ? target : i === swapIndex ? cells[index] : cell)
  return packWidgetGrid(cells.map(({ w, h }) => ({ cardColumns: w, cardRows: h })), false, positions, index)
}

export function resizeWidgetGridFromCells(frame, columnDelta, rowDelta, { mobile = false, chart = false, minRows = 1 } = {}) {
  const w = Math.max(chart ? 2 : 1, Math.min(WIDGET_GRID_COLUMNS, frame.w + columnDelta))
  const h = Math.max(minRows, Math.min(WIDGET_GRID_MAX_ROWS, frame.h + rowDelta))
  return {
    ...(!mobile && columnDelta !== 0 && w !== frame.w ? { cardColumns: w } : {}),
    ...(rowDelta !== 0 && h !== frame.h ? { cardRows: h } : {}),
  }
}

export function fitWidgetResize(config, patch, before, occupied) {
  const wanted = resolvedWidgetGrid({ ...config, ...patch })
  const cell = fitGridResize(before, { w: wanted.cardColumns, h: wanted.cardRows }, occupied, WIDGET_GRID_COLUMNS)
  const applied = { ...patch }
  for (const [axis, field] of [['w', 'cardColumns'], ['h', 'cardRows']]) {
    if (cell[axis] === wanted[field]) continue
    delete applied[field]
    if (resolvedWidgetGrid({ ...config, ...applied })[field] !== cell[axis]) applied[field] = cell[axis]
  }
  return { patch: applied, cell }
}

export function widgetGridRowCount(frames, mobile = false) {
  return occupiedGridRows(packWidgetGrid(frames, mobile))
}
