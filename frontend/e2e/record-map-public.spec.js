import { expect, test } from '@playwright/test'

// The public share page `#record-map-share/<token>`. Mock data copied from the public tests of record-map.spec.js.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6x1sAAAAASUVORK5CYII=', 'base64')
const token = 'a'.repeat(43)
const publicPath = '/api/record-map/public/' + token
const phone = { width: 390, height: 844 }
const desktop = { width: 1440, height: 900 }

function fixture({ includeVisits = true, extra = 0 } = {}) {
  const places = [
    { id: 1, name: '서울 카페', latitude: 37.55, longitude: 126.97, visited: true, region: '서울' },
    { id: 2, name: '도쿄 산책', latitude: 35.6812, longitude: 139.7671, visited: true },
    ...Array.from({ length: extra }, (_, index) => ({ id: 10 + index, name: '연습 장소 ' + (index + 1), latitude: 36 + index * 0.05, longitude: 128 + index * 0.05, visited: false })),
  ]
  const visits = [
    { id: 'visit:1', placeId: 1, title: '첫날 사진', date: '2026-10-12', time: '09:00:00', memo: '첫날 기록', photos: [{ id: 'photo:1', name: 'first.png', photoUrl: '/api/record-map/photos/1/content' }] },
    { id: 'visit:2', placeId: 2, title: '다음날 사진', date: '2026-10-13', time: '12:00:00', memo: '둘째 날', photos: [{ id: 'photo:2', name: 'second.png', photoUrl: '/api/record-map/photos/2/content' }] },
  ]
  return { includeVisits, places, visits, status: 200, requests: [], errors: [], direct: [] }
}

function overview(state, url) {
  const status = url.searchParams.get('state') || 'ALL'
  const keyword = (url.searchParams.get('q') || '').toLowerCase()
  const matching = state.places.filter(p => (status === 'ALL' || (status === 'VISITED') === p.visited) && (!keyword || p.name.toLowerCase().includes(keyword)))
  const isMap = url.pathname.endsWith('/map'), size = isMap ? 500 : Number(url.searchParams.get('size') || 100)
  const page = isMap ? 0 : Number(url.searchParams.get('page') || 0)
  const places = matching.slice(page * size, (page + 1) * size)
  return { title: '주말 맛집', readOnly: true, visitsIncluded: state.includeVisits, collections: [{ id: 10, name: '주말 맛집', colorHex: '#009E8C', memo: null }],
    places: places.map(p => ({ ...p, visitCount: state.includeVisits ? state.visits.filter(v => v.placeId === p.id).length : 0, collectionIds: [10] })),
    visits: state.includeVisits ? state.visits.filter(v => places.some(p => p.id === v.placeId)) : [],
    totalPlaces: matching.length, page, totalPages: Math.ceil(matching.length / size), visitsLimited: false, placesLimited: false }
}

async function mock(page, state, theme = 'default') {
  await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname.startsWith('/api/')) state.requests.push(request.method() + ' ' + url.pathname)
    if (url.hostname === 'nominatim.openstreetmap.org') state.direct.push(request.url())
  })
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (path === '/api/auth/me') return route.fulfill({ status: 401, json: {} })
    if (path === '/api/auth/registration-options') return route.fulfill({ json: { publicRegistrationEnabled: false, socialLoginProviders: [] } })
    if (path.includes('/content')) return route.fulfill({ contentType: 'image/png', body: png })
    if (path === publicPath || path === publicPath + '/map') {
      return state.status === 200 ? route.fulfill({ json: overview(state, url) })
        : route.fulfill({ status: state.status, json: { message: state.status === 404 ? '공유 자료를 찾을 수 없습니다.' : '잠시 뒤에 다시 시도해 주세요.' } })
    }
    return route.fulfill({ json: {} })
  })
}

