import { expect, test } from '@playwright/test'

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
      const place = { ...request.postDataJSON(), id: 13 }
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

  const openMaps = () => page.getByRole('button', { name: '내 지도 관리', exact: true }).click()
  const closeMaps = () => page.locator('.record-map-home__personal').getByRole('button', { name: /닫기$/ }).click()
  await openMaps()
  const panel = page.getByRole('region', { name: '내 지도 관리', exact: true })
  await panel.getByLabel('새 지도 이름').fill('주말 산책 지도')
  await panel.getByRole('button', { name: '만들기', exact: true }).click()
  await expect(panel.getByLabel('지도 선택')).toHaveValue('44')
  await panel.getByRole('combobox', { name: '내 기록', exact: true }).selectOption('11')
  await panel.getByRole('button', { name: '추가', exact: true }).click()
  await expect(panel.getByRole('checkbox', { name: '장소: 북쪽 장소' })).toBeChecked()
  await expect(pins).toHaveCount(1)
  await expect(canvas).toHaveAttribute('data-personal-map-identity', 'initial')
  await expect(page).toHaveURL(/#travel$/)

  await page.reload()
  await openMaps()
  await expect(panel.getByLabel('지도 선택')).toHaveValue('')
  await panel.getByLabel('지도 선택').selectOption('44')
  await expect(panel.getByRole('checkbox', { name: '장소: 북쪽 장소' })).toBeChecked()

  await closeMaps()
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'before-place-create' })
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await page.getByRole('button', { name: '지도에서 장소 선택', exact: true }).click()
  await canvas.click({ position: { x: 145, y: 205 } })
  const editor = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await editor.getByLabel('장소 이름', { exact: true }).fill('지도에서 새로 찍은 장소')
  const handleLinkConfirmation = dialog => /주말 산책 지도.*연결할까요/.test(dialog.message()) ? dialog.accept() : dialog.dismiss()
  page.on('dialog', handleLinkConfirmation)
  await editor.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect.poll(() => maps[0].layers.some(layer => String(layer.sourceId) === '13')).toBeTruthy()
  page.off('dialog', handleLinkConfirmation)
  expect(placeWrites).toHaveLength(1)
  expect(Number.isFinite(placeWrites[0].latitude) && Number.isFinite(placeWrites[0].longitude)).toBe(true)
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
  await expect.poll(() => pins.evaluateAll(nodes => nodes.reduce((count, pin) => count +
    Number(pin.querySelector('.travel-map-pin-glyph__count')?.textContent || 1), 0))).toBe(3)
  await canvas.evaluate(element => { element.dataset.personalMapIdentity = 'after-delete' })
  await page.getByRole('button', { name: '장소 관리', exact: true }).click()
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
