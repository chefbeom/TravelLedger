import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatCurrency, formatCurrencyByCode, formatLedgerAmount } from '../../src/lib/format.js'
import { calendarMoney } from '../../src/lib/ledgerCalendarView.js'

test('stored KRW decimals display rounded to whole won in totals and entries', () => {
  for (const format of [formatCurrency, formatLedgerAmount]) {
    assert.equal(format(1835707.33), '₩1,835,707')
    assert.equal(format(4899.99), '₩4,900')
    assert.equal(format(4900.5), '₩4,901')
    assert.equal(format(-4900.5), '-₩4,901')
  }
  assert.equal(calendarMoney(1835707.33), '1,835,707')
  assert.equal(calendarMoney(-1835707.33), '−1,835,707')
  assert.equal(calendarMoney(4899.99), '4,900')
})

test('foreign currency amounts keep their fractional precision', () => {
  assert.equal(formatCurrencyByCode(12.34, 'USD'), 'US$12.34')
})
