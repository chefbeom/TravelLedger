import { expect, test } from '@playwright/test'

// `내 지도 관리` 패널을 실제 usePersonalRecordMaps와 함께 직접 마운트하고 API만 흉내 낸다.
// 감싸는 상자는 홈의 패널 자리(데스크톱 27rem 옆 칸, 휴대폰 40dvh 아래 시트)를 그대로 따른다.
const MAPS_PATH = '/api/record-map/personal-maps'
const isPhone = info => info.project.name.includes('mobile')
const place = (id, name) => ({ id, name, latitude: 37.5, longitude: 126.9, collectionIds: [] })
const PLACES = Array.from({ length: 120 }, (_, index) => place(index + 1, index === 0 ? '북쪽 장소' : `저장한 장소 ${index + 1}`))
const FAR = place(900, '멀리 있는 온실')
const CATALOG = {
  PLACE: PLACES,
  COLLECTION: [{ id: 8, name: '산책 모음' }],
  TRAVEL_PLAN: [{ id: 5, name: '가을 여행' }],
  INDEPENDENT_ROUTE: [],
}

async function mount(page, { theme = 'default', layers = [], conflicts = 0 } = {}) {
  const log = { gets: 0, puts: [], searches: [] }
  const server = { id: 44, name: '주말 산책 지도', revision: 0, layers: [...layers] }
  const state = { server, conflicts, delays: {} }
  await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname: path, searchParams } = new URL(request.url())
    const method = request.method()
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path === '/api/record-map/overview') {
      const q = searchParams.get('q')
      log.searches.push(q)
      if (state.delays[q]) await new Promise(resolve => setTimeout(resolve, state.delays[q]))
      const places = q === '온실' ? [FAR] : q === '느린 말' ? [place(901, '늦게 온 장소')] : []
      return route.fulfill({ json: { places, visits: [], collections: [], totalPages: 1 } })
    }
    if (path === MAPS_PATH && method === 'GET') return route.fulfill({ json: [server] })
    if (path === `${MAPS_PATH}/44` && method === 'GET') { log.gets++; return route.fulfill({ json: server }) }
    if (path === `${MAPS_PATH}/44` && method === 'PUT') {
      const body = request.postDataJSON()
      log.puts.push(body)
      if (state.conflicts > 0) { state.conflicts--; server.revision++; return route.fulfill({ status: 409, json: { message: 'revision conflict' } }) }
      Object.assign(server, { name: body.name, layers: body.layers, revision: server.revision + 1 })
      return route.fulfill({ json: server })
    }
    return route.fulfill({ status: 401, json: { message: 'fixture' } })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async ({ theme, catalog }) => {
    document.documentElement.dataset.theme = theme
    const { createApp, h, reactive, ref } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Panel } = await import('/src/components/record-map/PersonalRecordMapsPanel.vue')
    const { usePersonalRecordMaps } = await import('/src/lib/personalRecordMaps.js')
    await import('/src/components/record-map/recordMapTokens.css')
    const style = document.createElement('style')
    style.textContent = `
      .amount-privacy-control, .pet-companion__dock { display: none !important; }
      #multi-add-fixture { position: fixed; z-index: 9000; inset: 120px 0 0; margin: 0; padding: 0; background: var(--surface-soft-strong, #ddd); }
      #multi-add-fixture .fixture-aside { position: absolute; left: 0; top: 0; width: min(27rem, 45vw); max-height: 100%; overflow: auto; overscroll-behavior: contain; background: var(--panel-bg, #fff); }
      #multi-add-fixture .fixture-head { position: sticky; top: 0; z-index: 1; height: 60px; box-sizing: border-box; padding: 8px; background: var(--panel-bg, #fff); }
      @media (max-width: 760px) { #multi-add-fixture .fixture-aside { top: auto; bottom: 1.25rem; width: 100%; max-height: 40dvh; } }`
    document.head.append(style)
    const host = document.createElement('div')
    host.id = 'multi-add-fixture'
    host.className = 'record-map-hub'
    host.innerHTML = '<aside class="fixture-aside"><div class="fixture-head">내 지도 관리</div><div id="multi-add-mount"></div></aside>'
    document.querySelector('.app-shell').append(host)
    const owned = reactive(catalog)
    const events = window.events = []
    const personal = usePersonalRecordMaps({ getCatalog: () => owned })
    await personal.refresh()
    personal.select(44)
    window.personal = personal
    createApp({
      render: () => h(Panel, {
        maps: personal.maps.value, selectedMapId: personal.selectedMapId.value, catalog: { ...owned },
        busy: personal.busy.value, error: personal.error.value, notice: personal.notice.value,
        onSelect: personal.select,
        'onRemove-layer': personal.removeLayer,
        'onCatalog-places': places => { events.push(['catalog-places', places.map(item => item.id)]); owned.PLACE = [...owned.PLACE, ...places] },
        'onAdd-layers': (id, items) => { events.push(['add-layers', items.length]); personal.addLayers(id, items) },
      }),
    }).mount(host.querySelector('#multi-add-mount'))
  }, { theme, catalog: CATALOG })
  return { log, state }
}

