import test from 'node:test'
import assert from 'node:assert/strict'
import { sortRecurringRulesNearToday } from '../../src/lib/recurringRuleOrder.js'

test('recurring rules nearest to today put future ties first and undated or inactive rules last', () => {
  const rules = [
    { id: 'inactive', active: false, nextDueDate: '2026-12-01' },
    { id: 'far', active: true, nextDueDate: '2026-12-19' },
    { id: 'past', active: true, nextDueDate: '2026-11-30' },
    { id: 'next', active: true, nextDueDate: '2026-12-02' },
    { id: 'today', active: true, nextDueDate: '2026-12-01' },
    { id: 'undated', active: true },
  ]
  assert.deepEqual(sortRecurringRulesNearToday(rules, '2026-12-01').map(rule => rule.id), ['today', 'next', 'past', 'far', 'inactive', 'undated'])
  assert.equal(rules[0].id, 'inactive')
})
