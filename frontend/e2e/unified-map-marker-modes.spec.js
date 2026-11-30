import { expect, test } from '@playwright/test'

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6x1sAAAAASUVORK5CYII=', 'base64')
const own = { latitude: 37.55, longitude: 126.97 }
const shared = { latitude: 37.55, longitude: 126.974 }
const unrelated = { latitude: 37.548, longitude: 126.972 }
const ownPlans = [{ id: 9, name: '다른 여행' }, { id: 1, name: '내 여행' }]
const ownedProjection = {
  markers: [
    { ...own, id: 21, planId: 1, title: '내 사진 기록' },
    { ...unrelated, id: 22, planId: 1, title: '사진 없는 장소' },
  ],
  photoPins: [{ ...own, mediaId: 60, clusterId: 71, recordId: 21, planId: 1, title: '내 썸네일', photoUrl: '/fixture-photo.png' }],
  photoClusters: [{ ...own, id: 71, representativeMediaId: 60, representativeRecordId: 21, planId: 1, title: '내 썸네일', photoCount: 1, representativePhotoUrl: '/fixture-photo.png' }],
  routes: [],
}

async function openMap(page, { includePlacePhoto = false } = {}) {
  const placePhoto = '/api/record-map/photos/60/content'
  const places = includePlacePhoto ? [{ id: 117, name: '앨범 사진이 있는 내 장소', visited: true, latitude: 37.546, longitude: 126.966 }] : []
  const visits = includePlacePhoto ? [{ id: 118, placeId: 117, title: '방문 사진', date: '2026-10-01', photos: [{ id: 'photo:60', photoUrl: placePhoto, name: '방문 사진' }] }] : []
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/fixture-photo.png*', route => route.fulfill({ contentType: 'image/png', body: image }))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-fixture', displayName: '지도 검증', active: true, admin: false } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: { myPlaces: includePlacePhoto, myTrips: true, sharedTrips: true } } })
    if (path === '/api/record-map/map' || path === '/api/record-map/viewport') return route.fulfill({ json: { collections: [], places, visits, totalPages: places.length ? 1 : 0 } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path === '/api/travel/my-map') return route.fulfill({ json: ownedProjection })
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { plans: ownPlans } })
    if (path === '/api/travel/plans') return route.fulfill({ json: ownPlans })
    if (path === '/api/travel/plans/1') return route.fulfill({ json: {
      id: 1, name: '내 여행', status: 'COMPLETED', startDate: '2026-10-01', endDate: '2026-10-02',
      memoryRecords: [{ ...own, id: 21, title: '원본 기록 제목', memoryDate: '2026-10-01' }],
      budgetItems: [], records: [], mediaItems: [], routeSegments: [],
    } })
    if (path === '/api/record-map/home/shared-trips') return route.fulfill({ json: {
      items: [{ shareId: 3, planId: 2, name: '공유 여행', records: [{ ...shared, id: 21, title: '공유 사진 기록' }],
        photos: [{ ...shared, id: 60, recordId: 21, contentUrl: '/api/travel/record-shares/3/media/60/content' }], routes: [] }],
      hasNext: false,
    } })
    if (path.endsWith('/content')) return route.fulfill({ contentType: 'image/png', body: image })
    return route.fulfill({ json: {} })
  })

  await page.goto('/#travel')
  const map = page.locator('.unified-map')
  await expect(map).toHaveAttribute('aria-busy', 'false')
  return map
}

test('통합 지도에서 같은 기록은 썸네일과 일반 핀을 겹쳐 표시하지 않는다', async ({ page }) => {
  const map = await openMap(page)
  const pane = map.locator('.leaflet-marker-pane')
  await expect(pane.locator('.travel-map-photo-cluster')).toHaveCount(2)
  await expect(pane.locator('.travel-map-pin-glyph--record')).toHaveCount(1)
  await expect(pane.locator('[title^="사진 없는 장소"]')).toBeVisible()

  await map.getByText('레이어 및 설정', { exact: true }).click()
  await map.getByLabel('표시 모드').selectOption('pin')
  await expect(pane.locator('.travel-map-photo-cluster')).toHaveCount(0)
  await expect(pane.locator('.leaflet-marker-icon')).toHaveCount(3)
  await expect(pane.locator('.travel-map-pin-glyph--record')).toHaveCount(1)
})

test('내 여행 썸네일의 상세 이동에 지도용 ID가 아닌 원본 기록 ID를 사용한다', async ({ page }) => {
  const map = await openMap(page)
  await map.locator('.leaflet-marker-pane [title^="내 썸네일"]').click()
  await page.getByRole('button', { name: '상세 보기 및 관리' }).click()
  await expect(page.locator('.travel-modal').getByRole('textbox', { name: '제목', exact: true })).toHaveValue('원본 기록 제목')
})

