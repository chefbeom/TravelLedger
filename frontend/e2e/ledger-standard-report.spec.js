import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

const report = {
  schemaVersion: 1, analysisLevel: 'STANDARD', quality: 'AI_PARTIAL', qualityReason: '일부 해석을 확인할 수 없습니다.',
  asOfDate: '2026-12-10', capturedAt: '2026-12-10T10:00:00Z',
  selectedPeriod: { from: '2026-12-10', to: '2026-12-10' }, effectivePeriod: { from: '2026-12-10', to: '2026-12-10' },
  comparisonPeriod: { from: '2026-12-09', to: '2026-12-09' },
  metrics: { totalExpense: 4900, expenseCount: 1, dailyAverage: 4900 },
  comparison: { totalExpense: 1000, expenseCount: 1, dailyAverage: 1000, deltaPercent: 390, basis: 'DAILY_AVERAGE' },
  categories: [{ label: '식비', amount: 4900, sharePercent: 100 }],
  trend: [{ date: '2026-12-10', amount: 4900 }],
  evidence: [{ id: 'e1', label: '식비 지출', amount: 4900, count: 1, sharePercent: 100 }, { id: 'recurring-1', label: '반복 거래 예시', amount: 2000, count: 2, sharePercent: null }],
  findings: [{ kind: 'FACT', evidenceIds: ['e1'], interpretation: '식비를 확인하세요.', nextAction: '내역 확인' }],
}
const result = { historyId: 7, mode: 'COMPARISON', periodType: 'DAY', from: '2026-12-10', to: '2026-12-10', standardReport: report }

async function setup(page) {
  await mockPersonalization(page)
  await page.context().addInitScript(() => { window.print = () => { window.__printCalled = true } })
  await page.route('**/api/statistics/ai-analysis/status', r => r.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/history?*', r => r.fulfill({ json: { content: [{ id: 7, status: 'COMPLETED', title: '저장된 보고서' }, { id: 8, status: 'COMPLETED', title: '이전 보고서' }], totalElements: 2, totalPages: 1, page: 0 } }))
  await page.route('**/api/statistics/ai-analysis/history/7', r => r.fulfill({ json: { history: { id: 7, status: 'COMPLETED' }, result } }))
  await page.route('**/api/statistics/ai-analysis/history/8', r => r.fulfill({ json: { history: { id: 8, status: 'COMPLETED' }, result: { mode: 'PERIOD', from: '2026-01-01', to: '2026-01-01', summary: '이전 결과', totalExpense: 1000 } } }))
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  return page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
}

test('DAY and previous period request, standard result and print match', async ({ page }) => {
  let body
  const modal = await setup(page)
  await page.route('**/api/statistics/ai-analysis', async r => { body = r.request().postDataJSON(); await r.fulfill({ json: { history: { id: 7, status: 'COMPLETED' }, result } }) })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await modal.getByLabel('분석 기간').selectOption('DAY')
  await modal.getByRole('button', { name: '비교 분석', exact: true }).click()
  await modal.getByLabel('비교 조건').selectOption('PREVIOUS_PERIOD')
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog.getByText('일부 해석 미제공')).toBeVisible()
  expect(body).toMatchObject({ mode: 'COMPARISON', periodType: 'DAY', comparisonPreset: 'PREVIOUS_PERIOD', analysisLevel: 'STANDARD', comparisonPolicy: 'MATCH_ELAPSED' })
  await expect(dialog.locator('#standard-analysis-report')).toContainText('4,900')
  await expect(dialog.locator('#standard-analysis-report')).toContainText('식비 지출')
  await expect(dialog.locator('#standard-analysis-report')).toContainText('일평균 기준')
  await expect(dialog.locator('#standard-analysis-report')).toContainText('사실')
  await expect(dialog.getByRole('img', { name: '일별 지출 추이' }).locator('circle')).toHaveCount(1)
  await expect(dialog.locator('#standard-analysis-report')).not.toContainText('DAILY_AVERAGE')
  for (const theme of ['default', 'toss']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    const chart = dialog.getByRole('img', { name: '일별 지출 추이' })
    await expect(chart).toBeVisible()
    const box = await chart.boundingBox()
    expect(box.width).toBeLessThanOrEqual(page.viewportSize().width)
  }
  const popupPromise = page.waitForEvent('popup')
  await dialog.getByRole('button', { name: 'PDF 저장/인쇄' }).click()
  const popup = await popupPromise
  await expect(popup.locator('body')).toContainText('4,900')
  await expect(popup.locator('body')).toContainText('식비 지출')
  await expect(popup.locator('body')).toContainText('일평균 기준')
  await expect(popup.locator('body')).toContainText('일부 해석 미제공')
  await expect(popup.locator('body')).toContainText('2026-12-10')
  await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
})

