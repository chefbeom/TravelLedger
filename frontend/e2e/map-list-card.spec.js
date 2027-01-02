import { expect, test } from '@playwright/test'
import { withScreenModeButtons } from './fixtures/screenMode.js'

// The home list, the map beside it and the one card for whatever is chosen.

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6x1sAAAAASUVORK5CYII=', 'base64')
const near = Array.from({ length: 40 }, (_, index) => ({
  id: index + 1, name: index ? `서울 장소 ${index + 1}` : '동네 빵집', region: '서울특별시 마포구',
  latitude: 37.53 + (index % 5) * 0.008, longitude: 126.9 + Math.floor(index / 5) * 0.008,
  visited: true, visitCount: 1, collectionIds: [],
}))
const far = { id: 99, name: '부산 등대', region: '부산광역시', latitude: 35.1, longitude: 129.1, visited: false, visitCount: 0, collectionIds: [] }
const route = { id: 5, title: '저녁 산책', points: [{ latitude: 36.35, longitude: 127.36 }, { latitude: 36.37, longitude: 127.4 }] }
const trip = { id: 1, name: '가을 여행', startDate: '2026-10-01', endDate: '2026-10-03' }
const tripData = { markers: [{ id: 21, planId: 1, planName: '가을 여행', title: '호수', latitude: 35.85, longitude: 128.56 }], routes: [], photoPins: [], photoClusters: [] }

async function open(page, { places = [...near, far], maps = [], visits = [], serverOnly = [] } = {}) {
  const state = { requests: [], errors: [], maps: maps.map(map => ({ ...map })), places: [...places], routes: [route] }
  page.on('pageerror', error => state.errors.push(error.message))
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, request => request.abort())
  await page.route('**/fixture-photo.png*', request => request.fulfill({ contentType: 'image/png', body: image }))
  await page.route('**/api/**', async request => {
    const url = new URL(request.request().url()), path = url.pathname, method = request.request().method()
    const body = method === 'PUT' || method === 'POST' ? request.request().postDataJSON() : null
    state.requests.push({ path, method, body, query: url.searchParams })
    const json = value => request.fulfill({ json: value })
    if (path === '/api/auth/me') return json({ id: 7, loginId: 'list', active: true, admin: false })
    if (path === '/api/auth/csrf') return json({ token: 'test' })
    if (path.startsWith('/api/account/preferences/layout-settings/')) return json({ scope: path.split('/').at(-1), version: 1, payload: null })
    if (path === '/api/record-map/overview') {
      const q = url.searchParams.get('q') || '', size = Number(url.searchParams.get('size') || 100), number = Number(url.searchParams.get('page') || 0)
      const rows = [...state.places, ...(q ? serverOnly : [])].filter(row => row.name.includes(q))
      return json({ places: rows.slice(number * size, (number + 1) * size), totalPlaces: rows.length, totalPages: Math.ceil(rows.length / size), visits, collections: [] })
    }
    if (path === '/api/record-map/map') return json({ totalPages: 1, places: state.places, visits, collections: [] })
    // The viewport answer holds only what is inside it, as the server does.
    if (path === '/api/record-map/viewport') {
      const [south, north, west, east] = ['south', 'north', 'west', 'east'].map(name => Number(url.searchParams.get(name)))
      const rows = state.places.filter(row => row.latitude >= south && row.latitude <= north && row.longitude >= west && row.longitude <= east)
      return json({ totalPages: 1, places: rows, visits: visits.filter(visit => rows.some(row => row.id === visit.placeId)), collections: [] })
    }
    if (path === '/api/record-map/personal-maps') return json(state.maps)
    const personal = /^\/api\/record-map\/personal-maps\/(\d+)$/.exec(path)
    if (personal) {
      const map = state.maps.find(row => String(row.id) === personal[1])
      if (method === 'PUT') Object.assign(map, { name: body.name, layers: body.layers, revision: map.revision + 1 })
      return json(map)
    }
    if (path === '/api/record-map/routes') return json(state.routes)
    if (path === '/api/record-map/routes/5' && method === 'DELETE') { state.routes = []; return request.fulfill({ status: 204 }) }
    if (path === '/api/travel/my-map') return json(tripData)
    if (path === '/api/travel/portfolio') return json({ plans: [trip] })
    return json({})
  })
  await page.goto('/#travel')
  await expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
  await page.locator('.travel-map__canvas').evaluate(element => { element.dataset.personalMapIdentity = 'initial' })
  return state
}

