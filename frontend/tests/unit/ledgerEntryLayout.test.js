import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_LEDGER_ENTRY_LAYOUT, LEDGER_ENTRY_LAYOUT_COMBINED, LEDGER_ENTRY_LAYOUT_SCOPE,
  LEDGER_ENTRY_LAYOUT_SEPARATE, RECENT_SESSION_ENTRY_LIMIT, SIMPLE_ENTRY_TAB,
  cacheLedgerEntryLayout, clampIsoDate, createSessionEntryRow, isSeparateLedgerEntryLayout,
  ledgerEntryLayoutPayload, normalizeLedgerEntryLayout, readCachedLedgerEntryLayout,
  reconcileSessionEntries, removeSessionEntry, replaceSessionEntry, resolveEntryKeyAction,
  resolveHouseholdTabForLayout, shiftIsoDate, upsertSessionEntry,
} from '../../src/lib/ledgerEntryLayout.js'

const entry = (id, extra = {}) => ({ id, title: '검증용 식사', amount: 1000, entryDate: '2026-10-15', ...extra })
const row = (id, extra = {}) => createSessionEntryRow(entry(id, extra))
const splitRow = () => createSessionEntryRow([
  entry(21, { amount: 1000.5, splitPaymentGroupId: 'split-test' }),
  entry(22, { amount: 2000.25, splitPaymentGroupId: 'split-test' }),
])
const ids = rows => rows.map(item => item.id)
const freezeRows = rows => Object.freeze(rows.map(item => Object.freeze(item)))

test('layout constants', () => {
  assert.match(LEDGER_ENTRY_LAYOUT_SCOPE, /^[a-z0-9][a-z0-9-]{0,79}$/)
  assert.equal(LEDGER_ENTRY_LAYOUT_COMBINED, 'combined')
  assert.equal(LEDGER_ENTRY_LAYOUT_SEPARATE, 'separate')
  // 기본값을 바꾸면 이 한 줄도 같이 바꾼다.
  assert.equal(DEFAULT_LEDGER_ENTRY_LAYOUT, 'combined')
  assert.equal(SIMPLE_ENTRY_TAB, 'simple-entry')
  assert.equal(RECENT_SESSION_ENTRY_LIMIT, 10)
})

test('layout values are normalized from text or payload objects', () => {
  assert.equal(normalizeLedgerEntryLayout('separate'), 'separate')
  assert.equal(normalizeLedgerEntryLayout('combined'), 'combined')
  assert.equal(normalizeLedgerEntryLayout({ mode: 'separate' }), 'separate')
  for (const value of [undefined, null, [], {}, { mode: 'x' }, 'SEPARATE', 42]) {
    assert.equal(normalizeLedgerEntryLayout(value), DEFAULT_LEDGER_ENTRY_LAYOUT, JSON.stringify(value))
  }
  assert.deepEqual(ledgerEntryLayoutPayload('separate'), { mode: 'separate' })
  assert.deepEqual(ledgerEntryLayoutPayload('x'), { mode: DEFAULT_LEDGER_ENTRY_LAYOUT })
  assert.equal(isSeparateLedgerEntryLayout('separate'), true)
  assert.equal(isSeparateLedgerEntryLayout('combined'), false)
  assert.equal(isSeparateLedgerEntryLayout(undefined), false)
})

test('the simple entry tab is only reachable in the separate layout', () => {
  assert.equal(resolveHouseholdTabForLayout('simple-entry', 'combined'), 'calendar')
  assert.equal(resolveHouseholdTabForLayout('simple-entry', 'separate'), 'simple-entry')
  assert.equal(resolveHouseholdTabForLayout('dashboard', 'combined'), 'dashboard')
})

test('layout cache is kept per user and ignores a missing user', () => {
  assert.equal(readCachedLedgerEntryLayout(1), null)
  cacheLedgerEntryLayout(2, 'separate')
  assert.equal(readCachedLedgerEntryLayout(2), 'separate')
  assert.equal(readCachedLedgerEntryLayout('2'), 'separate')
  assert.equal(readCachedLedgerEntryLayout(1), null)
  cacheLedgerEntryLayout('2', 'x')
  assert.equal(readCachedLedgerEntryLayout(2), DEFAULT_LEDGER_ENTRY_LAYOUT)
  for (const userId of [null, undefined]) {
    assert.doesNotThrow(() => cacheLedgerEntryLayout(userId, 'separate'))
    assert.equal(readCachedLedgerEntryLayout(userId), null)
  }
})

