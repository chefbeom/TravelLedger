import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'
import { ensureCalendarQueryPalette } from '../src/lib/calendarQueryLayout.js'
import { CALENDAR_DESKTOP_CELL_HEIGHT } from '../src/lib/calendarPersonalization.js'

const baseURL = process.env.E2E_BASE_URL || process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:5173'
const panels = page => page.locator('.calendar-dashboard-grid > [data-calendar-panel-id]')
const coreLayout = layout => layout.map(({ id, x, y, w, h }) => ({ id, x, y, w, h }))

async function geometry(page) {
  return panels(page).evaluateAll(elements => elements.map(element => ({
    id: element.dataset.calendarPanelId,
    column: element.style.gridColumn,
    row: element.style.gridRow,
    width: Math.round(element.getBoundingClientRect().width),
    height: Math.round(element.getBoundingClientRect().height),
  })))
}

async function desktopFrame(page) {
  return page.locator('.calendar-dashboard-grid').evaluate(grid => {
    const rect = grid.getBoundingClientRect()
    const viewport = document.documentElement.clientWidth
    const overflow = document.documentElement.scrollWidth - viewport
    return {
      width: grid.clientWidth, viewport, leftGutter: rect.left, rightGutter: viewport - rect.right,
      horizontalOverflow: overflow,
      overflowSources: overflow > 1 ? Array.from(document.querySelectorAll('.app-shell *'))
        .filter(node => node.getBoundingClientRect().right > viewport + 1).slice(0, 12)
        .map(node => String(node.getAttribute('class') || node.nodeName)) : [],
      pitch: parseFloat(getComputedStyle(grid).getPropertyValue('--calendar-layout-cell-height')),
      panels: [...grid.querySelectorAll(':scope > [data-calendar-panel-id]')].map(panel => [
        panel.dataset.calendarPanelId, panel.style.gridColumn, panel.style.gridRow, Math.round(panel.getBoundingClientRect().height),
      ]),
      widgets: [...grid.querySelectorAll('.calendar-widget')].map(card => [
        card.dataset.aggregateIndex, card.dataset.widgetGridX, card.dataset.widgetGridY,
        card.dataset.widgetGridColumns, card.dataset.widgetGridRows, Math.round(card.getBoundingClientRect().height),
      ]),
      quickEntryIsContained: (() => {
        const entry = grid.querySelector('.household-entry-panel')
        return entry.scrollHeight - entry.clientHeight <= 1 || getComputedStyle(entry).overflowY === 'auto'
      })(),
    }
  })
}

test('laptop, FHD and QHD keep the ledger dashboard width when entering the calendar', async ({ browser }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Creates independent desktop browser contexts explicitly.')
  const saved = calendarSettings()
  saved.layout = ensureCalendarQueryPalette(saved.layout)
  saved.widgets = saved.widgets.map((item, index) => ({
    ...item, kind: index === 5 ? 'TOTAL' : item.kind, cardColumns: index === 3 ? 3 : 2, cardRows: index === 3 ? 2 : 1,
  }))
  const staleLayout = saved.layout.map(panel => ({ ...panel, y: panel.y + 10 }))
  let state, reference
  for (const [width, height, deviceScaleFactor] of [[2560, 1440, 1], [2048, 1152, 1.25], [1920, 1080, 1], [1366, 768, 2]]) {
    const context = await browser.newContext({ baseURL, viewport: { width, height }, deviceScaleFactor })
    try {
      const page = await context.newPage()
      await page.addInitScript(layout => {
        localStorage.setItem('calen-household-calendar-panel-layout:v3:2', JSON.stringify({ layout, savedAt: Date.now() + 999999 }))
      }, staleLayout)
      state = await mockPersonalization(page, { saved, sharedStore: state })
      await expect(page.locator('html')).toHaveAttribute('data-layout-mode', 'desktop')
      const shellBounds = () => page.locator('.main-shell--standalone').evaluate(element => {
        const { x, width } = element.getBoundingClientRect()
        return { x, width, maxWidth: getComputedStyle(element).maxWidth }
      })
      await page.getByRole('button', { name: '대시보드', exact: true }).click()
      await expect(page.locator('.calendar-dashboard-grid')).toHaveCount(0)
      const dashboardBounds = await shellBounds()
      await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
      await expect(page.locator('.calendar-dashboard-grid')).toBeVisible()
      await expect.poll(shellBounds).toEqual(dashboardBounds)
      if (width >= 1920) expect(dashboardBounds.width).toBeLessThan(width)
      await expect.poll(() => page.evaluate(() =>
        JSON.parse(localStorage.getItem('calen-household-calendar-panel-layout:v3:2')).layout)).toEqual(saved.layout)
      await page.evaluate(() => document.fonts.ready)
      await expect.poll(async () => (await desktopFrame(page)).quickEntryIsContained).toBe(true)
      const current = await desktopFrame(page)
      expect(current.pitch).toBe(CALENDAR_DESKTOP_CELL_HEIGHT)
      expect(current.width, `calendar width at ${width}px`).toBeLessThanOrEqual(dashboardBounds.width)
      expect(current.width).toBeGreaterThanOrEqual(dashboardBounds.width - 64)
      expect(current.leftGutter).toBeGreaterThanOrEqual(0)
      expect(current.rightGutter).toBeGreaterThanOrEqual(-1)
      expect(current.horizontalOverflow, `horizontal overflow at ${width}px: ${current.overflowSources.join(', ')}`).toBeLessThanOrEqual(1)
      if (reference) {
        await expect.poll(async () => (await desktopFrame(page)).panels).toEqual(reference.panels)
        await expect.poll(async () => (await desktopFrame(page)).widgets).toEqual(reference.widgets)
      } else {
        reference = current
      }
    } finally {
      await context.close()
    }
  }
  expect(state.writes).toEqual([])
  expect(state.saved).toEqual(saved)
  expect(state.errors).toEqual([])
})

