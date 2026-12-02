function dayValue(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? Date.parse(`${value}T00:00:00Z`)
    : NaN
}

export function sortRecurringRulesNearToday(rules, today) {
  const anchor = dayValue(today)
  if (!Number.isFinite(anchor)) return rules
  return rules.map((rule, index) => {
    const due = rule.active ? dayValue(rule.nextDueDate) : NaN
    return { rule, index, distance: Number.isFinite(due) ? Math.abs(due - anchor) : Infinity, past: due < anchor }
  }).sort((a, b) => (a.distance === b.distance ? Number(a.past) - Number(b.past) : a.distance - b.distance) || a.index - b.index)
    .map(({ rule }) => rule)
}
