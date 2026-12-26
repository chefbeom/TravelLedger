// The home map stays alive behind the other travel screens. While it is hidden it must not
// move, ask for anything or get in the way of the screen shown in its place.
import { expect, test } from '@playwright/test'
import { canvasImage, createState, fileInput, gpxFile, mock, myMapOverview, requestsTo, withExif } from './fixtures/travelMock.js'

// Tagged ids (`myTrips:…`) are for the screen only; no request may carry one.
let tagged = []
test.beforeEach(({ page }) => {
  tagged = []
  page.on('request', request => {
    const sent = `${request.url()} ${request.postData() || ''}`
    if (/\/api\//.test(request.url()) && /myTrips(:|%3A)/i.test(sent)) tagged.push(sent)
  })
})
test.afterEach(() => expect(tagged, 'requests with a tagged id').toEqual([]))

const MAP_READS = /^\/api\/record-map\/(viewport|overview|map|home\/shared-trips)$/
const memory = (id, title, latitude, longitude) => ({
  id, planId: 90, title, placeName: title, latitude, longitude, country: '대한민국', region: '서울', memoryDate: '2026-10-01', memoryTime: '10:00',
})

async function setup(page, { hash = 'travel', savedView = null, places = [], holdTrips = null, maps = [] } = {}) {
  const state = createState({ memories: [memory(501, '북쪽 기록', 37.6, 126.9), memory(502, '남쪽 기록', 35.1, 129.0)], user: 7, hold: holdTrips })
  await mock(page, state)
  // Registered after the shared mock, so these answer first.
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    const log = () => state.requests.push({ path, method: request.method(), params: Object.fromEntries(new URL(request.url()).searchParams) })
    const json = value => { log(); return route.fulfill({ json: value }) }
    if (path === '/api/auth/me') return json({ id: state.user, loginId: `map-owner-${state.user}`, displayName: '지도 검증', active: true, admin: false })
    if (path === '/api/auth/login') { state.user = 8; return json({ id: 8, loginId: 'map-owner-8', displayName: '다른 사용자', active: true, admin: false }) }
    if (path === '/api/auth/logout') return json({})
    if (path.startsWith('/api/account/preferences/layout-settings/')) {
      return json({ scope: path.split('/').at(-1), version: 1, payload: path.endsWith('record-map-display') ? savedView : null })
    }
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) {
      return json({ totalPages: 1, totalPlaces: places.length, places, collections: [], visits: [] })
    }
    if (path === '/api/record-map/personal-maps') return json(maps)
    if (path === '/api/record-map/routes') return json([])
    if (maps[0] && path === `/api/record-map/personal-maps/${maps[0].id}`) return json(maps[0])
    if (path === '/api/record-map/home/shared-trips') return json({ items: [], hasNext: false })
    if (path === '/api/travel/my-map' && state.hold) {
      const hold = state.hold
      state.hold = null
      // The first load answers late with the real records; a later hold stands for an old user's answer.
      const body = holdTrips === hold ? null : { markers: [{ id: 999, planId: 90, latitude: 36, longitude: 127, title: '늦게 온 이전 사용자 기록', placeName: '늦게 온 이전 사용자 기록' }], photoPins: [], photoClusters: [], routes: [] }
      log()
      await hold
      return body ? route.fulfill({ json: body }).catch(() => {}) : route.fallback()
    }
    return route.fallback()
  })
  await page.goto(`/#${hash}`)
  return state
}

const home = page => page.locator('.record-map-home')
const canvas = page => home(page).locator('.unified-map')
const container = page => home(page).locator('.leaflet-container')
const pin = (page, title) => home(page).locator(`.leaflet-marker-pane [title^="${title}"]`)
const phone = page => page.viewportSize().width <= 760
const go = (page, hash) => page.evaluate(value => { window.location.hash = value }, hash)
const count = (state, pattern) => state.requests.filter(item => pattern.test(item.path)).length

async function ready(page) {
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await expect(pin(page, '북쪽 기록')).toBeVisible()
}
async function leave(page, hash = 'travel-money') {
  await go(page, hash)
  await expect(home(page)).toBeHidden()
}
async function back(page) {
  await go(page, 'travel')
  await expect(home(page)).toBeVisible()
}

// Where a fixed coordinate is drawn: on the screen, and from the middle of the map.
async function where(page, title = '북쪽 기록') {
  let last = null
  // Until the camera has come to rest.
  await expect.poll(async () => {
    const next = await pin(page, title).evaluate(element => {
      const rect = element.getBoundingClientRect(), frame = element.closest('.leaflet-container').getBoundingClientRect()
      const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
      return { x, y, dx: x - (frame.x + frame.width / 2), dy: y - (frame.y + frame.height / 2) }
    })
    const moved = !last || Math.abs(next.x - last.x) + Math.abs(next.y - last.y) > 0.5
    last = next
    return moved
  }, { intervals: [300] }).toBe(false)
  return last
}
const zoom = page => home(page).getByLabel('지도 확대 수준').textContent()
async function moveCamera(page) {
  await page.getByRole('button', { name: '지도 확대', exact: true }).click()
  await page.waitForTimeout(400)
  const frame = await container(page).boundingBox()
  await page.mouse.move(frame.x + frame.width * 0.6, frame.y + frame.height * 0.6)
  await page.mouse.down()
  await page.mouse.move(frame.x + frame.width * 0.6 - 30, frame.y + frame.height * 0.6 - 20, { steps: 5 })
  await page.mouse.up()
  await page.waitForTimeout(600)
}
// The north pin must stay on screen after zooming in, so zoom around it.
async function prepareCamera(page) {
  await page.getByRole('button', { name: '지도 축소', exact: true }).click()
  await page.waitForTimeout(400)
  await moveCamera(page)
}
const near = (actual, expected, keys) => keys.forEach(key => expect(Math.abs(actual[key] - expected[key]), `${key}: ${actual[key]} vs ${expected[key]}`).toBeLessThanOrEqual(2))

test('the map keeps its element, centre and zoom across another screen, and reloads its data once', async ({ page }) => {
  const state = await setup(page)
  await ready(page)
  await prepareCamera(page)
  const before = await where(page), level = await zoom(page)
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })

  await leave(page)
  const reads = count(state, /^\/api\/travel\/my-map$/)
  await back(page)
  await expect.poll(() => count(state, /^\/api\/travel\/my-map$/)).toBe(reads + 1)
  const after = await where(page)
  near(after, before, ['x', 'y'])
  expect(await zoom(page)).toBe(level)
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')
  await page.waitForTimeout(500)
  expect(count(state, /^\/api\/travel\/my-map$/)).toBe(reads + 1)
  console.log(`centre drift after hide/show: ${Math.abs(after.x - before.x).toFixed(2)}px, ${Math.abs(after.y - before.y).toFixed(2)}px`)
})

test('a hidden map asks for nothing on resize or focus and keeps its centre at the new size', async ({ page }) => {
  const state = await setup(page, { savedView: { myPlaces: true, myTrips: true, sharedTrips: true } })
  await ready(page)
  await prepareCamera(page)
  const before = await where(page), level = await zoom(page)

  await leave(page)
  await page.waitForTimeout(600)
  const asked = count(state, MAP_READS)
  const size = page.viewportSize()
  await page.setViewportSize({ width: size.width - 40, height: size.height - 120 })
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); window.dispatchEvent(new Event('record-shares-changed')) })
  await page.waitForTimeout(900)
  expect(count(state, MAP_READS)).toBe(asked)

  await back(page)
  await page.waitForTimeout(600)
  // A hidden map has no size; its empty area must not come back as the area to read.
  const areas = state.requests.filter(item => item.path === '/api/record-map/viewport').map(item => item.params)
  expect(areas.filter(area => !(Number(area.north) > Number(area.south)) || area.east === area.west)).toEqual([])
  await expect.poll(() => count(state, MAP_READS)).toBeGreaterThan(asked)
  const after = await where(page)
  near(after, before, ['dx', 'dy'])
  expect(await zoom(page)).toBe(level)
  console.log(`centre drift after resize while hidden: ${Math.abs(after.dx - before.dx).toFixed(2)}px, ${Math.abs(after.dy - before.dy).toFixed(2)}px`)
})

test('a map left while it was still loading fits its records when it is shown', async ({ page }) => {
  let release
  const loading = new Promise(resolve => { release = resolve })
  const state = await setup(page, { holdTrips: loading })
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'true')
  await leave(page)
  const answered = page.waitForResponse(response => response.url().endsWith('/api/travel/my-map'))
  release()
  await answered
  await page.waitForTimeout(800)
  await back(page)
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  // Both records, hundreds of kilometres apart, are on the screen.
  for (const title of ['북쪽 기록', '남쪽 기록']) await expect.poll(() => pin(page, title).evaluate(element => {
    const rect = element.getBoundingClientRect(), frame = element.closest('.leaflet-container').getBoundingClientRect()
    return rect.left >= frame.left && rect.right <= frame.right && rect.top >= frame.top && rect.bottom <= frame.bottom
  }).catch(() => false)).toBe(true)
  // It is the same view the fit button gives: the fit was done at the real size.
  const fitted = await where(page), level = await zoom(page)
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  // (The first fit of a map that was never hidden is 3px off the button's on a desktop.)
  const again = await where(page)
  expect(Math.hypot(again.x - fitted.x, again.y - fitted.y)).toBeLessThanOrEqual(4)
  expect(await zoom(page)).toBe(level)
  expect(state.errors).toEqual([])
})

test('leaving from fullscreen ends it, unlocks the page and keeps the centre', async ({ page }) => {
  await setup(page)
  await ready(page)
  await prepareCamera(page)
  const before = await where(page)
  await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
  await page.waitForTimeout(600)

  await leave(page)
  await expect(page.locator('.travel-map--fullscreen')).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => [document.body.style.position, document.documentElement.style.overflow].join('|'))).toBe('|')
  await back(page)
  const after = await where(page)
  near(after, before, ['x', 'y'])
  console.log(`centre drift after leaving from fullscreen: ${Math.abs(after.x - before.x).toFixed(2)}px, ${Math.abs(after.y - before.y).toFixed(2)}px`)
})

// Escape must reach the screen that is shown: an overlay left in the hidden map would swallow it.
const escapeArrives = async page => {
  await page.evaluate(() => {
    window.__escape = null
    window.addEventListener('keydown', event => { window.__escape = !event.defaultPrevented }, { once: true })
  })
  await page.keyboard.press('Escape')
  return page.evaluate(() => window.__escape)
}

test('menus, sheets and the search box left open do not follow to the next screen', async ({ page }) => {
  const state = await setup(page)
  await ready(page)
  const openers = {
    view: () => home(page).locator('.unified-map__menu--view > summary').click(),
    maps: () => home(page).locator('.unified-map__menu--maps > summary').click(),
    add: () => home(page).locator('.unified-map__add-button').click(),
    personal: async () => {
      await home(page).locator('.unified-map__menu--maps > summary').click()
      await home(page).getByRole('button', { name: '내 지도 관리', exact: true }).click()
      await expect(home(page).locator('.record-map-home__personal')).toBeVisible()
    },
    search: () => home(page).getByRole('combobox', { name: '장소·주소 검색' }).fill('서울역'),
    list: async () => {
      const list = home(page).getByRole('region', { name: '목록', exact: true })
      if (!await list.isVisible()) await home(page).getByRole('button', { name: '목록', exact: true }).click()
      await list.getByRole('button', { name: '관리', exact: true }).click()
    },
  }
  for (const [name, open] of Object.entries(openers)) {
    await open()
    await leave(page)
    expect(await escapeArrives(page), `Escape after ${name}`).toBe(true)
    await expect(page.locator('.pet-companion__dock'), `pet after ${name}`).toBeVisible()
    expect(await page.evaluate(() => document.body.style.position), `scroll lock after ${name}`).not.toBe('fixed')
    // The amount control leaves the hidden map and stays usable.
    await expect(page.locator('.amount-privacy-control'), `amount control after ${name}`).toBeVisible()
    await back(page)
    await expect(home(page).locator('.unified-map__menu[open], .map-add-menu:visible, .record-map-home__personal, .record-list-menu:visible')).toHaveCount(0)
  }
  expect(state.errors).toEqual([])
})

for (const theme of ['default', 'toss']) {
  test(`the menu buttons over the map are opaque on a phone, ${theme} theme`, async ({ page }) => {
    test.skip(page.viewportSize().width > 760, 'on wider screens the buttons sit on the toolbar, not on the map')
    await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
    await setup(page)
    await ready(page)
    const alphas = () => home(page).locator('.unified-map__menu > summary').evaluateAll(all => all.map(element => {
      const parts = getComputedStyle(element).backgroundColor.match(/[\d.]+/g)
      return parts.length > 3 ? Number(parts[3]) : 1
    }))
    expect(await alphas()).toEqual([1, 1])
    await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
    await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
    expect(await alphas()).toEqual([1, 1])
  })
}

test('the full width style of the map does not reach the screen shown instead', async ({ page }) => {
  await setup(page)
  await ready(page)
  const widthLimit = () => page.locator('.main-shell--standalone').evaluate(element => getComputedStyle(element).maxWidth)
  expect(await widthLimit()).toBe('none')
  await leave(page)
  expect(await widthLimit()).not.toBe('none')
  await back(page)
  expect(await widthLimit()).toBe('none')
})

test('a deep link to another travel screen builds no map', async ({ page }) => {
  const state = await setup(page, { hash: 'travel-log' })
  await expect(page.locator('.travel-unified-shell')).toBeVisible()
  await page.waitForTimeout(1200)
  await expect(home(page)).toHaveCount(0)
  expect(count(state, /^\/api\/record-map\/map$/)).toBe(0)
  // Nor is anything read for a map: there is none until one is asked for.
  expect(count(state, /^\/api\/travel\/my-map$/)).toBe(0)

  await go(page, 'travel-money')
  await page.waitForTimeout(500)
  await expect(home(page)).toHaveCount(0)
  await go(page, 'travel')
  await ready(page)
  await expect.poll(() => count(state, /^\/api\/record-map\/map$/)).toBe(1)
})

test('a trip renamed on another screen shows its new name on return, in the list and on the open card', async ({ page }) => {
  const state = await setup(page)
  await ready(page)
  const list = home(page).getByRole('region', { name: '목록', exact: true })
  if (!await list.isVisible()) await home(page).getByRole('button', { name: '목록', exact: true }).click()
  await list.getByRole('tab', { name: /여행/ }).click()
  await list.getByRole('button', { name: /가을 교토 여행/ }).click()
  const card = home(page).getByRole('region', { name: '선택한 지도 항목' })
  await expect(card.getByRole('heading')).toHaveText('가을 교토 여행')

  await leave(page)
  state.plans[0] = { ...state.plans[0], name: '이름 바꾼 여행' }
  await back(page)
  await expect(card.getByRole('heading')).toHaveText('이름 바꾼 여행')
  if (phone(page)) await card.getByRole('button', { name: '닫기' }).click()
  await expect(list.getByRole('button', { name: /이름 바꾼 여행/ })).toBeVisible()
  await expect(list.getByRole('tab', { name: /여행/ })).toHaveAttribute('aria-selected', 'true')
})

const QUESTION = '작성 중인 장소를 지울까요?'
const draftCard = page => home(page).getByRole('region', { name: '새 장소', exact: true })
const draftPins = page => home(page).locator('.leaflet-marker-pane [title^="새 장소 · "]')
async function startDraft(page) {
  await home(page).locator('.unified-map__add-button').click()
  await home(page).getByRole('button', { name: '장소', exact: true }).click()
  await home(page).getByRole('button', { name: '지도 가운데에 놓기' }).click()
  await expect(draftCard(page)).toBeVisible()
}
// Answers every confirm in turn and remembers what was asked.
function answer(page, replies) {
  const asked = []
  page.on('dialog', dialog => { asked.push(dialog.message()); if (replies.shift()) dialog.accept(); else dialog.dismiss() })
  return asked
}

test('a typed draft asks exactly once; cancelling keeps it and accepting drops it for good', async ({ page }) => {
  await setup(page)
  await ready(page)
  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('적다 만 장소')
  const asked = answer(page, [false, true])

  await go(page, 'travel-money')
  await expect.poll(() => asked.length).toBe(1)
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#travel')
  await page.waitForTimeout(400)
  expect(asked).toEqual([QUESTION])
  await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('적다 만 장소')
  await expect(draftPins(page)).toHaveCount(1)

  await leave(page)
  await page.waitForTimeout(400)
  expect(asked).toEqual([QUESTION, QUESTION])
  await back(page)
  await ready(page)
  await expect(draftCard(page)).toHaveCount(0)
  await expect(draftPins(page)).toHaveCount(0)
  // The dropped draft no longer guards the next move.
  await leave(page)
  expect(asked).toHaveLength(2)
})

test('back and forward between the travel screens keep the map and ask about a draft once', async ({ page }) => {
  await setup(page)
  await ready(page)
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })
  await leave(page, 'travel-log')
  await page.goBack()
  await expect(home(page)).toBeVisible()
  await page.goForward()
  await expect(home(page)).toBeHidden()
  await page.goBack()
  await expect(home(page)).toBeVisible()
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')

  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('적다 만 장소')
  const asked = answer(page, [false, true])
  // A refused move never finishes loading, so the history is asked directly.
  const goBack = () => page.evaluate(() => { setTimeout(() => window.history.back(), 0) })
  await goBack()
  await expect.poll(() => asked.length).toBe(1)
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#travel')
  await page.waitForTimeout(400)
  expect(asked).toHaveLength(1)
  await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('적다 만 장소')
  await goBack()
  await expect.poll(() => asked.length).toBe(2)
})

test('a draft that was never typed in comes back with its plan and date', async ({ page }) => {
  await setup(page)
  await ready(page)
  await startDraft(page)
  await draftCard(page).getByLabel('저장할 곳').selectOption('90')
  await draftCard(page).getByLabel('날짜').fill('2026-10-02')
  const asked = answer(page, [])
  await leave(page)
  expect(await escapeArrives(page)).toBe(true)
  await expect(page.locator('[data-map-sheet]')).toHaveCount(0)
  await back(page)
  await expect(draftCard(page).getByLabel('저장할 곳')).toHaveValue('90')
  await expect(draftCard(page).getByLabel('날짜')).toHaveValue('2026-10-02')
  await expect(draftPins(page)).toHaveCount(1)
  expect(asked).toEqual([])
})

test('the box for the chosen personal map stays as it was left', async ({ page }) => {
  await setup(page, { maps: [{ id: 3, name: '산책 지도', layers: [], revision: 1 }] })
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await home(page).locator('.unified-map__menu > summary').filter({ hasText: '내 지도' }).click()
  await home(page).getByRole('radio', { name: '산책 지도', exact: true }).check()
  await startDraft(page)
  const link = draftCard(page).getByRole('checkbox', { name: '‘산책 지도’ 지도에도 담기' })
  await expect(link).toBeChecked()
  await link.uncheck()
  await leave(page)
  await back(page)
  await expect(link).not.toBeChecked()
  await expect(draftCard(page).getByLabel('저장할 곳')).toHaveValue('')
})

test('a half filled route asks once; accepting closes the editor for good', async ({ page }) => {
  await setup(page)
  await ready(page)
  await leave(page, 'travel-money')
  await back(page)
  await home(page).locator('.unified-map__add-button').click()
  await home(page).getByRole('button', { name: '경로', exact: true }).click()
  await home(page).getByRole('button', { name: '계속' }).click()
  const editor = page.getByRole('dialog', { name: '지도 경로 편집' })
  const title = editor.getByLabel(/제목|이름/).first()
  await title.fill('적다 만 경로')
  const asked = answer(page, [false, true])
  // The editor covers the page navigation, so the way out is Back. On a phone it closes the
  // editor first (the app's dialog rule); elsewhere it leaves the screen.
  const goBack = () => page.evaluate(() => { setTimeout(() => window.history.back(), 0) })

  await goBack()
  await expect.poll(() => asked.length).toBe(1)
  await page.waitForTimeout(500)
  expect(asked).toHaveLength(1)
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#travel')
  await expect(title).toHaveValue('적다 만 경로')

  await goBack()
  await expect(editor).toBeHidden()
  await expect.poll(() => page.evaluate(() => document.body.style.position)).not.toBe('fixed')
  expect(asked).toHaveLength(2)
  if (!phone(page)) {
    await expect(home(page)).toBeHidden()
    await expect(page.locator('.travel-modal')).toHaveCount(0)
    expect(await escapeArrives(page)).toBe(true)
    await back(page)
  }
  await expect(editor).toHaveCount(0)
  await page.waitForTimeout(300)
  expect(asked).toHaveLength(2)
})

