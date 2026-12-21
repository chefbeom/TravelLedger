<script setup>
import { computed } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()

const props = defineProps({
  review: { type: Object, required: true },
  linkedEvidence: { type: Set, default: () => new Set() },
  evidenceMarks: { type: Map, default: () => new Map() },
  hasAppendix: { type: Boolean, default: false },
})
const KR = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const won = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'KRW', maximumFractionDigits: 2 })
const yearNames = computed(() => ({
  current: props.review.currentPeriod?.from?.slice(0, 4) || '선택 연도',
  previous: props.review.previousPeriod?.from?.slice(0, 4) || '전년',
}))
const leading = computed(() => props.review.drivers?.[0])
const focus = computed(() => props.review.focus)
const mainDetail = computed(() => focus.value?.details?.[0])
const restOfChange = computed(() => leading.value && props.review.year?.change != null
  ? Math.round((Number(props.review.year.change) - Number(leading.value.change)) * 100) / 100 : null)
const largestQuarter = computed(() => (props.review.quarters || []).reduce((best, row) => {
  const change = row.comparison?.change
  return change != null && Math.abs(change) > Math.abs(best?.comparison?.change ?? 0) ? row : best
}, null))
const breadth = computed(() => {
  const months = (props.review.months || []).filter(row => row.current != null && row.previous != null)
  return {
    total: months.length,
    up: months.filter(row => Number(row.current) > Number(row.previous)).length,
    down: months.filter(row => Number(row.current) < Number(row.previous)).length,
  }
})
const majorEffect = computed(() => leading.value?.frequencyEffect == null ? null
  : Math.abs(leading.value.frequencyEffect) > Math.abs(leading.value.sizeEffect) ? 'count'
    : Math.abs(leading.value.frequencyEffect) < Math.abs(leading.value.sizeEffect) ? 'amount' : null)
function money(n) { return n == null ? '—' : won.format(n) }
function mark(id) { return props.evidenceMarks.has(id) ? ` [${props.evidenceMarks.get(id)}]` : '' }
function signed(n) { return n == null ? '—' : (Number(n) > 0 ? '+' : '') + money(n) }
function percent(n) { return n == null ? '—' : `${Number(n) > 0 ? '+' : ''}${KR.format(n)}%` }
function span(period) { return period?.from && period?.to ? `${period.from} ~ ${period.to}` : '—' }
const chart = computed(() => {
  const months = props.review.months || []
  const values = months.flatMap(m => [m.current, m.previous]).filter(value => value != null).map(Number)
  const max = Math.max(...values, 0), min = Math.min(...values, 0)
  const magnitude = Math.pow(10, Math.floor(Math.log10(Math.max(1, (max - min) / 4))))
  const rawStep = (max - min) / (4 * magnitude)
  const step = (rawStep <= 1 ? 1 : rawStep <= 2 ? 2 : rawStep <= 5 ? 5 : 10) * magnitude
  const start = Math.floor(min / step) * step
  const end = Math.max(start + step, Math.ceil(max / step) * step)
  const top = 30, height = 158, left = 70, width = 650
  const y = value => top + (end - Number(value)) * height / (end - start)
  const zero = y(0)
  const ticks = Array.from({ length: Math.round((end - start) / step) + 1 }, (_, i) => {
    const value = start + i * step
    return { value, y: y(value) }
  })
  const bars = months.map(m => {
    const center = left + ((m.number - .5) * width / 12)
    const makeBar = (amount, x) => amount == null ? null : { amount, x, y: Math.min(y(amount), zero), h: Math.max(1, Math.abs(zero - y(amount))) }
    return { ...m, center, bars: [makeBar(m.previous, center - 17), makeBar(m.current, center + 2)] }
  })
  return { bars, ticks, available: values.length > 0, unit: end - start >= 100000 ? '만원' : '원' }
})
function axisValue(value) { return KR.format(chart.value.unit === '만원' ? value / 10000 : value) }
</script>

