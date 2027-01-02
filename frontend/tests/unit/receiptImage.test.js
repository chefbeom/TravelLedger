import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HEIC_IMAGE_MESSAGE, OVERSIZED_IMAGE_MESSAGE, UNREADABLE_IMAGE_MESSAGE,
  detectImageFormat, prepareReceiptImage, receiptFileName, receiptImageSize,
} from '../../src/lib/receiptImage.js'

const JPEG = [0xff, 0xd8, 0xff, 0xe0]
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const HEIC = [0, 0, 0, 24, ...Buffer.from('ftypheic')]

function photo(bytes, size, name, type = '') {
  const data = new Uint8Array(size)
  data.set(bytes)
  return new File([data], name, { type })
}

// Stands in for the browser: every render answers with the size that `sizeOf` decides.
function opener({ width = 3024, height = 4032, rotated = false, sizeOf = () => 1_000_000 } = {}) {
  const renders = []
  const open = async () => ({ width, height, rotated, close() { open.closed = true },
    render: async options => { renders.push(options); return new Blob([new Uint8Array(sizeOf(options))], { type: options.type }) } })
  return Object.assign(open, { renders, closed: false })
}
const cannotOpen = async () => { throw new Error('decode failed') }

test('the content decides the format, not the name or the reported type', () => {
  assert.equal(detectImageFormat(new Uint8Array(JPEG)), 'jpeg')
  assert.equal(detectImageFormat(new Uint8Array(PNG)), 'png')
  assert.equal(detectImageFormat(new Uint8Array(HEIC)), 'heic')
  assert.equal(detectImageFormat(new Uint8Array(Buffer.from('RIFF0000WEBP'))), 'webp')
  assert.equal(detectImageFormat(new Uint8Array(Buffer.from('<html>'))), '')
  assert.equal(detectImageFormat(new Uint8Array()), '')
})

test('a long receipt keeps its width, so small print stays readable', () => {
  assert.deepEqual(receiptImageSize(1080, 9000), { width: 1080, height: 9000 })
  const long = receiptImageSize(3000, 12000)
  assert.ok(long.width >= 1990, `width ${long.width}`)
  assert.ok(long.width * long.height <= 16_100_000)
})

test('an ordinary phone photo is limited on its short side and is never enlarged', () => {
  assert.deepEqual(receiptImageSize(3024, 4032), { width: 2400, height: 3200 })
  assert.deepEqual(receiptImageSize(640, 480), { width: 640, height: 480 })
})

test('file names end with an extension the server accepts', () => {
  assert.equal(receiptFileName('IMG_0001.HEIC', 'jpeg'), 'IMG_0001.jpg')
  assert.equal(receiptFileName('photo', 'jpeg'), 'photo.jpg')
  assert.equal(receiptFileName('a.JPEG', 'jpeg'), 'a.JPEG')
  assert.equal(receiptFileName('', 'png'), 'receipt.png')
  assert.equal(receiptFileName('2026.01.02', 'jpeg'), '2026.01.02.jpg')
})

test('a small upright photo is sent exactly as it is', async () => {
  const file = photo(PNG, 200_000, 'shot.png', 'image/png')
  const open = opener()
  assert.equal(await prepareReceiptImage(file, { open }), file)
  assert.equal(open.renders.length, 0)
  assert.equal(open.closed, true)
})

test('JPEGs with a wrong or missing extension get a name and type the server accepts', async () => {
  for (const name of ['receipt.heic', 'receipt']) {
    const prepared = await prepareReceiptImage(photo(JPEG, 1000, name, ''), { open: opener() })
    assert.equal(prepared.name, 'receipt.jpg')
    assert.equal(prepared.type, 'image/jpeg')
    assert.equal(prepared.size, 1000)
  }
})

test('a photo over the server limit is made smaller', async () => {
  const open = opener({ sizeOf: () => 2_400_000 })
  const prepared = await prepareReceiptImage(photo(JPEG, 12_800_000, 'big.jpg', 'image/jpeg'), { open })
  assert.equal(prepared.size, 2_400_000)
  assert.equal(prepared.name, 'big.jpg')
  assert.deepEqual([open.renders[0].width, open.renders[0].height], [2400, 3200])
})

test('a rotated photo is always stored upright, even when it is small', async () => {
  const open = opener({ rotated: true, sizeOf: () => 300_000 })
  const prepared = await prepareReceiptImage(photo(JPEG, 200_000, 'turned.jpg', 'image/jpeg'), { open })
  assert.equal(prepared.size, 300_000)
  assert.equal(open.renders.length, 1)
})

test('quality drops first and the size only after that', async () => {
  const open = opener({ sizeOf: ({ width }) => (width < 2400 ? 5_000_000 : 11_000_000) })
  const prepared = await prepareReceiptImage(photo(JPEG, 14_000_000, 'noisy.jpg', 'image/jpeg'), { open })
  assert.equal(prepared.size, 5_000_000)
  assert.deepEqual(open.renders.map(({ width, quality }) => [width, quality]),
    [[2400, 0.86], [2400, 0.78], [2400, 0.7], [1920, 0.86]])
})

test('the original wins when converting would only make it bigger', async () => {
  const file = photo(JPEG, 2_000_000, 'dense.jpg', 'image/jpeg')
  assert.equal(await prepareReceiptImage(file, { open: opener({ sizeOf: () => 3_000_000 }) }), file)
})

test('HEIC becomes JPEG where the browser can open it, and is refused in Korean where it cannot', async () => {
  const file = photo(HEIC, 900_000, 'IMG_1.HEIC', 'image/heic')
  const prepared = await prepareReceiptImage(file, { open: opener() })
  assert.equal(prepared.name, 'IMG_1.jpg')
  assert.equal(prepared.type, 'image/jpeg')
  await assert.rejects(prepareReceiptImage(file, { open: cannotOpen }), { message: HEIC_IMAGE_MESSAGE })
})

test('files that are not photos and photos that stay too large are refused', async () => {
  await assert.rejects(prepareReceiptImage(photo(Buffer.from('hello'), 50, 'note.jpg', 'image/jpeg'), { open: cannotOpen }), { message: UNREADABLE_IMAGE_MESSAGE })
  const big = photo(JPEG, 12_000_000, 'big.jpg', 'image/jpeg')
  await assert.rejects(prepareReceiptImage(big, { open: cannotOpen }), { message: OVERSIZED_IMAGE_MESSAGE })
  await assert.rejects(prepareReceiptImage(big, { open: opener({ sizeOf: () => 11_000_000 }) }), { message: OVERSIZED_IMAGE_MESSAGE })
})

test('a phone that cannot open a good photo still sends it', async () => {
  const file = photo(JPEG, 4_000_000, 'ok.jpg', 'image/jpeg')
  assert.equal(await prepareReceiptImage(file, { open: cannotOpen }), file)
})
