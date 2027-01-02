import { expect, test } from '@playwright/test'

const entry = {
  id: 1, entryDate: '2026-11-10', entryType: 'EXPENSE', amount: 19000, title: '음악 멤버십',
  memo: '월간 구독', categoryGroupId: 11, categoryGroupName: '취미', categoryDetailId: 12,
  categoryDetailName: '구독', paymentMethodId: 21, paymentMethodName: '테스트 카드',
}

async function openLedgerSearch(page, searchResponse = () => []) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const { pathname } = url
    let json = {}
    if (pathname === '/api/auth/me') json = { id: 1, loginId: 'search-fixture', displayName: '검색 검증', active: true, admin: false }
    else if (pathname === '/api/auth/csrf') json = { token: 'fixture-csrf' }
    else if (pathname.startsWith('/api/categories')) json = [{ id: 11, name: '취미', entryType: 'EXPENSE', active: true, details: [{ id: 12, name: '구독', active: true }] }]
    else if (pathname.startsWith('/api/payment-methods')) json = [{ id: 21, name: '테스트 카드', active: true }]
    else if (pathname === '/api/entries/date-range') json = { earliestDate: '2026-11-01', latestDate: '2026-11-30' }
    else if (pathname === '/api/entries/search') {
      const result = await searchResponse(url.searchParams, request)
      const content = Array.isArray(result) ? result : result.content
      const expense = content.reduce((total, row) => total + row.amount, 0)
      json = { content, page: 0, totalPages: content.length ? 1 : 0, totalElements: content.length, summary: { income: 0, expense, balance: -expense, count: content.length }, ...(!Array.isArray(result) && result) }
    } else if (pathname === '/api/entries' || /breakdown|compare|rules|recent/.test(pathname)) json = []
    else if (pathname === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    else if (pathname === '/api/dashboard') json = { anchorDate: '2026-11-30', recentEntries: [], quickStats: [], calendar: [] }
    return route.fulfill({ json })
  })
  await page.goto('/#household')
  await page.getByRole('button', { name: '검색', exact: true }).first().click()
  return page.getByRole('heading', { name: '검색', exact: true }).locator('xpath=ancestor::section[1]')
}

test('기존 검색은 같은 검색식과 공백 옵션을 유지한다', async ({ page }) => {
  const search = await openLedgerSearch(page, params => params.get('keyword') === '구독 + 취미 -Claude' ? [entry] : [])
  const request = page.waitForRequest(req => {
    const url = new URL(req.url())
    return url.pathname === '/api/entries/search' && url.searchParams.get('keyword') === '구독 + 취미 -Claude'
  })
  await search.getByLabel('키워드', { exact: true }).fill('구독 + 취미 -Claude')
  await search.getByRole('button', { name: '검색', exact: true }).click()
  const { searchParams } = new URL((await request).url())
  expect(searchParams.get('keywordSpaceAnd')).toBe('true')
  await expect(search.getByText(entry.title, { exact: true })).toBeVisible()
})

function nextAdvancedRequest(page, expectedPage = 0) {
  return page.waitForRequest(request => request.method() === 'POST'
    && new URL(request.url()).pathname === '/api/entries/search' && request.postDataJSON().page === expectedPage)
}

test('고급 검색은 포함과 제외, 범위, 기존 필터를 구조화해 전송하고 적용 조건으로 페이지를 이동한다', async ({ page }) => {
  const nextEntry = { ...entry, id: 2, title: '다음 페이지 멤버십' }
  const search = await openLedgerSearch(page, (params, request) => {
    if (request.method() !== 'POST') return []
    const { page } = request.postDataJSON()
    return { content: page === 1 ? [nextEntry] : [entry], page, totalPages: 2, totalElements: 2, summary: { income: 0, expense: 38000, balance: -38000, count: 2 } }
  })
  await search.getByText('고급 검색', { exact: true }).click()
  await search.getByLabel('조건 1 검색어', { exact: true }).fill('구독')
  await search.getByLabel('조건 2 연결', { exact: true }).selectOption('OR')
  await search.getByLabel('조건 2 검색어', { exact: true }).fill('취미')
  await search.getByRole('button', { name: '조건 추가', exact: true }).click()
  await search.getByLabel('조건 3 연결', { exact: true }).selectOption('AND')
  await search.getByLabel('조건 3 검색어', { exact: true }).fill('C++ 지원')
  await search.getByRole('button', { name: '조건 추가', exact: true }).click()
  await search.getByLabel('조건 4 연결', { exact: true }).selectOption('EXCLUDE')
  await search.getByLabel('조건 4 검색어', { exact: true }).fill('Claude')

  const fields = search.getByRole('group', { name: '검색 범위' })
  for (const name of ['제목', '메모', '대분류', '소분류', '결제수단']) {
    await expect(fields.getByRole('checkbox', { name, exact: true })).toBeChecked()
  }
  await fields.getByRole('checkbox', { name: '메모', exact: true }).uncheck()
  // Existing filters remain separate from where a keyword is looked up.
  await search.getByRole('combobox', { name: '결제수단', exact: true }).selectOption('21')
  await expect(search.getByRole('region', { name: '검색 조건 미리보기' })).toContainText(/구독.+취미.+C\+\+ 지원.+Claude/)
  const first = nextAdvancedRequest(page)
  await search.getByRole('button', { name: '고급 검색 실행', exact: true }).click()
  const body = (await first).postDataJSON()
  expect(body).toMatchObject({
    conditions: [
      { kind: 'INCLUDE', keyword: '구독' }, { kind: 'OR', keyword: '취미' },
      { kind: 'AND', keyword: 'C++ 지원' }, { kind: 'EXCLUDE', keyword: 'Claude' },
    ],
    fields: ['TITLE', 'CATEGORY_GROUP', 'CATEGORY_DETAIL', 'PAYMENT_METHOD'], paymentMethodId: 21, page: 0,
  })
  expect(body).not.toHaveProperty('keyword')
  await expect(search.getByText(entry.title, { exact: true })).toBeVisible()
  await expect(search.locator('.search-summary')).toContainText('38,000')

  await search.getByLabel('조건 1 검색어', { exact: true }).fill('아직 적용하지 않은 초안')
  const second = nextAdvancedRequest(page, 1)
  await search.getByRole('button', { name: '다음', exact: true }).click()
  expect((await second).postDataJSON()).toEqual({ ...body, page: 1 })
  await expect(search.getByText(nextEntry.title, { exact: true })).toBeVisible()
})

