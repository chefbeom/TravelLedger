import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization, withFirstWidgetResizeRoom } from './fixtures/calendarPersonalization.js'

function twoRowSettings() {
  const settings = calendarSettings()
  settings.layout = settings.layout.map(panel => ({ ...panel, ...(panel.id === 'aggregate' ? { h: 2 } : {}) }))
  const kinds = ['TOTAL', 'PAYMENT_METHOD', 'MONTHLY_CUMULATIVE_CHART', 'TOTAL', 'PAYMENT_METHOD', 'TOTAL']
  const titles = ['이번 달 총 지출 합계', '올해 가족 카드 지출 합계', '이번 달 누적 그래프', '이번 달 현대 네이버 카드 지출 합계', '올해 현대 네이버 카드 지출 합계', '이번 달 가족 카드 지출 합계']
  return {
    ...settings,
    widgets: settings.widgets.map((item, index) => ({ ...item, kind: kinds[index], title: titles[index],
      cardColumns: index === 2 ? 3 : 2, cardRows: index === 2 ? 2 : 1,
      paymentMethodId: kinds[index] === 'PAYMENT_METHOD' ? 103 : null, hidden: false })),
  }
}

async function measure(page) {
  return page.locator('[data-calendar-panel-id="aggregate"]').evaluate(palette => {
    const panel = palette.querySelector('.household-aggregate-panel')
    const grid = panel.querySelector('.household-aggregate-grid')
    const board = palette.closest('.calendar-dashboard')
    const outerPitch = parseFloat(getComputedStyle(board).getPropertyValue('--calendar-layout-cell-height'))
    const innerPitch = parseFloat(getComputedStyle(grid).gridAutoRows) + parseFloat(getComputedStyle(grid).rowGap)
    const panelRect = panel.getBoundingClientRect()
    const cards = [...grid.querySelectorAll('.calendar-widget')].map(card => {
      const rect = card.getBoundingClientRect()
      const copy = card.querySelector('.household-aggregate-card__copy').getBoundingClientRect()
      const amount = card.querySelector('.household-aggregate-card__copy > strong')
      return { x: Number(card.dataset.widgetGridX), y: Number(card.dataset.widgetGridY),
        w: Number(card.dataset.widgetGridColumns), h: Number(card.dataset.widgetGridRows),
        top: rect.top, bottom: rect.bottom, height: rect.height,
        overflowY: Math.max(0, card.scrollHeight - card.clientHeight), scrollMode: getComputedStyle(card).overflowY,
        overflowX: Math.max(0, card.scrollWidth - card.clientWidth),
        amountFits: amount.scrollWidth <= amount.clientWidth + 1,
        copyContained: copy.top >= rect.top && copy.bottom <= rect.bottom + 1 && copy.left - rect.left >= 6 }
    })
    return { outerPitch, innerPitch, panelHeight: panelRect.height,
      panelOverflowY: Math.max(0, panel.scrollHeight - panel.clientHeight), scrollMode: getComputedStyle(panel).overflowY,
      panelOverflowX: Math.max(0, panel.scrollWidth - panel.clientWidth),
      panelBottom: panelRect.bottom, cards }
  })
}

test('two rows of aggregate widgets keep their exact cells in view and edit modes', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'Desktop matrix explicitly checks both viewport sizes.')
  const state = await mockPersonalization(page, { saved: twoRowSettings(), entryOverrides: { amount: 10841984 } })
  for (const width of [2560, 1600, 1366, 1024]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const editing of [false, true]) {
      if (editing) {
        await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
        await expect(page.locator('.calendar-dashboard')).toHaveClass(/calendar-dashboard--editing/)
      }
      const layout = await measure(page)
      expect(layout.cards).toHaveLength(6)
      expect(Math.max(...layout.cards.map(card => card.y + card.h))).toBe(2)
      expect(Math.abs(layout.panelHeight - (2 * layout.outerPitch - 8))).toBeLessThan(2)
      if (layout.panelOverflowY > 1) expect(layout.scrollMode).toBe('auto')
      expect(layout.panelOverflowX).toBeLessThanOrEqual(1)
      expect(layout.cards.map(card => card.overflowX), `card width at ${width}`).toEqual([0, 0, 0, 0, 0, 0])
      for (const card of layout.cards) {
        expect(Math.abs(card.height - (card.h * layout.innerPitch - 8))).toBeLessThan(1)
        expect(card.overflowY).toBeLessThanOrEqual(1)
        expect(card.scrollMode).toBe('clip')
        expect(card.copyContained).toBe(true)
        expect(card.amountFits).toBe(true)
      }
      if (editing) {
        await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
      }
    }
  }
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('mobile and long configured text remain readable without nested aggregate scroll', async ({ page }) => {
  const settings = twoRowSettings()
  settings.widgets[0].title = '아주 긴 제목도 개인 설정을 유지하면서 카드 안에서 모두 보이도록 확인하는 집계 항목'
  settings.widgets[0].textSize = 'LARGE'
  settings.widgets[0].textColor = 'MINT'
  await page.setViewportSize({ width: 390, height: 844 })
  const state = await mockPersonalization(page, { saved: settings })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    for (const editing of [false, true]) {
      if (editing) await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
      await expect.poll(async () => {
        const current = await measure(page)
        return Math.max(current.panelOverflowY, ...current.cards.map(card => card.overflowY))
      }).toBeLessThanOrEqual(1)
      const layout = await measure(page)
      expect(layout.panelOverflowX).toBeLessThanOrEqual(1)
      expect(layout.cards.map(card => card.overflowX)).toEqual([0, 0, 0, 0, 0, 0])
      for (const card of layout.cards) expect(card.bottom).toBeLessThanOrEqual(layout.panelBottom + 1)
      await expect(page.locator('.calendar-widget').first()).toHaveAttribute('data-aggregate-text-size', 'LARGE')
      await expect(page.locator('.calendar-widget').first()).toHaveAttribute('data-aggregate-text-color', 'MINT')
      const queryTop = (await page.locator('[data-calendar-panel-id="calendar-query"]').boundingBox()).y
      expect(queryTop).toBeGreaterThanOrEqual(layout.panelBottom - 1)
      if (editing) await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '취소', exact: true }).click()
    }
  }
  expect(state.writes).toEqual([])
  expect(state.saved.widgets[0]).toMatchObject({ cardRows: 1, textSize: 'LARGE', textColor: 'MINT' })
  expect(state.errors).toEqual([])
})

