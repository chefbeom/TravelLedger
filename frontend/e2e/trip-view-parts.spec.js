import { expect, test } from '@playwright/test'

// 여행 보기의 부품(사진 시트, 재생 시트, 여행 목록)을 지도 없이 직접 마운트해 확인한다.
// 로그인 화면 위에 `.unified-map` 상자와 지도 출처(.leaflet-bottom) 대역을 만든다.
const PIXEL = '/__mock-photo/1.svg'
const PIXEL_BODY = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#588157"/></svg>'
const LONG = '부모님과 함께 천천히 다녀온 아주 긴 이름의 가을 제주 한 바퀴 여행 '.repeat(2).trim()
const SUMMARY = { id: 'myTrips:501', sourceId: 501, title: LONG, category: '풍경', photoCount: 13, memoryCount: 2, maxDistanceMeters: '42.345',
  country: '대한민국', region: '제주특별자치도', placeName: '바닷가 산책로', memoryDate: '2026-10-02', memoryTime: '14:30:00', latitude: 33.4, longitude: 126.5,
  representativeMediaId: 'myTrips:2', sourceRepresentativeMediaId: 2, representativeOverride: true }
const PHOTOS = Array.from({ length: 13 }, (_, index) => ({ id: index + 1, mediaId: `myTrips:${index + 1}`, sourceMediaId: index + 1, contentUrl: PIXEL,
  originalFileName: `사진-${index + 1}.jpg`, gpsLatitude: 33 + index / 1000, gpsLongitude: 126 + index / 1000 }))
const DAYS = [1, 2].map(number => ({ key: `90:2026-10-0${number + 1}`, planId: 90, date: `2026-10-0${number + 1}`, dayNumber: number, photoCount: 7, label: `${LONG} · ${number}일차 · 2026-10-0${number + 1}` }))
const PLAYBACK = { days: DAYS, selectedDayKey: DAYS[0].key, isPlaying: false, photoIndex: 0, photoCount: 7, speedSeconds: 4, routeCount: 2, routeDistanceKm: 12.34, routeFollowEnabled: true, transitionCountdown: 0, transitionDayLabel: '' }
const ROWS = {
  markers: [{ id: 'myTrips:1', planId: 90, planName: LONG, title: LONG, memoryDate: '2026-10-02' }],
  photoPins: [], photoClusters: [],
  routes: [
    { id: 'myTrips:11', planId: 90, planName: LONG, title: LONG, routeDate: '2026-10-02', distanceKm: 4.2, durationMinutes: 65, stepCount: 6000, transportMode: '도보' },
    { id: 'myTrips:12', planId: 90, planName: LONG, title: '둘째 날 걷기', routeDate: '2026-10-04', distanceKm: 8.14, stepCount: 12200 },
    { id: 'myTrips:13', planId: 91, planName: '부산', title: '해안 길' },
  ],
}

const isPhone = info => info.project.name.includes('mobile')
const sizes = info => isPhone(info) ? [{ width: 390, height: 844 }, { width: 320, height: 640 }] : [{ width: 1440, height: 900 }]

