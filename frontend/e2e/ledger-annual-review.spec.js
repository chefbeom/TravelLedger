import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

const start = { from: '2026-01-01', to: '2026-12-10' }
const prior = { from: '2025-01-01', to: '2025-12-10' }
const compare = { months: 12, comparableMonths: 11, current: 2400000, previous: 1800000, change: 600000, changePercent: 33.33 }
const fallback = {
  historyId: 7, mode: 'PERIOD', periodType: 'YEAR', ...start,
  standardReport: {
    analysisLevel: 'DEEP', quality: 'STATS_ONLY', qualityReason: '검증용 합성 거래 · 실제 계정의 가계부가 아닙니다.',
    selectedPeriod: { from: start.from, to: '2026-12-31' }, effectivePeriod: start, asOfDate: start.to,
    metrics: { totalExpense: 2550000, expenseCount: 34, dailyAverage: 7413 }, categories: [], trend: [], findings: [],
    deepContext: {
      annualReview: {
        currentPeriod: start, previousPeriod: prior, year: compare,
        quarters: Array.from({ length: 4 }, (_, i) => ({
          number: i + 1, partial: i === 3, comparison: { ...compare, months: 3, comparableMonths: i === 0 ? 2 : 3 },
        })),
        months: Array.from({ length: 12 }, (_, i) => ({ number: i + 1, partial: i === 11, current: 220000, previous: i ? 170000 : null })),
        drivers: [{ label: '취미', change: 600000, previousCount: 8, currentCount: 10, previousAverage: 50000, currentAverage: 100000, frequencyEffect: 100000, sizeEffect: 500000 }],
        otherChange: 0,
        focus: { label: '취미', count: 12, topThreeAmount: 400000, topThreeShare: 40, details: [{ label: '공연·전시', amount: 880000, count: 8 }] },
      },
    },
  },
}

test('annual stored report explains matched periods and exports a clean printable document', async ({ page }, testInfo) => {
  const fixturePath = process.env.CALEN_TEST_ANNUAL_FIXTURE_OUTPUT
  const result = fixturePath ? JSON.parse(await readFile(fixturePath, 'utf8')) : fallback
  const history = { id: 7, title: '연간 심화 분석', status: 'COMPLETED', mode: 'PERIOD', periodType: 'YEAR', ...start }
  await mockPersonalization(page)
  await page.context().addInitScript(() => { window.print = () => { window.__printCalled = true } })
  await page.route('**/api/statistics/ai-analysis/status', r => r.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/history?*', r => r.fulfill({ json: { content: [history], totalPages: 1, totalElements: 1, page: 0 } }))
  await page.route('**/api/statistics/ai-analysis/history/7', r => r.fulfill({ json: { history, result } }))
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
  await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
  const popupPending = page.waitForEvent('popup')
  await modal.getByRole('button', { name: 'PDF 저장', exact: true }).click()
  const popup = await popupPending
  const annual = popup.locator('.annual-overview')
  await expect(annual).toContainText('2025-01-01 ~ 2025-12-10')
  await expect(annual).toContainText('공통 기록 11/12개월')
  await expect(annual.getByRole('table')).toContainText('4분기 (부분)')
  await expect(annual).toContainText('지출이 왜 달라졌나')
  await expect(annual).toContainText('건당 금액 영향')
  await expect(annual).toContainText('무엇부터 확인할까')
  await expect(annual).toContainText('공연·전시')
  const chart = popup.getByRole('img', { name: '월별 전년 동기 지출 막대 그래프' })
  await expect(chart).toContainText('단위:')
  await expect(chart).toContainText('12월*')
  await expect(chart.locator('rect.annual-bar-partial')).toHaveCount(2)
  await expect(chart.locator('rect')).toHaveCount(23)
  await expect(popup.locator('body')).not.toContainText('저장된 분석 결과를 불러오는 중입니다.')
  if (fixturePath) {
    await expect(popup.locator('.tier-findings article')).toHaveCount(8)
    await expect(popup.locator('body')).toContainText('사용자 실제 거래나 AI 호출 결과가 아닙니다.')
  }
  await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog.getByRole('heading', { name: '연간 심화 요약' })).toBeVisible()
  const layout = await dialog.evaluate(el => ({ scroll: el.scrollWidth, visible: el.clientWidth }))
  expect(layout.scroll).toBeLessThanOrEqual(layout.visible + 1)
  if (fixturePath && process.env.CALEN_TEST_ANNUAL_PDF_OUTPUT && testInfo.project.name === 'chromium-desktop') {
    await popup.pdf({ path: process.env.CALEN_TEST_ANNUAL_PDF_OUTPUT, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false })
  }
})
