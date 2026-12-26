import { expect, test } from '@playwright/test'
import { openTripMenu } from './fixtures/travelMock.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6x1sAAAAASUVORK5CYII=', 'base64')
const token = 'a'.repeat(43)

function fixture(withVisits = false) {
  return {
    collections: [{ id: 10, name: '주말 맛집', memo: '비공개 모음 메모', colorHex: '#009E8C' }],
    places: withVisits ? [
      { id: 1, name: '서울 카페', latitude: 37.55, longitude: 126.97, visited: true, collectionIds: [10] },
      { id: 2, name: '도쿄 산책', latitude: 35.6812, longitude: 139.7671, visited: true, collectionIds: [10] },
      { id: 3, name: '가고 싶은 서점', latitude: 35.70, longitude: 139.79, visited: false, collectionIds: [] },
    ] : [],
    visits: withVisits ? [
      { id: 'visit:1', placeId: 1, title: '첫날 사진', date: '2026-10-12', time: '09:00:00', memo: '첫날 기록', photos: [{ id: 'photo:1', name: 'first.png', photoUrl: '/api/record-map/photos/1/content' }] },
      { id: 'visit:2', placeId: 2, title: '다음날 사진', date: '2026-10-13', time: '12:00:00', memo: '둘째 날', photos: [{ id: 'photo:2', name: 'second.png', photoUrl: '/api/record-map/photos/2/content' }] },
      { id: 'visit:3', placeId: 2, title: '사진 없는 산책', date: '2026-10-13', time: '15:00:00', memo: '산책 기록', photos: [] },
    ] : [],
    shares: [], requests: [], errors: [],
  }
}

function overview(state, url, shared = false) {
  const link = state.shares.find(s => s.active)
  const collectionId = shared ? link?.collectionId : Number(url.searchParams.get('collectionId'))
  const status = url.searchParams.get('state') || 'ALL'
  const from = url.searchParams.get('from'), to = url.searchParams.get('to')
  const keyword = (url.searchParams.get('q') || '').toLowerCase()
  const matching = state.places.map(p => ({ ...p, visited: p.visited || state.visits.some(v => v.placeId === p.id && v.date),
    visitCount: state.visits.filter(v => v.placeId === p.id && v.date).length }))
    .filter(p => (!collectionId || p.collectionIds.includes(collectionId))
      && (status === 'ALL' || (status === 'VISITED') === p.visited)
      && ((!from && !to) || state.visits.some(v => v.placeId === p.id && (!from || v.date >= from) && (!to || v.date <= to)))
      && (!keyword || [p.name,p.country,p.region,...(!shared || link?.includeVisits ? [p.memo,...state.visits.filter(v=>v.placeId===p.id).flatMap(v=>[v.title,v.memo])] : [])].filter(Boolean).join(' ').toLowerCase().includes(keyword)))
  const isMap = url.pathname.endsWith('/map'), size = isMap ? 500 : Number(url.searchParams.get('size') || 100)
  const pageIndex = isMap ? 0 : Number(url.searchParams.get('page') || 0)
  const places = matching.slice(pageIndex*size, (pageIndex+1)*size)
  const visits = shared && !link?.includeVisits ? [] : state.visits.filter(v => places.some(p => p.id === v.placeId)
    && (!from || v.date >= from) && (!to || v.date <= to))
  return { title: shared ? '주말 맛집' : '기록 지도', readOnly: shared, visitsIncluded: !shared || Boolean(link?.includeVisits),
    collections: (shared ? state.collections.filter(c => c.id === collectionId).map(c => ({ ...c, memo: null })) : state.collections).map(c=>({ ...c, placeCount: state.places.filter(p=>p.collectionIds.includes(c.id)).length, shared: state.shares.some(s=>s.collectionId===c.id&&s.active) })),
    places: places.map(p => shared ? { ...p, memo: link?.includeVisits ? p.memo : null, collectionIds: [collectionId] } : p),
    visits, totalPlaces: matching.length, page: pageIndex, totalPages: Math.ceil(matching.length / size), visitsLimited: false, placesLimited: isMap && matching.length>500 }
}

// The server does every place search: the browser itself must never call Nominatim.
let directNominatimRequests = []
test.beforeEach(() => { directNominatimRequests = [] })
test.afterEach(() => { expect(directNominatimRequests, 'no request may go to nominatim.openstreetmap.org').toEqual([]) })

async function mock(page, state, authenticated = true) {
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'nominatim.openstreetmap.org') directNominatimRequests.push(request.url())
  })
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method()
    const body = request.headers()['content-type']?.includes('application/json') && request.postData() ? request.postDataJSON() : null
    state.requests.push({ path, method, body, params: Object.fromEntries(url.searchParams), csrf: request.headers()['x-xsrf-token'] })
    if (path === '/api/auth/me') return route.fulfill(authenticated ? { json: { id: 7, loginId: 'test-only-owner', displayName: '기록 지도 검증', active: true, admin: false } } : { status: 401, json: {} })
    if (path === '/api/auth/csrf') return route.fulfill({ json: { token: 'test-only-csrf' } })
    if (path === '/api/auth/registration-options') return route.fulfill({ json: { publicRegistrationEnabled: false, socialLoginProviders: [] } })
    if (path === '/api/record-map/overview' || path === '/api/record-map/map') return route.fulfill({ json: overview(state, url) })
    // The home map reads what is inside its view.
    if (path === '/api/record-map/viewport') {
      const [south, north, west, east] = ['south', 'north', 'west', 'east'].map(name => Number(url.searchParams.get(name)))
      const all = overview(state, new URL('/api/record-map/map', url))
      const places = all.places.filter(p => p.latitude >= south && p.latitude <= north && p.longitude >= west && p.longitude <= east)
      return route.fulfill({ json: { ...all, places, visits: all.visits.filter(v => places.some(p => p.id === v.placeId)), totalPages: 1 } })
    }
    // The dock opened for one saved place (from its pin) asks for that place.
    const source = path.match(/^\/api\/integrated-calendar\/day\/place-source\/(\d+)$/)
    if (source) return route.fulfill({ json: { place: state.places.find(p => p.id === Number(source[1])) } })
    if (path === '/api/integrated-calendar/diary/places/search') return route.fulfill({ json: { provider: 'NOMINATIM', results: [], submitRequired: true } })
    if (path === '/api/record-map/locations/search') return route.fulfill({ json: state.locationResultsByQuery?.[url.searchParams.get('q')] ?? state.locationResults ?? [{ name:'서울역', displayName:'서울역, 서울, 대한민국', latitude:37.556, longitude:126.971, country:'대한민국', region:'서울' }] })
    if (path.includes('/content')) return route.fulfill({ contentType: 'image/png', body: png })
    if (path === '/api/record-map/places' && method === 'POST') {
      const id = Math.max(0, ...state.places.map(p => p.id)) + 1
      state.places.push({ id, ...body }); return route.fulfill({ json: { id } })
    }
    if (/\/places\/\d+$/.test(path) && method === 'PUT') {
      const id = Number(path.split('/').at(-1)); Object.assign(state.places.find(p => p.id === id), body)
      return route.fulfill({ json: { id } })
    }
    if (/\/places\/\d+\/visits$/.test(path)) {
      const placeId = Number(path.split('/').at(-2))
      if (method === 'GET') return route.fulfill({ json: state.visits.filter(v => v.placeId === placeId && v.id.startsWith('visit:')) })
      const id = state.visits.length + 1
      state.visits.push({ id: 'visit:' + id, placeId, ...body, photos: [] })
      return route.fulfill({ json: { id } })
    }
    if (/\/places\/\d+\/visits\/\d+$/.test(path) && method === 'PUT') {
      const id = Number(path.split('/').at(-1))
      Object.assign(state.visits.find(v => v.id === 'visit:' + id), body)
      return route.fulfill({ json: { id } })
    }
    if (/\/visits\/\d+\/photos$/.test(path) && method === 'POST') {
      const visit = state.visits.find(v => v.id === 'visit:' + path.split('/').at(-2)), id = 'photo:' + (state.visits.flatMap(v => v.photos).length + 1)
      const photo = { id, name: 'uploaded.png', photoUrl: '/api/record-map/photos/' + id.split(':')[1] + '/content' }
      visit.photos.push(photo); return route.fulfill({ json: photo })
    }
    if (path === '/api/record-map/collections' && method === 'POST') {
      const id = state.collections.length + 10; state.collections.push({ id, ...body }); return route.fulfill({ json: { id, ...body } })
    }
    if (/\/collections\/\d+$/.test(path) && method === 'DELETE') {
      const id = Number(path.split('/').at(-1))
      state.collections = state.collections.filter(c => c.id !== id)
      state.places.forEach(p => { p.collectionIds = p.collectionIds.filter(c => c !== id) })
      state.shares.filter(s => s.collectionId === id).forEach(s => { s.active = false })
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/record-map/travel-candidates') return route.fulfill({ json: { number: 0, totalPages: 1,
      content: [{ id: 900, planId: 90, planName: '기존 여행', title: '여행에서 찾은 장소', date: '2026-10-13', latitude: 37.55, longitude: 126.97 }] } })
    if (path === '/api/record-map/travel-imports' && method === 'POST') {
      const id = state.places.length + 1
      state.places.push({ id, name: '여행에서 찾은 장소', latitude: 37.55, longitude: 126.97, collectionIds: body.collectionIds, sourceTravelRecordId: 900, visited: true })
      state.visits.push({ id: 'travel:900', placeId: id, title: '원본 여행 기록', date: '2026-10-13', time: '12:00:00', memo: '원본 그대로', travelPlanId: 90, travelPlanName: '기존 여행', photos: [] })
      return route.fulfill({ json: { id } })
    }
    if (/\/collections\/\d+\/shares$/.test(path)) {
      const collectionId = Number(path.split('/').at(-2))
      if (method === 'GET') return route.fulfill({ json: state.shares.filter(s => s.collectionId === collectionId).map(s => ({ ...s, token: null })) })
      const link = { id: state.shares.length + 1, collectionId, ...body, active: true, expiresAt: '2026-10-20T00:00:00' }
      state.shares.push(link); return route.fulfill({ json: { ...link, token } })
    }
    if (/\/shares\/\d+$/.test(path) && method === 'DELETE') {
      state.shares.find(s => s.id === Number(path.split('/').at(-1))).active = false
      return route.fulfill({ status: 204 })
    }
    if (path === '/api/record-map/public/' + token || path === '/api/record-map/public/' + token + '/map') {
      return state.shares.some(s => s.active) ? route.fulfill({ json: overview(state, url, true) })
        : route.fulfill({ status: 404, json: { message: '공유 자료를 찾을 수 없습니다.' } })
    }
    if (path === '/api/travel/my-map') return route.fulfill({ json: { includedPlanCount: 0, markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/record-shares/counts') return route.fulfill({ json: { ledger: 0, travel: 0 } })
    if (path === '/api/travel/portfolio') return route.fulfill({ json:{ includedPlanCount:1,plans:[{id:90,name:'테스트 여행'}],memoryRecords:[],routeSegments:[],mediaItems:[] } })
    if (/preferences|pet|statistics|recent|groups|plans|photos/.test(path)) return route.fulfill({ json: [] })
    return route.fulfill({ json: {} })
  })
}

