import { test, expect } from '@playwright/test'
import { createState, mock, openImport, openMap } from './fixtures/travelMock.js'
import { expectTextContrast } from './fixtures/contrast.js'

test.use({ video: 'off', trace: 'off', screenshot: 'off' })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => {
    const path = new URL(route.request().url()).pathname
    return route.fulfill({ json: path === '/api/auth/me'
      ? { id: 1, loginId: 'qa', displayName: 'QA', active: true, admin: false }
      : path === '/api/auth/csrf' ? { token: 'fixture' } : [] })
  })
  await page.goto('/#household')
  await expect(page.locator('.amount-privacy-control summary')).toBeVisible()
})

test('custom modal keeps privacy control inside its focus scope and preserves its form', async ({ page }) => {
  await page.evaluate(() => {
    const overlay = document.createElement('div')
    overlay.id = 'privacy-test-overlay'
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#0008'
    overlay.innerHTML = '<form role="dialog" aria-modal="true" aria-label="검증 모달" style="margin:40px;background:white"><button type="button">모달 버튼</button><input aria-label="모달 초안" value="보존"><button type="button" data-modal-close>닫기</button></form>'
    overlay.querySelector('[data-modal-close]').addEventListener('click', () => overlay.remove())
    document.body.append(overlay)
  })
  const dialog = page.getByRole('dialog', { name: '검증 모달' })
  const control = dialog.locator('.amount-privacy-control')
  await expect(control).toBeVisible()
  await control.locator('summary').click()
  await control.getByLabel('무기한').check()
  await control.getByRole('button', { name: '숨김 적용' }).click()
  await expect(control.locator('summary')).toContainText('숨김 중')
  await expect(dialog.getByLabel('모달 초안')).toHaveValue('보존')
  await control.getByRole('button', { name: '수동 해제' }).focus()
  await page.keyboard.press('Enter')
  await expect(control.locator('summary')).toContainText('표시 중')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect(control.locator('summary')).toBeFocused()
  await expect(control).not.toHaveAttribute('open', '')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
})

test('native top-layer modal permits pointer and keyboard control and restores focus', async ({ page }) => {
  await page.evaluate(() => {
    const trigger = document.createElement('button')
    trigger.textContent = '검증 모달 열기'
    document.body.append(trigger)
    const dialog = document.createElement('dialog')
    dialog.setAttribute('aria-label', '네이티브 검증')
    dialog.innerHTML = '<button autofocus type="button">모달 내부</button><button type="button" data-modal-close>닫기</button>'
    document.body.append(dialog)
    trigger.addEventListener('click', () => dialog.showModal())
    dialog.querySelector('[data-modal-close]').addEventListener('click', () => dialog.close())
  })
  const trigger = page.getByRole('button', { name: '검증 모달 열기' })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '네이티브 검증' })
  const control = dialog.locator('.amount-privacy-control')
  await expect(control).toBeVisible()
  await control.locator('summary').focus()
  await page.keyboard.press('Enter')
  await expect(control).toHaveAttribute('open', '')
  await control.getByLabel('무기한').check()
  await control.getByRole('button', { name: '숨김 적용' }).click()
  await expect(control.locator('summary')).toContainText('숨김 중')
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(trigger).toBeFocused()
  await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
})

test('a record map dialog docks the control in its header and gives it back on close', async ({ page }) => {
  await mock(page, createState())
  await openMap(page, { plan: 90 })
  const pageSlotControl = page.locator('[data-amount-privacy-page-slot] > .amount-privacy-control')
  await expect(pageSlotControl).toBeVisible()
  const dialog = await openImport(page)
  await expect(dialog.locator('header [data-amount-privacy-slot] > .amount-privacy-control')).toBeVisible()
  // First focus belongs to the dialog body, not to the docked control.
  await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.record-map-dialog__body')))).toBe(true)
  await dialog.getByRole('button', { name: '창 닫기', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(pageSlotControl).toBeVisible()
})

test('the control survives its page slot disappearing, with the panel open', async ({ page }) => {
  await mock(page, createState())
  await openMap(page)
  const control = page.locator('.amount-privacy-control')
  await expect(page.locator('[data-amount-privacy-page-slot] > .amount-privacy-control')).toBeVisible()
  await control.locator('summary').click()
  await expect(control).toHaveAttribute('open', '')
  await page.evaluate(() => { window.location.hash = '#household' })
  await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
  await expect(control).toHaveCount(1)
  await expect(control).toHaveAttribute('open', '')
  await control.getByLabel('무기한').check()
  await control.getByRole('button', { name: '숨김 적용' }).click()
  await expect(control.locator('summary')).toContainText('숨김 중')
})

for (const theme of ['default', 'toss']) {
  test(`the open panel stays readable in the ${theme} theme, floating and docked`, async ({ page }) => {
    await page.addInitScript(value => window.localStorage.setItem('calen-theme-mode', value), theme)
    const control = page.locator('.amount-privacy-control')
    const readPanel = async () => {
      await control.locator('summary').click()
      const panel = control.locator('.amount-privacy-control__panel')
      for (const text of [panel.locator('strong'), panel.locator('p').first(), panel.locator('label').nth(0), panel.locator('label').nth(1), panel.locator('small')]) await expectTextContrast(text)
      await control.locator('summary').click()
    }
    await page.reload()
    await expect(page.locator('body > .amount-privacy-control')).toBeVisible()
    await readPanel()
    await mock(page, createState())
    await openMap(page, { plan: 90 })
    await page.reload()
    await expect(page.locator('[data-amount-privacy-page-slot] > .amount-privacy-control')).toBeVisible()
    await readPanel()
    await openImport(page)
    await expect(page.locator('dialog [data-amount-privacy-slot] > .amount-privacy-control')).toBeVisible()
    await readPanel()
  })
}
