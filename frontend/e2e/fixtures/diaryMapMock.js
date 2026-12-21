import { expect } from '@playwright/test'
import { calendarSettings, serveCalendarStaticBuild } from './calendarPersonalization.js'

export const DATE = '2024-02-15'
export const DIARY_URL = `/api/integrated-calendar/diary/${DATE}`
export const DEFAULT_LEDGER = [{ id: 12, title: '메가박스 홍대점', entryDate: DATE, entryTime: '14:20', entryType: 'EXPENSE', amount: 15000, paymentMethodName: '카드' }]

export const dayCell = (page, date) => page.locator(`.integrated-calendar__cell[data-date="${date}"]`)
export const diaryDialog = page => page.getByRole('dialog', { name: /2월 15일 목요일 · 일기/ })
export const mapRegion = dialog => dialog.getByRole('region', { name: '일기 지도' })
export const mapToggle = dialog => dialog.getByRole('button', { name: '지도', exact: true })
export const editorOf = dialog => dialog.locator('#diary-text')
export const pinRows = dialog => dialog.locator('li.diary-pin')
export const markers = dialog => dialog.locator('.diary-map__marker[data-pin-id]')
export const searchBox = region => region.getByRole('combobox', { name: '장소 검색' })
export const canvasOf = dialog => dialog.locator('.diary-map__canvas')
// Leaflet reacts to a click from mouse emulation in both projects, so tests click instead of tap.
export async function clickMap(dialog, dx = 0, dy = 0) {
  const box = await canvasOf(dialog).boundingBox()
  await canvasOf(dialog).click({ position: { x: box.width / 2 + dx, y: box.height / 2 + dy } })
}
// A click on the map, a name and 핀 추가.
export async function dropPin(dialog, region, name, dx = 0, dy = 0) {
  const before = await pinRows(dialog).count()
  await clickMap(dialog, dx, dy)
  const input = region.getByRole('group', { name: '새 핀' }).getByLabel('새 핀 이름')
  await input.fill(name)
  await region.getByRole('group', { name: '새 핀' }).getByRole('button', { name: '핀 추가', exact: true }).click()
  await expect(pinRows(dialog)).toHaveCount(before + 1)
}

async function openDayPanel(page) {
  if (!await page.evaluate(() => window.matchMedia('(max-width: 60rem)').matches)) return
  if (await page.locator('dialog.integrated-calendar__sheet').count()) return
  const peek = page.locator('.integrated-calendar__peek')
  await expect(peek).toBeVisible()
  await peek.click()
  await expect(page.locator('dialog.integrated-calendar__sheet')).toBeVisible()
}
export async function openDiary(page, label = '일기 쓰기') {
  await openDayPanel(page)
  await page.getByRole('button', { name: label, exact: true }).click()
  const dialog = diaryDialog(page)
  await expect(dialog).toBeVisible()
  return dialog
}
// The installed clock also follows real time; tests that count saves pause it and advance it by hand.
export async function pauseClock(page) { await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000)) }
export async function enableAmountPrivacy(page) {
  await page.locator('.amount-privacy-control summary').click()
  await page.getByRole('radio', { name: '무기한' }).check()
  await page.getByRole('button', { name: '숨김 적용' }).click()
}
export const selectRange = (editor, start, end) => editor.evaluate((el, range) => { el.focus(); el.setSelectionRange(...range); el.dispatchEvent(new Event('select', { bubbles: true })) }, [start, end])

export function sampleDiary(extra = {}) {
  const text = '아침에 동네 빵집에서 커피를 마셨다. 오후에는 메가박스 홍대에서 영화를 봤다.'
  return {
    date: DATE, version: 0, text, updatedAt: '2024-02-15T12:04:05.123', links: [], previews: [],
    pins: [
      { id: 1001, name: '동네 빵집', lat: 37.5665, lng: 126.978, source: 'MANUAL', sourceKind: null, sourceId: null, saveToPlace: false, placeRecord: 'NONE' },
      { id: 1002, name: '메가박스 홍대', lat: 37.5568, lng: 126.9224, source: 'AI', sourceKind: 'RECORD_PLACE', sourceId: 40, saveToPlace: true, placeId: 40, placeVisitId: 77, placeRecord: 'LINKED' },
    ],
    ...extra,
  }
}

