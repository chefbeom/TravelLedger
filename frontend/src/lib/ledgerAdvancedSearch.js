export const ADVANCED_SEARCH_FIELDS = [
  { value: 'TITLE', label: '제목' },
  { value: 'MEMO', label: '메모' },
  { value: 'CATEGORY_GROUP', label: '대분류' },
  { value: 'CATEGORY_DETAIL', label: '소분류' },
  { value: 'PAYMENT_METHOD', label: '결제수단' },
]

// EXCLUDE does not break the current AND group. AND takes precedence over OR.
export function summarizeAdvancedSearch(conditions) {
  const groups = []
  const excluded = []
  for (const condition of conditions) {
    const word = String(condition.keyword ?? '').trim()
    if (!word) continue
    if (condition.kind === 'EXCLUDE') {
      excluded.push(`「${word}」`)
    } else if (condition.kind === 'OR' || !groups.length) {
      groups.push([`「${word}」`])
    } else {
      groups[groups.length - 1].push(`「${word}」`)
    }
  }
  if (!groups.length && !excluded.length) return '검색어를 입력하면 검색 조건을 설명합니다.'
  const includedText = groups.map((group) => group.length > 1 ? `${group.join(' 및 ')} 모두 포함` : `${group[0]} 포함`).join(' 또는 ')
  const included = includedText ? `(${includedText})` : ''
  const excludedText = excluded.length ? `${excluded.join(', ')} 제외` : ''
  return `${[included, excludedText].filter(Boolean).join(' 그리고 ')} 조건에 맞는 거래를 검색합니다.`
}

export function validateAdvancedSearch(conditions, fields) {
  if (conditions.length < 2 || conditions.length > 5) return '검색 조건은 2개 이상 5개 이하로 입력해 주세요.'
  if (conditions[0]?.kind !== 'INCLUDE' || conditions.slice(1).some((item) => !['AND', 'OR', 'EXCLUDE'].includes(item.kind))) return '검색 조건의 연결 방식을 확인해 주세요.'
  if (conditions.some((item) => !String(item.keyword ?? '').trim() || String(item.keyword ?? '').trim().length > 80)) return '각 검색어를 1자 이상 80자 이하로 입력해 주세요.'
  if (!fields.length) return '검색 범위를 하나 이상 선택해 주세요.'
  return ''
}