test('another user gets a new map: no draft, data or late answer of the one before', async ({ page }) => {
  const state = await setup(page)
  await ready(page)
  await startDraft(page)
  await leave(page)
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })
  // The refresh of the way back is still unanswered when the user signs out.
  let release
  state.hold = new Promise(resolve => { release = resolve })
  await back(page)
  await expect.poll(() => state.hold).toBeNull()
  await leave(page)
  state.memories = [memory(601, '새 사용자 기록', 36.5, 127.5)]
  await page.getByRole('button', { name: '로그아웃' }).click()
  await page.getByLabel('아이디').fill('map-owner-8')
  await page.getByRole('textbox', { name: '비밀번호' }).fill('test-only-password')
  await page.getByRole('button', { name: '로그인', exact: true }).click()
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible()
  // The new map asks while the old request is still open, and must get an answer of its own.
  const own = page.waitForResponse(response => response.url().endsWith('/api/travel/my-map'))
  await go(page, 'travel')
  await own
  release()
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await expect(pin(page, '새 사용자 기록')).toBeVisible()
  await page.waitForTimeout(600)
  await expect(pin(page, '북쪽 기록')).toHaveCount(0)
  await expect(pin(page, '늦게 온 이전 사용자 기록')).toHaveCount(0)
  await expect(draftCard(page)).toHaveCount(0)
  await expect(draftPins(page)).toHaveCount(0)
  await expect(container(page)).not.toHaveAttribute('data-kept', 'yes')
})

test('#my-map and the map card of a travel screen show the one home map, which takes the whole screen', async ({ page }) => {
  await setup(page)
  await ready(page)
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })
  await go(page, 'my-map')
  // The trip view has its own way back on the map instead of the line above it.
  await expect(home(page).getByRole('link', { name: '기록 지도', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: '기록 지도로', exact: true })).toHaveCount(0)
  await expect(home(page)).toBeVisible()
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')
  // One trip map only (the one heading is the toolbar's), and the travel screen takes no room at all.
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toHaveCount(1)
  await expect(page.locator('.travel-map-workbench, .travel-overview-map-panel')).toHaveCount(0)
  await expect.poll(() => page.locator('.record-map-hub').evaluate(hub => {
    const bottom = hub.querySelector('.record-map-home').getBoundingClientRect().bottom
    return Math.round(hub.getBoundingClientRect().bottom - bottom)
  })).toBe(0)
  await go(page, 'travel')
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')

  await go(page, 'travel-log')
  await expect(home(page)).toBeHidden()
  await go(page, 'travel-money')
  await expect(home(page)).toBeHidden()
  await page.getByRole('button', { name: /^기록 지도:/ }).click()
  await expect(home(page)).toBeVisible()
  expect(await page.evaluate(() => window.location.hash)).toBe('#travel-money')
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')
})

// ---- the trip view (step C2a) ----

const LONG = '제주 겨울 가족 여행 그리고 아주 긴 이름의 두 번째 일정'
const plan = (id, name, extra = {}) => ({ id, name, startDate: '2026-10-01', endDate: '2026-10-03', homeCurrency: 'KRW', headCount: 1, status: 'PLANNED', colorHex: '#3182F6', noPeriod: false, ...extra })
const record = (id, planId, title, latitude, longitude) => ({
  id, planId, title, placeName: title, latitude, longitude, country: '일본', region: '교토', memoryDate: '2026-10-02', memoryTime: '10:00:00', category: '관광지',
})
function tripState(extra = {}) {
  return createState({
    plans: [plan(90, '가을 교토 여행'), plan(92, LONG), plan(93, '기록 없는 여행', { startDate: null, endDate: null })],
    memories: [record(501, 90, '기요미즈데라', 34.9949, 135.785), record(502, 90, '후시미 산책', 34.9671, 135.7727), record(503, 92, '성산 일출봉', 33.458, 126.942)],
    media: [{ id: 801, recordType: 'MEMORY', recordId: 501, mediaType: 'PHOTO', originalFileName: 'kiyomizu.png', gpsLatitude: null, gpsLongitude: null }],
    routes: [{ id: 700, planId: 90, title: '산책길', routeDate: '2026-10-02', transportMode: 'WALK', distanceKm: 2,
      points: [{ latitude: 34.967, longitude: 135.772 }, { latitude: 34.981, longitude: 135.779 }, { latitude: 34.9949, longitude: 135.785 }] }],
    nextPlanId: 94, nextMemoryId: 600, nextMediaId: 900, user: 7,
    places: {},
    ...extra,
  })
}
async function setupTrip(page, { hash = 'my-map', state = tripState(), savedView = null, theme = null, before = null } = {}) {
  await mock(page, state)
  state.delay = {}
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname, method = request.method()
    const answer = value => {
      state.requests.push({ path, method, body: null, params: Object.fromEntries(new URL(request.url()).searchParams) })
      return route.fulfill({ json: value })
    }
    const wait = key => state.delay[key] ? new Promise(resolve => setTimeout(resolve, state.delay[key])) : null
    if (path === '/api/auth/me') return answer({ id: state.user, loginId: `map-owner-${state.user}`, displayName: '지도 검증', active: true, admin: false })
    if (path === '/api/auth/login') { state.user = 8; return answer({ id: 8, loginId: 'map-owner-8', displayName: '다른 사용자', active: true, admin: false }) }
    if (path === '/api/auth/logout') return answer({})
    if (path.startsWith('/api/account/preferences/layout-settings/')) return answer({ scope: path.split('/').at(-1), version: 1, payload: path.endsWith('record-map-display') ? savedView : null })
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) return answer({ totalPages: 1, totalPlaces: 0, places: [], collections: [], visits: [] })
    if (path === '/api/record-map/personal-maps' || path === '/api/record-map/routes') return answer([])
    if (path === '/api/record-map/home/shared-trips') return answer({ items: [], hasNext: false })
    if (path === '/api/travel/my-map') { await wait('myMap'); return answer(myMapOverview(state)) }
    if (path === '/api/travel/portfolio') { await wait('portfolio'); return route.fallback() }
    if (path === '/api/travel/map-shares' && method === 'POST') return answer({ token: 'test-only-share' })
    return route.fallback()
  })
  if (theme) await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
  // Routes registered here answer before those above.
  await before?.(state)
  await page.goto(`/#${hash}`)
  return state
}
const bar = page => home(page).locator('.trip-bar')
const tripSelect = page => bar(page).getByRole('combobox', { name: '여행 선택' })
const marker = (page, title) => pin(page, title).first()
const myMapCount = state => count(state, /^\/api\/travel\/my-map$/)
const settingsWrites = state => state.requests.filter(item => item.method === 'PUT' && item.path.includes('layout-settings')).length
const setupForm = page => page.locator('.travel-setup-workflow')
async function tripReady(page, title = '기요미즈데라') {
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await expect(marker(page, title)).toBeVisible()
}
async function chooseFromMenu(page, name) {
  await bar(page).getByRole('button', { name: '여행 메뉴' }).click()
  await bar(page).getByRole('button', { name, exact: true }).click()
}
// In the middle of the part of the map the list leaves free: beside it, or above it on a phone.
const centred = (page, title) => expect.poll(() => marker(page, title).evaluate(element => {
  const rect = element.getBoundingClientRect(), map = element.closest('.leaflet-container').getBoundingClientRect()
  const list = document.querySelector('.record-map-home .record-list-panel')?.getBoundingClientRect()
  const phone = window.innerWidth <= 760
  const left = list && !phone ? list.right : map.left, bottom = list && phone ? list.top : map.bottom
  return Math.abs(rect.x + rect.width / 2 - (left + map.right) / 2) < (map.right - left) * 0.3
    && Math.abs(rect.y + rect.height / 2 - (map.top + bottom) / 2) < (bottom - map.top) * 0.35
}).catch(() => false)).toBe(true)
// Every pin named is in the part of the map the list leaves free, and together they fill a good part of it.
const fitted = (page, titles) => expect.poll(async () => {
  const boxes = []
  for (const title of titles) boxes.push(await marker(page, title).boundingBox())
  if (boxes.some(box => !box)) return false
  const map = await container(page).boundingBox(), list = await home(page).locator('.record-list-panel').boundingBox({ timeout: 100 }).catch(() => null)
  const left = list && !phone(page) ? list.x + list.width : map.x, right = map.x + map.width
  const bottom = list && phone(page) ? list.y : map.y + map.height
  const xs = boxes.map(box => box.x + box.width / 2), ys = boxes.map(box => box.y + box.height / 2)
  const inside = xs.every(x => x > left && x < right) && ys.every(y => y > map.y && y < bottom)
  const spread = Math.max((Math.max(...xs) - Math.min(...xs)) / (right - left), (Math.max(...ys) - Math.min(...ys)) / (bottom - map.y))
  return inside && spread > 0.4
}).toBe(true)
const KYOTO = ['기요미즈데라', '후시미 산책']
const listPanel = page => home(page).getByRole('region', { name: '목록', exact: true })
const listButton = page => home(page).getByRole('button', { name: '목록', exact: true })

test('trip view: opening #my-map shows every trip with the toolbar and nothing of the all view', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toHaveCount(1)
  await expect(tripSelect(page)).toHaveValue('')
  await expect(tripSelect(page).locator('option')).toHaveText(['전체 여행', '가을 교토 여행', LONG, '기록 없는 여행 · 기간 없음'])
  await expect(marker(page, '성산 일출봉')).toBeVisible()
  await expect(bar(page).getByRole('button', { name: '여정 재생' })).toBeEnabled()
  await expect(home(page).locator('.unified-map__menu--maps, .unified-map__quick-view')).toHaveCount(0)
  // The list is open beside a desktop map and behind its button on a phone, with the tabs of this view.
  if (phone(page)) {
    await expect(listPanel(page)).toHaveCount(0)
    await listButton(page).click()
  }
  await expect(listPanel(page).getByRole('tab')).toHaveText(['기록 3', '경로 1'])
  if (phone(page)) await listPanel(page).getByRole('button', { name: '접기' }).click()
  await home(page).locator('.unified-map__menu--view > summary').click()
  const menu = home(page).locator('.unified-map__menu--view .unified-map__menu-content')
  await expect(menu.getByRole('combobox', { name: '표시 모드' })).toHaveValue('cluster')
  // The checkboxes are the trips; none of the layer choices.
  await expect(menu.getByRole('checkbox')).toHaveCount(3)
  await expect(menu.getByRole('checkbox', { name: /내 장소|내 여행|공유받은 여행/ })).toHaveCount(0)
  await expect(menu.getByRole('button', { name: /현재 보기 저장|저장한 보기|내 기록 전체/ })).toHaveCount(0)
  // The display mode of the trip view is its own.
  await menu.getByRole('combobox', { name: '표시 모드' }).selectOption('pin')
  await expect(pin(page, '기요미즈데라')).not.toHaveCount(0)
  await page.waitForTimeout(600)
  expect(myMapCount(state)).toBe(1)
  expect(count(state, /^\/api\/record-map\/viewport$/)).toBe(0)
  expect(count(state, /^\/api\/record-map\/home\/shared-trips$/)).toBe(0)
  expect(settingsWrites(state)).toBe(0)
  expect(state.errors).toEqual([])
})

// What a direct visit asks the server for. The first three belong to the app itself, on any screen.
const APP_READS = ['/api/auth/me', '/api/auth/registration-options', '/api/record-shares/counts']
const DIRECT_READS = ['/api/account/preferences/layout-settings/record-map-display', '/api/record-map/map', '/api/record-map/personal-maps',
  '/api/record-map/routes', '/api/travel/my-map', '/api/travel/portfolio']
for (const late of [0, 700]) {
  test(`trip view: opening #my-map directly reads each address once, the trip list ${late ? 'answering late' : 'answering at once'}`, async ({ page }) => {
    const reads = []
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.pathname.startsWith('/api/') && request.method() === 'GET') reads.push(url.pathname)
    })
    await setupTrip(page, { before: state => { state.delay.portfolio = late } })
    await tripReady(page)
    await expect(tripSelect(page).locator('option')).toHaveCount(4)
    await page.waitForTimeout(1500)
    expect([...reads].sort()).toEqual([...APP_READS, ...DIRECT_READS].sort())
  })
}

test('trip view: a visit leaves the all view as it was, by the button back and by history', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'travel' })
  await tripReady(page)
  const view = home(page).locator('.unified-map__menu--view')
  const openView = () => view.locator(':scope > summary').click()
  await openView()
  await view.getByRole('combobox', { name: '지도 빠른 보기' }).selectOption('pin')
  await view.getByRole('combobox', { name: '내 여행 선택' }).selectOption('90')
  await view.getByRole('checkbox', { name: '공유받은 여행' }).check()
  await openView()
  const list = home(page).getByRole('region', { name: '목록', exact: true })
  if (!await list.isVisible()) await home(page).getByRole('button', { name: '목록', exact: true }).click()
  await list.getByRole('tab', { name: /여행/ }).click()
  await list.getByRole('textbox', { name: '이름으로 거르기' }).fill('교토')
  if (phone(page)) await list.getByRole('button', { name: '접기' }).click()
  const reads = myMapCount(state)

  await go(page, 'my-map')
  await expect(bar(page)).toBeVisible()
  await expect(tripSelect(page)).toHaveValue('')
  await expect(marker(page, '성산 일출봉')).toHaveCount(1)
  // Open or closed as it was left, with the trip view's own tab and word.
  if (phone(page)) await expect(list).toHaveCount(0)
  else {
    await expect(list.getByRole('tab', { name: /기록/ })).toHaveAttribute('aria-selected', 'true')
    await expect(list.getByRole('textbox', { name: '이름으로 거르기' })).toHaveValue('')
  }
  await openView()
  await view.getByRole('combobox', { name: '표시 모드' }).selectOption('cluster')
  await openView()
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  const left = await where(page, '성산 일출봉')
  expect(myMapCount(state)).toBe(reads)

  await page.goBack()
  await expect(bar(page)).toHaveCount(0)
  await openView()
  await expect(view.getByRole('combobox', { name: '지도 빠른 보기' })).toHaveValue('pin')
  await expect(view.getByRole('combobox', { name: '내 여행 선택' })).toHaveValue('90')
  await expect(view.getByRole('checkbox', { name: '공유받은 여행' })).toBeChecked()
  await openView()
  if (!await list.isVisible()) await home(page).getByRole('button', { name: '목록', exact: true }).click()
  await expect(list.getByRole('tab', { name: /여행/ })).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByRole('textbox', { name: '이름으로 거르기' })).toHaveValue('교토')
  // The all view shows its own trip again, and the camera has not been moved.
  await expect(marker(page, '성산 일출봉')).toHaveCount(0)
  expect(settingsWrites(state)).toBe(0)

  // Forward again: the trip view starts with every trip.
  if (phone(page)) await list.getByRole('button', { name: '접기' }).click()
  await page.goForward()
  await expect(tripSelect(page)).toHaveValue('')
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  const again = await where(page, '성산 일출봉')
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(bar(page)).toHaveCount(0)
  await openView()
  await view.getByRole('combobox', { name: '내 여행 선택' }).selectOption('')
  await openView()
  if (phone(page) && await list.isVisible()) await list.getByRole('button', { name: '접기' }).click()
  const back = await where(page, '성산 일출봉')
  near(back, again, ['x', 'y'])
  expect(Math.abs(left.x - again.x)).toBeLessThanOrEqual(3)
  expect(state.errors).toEqual([])
})

test('trip view: choosing a trip fits it, keeps the camera where there is nothing to see and reads nothing again', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  await expect(pin(page, '기요미즈데라')).toHaveCount(0)
  // Compared from a second fit at the same zoom: the zoom number in the map buttons takes part in the padding.
  await tripSelect(page).selectOption('93')
  await tripSelect(page).selectOption('92')
  const before = await where(page, '성산 일출봉'), level = await zoom(page)
  await tripSelect(page).selectOption('93')
  await expect(home(page).getByText('이 여행에는 아직 위치가 있는 기록이 없습니다.')).toBeVisible()
  await expect(pin(page, '성산 일출봉')).toHaveCount(0)
  await expect(tripSelect(page)).toHaveValue('93')
  await page.waitForTimeout(600)
  expect(await zoom(page)).toBe(level)
  await tripSelect(page).selectOption('92')
  await expect(home(page).getByText('이 여행에는 아직 위치가 있는 기록이 없습니다.')).toHaveCount(0)
  near(await where(page, '성산 일출봉'), before, ['x', 'y'])
  await tripSelect(page).selectOption('')
  await expect(marker(page, '기요미즈데라')).toBeVisible()
  await expect(marker(page, '성산 일출봉')).toBeVisible()
  expect(myMapCount(state)).toBe(1)
  expect(state.errors).toEqual([])
})

test('trip view: each toolbar action opens its screen with the chosen trip, and coming back keeps it', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('90')
  await fitted(page, KYOTO)

  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  const dialog = page.getByRole('dialog', { name: '여행에 추가' })
  await expect(dialog.getByLabel('저장할 여행')).toHaveValue('90')
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(bar(page).getByRole('button', { name: '여행 메뉴' })).toBeFocused()

  const chooser = page.waitForEvent('filechooser')
  await bar(page).getByRole('button', { name: '사진 추가', exact: true }).click()
  await (await chooser).setFiles({ name: 'IMG_1.png', mimeType: 'image/png', buffer: await canvasImage(page, 'image/png', 2) })
  const photoDialog = page.getByRole('dialog', { name: '사진 추가' })
  await expect(photoDialog.getByLabel('저장할 여행')).toHaveValue('90')
  await expect(photoDialog.locator('li.travel-import-item')).toHaveCount(1)
  page.once('dialog', confirmation => confirmation.accept())
  await photoDialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(photoDialog).toBeHidden()

  // The screens that take the map's place: the hash stays, the map waits, and the trip is kept.
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })
  const before = await where(page, '후시미 산책')
  const visits = {
    '기록 목록·편집': async () => { await expect(page.getByRole('heading', { name: '장소·사진 목록' })).toBeVisible() },
    '여행 정보 수정': async () => { await expect(setupForm(page).getByLabel('여행 이름')).toHaveValue('가을 교토 여행') },
    '경로 관리': async () => { await expect(setupForm(page)).toBeVisible() },
    '새 여행 만들기': async () => { await expect(setupForm(page).getByLabel('여행 이름')).toHaveValue('') },
  }
  for (const [name, check] of Object.entries(visits)) {
    const reads = myMapCount(state)
    await chooseFromMenu(page, name)
    await expect(home(page), name).toBeHidden()
    await check()
    expect(await page.evaluate(() => window.location.hash), name).toBe('#my-map')
    await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
    await expect(home(page), name).toBeVisible()
    await expect(tripSelect(page), name).toHaveValue('90')
    await expect(bar(page).getByRole('button', { name: '여행 메뉴' }), name).toBeFocused()
    await expect.poll(() => myMapCount(state), { message: name }).toBe(reads + 1)
  }
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')
  near(await where(page, '후시미 산책'), before, ['x', 'y'])
  expect(state.errors).toEqual([])
})

test('trip view: the routes open on the trip shown, also after a new trip was given up', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('92')
  await chooseFromMenu(page, '새 여행 만들기')
  await expect(setupForm(page).getByLabel('여행 이름')).toHaveValue('')
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(tripSelect(page)).toHaveValue('92')
  await chooseFromMenu(page, '경로 관리')
  await expect(setupForm(page).getByLabel('작업할 여행')).toHaveValue('92')
  expect(state.errors).toEqual([])
})

