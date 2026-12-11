import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

const fixturePath = process.env.CALEN_TEST_REPORT_TIERS_FIXTURE
const output = process.env.CALEN_TEST_REPORT_TIERS_PDF_DIR
const pdfSuffix = process.env.CALEN_TEST_REPORT_TIERS_PDF_SUFFIX || 'tier-verification'
const types = { SUMMARY: 'summary', STANDARD: 'standard', DEEP: 'deep' }
const names = { SUMMARY: '간단', STANDARD: '일반', DEEP: '심화' }

for (const [tier, fileKey] of Object.entries(types)) {
  test(`annual ${tier} report prints the backend snapshot without duplication or missing evidence`, async ({ page }, info) => {
    test.skip(!fixturePath, 'Requires the backend-generated annual tier fixture')
    const result = JSON.parse(await readFile(fixturePath, 'utf8'))[tier]
    const { standardReport: report } = result
    const history = { id: result.historyId, title: `연간 ${names[tier]} 분석`, status: 'COMPLETED', mode: 'PERIOD', periodType: 'YEAR', from: result.from, to: result.to }
    await mockPersonalization(page)
    await page.context().addInitScript(() => { window.print = () => { window.__printCalled = true } })
    await page.route('**/api/statistics/ai-analysis/status', r => r.fulfill({ json: { configured: true } }))
    await page.route('**/api/statistics/ai-analysis/history?*', r => r.fulfill({ json: { content: [history], totalPages: 1, totalElements: 1, page: 0 } }))
    await page.route(`**/api/statistics/ai-analysis/history/${history.id}`, r => r.fulfill({ json: { history, result } }))
    await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
    await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
    const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
    await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
    const popupPending = page.waitForEvent('popup')
    await modal.getByRole('button', { name: 'PDF 저장', exact: true }).click()
    const popup = await popupPending
    const main = popup.locator('#standard-analysis-report')
    await expect(main).toContainText(`${names[tier]} 소비 분석`)
    await expect(main).toContainText('실제 사용자 거래나 AI 호출 결과가 아닙니다.')
    await expect(main).toContainText(new Intl.NumberFormat('ko-KR').format(report.metrics.totalExpense))
    if (tier === 'SUMMARY') {
      await expect(main.getByRole('img')).toHaveCount(1)
      await expect(main.locator('.report-bar-row')).toHaveCount(4)
      await expect(main).toContainText('그 외 분류')
      await expect(main).toContainText('비교 2025-01-01 ~ 2025-12-10')
      await expect(main).toContainText('최대 단건 같은 날')
      await expect(main.locator('.summary-report-reading')).toContainText('건수 영향 +₩2,195,716.77, 건당 금액 영향 +₩1,244,580.23')
      await expect(main.locator('.summary-report-highlights')).toContainText('₩4,740,300')
      await expect(main.locator('.summary-report-highlights')).toContainText('₩2,090,297')
      await expect(main.getByRole('heading', { name: '다음 행동 하나' })).toHaveCount(1)
      await expect(main.locator('.deep-appendix, .tier-findings')).toHaveCount(0)
    } else if (tier === 'STANDARD') {
      await expect(main.getByRole('img')).toHaveCount(3)
      await expect(main.locator('.general-chart-reading')).toHaveCount(3)
      await expect(main.locator('.general-monthly-chart')).toContainText('2026-12-01 ~ 2026-12-10')
      await expect(main.locator('.general-monthly-chart')).toContainText('중앙값')
      await expect(main.locator('.general-category-section')).toContainText('건수로 다시 보기')
      await expect(main.locator('.general-peak-section')).toContainText('이 날들을 제외한 지출')
      await expect(main.locator('.general-peak-list')).toContainText('2026-06-07')
      await expect(main.locator('.deep-appendix')).toHaveCount(0)
    } else {
      const link = main.getByRole('link', { name: '상위 거래 바로 확인' })
      await expect(link).toHaveAttribute('href', '#deep-evidence-annual-focus')
      await link.click()
      await expect.poll(() => popup.evaluate(() => location.hash)).toBe('#deep-evidence-annual-focus')
      const refs = main.locator('#deep-evidence-annual-focus a')
      await expect(refs).toHaveCount(3)
      for (const ref of await refs.all()) await expect(main.locator(await ref.getAttribute('href'))).toHaveCount(1)
      const dangling = await main.evaluate(root => [...root.querySelectorAll('a[href^="#deep-"]')]
        .filter(a => !document.getElementById(a.hash.slice(1))).map(a => a.hash))
      expect(dangling).toEqual([])
      const count = report.transactionAppendix.periods.reduce((n, period) => n + period.rows.length, 0)
      await expect(main.locator('.deep-transaction-table tbody tr')).toHaveCount(count)
      await expect(main).toContainText('150,000.25원')
      await expect(main).not.toContainText('fixture-private-memo')
      await expect(main.locator('.annual-overview')).toContainText('이 분류를 제외한 나머지 순변화')
      await expect(main.locator('.annual-chart-reading')).toContainText('공통 기록')
      await expect(main.locator('.annual-chart-reading a')).toHaveAttribute('href', /^#deep-evidence-annual-quarter-/)
    }
    const dialog = page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' })
    await expect(dialog.locator('#standard-analysis-report')).toBeVisible()
    if (tier === 'DEEP') {
      const route = await page.evaluate(() => location.hash)
      await dialog.getByRole('link', { name: '상위 거래 바로 확인' }).click()
      await expect(dialog.locator('#deep-evidence-annual-focus')).toBeFocused()
      expect(await page.evaluate(() => location.hash)).toBe(route)
    }
    const box = await dialog.evaluate(el => ({ scroll: el.scrollWidth, width: el.clientWidth }))
    expect(box.scroll).toBeLessThanOrEqual(box.width + 1)
    await expect.poll(() => popup.evaluate(() => window.__printCalled)).toBe(true)
    if (output && info.project.name === 'chromium-desktop') {
      await popup.evaluate(() => { history.replaceState(null, '', location.href.split('#')[0]); window.scrollTo(0, 0) })
      await popup.pdf({ path: join(output, `calen-annual-${fileKey}-2026-${pdfSuffix}.pdf`),
        preferCSSPageSize: true, printBackground: true, displayHeaderFooter: false })
    }
  })
}
