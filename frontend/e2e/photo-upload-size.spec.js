import { expect, test } from '@playwright/test'
import { canvasImage, createState, mock, openLegacyList, openMap, requestsTo, seedPhotoRecord, withExif, withOrientationExif } from './fixtures/travelMock.js'

// How travel photos are sent: the original by default, a smaller copy only when someone chose that.

const SHOT = { orientation: 6, lat: 34.9671, lon: 135.7727, dateTime: '2026:10:02 10:05:00' }

// A noisy 3200x2400 picture with a red corner at its raw top left, about as large as a phone photo.
async function cameraPhoto(page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 3200; canvas.height = 2400
    const context = canvas.getContext('2d')
    const pixels = context.createImageData(3200, 2400)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const shade = 90 + ((i * 2654435761) >>> 26)
      pixels.data[i] = shade * .5; pixels.data[i + 1] = shade; pixels.data[i + 2] = shade * .7; pixels.data[i + 3] = 255
    }
    context.putImageData(pixels, 0, 0)
    context.fillStyle = '#ff0000'; context.fillRect(0, 0, 800, 600)
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]
  })
  const buffer = withOrientationExif(Buffer.from(base64, 'base64'), SHOT)
  expect(buffer.length).toBeGreaterThan(1024 * 1024)
  expect(buffer.length).toBeLessThan(15 * 1024 * 1024)
  return { name: 'IMG_0101.jpg', mimeType: 'image/jpeg', buffer }
}

// The original goes out through XMLHttpRequest. Its content is kept in the page, because a file body cannot be read from a route.
const recordUploads = page => page.addInitScript(() => {
  window.sentOriginals = []
  const send = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (body) {
    if (body instanceof Blob) window.sentOriginals.push(body)
    return send.call(this, body)
  }
})
const sentOriginals = page => page.evaluate(async () => Promise.all(window.sentOriginals.map(async file => {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const image = await createImageBitmap(file)
  const canvas = document.createElement('canvas')
  canvas.width = image.width; canvas.height = image.height
  const context = canvas.getContext('2d')
  context.drawImage(image, 0, 0)
  const isRed = (x, y) => { const [r, g, b] = context.getImageData(x, y, 1, 1).data; return r > 200 && g < 90 && b < 90 }
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
  return { name: file.name, type: file.type, size: file.size, hash, width: image.width, height: image.height,
    redTopRight: isRed(image.width - 40, 40), redTopLeft: isRed(40, 40), exif: new TextDecoder('latin1').decode(bytes.subarray(0, 400)) }
})))
const sha256 = async (page, buffer) => page.evaluate(async base64 => {
  const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('')
}, buffer.toString('base64'))

async function review(page, state, files) {
  await openMap(page, { plan: 90 })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.trip-bar').getByRole('button', { name: '사진 추가', exact: true }).click()])
  await chooser.setFiles(files)
  const dialog = page.getByRole('dialog', { name: '사진 추가' })
  await expect(dialog.locator('li.travel-import-item')).toHaveCount(1)
  return dialog
}
const choice = scope => scope.getByRole('combobox', { name: '사진 크기' })
const save = dialog => dialog.getByRole('button', { name: '저장', exact: true }).click()

test('the original photo is uploaded unchanged unless someone chooses otherwise', async ({ page }) => {
  const state = createState()
  await recordUploads(page)
  await mock(page, state)
  await page.goto('/#my-map')
  const photo = await cameraPhoto(page)
  const dialog = await review(page, state, photo)
  await expect(choice(dialog)).toHaveValue('original')
  await expect(choice(dialog).locator('option:checked')).toHaveText('원본 그대로 올리기')
  await save(dialog)
  await expect(dialog).toBeHidden({ timeout: 20000 })
  const [sent] = await sentOriginals(page)
  expect(sent.size).toBe(photo.buffer.length)
  expect(sent.hash).toBe(await sha256(page, photo.buffer))
  expect(state.errors).toEqual([])
})

test('the smaller copy is upright, keeps the capture details and is remembered', async ({ page }) => {
  const state = createState()
  await recordUploads(page)
  await mock(page, state)
  await page.goto('/#my-map')
  const photo = await cameraPhoto(page)
  let dialog = await review(page, state, photo)
  await choice(dialog).selectOption({ label: '줄여서 빠르게 올리기' })
  await expect(dialog.getByText('촬영 날짜와 위치는 그대로')).toBeVisible()
  await save(dialog)
  await expect(dialog).toBeHidden({ timeout: 20000 })

  const [sent] = await sentOriginals(page)
  expect(sent).toMatchObject({ name: 'IMG_0101.jpg', type: 'image/jpeg', width: 1920, height: 2560, redTopRight: true, redTopLeft: false })
  expect(sent.size).toBeLessThan(photo.buffer.length)
  expect(sent.exif).toContain('Exif')
  expect(sent.exif).toContain(SHOT.dateTime)
  const [presign] = requestsTo(state, 'POST', /\/media\/presign$/)
  const [complete] = requestsTo(state, 'POST', /\/media\/complete$/)
  expect(presign.body.files[0]).toMatchObject({ originalFileName: 'IMG_0101.jpg', contentType: 'image/jpeg', fileSize: sent.size })
  expect(complete.body.files[0].gpsLatitude).toBeCloseTo(SHOT.lat, 3)
  expect(complete.body.files[0].gpsLongitude).toBeCloseTo(SHOT.lon, 3)
  expect(requestsTo(state, 'POST', /\/plans\/90\/memories$/)[0].body).toMatchObject({ memoryDate: '2026-10-02' })

  // Small and non-JPEG pictures are sent as they are, and the choice is still there after a reload.
  await page.reload()
  const small = { name: 'small.jpg', mimeType: 'image/jpeg', buffer: withExif(await canvasImage(page, 'image/jpeg', 5), { lat: 35.0116, lon: 135.7681, dateTime: '2026:10:03 09:00:00' }) }
  dialog = await review(page, state, small)
  await expect(choice(dialog)).toHaveValue('small')
  await save(dialog)
  await expect(dialog).toBeHidden({ timeout: 20000 })
  const [second] = await sentOriginals(page)
  expect(second.hash).toBe(await sha256(page, small.buffer))
  expect(state.errors).toEqual([])
})

