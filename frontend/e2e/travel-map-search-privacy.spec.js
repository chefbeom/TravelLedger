import { test, expect } from '@playwright/test'

// 장소 검색어는 우리 서버로만 간다. 브라우저가 제3자에게 보내는 요청은 지도 타일뿐이다.
const hit = { name: '서울역', displayName: '서울역, 서울, 대한민국', latitude: 37.556, longitude: 126.971, country: '대한민국', region: '서울' }
const TILE_HOST = /^[abc]\.tile\.openstreetmap\.org$/

async function mock(page, { status = 200, signedIn = true } = {}) {
  const state = { nominatim: 0, searches: [], external: [], tiles: [], errors: [] }
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (!/^https?:$/.test(url.protocol) || ['127.0.0.1', 'localhost'].includes(url.hostname)) return
    if (TILE_HOST.test(url.hostname)) state.tiles.push(url.pathname)
    else state.external.push(url.href)
  })
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('https://nominatim.openstreetmap.org/**', route => {
    state.nominatim += 1
    return route.fulfill({ json: [] })
  })
  await page.route('**/api/**', route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    if (path === '/api/record-map/locations/search') {
      state.searches.push(url.searchParams.get('q'))
      return status === 200 ? route.fulfill({ json: [hit] }) : route.fulfill({ status, json: { message: 'fixture' } })
    }
    if (path === '/api/auth/me') return route.fulfill(!signedIn ? { status: 401, json: {} } : { json: { id: 7, loginId: 'map-user', displayName: '지도 사용자', active: true, admin: false } })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: null } })
    if (path === '/api/record-map/map' || path === '/api/record-map/viewport' || path === '/api/record-map/overview') return route.fulfill({ json: { totalPages: 1, collections: [], visits: [], places: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path.includes('counts')) return route.fulfill({ json: { travel: 0 } })
    return route.fulfill({ json: {} })
  })
  return state
}

async function search(scope, query) {
  const input = scope.getByRole('searchbox')
  await input.fill(query)
  await input.press('Enter')
}

function tileAt(latitude, longitude, zoom) {
  const scale = 2 ** zoom, rad = latitude * Math.PI / 180
  const x = Math.floor((longitude + 180) / 360 * scale)
  const y = Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * scale)
  return `/${zoom}/${x}/${y}.png`
}

// locationSearch prop 없이 직접 마운트해 기본 검색 경로를 확인한다.
// 앱 화면의 다른 요청이 섞이지 않게 로그인 화면 위에 마운트한다.
async function mountPanel(page, { rows } = {}) {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async rows => {
    const { createApp } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Panel } = await import('/src/components/TravelMapPanel.vue')
    document.querySelector('#app').style.display = 'none'
    const host = document.createElement('div')
    host.id = 'search-fixture'
    host.className = 'app-shell'
    document.body.append(host)
    window.pickedLocations = []
    const props = rows ? { locationSearch: async () => rows } : {}
    createApp(Panel, { ...props, onPickLocation: value => window.pickedLocations.push(value) }).mount(host)
  }, rows)
  return page.locator('#search-fixture')
}

test('경로 편집기 검색은 우리 서버로 한 번 보내고 결과를 고르면 지도가 이동한다', async ({ page }) => {
  const state = await mock(page)
  await page.goto('/#travel')
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await page.getByRole('button', { name: '경로', exact: true }).click()
  await expect(page.getByLabel('어디에 넣을까요?')).toHaveValue('')
  await page.getByRole('button', { name: '계속', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '지도 경로 편집' })
  await search(editor, '서울역')

  const result = editor.locator('.travel-map__search-result')
  await expect(result).toHaveCount(1)
  await expect(result.locator('strong')).toHaveText('서울역')
  await expect(editor.getByText('검색: OpenStreetMap', { exact: true })).toBeVisible()
  expect(state.searches).toEqual(['서울역'])

  const target = tileAt(hit.latitude, hit.longitude, 15)
  expect(state.tiles).not.toContain(target)
  await result.click()
  await expect(editor.locator('.leaflet-popup-content strong')).toHaveText('서울역')
  await expect.poll(() => state.tiles).toContain(target)

  expect(state.searches).toEqual(['서울역'])
  expect(state.nominatim).toBe(0)
  expect(state.external).toEqual([])
  expect(state.errors).toEqual([])
})

test('locationSearch 없이 마운트한 지도도 서버 검색만 쓰고 장소 이름을 넘긴다', async ({ page }) => {
  const state = await mock(page, { signedIn: false })
  const panel = await mountPanel(page)

  await search(panel, '역')
  await expect(panel.getByText('두 글자 이상 입력해 주세요.', { exact: true })).toBeVisible()
  expect(state.searches).toEqual([])

  await search(panel, '서울역')
  const result = panel.locator('.travel-map__search-result')
  await expect(result.locator('strong')).toHaveText('서울역')
  await result.click()
  await expect.poll(() => page.evaluate(() => window.pickedLocations)).toEqual([
    { latitude: 37.556, longitude: 126.971, country: '대한민국', region: '서울', placeName: '서울역', displayName: '서울역, 서울, 대한민국' },
  ])

  expect(state.searches).toEqual(['서울역'])
  expect(state.nominatim).toBe(0)
  expect(state.external).toEqual([])
  expect(state.errors).toEqual([])
})

test('이름만 있는 검색 행도 결과 제목과 장소 이름이 채워진다', async ({ page }) => {
  const state = await mock(page, { signedIn: false })
  const panel = await mountPanel(page, { rows: [{ name: '동네 빵집', displayName: '동네 빵집, 마포구', latitude: 37.55, longitude: 126.92 }] })

  await search(panel, '빵집')
  const result = panel.locator('.travel-map__search-result')
  await expect(result.locator('strong')).toHaveText('동네 빵집')
  await result.click()
  await expect.poll(() => page.evaluate(() => window.pickedLocations.map(value => value.placeName))).toEqual(['동네 빵집'])
  expect(state.errors).toEqual([])
})

for (const [status, message] of [[401, '로그인 후 검색할 수 있습니다.'], [500, '검색 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.']]) {
  test(`검색 서버가 ${status}이면 안내만 보이고 제3자로 넘기지 않는다`, async ({ page }) => {
    const state = await mock(page, { status, signedIn: false })
    const panel = await mountPanel(page)
    await search(panel, '서울역')
    await expect(panel.getByText(message, { exact: true })).toBeVisible()
    await expect(panel.locator('.travel-map__search-result')).toHaveCount(0)
    expect(state.searches).toEqual(['서울역'])
    expect(state.nominatim).toBe(0)
    expect(state.external).toEqual([])
    expect(state.errors).toEqual([])
  })
}
