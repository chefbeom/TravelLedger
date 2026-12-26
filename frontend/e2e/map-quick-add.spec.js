import { expect, test } from '@playwright/test'
import { createState, mock, canvasImage } from './fixtures/travelMock.js'

// The home map's quick add: tap or search, type a name, save. No dialog.

const bakery = { id: 1, name: '동네 빵집', region: '서울특별시 마포구', latitude: 37.556, longitude: 126.922, visited: true, collectionIds: [] }
const park = { id: 2, name: '강변 산책로', latitude: 37.53, longitude: 126.93, visited: false, collectionIds: [] }
const found = { key: 'k1', name: '빵집 연남점', address: '서울특별시 마포구 양화로 45', category: '음식점', lat: 37.543, lng: 126.925 }
const route = { id: 5, title: '테스트 경로', points: [{ latitude: 37.545, longitude: 126.9 }, { latitude: 37.545, longitude: 126.96 }] }
const emptyTrips = { markers: [], routes: [], photoPins: [], photoClusters: [] }

// save(body, index) -> { status?, json?, wait? }
async function open(page, { places = [bakery, park], routes = [], maps = [], save } = {}) {
  const state = { writes: [], errors: [], rows: places.map(place => ({ ...place })), maps }
  page.on('pageerror', error => state.errors.push(error.message))
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, request => request.abort())
  await page.route('**/api/**', async request => {
    const url = new URL(request.request().url()), path = url.pathname, method = request.request().method()
    const json = value => request.fulfill({ json: value })
    if (path === '/api/auth/me') return json({ id: 7, loginId: 'quick', displayName: '사용자', active: true, admin: false })
    if (path === '/api/auth/csrf') return json({ token: 'test' })
    if (path.startsWith('/api/account/preferences/layout-settings/')) return json({ scope: path.split('/').at(-1), version: 1, payload: null })
    if (path === '/api/record-map/places' && method === 'POST') {
      const body = request.request().postDataJSON()
      state.writes.push(body)
      const answer = save ? await save(body, state.writes.length) : {}
      if (answer.wait) await answer.wait
      if (answer.status >= 400) return request.fulfill({ status: answer.status, json: answer.json })
      const place = { ...body, id: 100 + state.writes.length }
      state.rows.push(place)
      return request.fulfill({ status: 201, json: place })
    }
    if (path === '/api/record-map/overview' && url.searchParams.get('q')) return json({ places: state.rows.filter(row => row.name.includes(url.searchParams.get('q'))) })
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) return json({ totalPages: 1, places: state.rows, collections: [], visits: [] })
    if (path === '/api/integrated-calendar/diary/places/search') return json({ provider: 'KAKAO', results: [found], submitRequired: false })
    if (path === '/api/record-map/personal-maps') return json(state.maps)
    if (path === '/api/record-map/routes') return json(routes)
    if (path === '/api/travel/my-map') return json(emptyTrips)
    if (path === '/api/travel/portfolio') return json({ plans: [] })
    return json({})
  })
  await page.goto('/#travel')
  await ready(page)
  return state
}

const ready = page => expect(page.locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
const card = page => page.getByRole('region', { name: '새 장소', exact: true })
const nameInput = page => card(page).getByLabel('이름', { exact: true })
const saveButton = page => card(page).getByRole('button', { name: '저장', exact: true })
const canvas = page => page.locator('.travel-map__canvas')
const zoom = page => page.locator('[aria-label="지도 확대 수준"]')
const pin = (page, title) => page.locator(`.leaflet-marker-pane [title^="${title}"]`)
const draftPin = page => pin(page, '새 장소 · ')
const isPhone = info => info.project.name.includes('mobile')

// A point of the canvas that nothing else covers, as fractions of its size.
async function spot(page, fx = .5, fy = .6) {
  const box = await canvas(page).boundingBox()
  return { x: box.x + box.width * fx, y: box.y + box.height * fy }
}
async function tap(page, info, fx, fy) {
  const at = await spot(page, fx, fy)
  if (isPhone(info)) await page.touchscreen.tap(at.x, at.y)
  else await page.mouse.click(at.x, at.y)
}
// Longer than the wait that tells a tap from a double tap.
const settle = page => page.waitForTimeout(700)
const center = locator => locator.evaluate(element => { const box = element.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 } })