test('the single record form follows the same choice', async ({ page }) => {
  const state = createState()
  await recordUploads(page)
  await mock(page, state)
  await openMap(page, { plan: 90 })
  const photo = await cameraPhoto(page)
  await openLegacyList(page)
  await page.getByRole('button', { name: '새 기록', exact: true }).click()
  const editor = page.locator('.travel-modal__dialog')
  await editor.getByLabel('사진 업로드').setInputFiles(photo)
  await expect(editor.getByLabel('날짜', { exact: true })).toHaveValue('2026-10-02')
  await choice(editor).selectOption('small')
  await editor.getByLabel('제목', { exact: true }).fill('줄인 사진')
  await editor.getByRole('button', { name: '기록 저장', exact: true }).click()
  await expect(editor).toBeHidden({ timeout: 20000 })
  const [sent] = await sentOriginals(page)
  expect(sent).toMatchObject({ width: 1920, height: 2560, redTopRight: true })
  expect(state.errors).toEqual([])
})

test('photos added to an existing record follow the same choice', async ({ page }) => {
  const state = createState()
  seedPhotoRecord(state)
  await recordUploads(page)
  await mock(page, state)
  await page.addInitScript(() => localStorage.setItem('calen-photo-upload-size', 'small'))
  await openMap(page, { plan: 90 })
  const photo = await cameraPhoto(page)
  await page.locator('.travel-map__canvas .leaflet-marker-icon').first().click()
  await page.getByRole('button', { name: /사진 크게 보기/ }).first().click()
  await page.getByRole('button', { name: '수정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '기록 수정' })
  await expect(choice(dialog)).toHaveCount(0)
  await dialog.getByLabel('사진 파일 선택').setInputFiles(photo)
  await expect(choice(dialog)).toHaveValue('small')
  await save(dialog)
  await expect(dialog).toBeHidden({ timeout: 20000 })
  const [sent] = await sentOriginals(page)
  expect(sent).toMatchObject({ name: 'IMG_0101.jpg', width: 1920, height: 2560, redTopRight: true })
  expect(state.errors).toEqual([])
})

test('the thumbnails of one photo are sent together, after the photo itself', async ({ page }) => {
  const state = createState()
  await mock(page, state)
  const log = []
  let running = 0, together = 0
  await page.route('**/__mock-upload/**', async route => {
    const thumbnail = /\/\d+-\d+-/.test(route.request().url())
    log.push(thumbnail ? 'thumbnail' : 'photo')
    if (thumbnail) {
      running += 1
      together = Math.max(together, running)
      await new Promise(resolve => setTimeout(resolve, 300))
      running -= 1
    }
    await route.fulfill({ status: 200, body: '' })
  })
  await page.goto('/#my-map')
  const dialog = await review(page, state, await cameraPhoto(page))
  await save(dialog)
  await expect(dialog).toBeHidden({ timeout: 20000 })
  expect(log[0]).toBe('photo')
  expect(log.filter(kind => kind === 'thumbnail').length).toBeGreaterThan(1)
  expect(together).toBeGreaterThan(1)
  expect(state.errors).toEqual([])
})

test('one failed thumbnail fails the photo, and nothing is left unhandled', async ({ page }) => {
  const state = createState()
  await mock(page, state)
  let failing = true
  await page.route('**/__mock-upload/**', route => route.fulfill({ status: failing && /\/\d+-\d+-/.test(route.request().url()) ? 500 : 200, body: '' }))
  await page.goto('/#my-map')
  const dialog = await review(page, state, await cameraPhoto(page))
  await save(dialog)
  const failed = dialog.locator('li.travel-import-item[data-status="failed"]')
  await expect(failed).toHaveCount(1, { timeout: 20000 })
  await expect(failed.locator('.travel-import-item__status')).toContainText('실패')
  expect(requestsTo(state, 'POST', /\/media\/complete$/)).toHaveLength(0)
  failing = false
  await dialog.getByRole('button', { name: '남은 항목 다시 저장', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 20000 })
  expect(requestsTo(state, 'POST', /\/media\/complete$/)).toHaveLength(1)
  expect(requestsTo(state, 'POST', /\/plans\/90\/memories$/)).toHaveLength(1)
  expect(state.errors).toEqual([])
})
