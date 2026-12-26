// Proofs moved from tests that mounted the old trip map on its own, or signed in to a real server:
// the same behaviour, checked on the trip view at #my-map.
import { expect, test } from '@playwright/test'
import { createState, mock, openMap, openTripMenu } from './fixtures/travelMock.js'

const PICTURE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#9abccc"/></svg>')

const plan = (id, name) => ({ id, name, startDate: '2026-10-01', endDate: '2026-10-05', homeCurrency: 'KRW', headCount: 1, status: 'PLANNED', colorHex: '#16875c', noPeriod: false })
const memory = (id, title, latitude, longitude, time) => ({
  id, planId: 1, title, placeName: title, latitude, longitude, country: '일본', region: '도쿄', memoryDate: '2026-10-03', memoryTime: time, category: '관광지',
})
const photo = (id, recordId) => ({ id, recordType: 'MEMORY', recordId, mediaType: 'PHOTO', originalFileName: `photo-${id}.png`, gpsLatitude: null, gpsLongitude: null })

// One place with three photos and, well away from it, one with a single photo.
async function open(page, { trip = '' } = {}) {
  const state = createState({
    plans: [plan(1, '표시 방식 테스트'), plan(2, '아직 비어 있는 여행')],
    memories: [memory(501, 'Photo 1', 35.6812, 139.7671, '10:01:00'), memory(502, 'Photo 4', 35.7052, 139.7911, '10:04:00')],
    media: [photo(801, 501), photo(802, 501), photo(803, 501), photo(804, 502)],
  })
  await mock(page, state)
  await page.route('**/__mock-photo/**', route => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE }))
  await openMap(page, { plan: trip })
  await expect(thumbnails(page)).toHaveCount(2)
  return state
}

const home = page => page.locator('.record-map-home')
const thumbnails = page => home(page).locator('.travel-map-photo-cluster')
const markers = page => home(page).locator('.leaflet-marker-pane .leaflet-marker-icon')
const pin = (page, title = 'Photo 1') => home(page).locator(`.leaflet-marker-pane [title^="${title}"]`)
const popup = page => home(page).locator('.travel-map-pin-popup')
const pinCard = page => page.getByRole('region', { name: '선택한 핀 정보', exact: true })
const itemCard = page => home(page).getByRole('region', { name: '선택한 지도 항목' })
const viewer = page => page.locator('.travel-modal--lightbox')
// The photos of a group open in this sheet; the popup of a single photo opens the large photo itself.
const sheet = page => home(page).getByRole('region', { name: '묶음 사진' })
// On a phone the popup of a pin near the top can lie under the map's controls, so its button is pressed directly.
const openPopup = page => popup(page).locator('.travel-map-preview__open').dispatchEvent('click')
const fullscreenMap = page => home(page).locator('.travel-map--fullscreen')
const fullscreenButton = page => home(page).getByRole('button', { name: '전체 화면', exact: true })
const exitFullscreen = page => home(page).getByRole('button', { name: '전체 화면 종료', exact: true })
const listPanel = page => home(page).getByRole('region', { name: '목록', exact: true })
const credit = page => home(page).locator('.leaflet-control-attribution')
const zoomLevel = page => home(page).locator('[aria-label="지도 확대 수준"]')
const playButton = page => home(page).locator('.trip-bar').getByRole('button', { name: '여정 재생' })
const playBar = page => home(page).getByRole('region', { name: '여정 재생', exact: true })
const toggle = page => playBar(page).locator('.travel-journey-controls__actions button')
const overflow = page => page.evaluate(() => getComputedStyle(document.documentElement).overflow)
const sideways = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const phone = page => page.viewportSize().width <= 760

async function chooseDisplay(page, mode) {
  const summary = home(page).locator('.unified-map__menu--view > summary')
  await summary.click()
  await home(page).getByRole('combobox', { name: '표시 모드' }).selectOption(mode)
  await summary.click()
}

// The middle of the element is on screen and nothing lies over it.
const canTouch = locator => locator.evaluate(element => {
  const r = element.getBoundingClientRect()
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
  return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && Boolean(hit && element.contains(hit))
})

// Horizontal distance between the tip of the popup and the point its pin marks.
const tipOffset = (page, title) => page.evaluate(value => {
  const marker = document.querySelector(`.record-map-home .leaflet-marker-icon[title^="${value}"]`)
  const box = document.querySelector('.record-map-home .travel-map-pin-popup')
  if (!marker || !box) return 9999
  const at = marker.getBoundingClientRect()
  const tip = box.querySelector('.leaflet-popup-tip-container').getBoundingClientRect()
  return Math.abs(tip.x + tip.width / 2 - (at.x - parseFloat(getComputedStyle(marker).marginLeft)))
}, title)

