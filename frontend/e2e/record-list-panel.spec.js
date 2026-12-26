import { expect, test } from '@playwright/test'

// 목록과 장소 카드를 지도 없이 직접 마운트해 확인한다(홈 연결은 3C).
// 로그인 화면 위에 `.unified-map` 상자와 지도 출처(.leaflet-bottom) 대역을 만든다.
const THUMB = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="40" height="40"%3E%3Crect width="40" height="40" fill="%23588157"/%3E%3C/svg%3E'
const LONG = '이름이 아주 긴 동네 빵집과 그 옆의 오래된 서점까지 함께 적어 둔 기록 '.repeat(3).trim()
const PLACES = Array.from({ length: 24 }, (_, index) => ({
  kind: 'place', id: index + 1,
  title: index === 0 ? '동네 빵집' : index === 2 ? LONG : `저장한 장소 ${index + 1}`,
  secondary: index === 1 ? '영등포구 · 가고 싶은 곳' : '마포구 · 방문 2회',
  thumbnail: index % 3 === 0 ? THUMB : '',
}))
const TRIPS = [
  { kind: 'trip', id: '5', title: '가을 제주 여행', secondary: '10.03–10.05 · 기록 12 · 경로 2', bounds: [] },
  { kind: 'trip', id: '6', title: LONG, secondary: '2026.12.31–2027.01.02 · 기록 0 · 경로 0', bounds: [] },
]
const ROUTES = [
  { kind: 'route', id: 'independent:1', title: '저녁 산책', secondary: '내 경로 · 11.01' },
  { kind: 'route', id: 'myTrips:105', title: '호숫가 산책', secondary: '아주 긴 이름의 여행 '.repeat(5) + '· 10.01 · 도보 / 2.50km / 40분 / 3,200걸음' },
]
const MAPS = [{ id: 1, name: '주말 산책', layers: [{ type: 'PLACE', sourceId: '117', visible: true }, { type: 'INDEPENDENT_ROUTE', sourceId: '1' }] },
  ...Array.from({ length: 12 }, (_, index) => ({ id: index + 2, name: index ? `개인 지도 ${index + 2}` : '주말마다 천천히 걸어 다니는 산책 지도 '.repeat(3).trim(), layers: [] }))]
const points = [{ latitude: 37.5, longitude: 126.9 }, { latitude: 37.51, longitude: 126.91 }]
const CARDS = {
  place: { kind: 'marker', item: { id: 'myPlaces:place:117', sourceLayer: 'myPlaces', recordMapPlaceId: 117, placeName: '동네 빵집', title: '동네 빵집 · 방문한 곳', region: '마포구', memoryCount: 2, latitude: 37.5, longitude: 126.9 } },
  'place-photo': { kind: 'cluster', item: { id: 'myPlaces:place:117', sourceLayer: 'myPlaces', recordMapPlaceId: 117, placeName: LONG, title: LONG, region: '마포구', memoryCount: 3, photoCount: 4, representativePhotoUrl: THUMB } },
  trip: { kind: 'photo', item: { id: 'myTrips:21', mediaId: 'myTrips:60', sourceLayer: 'myTrips', planId: 1, planName: '가을 제주 여행', title: '호숫가에서', memoryDate: '2026-10-01', photoUrl: THUMB } },
  'trip-route': { kind: 'route', item: { id: 'myTrips:105', sourceId: 105, sourceLayer: 'myTrips', planId: 1, planName: '가을 제주 여행', title: '호숫가 산책', routeDate: '2026-10-01', transportMode: '도보', distanceKm: 2.5, durationMinutes: 40, stepCount: 3200, points } },
  'own-route': { kind: 'route', item: { id: 'independent:9', sourceId: 9, sourceLayer: 'independent', title: '저녁 산책', recordDate: '2026-11-01', points } },
  shared: { kind: 'marker', item: { id: 'sharedTrips:x', sourceLayer: 'sharedTrips', shareId: 3, planName: '친구의 여행', title: '공유받은 기록' } },
}
const BUTTONS = {
  place: ['자세히', '방문 기록', '지도에 담기'],
  'place-photo': ['자세히', '사진', '방문 기록', '지도에 담기'],
  trip: ['자세히', '사진', '여행 보기'],
  'trip-route': ['지도에서 보기', '여정 재생', '자세히'],
  'own-route': ['지도에서 보기', '자세히', '경로 삭제', '지도에 담기'],
  shared: ['자세히'],
}
const isPhone = info => info.project.name.includes('mobile')

