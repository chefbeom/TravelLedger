import { expect, test } from '@playwright/test'
import { calendarSettings, serveCalendarStaticBuild } from './fixtures/calendarPersonalization.js'
import { expectTextContrast } from './fixtures/contrast.js'

const dayCell = (page, date) => page.locator(`.integrated-calendar__cell[data-date="${date}"]`)
const entries = page => page.locator('.integrated-calendar__entry')
const isCompact = page => page.evaluate(() => window.matchMedia('(max-width: 60rem)').matches)
async function closeOverlays(page) {
  for (const selector of ['dialog.integrated-calendar__drawer', 'dialog.integrated-calendar__sheet']) {
    const dialog = page.locator(selector)
    if (await dialog.count() && await dialog.isVisible()) { await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0) }
  }
}
async function openDayPanel(page) {
  if (!await isCompact(page)) return // desktop: the panel is always visible
  if (await page.locator('dialog.integrated-calendar__sheet').count()) return
  const peek = page.locator('.integrated-calendar__peek')
  await expect(peek).toBeVisible()
  await peek.click()
  await expect(page.locator('dialog.integrated-calendar__sheet')).toBeVisible()
}
const ASSIST_TEXT = '아침에는 동네 빵집에 들렀다. 갓 나온 크루아상이 따뜻했다.\n\n오후에는 공원을 천천히 걸었다.'
const ASSIST_DRAFT = { text: ASSIST_TEXT, usedItemCount: 0 }
const diaryDialog = page => page.getByRole('dialog', { name: /2월 15일 목요일 · 일기/ })
async function openDiary(page, label = '일기 쓰기') {
  await openDayPanel(page)
  await page.getByRole('button', { name: label, exact: true }).click()
  const dialog = diaryDialog(page)
  await expect(dialog).toBeVisible()
  return dialog
}
// The installed clock also follows real time, so on a busy machine the 700 ms
// debounce can fire between two test steps. Tests that count saves pause it and
// advance it only with fastForward.
async function pauseClock(page) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000))
}
function sampleDiary(extra = {}) {
  const text = '아침에 동네 빵집에서 커피를 마셨다. 오후에는 공원을 걸었다.'
  const at = word => text.indexOf(word)
  return {
    date: '2024-02-15', version: 0, text, updatedAt: '2024-02-15T12:04:05.123',
    links: [{ start: at('빵집'), end: at('빵집') + 2, kind: 'LEDGER_ENTRY', id: 1 }, { start: at('공원'), end: at('공원') + 2, kind: 'PLACE_VISIT', id: 18 }],
    previews: [{ kind: 'LEDGER_ENTRY', id: 1, available: true, title: '아침 커피', amount: 4500, currency: 'KRW' }, { kind: 'PLACE_VISIT', id: 18, available: true, title: '동네 공원 산책' }],
    ...extra,
  }
}
const selectRange = (editor, start, end) => editor.evaluate((el, range) => { el.focus(); el.setSelectionRange(...range); el.dispatchEvent(new Event('select', { bubbles: true })) }, [start, end])
async function reload(page) { await closeOverlays(page); await page.getByRole('button', { name: '다시 불러오기', exact: true }).click() }
const openRowMenu = entry => entry.getByRole('button', { name: /^추가 작업/ }).click()

async function openSettings(page) {
  await closeOverlays(page)
  await page.getByRole('button', { name: '필터와 공유 설정' }).click()
  const drawer = page.getByRole('dialog', { name: '필터와 공유 설정' })
  await expect(drawer).toBeVisible()
  return drawer
}

test('mobile browser back closes native calendar settings before navigation', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile browser history')
  await mockCalendar(page)
  const initialUrl = page.url()
  const drawer = await openSettings(page)
  await page.goBack()
  await expect(drawer).toHaveCount(0)
  expect(page.url()).toBe(initialUrl)
})

async function mockCalendar(page, { theme = 'default', dense = false, accountView = { payload: null }, diary = null } = {}) {
  const state = { requests: [], delayMs: 0, conflict: false, events: [], errors: [], writes: [], selected: false, sharedAvailable: true, failPlaces: false, failRecordOptions: false, failCategories: false, importedPlace: false, mapAdded: false, mapSelected: false, mapAvailable: true, routeMode: false, adjustments: false, depthWrites: [], failDepthSave: false }
  state.diary = diary; state.diaryWrites = []; state.diaryDelay = 0; state.diaryConflict = false; state.diaryReadFail = false; state.emptyDay = false; state.nativeDialogs = 0
  state.assistStatus = { available: true, reason: null, canConfigure: false, limits: { minKeywordRows: 0, maxKeywords: 12, keywordMaxLength: 40, detailMaxLength: 300, notesMaxLength: 4000, maxItems: 30, existingTextMaxLength: 16000 }, unavailableTones: [] }
  state.assistStatusFail = false; state.assistRequests = []; state.assistResponses = [] // queue items: { status, json, headers, delayMs }
  await serveCalendarStaticBuild(page)
  page.on('pageerror', error => state.errors.push(error.message))
  page.on('dialog', native => { state.nativeDialogs++; native.dismiss() })
  if (theme === 'toss') await page.addInitScript(() => localStorage.setItem('calen-theme-mode', 'toss'))
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname
    let json = []
    state.requests.push(`${req.method()} ${path}`)
    if (state.delayMs && path.startsWith('/api/integrated-calendar/summary/')) await new Promise(resolve => setTimeout(resolve, state.delayMs))
    if (path === '/api/auth/me') json = { id: 2, loginId: 'fixture', displayName: '달력 검증', active: true, admin: false }
    else if (path === '/api/auth/csrf') json = { token: 'test' }
    else if (path === '/api/record-map/overview' || path === '/api/record-map/map') json = { collections: [], places: [], visits: [], totalPlaces: 0, totalPages: 0 }
    else if (path === '/api/record-map/places/4/visits') json = []
    else if (path === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    else if (path.startsWith('/api/categories')) {
      if (state.failCategories) return route.fulfill({ status: 503, json: { message: '분류 조회 실패' } })
      json = [{ id: 101, name: '식비', entryType: 'EXPENSE', active: true, details: [] }]
    }
    else if (path.startsWith('/api/payment-methods')) json = [{ id: 103, name: '카드', active: true }]
    else if (path === '/api/account/preferences/layout-settings/integrated-calendar-view') {
      if (req.method() === 'PUT') {
        const draft = req.postDataJSON()
        state.depthWrites.push(draft)
        if (state.failDepthSave) return route.fulfill({ status: 500, json: { message: '검증용 표시 설정 저장 실패' } })
        accountView.payload = draft.payload
      }
      json = { layoutScope: 'integrated-calendar-view', version: 1, payload: accountView.payload }
    }
    else if (path === '/api/account/preferences/household-personalization') json = calendarSettings()
    else if (path === '/api/account/preferences/household-aggregates') json = { widgets: calendarSettings().widgets }
    else if (path === '/api/entries/date-range') json = { minDate: '2024-01-01', maxDate: '2024-12-31' }
    else if (path === '/api/entries') json = [{ id: 1, title: '분할 거래', entryDate: '2024-02-15', entryTime: '00:00', entryType: 'EXPENSE', amount: 30000, categoryGroupId: 101, categoryGroupName: '식비', paymentMethodId: 103, paymentMethodName: '카드', splitPaymentGroupId: 'g', splitPaymentCount: 2 }, { id: 2, title: '분할 거래', entryDate: '2024-02-15', entryTime: '00:00', entryType: 'EXPENSE', amount: 20000, categoryGroupId: 101, categoryGroupName: '식비', paymentMethodId: 103, paymentMethodName: '현금', splitPaymentGroupId: 'g', splitPaymentCount: 2 }]
    else if (path === '/api/dashboard') json = { anchorDate: '2024-02-15', quickStats: [], calendar: [], expenseBreakdown: [], paymentBreakdown: [], monthlyComparison: [], recentEntries: [] }
    else if (path === '/api/travel/portfolio' && state.routeMode) json = { plans: [{ id: 10, name: '여행' }], planCount: 1, memoryRecords: [], mediaItems: [], routeSegments: [] }
    else if (path === '/api/travel/plans' && state.routeMode) json = [{ id: 10, name: '여행', status: 'PLANNED', startDate: '2024-02-14', endDate: '2024-02-16' }]
    else if (path === '/api/travel/plans/10' && state.routeMode) json = { id: 10, name: '여행', status: 'PLANNED', startDate: '2024-02-14', endDate: '2024-02-16', records: [], memoryRecords: [{ id: 17, title: '여행 원본', memoryDate: '2024-02-15', category: '장소' }], mediaItems: [], budgetItems: [], routeSegments: [{ id: 33, title: '원본 산책 경로', routeDate: '2024-02-15', transportMode: 'WALK', points: [] }] }
    else if (path === '/api/integrated-calendar/diary') json = state.diary ? [{ date: '2024-02-15' }] : []
    else if (path === '/api/integrated-calendar/diary/assist/status') {
      if (state.assistStatusFail) return route.fulfill({ status: 503, json: { message: '상태 확인 실패' } })
      json = state.assistStatus
    }
    else if (path === '/api/integrated-calendar/diary/2024-02-15/assist') {
      state.assistRequests.push(req.postDataJSON())
      const next = state.assistResponses.shift() || {}
      if (next.delayMs) await new Promise(resolve => setTimeout(resolve, next.delayMs))
      return route.fulfill({ status: next.status || 200, json: next.json || ASSIST_DRAFT, headers: next.headers }).catch(() => {}) // the page may have cancelled the request
    }
    else if (path === '/api/integrated-calendar/diary/2024-02-15') {
      if (req.method() === 'GET') { state.diaryGets = (state.diaryGets || 0) + 1; if (state.diaryReadFail) return route.fulfill({ status: 503 }); json = state.diary || { date: '2024-02-15', version: null, text: '', links: [], previews: [], updatedAt: null } }
      else if (req.method() === 'PUT') {
        const body = req.postDataJSON(); state.diaryWrites.push(body)
        if (state.diaryDelay) await new Promise(resolve => setTimeout(resolve, state.diaryDelay))
        if (state.diaryConflict || body.version !== (state.diary?.version ?? null)) return route.fulfill({ status: 409, json: {} })
        state.diary = { ...body, date: '2024-02-15', updatedAt: '2024-02-15T12:10:00.000', version: (state.diary?.version ?? -1) + 1, previews: body.links.map(link => ({ kind: link.kind, id: link.id, available: true, title: '기록 미리보기', amount: 12345, currency: 'KRW' })) }; json = state.diary
      } else if (req.method() === 'DELETE') { state.diary = null; return route.fulfill({ status: 204 }) }
    }
    else if (path === '/api/integrated-calendar/summary/ledger') json = [{ date: '2024-02-15', income: 0, expense: 50000, rowCount: 2, transactionCount: 1 }, { date: '2024-03-01', income: 0, expense: 100000, rowCount: 1, transactionCount: 1 }]
    else if (path === '/api/integrated-calendar/summary/places') {
      if (state.failPlaces) return route.fulfill({ status: 503, json: { message: '일시적인 오류' } })
      json = [{ date: '2024-02-15', count: 3 }]
    }
    else if (path === '/api/integrated-calendar/summary/travel') json = { periods: [{ id: 10, title: '여행', startDate: '2024-02-14', endDate: '2024-02-16', status: 'PLANNED' }], routes: [], records: [] }
    else if (path === '/api/integrated-calendar/summary/events') json = state.events
    else if (path === '/api/integrated-calendar/undated') json = { places: { items: [{ id: 3, title: '날짜 없는 장소' }], page: 0, size: 30, total: 1 }, trips: { items: [{ id: 4, title: '기간 없는 여행' }], page: 0, size: 30, total: 1 } }
    else if (path === '/api/integrated-calendar/shared/options/exhibit') json = { page: 0, totalPages: 1, items: state.sharedAvailable ? [{ id: 42, title: '친구 여행', owner: '친구', selected: state.selected }] : [] }
    else if (path === '/api/integrated-calendar/shared/options/record') {
      if (state.failRecordOptions) return route.fulfill({ status: 503, json: { message: '공유 조회 실패' } })
      json = { page: 0, totalPages: 0, items: [] }
    }
    else if (path === '/api/integrated-calendar/shared/selections/exhibit/42') { state.selected = req.postDataJSON().selected; return route.fulfill({ status: 204 }) }
    else if (path === '/api/integrated-calendar/shared/summary/exhibit/42') json = { type: 'exhibit', shareId: 42, title: '친구 여행', data: { periods: [{ id: 20, title: '친구 여행', startDate: '2024-02-15', endDate: '2024-02-16', status: 'COMPLETED' }], records: [], routes: [] } }
    else if (path === '/api/integrated-calendar/shared/day/exhibit/42') json = { type: 'exhibit', shareId: 42, title: '친구 여행', records: [], routes: [] }
    else if (path === '/api/travel/shared-exhibits/42') json = { sharedByDisplayName: '친구', sharedByLoginId: 'friend', travelPlan: { id: 20, name: '친구 여행 원본', status: 'COMPLETED', memoryRecords: [], routeSegments: [], mediaItems: [] } }
    else if (path === '/api/integrated-calendar/shared-map/options') json = { page: 0, totalPages: 1, items: state.mapAdded && state.mapAvailable ? [{ id: 21, title: '친구 장소 모음', selected: state.mapSelected, includesVisits: true }] : [] }
    else if (path === '/api/integrated-calendar/shared-map/links') { state.mapAdded = true; state.mapSelected = true; return route.fulfill({ status: 204 }) }
    else if (path === '/api/integrated-calendar/shared-map/selections/21') { state.mapSelected = req.postDataJSON().selected; return route.fulfill({ status: 204 }) }
    else if (path === '/api/integrated-calendar/shared-map/21/summary') json = { id: 21, title: '친구 장소 모음', days: [{ date: '2024-02-15', count: 1 }] }
    else if (path === '/api/integrated-calendar/shared-map/21/day') json = { id: 21, title: '친구 장소 모음', entries: [{ id: 7, placeId: 55, sourceKind: 'VISIT', placeName: '친구 장소', title: '친구 방문', photoCount: 0 }] }
    else if (path === '/api/integrated-calendar/shared-map/21/map' || path === '/api/integrated-calendar/shared-map/21/overview') json = { collections: [], places: [], visits: [], totalPlaces: 0, totalPages: 0, readOnly: true, visitsIncluded: true, title: '친구 장소 모음' }
    else if (path === '/api/integrated-calendar/shared-map/21/place-source/55') json = { place: { id: 55, name: '친구 장소', latitude: 37, longitude: 127, visited: true, visitCount: 1, collectionIds: [] }, visit: { id: 'visit:7', placeId: 55, title: '친구 방문', date: '2024-02-15', photos: [] } }
    else if (state.emptyDay && /^\/api\/integrated-calendar\/day\/(ledger|places|travel-records)$/.test(path)) json = []
    else if (path === '/api/integrated-calendar/day/ledger' && dense && url.searchParams.get('date') === '2024-02-15') json = Array.from({ length: 28 }, (_, index) => ({
      id: index + 1, title: `검증 거래 ${index + 1}`, entryDate: '2024-02-15', entryTime: `10:${String(index).padStart(2, '0')}`,
      entryType: index % 2 ? 'INCOME' : 'EXPENSE', amount: 1000 + index, paymentMethodName: '카드',
    }))
    else if (path === '/api/integrated-calendar/day/ledger' && state.adjustments) json = [
      { id: 4, title: '취소된 구매', entryDate: '2024-02-15', entryTime: '10:00', entryType: 'EXPENSE', amount: 30000, paymentMethodName: '카드', cancelledAt: '2024-02-15T10:00:00', financiallyExcluded: true },
      { id: 5, title: '환불 입금', entryDate: '2024-02-15', entryTime: '11:00', entryType: 'INCOME', amount: 25000, paymentMethodName: '현금', adjustmentType: 'REFUND', adjustmentOriginId: 4, adjustmentPrincipal: 30000, adjustmentDeduction: 5000, adjustmentExtra: 0 },
      { id: 6, title: '되돌린 환불', entryDate: '2024-02-15', entryTime: '12:00', entryType: 'INCOME', amount: 10000, paymentMethodName: '현금', adjustmentType: 'REFUND', adjustmentOriginId: 4, adjustmentVoidedAt: '2024-02-15T13:00:00', financiallyExcluded: true },
    ]
    else if (path === '/api/integrated-calendar/day/ledger') json = url.searchParams.get('date') === '2024-02-15' ? [
      { id: 1, title: '분할 거래', entryDate: '2024-02-15', entryTime: '00:00', entryType: 'EXPENSE', amount: 30000, paymentMethodName: '카드', splitPaymentGroupId: 'g', splitPaymentCount: 2, installmentMonths: 3 },
      { id: 2, title: '분할 거래', entryDate: '2024-02-15', entryTime: '00:00', entryType: 'EXPENSE', amount: 20000, paymentMethodName: '현금', splitPaymentGroupId: 'g', splitPaymentCount: 2 },
    ] : []
    else if (path === '/api/integrated-calendar/day/places' && dense && url.searchParams.get('date') === '2024-02-15') json = [
      { id: 29, placeId: 4, placeName: '서울 장소', title: '사진 타일 검증', time: '10:39', categories: [], photoCount: 1, thumbnailPhotoId: 5, sourceKind: 'VISIT' },
    ]
    else if (path === '/api/integrated-calendar/day/places' && state.importedPlace) json = [
      { id: 17, placeId: 4, placeName: '서울 장소', title: '여행 원본', categories: [], photoCount: 0, sourceKind: 'TRAVEL_IMPORT', sourceTravelRecordId: 17 },
      { id: 18, placeId: 4, placeName: '서울 장소', title: '별도 방문', categories: [], photoCount: 0, sourceKind: 'VISIT', sourceTravelRecordId: 17 },
    ]
    else if (path === '/api/integrated-calendar/day/travel-records' && state.importedPlace) json = [{ id: 17, planId: 10, planName: '여행', title: '여행 원본', type: 'MEMORY', photoCount: 0 }]
    else if (path === '/api/integrated-calendar/day/routes' && state.routeMode) json = [{ id: 33, planId: 10, planName: '여행', title: '원본 산책 경로', transportMode: 'WALK', distanceKm: 3 }]
    else if (path === '/api/integrated-calendar/day/place-source/4') json = { place: { id: 4, name: '서울 장소', latitude: 37, longitude: 127, visited: true, visitCount: 1, collectionIds: [] }, visit: { id: 'visit:18', placeId: 4, title: '별도 방문', date: '2024-02-15', photos: [] } }
    else if (path === '/api/integrated-calendar/events' && req.method() === 'GET') json = state.events.filter(event => event.startDate <= url.searchParams.get('to') && event.endDate >= url.searchParams.get('from'))
    else if (path === '/api/integrated-calendar/events' && req.method() === 'POST') {
      const body = req.postDataJSON(); state.writes.push(body); json = { ...body, id: 9, version: 0 }; state.events.push(json)
    } else if (path === '/api/integrated-calendar/events/9' && req.method() === 'PUT') {
      if (state.conflict) return route.fulfill({ status: 409, json: { message: 'conflict' } })
      const body = req.postDataJSON(); json = { ...body, id: 9, version: body.version + 1 }; state.events = [json]
    } else if (path === '/api/integrated-calendar/events/9' && req.method() === 'DELETE') {
      state.events = []; return route.fulfill({ status: 204 })
    }
    return route.fulfill({ json })
  })
  await page.clock.install({ time: new Date('2024-02-15T12:00:00+09:00') })
  await page.goto('/#integrated-calendar')
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-pressed', 'true')
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /지출/)
  return state
}

