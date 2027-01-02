import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveLayoutMode, MOBILE_LAYOUT_QUERY } from '../../src/lib/responsiveLayout.js'
import { getTravelMapUsableRect } from '../../src/lib/travelMapViewport.js'

test('automatic mode follows the viewport while explicit preferences remain respected', () => {
  assert.equal(resolveLayoutMode(null, true), 'mobile')
  assert.equal(resolveLayoutMode(null, false), 'desktop')
  assert.equal(resolveLayoutMode('desktop', true), 'desktop')
  assert.equal(resolveLayoutMode('mobile', false), 'mobile')
  assert.match(MOBILE_LAYOUT_QUERY, /pointer: coarse/)
})
test('map fit ignores overlays outside the canvas and reserves a bottom preview', () => {
  assert.deepEqual(getTravelMapUsableRect(390, 640, [
    { left: 0, top: -150, right: 390, bottom: 0 },
    { left: 0, top: 450, right: 390, bottom: 640 },
  ]), { left: 0, top: 0, right: 390, bottom: 450 })
})
test('map fit reserves both desktop preview and floating controls', () => {
  assert.deepEqual(getTravelMapUsableRect(1440, 900, [
    { left: 0, top: 150, right: 330, bottom: 750 },
    { left: 1100, top: 200, right: 1440, bottom: 700 },
  ]), { left: 330, top: 0, right: 1100, bottom: 900 })
})
test('a wide enough gap is preferred over a larger narrow one, and the largest is kept when none is wide enough', () => {
  const overlays = [
    { left: 146, top: 160, right: 390, bottom: 233 },
    { left: 0, top: 98, right: 390, bottom: 172 },
    { left: 0, top: 0, right: 390, bottom: 98 },
    { left: 0, top: 261, right: 390, bottom: 440 },
  ]
  assert.deepEqual(getTravelMapUsableRect(390, 440, overlays), { left: 0, top: 172, right: 146, bottom: 261 })
  assert.deepEqual(getTravelMapUsableRect(390, 440, overlays, 274), { left: 0, top: 233, right: 390, bottom: 261 })
  assert.deepEqual(getTravelMapUsableRect(390, 440, overlays, 500), { left: 0, top: 172, right: 146, bottom: 261 })
})
