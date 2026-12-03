import test from 'node:test'
import assert from 'node:assert/strict'
import { captureGridPointerOffset, createPalettePointerController, nearestVerticalPalette } from '../../src/lib/calendarPalettePointer.js'

function browserFixture() {
  const view = new EventTarget(), handle = new EventTarget(), frames = new Map()
  let key = 0, capture = null
  view.innerHeight = 800
  view.scrollY = 0
  view.scrollBy = ({ top }) => { view.scrollY += top }
  view.requestAnimationFrame = callback => { frames.set(++key, callback); return key }
  view.cancelAnimationFrame = id => frames.delete(id)
  handle.setPointerCapture = id => { capture = id }
  handle.hasPointerCapture = id => capture === id
  handle.releasePointerCapture = () => { capture = null }
  const flush = () => {
    const callbacks = [...frames.values()]
    frames.clear()
    for (const callback of callbacks) callback()
  }
  const send = (type, props = {}, target = view) => {
    const event = Object.assign(new Event(type, { cancelable: true }), props)
    target.dispatchEvent(event)
    return event
  }
  const down = { button: 0, isPrimary: true, currentTarget: handle, pointerId: 1, clientX: 10, clientY: 20, preventDefault() {}, stopPropagation() {} }
  return { view, handle, frames, flush, send, down }
}

test('pointer moves, nested scrolling and wheel scrolling preview once with the latest point per frame', () => {
  const { view, frames, flush, send, down } = browserFixture()
  const previews = []
  let committed = 0, stopped = 0, autoScrolled = false
  const controller = createPalettePointerController({ canStart: () => true, onStop: () => stopped++, getView: () => view })
  const handlers = {
    autoScroll: () => { if (autoScrolled) return false; autoScrolled = true; view.scrollY += 16; return true },
    scrollPageOnWheel: true,
    move: (x, y) => previews.push([x, y, view.scrollY]),
    finish: () => committed++,
  }
  assert.equal(controller.start(down, handlers), true)
  assert.equal(controller.start(down, handlers), false)
  send('pointermove', { pointerId: 1, clientX: 12, clientY: 22 })
  assert.equal(frames.size, 0)
  send('pointermove', { pointerId: 1, clientX: 20, clientY: 32 })
  send('scroll')
  send('pointermove', { pointerId: 1, clientX: 30, clientY: 40 })
  const wheel = send('wheel', { deltaY: 1, deltaMode: 1 })
  assert.equal(wheel.defaultPrevented, true)
  assert.equal(frames.size, 1)
  assert.deepEqual(previews, [])
  flush()
  assert.deepEqual(previews, [[20, 20, 32]])

  send('pointermove', { pointerId: 1, clientX: 40, clientY: 45 })
  send('pointerup', { pointerId: 2, clientX: 80, clientY: 80 })
  assert.equal(controller.active, true)
  send('pointerup', { pointerId: 1, clientX: 50, clientY: 48 })
  flush()
  assert.deepEqual(previews, [[20, 20, 32], [40, 28, 32]])
  assert.deepEqual([committed, stopped, controller.active, frames.size], [1, 1, false, 0])
})

test('Escape and lost capture cancel scheduled edits and release the pointer', () => {
  const { view, handle, frames, flush, send, down } = browserFixture()
  let previews = 0, cancelled = 0, stopped = 0
  const controller = createPalettePointerController({ canStart: () => true, onStop: () => stopped++, getView: () => view })
  const handlers = { move: () => previews++, finish: () => assert.fail('cancel must never commit'), cancel: () => cancelled++ }
  assert.equal(controller.start(down, handlers), true)
  send('pointermove', { pointerId: 1, clientX: 66, clientY: 82 })
  assert.equal(send('keydown', { key: 'Escape' }).defaultPrevented, true)
  assert.equal(handle.hasPointerCapture(1), false)
  assert.equal(controller.start(down, handlers), true)
  send('pointermove', { pointerId: 1, clientX: 66, clientY: 82 })
  send('lostpointercapture', { pointerId: 1 }, handle)
  send('pointerup', { pointerId: 1, clientX: 66, clientY: 82 })
  flush()
  assert.deepEqual([previews, cancelled, stopped, controller.active, frames.size], [0, 2, 2, false, 0])
})

test('a single measurement accounts for scroll when snapping a pointer to grid cells', () => {
  const rect = { left: 10, top: 200, width: 892 }
  let measurements = 0
  const offset = captureGridPointerOffset({ getBoundingClientRect() { measurements++; return { ...rect } } }, { columns: 9, rowPitch: 100, gap: 8 })
  rect.top -= 100
  assert.deepEqual(offset(102, 3), { columns: 1, rows: 1 })
  assert.equal(measurements, 2) // origin plus one preview
  const palettes = [[0, 20], [30, 40], [55, 80]].map(([top, bottom]) => ({ getBoundingClientRect: () => ({ top, bottom }) }))
  assert.equal(nearestVerticalPalette(palettes, 47), palettes[1])
  assert.equal(nearestVerticalPalette(palettes, 72), palettes[2])
})
