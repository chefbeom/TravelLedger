import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('palette privacy removes amounts, sensitive titles, tooltips and charts and restores them', async () => {
  const values = new Map()
  globalThis.window = {
    localStorage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) },
    addEventListener() {}, removeEventListener() {},
  }
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  try {
    const { useAmountPrivacy } = await server.ssrLoadModule('/src/lib/amountPrivacy.js')
    const Kpi = (await server.ssrLoadModule('/src/features/palette/palettes/KpiPalette.vue')).default
    const Calendar = (await server.ssrLoadModule('/src/features/palette/palettes/CalendarPalette.vue')).default
    const privacy = useAmountPrivacy()
    const kpiProps = { config: { size: '3x2' }, data: {
      sensitiveText: true, value: '₩123,456', meta: '비밀 123456',
      rows: [{ label: '점심 123456원', meta: '결제 123456', value: '₩123,456' }],
      bars: [{ label: '지출', value: 123456, percent: 75 }],
    } }
    const calendarProps = { config: { size: '3x2' }, data: { weeks: [[{
      date: '2026-01-01', dayNumber: 1, inCurrentMonth: true, summary: { expense: 123456 },
    }]] } }
    const render = (component, props) => renderToString(createSSRApp({ render: () => h(component, props) }))
    let kpi = await render(Kpi, kpiProps)
    let calendar = await render(Calendar, calendarProps)
    assert.match(kpi, /₩123,456/)
    assert.match(calendar, /123k/)
    privacy.hide()
    kpi = await render(Kpi, kpiProps)
    calendar = await render(Calendar, calendarProps)
    assert.match(kpi, /•••/)
    assert.doesNotMatch(kpi, /123[,.]?456|75%|점심|비밀|결제 123456|kpi-palette__bars|title="점심/)
    assert.match(calendar, /•••/)
    assert.doesNotMatch(calendar, /123k|is-negative|calendar-palette__marker/)
    privacy.show()
    assert.match(await render(Kpi, kpiProps), /₩123,456/)
    assert.match(await render(Calendar, calendarProps), /123k/)
    privacy.dispose()
  } finally {
    await server.close()
    delete globalThis.window
  }
})