test('history print loads selected result and legacy result is labelled', async ({ page }) => {
  const modal = await setup(page)
  await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
  const row = modal.locator('.ai-history-item').filter({ hasText: '저장된 보고서' })
  const popupPromise = page.waitForEvent('popup')
  await row.getByRole('button', { name: 'PDF 저장' }).click()
  const popup = await popupPromise
  await expect(popup.locator('body')).toContainText('4,900')
  await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
  await page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' }).getByRole('button', { name: '분석 기록으로 돌아가기' }).click()
  await modal.locator('.ai-history-item').filter({ hasText: '이전 보고서' }).getByRole('button', { name: '내용 보기' }).click()
  await expect(page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })).toContainText('이전 형식 · 품질 미확인')
})

test('pending and statistics-only states do not claim a completed AI interpretation', async ({ page }) => {
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const modal = await setup(page)
  await page.route('**/api/statistics/ai-analysis', async r => {
    await gate
    await r.fulfill({ json: { history: { id: 9, status: 'COMPLETED' }, result: { ...result, standardReport: { ...report, quality: 'STATS_ONLY', qualityReason: '통계만 제공됩니다.', metrics: { totalExpense: 0, expenseCount: 0, dailyAverage: 0 }, trend: [{ date: '2026-12-10', amount: 0 }], categories: [{ label: '분류 없음', amount: 0, sharePercent: null }], findings: [] } } } })
  })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  await expect(modal.getByText('AI 분석 진행 중')).toBeVisible()
  await expect(modal.getByText('아직 AI 분석 결과가 없습니다.')).toHaveCount(0)
  finish()
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog).toContainText('통계만 제공')
  await expect(dialog).not.toContainText('AI 해석 완료')
  await expect(dialog.getByRole('img', { name: '일별 지출 추이' })).toHaveCount(0)
  await expect(dialog).toContainText('반복 지출 후보')
  await expect(dialog).toContainText('정기결제로 확인된 항목은 아닙니다')
  await expect(dialog).toContainText('반복 거래 예시')
  await expect(dialog).not.toContainText('null%')
  await expect(dialog).not.toContainText('-%')
})

test('summary uses custom dates and shows only compact spending evidence', async ({ page }) => {
  const modal = await setup(page)
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  let body
  await page.route('**/api/statistics/ai-analysis', async route => {
    body = route.request().postDataJSON()
    await route.fulfill({ json: { history: { id: 7, status: 'COMPLETED' }, result: {
      ...result, mode: 'PERIOD', periodType: 'CUSTOM',
      standardReport: { ...report, analysisLevel: 'SUMMARY', trend: [], evidence: [report.evidence[0]],
        highlights: { busiestDay: { date: '2026-12-10', amount: 4900 }, largestExpense: report.categories[0] } },
    } } })
  })
  await modal.getByLabel('분석 기간').selectOption('CUSTOM')
  await modal.getByLabel('시작일', { exact: true }).fill('2026-12-07')
  await modal.getByLabel('종료일', { exact: true }).fill('2026-12-10')
  await modal.getByLabel('분석 수준').selectOption('SUMMARY')
  await expect(modal.getByLabel('월 지출 목표 (선택, 원)')).toHaveCount(0)
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog.getByRole('heading', { name: /간단 소비 분석/ })).toBeVisible()
  expect(body).toMatchObject({ mode: 'PERIOD', periodType: 'CUSTOM', analysisLevel: 'SUMMARY', from: '2026-12-07', to: '2026-12-10' })
  expect(body).not.toHaveProperty('monthlyGoalKrw')
  await expect(dialog).toContainText('가장 큰 지출일')
  await expect(dialog).toContainText('다음 행동 하나')
  await expect(dialog).toContainText('집계 기간')
  await expect(dialog.getByRole('img', { name: /^분류별 지출 비중/ })).toBeVisible()
  await expect(dialog.locator('#standard-analysis-report [role=img]')).toHaveCount(1)
  await expect(dialog.getByRole('img', { name: '일별 지출 추이' })).toHaveCount(0)
})

