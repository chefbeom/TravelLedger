import { expect, test } from '@playwright/test'

// 여행 도구 줄과 공유 대화상자를 지도 없이 직접 마운트해 확인한다(홈 연결은 4C).
const LONG = '부모님과 아이들까지 다 같이 다녀온 아주 긴 이름의 가족 여행 '.repeat(2).trim()
const PLANS = [
  { id: 1, name: '제주 여행', startDate: '2026-10-01', endDate: '2026-10-03' },
  { id: 2, name: '교토 여행' },
]
const MANY = [{ id: 9, name: LONG, startDate: '2026-12-01' }, ...Array.from({ length: 30 }, (_, index) => ({ id: index + 10, name: `여행 ${index + 1}` }))]
const jeju = { planId: 1, planName: '제주 여행', memoryDate: '2026-10-01' }
const kyoto = { planId: 2, planName: '교토 여행', memoryDate: '2026-11-03' }
const OVERVIEW = {
  markers: [{ id: 11, ...jeju, title: '공항' }, { id: 12, ...jeju, title: LONG }, { id: 21, ...kyoto, title: '기요미즈데라' }],
  photoPins: [{ mediaId: 61, clusterId: 5, ...jeju, title: '바다' }, { mediaId: 71, clusterId: 7, ...kyoto, title: '골목' }],
  photoClusters: [{ id: 5, ...jeju, photoCount: 1 }, { id: 7, ...kyoto, photoCount: 1 }],
  routes: [{ id: 101, planId: 1, planName: '제주 여행', routeDate: '2026-10-01', title: '해안 도로' }, { id: 201, planId: 2, planName: '교토 여행', routeDate: '2026-11-03' }],
}
const TOKEN = 'fixture token/+1'
const RECORD = { id: 'myTrips:11', sourceRecordId: 11, sourceLayer: 'myTrips', planId: 1, title: LONG, memoryDate: '2026-10-01' }
const isPhone = info => info.project.name.includes('mobile')

async function mount(page, { theme = 'default', show = 'bar', bar = {}, dialog = {}, fullscreen = false, api = {} } = {}) {
  const server = { overview: 0, shares: [], console: [], errors: [], failOverview: 0, failShare: '', holdOverview: null, holdShare: null, ...api }
  page.on('console', message => server.console.push(message.text()))
  page.on('pageerror', error => server.errors.push(error.message))
  await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: { message: 'fixture' } }))
  await page.route('**/api/auth/csrf', route => route.fulfill({ json: { token: 'fixture-csrf' } }))
  await page.route('**/api/travel/my-map', async route => {
    server.overview += 1
    if (server.holdOverview) await server.holdOverview
    if (server.failOverview-- > 0) return route.fulfill({ status: 500, json: { message: '지도 데이터를 읽지 못했습니다.' } })
    return route.fulfill({ json: OVERVIEW })
  })
  await page.route('**/api/travel/map-shares', async route => {
    server.shares.push({ method: route.request().method(), body: route.request().postDataJSON() })
    if (server.holdShare) await server.holdShare
    if (server.failShare) return route.fulfill({ status: 400, json: { message: server.failShare } })
    return route.fulfill({ json: { token: TOKEN } })
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async ({ theme, show, bar, dialog, fullscreen, plans }) => {
    document.documentElement.dataset.theme = theme
    const { createApp, h, reactive } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Toolbar } = await import('/src/components/record-map/TripToolbar.vue')
    const { default: Share } = await import('/src/components/record-map/TripShareDialog.vue')
    const style = document.createElement('style')
    style.textContent = `
      #trip-fixture { position: fixed; z-index: 1150; inset: 0; background: var(--surface-soft-strong, #ddd); }
      #trip-fixture .trip-column { position: absolute; top: 60px; left: 8px; width: 360px; }
      @media (max-width: 760px) { #trip-fixture .trip-column { right: 8px; width: auto; } }`
    document.head.append(style)
    const host = document.createElement('div')
    host.id = 'trip-fixture'
    host.innerHTML = '<div class="record-map-hub"><div class="trip-column"></div></div>'
    if (fullscreen) host.setAttribute('role', 'dialog')
    const shell = document.querySelector('.app-shell')
    shell.append(host)
    const state = window.fixture = reactive({ show,
      bar: { plans, planId: '', notice: '', selectedRecord: null, playDisabled: false, ...bar },
      dialog: { plans, planId: '', open: false, ...dialog } })
    const events = window.events = []
    const log = name => value => events.push([name, value === undefined ? null : value])
    createApp({ render: () => state.show.includes('bar') ? h(Toolbar, { ...state.bar,
      'onSelect-plan': value => { events.push(['select-plan', value]); state.bar.planId = value },
      'onAdd-photos': value => events.push(['add-photos', { ...value, files: value.files.map(file => file.name) }]),
      'onOpen-record-editor': value => events.push(['open-record-editor', value.files ? { ...value, files: value.files.map(file => file.name) } : { ...value }]),
      onPlay: log('play'), 'onOpen-import': log('open-import'), 'onOpen-memories': log('open-memories'), 'onOpen-setup': log('open-setup'),
      'onCreate-travel': log('create-travel'), 'onOpen-routes': log('open-routes'),
      onShare: () => { events.push(['share', null]); state.dialog.open = true },
      'onDismiss-notice': () => { events.push(['dismiss-notice', null]); state.bar.notice = '' },
    }) : null }).mount(host.querySelector('.trip-column'))
    const mountPoint = document.createElement('div')
    shell.append(mountPoint)
    createApp({ render: () => h(Share, { ...state.dialog, onChanged: (...args) => events.push(['changed', args.length]),
      onClose: () => { events.push(['close', null]); state.dialog.open = false } }) }).mount(mountPoint)
  }, { theme, show, bar, dialog, fullscreen, plans: PLANS })
  return server
}