test('diary auto-save detects 409 and retains the local edit', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const editor = dialog.getByLabel('일기 내용')
  await editor.fill('첫 일기')
  await page.clock.fastForward(701)
  await expect.poll(() => state.diary?.text).toBe('첫 일기')
  state.diaryConflict = true
  await editor.fill('충돌 중인 입력')
  await page.clock.fastForward(701)
  await expect(dialog.getByText(/다른 탭 또는 기기에서/)).toBeVisible()
  await expect(editor).toHaveValue('충돌 중인 입력')
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('calen:diary-draft:2:2024-02-15:')).length)).toBeGreaterThan(0)
  state.diaryConflict = false
  await dialog.getByRole('button', { name: '내 내용으로 최신 버전에 저장' }).click()
  await expect.poll(() => state.diary?.text).toBe('충돌 중인 입력')
})

test('diary saves during continuous editing by the five second deadline', async ({ page }) => {
  const state = await mockCalendar(page)
  const editor = (await openDiary(page)).getByLabel('일기 내용')
  await pauseClock(page)
  await editor.fill('0')
  for (let i = 1; i <= 9; i++) { await page.clock.fastForward(500); await editor.fill(String(i)) }
  expect(state.diaryWrites).toHaveLength(0)
  await page.clock.fastForward(500)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  expect(state.diaryWrites[0].text).toBe('9')
})

test('diary offers local recovery when server read fails and warns on storage refusal', async ({ page }) => {
  const state = await mockCalendar(page)
  state.diaryReadFail = true
  await page.evaluate(() => localStorage.setItem('calen:diary-draft:2:2024-02-15:offline', JSON.stringify({ text: '오프라인 초안', links: [], version: null, savedAt: 1 })))
  const dialog = await openDiary(page)
  await expect(dialog.getByText(/일기를 불러오지 못했습니다/)).toBeVisible()
  await dialog.getByRole('button', { name: '복구' }).click()
  await expect(dialog.getByLabel('일기 내용')).toHaveValue('오프라인 초안')
  await page.evaluate(() => { const original = Storage.prototype.setItem; Storage.prototype.setItem = function (key, value) { if (key.startsWith('calen:diary-draft:')) throw new Error('quota'); return original.call(this, key, value) } })
  await dialog.getByLabel('일기 내용').fill('추가 초안')
  await expect(dialog.getByText(/브라우저가 로컬 초안 저장을 거부했습니다/)).toBeVisible()
})

test('diary recovery removes only an unchanged unlocked source draft', async ({ page }) => {
  const state = await mockCalendar(page)
  const key = 'calen:diary-draft:2:2024-02-15:old-tab'
  await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ text: '복구 내용', links: [], version: null, savedAt: 1 })), key)
  const dialog = await openDiary(page)
  await dialog.getByRole('button', { name: '복구' }).click()
  await dialog.getByRole('button', { name: '내 내용으로 최신 버전에 저장' }).click()
  await expect.poll(() => state.diary?.text).toBe('복구 내용')
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBeNull()
})

test('diary recovery keeps a source draft locked by another editor', async ({ page }) => {
  const state = await mockCalendar(page)
  const key = 'calen:diary-draft:2:2024-02-15:live-tab'
  await page.evaluate(async key => {
    localStorage.setItem(key, JSON.stringify({ text: '다른 탭 내용', links: [], version: null, savedAt: 1 }))
    await new Promise(resolve => navigator.locks.request(key, () => { resolve(); return new Promise(release => { window.releaseDiaryTestLock = release }) }))
  }, key)
  const dialog = await openDiary(page)
  await dialog.getByRole('button', { name: '복구' }).click()
  await dialog.getByRole('button', { name: '내 내용으로 최신 버전에 저장' }).click()
  await expect.poll(() => state.diary?.text).toBe('다른 탭 내용')
  expect(await page.evaluate(key => localStorage.getItem(key), key)).not.toBeNull()
  await page.evaluate(() => window.releaseDiaryTestLock())
})

