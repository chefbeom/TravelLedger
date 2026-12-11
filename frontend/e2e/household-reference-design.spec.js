import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

test('quick entry and period statistics retain controls in both themes', async ({ page }, info) => {
  const state = await mockPersonalization(page)
  const entry = page.locator('.household-entry-panel')
  const menuStore = page.getByRole('button', { name: '메뉴 표시 설정', exact: true })
  const dialog = page.getByRole('dialog', { name: '메뉴 표시 설정' })
  const backgrounds = []
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    await expect(entry.getByRole('heading', { name: '거래 입력' })).toBeVisible()
    const amount = entry.getByRole('textbox', { name: '금액', exact: true })
    await amount.fill('1000')
    await entry.getByRole('button', { name: '+5천', exact: true }).click()
    await expect(amount).toHaveValue('6,000')
    await expect(entry.getByRole('button', { name: '거래 등록', exact: true })).toBeVisible()
    await expect.poll(() => entry.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy()
    await entry.screenshot({ path: info.outputPath(`entry-${theme}.png`) })
    await menuStore.click()
    await expect(dialog).toBeVisible()
    backgrounds.push(await dialog.evaluate(el => getComputedStyle(el).backgroundColor))
    await dialog.screenshot({ path: info.outputPath(`menu-${theme}.png`) })
    await dialog.getByRole('button', { name: '취소', exact: true }).click()
  }
  expect(backgrounds[0]).not.toBe(backgrounds[1])

  await page.route('**/api/statistics/*', route => {
    const url = new URL(route.request().url())
    const kind = url.pathname.split('/').at(-1)
    const periods = Number(url.searchParams.get('periods') || 6)
    const data = {
      overview: { balance: -7000, income: 0, expense: 7000, entryCount: 7 },
      'category-breakdown': Array.from({ length: 7 }, (_, index) => ({ groupName: `분류 ${index + 1}`, totalAmount: 1000, entryCount: 1 })),
      'payment-breakdown': [{ paymentMethodName: '검증 카드', totalAmount: 7000, entryCount: 7 }],
      compare: Array.from({ length: periods }, (_, index) => ({ label: `구간 ${index + 1}`, income: 0, expense: 1000 * (index + 1) })),
    }
    return route.fulfill({ json: data[kind] ?? [] })
  })
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  const stats = page.locator('.period-stats')
  await expect(stats.getByRole('heading', { name: '기간별 통계' })).toBeVisible()
  await stats.getByLabel('비교 구간 수').selectOption('12')
  await expect(stats.locator('.bar-chart__item')).toHaveCount(12)
  await expect.poll(() => stats.locator('.bar-chart__item--highlight').evaluate(el =>
    el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1,
  )).toBeTruthy()
  await expect(stats.locator('.comparison-table tbody tr').first()).toContainText('구간 12')
  await expect(stats.getByText('그 외', { exact: true })).toBeVisible()
  await expect(stats.getByText('총 ₩7,000', { exact: true })).toBeVisible()
  const columns = await stats.locator('.period-stats__grid').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length)
  expect(columns).toBe(info.project.name === 'chromium-mobile' ? 1 : 2)
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    await stats.screenshot({ path: info.outputPath(`statistics-${theme}.png`) })
  }
  expect(state.errors).toEqual([])
})