async function mount(page, { theme = 'default', show = 'photos', photos = {}, playback = {} } = {}) {
  await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
  await page.route('**/api/**', route => route.fulfill({ status: 401, json: { message: 'fixture' } }))
  await page.route('**/*.tile.openstreetmap.org/**', route => route.abort())
  await page.route('**/__mock-photo/**', route => route.fulfill({ contentType: 'image/svg+xml', body: PIXEL_BODY }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async ({ theme, show, photos, playback, rows }) => {
    document.documentElement.dataset.theme = theme
    const { createApp, h, reactive, ref } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Photos } = await import('/src/components/record-map/TripPhotosSheet.vue')
    const { default: Playback } = await import('/src/components/record-map/TripPlaybackBar.vue')
    const { default: Panel } = await import('/src/components/record-map/RecordListPanel.vue')
    const lib = await import('/src/lib/recordMapList.js')
    const style = document.createElement('style')
    style.textContent = `
      .amount-privacy-control { display: none !important; }
      #parts-fixture { position: fixed; z-index: 9000; inset: 140px 0 0; }
      @media (max-width: 760px) { #parts-fixture { inset: 128px 0 0; } }
      #parts-fixture .record-map-hub, #parts-fixture .unified-map { position: relative; width: 100%; height: 100%; margin: 0; padding: 0; background: var(--surface-soft-strong, #ddd); }
      :where(#parts-fixture .leaflet-bottom) { position: absolute; right: 0; bottom: 0; font-size: 12px; }`
    document.head.append(style)
    const host = document.createElement('div')
    host.id = 'parts-fixture'
    host.innerHTML = '<div class="record-map-hub"><div class="unified-map"><div class="leaflet-bottom leaflet-right"><div class="leaflet-control-attribution">© OpenStreetMap contributors</div></div><button type="button" id="fixture-opener">열기</button><div id="fixture-mount"></div></div></div>'
    document.querySelector('.app-shell').append(host)
    const records = lib.tripRecordRows(rows), routes = lib.tripRouteRows(rows, [])
    const state = window.fixture = reactive({ show, photos, playback, tab: 'routes', selectedKey: '' })
    const events = window.events = []
    const log = name => value => events.push([name, value === undefined ? null : value])
    const part = window.part = ref(null)
    createApp({
      render: () => [
        state.show === 'photos' ? h(Photos, { ref: part, ...state.photos,
          'onSelect-photo': photo => { events.push(['select-photo', photo.mediaId]); state.photos.selectedPhotoId = photo.mediaId },
          onMore: log('more'), onRetry: log('retry'), 'onSet-representative': photo => events.push(['set-representative', photo.sourceMediaId]),
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
        state.show === 'playback' ? h(Playback, { ref: part, ...state.playback,
          'onSelect-day': log('select-day'), onToggle: log('toggle'), 'onSpeed-change': log('speed-change'), 'onRoute-follow-change': log('route-follow-change'),
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
        state.show === 'list' ? h(Panel, { ref: part, tabs: lib.TRIP_LIST_TABS, tab: state.tab, rows: state.tab === 'routes' ? routes : records, selectedKey: state.selectedKey,
          counts: { records: records.length, routes: routes.filter(row => row.kind === 'route').length },
          'onUpdate:tab': value => { state.tab = value }, onSelect: row => { events.push(['select', row.id]); state.selectedKey = lib.rowKey(row) },
          onClose: () => { events.push(['close', null]); state.show = '' } }) : null,
      ],
    }).mount(host.querySelector('#fixture-mount'))
  }, { theme, show, rows: ROWS,
    photos: { summary: SUMMARY, photos: PHOTOS.slice(0, 12), totalCount: 13, canLoadMore: true, loading: false, loadingMore: false, error: '', selectedPhotoId: 'myTrips:1', savingId: null, ...photos },
    playback: { ...PLAYBACK, ...playback } })
}

const events = (page, name) => page.evaluate(name => window.events.filter(event => event[0] === name).map(event => event[1]), name)
const set = (page, patch) => page.evaluate(patch => {
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'photos' || key === 'playback') Object.assign(window.fixture[key], value)
    else window.fixture[key] = value
  }
}, patch)
const photosSheet = page => page.getByRole('region', { name: '묶음 사진', exact: true })
const playbackSheet = page => page.getByRole('region', { name: '여정 재생', exact: true })
const listSheet = page => page.getByRole('region', { name: '목록', exact: true })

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
      if (!element.getClientRects().length || element.closest(':disabled') || element.tagName === 'OPTION') continue
      const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())
      if (!own && !['INPUT', 'SELECT'].includes(element.tagName)) continue
      if (element.type === 'range' || element.type === 'checkbox') continue
      const background = backdrop(element)
      const text = blend(rgba(getComputedStyle(element).webkitTextFillColor), background)
      const [a, b] = [luminance(text), luminance(background)].sort((x, y) => y - x)
      const ratio = (a + .05) / (b + .05)
      if (ratio < 4.5) failures.push(`${element.tagName}.${element.className} "${element.textContent.trim().slice(0, 20)}" ${ratio.toFixed(2)}`)
    }
    return failures
  })
}

