// Older structured reports already store daily totals and category evidence.
// Recover only facts present in the saved snapshot; a zero-filled day has no count.
export function resolveStandardBrief(report, periodType) {
  if (!report || report.analysisLevel !== 'STANDARD') return null
  if (report.standardBrief) return report.standardBrief
  const indexed = (report.evidence || []).filter(item => /^category-\d+$/.test(item.id || ''))
  const ranked = (report.categories || []).map(category => {
    const evidence = indexed.find(item => item.label === category.label)
    const count = evidence?.count ?? null
    return { ...category, count, average: count > 0 ? Number(category.amount) / count : null }
  }).sort((a, b) => Number(b.amount) - Number(a.amount) || a.label.localeCompare(b.label, 'ko'))
  const leading = ranked[0] || null
  const frequent = ranked.filter(row => row.count > 0).reduce((max, row) => !max || row.count > max.count ? row : max, null)
  const total = Number(report.metrics?.totalExpense)
  const topTwoShare = ranked.length > 1 && total > 0 ? (Number(ranked[0].amount) + Number(ranked[1].amount)) * 100 / total : null
  const uncategorizedCount = ranked.find(row => row.label === '미분류')?.count ?? null
  const dates = (report.trend || []).filter(row => /^\d{4}-\d{2}-\d{2}$/.test(row.date || ''))
  const peaks = dates.filter(row => Number(row.amount) > 0)
    .sort((a, b) => Number(b.amount) - Number(a.amount) || a.date.localeCompare(b.date)).slice(0, 3)
  const selected = report.selectedPeriod
  const spanDays = selected ? (Date.parse(selected.to) - Date.parse(selected.from)) / 86400000 : 0
  const monthly = periodType === 'YEAR' || (periodType === 'CUSTOM' && spanDays >= 329)
  const monthTotals = new Map()
  if (monthly) {
    for (const item of dates) {
      const key = item.date.slice(0, 7)
      const month = monthTotals.get(key) || { month: key, from: item.date, to: item.date, amount: 0 }
      month.from = item.date < month.from ? item.date : month.from
      month.to = item.date > month.to ? item.date : month.to
      month.amount += Number(item.amount) || 0
      monthTotals.set(key, month)
    }
  }
  const months = Array.from(monthTotals.values()).sort((a, b) => a.month.localeCompare(b.month)).map(month => {
    const [year, number] = month.month.split('-').map(Number)
    const lastDay = new Date(Date.UTC(year, number, 0)).getUTCDate()
    return { ...month, partial: !month.from.endsWith('-01') || Number(month.to.slice(-2)) !== lastDay }
  })
  return { leading, frequent, topTwoShare, uncategorizedCount, months, peaks, legacy: true }
}
