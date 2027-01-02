import { expect, test } from '@playwright/test'
import { serveCalendarStaticBuild } from './fixtures/calendarPersonalization.js'
import { expectTextContrast } from './fixtures/contrast.js'

const OWN_PICTURE = '/api/feater/settings/me/profile-image'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

async function openProfile(page, { displayName = '홍길동', loginId = 'fixture-login', profileImageUrl = '', theme = 'default' } = {}) {
  const state = { outside: [], errors: [], releaseSettings: null }
  // Hold the settings once the window asks for them, so its first paint is covered too.
  let windowOpen = false
  const gate = new Promise(resolve => { state.releaseSettings = resolve })
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (/^(https?|wss?):$/.test(url.protocol) && !['127.0.0.1', 'localhost'].includes(url.hostname)) state.outside.push(request.url())
  })
  await page.addInitScript(mode => localStorage.setItem('calen-theme-mode', mode), theme)
  await serveCalendarStaticBuild(page)
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === OWN_PICTURE) return route.fulfill({ contentType: 'image/png', body: PNG })
    let json = []
    if (path === '/api/auth/me') json = { id: 1, loginId, displayName, admin: true, active: true }
    else if (path === '/api/auth/csrf') json = { token: 'fixture-csrf' }
    else if (path === '/api/feater/settings/me') {
      if (windowOpen) await gate
      json = { userId: 1, loginId, displayName, role: 'ADMIN', active: true, profileImageUrl }
    }
    return route.fulfill({ json })
  })
  await page.goto('/#drive')
  const opener = page.locator('.drive-topbar__profile')
  await expect(opener).toBeVisible()
  await page.waitForLoadState('networkidle')
  windowOpen = true
  await opener.click()
  const dialog = page.locator('.drive-profile-modal')
  await expect(dialog).toBeVisible()
  return { dialog, state, small: dialog.locator('.drive-profile-modal__hero .drive-profile-modal__avatar'), large: dialog.locator('.drive-profile-modal__image-card .drive-profile-modal__avatar') }
}

const shape = locator => locator.evaluate(element => {
  const { width, height } = element.getBoundingClientRect()
  return { width, height, radius: getComputedStyle(element).borderRadius }
})

for (const theme of ['default', 'toss']) {
  test(`profile window draws its own default picture (${theme})`, async ({ page }) => {
    const { dialog, state, small, large } = await openProfile(page, { theme })
    await expect(small).toHaveText('홍')
    state.releaseSettings()
    await expect(large).toHaveText('홍')
    for (const picture of [small, large]) {
      await expect(picture).toBeVisible()
      await expect(picture).toHaveRole('img')
      await expect(picture).toHaveAccessibleName('홍길동')
      await expectTextContrast(picture)
    }
    await expect(dialog.locator('img')).toHaveCount(0)
    expect(await shape(small)).toMatchObject({ width: 52, height: 52 })
    expect(await shape(large)).toMatchObject({ width: 120, height: 120 })

    // The picture follows the name while it is typed; none of it may leave the app.
    const name = dialog.getByLabel('표시 이름')
    for (const [value, letter] of [['👨‍👩‍👧 가족', '👨‍👩‍👧'], ['<b>&amp;', '<'], ['&친구', '&'], ['', '홍']]) {
      await name.fill(value)
      await expect(small).toHaveText(letter)
      await expect(large).toHaveText(letter)
      expect(await shape(large)).toMatchObject({ width: 120, height: 120 })
    }
    await page.waitForLoadState('networkidle')
    expect(state.outside).toEqual([])
    expect(state.errors).toEqual([])
  })
}

test('profile window falls back to the login ID when the name is empty', async ({ page }) => {
  const { state, small, large } = await openProfile(page, { displayName: '' })
  state.releaseSettings()
  await expect(small).toHaveText('F')
  await expect(large).toHaveText('F')
  await expect(large).toHaveAccessibleName('기본 프로필 그림')
  expect(state.outside).toEqual([])
})

// `capture` makes a phone open the camera at once and hides the photos already taken.
test('profile picture can come from the album as well as the camera', async ({ page }) => {
  const { dialog, state } = await openProfile(page)
  state.releaseSettings()
  const input = dialog.locator('input[type="file"]')
  await expect(input).toHaveAttribute('accept', 'image/*')
  await expect(input).not.toHaveAttribute('capture')
})

test('profile window still shows the picture the user uploaded', async ({ page }) => {
  const { dialog, state, small, large } = await openProfile(page, { profileImageUrl: OWN_PICTURE })
  const drawn = await shape(small)
  state.releaseSettings()
  for (const picture of [small, large]) {
    await expect(picture).toBeVisible()
    await expect(picture).toHaveAttribute('src', OWN_PICTURE)
    await expect.poll(() => picture.evaluate(image => image.naturalWidth)).toBeGreaterThan(0)
  }
  await expect(dialog.locator('.drive-profile-modal__avatar--default')).toHaveCount(0)
  // The drawn picture has the same size and shape as an uploaded one.
  expect(await shape(small)).toEqual(drawn)
  expect(state.outside).toEqual([])
  expect(state.errors).toEqual([])
})