test('deep request validates goal and shows historical coverage, assumptions and earlier recommendations', async ({ page }) => {
  const modal = await setup(page)
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  let body
  const deepResult = {
    ...result, mode: 'PERIOD', periodType: 'DAY',
    standardReport: {
      ...report, analysisLevel: 'DEEP',
      findings: [{ ...report.findings[0], kind: 'RECOMMENDATION', horizon: 'SHORT' }],
      deepContext: {
        windows: [{ months: 3, recordedMonths: 3, averagePerRecordedMonth: 200000 }],
        months: [{ month: '2026-08', expenseCount: 0, amount: null }, { month: '2026-09', expenseCount: 8, amount: 200000 }],
        scenario: { monthlyGoalKrw: 150000, baselineMonthly: 200000, monthlyGap: 50000, quarterlyGap: 150000, annualizedGap: 600000 },
        categoryChanges: [{ label: '식비', recent: 75000, preceding: 30000, change: 45000 }],
        cashFlow: { income: 7000, net: 2100, incomeRemainingPercent: 30 },
        previous: { period: { from: '2026-11-19', to: '2026-11-19' }, previousDailyAverage: 8000, currentDailyAverage: 4900, actions: ['지난번 지출 내역 확인'] },
      },
    },
  }
  const history = { id: 7, status: 'COMPLETED', mode: 'PERIOD', periodType: 'DAY', from: '2026-12-10', to: '2026-12-10' }
  await page.route('**/api/statistics/ai-analysis/history/7', route => route.fulfill({ json: { history, result: deepResult } }))
  await page.route('**/api/statistics/ai-analysis', async route => {
    body = route.request().postDataJSON()
    await route.fulfill({ json: { history, result: deepResult } })
  })
  await modal.getByLabel('분석 기간').selectOption('DAY')
  await modal.getByLabel('분석 수준').selectOption('DEEP')
  const goal = modal.getByLabel('월 지출 목표 (선택, 원)')
  await goal.fill('2.5')
  await expect(modal.getByRole('button', { name: '분석 요청하기', exact: true })).toBeDisabled()
  await goal.fill('150000')
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
  await expect(dialog.getByRole('heading', { name: /심화 소비 분석/ })).toBeVisible()
  expect(body).toMatchObject({ mode: 'PERIOD', periodType: 'DAY', analysisLevel: 'DEEP', monthlyGoalKrw: 150000 })
  await expect(dialog).toContainText('지출 기록 없음')
  await expect(dialog).toContainText('600,000')
  await expect(dialog).toContainText('미래 지출 예측이나 절감 보장이 아닙니다.')
  await expect(dialog).toContainText('지난번 지출 내역 확인')
  await expect(dialog).toContainText('추천 · 단기')
  await expect(dialog).toContainText('장기 분류별 지출 변화')
  await expect(dialog).toContainText('45,000')
  await expect(dialog).toContainText('실제 저축액은 아닙니다.')
  await expect(dialog).toContainText('같은 차이를 3개월 유지한다면')
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    const layout = await dialog.evaluate(el => ({ scroll: el.scrollWidth, visible: el.clientWidth }))
    expect(layout.scroll).toBeLessThanOrEqual(layout.visible + 1)
  }
  const popupPromise = page.waitForEvent('popup')
  await dialog.getByRole('button', { name: 'PDF 저장/인쇄' }).click()
  const popup = await popupPromise
  await expect(popup).toHaveTitle('심화 소비 분석')
  await expect(popup.locator('body')).toContainText('600,000')
  await expect(popup.locator('body')).toContainText('장기 분류별 지출 변화')
  await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
  await popup.close()
  await dialog.getByRole('button', { name: '분석 기록으로 돌아가기' }).click()
  await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
  await modal.locator('.ai-history-item').filter({ hasText: '저장된 보고서' }).getByRole('button', { name: '내용 보기' }).click()
  await expect(dialog).toContainText('월 지출 목표 시나리오')
  await dialog.getByRole('button', { name: '분석 기록으로 돌아가기' }).click()
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await expect(modal.getByLabel('분석 수준')).toHaveValue('DEEP')
  await expect(goal).toHaveValue('150000')
})
