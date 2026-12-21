<script setup>
import { computed } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()

const props = defineProps({
  appendix: { type: Object, required: true },
  evidence: { type: Array, default: () => [] },
})
const periodName = { current: '선택 기간', prior: '전년 동기', comparison: '별도 비교 기간' }
const evidenceMap = computed(() => new Map(props.evidence.map((e, i) => [e.id, { ...e, mark: `R${i + 1}` }])))
const entries = computed(() => {
  const records = new Map()
  for (const period of props.appendix.periods || []) {
    for (const row of period.rows) {
      for (const id of row.evidenceIds || []) {
        if (!evidenceMap.value.has(id)) continue
        const group = records.get(id) || new Map()
        const item = group.get(period.key) || { key: period.key, count: 0, refs: [] }
        item.count++
        if (!item.refs.length || id === 'annual-focus') item.refs.push(row.ref)
        group.set(period.key, item)
        records.set(id, group)
      }
    }
  }
  return [...evidenceMap.value].filter(([id]) => records.has(id))
    .map(([id, item]) => ({ ...item, groups: [...records.get(id).values()] }))
})
// Keep the fractional part of stored won amounts used in reconciliation.
const preciseWon = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 8 })
const amount = value => `${preciseWon.format(value)}원`
</script>

<template>
  <p v-if="hidden">금액 숨김 중에는 이 분석을 표시하지 않습니다.</p>
  <template v-else>
  <section id="deep-transaction-appendix" class="deep-appendix" tabindex="-1">
    <h3>부록 · 집계에 사용한 거래 명세</h3>
    <p>분석 시점에 기록된 지출입니다. 삭제·집계 제외 거래는 포함하지 않으며, 수입·메모는 명세에 표시하지 않습니다. 전년 동기 비교의 ‘공통 월’에 포함된 거래와 확인 대상은 근거 표시로 구분합니다.</p>
    <p>거래 제목과 결제수단이 포함된 문서입니다. 외부 공유 전에 확인하세요.</p>
    <div v-if="entries.length" class="deep-evidence-index">
      <h4>결론과 명세 연결</h4>
      <p>첫 거래 링크를 누르거나, 아래 명세의 같은 근거 번호를 찾아 해당 거래를 모두 확인할 수 있습니다.</p>
      <div v-for="entry in entries" :id="`deep-evidence-${entry.id}`" :key="entry.id" tabindex="-1" class="deep-evidence-row">
        <strong>{{ entry.mark }} · {{ entry.label }}</strong>
        <span v-for="group in entry.groups" :key="group.key">
          {{ periodName[group.key] }} {{ group.count }}건<span v-if="entry.id !== 'annual-focus'"> · 첫 거래</span>
          <a v-for="ref in group.refs" :key="ref" :href="`#deep-row-${ref}`">{{ ref }}</a>
        </span>
      </div>
    </div>
    <section v-for="period in appendix.periods" :key="period.key" class="deep-transaction-period">
      <h4>{{ periodName[period.key] }} · {{ period.range.from }} ~ {{ period.range.to }}</h4>
      <p>지출 {{ period.rows.length }}건 · 합계 <b>{{ amount(period.total) }}</b></p>
      <table v-if="period.rows.length" class="deep-transaction-table" :aria-label="`${periodName[period.key]} 지출 거래 명세`">
        <thead><tr><th scope="col">참조</th><th scope="col">거래일</th><th scope="col">거래 제목 / 분류 / 결제수단</th><th scope="col">지출</th><th scope="col">근거 번호</th></tr></thead>
        <tbody>
          <tr v-for="row in period.rows" :key="row.ref">
            <th scope="row"><span :id="`deep-row-${row.ref}`" tabindex="-1">{{ row.ref }}</span></th><td>{{ row.date }}</td>
            <td><b>{{ row.title || '제목 없음' }}</b><small>{{ row.category }} / {{ row.detail }}<template v-if="row.payment"> · {{ row.payment }}</template></small></td>
            <td class="deep-transaction-amount">{{ amount(row.amount) }}</td>
            <td><a v-for="id in row.evidenceIds.filter(id => evidenceMap.has(id))" :key="id" :href="`#deep-evidence-${id}`" :title="evidenceMap.get(id).label">{{ evidenceMap.get(id).mark }}</a></td>
          </tr>
        </tbody>
      </table>
      <p v-else>기록된 지출이 없습니다.</p>
    </section>
  </section>
  </template>
</template>

<style scoped>
.deep-appendix { margin-block-start: 1.5rem; padding-block-start: 1rem; border-top: 2px solid var(--ai-border, #7f968b80); }
.deep-appendix a { color: inherit; text-decoration: underline; text-underline-offset: .15em; margin-inline-start: .35em; }
.deep-evidence-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: .2rem .65rem; padding: .35rem 0; border-top: 1px solid var(--ai-border, #7f968b80); }
.deep-transaction-table { width: 100%; table-layout: fixed; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.deep-transaction-table :is(th, td) { overflow-wrap: anywhere; text-align: left; vertical-align: top; padding: .4rem; border-bottom: 1px solid var(--ai-border, #7f968b80); }
.deep-transaction-table th:nth-child(1) { width: 9%; }
.deep-transaction-table th:nth-child(2) { width: 16%; }
.deep-transaction-table th:nth-child(4) { width: 18%; text-align: right; }
.deep-transaction-table th:nth-child(5) { width: 15%; }
.deep-transaction-table td small { display: block; }
.deep-transaction-table td a { display: inline-block; margin-inline: 0 .35em; }
.deep-transaction-table .deep-transaction-amount { text-align: right; }
.deep-appendix :is(:target, :focus) { background: color-mix(in srgb, #16815d 20%, transparent); }
@media (max-width: 480px) { .deep-transaction-table { font-size: .75rem; } .deep-transaction-table :is(th, td) { padding: .3rem .15rem; } }
</style>