const panel = page => page.getByRole('region', { name: '내 지도 관리', exact: true })
const group = (page, kind = '장소') => panel(page).getByRole('group', { name: `담을 ${kind}`, exact: true })
const box = (page, name, kind) => group(page, kind).getByRole('checkbox', { name, exact: true })
const submit = page => panel(page).getByRole('button', { name: /^선택한 \d+개 담기$/ })
const tab = (page, name) => panel(page).getByRole('tab', { name, exact: true })
const search = page => panel(page).getByRole('searchbox', { name: '기록 검색' })

// 보이는 글자색(-webkit-text-fill-color)과 버튼 배경의 대비.
const contrast = locator => locator.evaluate(element => {
  const luminance = value => value.match(/[\d.]+/g).slice(0, 3).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
  const style = getComputedStyle(element)
  const [a, b] = [luminance(style.webkitTextFillColor), luminance(style.backgroundColor)].sort((x, y) => y - x)
  return (a + .05) / (b + .05)
})

test('여러 종류를 골라 GET 한 번, PUT 한 번으로 담는다', async ({ page }) => {
  const { log, state } = await mount(page, { layers: [{ type: 'PLACE', sourceId: '2', visible: false }] })
  await expect(submit(page)).toHaveText('선택한 0개 담기')
  await expect(submit(page)).toBeDisabled()
  const added = group(page).getByRole('checkbox', { name: '저장한 장소 2 담김', exact: true })
  await expect(added).toBeDisabled()
  await expect(added).toBeChecked()

  // 줄 어디를 눌러도 선택되고, Space로도 바뀐다.
  await group(page).locator('label').filter({ hasText: '북쪽 장소' }).click({ position: { x: 200, y: 20 } })
  await expect(box(page, '북쪽 장소')).toBeChecked()
  for (const id of [3, 4, 5]) await box(page, `저장한 장소 ${id}`).press('Space')
  await box(page, '저장한 장소 5').press('Space')
  await expect(box(page, '저장한 장소 5')).not.toBeChecked()
  await tab(page, '여행').click()
  await box(page, '가을 여행', '여행').check()
  await expect(submit(page)).toHaveText('선택한 4개 담기')
  await expect(panel(page).getByText('다른 종류 3개 포함')).toBeVisible()
  await tab(page, '모음').click()
  await box(page, '산책 모음', '모음').check()
  await tab(page, '장소').click()
  await search(page).fill('북쪽')
  await expect(panel(page).getByText('다른 종류 2개 · 검색에 가려진 2개 포함')).toBeVisible()
  await expect(submit(page)).toHaveText('선택한 5개 담기')
  await search(page).fill('')
  await expect(box(page, '저장한 장소 3')).toBeChecked()

  const gets = log.gets
  await submit(page).click()
  await expect(panel(page).getByRole('status').filter({ hasText: '5개를 담았습니다.' })).toBeVisible()
  expect(log.gets - gets).toBe(1)
  expect(log.puts).toHaveLength(1)
  expect(state.server.layers.map(layer => `${layer.type}:${layer.sourceId}`))
    .toEqual(['PLACE:2', 'PLACE:1', 'PLACE:3', 'PLACE:4', 'TRAVEL_PLAN:5', 'COLLECTION:8'])
  await expect(submit(page)).toHaveText('선택한 0개 담기')
  await expect(group(page).getByRole('checkbox', { name: '북쪽 장소 담김', exact: true })).toBeDisabled()

  // 빼면 다시 고를 수 있다.
  await panel(page).getByRole('button', { name: '북쪽 장소 지도에서 제거', exact: true }).click()
  await expect(box(page, '북쪽 장소')).toBeEnabled()
  await expect(box(page, '북쪽 장소')).not.toBeChecked()
})

