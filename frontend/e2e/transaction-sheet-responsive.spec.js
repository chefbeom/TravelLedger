import { expect, test } from '@playwright/test'
import { mockPersonalization } from './fixtures/calendarPersonalization.js'

const title = '편의점: 학원 앞에서 음료와 간식 두 개 구입'
const compactTitle = '문구점 볼펜과 노트 구입'

async function openSheet(page, withMemo) {
  await page.clock.setFixedTime(new Date('2026-10-22T12:00:00'))
  const state = await mockPersonalization(page, { entries: [
    { id: 1, entryDate: '2026-10-22', entryTime: '10:53', entryType: 'EXPENSE', amount: 5000,
      title, memo: withMemo ? '묶음 할인 적용' : '', categoryGroupId: 101, paymentMethodId: 103 },
    { id: 2, entryDate: '2026-10-22', entryTime: '12:57', entryType: 'EXPENSE', amount: 4900,
      title: compactTitle, memo: withMemo ? '테스트 메모' : '', categoryGroupId: 101, paymentMethodId: 103 },
  ] })
  await page.getByRole('button', { name: '거래 시트 열기', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: '거래 시트', exact: true })
  await expect(sheet.getByText(title, { exact: true })).toBeVisible()
  return { sheet, state }
}

async function titleMetrics(sheet, value) {
  return sheet.getByText(value, { exact: true }).evaluate(text => {
    const range = document.createRange()
    range.selectNodeContents(text)
    const lines = new Set([...range.getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top)))
    const cell = text.closest('td')
    return { cellWidth: cell.clientWidth, lines: lines.size, textWidth: text.getBoundingClientRect().width }
  })
}

for (const withMemo of [true, false]) {
  test(`desktop table reserves width for Korean titles (memo=${withMemo})`, async ({ page }, info) => {
    test.skip(info.project.name !== 'chromium-desktop')
    await page.setViewportSize({ width: 1280, height: 900 })
    const { sheet, state } = await openSheet(page, withMemo)
    for (const width of [1280, 1180, 1536]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(sheet.getByRole('columnheader', { name: '제목', exact: true })).toBeVisible()
      await expect(sheet.getByRole('columnheader', { name: '메모', exact: true })).toHaveCount(withMemo ? 1 : 0)
      const metrics = await titleMetrics(sheet, title)
      expect(metrics.cellWidth, `title width at ${width} px, memo=${withMemo}`).toBeGreaterThanOrEqual(190)
      expect(metrics.lines).toBeLessThanOrEqual(3)
      const first = sheet.locator('tbody tr').first()
      await expect(first.getByRole('button', { name: '관리', exact: true })).toBeInViewport({ ratio: 0.95 })
      await expect(first.getByRole('button', { name: '공유', exact: true })).toBeInViewport({ ratio: 0.95 })
    }
    expect(state.errors).toEqual([])
  })
}

test('a compact sheet keeps a readable title, memo and actions without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 })
  const { sheet, state } = await openSheet(page, true)
  for (const width of [320, 940]) {
    await page.setViewportSize({ width, height: 760 })
    await expect(sheet.locator('.sheet-table__title').first()).toHaveCSS('display', 'grid')
    const metrics = await titleMetrics(sheet, compactTitle)
    expect(metrics.cellWidth).toBeGreaterThan(180)
    expect(metrics.lines).toBeLessThanOrEqual(2)
    expect((await titleMetrics(sheet, title)).lines).toBeLessThanOrEqual(3)
    await expect(sheet.getByText('묶음 할인 적용', { exact: true })).toBeVisible()
    await expect.poll(() => sheet.locator('.household-sheet-table-wrap').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  }
  await page.setViewportSize({ width: 320, height: 760 })
  await sheet.locator('tbody tr').first().getByRole('button', { name: '관리', exact: true }).click()
  await expect(page.getByRole('dialog', { name: '거래 관리', exact: true })).toBeVisible()
  expect(state.errors).toEqual([])
})
