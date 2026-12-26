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

async function openMap(page, { includePlacePhoto = false, enableSharedLayer = true, moreTravelData = false, savedView = null } = {}) {
  const placePhoto = '/api/record-map/photos/60/content'
  const places = includePlacePhoto ? [{ id: 117, name: '앨범 사진이 있는 내 장소', visited: true, latitude: 37.546, longitude: 126.966 }] : []
  const visits = includePlacePhoto ? [{ id: 118, placeId: 117, title: '방문 사진', date: '2026-10-01', photos: [{ id: 'photo:60', photoUrl: placePhoto, name: '방문 사진' }] }] : []
  const travelPhoto = { ...ownedProjection.photoPins[0], planName: '내 여행', memoryDate: '2026-10-01', memoryTime: '12:23:00' }
  const secondPhoto = { ...travelPhoto, mediaId: 61, title: '다음 여행 사진', photoUrl: '/fixture-next-photo.png', memoryTime: '12:24:00' }
  const points = [{ latitude: 37.542, longitude: 126.95 }, { latitude: 37.5423, longitude: 126.9502 }]
  const travelRoute = { id: 105, planId: 1, planName: '내 여행', title: '호숫가 산책', routeDate: '2026-10-01', transportMode: '도보', distanceKm: 2.5, durationMinutes: 40, stepCount: 3200, points }
  const projection = moreTravelData ? { ...ownedProjection, photoPins: [travelPhoto, secondPhoto], photoClusters: [{ ...ownedProjection.photoClusters[0], planName: '내 여행', photoCount: 2 }], routes: [travelRoute] }
    : includePlacePhoto && !enableSharedLayer ? { ...ownedProjection, markers: [...ownedProjection.markers, { id: 29, planId: 9, planName: '다른 여행', title: '다른 여행 기록', latitude: 37.559, longitude: 126.979 }] } : ownedProjection
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/fixture-photo.png*', route => route.fulfill({ contentType: 'image/png', body: image }))
  await page.route('**/fixture-next-photo.png*', route => route.fulfill({ contentType: 'image/png', body: image }))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-fixture', displayName: '지도 검증', active: true, admin: false } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: savedView } })
    if (path === '/api/record-map/map' || path === '/api/record-map/viewport') return route.fulfill({ json: { collections: [], places, visits, totalPages: places.length ? 1 : 0 } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path === '/api/travel/my-map') return route.fulfill({ json: projection })
    if (path === '/api/travel/my-map/photo-clusters/71' && moreTravelData) return route.fulfill({ json: {
      photos: [travelPhoto, secondPhoto].map((pin, index) => ({ id: pin.mediaId, title: pin.title, originalFileName: `camera-${pin.mediaId}.jpg`,
        contentUrl: pin.photoUrl, recordId: 21, planId: 1, recordType: 'MEMORY', planName: '내 여행',
        uploadedAt: `2026-10-02T09:0${index}:00`, country: '대한민국', region: '서울', placeName: '호숫가', expenseDate: pin.memoryDate, expenseTime: pin.memoryTime })),
    } })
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
  if (enableSharedLayer) {
    const menu = map.getByText('보기', { exact: true })
    await menu.click()
    await map.getByLabel('공유받은 여행', { exact: true }).check()
    await menu.click()
    await expect(map.locator('.leaflet-marker-pane img[src*="/record-shares/3/media/60/content"]')).toBeVisible()
  }
  return map
}

test('통합 지도에서 같은 기록은 썸네일과 일반 핀을 겹쳐 표시하지 않는다', async ({ page }) => {
  const map = await openMap(page)
  const pane = map.locator('.leaflet-marker-pane')
  await expect(pane.locator('.travel-map-photo-cluster')).toHaveCount(2)
  await expect(pane.locator('.travel-map-pin-glyph--record')).toHaveCount(1)
  await expect(pane.locator('[title^="사진 없는 장소"]')).toBeVisible()

  await map.getByText('보기', { exact: true }).click()
  await map.getByLabel('표시 모드').selectOption('pin')
  await expect(pane.locator('.travel-map-photo-cluster')).toHaveCount(0)
  await expect(pane.locator('.leaflet-marker-icon')).toHaveCount(3)
  await expect(pane.locator('.travel-map-pin-glyph--record')).toHaveCount(1)
})

for (const theme of ['default', 'toss']) {
  test(`고른 핀 뒤에 버튼 색 네모가 생기지 않고 사진 없는 기록은 그렇게 적는다 (${theme})`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
    const map = await openMap(page)
    await map.locator('.leaflet-marker-pane [title^="사진 없는 장소"]').click()
    const glyph = map.locator('.travel-map-pin-glyph.is-active')
    await expect(glyph).toHaveCount(1)
    expect(await glyph.evaluate(element => {
      const style = getComputedStyle(element)
      return [style.backgroundColor, style.backgroundImage, style.borderTopWidth, style.boxShadow]
    })).toEqual(['rgba(0, 0, 0, 0)', 'none', '0px', 'none'])
    await expect(map.locator('.travel-map-pin-popup')).toContainText('사진 없는 기록')
  })
}

