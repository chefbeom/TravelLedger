import test from 'node:test'
import assert from 'node:assert/strict'
import { clonePersonalization, personalizationChanged, moveDesktopCalendarPanel, projectDesktopCalendarPanels, resizeCalendarPanelFromGesture, orderedMobilePanels, reorderMobilePanels, reorderMobileWidgets, remapMobileWidgets } from '../../src/lib/calendarPersonalization.js'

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
test('a resized layout compacts collisions without changing the source or hiding panels', () => {
  const draft = panels.map(panel => panel.id === 'calendar' ? { ...panel, w: 9 } : panel)
  const packed = projectDesktopCalendarPanels(draft)
  assert.equal(panels[1].w, 6)
  assert.deepEqual(packed.map(panel => panel.id), panels.map(panel => panel.id))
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
test('responsive presentation can exceed the saved 12-row limit without mutating it', () => {
  const projected = panels.map(panel => panel.id === 'aggregate' ? { ...panel, h: 15 } : panel)
  const packed = projectDesktopCalendarPanels(panels, projected)
  assert.equal(packed.find(panel => panel.id === 'aggregate').h, 15)
  assert.equal(packed.find(panel => panel.id === 'calendar').y, 15)
  assert.equal(panels.find(panel => panel.id === 'aggregate').h, 2)
})
test('resizing does not copy a fitted height on a width-only gesture, but saves an explicitly chosen height', () => {
  const saved = { ...panels[2], mobileOrder: 1, mobileHeight: 9 }
  const displayed = { x: 6, y: 5, w: 3, h: 8 }
  assert.equal(resizeCalendarPanelFromGesture(saved, displayed, { ...displayed, y: 6 }), null)
  assert.deepEqual(resizeCalendarPanelFromGesture(saved, displayed, { w: 2, h: displayed.h }), { ...saved, w: 2 })
  assert.deepEqual(resizeCalendarPanelFromGesture(saved, displayed, { w: 3, h: 9 }), { ...saved, h: 9 })
  assert.equal(resizeCalendarPanelFromGesture(saved, displayed, displayed), null)
  assert.equal(resizeCalendarPanelFromGesture(saved, displayed, { ...displayed, h: undefined }), null)
  assert.equal(saved.y, 2)
  assert.equal(saved.h, 6)
})
test('each palette rises as far as its own columns allow without passing another palette', () => {
  const saved = [
    { id: 'aggregate', x: 0, y: 0, w: 4, h: 2 },
    { id: 'calendar', x: 0, y: 4, w: 6, h: 6 },
    { id: 'quick-entry', x: 6, y: 4, w: 3, h: 6 },
    { id: 'sheet', x: 0, y: 11, w: 9, h: 3 },
  ]
  const original = structuredClone(saved)
  const display = saved.map(panel => ({ ...panel, h: panel.h + (panel.id === 'aggregate' || panel.id === 'quick-entry' ? 2 : 0) }))
  const projected = projectDesktopCalendarPanels(saved, display)
  assert.deepEqual(projected.map(panel => panel.y), [0, 4, 0, 10])
  assert.deepEqual(projected.map(panel => panel.h), [4, 6, 8, 3])
  assert.deepEqual(projectDesktopCalendarPanels(saved).map(panel => panel.y), [0, 2, 0, 8])
  assert.deepEqual(saved, original)
})
test('dropping a full-width palette below the calendar uses display rows but saves logical heights', () => {
  const saved = panels.map(panel => panel.id === 'aggregate' ? { ...panel, mobileOrder: 0, mobileHeight: 9 } : panel)
  const display = projectDesktopCalendarPanels(saved, saved.map(panel => ({ ...panel, h: panel.id === 'quick-entry' ? 9 : panel.h })))
  const moved = moveDesktopCalendarPanel(saved, display, 'aggregate', { x: 0, y: 150 })
  const visual = projectDesktopCalendarPanels(moved, display)
  assert.deepEqual(moved[0], { ...saved[0], y: 9 })
  assert.equal(moved[2].h, 6)
  assert.equal(visual[0].y, 12)
  assert.deepEqual(visual.map(panel => panel.y), [12, 0, 0, 9])
  assert.equal(moveDesktopCalendarPanel(saved, display, 'aggregate', { x: 0, y: 0 }), null)
  assert.equal(moveDesktopCalendarPanel(moved, visual, 'aggregate', { x: 0, y: 100 }), null)
})

test('a narrow palette can drop directly under the calendar even while the right column extends lower', () => {
  const saved = [
    { id: 'aggregate', x: 0, y: 0, w: 4, h: 2 },
    { id: 'calendar', x: 0, y: 4, w: 6, h: 6 },
    { id: 'quick-entry', x: 6, y: 4, w: 3, h: 12 },
  ]
  const display = projectDesktopCalendarPanels(saved)
  const moved = moveDesktopCalendarPanel(saved, display, 'aggregate', { x: 0, y: 8 })
  assert.deepEqual(moved.map(panel => panel.y), [6, 0, 0])
  assert.deepEqual(projectDesktopCalendarPanels(moved), moved)
})
