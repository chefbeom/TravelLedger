import { test, expect } from '@playwright/test'
import { expectTextContrast } from './fixtures/contrast.js'

// MapSearchBox mounted on its own over the signed-out login screen.
const myPlace = { id: 3, name: '동네 빵집', region: '서울특별시 마포구', latitude: 37.55, longitude: 126.92 }
const hit = (key, name, extra = {}) => ({ key, name, address: '서울특별시 마포구 양화로 45', category: '음식점', lat: 37.556, lng: 126.971, ...extra })
const abroad = { name: 'Tokyo Station', displayName: 'Tokyo Station, Chiyoda, Japan', latitude: 35.681, longitude: 139.767, country: '일본', region: '도쿄' }

// diary(q) / mine(q) / server(q) return { status?, json, wait? }
async function mock(page, overrides = {}) {
  const state = { calls: [], external: [], errors: [] }
  const handlers = {
    mine: () => ({ json: { places: [myPlace] } }),
    diary: () => ({ json: { provider: 'KAKAO', results: [
      hit('dup', '동네 빵집', { lat: 37.5501, lng: 126.9201 }),
      hit('k1', '빵집 연남점'),
      hit('k2', '빵집 망원점'),
    ], submitRequired: false } }),
    server: () => ({ json: [abroad] }),
    ...overrides,
  }
  const paths = { '/api/record-map/overview': 'mine', '/api/integrated-calendar/diary/places/search': 'diary', '/api/record-map/locations/search': 'server' }
  page.on('pageerror', error => state.errors.push(error.message))
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => { const url = new URL(route.request().url()); if (!url.hostname.endsWith('.tile.openstreetmap.org')) state.external.push(url.href); return route.abort() })
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), source = paths[url.pathname]
    if (url.pathname === '/api/auth/me') return route.fulfill({ status: 401, json: {} })
    if (!source) return route.fulfill({ json: {} })
    const q = url.searchParams.get('q')
    state.calls.push({ source, q, near: url.searchParams.get('near'), submit: url.searchParams.get('submit') })
    const { status = 200, json, wait } = handlers[source](q)
    if (wait) await wait
    return route.fulfill({ status, json }).catch(() => {})
  })
  return state
}

async function mount(page, info, { theme = 'default', props = {} } = {}) {
  await page.addInitScript(mode => localStorage.setItem('calen-theme-mode', mode), theme)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  const width = info.project.name.includes('mobile') ? 374 : 360
  await page.evaluate(async ({ props, width }) => {
    const { createApp } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Box } = await import('/src/components/record-map/MapSearchBox.vue')
    document.querySelector('#app').style.display = 'none'
    const shell = document.createElement('div')
    shell.className = 'app-shell'
    shell.style.cssText = 'display:block;min-height:100vh;padding:8px'
    shell.innerHTML = '<div class="record-map-hub" id="search-fixture"><div></div><button type="button" id="outside">밖</button></div>'
    document.body.append(shell)
    const root = shell.firstElementChild
    root.style.cssText = `display:block;width:${width}px;max-width:100%;padding:0;margin:0`
    shell.querySelector('#outside').style.marginTop = '480px'
    window.searchEvents = []
    const record = name => (...args) => window.searchEvents.push([name, ...args])
    window.searchBox = createApp(Box, {
      ...props,
      onSelectMine: record('select-mine'), onSelectLocation: record('select-location'), onResults: record('results'),
      onFocusResult: record('focus-result'), onClear: record('clear'),
    }).mount(root.firstElementChild)
  }, { props, width })
  return page.locator('#search-fixture')
}

const combobox = scope => scope.getByRole('combobox', { name: '장소·주소 검색' })
const events = (page, name) => page.evaluate(name => window.searchEvents.filter(entry => entry[0] === name).map(entry => entry[1]), name)
const sources = state => state.calls.map(call => call.source)
const isMobile = info => info.project.name.includes('mobile')

