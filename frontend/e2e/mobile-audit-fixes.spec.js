import { expect, test } from '@playwright/test'
import { calendarSettings } from './fixtures/calendarPersonalization.js'
import { expectTextContrast } from './fixtures/contrast.js'

const PHONES = [[360, 800], [390, 844], [844, 390]]
const PRIVACY_KEY = 'calen-amount-privacy:v1'
const PET_KEY = 'calen-pet-companion:v1'
const entries = Array.from({ length: 8 }, (_, i) => ({
  id: 100 + i, entryDate: `2026-10-${String(3 + i * 2).padStart(2, '0')}`, entryTime: '13:07', title: `점검용 거래 ${i}`, memo: '메모', amount: 12000 + i, entryType: 'EXPENSE',
  categoryGroupId: 101, categoryGroupName: '식비', categoryDetailId: 102, categoryDetailName: '외식', paymentMethodId: 103, paymentMethodName: '점검용 카드',
}))
const calendar = Array.from({ length: 31 }, (_, i) => ({ date: `2026-10-${String(i + 1).padStart(2, '0')}`, income: i % 5 ? 0 : 1234567, expense: i % 3 ? 12300 : 987654, entryCount: 2 }))
const server = { presetKey: 'existing', title: '기존 서버', provider: 'openai', model: 'model-a', baseUrl: 'https://old.example.test', chatPath: '/v1/chat/completions', modelsPath: '/v1/models', temperature: .2, maxTokens: 4096, apiKeyConfigured: true }
const features = { ledger: ['ledgerAnalysis', 'aiServer'], image: ['imageAnalysis', 'imageAiServer'], excel: ['excelImport', 'excelAiServer'], diary: ['diaryAssist', 'diaryAiServer'], 'diary-intense': ['diaryAssistIntense', 'diaryIntenseAiServer'] }
function opsControl() {
  const ai = { enabled: true, provider: 'openai', model: 'model-a', allowedProviderHosts: 'localhost', enforceProviderUrlAllowlist: true, connectTimeoutSeconds: 3, readTimeoutSeconds: 300, routingConfigured: true, candidateServers: [server], featureConnections: { ledger: 'existing' }, featureModels: {}, featureEnabled: { ledger: true } }
  const out = { ai, dataServer: {} }
  for (const [key, [connection, status]] of Object.entries(features)) {
    ai[connection] = { enabled: key === 'ledger', configured: key === 'ledger', provider: 'openai', model: 'model-a', baseUrl: server.baseUrl, statusMessage: '' }
    out[status] = { reachable: false, baseUrl: '', message: '', models: [] }
  }
  return out
}