test('빈 곳을 누르고 이름만 적으면 저장되며 대화상자와 확대 변화가 없다', async ({ page }, info) => {
  const state = await open(page)
  const before = await zoom(page).textContent()
  await tap(page, info)
  await expect(card(page)).toBeVisible()
  await expect(draftPin(page)).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
  await nameInput(page).fill('  새 가게  ')
  await saveButton(page).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '‘새 가게’을(를) 저장했습니다.' })).toBeVisible()
  await expect(pin(page, '새 가게')).toBeVisible()
  await expect(draftPin(page)).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
  const { latitude, longitude, ...rest } = state.writes[0]
  expect(rest).toEqual({ name: '새 가게', memo: '', country: '', region: '', visited: false, collectionIds: [] })
  expect(Number.isFinite(latitude) && Number.isFinite(longitude)).toBe(true)
  await expect(zoom(page)).toHaveText(before)
  expect(state.errors).toEqual([])
})

test('기록이 없는 지도에서도 첫 장소를 저장할 때 확대가 바뀌지 않는다', async ({ page }, info) => {
  await open(page, { places: [] })
  const before = await zoom(page).textContent()
  await tap(page, info)
  await nameInput(page).fill('첫 장소')
  await expect(page.getByText('아직 지도에 기록이 없습니다.', { exact: true })).toHaveCount(0)
  await saveButton(page).click()
  await expect(pin(page, '첫 장소')).toBeVisible()
  await page.waitForTimeout(600)
  await expect(zoom(page)).toHaveText(before)
})

test('두 번 누르면 확대만 하고 끌면 이동만 하며 핀을 놓지 않는다', async ({ page }, info) => {
  const state = await open(page)
  const before = Number(await zoom(page).textContent())
  const at = await spot(page)
  if (isPhone(info)) { await page.touchscreen.tap(at.x, at.y); await page.touchscreen.tap(at.x, at.y) }
  else await page.mouse.dblclick(at.x, at.y)
  await expect.poll(async () => Number(await zoom(page).textContent())).toBeGreaterThan(before)
  await settle(page)
  await expect(card(page)).toHaveCount(0)
  await expect(draftPin(page)).toHaveCount(0)

  const from = await spot(page, .6, .6), to = await spot(page, .3, .75)
  const pane = page.locator('.leaflet-map-pane')
  const moved = await pane.evaluate(element => element.style.transform)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(to.x, to.y, { steps: 8 })
  await page.mouse.up()
  await settle(page)
  expect(await pane.evaluate(element => element.style.transform)).not.toBe(moved)
  await expect(card(page)).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
})

test('느린 두 번 누르기로 먼저 놓인 핀은 다시 거둔다', async ({ page }, info) => {
  test.skip(isPhone(info), '마우스의 두 번 누르기 간격을 재현한다')
  await open(page)
  const at = await spot(page)
  await page.mouse.click(at.x, at.y, { clickCount: 1 })
  await expect(card(page)).toBeVisible()
  // The system's double click time is longer than the tap wait: the second click arrives after the pin.
  await page.mouse.click(at.x, at.y, { clickCount: 2 })
  await settle(page)
  await expect(card(page)).toHaveCount(0)
  await expect(draftPin(page)).toHaveCount(0)
})

test('경로 선을 누르면 새 장소 카드가 열리지 않고 경로가 선택된다', async ({ page }, info) => {
  await open(page, { places: [], routes: [route] })
  // Find the line on the route canvas and press it.
  const at = await page.locator('.leaflet-overlay-pane canvas').first().evaluate(element => {
    const { width, height } = element, data = element.getContext('2d').getImageData(0, 0, width, height).data
    const box = element.getBoundingClientRect(), map = element.closest('.travel-map__canvas').getBoundingClientRect()
    for (let x = Math.floor(width / 2); x < width; x += 2) for (let y = 0; y < height; y++) {
      if (data[(y * width + x) * 4 + 3] < 200) continue
      const point = { x: box.x + (x * box.width) / width, y: box.y + ((y + 1) * box.height) / height }
      if (point.x > map.x && point.x < map.right - 70 && point.y > map.y && point.y < map.bottom) return point
    }
    return null
  })
  expect(at).not.toBeNull()
  if (isPhone(info)) await page.touchscreen.tap(at.x, at.y)
  else await page.mouse.click(at.x, at.y)
  await expect(page.getByRole('region', { name: '선택한 지도 항목' })).toContainText('테스트 경로')
  await settle(page)
  await expect(card(page)).toHaveCount(0)
})

