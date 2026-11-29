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

async function openMap(page) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/fixture-photo.png*', route => route.fulfill({ contentType: 'image/png', body: image }))
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-fixture', displayName: '지도 검증', active: true, admin: false } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: { myPlaces: false, myTrips: true, sharedTrips: true } } })
    if (path === '/api/record-map/map') return route.fulfill({ json: { collections: [], places: [], visits: [], totalPages: 0 } })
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