async function open(page, hash, { size = [390, 844], theme = 'default', signedIn = true, hidden = false } = {}) {
  await page.goto('about:blank') // a second call starts a fresh page instead of only changing the hash
  await page.setViewportSize({ width: size[0], height: size[1] })
  await page.clock.setFixedTime(new Date('2026-10-22T12:00:00+09:00'))
  await page.addInitScript(({ theme, hidden, PRIVACY_KEY, PET_KEY }) => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('calen-theme-mode', theme)
    localStorage.setItem(PET_KEY, JSON.stringify({ autoWalk: false, showSpeech: false }))
    if (hidden) localStorage.setItem(PRIVACY_KEY, JSON.stringify({ hidden: true, expiresAt: null }))
  }, { theme, hidden, PRIVACY_KEY, PET_KEY })
  const settings = calendarSettings()
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/me' && !signedIn) return route.fulfill({ status: 401, json: {} })
    const fixed = {
      '/api/auth/me': { id: 2, loginId: 'fixture', displayName: '점검용', active: true, admin: true },
      '/api/auth/csrf': { token: 'fixture' },
      '/api/auth/registration-options': { publicRegistrationEnabled: true, socialLoginProviders: [] },
      '/api/admin/access/status': { verified: true },
      '/api/admin/dashboard': { summary: {}, users: [], blockedIps: [], recentInvites: [], recentLoginLogs: [] },
      '/api/admin/registration-policy': { publicRegistrationEnabled: false },
      '/api/admin/login-map-preview': { enabled: false },
      '/api/admin/login-audit-logs': { content: [], page: 0, totalPages: 0 },
      '/api/admin/ops-control': opsControl(),
      '/api/categories': [{ id: 101, name: '식비', entryType: 'EXPENSE', active: true, details: [{ id: 102, name: '외식', active: true }] }],
      '/api/payment-methods': [{ id: 103, name: '점검용 카드', active: true }],
      '/api/entries/date-range': { minDate: '2026-10-01', maxDate: '2026-10-31' },
      '/api/entries': entries,
      '/api/dashboard': { anchorDate: '2026-10-22', quickStats: [], calendar, expenseBreakdown: [], paymentBreakdown: [], monthlyComparison: [], recentEntries: entries },
      '/api/account/preferences/household-aggregates': { widgets: settings.widgets },
      '/api/account/preferences/household-personalization': settings,
      '/api/account/profile': { id: 2, loginId: 'fixture', displayName: '점검용', localLoginEnabled: true },
      '/api/record-shares/counts': { ledger: 2, travel: 0 },
      '/api/integrated-calendar/summary/ledger': calendar.map(day => ({ ...day, rowCount: 2, transactionCount: 2 })),
      '/api/integrated-calendar/summary/travel': { periods: [], routes: [], records: [] },
      '/api/integrated-calendar/undated': { places: { items: [], page: 0, size: 30, total: 0 }, trips: { items: [], page: 0, size: 30, total: 0 } },
    }[path]
    let json = fixed ?? []
    if (path.startsWith('/api/integrated-calendar/shared')) json = { page: 0, totalPages: 0, items: [] }
    else if (path.startsWith('/api/account/preferences/layout-settings/')) json = { scope: path.split('/').at(-1), version: 1, payload: null }
    else if (path.endsWith('/image-analysis/history/review-summary')) json = { requests: [{ analysisId: 1, entryCount: 3, approvedEntryIndexes: [] }, { analysisId: 2, entryCount: 1, approvedEntryIndexes: [] }] }
    else if (path.endsWith('/image-analysis/history')) json = { content: [], number: 0, totalPages: 1, totalElements: 0 }
    return route.fulfill({ json })
  })
  await page.goto(`/#${hash}`)
}

const button = (root, name) => root.getByRole('button', { name, exact: true })
const control = page => page.locator('.amount-privacy-control')
const html = page => page.locator('html')
const topBar = page => page.locator('.main-shell > .topbar')

async function openLedger(page, options) {
  await open(page, 'household', options)
  await expect(page.locator('.palette-dashboard')).toBeVisible()
}
async function openLedgerCalendar(page, options) {
  await openLedger(page, options)
  await button(page, '달력 가계부').click()
  await expect(page.locator('.ledger-calendar__day').first()).toBeVisible()
}
async function openReceiptDialog(page, options) {
  await openLedgerCalendar(page, options)
  await button(page, '영수증·거래내역 인식').first().click()
  const dialog = page.locator('#receipt-analysis-dialog')
  await expect(dialog).toBeVisible()
  return dialog
}
async function openAdminDialog(page, title, selector) {
  await button(page, '관리자').click()
  await button(page.locator('.admin-command-card', { hasText: title }), '열기').click()
  const dialog = page.locator(selector)
  await expect(dialog).toBeVisible()
  return dialog
}