test('선택이나 메뉴가 열려 있을 때 누르면 닫기만 한다', async ({ page }, info) => {
  await open(page)
  const selection = page.getByRole('region', { name: '선택한 지도 항목' })
  await pin(page, '동네 빵집').click()
  await expect(selection).toBeVisible()
  await tap(page, info, .3, .7)
  await settle(page)
  await expect(selection).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)

  const view = page.locator('.unified-map__menu--view')
  await view.locator('summary').click()
  await expect(view).toHaveAttribute('open', '')
  await tap(page, info, .5, .92)
  await settle(page)
  await expect(view).not.toHaveAttribute('open')
  await expect(card(page)).toHaveCount(0)

  const addMenu = page.getByRole('group', { name: '추가 메뉴' })
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await expect(addMenu).toBeVisible()
  await tap(page, info, .3, .8)
  await settle(page)
  await expect(addMenu).toBeHidden()
  await expect(card(page)).toHaveCount(0)

  // With nothing open, the next tap places the pin.
  await tap(page, info, .5, .6)
  await expect(card(page)).toBeVisible()
})

test('이름이 없으면 핀이 옮겨 가고 적은 이름은 확인 없이 사라지지 않는다', async ({ page }, info) => {
  await open(page)
  await tap(page, info, .4, .5)
  await expect(card(page)).toBeVisible()
  await expect(draftPin(page)).toBeVisible()
  const first = await center(draftPin(page))
  await settle(page)
  await tap(page, info, .6, .45)
  await expect.poll(async () => Math.abs((await center(draftPin(page))).x - first.x)).toBeGreaterThan(20)

  await nameInput(page).fill('적어 둔 이름')
  const messages = []
  let accept = false
  page.on('dialog', dialog => { messages.push(dialog.message()); return accept ? dialog.accept() : dialog.dismiss() })
  await settle(page)
  await tap(page, info, .3, .45)
  await expect.poll(() => messages.length).toBe(1)
  await expect(nameInput(page)).toHaveValue('적어 둔 이름')
  // Every way off the map asks too.
  await pin(page, '동네 빵집').click()
  // The list and its 관리 menu are beside the card on a desktop only; on a phone 공유받은 여행 is the way off.
  if (isPhone(info)) await page.getByRole('button', { name: '공유받은 여행', exact: true }).click()
  else {
    const list = page.getByRole('region', { name: '목록', exact: true })
    await list.getByRole('button', { name: '관리', exact: true }).click()
    await list.getByRole('button', { name: '장소 전체 관리', exact: true }).click()
  }
  await expect.poll(() => messages.length).toBe(3)
  await expect(page.getByRole('dialog', { name: '지도 관리 패널' })).toHaveCount(0)
  await expect(nameInput(page)).toHaveValue('적어 둔 이름')
  await page.evaluate(() => { window.location.hash = 'household' })
  await expect.poll(() => messages.length).toBe(4)
  await expect(nameInput(page)).toHaveValue('적어 둔 이름')
  expect(new Set(messages)).toEqual(new Set(['작성 중인 장소를 지울까요?']))

  accept = true
  // The pin that was pressed shows its preview: the first tap only closes that and keeps the card.
  const preview = page.locator('.travel-map-pin-popup')
  await expect(preview).toHaveCount(1)
  await settle(page)
  await tap(page, info, .3, .45)
  await expect(preview).toHaveCount(0)
  await expect(nameInput(page)).toHaveValue('적어 둔 이름')
  await settle(page)
  await tap(page, info, .3, .45)
  await expect(card(page)).toHaveCount(0)
  await settle(page)
  await expect(draftPin(page)).toHaveCount(0)
})