async function mount(page, { theme = 'default', show = 'list', fullscreen = false, list = {}, card = {} } = {}) {
  await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: { message: 'fixture' } }))
  await page.route('**/*.tile.openstreetmap.org/**', route => route.abort())
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async ({ theme, show, fullscreen, list, card, rows }) => {
    document.documentElement.dataset.theme = theme
    const { createApp, h, reactive, ref } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Panel } = await import('/src/components/record-map/RecordListPanel.vue')
    const { default: Card } = await import('/src/components/record-map/PlaceCard.vue')
    const style = document.createElement('style')
    style.textContent = `
      .amount-privacy-control { display: none !important; }
      #list-fixture { position: fixed; z-index: 9000; inset: 140px 0 0; }
      @media (max-width: 760px) { #list-fixture { inset: 128px 0 0; } }
      #list-fixture .record-map-hub, #list-fixture .unified-map { position: relative; width: 100%; height: 100%; margin: 0; padding: 0; background: var(--surface-soft-strong, #ddd); }
      :where(#list-fixture .leaflet-bottom) { position: absolute; right: 0; bottom: 0; font-size: 12px; }`
    document.head.append(style)
    const host = document.createElement('div')
    host.id = 'list-fixture'
    host.innerHTML = '<div class="record-map-hub"><div class="unified-map"><div class="leaflet-bottom leaflet-right"><div class="leaflet-control-attribution">© OpenStreetMap contributors</div></div><button type="button" id="fixture-opener">목록 열기</button><div id="fixture-mount"></div></div></div>'
    if (fullscreen) host.setAttribute('role', 'dialog')
    document.querySelector('.app-shell').append(host)
    const state = window.fixture = reactive({ show, rows,
      list: { tab: 'places', query: '', selectedKey: '', loading: false, hasMore: false, error: '', counts: { places: 24, trips: 2, routes: 2 }, ...list },
      card: { activeMaps: [], busy: false, ...card } })
    const events = window.events = []
    const log = name => value => events.push([name, value === undefined ? null : value])
    const panel = window.panel = ref(null)
    createApp({
      render: () => [
        state.show.includes('list') ? h(Panel, { ref: panel, ...state.list, rows: state.rows[state.list.tab],
          'onUpdate:tab': value => { events.push(['tab', value]); state.list.tab = value },
          'onUpdate:query': value => { events.push(['query', value]); state.list.query = value },
          onSelect: row => { events.push(['select', row.id]); state.list.selectedKey = `${row.kind}:${row.id}` },
          onMore: log('more'), onRetry: log('retry'), onManage: log('manage'), 'onCreate-trip': log('create-trip'),
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
        state.show.includes('card') ? h(Card, { ...state.card,
          onDetails: log('details'), onPhotos: log('photos'), 'onAdd-to-map': log('add-to-map'), 'onCreate-map': log('create-map'), onFocus: log('focus'), onPlay: log('play'),
          'onDelete-route': log('delete-route'), 'onRecord-visit': log('record-visit'),
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
      ],
    }).mount(host.querySelector('#fixture-mount'))
  }, { theme, show, fullscreen, list, card: { ...CARDS.place, ...card }, rows: { places: PLACES, trips: TRIPS, routes: ROUTES } })
}

const events = (page, name) => page.evaluate(name => window.events.filter(event => event[0] === name).map(event => event[1]), name)
const panel = page => page.getByRole('region', { name: '목록', exact: true })
const card = page => page.getByRole('region', { name: '선택한 지도 항목' })
const set = (page, patch) => page.evaluate(patch => {
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'list' || key === 'card') Object.assign(window.fixture[key], value)
    else window.fixture[key] = value
  }
}, patch)

