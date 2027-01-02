import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'
import { bringPetOut, setTheme } from './fixtures/screenMode.js'

const month = page => page.locator('.ledger-calendar')
const day = (page, date) => month(page).locator(`[data-date="${date}"]`)
const income = target => target.locator('.ledger-calendar__amount[data-kind="income"]')
const expense = target => target.locator('.ledger-calendar__amount[data-kind="expense"]')

test('recurring rules, calendar and transaction sheet preserve the stored won amount', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  const date = '2026-10-22'
  const title = '월간 정기결제 검증'
  const amount = 4899.99
  await mockPersonalization(page, {
    dashboardCalendar: [{ date, income: 0, expense: amount, entryCount: 1 }],
    entryOverrides: { entryDate: date, title, amount },
  })

  await expect(expense(day(page, date))).toContainText('4,900')
  await page.getByRole('button', { name: '거래 시트 열기', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: /거래 시트/ })
  await expect(sheet.getByText('₩4,900', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()

  let rule = { id: 1, title, amount, entryType: 'EXPENSE', mode: 'CONFIRM', active: true,
    startDate: date, dayOfMonth: 22, categoryGroupId: 101, paymentMethodId: 103 }
  await page.route('**/api/recurring-ledger/rules', route => route.fulfill({ json: [rule] }))
  await page.route('**/api/recurring-ledger/rules/1', route => {
    rule = { ...rule, ...route.request().postDataJSON() }
    return route.fulfill({ json: rule })
  })
  await page.route('**/api/recurring-ledger/occurrences/pending', route => route.fulfill({
    json: [{ id: 2, ruleId: 1, title, amount, scheduledDate: date, entryType: 'EXPENSE' }],
  }))
  await page.getByRole('button', { name: '정기결제', exact: true }).click()
  await expect(page.getByTestId('recurring-pending')).toContainText('₩4,900')
  const item = page.locator('.recurring-ledger-list .recurring-ledger-item').filter({ hasText: title })
  await expect(item).toContainText('₩4,900')

  await item.getByRole('button', { name: '수정', exact: true }).click()
  const amountInput = page.getByTestId('recurring-ledger-form').getByLabel('금액', { exact: true })
  await expect(amountInput).toHaveValue('4899.99')
  await amountInput.fill('4900')
  await page.getByTestId('recurring-rule-save').click()
  await expect(item.locator('.recurring-ledger-item__details strong')).toHaveText('₩4,900')
  await expect.poll(() => rule.amount).toBe(4900) // the old and the new amount look alike, so wait for the request
})

test('ledger calendar highlights activity without zeros and connects selection to transactions and quick entry', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  const mobile = info.project.name === 'chromium-mobile'
  await page.setViewportSize({ width: mobile ? 390 : 1600, height: 1100 })
  const saved = calendarSettings()
  const state = await mockPersonalization(page, {
    saved,
    dashboardCalendar: [
      { date: '2026-09-30', income: 0, expense: 920000, entryCount: 1 },
      { date: '2026-10-10', income: 350000, expense: 0, entryCount: 1 },
      { date: '2026-10-14', income: 15000, expense: 81000, entryCount: 3 },
      { date: '2026-10-22', income: 150000, expense: 18900, entryCount: 2 },
      { date: '2026-10-23', income: 0, expense: 8700, entryCount: 1 },
      { date: '2026-10-28', income: 0, expense: 296400, entryCount: 6 },
    ],
    entryOverrides: { entryDate: '2026-10-23', amount: 8700, title: '동네책방' },
  })
  const query = page.getByRole('region', { name: '달력 조회', exact: true })
  const today = day(page, '2026-10-22')
  const next = day(page, '2026-10-23')
  const blank = day(page, '2026-10-24')
  const totals = month(page).locator('.ledger-calendar__totals')
  await expect(month(page).getByRole('heading', { name: '2026년 10월', exact: true })).toBeVisible()
  await expect(month(page).locator(':scope > .ledger-calendar__header + .ledger-calendar__viewport')).toBeVisible()
  await expect(totals.locator('[data-kind="expense"] dd')).toHaveAttribute('aria-label', '405,000원')
  await expect(totals.locator('[data-kind="income"] dd')).toHaveAttribute('aria-label', '515,000원')
  await expect(today).toHaveAttribute('aria-current', 'date')
  await expect(today).toHaveAttribute('aria-pressed', 'true')
  await expect(day(page, '2026-09-30')).toHaveAttribute('data-outside', 'true')
  await expect(blank.locator('.ledger-calendar__metrics, .ledger-calendar__day-count')).toHaveCount(0)
  await expect(income(today)).toBeVisible()
  await expect(expense(today)).toBeVisible()

  if (mobile) await next.tap()
  else {
    await today.focus()
    await page.keyboard.press('ArrowRight')
    await expect(next).toBeFocused()
    await expect(today).toHaveAttribute('tabindex', '-1')
  }
  await expect(next).toHaveAttribute('aria-pressed', 'true')
  await expect(expense(next)).toContainText('8,700')
  await expect(page.locator('.household-entry-panel input[type="date"]').first()).toHaveValue('2026-10-23')
  await query.getByRole('button', { name: '거래 시트 열기', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: /거래 시트/ })
  await expect(sheet.getByText('동네책방', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  await next.press('Enter')
  await expect(sheet.getByText('동네책방', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  const amountInput = page.locator('.household-entry-panel .amount-input input')
  if (mobile) await page.getByRole('navigation', { name: '모바일 가계부 빠른 작업' }).getByRole('button', { name: '빠른 거래 입력', exact: true }).tap()
  else await amountInput.click()
  await expect(amountInput).toBeFocused()

  await query.getByRole('combobox', { name: '표시 기준', exact: true }).selectOption('income')
  await expect(expense(today)).toHaveCount(0)
  await expect(totals.locator('[data-kind="expense"] dd')).toHaveAttribute('aria-label', '405,000원')
  await query.getByRole('combobox', { name: '표시 기준', exact: true }).selectOption('net')
  await today.click()
  await expectVisibleContrast(page)
  await month(page).evaluate(el => { el.scrollTop = 0 })
  await month(page).screenshot({ path: info.outputPath('ledger-calendar-light.png') })
  await setTheme(page, 'toss')
  if (mobile) await page.setViewportSize({ width: 320, height: 900 })
  await expectVisibleContrast(page)
  await expect.poll(() => month(page).evaluate(el => {
    const weeks = el.querySelector('.ledger-calendar__weeks')
    return Math.max(weeks.scrollWidth - weeks.clientWidth, el.scrollWidth - el.clientWidth)
  })).toBeLessThanOrEqual(1)
  if (mobile) {
    await expect.poll(() => month(page).evaluate(el => {
      const canvas = el.closest('.calendar-dashboard-grid')
      const style = getComputedStyle(canvas)
      const gap = parseFloat(style.rowGap)
      const inset = parseFloat(style.getPropertyValue('--calendar-layout-grid-margin'))
      const actual = el.getBoundingClientRect().top - canvas.querySelector('.ledger-calendar-toolbar').getBoundingClientRect().bottom
      return Math.abs(actual - (gap + 2 * inset))
    }), { message: 'Only the normal board gap and the two palette insets remain on mobile' }).toBeLessThanOrEqual(1)
  }
  await expect(paletteRows(page)).toHaveAttribute('data-palette-h', String(saved.layout.find(item => item.id === 'calendar').h))
  await month(page).screenshot({ path: info.outputPath('ledger-calendar-dark.png') })
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

function paletteRows(page) {
  return page.locator('[data-calendar-panel-id="calendar"]')
}

test('date depth and period totals are independent, persistent display settings', async ({ page, browser, baseURL }) => {
  const date = new Date('2026-10-22T03:00:00Z')
  const amounts = [{ date: '2026-10-22', income: 150000, expense: 18900, entryCount: 2 }]
  await page.clock.setFixedTime(date)
  const state = await mockPersonalization(page, { dashboardCalendar: amounts })
  const calendar = month(page)
  const totals = calendar.locator('.ledger-calendar__totals')
  const selected = day(page, '2026-10-22')
  const plainDay = day(page, '2026-10-23')
  const dimensions = locator => locator.evaluate(el => [el.offsetWidth, el.offsetHeight])
  await expect(calendar).toHaveAttribute('data-day-depth', 'true')
  await expect(plainDay).toHaveCSS('box-shadow', /inset/)
  await expect(totals).toHaveAttribute('aria-label', '월간 합계')

  await page.getByRole('combobox', { name: '달력 보기', exact: true }).selectOption('current')
  await page.getByRole('combobox', { name: '표시 기준', exact: true }).selectOption('expense')
  await expect(totals).toHaveAttribute('aria-label', '주간 합계')
  await page.getByRole('button', { name: '개인화 설정', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '개인화 설정', exact: true })
  await expect(settings).toHaveAttribute('aria-busy', 'false')
  await settings.getByRole('tab', { name: '달력 표시' }).click()
  const depthSwitch = settings.getByRole('switch', { name: '날짜 칸 입체감', exact: true })
  const totalsSwitch = settings.getByRole('switch', { name: '합계 표시', exact: true })
  await expect(depthSwitch).toBeChecked()
  await expect(totalsSwitch).toBeChecked()

  const tileSize = await dimensions(plainDay)
  const paletteSize = await dimensions(paletteRows(page))
  await depthSwitch.uncheck()
  await expect(plainDay).toHaveCSS('box-shadow', 'none')
  await expect(selected).toHaveCSS('box-shadow', /inset/)
  expect(await dimensions(plainDay)).toEqual(tileSize)
  await expect(totals).toHaveAttribute('aria-label', '주간 합계')
  await totalsSwitch.uncheck()
  await expect(totals).toHaveCount(0)
  await expect(expense(selected)).toContainText('18,900')
  expect(await dimensions(paletteRows(page))).toEqual(paletteSize)

  await settings.getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(settings).toHaveCount(0)
  await expect(calendar).toHaveAttribute('data-period', 'week')
  await expect(page.getByRole('combobox', { name: '표시 기준', exact: true })).toHaveValue('expense')
  expect(state.writes).toHaveLength(1)
  expect(state.writes[0].preferences).toMatchObject({ calendarDayDepthEnabled: false, calendarTotalsVisible: false, defaultWeekMode: 'month', highlightMode: 'net' })

  const other = await browser.newPage({ baseURL, viewport: page.viewportSize() })
  try {
    await other.clock.setFixedTime(date)
    await mockPersonalization(other, { sharedStore: state, dashboardCalendar: amounts })
    await expect(month(other)).toHaveAttribute('data-day-depth', 'false')
    await expect(month(other).locator('.ledger-calendar__totals')).toHaveCount(0)
  } finally {
    await other.close()
  }

  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  await page.getByRole('button', { name: '달력 설정', exact: true }).click()
  const inline = page.locator('.calendar-inline-editor')
  await inline.getByRole('switch', { name: '합계 표시', exact: true }).check()
  await expect(totals).toHaveAttribute('aria-label', '주간 합계')
  await expect(plainDay).toHaveCSS('box-shadow', 'none')
  await inline.getByRole('switch', { name: '날짜 칸 입체감', exact: true }).check()
  await expect(plainDay).toHaveCSS('box-shadow', /inset/)
  await inline.getByRole('button', { name: '편집 계속하기', exact: true }).click()
  page.once('dialog', prompt => prompt.accept())
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
  await expect(totals).toHaveCount(0)
  await expect(calendar).toHaveAttribute('data-day-depth', 'false')
  expect(state.writes).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('no blank row follows the calendar dashboard in view or edit mode', async ({ page }, info) => {
  const mobile = info.project.name === 'chromium-mobile'
  await page.addInitScript(() => localStorage.setItem('calen-pet-companion:v1', JSON.stringify({ showSpeech: false })))
  await mockPersonalization(page)
  const grid = page.locator('.calendar-dashboard-grid')
  const pet = page.getByRole('button', { name: '모모 펫 메뉴 열기', exact: true })
  await bringPetOut(page)
  await expect(pet).toBeVisible()

  async function expectFloatingEnd() {
    await expect.poll(() => grid.evaluate(el => {
      const last = Math.max(...Array.from(el.querySelectorAll(':scope > [data-calendar-panel-id]'), panel => panel.getBoundingClientRect().bottom))
      const shell = el.closest('.main-shell--standalone')
      const dock = shell.querySelector('.pet-companion__dock')
      return {
        extraGridPixels: Math.round(el.getBoundingClientRect().bottom - last),
        noPetFooter: shell.getBoundingClientRect().bottom - last <= 12,
        petIsFloating: getComputedStyle(dock).position === 'fixed',
      }
    })).toEqual({ extraGridPixels: 0, noPetFooter: true, petIsFloating: true })
  }

  for (const width of mobile ? [320, 390] : [1920, 2560]) {
    await page.setViewportSize({ width, height: mobile ? 844 : 1100 })
    await expectFloatingEnd()
  }
  const togglePet = () => mobile ? pet.tap() : pet.click()
  await togglePet()
  await expect(page.locator('.pet-companion__quick-actions')).toBeVisible()
  await togglePet()
  await expect(page.locator('.pet-companion__quick-actions')).toHaveCount(0)
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  await expect(page.locator('.calendar-dashboard')).toHaveClass(/\bcalendar-dashboard--editing\b/)
  await expect(pet).toBeHidden()
  await expectFloatingEnd()
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
  await expect(pet).toBeVisible()
})

test('mobile query height still respects an explicit palette setting', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-mobile')
  const saved = calendarSettings()
  saved.layout.push({ id: 'calendar-query', x: 0, y: 1, w: 9, h: 1, mobileHeight: 3 })
  const state = await mockPersonalization(page, { saved })
  const query = page.locator('[data-calendar-panel-id="calendar-query"]')
  await expect(query).toHaveAttribute('data-mobile-manual-height', 'true')
  await expect.poll(() => query.evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(336)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

async function expectVisibleContrast(page) {
  const result = await month(page).evaluate(el => {
    const data = sel => getComputedStyle(el.querySelector(sel))
    return {
      backgrounds: [data('[data-date="2026-10-22"]').backgroundColor, data('[data-date="2026-10-24"]').backgroundColor, data('[data-date="2026-09-30"]').backgroundColor],
      amounts: ['expense', 'income'].map(kind => data(`[data-date="2026-10-22"] [data-kind="${kind}"] strong`).color),
    }
  })
  expect(new Set(result.backgrounds).size, 'Selected and adjacent-month dates must look different from empty in-month dates').toBe(3)
  expect(new Set(result.amounts).size, 'Income and expense use different readable colors').toBe(2)
}