test('검색에서 새 위치를 골라 주소와 지역까지 저장한다', async ({ page }) => {
  const state = await open(page)
  const box = page.getByRole('combobox', { name: '장소·주소 검색' })
  await box.fill('빵집')
  await expect(page.getByRole('option').filter({ hasText: '빵집 연남점' })).toBeVisible()
  await expect(page.locator('.record-map-home__credit')).toHaveText('검색: 카카오')
  await expect(pin(page, '검색 후보 1')).toBeVisible()
  await page.getByRole('option').filter({ hasText: '빵집 연남점' }).click()
  await expect(nameInput(page)).toHaveValue('빵집 연남점')
  await expect(card(page)).toContainText('서울특별시 마포구 양화로 45')
  await expect(pin(page, '검색 후보 1')).toHaveCount(0)
  await expect(page.locator('.record-map-home__credit')).toHaveCount(0)
  await expect(draftPin(page)).toBeInViewport()
  await saveButton(page).click()
  await expect(card(page)).toHaveCount(0)
  expect(state.writes).toEqual([{ name: '빵집 연남점', memo: '', country: '대한민국', region: '서울특별시 마포구', latitude: 37.543, longitude: 126.925, visited: false, collectionIds: [] }])
})

test('검색 결과 핀을 눌러도 초안이 되고 검색에서 고른 내 장소는 선택된다', async ({ page }) => {
  const state = await open(page)
  const box = page.getByRole('combobox', { name: '장소·주소 검색' })
  await box.fill('빵집')
  await expect(pin(page, '검색 후보 1')).toBeVisible()
  await page.locator('.unified-map__search input').blur()
  await pin(page, '검색 후보 1').click()
  await expect(nameInput(page)).toHaveValue('빵집 연남점')
  await expect(box).toHaveValue('')
  await card(page).getByRole('button', { name: '닫기', exact: true }).click()
  await expect(card(page)).toHaveCount(0)

  await box.fill('빵집')
  await page.getByRole('option').filter({ hasText: '동네 빵집' }).click()
  await expect(page.getByRole('region', { name: '선택한 지도 항목' })).toContainText('동네 빵집')
  await expect(card(page)).toHaveCount(0)
  expect(state.writes).toHaveLength(0)
})

test('저장에 실패하면 이름이 남고 다시 저장하면 한 건만 만들어진다', async ({ page }, info) => {
  let release
  const wait = new Promise(resolve => { release = resolve })
  const state = await open(page, { save: (body, index) => index === 1 ? { status: 500, json: { message: '저장 서버에 문제가 있습니다.' } } : { wait } })
  await tap(page, info)
  await nameInput(page).fill('다시 저장')
  await saveButton(page).click()
  await expect(card(page).getByRole('alert')).toHaveText('저장 서버에 문제가 있습니다.')
  await expect(nameInput(page)).toHaveValue('다시 저장')

  await saveButton(page).click()
  const busy = card(page).getByRole('button', { name: '저장 중…' })
  await expect(busy).toBeDisabled()
  // Neither Enter, another tap nor Escape sends it again or drops the card.
  await nameInput(page).press('Enter')
  await settle(page)
  await tap(page, info, .3, .3)
  await page.keyboard.press('Escape')
  await settle(page)
  await expect(card(page)).toBeVisible()
  release()
  await expect(card(page)).toHaveCount(0)
  expect(state.writes).toHaveLength(2)
  expect(state.rows.filter(row => row.name === '다시 저장')).toHaveLength(1)
  await expect(pin(page, '다시 저장')).toHaveCount(1)
})