test('빠른 보기로 경로·핀·사진·내 장소를 전환하고 다크 테마에서도 지도 타일은 원색을 유지한다', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('calen-theme-mode', 'toss'))
  const map = await openMap(page, { includePlacePhoto: true, enableSharedLayer: false, moreTravelData: true })
  const view = map.getByRole('combobox', { name: '지도 빠른 보기' })
  // The quick view is inside the 보기 menu now; choosing keeps the menu open.
  await map.getByText('보기', { exact: true }).click()
  const pane = map.locator('.leaflet-marker-pane')
  // The route tab of the list counts the routes that are on the map.
  const list = map.getByRole('region', { name: '목록', exact: true })
  const routeCount = async count => {
    if (await list.count()) await expect(list.getByRole('tab', { name: `경로 ${count}`, exact: true })).toBeVisible()
  }
  const travel = pane.locator('img[src*="/fixture-photo.png"]')
  const place = pane.locator('img[src*="/record-map/photos/60/content"]')
  await expect(view).toHaveValue('all')
  await expect(map.locator('.leaflet-tile-pane')).toHaveCSS('filter', 'none')
  await expect(travel.first()).toBeVisible()
  const zoom = map.locator('[aria-label="지도 확대 수준"]')
  const originalZoom = await zoom.textContent()
  await view.selectOption('routes')
  await routeCount(1)
  await expect(map.locator('.leaflet-overlay-pane canvas')).toHaveCount(1)
  await expect(pane.locator('.leaflet-marker-icon')).toHaveCount(0)
  await view.selectOption('pin')
  await expect(pane.locator('.leaflet-marker-icon').first()).toBeVisible()
  await expect(zoom).toHaveText(originalZoom)
  await expect(pane.locator('.travel-map-photo-cluster')).toHaveCount(0)
  await routeCount(0)
  await view.selectOption('cluster')
  await expect(travel.first()).toBeVisible()
  await view.selectOption('places')
  await expect(travel).toHaveCount(0)
  await expect(place.first()).toBeVisible()
  await view.selectOption('all')
  await routeCount(1)
  await expect(travel.first()).toBeVisible()
})