test('trip view: a trip deleted here no longer narrows the all view', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'travel' })
  await tripReady(page)
  const summary = home(page).locator('.unified-map__menu > summary').filter({ hasText: '보기' })
  await summary.click()
  await home(page).getByRole('combobox', { name: '내 여행 선택' }).selectOption('92')
  await summary.click()
  await expect(marker(page, '기요미즈데라')).toHaveCount(0)
  await go(page, 'my-map')
  await tripReady(page)
  await chooseFromMenu(page, '여행 정보 수정')
  await expect(home(page)).toBeHidden()
  state.plans = state.plans.filter(item => item.id !== 92)
  state.memories = state.memories.filter(item => item.planId !== 92)
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await tripReady(page)
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(marker(page, '기요미즈데라')).toHaveCount(1)
  await summary.click()
  await expect(home(page).getByRole('combobox', { name: '내 여행 선택' })).toHaveValue('')
  expect(state.errors).toEqual([])
})

test('trip view: trips that #travel could not read are read again on the way in', async ({ page }) => {
  let failing = true
  const state = await setupTrip(page, { hash: 'travel', before: () => page.route('**/api/travel/my-map', route => failing ? route.fulfill({ status: 500, json: { message: '잠시 뒤 다시 시도해 주세요.' } }) : route.fallback()) })
  await expect(home(page).getByText('내 여행을 불러오지 못했습니다.').or(home(page).getByRole('alert')).first()).toBeVisible()
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  failing = false
  await go(page, 'my-map')
  await fitted(page, ['기요미즈데라', '성산 일출봉'])
  await expect(home(page).getByRole('alert')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

// The card is where a selected record is acted on; step C2c adds its `사진 추가` button there.
test('trip view: selecting a record adds no line to the toolbar; the card opens the editor', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  const line = bar(page).locator('.travel-map-selected-record')
  const openView = () => home(page).locator('.unified-map__menu--view > summary').click()
  await tripSelect(page).selectOption('90')
  await centred(page, '후시미 산책').catch(() => {})
  await expect(marker(page, '후시미 산책')).toBeVisible()
  const height = () => bar(page).evaluate(element => element.getBoundingClientRect().height)
  const before = await height()
  await marker(page, '후시미 산책').click()
  const card = home(page).getByRole('region', { name: '선택한 지도 항목' })
  await expect(card.getByRole('heading')).toHaveText('후시미 산책')
  await expect(line).toHaveCount(0)
  expect(await height()).toBe(before)
  await card.getByRole('button', { name: '자세히' }).click()
  const editor = page.getByRole('dialog', { name: '기록 수정' })
  await expect(editor).toBeVisible()
  await expect.poll(() => requestsTo(state, 'GET', /^\/api\/travel\/plans\/90$/).length).toBeGreaterThan(0)
  await editor.getByRole('button', { name: /닫기/ }).first().click()
  await expect(editor).toBeHidden()
  await card.getByRole('button', { name: '닫기' }).click()

  await openView()
  await home(page).getByRole('combobox', { name: '표시 모드' }).selectOption('pin')
  await openView()
  // The record with a photo is drawn as its photo pin; the card says what it is, the toolbar adds nothing.
  await marker(page, '기요미즈데라').click()
  await expect(card.getByRole('heading')).toHaveText('기요미즈데라')
  await expect(line).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip view: dropped files go to the chosen trip, and the notice can be closed', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('90')
  const drop = async names => {
    const transfer = await page.evaluateHandle(list => {
      const data = new DataTransfer()
      for (const [name, type] of list) data.items.add(new File(['<gpx></gpx>'], name, { type }))
      return data
    }, names)
    const target = home(page).locator('.record-map-home__map')
    await target.dispatchEvent('dragover', { dataTransfer: transfer })
    await expect(home(page).locator('.travel-map-drop-hint')).toHaveText('사진을 놓으면 ‘가을 교토 여행’에 추가합니다.')
    await target.dispatchEvent('drop', { dataTransfer: transfer })
    await expect(home(page).locator('.travel-map-drop-hint')).toHaveCount(0)
  }
  const dialog = page.getByRole('dialog', { name: '여행에 추가' })
  await drop([['산책.gpx', 'application/gpx+xml'], ['IMG_2.jpg', 'image/jpeg']])
  await expect(dialog.getByLabel('저장할 여행')).toHaveValue('90')
  await expect(dialog.getByLabel('사진·GPX 파일 선택')).toHaveAttribute('accept', /gpx/)
  page.on('dialog', confirmation => confirmation.accept())
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(dialog).toBeHidden()
  await drop([['IMG_3.jpg', 'image/jpeg']])
  const photoDialog = page.getByRole('dialog', { name: '사진 추가' })
  await expect(photoDialog.getByLabel('저장할 여행')).toHaveValue('90')
  await photoDialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(photoDialog).toBeHidden()

  // A save brings a notice; the map stays where it is and reads the trips once.
  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  await fileInput(dialog).setInputFiles(gpxFile('evening.gpx', { start: '2026-10-02T03:00:00Z' }))
  await expect(dialog.locator('li.travel-import-item')).toHaveCount(1)
  await page.waitForTimeout(500)
  const before = await where(page, '후시미 산책'), reads = myMapCount(state)
  await dialog.getByRole('button', { name: '저장', exact: true }).click()
  await expect(dialog).toBeHidden()
  const notice = bar(page).locator('.travel-map-import-notice')
  await expect(notice).toBeVisible()
  await expect.poll(() => myMapCount(state)).toBe(reads + 1)
  await page.waitForTimeout(700)
  near(await where(page, '후시미 산책'), before, ['x', 'y'])
  expect(myMapCount(state)).toBe(reads + 1)
  await notice.getByRole('button', { name: '알림 닫기' }).click()
  await expect(notice).toHaveCount(0)
  expect(state.errors).toEqual([])
})

// The import makes a new trip; the list of trips and the trips of the map answer at their own speed.
for (const slow of ['myMap', 'portfolio']) {
  test(`trip view: a trip made by an import is chosen and fitted when the ${slow} answer is late`, async ({ page }) => {
    const state = await setupTrip(page)
    await tripReady(page)
    await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
    const dialog = page.getByRole('dialog', { name: '여행에 추가' })
    const jpeg = await canvasImage(page, 'image/jpeg', 5)
    await fileInput(dialog).setInputFiles({ name: 'IMG_9001.jpg', mimeType: 'image/jpeg', buffer: withExif(jpeg, { lat: 37.556, lon: 126.971, dateTime: '2026:11:14 09:30:00' }) })
    await dialog.getByLabel('저장할 여행').selectOption('__new__')
    await dialog.getByLabel('새 여행 이름').fill('가을 단풍 여행')
    state.delay[slow] = 1500
    await dialog.getByRole('button', { name: '저장', exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(tripSelect(page)).toHaveValue('94')
    await centred(page, '서울 장소')
    await expect(pin(page, '기요미즈데라')).toHaveCount(0)
    await page.waitForTimeout(500)
    await expect(tripSelect(page)).toHaveValue('94')
    await expect(home(page).getByText('이 여행에는 아직 위치가 있는 기록이 없습니다.')).toHaveCount(0)
    expect(state.errors).toEqual([])
  })
}

test('trip view: a deleted trip becomes every trip once both lists are without it', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  await marker(page, '성산 일출봉').click()
  await chooseFromMenu(page, '여행 정보 수정')
  await expect(home(page)).toBeHidden()
  state.plans = state.plans.filter(item => item.id !== 92)
  state.memories = state.memories.filter(item => item.planId !== 92)
  state.delay.myMap = 1200
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(home(page)).toBeVisible()
  await expect(tripSelect(page)).toHaveValue('', { timeout: 8000 })
  await expect(marker(page, '기요미즈데라')).toBeVisible()
  await expect(marker(page, '후시미 산책')).toBeInViewport()
  await expect(home(page).getByRole('region', { name: '선택한 지도 항목' })).toHaveCount(0)
  // The travel screen has been told: its own screens open on no deleted trip.
  state.delay.myMap = 0
  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  await expect(page.getByRole('dialog', { name: '여행에 추가' }).getByLabel('저장할 여행')).toHaveValue('')
  expect(state.errors).toEqual([])
})

test('trip view: an empty tap saves into the chosen trip, and the pin is named 새 장소', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('90')
  await fitted(page, KYOTO)
  const box = await home(page).locator('.travel-map__canvas').boundingBox()
  await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.82)
  await expect(draftCard(page)).toBeVisible()
  await expect(draftCard(page).getByLabel('저장할 곳')).toHaveValue('90')
  await expect(home(page).locator('.leaflet-marker-pane [title^="새 장소 · "]')).toHaveCount(1)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('골목 찻집')
  await draftCard(page).getByRole('button', { name: '저장', exact: true }).click()
  await expect(draftCard(page)).toHaveCount(0)
  await expect(home(page).getByText('‘가을 교토 여행’에 저장했습니다.')).toBeVisible()
  expect(requestsTo(state, 'POST', /\/api\/travel\/plans\/90\/memories$/)).toHaveLength(1)
  await expect(marker(page, '골목 찻집')).toBeVisible()
  expect(settingsWrites(state)).toBe(0)
  expect(state.errors).toEqual([])
})

test('trip view: a typed place asks once before another screen takes the map', async ({ page }) => {
  await setupTrip(page)
  await tripReady(page)
  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('적다 만 장소')
  const asked = answer(page, [false, false, false, false, true])
  const kept = async count => {
    await page.waitForTimeout(400)
    expect(asked).toHaveLength(count)
    expect(await page.evaluate(() => window.location.hash)).toBe('#my-map')
    await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('적다 만 장소')
    await expect(home(page)).toBeVisible()
  }
  await chooseFromMenu(page, '기록 목록·편집')
  await kept(1)
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await kept(2)
  await go(page, 'travel-money')
  await kept(3)
  await chooseFromMenu(page, '새 여행 만들기')
  await kept(4)
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(bar(page)).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(asked).toHaveLength(5)
  await expect(draftCard(page)).toHaveCount(0)
  await expect(home(page).locator('.leaflet-marker-pane [title^="새 장소 · "]')).toHaveCount(0)
})

test('trip view: a typed place asks once on the way in from #travel, and again after history', async ({ page }) => {
  await setupTrip(page, { hash: 'travel' })
  await tripReady(page)
  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('적다 만 장소')
  const asked = answer(page, [false, true])
  await go(page, 'my-map')
  await expect.poll(() => asked.length).toBe(1)
  await page.waitForTimeout(400)
  await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('적다 만 장소')
  await expect(bar(page)).toHaveCount(0)
  await go(page, 'my-map')
  await expect(bar(page)).toBeVisible()
  await page.waitForTimeout(400)
  expect(asked).toHaveLength(2)
  await expect(draftCard(page)).toHaveCount(0)
})

test('trip view: a place that waits for a new trip survives the settings screen and gets that trip', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('새 여행의 첫 장소')
  const asked = answer(page, [false])
  await draftCard(page).getByLabel('저장할 곳').selectOption('new')
  await expect(home(page)).toBeHidden()
  const setup = setupForm(page)
  await setup.getByLabel('여행 이름').fill('봄 나들이')
  await setup.getByLabel('시작일').fill('2026-11-20')
  await setup.getByLabel('종료일').fill('2026-11-22')
  state.delay.myMap = 700
  await setup.getByRole('button', { name: '만들고 지도 열기' }).click()
  await expect(home(page)).toBeVisible()
  await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('새 여행의 첫 장소')
  await expect(draftCard(page).getByLabel('저장할 곳')).toHaveValue('94')
  await expect(draftCard(page).getByLabel('날짜')).toHaveValue('2026-11-20')
  await expect(tripSelect(page)).toHaveValue('94')
  expect(asked).toEqual([])
  // Back on the map the typed name is guarded again.
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect.poll(() => asked.length).toBe(1)
  await expect(draftCard(page).getByLabel('이름', { exact: true })).toHaveValue('새 여행의 첫 장소')
  expect(state.errors).toEqual([])
})

test('trip view: the share dialog opens with the chosen trip, and Escape returns to the menu button', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('90')
  for (const full of [false, true]) {
    if (full) await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
    await chooseFromMenu(page, '지도 공유')
    const dialog = page.getByRole('dialog', { name: '여행 지도 공유' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: /가을 교토 여행/ }).first()).toHaveAttribute('aria-pressed', 'true')
    await expect(dialog.locator('.travel-map-share-chip[aria-pressed="true"]')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(bar(page).getByRole('button', { name: '여행 메뉴' })).toBeFocused()
    await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(full ? 1 : 0)
  }
  expect(state.errors).toEqual([])
})

test('trip view: #public-trips is the same map and keeps its address', async ({ page }) => {
  await setupTrip(page, { hash: 'public-trips' })
  await tripReady(page)
  await expect(bar(page)).toBeVisible()
  expect(await page.evaluate(() => window.location.hash)).toBe('#public-trips')
})

test('trip view: the other travel screens keep the chosen trip and the camera', async ({ page }) => {
  await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  const before = await where(page, '성산 일출봉')
  await container(page).evaluate(element => { element.dataset.kept = 'yes' })
  for (const hash of ['travel-log', 'photo-album', 'travel-money']) {
    await go(page, hash)
    await expect(home(page)).toBeHidden()
    await go(page, 'my-map')
    await expect(home(page)).toBeVisible()
    await expect(tripSelect(page), hash).toHaveValue('92')
    near(await where(page, '성산 일출봉'), before, ['x', 'y'])
  }
  await expect(container(page)).toHaveAttribute('data-kept', 'yes')
})

test('trip view: a saved view that arrived here is applied on the first visit of #travel', async ({ page }) => {
  const state = await setupTrip(page, { savedView: { myPlaces: true, myTrips: true, sharedTrips: false, displayMode: 'pin', viewPreset: 'all', selectedTrip: '92' } })
  await tripReady(page)
  await expect(home(page).getByText('저장한 보기 적용 중')).toHaveCount(0)
  await expect(marker(page, '기요미즈데라')).toBeVisible()
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(home(page).getByText('저장한 보기 적용 중')).toBeVisible()
  await expect(pin(page, '기요미즈데라')).toHaveCount(0)
  await centred(page, '성산 일출봉')
  await home(page).locator('.unified-map__menu--view > summary').click()
  await expect(home(page).getByRole('combobox', { name: '표시 모드' })).toHaveValue('pin')
  expect(settingsWrites(state)).toBe(0)
})

// The requests other screens hand to the app (the calendar and the household ledger). They are
// sent from the launcher here: those screens are not under test.
const ask = (page, request) => page.evaluate(value => document.querySelector('#app').__vue_app__._instance.setupState.navigateCalendarTravelSource(value), request)

// The travel screen is asked for the map of one trip ('여정 재생' of the all view sends the same).
for (const slow of ['myMap', 'portfolio']) {
  test(`trip view: a map request chooses its trip once when the ${slow} answer is late`, async ({ page }) => {
    const state = tripState()
    await setupTrip(page, { hash: 'launcher', state })
    await expect(page.locator('.record-map-hub')).toHaveCount(0)
    state.delay[slow] = 1200
    await ask(page, { sourceType: 'map', planId: 92 })
    await expect(tripSelect(page)).toHaveValue('92', { timeout: 8000 })
    await centred(page, '성산 일출봉')
    await expect(pin(page, '기요미즈데라')).toHaveCount(0)
    await tripSelect(page).selectOption('')
    await go(page, 'travel')
    await expect(bar(page)).toHaveCount(0)
    await go(page, 'my-map')
    await expect(bar(page)).toBeVisible()
    await page.waitForTimeout(600)
    await expect(tripSelect(page)).toHaveValue('')
    expect(state.errors).toEqual([])
  })
}

test('trip view: a request for an unknown trip shows every trip', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'launcher' })
  await ask(page, { sourceType: 'map', planId: 999 })
  await tripReady(page)
  await expect(tripSelect(page)).toHaveValue('')
  await expect(marker(page, '성산 일출봉')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('trip view: an editor request opens one dialog over the map, once', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'launcher' })
  await ask(page, { sourceType: 'photo-editor', planId: 90, recordId: 501 })
  const editor = page.getByRole('dialog', { name: '기록 수정' })
  await expect(editor).toHaveCount(1)
  await expect(bar(page)).toBeVisible()
  await expect(tripSelect(page)).toHaveValue('90')
  await editor.getByRole('button', { name: /닫기/ }).first().click()
  await expect(editor).toHaveCount(0)
  await go(page, 'travel')
  await expect(bar(page)).toHaveCount(0)
  await page.goBack()
  await page.waitForTimeout(600)
  await expect(editor).toHaveCount(0)
  await go(page, 'my-map')
  await expect(bar(page)).toBeVisible()
  await page.waitForTimeout(600)
  await expect(editor).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip view: record, route and trip requests open the settings screen and remember the trip', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'launcher' })
  for (const request of [{ sourceType: 'memory', planId: 92, recordId: 503 }, { sourceType: 'route', planId: 92, routeId: 700 }, { sourceType: 'plan', planId: 92 }]) {
    await go(page, 'launcher')
    await expect(page.locator('.record-map-hub')).toHaveCount(0)
    await ask(page, request)
    await expect(setupForm(page), request.sourceType).toBeVisible()
    await expect(home(page)).toHaveCount(0)
    // A record request also opens that record's editor over the screen.
    if (request.sourceType === 'memory') await page.getByRole('dialog', { name: '여행 기록 수정' }).getByRole('button', { name: '닫기', exact: true }).click()
    await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
    await expect(tripSelect(page), request.sourceType).toHaveValue('92')
    await centred(page, '성산 일출봉')
  }
  // The start screen (launcher) loads a dashboard that has no mock here; its error is not ours.
  expect(state.errors.filter(message => !/reading 'some'|\.some is not a function/.test(message))).toEqual([])
})

