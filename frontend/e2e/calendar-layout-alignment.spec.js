import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'

const gridSelector = '.calendar-dashboard-grid.household-calendar-layout-grid--editing'

async function openLayoutEditor(page, expectedPanels = 4) {
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  await expect(page.locator(gridSelector).locator(':scope > [data-calendar-panel-id]:not(.calendar-query-item)')).toHaveCount(expectedPanels)
}

async function layoutGeometry(page) {
  return page.locator(gridSelector).evaluate(grid => {
    const cells = [...grid.closest('.calendar-dashboard').querySelectorAll('.household-calendar-layout-guide > span')]
    const edges = element => {
      const { left, top, right, bottom } = element.getBoundingClientRect()
      return { left, top, right, bottom }
    }
    const panels = [...grid.querySelectorAll(':scope > [data-calendar-panel-id]')].map(item => {
      const [x, y, w, h] = ['paletteX', 'paletteY', 'paletteW', 'paletteH'].map(key => Number(item.dataset[key]))
      const first = cells[y * 9 + x], last = cells[(y + h - 1) * 9 + x + w - 1]
      if (!first || !last) return { id: item.dataset.calendarPanelId, error: 10000 }
      const start = edges(first), end = edges(last)
      const expected = { left: start.left, top: start.top, right: end.right, bottom: end.bottom }
      const content = edges(item.querySelector(':scope > .calendar-dashboard-content'))
      const panel = edges(item.querySelector('.calendar-dashboard-panel > .panel'))
      const error = Math.max(...[content, panel].flatMap(rect => Object.keys(expected).map(edge => Math.abs(expected[edge] - rect[edge]))))
      return { id: item.dataset.calendarPanelId, x, y, w, h, expected, content, panel, error }
    })
    return { panels, guideCells: cells.length, maxError: Math.max(...panels.map(panel => panel.error)) }
  })
}