const isPhone = info => info.project.name.includes('mobile')
const list = page => page.getByRole('region', { name: '목록', exact: true })
const card = page => page.getByRole('region', { name: '선택한 지도 항목' })
const listButton = page => page.getByRole('button', { name: '목록', exact: true })
const row = (page, name) => list(page).getByRole('button', { name })
const pin = (page, title) => page.locator(`.leaflet-marker-pane [title^="${title}"]`)
const zoom = page => page.locator('[aria-label="지도 확대 수준"]')
const same = page => expect(page.locator('.travel-map__canvas')).toHaveAttribute('data-personal-map-identity', 'initial')
const settle = page => page.waitForTimeout(900)

async function showList(page) {
  await expect(list(page).or(listButton(page)).first()).toBeVisible()
  if (!await list(page).isVisible()) await listButton(page).click()
  await expect(list(page).getByRole('tab', { name: /^장소 \d+$/ })).toBeVisible()
}
// True when the middle of the element is on screen and nothing lies on it.
const uncovered = locator => locator.evaluate(element => {
  const box = element.getBoundingClientRect()
  return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
}, undefined, { timeout: 500 }).catch(() => false)
// The person zooms in until a far record is out of the view.
async function zoomPast(page, title) {
  for (let step = 0; step < 10 && await pin(page, title).count(); step++) {
    const before = await zoom(page).textContent()
    await page.getByRole('button', { name: '지도 확대', exact: true }).click()
    await expect(zoom(page)).not.toHaveText(before)
    await page.waitForTimeout(400)
  }
  await expect(pin(page, title)).toHaveCount(0)
}
// Where a coordinate fixed on the map is drawn: it changes when the camera moves.
const camera = page => page.locator('.unified-map').evaluate(root => [root.querySelector('[aria-label="지도 확대 수준"]').textContent, root.querySelector('.leaflet-map-pane').style.transform].join(' '))

test('데스크톱은 목록이 열려 있고 휴대폰은 목록 단추로 연다', async ({ page }, info) => {
  await open(page)
  if (isPhone(info)) {
    await expect(list(page)).toHaveCount(0)
    expect((await listButton(page).boundingBox()).height).toBeGreaterThanOrEqual(44)
    expect(await uncovered(listButton(page))).toBe(true)
    await expect(listButton(page)).toHaveAttribute('data-pet-keepout', '')
    await listButton(page).click()
  } else {
    await expect(list(page)).toBeVisible()
    await expect(listButton(page)).toHaveCount(0)
    expect((await list(page).boundingBox()).width).toBe(360)
  }
  await expect(list(page).getByRole('tab', { name: '장소 41' })).toBeVisible()
  await expect(list(page).getByRole('tab', { name: '여행 1' })).toBeVisible()
  await expect(list(page).getByRole('tab', { name: '경로 1' })).toBeVisible()
  if (!isPhone(info)) {
    const rows = await list(page).locator('.record-list-scroll').evaluate(box => {
      const bounds = box.getBoundingClientRect()
      return [...box.querySelectorAll('.record-list-row')].filter(element => element.getBoundingClientRect().bottom <= bounds.bottom + 1).length
    })
    expect(rows).toBeGreaterThanOrEqual(8)
  }
  await list(page).getByRole('button', { name: '접기', exact: true }).click()
  await expect(list(page)).toHaveCount(0)
  await expect(listButton(page)).toBeFocused()
})

test('휴대폰 지도는 128px 안에서 시작해 화면 끝까지 닿는다', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone only')
  await open(page)
  const box = await page.locator('.travel-map__canvas').boundingBox()
  expect(box.y).toBeLessThanOrEqual(128)
  expect(page.viewportSize().height - (box.y + box.height)).toBeLessThanOrEqual(8)
  await withScreenModeButtons(page, () => expect(page.getByRole('button', { name: /테마$/ })).toBeVisible())
})

test('목록은 30개씩 받고 이름으로 거르며 검색 결과나 초안을 세지 않는다', async ({ page }) => {
  const state = await open(page)
  await showList(page)
  const rows = list(page).locator('.record-list-row')
  await expect(rows).toHaveCount(30)
  const pages = () => state.requests.filter(request => request.path === '/api/record-map/overview' && request.query.get('size') === '30')
  expect(pages().map(request => request.query.get('page'))).toEqual(['0'])
  await list(page).getByRole('button', { name: '더 보기' }).click()
  await expect(rows).toHaveCount(41)
  await expect(list(page).getByRole('button', { name: '더 보기' })).toHaveCount(0)
  expect(pages().map(request => request.query.get('page'))).toEqual(['0', '1'])
  await list(page).getByLabel('이름으로 거르기').fill('부산')
  await expect(rows).toHaveCount(1)
  await expect(list(page).getByRole('tab', { name: '장소 1', exact: true })).toBeVisible()
  expect(pages().at(-1).query.get('q')).toBe('부산')
  await list(page).getByLabel('이름으로 거르기').fill('없는 곳')
  await expect(list(page)).toContainText('‘없는 곳’와 맞는 기록이 없습니다.')
})

