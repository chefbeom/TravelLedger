import { test, expect } from '@playwright/test'

const places = [
  { id: 1, name: '서울', latitude: 37.55, longitude: 126.97, collectionIds: [], visited: true },
  { id: 2, name: '부산', latitude: 35.18, longitude: 129.07, collectionIds: [], visited: true },
]
const result = (rows = []) => ({ totalPages: 1, collections: [], visits: [], places: rows })
const zoom = async page => Number(await page.getByLabel('지도 확대 수준').innerText())

async function setup(page, { initialPlaces = [], delayInitial = false } = {}) {
  let releaseInitial
  const initialGate = new Promise(resolve => { releaseInitial = resolve })
  const viewportRequests = []
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-user', displayName: '지도 사용자', active: true, admin: false } })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: null } })
    if (path === '/api/record-map/map') {
      if (delayInitial) await initialGate
      return route.fulfill({ json: result(initialPlaces) })
    }
    if (path === '/api/record-map/viewport') {
      // The test releases each actual viewport request after observing the user's zoom.
      return new Promise(resolve => viewportRequests.push({
        url: route.request().url(),
        done: false,
        reply: async function (rows) { if (this.done) return; this.done = true; await route.fulfill({ json: result(rows) }); resolve() },
      }))
    }
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path.includes('counts')) return route.fulfill({ json: { travel: 0 } })
    return route.fulfill({ json: {} })
  })
  await page.goto('/#travel')
  await expect(page.locator('.unified-map')).toBeVisible()
  return { viewportRequests, releaseInitial }
}

async function requestAt(requests, index) {
  await expect.poll(() => requests.length, { message: `viewport request ${index + 1}` }).toBeGreaterThan(index)
  // A resize and a zoom may schedule competing requests. Only the newest
  // response is eligible to update the map; release stale requests first.
  for (const request of requests.slice(0, -1)) if (!request.done) await request.reply([])
  return requests.at(-1)
}

async function changeZoom(page, direction) {
  const before = await zoom(page)
  await page.getByRole('button', { name: direction === 'in' ? '지도 확대' : '지도 축소' }).click()
  await expect.poll(() => zoom(page)).toBe(direction === 'in' ? before + 0.5 : before - 0.5)
  // The real viewport loader is debounced by 180ms after a Leaflet move.
  await page.waitForTimeout(300)
  return zoom(page)
}

test('빈 범위와 재등장 데이터가 번갈아 와도 사용자의 확대·축소를 유지한다', async ({ page }) => {
  const { viewportRequests } = await setup(page)
  await (await requestAt(viewportRequests, 0)).reply([])
  await expect(page.locator('.leaflet-marker-pane .leaflet-marker-icon')).toHaveCount(0)

  const enlarged = await changeZoom(page, 'in')
  await (await requestAt(viewportRequests, 1)).reply(places)
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  await expect.poll(() => zoom(page)).toBe(enlarged)

  const reduced = await changeZoom(page, 'out')
  await (await requestAt(viewportRequests, 2)).reply([])
  await expect(page.locator('.leaflet-marker-pane .leaflet-marker-icon')).toHaveCount(0)
  await expect.poll(() => zoom(page)).toBe(reduced)

  const enlargedAgain = await changeZoom(page, 'in')
  await (await requestAt(viewportRequests, 3)).reply(places)
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  await expect.poll(() => zoom(page)).toBe(enlargedAgain)
})

test('지연된 최초 로딩 중 사용자가 확대하면 완료 후에도 확대 수준을 유지한다', async ({ page }) => {
  const { viewportRequests, releaseInitial } = await setup(page, { initialPlaces: places, delayInitial: true })
  await expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'true')
  const enlarged = await changeZoom(page, 'in')
  releaseInitial()
  await expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  await expect.poll(() => zoom(page)).toBe(enlarged)
  await (await requestAt(viewportRequests, 0)).reply(places)
  await expect.poll(() => zoom(page)).toBe(enlarged)
})

test('사용자가 전체 보기를 누르면 데이터에 맞게 축소한다', async ({ page }) => {
  const { viewportRequests } = await setup(page, { initialPlaces: places })
  await (await requestAt(viewportRequests, 0)).reply(places)
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  const overview = await zoom(page)
  await changeZoom(page, 'in')
  await (await requestAt(viewportRequests, 1)).reply(places)
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  await expect.poll(() => zoom(page)).toBe(overview)
})

test('휠 확대와 창 크기 변경 후에도 배율이 유지된다', async ({ page, isMobile }) => {
  test.skip(isMobile, '휠 조작은 데스크톱에서 검증한다')
  const { viewportRequests } = await setup(page, { initialPlaces: places })
  await (await requestAt(viewportRequests, 0)).reply(places)
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  const before = await zoom(page)
  const canvas = page.locator('.record-map-home__map .travel-map__canvas')
  // Right of the record list, which covers the left 376px of the map on a desktop.
  await canvas.hover({ position: { x: 690, y: 260 } })
  await page.mouse.wheel(0, -240)
  await expect.poll(() => zoom(page)).toBeGreaterThan(before)
  const enlarged = await zoom(page)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(() => zoom(page)).toBe(enlarged)
  await page.waitForTimeout(400)
  await expect.poll(() => zoom(page)).toBe(enlarged)
})

test('모바일 핀치 확대한 뒤에도 배율이 유지된다', async ({ page, isMobile }) => {
  test.skip(!isMobile, '핀치 조작은 모바일에서 검증한다')
  const { viewportRequests } = await setup(page, { initialPlaces: places })
  await (await requestAt(viewportRequests, 0)).reply(places)
  await expect.poll(() => page.locator('.leaflet-marker-pane .leaflet-marker-icon').count()).toBeGreaterThan(0)
  const before = await zoom(page)
  const box = await page.locator('.record-map-home__map .travel-map__canvas').boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  const cdp = await page.context().newCDPSession(page)
  try {
    const points = distance => [{ x: x - distance, y, id: 1 }, { x: x + distance, y, id: 2 }]
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(30) })
    for (const distance of [40, 50, 60, 70, 80, 90]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(distance) })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await cdp.detach() }
  await expect.poll(() => zoom(page)).toBeGreaterThan(before)
  const enlarged = await zoom(page)
  await page.waitForTimeout(600)
  await expect.poll(() => zoom(page)).toBe(enlarged)
})