const bar = page => page.locator('.trip-bar')
const share = page => page.getByRole('dialog', { name: '여행 지도 공유' })
const events = (page, name) => page.evaluate(name => window.events.filter(event => event[0] === name).map(event => event[1]), name)
const set = (page, patch) => page.evaluate(patch => {
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'bar' || key === 'dialog') Object.assign(window.fixture[key], value)
    else window.fixture[key] = value
  }
}, patch)
const deferred = () => {
  let release
  const promise = new Promise(resolve => { release = resolve })
  return { promise, release }
}

// 보이는 글자마다 실제 글자색(-webkit-text-fill-color)과 뒤 배경의 대비를 잰다. 그라데이션은 가장 나쁜 색으로 잰다.
async function lowContrast(locator) {
  return locator.evaluate(root => {
    const rgba = value => (value.match(/[\d.]+/g) || []).map(Number)
    const blend = (top, bottom) => { const a = top[3] ?? 1; return [0, 1, 2].map(i => top[i] * a + bottom[i] * (1 - a)) }
    const backdrops = element => {
      const layers = []
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node)
        const stops = style.backgroundImage.includes('gradient') ? (style.backgroundImage.match(/rgba?\([^)]+\)/g) || []).map(rgba) : []
        const color = rgba(style.backgroundColor)
        if (stops.length) { layers.push(stops); if (stops.every(stop => (stop[3] ?? 1) === 1)) break }
        if (color.length && (color[3] ?? 1) > 0) { layers.push([color]); if ((color[3] ?? 1) === 1) break }
      }
      return layers.reverse().reduce((bases, stops) => bases.flatMap(base => stops.map(stop => blend(stop, base))).slice(0, 16), [[255, 255, 255]])
    }
    const luminance = color => color.slice(0, 3).map(v => v / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    const failures = []
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!element.getClientRects().length || element.closest(':disabled, .amount-privacy-control, option')) continue
      if (element.getBoundingClientRect().width <= 1) continue
      const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
      if (!own && !['INPUT', 'SELECT'].includes(element.tagName)) continue
      if (element.type === 'file') continue
      const fill = rgba(getComputedStyle(element).webkitTextFillColor)
      const ratio = Math.min(...backdrops(element).map(background => {
        const [a, b] = [luminance(blend(fill, background)), luminance(background)].sort((x, y) => y - x)
        return (a + .05) / (b + .05)
      }))
      if (ratio < 4.5) failures.push(`${element.tagName}.${element.className} "${(element.value || element.textContent).trim().slice(0, 20)}" ${ratio.toFixed(2)}`)
    }
    return failures
  })
}

