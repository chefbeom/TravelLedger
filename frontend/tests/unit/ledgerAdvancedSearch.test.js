import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeAdvancedSearch, validateAdvancedSearch } from '../../src/lib/ledgerAdvancedSearch.js'

test('summary groups AND before OR and applies exclusions across groups', () => {
  const conditions = [
    { kind: 'INCLUDE', keyword: '구독' }, { kind: 'OR', keyword: '취미' },
    { kind: 'EXCLUDE', keyword: 'Claude' }, { kind: 'AND', keyword: 'C++ 지원' },
  ]
  assert.equal(summarizeAdvancedSearch(conditions), '(「구독」 포함 또는 「취미」 및 「C++ 지원」 모두 포함) 그리고 「Claude」 제외 조건에 맞는 거래를 검색합니다.')
})

test('validates count, keyword and selected fields without parsing special characters', () => {
  const valid = [{ kind: 'INCLUDE', keyword: 'C++' }, { kind: 'EXCLUDE', keyword: 'A|B' }]
  assert.equal(validateAdvancedSearch(valid, ['TITLE']), '')
  assert.notEqual(validateAdvancedSearch(valid.slice(0, 1), ['TITLE']), '')
  assert.notEqual(validateAdvancedSearch(valid, []), '')
  assert.notEqual(validateAdvancedSearch([{ kind: 'INCLUDE', keyword: ' ' }, valid[1]], ['TITLE']), '')
  assert.notEqual(validateAdvancedSearch([{ kind: 'INCLUDE', keyword: 'a'.repeat(81) }, valid[1]], ['TITLE']), '')
})
