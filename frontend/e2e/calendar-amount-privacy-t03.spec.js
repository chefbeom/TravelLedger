import { expect, test } from '@playwright/test'
import path from 'node:path'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'

const date = '2026-10-22'
const amount = 198765
const sensitive = /198[,\s]?765/

// Optional static build avoids loopback restrictions in sandboxed browser runs.
async function serveStaticBuild(page) {
  if (!process.env.T03_STATIC_BUILD) return
  const root = path.resolve(process.env.T03_STATIC_BUILD)
  await page.route(/^http:\/\/127\.0\.0\.1(?::\d+)?\//, async route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/')) return route.fallback()
    const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`)
    if (!file.startsWith(`${root}${path.sep}`)) return route.fulfill({ status: 404 })
    try { await route.fulfill({ path: file }) } catch { await route.fulfill({ status: 404 }) }
  })
}

async function setPrivacy(page, hide) {
  const control = page.locator('.amount-privacy-control')
  if (!await control.evaluate(el => el.open)) await control.locator('summary').click()
  if (hide) {
    await control.getByLabel('무기한').check()
    await control.getByRole('button', { name: '숨김 적용' }).click()
  } else {
    await control.getByRole('button', { name: '수동 해제' }).click()
  }
  await control.locator('summary').click()
}

async function assertNoAmountInRenderedUi(scope) {
  const leaks = await scope.evaluate((root, patternSource) => {
    const pattern = new RegExp(patternSource)
    return [root, ...root.querySelectorAll('*')].filter(el => {
      const style = getComputedStyle(el), box = el.getBoundingClientRect()
      if (style.visibility === 'hidden' || style.display === 'none' || !box.width || !box.height) return false
      return [...el.childNodes].some(node => node.nodeType === Node.TEXT_NODE && pattern.test(node.textContent || '')) ||
        ['aria-label', 'title', 'value', 'placeholder'].some(name => pattern.test(el.getAttribute(name) || '')) ||
        (el.matches('input, textarea') && pattern.test(el.value || ''))
    }).map(el => ({ tag: el.tagName, class: String(el.className), text: (el.textContent || '').slice(0, 100), aria: el.getAttribute('aria-label'), title: el.getAttribute('title') }))
  }, sensitive.source)
  expect(leaks, JSON.stringify(leaks, null, 2)).toEqual([])
}

test('calendar, aggregates, chart and transaction sheet hide and restore saved amounts', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  const saved = calendarSettings()
  saved.widgets[4].monthlyExpenseTarget = 500000
  const entry = { id: 7, entryDate: date, entryTime: '12:30', entryType: 'EXPENSE', amount, title: '검증 거래 198,765원', memo: '메모 198,765원', categoryGroupId: 101, categoryDetailId: 102, paymentMethodId: 103 }
  await serveStaticBuild(page)
  const state = await mockPersonalization(page, { saved, entries: [entry], entryOverrides: entry, dashboardCalendar: [{ date, income: 0, expense: amount, entryCount: 1 }] })
  const calendar = page.locator('.ledger-calendar')
  const day = calendar.locator(`[data-date="${date}"]`)
  const total = calendar.locator('[data-kind="expense"] dd')
  const aggregate = page.locator('.household-aggregate-panel')
  const chart = page.locator('[data-aggregate-index="3"]')
  await expect(day).toHaveAttribute('aria-label', /198,765/)
  await expect(total).toHaveAttribute('aria-label', '198,765원')
  await expect(aggregate).toContainText('198,765')
  await chart.getByRole('button', { name: /상세 보기/ }).click()
  await expect(page.getByRole('dialog', { name: '누적 그래프 상세 보기' })).toContainText('198,765')
  await page.getByRole('dialog', { name: '누적 그래프 상세 보기' }).getByRole('button', { name: '닫기', exact: true }).click()
  await setPrivacy(page, true)
  await expect(page.getByRole('dialog', { name: '누적 그래프 상세 보기' })).toHaveCount(0)
  await expect(day).not.toHaveAttribute('aria-label', /198,765/)
  await expect(day).not.toHaveAttribute('title', /198,765/)
  await expect(total).toHaveAttribute('aria-label', '금액 숨김')
  await expect(calendar).toContainText('•••')
  await expect(chart.locator('svg, .household-aggregate-chart-preview-button')).toHaveCount(0)
  await assertNoAmountInRenderedUi(calendar)
  await assertNoAmountInRenderedUi(aggregate)
  await page.getByRole('button', { name: '거래 시트 열기', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: /거래 시트/ })
  await expect(sheet).toBeVisible()
  await expect(sheet).toContainText('•••')
  await assertNoAmountInRenderedUi(sheet)
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  await setPrivacy(page, false)
  await page.getByRole('button', { name: '거래 시트 열기', exact: true }).click()
  await expect(sheet).toContainText('198,765')
  await sheet.getByRole('button', { name: '닫기', exact: true }).click()
  await expect(total).toHaveAttribute('aria-label', '198,765원')
  await expect(day).toHaveAttribute('title', /198,765/)
  await expect(aggregate).toContainText('198,765')
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('direct entry remains available while amounts are hidden', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  await serveStaticBuild(page)
  const state = await mockPersonalization(page, { dashboardCalendar: [{ date, income: 0, expense: amount, entryCount: 1 }], entryOverrides: { amount } })
  await setPrivacy(page, true)
  const form = page.locator('.household-entry-panel')
  const title = form.getByLabel('거래 제목')
  const input = form.locator('#quick-entry-won-amount')
  await title.fill('숨김 중 직접 입력')
  await input.fill('12345')
  await expect(title).toHaveValue('숨김 중 직접 입력')
  await expect(input).toHaveValue(/12,?345/)
  await setPrivacy(page, false)
  await expect(title).toHaveValue('숨김 중 직접 입력')
  await expect(input).toHaveValue(/12,?345/)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('hiding in another tab removes an already open chart', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  await serveStaticBuild(page)
  const entry = { id: 7, entryDate: date, entryType: 'EXPENSE', amount, title: '검증 거래', categoryGroupId: 101, paymentMethodId: 103 }
  await mockPersonalization(page, { entries: [entry], entryOverrides: entry, dashboardCalendar: [{ date, income: 0, expense: amount, entryCount: 1 }] })
  await page.locator('[data-aggregate-index="3"]').getByRole('button', { name: /상세 보기/ }).click()
  const modal = page.getByRole('dialog', { name: '누적 그래프 상세 보기' })
  await expect(modal).toContainText('198,765')
  const popupPromise = page.waitForEvent('popup')
  await page.evaluate(() => window.open('about:blank', '_blank'))
  const popup = await popupPromise
  await popup.evaluate(() => localStorage.setItem('calen-amount-privacy:v1', JSON.stringify({ hidden: true, expiresAt: null })))
  await expect(modal).toHaveCount(0)
  await assertNoAmountInRenderedUi(page.locator('.household-aggregate-panel'))
  await popup.close()
})

test('new direct-entry draft survives hide and restore without saving', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-22T03:00:00Z'))
  await serveStaticBuild(page)
  const state = await mockPersonalization(page, { dashboardCalendar: [{ date, income: 0, expense: amount, entryCount: 1 }], entryOverrides: { amount } })
  const form = page.locator('.household-entry-panel')
  const title = form.getByLabel('거래 제목')
  const input = form.locator('#quick-entry-won-amount')
  await title.fill('직접 입력 초안')
  await input.fill('12345')
  await setPrivacy(page, true)
  await setPrivacy(page, false)
  await expect(title).toHaveValue('직접 입력 초안')
  await expect(input).toHaveValue(/12,?345/)
  await setPrivacy(page, true)
  await setPrivacy(page, false)
  await expect(title).toHaveValue('직접 입력 초안')
  await expect(input).toHaveValue(/12,?345/)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})