test('내 장소가 새 위치보다 먼저 보이고 가까운 중복은 빠지며 선택을 알린다', async ({ page }, info) => {
  const state = await mock(page)
  const box = await mount(page, info, { props: { near: '37.55,126.92' } })
  await combobox(box).fill('빵집')

  const options = box.getByRole('option')
  await expect(options).toHaveCount(3)
  await expect(options.first()).toContainText('동네 빵집')
  await expect(options.first()).toHaveAttribute('data-group', 'mine')
  await expect(box.locator('.map-search__group-label')).toHaveText(['내 장소', '새 위치'])
  await expect(box.getByText('검색: 카카오', { exact: true })).toBeVisible()
  await expect(box.getByText('검색어와 대략적인 지도 위치만 검색에 사용합니다.', { exact: true })).toBeVisible()
  expect(state.calls.find(call => call.source === 'diary')).toEqual({ source: 'diary', q: '빵집', near: '37.55,126.92', submit: null })
  expect((await events(page, 'results')).at(-1).map(row => [row.name, row.provider, row.region])).toEqual([
    ['빵집 연남점', 'KAKAO', '서울특별시 마포구'], ['빵집 망원점', 'KAKAO', '서울특별시 마포구'],
  ])

  await options.first().click()
  expect(await events(page, 'select-mine')).toEqual([{ id: 3, name: '동네 빵집', latitude: 37.55, longitude: 126.92 }])
  await expect(combobox(box)).toHaveValue('')
  await expect(options).toHaveCount(0)
  expect((await events(page, 'results')).at(-1)).toEqual([])
  expect(await events(page, 'clear')).toEqual([])
  expect(state.external).toEqual([])
  expect(state.errors).toEqual([])
})

test('두 글자 미만은 요청하지 않고, 한글 조합 중에도 최신 값으로 검색하며 조합 Enter는 무시한다', async ({ page }, info) => {
  const state = await mock(page)
  const box = await mount(page, info)
  const input = combobox(box)
  await input.fill('빵')
  await expect(box.getByText('두 글자 이상 입력해 주세요.', { exact: true })).toBeVisible()
  await input.press('Enter')
  await page.waitForTimeout(500)
  expect(state.calls).toEqual([])

  await input.fill('')
  const client = await page.context().newCDPSession(page)
  await input.focus()
  await client.send('Input.imeSetComposition', { text: '빵', selectionStart: 1, selectionEnd: 1 })
  await client.send('Input.insertText', { text: '빵' })
  await client.send('Input.imeSetComposition', { text: '지', selectionStart: 1, selectionEnd: 1 })
  // Still composing: the value is already searched, and an Enter that commits the syllable does nothing.
  await input.evaluate(element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })))
  await expect(box.getByRole('option').first()).toBeVisible()
  expect(state.calls.map(call => [call.source, call.q]).sort()).toEqual([['diary', '빵지'], ['mine', '빵지']])
  expect(await events(page, 'select-mine')).toEqual([])
  expect(state.errors).toEqual([])
})

test('키보드로 옮기고 고르며 Esc는 목록을 닫은 뒤 입력을 지운다', async ({ page }, info) => {
  const state = await mock(page)
  const box = await mount(page, info)
  const input = combobox(box)
  await input.fill('빵집')
  const options = box.getByRole('option')
  await expect(options).toHaveCount(3)

  await input.press('ArrowDown')
  await expect(options.nth(0)).toHaveAttribute('aria-selected', 'true')
  await input.press('ArrowDown')
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(input).toHaveAttribute('aria-activedescendant', await options.nth(1).getAttribute('id'))
  expect((await events(page, 'focus-result')).map(row => row.name)).toEqual(['빵집 연남점'])
  await input.press('ArrowUp')
  await input.press('ArrowUp')
  await expect(options.nth(2)).toHaveAttribute('aria-selected', 'true')

  await input.press('Escape')
  await expect(input).toHaveAttribute('aria-expanded', 'false')
  await expect(input).toHaveValue('빵집')
  await input.press('Escape')
  await expect(input).toHaveValue('')
  expect((await events(page, 'clear')).length).toBe(1)

  await input.fill('빵집')
  await expect(options).toHaveCount(3)
  await input.press('ArrowDown')
  await input.press('ArrowDown')
  await input.press('Enter')
  expect((await events(page, 'select-location')).map(row => [row.name, row.latitude, row.longitude, row.provider])).toEqual([['빵집 연남점', 37.556, 126.971, 'KAKAO']])
  expect(sources(state).filter(source => source === 'server')).toEqual([])
  expect(state.errors).toEqual([])
})

