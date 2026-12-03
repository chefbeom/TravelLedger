import test from 'node:test'
import assert from 'node:assert/strict'
import { clonePersonalization, personalizationChanged, moveDesktopCalendarPanel, projectDesktopCalendarPanels, resizeDesktopCalendarPanel, orderedMobilePanels, reorderMobilePanels, reorderMobileWidgets, remapMobileWidgets } from '../../src/lib/calendarPersonalization.js'

const panels = [
  { id: 'aggregate', x: 0, y: 0, w: 9, h: 2 },
  { id: 'calendar', x: 0, y: 2, w: 6, h: 6 },
  { id: 'quick-entry', x: 6, y: 2, w: 3, h: 6 },
  { id: 'sheet', x: 0, y: 8, w: 9, h: 3 },
]
test('draft edits do not mutate the committed settings and detect a reverted change', () => {
  const saved = { preferences: { highlightMode: 'net' }, layout: panels, widgets: [{ title: '집계' }] }
  const draft = clonePersonalization(saved)
  assert.equal(personalizationChanged(saved, draft), false)
  draft.widgets[0].title = '다른 집계'
  assert.equal(saved.widgets[0].title, '집계')
  assert.equal(personalizationChanged(saved, draft), true)
  draft.widgets[0].title = '집계'
  assert.equal(personalizationChanged(saved, draft), false)
})
test('mobile order is independent of desktop geometry and keeps hidden panel slots', () => {
  const original = structuredClone(panels)
  const moved = reorderMobilePanels(panels, ['calendar', 'aggregate', 'quick-entry'])
  assert.deepEqual(orderedMobilePanels(moved).map(panel => panel.id), ['calendar', 'aggregate', 'quick-entry', 'sheet'])
  assert.deepEqual(moved.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })), original)
  assert.deepEqual(panels, original)
  assert.deepEqual(reorderMobilePanels(panels, ['aggregate', 'calendar', 'quick-entry']), original)
  assert.deepEqual(reorderMobilePanels(panels, ['aggregate', 'aggregate']), original)
})
test('mobile widget order keeps hidden slots and follows widgets across a desktop reorder', () => {
  assert.deepEqual(reorderMobileWidgets(null, [2, 0, 3]), [2, 1, 0, 3, 4, 5])
  const before = ['a', 'b', 'c', 'd', 'e', 'f'], after = ['b', 'a', 'c', 'd', 'e', 'f']
  assert.deepEqual(remapMobileWidgets(before, after, [2, 1, 0, 3, 4, 5], [2, 4, 0, 0, 0, 0]), {
    order: [2, 0, 1, 3, 4, 5], rows: [4, 2, 0, 0, 0, 0],
  })
})
test('a legacy layout repairs collisions without changing any panel dimensions', () => {
  const draft = panels.map(panel => panel.id === 'calendar' ? { ...panel, w: 9 } : panel)
  const packed = projectDesktopCalendarPanels(draft)
  assert.equal(panels[1].w, 6)
  assert.deepEqual(packed.map(panel => panel.id), panels.map(panel => panel.id))
  assert.deepEqual(packed.map(({ w, h }) => [w, h]), draft.map(({ w, h }) => [w, h]))
  const occupied = new Set()
  for (const { x, y, w, h } of packed) {
    assert.ok(x >= 0 && x + w <= 9)
    for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
      const key = `${col}:${row}`
      assert.equal(occupied.has(key), false)
      occupied.add(key)
    }
  }
})
test('desktop projection closes saved blank rows without shifting columns or writing settings', () => {
  const custom = panels.map(panel => ({ ...panel, y: panel.y + 15 }))
  assert.deepEqual(projectDesktopCalendarPanels(custom), panels)
  assert.equal(custom[0].y, 15)
})
test('resizing only consumes free cells and does not pull neighbours in when shrinking or reloading', () => {
  assert.equal(resizeDesktopCalendarPanel(panels, 'calendar', { w: 7, h: 7 }), null)
  const resized = resizeDesktopCalendarPanel(panels, 'calendar', { w: 6, h: 4 })
  assert.deepEqual(resized.map(({ x, y, w, h }) => [x, y, w, h]), [[0, 0, 9, 2], [0, 2, 6, 4], [6, 2, 3, 6], [0, 8, 9, 3]])
  assert.deepEqual(projectDesktopCalendarPanels(JSON.parse(JSON.stringify(resized))), resized)
  assert.equal(panels[1].h, 6)
  const fits = resizeDesktopCalendarPanel(resized, 'calendar', { w: 8, h: 9 })
  assert.deepEqual(fits[1], { ...panels[1], desktopSlotPinned: true })
})
test('each palette rises as far as its own columns allow without passing another palette', () => {
  const saved = [
    { id: 'aggregate', x: 0, y: 0, w: 4, h: 2 },
    { id: 'calendar', x: 0, y: 4, w: 6, h: 6 },
    { id: 'quick-entry', x: 6, y: 4, w: 3, h: 6 },
    { id: 'sheet', x: 0, y: 11, w: 9, h: 3 },
  ]
  const original = structuredClone(saved)
  const projected = projectDesktopCalendarPanels(saved)
  assert.deepEqual(projected.map(panel => panel.h), [2, 6, 6, 3])
  assert.deepEqual(projected.map(panel => panel.y), [0, 2, 0, 8])
  assert.deepEqual(saved, original)
})
test('dropping a full-width palette uses the same rows for the preview and the saved rectangles', () => {
  const saved = panels.map(panel => panel.id === 'aggregate' ? { ...panel, mobileOrder: 0, mobileHeight: 9 } : panel)
  const display = projectDesktopCalendarPanels(saved)
  const moved = moveDesktopCalendarPanel(display, 'aggregate', { x: 0, y: 150 })
  const visual = projectDesktopCalendarPanels(moved)
  assert.deepEqual(moved[0], { ...saved[0], y: 9 })
  assert.equal(moved[2].h, 6)
  assert.deepEqual(visual.map(panel => panel.y), [9, 0, 0, 6])
  assert.equal(moveDesktopCalendarPanel(display, 'aggregate', { x: 0, y: 0 }), null)
  assert.equal(moveDesktopCalendarPanel(visual, 'aggregate', { x: 0, y: 100 }), null)
})

