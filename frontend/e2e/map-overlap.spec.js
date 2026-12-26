import { expect, test } from '@playwright/test'
import { createState, gpxFile, mock, openImport, openMap, fileInput, seedPhotoRecord } from './fixtures/travelMock.js'

// Floating helpers (amount control, pet) must never sit on map buttons, save buttons or the attribution.
test.use({ video: 'off', trace: 'off' })

const token = 'a'.repeat(43)

// Five points (centre and 4px inside each corner) must hit the element itself or a descendant.
function coveredPoints(element) {
  const rect = element.getBoundingClientRect()
  const inset = 4
  const points = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset], [rect.right - inset, rect.top + inset],
    [rect.left + inset, rect.bottom - inset], [rect.right - inset, rect.bottom - inset],
  ]
  return points.flatMap(([x, y]) => {
    const hit = document.elementFromPoint(x, y)
    if (hit && (hit === element || element.contains(hit))) return []
    return [`${Math.round(x)},${Math.round(y)} -> ${hit ? `${hit.tagName}.${hit.getAttribute('class')}` : 'outside the viewport'}`]
  })
}

async function expectUncovered(locator, name) {
  await expect(locator, name).toBeVisible()
  await locator.scrollIntoViewIfNeeded()
  await expect.poll(() => locator.evaluate(coveredPoints), { message: `${name} is covered` }).toEqual([])
}

const publicOverview = {
  title: '주말 맛집', readOnly: true, visitsIncluded: true, collections: [], visits: [],
  places: [{ id: 1, name: '서울 카페', latitude: 37.55, longitude: 126.97, visited: true, collectionIds: [] }],
  totalPlaces: 1, page: 0, totalPages: 1, visitsLimited: false, placesLimited: false,
}

async function signedIn(page, theme) {
  const state = createState()
  await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
  await mock(page, state)
  return state
}

// The open settings panel must be wholly on screen, inside its dialog and not clipped or covered.
async function expectPanelUsable(page, name) {
  const control = page.locator('.amount-privacy-control')
  await control.locator('summary').click()
  await expect(control, name).toHaveAttribute('open', '')
  const panel = control.locator('.amount-privacy-control__panel')
  await expect(panel, name).toBeVisible()
  await expect.poll(() => panel.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const frame = element.closest('dialog, [role="dialog"]')?.getBoundingClientRect()
    const inside = box => !box || (rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1)
    const screen = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: window.innerHeight }
    return inside(screen) && inside(frame) ? [] : [{ panel: rect.toJSON(), frame: frame?.toJSON(), screen }]
  }), { message: `${name}: panel sticks out` }).toEqual([])
  await expect.poll(() => panel.evaluate(coveredPoints), { message: `${name}: panel is clipped or covered` }).toEqual([])
  for (const input of await panel.locator('input[type="radio"]').all()) await expect.poll(() => input.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) === element
  }), { message: `${name}: radio is not reachable` }).toBe(true)
  await control.locator('summary').click()
  await expect(control).not.toHaveAttribute('open', '')
  await expect(panel).toBeHidden()
}

// 관리 → 장소 전체 관리 in the list; a phone has the list closed at first.
async function openPlaces(page) {
  const list = page.getByRole('region', { name: '목록', exact: true })
  const toggle = page.getByRole('button', { name: '목록', exact: true })
  await expect(list.or(toggle).first()).toBeVisible()
  if (!await list.isVisible()) await toggle.click()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await list.getByRole('button', { name: '장소 전체 관리', exact: true }).click()
}
const listToggle = page => page.locator('.record-map-sidebar__header').getByRole('button', { name: /^목록 (열기|접기)$/ })

test('the amount panel stays usable in record map dialogs', async ({ page }) => {
  await signedIn(page, 'default')
  await openMap(page, { plan: 90 })
  await expectPanelUsable(page, '#my-map header')
  const imports = await openImport(page)
  await expectPanelUsable(page, 'travel import dialog')
  await imports.getByRole('button', { name: '창 닫기', exact: true }).click()
  await page.getByRole('button', { name: '지도 공유', exact: true }).click()
  await expectPanelUsable(page, 'map share dialog')
  await page.goto('/#travel')
  await page.reload()
  await openPlaces(page)
  await expect(page.locator('.record-map-sidebar__header')).toBeVisible()
  const add = page.getByRole('button', { name: '＋ 장소 추가', exact: true })
  if (!await add.isVisible()) await page.locator('.record-map-add > summary').click()
  await add.click()
  await expect(page.getByRole('dialog', { name: '장소 저장', exact: true })).toBeVisible()
  await expectPanelUsable(page, 'place dialog')
})