test('화면 밖 장소를 목록에서 고르면 가려지지 않게 이동하고 카드가 열린다', async ({ page }) => {
  await open(page)
  await zoomPast(page, '부산 등대')
  await showList(page)
  await list(page).getByLabel('이름으로 거르기').fill('부산')
  await row(page, /부산 등대/).click()
  await expect(card(page)).toContainText('부산 등대')
  await expect(card(page)).toContainText('부산광역시 · 가고 싶은 곳')
  await expect.poll(() => uncovered(pin(page, '부산 등대'))).toBe(true)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // The viewport answer after the flight must keep the same pin and camera.
  await settle(page)
  const settled = await camera(page)
  await settle(page)
  expect(await camera(page)).toBe(settled)
  await same(page)
})

test('휴대폰은 목록과 카드가 함께 열리지 않고 카드를 닫으면 목록의 자리로 돌아간다', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone only')
  await open(page)
  await showList(page)
  const scroller = list(page).locator('.record-list-scroll')
  await scroller.evaluate(element => { element.scrollTop = 600 })
  const chosen = row(page, /^서울 장소 14 /)
  await chosen.scrollIntoViewIfNeeded()
  const before = await scroller.evaluate(element => element.scrollTop)
  expect(before).toBeGreaterThan(300)
  await chosen.click()
  await expect(card(page)).toBeVisible()
  await expect(list(page)).toHaveCount(0)
  await expect(card(page).getByRole('heading', { name: '서울 장소 14' })).toBeFocused()
  await expect.poll(() => uncovered(pin(page, '서울 장소 14'))).toBe(true)
  await card(page).getByRole('button', { name: '닫기', exact: true }).click()
  await expect(card(page)).toHaveCount(0)
  await expect(list(page)).toBeVisible()
  await expect.poll(() => list(page).locator('.record-list-scroll').evaluate(element => element.scrollTop)).toBe(before)
  await expect(row(page, /^서울 장소 14 /)).toBeFocused()
})

test('휴대폰에서 목록이 열려 있을 때 지도를 누르면 목록만 닫는다', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone only')
  await open(page, { places: [] })
  await listButton(page).click()
  await expect(list(page)).toContainText('아직 저장한 장소가 없습니다.')
  const box = await page.locator('.travel-map__canvas').boundingBox()
  await page.touchscreen.tap(box.x + 60, box.y + 200)
  await expect(list(page)).toHaveCount(0)
  await page.waitForTimeout(700)
  await expect(page.getByRole('region', { name: '새 장소', exact: true })).toHaveCount(0)
})

test('데스크톱 목록은 옆에 두는 화면이라 지도를 누르면 핀이 놓인다', async ({ page }, info) => {
  test.skip(isPhone(info), 'desktop only')
  await open(page)
  const box = await page.locator('.travel-map__canvas').boundingBox()
  await page.mouse.click(box.x + box.width * .75, box.y + box.height * .3)
  await expect(page.getByRole('region', { name: '새 장소', exact: true })).toBeVisible()
  await expect(list(page)).toBeVisible()
  await expect(card(page)).toHaveCount(0)
})