<template>
  <p v-if="hidden">금액 숨김 중에는 이 분석을 표시하지 않습니다.</p>
  <template v-else>
  <section class="annual-overview" aria-labelledby="annual-review-heading">
    <h3 id="annual-review-heading">연간 심화 요약</h3>
    <p class="annual-periods"><b>{{ yearNames.current }}년 집계</b> {{ span(review.currentPeriod) }}<br />
      <b>전년 동기</b> {{ span(review.previousPeriod) }}</p>
    <div v-if="review.year?.comparableMonths" class="annual-yoy">
      <span>전년 동기 대비</span>
      <strong>{{ signed(review.year.change) }} <small>({{ percent(review.year.changePercent) }})</small></strong>
      <span>{{ money(review.year.previous) }} → {{ money(review.year.current) }} · 공통 기록 {{ review.year.comparableMonths }}/{{ review.year.months }}개월</span>
      <a v-if="linkedEvidence.has('annual-yoy')" href="#deep-evidence-annual-yoy">전년 동기 거래 근거{{ mark('annual-yoy') }}</a>
    </div>
    <p v-else class="annual-yoy">양쪽에 지출 기록이 있는 달이 없어 전년 대비 증감은 계산하지 않았습니다.</p>
    <table class="annual-quarter-table" aria-label="분기별 전년 동기 비교">
      <thead><tr><th scope="col">분기</th><th scope="col">{{ yearNames.previous }}년</th><th scope="col">{{ yearNames.current }}년</th><th scope="col">증감</th><th scope="col">공통 월</th></tr></thead>
      <tbody>
        <tr v-for="row in review.quarters" :key="row.number">
          <th scope="row"><a v-if="linkedEvidence.has(`annual-quarter-${row.number}`)" :href="`#deep-evidence-annual-quarter-${row.number}`">{{ row.number }}분기</a><template v-else>{{ row.number }}분기</template><span v-if="row.partial"> (부분)</span></th>
          <td>{{ money(row.comparison.previous) }}</td><td>{{ money(row.comparison.current) }}</td>
          <td>{{ signed(row.comparison.change) }}</td><td>{{ row.comparison.comparableMonths }}/{{ row.comparison.months }}</td>
        </tr>
      </tbody>
    </table>
    <p class="annual-note">양쪽에 기록이 있는 월만 비교합니다. 미기록 월은 0원이 아니며, 마지막 부분 월은 전년도 같은 날짜까지만 집계합니다.</p>
    <div class="annual-signal-grid">
      <article class="annual-signal">
        <h4>지출이 왜 달라졌나</h4>
        <template v-if="leading">
          <p><b>{{ leading.label }}</b>의 증감 <b>{{ signed(leading.change) }}</b>이 가장 컸습니다.</p>
          <p v-if="leading.frequencyEffect != null">거래 건수 영향 <span class="annual-amount">{{ signed(leading.frequencyEffect) }}</span> · 건당 금액 영향 <span class="annual-amount">{{ signed(leading.sizeEffect) }}</span><template v-if="majorEffect">. 두 요인 중 {{ majorEffect === 'count' ? '건수' : '건당 금액' }} 변화의 영향이 더 컸습니다</template>.</p>
          <p v-else>한 해에만 이 분류가 기록되어 건수와 건당 금액 영향은 나누지 않았습니다.</p>
          <p v-if="restOfChange != null">이 분류를 제외한 나머지 순변화는 <b>{{ signed(restOfChange) }}</b>입니다.<template v-if="Number(review.year.change) * restOfChange < 0"> 나머지는 연간 변화와 반대 방향입니다.</template></p>
          <a v-if="linkedEvidence.has('annual-driver-1')" href="#deep-evidence-annual-driver-1">변화 기여 거래 근거{{ mark('annual-driver-1') }}</a>
        </template>
        <p v-else>{{ review.year?.comparableMonths ? '공통 기록 월에서 분류별 지출 증감이 없었습니다.' : '전년 비교 근거가 부족해 변화 요인을 단정할 수 없습니다.' }}</p>
      </article>
      <article class="annual-signal">
        <h4>무엇부터 확인할까</h4>
        <template v-if="focus">
          <p><b>{{ focus.label }}<template v-if="mainDetail && mainDetail.label !== '미분류'"> · {{ mainDetail.label }}</template></b>의 큰 거래부터 확인하세요.</p>
          <p>상위 {{ Math.min(3, focus.count) }}건 {{ money(focus.topThreeAmount) }}<template v-if="focus.topThreeShare != null"> (분류 내 {{ KR.format(focus.topThreeShare) }}%)</template>부터 일회성과 반복 결제를 구분하세요.<template v-if="focus.label === leading?.label && majorEffect === 'count'"> 반복 결제가 많았다면 다음 집계에서 건수를 먼저 비교하세요.</template><template v-else-if="focus.label === leading?.label && majorEffect === 'amount'"> 반복 결제였다면 다음 집계에서 같은 항목의 결제 단가를 먼저 비교하세요.</template><template v-else> 반복으로 확인된 거래만 다음 집계에 따로 추적하세요.</template></p>
          <a v-if="linkedEvidence.has('annual-focus')" href="#deep-evidence-annual-focus">상위 거래 바로 확인{{ mark('annual-focus') }}</a>
        </template>
        <p v-else>먼저 거래 기록과 분류가 빠진 달이 있는지 확인하세요.</p>
      </article>
    </div>
  </section>
  <section v-if="chart.available" class="annual-chart" aria-labelledby="annual-chart-heading">
    <h3 id="annual-chart-heading">월별 지출 · 올해와 전년 동기</h3>
    <p class="annual-chart-legend"><span class="annual-key--current">■ {{ yearNames.current }}년</span><span class="annual-key--prior">■ {{ yearNames.previous }}년</span><span>점선 테두리: 부분 월 · 빈칸: 지출 기록 없음</span></p>
    <svg viewBox="0 0 740 228" role="img" aria-label="월별 전년 동기 지출 막대 그래프">
      <text x="66" y="14" text-anchor="end">단위: {{ chart.unit }}</text>
      <g v-for="tick in chart.ticks" :key="tick.value">
        <line x1="70" x2="720" :y1="tick.y" :y2="tick.y" class="annual-axis-line" />
        <text x="65" :y="tick.y + 4" text-anchor="end">{{ axisValue(tick.value) }}</text>
      </g>
      <g v-for="month in chart.bars" :key="month.number">
        <template v-for="(bar, index) in month.bars" :key="index">
          <rect v-if="bar" :x="bar.x" :y="bar.y" width="15" :height="bar.h" rx="2"
            :class="[index ? 'annual-bar-current' : 'annual-bar-prior', { 'annual-bar-partial': month.partial }]"
            :fill="index ? '#16815d' : '#7488a0'" :stroke="month.partial ? '#172e27' : 'none'" :stroke-dasharray="month.partial ? '3 2' : undefined">
            <title>{{ index ? yearNames.current : yearNames.previous }}년 {{ month.number }}월: {{ money(bar.amount) }}{{ month.partial ? ' (부분)' : '' }}</title>
          </rect>
        </template>
        <text :x="month.center" y="206" text-anchor="middle">{{ month.number }}월<template v-if="month.partial">*</template></text>
      </g>
    </svg>
    <p v-if="breadth.total" class="annual-chart-reading"><b>변화가 얼마나 넓게 나타났나</b> · 공통 기록 {{ breadth.total }}개월 중 증가 {{ breadth.up }}개월, 감소 {{ breadth.down }}개월, 동일 {{ breadth.total - breadth.up - breadth.down }}개월입니다.
      <template v-if="largestQuarter"> 절대 변화가 가장 컸던 {{ largestQuarter.number }}분기는 {{ signed(largestQuarter.comparison.change) }}입니다.
        <a v-if="linkedEvidence.has(`annual-quarter-${largestQuarter.number}`)" :href="`#deep-evidence-annual-quarter-${largestQuarter.number}`">해당 분기 명세 확인{{ mark(`annual-quarter-${largestQuarter.number}`) }}</a>
      </template>
    </p>
    <p v-if="hasAppendix" class="annual-note">막대는 각 월의 기록된 거래 합계입니다. 공통 월이 아닌 달은 비교 증감에서 제외됩니다. <a href="#deep-transaction-appendix">월별 막대의 원본 거래 명세</a></p>
  </section>
  <section v-if="review.drivers?.length" class="annual-driver-section">
    <header class="annual-driver-intro">
      <h3>분류별 변화 기여도</h3>
      <p class="annual-note">건수 영향은 전년 건당 금액을 기준으로 계산했습니다. 나머지는 건당 금액 영향이며, 구매 동기를 뜻하지 않습니다.</p>
    </header>
    <div class="annual-driver-grid">
      <article v-for="(driver, index) in review.drivers" :key="driver.label" class="annual-signal">
        <h4>{{ driver.label }} · {{ signed(driver.change) }}</h4>
        <p>건수 {{ driver.previousCount }} → {{ driver.currentCount }}건 · 건당 {{ money(driver.previousAverage) }} → {{ money(driver.currentAverage) }}</p>
        <p v-if="driver.frequencyEffect != null">건수 영향 <span class="annual-amount">{{ signed(driver.frequencyEffect) }}</span> · 건당 금액 영향 <span class="annual-amount">{{ signed(driver.sizeEffect) }}</span></p>
        <a v-if="linkedEvidence.has(`annual-driver-${index + 1}`)" :href="`#deep-evidence-annual-driver-${index + 1}`">해당 분류 명세 근거</a>
      </article>
    </div>
    <p v-if="review.otherChange != null">그 외 분류 합계 {{ signed(review.otherChange) }}</p>
  </section>
  <section v-if="focus?.details?.length" class="annual-detail-section">
    <h3>{{ focus.label }}의 주요 하위 분류 · 올해 집계 기준</h3>
    <ul><li v-for="item in focus.details" :key="item.label">{{ item.label }} · {{ money(item.amount) }} · {{ item.count }}건</li></ul>
  </section>
  </template>