const workspace = page => page.locator('.record-map-workspace')
const sidebar = page => page.locator('.record-map-sidebar')
const card = page => page.getByRole('region', { name: '선택한 지도 항목' })
const cardTitle = page => card(page).getByRole('heading')
const row = (page, name) => page.getByRole('button', { name: name + ' 지도에서 보기', exact: true })
const listToggle = page => page.locator('.record-map-sidebar__header').getByRole('button', { name: /^목록 (열기|접기)$/ })
const pin = (page, name) => page.locator(`.leaflet-marker-icon[title^="${name}"]`)
const fitAll = page => page.getByRole('button', { name: '전체 보기', exact: true })
const isPhone = page => page.viewportSize().width <= 760

async function open(page, state, theme) {
  await mock(page, state, theme)
  await page.goto('/#record-map-share/' + token)
  await expect(workspace(page).locator('h2').first()).toBeVisible()
  if (state.status === 200) await expect(sidebar(page).locator('.record-map-sidebar__title')).toContainText(`${state.places.length}곳`)
}
async function openList(page) {
  if (await listToggle(page).getAttribute('aria-expanded') === 'false') await listToggle(page).click()
  await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'true')
}

// Screen position once the camera has stopped.
async function settled(locator) {
  let previous = '', stable = 0
  await expect.poll(async () => {
    const now = JSON.stringify(await locator.boundingBox())
    stable = now === previous ? stable + 1 : 0
    previous = now
    return stable
  }, { intervals: [150], timeout: 10_000 }).toBeGreaterThanOrEqual(3)
  return JSON.parse(previous)
}

// The element itself is what a pointer finds at its centre and near its four corners.
async function expectUncovered(locator, label) {
  await expect(locator, label).toBeVisible()
  await expect.poll(() => locator.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return [[rect.left + rect.width / 2, rect.top + rect.height / 2], [rect.left + 4, rect.top + 4], [rect.right - 4, rect.top + 4],
      [rect.left + 4, rect.bottom - 4], [rect.right - 4, rect.bottom - 4]].flatMap(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit && (hit === element || element.contains(hit)) ? [] : [`${Math.round(x)},${Math.round(y)} ${hit?.getAttribute('class')}`]
    })
  }), { message: `${label} is covered` }).toEqual([])
}

async function expectNoEditing(page) {
  for (const name of [/추가/, /삭제/, /저장(?!한)/, /수정/, /방문 기록 남기기/, /지도에 담기/, /모음 (관리|공유|만들기)/, /가져오기/, /핀 찍기/, /새 위치 찾기/]) {
    await expect(page.getByRole('button', { name }), String(name)).toHaveCount(0)
  }
  await expect(page.locator('input[type="file"]')).toHaveCount(0)
}

async function expectMapFillsScreen(page) {
  const view = page.viewportSize()
  const header = await page.locator('.record-map-header').boundingBox()
  const map = await page.locator('.record-map-frame').boundingBox()
  if (view.width <= 760) {
    expect(header.height).toBeLessThanOrEqual(56)
    expect(map.y).toBeLessThanOrEqual(100)
  }
  expect(map.y).toBeGreaterThanOrEqual(header.y + header.height)
  expect(view.height - (map.y + map.height)).toBeGreaterThanOrEqual(0)
  expect(view.height - (map.y + map.height)).toBeLessThanOrEqual(8)
  expect(await page.evaluate(() => [document.documentElement.scrollWidth - document.documentElement.clientWidth, document.documentElement.scrollHeight - window.innerHeight])).toEqual([0, 0])
}

