import { expect, test } from '@playwright/test'

// 관리 → 장소 전체 관리 in the list; a phone has the list closed at first.
async function openPlaces(page) {
  const list = page.getByRole('region', { name: '목록', exact: true })
  const toggle = page.getByRole('button', { name: '목록', exact: true })
  await expect(list.or(toggle).first()).toBeVisible()
  if (!await list.isVisible()) await toggle.click()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await list.getByRole('button', { name: '장소 전체 관리', exact: true }).click()
}

test('개인 지도에서 기존 장소와 새 핀을 연결하고 같은 지도를 유지한다', async ({ page, isMobile }) => {
  const maps = []
  const deletedPaths = []
  const placeWrites = []
  const places = [
    { id: 11, name: '북쪽 장소', latitude: 37.59, longitude: 126.95, collectionIds: [], visited: true },
    { id: 12, name: '남쪽 장소', latitude: 37.53, longitude: 126.99, collectionIds: [], visited: true },
  ]
  const mapsPath = '/api/record-map/personal-maps'
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const request = route.request()
    const { pathname: path, searchParams } = new URL(request.url())
    const method = request.method()
    if (method === 'DELETE') deletedPaths.push(path)
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-owner', active: true, admin: false } })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path.startsWith('/api/account/preferences/layout-settings/')) return route.fulfill({ json: { scope: path.split('/').at(-1), version: 1, payload: null } })
    if (['/api/record-map/map', '/api/record-map/overview', '/api/record-map/viewport'].includes(path)) {
      return route.fulfill({ json: { totalPages: 1, places, collections: [], visits: [] } })
    }
    if (path === '/api/record-map/places' && method === 'POST') {
      const place = { ...request.postDataJSON(), id: 13 + placeWrites.length }
      places.push(place)
      placeWrites.push(place)
      return route.fulfill({ status: 201, json: place })
    }
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { plans: [] } })
    if (path === '/api/record-map/routes') return route.fulfill({ json: [] })
    if (path === mapsPath) {
      if (method === 'GET') return route.fulfill({ json: maps })
      if (method === 'POST') {
        const item = { id: 44, name: request.postDataJSON().name, revision: 0, layers: [] }
        maps.push(item)
        return route.fulfill({ status: 201, json: item })
      }
    }
    if (path === `${mapsPath}/44` && maps.length) {
      const [item] = maps
      if (method === 'GET') return route.fulfill({ json: item })
      if (method === 'PUT') {
        const { name, layers, expectedRevision } = request.postDataJSON()
        if (expectedRevision !== item.revision) return route.fulfill({ status: 409, json: { message: 'revision conflict' } })
        item.name = name
        item.layers = layers.map(layer => ({ ...layer, label: places.find(place => String(place.id) === String(layer.sourceId))?.name }))
        item.revision++
        return route.fulfill({ json: item })
      }
      if (method === 'DELETE') {
        if (Number(searchParams.get('expectedRevision')) !== item.revision) return route.fulfill({ status: 409, json: { message: 'revision conflict' } })
        maps.length = 0
        return route.fulfill({ status: 204 })
      }
    }
    return route.fulfill({ json: {} })
  })

  await page.goto('/#travel')
  const canvas = page.locator('.record-map-home__map .leaflet-container').first()
  await expect(canvas).toBeVisible()
  const pins = canvas.locator('.leaflet-marker-pane .leaflet-marker-icon')
  await expect(pins).toHaveCount(2)
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'initial' })

  const mapMenu = page.locator('.unified-map__menu--maps > summary')
  const openMaps = async () => {
    await mapMenu.click()
    await page.locator('.unified-map').getByRole('button', { name: '내 지도 관리', exact: true }).click()
  }
  const closeMaps = () => page.locator('.record-map-home__personal').getByRole('button', { name: /닫기$/ }).click()
  const addRecord = async name => {
    const panel = page.getByRole('region', { name: '내 지도 관리', exact: true })
    await expect(panel.getByRole('tab', { name: '장소', exact: true })).toHaveAttribute('aria-selected', 'true')
    await panel.getByRole('checkbox', { name, exact: true }).check()
    await panel.getByRole('button', { name: '선택한 1개 담기', exact: true }).click()
  }
  await openMaps()
  const panel = page.getByRole('region', { name: '내 지도 관리', exact: true })
  await panel.getByLabel('새 지도 이름').fill('주말 산책 지도')
  await panel.getByRole('button', { name: '만들기', exact: true }).click()
  await expect(panel.getByLabel('지도 선택')).toHaveValue('44')
  await addRecord('북쪽 장소')
  await expect(panel.getByRole('checkbox', { name: '장소: 북쪽 장소' })).toBeChecked()
  await expect(pins).toHaveCount(1)
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'initial')
  await expect(page).toHaveURL(/#travel$/)

  await page.reload()
  // Move far away first: choosing a map must bring its records back into view.
  await expect(pins.first()).toBeVisible()
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'before-select' })
  const zoomLevel = page.locator('.record-map-home__map [aria-label="지도 확대 수준"]')
  const zoomIn = page.getByRole('button', { name: '지도 확대', exact: true })
  for (let step = 0; step < 3; step++) {
    const previous = await zoomLevel.textContent()
    await zoomIn.click()
    await expect(zoomLevel).not.toHaveText(previous)
  }
  const box = await canvas.boundingBox()
  await page.mouse.move(box.x + box.width * .5, box.y + box.height * .6)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * .1, box.y + box.height * .9, { steps: 8 })
  await page.mouse.up()

  await openMaps()
  await expect(panel.getByLabel('지도 선택')).toHaveValue('')
  await panel.getByLabel('지도 선택').selectOption('44')
  await expect(panel.getByRole('checkbox', { name: '장소: 북쪽 장소' })).toBeChecked()
  await expect(pins).toHaveCount(1)
  // The pin is on screen and not behind the open panel.
  await expect.poll(() => pins.first().evaluate(pin => {
    const rect = pin.getBoundingClientRect()
    return pin.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })).toBe(true)
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'before-select')

  await page.waitForTimeout(700) // the fit animation passes through half zoom levels
  const fittedZoom = await zoomLevel.textContent()
  await addRecord('남쪽 장소')
  await expect(panel.getByRole('checkbox', { name: '장소: 남쪽 장소' })).toBeChecked()
  await expect(zoomLevel).toHaveText(fittedZoom)
  await panel.getByRole('button', { name: '남쪽 장소 지도에서 제거', exact: true }).click()
  await expect(panel.getByRole('checkbox', { name: '장소: 남쪽 장소' })).toHaveCount(0)
  await expect(zoomLevel).toHaveText(fittedZoom)

  await closeMaps()
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'before-place-create' })
  const card = page.getByRole('region', { name: '새 장소', exact: true })
  // On a desktop the list covers the left 368px of the map; taps go beside it.
  const beside = isMobile ? 0 : 376
  const layerPuts = []
  page.on('request', request => { if (request.method() === 'PUT' && new URL(request.url()).pathname === `${mapsPath}/44`) layerPuts.push(request.postDataJSON()) })
  const pinCount = () => pins.evaluateAll(nodes => nodes.reduce((count, pin) => count + Number(pin.querySelector('.travel-map-pin-glyph__count')?.textContent || 1), 0))
  // A tap on the empty map opens the card; the chosen personal map is offered by default.
  // Well below the fitted pin, which a phone shows near the top of this shorter strip.
  await canvas.click({ position: { x: 145 + beside, y: isMobile ? 420 : 205 } })
  await card.getByLabel('이름', { exact: true }).fill('지도에서 새로 찍은 장소')
  await expect(card.getByRole('checkbox', { name: '‘주말 산책 지도’ 지도에도 담기' })).toBeChecked()
  await card.getByRole('button', { name: '저장', exact: true }).click()
  await expect.poll(() => maps[0].layers.some(layer => String(layer.sourceId) === '13')).toBeTruthy()
  expect(placeWrites).toHaveLength(1)
  expect(Number.isFinite(placeWrites[0].latitude) && Number.isFinite(placeWrites[0].longitude)).toBe(true)
  expect(layerPuts).toHaveLength(1)
  await expect(card).toHaveCount(0)
  await expect(canvas.locator('.leaflet-marker-pane [title^="지도에서 새로 찍은 장소"]')).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: '‘지도에서 새로 찍은 장소’을(를) 저장했습니다.' })).toBeVisible()
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'before-place-create')

  // Unchecked: the place is saved but the map's layers stay as they are.
  // The saved pin is selected; while it is, a tap would only close it.
  const selection = page.getByRole('region', { name: '선택한 지도 항목' })
  await expect(selection).toContainText('지도에서 새로 찍은 장소')
  await selection.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(page.locator('.travel-map-pin-popup')).toHaveCount(0)
  await canvas.click({ position: { x: 240 + beside, y: 300 } })
  await card.getByLabel('이름', { exact: true }).fill('담지 않은 장소')
  await card.getByRole('checkbox', { name: '‘주말 산책 지도’ 지도에도 담기' }).uncheck()
  await card.getByRole('button', { name: '저장', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '저장했습니다. 지금 보는 지도에는 담지 않아 표시되지 않습니다.' })).toBeVisible()
  expect(placeWrites).toHaveLength(2)
  expect(layerPuts).toHaveLength(1)
  await expect(canvas.locator('.leaflet-marker-pane [title^="담지 않은 장소"]')).toHaveCount(0)
  // The next part expects the two records of the map and the one already linked.
  places.splice(places.findIndex(place => place.name === '담지 않은 장소'), 1)

  // 자세히 opens the full form; saving there still asks before linking.
  await canvas.click({ position: { x: 240 + beside, y: 330 } })
  await card.getByLabel('이름', { exact: true }).fill('자세히로 만든 장소')
  await card.getByRole('button', { name: '자세히', exact: true }).click()
  await expect(card).toHaveCount(0)
  const editor = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await expect(editor.getByLabel('장소 이름', { exact: true })).toHaveValue('자세히로 만든 장소')
  const handleLinkConfirmation = dialog => /주말 산책 지도.*연결할까요/.test(dialog.message()) ? dialog.accept() : dialog.dismiss()
  page.on('dialog', handleLinkConfirmation)
  await editor.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect.poll(() => maps[0].layers.length).toBe(3)
  page.off('dialog', handleLinkConfirmation)
  expect(placeWrites).toHaveLength(3)
  await expect(editor).toHaveCount(0)
  const dock = page.getByRole('dialog', { name: '지도 관리 패널', exact: true })
  if (await dock.isVisible()) await dock.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'before-place-create')

  await openMaps()
  await expect(panel.getByRole('checkbox', { name: '장소: 지도에서 새로 찍은 장소' })).toBeChecked()
  await panel.getByRole('button', { name: '지도 삭제', exact: true }).click()
  await panel.getByRole('button', { name: '삭제 확인', exact: true }).click()
  await expect(panel.getByLabel('지도 선택')).toHaveValue('')
  expect(deletedPaths).toEqual([`${mapsPath}/44`])

  await closeMaps()
  // Fit deliberately; nearby places may share a numbered marker on a small viewport.
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  await expect.poll(pinCount).toBe(places.length)
  expect(places).toHaveLength(4)
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'after-delete' })
  await openPlaces(page)
  await expect(dock).toBeVisible()
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'after-delete')
  if (isMobile) {
    await expect.poll(() => page.evaluate(() => Boolean(history.state?.__calenModalHistory))).toBeTruthy()
    await page.goBack()
  } else {
    await dock.getByRole('button', { name: '닫기', exact: true }).click()
  }
  await expect(dock).toHaveCount(0)
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'after-delete')
  await expect(page).toHaveURL(/#travel$/)
})
