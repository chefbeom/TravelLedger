const dateLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' })
const fullDateLabel = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })
const shortDateLabel = new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric' })
const amountLabel = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })
const compactLabel = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })

const money = input => Number.isFinite(Number(input)) ? Number(input) : 0
const dayDate = date => new Date(`${date}T12:00:00`)
const sign = (value, showPlus) => value < 0 ? '−' : value > 0 && showPlus ? '+' : ''

export function calendarMoney(value, { compact = false, showPlus = false } = {}) {
  const numeric = money(value), amount = Math.abs(numeric)
  return sign(numeric, showPlus) + (compact && amount >= 1e4 ? compactLabel : amountLabel).format(amount)
}

export function describeCalendarDate(date, format = 'short') {
  if (!date) return ''
  const parsed = dayDate(date)
  if (Number.isNaN(parsed.getTime())) return ''
  return (format === 'full' ? fullDateLabel : format === 'range' ? shortDateLabel : dateLabel).format(parsed)
}

export function calendarDaySummary(day) {
  const income = money(day?.summary?.income)
  const expense = money(day?.summary?.expense)
  const count = Math.max(0, Math.trunc(money(day?.summary?.entryCount)))
  return { income, expense, balance: income - expense, count }
}

function calendarDayAmount(kind, value) {
  const label = kind === 'expense' ? '지출' : '수입'
  return {
    kind, label,
    full: calendarMoney(value, { showPlus: true }),
    compact: calendarMoney(value, { compact: true, showPlus: true }),
    long: Math.abs(value) >= 1e8,
  }
}

export function buildLedgerCalendarView(weeks, mode, monthOnly, hideAmounts = false) {
  const totals = { income: 0, expense: 0, balance: 0, count: 0 }
  const byDate = new Map()
  const displayWeeks = weeks.map(week => week.map((day, weekday) => {
    const { income, expense, balance, count } = calendarDaySummary(day)
    if (!monthOnly || day.inCurrentMonth) {
      totals.income += income
      totals.expense += expense
      totals.balance += balance
      totals.count += count
    }
    const amounts = []
    if (expense !== 0 && mode !== 'income') amounts.push(calendarDayAmount('expense', -expense))
    if (income !== 0 && mode !== 'expense') amounts.push(calendarDayAmount('income', income))
    const details = [describeCalendarDate(day.date, 'full'), count ? `거래 ${count}건` : '거래 없음']
    if (!hideAmounts && expense !== 0) details.push(`지출 ${calendarMoney(expense)}원`)
    if (!hideAmounts && income !== 0) details.push(`수입 ${calendarMoney(income)}원`)
    const cell = { ...day, weekday, income, expense, balance, count, amounts, description: details.join(', ') }
    byDate.set(cell.date, cell)
    return cell
  }))
  return { weeks: displayWeeks, byDate, dates: [...byDate.keys()], totals }
}

export function moveCalendarFocus(dates, current, key) {
  const index = dates.indexOf(current)
  if (index < 0) return null
  const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }
  if (Object.hasOwn(delta, key)) return dates[index + delta[key]] ?? null
  if (key === 'Home') return dates[index - index % 7] ?? null
  if (key === 'End') return dates[Math.min(index - index % 7 + 6, dates.length - 1)] ?? null
  return null
}