test('diary hides saved content with global privacy and restores safe previews on reveal', async ({ page }) => {
  const state = await mockCalendar(page, { diary: { date: '2024-02-15', version: 0, text: '<img> 거래 삭제', updatedAt: '2024-02-15T12:04:05.123', links: [{ start: 6, end: 8, kind: 'LEDGER_ENTRY', id: 1 }, { start: 9, end: 11, kind: 'PLACE_VISIT', id: 18 }], previews: [{ kind: 'LEDGER_ENTRY', id: 1, available: true, title: '가계 기록', amount: 12345, currency: 'KRW' }, { kind: 'PLACE_VISIT', id: 18, available: false }] } })
  await page.locator('.amount-privacy-control summary').click()
  await page.getByRole('radio', { name: '무기한' }).check()
  await page.getByRole('button', { name: '숨김 적용' }).click()
  let dialog = await openDiary(page, '일기 보기')
  await expect(dialog.getByRole('status').filter({ hasText: '저장된 일기와 초안' })).toBeVisible()
  await expect(dialog).not.toContainText('12,345')
  await expect(dialog).not.toContainText('<img>')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await closeOverlays(page)
  await page.getByRole('button', { name: '수동 해제' }).click()
  dialog = await openDiary(page, '일기 보기')
  await dialog.getByRole('button', { name: '거래', exact: true }).click()
  await expect(dialog.locator('.diary__preview')).toContainText('12,345')
  await expect(dialog.locator('.diary__text img')).toHaveCount(0)
  await dialog.getByRole('button', { name: '삭제', exact: true }).focus()
  await expect(dialog.getByText('기록을 사용할 수 없습니다.')).toBeVisible()
  // The dialog is wider now (it opens with the diary map), so it reaches the amount-privacy popover that this test left open.
  const privacyControl = page.locator('.amount-privacy-control')
  if (await privacyControl.evaluate(node => node.open)) await privacyControl.locator('summary').click()
  // Revealing restores the original links without interpreting the diary as HTML.
  await dialog.getByRole('button', { name: '수정' }).click()
  await expect(dialog.getByRole('button', { name: '‘거래’ → 가계 기록' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '‘삭제’ → 사용할 수 없는 기록' })).toBeVisible()
  // The diary map tiles are images of their own; the diary text must still contain none.
  await expect(dialog.locator('img:not(.diary-map img)')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('diary links use backend enum and keep new input during delayed save', async ({ page }) => {
  const state = await mockCalendar(page)
  state.importedPlace = true
  await reload(page)
  const dialog = await openDiary(page)
  await pauseClock(page)
  const editor = dialog.getByLabel('일기 내용')
  await editor.fill('가계 여행 위치')
  for (const [start, end, name] of [[0, 2, /분할 거래.*30,000/], [3, 5, /여행 원본/], [6, 8, /서울 장소 · 별도 방문/]]) {
    await selectRange(editor, start, end)
    await dialog.getByRole('button', { name: '기록 연결' }).click()
    await dialog.getByRole('menuitem', { name }).click()
  }
  state.diaryDelay = 500
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  await editor.focus()
  await editor.press('End')
  await editor.pressSequentially(' 추가')
  await expect.poll(() => state.diary?.text).toBe('가계 여행 위치')
  await expect(editor).toHaveValue('가계 여행 위치 추가')
  await expect.poll(async () => { await page.clock.fastForward(701); return state.diary?.text }).toBe('가계 여행 위치 추가')
  expect(state.diaryWrites[0].version).toBeNull()
  expect(state.diaryWrites[0].links.map(link => link.kind)).toEqual(['LEDGER_ENTRY', 'TRAVEL_RECORD', 'PLACE_VISIT'])
  expect(state.diaryWrites[1].version).toBe(0)
  await expect(dialog.getByRole('listitem').filter({ hasText: '기록 미리보기' })).toHaveCount(3)
})

test('diary autosave status and complete', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const status = dialog.locator('.diary-status')
  await expect(status).toHaveText('자동 저장')
  await pauseClock(page)
  await dialog.getByLabel('일기 내용').fill('오늘은 공원을 걸었다')
  await expect(status).toHaveText('저장 대기…')
  await page.clock.fastForward(701)
  await expect(status).toHaveText(/저장됨 \d{2}:\d{2}/)
  await expect(dialog.getByRole('button', { name: '지금 저장' })).toHaveCount(0)
  await dialog.getByRole('button', { name: '완료' }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.diary.text).toBe('오늘은 공원을 걸었다')
  await expect(page.getByRole('button', { name: '일기 보기', exact: true })).toBeFocused()
  expect(state.errors).toEqual([])
})

test('diary links via the selection action', async ({ page }) => {
  const state = await mockCalendar(page)
  state.importedPlace = true
  await reload(page)
  const dialog = await openDiary(page)
  const editor = dialog.getByLabel('일기 내용')
  await editor.fill('가계 여행 위치')
  const connect = dialog.getByRole('button', { name: '기록 연결' })
  await expect(connect).toBeDisabled()
  await selectRange(editor, 0, 2)
  await expect(connect).toBeEnabled()
  await connect.click()
  const menu = dialog.getByRole('menu', { name: '2월 15일의 기록' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem')).toHaveCount(4)
  await expect(menu.getByRole('menuitem', { name: /여행 원본/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /서울 장소 · 별도 방문/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /분할 거래.*30,000/ })).toContainText('30,000원')
  await expect(menu.locator('svg')).toHaveCount(4)
  await menu.getByRole('menuitem', { name: /분할 거래.*30,000/ }).click()
  await expect(dialog.getByRole('list', { name: '연결된 기록' }).getByRole('listitem')).toHaveCount(1)
  await expect(dialog.locator('mark.diary-mirror__link')).toHaveText('가계')
  await selectRange(editor, 3, 5)
  await connect.click()
  const linked = menu.getByRole('menuitem', { name: /분할 거래.*30,000.*연결됨/ })
  await expect(linked).toHaveAttribute('aria-disabled', 'true')
  await expect(dialog.locator('mark.diary-mirror__pending')).toHaveText('여행')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(diaryDialog(page)).toBeVisible()
  await expect(connect).toBeFocused()
  // Keyboard only: select with Shift+Arrow, Tab to the button, Enter, Arrow Down, Enter.
  await editor.focus()
  await editor.press('End')
  await editor.press('Shift+ArrowLeft')
  await editor.press('Shift+ArrowLeft')
  await page.keyboard.press('Tab')
  await expect(connect).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('list', { name: '연결된 기록' }).getByRole('listitem')).toHaveCount(2)
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.at(-1)?.links.map(link => link.kind)).toEqual(['LEDGER_ENTRY', 'TRAVEL_RECORD'])
  expect(state.errors).toEqual([])
})

test('diary mirror stays aligned', async ({ page }, info) => {
  const lines = Array.from({ length: 40 }, (_, i) => `${i + 1}번째 줄 ${i % 5 === 0 ? '아주 긴 줄입니다 '.repeat(14) : '짧음 😀'}`)
  const text = lines.join('\n')
  const link = (word, id) => ({ start: text.indexOf(word), end: text.indexOf(word) + word.length, kind: 'PLACE_VISIT', id })
  await mockCalendar(page, { diary: { date: '2024-02-15', version: 0, text, updatedAt: '2024-02-15T12:04:05', links: [link('3번째', 18), link('36번째', 19)], previews: [] } })
  const dialog = await openDiary(page, '일기 보기')
  await dialog.getByRole('button', { name: '수정' }).click()
  const editor = dialog.getByLabel('일기 내용'), mirror = dialog.locator('.diary-editor__mirror')
  await expect(mirror).toHaveAttribute('aria-hidden', 'true')
  await expect(dialog.locator('mark.diary-mirror__link')).toHaveCount(2)
  expect((await mirror.textContent()).replace(/\u200b/g, '')).toBe(text)
  const heights = async () => ({ textarea: await editor.evaluate(el => el.scrollHeight), mirror: await mirror.evaluate(el => el.scrollHeight) })
  const aligned = async () => { const h = await heights(); expect(Math.abs(h.textarea - h.mirror), JSON.stringify(h)).toBeLessThanOrEqual(1) }
  await aligned()
  await editor.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect.poll(async () => (await editor.evaluate(el => el.scrollTop)) - (await mirror.evaluate(el => el.scrollTop))).toBe(0)
  expect(await editor.evaluate(el => el.scrollTop)).toBeGreaterThan(0)
  if (!info.project.name.includes('mobile')) {
    await page.setViewportSize({ width: 1000, height: 900 })
    await expect.poll(async () => { const h = await heights(); return Math.abs(h.textarea - h.mirror) <= 1 }).toBe(true)
  }
})

test('diary unlinks via a chip', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary() })
  const dialog = await openDiary(page, '일기 보기')
  await dialog.getByRole('button', { name: '수정' }).click()
  const chips = dialog.getByRole('list', { name: '연결된 기록' }).getByRole('listitem')
  await expect(chips).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: '‘빵집’ → 아침 커피' })).toBeVisible()
  await dialog.getByRole('button', { name: '‘빵집’ → 아침 커피' }).hover()
  await expect(dialog.locator('mark.diary-mirror__link[data-active]')).toHaveText('빵집')
  await dialog.getByRole('button', { name: '‘빵집’ 연결 해제' }).click()
  await expect(chips).toHaveCount(1)
  await expect(dialog.locator('mark.diary-mirror__link')).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: '‘공원’ 연결 해제' })).toBeFocused()
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.at(-1)?.links.length).toBe(1)
  expect(state.errors).toEqual([])
})

test('diary opens in read mode then edits', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary() })
  const dialog = await openDiary(page, '일기 보기')
  await expect(dialog.locator('textarea')).toHaveCount(0)
  await expect(dialog.locator('.diary__text')).toContainText('동네 빵집에서 커피를')
  const edit = dialog.getByRole('button', { name: '수정' })
  await expect(edit).toBeFocused()
  await dialog.locator('.diary__linked').first().click()
  await expect(dialog.locator('.diary__preview')).toContainText('아침 커피')
  await page.keyboard.press('Escape')
  await expect(dialog.locator('.diary__preview')).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await edit.click()
  await expect(dialog.getByLabel('일기 내용')).toBeFocused()
  await expect(dialog.getByLabel('일기 내용')).toHaveValue(sampleDiary().text)
  expect(state.errors).toEqual([])
})