// 관리 → 장소 전체 관리 in the home list docks the place list without a map; a phone has the list closed at first.
async function openPlaces(page) {
  await page.goto('/#travel')
  const list = page.getByRole('region', { name: '목록', exact: true })
  const toggle = page.getByRole('button', { name: '목록', exact: true })
  await expect(list.or(toggle).first()).toBeVisible()
  if (!await list.isVisible()) await toggle.click()
  await list.getByRole('button', { name: '관리', exact: true }).click()
  await list.getByRole('button', { name: '장소 전체 관리', exact: true }).click()
}
// The home map and what lies on it.
const homeMap = page => page.locator('.record-map-home')
const homeCanvas = page => homeMap(page).locator('.travel-map__canvas')
const homePins = page => homeMap(page).locator('.leaflet-marker-pane .leaflet-marker-icon')
const homePin = (page, title) => homeMap(page).locator(`.leaflet-marker-pane .leaflet-marker-icon[title*="${title}"]`)
const homeZoom = page => homeMap(page).getByLabel('지도 확대 수준')
const homeSearch = page => homeMap(page).getByRole('combobox', { name: '장소·주소 검색' })
const homeList = page => page.getByRole('region', { name: '목록', exact: true })
const itemCard = page => page.getByRole('region', { name: '선택한 지도 항목' })
const draftCard = page => page.getByRole('region', { name: '새 장소', exact: true })
const posted = (state) => state.requests.filter(r => r.path === '/api/record-map/places' && r.method === 'POST')
async function openHomeMap(page) {
  await page.goto('/#travel')
  await expect(homeMap(page).locator('.unified-map')).toHaveAttribute('aria-busy', 'false')
}
async function showHomeList(page) {
  const toggle = page.getByRole('button', { name: '목록', exact: true })
  await expect(homeList(page).or(toggle).first()).toBeVisible()
  if (!await homeList(page).isVisible()) await toggle.click()
  await expect(homeList(page).getByRole('tab', { name: /^장소 \d+$/ })).toBeVisible()
}
const closeDock = page => page.locator('.record-map-hub__dock-header').getByRole('button', { name: '닫기', exact: true }).click()
async function action(page, name) {
  const names = { '장소 저장': '＋ 장소 추가' }
  const button = page.getByRole('button', { name: names[name] || name, exact:true })
  if (!await button.isVisible()) await page.locator('.record-map-add > summary').click()
  await button.click()
}
async function tab(page, name) {
  await expect(page.locator('.record-map-sidebar__header')).toBeVisible()
  const expand = page.getByRole('button', { name:'목록 열기', exact:true })
  if (await expand.isVisible()) await expand.click()
  await page.getByRole('button', { name, exact:true }).click()
}

test('a place can have a new category and photo without inventing a visit date', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await dialog.getByLabel('장소 이름', { exact: true }).fill('사진으로 남긴 장소')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await dialog.getByLabel('위도', { exact: true }).fill('37.55')
  await dialog.getByLabel('경도', { exact: true }).fill('126.97')
  await dialog.getByLabel('새 모음 이름').fill('산책')
  await dialog.getByRole('button', { name: '추가', exact: true }).click()
  await expect(dialog.getByLabel('산책', { exact: true })).toBeChecked()
  await dialog.getByLabel('사진 · 선택').setInputFiles({ name: 'place.png', mimeType: 'image/png', buffer: png })
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect.poll(() => state.visits.flatMap(v => v.photos).length, { message: JSON.stringify(state.requests) }).toBe(1)
  const saved = state.places.find(place => place.name === '사진으로 남긴 장소')
  const visit = state.visits.find(row => row.placeId === saved.id)
  expect(saved.visited).toBe(false)
  expect(saved.collectionIds).toContain(state.collections.find(c => c.name === '산책').id)
  expect(visit.date).toBeNull()
  expect(visit.photos, JSON.stringify({ requests: state.requests.filter(r => r.path.includes('record-map')), visits: state.visits, errors: state.errors })).toHaveLength(1)
  if (await page.getByRole('button', { name: '목록 열기', exact: true }).isVisible()) await page.getByRole('button', { name: '목록 열기', exact: true }).click()
  await expect(page.getByRole('button', { name: '산책', exact: true })).toBeVisible()
  expect(state.errors).toEqual([])
})

test('retrying a failed photo upload keeps the original place and record', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  let uploadAttempts = 0
  await page.route('**/api/record-map/visits/*/photos', route => {
    if (++uploadAttempts === 1) return route.fulfill({ status: 503, json: { message: '사진 업로드 오류' } })
    return route.fallback()
  })
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.locator('.record-map-dialog')
  await dialog.getByLabel('장소 이름', { exact: true }).fill('다시 올릴 사진')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await dialog.getByLabel('위도', { exact: true }).fill('37.55')
  await dialog.getByLabel('경도', { exact: true }).fill('126.97')
  await dialog.getByLabel('사진 · 선택').setInputFiles({ name: 'place.png', mimeType: 'image/png', buffer: png })
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('남은 사진만')
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect.poll(() => state.visits.flatMap(visit => visit.photos).length).toBe(1)
  expect(state.places).toHaveLength(1)
  expect(state.visits).toHaveLength(1)
  expect(uploadAttempts).toBe(2)
  expect(state.errors).toEqual([])
})