test('a narrow palette can drop directly under the calendar even while the right column extends lower', () => {
  const saved = [
    { id: 'aggregate', x: 0, y: 0, w: 4, h: 2 },
    { id: 'calendar', x: 0, y: 4, w: 6, h: 6 },
    { id: 'quick-entry', x: 6, y: 4, w: 3, h: 12 },
  ]
  const display = projectDesktopCalendarPanels(saved)
  const moved = moveDesktopCalendarPanel(display, 'aggregate', { x: 0, y: 8 })
  assert.deepEqual(moved.map(panel => panel.y), [6, 0, 0])
  assert.deepEqual(projectDesktopCalendarPanels(moved), moved)
})

test('anchored palettes that collide at row 200 can still be resized and saved without moving the valid anchor', () => {
  const saved = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1, desktopSlotPinned: true },
    { id: 'calendar', x: 0, y: 200, w: 6, h: 4, desktopSlotPinned: true },
    { id: 'quick-entry', x: 0, y: 200, w: 3, h: 4, desktopSlotPinned: true },
  ]
  const display = projectDesktopCalendarPanels(saved)
  assert.deepEqual(display, [saved[0], saved[1], { ...saved[2], y: 1 }])
  assert.equal(saved[2].y, 200)
  const resized = resizeDesktopCalendarPanel(display, 'quick-entry', { w: 3, h: 3 })
  assert.deepEqual(resized, [saved[0], saved[1], { ...saved[2], y: 1, h: 3 }])
  assert.deepEqual(projectDesktopCalendarPanels(resized), resized)
})
