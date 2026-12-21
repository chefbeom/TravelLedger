<script setup>
import { computed } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()
import LedgerReportBars from './LedgerReportBars.vue'

const props = defineProps({
  brief: { type: Object, required: true },
  categories: { type: Array, default: () => [] },
  totalExpense: { type: [Number, String], default: null },
  formatCurrency: { type: Function, required: true },
})
const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const money = value => value == null ? '—' : props.formatCurrency(value)
const fraction = value => value == null ? '—' : `${number.format(value)}%`
const countVsAmount = computed(() => props.brief.frequent && props.brief.leading && props.brief.frequent.label !== props.brief.leading.label)
const categoryBars = computed(() => {
  const ranked = [...props.categories].sort((a, b) => Number(b.amount) - Number(a.amount))
  const top = ranked.slice(0, 5).map(row => ({ ...row, meta: row.sharePercent == null ? '' : fraction(row.sharePercent) }))
  if (ranked.length > top.length) top.push({
    label: '그 외 분류',
    amount: ranked.slice(5).reduce((sum, row) => sum + Number(row.amount), 0),
  })
  return top
})
const peakBars = computed(() => (props.brief.peaks || []).map((peak, i) => ({
  ...peak, label: `${['①', '②', '③'][i]} ${peak.date}`, meta: peak.count == null ? '' : `${peak.count}건`,
})))
const peakMonth = computed(() => (props.brief.months || []).filter(row => row.amount != null && !row.partial)
  .reduce((best, row) => !best || Number(row.amount) > Number(best.amount) ? row : best, null))
const fullMonths = computed(() => (props.brief.months || []).filter(row => row.amount != null && !row.partial))
const median = computed(() => {
  const values = fullMonths.value.map(row => Number(row.amount)).sort((a, b) => a - b)
  if (values.length < 3) return null
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
})
function share(amount, total) {
  return Number(total) > 0 && Number(amount) > 0 && Number(amount) <= Number(total) ? Number(amount) / Number(total) * 100 : null
}
const highestDayInPeakMonth = computed(() => (props.brief.peaks || []).find(row => row.date.slice(0, 7) === peakMonth.value?.month))
const dayShareOfMonth = computed(() => share(highestDayInPeakMonth.value?.amount, peakMonth.value?.amount))
const peakTotal = computed(() => (props.brief.peaks || []).reduce((sum, row) => sum + Number(row.amount), 0))
const peakShare = computed(() => share(peakTotal.value, props.totalExpense))
const categorySizeRatio = computed(() => {
  const a = Number(props.brief.leading?.average)
  const b = Number(props.brief.frequent?.average)
  return countVsAmount.value && a > b && b > 0 ? a / b : null
})
const chart = computed(() => {
  const months = props.brief.months || []
  const values = months.filter(row => row.amount != null).map(row => Number(row.amount))
  const max = Math.max(0, ...values), min = Math.min(0, ...values)
  const scale = Math.pow(10, Math.floor(Math.log10(Math.max(1, (max - min) / 4))))
  const rough = (max - min) / (4 * scale)
  const step = (rough <= 1 ? 1 : rough <= 2 ? 2 : rough <= 5 ? 5 : 10) * scale
  const low = Math.floor(min / step) * step, high = Math.max(low + step, Math.ceil(max / step) * step)
  const y = amount => 28 + (high - Number(amount)) * 130 / (high - low)
  const zero = y(0)
  const stepX = 630 / Math.max(1, months.length)
  const rows = months.map((month, i) => ({
    ...month, x: 77 + stepX * (i + 0.5), width: Math.min(29, stepX * 0.68),
    y: month.amount == null ? zero : Math.min(y(month.amount), zero),
    height: month.amount == null ? 0 : Math.max(1, Math.abs(y(month.amount) - zero)),
    ranks: (props.brief.peaks || []).flatMap((peak, index) => peak.date.slice(0, 7) === month.month ? [index + 1] : []),
  }))
  return {
    rows, available: values.some(value => value !== 0), unit: high - low >= 100000 ? '만원' : '원',
    isMultiYear: months.at(0)?.month.slice(0, 4) !== months.at(-1)?.month.slice(0, 4),
    ticks: Array.from({ length: Math.round((high - low) / step) + 1 }, (_, i) => ({ value: low + i * step, y: y(low + i * step) })),
  }
})
</script>