test('Esc는 검색, 메뉴, 카드 순서로 맨 위 하나만 닫고 전체 화면은 마지막이다', async ({ page }, info) => {
  await open(page)
  await page.getByRole('button', { name: '전체 화면', exact: true }).click()
  const fullscreen = page.locator('.travel-map--fullscreen')
  await expect(fullscreen).toBeVisible()
  // Away from both saved pins.
  await tap(page, info, .3, .4)
  await expect(card(page)).toBeVisible()
  const view = page.locator('.unified-map__menu--view')
  await view.locator('summary').click()
  await expect(view).toHaveAttribute('open', '')
  const box = page.getByRole('combobox', { name: '장소·주소 검색' })
  await box.fill('빵집')
  await expect(page.getByRole('listbox', { name: '장소·주소 검색 결과' })).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(page.getByRole('listbox', { name: '장소·주소 검색 결과' })).toBeHidden()
  await expect(view).toHaveAttribute('open', '')
  await page.keyboard.press('Escape')
  await expect(box).toHaveValue('')
  await expect(view).toHaveAttribute('open', '')
  await page.keyboard.press('Escape')
  await expect(view).not.toHaveAttribute('open')
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  await expect(fullscreen).toBeVisible()
  // The list is open beside a desktop map: it is the last thing before fullscreen.
  const list = page.getByRole('region', { name: '목록', exact: true })
  await expect(list).toHaveCount(isPhone(info) ? 0 : 1)
  if (!isPhone(info)) {
    await page.keyboard.press('Escape')
    await expect(list).toHaveCount(0)
    await expect(fullscreen).toBeVisible()
  }
  await page.keyboard.press('Escape')
  await expect(fullscreen).toHaveCount(0)
})

test('키보드만으로 추가, 장소, 지도 가운데에 놓기, 저장을 할 수 있다', async ({ page }) => {
  const state = await open(page)
  const add = page.getByRole('button', { name: '추가', exact: true })
  await add.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: '장소', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  const place = page.getByRole('button', { name: '지도 가운데에 놓기' })
  await expect(place).toBeFocused()
  await expect(page.getByText('지도를 누르거나 위에서 검색하세요.')).toBeVisible()

  // Escape leaves the picking mode and returns to the add button.
  await page.keyboard.press('Escape')
  await expect(place).toHaveCount(0)
  await expect(add).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(place).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(card(page)).toBeVisible()
  await expect(draftPin(page)).toBeInViewport()
  await nameInput(page).focus()
  await page.keyboard.type('가운데 장소')
  await page.keyboard.press('Enter')
  await expect(card(page)).toHaveCount(0)
  expect(state.writes.map(body => body.name)).toEqual(['가운데 장소'])
  // The button that opened the card is gone, so focus goes to 전체 보기.
  await expect(page.getByRole('button', { name: '전체 보기', exact: true })).toBeFocused()
})

test('지도 메뉴에서 개인 지도를 고르면 기록에 맞춰 이동한다', async ({ page }) => {
  await open(page, { maps: [{ id: 3, name: '빵집 지도', revision: 0, layers: [{ type: 'PLACE', sourceId: '1', visible: true }] }] })
  await page.getByRole('button', { name: '지도 확대', exact: true }).click()
  const summary = page.locator('.unified-map__menu--maps > summary')
  await summary.click()
  await page.getByRole('radio', { name: '빵집 지도' }).click()
  await expect(page.locator('.unified-map__menu--maps')).not.toHaveAttribute('open')
  await expect(summary).toHaveText('내 지도: 빵집 지도')
  await expect(pin(page, '강변 산책로')).toHaveCount(0)
  await expect(pin(page, '동네 빵집')).toBeInViewport()

  await summary.click()
  await page.getByRole('button', { name: '새 지도 만들기' }).click()
  await expect(page.getByLabel('새 지도 이름')).toBeFocused()
})

test('휴대폰에서 카드가 열려도 핀과 출처가 가려지지 않고 조작 단추는 44px 이상이다', async ({ page }, info) => {
  test.skip(!isPhone(info), 'phone only')
  await open(page)
  for (const element of await page.locator('.unified-map__tools :is(input, summary, button):visible, .unified-map__navigation button:visible').all()) {
    expect((await element.boundingBox()).height).toBeGreaterThanOrEqual(44)
  }
  // The lowest point of the map: the card would cover it, so the camera moves the pin clear.
  await tap(page, info, .5, .93)
  await expect(card(page)).toBeVisible()
  await expect.poll(() => page.evaluate(() => {
    const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    const marker = document.querySelector('.leaflet-marker-icon[title^="새 장소 · "]')?.getBoundingClientRect()
    const credit = document.querySelector('.leaflet-control-attribution').getBoundingClientRect()
    const sheet = document.querySelector('.map-sheet').getBoundingClientRect()
    const navigation = document.querySelector('.unified-map__navigation').getBoundingClientRect()
    return Boolean(marker) && !overlaps(marker, sheet) && !overlaps(marker, credit) && !overlaps(marker, navigation) && !overlaps(credit, sheet) && !overlaps(credit, navigation) && !overlaps(navigation, sheet)
  })).toBe(true)
})