// 글자가 잘린 버튼·제목(말줄임을 쓰는 select는 제외).
const clipped = locator => locator.evaluate(root => [...root.querySelectorAll('button, a, h2, h3, span, strong, small, p')]
  .filter(element => element.getClientRects().length && element.getBoundingClientRect().width > 1)
  .filter(element => getComputedStyle(element).display !== 'inline')
  // 옆으로 넘치거나, 넘침을 숨기는 상자(말줄임·줄 수 제한)에서 아래가 잘린 것.
  .filter(element => element.scrollWidth - element.clientWidth > 1
    || (getComputedStyle(element).overflowY !== 'visible' && element.scrollHeight - element.clientHeight > 1))
  .map(element => `${element.tagName}.${element.className} "${element.textContent.trim().slice(0, 20)}"`))

async function check(page, info, target, label) {
  await expect(target).toBeVisible()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath(`${label}.png`) })
  expect.soft(await lowContrast(target), `${label}: 대비`).toEqual([])
  expect.soft(await clipped(target), `${label}: 잘린 글자`).toEqual([])
  expect.soft(await target.evaluate(root => root.scrollWidth - root.clientWidth), `${label}: 옆 넘침`).toBeLessThanOrEqual(0)
  if (isPhone(info)) {
    for (const control of await target.locator('button:visible, a:visible, select:visible, input:visible:not([type="file"]):not([type="radio"]):not([type="number"])').all()) {
      if (await control.evaluate(element => Boolean(element.closest('.amount-privacy-control')))) continue
      const box = await control.boundingBox()
      if (box.width <= 1) continue
      expect.soft(box.height, `${label} ${await control.evaluate(element => element.outerHTML.slice(0, 90))}`).toBeGreaterThanOrEqual(44)
    }
  }
}