// 보이는 글자마다 실제 글자색(-webkit-text-fill-color)과 뒤 배경의 대비를 잰다.
async function lowContrast(locator) {
  return locator.evaluate(root => {
    const rgba = value => (value.match(/[\d.]+/g) || []).map(Number)
    const blend = (top, bottom) => { const a = top[3] ?? 1; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)) }
    const backdrop = element => {
      const layers = []
      for (let node = element; node; node = node.parentElement) {
        const color = rgba(getComputedStyle(node).backgroundColor)
        if (color.length && (color[3] ?? 1) > 0) { layers.push(color); if ((color[3] ?? 1) === 1) break }
      }
      return layers.reverse().reduce((base, layer) => blend(layer, base), [255, 255, 255])
    }
    const luminance = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    const failures = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!element.getClientRects().length || element.closest(':disabled')) continue
      const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
      if (!own && element.tagName !== 'INPUT') continue
      const background = backdrop(element)
      const text = blend(rgba(getComputedStyle(element).webkitTextFillColor), background)
      const [a, b] = [luminance(text), luminance(background)].sort((x, y) => y - x)
      const ratio = (a + .05) / (b + .05)
      if (ratio < 4.5) failures.push(`${element.tagName}.${element.className} "${element.textContent.trim().slice(0, 20)}" ${ratio.toFixed(2)}`)
    }
    return failures
  })
}

async function checkSheet(page, info, sheet, label) {
  await expect(sheet).toBeVisible()
  await page.mouse.move(0, 0)
  expect(await lowContrast(sheet), label).toEqual([])
  const box = await sheet.boundingBox()
  const view = page.viewportSize()
  expect(box.x, label).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, label).toBeLessThanOrEqual(view.width)
  expect(box.y, label).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, label).toBeLessThanOrEqual(view.height)
  const attribution = await page.locator('#list-fixture .leaflet-control-attribution').boundingBox()
  const overlaps = attribution.x < box.x + box.width && attribution.x + attribution.width > box.x && attribution.y < box.y + box.height - .5 && attribution.y + attribution.height > box.y + .5
  expect(overlaps, `${label}: 지도 출처를 덮지 않는다`).toBe(false)
  if (isPhone(info)) {
    for (const control of await sheet.locator('button:visible, input:visible').all()) {
      expect((await control.boundingBox()).height, `${label} ${await control.evaluate(element => element.outerHTML.slice(0, 100))}`).toBeGreaterThanOrEqual(44)
    }
  }
  // 옆으로 넘치는 곳이 없다.
  expect(await sheet.evaluate(root => [root, ...root.querySelectorAll('.map-sheet__body, .record-list-scroll, .map-sheet__head, .map-sheet__foot')]
    .filter(element => element.scrollWidth - element.clientWidth > 0).map(element => element.className)), label).toEqual([])
  await page.screenshot({ path: info.outputPath(`${label}.png`) })
}

// 스크롤하지 않고 온전히 보이는 행 수.
const visibleRows = sheet => sheet.locator('.record-list-scroll').evaluate(box => {
  const bounds = box.getBoundingClientRect()
  return [...box.querySelectorAll('.record-list-row')].filter(row => {
    const rect = row.getBoundingClientRect()
    return rect.top >= bounds.top - .5 && rect.bottom <= bounds.bottom + .5
  }).length
})