// 잘린 글자(말줄임을 일부러 둔 곳은 뺀다)와 서로 겹친 글자를 찾는다. 스크롤로 가려진 부분은 보지 않는다.
async function textProblems(locator) {
  return locator.evaluate(root => {
    const found = []
    const visible = element => {
      let rect = element.getBoundingClientRect()
      let box = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom }
      for (let node = element.parentElement; node && node !== root.parentElement; node = node.parentElement) {
        if (getComputedStyle(node).overflow === 'visible' || getComputedStyle(element).position === 'absolute') continue
        const clip = node.getBoundingClientRect()
        box = { left: Math.max(box.left, clip.left), top: Math.max(box.top, clip.top), right: Math.min(box.right, clip.right), bottom: Math.min(box.bottom, clip.bottom) }
      }
      return box.right - box.left > 2 && box.bottom - box.top > 2 ? box : null
    }
    const texts = []
    for (const element of root.querySelectorAll('*')) {
      if (element.tagName === 'OPTION' || !element.checkVisibility() || element.getBoundingClientRect().width <= 2) continue
      if (![...element.childNodes].some(node => node.nodeType === 3 && node.textContent.trim())) continue
      const style = getComputedStyle(element)
      const label = `${element.tagName}.${element.className} "${element.textContent.trim().slice(0, 16)}"`
      const trimmed = style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none'
      if (!trimmed && style.display !== 'inline' && (element.scrollWidth - element.clientWidth > 1 || (style.overflow !== 'visible' && element.scrollHeight - element.clientHeight > 1))) found.push(`잘림 ${label}`)
      const range = document.createRange()
      for (const node of element.childNodes) {
        if (node.nodeType !== 3 || !node.textContent.trim()) continue
        range.selectNodeContents(node)
        const own = visible(element)
        if (!own) continue
        for (const rect of range.getClientRects()) {
          const box = { left: Math.max(rect.left, own.left), top: Math.max(rect.top + 2, own.top), right: Math.min(rect.right, own.right), bottom: Math.min(rect.bottom - 2, own.bottom) }
          if (box.right - box.left > 1 && box.bottom - box.top > 1) texts.push({ element, label, box })
        }
      }
    }
    for (const [index, a] of texts.entries()) {
      for (const b of texts.slice(index + 1)) {
        if (a.element === b.element) continue
        if (a.box.left < b.box.right - 1 && b.box.left < a.box.right - 1 && a.box.top < b.box.bottom - 1 && b.box.top < a.box.bottom - 1) found.push(`겹침 ${a.label} / ${b.label}`)
      }
    }
    return found
  })
}

async function checkSheet(page, info, sheet, label) {
  const view = page.viewportSize()
  const name = `${label}-${view.width}x${view.height}`
  await expect(sheet).toBeVisible()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
  expect(await lowContrast(sheet), name).toEqual([])
  expect(await textProblems(sheet), name).toEqual([])
  const box = await sheet.boundingBox()
  expect(box.x, name).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width, name).toBeLessThanOrEqual(view.width)
  expect(box.y, name).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height, name).toBeLessThanOrEqual(view.height)
  const attribution = await page.locator('#parts-fixture .leaflet-control-attribution').boundingBox()
  const overlaps = attribution.x < box.x + box.width && attribution.x + attribution.width > box.x && attribution.y < box.y + box.height - .5 && attribution.y + attribution.height > box.y + .5
  expect(overlaps, `${name}: 지도 출처를 덮지 않는다`).toBe(false)
  if (isPhone(info)) {
    for (const control of await sheet.locator('button:visible, input:visible:not([type="checkbox"]), select:visible, summary:visible, .travel-journey-route-toggle:visible').all()) {
      const size = await control.boundingBox()
      const what = `${name} ${await control.evaluate(element => element.outerHTML.slice(0, 100))}`
      expect(size.height, what).toBeGreaterThanOrEqual(44)
      expect(size.width, what).toBeGreaterThanOrEqual(44)
    }
  }
  expect(await sheet.evaluate(root => [root, ...root.querySelectorAll('.map-sheet__body, .record-list-scroll, .map-sheet__head')]
    .filter(element => element.scrollWidth - element.clientWidth > 0).map(element => element.className)), name).toEqual([])
  return box
}

