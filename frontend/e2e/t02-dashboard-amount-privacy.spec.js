import { test, expect } from '@playwright/test'

const amount = 198765
const entry = { id: 7, entryDate: '2026-11-10', entryTime: '12:30', entryType: 'EXPENSE', amount, title: '거래 제목 198765', memo: '메모 198765원', categoryGroupId: 101, categoryDetailId: 102, paymentMethodId: 103, paymentMethodName: '카드 198765' }
const dashboard = {
  quickStats: ['day', 'week', 'month', 'year'].map(key => ({ key, overview: { income: 397530, expense: amount, balance: amount, entryCount: 1 } })),
  calendar: [{ date: '2026-11-10', income: 0, expense: amount, entryCount: 1 }],
  recentEntries: [entry], paymentBreakdown: [{ paymentMethodId: 103, paymentMethodName: '카드 198765', totalAmount: amount, entryCount: 1 }],
  expenseBreakdown: [], monthlyComparison: [],
}
const mainPalettes = [
  { id: 'summary', type: 'household-summary', size: '3x2', position: { x: 0, y: 0 }, visible: true, options: {} },
  { id: 'compare', type: 'household-compare', size: '3x2', position: { x: 3, y: 0 }, visible: true, options: {} },
  { id: 'quick', type: 'quick-entry', size: '3x3', position: { x: 6, y: 0 }, visible: true, options: {} },
  { id: 'travel', type: 'travel-summary', size: '3x2', position: { x: 0, y: 3 }, visible: true, options: {} },
]
const householdPalettes = [
  { id: 'recent', type: 'kpi', size: '3x2', position: { x: 0, y: 0 }, visible: true, options: { variant: 'recentFlow', entryType: 'EXPENSE' } },
  { id: 'balance', type: 'kpi', size: '3x2', position: { x: 3, y: 0 }, visible: true, options: { variant: 'incomeExpense' } },
  { id: 'calendar', type: 'calendar', size: '3x3', position: { x: 6, y: 0 }, visible: true, options: {} },
  { id: 'digest', type: 'weekly-digest', size: '4x2', position: { x: 0, y: 3 }, visible: true, options: {} },
]

async function mock(page, writes) {
  await page.clock.setFixedTime(new Date('2026-11-10T12:00:00'))
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname
    let json = []
    if (path === '/api/auth/me') json = { id: 2, loginId: 'fixture', displayName: 'QA', active: true, admin: false }
    else if (path === '/api/auth/csrf') json = { token: 'fixture' }
    else if (path.startsWith('/api/categories')) json = [{ id: 101, name: '식비', entryType: 'EXPENSE', active: true, details: [{ id: 102, name: '외식', active: true }] }]
    else if (path.startsWith('/api/payment-methods')) json = [{ id: 103, name: '카드 198765', active: true }]
    else if (path === '/api/dashboard') json = dashboard
    else if (path === '/api/entries/date-range') json = { minDate: '2026-11-01', maxDate: '2026-11-30' }
    else if (path === '/api/entries') {
      if (request.method() === 'POST') { json = request.postDataJSON(); writes.push(json) } else json = [entry]
    } else if (path === '/api/travel/plans') json = [{ id: 4, name: '여행 제목 198765', actualTotalKrw: amount, status: 'PLANNED' }]
    else if (path.endsWith('/layout-settings/main-dashboard')) json = { version: 7, payload: { palettes: mainPalettes } }
    else if (path.endsWith('/layout-settings/household-dashboard')) json = { version: 7, payload: { currentPresetId: 3, presets: [{ id: 3, name: 'QA', palettes: householdPalettes }] } }
    else if (path.endsWith('/weekly-digest/latest')) json = { history: { id: 3, status: 'COMPLETED', from: '2026-11-02', to: '2026-11-08' }, result: { totalExpense: amount, compareTotalExpense: 100000, expenseEntryCount: 1, summary: 'AI 요약 198765원', highlights: ['AI 문장 198765원'] } }
    else if (path === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    return route.fulfill({ json })
  })
}