test('핀을 고르면 같은 카드가 열리고 목록 행을 표시하며 지도는 움직이지 않는다', async ({ page }, info) => {
  test.skip(isPhone(info), 'the list and a card are never open together on a phone')
  // Far enough apart that no two share a numbered pin.
  await open(page, { places: near.slice(0, 4).map((place, index) => ({ ...place, latitude: 36 + index * 0.45, longitude: 126.6 + index * 0.6 })) })
  await showList(page)
  await settle(page)
  // A pin well inside the map: Leaflet itself nudges a focused marker that sits on the very edge.
  const before = await camera(page)
  await pin(page, '서울 장소 2').click()
  await expect(card(page)).toContainText('서울 장소 2')
  await expect(row(page, /^서울 장소 2 /)).toHaveAttribute('aria-pressed', 'true')
  await expect(row(page, /^서울 장소 2 /)).toBeInViewport()
  await settle(page)
  expect(await camera(page)).toBe(before)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('경로 행은 경로로 이동하고 카드에 요약을 보이며 삭제는 확인 뒤에 한다', async ({ page }, info) => {
  const state = await open(page)
  await showList(page)
  await list(page).getByRole('tab', { name: '경로 1' }).click()
  const before = await camera(page)
  await row(page, /저녁 산책/).click()
  await expect(card(page)).toContainText('저녁 산책')
  await expect(card(page)).toContainText('내 경로')
  await expect.poll(() => camera(page)).not.toBe(before)
  if (!isPhone(info)) await expect(row(page, /저녁 산책/)).toBeFocused()
  for (const name of ['지도에서 보기', '자세히', '경로 삭제', '지도에 담기']) await expect(card(page).getByRole('button', { name, exact: true })).toBeVisible()
  let accept = false
  page.on('dialog', dialog => accept ? dialog.accept() : dialog.dismiss())
  await card(page).getByRole('button', { name: '경로 삭제' }).click()
  await expect(card(page)).toBeVisible()
  expect(state.requests.filter(request => request.method === 'DELETE')).toHaveLength(0)
  accept = true
  await card(page).getByRole('button', { name: '경로 삭제' }).click()
  await expect(card(page)).toHaveCount(0)
  expect(state.requests.filter(request => request.method === 'DELETE')).toHaveLength(1)
  await showList(page)
  await expect(list(page).getByRole('tab', { name: '경로 0' })).toBeVisible()
})

test('여행 행은 여행 범위로 이동하고 여행 카드를 연다', async ({ page }) => {
  await open(page)
  await zoomPast(page, '호수')
  await showList(page)
  await list(page).getByRole('tab', { name: '여행 1' }).click()
  await row(page, /가을 여행/).click()
  await expect(card(page)).toContainText('가을 여행')
  await expect(card(page)).toContainText('10.01–10.03 · 기록 1 · 경로 0')
  await expect.poll(() => uncovered(pin(page, '호수'))).toBe(true)
  await expect(card(page).getByRole('button', { name: '여행 보기' })).toBeVisible()
})

test('카드의 지도에 담기는 한 번 저장하고 지도가 없으면 새 지도 만들기로 간다', async ({ page }) => {
  const state = await open(page, { maps: [{ id: 3, name: '주말 산책', revision: 0, layers: [] }] })
  await showList(page)
  await row(page, /동네 빵집/).click()
  await card(page).getByRole('button', { name: '지도에 담기' }).click()
  await card(page).getByRole('button', { name: '주말 산책' }).click()
  await expect(page.getByRole('status').filter({ hasText: '‘주말 산책’ 지도에 담았습니다.' })).toBeVisible()
  const writes = state.requests.filter(request => request.method === 'PUT' && request.path.endsWith('/personal-maps/3'))
  expect(writes).toHaveLength(1)
  expect(writes[0].body.layers).toEqual([{ type: 'PLACE', sourceId: '1', visible: true }])
  await card(page).getByRole('button', { name: '지도에 담기' }).click()
  await expect(card(page).getByRole('button', { name: /주말 산책/ })).toBeDisabled()
})

test('담을 지도가 없으면 새 지도 만들기가 내 지도 관리의 이름 칸을 연다', async ({ page }) => {
  await open(page)
  await showList(page)
  await row(page, /동네 빵집/).click()
  await card(page).getByRole('button', { name: '지도에 담기' }).click()
  await card(page).getByRole('button', { name: '새 지도 만들기' }).click()
  await expect(page.getByLabel('새 지도 이름')).toBeFocused()
  await expect(list(page)).toHaveCount(0)
})

test('지도를 고르면 목록도 그 지도의 기록만 보여 준다', async ({ page }) => {
  await open(page, { maps: [{ id: 3, name: '빵집 지도', revision: 0, layers: [{ type: 'PLACE', sourceId: '1', visible: true }] }] })
  await page.locator('.unified-map__menu--maps > summary').click()
  await page.getByRole('radio', { name: '빵집 지도' }).click()
  await showList(page)
  await expect(list(page).getByRole('tab', { name: '장소 1', exact: true })).toBeVisible()
  await expect(list(page).locator('.record-list-row')).toHaveCount(1)
  await expect(list(page).getByRole('tab', { name: '여행 0' })).toBeVisible()
  await expect(list(page).getByRole('tab', { name: '경로 0' })).toBeVisible()
})

test('내 지도 관리에서 다섯 개를 한 번의 읽기와 저장으로 담는다', async ({ page }) => {
  // The fifth is a place only the server search knows; the home must accept it as owned.
  const hidden = { id: 500, name: '서울 장소 숨은 곳', latitude: 37.55, longitude: 126.95, visited: true, collectionIds: [] }
  const state = await open(page, { places: near.slice(0, 4), maps: [{ id: 3, name: '주말 산책', revision: 0, layers: [] }], serverOnly: [hidden] })
  await page.locator('.unified-map__menu--maps > summary').click()
  await page.getByRole('button', { name: '내 지도 관리', exact: true }).click()
  const panel = page.getByRole('region', { name: '내 지도 관리', exact: true })
  await panel.getByLabel('지도 선택').selectOption('3')
  await panel.getByLabel('기록 검색').fill('장소')
  await expect(panel.getByRole('checkbox', { name: hidden.name, exact: true })).toBeVisible()
  await panel.getByRole('checkbox', { name: hidden.name, exact: true }).check()
  for (const place of near.slice(1, 4)) await panel.getByRole('checkbox', { name: place.name, exact: true }).check()
  await panel.getByLabel('기록 검색').fill('')
  await panel.getByRole('checkbox', { name: '동네 빵집', exact: true }).check()
  const from = state.requests.length
  await panel.getByRole('button', { name: '선택한 5개 담기', exact: true }).click()
  await expect(panel.getByRole('status').filter({ hasText: '5개를 담았습니다.' })).toBeVisible()
  const calls = state.requests.slice(from).filter(request => request.path === '/api/record-map/personal-maps/3')
  expect(calls.map(request => request.method)).toEqual(['GET', 'PUT'])
  expect(calls[1].body.layers.map(layer => layer.sourceId).sort()).toEqual(['2', '3', '4', '500', '1'].sort())
  await same(page)
})

test('관리 메뉴는 도크를 열고 뒤로 가기는 도크만 닫는다', async ({ page }, info) => {
  await open(page)
  await showList(page)
  await list(page).getByRole('button', { name: '관리', exact: true }).click()
  await list(page).getByRole('button', { name: '장소 전체 관리' }).click()
  const dock = page.getByRole('dialog', { name: '지도 관리 패널' })
  await expect(dock).toBeVisible()
  // The dock takes the right side; the list leaves the map what is left.
  await expect(list(page)).toHaveCount(0)
  if (isPhone(info)) {
    await expect.poll(() => page.evaluate(() => Boolean(history.state?.__calenModalHistory))).toBeTruthy()
    await page.goBack()
  } else await dock.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(dock).toHaveCount(0)
  await expect(page).toHaveURL(/#travel$/)
  await expect(list(page)).toBeVisible()
  await same(page)
})

test('사진이 있는 장소 카드의 사진은 큰 사진을 열고 Esc는 사진만 먼저 닫는다', async ({ page }) => {
  const visits = [{ id: 'visit:1', placeId: 99, title: '등대 사진', date: '2026-10-01', photos: [{ id: 'photo:1', photoUrl: '/fixture-photo.png', name: '등대' }] }]
  await open(page, { visits })
  await showList(page)
  await list(page).getByLabel('이름으로 거르기').fill('부산')
  await row(page, /부산 등대/).click()
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  const viewer = page.locator('[data-map-photo-detail="true"]')
  await expect(viewer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(card(page)).toBeVisible()
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  test(`${viewport.width}px에서 목록과 도크, 카드, 위치 고르기가 겹치지 않는다`, async ({ page }, info) => {
    test.skip(isPhone(info), 'desktop widths')
    await page.setViewportSize(viewport)
    await open(page)
    await showList(page)
    const box = async locator => locator.boundingBox()
    const apart = (a, b) => a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1
    const tools = page.locator('.unified-map__tools'), navigation = page.locator('.unified-map__navigation')
    expect(apart(await box(list(page)), await box(tools))).toBe(true)
    await page.getByRole('button', { name: '추가', exact: true }).click()
    await page.getByRole('button', { name: '장소', exact: true }).click()
    const picking = page.getByRole('group', { name: '새 장소 위치 고르기' })
    expect(apart(await box(picking), await box(list(page)))).toBe(true)
    await picking.getByRole('button', { name: '취소' }).click()
    await row(page, /동네 빵집/).click()
    expect(apart(await box(card(page)), await box(list(page)))).toBe(true)
    expect(apart(await box(card(page)), await box(navigation))).toBe(true)
    await list(page).getByRole('button', { name: '관리', exact: true }).click()
    await list(page).getByRole('button', { name: '장소 전체 관리' }).click()
    const dock = page.getByRole('dialog', { name: '지도 관리 패널' })
    await expect(dock).toBeVisible()
    await expect(list(page)).toHaveCount(0)
    await expect(card(page)).toHaveCount(0)
  })
}