for (const theme of ['default', 'toss']) {
  test(`도구 줄의 모든 상태가 읽히고 잘리지 않는다 (${theme})`, async ({ page }, info) => {
    const server = await mount(page, { theme })
    const toolbar = bar(page)
    const width = async () => (await toolbar.boundingBox()).width
    await set(page, { bar: { plans: [] } })
    await check(page, info, toolbar, `${theme}-bar-no-trips`)
    await expect(toolbar.locator('.travel-map-trip-select option')).toHaveText(['전체 여행'])
    await expect(toolbar.getByRole('heading', { name: '내 여행 지도' })).toBeAttached()
    if (isPhone(info)) {
      expect((await toolbar.boundingBox()).height).toBeLessThanOrEqual(60)
    } else {
      expect(await width()).toBe(360)
      await expect(toolbar.getByRole('heading', { name: '내 여행 지도' })).toBeVisible()
    }
    await set(page, { bar: { plans: [PLANS[0]], planId: 1 } })
    await expect(toolbar.getByRole('combobox', { name: '여행 선택' })).toHaveValue('1')
    await check(page, info, toolbar, `${theme}-bar-one-trip`)
    await set(page, { bar: { plans: MANY, planId: 9, playDisabled: true } })
    await expect(toolbar.getByRole('button', { name: '여정 재생' })).toBeDisabled()
    await expect(toolbar.locator('option').nth(2)).toHaveText('여행 1 · 기간 없음')
    await check(page, info, toolbar, `${theme}-bar-long-names`)
    await set(page, { bar: { notice: `${LONG} · 기록 3건 · 사진 4장을 저장했습니다.`, playDisabled: false } })
    await expect(toolbar.locator('.travel-map-import-notice')).toContainText('기록 3건 · 사진 4장')
    await check(page, info, toolbar, `${theme}-bar-notice`)
    await set(page, { bar: { selectedRecord: RECORD } })
    await expect(toolbar.locator('.travel-map-selected-record')).toContainText(`선택: ${LONG} · 2026-10-01`)
    await check(page, info, toolbar, `${theme}-bar-selected-record`)
    await set(page, { bar: { notice: '', selectedRecord: null } })
    await toolbar.getByRole('button', { name: '여행 메뉴' }).click()
    const menu = toolbar.getByRole('group', { name: '여행 메뉴 항목' })
    await expect(menu.getByRole('button')).toHaveText(['＋ 사진·GPX·장소 추가', '기록 목록·편집', '여행 정보 수정', '새 여행 만들기', '경로 관리', '지도 공유'])
    for (const item of await menu.getByRole('button').all()) await expect(item).toBeInViewport({ ratio: 1 })
    await check(page, info, toolbar, `${theme}-bar-menu`)
    const box = await menu.boundingBox()
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width)
    expect(server.errors).toEqual([])
  })

  test(`공유 대화상자의 모든 상태가 읽히고 잘리지 않는다 (${theme})`, async ({ page }, info) => {
    const hold = deferred()
    const server = await mount(page, { theme, show: '', api: { holdOverview: hold.promise, failOverview: 1 } })
    await set(page, { dialog: { open: true, plans: [...PLANS, { id: 9, name: LONG }] } })
    const sheet = share(page)
    const panel = page.locator('.travel-map-share-modal__dialog')
    const create = sheet.getByRole('button', { name: '공유 URL 생성' })
    await expect(sheet.getByRole('status')).toHaveText('사진 지도 데이터를 불러오는 중입니다...')
    await expect(create).toBeDisabled()
    await check(page, info, panel, `${theme}-share-loading`)
    server.holdOverview = null
    hold.release()
    await expect(sheet.getByRole('alert')).toHaveText('지도 데이터를 읽지 못했습니다.')
    await expect(create).toBeDisabled()
    await check(page, info, panel, `${theme}-share-load-error`)
    await sheet.getByRole('button', { name: '다시 시도' }).click()
    await expect(create).toBeEnabled()
    await check(page, info, panel, `${theme}-share-no-link`)
    const excluded = sheet.getByRole('button', { name: /^공항/ })
    const other = sheet.getByRole('button', { name: /^기요미즈데라/ })
    await excluded.click()
    // 제외한 항목은 눈으로 구분되어야 한다.
    await expect(excluded.locator('span')).toHaveCSS('text-decoration-line', 'line-through')
    await expect(other.locator('span')).toHaveCSS('text-decoration-line', 'none')
    await expect(excluded).toHaveCSS('border-top-style', 'dashed')
    await excluded.scrollIntoViewIfNeeded()
    await check(page, info, panel, `${theme}-share-excluded`)

    const holdShare = deferred()
    server.holdShare = holdShare.promise
    await create.click()
    await expect(sheet.getByRole('button', { name: '생성 중...' })).toBeDisabled()
    await check(page, info, panel, `${theme}-share-saving`)
    server.holdShare = null
    holdShare.release()
    const copy = sheet.getByRole('button', { name: '복사' })
    await copy.scrollIntoViewIfNeeded()
    await check(page, info, panel, `${theme}-share-active-link`)
    await copy.click()
    await check(page, info, panel, `${theme}-share-copied`)

    server.failShare = '공유할 수 없는 여행이 포함되어 있습니다. 다시 확인해 주세요.'
    await create.click()
    await expect(sheet.getByRole('alert')).toHaveText(server.failShare)
    await sheet.getByRole('alert').scrollIntoViewIfNeeded()
    await expect(sheet.locator('.travel-map-share-result')).toHaveCount(0)
    await check(page, info, panel, `${theme}-share-error`)
    // 누를 때마다 고른 목록이 줄어들므로 늘 첫 번째를 누른다.
    const active = sheet.locator('.travel-map-share-chip.is-active')
    for (let left = await active.count(); left > 0; left -= 1) await active.first().click()
    await expect(active).toHaveCount(0)
    await expect(create).toBeDisabled()
    await check(page, info, panel, `${theme}-share-nothing-selected`)
    expect(server.errors).toEqual([])
  })

  test(`전체 화면(role=dialog) 안에서도 도구 줄 글자가 읽힌다 (${theme})`, async ({ page }) => {
    await mount(page, { theme, fullscreen: true, bar: { notice: '저장했습니다.', selectedRecord: RECORD } })
    expect(await lowContrast(bar(page))).toEqual([])
    await bar(page).getByRole('button', { name: '여행 메뉴' }).click()
    expect(await lowContrast(bar(page))).toEqual([])
  })
}