for (const theme of ['default', 'toss']) {
  test(`사진 시트의 모든 상태가 읽히고 지도 절반을 넘지 않는다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme })
    const sheet = photosSheet(page)
    for (const size of sizes(info)) {
      await page.setViewportSize(size)
      await set(page, { photos: { summary: SUMMARY, photos: PHOTOS.slice(0, 12), loading: false, error: '', savingId: null, canLoadMore: true, loadingMore: false } })
      const box = await checkSheet(page, info, sheet, `${theme}-photos`)
      const map = await page.locator('#parts-fixture .unified-map').boundingBox()
      expect(box.height).toBeLessThanOrEqual(map.height * .5 + 1)
      if (isPhone(info)) expect(box.width).toBe(size.width)
      else expect(box.width).toBe(360)
      console.log(`[size] photos ${size.width}x${size.height} ${theme}: ${box.width}x${box.height} (map ${map.height})`)

      // 본문만 스크롤하고 머리글의 닫기는 남는다.
      const body = sheet.locator('.map-sheet__body')
      expect(await body.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true)
      await sheet.getByRole('button', { name: '사진 더 불러오기' }).scrollIntoViewIfNeeded()
      await expect(sheet.getByRole('button', { name: '닫기' })).toBeInViewport({ ratio: 1 })
      await checkSheet(page, info, sheet, `${theme}-photos-end`)

      await set(page, { photos: { savingId: 'myTrips:3', loadingMore: true, error: '대표 사진을 바꾸지 못했습니다. 잠시 뒤에 다시 시도해 주세요.' } })
      await body.evaluate(element => { element.scrollTop = 0 })
      await checkSheet(page, info, sheet, `${theme}-photos-error`)
      await set(page, { photos: { photos: [], loading: true, error: '', savingId: null, loadingMore: false } })
      await expect(sheet.getByRole('status')).toHaveText('사진을 불러오는 중입니다…')
      await checkSheet(page, info, sheet, `${theme}-photos-loading`)
      await set(page, { photos: { loading: false, error: '사진을 불러오지 못했습니다.' } })
      await checkSheet(page, info, sheet, `${theme}-photos-failed`)
    }
  })

  test(`재생 시트가 정한 크기 안에서 읽힌다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, show: 'playback' })
    const sheet = playbackSheet(page)
    for (const size of sizes(info)) {
      await page.setViewportSize(size)
      const limit = isPhone(info) ? 200 : 240
      for (const [label, patch] of [
        ['idle', { isPlaying: false, transitionCountdown: 0, transitionDayLabel: '' }],
        ['playing', { isPlaying: true }],
        ['next-day', { isPlaying: false, transitionCountdown: 3, transitionDayLabel: DAYS[1].label }],
      ]) {
        await set(page, { playback: patch })
        const box = await checkSheet(page, info, sheet, `${theme}-playback-${label}`)
        expect(box.height, label).toBeLessThanOrEqual(limit)
        expect(box.width, label).toBeLessThanOrEqual(isPhone(info) ? size.width : 360)
        // 안내를 펼치지 않으면 스크롤 없이 다 보인다.
        expect(await sheet.locator('.map-sheet__body').evaluate(element => element.scrollHeight - element.clientHeight), label).toBeLessThanOrEqual(0)
        for (const control of [sheet.getByRole('button', { name: /재생|일시정지/ }), sheet.getByRole('slider', { name: '여정 재생 간격' }), sheet.getByRole('combobox', { name: '여행 날짜' }), sheet.getByText('경로·재생 안내')]) {
          await expect(control).toBeInViewport({ ratio: 1 })
        }
        console.log(`[size] playback ${size.width}x${size.height} ${theme} ${label}: ${box.width}x${box.height}`)
      }
      await set(page, { playback: { transitionCountdown: 0 } })
      await sheet.getByText('경로·재생 안내').click()
      await expect(sheet.getByText('경로 따라가기', { exact: true })).toBeAttached()
      await sheet.locator('.travel-journey-route-toggle').scrollIntoViewIfNeeded()
      const open = await checkSheet(page, info, sheet, `${theme}-playback-settings`)
      expect(open.height).toBeLessThanOrEqual(limit)
      await sheet.getByText('경로·재생 안내').click()
    }
  })

  test(`여행 보기 목록의 긴 머리 줄이 읽힌다 (${theme})`, async ({ page }, info) => {
    await mount(page, { theme, show: 'list' })
    const sheet = listSheet(page)
    for (const size of sizes(info)) {
      await page.setViewportSize(size)
      await set(page, { tab: 'routes' })
      await expect(sheet.getByRole('heading', { level: 3 })).toHaveCount(2)
      await checkSheet(page, info, sheet, `${theme}-list-routes`)
      await set(page, { tab: 'records' })
      await checkSheet(page, info, sheet, `${theme}-list-records`)
    }
  })
}

