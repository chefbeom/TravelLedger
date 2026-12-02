import { widgetFrame } from './calendarDirectEditing.js'
import { firstAvailableGridRow, fitGridResize } from './gridFootprint.js'

export const WIDGET_GRID_COLUMNS = 9
export const WIDGET_GRID_MAX_ROWS = 12
export const WIDGET_GRID_GAP = 8
const WIDGET_SLOT_COUNT = 6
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
    || !Number.isInteger(position.y) || position.y < 0 || position.y >= WIDGET_SLOT_COUNT * WIDGET_GRID_MAX_ROWS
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
  if (!mobile) {
    const columnBottoms = Array(WIDGET_GRID_COLUMNS).fill(0)
    const anchored = []
    const ordered = sizes.map((size, index) => ({ ...size, index, position: positions[index] })).filter(item => item.position)
      .sort((a, b) => a.position.y - b.position.y || Number(b.index === movingIndex) - Number(a.index === movingIndex) || a.position.x - b.position.x || a.index - b.index)
    for (const { index, w, h, position } of ordered) {
      const x = Math.max(0, Math.min(WIDGET_GRID_COLUMNS - w, position.x))
      // Only an explicit move compacts rows. When reading anchors or resizing
      // a card, restore the exact rectangle and repair only old collisions.
      const y = movingIndex >= 0 ? Math.max(...columnBottoms.slice(x, x + w)) : firstAvailableGridRow({ x, y: position.y, w, h }, anchored)
      reserve(index, x, y, w, h)
      anchored.push(cells[index])
      columnBottoms.fill(y + h, x, x + w)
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
  sizes.forEach(({ w, h }, index) => {
    if (cells[index]) return
    const { x, y } = firstFree(w, h)
    reserve(index, x, y, w, h)
  })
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
  return Math.max(0, ...packWidgetGrid(frames, mobile).map(frame => frame.y + frame.h))
}