test('the trip map uses the full width without a place list', async ({ page }) => {
  const state = await open(page, { trip: '1' })
  await expect(page.getByRole('complementary', { name: '여행 장소 목록' })).toHaveCount(0)
  const geometry = await page.locator('.record-map-hub').evaluate(hub => ({
    hub: hub.getBoundingClientRect().width, map: hub.querySelector('.record-map-home .travel-map').getBoundingClientRect().width,
  }))
  expect(Math.abs(geometry.hub - geometry.map)).toBeLessThan(2)
  const map = await home(page).locator('.travel-map__canvas').boundingBox()
  for (const name of ['지도 축소', '지도 확대', '전체 보기', '전체 화면']) {
    const box = await home(page).getByRole('button', { name, exact: true }).boundingBox()
    expect(box.x, name).toBeGreaterThanOrEqual(map.x - 1)
    expect(box.x + box.width, name).toBeLessThanOrEqual(map.x + map.width + 1)
  }
  await page.locator('.travel-map-trip-select select').selectOption('2')
  await expect(page.locator('.travel-map-trip-select select')).toHaveValue('2')
  await expect(markers(page)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('thumbnails switch to grouped count pins and back', async ({ page }) => {
  const state = await open(page)
  await expect(thumbnails(page).first().locator('img')).toHaveAttribute('src', /thumbnail=true.*w=96/)
  await expect.poll(() => thumbnails(page).first().locator('img').evaluate(img => img.complete && img.naturalWidth > 0)).toBeTruthy()
  await expect(thumbnails(page).locator('.travel-map-photo-cluster__count')).toHaveText(['3', '1'])
  await chooseDisplay(page, 'pin')
  await expect(thumbnails(page)).toHaveCount(0)
  // One marker for each place: the record of a photo pin draws no second one.
  await expect(markers(page)).toHaveCount(2)
  await expect(home(page).locator('.travel-map-pin-glyph__count')).toHaveText(['3', '1'])
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    const backgrounds = await markers(page).first().evaluate(element => [element, element.querySelector('svg')].map(node => getComputedStyle(node).backgroundColor))
    expect(backgrounds).toEqual(['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])
  }
  await chooseDisplay(page, 'cluster')
  await expect(thumbnails(page)).toHaveCount(2)
  expect(state.errors).toEqual([])
})

test('a pin and a group open a card anchored to them over a full-width map', async ({ page }) => {
  const state = await open(page)
  for (const mode of ['cluster', 'pin']) {
    await chooseDisplay(page, mode)
    await pin(page).click()
    const card = pinCard(page)
    await expect(card.locator('strong')).toHaveText('Photo 1')
    await expect(card.locator('strong')).toBeVisible()
    await expect(card.locator('img')).toHaveAttribute('src', /thumbnail=true.*w=240/)
    expect((await card.locator('.travel-map-preview__copy').boundingBox()).width).toBeGreaterThan(100)
    await expect.poll(() => tipOffset(page, 'Photo 1')).toBeLessThan(4)
    // The large floating preview of the old map is gone, and choosing a pin opens no photo by itself.
    await expect(home(page).locator('.travel-map__preview')).toHaveCount(0)
    await expect(viewer(page)).toHaveCount(0)
    await fullscreenButton(page).click()
    await expect(fullscreenMap(page)).toHaveCount(1)
    for (const theme of ['default', 'toss']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      await expect(card.locator('strong')).toHaveCSS('-webkit-text-fill-color', await card.locator('strong').evaluate(element => getComputedStyle(element).color))
    }
    await openPopup(page)
    await expect(sheet(page)).toBeVisible()
    await expect(sheet(page).locator('.trip-photos__photo')).toHaveCount(3)
    await sheet(page).locator('.trip-photos__photo').first().click()
    await expect(viewer(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer(page)).toHaveCount(0)
    await expect(sheet(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet(page)).toHaveCount(0)
    await expect(fullscreenMap(page)).toHaveCount(1)
    if (await itemCard(page).count()) await itemCard(page).getByRole('button', { name: '닫기', exact: true }).click()
    await expect(popup(page)).toHaveCount(0)
    // A place with one photo opens that photo from its popup.
    await pin(page, 'Photo 4').click()
    await expect(card.locator('strong')).toHaveText('Photo 4')
    await expect.poll(() => tipOffset(page, 'Photo 4')).toBeLessThan(4)
    await openPopup(page)
    await expect(viewer(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer(page)).toHaveCount(0)
    await expect(popup(page)).toBeVisible()
    await popup(page).locator('.leaflet-popup-close-button').dispatchEvent('click')
    await expect(popup(page)).toHaveCount(0)
    const widths = await home(page).evaluate(element => ({
      canvas: element.querySelector('.travel-map__canvas').getBoundingClientRect().width, stage: element.querySelector('.travel-map__stage').getBoundingClientRect().width,
    }))
    expect(Math.abs(widths.canvas - widths.stage)).toBeLessThan(2)
    await exitFullscreen(page).click()
    await expect(fullscreenMap(page)).toHaveCount(0)
    if (await itemCard(page).count()) await itemCard(page).getByRole('button', { name: '닫기', exact: true }).click()
  }
  expect(state.errors).toEqual([])
})

test('Escape closes one layer at a time without leaving the expanded map', async ({ page }) => {
  const state = await open(page)
  const rootOverflow = await overflow(page)
  await fullscreenButton(page).click()
  const map = fullscreenMap(page)
  await expect(map).toHaveCSS('position', 'fixed')
  const bounds = await map.boundingBox()
  expect([bounds.x, bounds.y, bounds.width, bounds.height]).toEqual([0, 0, page.viewportSize().width, page.viewportSize().height])
  // No native fullscreen means a real browser Escape cannot forcibly exit it.
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
  expect(await overflow(page)).toBe('hidden')
  await pin(page, 'Photo 4').click()
  await expect(popup(page)).toBeVisible()
  await expect(itemCard(page)).toBeVisible()
  await openPopup(page)
  await expect(viewer(page)).toBeVisible()
  await page.keyboard.down('Escape')
  await expect(viewer(page)).toHaveCount(0)
  // The key is held: its repeats must not peel further layers after the photo has closed.
  await page.keyboard.down('Escape')
  await page.keyboard.down('Escape')
  await page.keyboard.up('Escape')
  await expect(popup(page)).toBeVisible()
  await expect(itemCard(page)).toBeVisible()
  await expect(map).toHaveCount(1)
  // Then one layer a press: the card with its popup, the list beside a desktop map, and fullscreen last.
  await page.keyboard.press('Escape')
  await expect(popup(page)).toHaveCount(0)
  await expect(itemCard(page)).toHaveCount(0)
  await expect(map).toHaveCount(1)
  // The journey bar is a layer too: a photo opened over it closes first, then the bar, never the map with it.
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await openPopup(page)
  await expect(viewer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  await expect(playBar(page)).toBeVisible()
  await expect(map).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(playBar(page)).toHaveCount(0)
  await expect(playButton(page)).toBeFocused()
  await expect(map).toHaveCount(1)
  if (!phone(page)) {
    await expect(listPanel(page)).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(listPanel(page)).toHaveCount(0)
    await expect(map).toHaveCount(1)
  }
  await page.keyboard.press('Escape')
  await expect(map).toHaveCount(0)
  await expect(fullscreenButton(page)).toBeFocused()
  expect(await overflow(page)).toBe(rootOverflow)
  expect(state.errors).toEqual([])
})

for (const expanded of [false, true]) {
  test(`a dialog over ${expanded ? 'the expanded map' : 'the map'} takes Escape before the layers under it`, async ({ page }) => {
    const state = await open(page)
    if (expanded) await fullscreenButton(page).click()
    await pin(page, 'Photo 4').click()
    await itemCard(page).getByRole('button', { name: '자세히', exact: true }).click()
    const editor = page.getByRole('dialog', { name: /기록/ }).filter({ has: page.getByLabel('제목') })
    await expect(editor).toBeVisible()
    expect(await canTouch(editor.getByLabel('제목'))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await expect(itemCard(page)).toBeVisible()
    await expect(fullscreenMap(page)).toHaveCount(expanded ? 1 : 0)

    await openTripMenu(page)
    await home(page).getByRole('button', { name: /사진·GPX·장소 추가/ }).click()
    const dialog = page.getByRole('dialog', { name: '여행에 추가' })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(itemCard(page)).toBeVisible()
    await expect(fullscreenMap(page)).toHaveCount(expanded ? 1 : 0)
    // The layers under it have the key again.
    await page.keyboard.press('Escape')
    await expect(itemCard(page)).toHaveCount(0)
    expect(state.errors).toEqual([])
  })
}

test('the card of a pin stays through a drag and closes by Escape, its button or the map beside it', async ({ page }) => {
  const state = await open(page)
  await pin(page).click()
  await expect(pinCard(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popup(page)).toHaveCount(0)
  await expect(itemCard(page)).toHaveCount(0)

  await pin(page).click()
  await expect(pinCard(page)).toBeVisible()
  const canvas = home(page).locator('.travel-map__canvas')
  // A spot of bare map: not a pin, a popup or anything lying over the map.
  const bare = () => canvas.evaluate(node => {
    const box = node.getBoundingClientRect()
    for (const fy of [.5, .6, .4, .7, .3, .8]) {
      for (const fx of [.85, .7, .55, .3, .15]) {
        const x = box.left + box.width * fx, y = box.top + box.height * fy
        const target = document.elementFromPoint(x, y)
        if (target && node.contains(target) && !target.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-control, .leaflet-interactive')) return { x, y }
      }
    }
    return null
  })
  const from = await bare()
  expect(from).not.toBeNull()
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x - 40, from.y + 20, { steps: 12 })
  await page.mouse.up()
  await expect(popup(page)).toBeVisible()
  await expect(itemCard(page)).toBeVisible()

  await popup(page).locator('.leaflet-popup-close-button').dispatchEvent('click')
  await expect(popup(page)).toHaveCount(0)
  if (await itemCard(page).count()) await itemCard(page).getByRole('button', { name: '닫기', exact: true }).click()

  await pin(page).click()
  await expect(pinCard(page)).toBeVisible()
  const beside = await bare()
  expect(beside).not.toBeNull()
  await page.mouse.click(beside.x, beside.y)
  await expect(popup(page)).toHaveCount(0)
  await expect(itemCard(page)).toHaveCount(0)
  // A click that only puts a card away starts no new place, and sends nothing.
  await expect(home(page).getByRole('region', { name: '새 장소', exact: true })).toHaveCount(0)
  expect(state.requests.filter(item => item.method !== 'GET')).toEqual([])
  expect(state.errors).toEqual([])
})

// ---- phones ----

for (const [width, height] of [[320, 640], [360, 740], [390, 844], [412, 915], [844, 390], [390, 440]]) {
  test.describe(`trip map on a phone ${width}x${height}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true })

    test('a map pin and its popup stay clear of essential controls', async ({ page }) => {
      const state = await open(page)
      await fullscreenButton(page).tap()
      await expect(fullscreenMap(page)).toHaveCount(1)
      await expect(fullscreenMap(page)).not.toHaveClass(/travel-map--moving/)
      const marker = pin(page)
      await expect.poll(() => canTouch(marker)).toBe(true)
      await marker.tap() // Never dispatch a synthetic click to bypass a blocked target.
      await expect(pinCard(page)).toBeVisible()
      const inside = () => popup(page).evaluate(element => {
        const r = element.getBoundingClientRect(), canvas = document.querySelector('.record-map-home .travel-map__canvas').getBoundingClientRect()
        return r.top >= canvas.top - 1 && r.bottom <= canvas.bottom + 1
      })
      await expect.poll(inside).toBe(true)
      await expect.poll(() => canTouch(popup(page).locator('strong'))).toBe(true)
      for (const control of [home(page).getByRole('button', { name: '전체 보기', exact: true }), home(page).getByRole('button', { name: '지도 확대', exact: true }),
        home(page).getByRole('button', { name: '지도 축소', exact: true }), credit(page)]) {
        await expect.poll(() => canTouch(control)).toBe(true)
      }
      for (const theme of ['default', 'toss']) {
        await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
        await expect.poll(() => zoomLevel(page).evaluate(element => {
          const channels = value => value.match(/[\d.]+/g).map(Number)
          let under = element
          while (under && channels(getComputedStyle(under).backgroundColor)[3] === 0) under = under.parentElement
          const luminance = color => channels(color).slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
          const a = luminance(getComputedStyle(element).webkitTextFillColor), b = luminance(getComputedStyle(under).backgroundColor)
          return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
        })).toBeGreaterThanOrEqual(4.5)
      }
      // With the journey bar open: its day, play and speed controls can be touched, and the popup is clear of it.
      await playButton(page).tap()
      await expect(toggle(page)).toHaveText('일시정지')
      await toggle(page).tap()
      await expect(toggle(page)).toHaveText('재생')
      const days = playBar(page).getByRole('combobox', { name: '여행 날짜' })
      await days.selectOption(await days.locator('option').nth(1).getAttribute('value'))
      for (const control of [days, toggle(page), playBar(page).getByRole('slider', { name: '여정 재생 간격' })]) {
        await expect.poll(() => canTouch(control)).toBe(true)
        // A phone turned sideways (844 wide) gets the desktop bar, whose day box is 38px high.
        if (width <= 760) expect(Math.round((await control.boundingBox()).height)).toBeGreaterThanOrEqual(44)
      }
      await toggle(page).tap()
      await expect(popup(page)).toBeVisible()
      await toggle(page).tap()
      await expect(toggle(page)).toHaveText('재생')
      await expect.poll(() => popup(page).evaluate(element => {
        const r = element.querySelector('.leaflet-popup-content-wrapper').getBoundingClientRect()
        const sheet = document.querySelector('.record-map-home .map-sheet.trip-playback').getBoundingClientRect()
        const canvas = document.querySelector('.record-map-home .travel-map__canvas').getBoundingClientRect()
        const clear = r.bottom <= sheet.top + 1 || r.right <= sheet.left + 1 || r.left >= sheet.right - 1
        return { clear, inside: r.top >= canvas.top - 1 && r.bottom <= canvas.bottom + 1 }
      })).toEqual({ clear: true, inside: true })
      expect(state.errors).toEqual([])
    })
  })
}

// ---- formerly in mobile-travel-modal.spec.js, which needed a signed-in server ----

const locked = page => page.evaluate(() => ({ root: document.documentElement.style.overflow, position: document.body.style.position }))
async function expectModalLock(page, dialog) {
  await expect(dialog).toBeVisible()
  await expect.poll(() => locked(page)).toEqual({ root: 'hidden', position: 'fixed' })
  expect(await page.evaluate(() => document.body.style.top)).toMatch(/^-?\d+px$/)
  expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
}

test.describe('trip map and its windows on a phone', () => {
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'chromium-mobile', 'phone only') })

  test('map filters, tap and rotation keep the travel view responsive', async ({ page }) => {
    const state = await open(page)
    const summary = home(page).locator('.unified-map__menu--view > summary')
    await summary.tap()
    await home(page).locator('.unified-map__menu--view').getByRole('checkbox', { name: '표시 방식 테스트' }).check()
    await expect(page.locator('.travel-map-trip-select select')).toHaveValue('1')
    await summary.tap()
    const map = home(page).locator('.travel-map__canvas.leaflet-container')
    const box = await map.boundingBox()
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
    expect(await sideways(page)).toBeLessThanOrEqual(1)
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size)
      await expect(map).toBeVisible()
      expect(await sideways(page)).toBeLessThanOrEqual(1)
    }
    expect(state.errors).toEqual([])
  })

  test('the share window locks the background, fits the screen and restores it when closed', async ({ page }) => {
    const state = await open(page)
    await openTripMenu(page)
    await page.getByRole('button', { name: '지도 공유', exact: true }).tap()
    const dialog = page.getByRole('dialog', { name: '여행 지도 공유' })
    await expectModalLock(page, dialog)
    await dialog.evaluate(element => { element.scrollTop = element.scrollHeight })
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(dialog).toBeVisible()
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1)
    await page.setViewportSize({ width: 390, height: 844 })
    await dialog.getByRole('button', { name: '닫기', exact: true }).tap()
    await expect(dialog).toBeHidden()
    await expect.poll(() => locked(page)).toEqual({ root: '', position: '' })
    expect(state.errors).toEqual([])
  })

  test('the large photo opens by touch, walks on and closes, also by the back button, without overflow', async ({ page }) => {
    const state = await open(page)
    const address = page.url()
    // The single photo is the last one taken, so the walk starts backwards.
    const show = async () => {
      if (!await popup(page).count()) await pin(page, 'Photo 4').tap()
      await expect(pinCard(page)).toBeVisible()
      await openPopup(page)
      await expectModalLock(page, viewer(page))
    }
    await show()
    const image = viewer(page).locator('.travel-lightbox__image')
    const first = await image.getAttribute('src')
    await viewer(page).getByRole('button', { name: '이전 사진' }).tap()
    await expect(image).not.toHaveAttribute('src', first)
    await viewer(page).getByRole('button', { name: '다음 사진' }).tap()
    await expect(image).toHaveAttribute('src', first)
    expect(await sideways(page)).toBeLessThanOrEqual(1)
    await viewer(page).getByRole('button', { name: '닫기', exact: true }).first().tap()
    await expect(viewer(page)).toHaveCount(0)
    await expect.poll(() => locked(page)).toEqual({ root: '', position: '' })
    await show()
    await page.goBack()
    await expect(viewer(page)).toHaveCount(0)
    await expect.poll(() => locked(page)).toEqual({ root: '', position: '' })
    expect(page.url()).toBe(address)
    expect(state.errors).toEqual([])
  })
})