test('도구 줄의 선택, 메뉴, 사진 고르기가 부모에게 전달된다', async ({ page }) => {
  await mount(page, { bar: { notice: '저장했습니다.', selectedRecord: RECORD } })
  const toolbar = bar(page)
  await toolbar.getByRole('combobox', { name: '여행 선택' }).selectOption('2')
  expect(await events(page, 'select-plan')).toEqual(['2'])
  await toolbar.getByRole('button', { name: '여정 재생' }).click()
  await toolbar.getByRole('button', { name: '알림 닫기' }).click()
  await expect(toolbar.locator('.travel-map-import-notice')).toHaveCount(0)

  const more = toolbar.getByRole('button', { name: '여행 메뉴' })
  const menu = toolbar.getByRole('group', { name: '여행 메뉴 항목' })
  for (const label of ['＋ 사진·GPX·장소 추가', '기록 목록·편집', '여행 정보 수정', '새 여행 만들기', '경로 관리']) {
    await more.click()
    await expect(more).toHaveAttribute('aria-expanded', 'true')
    await menu.getByRole('button', { name: label }).click()
    await expect(menu).toBeHidden()
    await expect(more).toBeFocused()
  }
  expect(await events(page, 'open-import')).toEqual([{ planId: '2' }])
  expect(await events(page, 'open-memories')).toEqual([{ planId: '2' }])
  for (const name of ['play', 'open-setup', 'create-travel', 'open-routes', 'dismiss-notice']) expect(await events(page, name), name).toHaveLength(1)
  await more.press('Enter')
  await expect(menu.getByRole('button').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(more).toBeFocused()
  await more.click()
  await toolbar.getByRole('heading', { name: '내 여행 지도' }).dispatchEvent('pointerdown')
  await expect(menu).toBeHidden()

  const file = { name: 'a.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }
  const pick = async name => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), toolbar.getByRole('button', { name, exact: true }).click()])
    expect(chooser.isMultiple()).toBe(true)
    await chooser.setFiles(file)
  }
  await pick('사진 추가')
  expect(await events(page, 'add-photos')).toEqual([{ planId: '2', mode: 'photos', files: ['a.jpg'] }])
  await toolbar.getByRole('button', { name: '이 기록 수정' }).click()
  await pick('이 기록에 사진 추가')
  expect(await events(page, 'open-record-editor')).toEqual([{ planId: 1, recordId: 11 }, { planId: 1, recordId: 11, files: ['a.jpg'] }])
  expect(await events(page, 'add-photos')).toHaveLength(1)
})

test('⋯ 메뉴에서 연 공유 대화상자는 닫으면 ⋯로 초점이 돌아온다', async ({ page }) => {
  await mount(page)
  const more = bar(page).getByRole('button', { name: '여행 메뉴' })
  const sheet = share(page)
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => sheet.getByRole('button', { name: '닫기', exact: true }).click(),
    () => sheet.getByRole('button', { name: '취소', exact: true }).click(),
  ]) {
    await more.click()
    await bar(page).getByRole('button', { name: '지도 공유' }).click()
    await expect(sheet).toHaveAttribute('aria-modal', 'true')
    await expect(sheet.getByRole('textbox', { name: '공유 제목' })).toBeFocused()
    await close()
    await expect(sheet).toHaveCount(0)
    await expect(more).toBeFocused()
  }
  expect(await events(page, 'close')).toHaveLength(3)
})