// Everything a finger can press, by its label when it has one. The map credit is a legal notice, not a control.
const smallTargets = page => page.evaluate(() => [...document.querySelectorAll('button, a[href], summary, select, input, [role="tab"]')]
  .filter(element => !element.closest('.leaflet-control-attribution') && !['file', 'hidden'].includes(element.type) && element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
  .map(element => {
    const box = (['checkbox', 'radio'].includes(element.type) && element.closest('label') || element).getBoundingClientRect()
    return box.width > 1 && (box.width < 43.5 || box.height < 43.5) ? `${Math.round(box.width)}x${Math.round(box.height)} ${element.className} ${(element.innerText || element.ariaLabel || '').slice(0, 20)}` : ''
  }).filter(Boolean))
const smallTexts = page => page.evaluate(() => {
  const found = new Set(), walker = document.createTreeWalker(document.querySelector('.app-shell'), NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const element = walker.currentNode.parentElement, box = element.getBoundingClientRect()
    if (walker.currentNode.textContent.trim() && element.tagName !== 'OPTION' && box.width > 1 && box.height > 1 && parseFloat(getComputedStyle(element).fontSize) < 12) found.add(`${getComputedStyle(element).fontSize} ${element.className} ${element.textContent.trim().slice(0, 20)}`)
  }
  return [...found]
})
const zoomingFields = page => page.evaluate(() => [...document.querySelectorAll('input, select, textarea')]
  .filter(field => !['checkbox', 'radio', 'range', 'file', 'color', 'hidden'].includes(field.type) && field.getClientRects().length && parseFloat(getComputedStyle(field).fontSize) < 16)
  .map(field => `${getComputedStyle(field).fontSize} ${field.ariaLabel || field.placeholder || field.className}`))
// Controls of `scope` that the floating element lies on.
const covered = (page, selector, scope = 'body') => page.evaluate(({ selector, scope }) => {
  const over = document.querySelector(selector)
  if (!over || !over.getClientRects().length) return []
  const box = over.getBoundingClientRect()
  return [...document.querySelector(scope).querySelectorAll('button, input, select, textarea, summary')].filter(element => element.getClientRects().length && !over.contains(element) && !element.contains(over)).filter(element => {
    const other = element.getBoundingClientRect()
    const left = Math.max(box.left, other.left), right = Math.min(box.right, other.right), top = Math.max(box.top, other.top), bottom = Math.min(box.bottom, other.bottom)
    return right - left > 1 && bottom - top > 1 && over.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
  }).map(element => (element.ariaLabel || element.textContent || element.type).trim().slice(0, 20))
}, { selector, scope })

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  test.beforeEach(({}, info) => { test.skip(info.project.name !== 'chromium-mobile', 'phone layout') })

  test('pages start at the top of the screen and the screen mode buttons are in the profile', async ({ page }) => {
    for (const size of PHONES) {
      await open(page, 'launcher', { size })
      await expect(topBar(page)).toBeVisible()
      expect((await topBar(page).boundingBox()).y).toBe(0)
      await expect(page.locator('.app-shell > .theme-switcher')).toBeHidden()
      await expect(page.locator('.screen-mode-settings--page')).toBeHidden()
    }
    await button(page, '프로필').click()
    const settings = page.getByRole('region', { name: '화면 설정' })
    await expect(button(settings, '자동')).toHaveAttribute('aria-pressed', 'true')
    await button(settings, '다크 테마').click()
    await expect(html(page)).toHaveAttribute('data-theme', 'toss')
    await expectTextContrast(button(settings, '자동'))
    await button(settings, '데스크톱').click()
    await expect(html(page)).toHaveAttribute('data-layout-mode', 'desktop')
    await page.reload()
    await expect(html(page)).toHaveAttribute('data-theme', 'toss')
    await expect(html(page)).toHaveAttribute('data-layout-mode', 'desktop')
    await button(page, '프로필').click()
    await button(settings, '자동').click()
    await button(settings, '기본 테마').click()
    await expect(html(page)).toHaveAttribute('data-layout-mode', 'mobile')
    await expect(html(page)).not.toHaveAttribute('data-theme', 'toss')
  })

  test('the screen mode buttons are also there before sign-in', async ({ page }) => {
    for (const hash of ['launcher', 'signup']) {
      await open(page, hash, { signedIn: false })
      const settings = page.getByRole('region', { name: '화면 설정' })
      await button(settings, '다크 테마').click()
      await expect(html(page)).toHaveAttribute('data-theme', 'toss')
      await button(settings, '기본 테마').click()
      await expect(html(page)).not.toHaveAttribute('data-theme', 'toss')
      expect((await button(settings, '모바일').boundingBox()).height).toBeGreaterThanOrEqual(44)
    }
    await page.goto('/#launcher')
    await expect(button(page, '2차 비밀번호 9')).toBeVisible()
    await expect(control(page)).toBeHidden()
  })

  test('the top bar fits one row of account buttons and one row of menus', async ({ page }) => {
    await openLedger(page, { size: [320, 640] })
    const bar = await topBar(page).boundingBox()
    expect(bar.height).toBeLessThanOrEqual(100)
    for (const name of ['프로필', '로그아웃', '모모 펫 꺼내기']) {
      const box = await button(page, name).boundingBox()
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
      expect(box.x + box.width).toBeLessThanOrEqual(320)
    }
    const overlap = await page.evaluate(() => document.querySelector('.topbar__copy').getBoundingClientRect().right - document.querySelector('.topbar__actions').getBoundingClientRect().left)
    expect(overlap).toBeLessThanOrEqual(0)
  })

  for (const [name, hash, tab] of [['launcher', 'launcher'], ['ledger dashboard', 'household'], ['ledger calendar', 'household', '달력 가계부'], ['ledger analysis', 'household', '가계부 분석'], ['integrated calendar', 'integrated-calendar'], ['drive', 'drive'], ['profile', 'launcher', '프로필']]) {
    test(`${name}: fields do not zoom, targets are 44px and text is 12px or more`, async ({ page }) => {
      for (const size of PHONES) {
        await open(page, hash, { size })
        if (tab) await button(page, tab).click()
        await page.waitForLoadState('networkidle')
        const where = size.join('x')
        expect.soft(await zoomingFields(page), `${where} fields`).toEqual([])
        expect.soft(await smallTargets(page), `${where} targets`).toEqual([])
        expect.soft(await smallTexts(page), `${where} texts`).toEqual([])
      }
    })
  }

  test('the day buttons of the entry form are not under the date field', async ({ page }) => {
    for (const size of [[320, 640], ...PHONES, [412, 915]]) {
      await openLedgerCalendar(page, { size })
      const problems = await page.locator('.entry-date-control').first().evaluate(element => {
        const box = child => child.getBoundingClientRect(), date = box(element.querySelector('input'))
        const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
        const next = [...element.closest('.household-entry-panel').querySelectorAll('input, button')].filter(other => !element.contains(other) && other.getClientRects().length).map(box)
        return [...element.querySelectorAll('button')].map(box).filter(step => step.width < 43.5 || step.height < 43.5 || overlaps(step, date) || next.some(other => overlaps(step, other))).length
      })
      expect(problems, size.join('x')).toBe(0)
    }
  })

  test('12px calendar amounts stay whole inside their day', async ({ page }) => {
    for (const size of [[360, 800], [412, 915]]) for (const [go, cell, amount] of [
      [() => openLedgerCalendar(page, { size }), '.ledger-calendar__day', '.ledger-calendar__amount'],
      [() => open(page, 'integrated-calendar', { size }), '.integrated-calendar__cell', '.integrated-calendar__cell-money'],
      [() => openLedger(page, { size }), '.calendar-palette__day', '.calendar-palette__expense'],
    ]) {
      await go()
      await expect(page.locator(amount).first()).toBeVisible()
      const problems = await page.locator(amount).evaluateAll((items, cell) => items.map(item => {
        const range = document.createRange(); range.selectNodeContents(item)
        const text = range.getBoundingClientRect(), box = item.closest(cell).getBoundingClientRect(), style = getComputedStyle(item)
        const clipped = style.overflow !== 'visible' && item.scrollWidth > item.clientWidth
        return clipped || parseFloat(style.fontSize) < 12 || text.left < box.left - .5 || text.right > box.right + .5 || text.bottom > box.bottom + .5 ? `${item.textContent.trim()} ${Math.round(text.width)}/${Math.round(box.width)}` : ''
      }).filter(Boolean), cell)
      expect(problems, `${size.join('x')} ${amount}`).toEqual([])
    }
  })

  test('the amount button sits in the title bar of the receipt dialog and covers none of its controls', async ({ page }) => {
    const dialog = await openReceiptDialog(page, { size: [360, 800] })
    for (const size of PHONES) {
      await page.setViewportSize({ width: size[0], height: size[1] })
      await expect(dialog.locator('.receipt-ocr-modal__header .amount-privacy-control--docked')).toBeVisible()
      await expect.poll(() => covered(page, '.amount-privacy-control', '#receipt-analysis-dialog')).toEqual([])
    }
    await button(dialog, '닫기').first().click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
  })

  test('hidden amounts stay hidden while a dialog opens and closes', async ({ page }) => {
    await openLedgerCalendar(page, { size: [360, 800], hidden: true })
    const amounts = page.locator('.ledger-calendar__amount strong')
    await expect(amounts.first()).toHaveText(/•••$/)
    await button(page, '거래 시트 열기').click()
    const sheet = page.locator('.transaction-sheet-modal__dialog')
    await expect(sheet).toBeVisible()
    const docked = sheet.locator('.amount-privacy-control--docked')
    await expect(docked.locator('summary')).toHaveAccessibleName(/숨김 중/)
    await expect(sheet).not.toContainText(/12,?00\d/)
    await expect.poll(() => covered(page, '.amount-privacy-control', '.transaction-sheet-modal__dialog')).toEqual([])
    await page.keyboard.press('Escape')
    await expect(docked).toHaveCount(0)
    await expect(control(page).locator('summary')).toContainText('금액 숨김 중')
    await expect(amounts.first()).toHaveText(/•••$/)
    await control(page).locator('summary').click()
    await button(control(page), '수동 해제').click()
    await expect(amounts.first()).not.toHaveText(/•••$/)
  })

  test('in a dialog without a title bar the amount button waits until it closes', async ({ page }) => {
    await open(page, 'launcher', { hidden: true })
    await expect(control(page)).toBeVisible()
    await page.evaluate(() => {
      const dialog = document.createElement('dialog')
      dialog.style.cssText = 'width:100%;height:100%;max-width:none;max-height:none'
      dialog.innerHTML = '<button type="button" style="position:fixed;right:12px;bottom:12px;width:120px;height:44px">저장</button>'
      dialog.querySelector('button').addEventListener('click', () => dialog.close())
      document.body.append(dialog)
      dialog.showModal()
    })
    await expect(control(page)).toBeHidden()
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)).hidden, PRIVACY_KEY)).toBe(true)
    await button(page, '저장').click()
    await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
    await expect(control(page).locator('summary')).toHaveAccessibleName(/숨김 중/)
  })

  test('admin dialogs keep their save buttons clear of the amount button', async ({ page }) => {
    await open(page, 'launcher', { size: [360, 800] })
    const dialog = await openAdminDialog(page, 'AI 및 서버 제어판', '.admin-ops-modal__dialog')
    await expect(dialog.locator('.admin-ops-modal__header .amount-privacy-control--docked')).toBeVisible()
    expect(await covered(page, '.amount-privacy-control', '.admin-ops-modal__dialog')).toEqual([])
  })

  test('the pet waits in the top bar of the ledger and remembers when it was taken out', async ({ page }) => {
    await openLedger(page, { size: [360, 800] })
    const pet = page.locator('.pet-companion__avatar'), tucked = button(page, '모모 펫 꺼내기')
    await expect(tucked).toBeVisible()
    await expect(pet).toBeHidden()
    await tucked.click()
    await expect(pet).toBeVisible()
    await expect(tucked).toBeHidden()
    await page.evaluate(key => localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), position: { x: 40, y: 300 } })), PET_KEY)
    await page.reload()
    await expect(pet).toBeVisible()
    await pet.click()
    await button(page, '작게 접기').click()
    await expect(pet).toBeHidden()
    await expect(tucked).toBeVisible()
    await expect.poll(() => page.evaluate(key => JSON.parse(localStorage.getItem(key)), PET_KEY)).toMatchObject({ enabled: true, ledgerExpanded: false, position: { x: 40, y: 300 } })
    await page.goto('/#launcher')
    await expect(pet).toBeVisible()
  })

  test('the search results keep 수정, 이동 and 삭제 on one line', async ({ page }) => {
    await openLedger(page)
    await page.route('**/api/entries/search**', route => route.fulfill({ json: { content: entries, totalElements: entries.length, totalPages: 1, page: 0, number: 0, size: 20 } }))
    await button(page, '검색').first().click()
    const actions = page.locator('.stats-search-table tbody tr').first().locator('.sheet-table__actions button')
    await expect(actions).toHaveText(['수정', '이동', '삭제'])
    expect(await actions.evaluateAll(buttons => buttons.map(element => {
      const text = document.createRange()
      text.selectNodeContents(element)
      return new Set([...text.getClientRects()].map(line => Math.round(line.top))).size
    }))).toEqual([1, 1, 1])
  })

  test('the dashboard settings button has its own row and covers nothing', async ({ page }) => {
    for (const size of PHONES) {
      await openLedger(page, { size })
      const settings = page.locator('.palette-dashboard__floating-button')
      await expect(settings).toHaveCSS('position', 'static')
      const box = await settings.boundingBox(), grid = await page.locator('.palette-dashboard .palette-grid').first().boundingBox()
      expect(box.y + box.height).toBeLessThanOrEqual(grid.y)
      await settings.scrollIntoViewIfNeeded()
      expect(await covered(page, '.palette-dashboard__floating-button')).toEqual([])
      await settings.click()
      await expect(page.locator('.palette-dashboard__tools')).toBeVisible()
    }
  })
})

