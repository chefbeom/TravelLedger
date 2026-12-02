import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'

const widgetGrid = page => page.locator('.household-aggregate-grid')
const widget = (page, index) => widgetGrid(page).locator(`[data-aggregate-index="${index}"]`)
const editor = page => page.locator('.calendar-draft-toolbar')
const saveButton = page => editor(page).getByRole('button', { name: '변경사항 저장', exact: true })
const positions = page => widgetGrid(page).locator('.calendar-widget').evaluateAll(elements => elements.map(({ dataset }) => ({
  index: Number(dataset.aggregateIndex), x: Number(dataset.widgetGridX), y: Number(dataset.widgetGridY),
  w: Number(dataset.widgetGridColumns), h: Number(dataset.widgetGridRows),
})))

function bottomPaletteSettings() {
  const saved = calendarSettings()
  saved.layout = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1 },
    { id: 'calendar', x: 0, y: 1, w: 6, h: 7 },
    { id: 'quick-entry', x: 6, y: 1, w: 3, h: 7 },
    { id: 'aggregate', x: 0, y: 8, w: 9, h: 4, mobileWidgetOrder: [0, 2, 1, 3, 4, 5] },
    { id: 'sheet', x: 0, y: 12, w: 9, h: 3 },
  ]
  saved.widgets = saved.widgets.map((config, index) => ({
    ...config, kind: index === 5 ? 'TOTAL' : config.kind, title: `집계 카드 ${index + 1}`,
    cardColumns: index === 3 ? 3 : 2, cardRows: index === 4 ? 0 : 2,
  }))
  return saved
}

async function edit(page) {
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  await expect(page.locator('.calendar-dashboard')).toHaveClass(/calendar-dashboard--editing/)
}

async function beginMouseDrag(page, handle) {
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const rect = await handle.boundingBox(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  return (dx, dy) => page.mouse.move(x + dx, y + dy, { steps: 12 })
}

test('QHD: an empty inner slot previews and saves actual placement, then restores it on FHD', async ({ page, browser, baseURL }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  await page.setViewportSize({ width: 2560, height: 1440 })
  const state = await mockPersonalization(page, { saved: bottomPaletteSettings() })
  await edit(page)
  const card = widget(page, 4), grip = card.getByRole('button', { name: '집계 카드 5 위젯 이동' })
  await expect(grip).toHaveCSS('opacity', '1')
  const clearance = await card.evaluate(element => {
    const box = selector => element.querySelector(selector).getBoundingClientRect()
    const grip = box('.calendar-widget-move-handle')
    return {
      title: box('.household-aggregate-card__eyebrow').left - grip.right,
      amount: box('.household-aggregate-card__copy strong').top - grip.bottom,
    }
  })
  expect(clearance.title, 'The grip stays in its own column, outside the title').toBeGreaterThanOrEqual(-0.5)
  expect(clearance.amount, 'The grip stays above the amount').toBeGreaterThanOrEqual(-0.5)
  const before = await positions(page)
  expect(before[4]).toEqual({ index: 4, x: 0, y: 2, w: 2, h: 2 })
  const pitch = await widgetGrid(page).evaluate(element => (element.getBoundingClientRect().width + 8) / 9)

  const drag = await beginMouseDrag(page, grip)
  // Drag through two different cells with the button still pressed.
  await drag(pitch * 4, 0)
  await expect(card).toHaveAttribute('data-widget-grid-x', '4')
  await drag(pitch * 6, 0)
  await expect(card).toHaveAttribute('data-widget-grid-x', '6')
  await expect(card).toHaveAttribute('data-widget-grid-y', '2')
  await expect(card).toHaveAttribute('data-widget-drop-target', 'true')
  await expect(saveButton(page)).toBeDisabled()
  await page.screenshot({ path: info.outputPath('qhd-widget-drag-preview.png') })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect.poll(() => positions(page)).toEqual(before)

  // The card body is also draggable; grip targets are not required with a mouse.
  const holdBody = await beginMouseDrag(page, card)
  await holdBody(pitch * 6, 0)
  await expect(card).toHaveAttribute('data-widget-grid-x', '6')
  await page.mouse.up()
  await expect(card).not.toHaveAttribute('data-widget-drop-target', 'true')

  const resize = await beginMouseDrag(page, card.getByRole('button', { name: '집계 카드 5 위젯 크기 조절' }))
  await resize(pitch, 0)
  await expect(card).toHaveAttribute('data-widget-grid-columns', '3')
  await page.mouse.up()
  const edited = await positions(page)
  expect(edited[4]).toEqual({ index: 4, x: 6, y: 2, w: 3, h: 2 })
  expect(edited.filter(item => item.index !== 4)).toEqual(before.filter(item => item.index !== 4))
  expect(state.writes).toEqual([])

  await saveButton(page).click()
  await expect(editor(page)).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
  expect(state.saved.widgets[4]).toMatchObject({ title: '집계 카드 5', cardColumns: 3, cardRows: 0 })
  expect(state.saved.layout.find(panel => panel.id === 'aggregate')).toMatchObject({
    desktopWidgetPositions: edited.map(({ x, y }) => ({ x, y })), mobileWidgetOrder: [0, 2, 1, 3, 4, 5],
  })
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect.poll(() => positions(page)).toEqual(edited)

  const other = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1.25 })
  try {
    const otherPage = await other.newPage()
    await mockPersonalization(otherPage, { sharedStore: state })
    await expect.poll(() => positions(otherPage)).toEqual(edited)
  } finally { await other.close() }
  expect(state.errors).toEqual([])
})

test('touch: the inner move previews with the finger down and saves only the mobile order', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-mobile')
  const saved = bottomPaletteSettings()
  const originalPositions = [{ x: 0, y: 0 }, { x: 6, y: 0 }, null, null, null, null]
  saved.layout.find(panel => panel.id === 'aggregate').desktopWidgetPositions = originalPositions
  const state = await mockPersonalization(page, { saved })
  await edit(page)
  const first = widget(page, 0), grip = first.getByRole('button', { name: '집계 카드 1 위젯 이동' })
  await grip.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const rect = await grip.boundingBox(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  const pitch = await widgetGrid(page).evaluate(element => parseFloat(getComputedStyle(element).getPropertyValue('--calendar-widget-cell-height')))
  const client = await page.context().newCDPSession(page)
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] })
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + pitch * 2, id: 1 }] })
    await expect(first).toHaveAttribute('data-widget-grid-y', '2')
    await expect(first).toHaveAttribute('data-widget-drop-target', 'true')
    await expect(saveButton(page)).toBeDisabled()
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally { await client.detach() }
  await expect(widgetGrid(page).locator('.calendar-widget').first()).toHaveAttribute('data-aggregate-index', '2')
  await saveButton(page).click()
  await expect(editor(page)).toHaveCount(0)
  expect(state.saved.layout.find(panel => panel.id === 'aggregate')).toMatchObject({
    desktopWidgetPositions: originalPositions, mobileWidgetOrder: [2, 0, 1, 3, 4, 5],
  })
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect(widgetGrid(page).locator('.calendar-widget').first()).toHaveAttribute('data-aggregate-index', '2')
  expect(state.writes).toHaveLength(1)
  expect(state.errors).toEqual([])
})