test('늦게 도착한 이전 검색어의 응답은 버린다', async ({ page }, info) => {
  let release
  const held = new Promise(resolve => { release = resolve })
  const state = await mock(page, {
    mine: () => ({ json: { places: [] } }),
    diary: q => ({ wait: q === '느린' ? held : undefined, json: { provider: 'KAKAO', results: [hit(q, `${q} 결과`)], submitRequired: false } }),
  })
  const box = await mount(page, info)
  await combobox(box).fill('느린')
  await expect.poll(() => state.calls.filter(call => call.q === '느린').length).toBe(2)
  await combobox(box).fill('빠른')
  await expect(box.getByRole('option')).toContainText(['빠른 결과'])
  release()
  await page.waitForTimeout(300)
  await expect(box.getByRole('option')).toHaveCount(1)
  await expect(box.getByRole('option')).toContainText('빠른 결과')
  expect(state.errors).toEqual([])
})

test('429는 기다릴 시간을 알리고 대체 검색을 하지 않으며 내 장소는 보인다', async ({ page }, info) => {
  const state = await mock(page, { diary: () => ({ status: 429, json: { code: 'PLACE_SEARCH_RATE_LIMITED', retryAfterSeconds: 12 } }) })
  const box = await mount(page, info)
  await combobox(box).fill('빵집')
  await expect(box.locator('.map-search__note--error')).toHaveText('검색이 너무 잦습니다. 12초 뒤에 다시 시도해 주세요.')
  await expect(box.getByRole('option')).toHaveCount(1)
  await combobox(box).press('Enter')
  await expect.poll(() => sources(state).filter(source => source === 'diary').length).toBe(2)
  await expect(box.locator('.map-search__note--error')).toBeVisible()
  expect(sources(state)).not.toContain('server')
  expect(state.errors).toEqual([])
})

test('내 장소 검색이 실패해도 새 위치는 보인다', async ({ page }, info) => {
  const state = await mock(page, { mine: () => ({ status: 500, json: {} }) })
  const box = await mount(page, info)
  await combobox(box).fill('빵집')
  await expect(box.getByRole('option')).toHaveCount(3)
  await expect(box.getByText('내 장소를 찾지 못했습니다.', { exact: true })).toBeVisible()
  expect(state.errors).toEqual([])
})

for (const how of ['Enter', 'button']) {
  test(`해외·주소에서 더 찾기(${how})는 일기 검색 다음에 서버 검색을 부르고 새 위치를 바꾼다`, async ({ page }, info) => {
    const state = await mock(page, {
      mine: () => ({ json: { places: [] } }),
      diary: () => ({ json: { provider: 'NOMINATIM', results: [], submitRequired: true } }),
    })
    const box = await mount(page, info)
    await combobox(box).fill('Tokyo Station')
    await expect(box.getByText('‘Tokyo Station’ 검색 결과가 없습니다.', { exact: true }).last()).toBeVisible()
    expect(sources(state).sort()).toEqual(['diary', 'mine'])
    state.calls.length = 0

    if (how === 'Enter') await combobox(box).press('Enter')
    else await box.getByRole('button', { name: '해외·주소에서 더 찾기' }).click()
    await expect(box.getByRole('option')).toContainText(['Tokyo Station'])
    await expect(box.getByText('검색: OpenStreetMap', { exact: true })).toBeVisible()
    await expect(box.getByRole('button', { name: '해외·주소에서 더 찾기' })).toHaveCount(0)
    expect(sources(state)).toEqual(['diary', 'server'])
    await combobox(box).press('Enter')
    await page.waitForTimeout(200)
    expect(sources(state)).toEqual(['diary', 'server'])
    expect(state.errors).toEqual([])
  })
}

