import test from 'node:test'
import assert from 'node:assert/strict'
import { nextPetWalk, petPopoverStyle, petViewportBounds, resolvePetPosition } from '../../src/lib/petViewport.js'

test('a new or reset pet defaults to the bottom-right of the viewport, not (0, 0)', () => {
  const bounds = petViewportBounds({ left: 0, top: 0, width: 1440, height: 900 }, 100)
  assert.deepEqual(resolvePetPosition({ x: null, y: null }, bounds), { x: 1328, y: 774 })
  assert.deepEqual(resolvePetPosition({ x: 240, y: 300 }, bounds), { x: 240, y: 300 })
})

test('a compact viewport fits a large pet between navigation and the bottom actions without changing its saved point', () => {
  const saved = { x: 840, y: 670 }
  const bounds = petViewportBounds({ left: 35, top: 25, topInset: 150, width: 320, height: 450 }, 300)
  const current = resolvePetPosition(saved, bounds)
  assert.ok(bounds.size < 300)
  assert.ok(current.x >= 35 && current.x + bounds.size <= 355)
  assert.ok(current.y >= 175 && current.y + bounds.height <= 419)
  assert.deepEqual(saved, { x: 840, y: 670 })
})

test('a walk blocked by the bottom-right edge steps back into the viewport', () => {
  const bounds = petViewportBounds({ left: 0, top: 0, width: 390, height: 844 }, 100)
  const start = resolvePetPosition(null, bounds)
  const next = nextPetWalk(start, bounds, () => 0.99)
  assert.ok(next.x < start.x)
  assert.ok(next.y < start.y)
  assert.deepEqual(next, resolvePetPosition(next, bounds))
})

test('the popup chooses the available side and stays reachable on a short screen', () => {
  const bounds = petViewportBounds({ left: 0, top: 0, width: 390, height: 844 }, 100)
  const upperLeft = resolvePetPosition({ x: 0, y: 0 }, bounds)
  assert.equal(petPopoverStyle(upperLeft, bounds, 255).left, '0px')
  assert.ok(petPopoverStyle(upperLeft, bounds, 255).top)
  assert.ok(petPopoverStyle(resolvePetPosition(null, bounds), bounds, 255).bottom)

  const short = petViewportBounds({ left: 0, top: 0, topInset: 100, width: 320, height: 340 }, 300)
  const fallback = petPopoverStyle(resolvePetPosition(null, short), short, 148)
  assert.ok(parseFloat(fallback.maxHeight) >= 110)
})
