import { expect, test } from '@playwright/test'

async function mock(page) {
  const state = { saved: [], errors: [], external: [] }
  page.on('pageerror', error => state.errors.push(error.message))
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  page.on('request', request => { if (request.url().includes('nominatim.openstreetmap.org')) state.external.push(request.url()) })
  await page.route('**/api/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 7, loginId: 'map-user', displayName: '지도 사용자', active: true, admin: false } })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-csrf' } })
    if (path === '/api/account/preferences/layout-settings/record-map-display') return route.fulfill({ json: { scope: 'record-map-display', version: 1, payload: null } })
    if (path === '/api/record-map/map' || path === '/api/record-map/viewport' || path === '/api/record-map/overview') return route.fulfill({ json: { totalPages: 1, collections: [], visits: [], places: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/record-map/routes') {
      if (request.method() !== 'POST') return route.fulfill({ json: [] })
      state.saved.push(request.postDataJSON())
      return route.fulfill({ json: { id: 45, ...request.postDataJSON() } })
    }
    if (path.includes('counts')) return route.fulfill({ json: { travel: 0 } })
    return route.fulfill({ json: {} })
  })
  return state
}

async function openEditor(page) {
  await page.goto('/#travel')
  await page.getByRole('button', { name: '추가', exact: true }).click()
  await page.locator('[data-map-add-item="route"]').click()
  await page.getByRole('button', { name: '계속', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '지도 경로 편집' })
  await expect(editor.locator('.travel-map__canvas')).toBeVisible()
  return editor
}

for (const theme of ['default', 'toss']) {
  test(`휴대폰 경로 편집기는 첫 화면에 제목·저장·지도가 있고 점 두 개로 저장한다 (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
    const state = await mock(page)
    const editor = await openEditor(page)
    const title = editor.getByLabel('제목'), save = editor.getByRole('button', { name: '저장', exact: true })
    const canvas = editor.locator('.travel-map__canvas')
    for (const control of [title, save]) await expect(control).toBeInViewport({ ratio: 1 })
    const modalTop = (await editor.locator('.record-map-home__editor').boundingBox()).y
    const map = await canvas.boundingBox()
    expect(map.y - modalTop).toBeLessThanOrEqual(200)
    expect(map.height).toBeLessThanOrEqual(421)
    expect(map.height).toBeGreaterThan(300)
    await expect(editor.getByLabel('날짜 (선택)')).toBeHidden()
    await expect(editor.getByRole('button', { name: '따라가기', exact: true })).toBeHidden()
    const controls = [title, save, editor.getByRole('button', { name: '취소', exact: true }), editor.getByRole('searchbox'),
      editor.getByRole('button', { name: '검색', exact: true }), editor.getByText('지도 설정', { exact: true }),
      ...['마지막 점 삭제', '선택한 점 삭제', '전체 점 지우기'].map(name => editor.getByRole('button', { name })),
      editor.getByText('날짜·메모·색상', { exact: true }), editor.locator('summary', { hasText: 'GPX 가져오기' })]
    for (const control of controls) expect((await control.boundingBox()).height, await control.evaluate(node => node.outerHTML)).toBeGreaterThanOrEqual(44)
    expect(await editor.locator('.record-map-home__editor').evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1)
    await editor.getByText('지도 설정', { exact: true }).click()
    await expect(editor.getByRole('button', { name: '따라가기', exact: true })).toBeVisible()
    await editor.getByText('지도 설정', { exact: true }).click()

    await title.fill('저녁 산책')
    for (const x of [.3, .7]) await canvas.click({ position: { x: map.width * x, y: map.height * .5 } })
    await expect(editor.getByText('2 / 1000개')).toBeVisible()
    await save.click()
    await expect.poll(() => state.saved.length).toBe(1)
    expect(state.saved[0].title).toBe('저녁 산책')
    expect(state.saved[0].points).toHaveLength(2)
    await expect(editor).toHaveCount(0)
    expect(state.external).toEqual([])
    expect(state.errors).toEqual([])
  })
}

test('화면이 넓으면 날짜·GPX 입력과 지도 설정이 펼쳐진 채로 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const state = await mock(page)
  const editor = await openEditor(page)
  await expect(editor.getByLabel('날짜 (선택)')).toBeVisible()
  await expect(editor.getByLabel('GPX 가져오기')).toBeVisible()
  await expect(editor.getByRole('button', { name: '따라가기', exact: true })).toBeVisible()
  await expect(editor.getByText('지도 설정', { exact: true })).toHaveCount(0)
  const map = await editor.locator('.route-editor__map').boundingBox()
  const title = await editor.getByLabel('제목').boundingBox()
  const save = await editor.getByRole('button', { name: '저장', exact: true }).boundingBox()
  expect(title.x).toBeGreaterThan(map.x + map.width)
  expect(save.x).toBeGreaterThan(map.x + map.width)
  expect(save.y).toBeGreaterThan(title.y + title.height)
  expect(state.errors).toEqual([])
})
