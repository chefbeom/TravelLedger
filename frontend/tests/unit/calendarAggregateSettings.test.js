import test from 'node:test'
import assert from 'node:assert/strict'
import { aggregateWidgetKindChange, normalizeAggregateWidgetSettings, patchAggregateWidgetSettings, serializeAggregateWidgetSettings } from '../../src/lib/calendarAggregateSettings.js'
import { resolvedWidgetGrid } from '../../src/lib/calendarWidgetGrid.js'

test('legacy pixel frames and explicit cell dimensions round-trip without converting the stored format', () => {
  const payments = [{ id: 99 }]
  const draft = normalizeAggregateWidgetSettings([
    { kind: 'PAYMENT_METHOD', paymentMethodId: '99', layoutX: 1, cardWidth: 380, cardHeight: 235 },
    { kind: 'MONTHLY_CUMULATIVE_CHART', layoutX: 2, layoutW: 3, cardColumns: 6, cardRows: 4, showIncomeCumulative: false, showExpenseCumulative: false },
  ], payments)
  const payload = serializeAggregateWidgetSettings(draft)
  assert.equal(payload.length, 6)
  assert.equal(payload[0].paymentMethodId, 99)
  assert.deepEqual([payload[0].cardWidth, payload[0].cardHeight, payload[0].cardColumns, payload[0].cardRows], [380, 235, 0, 0])
  assert.deepEqual([payload[1].layoutW, payload[1].cardColumns, payload[1].cardRows, payload[1].showExpenseCumulative], [3, 6, 4, true])
  assert.deepEqual(serializeAggregateWidgetSettings(normalizeAggregateWidgetSettings(payload, payments)), payload)
})

test('resizing one widget updates only its new grid dimensions and keeps legacy metadata stable', () => {
  const draft = normalizeAggregateWidgetSettings()
  const updated = patchAggregateWidgetSettings(draft, 0, { cardColumns: 6, cardRows: 4, title: '팔레트 크기' })
  assert.deepEqual(resolvedWidgetGrid(updated[0]), { cardColumns: 6, cardRows: 4 })
  assert.deepEqual(updated[0], { ...draft[0], cardColumns: 6, cardRows: 4, title: '팔레트 크기' })
  assert.equal(updated[1], draft[1])
  assert.equal(updated[3], draft[3])
  assert.equal(serializeAggregateWidgetSettings(updated)[0].layoutW, 1)
})

test('changing a widget kind revalidates legacy settings without dropping other widgets', () => {
  const draft = normalizeAggregateWidgetSettings()
  const chart = 3, before = draft[chart]
  const updated = patchAggregateWidgetSettings(draft, chart, aggregateWidgetKindChange(before, 'MONTHLY_GOAL'))
  const payload = serializeAggregateWidgetSettings(updated)
  assert.deepEqual([payload[chart].kind, payload[chart].period, payload[chart].amountType, payload[chart].layoutW], ['MONTHLY_GOAL', 'MONTH', 'EXPENSE', 1])
  assert.equal(payload[chart].cardColumns, before.cardColumns)
  assert.equal(payload.length, draft.length)
})
