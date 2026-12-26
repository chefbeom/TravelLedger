import { expect, test } from '@playwright/test'

const north = { id: 11, name: '서울 장소', latitude: 37.55, longitude: 126.97, collectionIds: [], visited: true }
const south = { id: 12, name: '부산 장소', latitude: 35.15, longitude: 129.06, collectionIds: [], visited: true }
const layer = place => ({ type: 'PLACE', sourceId: String(place.id), visible: true, label: place.name })
const personalMaps = [
  { id: 1, name: '서울 나들이', revision: 0, layers: [layer(north)] },
  { id: 2, name: '부산 여행', revision: 0, layers: [layer(south)] },
  { id: 3, name: '빈 지도', revision: 0, layers: [] },
]

async function openHome(page, { places = [north, south], maps = personalMaps, savedView = null, placesReady = null, hash = 'travel' } = {}) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-owner', active: true, admin: false } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: savedView } })
    if (path.startsWith('/api/account/preferences/layout-settings/')) return route.fulfill({ json: { scope: path.split('/').at(-1), version: 1, payload: null } })
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) {
      if (placesReady) await placesReady
      return route.fulfill({ json: { totalPages: 1, places, collections: [], visits: [] } })
    }
    if (path === '/api/record-map/personal-maps') return route.fulfill({ json: maps })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { plans: [] } })
    if (path === '/api/travel/plans') return route.fulfill({ json: [] })
    if (path === '/api/record-map/home/shared-trips') return route.fulfill({ json: { items: [], hasNext: false } })
    return route.fulfill({ json: {} })
  })
  await page.goto(`/#${hash}`)
}