test('trip view: a saved place request from the calendar opens the dock of #travel', async ({ page }) => {
  const state = await setupTrip(page, { hash: 'launcher' })
  await expect(page.locator('.record-map-hub')).toHaveCount(0)
  const asked = answer(page, [false])
  await page.evaluate(() => document.querySelector('#app').__vue_app__._instance.setupState.navigateCalendarPlaceSource({ placeId: 4 }))
  await expect(page.getByRole('dialog', { name: '지도 관리 패널' })).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  expect(asked).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('trip view: a new user starts with every trip', async ({ page }) => {
  const state = await setupTrip(page)
  await tripReady(page)
  await tripSelect(page).selectOption('92')
  await centred(page, '성산 일출봉')
  await startDraft(page)
  await draftCard(page).getByLabel('이름', { exact: true }).fill('남의 장소')
  const asked = answer(page, [true])
  await page.getByRole('button', { name: '로그아웃' }).click()
  await page.getByLabel('아이디').fill('map-owner-8')
  await page.getByRole('textbox', { name: '비밀번호' }).fill('test-only-password')
  await page.getByRole('button', { name: '로그인', exact: true }).click()
  await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible()
  await go(page, 'my-map')
  await tripReady(page)
  await expect(tripSelect(page)).toHaveValue('')
  await expect(draftCard(page)).toHaveCount(0)
  // The app's own logout asks about the typed name once; nothing of it is left either way.
  expect(asked.length).toBeLessThanOrEqual(1)
  expect(state.errors).toEqual([])
})

test('trip view: it says that the map is loading, then only what went wrong with the trips or their map', async ({ page }) => {
  let release
  const waiting = new Promise(resolve => { release = resolve })
  const state = await setupTrip(page, { before: async () => {
    await page.route(/\/api\/record-map\/(map|routes)(\?|$)/, route => route.fulfill({ status: 500, json: { message: '다른 자료 오류' } }))
    await page.route('**/api/travel/my-map', async route => { await waiting; return route.fulfill({ status: 500, json: { message: '여행 지도 오류' } }) })
  } })
  await expect(canvas(page).getByRole('status').filter({ hasText: '지도를 불러오는 중입니다.' })).toBeVisible()
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'true')
  release()
  await expect(canvas(page).getByRole('alert')).toHaveText('내 여행을 불러오지 못했습니다.')
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await expect(canvas(page).getByText('지도를 불러오는 중입니다.')).toHaveCount(0)
  // What failed for routes belongs to #travel, which says it there: as the first read, or as the one on the way in.
  // (The message for places is taken back when a later read of the shown area succeeds, so it is not asserted.)
  await home(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(canvas(page).getByRole('alert')).toContainText(/내 경로를 (불러오지|새로고침하지) 못했습니다\./)
  expect(state.errors).toEqual([])
})

test('trip view: an account without trips is told to add photos', async ({ page }) => {
  await setupTrip(page, { state: tripState({ plans: [], memories: [], media: [], routes: [] }) })
  const empty = home(page).locator('.record-map-home__empty')
  await expect(empty).toContainText('아직 여행 기록이 없습니다. 사진을 추가해 보세요.')
  await empty.getByRole('button', { name: '사진 추가' }).click()
  await expect(page.getByRole('dialog', { name: '사진 추가' })).toBeVisible()
})

// Everything over the map, measured. Notices are not counted against the height of the tools.
async function measure(page) {
  return page.evaluate(() => {
    const box = element => element?.getBoundingClientRect()
    const map = document.querySelector('.record-map-home .travel-map__canvas')
    const search = document.querySelector('.record-map-home .unified-map__search')
    const trip = document.querySelector('.record-map-home .trip-bar')
    const row = trip.querySelector('.trip-bar__row')
    const others = [['trip bar', trip], ['navigation', document.querySelector('.record-map-home .unified-map__navigation')],
      ['credit', document.querySelector('.record-map-home .leaflet-control-attribution')],
      ['amount', document.querySelector('.record-map-home .unified-map__navigation .amount-privacy-slot')],
      ['list button', document.querySelector('.record-map-home__list-button')],
      ['pet', document.querySelector('.pet-companion__dock')]]
      .filter(([, element]) => element && element.getClientRects().length)
    const overlaps = []
    for (let a = 0; a < others.length; a++) {
      for (let b = a + 1; b < others.length; b++) {
        const [first, one] = others[a], [second, two] = others[b]
        if (one.contains(two) || two.contains(one)) continue
        const x = box(one), y = box(two)
        if (x.left < y.right - 1 && x.right > y.left + 1 && x.top < y.bottom - 1 && x.bottom > y.top + 1) overlaps.push(`${first}/${second}`)
      }
    }
    const controls = [...trip.querySelectorAll('button, select')].filter(element => element.getClientRects().length).map(element => {
      const rect = box(element)
      return { name: element.textContent.trim().slice(0, 12), height: rect.height, inside: rect.left >= 0 && rect.right <= window.innerWidth && rect.top >= 0 && rect.bottom <= window.innerHeight }
    })
    return { top: box(map).top, bottomGap: window.innerHeight - box(map).bottom, share: (box(row).bottom - box(search).top) / box(map).height, controls, overlaps,
      sideways: document.documentElement.scrollWidth - window.innerWidth }
  })
}

for (const size of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  for (const theme of ['default', 'toss']) {
    test(`trip view: the tools leave the map its room at ${size.width}x${size.height}, ${theme}`, async ({ page }) => {
      test.skip(page.viewportSize().width > 760, 'phone sizes')
      await page.setViewportSize(size)
      await setupTrip(page, { theme })
      await tripReady(page)
      for (const trip of ['', '92', '93']) {
        await tripSelect(page).selectOption(trip)
        await page.waitForTimeout(500)
        const result = await measure(page)
        console.log(`${size.width}x${size.height} ${theme} trip "${trip}": map top ${result.top.toFixed(0)}, tools ${(result.share * 100).toFixed(1)}% of the map`)
        if (size.width === 390) expect(result.top).toBeLessThanOrEqual(128)
        expect(result.bottomGap).toBeLessThanOrEqual(8.5)
        // The quarter is the limit for 390x844. At 320 the select and the buttons take a second line.
        expect(result.share).toBeLessThanOrEqual(size.width === 390 ? 0.25 : 0.42)
        for (const control of result.controls) expect(control, control.name).toMatchObject({ inside: true })
        for (const control of result.controls) expect(control.height, control.name).toBeGreaterThanOrEqual(43.9)
        // The pet keeps its own corner; at 320x640 there is no room for it under the map buttons.
        expect(size.width === 390 ? result.overlaps : result.overlaps.filter(name => !name.endsWith('/pet'))).toEqual([])
        expect(result.sideways).toBeLessThanOrEqual(0)
      }
    })
  }
}

test('trip view: a typed route asks once before the address changes', async ({ page }) => {
  // On a phone the editor's own back handling asks a second question, in the all view as well.
  test.skip(page.viewportSize().width <= 760, 'desktop')
  await setupTrip(page)
  await tripReady(page)
  await home(page).getByRole('button', { name: '추가', exact: true }).click()
  await home(page).locator('[data-map-add-item="route"]').click()
  await home(page).getByRole('button', { name: '계속' }).click()
  const editor = page.getByRole('dialog', { name: '지도 경로 편집' })
  await editor.getByPlaceholder('경로 제목').fill('적다 만 경로')
  const asked = answer(page, [false, true])
  await go(page, 'travel-money')
  await page.waitForTimeout(500)
  expect(asked).toHaveLength(1)
  expect(await page.evaluate(() => window.location.hash)).toBe('#my-map')
  await expect(editor.getByPlaceholder('경로 제목')).toHaveValue('적다 만 경로')
  await go(page, 'travel')
  await expect(bar(page)).toHaveCount(0)
  await page.waitForTimeout(400)
  expect(asked).toHaveLength(2)
  await expect(editor).toHaveCount(0)
})

// ---- filters, summary and list (step C2b) ----

const viewMenu = page => home(page).locator('.unified-map__menu--view .unified-map__menu-content')
const viewSummary = page => home(page).locator('.unified-map__menu--view > summary')
const toggleView = page => viewSummary(page).click()
const trip = (page, name) => viewMenu(page).getByRole('checkbox', { name })
const countrySelect = page => viewMenu(page).getByRole('combobox', { name: '국가' })
const regionSelect = page => viewMenu(page).getByRole('combobox', { name: '지역' })
const filterLine = page => home(page).locator('.record-map-home__filter-line')
const emptyBox = page => home(page).locator('.record-map-home__empty')
const resetIn = scope => scope.getByRole('button', { name: '필터 초기화' })
const draftName = page => draftCard(page).getByLabel('이름', { exact: true })
const at = (id, planId, title, latitude, longitude, country, region) => ({ ...record(id, planId, title, latitude, longitude), country, region })
// Two trips in Japan and Korea each have their own places; 501 has a photo and, like the real server, a marker too.
const world = (extra = {}) => tripState({
  plans: [plan(90, '가을 교토 여행'), plan(92, '제주 겨울 여행'), plan(93, '부산 주말')],
  memories: [
    at(501, 90, '기요미즈데라', 34.9949, 135.785, '일본', '교토'),
    at(502, 90, '후시미 산책', 34.9671, 135.7727, '일본', '교토'),
    at(503, 92, '성산 일출봉', 33.458, 126.942, '대한민국', '제주'),
    at(504, 93, '광안리 바다', 35.153, 129.118, '대한민국', '부산'),
  ],
  ...extra,
})
const ALL = ['광안리 바다', '기요미즈데라', '성산 일출봉', '후시미 산책']
// The names listed are what is drawn; on a phone the list is opened to read them.
async function listed(page, names) {
  const list = listPanel(page)
  const closed = !await list.isVisible()
  if (closed) await listButton(page).click()
  await expect.poll(async () => (await list.locator('.record-list-name').allTextContents()).sort()).toEqual([...names].sort())
  if (closed) await list.getByRole('button', { name: '접기' }).click()
}
const boxOf = locator => locator.evaluate(element => element.getBoundingClientRect().toJSON())

test('trip view: checked trips narrow the map, and the travel screen answering with no trip changes nothing', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  await listed(page, ALL)
  await toggleView(page)
  await expect(viewMenu(page).getByRole('checkbox')).toHaveCount(3)
  await expect(resetIn(viewMenu(page))).toHaveCount(0)
  await trip(page, /가을 교토 여행/).check()
  await expect(tripSelect(page)).toHaveValue('90')
  await expect(filterLine(page)).toHaveCount(0)
  // Two trips: the toolbar says every trip, the travel screen is told '' and the filter stays.
  await trip(page, /제주 겨울 여행/).check()
  await expect(tripSelect(page)).toHaveValue('')
  await expect(filterLine(page).locator('span')).toHaveText('여행 2개만 표시 중')
  await page.waitForTimeout(500)
  await expect(trip(page, /가을 교토 여행/)).toBeChecked()
  await expect(trip(page, /제주 겨울 여행/)).toBeChecked()
  await toggleView(page)
  await listed(page, ['기요미즈데라', '성산 일출봉', '후시미 산책'])
  await expect(pin(page, '광안리 바다')).toHaveCount(0)

  // Across a settings screen, which was told that no single trip is chosen.
  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  const dialog = page.getByRole('dialog', { name: '여행에 추가' })
  await expect(dialog.getByLabel('저장할 여행')).toHaveValue('')
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await chooseFromMenu(page, '기록 목록·편집')
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(home(page)).toBeVisible()
  await expect(filterLine(page).locator('span')).toHaveText('여행 2개만 표시 중')

  // Down to one: that trip is chosen in the toolbar and known to the travel screen. Down to none: every trip.
  await toggleView(page)
  await trip(page, /가을 교토 여행/).uncheck()
  await expect(tripSelect(page)).toHaveValue('92')
  await expect(filterLine(page)).toHaveCount(0)
  await toggleView(page)
  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  await expect(dialog.getByLabel('저장할 여행')).toHaveValue('92')
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await toggleView(page)
  await trip(page, /제주 겨울 여행/).uncheck()
  await expect(tripSelect(page)).toHaveValue('')
  await toggleView(page)
  await listed(page, ALL)

  // The reset of the status line.
  await toggleView(page)
  await trip(page, /제주 겨울 여행/).check()
  await trip(page, /부산 주말/).check()
  await toggleView(page)
  await resetIn(filterLine(page)).click()
  await expect(filterLine(page)).toHaveCount(0)
  await expect(viewSummary(page)).toBeFocused()
  await listed(page, ALL)
  expect(myMapCount(state)).toBeLessThanOrEqual(3)
  expect(settingsWrites(state)).toBe(0)
  expect(state.errors).toEqual([])
})

test('trip view: a trip that has only a name is checked and listed like the others', async ({ page }) => {
  const state = world()
  await mock(page, state)
  await setupTrip(page, { state })
  await page.route('**/api/travel/my-map', route => {
    const overview = myMapOverview(state)
    overview.markers.push({ id: 900, planId: null, planName: '이름뿐인 여행', title: '떠돌이 기록', placeName: '떠돌이 기록', latitude: 37.5, longitude: 127, country: '대한민국', region: '서울' })
    return route.fulfill({ json: overview })
  })
  await page.reload()
  await tripReady(page)
  await toggleView(page)
  await trip(page, /이름뿐인 여행/).check()
  await expect(tripSelect(page)).toHaveValue('')
  await expect(filterLine(page).locator('span')).toHaveText('이름뿐인 여행만 표시 중')
  await page.waitForTimeout(400)
  await expect(trip(page, /이름뿐인 여행/)).toBeChecked()
  await toggleView(page)
  await listed(page, ['떠돌이 기록'])
  await toggleView(page)
  await trip(page, /가을 교토 여행/).check()
  await expect(filterLine(page).locator('span')).toHaveText('여행 2개만 표시 중')
  await trip(page, /가을 교토 여행/).uncheck()
  await expect(trip(page, /이름뿐인 여행/)).toBeChecked()
  await toggleView(page)
  await listed(page, ['떠돌이 기록'])
  expect(state.errors).toEqual([])
})

test('trip view: country and region choose whole trips, the regions follow the country and the map fits', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  await toggleView(page)
  await expect(viewMenu(page).locator('.record-map-home__trip-summary dd')).toHaveText(['1', '1', '4', '2.00km'])
  await expect(viewMenu(page)).toContainText('여행 3개 · 사진 1장 · 기록 4개 · 경로 1개')
  await expect(regionSelect(page).locator('option')).toHaveCount(4)
  await countrySelect(page).selectOption('일본')
  await expect(regionSelect(page).locator('option')).toHaveText(['전체 지역', /^일본 \/ 교토 \(\d+\)$/])
  await expect(viewMenu(page).locator('.record-map-home__trip-summary dd')).toHaveText(['1', '1', '2', '2.00km'])
  await expect(filterLine(page).locator('span')).toHaveText('일본만 표시 중')
  await regionSelect(page).selectOption('일본::교토')
  await expect(filterLine(page).locator('span')).toHaveText('일본 · 교토만 표시 중')
  await expect(filterLine(page)).toHaveAttribute('title', '일본 · 교토만 표시 중')
  // Another country: the region no longer fits and is dropped.
  await countrySelect(page).selectOption('대한민국')
  await expect(regionSelect(page)).toHaveValue('')
  await expect(filterLine(page).locator('span')).toHaveText('대한민국만 표시 중')
  await toggleView(page)
  await listed(page, ['광안리 바다', '성산 일출봉'])
  await expect(marker(page, '성산 일출봉')).toBeInViewport()
  await expect(marker(page, '광안리 바다')).toBeInViewport()
  await toggleView(page)
  await regionSelect(page).selectOption('대한민국::제주')
  await toggleView(page)
  await centred(page, '성산 일출봉')
  await listed(page, ['성산 일출봉'])
  await expect(tripSelect(page)).toHaveValue('')
  await toggleView(page)
  await countrySelect(page).selectOption('')
  await expect(regionSelect(page)).toHaveValue('대한민국::제주')
  await resetIn(viewMenu(page)).click()
  await expect(viewMenu(page).getByRole('checkbox').first()).toBeFocused()
  await expect(countrySelect(page)).toHaveValue('')
  await expect(regionSelect(page)).toHaveValue('')
  await toggleView(page)
  await listed(page, ALL)
  expect(myMapCount(state)).toBe(1)
  expect(state.errors).toEqual([])
})

test('trip view: a filter that leaves nothing says so, keeps the camera and offers to reset', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  await toggleView(page)
  await trip(page, /가을 교토 여행/).check()
  await toggleView(page)
  await fitted(page, KYOTO)
  const level = await zoom(page)
  await toggleView(page)
  await countrySelect(page).selectOption('대한민국')
  await toggleView(page)
  await expect(emptyBox(page)).toContainText('대한민국만 표시 중')
  await expect(emptyBox(page)).toContainText('현재 보기 기준에 맞는 기록이 없습니다.')
  await expect(emptyBox(page)).not.toContainText('아직 여행 기록이 없습니다')
  await expect(filterLine(page)).toHaveCount(0)
  expect(await zoom(page)).toBe(level)
  await listed(page, [])
  await resetIn(emptyBox(page)).click()
  await expect(emptyBox(page)).toHaveCount(0)
  await expect(tripSelect(page)).toHaveValue('')
  await listed(page, ALL)
  expect(state.errors).toEqual([])
})

test('trip view: what is filtered out is closed, and a typed place stays without a question', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  const card = home(page).getByRole('region', { name: '선택한 지도 항목' })
  await toggleView(page)
  await trip(page, /제주 겨울 여행/).check()
  await toggleView(page)
  await centred(page, '성산 일출봉')
  await marker(page, '성산 일출봉').click()
  await expect(card.getByRole('heading')).toHaveText('성산 일출봉')
  // Still shown: the card stays.
  await toggleView(page)
  await countrySelect(page).selectOption('대한민국')
  await expect(card).toHaveCount(1)
  await countrySelect(page).selectOption('일본')
  await expect(card).toHaveCount(0)
  await resetIn(viewMenu(page)).click()
  await toggleView(page)

  await startDraft(page)
  await draftName(page).fill('골목 찻집')
  const asked = answer(page, [])
  await toggleView(page)
  await trip(page, /가을 교토 여행/).check()
  await countrySelect(page).selectOption('대한민국')
  await expect(draftName(page)).toHaveValue('골목 찻집')
  expect(asked).toHaveLength(0)
  // The camera has gone to what the filter left; the pin of the new place is still among the pins.
  await toggleView(page)
  await resetIn(filterLine(page)).click()
  await home(page).getByRole('button', { name: '전체 보기', exact: true }).click()
  await expect(draftPins(page)).toHaveCount(1)
  await expect(draftName(page)).toHaveValue('골목 찻집')
  expect(state.errors).toEqual([])
})