test('diary opens the editor directly when there is nothing to read', async ({ page }) => {
  const state = await mockCalendar(page)
  let dialog = await openDiary(page)
  await expect(dialog.getByLabel('일기 내용')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '수정' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  state.diary = { date: '2024-02-15', version: 0, text: '', links: [], previews: [], updatedAt: '2024-02-15T12:00:00' }
  await reload(page)
  dialog = await openDiary(page, '일기 보기')
  await expect(dialog.getByLabel('일기 내용')).toBeVisible()
  await expect(dialog.getByRole('button', { name: '수정' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('diary delete uses the in-app confirm', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary() })
  const dialog = await openDiary(page, '일기 보기')
  await dialog.getByRole('button', { name: '일기 삭제' }).click()
  const confirm = page.getByRole('alertdialog', { name: '일기를 삭제할까요?' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '취소' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(dialog).toBeVisible()
  expect(state.requests).not.toContain('DELETE /api/integrated-calendar/diary/2024-02-15')
  await dialog.getByRole('button', { name: '일기 삭제' }).click()
  await confirm.getByRole('button', { name: '삭제', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(state.diary).toBeNull()
  await expect(page.getByRole('button', { name: '일기 쓰기', exact: true })).toBeVisible()
  expect(state.nativeDialogs).toBe(0)
  const fresh = await openDiary(page)
  await expect(fresh.getByRole('button', { name: '일기 삭제' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('diary hides linking when the day has no records', async ({ page }) => {
  const state = await mockCalendar(page)
  state.emptyDay = true
  await reload(page)
  const dialog = await openDiary(page)
  await expect(dialog.getByRole('button', { name: '기록 연결' })).toHaveCount(0)
  await expect(dialog.getByText('이 날짜에 연결할 수 있는 내 기록이 없습니다.')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('diary mobile layout fits the viewport', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile layout')
  const base = sampleDiary()
  const extra = ['커피', '마셨다', '오후에는', '걸었다'].map((word, i) => ({ start: base.text.indexOf(word), end: base.text.indexOf(word) + word.length, kind: 'TRAVEL_RECORD', id: 30 + i }))
  const state = await mockCalendar(page, { diary: { ...base, links: [...base.links, ...extra].sort((a, b) => a.start - b.start), previews: [...base.previews, ...extra.map(link => ({ kind: link.kind, id: link.id, available: true, title: '아주 길고 긴 제목의 여행 기록입니다' }))] } })
  const dialog = await openDiary(page, '일기 보기')
  const box = await dialog.boundingBox()
  expect([Math.round(box.x), Math.round(box.y), Math.round(box.width), Math.round(box.height)]).toEqual([0, 0, 390, 844])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: '수정' }).click()
  await page.setViewportSize({ width: 390, height: 480 })
  const done = dialog.getByRole('button', { name: '완료' })
  await expect.poll(async () => { const b = await done.boundingBox(); return b.y + b.height }).toBeLessThanOrEqual(480)
  expect((await dialog.getByLabel('일기 내용').boundingBox()).height).toBeGreaterThanOrEqual(96)
  await expect(dialog.getByRole('button', { name: '기록 연결' })).toBeVisible()
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  expect(state.errors).toEqual([])
})

for (const theme of ['default', 'toss']) {
  test(`diary themes keep contrast (${theme})`, async ({ page }) => {
    const state = await mockCalendar(page, { theme, diary: sampleDiary() })
    state.importedPlace = true
    await reload(page)
    const dialog = await openDiary(page, '일기 보기')
    await expectTextContrast(dialog.locator('.diary__linked').first())
    await dialog.getByRole('button', { name: '수정' }).click()
    const editor = dialog.getByLabel('일기 내용')
    const paint = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor)
    expect(await paint(editor)).toBe('rgba(0, 0, 0, 0)')
    expect(await paint(dialog.locator('.diary-editor'))).not.toBe('rgba(0, 0, 0, 0)')
    expect(await paint(dialog.locator('mark.diary-mirror__link').first())).not.toBe('rgba(0, 0, 0, 0)')
    for (const target of [dialog.locator('h2'), dialog.locator('.diary-status'), dialog.getByRole('button', { name: '완료' }), dialog.getByRole('button', { name: '일기 삭제' }), dialog.locator('.diary-link__body').first()]) await expectTextContrast(target)
    await selectRange(editor, sampleDiary().text.indexOf('커피'), sampleDiary().text.indexOf('커피') + 2)
    await dialog.getByRole('button', { name: '기록 연결' }).click()
    await expectTextContrast(dialog.getByRole('menuitem').nth(1))
    expect(state.errors).toEqual([])
  })
}

test('day panel shows the diary excerpt', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary({ text: '아침에 동네 빵집에서 커피를 마셨다.\n\n오후에는 공원을 걸었다.', links: [], previews: [] }) })
  await openDayPanel(page)
  const card = page.locator('.integrated-calendar__diary-card')
  await expect(page.getByRole('button', { name: '일기 보기', exact: true })).toBeVisible()
  await expect(card).toContainText('아침에 동네 빵집에서 커피를 마셨다. 오후에는 공원을 걸었다.')
  await expect(card).toContainText('마지막 저장 12:04')
  const gets = state.diaryGets
  await page.getByRole('button', { name: '다음 날' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByRole('button', { name: '일기 쓰기', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '이전 날' }).click()
  await expect(card).toBeVisible()
  expect(state.diaryGets).toBe(gets)
  const dialog = await openDiary(page, '일기 보기')
  await dialog.getByRole('button', { name: '수정' }).click()
  await dialog.getByLabel('일기 내용').fill('새로 고친 본문입니다')
  await page.clock.fastForward(701)
  await expect.poll(() => state.diary.text).toBe('새로 고친 본문입니다')
  await dialog.getByRole('button', { name: '완료' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(card).toContainText('새로 고친 본문입니다')
  expect(state.diaryGets).toBe(gets + 1) // only the dialog's own load
  const again = await openDiary(page, '일기 보기')
  await again.getByRole('button', { name: '일기 삭제' }).click()
  await page.getByRole('alertdialog', { name: '일기를 삭제할까요?' }).getByRole('button', { name: '삭제', exact: true }).click()
  await expect(again).toHaveCount(0)
  await expect(card).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('calendar amount privacy persists and expires after the selected time', async ({ page }) => {
  await mockCalendar(page)
  const toggle = page.locator('.amount-privacy-control summary')
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /50,000/)
  await toggle.click()
  await page.getByLabel('시간', { exact: true }).fill('12')
  await page.getByRole('button', { name: '숨김 적용' }).click()
  await expect(toggle).toContainText('숨김 중')
  await expect(dayCell(page, '2024-02-15')).not.toHaveAttribute('aria-label', /50,000/)
  await page.reload()
  await expect(toggle).toContainText('숨김 중')
  await expect(dayCell(page, '2024-02-15')).not.toHaveAttribute('aria-label', /50,000/)
  await page.clock.fastForward('12:00:00')
  await expect(toggle).toContainText('표시 중')
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /50,000/)
})

test('day depth is a saved account view option and changes no cell geometry', async ({ page, browser, baseURL }, info) => {
  const accountView = { payload: null }
  const state = await mockCalendar(page, { accountView, theme: info.project.name === 'chromium-mobile' ? 'toss' : 'default' })
  const toggle = page.getByRole('button', { name: '입체감', exact: true })
  const plain = dayCell(page, '2024-02-17'), selected = dayCell(page, '2024-02-15')
  const sizes = () => page.locator('.integrated-calendar__cell').evaluateAll(cells => cells.map(el => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]))
  await expect(toggle).toBeEnabled()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(plain).toHaveCSS('box-shadow', /inset/)
  const dimensions = await sizes()
  const frameRadius = await page.locator('.integrated-calendar__weeks').evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius))
  expect(frameRadius).toBeGreaterThan(0)
  await toggle.press('Enter')
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle).toBeEnabled()
  await expect(plain).toHaveCSS('box-shadow', 'none')
  await expect(selected).toHaveCSS('box-shadow', /inset/)
  expect(await sizes()).toEqual(dimensions)
  expect(state.depthWrites).toEqual([{ version: 1, payload: { dayDepthEnabled: false } }])

  const other = await browser.newPage({ baseURL, viewport: page.viewportSize() })
  try {
    await mockCalendar(other, { accountView })
    await expect(other.getByRole('button', { name: '입체감', exact: true })).toHaveAttribute('aria-pressed', 'false')
    await expect(dayCell(other, '2024-02-17')).toHaveCSS('box-shadow', 'none')
  } finally { await other.close() }

  state.failDepthSave = true
  await toggle.click()
  await expect(page.getByRole('status').filter({ hasText: '입체감 설정을 저장하지 못했습니다' })).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(plain).toHaveCSS('box-shadow', 'none')
  expect(state.errors).toEqual([])
})

test('adjacent months are shaded and busy days use tiles without stretching the month grid', async ({ page }) => {
  await mockCalendar(page, { theme: 'toss', dense: true })
  const adjacent = dayCell(page, '2024-03-01')
  await expect(adjacent.locator('.integrated-calendar__month-label')).toHaveText('3월')
  expect(await adjacent.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(await dayCell(page, '2024-02-16').evaluate(el => getComputedStyle(el).backgroundColor))
  await openDayPanel(page)
  const tiles = page.locator('.integrated-calendar__tile')
  await expect(tiles.locator('[data-tone="income"]')).toHaveCount(14)
  await expect(tiles.locator('[data-tone="expense"]')).toHaveCount(14)
  const photoTile = tiles.getByRole('button', { name: /사진 타일 검증/ })
  await expect(photoTile.locator('img')).toHaveAttribute('src', /photos\/5\/content/)
  await expect(photoTile).toHaveText('')
  const compact = await isCompact(page)
  const details = page.locator('.integrated-calendar__details')
  const month = page.locator('.integrated-calendar__month')
  if (!compact) expect((await details.boundingBox()).height).toBeCloseTo((await month.boundingBox()).height, 0)
  await page.getByRole('button', { name: '상세 목록', exact: true }).click()
  await expect(entries(page).filter({ hasText: '검증 거래' })).toHaveCount(28)
  if (!compact) {
    expect((await details.boundingBox()).height).toBeCloseTo((await month.boundingBox()).height, 0)
    expect(await details.locator('.integrated-calendar__timeline-area').evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true)
  }
})

test('mobile prioritizes the calendar while filters remain keyboard accessible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockCalendar(page)
  const top = await page.evaluate(() => document.querySelector('.integrated-calendar__month').getBoundingClientRect().top - document.querySelector('.integrated-calendar').getBoundingClientRect().top)
  expect(top).toBeLessThanOrEqual(260)
  await expect(page.locator('dialog.integrated-calendar__drawer')).toHaveCount(0)
  const opener = page.getByRole('button', { name: '필터와 공유 설정' })
  await opener.focus()
  await page.keyboard.press('Enter')
  const drawer = page.getByRole('dialog', { name: '필터와 공유 설정' })
  await expect(drawer).toBeVisible()
  await expect(drawer.getByLabel('달력 필터')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(opener).toBeFocused()
})

test('a multi-day event shows its end time on the final day', async ({ page }) => {
  const state = await mockCalendar(page)
  state.events = [{ id: 9, version: 0, title: '야간 일정', startDate: '2024-02-14', endDate: '2024-02-15', allDay: false, startTime: '21:00', endTime: '08:30' }]
  await reload(page)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '야간 일정' })).toContainText('종료 08:30')
})

test('monthly totals exclude adjacent months, split payments remain one row, and personal events survive reload', async ({ page }) => {
  const state = await mockCalendar(page)
  const summary = page.getByLabel('이번 달 요약')
  await expect(summary).toContainText('50,000')
  await expect(summary).not.toContainText('100,000')
  await openDayPanel(page)
  const detail = entries(page).filter({ hasText: '분할 거래' })
  await expect(detail).toHaveCount(1)
  await detail.getByText('거래 1건 · 결제수단 2개 상세').click()
  await expect(detail).toContainText('카드')
  await expect(detail).toContainText('현금')
  const undatedDrawer = await openSettings(page)
  await undatedDrawer.getByText('날짜 미지정 자료', { exact: true }).click()
  await expect(undatedDrawer.getByRole('listitem').filter({ hasText: '날짜 없는 장소' })).toBeVisible()
  await expect(undatedDrawer.getByRole('listitem').filter({ hasText: '기간 없는 여행' })).toBeVisible()
  await closeOverlays(page)
  await openDayPanel(page)
  await page.getByRole('button', { name: '일정 추가' }).click()
  const form = page.locator('.integrated-calendar__form')
  await form.getByLabel('제목').fill('개인 일정')
  await form.getByLabel('종료 날짜 (선택)').fill('2024-02-17')
  await form.getByRole('button', { name: '저장' }).click()
  await expect(entries(page).filter({ hasText: '개인 일정' })).toBeVisible()
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /일정 시작 · 개인 일정/)
  await expect(dayCell(page, '2024-02-16')).toHaveAttribute('aria-label', /일정 기간 · 개인 일정/)
  await expect(dayCell(page, '2024-02-17')).toHaveAttribute('aria-label', /일정 종료 · 개인 일정/)
  await expect(page.locator('.integrated-calendar__bar[data-key="event-9"]')).toHaveCount(1)
  expect(state.writes).toHaveLength(1)
  await page.reload()
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '개인 일정' })).toBeVisible()
  await entries(page).filter({ hasText: '개인 일정' }).getByRole('button', { name: /^일정 수정/ }).click()
  await page.locator('.integrated-calendar__form').getByLabel('메모').fill('다른 기기에서도 확인')
  await page.locator('.integrated-calendar__form').getByRole('button', { name: '저장' }).click()
  await expect(entries(page).filter({ hasText: '개인 일정' })).toContainText('다른 기기에서도 확인')
  await openRowMenu(entries(page).filter({ hasText: '개인 일정' }))
  await page.getByRole('menuitem', { name: '삭제' }).click()
  const confirm = page.getByRole('alertdialog', { name: '일정을 삭제할까요?' })
  await expect(confirm).toContainText('다른 원본 기록은 삭제되지 않습니다')
  await confirm.getByRole('button', { name: '삭제' }).click()
  await expect(entries(page).filter({ hasText: '개인 일정' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('shared trips require an explicit selection, stay separate from ledger totals, and disappear after permission is removed', async ({ page }) => {
  const state = await mockCalendar(page)
  const drawer = await openSettings(page)
  const selected = drawer.getByRole('checkbox', { name: /친구 여행/ })
  await expect(selected).not.toBeChecked()
  await expect(page.locator('.integrated-calendar__entry[data-shared="true"]')).toHaveCount(0)
  await selected.check()
  await expect(selected).toBeChecked()
  await closeOverlays(page)
  await expect(page.locator('.integrated-calendar__bar[data-shared="true"]')).toHaveCount(1)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '친구 여행' })).toBeVisible()
  await expect(entries(page).filter({ hasText: '친구 여행' })).toContainText('공유')
  await expect(page.getByLabel('이번 달 요약')).toContainText(/지출\s*₩50,000/)
  await page.getByRole('button', { name: /^공유 여행 원본 보기/ }).click()
  await expect(page.getByRole('dialog', { name: '공유 여행 원본' }).getByRole('heading', { name: '친구 여행 원본' })).toBeVisible()
  await page.getByRole('button', { name: '공유 여행 원본 닫기' }).click()
  await page.reload()
  await expect(page.locator('.integrated-calendar__bar[data-shared="true"]')).toHaveCount(1)
  state.sharedAvailable = false
  await reload(page)
  await expect(page.locator('.integrated-calendar__bar[data-shared="true"]')).toHaveCount(0)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '친구 여행' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('a shared map is added by link and disappears on deselection or revocation', async ({ page }) => {
  const state = await mockCalendar(page)
  const drawer = await openSettings(page)
  await drawer.getByLabel('기록 지도 공유 주소').fill(`https://example.com/#record-map-share/${'a'.repeat(43)}`)
  await drawer.getByRole('button', { name: '공유 지도 추가' }).click()
  const option = drawer.getByRole('checkbox', { name: /친구 장소 모음/ })
  await expect(option).toBeChecked()
  await closeOverlays(page)
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /공유 장소 1건/)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '친구 방문' })).toBeVisible()
  await page.getByRole('button', { name: /^공유 장소 원본 보기/ }).click()
  await expect(page.locator('.record-map-dialog').getByText('친구 방문', { exact: true })).toBeVisible()
  await page.locator('.record-map-dialog').getByRole('button', { name: '창 닫기' }).click()
  await page.getByRole('dialog', { name: '공유 지도 원본' }).getByRole('button', { name: '공유 지도 원본 닫기' }).click()
  await expect(page.getByRole('dialog', { name: '공유 지도 원본' })).toHaveCount(0)
  const drawer2 = await openSettings(page)
  await drawer2.getByRole('checkbox', { name: /친구 장소 모음/ }).uncheck()
  await closeOverlays(page)
  await expect(dayCell(page, '2024-02-15')).not.toHaveAttribute('aria-label', /공유 장소/)
  const drawer3 = await openSettings(page)
  await drawer3.getByRole('checkbox', { name: /친구 장소 모음/ }).check()
  await closeOverlays(page)
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /공유 장소 1건/)
  state.mapAvailable = false
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(dayCell(page, '2024-02-15')).not.toHaveAttribute('aria-label', /공유 장소/)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '친구 방문' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('a failed source is reported without hiding the successful ledger', async ({ page }) => {
  const state = await mockCalendar(page)
  state.failPlaces = true
  await reload(page)
  await expect(page.getByRole('alert').filter({ hasText: '장소·기록 월 정보' })).toBeVisible()
  await expect(page.getByLabel('이번 달 요약')).toContainText('조회 실패')
  await expect(page.getByLabel('이번 달 요약')).toContainText('50,000')
  state.failPlaces = false
  await page.locator('.integrated-calendar__issues').getByRole('button', { name: '재시도' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '장소·기록 월 정보' })).toHaveCount(0)
})

test('refund, cancellation and reversed records retain their original status and amounts', async ({ page }) => {
  const state = await mockCalendar(page)
  state.adjustments = true
  await reload(page)
  await openDayPanel(page)
  await expect(page.locator('.integrated-calendar__entry[data-layer="ledger"]')).toHaveCount(1)
  const cancelled = entries(page).filter({ hasText: '취소된 구매' })
  await expect(cancelled).toContainText('결제 취소됨')
  await expect(cancelled).toContainText('합계 제외')
  await expect(cancelled).toContainText('처리 2건')
  await cancelled.getByText('거래 상세').click()
  await expect(cancelled).toContainText('환불 입금')
  await expect(cancelled).toContainText('₩25,000')
  await expect(cancelled).toContainText('기준 ₩30,000')
  await expect(cancelled).toContainText('차감 ₩5,000')
  await expect(cancelled).toContainText('환불 되돌림')
})

test('a failed share source and filter metadata do not hide independently successful data', async ({ page }) => {
  const state = await mockCalendar(page)
  state.selected = true; state.failRecordOptions = true; state.failCategories = true
  await page.reload()
  await expect(page.getByRole('alert').filter({ hasText: '공유 여행 기록 목록' })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: '가계부 분류 필터 목록' })).toBeVisible()
  await expect(page.locator('.integrated-calendar__bar[data-shared="true"]')).toHaveCount(1)
  await expect(page.getByLabel('이번 달 요약')).toContainText('50,000')
  state.failCategories = false
  await page.getByRole('alert').filter({ hasText: '가계부 분류 필터 목록' }).getByRole('button', { name: '재시도' }).click()
  await expect(page.getByRole('alert').filter({ hasText: '가계부 분류 필터 목록' })).toHaveCount(0)
  await openDayPanel(page)
  await expect(entries(page).filter({ hasText: '친구 여행' })).toBeVisible()
  expect(state.errors).toEqual([])
})