test('the amount panel stays usable on fullscreen maps', async ({ page }) => {
  await signedIn(page, 'default')
  await openMap(page)
  await page.locator('.travel-map').first().getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(page.locator('.travel-map--fullscreen')).toBeVisible()
  await expectPanelUsable(page, '#my-map fullscreen')
  await page.getByRole('button', { name: '전체 화면 종료', exact: true }).click()
  await page.getByRole('button', { name: '내 장소', exact: true }).click()
  await expect(page.locator('.record-map-sidebar__header')).toBeVisible()
  await expectPanelUsable(page, 'places workspace')
  await page.locator('.record-map-frame').getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(page.locator('.travel-map--fullscreen')).toBeVisible()
  await expectPanelUsable(page, 'places workspace fullscreen')
})

test('the amount panel stays usable on the public map pages', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: {} })
    if (path.startsWith(`/api/record-map/public/${token}`)) return route.fulfill({ json: publicOverview })
    if (path.startsWith('/api/travel/public/map-shares/')) return route.fulfill({ json: { title: '공유 여행', ownerDisplayName: 'QA', plans: [], markers: [], routes: [], photoPins: [], photoClusters: [] } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/#record-map-share/${token}`)
  await expect(page.locator('[data-amount-privacy-page-slot] > .amount-privacy-control')).toBeVisible()
  await expectPanelUsable(page, 'public record map')
  await page.goto(`/#travel-share/${token}`)
  await expect(page.locator('.public-map-share-hero [data-amount-privacy-page-slot] > .amount-privacy-control')).toBeVisible()
  await expectPanelUsable(page, 'public travel map')
})