</template>

<style scoped>
.annual-overview, .annual-chart, .annual-driver-section, .annual-detail-section { margin-block: 1rem; }
.annual-periods, .annual-note, .annual-chart-legend { font-size: .9em; line-height: 1.45; }
.annual-amount { white-space: nowrap; }
.annual-yoy { display: grid; gap: .2rem; background: color-mix(in srgb, #16815d 14%, transparent); padding: .65rem .8rem; border-radius: .5rem; }
.annual-yoy strong { font-size: 1.25em; }
.annual-quarter-table { width: 100%; border-collapse: collapse; table-layout: auto; margin-top: .6rem; font-variant-numeric: tabular-nums; }
.annual-quarter-table :is(th, td) { text-align: right; padding: .35rem .25rem; border-bottom: 1px solid var(--ai-border, #7f968b80); }
.annual-quarter-table :is(th, td):first-child { text-align: left; }
.annual-signal-grid, .annual-driver-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: .55rem; }
.annual-signal { border: 1px solid var(--ai-border, #7f968b80); padding: .5rem .65rem; border-radius: .5rem; }
.annual-signal h4, .annual-signal p { margin: .2rem 0; }
.annual-chart-legend { display: flex; flex-wrap: wrap; gap: .3rem 1rem; }
.annual-chart-reading { padding: .5rem .7rem; border-inline-start: 3px solid var(--ai-mint-deep, #16815d); }
.annual-chart svg { max-height: none !important; }
.annual-chart svg text { fill: currentColor; font: 15px sans-serif; }
.annual-axis-line { stroke: currentColor; opacity: .25; }
.annual-key--current { color: var(--ai-mint-deep, #16815d); }
.annual-key--prior { color: var(--ai-muted, #7488a0); }
@media (max-width: 480px) {
  .annual-quarter-table { font-size: .78rem; }
  .annual-chart svg text { font-size: 19px; }
}
</style>
