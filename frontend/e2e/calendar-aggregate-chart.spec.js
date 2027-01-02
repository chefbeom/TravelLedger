import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'
import { setTheme } from './fixtures/screenMode.js'

test('cumulative chart stays fixed and points identify the correct comparison series', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  const mobile = info.project.name === 'chromium-mobile'
  await page.setViewportSize({ width: mobile ? 390 : 1480, height: mobile ? 844 : 1020 })
  const saved = calendarSettings()
  saved.widgets = saved.widgets.map(widget => ({ ...widget, cardColumns: 2, cardRows: 1 }))
  saved.widgets[3] = { ...saved.widgets[3], showIncomeCumulative: false, comparePreviousPeriod: true, chartMaxAmount: 300000, cardColumns: 3, cardRows: 2 }
  const fixtureEntry = (id, entryDate, amount, title) => (
    { id, entryDate, amount, title, entryType: 'EXPENSE', categoryGroupId: 101, paymentMethodId: 103 }
  )
  const state = await mockPersonalization(page, { saved, entries: [
    fixtureEntry(1, '2026-09-01', 840000, '이전 기간 거래'),
    fixtureEntry(2, '2026-09-18', 1290000, '지난달 추가 거래'),
    fixtureEntry(3, '2026-10-01', 69300, '이번 기간 거래'),
    fixtureEntry(4, '2026-10-12', 114677, '이번달 추가 거래'),
  ] })
  await setTheme(page, 'toss')
  await page.locator('[data-aggregate-index="3"]').getByRole('button', { name: /상세 보기/ }).click()

  const modal = page.getByRole('dialog', { name: '누적 그래프 상세 보기' })
  const svg = modal.getByRole('group', { name: '누적 수입과 지출 상세 그래프' })
  const readout = modal.getByLabel('그래프 지점 정보')
  const current = svg.getByRole('button', { name: '2026-10-01 현재 지출 ₩69,300', exact: true })
  const previous = svg.getByRole('button', { name: '2026-09-01 전월 지출 ₩840,000', exact: true })
  const panel = modal.locator('.household-aggregate-chart-modal__panel')
  await expect(modal.getByText('목표 ₩300,000', { exact: true })).toBeVisible()
  await expect(svg.locator('.household-aggregate-chart__line--expense:not(.household-aggregate-chart__line--previous)')).toHaveCSS('stroke', 'rgb(255, 143, 167)')
  await expect(svg.locator('.household-aggregate-chart__line--previous')).toHaveCSS('stroke-dasharray', '5px, 4px')
  await expect(svg.locator('.household-aggregate-chart__value-label')).toHaveCount(0)
  await svg.scrollIntoViewIfNeeded()
  expect(await svg.evaluate(element => {
    const plot = element.parentElement.getBoundingClientRect()
    const chart = element.getBoundingClientRect()
    return chart.right <= plot.right && chart.bottom <= plot.bottom
  })).toBe(true)

  const geometry = async () => {
    const boxes = await Promise.all([panel.boundingBox(), svg.boundingBox()])
    return boxes.map(box => Object.values(box).map(Math.round))
  }
  const baseline = await geometry()
  if (!mobile) {
    // Move over the coordinates of both markers: the dates share a chart column.
    await current.hover()
    await expect(readout).toContainText('₩69,300')
    expect(await geometry()).toEqual(baseline)
    await previous.hover()
    await expect(readout).toContainText('₩840,000')
    expect(await geometry()).toEqual(baseline)
    await page.mouse.move(2, 2)
    await expect(readout).toContainText('마우스를 올리거나 터치')
    expect(await geometry()).toEqual(baseline)
  }
  if (mobile) await previous.tap()
  else await previous.press('Enter')
  await expect(previous).toHaveAttribute('aria-pressed', 'true')
  await expect(modal.getByText('이전 기간 거래', { exact: true })).toBeVisible()
  expect(await geometry()).toEqual(baseline)
  await modal.getByRole('button', { name: '선택 해제', exact: true }).click()
  await expect(modal.getByText('이전 기간 거래', { exact: true })).toHaveCount(0)
  await panel.evaluate(element => { element.scrollTop = 0 })
  await panel.screenshot({ path: info.outputPath('aggregate-chart-dark.png') })
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await page.locator('.household-aggregate-panel').screenshot({ path: info.outputPath('aggregate-cards-dark.png') })
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})
