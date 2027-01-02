import test from 'node:test'
import assert from 'node:assert/strict'

function storage(initial = {}) {
  const values = { ...initial }
  return { values, getItem: (key) => values[key] ?? null, setItem: (key, value) => { values[key] = String(value) } }
}
// The module reads the saved choice when it loads, so every case loads a fresh copy.
let copies = 0
async function load(t, localStorage) {
  const previous = globalThis.window
  globalThis.window = { localStorage }
  t.after(() => { globalThis.window = previous })
  return import(`../../src/lib/photoUploadSize.js?copy=${++copies}`)
}

test('the original is uploaded until someone chooses otherwise', async (t) => {
  for (const saved of [{}, { 'calen-photo-upload-size': 'tiny' }, { 'calen-photo-upload-size': '' }]) {
    const size = await load(t, storage(saved))
    assert.equal(size.photoUploadSize.value, 'original')
    assert.equal(size.shrinksPhotos(), false)
  }
})

test('the choice is remembered in this browser', async (t) => {
  const localStorage = storage()
  const size = await load(t, localStorage)
  size.setPhotoUploadSize('small')
  assert.equal(size.shrinksPhotos(), true)
  const reloaded = await load(t, localStorage)
  assert.equal(reloaded.shrinksPhotos(), true)
  reloaded.setPhotoUploadSize('original')
  assert.equal((await load(t, localStorage)).shrinksPhotos(), false)
})

test('a browser that blocks storage still works and starts with the original', async (t) => {
  const blocked = { getItem() { throw new Error('blocked') }, setItem() { throw new Error('blocked') } }
  const size = await load(t, blocked)
  assert.equal(size.shrinksPhotos(), false)
  size.setPhotoUploadSize('small')
  assert.equal(size.shrinksPhotos(), true)
})