test('moving another palette does not change the aggregate footprint', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  await page.setViewportSize({ width: 1024, height: 900 })
  const saved = twoRowSettings()
  const state = await mockPersonalization(page, { saved })
  await expect.poll(async () => (await measure(page)).panelHeight).toBe(248)
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  const handle = page.getByRole('button', { name: '날짜·조회 팔레트 이동', exact: true })
  await handle.press('ArrowDown')
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(page.locator('.calendar-draft-toolbar')).toHaveCount(0)
  expect(state.saved.layout.find(panel => panel.id === 'aggregate')).toEqual({ id: 'aggregate', x: 0, y: 0, w: 9, h: 2 })
  expect(state.saved.layout.find(panel => panel.id === 'calendar-query').y).toBeGreaterThan(state.saved.layout.find(panel => panel.id === 'calendar').y)
  expect(state.saved.widgets.map(widget => widget.cardRows)).toEqual([1, 1, 2, 1, 1, 1])
  expect(state.errors).toEqual([])
})

test('long text stays within one row before and after a width-only resize', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  await page.setViewportSize({ width: 1024, height: 900 })
  const saved = withFirstWidgetResizeRoom(twoRowSettings())
  saved.widgets[0].textSize = 'LARGE'
  saved.widgets[0].title = '긴 집계 카드 제목을 표시할 때 임시로 늘어난 높이까지 설정에 저장되지 않는지 확인'
  const state = await mockPersonalization(page, { saved })
  const card = page.locator('.calendar-widget[data-aggregate-index="0"]')
  await expect(card).toHaveAttribute('data-widget-rows', '1')
  await expect(card).toHaveAttribute('data-widget-grid-rows', '1')
  await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
  const handle = card.getByRole('button', { name: /위젯 크기 조절/ })
  await handle.scrollIntoViewIfNeeded()
  const rect = await handle.boundingBox()
  const pitch = await card.evaluate(element => (element.parentElement.clientWidth + 8) / 9)
  const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + pitch, y, { steps: 12 })
  await page.mouse.up()
  await expect(card).toHaveAttribute('data-widget-columns', '3')
  await expect(card).toHaveAttribute('data-widget-rows', '1')
  await page.locator('.calendar-draft-toolbar').getByRole('button', { name: '변경사항 저장', exact: true }).click()
  await expect(page.locator('.calendar-draft-toolbar')).toHaveCount(0)
  expect(state.saved.widgets[0]).toMatchObject({ cardColumns: 3, cardRows: 1 })
  expect(state.errors).toEqual([])
})

test('one-row goal cards keep the title, amount and progress inside the card', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  const saved = twoRowSettings()
  saved.widgets[0] = { ...saved.widgets[0], kind: 'MONTHLY_GOAL', monthlyExpenseTarget: 12000000,
    singleExpenseLimit: 1000000, textSize: 'LARGE', showDetails: true }
  await mockPersonalization(page, { saved, entryOverrides: { amount: 10841984 } })
  const card = page.locator('.calendar-widget[data-aggregate-index="0"]')
  await expect(card.locator('.household-aggregate-goal__stats')).toBeVisible()
  for (const width of [2560, 1480, 1024]) {
    await page.setViewportSize({ width, height: 1000 })
    const [first] = (await measure(page)).cards
    expect(first.copyContained).toBe(true)
    expect(first.amountFits).toBe(true)
    expect(first.overflowY).toBeLessThanOrEqual(1)
  }
})

test('compact large-text cards have no internal scrollbars at different zoom levels', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop')
  const saved = twoRowSettings()
  saved.widgets = saved.widgets.map(widget => ({ ...widget, textSize: 'LARGE' }))
  await mockPersonalization(page, { saved, entryOverrides: { amount: 10897324 } })
  for (const width of [1024, 1600, 2560]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const zoom of [1, 1.25, 1.5]) {
      await page.evaluate(value => { document.body.style.zoom = value }, zoom)
      await expect.poll(async () => {
        return page.locator('.calendar-widget').evaluateAll(cards => cards.map(card => {
          const style = getComputedStyle(card)
          const copy = card.querySelector('.household-aggregate-card__copy').getBoundingClientRect()
          const rect = card.getBoundingClientRect()
          return {
            hasScrollbar: ['auto', 'scroll'].includes(style.overflowY) && card.scrollHeight > card.clientHeight,
            copyFits: copy.top >= rect.top - 1 && copy.bottom <= rect.bottom + 1,
          }
        }))
      }).toEqual(Array(6).fill({ hasScrollbar: false, copyFits: true }))
    }
  }
})