test('an imported place is grouped only with its original travel record', async ({ page }) => {
  const state = await mockCalendar(page)
  state.importedPlace = true
  await reload(page)
  await openDayPanel(page)
  await expect(entries(page).filter({ has: page.locator('.integrated-calendar__entry-title', { hasText: '여행 원본' }) })).toHaveCount(1)
  await expect(entries(page).filter({ hasText: '별도 방문' })).toHaveCount(1)
  await closeOverlays(page)
  const placesChip = page.getByRole('group', { name: '표시할 자료' }).getByRole('button', { name: '장소·기록', exact: true })
  await placesChip.click()
  await expect(placesChip).toHaveAttribute('aria-pressed', 'false')
  await openDayPanel(page)
  await expect(entries(page).filter({ has: page.locator('.integrated-calendar__entry-title', { hasText: '여행 원본' }) })).toHaveCount(1)
  await expect(entries(page).filter({ hasText: '별도 방문' })).toHaveCount(0)
})

test('opening a visit reaches its original place even when it is outside the map list', async ({ page }) => {
  const state = await mockCalendar(page)
  state.importedPlace = true
  await reload(page)
  await openDayPanel(page)
  await entries(page).filter({ hasText: '별도 방문' }).getByRole('button', { name: /^장소 원본 보기/ }).click()
  const original = page.getByRole('dialog', { name: '서울 장소', exact: true })
  await expect(original).toBeVisible()
  await expect(original).toContainText('별도 방문')
  expect(state.errors).toEqual([])
})

test('opening a grouped transaction reaches and focuses its original date and row', async ({ page }) => {
  const state = await mockCalendar(page)
  await openDayPanel(page)
  await entries(page).filter({ hasText: '분할 거래' }).getByRole('button', { name: /^가계부 원본 보기/ }).click()
  const sheet = page.getByRole('dialog', { name: '거래 시트' })
  await expect(sheet.getByRole('heading', { name: '2월 15일 거래 시트' })).toBeVisible()
  const row = sheet.getByRole('row').filter({ hasText: '분할 거래' })
  await expect(row).toBeVisible()
  await expect(row).toBeFocused()
  expect(state.errors).toEqual([])
})

test('opening a route reaches the original route after its plan finishes loading', async ({ page }) => {
  const state = await mockCalendar(page)
  state.routeMode = true
  await reload(page)
  await openDayPanel(page)
  await entries(page).filter({ hasText: '원본 산책 경로' }).getByRole('button', { name: /^경로 원본 보기/ }).click()
  const row = page.getByRole('row').filter({ hasText: '원본 산책 경로' })
  await expect(row).toBeVisible()
  await expect(row).toHaveClass(/sheet-table__row--focused/)
  expect(state.errors).toEqual([])
})

test('opening an imported travel memory reaches its original editor', async ({ page }) => {
  const state = await mockCalendar(page)
  state.routeMode = true; state.importedPlace = true
  await reload(page)
  await openDayPanel(page)
  const imported = entries(page).filter({ hasText: '여행에서 가져온 기록' })
  await openRowMenu(imported)
  await page.getByRole('menuitem', { name: '여행 기록 원본 보기' }).click()
  await expect(page.getByRole('heading', { name: '여행 기록 수정' })).toBeVisible()
  expect(state.errors).toEqual([])
})

test('calendar and details remain within the viewport at phone and desktop sizes', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'This case exercises the viewport matrix itself.')
  const state = await mockCalendar(page)
  for (const [width, height] of [[320, 700], [390, 844], [768, 1024], [1366, 768], [1920, 1200], [2560, 1440]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth), { message: `${width}px horizontal overflow` }).toBeLessThanOrEqual(1)
    expect(await page.locator('.integrated-calendar__cell').evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
    expect(await page.locator('.integrated-calendar__layer-chip').evaluateAll(nodes => nodes.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true)
    if (width === 390) {
      const text = dayCell(page, '2024-02-15').locator('.integrated-calendar__cell-money').first()
      await expect(text).toContainText('−5만')
      expect(await text.evaluate(el => { const r = el.getBoundingClientRect(), cell = el.closest('button').getBoundingClientRect(); return r.height > 5 && r.bottom <= cell.bottom && parseFloat(getComputedStyle(el).fontSize) >= 11 })).toBe(true)
    }
    if ([390, 1920].includes(width)) await page.screenshot({ path: info.outputPath(`integrated-calendar-${width}.png`), fullPage: true })
    if (width === 390) { await openSettings(page); await page.screenshot({ path: info.outputPath('integrated-calendar-390-drawer.png') }); await closeOverlays(page) }
  }
  await page.setViewportSize({ width: 320, height: 700 })
  const narrow = await openSettings(page)
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await expect(narrow.getByLabel('기록 지도 공유 주소')).toBeVisible()
  await closeOverlays(page)
  await openDayPanel(page)
  await page.getByRole('button', { name: '일정 추가' }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  await expect(page.locator('.integrated-calendar__form').getByLabel('시작 날짜')).toBeVisible()
  await page.locator('.integrated-calendar__form').getByRole('button', { name: '취소' }).click()
  await closeOverlays(page)
  // CSS zoom exercises reflow at the effective 125% and 150% desktop widths;
  // physical-browser zoom is still a separate manual verification.
  await page.setViewportSize({ width: 1920, height: 1200 })
  for (const zoom of [1.25, 1.5]) {
    await page.evaluate(value => { document.documentElement.style.zoom = String(value) }, zoom)
    await expect.poll(() => page.evaluate(() => document.documentElement.getBoundingClientRect().right - innerWidth), { message: `${zoom * 100}% zoom overflow` }).toBeLessThanOrEqual(1)
    await expect(page.getByRole('heading', { name: /2월 15일/ })).toBeVisible()
  }
  await page.evaluate(() => { document.documentElement.style.zoom = '' })
  const tomorrow = dayCell(page, '2024-02-16')
  await tomorrow.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { name: /2월 16일/ })).toBeVisible()
  expect(state.errors).toEqual([])
})

