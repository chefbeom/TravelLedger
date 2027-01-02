import test from 'node:test'
import assert from 'node:assert/strict'
import { orientationExifSegment, orientationOnlyExif } from '../../e2e/fixtures/travelMock.js'
import { buildOrientationExifSegment } from '../../src/lib/imageOrientation.js'
import { extractPhotoMetadata } from '../../src/lib/photoMetadata.js'
import {
  SHRINK_MAX_SIDE,
  isShrinkablePhoto,
  readUprightExif,
  replaceExif,
  shrinkPhotoForUpload,
  shrunkPhotoSize,
} from '../../src/lib/photoShrink.js'

const MB = 1024 * 1024
const SHOT = { orientation: 6, lat: 34.9671, lon: 135.7727, dateTime: '2026:10:02 10:05:00' }
const SOI = [0xff, 0xd8]
// JFIF header, then a scan that is only as long as the test needs.
const JFIF = [0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]
const jpegBytes = (size, ...segments) => {
  const head = [...SOI, ...segments.flatMap((segment) => [...segment]), 0xff, 0xda, 0x00, 0x02]
  const bytes = new Uint8Array(Math.max(size, head.length + 2))
  bytes.set(head)
  bytes.set([0xff, 0xd9], bytes.length - 2)
  return bytes
}
const camera = (size, segments = [orientationExifSegment(SHOT)], options = {}) =>
  new File([jpegBytes(size, ...segments)], options.name || 'IMG_0001.JPG', { type: options.type ?? 'image/jpeg', lastModified: 1_790_000_000_000 })

// Stands in for the browser's decoder and canvas.
function opener({ width = 3024, height = 4032, size = 900_000, render } = {}) {
  const calls = []
  const open = async () => ({
    width,
    height,
    close() { open.closed += 1 },
    render: async (options) => {
      calls.push(options)
      return render ? render(options) : new Blob([jpegBytes(size, JFIF)], { type: options.type })
    },
  })
  return Object.assign(open, { calls, closed: 0 })
}
// The metadata reader needs a browser to read a File, but takes bytes anywhere.
const readDetails = async (file) => extractPhotoMetadata(new Uint8Array(await file.arrayBuffer()), { reverseGeocode: false })

test('only large JPEG photos are made smaller', () => {
  assert.equal(isShrinkablePhoto({ type: 'image/jpeg', size: 4 * MB }), true)
  assert.equal(isShrinkablePhoto({ type: 'image/jpeg', size: MB }), false)
  for (const type of ['image/gif', 'image/png', 'image/webp', 'image/bmp', 'video/mp4', 'application/gpx+xml', '']) {
    assert.equal(isShrinkablePhoto({ type, size: 8 * MB }), false, type)
  }
  assert.equal(isShrinkablePhoto(null), false)
})

test('the long side is limited and nothing is enlarged', () => {
  assert.deepEqual(shrunkPhotoSize(3024, 4032), { width: 1920, height: SHRINK_MAX_SIDE })
  assert.deepEqual(shrunkPhotoSize(8000, 2000), { width: SHRINK_MAX_SIDE, height: 640 })
  assert.deepEqual(shrunkPhotoSize(1200, 900), { width: 1200, height: 900 })
  assert.deepEqual(shrunkPhotoSize(40000, 2), { width: SHRINK_MAX_SIDE, height: 1 })
})

test('the smaller photo keeps its name, capture date and position, and says it is upright', async () => {
  const file = camera(5 * MB)
  const open = opener()
  const shrunk = await shrinkPhotoForUpload(file, { open, readDetails })
  assert.notEqual(shrunk, file)
  assert.ok(shrunk.size < MB)
  assert.equal(shrunk.name, file.name)
  assert.equal(shrunk.type, 'image/jpeg')
  assert.equal(shrunk.lastModified, file.lastModified)
  assert.deepEqual(open.calls.map(({ width, height, type }) => ({ width, height, type })), [{ width: 1920, height: 2560, type: 'image/jpeg' }])
  assert.equal(open.closed, 1)

  const kept = await readDetails(shrunk)
  assert.deepEqual(kept, await readDetails(file))
  assert.equal(kept.date, '2026-10-02')
  assert.equal(kept.time, '10:05')
  assert.ok(Math.abs(kept.latitude - SHOT.lat) < 1e-4)
  const bytes = new Uint8Array(await shrunk.arrayBuffer())
  assert.deepEqual([...bytes.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe1])
  assert.equal(new DataView(bytes.buffer).getUint16(2 + 10 + 18, true), 1)
})

test('a photo without capture details is still made smaller', async () => {
  const shrunk = await shrinkPhotoForUpload(camera(5 * MB, [JFIF]), { open: opener(), readDetails })
  assert.ok(shrunk.size < MB)
  assert.equal(readUprightExif(new Uint8Array(await shrunk.arrayBuffer())), null)
})

test('the original is used whenever the smaller copy is not clearly better', async () => {
  const file = camera(5 * MB)
  const same = async (options, source = file) => assert.equal(await shrinkPhotoForUpload(source, { readDetails, ...options }), source)
  await same({ open: opener({ size: 5 * MB }) })
  await same({ open: opener({ size: 6 * MB }) })
  await same({ open: async () => { throw new Error('cannot decode') } })
  await same({ open: opener({ render: async () => { throw new Error('out of memory') } }) })
  await same({ open: opener({ render: async () => null }) })
  await same({ open: opener({ render: async () => new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]) }) })
  // The details of the copy do not match.
  let reads = 0
  await same({ open: opener(), readDetails: async () => ({ date: `2026-10-0${++reads}` }) })
  await same({ open: opener(), readDetails: async () => { throw new Error('unreadable') } })
})

test('files that are never made smaller are not even opened', async () => {
  const open = async () => assert.fail('must not be opened')
  for (const file of [camera(200_000), camera(5 * MB, [], { name: 'a.gif', type: 'image/gif' }), camera(5 * MB, [], { name: 'a.png', type: 'image/png' })]) {
    assert.equal(await shrinkPhotoForUpload(file, { open }), file)
  }
  const disguised = new File([new Uint8Array(5 * MB)], 'a.jpg', { type: 'image/jpeg' })
  assert.equal(await shrinkPhotoForUpload(disguised, { open }), disguised)
})

test('a damaged EXIF block means the original is uploaded', async () => {
  const broken = orientationExifSegment(SHOT)
  broken.writeUInt32LE(0x00ffffff, 14)
  const file = camera(5 * MB, [broken])
  assert.equal(await shrinkPhotoForUpload(file, { open: opener(), readDetails }), file)
})

test('the orientation is reset in both byte orders and the built-in preview is unlinked', () => {
  for (const littleEndian of [true, false]) {
    const source = Buffer.from(orientationOnlyExif(8, littleEndian))
    const linkAt = source.length - 4
    source.writeUInt32BE(0x01020304, linkAt)
    const jpeg = jpegBytes(0, JFIF, source)
    const segment = readUprightExif(jpeg)
    const view = new DataView(segment.buffer)
    assert.equal(view.getUint16(10 + 18, littleEndian), 1)
    assert.equal(view.getUint32(linkAt), 0)
    assert.equal(jpeg[2 + JFIF.length + 10 + (littleEndian ? 18 : 19)], 8, 'the source bytes stay as they were')
  }
})

test('an EXIF block written by the browser is replaced, not added to', () => {
  const own = buildOrientationExifSegment(1)
  const result = replaceExif(jpegBytes(0, buildOrientationExifSegment(3), JFIF), own)
  assert.deepEqual(result, jpegBytes(0, own, JFIF))
})