test('카카오 결과가 있으면 Enter는 다시 묻지 않고, 더 찾기 버튼은 서버 검색으로 바꾼다', async ({ page }, info) => {
  const state = await mock(page)
  const box = await mount(page, info)
  await combobox(box).fill('빵집')
  await expect(box.getByRole('option')).toHaveCount(3)
  state.calls.length = 0
  await combobox(box).press('Enter')
  await page.waitForTimeout(200)
  expect(state.calls).toEqual([])
  await box.getByRole('button', { name: '해외·주소에서 더 찾기' }).click()
  await expect(box.getByRole('option')).toContainText(['동네 빵집', 'Tokyo Station'])
  expect(sources(state)).toEqual(['server'])
  expect(state.errors).toEqual([])
})

test('지우기 버튼, expose, disabled', async ({ page }, info) => {
  await mock(page)
  const box = await mount(page, info)
  await page.evaluate(() => window.searchBox.focus())
  await expect(combobox(box)).toBeFocused()
  await combobox(box).fill('빵집')
  await expect(box.getByRole('option')).toHaveCount(3)
  await box.getByRole('button', { name: '검색어 지우기' }).click()
  await expect(combobox(box)).toHaveValue('')
  await expect(combobox(box)).toBeFocused()
  expect((await events(page, 'clear')).length).toBe(1)
  await combobox(box).fill('빵집')
  await page.evaluate(() => window.searchBox.clear())
  await expect(combobox(box)).toHaveValue('')
  expect((await events(page, 'clear')).length).toBe(2)

  const disabled = await mount(page, info, { props: { disabled: true } })
  await expect(combobox(disabled)).toBeDisabled()
})

for (const theme of ['default', 'toss']) {
  test(`${theme} 테마에서 글자 대비와 크기가 충분하고 잘리지 않는다`, async ({ page }, info) => {
    const state = await mock(page, {
      diary: q => q === '오류' ? { status: 500, json: {} } : ({ json: { provider: 'KAKAO', results: [hit('k1', '아주 긴 이름의 동네 빵집 연남동 본점 그리고 카페', { address: '서울특별시 마포구 동교로 123길 45 지하 1층 101호' })], submitRequired: false } }),
    })
    const box = await mount(page, info, { theme })
    await combobox(box).fill('빵집')
    await expect(box.getByRole('option')).toHaveCount(2)
    await combobox(box).press('ArrowDown')

    for (const dialog of [false, true]) {
      // Full screen turns the map root into a dialog, which has its own global text rules.
      if (dialog) await box.evaluate(element => element.setAttribute('role', 'dialog'))
      for (const selector of ['.map-search__input', '.map-search__group-label', '.map-search__name', '.map-search__secondary', '.map-search__more', '.map-search__credit', '.map-search__privacy', '.map-search__clear span']) {
        for (const element of await box.locator(selector).all()) await expectTextContrast(element)
      }
    }
    if (isMobile(info)) {
      for (const element of await box.locator('.map-search__input, .map-search__clear, .map-search__option, .map-search__more').all()) {
        expect((await element.boundingBox()).height).toBeGreaterThanOrEqual(44)
      }
    }
    const clipped = await box.locator('.map-search__popup *').evaluateAll(elements => elements.filter(element => element.clientWidth && element.scrollWidth > element.clientWidth + 1).map(element => element.className))
    expect(clipped).toEqual([])
    await page.screenshot({ path: info.outputPath(`map-search-${theme}.png`) })
    const clearBackground = await box.locator('.map-search__clear').evaluate(element => getComputedStyle(element).backgroundColor + ' ' + getComputedStyle(element).backgroundImage)
    expect(clearBackground).toBe('rgba(0, 0, 0, 0) none')
    // Error and short-query messages, still inside the dialog.
    await combobox(box).fill('오류')
    await expectTextContrast(box.locator('.map-search__note--error'))
    await combobox(box).fill('빵')
    await expectTextContrast(box.locator('.map-search__hint'))
    expect(state.errors).toEqual([])
  })
}
