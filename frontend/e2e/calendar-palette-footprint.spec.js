import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'

const board = page => page.locator('.calendar-dashboard-grid')
const palette = (page, id) => board(page).locator(`[data-calendar-panel-id="${id}"]`)
const card = (page, index) => board(page).locator(`[data-aggregate-index="${index}"]`)
const save = page => page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true })

function fixedLayout() {
  const saved = calendarSettings()
  saved.layout = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1 },
    { id: 'calendar', x: 0, y: 1, w: 6, h: 4 },
    { id: 'quick-entry', x: 6, y: 1, w: 3, h: 4 },
    { id: 'aggregate', x: 0, y: 5, w: 9, h: 2 },
    { id: 'sheet', x: 0, y: 7, w: 9, h: 3 },
  ]
  saved.preferences.transactionSheetViewMode = 'inline'
  saved.widgets = saved.widgets.map((widget, index) => ({
    ...widget, kind: 'TOTAL', cardColumns: 2, cardRows: 1, title: index === 0 ? '길어진 집계 제목 '.repeat(8).trim() : `칸 검증 ${index + 1}`,
  }))
  saved.layout[3].desktopWidgetPositions = [{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 4, y: 0 }, { x: 6, y: 0 }]
  return saved
}

async function gridGeometry(page) {
  return board(page).evaluate(grid => {
    const origin = grid.getBoundingClientRect()
    const pitch = { x: origin.width / 9, y: parseFloat(getComputedStyle(grid).gridAutoRows) }
    const items = [...grid.querySelectorAll(':scope > [data-calendar-panel-id]')].map(item => {
      const { calendarPanelId: id, paletteX, paletteY, paletteW, paletteH } = item.dataset
      const slot = [paletteX, paletteY, paletteW, paletteH].map(Number)
      const rect = item.querySelector('.calendar-dashboard-panel > .panel').getBoundingClientRect()
      const margin = Number.parseFloat(getComputedStyle(grid).getPropertyValue('--calendar-layout-grid-margin'))
      const expected = [origin.x + slot[0] * pitch.x + margin, origin.y + slot[1] * pitch.y + margin, slot[2] * pitch.x - margin * 2, slot[3] * pitch.y - margin * 2]
      return { id, slot, maxError: Math.max(...['x', 'y', 'width', 'height'].map((key, i) => Math.abs(rect[key] - expected[i]))) }
    })
    return { items, pitch }
  })
}

async function assertFootprints(page, savedSlots) {
  const { items } = await gridGeometry(page)
  expect(Object.fromEntries(items.map(({ id, slot }) => [id, slot]))).toEqual(savedSlots)
  expect(Math.max(...items.map(item => item.maxError))).toBeLessThan(1)
  const occupied = new Set()
  for (const { id, slot: [x, y, w, h] } of items) for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
    const cell = `${col}:${row}`
    expect(occupied.has(cell), `${id} shares cell ${cell}`).toBe(false)
    occupied.add(cell)
  }
}