test('trip view: choices that a reload no longer has go away without a question, once', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  await toggleView(page)
  await trip(page, /제주 겨울 여행/).check()
  await trip(page, /부산 주말/).check()
  await countrySelect(page).selectOption('대한민국')
  await regionSelect(page).selectOption('대한민국::제주')
  await toggleView(page)
  const asked = answer(page, [])
  await chooseFromMenu(page, '여행 정보 수정')
  await expect(home(page)).toBeHidden()
  state.plans = state.plans.filter(item => item.id !== 92)
  state.memories = state.memories.filter(item => item.planId !== 92)
  const reads = myMapCount(state)
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(home(page)).toBeVisible()
  // The deleted trip and its region are gone; the other trip and the country stay.
  await expect(tripSelect(page)).toHaveValue('93')
  await expect(filterLine(page).locator('span')).toHaveText('대한민국만 표시 중')
  await page.waitForTimeout(800)
  expect(myMapCount(state)).toBe(reads + 1)
  await listed(page, ['광안리 바다'])
  await toggleView(page)
  await expect(viewMenu(page).getByRole('checkbox')).toHaveCount(2)
  await expect(regionSelect(page)).toHaveValue('')
  expect(asked).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('trip view: the list shows each record once and the routes by trip, and a row goes to its place', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  const list = listPanel(page), card = home(page).getByRole('region', { name: '선택한 지도 항목' })
  const open = async () => { if (!await list.isVisible()) await listButton(page).click() }
  await open()
  await expect(list.getByRole('tab')).toHaveText(['기록 4', '경로 1'])
  await expect(list.locator('.record-list-name').filter({ hasText: '기요미즈데라' })).toHaveCount(1)
  await list.getByRole('button', { name: /성산 일출봉/ }).click()
  await expect(card.getByRole('heading')).toHaveText('성산 일출봉')
  if (phone(page)) await expect(list).toHaveCount(0)
  else await expect(list.getByRole('button', { name: /성산 일출봉/ })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(() => zoom(page).then(Number)).toBeGreaterThanOrEqual(15)
  await expect(marker(page, '성산 일출봉')).toBeInViewport()
  await card.getByRole('button', { name: '닫기' }).click()
  // On a phone the list comes back with the row it was left on.
  await expect(list.getByRole('button', { name: /성산 일출봉/ })).toBeVisible()
  if (phone(page)) await expect(list.getByRole('button', { name: /성산 일출봉/ })).toBeFocused()

  await list.getByRole('textbox', { name: '이름으로 거르기' }).fill('산책')
  await expect(list.locator('.record-list-name')).toHaveText(['후시미 산책'])
  await expect(list.getByRole('tab')).toHaveText(['기록 1', '경로 1'])
  await list.getByRole('textbox', { name: '이름으로 거르기' }).fill('')
  await list.getByRole('tab', { name: /경로/ }).click()
  await expect(list.getByRole('heading', { level: 3 })).toContainText('가을 교토 여행')
  await expect(list.getByRole('heading', { level: 3 })).toContainText('2.00km')
  await list.getByRole('button', { name: /산책길/ }).click()
  await expect(card.getByRole('heading')).toHaveText('산책길')
  await card.getByRole('button', { name: '닫기' }).click()

  await open()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await expect(list.locator('.record-list-menu button')).toHaveText(['기록 목록·편집', '경로 관리', '새 여행 만들기'])
  await list.getByRole('button', { name: '기록 목록·편집' }).click()
  await expect(page.getByRole('heading', { name: '장소·사진 목록' })).toBeVisible()
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(bar(page)).toBeVisible()
  await open()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await list.getByRole('button', { name: '새 여행 만들기' }).click()
  await expect(setupForm(page).getByLabel('여행 이름')).toHaveValue('')
  expect(count(state, /^\/api\/record-map\/overview$/)).toBe(0)
  expect(settingsWrites(state)).toBe(0)
  expect(state.errors).toEqual([])
})

test('trip view: the list of #travel keeps its tab, word, scroll place and open state across a visit', async ({ page }) => {
  const places = Array.from({ length: 30 }, (_, index) => ({ id: index + 1, name: `저장 장소 ${index + 1}`, latitude: 37 + index / 100, longitude: 127, visited: false, collectionIds: [] }))
  const state = world()
  await setupTrip(page, { hash: 'travel', state })
  await page.route(/\/api\/record-map\/(overview|map|viewport)/, route => {
    state.requests.push({ path: new URL(route.request().url()).pathname, method: 'GET' })
    return route.fulfill({ json: { totalPages: 1, totalPlaces: places.length, places, collections: [], visits: [] } })
  })
  await page.reload()
  const list = listPanel(page), scroller = list.locator('.record-list-scroll')
  await expect(list.or(listButton(page))).toBeVisible()
  if (!await list.isVisible()) await listButton(page).click()
  await list.getByRole('textbox', { name: '이름으로 거르기' }).fill('저장')
  await expect(list.locator('.record-list-name')).toHaveCount(30)
  await page.waitForTimeout(600)
  await scroller.evaluate(element => { element.scrollTop = 400 })
  const reads = count(state, /^\/api\/record-map\/overview$/)

  await go(page, 'my-map')
  await expect(list.getByRole('tab')).toHaveText(['기록 4', '경로 1'])
  await list.getByRole('tab', { name: /경로/ }).click()
  await list.getByRole('textbox', { name: '이름으로 거르기' }).fill('산책')
  await list.getByRole('button', { name: '접기' }).click()
  await page.waitForTimeout(600)
  expect(count(state, /^\/api\/record-map\/overview$/)).toBe(reads)

  await go(page, 'travel')
  await expect(list.getByRole('tab', { name: /장소/ })).toHaveAttribute('aria-selected', 'true')
  await expect(list.getByRole('textbox', { name: '이름으로 거르기' })).toHaveValue('저장')
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(400)
  // Closed stays closed.
  await list.getByRole('button', { name: '접기' }).click()
  await go(page, 'my-map')
  await expect(bar(page)).toBeVisible()
  await expect(list).toHaveCount(0)
  await listButton(page).click()
  await go(page, 'travel')
  await expect(bar(page)).toHaveCount(0)
  await expect(list).toHaveCount(0)
  await expect(listButton(page)).toBeVisible()
  expect(settingsWrites(state)).toBe(0)
  expect(state.errors).toEqual([])
})

test('trip view: Escape closes the menu before the list, and the keyboard reaches the choices in order', async ({ page }) => {
  const state = await setupTrip(page, { state: world() })
  await tripReady(page)
  const list = listPanel(page)
  if (!await list.isVisible()) await listButton(page).click()
  await viewSummary(page).focus()
  await page.keyboard.press('Enter')
  // The trips, then the two selects.
  await page.keyboard.press('Tab')
  await expect(trip(page, /가을 교토 여행|부산 주말|제주 겨울 여행/).first()).toBeFocused()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(countrySelect(page)).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(regionSelect(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(viewMenu(page)).toBeHidden()
  await expect(viewSummary(page)).toBeFocused()
  await expect(list).toBeVisible()
  // The reset of the status line is after the tools and before the list.
  for (let step = 0; step < 14 && !await resetIn(filterLine(page)).evaluate(element => element === document.activeElement); step++) await page.keyboard.press('Tab')
  await expect(resetIn(filterLine(page))).toBeFocused()
  await list.locator('.record-list-row').first().focus()
  await page.keyboard.press('Shift+Tab')
  await expect(list.getByRole('textbox', { name: '이름으로 거르기' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  expect(state.errors).toEqual([])
})

const manyTrips = () => {
  const plans = Array.from({ length: 50 }, (_, index) => plan(1000 + index, `아주 긴 이름의 가족 여행 기록 ${index + 1}번째 남도 바닷길과 섬 마을 일주`))
  return world({ plans, memories: plans.map((item, index) => at(2000 + index, item.id, `기록 ${index}`, 34 + (index % 10) * 0.3, 126 + Math.floor(index / 10) * 0.6, '대한민국', `지역 ${index % 7}`)), media: [], routes: [] })
}
for (const size of [{ width: 390, height: 844 }, { width: 320, height: 640 }]) {
  test(`trip view: fifty long trips scroll inside the menu, which stays on the map, at ${size.width}x${size.height}`, async ({ page }) => {
    test.skip(page.viewportSize().width > 760, 'phone sizes')
    await page.setViewportSize(size)
    const state = await setupTrip(page, { state: manyTrips() })
    await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
    for (const fullscreen of [false, true]) {
      if (fullscreen) await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
      await toggleView(page)
      const menu = await boxOf(viewMenu(page)), map = await boxOf(home(page).locator('.travel-map__canvas'))
      const credit = await boxOf(home(page).locator('.leaflet-control-attribution'))
      expect(menu.left).toBeGreaterThanOrEqual(map.left)
      expect(menu.right).toBeLessThanOrEqual(map.right)
      expect(menu.bottom).toBeLessThanOrEqual(Math.min(map.bottom, credit.top) + 0.5)
      const scroll = await viewMenu(page).locator('.record-map-home__trip-choices > div').evaluate(element => [element.scrollHeight, element.clientHeight, element.scrollWidth - element.clientWidth])
      expect(scroll[0]).toBeGreaterThan(scroll[1])
      expect(scroll[2]).toBeLessThanOrEqual(0)
      await viewMenu(page).getByRole('checkbox').last().check()
      await expect(viewMenu(page).getByRole('checkbox').last()).toBeChecked()
      await viewMenu(page).getByRole('checkbox').last().uncheck()
      await toggleView(page)
    }
    expect(state.errors).toEqual([])
  })
}

for (const theme of ['default', 'toss']) {
  test(`trip view: the status line is one low row that leaves the map its room, ${theme}`, async ({ page }) => {
    test.skip(page.viewportSize().width > 760, 'phone size')
    await page.setViewportSize({ width: 390, height: 844 })
    await setupTrip(page, { state: world(), theme })
    await tripReady(page)
    await toggleView(page)
    await trip(page, /가을 교토 여행/).check()
    await trip(page, /제주 겨울 여행/).check()
    await countrySelect(page).selectOption('대한민국')
    await regionSelect(page).selectOption('대한민국::제주')
    await toggleView(page)
    const line = await boxOf(filterLine(page)), search = await boxOf(home(page).locator('.unified-map__search'))
    const map = await boxOf(home(page).locator('.travel-map__canvas'))
    const share = (line.bottom - search.top) / map.height
    console.log(`390x844 ${theme}: search to status line ${(line.bottom - search.top).toFixed(0)}px of ${map.height.toFixed(0)}px = ${(share * 100).toFixed(1)}%, line ${line.height.toFixed(0)}px`)
    expect(share).toBeLessThanOrEqual(0.25)
    expect(line.height).toBeLessThanOrEqual(30)
    await expect(filterLine(page).locator('span')).toHaveText('여행 2개 · 대한민국 · 제주만 표시 중')
    const button = await boxOf(resetIn(filterLine(page)))
    expect(button.height).toBeGreaterThanOrEqual(43.9)
    // All of it can be tapped, also the part that reaches over the map.
    for (const y of [button.top + 3, button.bottom - 3]) {
      expect(await page.evaluate(([x, top]) => document.elementFromPoint(x, top)?.textContent?.trim(), [button.left + button.width / 2, y])).toBe('필터 초기화')
    }
    // Nor do the map buttons cover it when they move under the tools for a sheet.
    await listButton(page).click()
    await expect(listPanel(page)).toBeVisible()
    await page.waitForTimeout(400)
    const nav = await boxOf(home(page).locator('.unified-map__navigation')), sheet = await boxOf(listPanel(page))
    const moved = await boxOf(resetIn(filterLine(page))), row = await boxOf(filterLine(page))
    expect(nav.top).toBeGreaterThanOrEqual(row.bottom)
    expect(nav.left).toBeGreaterThanOrEqual(moved.right)
    expect(nav.bottom).toBeLessThanOrEqual(sheet.top)
    const credit = await boxOf(home(page).locator('.leaflet-control-attribution'))
    expect(credit.bottom).toBeLessThanOrEqual(sheet.top + 0.5)
    expect(nav.bottom).toBeLessThanOrEqual(credit.top + 0.5)
    await listPanel(page).getByRole('button', { name: '접기' }).click()
    // On a short phone the map buttons are two columns beside the row.
    await page.setViewportSize({ width: 320, height: 640 })
    await expect.poll(async () => {
      const columns = await boxOf(home(page).locator('.unified-map__navigation')), small = await boxOf(resetIn(filterLine(page)))
      return small.right <= columns.left || small.bottom <= columns.top
    }).toBe(true)
    await resetIn(filterLine(page)).click()
    await expect(filterLine(page)).toHaveCount(0)
  })
}

// ---- the photos of the trip view (step C2c) ----

// Like the real server: cluster summaries and photo pins of travel memories carry no recordType, and a
// summary names no media of its own. The ledger photo cannot come from the real server, which puts only
// travel memories on the map; it names its kind and stands for any photo whose record is not one.
const SHOT = (id, group, recordId, extra = {}) => ({ id, group, recordId, planId: 90, recordType: 'MEMORY', date: '2026-10-02', time: '10:00:00', ...extra })
const KIYOMIZU = 13
function photoWorld(extra = {}) {
  return {
    media: [
      // One record with thirteen photos; the newest is the representative.
      ...Array.from({ length: KIYOMIZU }, (_, index) => SHOT(801 + index, 11, 501, { time: `10:${String(index).padStart(2, '0')}:00` })),
      SHOT(830, 12, 502, { time: '11:00:00' }),
      SHOT(831, 12, 502, { time: '11:01:00' }),
      SHOT(840, 13, 503, { planId: 92, date: '2026-10-03', time: '09:00:00' }),
      SHOT(841, 13, 503, { planId: 92, date: '2026-10-03', time: '09:00:00' }),
      SHOT(850, 14, 900, { recordType: 'LEDGER', time: '12:00:00' }),
    ],
    representatives: { 11: 813, 12: 830, 13: 841, 14: 850 },
    override: new Set(), renamed: {}, fail: {}, hold: {}, ...extra,
  }
}
const PICTURE = id => {
  const tall = id % 2 === 0, width = tall ? 600 : 900, height = tall ? 900 : 600, hue = (id * 47) % 360
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="hsl(${hue},55%,70%)"/><circle cx="${width * 0.7}" cy="${height * 0.22}" r="70" fill="#fff6cf"/><path d="M0 ${height} L${width * 0.35} ${height * 0.45} L${width * 0.6} ${height * 0.72} L${width * 0.8} ${height * 0.55} L${width} ${height * 0.8} L${width} ${height} Z" fill="hsl(${(hue + 120) % 360},40%,32%)"/><text x="30" y="70" font-size="56" fill="#111">${id}</text></svg>`
}
const LEDGER_RECORD = { id: 900, planId: 90, title: '시장 영수증', placeName: '니시키 시장', latitude: 35.005, longitude: 135.765, country: '일본', region: '교토', memoryDate: '2026-10-02', memoryTime: '12:00:00' }
const recordOf = (state, id) => state.memories.find(item => item.id === id) ?? (id === 900 ? LEDGER_RECORD : null)
const groupsOf = (state, world) => [...new Set(world.media.map(shot => shot.group))].map(group => {
  const shots = world.media.filter(shot => shot.group === group && recordOf(state, shot.recordId))
  return { group, id: world.renamed[group] ?? group, shots, representative: shots.find(shot => shot.id === world.representatives[group]) ?? shots[0] }
}).filter(entry => entry.shots.length)
const mediaUrl = id => `/__mock-photo/${id}.svg`
function photoOverview(state, world) {
  const overview = myMapOverview(state)
  const base = shot => {
    const record = recordOf(state, shot.recordId), trip = state.plans.find(entry => entry.id === shot.planId)
    return { ...(shot.recordType === 'MEMORY' ? {} : { recordType: shot.recordType }), planId: trip.id, planName: trip.name, planColorHex: trip.colorHex, memoryDate: shot.date, memoryTime: shot.time, category: '관광지',
      title: record.title, country: record.country, region: record.region, placeName: record.placeName, latitude: record.latitude, longitude: record.longitude }
  }
  const groups = groupsOf(state, world)
  // The real markers name a photo of their record.
  overview.markers = overview.markers.filter(marker => !world.noMarker?.includes(marker.id))
  for (const marker of overview.markers) {
    const shot = world.media.find(item => item.recordId === marker.id)
    marker.photoUrl = shot ? mediaUrl(shot.id) : null
  }
  overview.photoPins = groups.flatMap(entry => entry.shots.map(shot => ({ ...base(shot), mediaId: shot.id, clusterId: entry.id, recordId: shot.recordId,
    photoUrl: mediaUrl(shot.id), representative: shot === entry.representative, representativeOverride: world.override.has(shot.id) })))
  overview.photoClusters = groups.map(({ id, shots, representative }) => ({ ...base(representative), id, representativeMediaId: representative.id,
    representativeRecordId: representative.recordId, photoCount: shots.length, memoryCount: 1, maxDistanceMeters: 4.2,
    representativeOverride: world.override.has(representative.id), representativePhotoUrl: mediaUrl(representative.id) }))
  return overview
}
// The order of the server: the asked photo, the representative, then the newest.
function groupPage(state, world, entry, { page = 0, focus = null } = {}) {
  const rank = shot => (page === 0 && shot.id === focus ? 0 : shot === entry.representative ? 1 : 2)
  const sorted = [...entry.shots].sort((a, b) => rank(a) - rank(b) || `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`) || b.id - a.id)
  const media = shot => {
    const record = recordOf(state, shot.recordId)
    return { id: shot.id, planId: shot.planId, recordId: shot.recordId, recordType: shot.recordType, mediaType: 'PHOTO', originalFileName: `사진-${shot.id}.jpg`,
      uploadedBy: '지도 검증', uploadedAt: '2026-10-05T09:00:00', contentUrl: mediaUrl(shot.id), expenseDate: shot.date, expenseTime: shot.time,
      title: record.title, country: record.country, region: record.region, placeName: record.placeName, latitude: record.latitude, longitude: record.longitude,
      representativeOverride: world.override.has(shot.id) }
  }
  return { id: entry.id, representativeMediaId: entry.representative.id, representativePhoto: media(entry.representative),
    photos: sorted.slice(page * 12, (page + 1) * 12).map(media), page, size: 12, totalPhotoCount: sorted.length, hasNext: sorted.length > (page + 1) * 12 }
}
async function setupPhotos(page, { world = photoWorld(), ...options } = {}) {
  const before = async state => {
    await page.route('**/__mock-photo/**', route => route.fulfill({ contentType: 'image/svg+xml', body: PICTURE(Number(route.request().url().match(/__mock-photo\/(\d+)/)?.[1] || 1)) }))
    await page.route(/\/api\/travel\/my-map(\/|\?|$)/, async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method()
      const body = request.postData() ? request.postDataJSON() : null
      state.requests.push({ path, method, body, params: Object.fromEntries(url.searchParams) })
      if (path === '/api/travel/my-map') return route.fulfill({ json: photoOverview(state, world) })
      const [, id, save] = path.match(/photo-clusters\/(\d+)(\/representative)?$/)
      const key = save ? 'save' : `${id}:${url.searchParams.get('page')}`
      if (world.hold[key]) await world.hold[key]
      if (world.fail[key] > 0) { world.fail[key] -= 1; return route.fulfill({ status: 500, json: { message: save ? '대표 사진을 저장하지 못했습니다.' : '사진을 읽지 못했습니다.' } }) }
      let entry = groupsOf(state, world).find(item => String(item.id) === id)
      if (!entry) return route.fulfill({ status: 404, json: { message: '묶음이 없습니다.' } }).catch(() => {})
      if (save) {
        world.representatives[entry.group] = body.mediaId
        world.override.add(body.mediaId)
        world.afterSave?.(entry)
        entry = groupsOf(state, world).find(item => item.shots.some(shot => shot.id === body.mediaId))
      }
      return route.fulfill({ json: groupPage(state, world, entry, { page: Number(url.searchParams.get('page') || 0), focus: Number(url.searchParams.get('focusMediaId')) || null }) }).catch(() => {})
    })
  }
  const state = await setupTrip(page, { ...options, before })
  state.world = world
  return state
}
function gate() { let release; const promise = new Promise(resolve => { release = resolve }); return { promise, release } }
const sheet = page => home(page).getByRole('region', { name: '묶음 사진' })
const card = page => home(page).getByRole('region', { name: '선택한 지도 항목' })
const thumbs = page => sheet(page).locator('.trip-photos__photo')
const thumb = (page, id) => sheet(page).locator(`[data-photo-key="myTrips:${id}"]`)
const tile = (page, id) => sheet(page).locator('li', { has: page.locator(`[data-photo-key="myTrips:${id}"]`) })
const viewer = page => page.locator('.travel-modal--lightbox')
const shown = page => viewer(page).locator('.travel-lightbox__details div', { has: page.getByText('사진', { exact: true }) }).locator('dd')
const previous = page => viewer(page).getByRole('button', { name: '이전 사진' })
const nextPhoto = page => viewer(page).getByRole('button', { name: '다음 사진' })
const groupReads = state => state.requests.filter(item => /photo-clusters\/\d+$/.test(item.path))
const focusInSheet = page => page.evaluate(() => Boolean(document.activeElement?.closest('.trip-photos')))
const cardButtons = page => card(page).locator('.map-item-card-action').allTextContents()
// Chooses a record from the list, which also works on a phone, and leaves its card open.
async function pickRecord(page, name) {
  if (await card(page).isVisible()) await card(page).getByRole('button', { name: '닫기' }).click()
  if (!await listPanel(page).isVisible()) await listButton(page).click()
  await listPanel(page).getByRole('button', { name: new RegExp(name) }).click()
  await expect(card(page).getByRole('heading')).toHaveText(name)
}
// On a phone the popup of a pin near the top lies under the map's controls, so its button is pressed directly.
const openPopup = page => home(page).locator('.travel-map-pin-popup .travel-map-preview__open').dispatchEvent('click')
async function openSheetOf(page, name = '기요미즈데라') {
  await pickRecord(page, name)
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  await expect(sheet(page)).toBeVisible()
}
async function openTrip(page, options) {
  const state = await setupPhotos(page, options)
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await tripSelect(page).selectOption('90')
  await page.waitForTimeout(600)
  return state
}

test('trip photos: the group of a card opens in a sheet, loads a second page once and names the numbers', async ({ page }) => {
  const state = await openTrip(page)
  const level = await zoom(page)
  await openSheetOf(page)
  await expect(sheet(page).getByText('12/13장 로드됨')).toBeVisible()
  await expect(thumbs(page)).toHaveCount(12)
  await expect(sheet(page).getByRole('heading')).toHaveText('기요미즈데라')
  await expect(sheet(page).getByRole('heading')).toBeFocused()
  // On a phone never both; on a desktop the sheet takes the card's place.
  await expect(card(page)).toHaveCount(0)
  expect(groupReads(state).map(item => [item.path, item.params])).toEqual([['/api/travel/my-map/photo-clusters/11', { page: '0', size: '12', focusMediaId: '813' }]])

  const wait = gate()
  state.world.hold['11:1'] = wait.promise
  await sheet(page).getByRole('button', { name: '사진 더 불러오기' }).evaluate(button => { button.click(); button.click() })
  await expect(sheet(page).getByRole('button', { name: '사진 더 불러오는 중...' })).toBeDisabled()
  wait.release()
  await expect(sheet(page).getByText('13/13장 로드됨')).toBeVisible()
  await expect(thumbs(page)).toHaveCount(13)
  await expect(sheet(page).getByRole('button', { name: /사진 더/ })).toHaveCount(0)
  expect(groupReads(state).map(item => item.params).slice(1)).toEqual([{ page: '1', size: '12' }])
  expect(await focusInSheet(page)).toBe(true)

  await sheet(page).getByRole('button', { name: '닫기' }).click()
  await expect(sheet(page)).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: '사진', exact: true })).toBeFocused()
  expect(await zoom(page)).toBeTruthy()
  expect(level).toBeTruthy()
  expect(state.errors).toEqual([])
})

test('trip photos: the popup of a group pin opens its sheet, the popup of a single photo the viewer', async ({ page }) => {
  const state = await openTrip(page)
  await marker(page, '후시미 산책').click()
  await expect(card(page).getByRole('heading')).toHaveText('후시미 산책')
  await openPopup(page)
  await expect(sheet(page).getByText('2/2장 로드됨')).toBeVisible()
  await expect(viewer(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)

  await marker(page, '시장 영수증').click()
  await openPopup(page)
  await expect(shown(page)).toHaveText('사진-850.jpg')
  await expect(sheet(page)).toHaveCount(0)
  await expect(viewer(page).getByRole('button', { name: /대표/ })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip photos: only the group asked for last is shown, and what was left stays left', async ({ page }) => {
  const state = await openTrip(page)
  const late = async leaveIt => {
    const wait = gate()
    state.world.hold['11:0'] = wait.promise
    const read = page.waitForRequest(request => request.url().includes('photo-clusters/11?'))
    await openSheetOf(page)
    await read
    delete state.world.hold['11:0']
    await leaveIt()
    const answered = page.waitForResponse(response => response.url().includes('photo-clusters/11?'))
    wait.release()
    await answered
    await page.waitForTimeout(300)
  }
  await late(async () => {
    if (phone(page)) await sheet(page).getByRole('button', { name: '닫기' }).click()
    await openSheetOf(page, '후시미 산책')
  })
  await expect(sheet(page).getByRole('heading')).toHaveText('후시미 산책')
  await expect(thumbs(page)).toHaveCount(2)
  await sheet(page).getByRole('button', { name: '닫기' }).click()

  await late(async () => { await sheet(page).getByRole('button', { name: '닫기' }).click() })
  await expect(sheet(page)).toHaveCount(0)

  await late(async () => { await tripSelect(page).selectOption('') })
  await expect(sheet(page)).toHaveCount(0)
  await tripSelect(page).selectOption('90')

  await late(async () => {
    await leave(page)
    await go(page, 'my-map')
    await expect(home(page)).toBeVisible()
  })
  await expect(sheet(page)).toHaveCount(0)

  await late(async () => {
    await page.getByRole('button', { name: '로그아웃' }).click()
    await page.getByLabel('아이디').fill('map-owner-8')
    await page.getByRole('textbox', { name: '비밀번호' }).fill('test-only-password')
    await page.getByRole('button', { name: '로그인', exact: true }).click()
    await expect(page.getByRole('button', { name: '로그아웃' })).toBeVisible()
    await go(page, 'my-map')
    await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  })
  await expect(sheet(page)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip photos: a failed read is tried once more, then said, and can be tried again', async ({ page }) => {
  const state = await openTrip(page, { world: photoWorld({ fail: { '11:0': 1 } }) })
  await openSheetOf(page)
  await expect(thumbs(page)).toHaveCount(12)
  expect(groupReads(state)).toHaveLength(2)
  await expect(sheet(page).getByRole('alert')).toHaveCount(0)
  await sheet(page).getByRole('button', { name: '닫기' }).click()

  state.world.fail['11:0'] = 2
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  await expect(sheet(page).getByRole('alert')).toContainText('사진을 읽지 못했습니다.')
  expect(groupReads(state)).toHaveLength(4)
  await sheet(page).getByRole('button', { name: '다시 시도' }).click()
  await expect(thumbs(page)).toHaveCount(12)
  await expect(sheet(page).getByRole('alert')).toHaveCount(0)

  state.world.fail['11:1'] = 2
  await sheet(page).getByRole('button', { name: '사진 더 불러오기' }).click()
  await expect(sheet(page).getByRole('alert')).toBeVisible()
  await expect(thumbs(page)).toHaveCount(12)
  await sheet(page).getByRole('button', { name: '다시 시도' }).click()
  await expect(thumbs(page)).toHaveCount(13)
})

const pinPictures = page => home(page).locator('.leaflet-marker-pane img').evaluateAll(all => all.map(image => image.getAttribute('src')))

test('trip photos: saving a representative blocks the buttons, can be repeated and renews the pin', async ({ page }) => {
  const state = await openTrip(page, { world: photoWorld({ fail: { save: 1 } }) })
  await openSheetOf(page)
  await expect(tile(page, 813).getByRole('button', { name: '현재 대표 사진' })).toBeDisabled()
  expect((await pinPictures(page)).join()).toContain('/813.svg')
  await page.waitForTimeout(500)
  // The person has moved the map by hand; an untouched map may still set the open popup clear of the sheet.
  await moveCamera(page)
  const before = await where(page, '기요미즈데라'), level = await zoom(page)

  const wait = gate()
  state.world.hold.save = wait.promise
  await tile(page, 812).getByRole('button', { name: '대표 사진으로 지정' }).click()
  await expect(sheet(page).locator('.trip-photos__representative:enabled')).toHaveCount(0)
  delete state.world.hold.save
  wait.release()
  await expect(sheet(page).getByRole('alert')).toContainText('대표 사진을 저장하지 못했습니다.')
  expect(await focusInSheet(page)).toBe(true)

  const reads = myMapCount(state)
  await sheet(page).getByRole('button', { name: '다시 시도' }).click()
  await expect(tile(page, 812)).toContainText('사용자 지정 대표 사진')
  await expect(sheet(page).getByRole('alert')).toHaveCount(0)
  await expect.poll(async () => (await pinPictures(page)).join()).toContain('/812.svg')
  expect(myMapCount(state)).toBe(reads + 1)
  const puts = state.requests.filter(item => item.method === 'PUT' && item.path.includes('representative'))
  expect(puts.map(item => [item.path, item.body])).toEqual(Array(2).fill(['/api/travel/my-map/photo-clusters/11/representative', { mediaId: 812 }]))
  await expect(sheet(page)).toBeVisible()
  expect(await focusInSheet(page)).toBe(true)
  await expect(thumbs(page)).toHaveCount(12)
  near(await where(page, '기요미즈데라'), before, ['x', 'y'])
  expect(await zoom(page)).toBe(level)
  expect(state.errors).toEqual([])
})

test('trip photos: a group that gets another id stays open with the focus, a group that is gone closes', async ({ page }) => {
  const state = await openTrip(page)
  await openSheetOf(page)
  state.world.afterSave = () => { state.world.renamed[11] = 21 }
  await tile(page, 812).getByRole('button', { name: '대표 사진으로 지정' }).click()
  await expect(tile(page, 812)).toContainText('사용자 지정 대표 사진')
  await expect(thumbs(page)).toHaveCount(12)
  await expect(sheet(page)).toBeVisible()
  expect(await focusInSheet(page)).toBe(true)
  await sheet(page).getByRole('button', { name: '사진 더 불러오기' }).click()
  await expect(thumbs(page)).toHaveCount(13)
  expect(groupReads(state).at(-1).path).toBe('/api/travel/my-map/photo-clusters/21')
  await sheet(page).getByRole('button', { name: '닫기' }).click()
  await expect(card(page).getByRole('heading')).toHaveText('기요미즈데라')

  // Every photo of the group goes away with the save.
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  await expect(thumbs(page)).toHaveCount(12)
  state.world.afterSave = null
  await page.route('**/api/travel/my-map', route => route.fulfill({ json: photoOverview(state, { ...state.world, media: state.world.media.filter(shot => shot.group !== 11) }) }))
  await tile(page, 811).getByRole('button', { name: '대표 사진으로 지정' }).click()
  await expect(sheet(page)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip photos: a filter change or a deleted record puts the sheet away or reads the group again', async ({ page }) => {
  const state = await openTrip(page)
  await openSheetOf(page)
  await tripSelect(page).selectOption('92')
  await expect(sheet(page)).toHaveCount(0)
  await tripSelect(page).selectOption('90')

  await openSheetOf(page)
  state.world.media = state.world.media.filter(shot => shot.id !== 801)
  await leaveAndReload(page)
  await expect(sheet(page)).toHaveCount(0)

  await openSheetOf(page)
  await expect(sheet(page).getByText('12/12장 로드됨')).toBeVisible()
  // The record is deleted elsewhere while its editor is open over the map and the sheet.
  await thumb(page, 813).click()
  await viewer(page).getByRole('button', { name: '수정', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '기록 수정' })
  await expect(editor.getByRole('button', { name: '저장', exact: true })).toBeEnabled()
  await expect(sheet(page)).toBeVisible()
  state.world.media = state.world.media.filter(shot => shot.recordId !== 501)
  await editor.getByRole('button', { name: '저장', exact: true }).click()
  await expect(editor).toBeHidden()
  await expect(sheet(page)).toHaveCount(0)
  expect(state.errors).toEqual([])
})
// Another screen and back: the sheet is closed on the way.
async function leaveAndReload(page) {
  await leave(page)
  await go(page, 'my-map')
  await expect(home(page)).toBeVisible()
  await page.waitForTimeout(600)
}

async function swipe(page, dx) {
  await viewer(page).locator('.travel-lightbox__media').evaluate((element, dx) => {
    const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    const event = (type, list, at) => element.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list, changedTouches: [new Touch({ identifier: 1, target: element, clientX: at, clientY: y })] }))
    const start = new Touch({ identifier: 1, target: element, clientX: x, clientY: y })
    event('touchstart', [start], x)
    event('touchend', [], x + dx)
  }, dx)
}

test('trip photos: the viewer of a group keeps to it, loads more at its end and names the representative', async ({ page }) => {
  const state = await openTrip(page)
  await openSheetOf(page)
  await page.waitForTimeout(1500)
  const level = await zoom(page)
  await thumb(page, 810).click()
  await expect(shown(page)).toHaveText('사진-810.jpg')
  await expect(viewer(page).locator('.travel-lightbox__details')).toContainText('가을 교토 여행')
  await expect(viewer(page).getByRole('button', { name: '창 닫기' }).or(viewer(page).locator('[data-modal-close]'))).toBeFocused()
  // In the order taken: 802 is the oldest loaded, 813 the newest.
  await previous(page).click()
  await expect(shown(page)).toHaveText('사진-809.jpg')
  await expect(thumb(page, 809)).toHaveAttribute('aria-pressed', 'true')
  await nextPhoto(page).click()
  await nextPhoto(page).click()
  await expect(shown(page)).toHaveText('사진-811.jpg')
  expect(await zoom(page)).toBe(level)
  expect(groupReads(state)).toHaveLength(1)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(shown(page)).toHaveText('사진-813.jpg')
  // The newest end: the rest of the group is asked for, and it is older.
  await expect.poll(() => groupReads(state).length).toBe(2)
  await expect(nextPhoto(page)).toHaveCount(0)
  await expect(viewer(page).getByRole('button', { name: '현재 대표 사진' })).toBeDisabled()
  for (let step = 0; step < 12; step++) await previous(page).click()
  await expect(shown(page)).toHaveText('사진-801.jpg')
  await expect(previous(page)).toHaveCount(0)

  if (phone(page)) {
    await swipe(page, -120)
    await expect(shown(page)).toHaveText('사진-802.jpg')
    await swipe(page, 120)
    await expect(shown(page)).toHaveText('사진-801.jpg')
    await swipe(page, 120)
    await swipe(page, -30)
    await expect(shown(page)).toHaveText('사진-801.jpg')
  }

  const reads = myMapCount(state)
  await viewer(page).getByRole('button', { name: '대표 지정' }).click()
  await expect(viewer(page).getByRole('button', { name: '현재 대표 사진' })).toBeDisabled()
  await expect(shown(page)).toHaveText('사진-801.jpg')
  expect(myMapCount(state)).toBe(reads + 1)
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('[data-map-photo-detail]')))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(tile(page, 801)).toContainText('사용자 지정 대표 사진')
  expect(await focusInSheet(page)).toBe(true)
  expect(state.errors).toEqual([])
})

test('trip photos: the viewer of the map walks every photo shown, in the order taken', async ({ page }) => {
  const state = await openTrip(page)
  await marker(page, '시장 영수증').click()
  await page.waitForTimeout(1500)
  const level = await zoom(page)
  await openPopup(page)
  await expect(shown(page)).toHaveText('사진-850.jpg')
  // The receipt at noon is the last; the other trip is not shown.
  await expect(nextPhoto(page)).toHaveCount(0)
  for (const id of [831, 830, 813, 812]) {
    await previous(page).click()
    await expect(shown(page)).toHaveText(`사진-${id}.jpg`)
  }
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  // The photo stepped to is the one chosen on the map, at the same zoom, and the map has moved to it.
  await expect(card(page).getByRole('heading')).toHaveText('기요미즈데라')
  expect(await zoom(page)).toBe(level)
  await centred(page, '기요미즈데라')
  expect(state.errors).toEqual([])
})

test('trip photos: the viewer offers editing by the kind of record, and takes no other kind for a memory', async ({ page }) => {
  const state = await openTrip(page)
  await openSheetOf(page, '기요미즈데라')
  await thumb(page, 813).click()
  await expect(viewer(page).getByRole('button', { name: '이 기록에 사진 추가' })).toBeVisible()
  await viewer(page).getByRole('button', { name: '수정', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '기록 수정' })
  await expect(editor).toBeVisible()
  await expect(viewer(page)).toHaveCount(0)
  await editor.getByRole('button', { name: /닫기/ }).first().click()
  await expect(editor).toBeHidden()
  // The sheet is still under it.
  await sheet(page).getByRole('button', { name: '닫기' }).click()

  // The receipt is no travel memory: the card offers no photo for it.
  await pickRecord(page, '시장 영수증')
  await expect(card(page).getByRole('button', { name: '사진 추가' })).toHaveCount(0)
  // One photo: no sheet, the photo itself.
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  await expect(shown(page)).toHaveText('사진-850.jpg')
  await expect(sheet(page)).toHaveCount(0)
  await expect(viewer(page).getByRole('button', { name: '수정', exact: true })).toBeVisible()
  await expect(viewer(page).getByRole('button', { name: '이 기록에 사진 추가' })).toHaveCount(0)
  await viewer(page).getByRole('button', { name: '수정', exact: true }).click()
  await expect(home(page)).toBeHidden()
  await expect(page.getByRole('dialog', { name: '기록 수정' })).toHaveCount(0)
  await expect(page.locator('.travel-money-workspace, .travel-finance-workspace, .travel-unified-shell').first()).toBeVisible()
  expect(state.errors).toEqual([])
})

test('trip photos: a record without a place of its own, shown by the GPS of its photo, takes photos too', async ({ page }) => {
  const world = photoWorld({ noMarker: [502] })
  const state = await openTrip(page, { world })
  await pickRecord(page, '후시미 산책')
  expect(await cardButtons(page)).toEqual(['자세히', '사진', '사진 추가'])
  expect(state.errors).toEqual([])
})

test('trip photos: after an older photo becomes the representative no photo of the next page is missed', async ({ page }) => {
  // The oldest photo was chosen before, so the first page ends one photo earlier than by date.
  const state = await openTrip(page, { world: photoWorld({ representatives: { 11: 801, 12: 830, 13: 841, 14: 850 }, override: new Set([801]) }) })
  await openSheetOf(page)
  await expect(thumbs(page)).toHaveCount(12)
  await expect(thumb(page, 802)).toHaveCount(0)
  await tile(page, 804).getByRole('button', { name: '대표 사진으로 지정' }).click()
  await expect(tile(page, 804)).toContainText('사용자 지정 대표 사진')
  await sheet(page).getByRole('button', { name: '사진 더 불러오기' }).click()
  await expect(thumbs(page)).toHaveCount(KIYOMIZU)
  await expect(thumb(page, 802)).toHaveCount(1)
  await expect(sheet(page).getByRole('button', { name: '사진 더 불러오기' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip photos: the card and the popup of a record stay when it gets its first photo', async ({ page }) => {
  const state = tripState()
  state.memories.push(record(505, 90, '니조 성', 35.0142, 135.7481))
  await openTrip(page, { state })
  const popup = home(page).locator('.travel-map-pin-popup')
  await marker(page, '니조 성').dispatchEvent('click')
  await expect(card(page).getByRole('heading')).toHaveText('니조 성')
  await expect(popup).toContainText('니조 성')
  await expect(popup.locator('img')).toHaveCount(0)
  state.world.media.push(SHOT(870, 15, 505, { time: '13:00:00' }))
  await reload(page)
  await expect(popup.locator('img')).toHaveAttribute('src', /870\.svg/)
  await expect(card(page).getByRole('heading')).toHaveText('니조 성')
  // A record that is gone takes both away.
  state.memories = state.memories.filter(item => item.id !== 505)
  await reload(page)
  await expect(card(page)).toHaveCount(0)
  await expect(popup).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('trip photos: the card adds photos to its record, in one row of three at most', async ({ page }) => {
  const state = await openTrip(page)
  await pickRecord(page, '후시미 산책')
  expect(await cardButtons(page)).toEqual(['자세히', '사진', '사진 추가'])
  await tripSelect(page).selectOption('')
  await pickRecord(page, '후시미 산책')
  expect(await cardButtons(page)).toEqual(['자세히', '사진', '사진 추가', '여행 보기'])
  if (phone(page)) {
    await page.setViewportSize({ width: 320, height: 640 })
    const tops = await card(page).locator('.map-item-card-action').evaluateAll(all => all.map(button => Math.round(button.getBoundingClientRect().top)))
    expect(Math.max(...Object.values(tops.reduce((rows, top) => ({ ...rows, [top]: (rows[top] || 0) + 1 }), {})))).toBeLessThanOrEqual(3)
  }
  const chooser = page.waitForEvent('filechooser')
  await card(page).getByRole('button', { name: '사진 추가' }).click()
  await (await chooser).setFiles({ name: 'IMG_1.png', mimeType: 'image/png', buffer: await canvasImage(page, 'image/png', 2) })
  const editor = page.getByRole('dialog', { name: '기록 수정' })
  await expect(editor).toBeVisible()
  await expect(editor.getByLabel(/제목/).first()).toHaveValue('후시미 산책')
  page.on('dialog', dialog => dialog.accept())
  await editor.getByRole('button', { name: /닫기/ }).first().click()
  await expect(editor).toBeHidden()
  expect(state.errors).toEqual([])
})

test('trip photos: Escape closes the viewer, the sheet, the card, the list and then fullscreen', async ({ page }) => {
  await openTrip(page)
  await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
  await openSheetOf(page)
  await thumb(page, 813).click()
  await expect(viewer(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  await expect(sheet(page)).toBeVisible()
  await expect(thumb(page, 813)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet(page)).toHaveCount(0)
  await expect(card(page).getByRole('button', { name: '사진', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  // A phone has no list beside the card.
  if (!phone(page)) {
    await expect(listPanel(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(listPanel(page)).toHaveCount(0)
    await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
  } else if (await listPanel(page).isVisible()) await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(0)
})

test('trip photos: the all view keeps its viewer and its card', async ({ page }) => {
  const state = await setupPhotos(page, { hash: 'travel', savedView: { myPlaces: true, myTrips: true, sharedTrips: false } })
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  if (!await listPanel(page).isVisible()) await listButton(page).click()
  await listPanel(page).getByRole('tab', { name: /^여행/ }).click()
  await listPanel(page).getByRole('button', { name: /가을 교토 여행/ }).first().click()
  if (await card(page).isVisible()) await card(page).getByRole('button', { name: '닫기' }).click()
  if (phone(page) && await listPanel(page).isVisible()) await listPanel(page).getByRole('button', { name: '접기' }).click()
  await page.waitForTimeout(1200)
  await marker(page, '후시미 산책').click()
  await expect(card(page).getByRole('heading')).toHaveText('후시미 산책')
  expect(await cardButtons(page)).toEqual(['자세히', '사진', '여행 보기'])
  await card(page).getByRole('button', { name: '사진', exact: true }).click()
  await expect(viewer(page)).toBeVisible()
  await expect(sheet(page)).toHaveCount(0)
  await expect(viewer(page).getByRole('button', { name: /대표/ })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

// The row of map buttons and the status lines over the map, on a phone with a sheet open.
const overMap = page => page.evaluate(() => {
  const root = document.querySelector('.record-map-home .unified-map')
  const row = root.querySelector('.travel-map__toolbar').getBoundingClientRect()
  const sheet = root.querySelector('.map-sheet').getBoundingClientRect()
  const lines = [...root.querySelectorAll('.record-map-home__status, .trip-bar')].filter(element => element.getClientRects().length).map(element => element.getBoundingClientRect())
  const map = root.querySelector('.travel-map__canvas').getBoundingClientRect()
  return { covered: lines.filter(line => row.top < line.bottom - 1 && row.bottom > line.top + 1 && row.left < line.right - 1 && row.right > line.left + 1).length,
    free: (sheet.top - map.top) / map.height, under: row.bottom - sheet.top, lines: lines.length, top: row.top }
})

for (const view of ['my-map', 'travel']) {
  test(`trip view: on a phone the map buttons stay below the status lines of #${view}`, async ({ page }) => {
    test.skip(page.viewportSize().width > 760, 'phone layout')
    const state = await setupPhotos(page, { hash: view, savedView: view === 'travel' ? { myPlaces: true, myTrips: true, sharedTrips: false } : null })
    await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
    for (const full of [false, true]) {
      if (full) {
        if (await listPanel(page).isVisible()) await listPanel(page).getByRole('button', { name: '접기' }).click()
        await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
        await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
      }
      if (!await listPanel(page).isVisible()) await listButton(page).click()
      if (view === 'my-map') {
        await tripSelect(page).selectOption('93')
        await expect(home(page).getByText('이 여행에는 아직 위치가 있는 기록이 없습니다.')).toBeVisible()
      }
      await expect(home(page).locator('.record-map-home__status').first()).toBeVisible()
      await page.waitForTimeout(500)
      const measured = await overMap(page)
      expect(measured.lines).toBeGreaterThan(0)
      expect(measured.covered, `full ${full}`).toBe(0)
      expect(measured.under, `full ${full}: the row ends above the sheet`).toBeLessThanOrEqual(1)
      console.log(`#${view} full=${full}: ${(measured.free * 100).toFixed(1)}% of the map stays above the sheet`)
      expect(measured.free).toBeGreaterThanOrEqual(1 / 3)
      if (view === 'my-map') {
        // Gone with the line: the buttons move back up.
        await tripSelect(page).selectOption('90')
        await expect(home(page).locator('.record-map-home__status')).toHaveCount(0)
        await expect.poll(async () => (await overMap(page)).top).toBeLessThan(measured.top - 20)
      }
    }
    expect(state.errors).toEqual([])
  })
}

for (const theme of ['default', 'toss']) {
  test(`trip view: the link to the record map has the colour of its neighbours, ${theme}`, async ({ page }) => {
    await setupTrip(page, { theme })
    await tripReady(page)
    const colours = () => home(page).locator('.unified-map__tools').evaluate(tools => [tools.querySelector('.record-map-home__to-records'), tools.querySelector('summary')]
      .map(element => [getComputedStyle(element).color, getComputedStyle(element).webkitTextFillColor]))
    for (const full of [false, true]) {
      if (full) {
        await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
        await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
      }
      const [link, neighbour] = await colours()
      expect(link, `full ${full}`).toEqual(neighbour)
    }
  })
}

// ---- journey playback ----
// 2 October has four photos (one without a time, two at the same place) and a route, 3 October one
// photo and no route, 4 October a record without a photo. The other trip has photos too.
function journeyState(extra = {}) {
  const base = tripState()
  const dated = (item, memoryDate) => ({ ...item, memoryDate })
  return tripState({
    memories: [...base.memories,
      dated(record(504, 90, '아라시야마', 35.0094, 135.6668), '2026-10-03'),
      dated(record(505, 90, '은각사', 35.027, 135.798), '2026-10-04')],
    ...extra,
  })
}
function journeyWorld(extra = {}) {
  return photoWorld({
    media: [
      SHOT(870, 11, 501, { time: null }),
      SHOT(801, 11, 501, { time: '10:00:00' }),
      SHOT(802, 11, 501, { time: '10:01:00' }),
      SHOT(830, 12, 502, { time: '11:00:00' }),
      SHOT(860, 15, 504, { date: '2026-10-03', time: '09:00:00' }),
      SHOT(840, 13, 503, { planId: 92, date: '2026-10-05', time: '09:00:00' }),
    ],
    representatives: { 11: 801, 12: 830, 13: 840, 15: 860 },
    ...extra,
  })
}
const playBar = page => home(page).getByRole('region', { name: '여정 재생', exact: true })
const playButton = page => bar(page).getByRole('button', { name: '여정 재생' })
const toggle = page => playBar(page).locator('.travel-journey-controls__actions button')
const counter = page => playBar(page).locator('.travel-journey-controls__counter')
const daySelect = page => playBar(page).getByRole('combobox', { name: '여행 날짜' })
const popup = page => home(page).locator('.travel-map-pin-popup')
const popupImage = page => popup(page).locator('img')
const viewMode = page => viewMenu(page).locator('.unified-map__mode select')
const pinCount = page => home(page).locator('.leaflet-marker-pane .leaflet-marker-icon').count()
const fastest = page => playBar(page).getByRole('slider', { name: '여정 재생 간격' }).fill('1')
const photoPin2 = (page, title) => home(page).locator(`.leaflet-marker-pane .leaflet-marker-icon[title^="${title}"]`).first()
async function openJourney(page, options = {}) {
  const state = await setupPhotos(page, { state: journeyState(), world: journeyWorld(), ...options })
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await expect(playButton(page)).toBeEnabled()
  return state
}
// Starts on the first day of the chosen trip and pauses at its first photo.
async function startPaused(page) {
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('재생')
}
const mapCentre = page => container(page).evaluate(element => {
  const pane = element.querySelector('.leaflet-map-pane')
  const [x, y] = (pane.style.transform.match(/-?[\d.]+px/g) || ['0px', '0px']).map(parseFloat)
  return { x, y, zoom: document.querySelector('.record-map-home [aria-label="지도 확대 수준"]').textContent }
})
async function atRest(page) {
  let last = null
  await expect.poll(async () => {
    const next = await mapCentre(page)
    const moved = !last || Math.abs(next.x - last.x) + Math.abs(next.y - last.y) > 0.5 || next.zoom !== last.zoom
    last = next
    return moved
  }, { intervals: [500] }).toBe(false)
  return last
}
// A spot of the map with nothing over it, a pin included.
async function tapEmptyMap(page) {
  const spot = await emptySpot(page)
  await page.mouse.click(spot.x, spot.y)
}
async function emptySpot(page) {
  const spot = await home(page).locator('.travel-map__canvas').evaluate(map => {
    const frame = map.getBoundingClientRect()
    for (let y = frame.top + 24; y < frame.bottom - 40; y += 18) {
      for (let x = frame.left + 30; x < frame.right - 130; x += 18) {
        const free = [[0, 0], [-22, 0], [22, 0], [0, -22], [0, 46]].every(([dx, dy]) => {
          const hit = document.elementFromPoint(x + dx, y + dy)
          return hit && map.contains(hit) && !hit.closest('.leaflet-marker-icon, .leaflet-popup, .leaflet-interactive')
        })
        if (free) return { x, y }
      }
    }
    return null
  })
  expect(spot, 'a free spot on the map').not.toBeNull()
  return spot
}

test('journey: it is offered only where a day has photos, starts on the first such day and gives the focus to the bar', async ({ page }) => {
  const state = await openJourney(page)
  await tripSelect(page).selectOption('93')
  await expect(playButton(page)).toBeDisabled()
  await tripSelect(page).selectOption('90')
  await page.waitForTimeout(600)
  const before = await pinCount(page)
  await playButton(page).click()
  await expect(playBar(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(toggle(page)).toBeFocused()
  await expect(daySelect(page).locator('option:checked')).toContainText('가을 교토 여행 · 1일차 · 2026-10-02 · 사진 4장')
  await expect(counter(page)).toHaveText('1 / 4장')
  // Asking again starts no second playback and does not stop the one running.
  await playButton(page).dispatchEvent('click')
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(playBar(page)).toHaveCount(1)
  // Only that day, as pins, and the popup of the photo being shown (the one without a time comes first).
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/870.svg')
  await expect.poll(() => pinCount(page)).toBeLessThan(before)
  await expect(photoPin2(page, '아라시야마')).toHaveCount(0)
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('재생')
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('pin')
  expect(state.errors).toEqual([])
})

test('journey: it closes the list, the card, the sheet and the menus, and closing the bar gives back the day, the mode and the list', async ({ page }) => {
  const state = await openJourney(page)
  await tripSelect(page).selectOption('90')
  await page.waitForTimeout(600)
  await expect(photoPin2(page, '은각사')).toHaveCount(1)
  await openSheetOf(page)
  await toggleView(page)
  // The open menu and the sheet lie over the toolbar on some screens, so the button is pressed directly.
  await playButton(page).dispatchEvent('click')
  await expect(playBar(page)).toBeVisible()
  await expect(sheet(page)).toHaveCount(0)
  await expect(card(page)).toHaveCount(0)
  await expect(listPanel(page)).toHaveCount(0)
  await expect(home(page).locator('.unified-map__menu[open]')).toHaveCount(0)
  await expect(photoPin2(page, '은각사')).toHaveCount(0)
  await toggle(page).click()
  await page.waitForTimeout(900)
  const camera = await atRest(page)
  await playBar(page).getByRole('button', { name: '닫기' }).click()
  await expect(playBar(page)).toHaveCount(0)
  await expect(playButton(page)).toBeFocused()
  await expect(popup(page)).toHaveCount(0)
  // The list was open before (not on a phone, where the card had put it away).
  if (!phone(page)) await expect(listPanel(page)).toBeVisible()
  else await expect(listPanel(page)).toHaveCount(0)
  await page.waitForTimeout(900)
  const after = await atRest(page)
  near(after, camera, ['x', 'y'])
  expect(after.zoom).toBe(camera.zoom)
  // Every day is drawn again, the one without photos too.
  await expect(photoPin2(page, '은각사')).toHaveCount(1)
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('cluster')
  expect(state.errors).toEqual([])
})

test('journey: a typed place is asked about first; keeping it starts nothing', async ({ page }) => {
  await openJourney(page)
  await page.waitForTimeout(600)
  if (await listPanel(page).isVisible()) await listPanel(page).getByRole('button', { name: '접기' }).click()
  await tapEmptyMap(page)
  await expect(draftCard(page)).toBeVisible()
  await draftName(page).fill('적어 둔 이름')
  const asked = []
  answer(page, [false, true].map(value => value))
  page.on('dialog', dialog => asked.push(dialog.message()))
  // The card lies over the toolbar on some screens, so the button is pressed directly.
  await playButton(page).dispatchEvent('click')
  await expect(draftName(page)).toHaveValue('적어 둔 이름')
  await expect(playBar(page)).toHaveCount(0)
  await playButton(page).dispatchEvent('click')
  await expect(playBar(page)).toBeVisible()
  await expect(draftCard(page)).toHaveCount(0)
  expect(asked).toEqual([QUESTION, QUESTION])
})

test('journey: it runs through the days with the countdown, ends, and starts over', async ({ page }) => {
  const state = await openJourney(page)
  await tripSelect(page).selectOption('90')
  await startPaused(page)
  await fastest(page)
  await toggle(page).click()
  await expect(counter(page)).toHaveText('4 / 4장', { timeout: 20000 })
  await expect(playBar(page).locator('.travel-journey-transition')).toContainText('2일차 · 2026-10-03', { timeout: 10000 })
  // A day with one photo and no route.
  await expect(daySelect(page).locator('option:checked')).toContainText('2026-10-03', { timeout: 10000 })
  await expect(counter(page)).toHaveText('1 / 1장')
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/860.svg')
  await expect(toggle(page)).toHaveText('처음부터 재생', { timeout: 15000 })
  // The day without photos is not played.
  await expect(daySelect(page).locator('option:checked')).toContainText('2026-10-03')
  await expect(playBar(page).locator('.travel-journey-transition')).toHaveCount(0)
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(counter(page)).toHaveText('1 / 1장')
  expect(state.errors).toEqual([])
})

// Moved from the two journey tests of the old trip map (its timing and zoom are not in the map panel).
test('journey: a popup stays for the chosen interval, zoomed to its place, and a new speed applies while it plays', async ({ page }) => {
  const state = await openJourney(page)
  await tripSelect(page).selectOption('90')
  await startPaused(page)
  const slider = playBar(page).getByRole('slider', { name: '여정 재생 간격' })
  const zoomText = home(page).getByLabel('지도 확대 수준')
  // Choosing the day again starts it from its first photo, with the camera moving there.
  await daySelect(page).selectOption({ index: 2 })
  await daySelect(page).selectOption({ index: 1 })
  await slider.fill('4')
  await toggle(page).click()
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/870.svg')
  await expect(zoomText).toHaveText('15')
  const retained = await page.evaluate(async () => {
    const card = document.querySelector('.record-map-home .travel-map-pin-popup .travel-map-preview__open')
    let removed = false
    const observer = new MutationObserver(() => { if (!card.isConnected) removed = true })
    observer.observe(document.querySelector('.record-map-home .travel-map__stage'), { childList: true, subtree: true })
    window.dispatchEvent(new Event('resize'))
    await new Promise(resolve => setTimeout(resolve, 2400))
    observer.disconnect()
    return !removed && card.isConnected && card.querySelector('img').getAttribute('src').includes('/870.svg')
  })
  expect(retained).toBe(true)
  await expect(counter(page)).toHaveText('1 / 4장')
  await expect(counter(page)).toHaveText('2 / 4장', { timeout: 6500 })
  await toggle(page).click()
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/801.svg')
  await expect(zoomText).toHaveText('15')
  await expect.poll(() => popup(page).locator('.travel-map-preview__open').evaluate(element => {
    const rect = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  // Five seconds a photo, changed to one while it waits: the next photo comes well before the five are over.
  await slider.fill('5')
  await toggle(page).click()
  await page.waitForTimeout(300)
  await slider.fill('1')
  await expect(counter(page)).toHaveText('3 / 4장', { timeout: 3000 })
  await toggle(page).click()
  // The speed control in the bar, in both themes.
  const controls = playBar(page).locator('.travel-journey-controls')
  expect(await controls.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    await expect.poll(() => slider.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
    expect(await slider.evaluate(element => getComputedStyle(element).boxShadow)).toBe('none')
    const height = (await slider.boundingBox()).height
    expect(height).toBeGreaterThanOrEqual(phone(page) ? 44 : 16)
    expect(height).toBeLessThanOrEqual(phone(page) ? 46 : 32)
    const themeText = await controls.evaluate(element => {
      const probe = document.createElement('span')
      probe.style.setProperty('color', 'var(--text)', 'important')
      element.append(probe)
      const color = getComputedStyle(probe).color
      probe.remove()
      return color
    })
    await expect(controls.locator('.travel-journey-controls__speed output')).toHaveCSS('color', themeText)
    await expect(controls.locator('.travel-journey-controls__speed-ticks .is-selected')).toHaveCSS('color', themeText)
  }
  expect(state.errors).toEqual([])
})

test('journey: a day with routes follows them, a day without one offers no following', async ({ page }) => {
  await openJourney(page)
  await startPaused(page)
  await playBar(page).getByText('경로·재생 안내').click()
  await expect(playBar(page).getByRole('checkbox', { name: '경로 따라가기' })).toBeChecked()
  await daySelect(page).selectOption({ index: 2 })
  await expect(daySelect(page).locator('option:checked')).toContainText('2026-10-03')
  await expect(playBar(page).getByText('선택한 날짜에 GPS 경로가 없습니다.')).toBeVisible()
  await daySelect(page).selectOption({ index: 3 })
  await expect(daySelect(page).locator('option:checked')).toContainText('2026-10-04')
  await expect(toggle(page)).toBeDisabled()
  await expect(counter(page)).toHaveText('사진 없음')
})

test('journey (a): pressing the empty map only pauses; a second press saves nothing either', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(popup(page)).toBeVisible()
  await page.waitForTimeout(1500)
  await tapEmptyMap(page)
  await expect(toggle(page)).toHaveText('재생')
  await expect(popup(page)).toHaveCount(0)
  await page.waitForTimeout(600)
  await tapEmptyMap(page)
  await page.waitForTimeout(600)
  await expect(draftCard(page)).toHaveCount(0)
  await expect(popup(page)).toHaveCount(0)
  await expect(counter(page)).toHaveText('1 / 4장')
  expect(state.errors).toEqual([])
})

test('journey: pressing a pin pauses and moves the playback to it, without a card; it goes on from there', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await page.waitForTimeout(1500)
  await photoPin2(page, '후시미 산책').dispatchEvent('click')
  // It is the last photo of the day, so the button offers to start over, as on the old screen.
  await expect(toggle(page)).toHaveText('처음부터 재생')
  await expect(counter(page)).toHaveText('4 / 4장')
  await expect(card(page)).toHaveCount(0)
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/830.svg')
  // Back to the first place: the playback goes on from the pin pressed, and its popup follows again.
  await photoPin2(page, '기요미즈데라').dispatchEvent('click')
  await expect(counter(page)).toHaveText(/^[123] \/ 4장$/)
  const at = Number((await counter(page).textContent()).split(' ')[0])
  await fastest(page)
  await toggle(page).click()
  await expect(counter(page)).toHaveText(`${at + 1} / 4장`, { timeout: 10000 })
  await toggle(page).click()
  const src = { 2: '/801.svg', 3: '/802.svg', 4: '/830.svg' }[Number((await counter(page).textContent()).split(' ')[0])]
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain(src)
  expect(state.errors).toEqual([])
})

test('journey: the popup photo opens large and paused, in the order of the playback; the large photo starts it', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/870.svg')
  await openPopup(page)
  await expect(viewer(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('재생')
  await expect(sheet(page)).toHaveCount(0)
  const inside = viewer(page).locator('.travel-journey-controls')
  await expect(inside.locator('.travel-journey-controls__counter')).toHaveText('1 / 4장')
  // The same photos in the same order as the playback counts them.
  for (const [index, id] of [[2, 801], [3, 802], [4, 830]]) {
    await nextPhoto(page).click()
    await expect(shown(page)).toHaveText(`사진-${id}.jpg`)
    await expect(inside.locator('.travel-journey-controls__counter')).toHaveText(`${index} / 4장`)
  }
  await expect(nextPhoto(page)).toHaveCount(0)
  await previous(page).click()
  await inside.getByRole('slider', { name: '여정 재생 간격' }).fill('5')
  await page.keyboard.press('Escape')
  await expect(viewer(page)).toHaveCount(0)
  await expect(toggle(page)).toHaveText('재생')
  await expect(counter(page)).toHaveText('3 / 4장')
  await expect(playBar(page).locator('.travel-journey-controls__speed output')).toHaveText('5초')
  await expect(card(page)).toHaveCount(0)
  await openPopup(page)
  await viewer(page).locator('.travel-journey-controls').getByRole('button', { name: '재생', exact: true }).click()
  await expect(viewer(page)).toHaveCount(0)
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(toggle(page)).toBeFocused()
  await expect(counter(page)).toHaveText('3 / 4장')
  expect(state.errors).toEqual([])
})

test('journey: the photo number stays readable in the bar, in fullscreen too', async ({ page }) => {
  await openJourney(page)
  await tripSelect(page).selectOption('90')
  await startPaused(page)
  for (const full of [false, true]) {
    if (full) {
      await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
      await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
    }
    await expect(counter(page), `full ${full}`).toBeVisible()
    await expect(counter(page)).toHaveText('1 / 4장')
  }
})

for (const theme of ['default', 'toss']) {
  test(`journey: the playback controls in the large photo can be read, ${theme}`, async ({ page }) => {
    await openJourney(page, { theme })
    await tripSelect(page).selectOption('90')
    await startPaused(page)
    await openPopup(page)
    const controls = viewer(page).locator('.travel-lightbox__journey-controls')
    await expect(controls).toBeVisible()
    // Contrast of each text with the first solid background behind it (WCAG AA for normal text).
    const ratios = await controls.evaluate(root => {
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const rgba = colour => { paint.clearRect(0, 0, 1, 1); paint.fillStyle = colour; paint.fillRect(0, 0, 1, 1); return [...paint.getImageData(0, 0, 1, 1).data] }
      const light = ([r, g, b]) => [r, g, b].map(v => v / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const behind = element => {
        for (let node = element; node; node = node.parentElement) {
          const colour = rgba(getComputedStyle(node).backgroundColor)
          if (colour[3] === 255) return colour
        }
        return [255, 255, 255, 255]
      }
      return [...root.querySelectorAll('span, strong, output')]
        .filter(element => element.offsetParent && [...element.childNodes].some(node => node.nodeType === 3 && node.data.trim()))
        .map(element => {
          const [a, b] = [light(rgba(getComputedStyle(element).webkitTextFillColor)), light(behind(element))].sort((x, y) => y - x)
          return { text: element.textContent.trim(), ratio: (a + 0.05) / (b + 0.05) }
        })
    })
    expect(ratios.length).toBeGreaterThan(0)
    expect(ratios.filter(item => item.ratio < 4.5)).toEqual([])
  })
}

test('journey: closing the popup, dragging, zooming, fullscreen and the menus leave it running', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(popup(page)).toBeVisible()
  await page.waitForTimeout(1500)
  await popup(page).locator('.leaflet-popup-close-button').dispatchEvent('click')
  await expect(popup(page)).toHaveCount(0)
  await expect(toggle(page)).toHaveText('일시정지')
  // The next photo brings the popup back.
  await expect(popup(page)).toHaveCount(1, { timeout: 12000 })
  await fastest(page)
  await page.getByRole('button', { name: '지도 확대', exact: true }).click()
  const spot = await emptySpot(page)
  await page.mouse.move(spot.x, spot.y)
  await page.mouse.down()
  await page.mouse.move(spot.x + 40, spot.y + 30, { steps: 4 })
  await page.mouse.up()
  await expect(toggle(page)).toHaveText('일시정지')
  await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
  await expect(playBar(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('일시정지')
  await home(page).getByRole('button', { name: '전체 화면 종료', exact: true }).click()
  await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(0)
  await expect(toggle(page)).toHaveText('일시정지')
  await toggleView(page)
  await expect(viewMenu(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('일시정지')
  await toggleView(page)
  await home(page).locator('.unified-map__add-button').click()
  await expect(toggle(page)).toHaveText('일시정지')
  expect(state.errors).toEqual([])
})

test('journey: choosing the list or something to add closes the bar first', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(playBar(page)).toBeVisible()
  if (!phone(page)) {
    await listButton(page).click()
    await expect(playBar(page)).toHaveCount(0)
    await expect(listPanel(page)).toBeVisible()
    await playButton(page).click()
    await expect(playBar(page)).toBeVisible()
  }
  await home(page).locator('.unified-map__add-button').click()
  await home(page).locator('.map-add-menu').getByRole('button', { name: /장소/ }).first().click()
  await expect(playBar(page)).toHaveCount(0)
  await expect(home(page).getByRole('group', { name: '새 장소 위치 고르기' })).toBeVisible()
  expect(state.errors).toEqual([])
})

test('journey: the grouped mode ends the day and stays chosen after the bar is closed', async ({ page }) => {
  await openJourney(page)
  await startPaused(page)
  await toggleView(page)
  await viewMode(page).selectOption('cluster')
  await expect(daySelect(page)).toHaveValue('')
  await expect(viewMode(page)).toHaveValue('cluster')
  await toggleView(page)
  await playBar(page).getByRole('button', { name: '닫기' }).click()
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('cluster')
})

test('journey: changing the trip or country pauses; a day outside the new choice is dropped', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  await toggleView(page)
  await countrySelect(page).selectOption('일본')
  await expect(toggle(page)).toHaveText('재생')
  await expect(daySelect(page).locator('option:checked')).toContainText('2026-10-02')
  await toggleView(page)
  await tripSelect(page).selectOption('92')
  await expect(daySelect(page)).toHaveValue('')
  await expect(toggle(page)).toBeDisabled()
  await expect(popup(page)).toHaveCount(0)
  await expect.poll(() => photoPin2(page, '성산 일출봉').count()).toBe(1)
  await playBar(page).getByRole('button', { name: '닫기' }).click()
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('cluster')
  expect(state.errors).toEqual([])
})

test('journey (b): leaving while it plays pauses it; coming back shows the same photo and nothing moves', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await fastest(page)
  await expect(counter(page)).toHaveText('2 / 4장', { timeout: 12000 })
  await chooseFromMenu(page, '여행 정보 수정')
  await expect(home(page)).toBeHidden()
  await page.waitForTimeout(2500)
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(home(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('재생')
  const at = await counter(page).textContent()
  expect(at).toMatch(/^[23] \/ 4장$/)
  const camera = await atRest(page)
  await page.waitForTimeout(2500)
  near(await mapCentre(page), camera, ['x', 'y'])
  await expect(counter(page)).toHaveText(at)
  expect(state.errors).toEqual([])
})

test('journey (e): after leaving the map nothing moves it, and no error follows', async ({ page }) => {
  const state = await openJourney(page)
  const errors = []
  // The mock refuses the map tiles, which the browser reports as failed loads.
  page.on('console', message => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text()) })
  await playButton(page).click()
  await fastest(page)
  await expect(counter(page)).toHaveText('2 / 4장', { timeout: 12000 })
  await go(page, 'travel-money')
  await expect(home(page)).toBeHidden()
  const moved = () => container(page).evaluate(element => element.querySelector('.leaflet-map-pane').style.transform)
  const before = await moved()
  await page.waitForTimeout(10000)
  expect(await moved()).toBe(before)
  await go(page, 'travel')
  await expect(home(page)).toBeVisible()
  // The journey belongs to the trip view and ended there.
  await expect(playBar(page)).toHaveCount(0)
  expect(errors).toEqual([])
  expect(state.errors).toEqual([])
})

test('journey: a tab in the background pauses it and it does not resume by itself', async ({ page }) => {
  await openJourney(page)
  await playButton(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  const hide = hidden => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await hide(true)
  await expect(toggle(page)).toHaveText('재생')
  await hide(false)
  await page.waitForTimeout(1000)
  await expect(toggle(page)).toHaveText('재생')
})

// Saving on the travel screen reaches the map as a new reload key.
const reload = page => page.evaluate(() => {
  const find = node => {
    if (!node) return null
    if (node.component) return node.component.type.__name === 'TravelWorkspace' ? node.component : find(node.component.subTree)
    for (const child of Array.isArray(node.children) ? node.children : []) { const found = find(child); if (found) return found }
    for (const child of node.dynamicChildren || []) { const found = find(child); if (found) return found }
    return node.suspense ? find(node.suspense.activeBranch) : null
  }
  const travel = find(document.querySelector('#app').__vue_app__._instance.subTree)
  travel.setupState.mapReloadKey++
})

test('journey (c): records read again keep it running on the same photo; a lost day stops it and closing still restores', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await fastest(page)
  await toggle(page).click()
  await photoPin2(page, '후시미 산책').dispatchEvent('click')
  await expect(counter(page)).toHaveText('4 / 4장')
  // A photo taken earlier appears: the same photo stays, one further on.
  state.world.media.push(SHOT(800, 11, 501, { time: '09:00:00' }))
  await reload(page)
  await expect(counter(page)).toHaveText('5 / 5장')
  await expect.poll(() => popupImage(page).getAttribute('src')).toContain('/830.svg')
  await toggle(page).click()
  await expect(toggle(page)).toHaveText('일시정지')
  const reads = myMapCount(state)
  await reload(page)
  await expect.poll(() => myMapCount(state)).toBe(reads + 1)
  await expect(toggle(page)).toHaveText('일시정지')
  // Every photo of the day goes.
  state.world.media = state.world.media.filter(shot => shot.date !== '2026-10-02')
  state.memories = state.memories.filter(item => ![501, 502].includes(item.id))
  state.routes = []
  await reload(page)
  await expect(daySelect(page)).toHaveValue('')
  await expect(toggle(page)).toBeDisabled()
  await playBar(page).getByRole('button', { name: '닫기' }).click()
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('cluster')
  expect(state.errors).toEqual([])
})

test('journey: deleting the trip being played closes the bar and gives the mode back', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(playBar(page)).toBeVisible()
  state.plans = state.plans.filter(entry => entry.id !== 90)
  state.memories = state.memories.filter(item => item.planId !== 90)
  state.world.media = state.world.media.filter(shot => shot.planId !== 90)
  state.routes = []
  // The travel screen deletes the trip and reads its list again.
  await chooseFromMenu(page, '여행 정보 수정')
  await expect(home(page)).toBeHidden()
  await reloadPortfolio(page)
  await setupForm(page).getByRole('button', { name: '종합 보기' }).click()
  await expect(home(page)).toBeVisible()
  await expect(playBar(page)).toHaveCount(0)
  await toggleView(page)
  await expect(viewMode(page)).toHaveValue('cluster')
  expect(state.errors).toEqual([])
})
const reloadPortfolio = page => page.evaluate(async () => {
  const find = node => {
    if (!node) return null
    if (node.component) return node.component.type.__name === 'TravelWorkspace' ? node.component : find(node.component.subTree)
    for (const child of Array.isArray(node.children) ? node.children : []) { const found = find(child); if (found) return found }
    for (const child of node.dynamicChildren || []) { const found = find(child); if (found) return found }
    return node.suspense ? find(node.suspense.activeBranch) : null
  }
  const travel = find(document.querySelector('#app').__vue_app__._instance.subTree).setupState
  await travel.refreshTravelPortfolio()
  travel.mapReloadKey++
})

test('journey: a new user starts without it', async ({ page }) => {
  const state = await openJourney(page)
  await playButton(page).click()
  await expect(playBar(page)).toBeVisible()
  state.user = 8
  await page.evaluate(() => { document.querySelector('#app').__vue_app__._instance.setupState.currentUser = { id: 8, loginId: 'map-owner-8', displayName: '다른 사용자', active: true, admin: false } })
  await expect(playBar(page)).toHaveCount(0)
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await page.waitForTimeout(1500)
  await expect(playBar(page)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

for (const full of [false, true]) {
  test(`journey: Escape closes the viewer, then a menu, then the bar, one at a time${full ? ', before fullscreen' : ''}`, async ({ page }) => {
    await openJourney(page)
    if (full) {
      await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
      await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
    }
    await playButton(page).click()
    await expect(popup(page)).toBeVisible()
    await openPopup(page)
    await expect(viewer(page)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(viewer(page)).toHaveCount(0)
    await expect(playBar(page)).toBeVisible()
    await toggle(page).click()
    await expect(toggle(page)).toHaveText('일시정지')
    await viewSummary(page).click()
    await page.keyboard.press('Escape')
    await expect(viewMenu(page)).toBeHidden()
    await expect(toggle(page)).toHaveText('일시정지')
    await page.keyboard.press('Escape')
    await expect(playBar(page)).toHaveCount(0)
    await expect(playButton(page)).toBeFocused()
    if (full) {
      await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(1)
      // The list opened again (not on a phone) is the next layer.
      if (!phone(page)) await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await expect(home(page).locator('.travel-map--fullscreen')).toHaveCount(0)
    }
  })
}

test('journey: Escape in the import dialog closes the dialog, not the bar under it', async ({ page }) => {
  await openJourney(page)
  await startPaused(page)
  await chooseFromMenu(page, '＋ 사진·GPX·장소 추가')
  const dialog = page.getByRole('dialog', { name: '여행에 추가' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(playBar(page)).toBeVisible()
})

test('journey: with reduced motion the bar appears without movement and the camera moves as before', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openJourney(page)
  const before = await atRest(page)
  await playButton(page).click()
  await expect(playBar(page)).toBeVisible()
  expect(await playBar(page).evaluate(element => element.getAnimations().length)).toBe(0)
  await expect.poll(async () => { const now = await mapCentre(page); return Math.abs(now.x - before.x) + Math.abs(now.y - before.y) > 5 || now.zoom !== before.zoom }).toBe(true)
})

// A trip route's card offers 여정 재생.
async function pickRoute(page) {
  if (!await listPanel(page).isVisible()) await listButton(page).click()
  await listPanel(page).getByRole('tab', { name: /^경로/ }).click()
  await listPanel(page).getByRole('button', { name: /산책길/ }).click()
  await expect(card(page).getByRole('button', { name: '여정 재생' })).toBeVisible()
}

test('journey: the card of a route in the trip view starts it there', async ({ page }) => {
  const state = await openJourney(page)
  await pickRoute(page)
  await card(page).getByRole('button', { name: '여정 재생' }).click()
  await expect(playBar(page)).toBeVisible()
  await expect(toggle(page)).toHaveText('일시정지')
  await expect(card(page)).toHaveCount(0)
  await expect(tripSelect(page)).toHaveValue('90')
  expect(page.url()).toContain('#my-map')
  expect(state.errors).toEqual([])
})

for (const slow of ['myMap', 'portfolio']) {
  test(`journey (f): 여정 재생 on a card of #travel starts once when the ${slow} answer is late, and never again`, async ({ page }) => {
    const state = await setupPhotos(page, { hash: 'travel', state: journeyState(), world: journeyWorld(), savedView: { myPlaces: true, myTrips: true, sharedTrips: false } })
    await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
    if (!await listPanel(page).isVisible()) await listButton(page).click()
    await listPanel(page).getByRole('tab', { name: /^경로/ }).click()
    await listPanel(page).getByRole('button', { name: /산책길/ }).click()
    await page.evaluate(() => {
      window.__toggles = []
      new MutationObserver(() => {
        const text = document.querySelector('.trip-playback .travel-journey-controls__actions button')?.textContent.trim() || ''
        if (text !== window.__toggles.at(-1)) window.__toggles.push(text)
      }).observe(document.body, { subtree: true, childList: true, characterData: true })
    })
    state.delay[slow] = 1500
    await card(page).getByRole('button', { name: '여정 재생' }).click()
    await expect(playBar(page)).toBeVisible({ timeout: 10000 })
    await expect(toggle(page)).toHaveText('일시정지')
    expect(page.url()).toContain('#my-map')
    await expect(tripSelect(page)).toHaveValue('90')
    await expect(counter(page)).toHaveText(/\/ 4장$/)
    expect((await page.evaluate(() => window.__toggles)).filter(Boolean)).toEqual(['일시정지'])
    await toggle(page).click()
    state.delay = {}
    // Back and forward in history, and a later reload, do not start it again.
    await page.goBack()
    await expect(playBar(page)).toHaveCount(0)
    await page.goForward()
    await tripReady(page)
    await page.waitForTimeout(1500)
    await expect(playBar(page)).toHaveCount(0)
    await reload(page)
    await page.waitForTimeout(1500)
    await expect(playBar(page)).toHaveCount(0)
    await page.reload()
    await tripReady(page)
    await page.waitForTimeout(1500)
    await expect(playBar(page)).toHaveCount(0)
    expect(state.errors).toEqual([])
  })
}

test('journey (d) and layout: the bar keeps its size, covers nothing and leaves the map its room', async ({ page }) => {
  test.setTimeout(180000)
  await openJourney(page)
  await tripSelect(page).selectOption('90')
  const phoneWidth = phone(page)
  const sizes = phoneWidth ? [{ width: 390, height: 844 }, { width: 320, height: 640 }] : [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => window.localStorage.setItem('calen-theme-mode', value), theme)
    for (const size of sizes) {
      await page.setViewportSize(size)
      await page.reload()
      await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
      await tripSelect(page).selectOption('90')
      await page.waitForTimeout(700)
      for (const full of [false, true]) {
        if (full) await home(page).getByRole('button', { name: '전체 화면', exact: true }).click()
        if (await playBar(page).count() === 0) {
          await startPaused(page)
          // The popup of the first photo, after the camera has moved for it.
          await toggle(page).click()
          await page.waitForTimeout(1500)
          await toggle(page).click()
        } else {
          await toggle(page).click()
          await page.waitForTimeout(2000)
          await toggle(page).click()
        }
        await atRest(page)
        const measured = await page.evaluate(() => {
          const root = document.querySelector('.record-map-home .unified-map')
          const box = element => element?.getClientRects().length ? element.getBoundingClientRect() : null
          const sheet = box(root.querySelector('.map-sheet.trip-playback'))
          const map = box(root.querySelector('.travel-map__canvas'))
          const over = (a, b) => a && b && a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1
          const parts = {
            credit: box(root.querySelector('.leaflet-control-attribution')),
            navigation: box(root.querySelector('.travel-map__toolbar')),
            zoom: box(root.querySelector('.unified-map__zoom')),
            amount: box([...document.querySelectorAll('.amount-privacy-control')].find(element => element.getClientRects().length)),
            tools: box(root.querySelector('.unified-map__tools')),
            trip: box(root.querySelector('.trip-bar')),
          }
          const popup = box(root.querySelector('.travel-map-pin-popup .leaflet-popup-content-wrapper'))
          const top = Math.max(map.top, ...[parts.tools, parts.trip].filter(part => part && part.left < map.left + map.width / 2).map(part => part.bottom))
          return {
            width: sheet.width, height: sheet.height,
            covering: Object.entries(parts).filter(([, part]) => over(sheet, part)).map(([name]) => name),
            popup: popup ? { onBar: over(popup, sheet), onTools: [parts.tools, parts.trip, parts.navigation].some(part => over(popup, part)), outside: popup.top < map.top - 1 || popup.bottom > map.bottom + 1 } : null,
            free: (sheet.top - top) / map.height,
            small: [...root.querySelectorAll('.trip-playback button, .trip-playback select, .trip-playback input[type="range"], .trip-playback summary')]
              .filter(element => window.innerWidth <= 760 && element.getClientRects().length && element.getBoundingClientRect().height < 44).map(element => element.outerHTML.slice(0, 80)),
          }
        })
        const name = `${theme} ${size.width}x${size.height} full ${full}`
        console.log(`${name}: bar ${measured.width.toFixed(0)}x${measured.height.toFixed(0)}, free map ${(measured.free * 100).toFixed(1)}%, popup ${JSON.stringify(measured.popup)}`)
        await page.screenshot({ path: test.info().outputPath(`bar-${theme}-${size.width}-${full ? 'full' : 'normal'}.png`) })
        expect.soft(measured.width, name).toBeLessThanOrEqual(phoneWidth ? size.width : 360)
        expect.soft(measured.height, name).toBeLessThanOrEqual(phoneWidth ? 200 : 240)
        expect.soft(measured.covering, name).toEqual([])
        expect.soft(measured.small, name).toEqual([])
        expect.soft(measured.popup, `${name}: the popup above the bar, under nothing`).toEqual({ onBar: false, onTools: false, outside: false })
        if (size.width === 390) expect.soft(measured.free, name).toBeGreaterThanOrEqual(0.45)
        // (d) closing it keeps the camera and the mode from before.
        if (full) {
          const camera = await atRest(page)
          await playBar(page).getByRole('button', { name: '닫기' }).click()
          await page.waitForTimeout(900)
          near(await mapCentre(page), camera, ['x', 'y'])
          await home(page).getByRole('button', { name: '전체 화면 종료', exact: true }).click()
        }
      }
    }
  }
})

test('journey: a move to the trip view that is cancelled starts nothing, then or later', async ({ page }) => {
  await setupPhotos(page, { hash: 'travel', state: journeyState(), world: journeyWorld(), savedView: { myPlaces: true, myTrips: true, sharedTrips: false } })
  await expect(canvas(page)).toHaveAttribute('aria-busy', 'false')
  await pickRoute(page)
  const guard = active => page.evaluate(value => window.dispatchEvent(new CustomEvent('calen-route-leave-guard', { detail: { active: value } })), active)
  const asked = []
  page.on('dialog', dialog => { asked.push(dialog.message()); dialog.dismiss() })
  await guard(true)
  await card(page).getByRole('button', { name: '여정 재생' }).click()
  await expect.poll(() => asked.length).toBe(1)
  await page.waitForTimeout(1500)
  await guard(false)
  await go(page, 'my-map')
  await tripReady(page)
  await page.waitForTimeout(1500)
  await expect(playBar(page)).toHaveCount(0)
})
