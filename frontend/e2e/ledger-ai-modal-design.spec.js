import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'
import { expectTextContrast } from './fixtures/contrast.js'

test('AI ledger analysis retains navigation and input controls in both themes', async ({ page }, info) => {
  const state = await mockPersonalization(page)
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: true, provider: 'fixture', model: 'fixture' } }))
  await page.route('**/api/statistics/ai-analysis/history?*', route => route.fulfill({ json: { content: [], totalElements: 0, totalPages: 0, page: 0 } }))
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리', exact: true })
  await expect(modal).toBeVisible()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'toss' })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await expect(modal.getByRole('button', { name: '분석 요청하기', exact: true })).toBeVisible()
  await expect(modal.getByRole('button', { name: '분석 요청하기', exact: true })).toHaveCSS('color', 'rgb(16, 38, 26)')
  await expectTextContrast(modal.getByRole('button', { name: '분석 요청하기', exact: true }))
  await expectTextContrast(modal.locator('.ledger-ai-modal__nav-button.is-active'))
  await expect(modal.locator('.ledger-ai-modal__nav-button.is-active')).toHaveCSS('border-bottom-color', 'rgb(130, 221, 164)')
  await modal.screenshot({ path: info.outputPath('ledger-ai-dark.png') })
  await modal.getByRole('button', { name: '분석 기록 확인', exact: true }).click()
  await expect(modal.getByText('저장된 AI 분석 기록이 없습니다.', { exact: true })).toBeVisible()
  await modal.getByRole('button', { name: '분석 초점 정하기', exact: true }).click()
  await expect(modal.getByText('분석 요청 초점 사용', { exact: true })).toBeVisible()
  await page.evaluate(() => { document.documentElement.dataset.theme = 'default' })
  await expect(modal.locator('.ledger-ai-focus-editor')).toHaveCSS('border-radius', '12px')
  await expectTextContrast(modal.locator('.ledger-ai-modal__nav-button.is-active'))
  await modal.screenshot({ path: info.outputPath('ledger-ai-focus-light.png') })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await expectTextContrast(modal.getByRole('button', { name: '분석 요청하기', exact: true }))
  await modal.screenshot({ path: info.outputPath('ledger-ai-light.png') })
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  expect(state.errors).toEqual([])
})

test('analysis elapsed time advances, survives closing the modal, and resets after failure', async ({ page }) => {
  const state = await mockPersonalization(page)
  let finishAnalysis
  let finishLatest
  const analysisGate = new Promise(resolve => { finishAnalysis = resolve })
  const latestGate = new Promise(resolve => { finishLatest = resolve })
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/latest', async route => {
    await latestGate
    await route.fulfill({ json: {} })
  })
  await page.route('**/api/statistics/ai-analysis', async route => {
    await analysisGate
    await route.fulfill({ status: 503, json: { message: '테스트 분석 실패' } })
  })
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리', exact: true })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  const timer = modal.locator('.ai-progress-card time')
  await expect(timer).toHaveText('경과 00:00')
  await expect(modal.getByRole('progressbar', { name: 'AI 분석 진행 중' })).not.toHaveAttribute('aria-valuenow')
  await expect(timer).not.toHaveText('경과 00:00', { timeout: 5000 })
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await expect(timer).not.toHaveText('경과 00:00')
  finishAnalysis()
  await expect(modal.getByText('테스트 분석 실패')).toBeVisible()
  await expect(modal.locator('.ai-progress-card')).toHaveCount(0)
  await modal.getByRole('button', { name: '기존 결과 불러오기', exact: true }).click()
  await expect(modal.getByText('기존 분석 결과 불러오는 중')).toBeVisible()
  await expect(timer).toHaveText('경과 00:00')
  finishLatest()
  await expect(modal.locator('.ai-progress-card')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('successful analysis stops the timer and presents its result', async ({ page }) => {
  const state = await mockPersonalization(page)
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/history?*', route => route.fulfill({ json: { content: [], totalElements: 0, totalPages: 0, page: 0 } }))
  await page.route('**/api/statistics/ai-analysis', async route => {
    await gate
    await route.fulfill({ json: { history: { id: 1, status: 'COMPLETED' }, result: { historyId: 1, mode: 'PERIOD', from: '2026-01-01', to: '2026-01-31', totalExpense: 100, averageDailyExpense: 3, summary: '검증용 분석 결과' } } })
  })
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리', exact: true })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  await modal.getByRole('button', { name: '분석 요청하기', exact: true }).click()
  await expect(modal.locator('.ai-progress-card time')).not.toHaveText('경과 00:00', { timeout: 5000 })
  finish()
  await expect(page.locator('.ai-progress-card')).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'AI 소비 분석 상세 결과' }).getByText('검증용 분석 결과')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('unconfigured analysis displays a readable warning in both themes', async ({ page }) => {
  await mockPersonalization(page)
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: false } }))
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await page.getByRole('button', { name: 'AI 분석', exact: true }).click()
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리' })
  await modal.getByRole('button', { name: 'AI 분석하기', exact: true }).click()
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    const status = modal.locator('.ai-analysis-status')
    await expect(status).toContainText('설정 필요')
    await expect(status).toHaveCSS('background-color', theme === 'toss' ? 'rgb(55, 42, 22)' : 'rgb(255, 241, 220)')
    await expectTextContrast(status.locator('strong'))
    await expect(modal.getByRole('button', { name: '분석 요청하기' })).toBeDisabled()
  }
})