// Pin text is SVG: its fill is compared with the white centre of the pin.
function pinTextContrast(text) {
  const luminance = value => value.match(/[\d.]+/g).slice(0, 3).map(Number).reduce((sum, channel, index) => {
    const n = channel / 255
    return sum + [0.2126, 0.7152, 0.0722][index] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
  }, 0)
  const a = luminance(getComputedStyle(text).fill)
  const b = luminance(getComputedStyle(text.parentElement.querySelector('.travel-map-pin-glyph__center')).fill)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

for (const theme of ['default', 'toss']) {
  test(`pin text and counts are readable in the ${theme} theme, also fullscreen`, async ({ page }) => {
    const state = await signedIn(page, theme)
    seedPhotoRecord(state)
    state.memories.push({ id: 502, planId: 90, memoryDate: '2026-10-02', title: '서울', placeName: '서울', country: '대한민국', region: '서울', latitude: 37.55, longitude: 126.97 })
    await openMap(page, { plan: 90 })
    await page.getByRole('button', { name: /^핀/ }).first().click()
    const readPins = async () => {
      for (const selector of ['.travel-map-pin-glyph__label', '.travel-map-pin-glyph__count']) {
        const text = page.locator(selector).first()
        await expect(text).toBeAttached()
        await expect.poll(() => text.evaluate(pinTextContrast), { message: selector }).toBeGreaterThanOrEqual(4.5)
      }
    }
    await readPins()
    await page.locator('.travel-map').first().getByRole('button', { name: '전체 화면', exact: true }).click()
    await expect(page.locator('.travel-map--fullscreen')).toBeVisible()
    await readPins()
  })

  test.describe(`${theme} theme`, () => {
    test('public record map share keeps search and list buttons free', async ({ page }) => {
      await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
      await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
      await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/auth/me') return route.fulfill({ status: 401, json: {} })
        if (path.startsWith(`/api/record-map/public/${token}`)) return route.fulfill({ json: publicOverview })
        return route.fulfill({ json: {} })
      })
      await page.goto(`/#record-map-share/${token}`)
      await expectUncovered(page.getByRole('button', { name: '지도 검색', exact: true }), '검색')
      await expectUncovered(listToggle(page), '목록 버튼')
      await listToggle(page).click()
      await expectUncovered(listToggle(page), '목록 버튼 (전환 뒤)')
      await expectUncovered(page.locator('.leaflet-control-attribution'), '출처')
      await expectUncovered(page.locator('.amount-privacy-control > summary'), '금액 컨트롤')
    })

    test('record map home keeps attribution, add and map management free', async ({ page }) => {
      await signedIn(page, theme)
      await page.goto('/#travel')
      await expect(page.locator('.pet-companion__dock')).toHaveCount(1)
      await expectUncovered(page.locator('.leaflet-control-attribution').first(), '출처')
      await expectUncovered(page.getByRole('button', { name: '추가', exact: true }), '추가')
      await expectUncovered(page.locator('.unified-map__menu--maps > summary'), '내 지도')
      await expectUncovered(page.locator('.unified-map__menu--view > summary'), '보기')
      await expectUncovered(page.getByRole('combobox', { name: '장소·주소 검색' }), '검색')
    })

    for (const narrow of [false, true]) test(`the new place card keeps save, attribution, its pin and the navigation free${narrow ? ' at 1024x768' : ''}`, async ({ page }, info) => {
      test.skip(narrow && info.project.name.includes('mobile'), 'desktop width')
      if (narrow) await page.setViewportSize({ width: 1024, height: 768 })
      await signedIn(page, theme)
      await page.goto('/#travel')
      await expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
      await expect(page.locator('.pet-companion__dock')).toHaveCount(1)
      const box = await page.locator('.travel-map__canvas').boundingBox()
      await page.mouse.click(box.x + box.width * .5, box.y + box.height * .6)
      const card = page.getByRole('region', { name: '새 장소' })
      for (const fullscreen of [false, true]) {
        if (fullscreen) await page.getByRole('button', { name: '전체 화면', exact: true }).click()
        await expectUncovered(card.getByRole('button', { name: '저장', exact: true }), '저장')
        await expect.poll(() => page.evaluate(() => {
          const pet = document.querySelector('.pet-companion__dock')
          if (!pet?.getClientRects().length) return false
          const a = pet.getBoundingClientRect(), b = document.querySelector('.map-sheet--card').getBoundingClientRect()
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
        }), { message: 'pet on the new place card' }).toBe(false)
        await expectUncovered(page.locator('.leaflet-control-attribution').first(), '출처')
        await expectUncovered(page.locator('.leaflet-marker-icon[title^="검색 후보 새"]'), '새 핀')
        for (const name of ['지도 축소', '지도 확대', '전체 보기']) await expectUncovered(page.getByRole('button', { name, exact: true }), name)
        await expectUncovered(page.locator('.unified-map__navigation .amount-privacy-control > summary'), '금액 컨트롤')
      }
    })

    test('the record list and the place card keep attribution and navigation free', async ({ page }, info) => {
      // The narrowest desktop width in the plan: there the card reaches under the pet's corner.
      if (!info.project.name.includes('mobile')) await page.setViewportSize({ width: 1024, height: 768 })
      await signedIn(page, theme)
      await page.route('**/api/record-map/overview**', route => route.fulfill({ json: publicOverview }))
      await page.route('**/api/record-map/map**', route => route.fulfill({ json: publicOverview }))
      await page.route('**/api/record-map/viewport**', route => route.fulfill({ json: publicOverview }))
      await page.goto('/#travel')
      await expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
      await expect(page.locator('.pet-companion__dock')).toHaveCount(1)
      const list = page.getByRole('region', { name: '목록', exact: true })
      const toggle = page.getByRole('button', { name: '목록', exact: true })
      const card = page.getByRole('region', { name: '선택한 지도 항목' })
      const free = async stage => {
        await expectUncovered(page.locator('.leaflet-control-attribution').first(), `${stage} 출처`)
        for (const name of ['지도 축소', '지도 확대', '전체 보기']) await expectUncovered(page.getByRole('button', { name, exact: true }), `${stage} ${name}`)
        await expectUncovered(page.locator('.unified-map__navigation .amount-privacy-control > summary'), `${stage} 금액 컨트롤`)
      }
      for (const fullscreen of [false, true]) {
        if (fullscreen) await page.getByRole('button', { name: '전체 화면', exact: true }).click()
        if (!await list.count()) {
          await expectUncovered(toggle, '목록 단추')
          await toggle.click()
        }
        await free('목록')
        // A fullscreen map is a dialog, whose section rule must not let pins show through the sheet.
        await expect(list, '목록 바탕').not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expectUncovered(list.getByRole('button', { name: '관리', exact: true }), '관리')
        await list.getByRole('button', { name: /서울 카페/ }).click()
        await free('카드')
        await expect(card, '카드 바탕').not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        for (const name of ['닫기', '자세히', '지도에 담기']) await expectUncovered(card.getByRole('button', { name, exact: true }), `카드 ${name}`)
        // The pet steps up out of the card's corner; fullscreen and a phone's card hide it.
        await expect.poll(() => page.evaluate(() => {
          const pet = document.querySelector('.pet-companion__dock')
          if (!pet?.getClientRects().length) return false
          const a = pet.getBoundingClientRect(), b = document.querySelector('.map-item-card').getBoundingClientRect()
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
        }), { message: 'pet on the card' }).toBe(false)
        await card.getByRole('button', { name: '닫기', exact: true }).click()
        await expect(card).toHaveCount(0)
      }
    })

    test('a short phone keeps the navigation, the amount control and 목록 clear of the pet', async ({ page }, info) => {
      test.skip(!info.project.name.includes('mobile'), 'phone only')
      await page.setViewportSize({ width: 320, height: 640 })
      await signedIn(page, theme)
      await page.goto('/#travel')
      await expect(page.locator('.pet-companion__dock')).toBeVisible()
      for (const name of ['지도 축소', '지도 확대', '전체 보기', '전체 화면', '추가']) await expectUncovered(page.getByRole('button', { name, exact: true }), name)
      await expectUncovered(page.getByRole('button', { name: '목록', exact: true }), '목록')
      await expectUncovered(page.locator('.unified-map__navigation .amount-privacy-control > summary'), '금액 컨트롤')
      await expectUncovered(page.locator('.leaflet-control-attribution').first(), '출처')
    })

    test('the place dialog save button is free', async ({ page }) => {
      await signedIn(page, theme)
      await page.goto('/#travel')
      await openPlaces(page)
      const add = page.getByRole('button', { name: '＋ 장소 추가', exact: true })
      await expect(page.locator('.record-map-sidebar__header')).toBeVisible()
      if (!await add.isVisible()) await page.locator('.record-map-add > summary').click()
      await add.click()
      const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
      await expectUncovered(dialog.getByRole('button', { name: '장소 저장', exact: true }), '장소 저장')
    })

    test('the travel import save button is free', async ({ page }) => {
      await signedIn(page, theme)
      await openMap(page, { plan: 90 })
      const dialog = await openImport(page)
      await fileInput(dialog).setInputFiles(gpxFile('walk.gpx', { start: '2026-10-02T03:00:00Z' }))
      await expect(dialog.locator('li.travel-import-item')).toHaveCount(1)
      await expectUncovered(dialog.getByRole('button', { name: '저장', exact: true }), '저장')
    })

    test('the full width places screen keeps the list button and attribution free with the pet on screen', async ({ page }) => {
      await signedIn(page, theme)
      await openMap(page)
      await page.getByRole('button', { name: '내 장소', exact: true }).click()
      await expect(page.locator('.record-map-sidebar__header')).toBeVisible()
      await expect(page.locator('.pet-companion__dock')).toHaveCount(1)
      const toggle = listToggle(page)
      if (await toggle.getAttribute('aria-label') === '목록 접기') await toggle.click()
      await expectUncovered(page.getByRole('button', { name: '목록 열기', exact: true }), '목록 열기')
      await expectUncovered(page.locator('.record-map-frame .leaflet-control-attribution'), '출처')
      // The opened list must leave the attribution free too.
      await page.getByRole('button', { name: '목록 열기', exact: true }).click()
      await expectUncovered(listToggle(page), '목록 접기')
      await expectUncovered(page.locator('.record-map-frame .leaflet-control-attribution'), '출처 (목록 열림)')
    })
  })
}