<template>
  <p v-if="hidden">금액 숨김 중에는 이 분석을 표시하지 않습니다.</p>
  <template v-else>
  <section class="general-overview" aria-labelledby="general-overview-heading">
    <h3 id="general-overview-heading">핵심 결론과 다음 행동</h3>
    <div class="general-overview-grid">
      <article class="general-overview-card">
        <h4>집계로 확인한 사실</h4>
        <template v-if="brief.leading">
          <p v-if="peakMonth && median != null && Number(peakMonth.amount) > median"><b>{{ peakMonth.month }}</b>이 가장 많이 쓴 달입니다.<template v-if="dayShareOfMonth != null"> 그 달 지출의 {{ fraction(dayShareOfMonth) }}가 하루에 집중됐습니다.</template><template v-else> 기록이 있는 전체 월의 중앙값보다 {{ money(Number(peakMonth.amount) - median) }} 많았습니다.</template></p>
          <p v-else-if="peakShare != null"><b>상위 {{ brief.peaks.length }}일</b>에 전체 지출의 {{ fraction(peakShare) }}를 사용했습니다.</p>
          <p v-if="countVsAmount"><b>{{ brief.leading.label }}</b>은 금액이, <b>{{ brief.frequent.label }}</b>은 횟수가 가장 많았습니다. 큰 결제와 자주 나가는 결제를 따로 확인할 필요가 있습니다.</p>
          <p v-else>지출 금액이 가장 큰 분류는 <b>{{ brief.leading.label }}</b>입니다.</p>
        </template>
        <p v-else>집계 기간에 확인된 지출이 없습니다.</p>
      </article>
      <article class="general-overview-card">
        <h4>다음 행동</h4>
        <ol v-if="brief.leading || brief.peaks?.length || brief.uncategorizedCount">
          <li v-if="brief.peaks?.length"><b>{{ brief.peaks[0].date }}</b>의 거래를 먼저 열어, 한 번의 큰 결제인지 여러 건이 몰린 날인지 확인하세요.</li>
          <li v-if="brief.uncategorizedCount">미분류 <b>{{ brief.uncategorizedCount }}건</b>을 정리한 뒤 분류별 비중을 다시 확인하세요.</li>
          <li v-else-if="countVsAmount"><b>{{ brief.frequent.label }}</b>은 다음 기간에 건수, <b>{{ brief.leading.label }}</b>은 건당 금액을 비교하세요.</li>
          <li v-else-if="brief.leading"><b>{{ brief.leading.label }}</b>에서 다음 집계에도 나갈 결제만 구분해 두세요.</li>
        </ol>
        <p v-else>거래가 누락되었는지 먼저 확인하고, 기록이 쌓인 뒤 다시 비교하세요.</p>
      </article>
    </div>
    <p v-if="brief.leading" class="general-note"><b>해석 범위</b> · 지출이 몰린 시점과 분류는 확인할 수 있지만, 구매 이유나 정기결제 여부는 집계만으로 알 수 없습니다.</p>
  </section>
  <section v-if="chart.available" class="general-monthly-chart" aria-labelledby="general-monthly-heading">
    <h3 id="general-monthly-heading">월별 지출 합계</h3>
    <p class="general-note">점선 막대: 부분 집계 월 · <template v-if="brief.legacy">기존 이력의 0원은 거래 유무를 구별할 수 없음</template><template v-else>막대 없음: 지출 기록 없음</template> · ①–③: 주요 고액 지출일이 속한 월</p>
    <svg viewBox="0 0 720 213" role="img" aria-label="월별 지출 합계 그래프">
      <text x="71" y="14" text-anchor="end">단위: {{ chart.unit }}</text>
      <g v-for="tick in chart.ticks" :key="tick.value">
        <line x1="77" x2="707" :y1="tick.y" :y2="tick.y" class="general-axis-line" />
        <text x="71" :y="tick.y + 4" text-anchor="end">{{ number.format(chart.unit === '만원' ? tick.value / 10000 : tick.value) }}</text>
      </g>
      <g v-for="row in chart.rows" :key="row.month">
        <rect v-if="row.amount != null" :x="row.x - row.width / 2" :y="row.y" :width="row.width" :height="row.height" rx="2"
          :class="{ 'general-bar--partial': row.partial }" :fill="row.partial ? '#83b5a3' : '#16815d'"
          :stroke="row.partial ? '#23463d' : 'none'" :stroke-dasharray="row.partial ? '4 2' : undefined">
          <title>{{ row.from }} ~ {{ row.to }}: {{ money(row.amount) }}{{ row.partial ? ' (부분 집계)' : '' }}</title>
        </rect>
        <text :x="row.x" y="177" text-anchor="middle">{{ chart.isMultiYear ? row.month.slice(2).replace('-', '/') : `${Number(row.month.slice(-2))}월` }}<template v-if="row.partial">*</template></text>
        <text v-if="row.ranks.length" :x="row.x" y="198" text-anchor="middle" class="general-peak-marker">{{ row.ranks.map(rank => ['①', '②', '③'][rank - 1]).join('') }}</text>
      </g>
    </svg>
    <p v-for="month in chart.rows.filter(row => row.partial)" :key="month.month" class="general-note">부분 집계: {{ month.from }} ~ {{ month.to }}</p>
    <p class="general-chart-reading"><b>평소 수준과 비교</b> ·
      <template v-if="peakMonth && median != null">
        기록이 있는 전체 월 {{ fullMonths.length }}개월의 중앙값은 {{ money(median) }}입니다.
        <template v-if="Number(peakMonth.amount) > median">{{ peakMonth.month }}은 이보다 {{ money(Number(peakMonth.amount) - median) }} 높았습니다.</template>
        <template v-else>가장 높았던 {{ peakMonth.month }}도 중앙값과 같았습니다.</template>
      </template>
      <template v-else>기록이 있는 전체 월이 {{ fullMonths.length }}개월이라 평소 월 지출의 기준을 정하기 어렵습니다. 부분 월은 전체 월과 직접 비교하지 않습니다.</template>
      <template v-if="dayShareOfMonth != null"><br />{{ highestDayInPeakMonth.date }}의 하루 지출을 빼면 해당 월은 <b>{{ money(Number(peakMonth.amount) - Number(highestDayInPeakMonth.amount)) }}</b><template v-if="median != null && Number(peakMonth.amount) - Number(highestDayInPeakMonth.amount) < median">으로 중앙값보다 낮아집니다</template><template v-else>입니다</template>.</template>
    </p>
  </section>
  <section v-if="brief.peaks?.length" class="general-peak-section" aria-labelledby="general-peak-heading">
    <h3 id="general-peak-heading">주요 고액 지출일</h3>
    <div class="general-peak-list"><LedgerReportBars label="주요 고액 지출일 그래프" :rows="peakBars" :format-currency="formatCurrency" /></div>
    <p class="general-chart-reading"><b>고액일을 빼고 보기</b> ·
      <template v-if="peakShare != null">상위 {{ brief.peaks.length }}일을 합치면 {{ money(peakTotal) }}로 전체의 {{ fraction(peakShare) }}입니다. 이 날들을 제외한 지출은 {{ money(Number(totalExpense) - peakTotal) }}입니다.</template>
      <template v-else>막대는 각 날짜의 합계입니다. 먼저 지출이 가장 많은 날의 거래를 열어 합계의 구성을 확인하세요.</template>
      <template v-if="brief.peaks[0].count === 1"> 가장 큰 지출일의 금액은 전부 한 거래에서 발생했습니다.</template>
      <template v-else-if="brief.peaks[0].count > 1"> 가장 큰 지출일에는 {{ brief.peaks[0].count }}건이 있었으므로 일일 합계를 한 번의 구매로 해석하면 안 됩니다.</template>
    </p>
  </section>
  <section v-if="categoryBars.length" class="general-category-section">
    <h3>분류별 지출 금액</h3>
    <LedgerReportBars label="분류별 지출 금액 그래프" :rows="categoryBars" :format-currency="formatCurrency" />
    <p v-if="brief.leading" class="general-chart-reading"><b>건수로 다시 보기</b> ·
      <template v-if="categorySizeRatio != null">{{ brief.leading.label }}은 {{ brief.leading.count }}건이지만 건당 {{ money(brief.leading.average) }}로, 가장 잦은 {{ brief.frequent.label }}({{ brief.frequent.count }}건)의 건당 {{ money(brief.frequent.average) }}보다 {{ number.format(categorySizeRatio) }}배 큽니다.</template>
      <template v-else-if="countVsAmount">금액이 가장 큰 {{ brief.leading.label }}과 거래가 가장 잦은 {{ brief.frequent.label }}이 다르므로 금액과 횟수를 따로 확인하세요.</template>
      <template v-else-if="brief.leading.count != null">{{ brief.leading.label }}은 {{ brief.leading.count }}건{{ brief.leading.average == null ? '' : ` · 건당 ${money(brief.leading.average)}` }}입니다. 합계가 큰 항목부터 거래별 금액을 확인하세요.</template>
      <template v-else>{{ brief.leading.label }} 합계가 가장 크지만 이 기록에는 분류별 건수 정보가 없어, 금액 기준으로만 판단합니다.</template>
    </p>
  </section>
  </template>
</template>

<style scoped>
.general-overview-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr)); gap: .6rem; }
.general-overview-card { padding: .6rem .75rem; border: 1px solid var(--ai-border, #7f968b80); border-radius: .6rem; }
.general-overview-card h4, .general-overview-card p, .general-overview-card ol { margin: .2rem 0 .35rem; }
.general-overview-card ol { padding-inline-start: 1.3em; }
.general-note { font-size: .9em; line-height: 1.45; }
.general-monthly-chart svg { max-height: none !important; color: inherit !important; }
.general-monthly-chart svg text { fill: currentColor; font: 14px sans-serif; }
.general-axis-line { stroke: currentColor; opacity: .24; }
.general-peak-marker { font-weight: 700 !important; }
.general-chart-reading { padding: .5rem .7rem; border-inline-start: 3px solid var(--ai-mint-deep, #16815d); background: var(--ai-bg-raised, #16815d15); }
@media (max-width: 480px) { .general-monthly-chart svg text { font-size: 18px; } }
</style>