for (const theme of ['default', 'toss']) {
  test(`목록의 모든 상태가 읽히고 잘리지 않는다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, list: { hasMore: true } })
    const sheet = panel(page)
    await checkSheet(page, info, sheet, `${theme}-places`)
    const box = await sheet.boundingBox()
    if (isPhone(info)) {
      expect(box.height).toBeLessThanOrEqual(page.viewportSize().height * .55 + 1)
    } else {
      expect(box.width).toBe(360)
      expect(await visibleRows(sheet)).toBeGreaterThanOrEqual(8)
    }
    for (const row of await sheet.locator('.record-list-row').all()) expect((await row.boundingBox()).height).toBe(56)
    await set(page, { list: { selectedKey: 'place:3' } })
    const selected = sheet.locator('.record-list-row[aria-pressed="true"]')
    await expect(selected).toHaveCount(1)
    await expect(selected).toHaveCSS('border-left-width', '3px')
    await expect(selected.locator('.record-list-name')).toHaveCSS('font-weight', '800')
    await checkSheet(page, info, sheet, `${theme}-selected-long`)
    await selected.hover()
    expect(await lowContrast(sheet)).toEqual([])
    await set(page, { list: { selectedKey: 'place:24' } })
    await expect(sheet.locator('[data-row-key="place:24"]')).toBeInViewport()
    await checkSheet(page, info, sheet, `${theme}-more`)

    await sheet.getByRole('tab', { name: '여행 2' }).click()
    await checkSheet(page, info, sheet, `${theme}-trips`)
    await sheet.getByRole('tab', { name: '경로 2' }).click()
    await set(page, { list: { selectedKey: 'route:myTrips:105', hasMore: false } })
    await checkSheet(page, info, sheet, `${theme}-routes`)

    await set(page, { rows: { places: [], trips: [], routes: [] }, list: { tab: 'places', counts: { places: 0, trips: 0, routes: 0 } } })
    await expect(sheet.getByText('아직 저장한 장소가 없습니다. 지도를 눌러 추가해 보세요.')).toBeVisible()
    await checkSheet(page, info, sheet, `${theme}-empty`)
    await set(page, { list: { tab: 'trips' } })
    await checkSheet(page, info, sheet, `${theme}-empty-trips`)
    await set(page, { list: { tab: 'places', query: '아주 긴 검색어로 걸렀더니 아무것도 남지 않는 경우의 안내 문구' } })
    await expect(sheet.getByText(/^‘아주 긴 검색어.*’와 맞는 기록이 없습니다\.$/)).toBeVisible()
    await checkSheet(page, info, sheet, `${theme}-filtered`)
    await set(page, { list: { query: '', loading: true } })
    await expect(sheet.getByRole('status')).toHaveText('불러오는 중…')
    await checkSheet(page, info, sheet, `${theme}-loading`)
    await set(page, { list: { loading: false, error: '장소 목록을 불러오지 못했습니다. 네트워크 연결을 확인한 뒤 다시 시도해 주세요.' } })
    await expect(sheet.getByRole('alert')).toBeVisible()
    await expect(sheet.getByText('아직 저장한 장소가 없습니다. 지도를 눌러 추가해 보세요.')).toHaveCount(0)
    await checkSheet(page, info, sheet, `${theme}-error`)
    await set(page, { list: { error: '' } })
    await sheet.getByRole('button', { name: '관리', exact: true }).click()
    await expect(sheet.getByRole('group', { name: '관리 메뉴' })).toBeVisible()
    for (const item of await sheet.locator('.record-list-menu button').all()) await expect(item).toBeInViewport({ ratio: 1 })
    await checkSheet(page, info, sheet, `${theme}-manage`)
  })

  test(`장소 카드의 종류마다 버튼과 글자가 맞다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, show: 'card', card: { activeMaps: MAPS } })
    const sheet = card(page)
    await expect(sheet).toHaveAttribute('data-map-selection-controls', '')
    for (const [name, expected] of Object.entries(BUTTONS)) {
      await set(page, { card: CARDS[name] })
      await expect(sheet.locator('.map-item-card-action')).toHaveText(expected)
      await checkSheet(page, info, sheet, `${theme}-card-${name}`)
      for (const button of await sheet.locator('.map-item-card-action').all()) await expect(button).toBeInViewport({ ratio: 1 })
      if (isPhone(info)) expect((await sheet.boundingBox()).height).toBeLessThanOrEqual(page.viewportSize().height * .45 + 1)
    }
    await set(page, { card: CARDS.place })
    await expect(sheet.getByRole('heading', { name: '동네 빵집', exact: true })).toBeVisible()
    await expect(sheet.getByText('마포구 · 방문 2회')).toBeVisible()
    await set(page, { card: CARDS['trip-route'] })
    await expect(sheet.getByText('가을 제주 여행 · 2026-10-01 · 도보 / 2.50km / 40분 / 3,200걸음')).toBeVisible()

    // 지도가 많을 때: 카드 안에서만 스크롤하고 동작 버튼은 남는다.
    await set(page, { card: CARDS['place-photo'] })
    await sheet.getByRole('button', { name: '지도에 담기' }).click()
    await expect(sheet.getByRole('group', { name: '담을 지도' }).getByRole('button')).toHaveCount(MAPS.length)
    await expect(sheet.getByRole('button', { name: /주말 산책 담김/ })).toBeDisabled()
    await checkSheet(page, info, sheet, `${theme}-card-maps-many`)
    for (const button of await sheet.locator('.map-item-card-action').all()) await expect(button).toBeInViewport({ ratio: 1 })

    await set(page, { card: { ...CARDS.place, activeMaps: [] } })
    await sheet.getByRole('button', { name: '지도에 담기' }).click()
    await expect(sheet.getByText('아직 만든 지도가 없습니다.')).toBeVisible()
    await checkSheet(page, info, sheet, `${theme}-card-maps-none`)
    await set(page, { card: { busy: true } })
    await expect(sheet.getByRole('button', { name: '새 지도 만들기' })).toBeDisabled()
  })

  test(`전체 화면(role=dialog) 안에서도 글자가 읽힌다 (${theme})`, async ({ page }) => {
    await mount(page, { theme, fullscreen: true, list: { hasMore: true, selectedKey: 'place:1', error: '불러오지 못했습니다.' } })
    expect(await lowContrast(panel(page))).toEqual([])
    await panel(page).getByRole('button', { name: '관리', exact: true }).click()
    expect(await lowContrast(panel(page))).toEqual([])
    await set(page, { show: 'card', card: { ...CARDS['own-route'], activeMaps: MAPS } })
    await card(page).getByRole('button', { name: '지도에 담기' }).click()
    expect(await lowContrast(card(page))).toEqual([])
  })
}

