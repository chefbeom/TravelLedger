import { expect, test } from '@playwright/test'
import { canvasImage, createState, mock, openLegacyList, openMap, requestsTo, withExif } from './fixtures/travelMock.js'

// A photo that cannot be saved is refused the moment it is chosen; the good ones chosen with it stay.

const heic = { name: 'phone.heic', mimeType: 'image/heic', buffer: Buffer.from('not-an-image') }
const broken = { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not-an-image') }
const good = async (page, name, seed = 2) => ({ name, mimeType: 'image/jpeg', buffer: await canvasImage(page, 'image/jpeg', seed) })
const shot = async (page, name) => ({ ...await good(page, name), buffer: withExif(await canvasImage(page, 'image/jpeg', 3), { lat: 34.9671, lon: 135.7727, dateTime: '2026:10:02 11:15:00' }) })

const refused = scope => scope.getByRole('alert', { name: '추가하지 못한 파일' })
const pending = scope => scope.locator('.record-map-pending-photos li')

async function openHome(page, state) {
  await mock(page, state)
  await page.goto('/#travel')
  await expect(page.locator('.record-map-home .unified-map')).toHaveAttribute('aria-busy', 'false')
  await page.waitForLoadState('networkidle')
}
async function addFromHome(page, files) {
  await page.locator('.unified-map__add-button').click()
  await page.locator('[data-map-add-item="photos"]').click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: '계속', exact: true }).click()])
  await chooser.setFiles(files)
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await expect(dialog).toBeVisible()
  return dialog
}

async function expectNoBrokenPicture(scope) {
  await expect.poll(() => scope.locator('img').evaluateAll(list => list.every(image => image.complete && image.naturalWidth > 0))).toBe(true)
}

test('photos added from the home map keep the good one and explain the others at the top of the form', async ({ page }) => {
  const state = createState()
  await openHome(page, state)
  const dialog = await addFromHome(page, [heic, broken, await shot(page, 'IMG_7001.jpg')])
  await expect(refused(dialog)).toBeInViewport()
  await expect(refused(dialog).getByRole('listitem')).toHaveText([/phone\.heic — HEIC 사진은 아직 지원하지 않습니다/, /broken\.jpg — 사진 파일을 읽을 수 없습니다/])
  await expect(pending(dialog)).toHaveCount(1)
  await expect(pending(dialog)).toContainText('IMG_7001.jpg')
  await expectNoBrokenPicture(pending(dialog))

  // Name, position and date come from the photo that was kept.
  await expect(dialog.getByLabel('장소 이름', { exact: true })).toHaveValue('후시미이나리')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await expect(dialog.getByLabel('위도', { exact: true })).toHaveValue(/^34\.967/)
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(page.locator('.record-map-dialog')).toHaveCount(0)
  expect(requestsTo(state, 'POST', /^\/api\/record-map\/visits\/\d+\/photos$/)).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('a form opened with only unusable photos says why and accepts another photo', async ({ page }) => {
  const state = createState()
  await openHome(page, state)
  const dialog = await addFromHome(page, [heic])
  await expect(refused(dialog)).toBeInViewport()
  await expect(pending(dialog)).toHaveCount(0)
  await expect(dialog.getByLabel('장소 이름', { exact: true })).toHaveValue('')

  const input = dialog.getByLabel('사진 · 선택')
  await input.setInputFiles([await good(page, 'next.jpg'), broken])
  await expect(pending(dialog)).toHaveCount(1)
  // This time the reason is next to the field that was just used.
  await expect(refused(dialog)).toHaveCount(1)
  await expect(refused(dialog)).toContainText('broken.jpg')
  await expect(refused(dialog)).not.toContainText('phone.heic')
  await input.scrollIntoViewIfNeeded()
  await expect(refused(dialog)).toBeInViewport()
  await dialog.getByRole('button', { name: 'next.jpg 빼기' }).click()
  await expect(pending(dialog)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('the twenty-first photo is refused and the first twenty stay', async ({ page }) => {
  const state = createState()
  await openHome(page, state)
  const picture = await good(page, 'x.jpg')
  const many = (count, prefix) => Array.from({ length: count }, (_, index) => ({ ...picture, name: `${prefix}${index + 1}.jpg` }))
  const dialog = await addFromHome(page, many(19, 'a'))
  await expect(pending(dialog)).toHaveCount(19)
  await expect(refused(dialog)).toHaveCount(0)
  await dialog.getByLabel('사진 · 선택').setInputFiles(many(3, 'b'))
  await expect(refused(dialog).getByRole('listitem')).toHaveText([/b2\.jpg — 사진은 한 방문당 20장까지/, /b3\.jpg — 사진은 한 방문당 20장까지/])
  await expect(pending(dialog)).toHaveCount(20)
  expect(state.errors).toEqual([])
})

test('the single record form keeps only usable photos, also in the file field itself', async ({ page }) => {
  const state = createState()
  await mock(page, state)
  await openMap(page, { plan: 90 })
  await openLegacyList(page)
  await page.getByRole('button', { name: '새 기록', exact: true }).click()
  const editor = page.locator('.travel-modal__dialog')
  const input = editor.getByLabel('사진 업로드')
  const names = () => input.evaluate(element => [...element.files].map(file => file.name))

  await input.setInputFiles([heic, broken])
  await expect(refused(editor).getByRole('listitem')).toHaveCount(2)
  expect(await names()).toEqual([])

  await input.setInputFiles([heic, await shot(page, 'IMG_7001.jpg')])
  await expect(editor.getByLabel('날짜', { exact: true })).toHaveValue('2026-10-02')
  await expect(refused(editor).getByRole('listitem')).toHaveText([/phone\.heic/])
  expect(await names()).toEqual(['IMG_7001.jpg'])
  await editor.getByLabel('제목', { exact: true }).fill('사진 한 장')
  await editor.getByRole('button', { name: '기록 저장', exact: true }).click()
  await expect(editor).toBeHidden()
  const [presign] = requestsTo(state, 'POST', /\/media\/presign$/)
  expect(presign.body.files.map(file => file.originalFileName)).toEqual(['IMG_7001.jpg'])
  expect(state.errors).toEqual([])
})
