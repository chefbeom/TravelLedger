import test from 'node:test'
import assert from 'node:assert/strict'
import { buildLedgerCalendarView, calendarMoney, moveCalendarFocus } from '../../src/lib/ledgerCalendarView.js'

const day = (date, income, expense, entryCount, inCurrentMonth = true) => ({ date, inCurrentMonth, summary: { income, expense, entryCount } })

test('month totals exclude spillover dates and changing the display filter leaves totals unchanged', () => {
  const weeks = [[day('2026-09-30', 0, 8400, 1, false), day('2026-10-01', 14000, 2800, 3), day('2026-10-02', 0, 0, 0)]]
  const view = buildLedgerCalendarView(weeks, 'net', true)
  assert.deepEqual(view.totals, { income: 14000, expense: 2800, balance: 11200, count: 3 })
  assert.equal(view.byDate.get('2026-10-02').amounts.length, 0)
  const expenseOnly = buildLedgerCalendarView(weeks, 'expense', true)
  assert.deepEqual(expenseOnly.totals, view.totals)
  assert.deepEqual(expenseOnly.byDate.get('2026-10-01').amounts.map(({ kind }) => kind), ['expense'])
  assert.equal(buildLedgerCalendarView(weeks, 'net', false).totals.expense, 11200)
})

test('compact Korean amounts keep the sign and accessible day descriptions keep the exact amount', () => {
  assert.equal(calendarMoney(-999_999_999_999, { compact: true }), '−1조')
  assert.equal(calendarMoney(18900, { compact: true, showPlus: true }), '+1.9만')
  assert.equal(calendarMoney(-875, { compact: true }), '−875')
  const view = buildLedgerCalendarView([[day('2026-10-22', 150000, -18900, 2)]], 'net', true)
  const cell = view.byDate.get('2026-10-22')
  assert.equal(cell.amounts[0].full, '+18,900')
  assert.match(cell.description, /거래 2건, 지출 −18,900원, 수입 150,000원/)
})

test('calendar arrow keys move across rows and Home and End stay in the same week', () => {
  const dates = Array.from({ length: 14 }, (_, index) => `2026-10-${String(index + 1).padStart(2, '0')}`)
  assert.equal(moveCalendarFocus(dates, '2026-10-06', 'ArrowDown'), '2026-10-13')
  assert.equal(moveCalendarFocus(dates, '2026-10-08', 'ArrowLeft'), '2026-10-07')
  assert.equal(moveCalendarFocus(dates, '2026-10-05', 'Home'), '2026-10-01')
  assert.equal(moveCalendarFocus(dates, '2026-10-12', 'End'), '2026-10-14')
  assert.equal(moveCalendarFocus(dates, '2026-10-01', 'ArrowUp'), null)
})