export async function mockDiaryMap(page, { diary = null, hideAmounts = false, ledger = DEFAULT_LEDGER } = {}) {
  const state = {
    requests: [], errors: [], tileRequests: [], diary: diary ? { ...diary } : null, diaryWrites: [], diaryConflict: false, diaryReadFail: false,
    candidates: [], candidateRequests: 0, candidateFail: false, myPlaces: [], myQueries: [], ledger,
    assistStatus: { available: true, reason: null, canConfigure: false, limits: {} }, assistRequests: [], assistResponses: [],
    placeRequests: [], placeResponses: [], placeCreates: 0,
    searchRequests: [], searchProvider: 'KAKAO', searchFail: false,
    searchResults: { '메가박스 홍대점': [{ key: 'KAKAO:1001', name: '메가박스 홍대', address: '서울 마포구 양화로 147', category: '영화관', lat: 37.556812, lng: 126.922401 }] },
  }
  await serveCalendarStaticBuild(page)
  // Leaflet animations need the (paused) page clock; the map code skips them for reduced motion.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('dialog', native => native.dismiss())
  page.on('request', request => { if (/tile\.openstreetmap\.org/.test(request.url())) state.tileRequests.push(request.url()) })
  // Nothing may leave the machine: map tiles and every other external URL are refused.
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    let json = []
    state.requests.push(`${req.method()} ${path}`)
    if (path === '/api/auth/me') json = { id: 2, loginId: 'fixture', displayName: '달력 검증', active: true, admin: false }
    else if (path === '/api/auth/csrf') json = { token: 'test' }
    else if (path === '/api/record-map/overview') {
      const q = url.searchParams.get('q')
      if (q != null) state.myQueries.push(q)
      const places = q ? state.myPlaces.filter(place => place.name.includes(q)) : []
      json = { collections: [], places, visits: [], totalPlaces: places.length, totalPages: 0 }
    }
    else if (path === '/api/record-map/map') json = { collections: [], places: [], visits: [], totalPlaces: 0, totalPages: 0 }
    else if (path === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    else if (path.startsWith('/api/categories')) json = [{ id: 101, name: '식비', entryType: 'EXPENSE', active: true, details: [] }]
    else if (path.startsWith('/api/payment-methods')) json = [{ id: 103, name: '카드', active: true }]
    else if (path === '/api/account/preferences/layout-settings/integrated-calendar-view') json = { layoutScope: 'integrated-calendar-view', version: 1, payload: null }
    else if (path === '/api/account/preferences/household-personalization') json = calendarSettings()
    else if (path === '/api/account/preferences/household-aggregates') json = { widgets: calendarSettings().widgets }
    else if (path === '/api/entries/date-range') json = { minDate: '2024-01-01', maxDate: '2024-12-31' }
    else if (path === '/api/entries') json = state.ledger
    else if (path === '/api/dashboard') json = { anchorDate: DATE, quickStats: [], calendar: [], expenseBreakdown: [], paymentBreakdown: [], monthlyComparison: [], recentEntries: [] }
    else if (path === '/api/integrated-calendar/diary') json = state.diary ? [{ date: DATE }] : []
    else if (path === '/api/integrated-calendar/diary/assist/status') json = state.assistStatus
    else if (path === `${DIARY_URL}/assist`) {
      state.assistRequests.push(req.postDataJSON())
      const next = state.assistResponses.shift() || {}
      return route.fulfill({ status: next.status || 200, json: next.json || { text: '아침에는 동네 빵집에 들렀다. 오후에는 메가박스 홍대에서 영화를 봤다.', usedItemCount: 0 } }).catch(() => {})
    }
    else if (path === '/api/integrated-calendar/diary/places/search') {
      const q = url.searchParams.get('q'), submit = url.searchParams.get('submit') === 'true'
      state.searchRequests.push({ q, near: url.searchParams.get('near'), submit, url: req.url() })
      if (state.searchFail) return route.fulfill({ status: 503, json: { status: 503, code: 'PLACE_SEARCH_UNAVAILABLE', message: '장소 검색 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' } })
      if (state.searchProvider === 'NOMINATIM' && !submit) return route.fulfill({ json: { provider: 'NOMINATIM', results: [], submitRequired: true } })
      const results = state.searchResults[q] || Object.entries(state.searchResults).filter(([key]) => key.includes(q)).flatMap(([, list]) => list)
      return route.fulfill({ json: { provider: state.searchProvider, results, submitRequired: false } })
    }
    else if (path === `${DIARY_URL}/places/candidates`) {
      state.candidateRequests++
      if (state.candidateFail) return route.fulfill({ status: 503, json: { message: '실패' } })
      json = state.candidates
    }
    else if (path === `${DIARY_URL}/places/suggest`) {
      state.placeRequests.push(req.postDataJSON())
      const next = state.placeResponses.shift() || { json: { suggestions: [], usedLedgerCount: 0, textTruncated: false } }
      if (next.delayMs) await new Promise(resolve => setTimeout(resolve, next.delayMs))
      return route.fulfill({ status: next.status || 200, json: next.json, headers: next.headers }).catch(() => {})
    }
    else if (path === DIARY_URL) {
      if (req.method() === 'GET') {
        if (state.diaryReadFail) return route.fulfill({ status: 503 })
        json = state.diary || { date: DATE, version: null, text: '', links: [], previews: [], pins: [], updatedAt: null }
      } else if (req.method() === 'PUT') {
        const body = req.postDataJSON(); state.diaryWrites.push(body)
        if (state.diaryConflict || body.version !== (state.diary?.version ?? null)) return route.fulfill({ status: 409, json: {} })
        const previous = new Map((state.diary?.pins || []).map(pin => [pin.id, pin]))
        const pins = (body.pins ?? state.diary?.pins ?? []).map((pin, index) => {
          const kept = previous.get(pin.id)
          if (kept?.placeVisitId != null) return { ...pin, placeId: kept.placeId, placeVisitId: kept.placeVisitId, placeRecord: 'LINKED' }
          if (pin.saveToPlace) { state.placeCreates++; return { ...pin, placeId: 900 + index, placeVisitId: 700 + index, placeRecord: 'LINKED' } }
          return { ...pin, placeRecord: 'NONE' }
        })
        const previews = body.links.map(link => link.kind === 'DIARY_PIN'
          ? { kind: link.kind, id: link.id, available: true, title: pins.find(pin => pin.id === link.id)?.name, amount: null, currency: null, category: '지도 핀' }
          : { kind: link.kind, id: link.id, available: true, title: '기록 미리보기', amount: 12345, currency: 'KRW' })
        state.diary = { ...body, pins, date: DATE, updatedAt: '2024-02-15T12:10:00.000', version: (state.diary?.version ?? -1) + 1, previews }
        json = state.diary
      } else if (req.method() === 'DELETE') { state.diary = null; return route.fulfill({ status: 204 }) }
    }
    else if (path === '/api/integrated-calendar/summary/ledger') json = [{ date: DATE, income: 0, expense: 15000, rowCount: 1, transactionCount: 1 }]
    else if (path === '/api/integrated-calendar/summary/places') json = [{ date: DATE, count: 1 }]
    else if (path === '/api/integrated-calendar/summary/travel') json = { periods: [], routes: [], records: [] }
    else if (path === '/api/integrated-calendar/summary/events') json = []
    else if (path === '/api/integrated-calendar/day/ledger') json = url.searchParams.get('date') === DATE ? state.ledger : []
    else if (path === '/api/integrated-calendar/events' && req.method() === 'GET') json = []
    return route.fulfill({ json })
  })
  await page.clock.install({ time: new Date('2024-02-15T12:00:00+09:00') })
  await page.goto('/#integrated-calendar')
  await expect(dayCell(page, DATE)).toHaveAttribute('aria-pressed', 'true')
  await expect(dayCell(page, DATE)).toHaveAttribute('aria-label', /지출/)
  if (hideAmounts) await enableAmountPrivacy(page)
  return state
}