for (const theme of ['default', 'toss']) {
  test(`visual review screenshots (${theme})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium-desktop', 'Screenshots are reviewed manually once per theme.')
    const state = await mockCalendar(page, { theme })
    Object.assign(state, { importedPlace: true, routeMode: true, selected: true })
    state.events = [
      { id: 9, version: 0, title: '워크숍', startDate: '2024-02-14', endDate: '2024-02-20', startTime: '09:30' },
      { id: 10, version: 0, title: '아침 회의', startDate: '2024-02-06', endDate: '2024-02-06', startTime: '10:30' },
      { id: 11, version: 0, title: '친구와 저녁', startDate: '2024-02-24', endDate: '2024-02-24', startTime: '18:30' },
    ]
    await reload(page)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.screenshot({ path: info.outputPath(`ic-1440-${theme}.png`), fullPage: true })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.screenshot({ path: info.outputPath(`ic-390-${theme}.png`), fullPage: true })
    await openDayPanel(page)
    await page.screenshot({ path: info.outputPath(`ic-390-sheet-${theme}.png`) })
    await openSettings(page)
    await page.screenshot({ path: info.outputPath(`ic-390-drawer-${theme}.png`) })
    expect(state.errors).toEqual([])
  })
}

test('a multi-day trip is drawn as one continuous bar across its days', async ({ page }) => {
  const state = await mockCalendar(page)
  const bar = page.locator('.integrated-calendar__bar[data-key="travel-10"]')
  await expect(bar).toHaveCount(1)
  const [barBox, first, last] = await Promise.all([bar.boundingBox(), dayCell(page, '2024-02-14').boundingBox(), dayCell(page, '2024-02-16').boundingBox()])
  expect(Math.abs(barBox.x - first.x)).toBeLessThanOrEqual(2)
  expect(Math.abs(barBox.x + barBox.width - (last.x + last.width))).toBeLessThanOrEqual(2)
  expect(state.errors).toEqual([])
})

test('the event dialog is keyboard accessible and validates input', async ({ page }) => {
  const state = await mockCalendar(page)
  await openDayPanel(page)
  const add = page.getByRole('button', { name: '일정 추가' })
  await add.click()
  const form = page.locator('.integrated-calendar__form')
  await expect(form.getByLabel('제목')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form).toHaveCount(0)
  await expect(add).toBeFocused()
  await add.click()
  await page.locator('.integrated-calendar__form').getByRole('button', { name: '저장' }).click()
  await expect(page.locator('.integrated-calendar__form').getByRole('alert')).toContainText('제목과 시작·종료 날짜 및 시간을 확인해 주세요.')
  expect(state.writes).toHaveLength(0)
  expect(state.errors).toEqual([])
})

test('a version conflict keeps the event dialog open with a clear message', async ({ page }) => {
  const state = await mockCalendar(page)
  state.events = [{ id: 9, version: 0, title: '충돌 일정', startDate: '2024-02-15', endDate: '2024-02-15', allDay: true }]
  await reload(page)
  await openDayPanel(page)
  state.conflict = true
  await entries(page).filter({ hasText: '충돌 일정' }).getByRole('button', { name: /^일정 수정/ }).click()
  await page.locator('.integrated-calendar__form').getByLabel('메모').fill('수정')
  await page.locator('.integrated-calendar__form').getByRole('button', { name: '저장' }).click()
  await expect(page.locator('.integrated-calendar__form').getByRole('alert')).toContainText('다른 화면에서 일정이 변경되었습니다. 다시 불러온 뒤 수정해 주세요.')
  expect(state.errors).toEqual([])
})

test('deleting an event asks for confirmation with the cancel button focused', async ({ page }) => {
  const state = await mockCalendar(page)
  state.events = [{ id: 9, version: 0, title: '지울 일정', startDate: '2024-02-15', endDate: '2024-02-15', allDay: true }]
  await reload(page)
  await openDayPanel(page)
  const row = entries(page).filter({ hasText: '지울 일정' })
  await openRowMenu(row)
  await page.getByRole('menuitem', { name: '삭제' }).click()
  const confirm = page.getByRole('alertdialog', { name: '일정을 삭제할까요?' })
  await expect(confirm.getByRole('button', { name: '취소' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).toHaveCount(0)
  await expect(row).toHaveCount(1)
  expect(state.errors).toEqual([])
})

test('on a phone a tapped date opens a bottom sheet that closes back to the tapped cell', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-mobile', 'The bottom sheet only exists in the compact layout.')
  const state = await mockCalendar(page)
  await expect(page.locator('.integrated-calendar__peek')).toContainText('상세 보기')
  await dayCell(page, '2024-02-16').tap()
  const sheet = page.locator('dialog.integrated-calendar__sheet')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('heading', { name: /2월 16일/ })).toBeVisible()
  await sheet.getByRole('button', { name: '다음 날' }).click()
  await expect(sheet.getByRole('heading', { name: /2월 17일/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(dayCell(page, '2024-02-16')).toBeFocused()
  // The page is unlocked a moment after the sheet has gone.
  await expect.poll(() => page.evaluate(() => { window.scrollTo(0, 200); return window.scrollY })).toBeGreaterThan(0)
  expect(state.errors).toEqual([])
})

test('an open shared original survives a refresh and closes only when its permission is removed', async ({ page }) => {
  const state = await mockCalendar(page)
  const drawer = await openSettings(page)
  await drawer.getByRole('checkbox', { name: /친구 여행/ }).check()
  await closeOverlays(page)
  await openDayPanel(page)
  await page.getByRole('button', { name: /^공유 여행 원본 보기/ }).click()
  const overlay = page.getByRole('dialog', { name: '공유 여행 원본' })
  await expect(overlay).toBeVisible()
  await page.clock.fastForward(2000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(overlay).toBeVisible()
  state.sharedAvailable = false
  await page.clock.fastForward(2000)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(overlay).toHaveCount(0)
  await expect(page.locator('.integrated-calendar__issues')).toContainText('공유 권한이 변경되어 원본을 닫았습니다.')
  expect(state.errors).toEqual([])
})

test('moving months selects today only in the current month, and the month picker works from the keyboard', async ({ page }) => {
  const state = await mockCalendar(page)
  await page.getByRole('button', { name: '다음 달' }).click()
  await expect(dayCell(page, '2024-03-01')).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: '이전 달' }).click()
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-pressed', 'true')
  const trigger = page.locator('.integrated-calendar__month-trigger')
  await trigger.click()
  await page.getByRole('dialog', { name: '연월 선택' }).getByRole('button', { name: '5월' }).click()
  await expect(dayCell(page, '2024-05-01')).toHaveAttribute('aria-pressed', 'true')
  await expect(trigger).toContainText('2024년 5월')
  await trigger.click()
  await expect(page.getByRole('dialog', { name: '연월 선택' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '연월 선택' })).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(state.errors).toEqual([])
})

test('a refresh keeps the calendar content on screen while it is revalidating', async ({ page }) => {
  const state = await mockCalendar(page)
  state.delayMs = 1500
  await reload(page)
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /지출/)
  await expect(page.locator('.integrated-calendar__month')).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('.integrated-calendar__month')).toHaveAttribute('aria-busy', 'false')
  expect(state.errors).toEqual([])
})

test('changing a ledger filter only requests ledger data, not shared or other month sources', async ({ page }) => {
  const state = await mockCalendar(page)
  await page.waitForTimeout(300)
  const before = state.requests.length
  const drawer = await openSettings(page)
  await drawer.getByLabel('거래 구분').selectOption('INCOME')
  await expect.poll(() => state.requests.slice(before).filter(request => request.includes('/summary/ledger')).length).toBeGreaterThan(0)
  await page.waitForTimeout(300)
  const added = state.requests.slice(before)
  expect(added.filter(request => /\/shared\/options\/|\/shared-map\/options|\/summary\/(places|travel|events)/.test(request))).toEqual([])
  expect(state.errors).toEqual([])
})

test('an event crossing a week boundary is drawn as two connected bars', async ({ page }) => {
  const state = await mockCalendar(page)
  state.events = [{ id: 9, version: 0, title: '긴 일정', startDate: '2024-02-15', endDate: '2024-02-20', startTime: '09:30:00' }]
  await reload(page)
  const bars = page.locator('.integrated-calendar__bar[data-key="event-9"]')
  await expect(bars).toHaveCount(2)
  await expect(bars.first()).toHaveAttribute('data-continues-after', 'true')
  await expect(bars.last()).toHaveAttribute('data-continues-before', 'true')
  if (page.viewportSize().width > 560) {
    await expect(bars.first().locator('time')).toHaveText('09:30')
    await expect(bars.last().locator('time')).toHaveCount(0)
  }
  await expect(dayCell(page, '2024-02-18')).toHaveAttribute('aria-label', /일정 기간 · 긴 일정/)
  expect(state.errors).toEqual([])
})

test('turning a layer chip off hides its data and its sub-filters', async ({ page }) => {
  const state = await mockCalendar(page)
  const ledgerChip = page.getByRole('group', { name: '표시할 자료' }).getByRole('button', { name: '가계부', exact: true })
  await ledgerChip.click()
  await expect(ledgerChip).toHaveAttribute('aria-pressed', 'false')
  await expect(dayCell(page, '2024-02-15')).not.toHaveAttribute('aria-label', /수입 ₩/)
  let drawer = await openSettings(page)
  await expect(drawer.getByText('거래 구분')).toHaveCount(0)
  await closeOverlays(page)
  await ledgerChip.click()
  await expect(dayCell(page, '2024-02-15')).toHaveAttribute('aria-label', /수입 ₩/)
  drawer = await openSettings(page)
  await expect(drawer.getByText('거래 구분')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('the calendar grid starts near the top of the page', async ({ page }) => {
  await mockCalendar(page)
  const top = await page.evaluate(() => document.querySelector('.integrated-calendar__month').getBoundingClientRect().top - document.querySelector('.integrated-calendar').getBoundingClientRect().top)
  expect(top).toBeLessThanOrEqual(await isCompact(page) && page.viewportSize().width <= 560 ? 260 : 220)
  const clipped = await page.evaluate(() => { const strip = document.querySelector('.integrated-calendar__summary').getBoundingClientRect(); return [...document.querySelectorAll('.integrated-calendar__kpi-value')].filter(el => el.offsetParent !== null).filter(el => el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > strip.right + 1 || el.getBoundingClientRect().left < strip.left - 1).map(el => el.textContent) })
  expect(clipped).toEqual([])
  const kpiText = await page.locator('.integrated-calendar__summary').innerText()
  expect(kpiText).toMatch(/50,000/)
})

// ---- diary AI helper -------------------------------------------------------
const assistToggle = dialog => dialog.getByRole('button', { name: 'AI로 쓰기', exact: true })
const assistPanel = dialog => dialog.getByRole('region', { name: 'AI 일기 도움' })
const kw = (panel, n) => panel.getByRole('textbox', { name: `키워드 ${n}`, exact: true })
const kwDetail = (panel, n) => panel.getByRole('textbox', { name: `키워드 ${n} 세부 내용` })
const memo = panel => panel.getByRole('textbox', { name: '전체 메모', exact: true })
const keywordBoxes = panel => panel.getByRole('textbox', { name: /^키워드 \d+$/ })
const generateButton = panel => panel.getByRole('button', { name: '초안 만들기' })
// An empty keyword section creates its first row and focuses it when opened.
async function openKeywords(panel) {
  await panel.locator('details.diary-assist__keywords > summary').click()
  await expect(kw(panel, 1)).toBeVisible()
  await expect(kw(panel, 1)).toBeFocused()
}
async function openAssist(dialog) {
  if (await assistToggle(dialog).getAttribute('aria-expanded') !== 'true') await assistToggle(dialog).click()
  const panel = assistPanel(dialog)
  await expect(panel).toBeVisible()
  await expect(assistToggle(dialog)).toHaveAttribute('aria-expanded', 'true')
  return panel
}
async function enableAmountPrivacy(page) {
  await page.locator('.amount-privacy-control summary').click()
  await page.getByRole('radio', { name: '무기한' }).check()
  await page.getByRole('button', { name: '숨김 적용' }).click()
}
const editorOf = dialog => dialog.locator('#diary-text')

test('diary assist drafts from ordered keywords and inserts only on request', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  await pauseClock(page)
  const panel = await openAssist(dialog)
  await expect(memo(panel)).toBeFocused()
  await expect(keywordBoxes(panel)).toHaveCount(0)
  await openKeywords(panel)
  await expect(keywordBoxes(panel)).toHaveCount(1)
  await kw(panel, 1).fill('동네 빵집')
  await kwDetail(panel, 1).fill('크루아상')
  await panel.getByRole('button', { name: '키워드 추가' }).click()
  await expect(kw(panel, 2)).toBeFocused()
  await kw(panel, 2).fill('공원 산책')
  await expect(panel.getByRole('button', { name: /아래로 이동/ })).toHaveCount(0)
  await expect(panel.getByRole('button', { name: '키워드 1 위로 이동' })).toBeDisabled()
  await panel.getByRole('button', { name: '키워드 추가' }).click()
  await expect(kw(panel, 3)).toBeFocused()
  await kw(panel, 3).fill('카페')
  await panel.getByRole('button', { name: '키워드 3 위로 이동' }).click()
  await expect(kw(panel, 2)).toHaveValue('카페')
  await expect(panel.getByRole('button', { name: '키워드 2 위로 이동' })).toBeFocused()
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('아침에는 동네 빵집에 들렀다.')
  expect(state.assistRequests).toHaveLength(1)
  expect(state.assistRequests[0]).toMatchObject({
    mode: 'NEW', items: [], includeAmounts: false, existingText: null, tone: 'PLAIN', length: 'MEDIUM',
    keywords: [{ text: '동네 빵집', detail: '크루아상' }, { text: '카페', detail: '' }, { text: '공원 산책', detail: '' }],
  })
  await expect(editorOf(dialog)).toHaveValue('')
  await page.clock.fastForward(5001)
  expect(state.diaryWrites).toHaveLength(0)
  await panel.getByRole('button', { name: '일기에 넣기' }).click()
  await expect(editorOf(dialog)).toHaveValue(ASSIST_TEXT)
  await expect(dialog.locator('.diary-assist-applied')).toContainText('AI 초안을 넣었습니다.')
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  expect(state.diaryWrites[0].text).toBe(ASSIST_TEXT)
  expect(state.errors).toEqual([])
})

test('diary assist appends without moving existing links and can undo', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary() })
  const dialog = await openDiary(page, '일기 보기')
  await pauseClock(page)
  const panel = await openAssist(dialog)
  await expect(editorOf(dialog)).toHaveValue(sampleDiary().text)
  await memo(panel).fill('동네 빵집에 들렀다. 공원을 산책했다.')
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('button', { name: '전체 바꾸기' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '일기에 넣기' })).toHaveCount(0)
  await panel.getByRole('button', { name: '끝에 추가' }).click()
  await expect(editorOf(dialog)).toHaveValue(`${sampleDiary().text}\n\n${ASSIST_TEXT}`)
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  expect(state.diaryWrites[0].links).toEqual(sampleDiary().links)
  await dialog.locator('.diary-assist-applied').getByRole('button', { name: '되돌리기' }).click()
  await expect(editorOf(dialog)).toHaveValue(sampleDiary().text)
  await expect(dialog.locator('.diary-assist-applied')).toContainText('넣기 전으로 되돌렸습니다.')
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(2)
  expect(state.diaryWrites[1].text).toBe(sampleDiary().text)
  expect(state.diaryWrites[1].links).toEqual(sampleDiary().links)
  expect(state.errors).toEqual([])
})

test('diary assist replace-all asks for confirmation and reports link count', async ({ page }) => {
  const state = await mockCalendar(page, { diary: sampleDiary() })
  const dialog = await openDiary(page, '일기 보기')
  await pauseClock(page)
  const panel = await openAssist(dialog)
  await memo(panel).fill('동네 빵집')
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toBeVisible()
  await panel.getByRole('button', { name: '전체 바꾸기' }).click()
  const confirm = page.getByRole('alertdialog', { name: '일기 전체를 바꿀까요?' })
  await expect(confirm).toContainText('연결된 기록 2개')
  await confirm.getByRole('button', { name: '취소' }).click()
  await expect(confirm).toHaveCount(0)
  await expect(editorOf(dialog)).toHaveValue(sampleDiary().text)
  await panel.getByRole('button', { name: '전체 바꾸기' }).click()
  await confirm.getByRole('button', { name: '전체 바꾸기' }).click()
  await expect(editorOf(dialog)).toHaveValue(ASSIST_TEXT)
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  expect(state.diaryWrites[0].links).toEqual([])
  expect(state.errors).toEqual([])
})

test('diary assist sends only opted-in day items without amounts', async ({ page }) => {
  const state = await mockCalendar(page)
  state.events.push({ id: 3, title: '팀 회의', startDate: '2024-02-15', endDate: '2024-02-15', startTime: '09:00:00', allDay: false, version: 0 })
  await reload(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await memo(panel).fill('동네 빵집')
  const include = panel.getByRole('checkbox', { name: /오늘 기록 함께 보내기/ })
  await expect(include).not.toBeChecked()
  await expect(panel.getByRole('checkbox', { name: '금액도 함께 보내기' })).toHaveCount(0)
  await include.check()
  const event = panel.getByRole('checkbox', { name: '[일정] 09:00 팀 회의' })
  const ledger = panel.getByRole('checkbox', { name: '[가계부] 00:00 분할 거래' })
  await expect(event).toBeChecked()
  await expect(ledger).toHaveCount(2)
  await expect(ledger.first()).toBeChecked()
  await expect(ledger.nth(1)).toBeChecked()
  await expect(panel).not.toContainText('30,000')
  await ledger.first().uncheck()
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toBeVisible()
  // The draft area is already there while the request is on its way.
  await expect.poll(() => state.assistRequests.length).toBe(1)
  expect(state.assistRequests[0].includeAmounts).toBe(false)
  expect(state.assistRequests[0].items).toHaveLength(2)
  expect(state.assistRequests[0].items).toEqual(expect.arrayContaining([{ kind: 'EVENT', id: 3 }, { kind: 'LEDGER_ENTRY', id: 2 }]))
  await panel.getByRole('checkbox', { name: '금액도 함께 보내기' }).check()
  await panel.getByRole('button', { name: '다시 만들기' }).click()
  await expect.poll(() => state.assistRequests.length).toBe(2)
  expect(state.assistRequests[1].includeAmounts).toBe(true)
  // Consent is per request: closing and reopening the panel asks again.
  await assistToggle(dialog).click()
  await expect(panel).toBeHidden()
  await openAssist(dialog)
  await expect(panel.getByRole('checkbox', { name: '금액도 함께 보내기' })).not.toBeChecked()
  expect(state.errors).toEqual([])
})

test('diary assist keeps inputs across reopen in this browser only', async ({ page }) => {
  const state = await mockCalendar(page)
  let dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  await memo(panel).fill('아침에 동네 빵집에 들렀다.\n오후에는 책을 읽었다.')
  await openKeywords(panel)
  await kw(panel, 1).fill('동네 빵집')
  await kwDetail(panel, 1).fill('크루아상')
  await panel.getByRole('button', { name: '키워드 추가' }).click()
  await kw(panel, 2).fill('공원 산책')
  await dialog.getByRole('button', { name: '완료' }).click()
  await expect(dialog).toHaveCount(0)
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  await expect(memo(panel)).toHaveValue('아침에 동네 빵집에 들렀다.\n오후에는 책을 읽었다.')
  await expect(panel.locator('details.diary-assist__keywords')).toHaveAttribute('open', '')
  await expect(panel.locator('details.diary-assist__keywords .diary-assist__summary-value')).toHaveText('2개')
  await expect(kw(panel, 1)).toHaveValue('동네 빵집')
  await expect(kwDetail(panel, 1)).toHaveValue('크루아상')
  await expect(kw(panel, 2)).toHaveValue('공원 산책')
  const keys = await page.evaluate(() => Object.keys(localStorage))
  expect(keys).toContain('calen:diary-assist:2:2024-02-15')
  expect(keys.filter(key => key.startsWith('calen:diary-draft:'))).toEqual([])
  await expect(dialog.getByText('저장되지 않은 초안')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('diary assist offers the intense tone, sends it and keeps it', async ({ page }) => {
  const state = await mockCalendar(page)
  let dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  const summary = panel.locator('.diary-assist__options .diary-assist__summary-value')
  const tones = panel.getByRole('radiogroup', { name: '분위기' })
  await expect(tones.locator('label')).toHaveText(['담백하게', '따뜻하게', '돌아보며', '진하게'])
  await expect(tones.getByRole('radio', { name: '담백하게' })).toBeChecked()
  await expect(summary).toHaveText('새로 쓰기 · 보통')
  await tones.getByRole('radio', { name: '진하게' }).check()
  await expect(summary).toHaveText('새로 쓰기 · 보통')
  await memo(panel).fill('동네 빵집')
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('아침에는 동네 빵집에 들렀다.')
  expect(state.assistRequests).toHaveLength(1)
  expect(state.assistRequests[0]).toMatchObject({ tone: 'INTENSE' })
  await dialog.getByRole('button', { name: '완료' }).click()
  await expect(dialog).toHaveCount(0)
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  await expect(panel.getByRole('radio', { name: '진하게' })).toBeChecked()
  await expect(panel.locator('.diary-assist__options .diary-assist__summary-value')).toHaveText('새로 쓰기 · 보통')
  expect(state.errors).toEqual([])
})

test('diary assist disabled states explain and admins get a hint', async ({ page }) => {
  const state = await mockCalendar(page)
  state.assistStatus = { available: false, reason: 'NOT_CONNECTED', canConfigure: false }
  let dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  await expect(panel).toContainText('일기 AI 도움에 연결된 AI 서버가 없습니다.')
  await expect(panel).not.toContainText('관리자 페이지')
  await memo(panel).fill('동네 빵집')
  await expect(memo(panel)).toHaveValue('동네 빵집')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeDisabled()
  await page.keyboard.press('Escape')
  state.assistStatus = { available: false, reason: 'DISABLED', canConfigure: true }
  await page.reload()
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  await expect(panel).toContainText('관리자가 일기 AI 도움을 꺼 두었습니다.')
  await expect(panel).toContainText('관리자 페이지 › AI 및 서버 제어판 › AI 연결에서 ‘일기 도움’을 서버에 연결하고 켜 주세요.')
  await page.keyboard.press('Escape')
  state.assistStatusFail = true
  await page.reload()
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  await expect(panel).toContainText('AI 연결 상태를 확인하지 못했습니다.')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeDisabled()
  state.assistStatusFail = false
  state.assistStatus = { available: true, reason: null, canConfigure: false }
  await panel.getByRole('button', { name: '다시 확인' }).click()
  await memo(panel).fill('동네 빵집')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeEnabled()
  expect(state.errors).toEqual([])
})

test('diary assist maps provider errors and rate limits', async ({ page }) => {
  const state = await mockCalendar(page)
  const ensureMemo = async panel => { if (!await memo(panel).inputValue()) await memo(panel).fill('동네 빵집') }
  state.assistResponses.push({ status: 429, json: { status: 429, code: 'DIARY_ASSIST_RATE_LIMITED', message: '요청이 많습니다.', retryAfterSeconds: 120, field: null }, headers: { 'Retry-After': '120' } })
  let dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  await ensureMemo(panel)
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('alert')).toHaveText('요청이 많습니다. 2분 뒤에 다시 시도해 주세요.')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeDisabled()
  await page.keyboard.press('Escape')

  state.assistResponses.push({ status: 504, json: { status: 504, code: 'DIARY_ASSIST_TIMEOUT', message: 'x', retryAfterSeconds: null, field: null } })
  await page.reload()
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  await ensureMemo(panel)
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('alert')).toContainText('AI 응답이 너무 오래 걸려 중단했습니다.')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeEnabled()

  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('동네 빵집')
  state.assistResponses.push({ status: 502, json: { status: 502, code: 'DIARY_ASSIST_BAD_OUTPUT', message: 'x', retryAfterSeconds: null, field: null } })
  await panel.getByRole('button', { name: '다시 만들기' }).click()
  await expect(panel.getByRole('alert')).toHaveText('AI가 사용할 수 없는 결과를 보냈습니다. 다시 만들어 주세요.')
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('동네 빵집')
  expect(state.errors).toEqual([])
})

test('diary assist shows a field error from the server on the matching row', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await openKeywords(panel)
  await panel.getByRole('button', { name: '키워드 추가' }).click()
  await kw(panel, 2).fill('공원 산책')
  state.assistResponses.push({ status: 400, json: { status: 400, code: 'DIARY_ASSIST_INVALID', message: '키워드는 40자까지 입력할 수 있습니다.', retryAfterSeconds: null, field: 'keywords[0].text' } })
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  // The server counts the keywords it received: its first one is the second row here.
  await expect(kw(panel, 2)).toHaveAttribute('aria-invalid', 'true')
  await expect(panel.getByRole('alert')).toHaveText('키워드는 40자까지 입력할 수 있습니다.')
  await expect(kw(panel, 2)).toBeFocused()
})

test('diary assist validates before sending and focuses the first problem', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(memo(panel)).toHaveAttribute('aria-invalid', 'true')
  await expect(panel).toContainText('전체 메모나 키워드 중 하나는 입력해 주세요.')
  await expect(memo(panel)).toBeFocused()
  await memo(panel).fill('메모는 있음')
  await expect(memo(panel)).not.toHaveAttribute('aria-invalid', 'true')
  await openKeywords(panel)
  await panel.getByRole('button', { name: '키워드 추가' }).click()
  await kwDetail(panel, 2).fill('세부만 있음')
  await panel.locator('details.diary-assist__keywords > summary').click()
  await expect(kw(panel, 2)).toBeHidden()
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(kw(panel, 2)).toBeFocused()
  await expect(panel).toContainText('키워드를 먼저 입력해 주세요.')
  expect(state.assistRequests).toHaveLength(0)
})

test('diary assist can be cancelled', async ({ page }) => {
  const state = await mockCalendar(page)
  state.assistResponses.push({ delayMs: 5000 })
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await memo(panel).fill('동네 빵집')
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('button', { name: '만드는 중…' })).toBeDisabled()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toHaveAttribute('aria-busy', 'true')
  await panel.getByRole('button', { name: '취소', exact: true }).click()
  await expect(panel).toContainText('초안 만들기를 취소했습니다.')
  await expect(panel.getByRole('button', { name: '초안 만들기' })).toBeEnabled()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('diary assist keeps editor usable on wide screens', async ({ page }, info) => {
  test.skip(info.project.name.includes('mobile'), 'wide layout')
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  await pauseClock(page)
  const panel = await openAssist(dialog)
  await expect(dialog).toHaveClass(/integrated-calendar__dialog--split/)
  await expect(editorOf(dialog)).toBeVisible()
  const [editorBox, panelBox] = await Promise.all([editorOf(dialog).boundingBox(), panel.boundingBox()])
  expect(editorBox.x + editorBox.width).toBeLessThanOrEqual(panelBox.x + 1)
  await expect(generateButton(panel)).toBeInViewport({ ratio: 1 })
  await editorOf(dialog).fill('직접 쓴 글')
  await page.clock.fastForward(701)
  await expect.poll(() => state.diaryWrites.length).toBe(1)
  await selectRange(dialog.getByLabel('일기 내용'), 0, 2)
  await expect(dialog.getByRole('button', { name: '기록 연결' })).toBeEnabled()
  await page.setViewportSize({ width: 900, height: 900 })
  await expect(dialog).toHaveClass(/integrated-calendar__dialog--wide/)
  await expect(editorOf(dialog)).toBeHidden()
  await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: '일기로' }).click()
  await expect(editorOf(dialog)).toBeVisible()
  await expect(editorOf(dialog)).toHaveValue('직접 쓴 글')
  await expect(assistToggle(dialog)).toHaveAttribute('aria-expanded', 'false')
  expect(state.errors).toEqual([])
})

test('mobile back returns from assist to editor before closing', async ({ page }, info) => {
  test.skip(!info.project.name.includes('mobile'), 'mobile browser history')
  await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await page.goBack()
  await expect(panel).toBeHidden()
  await expect(editorOf(dialog)).toBeVisible()
  await expect(dialog).toBeVisible()
  await page.goBack()
  await expect(diaryDialog(page)).toHaveCount(0)
})

test('diary assist under amount privacy hides items and replace-all', async ({ page }) => {
  const state = await mockCalendar(page)
  await enableAmountPrivacy(page)
  const dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  await expect(panel.getByRole('checkbox', { name: /오늘 기록 함께 보내기/ })).toHaveCount(0)
  await memo(panel).fill('동네 빵집')
  await panel.getByRole('button', { name: '초안 만들기' }).click()
  await expect(panel.getByRole('button', { name: '일기에 넣기' })).toBeVisible()
  await panel.getByRole('button', { name: '일기에 넣기' }).click()
  await expect(editorOf(dialog)).toHaveValue(ASSIST_TEXT)
  panel = await openAssist(dialog)
  await panel.getByRole('button', { name: '다시 만들기' }).click()
  await expect(panel.getByRole('button', { name: '끝에 추가' })).toBeVisible()
  await expect(panel.getByRole('button', { name: '전체 바꾸기' })).toHaveCount(0)
  expect(state.assistRequests.every(body => body.items.length === 0 && body.includeAmounts === false)).toBe(true)
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('calen:diary-assist:')))).toEqual([])
  expect(state.errors).toEqual([])
})

test('diary assist is unavailable for a saved diary while amounts are hidden', async ({ page }) => {
  await mockCalendar(page, { diary: sampleDiary() })
  await enableAmountPrivacy(page)
  const dialog = await openDiary(page, '일기 보기')
  await expect(dialog.getByRole('status').filter({ hasText: '저장된 일기와 초안' })).toBeVisible()
  await expect(assistToggle(dialog)).toHaveCount(0)
})

test('diary assist keyboard flow', async ({ page }) => {
  await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await expect(memo(panel)).toBeFocused()
  await memo(panel).press('Enter')
  await expect(memo(panel)).toHaveValue('\n')
  await expect(memo(panel)).toBeFocused()
  await panel.locator('details.diary-assist__keywords > summary').press('Enter')
  await expect(kw(panel, 1)).toBeFocused()
  await kw(panel, 1).press('Enter')
  await expect(kwDetail(panel, 1)).toBeFocused()
  await kwDetail(panel, 1).press('Enter')
  await expect(kw(panel, 2)).toBeFocused()
  await kw(panel, 2).press('Enter')
  await expect(kwDetail(panel, 2)).toBeFocused()
  await kwDetail(panel, 2).press('Enter')
  await expect(kw(panel, 3)).toBeFocused()
  await expect(panel.getByRole('button', { name: '키워드 2 삭제' })).toBeEnabled()
  await panel.getByRole('button', { name: '키워드 3 삭제' }).click()
  await expect(kw(panel, 2)).toBeFocused()
  await panel.getByRole('button', { name: '키워드 2 삭제' }).click()
  await expect(kw(panel, 1)).toBeFocused()
  await panel.getByRole('button', { name: '키워드 1 삭제' }).click()
  await expect(panel.getByRole('button', { name: '키워드 추가' })).toBeFocused()
  await expect(keywordBoxes(panel)).toHaveCount(0)
})

test('diary assist writes from the memo alone', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  const notes = '아침에 동네 빵집에 들렀다.\n오후에는 비가 와서 집에서 책을 읽었다.'
  await memo(panel).fill(notes)
  await generateButton(panel).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('아침에는 동네 빵집에 들렀다.')
  expect(state.assistRequests).toHaveLength(1)
  expect(state.assistRequests[0]).toMatchObject({ keywords: [], notes, mode: 'NEW', tone: 'PLAIN', length: 'MEDIUM' })
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(memo(panel)).not.toHaveAttribute('aria-invalid', 'true')
  await expect(memo(panel)).toHaveValue(notes)
  await expect(editorOf(dialog)).toHaveValue('')
  expect(state.errors).toEqual([])
})

test('diary assist memo grows and the generate button stays in view', async ({ page }) => {
  const state = await mockCalendar(page)
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await expect(generateButton(panel)).toBeEnabled()
  await expect(generateButton(panel)).toBeInViewport({ ratio: 1 })
  const height = locator => locator.evaluate(el => el.getBoundingClientRect().height)
  const emptyHeight = await height(memo(panel))
  expect(emptyHeight).toBeGreaterThanOrEqual(175) // 11rem
  await memo(panel).fill(Array.from({ length: 60 }, (_, i) => `${i + 1}번째 줄: 동네를 천천히 걸었다.`).join('\n'))
  const grownHeight = await height(memo(panel))
  expect(grownHeight).toBeGreaterThan(emptyHeight)
  expect(grownHeight).toBeLessThanOrEqual(await height(panel) * 0.6)
  await expect(generateButton(panel)).toBeInViewport({ ratio: 1 })
  // Typing in the middle of a long memo moves neither the panel nor the text inside the field.
  const scroll = panel.locator('.diary-assist__scroll')
  await memo(panel).evaluate(el => { el.focus({ preventScroll: true }); const at = el.value.indexOf('30번째'); el.setSelectionRange(at, at); el.scrollTop = el.scrollHeight / 2 - el.clientHeight / 2 })
  await scroll.evaluate(el => { el.scrollTop = 40 })
  await page.keyboard.type('a')
  const before = [await scroll.evaluate(el => el.scrollTop), await memo(panel).evaluate(el => el.scrollTop)]
  await page.keyboard.type('bcd')
  expect([await scroll.evaluate(el => el.scrollTop), await memo(panel).evaluate(el => el.scrollTop)]).toEqual(before)
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight })
  await expect(generateButton(panel)).toBeInViewport({ ratio: 1 })
  // Only the middle scrolls, and nothing is cut off sideways.
  expect(await panel.evaluate(root => ({
    root: getComputedStyle(root).overflowY,
    frame: getComputedStyle(root.querySelector('.diary-assist__frame')).overflowY,
    wide: [root, ...root.querySelectorAll('.diary-assist__frame, .diary-assist__scroll, .diary-assist__foot')].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className),
  }))).toEqual({ root: 'visible', frame: 'visible', wide: [] })
  // Hidden with v-show and shown again: the memo is measured at its real width.
  await assistToggle(dialog).evaluate(button => button.click())
  await expect(panel).toBeHidden()
  await openAssist(dialog)
  await expect.poll(() => height(memo(panel))).toBe(grownHeight)
  expect(state.errors).toEqual([])
})

test('diary assist loads a draft saved by the previous version', async ({ page }) => {
  const state = await mockCalendar(page)
  await page.evaluate(() => localStorage.setItem('calen:diary-assist:2:2024-02-15', JSON.stringify({
    v: 1, savedAt: Date.now(), keywords: [{ text: '동네 빵집', detail: '크루아상' }, { text: '', detail: '' }], notes: '비가 왔지만 마음은 편했다.',
    mode: 'NEW', tone: 'INTENSE', length: 'LONG', includeItems: false, selectedItemKeys: [], includeExistingText: false, lastDraft: '',
  })))
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  await expect(memo(panel)).toHaveValue('비가 왔지만 마음은 편했다.')
  await expect(panel.getByRole('radio', { name: '진하게' })).toBeChecked()
  await expect(panel.locator('details.diary-assist__keywords')).toHaveAttribute('open', '')
  await expect(keywordBoxes(panel)).toHaveCount(1)
  await expect(kw(panel, 1)).toHaveValue('동네 빵집')
  await expect(kwDetail(panel, 1)).toHaveValue('크루아상')
  await expect(panel.locator('.diary-assist__options .diary-assist__summary-value')).toHaveText('새로 쓰기 · 길게')
  await expect(editorOf(dialog)).toHaveValue('')
  await generateButton(panel).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toBeVisible()
  expect(state.assistRequests[0]).toMatchObject({ keywords: [{ text: '동네 빵집', detail: '크루아상' }], notes: '비가 왔지만 마음은 편했다.', tone: 'INTENSE', length: 'LONG' })
  expect(state.errors).toEqual([])
})

test('diary assist blocks only the unavailable tone', async ({ page }) => {
  const state = await mockCalendar(page)
  state.assistStatus = { ...state.assistStatus, unavailableTones: ['INTENSE'] }
  let dialog = await openDiary(page)
  let panel = await openAssist(dialog)
  const note = panel.locator('#diary-assist-tone-note')
  await memo(panel).fill('동네 빵집에 들렀다.')
  await expect(note).toHaveCount(0)
  await expect(generateButton(panel)).toBeEnabled()
  await panel.getByRole('radio', { name: '진하게' }).check()
  await expect(note).toContainText('‘진하게’는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.')
  await expect(panel).not.toContainText('관리자 페이지')
  await expect(generateButton(panel)).toBeDisabled()
  await expect(generateButton(panel)).toHaveCSS('opacity', '0.6') // the button is always in view, so it must look disabled
  await panel.getByRole('radio', { name: '따뜻하게' }).check()
  await expect(note).toHaveCount(0)
  await expect(generateButton(panel)).toBeEnabled()

  // The status said the tone was fine, but the request is refused.
  await page.keyboard.press('Escape')
  state.assistStatus = { ...state.assistStatus, canConfigure: true, unavailableTones: [] }
  await page.reload()
  dialog = await openDiary(page)
  panel = await openAssist(dialog)
  state.assistResponses.push({ status: 503, json: { status: 503, code: 'DIARY_ASSIST_NOT_CONNECTED', message: '고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.', retryAfterSeconds: null, field: 'tone' } })
  await panel.getByRole('radio', { name: '진하게' }).check()
  await generateButton(panel).click()
  await expect(panel.getByRole('alert')).toHaveText('고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.')
  await expect(panel.locator('#diary-assist-tone-note')).toContainText('‘진하게’는 지금 쓸 수 없습니다.')
  await expect(panel.locator('#diary-assist-tone-note')).toContainText('‘일기 도움 · 진하게 전용’의 서버 설정')
  await expect(panel).not.toContainText('일기 AI 도움에 연결된 AI 서버가 없습니다.')
  await expect(generateButton(panel)).toBeDisabled()
  await expect(memo(panel)).toHaveValue('동네 빵집에 들렀다.')
  await panel.getByRole('radio', { name: '담백하게' }).check()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await generateButton(panel).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toContainText('아침에는 동네 빵집에 들렀다.')
  expect(state.assistRequests.map(body => body.tone)).toEqual(['INTENSE', 'PLAIN'])
  expect(state.errors).toEqual([])
})

test('diary assist stacks into one scroll area when the panel is short', async ({ page }, info) => {
  const state = await mockCalendar(page)
  await page.setViewportSize(info.project.name.includes('mobile') ? { width: 844, height: 390 } : { width: 900, height: 420 })
  const dialog = await openDiary(page)
  const panel = await openAssist(dialog)
  const frame = panel.locator('.diary-assist__frame')
  expect(await panel.evaluate(el => el.getBoundingClientRect().height)).toBeLessThanOrEqual(384) // 24rem
  expect(await frame.evaluate(el => getComputedStyle(el).overflowY)).toBe('auto')
  expect(await panel.locator('.diary-assist__scroll').evaluate(el => getComputedStyle(el).overflowY)).toBe('visible')
  await memo(panel).fill('동네 빵집에 들렀다.')
  await generateButton(panel).scrollIntoViewIfNeeded()
  await expect(generateButton(panel)).toBeInViewport({ ratio: 1 })
  await generateButton(panel).click()
  await expect(panel.getByRole('region', { name: 'AI 초안' })).toBeInViewport()
  await expect(panel.getByRole('button', { name: '일기에 넣기' })).toBeVisible()
  expect(await frame.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  expect(state.errors).toEqual([])
})