test('travel creation starts from the map and returns with the new trip selected', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  const plans = [{ id: 90, name: '기존 여행', startDate: '2026-10-01', endDate: '2026-10-03', homeCurrency: 'KRW', headCount: 1, status: 'PLANNED', colorHex: '#3182F6', budgetItems: [], records: [], memoryRecords: [], mediaItems: [], routeSegments: [] }]
  await page.route('**/api/travel/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { includedPlanCount: plans.length, plans, memoryRecords: [], routeSegments: [], mediaItems: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { includedPlanCount: plans.length, markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/plans' && request.method() === 'POST') {
      const created = { id: 91, ...request.postDataJSON(), budgetItems: [], records: [], memoryRecords: [], mediaItems: [], routeSegments: [] }
      plans.push(created)
      return route.fulfill({ json: created })
    }
    if (path === '/api/travel/plans') return route.fulfill({ json: plans })
    const match = path.match(/^\/api\/travel\/plans\/(\d+)$/)
    if (match) return route.fulfill({ json: plans.find(plan => String(plan.id) === match[1]) })
    return route.fulfill({ json: [] })
  })
  await page.goto('/#my-map')
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toBeVisible()
  await openTripMenu(page)
  await page.getByRole('button', { name: '새 여행 만들기', exact: true }).click()
  const setup = page.locator('.travel-setup-workflow')
  await expect(setup.getByLabel('여행 이름')).toBeVisible()
  await setup.getByLabel('여행 이름').fill('새 가족 여행')
  await setup.getByLabel('시작일').fill('2026-11-20')
  await setup.getByLabel('종료일').fill('2026-11-22')
  await setup.getByRole('button', { name: '만들고 지도 열기' }).click()
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toBeVisible()
  await expect(page.getByRole('combobox', { name: '여행 선택', exact: true })).toHaveValue('91')
  expect(plans[1]).toMatchObject({ name: '새 가족 여행', homeCurrency: 'KRW', headCount: 1 })
  await expect(page.locator('.travel-map-import-notice')).toContainText('새 가족 여행')
  await openTripMenu(page)
  await page.getByRole('button', { name: '＋ 사진·GPX·장소 추가', exact: true }).click()
  const importDialog = page.getByRole('dialog', { name: '여행에 추가' })
  await expect(importDialog).toBeVisible()
  await expect(importDialog.getByLabel('저장할 여행')).toHaveValue('91')
  await importDialog.getByRole('button', { name: '지도에서 위치 찍기', exact: true }).click()
  const canvas = importDialog.locator('.travel-map__canvas')
  await expect(canvas).toBeVisible()
  const box = await canvas.boundingBox()
  await canvas.click({ position: { x: box.width * .5, y: box.height * .3 } })
  await expect(importDialog.locator('li.travel-import-item[data-kind="place"]')).toHaveCount(1)
  page.once('dialog', confirmation => confirmation.accept())
  await importDialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(importDialog).toBeHidden()
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => JSON.stringify({
    position: document.body.style.position,
    modals: [...document.querySelectorAll('[role="dialog"][aria-modal="true"], .travel-modal, .receipt-ocr-modal')]
      .map(node => ({ cls: node.className, rects: node.getClientRects().length, text: node.textContent.trim().slice(0, 80) })),
  }))).toContain('"position":""')
  await openTripMenu(page)
  await page.getByRole('button', { name: '기록 목록·편집', exact: true }).click()
  await expect(page.getByRole('heading', { name: '장소·사진 목록' })).toBeVisible()
  await expect(page.getByLabel('작업할 여행')).toHaveValue('91')
  await page.getByRole('button', { name: '새 기록', exact: true }).click()
  await expect(page.getByRole('heading', { name: '새 여행 기록 작성' })).toBeVisible()
  expect(state.errors).toEqual([])
})

