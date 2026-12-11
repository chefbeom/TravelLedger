import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveStandardBrief } from '../../src/lib/ledgerStandardBrief.js'

test('older annual reports reuse stored daily totals without inventing missing transaction counts', () => {
  const report = {
    analysisLevel: 'STANDARD', metrics: { totalExpense: 18000 },
    categories: [{ label: '식비', amount: 5000 }, { label: '취미', amount: 12000 }, { label: '미분류', amount: 1000 }],
    evidence: [{ id: 'category-1', label: '식비', count: 3 }, { id: 'category-2', label: '취미', count: 1 },
      { id: 'category-3', label: '미분류', count: 1 }, { id: 'growth-1', label: '식비', count: 99 }],
    trend: [
      { date: '2026-11-01', amount: 5000 }, { date: '2026-11-30', amount: 0 },
      { date: '2026-12-01', amount: 1000 }, { date: '2026-12-10', amount: 12000 },
    ],
  }
  const brief = resolveStandardBrief(report, 'YEAR')
  assert.equal(brief.leading.label, '취미')
  assert.equal(brief.frequent.label, '식비')
  assert.equal(brief.frequent.count, 3)
  assert.equal(brief.uncategorizedCount, 1)
  assert.deepEqual(brief.months.map(row => [row.month, row.amount, row.partial]), [['2026-11', 5000, false], ['2026-12', 13000, true]])
  assert.equal(brief.peaks[0].date, '2026-12-10')
  assert.equal(brief.peaks[0].count, undefined)
  assert.deepEqual(resolveStandardBrief(report, 'WEEK').months, [])
})

test('new saved general brief wins and other report levels are unaffected', () => {
  const brief = { peaks: [{ date: '2026-12-01', amount: 500, count: 2 }], months: [] }
  assert.equal(resolveStandardBrief({ analysisLevel: 'STANDARD', standardBrief: brief }, 'YEAR'), brief)
  assert.equal(resolveStandardBrief({ analysisLevel: 'DEEP', standardBrief: brief }, 'YEAR'), null)
})