// Hold back the lazily loaded statistics screen so a press can arrive before it exists.
async function delayStatisticsScreen(page) {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const held = []
  await page.route(/\/StatisticsWorkspace[-.][^/]*$/, async route => {
    held.push(route.request().url())
    await gate
    await route.fallback()
  })
  return { release, held }
}

async function openAnalysisBeforeScreenLoads(page) {
  const state = await mockPersonalization(page)
  const screen = await delayStatisticsScreen(page)
  await page.route('**/api/statistics/ai-analysis/status', route => route.fulfill({ json: { configured: true } }))
  await page.route('**/api/statistics/ai-analysis/history?*', route => route.fulfill({ json: { content: [], totalElements: 0, totalPages: 0, page: 0 } }))
  const analysisMenu = page.getByRole('button', { name: '가계부 분석', exact: true })
  const calendarMenu = page.getByRole('button', { name: '달력 가계부', exact: true })
  const aiTab = page.getByRole('button', { name: 'AI 분석', exact: true })
  const modal = page.getByRole('dialog', { name: 'AI 분석 및 기록 관리', exact: true })
  const launch = page.getByRole('button', { name: 'AI 분석 열기', exact: true })
  await analysisMenu.click()
  await aiTab.click()
  await expect(aiTab).toHaveClass(/button--primary/)
  await expect.poll(() => screen.held.length).toBeGreaterThan(0)
  await expect(launch).toHaveCount(0)
  await expect(modal).toHaveCount(0)
  return { state, screen, analysisMenu, calendarMenu, aiTab, modal, launch }
}

test('AI analysis pressed before the statistics screen loads opens the dialog once', async ({ page }) => {
  const { state, screen, analysisMenu, calendarMenu, aiTab, modal, launch } = await openAnalysisBeforeScreenLoads(page)
  screen.release()
  await expect(modal).toBeVisible()
  await modal.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(modal).toHaveCount(0)

  // Coming back only restores the remembered tab; it is not a new request.
  await calendarMenu.click()
  await expect(launch).toHaveCount(0)
  await analysisMenu.click()
  await expect(aiTab).toHaveClass(/button--primary/)
  await expect(launch).toBeVisible()
  await expect(modal).toHaveCount(0)

  await aiTab.click()
  await expect(modal).toBeVisible()
  expect(state.errors).toEqual([])
})

test('leaving AI analysis before the statistics screen loads drops the pending dialog', async ({ page }) => {
  const { state, screen, analysisMenu, calendarMenu, aiTab, modal, launch } = await openAnalysisBeforeScreenLoads(page)
  await page.getByRole('button', { name: '통계 요약', exact: true }).click()
  await calendarMenu.click()
  await analysisMenu.click()
  await aiTab.click()
  await calendarMenu.click()
  screen.release()
  await analysisMenu.click()
  await expect(aiTab).toHaveClass(/button--primary/)
  await expect(launch).toBeVisible()
  await expect(modal).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('an early AI analysis press stays covered while amounts are hidden', async ({ page }) => {
  const setHidden = hidden => page.evaluate(value => {
    const key = 'calen-amount-privacy:v1'
    localStorage.setItem(key, JSON.stringify({ hidden: value, expiresAt: null }))
    window.dispatchEvent(new StorageEvent('storage', { key }))
  }, hidden)
  const { state, screen, modal } = await openAnalysisBeforeScreenLoads(page)
  await setHidden(true)
  screen.release()
  await expect(page.getByText('금액 숨김 중에는 분석을 표시하지 않습니다.', { exact: true })).toBeVisible()
  await expect(modal).toHaveCount(0)
  await setHidden(false)
  await expect(modal).toBeVisible()
  expect(state.errors).toEqual([])
})
