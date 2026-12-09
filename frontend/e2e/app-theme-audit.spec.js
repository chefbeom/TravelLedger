import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

test('basic non-admin workspaces render in light and dark themes', async ({ page }, info) => {
  test.setTimeout(90_000)
  const state = await mockPersonalization(page)
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
    for (const label of ['메뉴', '기록·지도', '통합 달력', 'ALBUM']) {
      await page.locator('.topbar__nav-button').filter({ hasText: new RegExp(`^${label}$`) }).click()
      await expect(page.locator('#app')).toBeVisible()
      await page.screenshot({ path: info.outputPath(`${theme}-${label}.png`), fullPage: true })
    }
  }
  expect(state.errors).toEqual([])
})
