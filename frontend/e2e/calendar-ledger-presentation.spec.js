import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'

const month = page => page.locator('.ledger-calendar')
const day = (page, date) => month(page).locator(`[data-date="${date}"]`)
const income = target => target.locator('.ledger-calendar__amount[data-kind="income"]')
const expense = target => target.locator('.ledger-calendar__amount[data-kind="expense"]')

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
  await expect(month(page).locator('.ledger-calendar__selected-amounts')).toContainText('8,700원')
  await expect(page.locator('.household-entry-panel input[type="date"]').first()).toHaveValue('2026-10-23')
  await month(page).getByRole('button', { name: '내역 보기', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: /거래 시트/ })
  await expect(sheet.getByText('동네책방', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  await next.press('Enter')
  await expect(sheet.getByText('동네책방', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  await month(page).getByRole('button', { name: '거래 입력', exact: true }).click()
  await expect(page.locator('.household-entry-panel .amount-input input')).toBeFocused()

  await query.getByRole('combobox', { name: '표시 기준', exact: true }).selectOption('income')
  await expect(expense(today)).toHaveCount(0)
  await expect(totals.locator('[data-kind="expense"] dd')).toHaveAttribute('aria-label', '405,000원')
  await query.getByRole('combobox', { name: '표시 기준', exact: true }).selectOption('net')
  await today.click()
  await expectVisibleContrast(page)
  await month(page).evaluate(el => { el.scrollTop = 0 })
  await month(page).screenshot({ path: info.outputPath('ledger-calendar-light.png') })
  await page.getByRole('button', { name: '다크 테마', exact: true }).click()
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