test.describe('public record map share', () => {
  let state
  test.beforeEach(() => { state = fixture() })
  test.afterEach(() => {
    expect(state.errors).toEqual([])
    expect(state.direct).toEqual([])
    const allowed = ['GET /api/auth/me', 'GET /api/auth/registration-options', 'GET ' + publicPath, 'GET ' + publicPath + '/map']
    expect(state.requests.filter(request => !allowed.includes(request) && !/^GET \/api\/record-map\/photos\/\d+\/content$/.test(request))).toEqual([])
  })

  for (const viewport of [phone, desktop]) {
    test(`a one line header and a map down to the bottom at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport)
      await open(page, state)
      const header = page.locator('.record-map-header')
      await expect(header).toContainText('주말 맛집')
      await expect(header).toContainText('공유된 자료 · 읽기 전용')
      await expect(header.locator('[data-amount-privacy-page-slot] > .amount-privacy-control')).toBeVisible()
      await expectMapFillsScreen(page)
      await expectUncovered(page.locator('.leaflet-control-attribution'), '출처')
      const panel = await sidebar(page).boundingBox()
      const map = await page.locator('.record-map-frame').boundingBox()
      if (viewport.width > 760) {
        expect(panel.width).toBe(360)
        expect(panel.x - map.x).toBeLessThanOrEqual(10)
        expect(panel.height).toBeGreaterThan(map.height - 24)
        await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'true')
      } else {
        await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'false')
        await expect(listToggle(page)).toHaveText('목록')
        expect(panel.y).toBeGreaterThan(map.y + map.height / 2)
      }
      // The same four requests as before the redesign; `/` adds nothing else.
      expect(state.requests.filter(request => !request.includes('/content')).sort()).toEqual(
        ['GET /api/auth/me', 'GET /api/auth/registration-options', 'GET ' + publicPath, 'GET ' + publicPath + '/map'])
      expect(await page.title()).not.toContain('주말 맛집')
    })
  }

  test('a list choice moves the map and opens a card, and the detail opens from the card', async ({ page }) => {
    await open(page, state)
    await openList(page)
    const item = page.locator('.record-map-sidebar__places article').first()
    expect((await item.boundingBox()).height).toBe(56)
    await expect(item.locator('img')).toHaveAttribute('src', /\/photos\/1\/content\?thumbnail=true&w=240/)
    await expect(item.locator('img')).toHaveCSS('width', '40px')
    const before = await settled(pin(page, '도쿄 산책'))
    const requests = state.requests.filter(request => !request.includes('/content')).length
    await row(page, '도쿄 산책').click()
    await expect(card(page)).toBeVisible()
    await expect(cardTitle(page)).toHaveText('도쿄 산책')
    await expect(cardTitle(page)).toBeFocused()
    await expect(card(page).getByRole('button')).toHaveText(['×', '자세히'])
    await expect(page.locator('dialog[open], [aria-modal="true"]')).toHaveCount(0)
    const after = await settled(pin(page, '도쿄 산책'))
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(30)
    await expectUncovered(page.locator('.leaflet-control-attribution'), '출처 (카드)')
    if (!isPhone(page)) await expect(row(page, '도쿄 산책')).toHaveAttribute('aria-pressed', 'true')
    await card(page).getByRole('button', { name: '자세히' }).click()
    const dialog = page.getByRole('dialog', { name: '도쿄 산책', exact: true })
    await expect(dialog).toContainText('둘째 날')
    await expectNoEditing(page)
    await dialog.getByRole('button', { name: '창 닫기' }).click()
    await expect(card(page).getByRole('button', { name: '자세히' })).toBeFocused()
    await card(page).getByRole('button', { name: '닫기', exact: true }).click()
    await expect(card(page)).toHaveCount(0)
    await expect(row(page, '도쿄 산책')).toBeFocused()
    // Choosing and reading a place asks the server for nothing but photos.
    expect(state.requests.filter(request => !request.includes('/content'))).toHaveLength(requests)
  })

  test('a pin choice opens the card without moving the map or the focus', async ({ page }) => {
    await open(page, state)
    const other = await settled(pin(page, '서울 카페'))
    const chosen = await settled(pin(page, '도쿄 산책'))
    await pin(page, '도쿄 산책').click()
    await expect(cardTitle(page)).toHaveText('도쿄 산책')
    await expect(cardTitle(page)).not.toBeFocused()
    await expect(page.locator('dialog[open], [aria-modal="true"]')).toHaveCount(0)
    expect(await settled(pin(page, '서울 카페'))).toEqual(other)
    expect(await settled(pin(page, '도쿄 산책'))).toEqual(chosen)
    await expectUncovered(pin(page, '도쿄 산책').locator('.travel-map-photo-cluster, .travel-map-pin-glyph'), '고른 핀')
    await expectUncovered(page.locator('.leaflet-control-attribution'), '출처')
    if (isPhone(page)) await expect(sidebar(page)).toBeHidden()
    await card(page).getByRole('button', { name: '닫기', exact: true }).click()
    await expect(card(page)).toHaveCount(0)
    await expect(fitAll(page)).toBeFocused()
    if (isPhone(page)) await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'false')
  })

  test('the phone list is a sheet that gives way to the card and comes back where it was', async ({ page }) => {
    state = fixture({ extra: 20 })
    await page.setViewportSize(phone)
    await open(page, state)
    await listToggle(page).click()
    await expect(listToggle(page)).toHaveText('접기')
    await expect(listToggle(page)).toBeFocused()
    const sheet = await sidebar(page).boundingBox()
    expect(sheet.height).toBeLessThanOrEqual(phone.height * 0.55 + 1)
    await expectUncovered(page.locator('.leaflet-control-attribution'), '출처 (목록)')
    await listToggle(page).click()
    await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'false')
    await expect(listToggle(page)).toBeFocused()
    await listToggle(page).click()

    await row(page, '연습 장소 12').scrollIntoViewIfNeeded()
    const scrolled = () => sidebar(page).locator('.record-map-sidebar__panel').evaluate(element => element.scrollTop)
    const position = await scrolled()
    expect(position).toBeGreaterThan(100)
    await row(page, '연습 장소 12').click()
    await expect(cardTitle(page)).toHaveText('연습 장소 12')
    await expect(sidebar(page)).toBeHidden()
    const box = await card(page).boundingBox()
    expect(box.height).toBeLessThanOrEqual(phone.height * 0.45 + 1)
    const marker = await settled(page.locator('.leaflet-marker-icon[title^="연습 장소 12"]'))
    const map = await page.locator('.record-map-frame').boundingBox()
    expect(marker.y).toBeGreaterThan(map.y)
    expect(marker.y + marker.height).toBeLessThan(box.y)
    await card(page).getByRole('button', { name: '닫기', exact: true }).click()
    await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'true')
    await expect(row(page, '연습 장소 12')).toBeFocused()
    expect(Math.abs(await scrolled() - position)).toBeLessThanOrEqual(2)
  })

  test('the keyboard reaches the card and the detail, and Escape closes one layer at a time', async ({ page }) => {
    await open(page, state)
    if (isPhone(page)) {
      await listToggle(page).focus()
      await page.keyboard.press('Enter')
      await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('Escape')
      await expect(listToggle(page)).toHaveAttribute('aria-expanded', 'false')
      await expect(listToggle(page)).toBeFocused()
      await page.keyboard.press('Enter')
    }
    await row(page, '서울 카페').focus()
    await page.keyboard.press('Enter')
    await expect(cardTitle(page)).toBeFocused()
    await settled(pin(page, '서울 카페'))
    await card(page).getByRole('button', { name: '자세히' }).focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '서울 카페', exact: true })
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(card(page)).toBeVisible()
    // The map preview of the chosen pin and the card both belong to the selection.
    await page.keyboard.press('Escape')
    await expect(card(page)).toHaveCount(0)
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await expect(row(page, '서울 카페')).toBeFocused()
  })

  test('no state offers to add, edit, delete or save', async ({ page }) => {
    await open(page, state)
    await expectNoEditing(page)
    await openList(page)
    await expectNoEditing(page)
    await page.getByRole('button', { name: '일상 기록', exact: true }).click()
    await expect(page.locator('.record-map-diary')).toContainText('첫날 기록')
    await expectNoEditing(page)
    await page.getByRole('button', { name: 'first.png 크게 보기' }).click()
    await expect(page.locator('.record-map-large-photo')).toBeVisible()
    await expectNoEditing(page)
    await page.getByRole('button', { name: '창 닫기' }).click()
    await page.getByRole('button', { name: '창 닫기' }).click()
    await expect(page.locator('dialog[open]')).toHaveCount(0)
    await page.getByRole('button', { name: '장소 목록', exact: true }).click()
    await row(page, '서울 카페').click()
    await expect(card(page)).toBeVisible()
    await expectNoEditing(page)
    await page.locator('.record-map-tools summary').click()
    await expectNoEditing(page)
  })

  test('today\'s filters stay reachable and still fit the map after the visitor moved it', async ({ page }) => {
    await open(page, state)
    await openList(page)
    await page.locator('.record-map-list-filter summary').click()
    await expect(page.getByRole('textbox', { name: '기록 시작일', exact: true })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '기록 종료일', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '필터 초기화' })).toBeVisible()
    await expect(page.getByRole('button', { name: '지도 검색', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: '이전', exact: true })).toBeAttached()
    await page.locator('.record-map-list-filter summary').click()
    await row(page, '서울 카페').click()
    await settled(pin(page, '서울 카페'))
    await card(page).getByRole('button', { name: '닫기', exact: true }).click()
    await openList(page)
    await page.getByRole('searchbox', { name: '저장 장소 검색' }).fill('도쿄')
    await expect(page.locator('.record-map-sidebar__places article')).toHaveCount(1)
    await listToggle(page).click()
    const marker = await settled(pin(page, '도쿄 산책'))
    const map = await page.locator('.record-map-frame').boundingBox()
    expect(marker.x).toBeGreaterThan(map.x)
    expect(marker.x + marker.width).toBeLessThan(map.x + map.width)
    expect(marker.y).toBeGreaterThan(map.y)
    expect(marker.y + marker.height).toBeLessThan(map.y + map.height)
  })

  test('a link without visits shows nothing about them', async ({ page }) => {
    state = fixture({ includeVisits: false })
    await open(page, state)
    await openList(page)
    await expect(page.getByRole('button', { name: '일상 기록', exact: true })).toHaveCount(0)
    await page.locator('.record-map-list-filter summary').click()
    await expect(page.getByLabel('기록 시작일', { exact: true })).toHaveCount(0)
    await expect(page.locator('.record-map-sidebar__places')).not.toContainText('기록')
    await expect(page.locator('.record-map-sidebar__places img')).toHaveCount(0)
    await row(page, '서울 카페').click()
    await expect(card(page)).not.toContainText(/사진|방문 \d|메모|기록/)
    await expect(card(page).locator('img')).toHaveCount(0)
    await card(page).getByRole('button', { name: '자세히' }).click()
    const dialog = page.getByRole('dialog', { name: '서울 카페', exact: true })
    await expect(dialog).toContainText('서울 · 방문한 곳')
    await expect(dialog).not.toContainText(/사진|방문 기록|첫날/)
    await expect(dialog.locator('.record-map-dialog__body img')).toHaveCount(0)
    expect(state.requests.filter(request => request.includes('/content'))).toEqual([])
  })

  test('an expired link, a server error and an empty collection say so', async ({ page }) => {
    state.status = 404
    await open(page, state)
    await expect(page.getByRole('alert')).toContainText('공유 자료를 찾을 수 없습니다.')
    await expect(workspace(page).locator('h2').first()).toHaveText('공유 지도')
    await expect(page.locator('.leaflet-marker-pane .leaflet-marker-icon')).toHaveCount(0)
    await expect(card(page)).toHaveCount(0)
    await expectNoEditing(page)
    await expectUncovered(page.locator('.leaflet-control-attribution'), '출처')
    // The alert sits between the header and the map, and the map still ends at the screen edge.
    await expect.poll(async () => {
      const box = await page.locator('.record-map-frame').boundingBox()
      return Math.round(page.viewportSize().height - box.y - box.height)
    }).toBeLessThanOrEqual(8)

    state.status = 500
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('잠시 뒤에 다시 시도해 주세요.')
    await expectNoEditing(page)

    state.status = 200
    state.places = []
    state.visits = []
    await page.reload()
    await openList(page)
    await expect(page.getByText('공유 범위에서 일치하는 장소가 없습니다.')).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expectNoEditing(page)
  })

  test('a link revoked while a card is open removes the card and the pins', async ({ page }) => {
    await open(page, state)
    await openList(page)
    await row(page, '서울 카페').click()
    await expect(card(page)).toBeVisible()
    state.status = 404
    await page.locator('.record-map-tools summary').click()
    await page.getByRole('button', { name: '새로고침', exact: true }).click()
    await expect(page.getByRole('alert')).toContainText('공유 자료를 찾을 수 없습니다.')
    await expect(card(page)).toHaveCount(0)
    await expect(page.locator('.leaflet-marker-pane .leaflet-marker-icon')).toHaveCount(0)
  })

  for (const theme of ['default', 'toss']) {
    test(`header, rows and card are readable in the ${theme} theme, also fullscreen`, async ({ page }) => {
      await open(page, state, theme)
      await openList(page)
      const contrast = locator => locator.evaluate(element => {
        const rgba = value => { const parts = value.match(/[\d.]+/g).map(Number); return [...parts.slice(0, 3), parts[3] ?? 1] }
        const layers = []
        for (let node = element; node; node = node.parentElement) {
          const colour = rgba(getComputedStyle(node).backgroundColor)
          if (colour[3] > 0) layers.push(colour)
          if (colour[3] === 1) break
        }
        const background = layers.reverse().reduce((under, [r, g, b, a]) => [r, g, b].map((channel, i) => channel * a + under[i] * (1 - a)), [255, 255, 255])
        const luminance = colour => colour.slice(0, 3).reduce((sum, channel, index) => {
          const n = channel / 255
          return sum + [0.2126, 0.7152, 0.0722][index] * (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4)
        }, 0)
        const style = getComputedStyle(element)
        const a = luminance(rgba(style.webkitTextFillColor || style.color)), b = luminance(background)
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      })
      const check = async (targets) => {
        for (const [label, locator] of targets) await expect.poll(() => contrast(locator), { message: label }).toBeGreaterThanOrEqual(4.5)
      }
      const header = page.locator('.record-map-header')
      const item = page.locator('.record-map-sidebar__places article').first()
      await check([['모음 이름', header.locator('h2')], ['읽기 전용', header.locator('.record-map-note')],
        ['행 이름', item.locator('strong')], ['행 설명', item.locator('.record-map-list-card__copy > span').first()]])
      await row(page, '서울 카페').click()
      const readCard = () => check([['카드 제목', cardTitle(page)], ['카드 설명', card(page).locator('.map-item-card-meta').first()], ['자세히', card(page).getByRole('button', { name: '자세히' })]])
      await readCard()
      if (!isPhone(page)) await check([['고른 행 이름', item.locator('strong')], ['고른 행 설명', item.locator('.record-map-list-card__copy > span').first()]])
      await page.getByRole('button', { name: '전체 화면', exact: true }).click()
      await expect(page.locator('.travel-map--fullscreen')).toBeVisible()
      await readCard()
      // The header is hidden now: the amount control docks in the map toolbar and covers nothing.
      await expectUncovered(page.locator('.record-map-tools .amount-privacy-control > summary'), '금액 컨트롤')
      await expectUncovered(page.locator('.leaflet-control-attribution'), '출처 (전체 화면)')
    })
  }

  test('a 320px screen has no horizontal overflow and 44px targets', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await open(page, state)
    await expectMapFillsScreen(page)
    const tall = async locator => {
      for (const element of await locator.all()) expect((await element.boundingBox()).height, await element.textContent()).toBeGreaterThanOrEqual(44)
    }
    await tall(page.locator('.theme-switcher button:visible, .record-map-tools button:visible, .record-map-tools summary'))
    await openList(page)
    await tall(row(page, '서울 카페'))
    await row(page, '서울 카페').click()
    await tall(card(page).getByRole('button'))
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    for (const locator of [page.locator('.record-map-header'), card(page), page.locator('.record-map-tools')]) {
      const box = await locator.boundingBox()
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
    }
    expect(await page.locator('.record-map-tools button:visible').evaluateAll(buttons => buttons.filter(button => button.scrollWidth > button.clientWidth).map(button => button.textContent))).toEqual([])
    await expectUncovered(page.locator('.leaflet-control-attribution'), '출처')
  })
})