const homeMap = page => page.locator('.record-map-home__map')
const pins = page => homeMap(page).locator('.leaflet-marker-pane .leaflet-marker-icon')
// The personal map button is a menu; its last item opens the management panel.
const manageButton = page => homeMap(page).locator('.unified-map__menu--maps > summary')
const openPanel = async page => {
  await manageButton(page).click()
  await homeMap(page).getByRole('button', { name: '내 지도 관리', exact: true }).click()
}
const panel = page => page.getByRole('region', { name: '내 지도 관리', exact: true })
const closePanel = page => page.locator('.record-map-home__personal > header').getByRole('button', { name: '닫기', exact: true }).click()
const ready = page => expect(homeMap(page).locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
// 관리 → 장소 전체 관리 in the list; a phone has the list closed at first.
async function openPlaces(page) {
  const list = page.getByRole('region', { name: '목록', exact: true })
  const toggle = page.getByRole('button', { name: '목록', exact: true })
  await expect(list.or(toggle).first()).toBeVisible()
  if (!await list.isVisible()) await toggle.click()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await list.getByRole('button', { name: '장소 전체 관리', exact: true }).click()
}
const openMenu = page => homeMap(page).getByText('보기', { exact: true }).click()

// True when the pin named after the place is on screen and nothing covers it.
const uncovered = (page, place) => homeMap(page).locator(`.leaflet-marker-pane [title^="${place.name}"]`).evaluate(pin => {
  const rect = pin.getBoundingClientRect()
  return pin.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
}, undefined, { timeout: 500 }).catch(() => false)

const camera = page => homeMap(page).locator('.unified-map').evaluate(root => ({
  zoom: root.querySelector('[aria-label="지도 확대 수준"]').textContent,
  pane: root.querySelector('.leaflet-map-pane').style.transform,
  tiles: [...root.querySelectorAll('.leaflet-tile')].map(tile => tile.getAttribute('src')).sort(),
}))

test('개인 지도를 바꾸면 그 지도의 기록으로 이동하고 패널을 닫아도 이름이 남는다', async ({ page }) => {
  await openHome(page)
  await ready(page)
  await expect(manageButton(page)).toHaveText('내 지도: 전체 기록')
  // A manual zoom must not stop the explicit choice from moving the map.
  await page.getByRole('button', { name: '지도 확대', exact: true }).click()
  await openPanel(page)

  await panel(page).getByLabel('지도 선택').selectOption('1')
  await expect(pins(page)).toHaveCount(1)
  await expect.poll(() => uncovered(page, north)).toBe(true)
  await panel(page).getByLabel('지도 선택').selectOption('2')
  // Busan is hundreds of kilometres off the Seoul view, so seeing it proves the camera moved.
  await expect.poll(() => uncovered(page, south)).toBe(true)

  await closePanel(page)
  await expect(manageButton(page)).toHaveText('내 지도: 부산 여행')
  await expect(manageButton(page)).toHaveAttribute('title', '부산 여행')

  await openPanel(page)
  await panel(page).getByLabel('지도 선택').selectOption({ label: '전체 기록' })
  // On a phone the open panel and the two toolbar rows leave so little height that the fit
  // is one level further out and Seoul and Busan share one pin. Both must still be counted
  // in pins that are on screen and uncovered.
  const onScreen = () => pins(page).evaluateAll(all => all.reduce((sum, pin) => {
    const rect = pin.getBoundingClientRect()
    if (!pin.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return sum
    return sum + Number(pin.querySelector('.travel-map-pin-glyph__count')?.textContent || 1)
  }, 0))
  await expect.poll(onScreen).toBe(2)
  // With the panel closed, showing everything separates the two places again.
  await closePanel(page)
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  await expect(pins(page)).toHaveCount(2)
  await expect.poll(() => uncovered(page, north)).toBe(true)
  await expect.poll(() => uncovered(page, south)).toBe(true)
})

test('기록이 없는 개인 지도는 지도를 움직이지 않고 안내한다', async ({ page }) => {
  await openHome(page)
  await ready(page)
  await openPanel(page)
  await panel(page).getByLabel('지도 선택').selectOption('1')
  await expect.poll(() => uncovered(page, north)).toBe(true)
  // Let the fit animation settle before recording the camera.
  await page.waitForTimeout(600)
  const before = await camera(page)

  await panel(page).getByLabel('지도 선택').selectOption('3')
  await expect(pins(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '이 지도에는 아직 기록이 없습니다. 내 지도 관리에서 담아 주세요.' })).toBeVisible()
  await page.waitForTimeout(600)
  expect(await camera(page)).toEqual(before)
  await expect(page.getByText('아직 지도에 기록이 없습니다.', { exact: true })).toHaveCount(0)
})

test('저장한 보기는 불러오는 동안 한 조작을 덮지 않는다', async ({ page }) => {
  let release
  const placesReady = new Promise(resolve => { release = resolve })
  await openHome(page, { placesReady, savedView: { myPlaces: false, myTrips: true, sharedTrips: false } })
  await openMenu(page)
  await homeMap(page).getByLabel('내 여행', { exact: true }).uncheck()
  release()
  await ready(page)
  await expect(homeMap(page).getByLabel('내 장소', { exact: true })).toBeChecked()
  await expect(homeMap(page).getByLabel('내 여행', { exact: true })).not.toBeChecked()
  await expect(page.getByText('저장한 보기 적용 중')).toHaveCount(0)
  await expect(pins(page)).toHaveCount(2)
  await expect(homeMap(page).getByRole('button', { name: '저장한 보기 적용' })).toBeVisible()
})

test('저장한 보기 표시는 조작하면 사라지고 빈 결과는 전체로 되돌린다', async ({ page }) => {
  await openHome(page, { savedView: { myPlaces: true, myTrips: false, sharedTrips: false, selectedCollection: '999' } })
  await ready(page)
  await expect(page.getByText('저장한 보기 적용 중')).toBeVisible()
  await openMenu(page)
  // The deleted collection is ignored instead of hiding every place.
  await expect(homeMap(page).getByLabel('모음')).toHaveValue('')
  await expect(pins(page)).toHaveCount(2)
  await homeMap(page).getByLabel('내 여행', { exact: true }).check()
  await expect(page.getByText('저장한 보기 적용 중')).toHaveCount(0)
})

test('표시할 기록이 없는 저장한 보기는 전체를 보여 준다', async ({ page }) => {
  await openHome(page, { savedView: { myPlaces: false, myTrips: true, sharedTrips: false } })
  await ready(page)
  await expect(page.getByRole('status').filter({ hasText: '저장한 보기에 표시할 기록이 없어 전체를 보여 줍니다.' })).toBeVisible()
  await expect(pins(page)).toHaveCount(2)
  await expect(page.getByText('저장한 보기 적용 중')).toHaveCount(0)
})

test('기록이 없으면 빈 상태에서 장소를 추가할 수 있다', async ({ page }) => {
  await openHome(page, { places: [], maps: [] })
  await ready(page)
  const empty = page.getByRole('status').filter({ hasText: '아직 지도에 기록이 없습니다.' })
  await expect(empty).toBeVisible()
  await empty.getByRole('button', { name: '장소 추가', exact: true }).click()
  // The same picking as ＋ 추가 → 장소: no dialog, a card on the map.
  await expect(page.getByText('지도를 누르거나 위에서 검색하세요.')).toBeVisible()
  await expect(empty).toHaveCount(0)
  await page.getByRole('button', { name: '지도 가운데에 놓기' }).click()
  await expect(page.getByRole('region', { name: '새 장소', exact: true })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('기록이 있으면 보기에 걸러졌을 때와 빈 지역을 볼 때 없다고 안내하지 않는다', async ({ page }) => {
  await openHome(page)
  await ready(page)
  await expect(pins(page)).toHaveCount(2)
  await openMenu(page)
  await page.getByLabel('지도 빠른 보기').selectOption('routes')
  await openMenu(page)
  const filtered = page.getByRole('status').filter({ hasText: '지금 보기에 표시할 기록이 없습니다.' })
  await expect(filtered).toBeVisible()
  await expect(page.getByText('아직 지도에 기록이 없습니다.', { exact: true })).toHaveCount(0)
  await filtered.getByRole('button', { name: '내 기록 전체', exact: true }).click()
  await expect(pins(page)).toHaveCount(2)
  await expect(filtered).toHaveCount(0)

  // The viewport answer for an empty area must not read as "no records yet".
  let emptyAreas = 0
  await page.route('**/api/record-map/viewport*', route => { emptyAreas++; return route.fulfill({ json: { totalPages: 1, places: [], collections: [], visits: [] } }) })
  await page.getByRole('button', { name: '지도 확대', exact: true }).click()
  await expect.poll(() => emptyAreas).toBeGreaterThan(0)
  await expect(pins(page)).toHaveCount(0)
  await expect(page.getByText('아직 지도에 기록이 없습니다.', { exact: true })).toHaveCount(0)
})

for (const route of ['my-map', 'travel-log', 'photo-album', 'travel-money']) {
  test(`#${route}의 기록 지도로 링크가 기록 지도를 연다`, async ({ page }) => {
    await openHome(page, { hash: route })
    // The trip map has its way back on the map itself; the other travel screens have the line above them.
    const above = page.getByRole('link', { name: '기록 지도로', exact: true })
    const link = route === 'my-map' ? page.getByRole('link', { name: '기록 지도', exact: true }) : above
    await expect(link).toBeVisible()
    if (route === 'my-map') await expect(above).toHaveCount(0)
    if (page.viewportSize().width <= 760) expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44)
    // No home map is built before a map is needed.
    if (route !== 'my-map') await expect(page.locator('.record-map-home')).toHaveCount(0)
    await link.click()
    await expect(page).toHaveURL(/#travel$/)
    await ready(page)
    await expect(link).toHaveCount(0)
  })
}

test('금액 컨트롤은 지도 컨트롤과 도크 머리글의 자리에 놓인다', async ({ page }) => {
  await openHome(page)
  await ready(page)
  const navigation = page.getByRole('navigation', { name: '지도 컨트롤' })
  await expect(navigation.locator('.amount-privacy-control')).toBeVisible()
  await openPlaces(page)
  const header = page.locator('.record-map-hub__dock-header')
  await expect(header.locator('.amount-privacy-control')).toBeVisible()
  await header.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(navigation.locator('.amount-privacy-control')).toBeVisible()
})