async function setPrivacy(page, hide) {
  const control = page.locator('.amount-privacy-control')
  if (!(await control.evaluate(el => el.open))) await control.locator('summary').click()
  if (hide) {
    await control.getByLabel('무기한').check()
    await control.getByRole('button', { name: '숨김 적용' }).click()
  } else await control.getByRole('button', { name: '수동 해제' }).click()
  await expect(control.locator('summary')).toContainText(hide ? '숨김 중' : '표시 중')
  await control.locator('summary').click()
}

async function expectNoAmount(locator) {
  const leaks = await locator.evaluate(root => [...root.querySelectorAll('*')].flatMap(el => {
    const attrs = ['title', 'aria-label', 'placeholder'].map(name => el.getAttribute(name) || '')
    if (el.matches('input, textarea')) attrs.push(el.value)
    const text = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent || '')
    return [...attrs, ...text].filter(value => /198[,.]?765|199k/.test(value))
  }))
  expect(leaks).toEqual([])
}

test('main dashboard masks and restores summaries, and protects old quick-entry drafts', async ({ page }) => {
  const writes = []
  await mock(page, writes)
  await page.goto('/#household')
  await page.getByRole('button', { name: '메뉴', exact: true }).click()
  const main = page.locator('.main-dashboard')
  const quick = main.locator('[data-palette-id="quick"]')
  await expect(quick).toBeVisible()
  await expect(main).toContainText('198,765')
  await expect(main.locator('[data-palette-id="travel"]')).toContainText('198,765')
  await quick.getByPlaceholder('내용').fill('이전 초안 198765')
  await quick.getByPlaceholder('금액').fill('198765')
  await setPrivacy(page, true)
  await expect(quick.getByPlaceholder('내용')).toHaveValue('')
  await expect(quick.getByPlaceholder('금액')).toHaveValue('')
  await expect(main.locator('.main-palette__bar')).toHaveCount(0)
  await expectNoAmount(main)
  await quick.getByPlaceholder('내용').fill('새로운 직접 입력')
  await quick.getByPlaceholder('금액').fill('87600')
  await quick.getByRole('button', { name: '저장', exact: true }).click()
  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]).toMatchObject({ title: '새로운 직접 입력', amount: 87600 })
  await setPrivacy(page, false)
  await expect(quick.getByPlaceholder('내용')).toHaveValue('이전 초안 198765')
  await expect(quick.getByPlaceholder('금액')).toHaveValue('198765')
  await expect(main).toContainText('198,765')
})

test('household palettes hide and restore amounts, chart, titles and AI sentences', async ({ page }) => {
  await mock(page, [])
  await page.goto('/#household')
  const section = page.locator('.palette-dashboard')
  await expect(section.locator('.weekly-digest')).toContainText('AI 요약 198765원')
  console.log('digest ready')
  await expect(section.locator('.kpi-palette').first()).toContainText('198,765')
  console.log('kpi ready')
  await expect(section.locator('.calendar-palette')).toContainText('199k')
  console.log('calendar ready')
  await expect(section.locator('.kpi-palette__bars')).not.toHaveCount(0)
  console.log('bars ready')
  await setPrivacy(page, true)
  console.log('privacy hidden')
  await expect(section).toContainText('•••')
  console.log('mask ready')
  await expect(section.locator('.kpi-palette__bars')).toHaveCount(0)
  console.log('bars hidden')
  await expect(section.locator('.weekly-digest')).not.toContainText('AI 요약')
  console.log('summary hidden')
  await expect(section.locator('.weekly-digest')).not.toContainText('AI 문장')
  console.log('insights hidden')
  await expect(section.locator('.kpi-palette').first()).not.toContainText('거래 제목')
  console.log('title hidden')
  await expectNoAmount(section)
  console.log('no leaks')
  await setPrivacy(page, false)
  console.log('privacy revealed')
  await expect(section.locator('.weekly-digest')).toContainText('AI 요약 198765원')
  await expect(section.locator('.calendar-palette')).toContainText('199k')
  await expect(section.locator('.kpi-palette').first()).toContainText('198,765')
})