test('mobile palettes use the viewport width without root style leaks', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const state = await mockPersonalization(page)
  await expect(page.locator('html')).toHaveAttribute('data-layout-mode', 'mobile')
  await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width))).toBe(390)
  await expect.poll(() => page.locator('.calendar-dashboard-grid').evaluate(element => Math.round(element.getBoundingClientRect().width))).toBeGreaterThan(350)
  for (const width of [320, 430, 760]) {
    await page.setViewportSize({ width, height: 844 })
    await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width))).toBe(width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: '가계부 분석', exact: true }).click()
  await expect(page.getByRole('heading', { name: '가계부 분석', exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width))).toBe(390)
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Math.round(document.documentElement.getBoundingClientRect().width))).toBe(390)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('mobile palette and widget edits preserve desktop layout and survive another mobile session', async ({ browser }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'This case creates both desktop and mobile browser contexts itself.')
  const desktop = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
  const mobile = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  try {
    const desktopPage = await desktop.newPage()
    const saved = calendarSettings()
    saved.layout = ensureCalendarQueryPalette(saved.layout)
    saved.widgets[0].cardColumns = 2
    saved.widgets[0].cardRows = 1
    const state = await mockPersonalization(desktopPage, { saved })
    await expect.poll(() => desktopPage.locator('.calendar-dashboard-grid').evaluate(grid => grid.querySelector('[data-calendar-panel-id="calendar"]').style.gridRow)).not.toBe('')
    const originalLayout = coreLayout(structuredClone(state.saved.layout))
    const originalWidgets = structuredClone(state.saved.widgets)
    const originalDesktop = await geometry(desktopPage)

    const phone = await mobile.newPage()
    await mockPersonalization(phone, { sharedStore: state })
    await phone.getByRole('button', { name: '대시보드 편집', exact: true }).click()
    await phone.locator('[data-calendar-panel-id="aggregate"]').getByRole('button', { name: '사용자 설정 집계 팔레트 이동', exact: true }).press('ArrowDown')
    await phone.locator('[data-calendar-panel-id="calendar"]').getByRole('button', { name: '달력 팔레트 크기 조절', exact: true }).press('ArrowDown')
    const first = phone.locator('.calendar-widget[data-aggregate-index="0"]')
    await first.getByRole('button', { name: /위젯 이동/ }).press('ArrowDown')
    await first.getByRole('button', { name: /위젯 설정/ }).click()
    const inspector = phone.getByRole('region', { name: '위젯 직접 편집', exact: true })
    await expect(inspector.getByRole('combobox', { name: '카드 높이 (칸)', exact: true })).toHaveValue('')
    await expect(inspector.getByRole('button', { name: '앞으로', exact: true })).toBeEnabled()
    await inspector.getByRole('button', { name: '앞으로', exact: true }).click()
    await expect(phone.locator('.calendar-widget').first()).toHaveAttribute('data-aggregate-index', '0')
    await first.getByRole('button', { name: /위젯 설정/ }).click()
    await expect(inspector.getByRole('button', { name: '뒤로', exact: true })).toBeEnabled()
    await inspector.getByRole('button', { name: '뒤로', exact: true }).click()
    await first.getByRole('button', { name: /위젯 크기 조절/ }).press('ArrowDown')
    await phone.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
    await expect(phone.locator('.calendar-draft-toolbar')).toHaveCount(0)

    expect(coreLayout(state.saved.layout)).toEqual(originalLayout)
    expect(state.saved.widgets[0].cardColumns).toBe(originalWidgets[0].cardColumns)
    expect(state.saved.widgets[0].cardRows).toBe(originalWidgets[0].cardRows)
    const aggregate = state.saved.layout.find(item => item.id === 'aggregate')
    expect(aggregate.mobileOrder).toBeGreaterThan(0)
    expect(aggregate.mobileWidgetOrder.slice(0, 2)).toEqual([1, 0])
    expect(aggregate.mobileWidgetRows[0]).toBeGreaterThan(0)
    expect(state.saved.layout.find(item => item.id === 'calendar').mobileHeight).toBeGreaterThan(originalLayout.find(item => item.id === 'calendar').h)

    await desktopPage.reload()
    await desktopPage.getByRole('button', { name: '달력 가계부', exact: true }).click()
    await expect.poll(() => geometry(desktopPage)).toEqual(originalDesktop)
    await phone.reload()
    await phone.getByRole('button', { name: '달력 가계부', exact: true }).click()
    await expect.poll(() => phone.locator('.calendar-widget').first().getAttribute('data-aggregate-index')).toBe('1')
    await expect.poll(() => panels(phone).evaluateAll(elements => elements.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0].dataset.calendarPanelId)).toBe('calendar-query')
    expect(state.writes).toHaveLength(1)
    expect(state.errors).toEqual([])
  } finally {
    await mobile.close()
    await desktop.close()
  }
})