test('터치 기능이 있는 데스크톱에서도 지도 위 마우스 휠로 확대된다', async ({ page, isMobile }) => {
  test.skip(isMobile, '마우스가 달린 터치 데스크톱을 재현한다')
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => 5 }))
  const map = await openMap(page)
  const canvas = map.locator('.travel-map__canvas')
  const zoom = map.locator('[aria-label="지도 확대 수준"]')
  await expect(map.locator('.leaflet-marker-pane .travel-map-photo-cluster')).toHaveCount(2)
  const before = Number(await zoom.textContent())
  await canvas.hover({ position: { x: 310, y: 230 } })
  await page.mouse.wheel(0, -240)
  await expect.poll(async () => Number(await zoom.textContent()), { timeout: 2500 }).toBeGreaterThan(before)
  const increased = Number(await zoom.textContent())
  await page.mouse.wheel(0, 240)
  await expect.poll(async () => Number(await zoom.textContent()), { timeout: 2500 }).toBeLessThan(increased)
})

test('첫 사진 핀 클릭은 미리보기, 미리보기 사진 클릭은 큰 사진을 연다', async ({ page, isMobile }) => {
  const map = await openMap(page)
  const marker = map.locator('.leaflet-marker-pane [title^="내 썸네일"]')
  await expect(marker).toBeVisible()
  const originalMarker = await marker.elementHandle()
  const canvas = map.locator('.travel-map__canvas')
  const geometry = () => canvas.evaluate(element => ({ y: element.getBoundingClientRect().top + scrollY, height: element.offsetHeight }))
  const originalCanvas = await geometry()
  if (isMobile) await marker.tap()
  else await marker.click()
  const preview = map.locator('.travel-map-pin-popup')
  await expect(preview.getByText('내 썸네일', { exact: true })).toBeVisible({ timeout: 2000 })
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const selectedCanvas = await geometry()
  // Selection controls must not consume map height or push the map away from the pointer.
  expect(Math.abs(selectedCanvas.y - originalCanvas.y)).toBeLessThanOrEqual(1)
  expect(Math.abs(selectedCanvas.height - originalCanvas.height)).toBeLessThanOrEqual(1)
  expect(await originalMarker.evaluate(element => element.isConnected)).toBe(true)
  await originalMarker.dispose()
  await expect(page.locator('[data-map-photo-detail="true"]')).toHaveCount(0)
  const openPhoto = preview.getByRole('button', { name: '핀 사진 크게 보기', exact: true })
  await openPhoto.click()
  const lightbox = page.locator('[data-map-photo-detail="true"]')
  await expect(lightbox.getByText('내 썸네일', { exact: true }).first()).toBeVisible({ timeout: 2500 })
  await expect(lightbox.locator('.travel-lightbox__image')).toHaveAttribute('src', /fixture-photo\.png/)
  await lightbox.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(lightbox).toHaveCount(0)
  await expect(openPhoto).toBeFocused()
})

test('전체 화면에서 같은 공유 여행 사진 핀을 다시 누르면 큰 사진을 연다', async ({ page, isMobile }) => {
  const map = await openMap(page)
  await map.getByRole('button', { name: '전체 화면', exact: true }).click()
  const fullscreen = map.locator('.travel-map--fullscreen')
  const marker = fullscreen.locator('.leaflet-marker-pane .leaflet-marker-icon:has(img[src*="/record-shares/3/media/60/content"])')
  if (isMobile) await marker.tap()
  else await marker.click()
  await expect(fullscreen.locator('.travel-map-pin-popup')).toBeVisible({ timeout: 2000 })
  if (isMobile) await marker.tap()
  else await marker.click()
  const lightbox = fullscreen.locator('[data-map-photo-detail="true"]')
  await expect(lightbox).toBeVisible({ timeout: 2500 })
  await expect(lightbox.locator('.travel-lightbox__image')).toHaveAttribute('src', /\/api\/travel\/record-shares\/3\/media\/60\/content/)
  await page.keyboard.press('Escape')
  await expect(lightbox).toHaveCount(0)
  await expect(fullscreen.locator('.travel-map-pin-popup')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(fullscreen.locator('.travel-map-pin-popup')).toHaveCount(0)
  await expect(fullscreen).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(fullscreen).toHaveCount(0)
})

test('내 장소 사진은 원본 권한 오류를 안내하고 같은 경로로 다시 시도한다', async ({ page }) => {
  const map = await openMap(page, { includePlacePhoto: true })
  let attempts = 0
  await page.route(/\/api\/record-map\/photos\/60\/content$/, route => {
    attempts += 1
    return attempts === 1 ? route.fulfill({ status: 403 }) : route.fulfill({ contentType: 'image/png', body: image })
  })
  const marker = map.locator('.leaflet-marker-pane .leaflet-marker-icon:has(img[src*="/record-map/photos/60/content"])')
  await marker.click()
  await map.locator('.travel-map-pin-popup').getByRole('button', { name: '핀 사진 크게 보기', exact: true }).click()
  const lightbox = page.locator('[data-map-photo-detail="true"]')
  await expect(lightbox.getByRole('alert')).toContainText('사진을 불러오지 못했습니다.')
  await lightbox.getByRole('button', { name: '다시 시도', exact: true }).click()
  await expect(lightbox.locator('.travel-lightbox__image')).toHaveAttribute('src', '/api/record-map/photos/60/content')
  expect(attempts).toBeGreaterThanOrEqual(2)
})
