import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { widgetGridSize, widgetGridStyle, resizedWidgetGrid, resolvedWidgetGrid, widgetGridRowCount, packWidgetGrid, moveWidgetGrid, normalizeDesktopWidgetPositions, resizeWidgetGridFromCells, fitWidgetResize } from '../../src/lib/calendarWidgetGrid.js'

test('missing grid sizes preserve legacy pixel and automatic dimensions without inferring a new layout', () => {
  assert.deepEqual(widgetGridSize({ cardWidth: 310, cardHeight: 230 }), { cardColumns: 0, cardRows: 0 })
  assert.deepEqual(widgetGridStyle({ cardWidth: 310, cardHeight: 230 }, 128), {})
})

test('saved sizes use bounded whole columns and rows, with a two-column graph minimum', () => {
  assert.deepEqual(widgetGridSize({ cardColumns: 2.3, cardRows: 4.8 }), { cardColumns: 2, cardRows: 5 })
  assert.deepEqual(widgetGridSize({ kind: 'MONTHLY_CUMULATIVE_CHART', cardColumns: 1, cardRows: 100 }), { cardColumns: 2, cardRows: 12 })
  assert.deepEqual(widgetGridSize({ cardColumns: 100, cardRows: -1 }), { cardColumns: 9, cardRows: 0 })
})

test('grid style scales width with its palette and height with the same dashboard row pitch', () => {
  assert.deepEqual(widgetGridStyle({ cardColumns: 9, cardRows: 2 }, 128), {
    '--calendar-widget-width': 'calc(100% + 0px)', '--calendar-widget-min-width': '0px', '--calendar-widget-height': '248px', '--calendar-widget-min-height': '0px',
  })
  assert.equal(widgetGridStyle({ cardRows: 2 }, 112)['--calendar-widget-height'], '216px')
})

test('pointer resizing snaps at cell boundaries rather than saving pixel deltas', () => {
  assert.deepEqual(resizedWidgetGrid({ width: 312, height: 248 }, 160, 128, 1432, 128), { cardColumns: 3, cardRows: 3 })
  assert.deepEqual(resizedWidgetGrid({ width: 312, height: 248 }, -9999, -9999, 1432, 128, true), { cardColumns: 2, cardRows: 1 })
  assert.deepEqual(resizedWidgetGrid({ width: 312, height: 248 }, 99999, 99999, 1432, 128), { cardColumns: 9, cardRows: 12 })
})

test('legacy and explicit sizes resolve to the same cells without changing their saved pixels', () => {
  const legacy = { kind: 'TOTAL', cardWidth: 247, cardHeight: 190 }, original = structuredClone(legacy)
  assert.deepEqual(resolvedWidgetGrid(legacy, 1432, 128), { cardColumns: 2, cardRows: 2 })
  assert.deepEqual(resolvedWidgetGrid({ ...legacy, cardColumns: 3, cardRows: 1 }, 1432, 128), { cardColumns: 3, cardRows: 1 })
  assert.deepEqual(resolvedWidgetGrid({ ...legacy, kind: 'MONTHLY_CUMULATIVE_CHART', cardWidth: 200 }, 1432, 128), { cardColumns: 2, cardRows: 2 })
  assert.deepEqual(legacy, original)
  assert.deepEqual(resolvedWidgetGrid({ kind: 'TOTAL' }, 0, 0), { cardColumns: 2, cardRows: 2 })
  assert.deepEqual(resolvedWidgetGrid(legacy, 500, 108), resolvedWidgetGrid(legacy, 1700, 148))
})

test('guides cover whole wrapped rows, including different heights and full-width mobile cards', () => {
  const frames = [{ cardColumns: 3, cardRows: 2 }, { cardColumns: 2, cardRows: 1 }, { cardColumns: 4, cardRows: 3 }, { cardColumns: 2, cardRows: 2 }]
  assert.equal(widgetGridRowCount(frames), 3)
  assert.equal(widgetGridRowCount(frames, true), 8)
  assert.equal(widgetGridRowCount([]), 0)
})

test('a 2x2 card occupies only its own cells and does not push an entire following row down', () => {
  const frames = Array.from({ length: 5 }, (_, index) => ({ cardColumns: 2, cardRows: index === 3 ? 2 : 1 }))
  const original = structuredClone(frames), cells = packWidgetGrid(frames)
  assert.deepEqual(cells, [{ x: 0, y: 0, w: 2, h: 1 }, { x: 2, y: 0, w: 2, h: 1 }, { x: 4, y: 0, w: 2, h: 1 }, { x: 6, y: 0, w: 2, h: 2 }, { x: 0, y: 1, w: 2, h: 1 }])
  assert.equal(widgetGridRowCount(frames), 2)
  const occupied = new Set()
  for (const cell of cells) for (let y = cell.y; y < cell.y + cell.h; y++) for (let x = cell.x; x < cell.x + cell.w; x++) {
    assert.equal(occupied.has(`${x}:${y}`), false)
    occupied.add(`${x}:${y}`)
  }
  assert.deepEqual(frames, original)
})