test('periodless travel is saved without fabricated dates and hides day tabs', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  const plans = []
  await page.route('**/api/travel/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { includedPlanCount: plans.length, plans, memoryRecords: [], routeSegments: [], mediaItems: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { includedPlanCount: plans.length, markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/plans' && request.method() === 'POST') {
      const created = { id: 91, ...request.postDataJSON(), budgetItems: [], records: [], memoryRecords: [], mediaItems: [], routeSegments: [] }
      plans.push(created)
      return route.fulfill({ json: created })
    }
    if (path === '/api/travel/plans') return route.fulfill({ json: plans })
    if (path === '/api/travel/plans/91') return route.fulfill({ json: plans[0] })
    return route.fulfill({ json: [] })
  })
  await page.goto('/#my-map')
  await openTripMenu(page)
  await page.getByRole('button', { name: '새 여행 만들기', exact: true }).click()
  const setup = page.locator('.travel-setup-workflow')
  await setup.getByLabel('여행 이름').fill('기간 없는 장소 모음')
  await setup.getByLabel('기간 없음').check()
  await expect(setup.getByLabel('시작일')).toHaveCount(0)
  await setup.getByRole('button', { name: '만들고 지도 열기' }).click()
  await expect(page.getByRole('heading', { name: '내 여행 지도' })).toBeVisible()
  expect(plans[0]).toMatchObject({ noPeriod: true, startDate: null, endDate: null })
  await openTripMenu(page)
  await page.getByRole('button', { name: '기록 목록·편집', exact: true }).click()
  await page.getByRole('button', { name: '새 기록', exact: true }).click()
  const dialog = page.locator('.travel-modal__dialog').filter({ has: page.getByRole('heading', { name: '새 여행 기록 작성' }) })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(page.locator('.travel-day-tabs')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('converting a dated trip requires confirmation and preserves its saved records', async ({ page }) => {
  await mock(page, fixture())
  const plan = { id: 90, name: '기존 여행', startDate: '2026-10-01', endDate: '2026-10-03', homeCurrency: 'KRW', headCount: 1,
    status: 'PLANNED', colorHex: '#3182F6', budgetItems: [], records: [],
    memoryRecords: [{ id: 7, title: '기존 장소', memoryDate: '2026-10-02' }], mediaItems: [], routeSegments: [] }
  let updates = 0
  let rejectUpdate = false
  await page.route('**/api/travel/**', route => {
    const request = route.request(), path = new URL(request.url()).pathname
    if (path === '/api/travel/portfolio') return route.fulfill({ json: { includedPlanCount: 1, plans: [plan], memoryRecords: [], routeSegments: [], mediaItems: [] } })
    if (path === '/api/travel/my-map') return route.fulfill({ json: { includedPlanCount: 1, markers: [], routes: [], photoPins: [], photoClusters: [] } })
    if (path === '/api/travel/plans') return route.fulfill({ json: [plan] })
    if (path === '/api/travel/plans/90' && request.method() === 'PUT') {
      updates++
      if (rejectUpdate) return route.fulfill({ status: 400, json: { message: '저장 가능한 길이와 형식으로 입력값을 확인해 주세요.' } })
      Object.assign(plan, request.postDataJSON()); return route.fulfill({ json: plan })
    }
    if (path === '/api/travel/plans/90') return route.fulfill({ json: plan })
    return route.fulfill({ json: [] })
  })
  await page.goto('/#my-map')
  await openTripMenu(page)
  await page.getByRole('button', { name: '여행 정보 수정', exact: true }).click()
  const setup = page.locator('.travel-setup-workflow')
  await setup.getByLabel('기간 없음').check()
  page.once('dialog', dialog => dialog.dismiss())
  await setup.getByRole('button', { name: '저장하고 지도 열기' }).click()
  expect(updates).toBe(0)
  expect(plan.startDate).toBe('2026-10-01')
  rejectUpdate = true
  page.once('dialog', dialog => dialog.accept())
  await setup.getByRole('button', { name: '저장하고 지도 열기' }).click()
  await expect(page.getByText(/기간 없음 저장 중 데이터베이스 제약 오류/)).toBeVisible()
  await expect(setup.getByLabel('기간 없음')).toBeChecked()
  expect(plan.startDate).toBe('2026-10-01')
  rejectUpdate = false
  page.once('dialog', dialog => dialog.accept())
  await setup.getByRole('button', { name: '저장하고 지도 열기' }).click()
  await expect.poll(() => updates).toBe(2)
  expect(plan).toMatchObject({ startDate: null, endDate: null, noPeriod: true, memoryRecords: [{ id: 7, title: '기존 장소', memoryDate: '2026-10-02' }] })
})

test('a date-free bookmark is saved without a trip and rendered as a transparent map pin', async ({ page }, testInfo) => {
  const state = fixture()
  await mock(page, state)
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await dialog.getByLabel('장소 이름', { exact: true }).fill('아직 안 간 도쿄 서점')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await dialog.getByLabel('위도', { exact: true }).fill('35.6812')
  await dialog.getByLabel('경도', { exact: true }).fill('139.7671')
  await dialog.getByLabel('주말 맛집', { exact: true }).check()
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await closeDock(page)
  // The new place is far from the view the map had; a fresh load fits every record.
  await page.reload()
  const marker = homePins(page)
  await expect(marker).toHaveCount(1)
  for (const theme of ['default', 'toss']) {
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
    await expect.poll(() => marker.evaluate(el => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)')
  }
  await marker.click()
  const preview = page.locator('.leaflet-popup .travel-map-preview')
  await expect(preview).toContainText('아직 안 간 도쿄 서점')
  await expect(preview).toContainText('기록 0건')
  await preview.getByRole('button', { name: '핀 사진 크게 보기', exact: true }).click()
  const placeDetail = page.getByRole('dialog', { name: '아직 안 간 도쿄 서점', exact: true })
  await expect(placeDetail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(placeDetail).not.toBeVisible()
  // The dock that held the detail is closed by the same press.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(preview).toBeVisible()
  expect(state.requests.filter(r => r.path === '/api/record-map/places' && r.method === 'POST')[0].csrf).toBe('test-only-csrf')
  expect(state.requests.some(r => r.path === '/api/travel/plans' && r.method === 'POST')).toBe(false)
  await homeMap(page).screenshot({ path: testInfo.outputPath('bookmark-map.png') })
  expect(state.errors).toEqual([])
})

test('a dated visit and photo can be added to an existing bookmark', async ({ page }) => {
  const state = fixture()
  state.places.push({ id: 1, name: '동네 카페', latitude: 37.55, longitude: 126.97, visited: false, collectionIds: [10] })
  await mock(page, state)
  await openPlaces(page)
  await action(page, '방문 기록 남기기')
  const dialog = page.getByRole('dialog', { name: '방문 기록 남기기', exact: true })
  await dialog.getByLabel('제목', { exact: true }).fill('첫 방문')
  await dialog.getByLabel('날짜', { exact: true }).fill('2026-10-13')
  await dialog.getByLabel('메모', { exact: true }).fill('좋았던 점을 기록')
  await dialog.getByLabel('첨부 사진', { exact: true }).setInputFiles({ name: 'test-only.png', mimeType: 'image/png', buffer: png })
  await dialog.getByRole('button', { name: '방문 기록 저장', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await tab(page, '일상 기록')
  await expect(page.locator('.record-map-diary')).toContainText('첫 방문')
  await expect(page.locator('.record-map-diary img')).toHaveCount(1)
  await page.getByRole('combobox', { name: '방문 상태', exact: true }).selectOption('WANTED')
  await expect(page.locator('.record-map-empty')).toBeVisible()
  await page.getByRole('combobox', { name: '방문 상태', exact: true }).selectOption('VISITED')
  await expect(page.locator('.record-map-diary')).toContainText('첫 방문')
  await closeDock(page)
  await expect(homeMap(page).locator('.travel-map-photo-cluster')).toHaveCount(1)
  expect(state.errors).toEqual([])
})

test('record maps never expose travel playback and share the actual travel map theme', async ({ page }, testInfo) => {
  const state = fixture(true)
  await mock(page, state)
  // One trip photo, so that the trip map has a day to play.
  const shot = { id: 1, mediaId: 60, clusterId: 71, recordId: 21, planId: 90, planName: '테스트 여행', title: '산책 사진', latitude: 37.55, longitude: 126.98,
    memoryDate: '2026-10-12', memoryTime: '10:00:00', photoUrl: '/api/record-map/photos/1/content' }
  await page.route('**/api/travel/my-map', route => route.fulfill({ json: { includedPlanCount: 1, markers: [], routes: [], photoPins: [shot],
    photoClusters: [{ ...shot, id: 71, representativeMediaId: 60, photoCount: 1, representativePhotoUrl: shot.photoUrl }] } }))
  await openHomeMap(page)
  const travelControls = page.locator('.record-map-playback, .record-map-playbar, .trip-bar')
  const playbackControls = page.locator('.trip-playback, .travel-journey-controls')
  await expect(travelControls).toHaveCount(0)
  await expect(playbackControls).toHaveCount(0)
  await page.getByRole('button', { name:'전체 화면', exact:true }).click()
  await expect(travelControls).toHaveCount(0)
  await page.getByRole('button', { name:'전체 화면 종료', exact:true }).click()
  for (const theme of ['default','toss']) {
    await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
    const expectedFilter = await page.evaluate(theme => getComputedStyle(document.documentElement).getPropertyValue('--travel-map-tile-filter-' + (theme === 'toss' ? 'dark' : 'light')).trim(), theme)
    const tiles = homeMap(page).locator('.leaflet-tile-pane')
    await expect.poll(() => tiles.evaluate(node => getComputedStyle(node).filter)).toBe(expectedFilter)
    const recordFilter = await tiles.evaluate(node => getComputedStyle(node).filter)
    await page.evaluate(() => { window.location.hash = 'my-map' })
    // The trip map is the same map with the trip tools on it.
    await expect(travelControls).toHaveCount(1)
    await expect(homeCanvas(page)).toBeVisible()
    // The playback is offered and started there, and its controls are gone again on the record map.
    await homeMap(page).locator('.trip-bar').getByRole('button', { name: '여정 재생' }).click()
    await expect(homeMap(page).getByRole('region', { name: '여정 재생', exact: true }).locator('.travel-journey-controls__actions button')).toBeVisible()
    const travelFilter = await tiles.evaluate(node => getComputedStyle(node).filter)
    expect(recordFilter).toBe(travelFilter)
    await homeMap(page).getByRole('link', { name:'기록 지도', exact:true }).click()
    await expect(homeCanvas(page)).toBeVisible()
    await expect(travelControls).toHaveCount(0)
    await expect(playbackControls).toHaveCount(0)
  }
  expect(state.requests.some(r => r.method !== 'GET' && r.path.startsWith('/api/record-map'))).toBe(false)
  await homeMap(page).locator('.travel-map').screenshot({ path: testInfo.outputPath('record-map-matching-dark-theme.png') })
  expect(state.errors).toEqual([])
})

test('fullscreen detail closes one layer and the mobile form stays inside the viewport', async ({ page }, testInfo) => {
  const state = fixture(true)
  await mock(page, state)
  await openHomeMap(page)
  await page.getByRole('button', { name: '전체 화면', exact: true }).click()
  await expect(page.locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
  await expect(page.locator('.pet-companion')).not.toBeVisible()
  const marker = page.locator('.leaflet-marker-pane .leaflet-marker-icon').first()
  await marker.click()
  const preview = page.locator('.leaflet-popup .travel-map-preview')
  await preview.getByRole('button', { name: '핀 사진 크게 보기', exact: true }).click()
  // One Escape closes one layer: the large photo, then what was chosen; fullscreen stays.
  const detail = page.locator('[data-map-photo-detail="true"]')
  await expect(detail).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(detail).toHaveCount(0)
  await expect(preview).toBeVisible()
  await expect(itemCard(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  await expect(page.locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
  await page.getByRole('button', { name: '전체 화면 종료', exact: true }).click()
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  const box = await dialog.boundingBox(), viewport = page.viewportSize()
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1)
  expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)
  const controlBounds = await dialog.locator('input, select, textarea, .travel-map__toolbar-button').evaluateAll(nodes => nodes
    .map(node => node.getBoundingClientRect()).filter(rect => rect.width > 0 && rect.height > 0)
    .map(rect => ({ left: rect.left, right: rect.right })))
  expect(controlBounds.length).toBeGreaterThan(3)
  for (const control of controlBounds) {
    expect(control.left).toBeGreaterThanOrEqual(box.x)
    expect(control.right).toBeLessThanOrEqual(box.x + box.width)
  }
  const searchButton = dialog.getByRole('button', { name: '검색', exact: true })
  const searchColors = await searchButton.evaluate(node => {
    const style = getComputedStyle(node); return { foreground: style.webkitTextFillColor || style.color, background: style.backgroundColor, textToken: style.getPropertyValue('--text'), tossToken: style.getPropertyValue('--toss-text') }
  })
  const luminance = color => {
    const rgb = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
  }
  const foreground = luminance(searchColors.foreground), background = luminance(searchColors.background)
  expect((Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05), JSON.stringify(searchColors)).toBeGreaterThanOrEqual(4.5)
  await dialog.getByLabel('장소 이름', { exact: true }).fill('검색만 하는 장소')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await dialog.getByLabel('위도', { exact: true }).fill('37.55')
  await dialog.getByLabel('경도', { exact: true }).fill('126.97')
  await dialog.getByRole('searchbox').fill('서울역')
  await dialog.getByRole('searchbox').press('Enter')
  await expect(searchButton).not.toBeDisabled()
  await dialog.locator('.travel-map__search-result').first().click()
  await expect(dialog.getByLabel('위도', { exact: true })).toHaveValue('37.556')
  await expect(dialog.getByLabel('경도', { exact: true })).toHaveValue('126.971')
  await expect(dialog).toBeVisible()
  expect(state.requests.filter(r => r.path === '/api/record-map/places' && r.method === 'POST')).toHaveLength(0)
  await dialog.screenshot({ path: testInfo.outputPath('place-form.png') })
  page.once('dialog', confirmation => confirmation.accept())
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await closeDock(page)
  await expect.poll(() => page.evaluate(() => document.body.style.position)).not.toBe('fixed')
  expect(state.errors).toEqual([])
})

test('a collection share is private by default, read-only, and revocable', async ({ page, context }) => {
  const state = fixture(true)
  await mock(page, state)
  await openPlaces(page)
  await action(page, '모음 공유')
  const dialog = page.getByRole('dialog', { name: '모음 지도 공유', exact: true })
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await dialog.getByRole('button', { name: '공개 공유 링크 만들기', exact: true }).click()
  await expect(dialog.getByLabel('생성된 공유 주소', { exact: true })).toHaveValue(new RegExp('#record-map-share/' + token))
  const visitor = await context.newPage()
  await mock(visitor, state, false)
  await visitor.goto('/#record-map-share/' + token)
  await expect(visitor.locator('.record-map-workspace h2')).toHaveText('주말 맛집')
  for (const name of ['장소 저장', '방문 기록 남기기', '모음 관리', '모음 공유']) await expect(visitor.getByRole('button', { name, exact: true })).toHaveCount(0)
  await expect(visitor.locator('.travel-map-photo-cluster')).toHaveCount(0)
  await expect(visitor.getByLabel('기록 시작일', { exact: true })).toHaveCount(0)
  await expect(visitor.getByText('비공개 모음 메모', { exact: true })).toHaveCount(0)
  page.once('dialog', dialog => dialog.accept())
  await dialog.getByRole('button', { name: '공유 종료', exact: true }).click()
  await visitor.locator('.record-map-tools summary').click()
  await visitor.getByRole('button', { name: '새로고침', exact: true }).click()
  await expect(visitor.getByRole('alert')).toContainText('공유 자료를 찾을 수 없습니다.')
  await expect(visitor.locator('.leaflet-marker-pane .leaflet-marker-icon')).toHaveCount(0)
  await expect(visitor.locator('dialog.record-map-dialog')).toHaveCount(0)
  expect(state.requests.filter(r => r.path === '/api/record-map/collections/10/shares' && r.method === 'POST')[0].body.includeVisits).toBe(false)
  expect(state.errors).toEqual([])
  await visitor.close()
})

test('a place can belong to several collections and collection deletion keeps its visits', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  await openPlaces(page)
  await action(page, '모음 관리')
  const collections = page.getByRole('dialog', { name: '모음 관리', exact: true })
  await collections.getByLabel('이름', { exact: true }).fill('산책 기록 모음')
  await collections.getByRole('button', { name: '모음 저장', exact: true }).click()
  await expect(collections.locator('article').filter({ hasText: '산책 기록 모음' })).toBeVisible()
  await collections.getByRole('button', { name: '창 닫기', exact: true }).click()
  await tab(page, '장소 목록')
  await page.locator('.record-map-sidebar__places article').filter({ hasText: '서울 카페' }).getByRole('button', { name: '방문 기록 보기', exact: true }).click()
  await page.getByRole('button', { name: '장소·모음 수정', exact: true }).click()
  const place = page.getByRole('dialog', { name: '장소 수정', exact: true })
  await place.getByLabel('산책 기록 모음', { exact: true }).check()
  await place.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(place).not.toBeVisible()
  expect(state.places[0].collectionIds).toEqual([10, 11])
  await action(page, '모음 관리')
  page.once('dialog', dialog => dialog.accept())
  await collections.locator('article').filter({ hasText: '주말 맛집' }).getByRole('button', { name: '모음 삭제', exact: true }).click()
  await expect(collections.locator('article').filter({ hasText: '주말 맛집' })).toHaveCount(0)
  await collections.getByRole('button', { name: '창 닫기', exact: true }).click()
  await page.locator('.record-map-list-filter summary').click()
  await page.getByRole('combobox', { name: '모음', exact: true }).selectOption('11')
  await expect(page.locator('.record-map-sidebar__places')).toContainText('서울 카페')
  expect(state.places[0].collectionIds).toEqual([11])
  expect(state.visits[0].photos).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('an opted-in public map includes only the selected collection photos and dates', async ({ page }) => {
  const state = fixture(true)
  state.shares.push({ id: 1, collectionId: 10, active: true, includeVisits: true })
  await mock(page, state, false)
  await page.goto('/#record-map-share/' + token)
  await expect(page.locator('.travel-map-photo-cluster')).toHaveCount(2)
  await tab(page, '장소 목록')
  await page.locator('.record-map-list-filter summary').click()
  await expect(page.getByRole('textbox', { name: '기록 시작일', exact: true })).toBeVisible()
  await tab(page, '장소 목록')
  await expect(page.locator('.record-map-sidebar__places')).not.toContainText('가고 싶은 서점')
  await tab(page, '일상 기록')
  await expect(page.locator('.record-map-diary')).toContainText('첫날 기록')
  await expect(page.locator('.record-map-diary img')).toHaveCount(2)
  expect(state.requests.some(r => r.method !== 'GET')).toBe(false)
  expect(state.errors).toEqual([])
})

test('owned travel places are linked into collections without a write to the original travel API', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  await openPlaces(page)
  await action(page, '여행 장소 가져오기')
  const dialog = page.getByRole('dialog', { name: '여행 장소를 모음에 추가', exact: true })
  await dialog.getByLabel('주말 맛집', { exact: true }).check()
  await dialog.getByRole('button', { name: '장소 가져오기', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await tab(page, '일상 기록')
  await expect(page.locator('.record-map-diary')).toContainText('원본 여행 기록')
  await expect(page.locator('.record-map-diary')).toContainText('원본 그대로')
  expect(state.requests.find(r => r.path === '/api/record-map/travel-imports').body).toEqual({ recordId: 900, collectionIds: [10] })
  expect(state.requests.some(r => r.path.startsWith('/api/travel/') && r.method !== 'GET')).toBe(false)
  expect(state.errors).toEqual([])
})

test('saved search covers other pages and list paging does not reload the map', async ({ page }, testInfo) => {
  const state = fixture()
  state.places = Array.from({length:65}, (_,i)=>({ id:i+1, name:i===64?'마지막 페이지 서점':'저장 장소 '+i, latitude:37.55+i*.002, longitude:126.97+i*.002, visited:false, collectionIds:[10] }))
  await mock(page,state); await openHomeMap(page); await showHomeList(page)
  const rows = homeList(page).locator('.record-list-row')
  await expect(rows).toHaveCount(30)
  const mapReads = state.requests.filter(r=>r.path==='/api/record-map/map').length
  await homeList(page).getByRole('button',{name:'더 보기'}).click()
  await expect(rows).toHaveCount(60)
  expect(state.requests.filter(r=>r.path==='/api/record-map/map')).toHaveLength(mapReads)
  await homeList(page).getByRole('textbox',{name:'이름으로 거르기'}).fill('마지막 페이지 서점')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('마지막 페이지 서점')
  await rows.click()
  await expect(itemCard(page)).toContainText('마지막 페이지 서점')
  await expect(homePin(page, '마지막 페이지 서점')).toBeVisible()
  await expect(homeCanvas(page)).toBeVisible()
  expect(state.requests.filter(r=>r.path==='/api/record-map/overview').some(r=>r.params.q==='마지막 페이지 서점'&&r.params.page==='0')).toBe(true)
  await homeMap(page).screenshot({path:testInfo.outputPath('integrated-search-map.png')})
  expect(state.errors).toEqual([])
})

test('location lookup is explicit and saving requires confirmation', async ({page},testInfo)=>{
  const state=fixture(true); await mock(page,state); await openHomeMap(page)
  const searches=()=>state.requests.filter(r=>r.path.endsWith('/search')).map(r=>r.path)
  await homeSearch(page).fill('서울역')
  // Typing asks the diary search only; the server's location lookup waits for Enter.
  await expect.poll(searches).toEqual(['/api/integrated-calendar/diary/places/search'])
  await page.waitForTimeout(600)
  expect(searches()).toEqual(['/api/integrated-calendar/diary/places/search'])
  await homeSearch(page).press('Enter')
  await expect(homeMap(page).locator('.map-search__credit')).toContainText('OpenStreetMap')
  expect(searches().at(-1)).toBe('/api/record-map/locations/search')
  expect(searches().filter(path=>path==='/api/record-map/locations/search')).toHaveLength(1)
  const result=homeMap(page).getByRole('option').filter({hasText:'서울역'})
  await expect(result).toHaveCount(1)
  await expect(homePin(page,'서울역')).toBeVisible()
  expect(posted(state)).toHaveLength(0)
  await result.click()
  await expect(draftCard(page).getByLabel('이름')).toHaveValue('서울역')
  expect(posted(state)).toHaveLength(0)
  await draftCard(page).getByRole('button',{name:'자세히',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'장소 저장',exact:true})
  await expect(dialog.getByLabel('장소 이름',{exact:true})).toHaveValue('서울역')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await expect(dialog.getByLabel('위도',{exact:true})).toHaveValue('37.556')
  expect(state.places).toHaveLength(3)
  await dialog.getByRole('button',{name:'장소 저장',exact:true}).click()
  await expect(dialog).not.toBeVisible(); expect(state.places).toHaveLength(4)
  await homeMap(page).screenshot({path:testInfo.outputPath('location-search-map.png')})
  expect(state.errors).toEqual([])
})

test('repeated map drags and page scrolling do not grow or displace the workspace', async ({page},testInfo)=>{
  const state=fixture(); await mock(page,state)
  await openHomeMap(page)
  const frame=homeMap(page).locator('.unified-map'), canvas=homeCanvas(page)
  await expect(canvas).toBeVisible()
  await expect.poll(async()=> (await canvas.boundingBox()).height).toBeGreaterThan(280)
  const before=await frame.boundingBox()
  const beforePan=await frame.locator('.leaflet-map-pane').evaluate(node=>node.style.transform)
  for(let i=0;i<5;i++) {
    await page.evaluate(()=>window.scrollBy(0,120))
    await page.waitForTimeout(100)
    const box=await canvas.boundingBox()
    const x=box.x+box.width*.72, y=Math.max(30, Math.min(testInfo.project.use.viewport.height-50, box.y+box.height*.5))
    await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x-65,y-30,{steps:6}); await page.mouse.up()
  }
  await page.waitForTimeout(250)
  const after=await frame.boundingBox()
  const afterPan=await frame.locator('.leaflet-map-pane').evaluate(node=>node.style.transform)
  expect(afterPan).not.toBe(beforePan)
  expect(Math.abs(after.height-before.height)).toBeLessThanOrEqual(2)
  expect(after.height).toBeLessThanOrEqual(testInfo.project.use.viewport.height)
  expect(Math.abs(after.width-before.width)).toBeLessThanOrEqual(2)
  await page.evaluate(()=>window.scrollTo(0,0))
  await page.waitForTimeout(150)
  const restored=await frame.boundingBox()
  expect(Math.abs(restored.height-before.height)).toBeLessThanOrEqual(2)
  await page.getByRole('button',{name:'전체 화면',exact:true}).click()
  const fullscreen=await canvas.boundingBox()
  expect(fullscreen.height).toBeLessThanOrEqual(testInfo.project.use.viewport.height+1)
  expect(fullscreen.width).toBeLessThanOrEqual(testInfo.project.use.viewport.width+1)
  expect(state.errors).toEqual([])
})

test('map overlays fit the viewport in FHD and compact mobile and remain inside fullscreen', async ({page},testInfo)=>{
  const sizes=testInfo.project.name.includes('mobile')?[{width:360,height:640},{width:390,height:844}]:[{width:1920,height:1080}]
  const state=fixture(true); await mock(page,state)
  const inside=(rect,frame,label)=>{
    expect(rect.x,label).toBeGreaterThanOrEqual(frame.x-1); expect(rect.x+rect.width,label).toBeLessThanOrEqual(frame.x+frame.width+1)
    expect(rect.y,label).toBeGreaterThanOrEqual(frame.y-1); expect(rect.y+rect.height,label).toBeLessThanOrEqual(frame.y+frame.height+1)
  }
  for(const size of sizes) {
    await page.setViewportSize(size); await openHomeMap(page); await page.reload(); await openHomeMap(page); await showHomeList(page)
    await expect(homeList(page).locator('.record-list-row')).toHaveCount(3)
    await expect.poll(async()=> (await homeCanvas(page).boundingBox()).height).toBeGreaterThan(300)
    const canvas=await homeCanvas(page).boundingBox()
    expect(canvas.y+canvas.height).toBeLessThanOrEqual(size.height+1)
    const screen={x:0,y:0,width:size.width,height:size.height}
    // The list, the search box and the controls all stay on the screen and over the map's own frame.
    const frame=await homeMap(page).locator('.unified-map').boundingBox()
    for(const locator of [homeList(page), homeSearch(page), homeMap(page).locator('.travel-map__toolbar')]) {
      const rect=await locator.boundingBox()
      inside(rect,screen,'screen'); inside(rect,frame,'map frame')
    }
    await homeList(page).locator('.record-list-row').filter({hasText:'서울 카페'}).click()
    await expect(homeZoom(page)).toHaveText('15')
    await expect(homeMap(page).locator('.travel-map')).not.toHaveClass(/travel-map--moving/)
    await expect(itemCard(page)).toContainText('서울 카페')
    await page.getByRole('button',{name:'전체 화면',exact:true}).click()
    await expect(homeMap(page).locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
    await expect(homeZoom(page)).toHaveText('15')
    await homeMap(page).locator('.travel-map').screenshot({path:testInfo.outputPath('workspace-fullscreen-'+size.width+'.png')})
    await page.keyboard.press('Escape')
    await expect(itemCard(page)).toHaveCount(0)
    await expect(homeMap(page).locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
    await homeMap(page).locator('.unified-map__add-button').click()
    const addPlace=homeMap(page).getByRole('button',{name:'장소',exact:true})
    await expect(addPlace).toBeVisible()
    await page.keyboard.press('Escape'); await expect(addPlace).toBeHidden()
    await expect(homeMap(page).locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
    await page.getByRole('button',{name:'전체 화면 종료',exact:true}).click()
    expect(state.errors).toEqual([])
  }
})

test('numbered search pins and real related exits remain visible, selectable and save only on confirmation', async ({page},testInfo)=>{
  const state=fixture()
  state.locationResults=[
    { name:'우장산역',displayName:'서울 강서구 우장산역',latitude:37.548,longitude:126.836,country:'대한민국',region:'서울' },
    { name:'우장산역 2번 출구',displayName:'서울 강서구 우장산역 2번 출구',latitude:37.5481,longitude:126.8361,country:'대한민국',region:'서울' },
  ]
  await mock(page,state); await openHomeMap(page)
  await page.getByRole('button',{name:'전체 화면',exact:true}).click()
  await homeSearch(page).fill('우장산역'); await homeSearch(page).press('Enter')
  await expect(homePins(page)).toHaveCount(2)
  await expect(homeMap(page).locator('.travel-map-pin-glyph__label')).toHaveText(['1','2'])
  await homeMap(page).locator('.travel-map').screenshot({path:testInfo.outputPath('automatic-candidate-pins.png')})
  await homeMap(page).getByRole('option').filter({hasText:'2번 출구'}).click()
  await expect(draftCard(page).getByLabel('이름')).toHaveValue('우장산역 2번 출구')
  await expect(homeZoom(page)).toHaveText('15')
  await expect(homeMap(page).locator('.travel-map')).toHaveClass(/travel-map--fullscreen/)
  await homeMap(page).locator('.travel-map').screenshot({path:testInfo.outputPath('related-exit-card.png')})
  expect(posted(state)).toHaveLength(0)

  // The related keywords belong to the place finder of the dock.
  await openPlaces(page); await tab(page,'장소 목록')
  await page.getByRole('button',{name:'새 위치 찾기',exact:true}).click()
  const input=page.getByRole('searchbox',{name:'주소·지역 검색',exact:true})
  await input.fill('우장산역'); await input.press('Enter')
  await expect(page.locator('[data-location-id="location:0"]')).toHaveClass(/is-selected/)
  const reads=state.requests.filter(r=>r.path==='/api/record-map/locations/search').length
  await input.fill('우장산역2')
  const cached=page.getByRole('group',{name:'연관 장소 후보',exact:true})
  await expect(cached).toContainText('우장산역 2번 출구')
  await cached.getByRole('button',{name:'우장산역 2번 출구',exact:true}).click()
  const chosen=page.locator('.record-map-sidebar .is-selected')
  await expect(chosen).toContainText('우장산역 2번 출구')
  expect(state.requests.filter(r=>r.path==='/api/record-map/locations/search')).toHaveLength(reads)
  await chosen.getByRole('button',{name:'이 위치 저장',exact:true}).click()
  const dialog=page.getByRole('dialog',{name:'장소 저장',exact:true})
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await expect(dialog.getByLabel('위도',{exact:true})).toHaveValue('37.5481')
  expect(state.places).toHaveLength(0)
  expect(posted(state)).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('related keyword refinement is explicit and an empty search clears old pins and popup', async ({page})=>{
  const state=fixture()
  state.locationResultsByQuery={
    '우장산역':[{name:'우장산역',displayName:'서울 강서구',latitude:37.548,longitude:126.836}],
    '우장산역 출구':[],
  }
  const asked=()=>state.requests.filter(r=>r.path==='/api/record-map/locations/search').map(r=>r.params.q)
  await mock(page,state); await openPlaces(page); await tab(page,'장소 목록')
  await page.getByRole('button',{name:'새 위치 찾기',exact:true}).click()
  await page.getByRole('searchbox',{name:'주소·지역 검색',exact:true}).fill('우장산역')
  expect(asked()).toHaveLength(0)
  await page.getByRole('button',{name:'지도 검색',exact:true}).click()
  await expect(page.locator('.record-map-sidebar [data-location-id="location:0"]')).toContainText('우장산역')
  await page.getByRole('button',{name:'우장산역 출구 검색',exact:true}).click()
  await expect(page.locator('.record-map-sidebar')).toContainText('검색 결과가 없습니다.')
  await expect(page.locator('.record-map-sidebar [data-location-id]')).toHaveCount(0)
  expect(asked()).toEqual(['우장산역','우장산역 출구'])
  // On the map an empty answer takes the old pins away.
  await closeDock(page)
  await homeSearch(page).fill('우장산역'); await homeSearch(page).press('Enter')
  await expect(homePins(page)).toHaveCount(1)
  await homeSearch(page).fill('우장산역 출구'); await homeSearch(page).press('Enter')
  await expect(homeMap(page).locator('.map-search__popup')).toContainText('검색 결과가 없습니다.')
  await expect(homePins(page)).toHaveCount(0)
  await expect(page.locator('.leaflet-popup .travel-map-preview')).not.toBeVisible()
  expect(state.errors).toEqual([])
})

test('a superseded location search cannot restore stale pins or popup', async ({page})=>{
  const state=fixture(); await mock(page,state)
  let release, started=false, finished
  const delayed=new Promise(resolve=>release=resolve)
  const completed=new Promise(resolve=>finished=resolve)
  await page.route('**/api/record-map/locations/search?*',async route=>{
    const query=new URL(route.request().url()).searchParams.get('q')
    if(query==='이전 위치') {
      started=true
      await delayed
      try { await route.fulfill({json:[{name:'이전 위치',latitude:37.5,longitude:126.9}]}) } catch { /* The browser aborted this obsolete request. */ }
      finally { finished() }
    } else await route.fulfill({json:[{name:'현재 위치',displayName:'현재 위치 주소',latitude:37.55,longitude:126.95}]})
  })
  await openHomeMap(page)
  const input=homeSearch(page)
  try {
    await input.fill('이전 위치'); await input.press('Enter')
    await expect.poll(()=>started).toBe(true)
    await input.fill('현재 위치'); await input.press('Enter')
    await expect(homePin(page,'현재 위치')).toBeVisible()
    release(); await completed
    await page.waitForTimeout(300)
    await expect(homePin(page,'현재 위치')).toBeVisible()
    await expect(homePin(page,'이전 위치')).toHaveCount(0)
    await expect(homeMap(page).locator('.map-search__option')).toHaveCount(1)
    await expect(homeMap(page).locator('.map-search__option')).toContainText('현재 위치')
    await homeMap(page).getByRole('button',{name:'검색어 지우기'}).click()
    await expect(homePins(page)).toHaveCount(0)
    await expect(page.locator('.leaflet-popup .travel-map-preview')).not.toBeVisible()
    expect(state.errors).toEqual([])
  } finally { release() }
})

test('record map modes are deep-linkable and history restores them', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  const tripHeading = page.getByRole('heading', { name: '내 여행 지도' })
  await page.goto('/#my-map')
  await expect(tripHeading).toBeVisible()
  await expect(homeCanvas(page)).toBeVisible()
  await homeCanvas(page).evaluate(element => { element.dataset.kept = 'yes' })
  await homeMap(page).getByRole('link', { name: '기록 지도', exact: true }).click()
  await expect(page).toHaveURL(/#travel$/)
  await expect(homeCanvas(page)).toBeVisible()
  await expect(homeCanvas(page)).toHaveAttribute('data-kept', 'yes')
  await expect(tripHeading).toHaveCount(0)
  await page.goBack()
  await expect(tripHeading).toBeVisible()
  await expect(homeCanvas(page)).toHaveAttribute('data-kept', 'yes')
  await page.reload()
  await expect(tripHeading).toBeVisible()
  await expect(homeCanvas(page)).toBeVisible()
  await page.evaluate(() => { window.location.hash = 'travel-log' })
  await expect(tripHeading).toBeHidden()
  await expect(homeMap(page)).toBeHidden()
  await page.evaluate(() => { window.location.hash = 'travel' })
  await expect(homeCanvas(page)).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/#travel-log$/)
  await expect(homeMap(page)).toBeHidden()
  await page.goForward()
  await expect(homeCanvas(page)).toBeVisible()
  expect(state.errors).toEqual([])
})

test('shared travel entry is reachable from the record map hub with a pending badge', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  await page.route('**/api/record-shares/counts', route => route.fulfill({ json: { ledger: 0, travel: 2 } }))
  await page.route(/\/api\/record-shares(\?.*)?$/, route => route.fulfill({ json: { items: [], page: 0, size: 10, totalElements: 0, totalPages: 0 } }))
  await openHomeMap(page)
  const sharedButton = page.getByRole('button', { name: /공유받은 여행/ })
  await expect(sharedButton.getByLabel('승인 대기 2건')).toBeVisible()
  await sharedButton.click()
  await expect(page.getByRole('heading', { name: '공유받은 여행' })).toBeVisible()
  await expect(page.locator('.record-map-frame')).toHaveCount(0)
  await closeDock(page)
  await expect(homeCanvas(page)).toBeVisible()
  await expect(page).toHaveURL(/#travel$/)
  expect(state.errors).toEqual([])
})

test('place form keeps the save action reachable and shows the chosen coordinates', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await expect(dialog.getByText('아직 위치를 선택하지 않았습니다.')).toBeVisible()
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await dialog.getByLabel('위도', { exact: true }).fill('37.55')
  await dialog.getByLabel('경도', { exact: true }).fill('126.97')
  await expect(dialog.getByText('선택한 위치 · 37.55000, 126.97000')).toBeVisible()
  const save = dialog.getByRole('button', { name: '장소 저장', exact: true })
  await expect(save).toBeVisible()
  const viewport = page.viewportSize(), box = await save.boundingBox()
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1)
  for (const name of ['고정', '따라가기', '작게']) await expect(dialog.getByRole('button', { name, exact: true })).toBeHidden()
  page.on('dialog', confirm => confirm.accept())
  await dialog.getByRole('button', { name: '창 닫기' }).click()
  await expect(dialog).not.toBeVisible()
  // A place without country or region starts its detail meta with the visit state, and a single page has no pager.
  if (await page.getByRole('button', { name: '목록 열기', exact: true }).isVisible()) await page.getByRole('button', { name: '목록 열기', exact: true }).click()
  await page.locator('.record-map-sidebar__places article').filter({ hasText: '서울 카페' }).getByRole('button', { name: '방문 기록 보기', exact: true }).click()
  const detail = page.getByRole('dialog', { name: '서울 카페', exact: true })
  await expect(detail).toBeVisible()
  await expect(detail.locator('.record-map-detail-meta')).toHaveText(/^방문한 곳/)
  await expect(detail.getByRole('button', { name: '이전 기록', exact: true })).toHaveCount(0)
  await expect(detail.getByText('주말 맛집')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('sidebar category chips are visible and the mobile sheet shows list cards', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  await openPlaces(page)
  await tab(page, '장소 목록')
  const chip = page.getByRole('button', { name: '주말 맛집', exact: true })
  await expect(chip).toBeVisible()
  expect((await chip.boundingBox()).height).toBeGreaterThanOrEqual(32)
  const card = page.locator('.record-map-sidebar__places article').first()
  await expect(card).toBeVisible()
  const sidebar = await page.locator('.record-map-sidebar').boundingBox(), cardBox = await card.boundingBox()
  expect(cardBox.y).toBeGreaterThanOrEqual(sidebar.y)
  expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(sidebar.y + sidebar.height + 1)
  const request = page.waitForRequest(r => new URL(r.url()).pathname === '/api/record-map/overview' && new URL(r.url()).searchParams.get('collectionId') === '10')
  await chip.click()
  await request
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  expect(state.errors).toEqual([])
})

test('a Kakao search numbers its pins, credits the provider and fills the new place form', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  await page.route('**/api/integrated-calendar/diary/places/search?*', route => route.fulfill({ json: { provider: 'KAKAO', submitRequired: false, results: [
    { key: 'kakao:111', name: '성수 식당', address: '서울 성동구 성수동 1', category: '음식점', lat: 37.544, lng: 127.056 },
    { key: 'kakao:222', name: '성수 카페', address: '경기 성남시 분당구 2', category: '카페', lat: 37.5445, lng: 127.0565 },
  ] } }))
  await openHomeMap(page)
  await homeSearch(page).fill('성수'); await homeSearch(page).press('Enter')
  await expect(homeMap(page).locator('.travel-map-pin-glyph__label')).toHaveText(['1', '2'])
  await expect(homeMap(page).locator('.map-search__credit')).toContainText('카카오')
  await expect(homeMap(page).locator('.map-search__popup')).not.toContainText('OpenStreetMap')
  const option = name => homeMap(page).getByRole('option').filter({ hasText: name })
  await expect(option('성수 카페')).toContainText('경기 성남시 분당구 2')
  await option('성수 카페').click()
  await expect(draftCard(page).getByLabel('이름')).toHaveValue('성수 카페')
  await draftCard(page).getByRole('button', { name: '자세히', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await expect(dialog.getByLabel('장소 이름', { exact: true })).toHaveValue('성수 카페')
  await dialog.getByText('국가·지역 및 좌표 직접 입력').click()
  await expect(dialog.getByLabel('국가', { exact: true })).toHaveValue('대한민국')
  await expect(dialog.getByLabel('지역', { exact: true })).toHaveValue('경기 성남시')
  await expect(dialog.getByLabel('위도', { exact: true })).toHaveValue('37.5445')
  expect(state.requests.filter(r => r.path === '/api/record-map/locations/search')).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('choosing a search result far from the first moves the map there', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  await page.route('**/api/integrated-calendar/diary/places/search?*', route => route.fulfill({ json: { provider: 'KAKAO', submitRequired: false, results: [
    { key: 'kakao:1', name: '중앙 식당 서울', address: '서울 중구 1', category: '음식점', lat: 37.5636, lng: 126.9976 },
    { key: 'kakao:2', name: '중앙 식당 부산', address: '부산 중구 2', category: '음식점', lat: 35.1064, lng: 129.0324 },
  ] } }))
  await openHomeMap(page)
  // The pin has to end up, and stay, inside the visible part of the map.
  const inMap = () => homeMap(page).locator('.leaflet-marker-icon[title^="새 장소 · "]').evaluateAll(([icon]) => {
    const pin = icon?.getBoundingClientRect(), map = icon?.closest('.travel-map__canvas').getBoundingClientRect()
    return Boolean(pin) && pin.left >= map.left && pin.right <= map.right && pin.top >= map.top && pin.bottom <= map.bottom
  })
  for (const name of ['중앙 식당 서울', '중앙 식당 부산', '중앙 식당 서울']) {
    await homeSearch(page).fill('중앙 식당'); await homeSearch(page).press('Enter')
    await homeMap(page).getByRole('option').filter({ hasText: name }).click()
    await expect(draftCard(page).getByLabel('이름')).toHaveValue(name)
    await page.waitForTimeout(1800)
    expect(await inMap(), `${name} is on the visible map`).toBe(true)
    await expect(homeZoom(page)).toHaveText('15')
  }
  expect(state.errors).toEqual([])
})

test('a rate limited search tells how long to wait and does not fall back', async ({ page }) => {
  const state = fixture(true)
  await mock(page, state)
  await page.route('**/api/integrated-calendar/diary/places/search?*', route => route.fulfill({ status: 429, json: { code: 'PLACE_SEARCH_RATE_LIMITED', message: 'limited', retryAfterSeconds: 17 } }))
  await openHomeMap(page)
  const input = homeSearch(page)
  await input.fill('서울역'); await input.press('Enter')
  const message = '검색이 너무 잦습니다. 17초 뒤에 다시 시도해 주세요.'
  await expect(homeMap(page).locator('.map-search__note--error')).toHaveText(message)
  await homeMap(page).getByRole('button', { name: '검색어 지우기' }).click()
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await dialog.getByRole('searchbox').fill('서울역')
  await dialog.getByRole('searchbox').press('Enter')
  await expect(dialog.getByText(message, { exact: true })).toBeVisible()
  expect(state.requests.filter(r => r.path === '/api/record-map/locations/search')).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('a place handed over by the map opens the new place form with its values', async ({ page }) => {
  const state = fixture()
  await mock(page, state, false)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '로그인', exact: true })).toBeVisible()
  await page.evaluate(async () => {
    const { createApp } = await import('/node_modules/.vite/deps/vue.js')
    const { default: Workspace } = await import('/src/components/RecordMapWorkspace.vue')
    document.querySelector('#app').style.display = 'none'
    const host = document.createElement('div')
    host.className = 'app-shell'
    document.body.append(host)
    window.consumed = 0
    createApp(Workspace, { embedded: true, initialPlace: { name: '연남 빵집', latitude: 37.56, longitude: 126.92, country: '대한민국', region: '서울 마포구' }, onInitialActionConsumed: () => window.consumed++ }).mount(host)
  })
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  await expect(dialog.getByLabel('장소 이름', { exact: true })).toHaveValue('연남 빵집')
  await expect(dialog.getByText('선택한 위치 · 37.56000, 126.92000')).toBeVisible()
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect(state.places[0]).toMatchObject({ name: '연남 빵집', latitude: 37.56, longitude: 126.92, country: '대한민국', region: '서울 마포구' })
  expect(await page.evaluate(() => window.consumed)).toBe(1)
  expect(state.errors).toEqual([])
})

test('the visit record stays folded until it is needed and reopens for a missing date', async ({ page }) => {
  const state = fixture()
  await mock(page, state)
  await openPlaces(page)
  await action(page, '장소 저장')
  const dialog = page.getByRole('dialog', { name: '장소 저장', exact: true })
  const record = dialog.getByRole('checkbox', { name: '방문 날짜와 이야기도 기록' })
  await expect(record).toBeHidden()
  await dialog.getByLabel('장소 이름', { exact: true }).fill('접힌 기록')
  await dialog.getByText('방문 기록', { exact: true }).click()
  await record.check()
  await dialog.getByLabel('방문 날짜', { exact: true }).fill('')
  await dialog.getByText('방문 기록', { exact: true }).click()
  await expect(record).toBeHidden()
  await dialog.getByRole('button', { name: '장소 저장', exact: true }).click()
  await expect(dialog.getByLabel('방문 날짜', { exact: true })).toBeVisible()
  expect(state.places).toHaveLength(0)
  expect(state.errors).toEqual([])
})