test('고급 검색의 2~5칸 제한과 탭별 작성 상태가 좁은 화면에서도 유지된다', async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 650 })
  let advancedRequests = 0
  const search = await openLedgerSearch(page, (_params, request) => {
    if (request.method() === 'POST') advancedRequests += 1
    return []
  })
  await search.getByLabel('키워드', { exact: true }).fill('일반 검색 초안')
  await search.getByText('고급 검색', { exact: true }).click()
  const conditionInputs = search.getByRole('textbox', { name: /^조건 \d+ 검색어$/ })
  const add = search.getByRole('button', { name: '조건 추가', exact: true })
  await expect(conditionInputs).toHaveCount(2)
  await search.getByRole('button', { name: '고급 검색 실행', exact: true }).click()
  await expect(search.getByRole('alert')).toContainText('각 검색어를')
  for (let i = 0; i < 3; i += 1) await add.click()
  await expect(conditionInputs).toHaveCount(5)
  await expect(add).toBeDisabled()
  await expect(search.getByRole('button', { name: '조건 1 삭제', exact: true })).toHaveCount(0)
  await search.getByRole('button', { name: '조건 4 삭제', exact: true }).click()
  await expect(conditionInputs).toHaveCount(4)
  await expect(add).toBeEnabled()
  await search.getByLabel('조건 1 검색어', { exact: true }).fill('구독')
  await search.getByText('일반 검색', { exact: true }).click()
  await expect(search.getByLabel('키워드', { exact: true })).toHaveValue('일반 검색 초안')
  await search.getByText('고급 검색', { exact: true }).click()
  await expect(search.getByLabel('조건 1 검색어', { exact: true })).toHaveValue('구독')
  for (let index = 1; index < 4; index += 1) await conditionInputs.nth(index).fill(`테스트 ${index}`)
  for (const field of await search.getByRole('group', { name: '검색 범위' }).getByRole('checkbox').all()) await field.uncheck()
  await search.getByRole('button', { name: '고급 검색 실행', exact: true }).click()
  await expect(search.getByRole('alert')).toContainText('검색 범위를 하나 이상 선택')
  expect(advancedRequests).toBe(0)
  expect(await search.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2)
})

test('늦게 도착한 고급 검색 결과가 일반 검색 결과를 덮지 않는다', async ({ page }) => {
  const generalEntry = { ...entry, id: 3, title: '일반 검색 결과' }
  let finishAdvanced
  const waitingAdvanced = new Promise(resolve => { finishAdvanced = resolve })
  const search = await openLedgerSearch(page, async (params, request) => {
    if (request.method() === 'POST') {
      await waitingAdvanced
      return [entry]
    }
    return params.get('keyword') === '일반 결과' ? [generalEntry] : []
  })
  try {
    await search.getByText('고급 검색', { exact: true }).click()
    await search.getByLabel('조건 1 검색어', { exact: true }).fill('취미')
    await search.getByLabel('조건 2 검색어', { exact: true }).fill('구독')
    const sent = nextAdvancedRequest(page)
    await search.getByRole('button', { name: '고급 검색 실행', exact: true }).click()
    await sent

    await search.getByText('일반 검색', { exact: true }).click()
    await search.getByLabel('키워드', { exact: true }).fill('일반 결과')
    await search.getByRole('button', { name: '검색', exact: true }).click()
    await expect(search.getByText(generalEntry.title, { exact: true })).toBeVisible()

    const late = page.waitForResponse(response => response.request().method() === 'POST'
      && new URL(response.url()).pathname === '/api/entries/search')
    finishAdvanced()
    await (await late).finished()
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await expect(search.getByText(generalEntry.title, { exact: true })).toBeVisible()
    await expect(search.getByText(entry.title, { exact: true })).toHaveCount(0)
  } finally {
    finishAdvanced()
  }
})

test('휴대폰 폭에서 검색과 휴지통이 화면 오른쪽으로 잘리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 })
  const rows = Array.from({ length: 3 }, (_, index) => ({ ...entry, id: index + 1, title: `표가 넓어질 만큼 긴 거래 제목입니다 ${index + 1}` }))
  const search = await openLedgerSearch(page, () => rows)
  await expect(search.getByText(rows[0].title, { exact: true })).toBeVisible()
  // The page hides sideways overflow, so look for panels that end outside the screen.
  const cutPanels = () => page.evaluate(() => [...document.querySelectorAll('#household-workspace .panel')]
    .filter(panel => panel.getBoundingClientRect().right > document.documentElement.clientWidth + 1).length)
  expect(await cutPanels()).toBe(0)
  await page.getByRole('button', { name: '휴지통', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: '휴지통', exact: true })).toBeVisible()
  expect(await cutPanels()).toBe(0)
})