test('내 여행 썸네일의 상세 이동에 지도용 ID가 아닌 원본 기록 ID를 사용한다', async ({ page }) => {
  const map = await openMap(page)
  await map.locator('.leaflet-marker-pane [title^="내 썸네일"]').click()
  await page.getByRole('button', { name: '자세히', exact: true }).click()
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
  // Beside the 368px the list takes on the left.
  await canvas.hover({ position: { x: 690, y: 230 } })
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

test('큰 사진을 보는 동안 말풍선이 다시 그려져도 닫으면 같은 사진의 버튼에 초점이 온다', async ({ page, isMobile }) => {
  const map = await openMap(page)
  const marker = map.locator('.leaflet-marker-pane [title^="내 썸네일"]')
  if (isMobile) await marker.tap()
  else await marker.click()
  const openPhoto = map.locator('.travel-map-pin-popup').getByRole('button', { name: '핀 사진 크게 보기', exact: true })
  await openPhoto.click()
  const lightbox = page.locator('[data-map-photo-detail="true"]')
  await expect(lightbox).toBeVisible()
  // The popup is drawn anew: the button that opened the viewer is gone, one for the same photo stands there.
  await openPhoto.evaluate(element => { element.dataset.old = 'yes'; const next = element.cloneNode(true); delete next.dataset.old; element.replaceWith(next) })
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
  await expect(lightbox.getByRole('button', { name: '수정', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(lightbox).toHaveCount(0)
  await expect(fullscreen.locator('.travel-map-pin-popup')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(fullscreen.locator('.travel-map-pin-popup')).toHaveCount(0)
  await expect(fullscreen).toBeVisible()
  // The list beside a desktop map is the last thing before fullscreen.
  const list = page.getByRole('region', { name: '목록', exact: true })
  await expect(list).toHaveCount(isMobile ? 0 : 1)
  if (!isMobile) {
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    await expect(fullscreen).toBeVisible()
  }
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

test('저장한 보기는 처음부터 전부 적용되고 한 번에 전체로 돌아갈 수 있다', async ({ page }) => {
  const savedView = { myPlaces: false, myTrips: true, sharedTrips: true, selectedTrip: '9' }
  const map = await openMap(page, { includePlacePhoto: true, enableSharedLayer: false, savedView })
  const menu = map.getByText('보기', { exact: true })
  const indicator = map.locator('.record-map-home__status').filter({ hasText: '저장한 보기 적용 중' })
  const expectSavedView = async () => {
    await expect(map.getByLabel('내 장소', { exact: true })).not.toBeChecked()
    await expect(map.getByLabel('내 여행', { exact: true })).toBeChecked()
    await expect(map.getByLabel('공유받은 여행', { exact: true })).toBeChecked()
    await expect(map.getByLabel('내 여행 선택')).toHaveValue('9')
  }
  await expect(indicator).toBeVisible()
  await menu.click()
  await expectSavedView()
  await menu.click()

  await indicator.getByRole('button', { name: '내 기록 전체', exact: true }).click()
  await expect(indicator).toHaveCount(0)
  await menu.click()
  await expect(map.getByLabel('내 장소', { exact: true })).toBeChecked()
  await expect(map.getByLabel('내 여행 선택')).toHaveValue('')
  await expect(map.getByLabel('공유받은 여행', { exact: true })).not.toBeChecked()
  await expect(map.locator('.leaflet-marker-pane img[src*="/record-map/photos/60/content"]')).toBeInViewport()
  await expect(map.locator('.leaflet-marker-pane img[src*="fixture-photo.png"]')).toBeInViewport()
  await map.getByRole('button', { name: '저장한 보기 적용' }).click()
  await expectSavedView()
  await expect(indicator).toBeVisible()
  await map.locator('.unified-map__menu-content').getByRole('button', { name: '내 기록 전체', exact: true }).click()
  await expect(map.getByLabel('내 여행 선택')).toHaveValue('')
  await expect(map.getByLabel('내 장소', { exact: true })).toBeChecked()
})

test('내 지도는 여행 사진 원본 정보와 다음 사진, 여행별 경로 요약·재생 진입을 제공한다', async ({ page }) => {
  const map = await openMap(page, { enableSharedLayer: false, moreTravelData: true })
  await map.locator('.leaflet-marker-pane [title^="내 썸네일"]').click()
  await map.locator('.travel-map-pin-popup').getByRole('button', { name: '핀 사진 크게 보기', exact: true }).click()
  const lightbox = page.locator('.travel-lightbox')
  await expect(lightbox.getByRole('heading', { name: '내 썸네일', exact: true })).toBeVisible()
  await expect(lightbox).toContainText('camera-60.jpg')
  await expect(lightbox).toContainText('대한민국 / 서울 / 호숫가')
  await expect(lightbox.getByRole('button', { name: '수정', exact: true })).toBeVisible()
  await expect(lightbox.getByRole('button', { name: '이 기록에 사진 추가', exact: true })).toBeVisible()
  await lightbox.getByRole('button', { name: '다음 사진', exact: true }).click()
  await expect(lightbox.getByRole('heading', { name: '다음 여행 사진', exact: true })).toBeVisible()
  await expect(lightbox).toContainText('camera-61.jpg')
  await lightbox.getByRole('button', { name: '닫기', exact: true }).first().click()

  const zoom = map.locator('[aria-label="지도 확대 수준"]')
  const previous = Number(await zoom.textContent())
  await map.getByRole('button', { name: '지도 축소' }).click()
  await expect.poll(async () => Number(await zoom.textContent())).toBeLessThan(previous)
  const before = Number(await zoom.textContent())
  // The card of the photo viewed above is still open; on a phone the list opens once it is closed.
  const chosen = page.getByRole('region', { name: '선택한 지도 항목' })
  await chosen.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(chosen).toHaveCount(0)
  const list = map.getByRole('region', { name: '목록', exact: true })
  if (!await list.count()) await map.getByRole('button', { name: '목록', exact: true }).click()
  await list.getByRole('tab', { name: '경로 1' }).click()
  await list.getByRole('button', { name: /호숫가 산책/ }).click()
  const route = page.getByRole('region', { name: '선택한 지도 항목' })
  await expect(route).toContainText('호숫가 산책')
  await expect(route).toContainText('도보 / 2.50km / 40분 / 3,200걸음')
  await expect.poll(async () => Number(await zoom.textContent())).toBeGreaterThan(before)
  await map.locator('.travel-map__canvas').evaluate(element => { element.dataset.kept = 'yes' })
  await route.getByRole('button', { name: '여정 재생', exact: true }).click()
  await expect(page).toHaveURL(/#my-map$/)
  await expect(page.getByRole('combobox', { name: '여행 선택', exact: true })).toHaveValue('1')
  await expect(map.locator('.leaflet-container')).toHaveAttribute('data-kept', 'yes')
  await expect(map.getByRole('region', { name: '여정 재생', exact: true })).toBeVisible()
})
