import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

const period = { from: '2026-01-01', to: '2026-12-10' }
const asOf = new Date(`${period.to}T00:00:00Z`).getTime()
const start = new Date(`${period.from}T00:00:00Z`).getTime()
const olderReport = {
  historyId: 7, mode: 'PERIOD', periodType: 'YEAR', ...period,
  standardReport: {
    analysisLevel: 'STANDARD', quality: 'AI_COMPLETE', effectivePeriod: period,
    selectedPeriod: { ...period, to: '2026-12-31' }, asOfDate: period.to,
    metrics: { totalExpense: 2860000, expenseCount: 69, dailyAverage: 8314 },
    categories: [{ label: '식비', amount: 520000, sharePercent: 18.18 }, { label: '취미', amount: 2310000, sharePercent: 80.77 }, { label: '미분류', amount: 30000, sharePercent: 1.05 }],
    evidence: [
      { id: 'category-1', label: '식비', amount: 520000, count: 44 }, { id: 'category-2', label: '취미', amount: 2310000, count: 23 },
      { id: 'category-3', label: '미분류', amount: 30000, count: 2 }, { id: 'recurring-1', label: '검증용 교통 충전', amount: 25000, count: 4 },
    ],
    findings: [
      { kind: 'FACT', interpretation: '취미 비중이 가장 높았습니다.', evidenceIds: ['category-2'] },
      { kind: 'INFERENCE', interpretation: '큰 거래가 일부 집중되었는지 확인할 수 있습니다.', evidenceIds: ['category-2'] },
      { kind: 'RECOMMENDATION', interpretation: '추가 확인이 필요합니다.', nextAction: '미분류 기록을 확인하세요.', evidenceIds: ['category-3'] },
    ],
    trend: Array.from({ length: (asOf - start) / 86400000 + 1 }, (_, index) => {
      const date = new Date(start + index * 86400000).toISOString().slice(0, 10)
      return { date, amount: ({ '2026-06-07': 1358000, '2026-09-16': 930000, '2026-12-08': 580000 })[date] || 0 }
    }),
  },
}

test('general annual report includes readable monthly highlights, distinct findings and a clean print document', async ({ page }, info) => {
  const fixture = process.env.CALEN_TEST_GENERAL_FIXTURE_OUTPUT
  const result = fixture ? JSON.parse(await readFile(fixture, 'utf8')) : olderReport
  const history = { id: 7, title: '연간 일반 분석', status: 'COMPLETED', mode: 'PERIOD', periodType: 'YEAR', ...period }
  await mockPersonalization(page)
  await page.context().addInitScript(() => { window.print = () => { window.__printCalled = true } })
  await page.route('**/api/statistics/ai-analysis/status', r => r.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/history?*', r => r.fulfill({ json: { content: [history], totalPages: 1, totalElements: 1, page: 0 } }))
  await page.route('**/api/statistics/ai-analysis/history/7', r => r.fulfill({ json: { history, result } }))
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
  await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
  const pending = page.waitForEvent('popup')
  await modal.getByRole('button', { name: 'PDF 저장', exact: true }).click()
  const popup = await pending
  const overview = popup.locator('.general-overview')
  await expect(overview).toContainText('핵심 결론과 다음 행동')
  await expect(overview).toContainText('집계로 확인한 사실')
  await expect(overview).toContainText('취미')
  await expect(overview).toContainText('미분류 2건')
  const chart = popup.getByRole('img', { name: '월별 지출 합계 그래프' })
  await expect(chart).toContainText('단위: 만원')
  await expect(chart).toContainText('12월*')
  await expect(chart.locator('.general-peak-marker')).toHaveCount(3)
  await expect(chart.locator('.general-bar--partial')).toHaveCount(1)
  await expect(popup.locator('.general-peak-list')).toContainText('2026-06-07')
  await expect(popup.locator('.general-peak-list')).toContainText('2026-09-16')
  await expect(popup.locator('.general-monthly-chart')).toContainText('2026-12-01 ~ 2026-12-10')
  await expect(popup.getByRole('heading', { name: '추정 · 추가 확인이 필요한 해석' })).toBeVisible()
  await expect(popup.getByRole('heading', { name: '사실 · 기록에서 확인되는 내용' })).toBeVisible()
  await expect(popup.getByRole('heading', { name: '추천 · 점검 방법' })).toBeVisible()
  await expect(popup.locator('body')).not.toContainText('저장된 분석 결과를 불러오는 중입니다.')
  await expect(popup.getByRole('img', { name: '일별 지출 추이' })).toHaveCount(0)
  await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog.getByRole('heading', { name: '핵심 결론과 다음 행동' })).toBeVisible()
  const layout = await dialog.evaluate(el => ({ scroll: el.scrollWidth, visible: el.clientWidth }))
  expect(layout.scroll).toBeLessThanOrEqual(layout.visible + 1)
  if (fixture && process.env.CALEN_TEST_GENERAL_PDF_OUTPUT && info.project.name === 'chromium-desktop') {
    await popup.pdf({ path: process.env.CALEN_TEST_GENERAL_PDF_OUTPUT, preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false })
  }
})