for (const theme of ['default', 'toss']) {
  test(`the request line of a photo and the chosen tab of a dialog are readable, ${theme}`, async ({ page }) => {
    const dialog = await openReceiptDialog(page, { theme })
    await dialog.locator('input[type=file][multiple]').setInputFiles({ name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') })
    await expectTextContrast(dialog.getByText('이 이미지 요청사항', { exact: true }))
    await openLedger(page, { theme })
    await button(page, '프로필').first().click()
    await expectTextContrast(page.locator('.profile-section-tabs .button.is-active'))
  })
  test(`the unreviewed receipt count is readable, ${theme}`, async ({ page }) => {
    const dialog = await openReceiptDialog(page, { size: [1440, 900], theme })
    await expectTextContrast(dialog.locator('.receipt-ocr-review-badge').first())
  })

  test(`admin tabs and warnings are readable, ${theme}`, async ({ page }) => {
    await open(page, 'launcher', { size: [1440, 900], theme })
    const ops = await openAdminDialog(page, 'AI 및 서버 제어판', '.admin-ops-modal__dialog')
    if (theme === 'toss') await expectTextContrast(button(ops, 'AI 연결'))
    await button(ops, '+ 서버 추가').click()
    await ops.locator('.admin-ai-editor').evaluate(editor => {
      const scope = [...editor.querySelectorAll('*')].flatMap(element => element.getAttributeNames()).find(name => name.startsWith('data-v-'))
      const note = Object.assign(document.createElement('p'), { className: 'admin-ai-probe', textContent: '주의 문구' })
      note.dataset.tone = 'warn'; note.setAttribute(scope, ''); editor.append(note)
    })
    await expectTextContrast(ops.locator('.admin-ai-probe[data-tone="warn"]').last())
    await page.reload()
    const support = await openAdminDialog(page, '문의', '.admin-support-modal__dialog')
    for (const part of ['strong', 'span']) await expectTextContrast(support.locator(`.admin-support-tab.is-active ${part}`))
    await page.reload()
    const access = await openAdminDialog(page, '접근', '.admin-access-control-modal__dialog')
    for (const part of ['strong', 'span']) await expectTextContrast(access.locator(`.admin-access-control-card.is-active ${part}`))
    if (theme === 'toss') await expect(html(page)).toHaveAttribute('data-theme', 'toss')
  })
}

test('on a desktop screen the buttons stay at the top and the pet and the amount button stay out', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'desktop layout')
  await openLedger(page, { size: [1440, 900] })
  await expect(page.locator('.app-shell > .theme-switcher')).toBeVisible()
  await expect(page.locator('.pet-companion__avatar')).toBeVisible()
  await expect(button(page, '모모 펫 꺼내기')).toBeHidden()
  await expect(page.locator('.palette-dashboard__floating-button')).toHaveCSS('position', 'fixed')
  await button(page, '프로필').click()
  await expect(page.locator('.screen-mode-settings')).toHaveCount(2)
  for (const settings of await page.locator('.screen-mode-settings').all()) await expect(settings).toBeHidden()
})

test('on a desktop screen the amount button keeps floating over dialogs that gave it no place', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'desktop layout')
  const floats = async () => {
    await expect(control(page)).toBeVisible()
    await expect(control(page)).not.toHaveClass(/--docked/)
    await expect(control(page)).toHaveCSS('position', 'fixed')
    await expect(page.locator('.amount-privacy-header-slot')).toHaveCount(0)
  }
  const dialog = await openReceiptDialog(page, { size: [1440, 900] })
  await floats()
  await button(dialog, '닫기').first().click()
  await open(page, 'launcher', { size: [1440, 900] })
  await openAdminDialog(page, 'AI 및 서버 제어판', '.admin-ops-modal__dialog')
  await floats()
  // A window made narrow and wide again with the dialog open.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(control(page)).toHaveClass(/--docked/)
  await page.setViewportSize({ width: 1440, height: 900 })
  await floats()
})