async function expectAligned(page) {
  await expect.poll(async () => (await layoutGeometry(page)).maxError, {
    message: 'Every card and its border must fit the guide cells at its saved grid coordinates',
  }).toBeLessThan(1)
  const { panels, guideCells } = await layoutGeometry(page)
  expect(guideCells, 'The guide ends at the last occupied row; no empty strip below all palettes').toBe(9 * Math.max(...panels.map(panel => panel.y + panel.h)))
  for (const [index, a] of panels.entries()) for (const b of panels.slice(index + 1)) {
    expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} overlaps ${b.id}`).toBe(false)
  }
}

async function gridMetrics(page, id) {
  return page.locator(gridSelector).evaluate((grid, panelId) => {
    const item = grid.querySelector(`[data-calendar-panel-id="${panelId}"]`)
    const [x, y, w, h] = ['paletteX', 'paletteY', 'paletteW', 'paletteH'].map(key => Number(item.dataset[key]))
    return { x, y, w, h, cellWidth: grid.getBoundingClientRect().width / 9, cellHeight: parseFloat(getComputedStyle(grid).gridAutoRows) }
  }, id)
}

async function dragPanel(page, id, dx, dy, expected = null) {
  const before = await gridMetrics(page, id)
  const handle = page.locator(`${gridSelector} [data-calendar-panel-id="${id}"] ${id === 'quick-entry' ? '.household-entry-panel__header' : '.panel__header h2'}`)
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await handle.boundingBox()
  const x = box.x + 25, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx * before.cellWidth, y + dy * before.cellHeight, { steps: 20 })
  await expect.poll(() => gridMetrics(page, id)).toMatchObject(expected || { x: before.x + dx, y: before.y + dy })
  await page.mouse.up()
  await expectAligned(page)
}

async function resizePanel(page, id, w, h, checkPreview) {
  const before = await gridMetrics(page, id)
  const item = page.locator(`${gridSelector} [data-calendar-panel-id="${id}"]`)
  const handle = item.locator(':scope > [data-palette-resize]')
  // The amount privacy control floats over the bottom right corner of the screen, so bring the handle to the middle.
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const itemBox = await item.boundingBox()
  await page.mouse.move(itemBox.x + itemBox.width - 14, itemBox.y + itemBox.height - 14)
  await expect(handle).toBeVisible()
  const box = await handle.boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + (w - before.w) * before.cellWidth, y + (h - before.h) * before.cellHeight, { steps: 20 })
  await expect.poll(() => gridMetrics(page, id)).toMatchObject({ w, h })
  await checkPreview?.()
  await page.mouse.up()
  await expectAligned(page)
}

test('editing guides align with card borders at every viewport size and in both themes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Mobile editing uses a single-column flow.')
  test.setTimeout(90_000)
  const saved = calendarSettings()
  saved.preferences.transactionSheetViewMode = 'inline'
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page)
  await testInfo.attach('initial-layout-geometry', { body: JSON.stringify(await layoutGeometry(page), null, 2), contentType: 'application/json' })
  await page.locator('.calendar-dashboard').screenshot({ path: testInfo.outputPath('layout-editing.png') })
  await expectAligned(page)
  for (const [width, height] of [[2560, 1440], [1920, 1200], [1536, 960], [1366, 768], [1280, 800], [1024, 900], [1440, 900]]) {
    await page.setViewportSize({ width, height })
    await expectAligned(page)
  }
  await page.getByRole('button', { name: '다크 테마', exact: true }).click()
  await expectAligned(page)
  await page.locator('.calendar-dashboard').screenshot({ path: testInfo.outputPath('layout-editing-dark.png') })
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('dragged and resized cards snap to the same cells and retain their coordinates after save and reload', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Mobile editing uses a single-column flow.')
  test.setTimeout(90_000)
  const saved = calendarSettings()
  saved.preferences.transactionSheetViewMode = 'inline'
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page)
  const quickHeight = (await gridMetrics(page, 'quick-entry')).h
  await resizePanel(page, 'quick-entry', 2, quickHeight)
  await expect.poll(() => page.locator('.household-entry-panel').evaluate(element => element.scrollHeight > element.clientHeight && getComputedStyle(element).overflowY === 'auto')).toBe(true)
  await expectAligned(page)
  await dragPanel(page, 'quick-entry', 1, 0)
  await resizePanel(page, 'calendar', 5, 3)
  const edited = (await layoutGeometry(page)).panels.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
  expect(state.writes).toEqual([])
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(page.locator(gridSelector)).toHaveCount(0)
  await expect(page.locator('.household-calendar-layout-guide')).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
  // A width-only resize and a move leave the assigned row count unchanged.
  expect(state.saved.layout.find(panel => panel.id === 'calendar-query').y).toBe(2)
  expect(state.saved.layout.find(panel => panel.id === 'calendar')).toMatchObject({ x: 0, w: 5, h: 3 })
  expect(state.saved.layout.find(panel => panel.id === 'quick-entry')).toMatchObject({ x: 7, y: 3, w: 2, h: saved.layout.find(item => item.id === 'quick-entry').h })
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await openLayoutEditor(page)
  await expectAligned(page)
  expect((await layoutGeometry(page)).panels.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))).toEqual(edited)
  await page.locator('.calendar-dashboard').screenshot({ path: testInfo.outputPath('layout-after-move-resize-reload.png') })
  expect(state.errors).toEqual([])
})

test('saved holes close and a scrolled drop below the calendar stays there after save', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Exercises the desktop grid and a mouse drag across scroll.')
  await page.setViewportSize({ width: 2560, height: 1440 })
  const saved = calendarSettings()
  saved.layout = saved.layout.map(panel => ({ ...panel, y: panel.y + (panel.id === 'aggregate' ? 6 : 10) }))
  saved.layout.push({ id: 'calendar-query', x: 0, y: 9, w: 9, h: 1 })
  const state = await mockPersonalization(page, { saved })
  const aggregate = page.locator('[data-calendar-panel-id="aggregate"]')
  const calendar = page.locator('[data-calendar-panel-id="calendar"]')
  const quick = page.locator('[data-calendar-panel-id="quick-entry"]')
  const query = page.locator('[data-calendar-panel-id="calendar-query"]')
  const board = page.locator('.calendar-dashboard-grid')
  await expect.poll(async () => (await aggregate.boundingBox()).y - (await board.boundingBox()).y).toBe(0)
  await expect.poll(async () => {
    const a = await aggregate.boundingBox()
    return (await query.boundingBox()).y - a.y - a.height
  }).toBe(0)
  expect(state.writes).toEqual([])

  await openLayoutEditor(page, 3)
  const dropRow = Math.max(...(await layoutGeometry(page)).panels.map(panel => panel.y + panel.h)) - 1
  const cell = board.locator('.household-calendar-layout-guide > span').nth(dropRow * 9)
  const handle = aggregate.locator('[data-palette-move]')
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await handle.boundingBox(), startY = box.y + box.height / 2, x = box.x + box.width / 2
  const grabOffset = startY - (await aggregate.boundingBox()).y
  await page.mouse.move(x, startY)
  await page.mouse.down()
  await page.mouse.move(x, startY + 8)
  // Scroll with the palette held, then drop near the bottom of the last occupied row.
  await cell.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const pitch = (await gridMetrics(page, 'aggregate')).cellHeight
  await page.mouse.move(x, (await board.boundingBox()).y + dropRow * pitch + grabOffset, { steps: 10 })
  await expect(aggregate).toHaveAttribute('data-desktop-palette-moving', 'true')
  const bottom = async () => Math.max(...await Promise.all([calendar, quick].map(async locator => {
    const rect = await locator.boundingBox()
    return rect.y + rect.height
  })))
  const gap = async () => (await aggregate.boundingBox()).y - await bottom()
  await expect.poll(gap).toBe(0)
  await page.mouse.up()
  await expect(aggregate).not.toHaveAttribute('data-desktop-palette-moving', 'true')
  await expectAligned(page)
  await expect.poll(gap).toBe(0)
  expect(state.writes).toEqual([])
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(board).not.toHaveClass(/household-calendar-layout-grid--editing/)
  await expect.poll(gap).toBe(0)
  expect(state.saved.layout.find(panel => panel.id === 'aggregate').h).toBe(saved.layout[0].h)
  expect(state.saved.layout.find(panel => panel.id === 'quick-entry').h).toBe(saved.layout[2].h)
  expect(state.saved.layout.find(panel => panel.id === 'sheet')).toEqual(saved.layout[3])
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect.poll(gap).toBe(0)
  expect(state.writes).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('QHD keeps the grown drop grid and its save controls usable during a drag', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Exercises the desktop grid and a mouse drag.')
  await page.setViewportSize({ width: 2560, height: 1440 })
  const saved = calendarSettings()
  saved.layout = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1 },
    { id: 'calendar', x: 0, y: 1, w: 6, h: 8 },
    { id: 'quick-entry', x: 6, y: 1, w: 3, h: 7 },
    { id: 'aggregate', x: 0, y: 9, w: 6, h: 2 },
  ]
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page, 3)
  const slots = async () => (await layoutGeometry(page)).panels.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
  const start = await slots()
  const guide = page.locator('.household-calendar-layout-guide > span')
  const guideCount = await guide.count()
  const quick = page.locator('[data-calendar-panel-id="quick-entry"]')
  const handle = quick.locator('[data-palette-move]')
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await handle.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
  const source = await gridMetrics(page, 'quick-entry')
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 2 * source.cellWidth, y + source.cellHeight, { steps: 14 })
  await expect(quick).toHaveAttribute('data-desktop-palette-moving', 'true')
  await expect.poll(() => gridMetrics(page, 'quick-entry')).toMatchObject({ x: 4, y: 9 })
  await expect.poll(() => guide.count()).toBeGreaterThan(guideCount)
  await expectAligned(page)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(quick).not.toHaveAttribute('data-desktop-palette-moving', 'true')
  await expect.poll(slots).toEqual(start)
  await expect(guide).toHaveCount(guideCount)
  await expectAligned(page)

  await dragPanel(page, 'quick-entry', -1, 1, { x: 5, y: 9 })
  await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }))
  const save = page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true })
  await expect(save).toBeInViewport()
  await expect.poll(() => save.evaluate(button => {
    const rect = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2))
  })).toBe(true)
  await save.click()
  await expect(page.locator(gridSelector)).toHaveCount(0)
  expect(state.writes).toHaveLength(1)
  expect(state.saved.layout.find(panel => panel.id === 'quick-entry')).toMatchObject({ x: 5, y: 9, w: 3, h: 7 })
  expect(state.errors).toEqual([])
})

test('the resize keys adjust the exact footprint instead of changing the height to fit content', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Exercises the desktop snap grid.')
  await page.setViewportSize({ width: 2560, height: 1440 })
  const saved = calendarSettings()
  saved.layout.find(panel => panel.id === 'quick-entry').h = 3
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page, 3)
  await expect.poll(async () => (await gridMetrics(page, 'quick-entry')).h).toBe(3)
  const before = await gridMetrics(page, 'quick-entry')
  const handle = page.getByRole('button', { name: '빠른 거래 입력 팔레트 크기 조절', exact: true })
  await handle.press('ArrowDown')
  await expect.poll(() => gridMetrics(page, 'quick-entry')).toMatchObject({ x: before.x, y: before.y, w: before.w, h: before.h + 1 })
  await handle.press('ArrowRight')
  await expect.poll(() => gridMetrics(page, 'quick-entry')).toMatchObject({ x: before.x, w: before.w, h: before.h + 1 })
  await expectAligned(page)
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
  expect(state.writes).toEqual([])
  expect(state.saved.layout.find(panel => panel.id === 'quick-entry').h).toBe(3)
})

test('wheel scrolling with a palette held updates the drop in the left columns beneath the calendar', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Exercises a mouse drag and wheel scrolling in the desktop grid.')
  await page.setViewportSize({ width: 1440, height: 720 })
  const saved = calendarSettings()
  saved.layout = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1 },
    { id: 'aggregate', x: 0, y: 1, w: 6, h: 2 },
    { id: 'calendar', x: 0, y: 3, w: 6, h: 3 },
    { id: 'quick-entry', x: 6, y: 1, w: 3, h: 12 },
  ]
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page, 3)
  const aggregate = page.locator('[data-calendar-panel-id="aggregate"]')
  const calendar = page.locator('[data-calendar-panel-id="calendar"]')
  const quick = page.locator('[data-calendar-panel-id="quick-entry"]')
  const handle = aggregate.locator('[data-palette-move]')
  await handle.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  const box = await handle.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2
  const source = await gridMetrics(page, 'aggregate')
  const target = await gridMetrics(page, 'calendar')
  const overflow = (target.y + target.h - source.y) * source.cellHeight - 8
  const startScroll = await page.evaluate(() => window.scrollY)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x, y + 8)
  await expect(aggregate).toHaveAttribute('data-desktop-palette-moving', 'true')
  await page.mouse.wheel(0, overflow)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(startScroll + source.cellHeight)
  const gap = async () => {
    const above = await calendar.boundingBox()
    return (await aggregate.boundingBox()).y - above.y - above.height
  }
  // No extra pointermove after the wheel event. The active outline must still
  // match the final drop, and the taller right-hand panel must not push it down.
  await expect.poll(gap).toBe(0)
  expect((await quick.boundingBox()).y + (await quick.boundingBox()).height).toBeGreaterThan((await aggregate.boundingBox()).y)
  await page.mouse.up()
  await expect.poll(gap).toBe(0)
  expect(state.writes).toEqual([])
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(page.locator(gridSelector)).toHaveCount(0)
  expect(state.saved.layout.find(panel => panel.id === 'aggregate')).toMatchObject({ x: 0, y: 4, w: 6, h: 2 })
  await page.reload()
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect.poll(gap).toBe(0)
  expect(state.errors).toEqual([])
})

test('shrinking the calendar does not move the palette below it', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'Exercises the desktop grid resize handle.')
  const saved = calendarSettings()
  saved.layout = [
    { id: 'calendar-query', x: 0, y: 0, w: 9, h: 1 },
    { id: 'calendar', x: 0, y: 1, w: 6, h: 6 },
    { id: 'quick-entry', x: 6, y: 1, w: 3, h: 12 },
    { id: 'aggregate', x: 0, y: 7, w: 6, h: 2 },
  ]
  const state = await mockPersonalization(page, { saved })
  await openLayoutEditor(page, 3)
  const belowCalendar = async () => {
    const above = await gridMetrics(page, 'calendar')
    const below = await gridMetrics(page, 'aggregate')
    return below.y - above.y - above.h
  }
  await expect.poll(belowCalendar).toBe(0)
  await resizePanel(page, 'calendar', 6, 4, async () => await expect.poll(belowCalendar).toBe(2))
  await expect.poll(belowCalendar).toBe(2)
  expect(state.writes).toEqual([])
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
  expect(state.saved.layout.find(panel => panel.id === 'calendar').h).toBe(6)
  expect(state.errors).toEqual([])
})

test('switching to mobile hides the grid guides and returning to desktop restores alignment without saving', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'The desktop context also verifies the mobile viewport transition.')
  const state = await mockPersonalization(page)
  await openLayoutEditor(page, 3)
  const before = (await layoutGeometry(page)).panels.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator(gridSelector)).toHaveCount(0)
  await expect(page.locator('.household-calendar-layout-guide')).toHaveCount(0)
  const panels = await page.locator('[data-calendar-panel-id]').evaluateAll(items => items.map(item => {
    const { left, right } = item.getBoundingClientRect()
    return { left, right }
  }))
  for (const panel of panels) { expect(panel.left).toBeGreaterThanOrEqual(0); expect(panel.right).toBeLessThanOrEqual(391) }
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator(gridSelector).locator(':scope > [data-calendar-panel-id]:not(.calendar-query-item)')).toHaveCount(3)
  await expectAligned(page)
  expect((await layoutGeometry(page)).panels.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))).toEqual(before)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})
