import { test, expect } from '@playwright/test'

const key = 'calen-amount-privacy:v1'
const entry = { id: 1, entryDate: '2026-11-10', entryType: 'EXPENSE', amount: 198765, title: '독립 QA 거래', memo: '자유 메모 198,765원', categoryGroupId: 11, categoryGroupName: '취미', categoryDetailId: 12, categoryDetailName: '구독', paymentMethodId: 21, paymentMethodName: '테스트 카드' }
const sensitive = /198,?765/

async function setup(page, state) {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.hostname !== '127.0.0.1') return route.abort()
    if (url.pathname.startsWith('/api/')) {
      const p = url.pathname
      let json = []
      if (p === '/api/auth/me') json = { id: 1, loginId: 'qa', displayName: 'QA', active: true, admin: false }
      else if (p === '/api/auth/csrf') json = { token: 'fixture' }
      else if (p.startsWith('/api/categories')) json = [{ id: 11, name: '취미', entryType: 'EXPENSE', active: true, details: [{ id: 12, name: '구독', active: true }] }]
      else if (p.startsWith('/api/payment-methods')) json = [{ id: 21, name: '테스트 카드', active: true }]
      else if (p === '/api/entries/date-range') json = { earliestDate: '2026-11-01', latestDate: '2026-11-30', minDate: '2026-11-01', maxDate: '2026-11-30' }
      else if (p === '/api/entries/search') json = { content: [entry], page: 0, totalPages: 1, totalElements: 1, summary: { income: 0, expense: entry.amount, balance: -entry.amount, count: 1 } }
      else if (p === '/api/entries') json = [entry]
      else if (p === '/api/dashboard') json = { anchorDate: '2026-11-10', recentEntries: [entry], quickStats: [], calendar: [], expenseBreakdown: [], paymentBreakdown: [], monthlyComparison: [] }
      else if (p === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
      if (!['GET', 'HEAD'].includes(route.request().method())) state.writes.push({ path: p, body: route.request().postData() })
      return route.fulfill({ json })
    }
    return route.continue()
  })
}

async function search(page) {
  await page.goto('/#household')
  await page.getByRole('button', { name: '검색', exact: true }).first().click()
  const section = page.getByRole('heading', { name: '검색', exact: true }).locator('xpath=ancestor::section[1]')
  await section.getByLabel('키워드', { exact: true }).fill('독립 QA')
  await section.getByRole('button', { name: '검색', exact: true }).click()
  return section
}

async function expectNoVisibleLeak(page) {
  const leaks = await page.locator('body').evaluate((body, source) => {
    const pattern = new RegExp(source)
    return [...body.querySelectorAll('*')].filter(el => {
      const style = getComputedStyle(el), box = el.getBoundingClientRect()
      if (style.visibility === 'hidden' || style.display === 'none' || !box.width || !box.height) return false
      return [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && pattern.test(n.textContent || '')) || ['title', 'aria-label', 'value', 'placeholder'].some(a => pattern.test(el.getAttribute(a) || '')) || (el.matches('input,textarea') && pattern.test(el.value || ''))
    }).map(el => ({ tag: el.tagName, className: String(el.className), text: (el.innerText || '').slice(0, 180), title: el.getAttribute('title'), aria: el.getAttribute('aria-label') })).slice(0, 20)
  }, sensitive.source)
  expect(leaks, JSON.stringify(leaks, null, 2)).toEqual([])
}

test('search hides saved amount and free memo including accessible attributes; reload preserves state and original', async ({ page }) => {
  const state = { writes: [] }
  await setup(page, state)
  let section = await search(page)
  await expect(section).toContainText('198,765')
  await page.evaluate(({ key }) => localStorage.setItem(key, JSON.stringify({ hidden: true, expiresAt: null })), { key })
  await page.reload()
  section = await search(page)
  await expectNoVisibleLeak(page)
  await page.evaluate(({ key }) => localStorage.setItem(key, JSON.stringify({ hidden: false, expiresAt: null })), { key })
  await page.reload()
  section = await search(page)
  await expect(section).toContainText('198,765')
  expect(state.writes.filter(w => w.path === '/api/entries')).toEqual([])
  expect(entry.memo).toBe('자유 메모 198,765원')
})

test('timed hidden state survives reload and reveals the original after expiry', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-10T12:00:00Z') })
  await setup(page, { writes: [] })
  await page.goto('/#household')
  await page.evaluate(({ key }) => localStorage.setItem(key, JSON.stringify({ hidden: true, expiresAt: Date.now() + 3600000 })), { key })
  await page.reload()
  let section = await search(page)
  await expectNoVisibleLeak(page)
  await page.clock.fastForward(3600001)
  await expect(section).toContainText('198,765')
  await page.reload()
  section = await search(page)
  await expect(section).toContainText('198,765')
})
