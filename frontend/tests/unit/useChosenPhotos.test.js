import test from 'node:test'
import assert from 'node:assert/strict'
import { effectScope } from 'vue'
import { PHOTO_DECODE_REJECT } from '../../src/lib/travelImport.js'
import { useChosenPhotos } from '../../src/lib/useChosenPhotos.js'

const MB = 1024 * 1024
const photo = (name, size = 1000, type = 'image/jpeg') => ({ name, size, type })

function setup(t, options = {}) {
  const revoked = []
  t.mock.method(URL, 'revokeObjectURL', (url) => revoked.push(url))
  t.mock.method(console, 'warn', () => {}) // onBeforeUnmount outside a component
  const scope = effectScope()
  const photos = scope.run(() => useChosenPhotos({
    openPreview: async (file) => {
      if (file.name.startsWith('broken')) throw new Error('decode failed')
      return `preview:${file.name}`
    },
    ...options,
  }))
  t.after(() => scope.stop())
  return { photos, revoked, names: () => photos.files.value.map((file) => file.name), reasons: () => photos.refused.value.map((item) => [item.name, item.reason]) }
}

test('unusable files are refused one by one and the good ones chosen with them stay', async (t) => {
  const { photos, names, reasons } = setup(t)
  const firsts = []
  const done = photos.add([photo('phone.heic', 1000, 'image/heic'), photo('broken.jpg'), photo('good.jpg'), photo('huge.jpg', 16 * MB), photo('second.png', 10, 'image/png')], { onFirst: (file) => firsts.push(file.name) })
  // Type and size need no decoding, so they are reported before anything is opened.
  assert.deepEqual(reasons().map(([name]) => name), ['phone.heic', 'huge.jpg'])
  assert.equal(photos.checking.value, true)
  assert.equal(await done, true)
  assert.equal(photos.checking.value, false)
  assert.deepEqual(names(), ['good.jpg', 'second.png'])
  assert.deepEqual(firsts, ['good.jpg'])
  assert.match(reasons()[0][1], /HEIC/)
  assert.match(reasons()[1][1], /15MB/)
  assert.deepEqual(reasons()[2], ['broken.jpg', PHOTO_DECODE_REJECT])
})

test('the limit counts the photos that are already waiting', async (t) => {
  const { photos, names, reasons } = setup(t, { max: 3, maxReason: '3장까지' })
  await photos.add([photo('1.jpg'), photo('2.jpg')])
  await photos.add([photo('broken.jpg'), photo('3.jpg'), photo('4.jpg')])
  assert.deepEqual(names(), ['1.jpg', '2.jpg', '3.jpg'])
  assert.deepEqual(reasons(), [['broken.jpg', PHOTO_DECODE_REJECT], ['4.jpg', '3장까지']])
  photos.remove(photos.files.value[0])
  await photos.add([photo('4.jpg')])
  assert.deepEqual(names(), ['2.jpg', '3.jpg', '4.jpg'])
  assert.deepEqual(reasons(), [])
})

test('closing the form drops a check that is still running and frees the previews', async (t) => {
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const { photos, names, revoked } = setup(t, { openPreview: async (file) => { await gate; return `preview:${file.name}` } })
  const firsts = []
  const done = photos.add([photo('late.jpg'), photo('later.jpg')], { onFirst: (file) => firsts.push(file.name) })
  await Promise.resolve()
  photos.reset()
  release()
  assert.equal(await done, false)
  assert.deepEqual(names(), [])
  assert.deepEqual(firsts, [])
  assert.deepEqual(revoked, ['preview:late.jpg'])

  await photos.add([photo('next.jpg')])
  assert.deepEqual(names(), ['next.jpg'])
  photos.remove(photos.files.value[0])
  assert.deepEqual(revoked, ['preview:late.jpg', 'preview:next.jpg'])
})