test('a saved entry or split group becomes one row', () => {
  const saved = entry(7, { amount: '1500' })
  const single = createSessionEntryRow(saved)
  assert.deepEqual(single, { id: 7, entry: saved, splitCount: 0, splitGroupId: '', amount: 1500 })
  assert.equal(single.entry, saved)
  assert.deepEqual(createSessionEntryRow([saved]), single)

  const split = splitRow()
  assert.equal(split.id, 21)
  assert.equal(split.entry.id, 21)
  assert.equal(split.splitCount, 2)
  assert.equal(split.splitGroupId, 'split-test')
  assert.equal(split.amount, 3000.75)
  assert.equal(createSessionEntryRow([entry(1, { amount: 0.1 }), entry(2, { amount: 0.2 })]).amount, 0.3)

  for (const value of [null, undefined, {}, [], [{}, entry(1)]]) {
    assert.equal(createSessionEntryRow(value), null, JSON.stringify(value))
  }
})

test('upsert puts the row first, keeps one row per id and honours the limit', () => {
  const rows = freezeRows([row(1), row(2), row(3)])
  assert.deepEqual(ids(upsertSessionEntry(rows, row(4))), [4, 1, 2, 3])
  const updated = row('3', { amount: 5000 })
  const moved = upsertSessionEntry(rows, updated)
  assert.deepEqual(ids(moved), ['3', 1, 2])
  assert.equal(moved[0], updated)
  assert.deepEqual(upsertSessionEntry(rows, null), rows)
  assert.deepEqual(ids(upsertSessionEntry(rows, row(4), 2)), [4, 1])

  let many = []
  for (let id = 1; id <= 11; id += 1) many = upsertSessionEntry(many, row(id))
  assert.deepEqual(ids(many), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  assert.deepEqual(ids(rows), [1, 2, 3])
})

test('replace keeps the position and remove accepts number or text ids', () => {
  const rows = freezeRows([row(1), row(2), row(3)])
  const replacement = row('2', { amount: 7000 })
  const replaced = replaceSessionEntry(rows, replacement)
  assert.equal(replaced[1], replacement)
  assert.deepEqual(ids(replaced), [1, '2', 3])
  assert.deepEqual(replaceSessionEntry(rows, row(9)), rows)
  assert.deepEqual(replaceSessionEntry(rows, null), rows)

  assert.deepEqual(ids(removeSessionEntry(rows, 2)), [1, 3])
  assert.deepEqual(ids(removeSessionEntry(rows, '2')), [1, 3])
  assert.deepEqual(removeSessionEntry(rows, 9), rows)
  assert.deepEqual(ids(rows), [1, 2, 3])
  assert.equal(rows[1].amount, 1000)
})

test('reconcile refreshes returned rows and keeps split totals', () => {
  const rows = freezeRows([row(1), splitRow()])
  const entries = [entry(1, { amount: 4000, title: '검증용 간식' }), entry(21, { amount: 1, title: '검증용 분할' })]
  const [single, split] = reconcileSessionEntries(rows, { entries, from: '2026-10-01', to: '2026-10-31' })
  assert.equal(single.entry, entries[0])
  assert.equal(single.amount, 4000)
  assert.equal(split.entry, entries[1])
  assert.equal(split.amount, 3000.75)
  assert.equal(split.splitCount, 2)
  assert.equal(split.splitGroupId, 'split-test')
  assert.equal(rows[0].amount, 1000)
})

test('reconcile drops a missing row only when its date is inside the known range', () => {
  const rows = freezeRows([
    row(1, { entryDate: '2026-10-01' }),
    row(2, { entryDate: '2026-10-31' }),
    row(3, { entryDate: '2026-09-30' }),
    row(4, { entryDate: '2026-11-01' }),
  ])
  const range = { entries: [], from: '2026-10-01', to: '2026-10-31' }
  assert.deepEqual(ids(reconcileSessionEntries(rows, range)), [3, 4])
  assert.deepEqual(reconcileSessionEntries(rows, { entries: [], to: '2026-10-31' }), rows)
  assert.deepEqual(reconcileSessionEntries(rows, { entries: [], from: '2026-10-01' }), rows)
  assert.deepEqual(reconcileSessionEntries(rows, { entries: [] }), rows)
  assert.deepEqual(reconcileSessionEntries(rows, { entries: null, from: '2026-10-01', to: '2026-10-31' }), rows)
  assert.deepEqual(reconcileSessionEntries(rows), rows)
  assert.equal(rows.length, 4)
})

test('dates are clamped to the given limits', () => {
  const limits = { min: '2026-10-05', max: '2026-10-20' }
  assert.equal(clampIsoDate('2026-10-10', limits), '2026-10-10')
  assert.equal(clampIsoDate('2026-10-01', limits), '2026-10-05')
  assert.equal(clampIsoDate('2026-10-25', limits), '2026-10-20')
  assert.equal(clampIsoDate('2026-10-25', { min: '', max: '' }), '2026-10-25')
  assert.equal(clampIsoDate('2026-10-25'), '2026-10-25')
  assert.equal(clampIsoDate('검증용', limits), '검증용')
  assert.equal(clampIsoDate('', limits), '')
})

test('dates shift across months and years within the limits', () => {
  assert.equal(shiftIsoDate('2026-01-31', 1), '2026-02-01')
  assert.equal(shiftIsoDate('2026-01-01', -1), '2025-12-31')
  assert.equal(shiftIsoDate('2028-02-28', 1), '2028-02-29')
  assert.equal(shiftIsoDate('2026-10-20', 1, { max: '2026-10-20' }), '2026-10-20')
  assert.equal(shiftIsoDate('2026-10-05', -1, { min: '2026-10-05' }), '2026-10-05')
  assert.equal(shiftIsoDate('', 1, { fallback: '2026-10-15' }), '2026-10-16')
  assert.equal(shiftIsoDate(undefined, -1, { fallback: '2026-10-15' }), '2026-10-14')
  assert.equal(shiftIsoDate('', 1), '')
})

test('entry keys follow the simple entry rules', () => {
  const action = input => resolveEntryKeyAction({ key: 'Enter', ...input })
  assert.equal(action({ isComposing: true, field: 'title' }), null)
  assert.equal(action({ keyCode: 229, field: 'title' }), null)
  assert.equal(action({ isComposing: true, ctrlKey: true }), null)
  assert.equal(action({ submitting: true, field: 'title' }), null)
  assert.equal(action({ submitting: true, ctrlKey: true }), null)
  assert.equal(action({ ctrlKey: true }), 'submit')
  assert.equal(action({ metaKey: true }), 'submit')
  assert.equal(action({ ctrlKey: true, field: 'amount' }), 'submit')
  assert.equal(action({ field: 'amount' }), 'focus-title')
  assert.equal(action({ field: 'foreign-amount' }), 'focus-title')
  assert.equal(action({ field: 'title' }), 'submit')
  assert.equal(action({ field: 'memo' }), 'submit')
  assert.equal(action({ field: 'date' }), null)
  assert.equal(action({ field: 'time' }), null)
  assert.equal(action({}), null)

  const escape = input => resolveEntryKeyAction({ key: 'Escape', ...input })
  assert.equal(escape({ editing: true }), 'cancel-edit')
  assert.equal(escape({ editing: true, field: 'title' }), 'cancel-edit')
  assert.equal(escape({ editing: false, field: 'title' }), null)
  assert.equal(escape({ editing: true, control: 'select' }), null)
  assert.equal(escape({ editing: true, control: 'date' }), null)
  assert.equal(escape({ editing: true, isComposing: true }), null)
  assert.equal(resolveEntryKeyAction({ key: 'Tab', field: 'title', editing: true }), null)
})