test('공유 요청과 토큰은 옛 화면과 같다', async ({ page }) => {
  const server = await mount(page, { show: '' })
  expect(server.overview).toBe(0)
  await set(page, { dialog: { open: true } })
  const sheet = share(page)
  await expect(sheet.getByText('공개 URL을 가진 사람은 로그인 없이 선택한 여행 지도를 읽기 전용으로 볼 수 있습니다.')).toBeVisible()
  await expect(sheet.getByText('2개 선택')).toBeVisible()
  await expect(sheet.locator('.travel-map-share-chip')).toHaveText(['교토 여행4개 항목', '제주 여행5개 항목'])
  await expect(sheet.locator('[data-modal-close]')).toHaveCount(1)

  // 머리글에 금액 설정이 옮겨 앉고, Esc는 펼친 설정부터 접는다.
  const privacy = sheet.locator('[data-amount-privacy-slot] .amount-privacy-control')
  await expect(privacy).toHaveCount(1)
  await privacy.locator('summary').click()
  await page.keyboard.press('Escape')
  await expect(privacy).not.toHaveAttribute('open', '')
  await expect(sheet).toBeVisible()

  await sheet.getByRole('textbox', { name: '공유 제목' }).fill('가족 공유')
  await sheet.getByRole('button', { name: /^공항/ }).click()
  await sheet.getByRole('button', { name: /^바다/ }).click()
  await sheet.getByRole('button', { name: /^해안 도로/ }).click()
  await sheet.getByRole('button', { name: /^기요미즈데라/ }).click()
  await expect(sheet.getByText('장소 2 · 사진 1 · 경로 1')).toBeVisible()
  // 여행을 빼면 그 여행의 제외 항목도 빠진다.
  await sheet.getByRole('button', { name: /^교토 여행/ }).click()
  await expect(sheet.getByText('장소 1 · 사진 1 · 경로 1')).toBeVisible()
  await sheet.getByRole('button', { name: '공유 URL 생성' }).click()
  const url = sheet.getByRole('textbox', { name: '공유 URL' })
  const expected = await page.evaluate(token => `${location.origin}${location.pathname}#travel-share/${encodeURIComponent(token)}`, TOKEN)
  await expect(url).toHaveValue(expected)
  await expect(url).toHaveAttribute('readonly', '')
  const link = sheet.getByRole('link', { name: '열기' })
  await expect(link).toHaveAttribute('href', expected)
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  expect(server.shares).toEqual([{ method: 'POST', body: { title: '가족 공유', planIds: [1], excludedRecordIds: [11], excludedMediaIds: [61], excludedRouteIds: [101] } }])
  expect(await events(page, 'changed')).toEqual([0])

  // 토큰은 입력 칸과 열기 링크 말고는 어디에도 없다.
  const leaks = await page.evaluate(token => {
    const encoded = encodeURIComponent(token)
    const has = value => String(value).includes(encoded) || String(value).includes(token)
    return {
      attributes: [...document.querySelectorAll('*')].flatMap(element => [...element.attributes].filter(attribute => has(attribute.value)).map(attribute => `${element.tagName}.${attribute.name}`)).sort(),
      text: has(document.body.textContent),
      stored: has(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state, location.href, document.cookie])),
      events: has(JSON.stringify(window.events)),
    }
  }, TOKEN)
  expect(leaks).toEqual({ attributes: ['A.href', 'INPUT.value'], text: false, stored: false, events: false })
  expect(server.console.filter(line => line.includes('fixture token') || line.includes('fixture%20token'))).toEqual([])

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await sheet.getByRole('button', { name: '복사' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(expected)
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('denied')) })
  await sheet.getByRole('button', { name: '복사' }).click()
  await expect(sheet.getByRole('alert')).toHaveText('클립보드 복사에 실패했습니다. 링크를 직접 복사해 주세요.')

  // 고른 것을 바꾸면 만든 링크를 지운다.
  await sheet.getByRole('button', { name: /^공항/ }).click()
  await expect(url).toHaveCount(0)

  // 다시 열면 처음 상태이고 목록을 새로 읽는다.
  await sheet.getByRole('button', { name: '취소' }).click()
  await set(page, { dialog: { open: true } })
  await expect(sheet.getByRole('textbox', { name: '공유 제목' })).toHaveValue('')
  await expect(sheet.getByText('장소 0 · 사진 0 · 경로 0')).toBeVisible()
  await expect(url).toHaveCount(0)
  await expect(sheet.getByRole('alert')).toHaveCount(0)
  expect(server.overview).toBe(2)
})

test('보고 있던 여행만 골라서 열고, 없는 id면 모두 고른다', async ({ page }) => {
  const server = await mount(page, { show: '' })
  const sheet = share(page)
  for (const [planId, chosen] of [['2', ['교토 여행']], [[1, 2], ['교토 여행', '제주 여행']], [999, ['교토 여행', '제주 여행']], ['', ['교토 여행', '제주 여행']]]) {
    await set(page, { dialog: { open: true, planId } })
    await expect(sheet.locator('.travel-map-share-chip.is-active strong')).toHaveText(chosen)
    await page.keyboard.press('Escape')
    await expect(sheet).toHaveCount(0)
  }
  expect(server.shares).toEqual([])
})
