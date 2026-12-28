// 가계부 입력 화면 구성(함께 보기 / 따로 보기)과 간단 입력 화면의 순수 로직.
// Vue, DOM, window 를 쓰지 않는다. 입력을 바꾸지 않는다.

export const LEDGER_ENTRY_LAYOUT_SCOPE = 'household-entry-layout'
export const LEDGER_ENTRY_LAYOUT_COMBINED = 'combined'
export const LEDGER_ENTRY_LAYOUT_SEPARATE = 'separate'
// 기본 구성. 바꾸려면 이 한 줄만 고친다.
export const DEFAULT_LEDGER_ENTRY_LAYOUT = LEDGER_ENTRY_LAYOUT_COMBINED
export const SIMPLE_ENTRY_TAB = 'simple-entry'
export const RECENT_SESSION_ENTRY_LIMIT = 10

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const cache = new Map()

const isIsoDate = value => typeof value === 'string' && ISO_DATE_PATTERN.test(value)
const hasValue = value => value !== null && value !== undefined
const isSameId = (a, b) => String(a) === String(b)
const amountOf = entry => Number(entry.amount) || 0

export function normalizeLedgerEntryLayout(value) {
  const mode = typeof value === 'string' || Array.isArray(value) ? value : value?.mode
  return mode === LEDGER_ENTRY_LAYOUT_COMBINED || mode === LEDGER_ENTRY_LAYOUT_SEPARATE
    ? mode
    : DEFAULT_LEDGER_ENTRY_LAYOUT
}

export function ledgerEntryLayoutPayload(mode) {
  return { mode: normalizeLedgerEntryLayout(mode) }
}

export function isSeparateLedgerEntryLayout(mode) {
  return normalizeLedgerEntryLayout(mode) === LEDGER_ENTRY_LAYOUT_SEPARATE
}

export function resolveHouseholdTabForLayout(tab, mode) {
  return tab === SIMPLE_ENTRY_TAB && !isSeparateLedgerEntryLayout(mode) ? 'calendar' : tab
}

export function readCachedLedgerEntryLayout(userId) {
  if (!hasValue(userId)) return null
  return cache.get(String(userId)) ?? null
}

export function cacheLedgerEntryLayout(userId, mode) {
  if (!hasValue(userId)) return
  cache.set(String(userId), normalizeLedgerEntryLayout(mode))
}

export function createSessionEntryRow(saved) {
  const entries = Array.isArray(saved) ? saved : [saved]
  const entry = entries[0]
  if (!hasValue(entry?.id)) return null

  const isSplit = entries.length > 1
  return {
    id: entry.id,
    entry,
    splitCount: isSplit ? entries.length : 0,
    splitGroupId: isSplit ? String(entry.splitPaymentGroupId || '') : '',
    amount: isSplit
      ? entries.reduce((sum, part) => sum + Math.round(amountOf(part) * 100), 0) / 100
      : amountOf(entry),
  }
}

export function upsertSessionEntry(rows, row, limit = RECENT_SESSION_ENTRY_LIMIT) {
  if (!row) return rows
  return [row, ...rows.filter(item => !isSameId(item.id, row.id))].slice(0, limit)
}

export function replaceSessionEntry(rows, row) {
  if (!row) return rows
  return rows.map(item => (isSameId(item.id, row.id) ? row : item))
}

export function removeSessionEntry(rows, entryId) {
  return rows.filter(item => !isSameId(item.id, entryId))
}

export function reconcileSessionEntries(rows, { entries, from, to } = {}) {
  if (!Array.isArray(entries)) return rows
  return rows.flatMap((row) => {
    const entry = entries.find(item => isSameId(item?.id, row.id))
    if (entry) {
      // 분할 줄의 amount 는 묶음 합계라서 첫 거래의 금액으로 덮지 않는다.
      return [row.splitCount > 1 ? { ...row, entry } : { ...row, entry, amount: amountOf(entry) }]
    }
    const date = row.entry?.entryDate
    const isInRange = Boolean(from && to && date) && date >= from && date <= to
    return isInRange ? [] : [row]
  })
}

export function clampIsoDate(isoDate, { min, max } = {}) {
  if (!isIsoDate(isoDate)) return isoDate
  if (min && isoDate < min) return min
  if (max && isoDate > max) return max
  return isoDate
}

export function shiftIsoDate(isoDate, offsetDays, { min, max, fallback } = {}) {
  const start = isIsoDate(isoDate) ? isoDate : fallback
  if (!isIsoDate(start)) return isoDate

  const [year, month, day] = start.split('-').map(Number)
  const shifted = new Date(year, month - 1, day + offsetDays)
  const pad = (value, length = 2) => String(value).padStart(length, '0')
  const result = `${pad(shifted.getFullYear(), 4)}-${pad(shifted.getMonth() + 1)}-${pad(shifted.getDate())}`
  return clampIsoDate(result, { min, max })
}

export function resolveEntryKeyAction({
  key, ctrlKey, metaKey, isComposing, keyCode, field, control, editing, submitting,
} = {}) {
  // 한글 조합 중의 키는 조합을 끝내는 데 쓰인다.
  if (isComposing || keyCode === 229) return null
  if (key === 'Enter') {
    if (submitting) return null
    if (ctrlKey || metaKey) return 'submit'
    if (field === 'amount' || field === 'foreign-amount') return 'focus-title'
    if (field === 'title' || field === 'memo') return 'submit'
    return null
  }
  if (key === 'Escape' && editing && control !== 'select' && control !== 'date') return 'cancel-edit'
  return null
}