test('사진 시트는 고른 것을 알리기만 하고, 저장 중에는 지정 단추를 모두 막는다', async ({ page }) => {
  await mount(page)
  const sheet = photosSheet(page)
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText(LONG)
  for (const text of ['풍경', '사진 13장', '기록 2건', '대한민국 / 제주특별자치도 / 바닷가 산책로', '2026-10-02 14:30', '최대 거리 42.3m', 'GPS 33.000000, 126.000000', '12/13장 로드됨']) {
    await expect(sheet.getByText(text, { exact: true })).toBeVisible()
  }
  await expect(sheet.locator('img')).toHaveCount(12)
  expect(await sheet.locator('img').first().getAttribute('src')).toContain('w=240')

  // 대표 사진(2번)은 표시가 있고 지정 단추가 없다.
  await expect(sheet.getByText('사용자 지정 대표 사진', { exact: true })).toHaveCount(1)
  const assign = sheet.getByRole('button', { name: '대표 사진으로 지정' })
  await expect(assign).toHaveCount(11)

  const third = sheet.getByRole('button', { name: '사진-3.jpg' })
  await third.press('Enter')
  await expect(third).toHaveAttribute('aria-pressed', 'true')
  await expect(sheet.getByText('GPS 33.002000, 126.002000')).toBeVisible()
  expect(await events(page, 'select-photo')).toEqual(['myTrips:3'])

  // 키보드로 지정하면 저장하는 동안 모두 막히고, 끝난 뒤 초점이 시트 안에 남는다.
  await assign.nth(1).press('Enter')
  expect(await events(page, 'set-representative')).toEqual([3])
  await set(page, { photos: { savingId: 'myTrips:3' } })
  for (const button of await assign.all()) await expect(button).toBeDisabled()
  await set(page, { photos: { savingId: null, summary: { ...SUMMARY, representativeMediaId: 'myTrips:3', sourceRepresentativeMediaId: 3 } } })
  await expect(sheet.getByText('사용자 지정 대표 사진', { exact: true })).toHaveCount(1)
  await expect(third).toBeFocused()

  // 저절로 정해진 대표 사진은 다시 지정할 것이 없다.
  await set(page, { photos: { summary: { ...SUMMARY, representativeOverride: false } } })
  await expect(sheet.getByText('사용자 지정 대표 사진', { exact: true })).toHaveCount(0)
  await expect(sheet.getByTitle('현재 대표 사진')).toBeDisabled()
  await expect(sheet.getByRole('button', { name: '현재 대표 사진' })).toBeDisabled()
  await expect(assign).toHaveCount(11)

  const more = sheet.getByRole('button', { name: '사진 더 불러오기' })
  await more.press('Enter')
  expect(await events(page, 'more')).toHaveLength(1)
  await set(page, { photos: { loadingMore: true } })
  await expect(sheet.getByRole('button', { name: '사진 더 불러오는 중...' })).toBeDisabled()
  await set(page, { photos: { loadingMore: false, photos: PHOTOS, canLoadMore: false } })
  await expect(sheet.getByText('13/13장 로드됨')).toBeVisible()
  await expect(sheet.getByRole('button', { name: /사진 더/ })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: '사진-13.jpg' })).toBeFocused()

  await set(page, { photos: { error: '실패' } })
  await expect(sheet.getByRole('alert')).toContainText('실패')
  await sheet.getByRole('button', { name: '다시 시도' }).click()
  expect(await events(page, 'retry')).toHaveLength(1)

  await page.evaluate(() => window.part.value.focus())
  await expect(sheet.getByRole('heading', { level: 2 })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await set(page, { show: 'photos' })
  await sheet.getByRole('button', { name: '닫기' }).click()
  expect(await events(page, 'close')).toHaveLength(2)
})

test('재생 시트는 컨트롤의 값을 그대로 알리고 재생 단추에 초점을 준다', async ({ page }) => {
  await mount(page, { show: 'playback' })
  const sheet = playbackSheet(page)
  await expect(sheet.getByRole('region', { name: '여행 여정 재생' })).toBeVisible()
  await expect(sheet.getByText('1 / 7장')).toBeVisible()
  await page.evaluate(() => window.part.value.focus())
  const play = sheet.getByRole('button', { name: '재생', exact: true })
  await expect(play).toBeFocused()
  await page.keyboard.press('Enter')
  expect(await events(page, 'toggle')).toHaveLength(1)
  await set(page, { playback: { isPlaying: true } })
  await expect(sheet.getByRole('button', { name: '일시정지' })).toBeFocused()

  await sheet.getByRole('combobox', { name: '여행 날짜' }).selectOption(DAYS[1].key)
  await sheet.getByRole('slider', { name: '여정 재생 간격' }).fill('2')
  await sheet.getByText('경로·재생 안내').click()
  await sheet.locator('.travel-journey-route-toggle__label').click()
  expect(await events(page, 'select-day')).toEqual([DAYS[1].key])
  expect(await events(page, 'speed-change')).toEqual([2])
  expect(await events(page, 'route-follow-change')).toEqual([false])

  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await set(page, { show: 'playback' })
  await sheet.getByRole('button', { name: '닫기' }).click()
  expect(await events(page, 'close')).toHaveLength(2)
})
