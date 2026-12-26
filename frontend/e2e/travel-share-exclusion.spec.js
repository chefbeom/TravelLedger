import { expect, test } from '@playwright/test'
import { createState, mock, openMap, openTripMenu, seedPhotoRecord } from './fixtures/travelMock.js'

// 공개 링크를 만들기 전에 무엇이 빠지는지 눈으로 구분할 수 있어야 한다.
for (const theme of ['default', 'toss']) {
  test(`공유에서 제외한 항목은 포함한 항목과 다르게 보인다 (${theme})`, async ({ page }) => {
    const state = createState()
    seedPhotoRecord(state)
    await mock(page, state)
    await page.addInitScript(value => localStorage.setItem('calen-theme-mode', value), theme)
    await openMap(page)
    await openTripMenu(page)
    await page.getByRole('button', { name: '지도 공유', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '여행 지도 공유' })
    const item = dialog.locator('.travel-map-share-exclusion-item').first()
    const look = () => item.evaluate(element => {
      const style = getComputedStyle(element)
      return { border: `${style.borderTopStyle} ${style.borderTopWidth}`, line: getComputedStyle(element.querySelector('span')).textDecorationLine }
    })
    const included = await look()
    expect(included.line).toBe('none')
    await item.click()
    await page.mouse.move(0, 0)
    expect(await look()).toEqual({ border: 'dashed 2px', line: 'line-through' })
    await item.click()
    await page.mouse.move(0, 0)
    expect(await look()).toEqual(included)
  })
}