// ---- trips (the travel fixture keeps plans and records) ----

async function openTravel(page, info) {
  const state = createState()
  await mock(page, state)
  await page.goto('/#travel')
  await ready(page)
  await tap(page, info)
  await expect(card(page)).toBeVisible()
  return state
}
const memoryWrites = state => state.requests.filter(request => request.method === 'POST' && /^\/api\/travel\/plans\/\d+\/memories$/.test(request.path))

test('여행에 저장하면 여행 기록 하나를 날짜와 함께 만든다', async ({ page }, info) => {
  const state = await openTravel(page, info)
  await nameInput(page).fill('여행 중 식당')
  await card(page).getByLabel('저장할 곳').selectOption('90')
  await expect(card(page).getByLabel('날짜')).toHaveValue('2026-10-01')
  await card(page).getByLabel('날짜').fill('2026-10-02')
  await saveButton(page).click()
  await expect(card(page)).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: '‘여행 중 식당’을(를) 저장했습니다.' })).toBeVisible()
  const writes = memoryWrites(state)
  expect(writes).toHaveLength(1)
  expect(writes[0].path).toBe('/api/travel/plans/90/memories')
  expect(writes[0].body).toMatchObject({ title: '여행 중 식당', memoryDate: '2026-10-02', placeName: '여행 중 식당' })
  expect(state.requests.filter(request => request.method === 'POST' && request.path === '/api/record-map/places')).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('여행의 저장 후 자세히는 저장한 기록의 편집기를 연다', async ({ page }, info) => {
  const state = await openTravel(page, info)
  await nameInput(page).fill('사진 붙일 곳')
  await card(page).getByLabel('저장할 곳').selectOption('90')
  await card(page).getByRole('button', { name: '저장 후 자세히' }).click()
  await expect(page.getByRole('dialog', { name: '기록 수정' })).toBeVisible()
  await expect(page.getByRole('dialog', { name: '기록 수정' }).getByRole('textbox', { name: '제목', exact: true })).toHaveValue('사진 붙일 곳')
  expect(memoryWrites(state)).toHaveLength(1)
})

test('카드에서 새 여행을 만들고 돌아오면 이름이 남고 새 여행이 골라져 있다', async ({ page }, info) => {
  const state = await openTravel(page, info)
  await nameInput(page).fill('새 여행의 첫 곳')
  const messages = []
  page.on('dialog', dialog => { messages.push(dialog.message()); return dialog.dismiss() })
  await card(page).getByLabel('저장할 곳').selectOption({ label: '＋ 새 여행 만들기' })
  const dock = page.getByRole('dialog', { name: '지도 관리 패널' })
  await expect(dock).toBeVisible()
  await expect(card(page)).toHaveCount(0)
  expect(messages).toEqual([])
  const setup = page.getByRole('dialog').filter({ has: page.getByLabel('여행 이름') }).last()
  await setup.getByLabel('여행 이름').fill('겨울 여행')
  await setup.getByRole('button', { name: '만들고 지도 열기', exact: true }).click()
  await expect.poll(() => state.plans.length).toBe(2)
  await expect(dock).toHaveCount(0)
  await expect(nameInput(page)).toHaveValue('새 여행의 첫 곳')
  await expect(card(page).getByLabel('저장할 곳')).toHaveValue('91')
})

test('내 장소 사진과 여행 사진은 각각 맞는 화면으로 이어진다', async ({ page }) => {
  const state = createState()
  await mock(page, state)
  await page.goto('/#travel')
  await ready(page)
  const jpeg = await canvasImage(page, 'image/jpeg', 3)
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await page.getByRole('button', { name: '사진', exact: true }).click()
  await page.getByLabel('어디에 넣을까요?').selectOption('90')
  await page.locator('[data-map-photo-input]').setInputFiles({ name: 'trip.jpg', mimeType: 'image/jpeg', buffer: jpeg })
  const importer = page.getByRole('dialog', { name: '사진 추가' })
  await expect(importer).toBeVisible()
  await expect(importer.getByLabel('저장할 여행')).toHaveValue('90')
})