test('저장이 충돌하면 선택이 남고, 다시 누르면 담긴다', async ({ page }) => {
  const { log, state } = await mount(page, { conflicts: 1 })
  await box(page, '북쪽 장소').check()
  await box(page, '저장한 장소 2').check()
  await submit(page).click()
  await expect(panel(page).getByRole('alert')).toContainText('다른 곳에서 지도가 변경되었습니다.')
  await expect(submit(page)).toHaveText('선택한 2개 담기')
  await expect(box(page, '북쪽 장소')).toBeChecked()
  await expect(box(page, '북쪽 장소')).toBeEnabled()
  // 안내는 버튼 바로 곁에 있어 스크롤하지 않아도 보인다.
  await expect(panel(page).getByRole('alert')).toBeInViewport()
  expect(log.puts).toHaveLength(1)
  await submit(page).click()
  await expect(submit(page)).toHaveText('선택한 0개 담기')
  expect(log.puts).toHaveLength(2)
  expect(state.server.layers).toHaveLength(2)
})

test('그사이 모두 담겼으면 저장 요청 없이 알려 준다', async ({ page }) => {
  const { log, state } = await mount(page)
  await box(page, '북쪽 장소').check()
  state.server.layers = [{ type: 'PLACE', sourceId: '1', visible: true }]
  await submit(page).click()
  await expect(panel(page).getByRole('status').filter({ hasText: '모두 이미 담긴 기록입니다.' })).toBeVisible()
  await expect(submit(page)).toHaveText('선택한 0개 담기')
  expect(log.puts).toHaveLength(0)
})

test('많은 기록은 50개씩 보이고, 검색은 늦은 답을 버리며 받지 못한 장소를 알려 담는다', async ({ page }) => {
  const { log, state } = await mount(page)
  await expect(group(page).getByRole('checkbox')).toHaveCount(50)
  await group(page).getByRole('button', { name: '더 보기' }).click()
  await expect(group(page).getByRole('checkbox')).toHaveCount(100)
  await group(page).getByRole('button', { name: '더 보기' }).click()
  await expect(group(page).getByRole('checkbox')).toHaveCount(120)
  await expect(group(page).getByRole('button', { name: '더 보기' })).toHaveCount(0)

  await search(page).fill('온')
  await page.waitForTimeout(450)
  expect(log.searches).toEqual([])

  state.delays['느린 말'] = 800
  await search(page).fill('느린 말')
  await expect.poll(() => log.searches).toEqual(['느린 말'])
  await search(page).fill('온실')
  await expect(box(page, '멀리 있는 온실')).toBeVisible()
  await page.waitForTimeout(900)
  await expect(group(page).getByRole('checkbox', { name: '늦게 온 장소' })).toHaveCount(0)
  expect(log.searches).toEqual(['느린 말', '온실'])
  expect(await page.evaluate(() => window.events)).toEqual([['catalog-places', [900]]])

  // 호스트가 목록에서 그 장소를 잃어도 담기 직전에 다시 알려 준다.
  await box(page, '멀리 있는 온실').check()
  await search(page).fill('')
  await expect(panel(page).getByText('검색에 가려진')).toHaveCount(0)
  await submit(page).click()
  await expect.poll(() => state.server.layers.map(layer => layer.sourceId)).toEqual(['900'])
  expect(await page.evaluate(() => window.events.at(-1))).toEqual(['add-layers', 1])
  await expect(panel(page).getByRole('checkbox', { name: '장소: 멀리 있는 온실' })).toBeChecked()
})

