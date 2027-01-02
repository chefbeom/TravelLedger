// On phones the theme and layout buttons are in the profile window; elsewhere they are at the top of the page.
export async function withScreenModeButtons(page, use) {
  const inProfile = !(await page.locator('.app-shell > .theme-switcher').isVisible())
  if (inProfile) await page.getByRole('button', { name: '프로필', exact: true }).click()
  await use()
  if (inProfile) await page.locator('.profile-workspace-modal__header').getByRole('button', { name: '닫기', exact: true }).click()
}

// On phones the pet waits in the top bar of the ledger screens until it is tapped.
export async function bringPetOut(page) {
  const tucked = page.getByRole('button', { name: '모모 펫 꺼내기', exact: true })
  await page.locator('.pet-companion__dock').waitFor({ state: 'attached' })
  if (await tucked.isVisible()) await tucked.click()
}

export async function setTheme(page, theme) {
  const dark = theme === 'toss'
  if ((await page.locator('html').getAttribute('data-theme') === 'toss') === dark) return
  await withScreenModeButtons(page, () => page.getByRole('button', { name: dark ? '다크 테마' : '기본 테마', exact: true }).click())
}
