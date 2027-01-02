import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'
import { setTheme } from './fixtures/screenMode.js'

test('ledger pages share the reference design while recurring controls remain usable', async ({ page }, info) => {
  const mobile = info.project.name === 'chromium-mobile'
  await page.setViewportSize({ width: mobile ? 390 : 1440, height: mobile ? 844 : 1000 })
  const state = await mockPersonalization(page)
  await page.route('**/api/recurring-ledger/rules', route => route.fulfill({ json: [
    { id: 1, title: '테스트 구독', entryType: 'EXPENSE', amount: 4900, mode: 'CONFIRM',
      active: true, startDate: '2026-10-01', dayOfMonth: 20, nextDueDate: '2026-10-20',
      scheduleType: 'MONTHLY_DATE', monthInterval: 1, categoryGroupId: 101, paymentMethodId: 103 },
  ] }))
  await page.route('**/api/recurring-ledger/occurrences/pending', route => route.fulfill({ json: [] }))
  await page.route('**/api/record-shares?*', route => route.fulfill({ json: { items: [], totalElements: 0, totalPages: 0 } }))
  await page.route('**/api/record-shares/groups', route => route.fulfill({ json: [] }))
  await setTheme(page, 'toss')
  await page.getByRole('button', { name: '정기결제', exact: true }).click()
  const recurring = page.getByTestId('recurring-ledger-workspace')
  const form = page.getByTestId('recurring-ledger-form')
  const list = recurring.locator('.recurring-ledger-list--compact')
  await expect(form.getByRole('radio', { name: '지출', exact: true })).toBeChecked()
  await expect(list).toContainText('테스트 구독')
  await expect(list).toContainText('₩4,900')
  await expect(list).toContainText('확인 후 등록')
  await expect(recurring.getByTestId('recurring-rule-totals')).toContainText('1건')
  await form.getByRole('radio', { name: '수입', exact: true }).check()
  await expect(form.getByLabel('결제수단', { exact: true })).toHaveCount(0)
  await form.getByRole('radio', { name: '지출', exact: true }).check()
  await list.getByRole('button', { name: '수정', exact: true }).click()
  await expect(form.getByLabel('금액', { exact: true })).toHaveValue('4900')
  await form.getByRole('button', { name: '취소', exact: true }).click()

  for (const width of mobile ? [320, 390] : [1024, 1440]) {
    await page.setViewportSize({ width, height: mobile ? 844 : 1000 })
    const overflow = await recurring.evaluate(el => Math.max(0, el.scrollWidth - el.clientWidth))
    expect(overflow).toBeLessThanOrEqual(1)
    const dateInput = form.getByLabel('시작일', { exact: true })
    await expect.poll(() => dateInput.evaluate(element => element.getBoundingClientRect().width)).toBeGreaterThan(150)
  }
  await recurring.screenshot({ path: info.outputPath('recurring-dark.png') })
  for (const [label, expected] of [
    ['기록 공유', '가계부 기록 공유'], ['여행 가계부', '여행 가계부'],
    ['가계부 분석', '가계부 분석'], ['검색', '검색'], ['휴지통', '휴지통'],
    ['분류 관리', '분류 관리'],
  ]) {
    await page.locator('.household-primary-tabs').getByRole('button', { name: label, exact: true }).click()
    await expect(page.locator('.household-workspace')).toContainText(expected)
    await expect(page.locator('.household-workspace .panel').first()).toHaveCSS('border-radius', '14px')
  }
  await page.locator('.household-primary-tabs').getByRole('button', { name: 'Data', exact: true }).click()
  await page.getByRole('button', { name: '엑셀 가져오기', exact: true }).click()
  await expect(page.locator('.ledger-import-panel')).toBeVisible()
  await expect(page.locator('.ledger-import-panel')).toHaveCSS('border-radius', '14px')
  expect(state.errors).toEqual([])
})