for (const theme of ['default', 'toss']) {
  test(`담기 버튼은 목록을 끝까지 내리지 않아도 누를 수 있다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, layers: [{ type: 'PLACE', sourceId: '2', visible: true }] })
    await expect(group(page)).toBeVisible()
    await search(page).evaluate(element => element.scrollIntoView({ block: 'start' }))
    await page.locator('#multi-add-fixture .fixture-aside').evaluate(element => { element.scrollTop -= 60 })
    await box(page, '북쪽 장소').check()
    await expect(submit(page)).toBeInViewport({ ratio: 1 })
    // 탭과 버튼 글자가 배경과 4.5:1 이상으로 구분된다.
    for (const control of [tab(page, '장소'), tab(page, '모음'), submit(page)]) expect(await contrast(control)).toBeGreaterThanOrEqual(4.5)
    const layerCheck = await panel(page).getByRole('checkbox', { name: '장소: 저장한 장소 2' }).boundingBox()
    expect(layerCheck.width).toBeLessThanOrEqual(24)
    const covered = await submit(page).evaluate(element => {
      const rect = element.getBoundingClientRect()
      return !element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })
    expect(covered).toBe(false)
    const list = await group(page).evaluate(element => ({ client: element.clientHeight, scroll: element.scrollHeight }))
    expect(list.scroll).toBeGreaterThan(list.client)
    if (isPhone(info)) {
      for (const control of await panel(page).locator('.personal-maps-add :is(button, input[type=search]), .personal-maps-add__row').all()) {
        if (await control.isVisible()) expect((await control.boundingBox()).height, await control.textContent()).toBeGreaterThanOrEqual(44)
      }
    }
    await page.screenshot({ path: info.outputPath(`multi-add-${theme}.png`) })
  })
}

test('홈 지도에서 열 곳을 한 번의 저장으로 담고, 받지 못한 장소도 검색해 담는다', async ({ page }) => {
  const places = Array.from({ length: 12 }, (_, index) => ({ ...place(index + 1, `산책 장소 ${index + 1}`), latitude: 37.5 + index * .004, longitude: 126.9 + index * .004, visited: true }))
  const map = { id: 44, name: '주말 산책 지도', revision: 0, layers: [] }
  const puts = []
  let gets = 0
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname: path, searchParams } = new URL(request.url())
    const method = request.method()
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-owner', active: true, admin: false } })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path.startsWith('/api/account/preferences/layout-settings/')) return route.fulfill({ json: { scope: path.split('/').at(-1), version: 1, payload: null } })
    if (path === '/api/record-map/overview' && searchParams.get('q') === '온실') return route.fulfill({ json: { places: [FAR], visits: [], collections: [], totalPages: 1 } })
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) return route.fulfill({ json: { totalPages: 1, places, collections: [], visits: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { plans: [] } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path === MAPS_PATH) return route.fulfill({ json: [map] })
    if (path === `${MAPS_PATH}/44`) {
      if (method === 'GET') { gets++; return route.fulfill({ json: map }) }
      if (method === 'PUT') {
        const body = request.postDataJSON()
        puts.push(body)
        Object.assign(map, { layers: body.layers, revision: map.revision + 1 })
        return route.fulfill({ json: map })
      }
    }
    // The searched place is outside every list, so it is also read by id once it is in the map.
    if (path.endsWith('/places/900') || searchParams.get('placeId') === '900') return route.fulfill({ json: { place: FAR, visit: null } })
    return route.fulfill({ json: {} })
  })

  await page.goto('/#travel')
  const canvas = page.locator('.record-map-home__map .leaflet-container').first()
  await expect(canvas).toBeVisible()
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'initial' })
  await page.locator('.unified-map__menu--maps > summary').click()
  await page.locator('.unified-map').getByRole('button', { name: '내 지도 관리', exact: true }).click()
  await panel(page).getByLabel('지도 선택').selectOption('44')
  for (let id = 1; id <= 10; id++) await box(page, `산책 장소 ${id}`).check()
  const before = gets
  await submit(page).click()
  await expect(panel(page).getByRole('status').filter({ hasText: '10개를 담았습니다.' })).toBeVisible()
  expect(gets - before).toBe(1)
  expect(puts).toHaveLength(1)
  expect(puts[0].layers.map(layer => layer.sourceId)).toEqual(Array.from({ length: 10 }, (_, index) => String(index + 1)))
  await expect(submit(page)).toHaveText('선택한 0개 담기')

  await search(page).fill('온실')
  await box(page, '멀리 있는 온실').check()
  await submit(page).click()
  await expect(panel(page).getByRole('status').filter({ hasText: '1개를 담았습니다.' })).toBeVisible()
  expect(puts).toHaveLength(2)
  expect(puts[1].layers).toHaveLength(11)
  await expect(panel(page).getByRole('checkbox', { name: '장소: 멀리 있는 온실' })).toBeChecked()

  // The panel closed on the way, for example by a tap on the map: what was picked is still picked.
  await search(page).fill('')
  await box(page, '산책 장소 11').check()
  await box(page, '산책 장소 12').check()
  await page.locator('.record-map-home__personal').getByRole('button', { name: '닫기', exact: true }).click()
  await expect(panel(page)).toHaveCount(0)
  await page.locator('.unified-map__menu--maps > summary').click()
  await page.locator('.unified-map').getByRole('button', { name: '내 지도 관리', exact: true }).click()
  await expect(box(page, '산책 장소 11')).toBeChecked()
  await expect(submit(page)).toHaveText('선택한 2개 담기')
  await submit(page).click()
  await expect(panel(page).getByRole('status').filter({ hasText: '2개를 담았습니다.' })).toBeVisible()
  expect(puts[2].layers).toHaveLength(13)
  await expect(submit(page)).toHaveText('선택한 0개 담기')
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'initial')
})