test('a 6×4 palette fills exactly 24 cells; overflowing forms and a blocked drag never move the adjacent panels', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  await page.setViewportSize({ width: 2560, height: 1440 })
  const saved = fixedLayout()
  const state = await mockPersonalization(page, { saved })
  const slots = Object.fromEntries(saved.layout.map(({ id, x, y, w, h }) => [id, [x, y, w, h]]))
  for (const width of [2560, 1920, 1366, 1024]) {
    await page.setViewportSize({ width, height: 1000 })
    await assertFootprints(page, slots)
  }
  const quick = palette(page, 'quick-entry').locator('.household-entry-panel')
  await quick.getByText('결제 옵션', { exact: true }).click()
  await expect.poll(() => quick.evaluate(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')).toBe(true)
  await quick.getByRole('button', { name: '거래 등록', exact: true }).scrollIntoViewIfNeeded()
  await expect(quick.getByRole('button', { name: '거래 등록', exact: true })).toBeInViewport()
  await assertFootprints(page, slots)

  await page.setViewportSize({ width: 2560, height: 1440 })
  await page.getByRole('button', { name: '개인화 설정', exact: true }).click()
  const settings = page.getByRole('dialog', { name: '개인화 설정' })
  const widthSelect = settings.getByRole('combobox', { name: '영역 너비', exact: true })
  await widthSelect.selectOption('7')
  await expect(widthSelect).toHaveValue('6')
  await settings.getByRole('button', { name: '취소', exact: true }).click()
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  const resize = palette(page, 'calendar').locator('[data-palette-resize]')
  await resize.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const grip = await resize.boundingBox(), { pitch } = await gridGeometry(page)
  const x = grip.x + grip.width / 2, y = grip.y + grip.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + pitch.x + 5, y + pitch.y + 5, { steps: 10 })
  await assertFootprints(page, slots)
  await page.mouse.up()
  await expect(save(page)).toBeDisabled()
  await page.screenshot({ path: info.outputPath('six-by-four-without-overlap.png') })

  await resize.press('ArrowUp')
  const after = { ...slots, calendar: [0, 1, 6, 3] }
  await assertFootprints(page, after)
  expect(state.writes).toHaveLength(0)
  await save(page).click()
  await expect(page.locator('.calendar-draft-toolbar')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect(palette(page, 'calendar')).toHaveAttribute('data-palette-h', '3')
  await assertFootprints(page, after)
  expect(state.saved.layout.find(panel => panel.id === 'calendar')).toMatchObject({ w: 6, h: 3, desktopSlotPinned: true })
  expect(state.writes).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('a long widget is scrollable inside its configured cells, and resizing it keeps the other widget anchors', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  await page.setViewportSize({ width: 1440, height: 900 })
  const state = await mockPersonalization(page, { saved: fixedLayout() })
  const neighbourFrames = () => board(page).locator('[data-aggregate-index]:not([data-aggregate-index="0"])').evaluateAll(elements => elements.map(el => {
    const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect()
    return [r.x - p.x, r.y - p.y, r.width, r.height]
  }))
  const item = card(page, 0)
  await expect(item).toHaveAttribute('data-widget-grid-rows', '1')
  await expect.poll(() => item.evaluate(el => el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY === 'auto')).toBe(true)
  const before = await neighbourFrames()
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  const resize = item.getByRole('button', { name: /크기 조절/ })
  await resize.press('ArrowRight')
  await resize.press('ArrowDown')
  await expect(item).toHaveAttribute('data-widget-grid-columns', '2')
  await expect(item).toHaveAttribute('data-widget-grid-rows', '1')
  await expect(save(page)).toBeDisabled()
  await resize.press('ArrowLeft')
  await expect(item).toHaveAttribute('data-widget-grid-columns', '1')
  expect(await neighbourFrames()).toEqual(before)
  await save(page).click()
  await expect(page.locator('.calendar-draft-toolbar')).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect(item).toHaveAttribute('data-widget-grid-columns', '1')
  expect(await neighbourFrames()).toEqual(before)
  expect(state.errors).toEqual([])
})

test('a saved collision at row 200 repairs only the conflicting palette and can be saved again', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  const saved = fixedLayout()
  saved.preferences.transactionSheetViewMode = 'modal'
  saved.layout = saved.layout.map(panel => ({
    ...panel, desktopSlotPinned: true,
    ...(['calendar', 'quick-entry'].includes(panel.id) ? { x: 0, y: 200 } : {}),
    ...(panel.id === 'aggregate' ? { y: 1 } : {}),
  }))
  const state = await mockPersonalization(page, { saved })
  const slots = { 'calendar-query': [0, 0, 9, 1], aggregate: [0, 1, 9, 2], calendar: [0, 200, 6, 4], 'quick-entry': [0, 3, 3, 4] }
  await assertFootprints(page, slots)
  expect(state.writes).toHaveLength(0)

  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  await palette(page, 'quick-entry').locator('[data-palette-resize]').press('ArrowUp')
  const expected = { ...slots, 'quick-entry': [0, 3, 3, 3] }
  await assertFootprints(page, expected)
  await save(page).click()
  await expect(page.locator('.calendar-draft-toolbar')).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
  expect(state.saved.layout.every(panel => panel.y <= 200)).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect(palette(page, 'quick-entry')).toHaveAttribute('data-palette-y', '3')
  await assertFootprints(page, expected)
  expect(state.errors).toEqual([])
})