test('dragging into an empty column saves the snapped preview, not the nearest card order', () => {
  const frames = Array.from({ length: 5 }, (_, i) => ({ cardColumns: 2, cardRows: i === 3 ? 2 : 1 }))
  const initial = packWidgetGrid(frames), snapshot = structuredClone(initial)
  const preview = moveWidgetGrid(initial, 4, { x: 6, y: 1 })
  assert.deepEqual(preview[4], { x: 6, y: 2, w: 2, h: 1 }) // Only the tall card in the same columns supports it.
  assert.deepEqual(preview.slice(0, 4), initial.slice(0, 4))
  const anchors = normalizeDesktopWidgetPositions([...preview, null])
  assert.deepEqual(packWidgetGrid(frames, false, anchors), preview)
  assert.deepEqual(packWidgetGrid(frames, true, anchors), packWidgetGrid(frames, true))
  assert.deepEqual(initial, snapshot)
})

test('drag priority pushes a colliding card down and fills available space above in unrelated columns', () => {
  const frames = [{ cardColumns: 2, cardRows: 2 }, { cardColumns: 2, cardRows: 1 }, { cardColumns: 2, cardRows: 1 }]
  const initial = packWidgetGrid(frames)
  const moved = moveWidgetGrid(initial, 1, { x: 0, y: 0 })
  assert.deepEqual(moved, [{ x: 0, y: 1, w: 2, h: 2 }, { x: 0, y: 0, w: 2, h: 1 }, { x: 4, y: 0, w: 2, h: 1 }])
  assert.deepEqual(packWidgetGrid(frames, false, moved), moved)
  assert.equal(normalizeDesktopWidgetPositions([{ x: 9, y: 1 }, ...Array(5).fill(null)]), null)
  assert.equal(normalizeDesktopWidgetPositions([{ x: 0, y: 72 }, ...Array(5).fill(null)]), null)
})

test('resize patches never save untouched axes or content-driven minimums', () => {
  const visible = { w: 3, h: 5 }
  assert.deepEqual(resizeWidgetGridFromCells(visible, 1, 0, { minRows: 5 }), { cardColumns: 4 })
  assert.deepEqual(resizeWidgetGridFromCells(visible, 0, -1, { minRows: 5 }), {})
  assert.deepEqual(resizeWidgetGridFromCells(visible, 1, 1, { mobile: true, minRows: 5 }), { cardRows: 6 })
})

test('an exact card resize leaves neighbouring anchors unchanged and never copies an inferred size on a blocked axis', () => {
  const config = { kind: 'TOTAL', cardColumns: 0, cardRows: 1 }
  const original = { x: 0, y: 0, w: 2, h: 1 }
  const blockers = [{ x: 2, y: 0, w: 2, h: 1 }, { x: 0, y: 3, w: 2, h: 1 }]
  const change = fitWidgetResize(config, { cardColumns: 3, cardRows: 4 }, original, blockers)
  assert.deepEqual(change, { patch: { cardRows: 3 }, cell: { ...original, h: 3 } })
  const cells = packWidgetGrid([{ ...config, cardRows: 2 }, { cardColumns: 2, cardRows: 1 }], false, [original, blockers[1]])
  assert.deepEqual(cells[1], blockers[1])
})

test('only the conflicting widget is relocated when a saved anchor would be pushed beyond row 71', () => {
  const frames = [{ cardColumns: 2, cardRows: 3 }, { cardColumns: 3, cardRows: 2 }]
  const oldAnchors = [{ x: 0, y: 71 }, { x: 0, y: 71 }, ...Array(4).fill(null)]
  const cells = packWidgetGrid(frames, false, oldAnchors)
  assert.deepEqual(cells, [{ x: 0, y: 71, w: 2, h: 3 }, { x: 0, y: 0, w: 3, h: 2 }])
  const saved = normalizeDesktopWidgetPositions([...cells, ...Array(4).fill(null)])
  assert.deepEqual(packWidgetGrid(frames, false, saved), cells)
})

test('fragmented legacy anchors compact only when no legal slot is large enough', () => {
  const frames = Array.from({ length: 5 }, () => ({ cardColumns: 9, cardRows: 12 }))
  const anchors = [0, 20, 40, 60].map(y => ({ x: 0, y }))
  for (const last of [null, { x: 0, y: 71 }]) {
    const cells = packWidgetGrid(frames, false, [...anchors, last, null])
    assert.deepEqual(cells.map(({ y }) => y), [0, 12, 24, 36, 48])
    assert.ok(cells.every(({ w, h }) => w === 9 && h === 12))
    const saved = normalizeDesktopWidgetPositions([...cells, null])
    assert.deepEqual(packWidgetGrid(frames, false, saved), cells)
  }
})