test('목록의 탭, 거르기, 선택, 관리, 접기가 부모에게 전달된다', async ({ page }) => {
  await mount(page, { list: { hasMore: true } })
  const sheet = panel(page)
  // 닫는 버튼은 하나다.
  await expect(sheet.getByRole('button', { name: '닫기' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: '접기' })).toHaveCount(1)
  await expect(sheet.getByRole('tablist').getByRole('tab')).toHaveText(['장소 24', '여행 2', '경로 2'])
  await expect(sheet.getByRole('tab', { name: '장소 24' })).toHaveAttribute('aria-selected', 'true')
  await sheet.getByRole('tab', { name: '장소 24' }).press('ArrowRight')
  await expect(sheet.getByRole('tab', { name: '여행 2' })).toBeFocused()
  await expect(sheet.getByRole('tabpanel', { name: '여행 2' })).toBeVisible()
  await page.keyboard.press('End')
  await expect(sheet.getByRole('tab', { name: '경로 2' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(sheet.getByRole('tab', { name: '장소 24' })).toBeFocused()
  expect(await events(page, 'tab')).toEqual(['trips', 'routes', 'places'])

  await sheet.getByRole('textbox', { name: '이름으로 거르기' }).fill('빵')
  expect(await events(page, 'query')).toEqual(['빵'])
  const row = sheet.getByRole('button', { name: /^동네 빵집/ })
  await row.press('Enter')
  await expect(row).toHaveAttribute('aria-pressed', 'true')
  await expect(row).toBeFocused()
  expect(await events(page, 'select')).toEqual([1])
  await sheet.getByRole('button', { name: '더 보기' }).click()
  expect(await events(page, 'more')).toHaveLength(1)
  await set(page, { list: { loading: true } })
  await expect(sheet.getByRole('button', { name: '불러오는 중…' })).toBeDisabled()
  await set(page, { list: { loading: false, error: '실패' } })
  await sheet.getByRole('button', { name: '다시 시도' }).click()
  expect(await events(page, 'retry')).toHaveLength(1)

  const manage = sheet.getByRole('button', { name: '관리', exact: true })
  const menu = sheet.getByRole('group', { name: '관리 메뉴' })
  for (const label of ['장소 전체 관리', '여행 전체 관리', '새 여행 만들기']) {
    await manage.click()
    await expect(manage).toHaveAttribute('aria-expanded', 'true')
    await menu.getByRole('button', { name: label }).click()
    await expect(menu).toBeHidden()
    await expect(manage).toBeFocused()
  }
  expect(await events(page, 'manage')).toEqual(['places', 'travel'])
  expect(await events(page, 'create-trip')).toEqual([null])
  // 바깥을 누르면 메뉴만 닫힌다.
  await manage.click()
  await sheet.getByRole('heading', { name: '목록' }).click()
  await expect(menu).toBeHidden()
  // Esc는 메뉴를 먼저, 그다음 목록을 닫는다.
  await manage.click()
  await expect(menu.getByRole('button', { name: '장소 전체 관리' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(manage).toBeFocused()
  await expect(sheet).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await set(page, { show: 'list' })
  await sheet.getByRole('button', { name: '접기' }).click()
  await expect(sheet).toHaveCount(0)
  expect(await events(page, 'close')).toHaveLength(2)
})

test('다시 연 목록은 스크롤 위치와 행 초점을 되돌릴 수 있다', async ({ page }) => {
  await mount(page)
  const scroller = panel(page).locator('.record-list-scroll')
  await scroller.evaluate(element => { element.scrollTop = 300 })
  const saved = await page.evaluate(() => window.panel.value.getScrollTop())
  expect(saved).toBe(300)
  await set(page, { show: '' })
  await set(page, { show: 'list' })
  await expect(panel(page)).toBeVisible()
  await page.evaluate(value => window.panel.value.setScrollTop(value), saved)
  expect(await scroller.evaluate(element => element.scrollTop)).toBe(300)
  expect(await page.evaluate(() => window.panel.value.focusRow('place:20'))).toBe(true)
  await expect(panel(page).locator('[data-row-key="place:20"]')).toBeFocused()
  await expect(panel(page).locator('[data-row-key="place:20"]')).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => window.panel.value.focusRow('place:999'))).toBe(false)
  // 거르면 맨 위부터 보여 준다.
  await set(page, { list: { query: '장' } })
  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBe(0)
  await page.evaluate(() => window.panel.value.focus())
  await expect(panel(page).getByRole('heading', { name: '목록' })).toBeFocused()
})

test('카드의 버튼은 알리기만 하고, Esc는 지도 목록을 먼저 닫는다', async ({ page }) => {
  await mount(page, { show: 'card', card: { activeMaps: MAPS } })
  const sheet = card(page)
  const press = name => sheet.getByRole('button', { name, exact: true }).click()
  await press('자세히')
  await press('방문 기록')
  await set(page, { card: CARDS['place-photo'] })
  await press('사진')
  await set(page, { card: CARDS['trip-route'] })
  await press('지도에서 보기')
  await press('여정 재생')
  await set(page, { card: CARDS['own-route'] })
  await press('경로 삭제')
  for (const name of ['details', 'record-visit', 'photos', 'focus', 'play', 'delete-route']) expect(await events(page, name), name).toHaveLength(1)

  const add = sheet.getByRole('button', { name: '지도에 담기' })
  const maps = sheet.getByRole('group', { name: '담을 지도' })
  await add.click()
  await expect(add).toHaveAttribute('aria-expanded', 'true')
  // 내 경로 9는 어느 지도에도 없다.
  await expect(maps.getByRole('button', { name: '주말 산책' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(maps).toBeHidden()
  await expect(add).toBeFocused()
  await expect(sheet).toBeVisible()
  await add.click()
  await maps.getByRole('button', { name: '개인 지도 4' }).click()
  await expect(maps).toBeHidden()
  expect(await events(page, 'add-to-map')).toEqual([4])

  // 다른 것을 고르면 펼친 목록은 접힌다.
  await add.click()
  await set(page, { card: CARDS.place })
  await expect(maps).toBeHidden()
  await set(page, { card: { activeMaps: [] } })
  await add.click()
  await press('새 지도 만들기')
  expect(await events(page, 'create-map')).toHaveLength(1)

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await set(page, { show: 'card' })
  await press('닫기')
  await expect(sheet).toHaveCount(0)
  expect(await events(page, 'close')).toHaveLength(2)
})

test('여행 보기의 탭, 머리 줄, 관리 항목, 빈 문구를 바꿔 쓴다', async ({ page }) => {
  await mount(page, { list: { tabs: ['records', 'routes'], tab: 'records', counts: { records: 2, routes: 2 },
    manageItems: [{ label: '기록 목록·편집', event: 'manage', value: 'memories' }, { label: '경로 관리', event: 'manage', value: 'routes' }, { label: '새 여행 만들기', event: 'create-trip' }] } })
  await set(page, { rows: {
    records: [{ kind: 'marker', id: 'myTrips:1', title: '해변', secondary: '제주 · 2026.10.02' }, { kind: 'cluster', id: 'myTrips:503', title: '영수증 사진', secondary: '제주 · 2026.10.03', thumbnail: THUMB }],
    routes: [
      { kind: 'heading', id: 'plan:90', title: LONG, secondary: '10.02–10.04 · 경로 1개 · 12.34km · 18,200걸음' },
      { kind: 'route', id: 'myTrips:105', title: '호숫가 산책', secondary: '10.03 · 4.20km' },
      { kind: 'heading', id: 'name:unassigned', title: '여행 미지정', secondary: '날짜 정보 없음 · 경로 1개' },
      { kind: 'route', id: 'myTrips:106', title: '골목길', secondary: '날짜 정보 없음' },
    ] } })
  const sheet = panel(page)
  await expect(sheet.getByRole('tab')).toHaveText(['기록 2', '경로 2'])
  await sheet.getByRole('tab', { name: '기록 2' }).press('ArrowLeft')
  await expect(sheet.getByRole('tab', { name: '경로 2' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(sheet.getByRole('tab', { name: '기록 2' })).toBeFocused()
  await page.keyboard.press('End')
  expect(await events(page, 'tab')).toEqual(['routes', 'records', 'routes'])

  const headings = sheet.getByRole('heading', { level: 3 })
  await expect(headings).toHaveCount(2)
  await expect(headings.first()).toContainText('12.34km')
  await expect(sheet.locator('.record-list-row')).toHaveCount(2)
  // 머리 줄은 누를 수 없고 Tab 이동에서도 지나친다.
  await headings.first().click()
  expect(await events(page, 'select')).toEqual([])
  await sheet.locator('[data-row-key="route:myTrips:105"]').focus()
  await page.keyboard.press('Tab')
  await expect(sheet.locator('[data-row-key="route:myTrips:106"]')).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await events(page, 'select')).toEqual(['myTrips:106'])
  await checkSheet(page, test.info(), sheet, 'trip-routes')

  const manage = sheet.getByRole('button', { name: '관리', exact: true })
  for (const label of ['기록 목록·편집', '경로 관리', '새 여행 만들기']) {
    await manage.click()
    await sheet.getByRole('group', { name: '관리 메뉴' }).getByRole('button', { name: label }).click()
  }
  expect(await events(page, 'manage')).toEqual(['memories', 'routes'])
  expect(await events(page, 'create-trip')).toEqual([null])

  await set(page, { rows: { records: [], routes: [] } })
  await expect(sheet.getByText('현재 보기 기준에 맞는 경로가 없습니다.')).toBeVisible()
  await set(page, { list: { tab: 'records' } })
  await expect(sheet.getByText('현재 보기 기준에 맞는 기록이 없습니다.')).toBeVisible()
})
