<script setup>
import { computed } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()
import LedgerReportBars from './LedgerReportBars.vue'

const props = defineProps({ report: { type: Object, required: true }, formatCurrency: { type: Function, required: true } })
const numbers = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const krw = new Intl.NumberFormat('ko-KR', { style: 'currency', currency: 'KRW', maximumFractionDigits: 2 })
const total = computed(() => Number(props.report.metrics?.totalExpense ?? 0))
const percent = value => `${numbers.format(value)}%`
const money = value => krw.format(value)
const signed = value => `${Number(value) > 0 ? '+' : ''}${money(value)}`
const raw = computed(() => (props.report.categories || []).filter(row => row.label !== '나머지 분류 합계'))
const leading = computed(() => raw.value[0])
const bars = computed(() => {
  const top = raw.value.slice(0, 3)
  const withShare = row => ({ ...row, meta: total.value > 0 ? percent(Number(row.amount) / total.value * 100) : '' })
  const rows = top.map(withShare)
  if ((props.report.categories || []).length > top.length) {
    const amount = total.value - top.reduce((sum, row) => sum + Number(row.amount), 0)
    rows.push(withShare({ label: '그 외 분류', amount }))
  }
  return rows
})
const comparison = computed(() => props.report.comparison)
const dateRange = range => range?.from && range?.to ? `${range.from} ~ ${range.to}` : '미제공'
const peak = computed(() => props.report.highlights?.busiestDay)
const single = computed(() => props.report.highlights?.largestExpense)
const singleDate = computed(() => props.report.highlights?.largestExpenseDate)
const currentCount = computed(() => Number(props.report.metrics?.expenseCount ?? 0))
const daily = computed(() => comparison.value?.basis === 'DAILY_AVERAGE')
const hasComparison = computed(() => currentCount.value > 0 && Number(comparison.value?.expenseCount) > 0)
const change = computed(() => hasComparison.value ? Math.round((daily.value
  ? Number(props.report.metrics.dailyAverage) - Number(comparison.value.dailyAverage)
  : total.value - Number(comparison.value.totalExpense)) * 100) / 100 : null)
const netAfterLargest = computed(() => hasComparison.value && !daily.value && Number(single.value?.amount) > 0
  ? Math.round((total.value - Number(single.value.amount) - Number(comparison.value.totalExpense)) * 100) / 100 : null)
const bothTopShare = computed(() => raw.value.length >= 2 && total.value > 0
  ? raw.value.slice(0, 2).reduce((sum, row) => sum + Number(row.amount), 0) / total.value * 100 : null)
const largestShare = computed(() => total.value > 0 && Number(single.value?.amount) > 0
  ? Number(single.value.amount) / total.value * 100 : null)
const driver = computed(() => props.report.summaryChange)
function direction(value) { return value > 0.000001 ? '높았습니다' : value < -0.000001 ? '낮았습니다' : '같았습니다' }
</script>

<template>
  <p v-if="hidden">금액 숨김 중에는 이 분석을 표시하지 않습니다.</p>
  <template v-else>
  <section class="summary-report-content" aria-label="한 장 소비 요약">
    <div class="summary-report-hero">
      <span>집계 기간 {{ dateRange(report.effectivePeriod) }}</span>
      <strong>{{ formatCurrency(total) }}</strong>
      <span>지출 {{ report.metrics?.expenseCount ?? 0 }}건 · 일평균 {{ formatCurrency(report.metrics?.dailyAverage ?? 0) }}</span>
      <p v-if="comparison?.expenseCount">
        비교 {{ dateRange(report.comparisonPeriod) }} ·
        {{ comparison.basis === 'DAILY_AVERAGE' ? '일평균' : '총액' }}
        {{ formatCurrency(comparison.basis === 'DAILY_AVERAGE' ? comparison.dailyAverage : comparison.totalExpense) }}
        <span v-if="!report.metrics?.expenseCount"> · 이번 기간에 지출 기록이 없어 증감률 없음</span>
        <b v-else-if="comparison.deltaPercent != null"> · {{ Number(comparison.deltaPercent) > 0 ? '+' : '' }}{{ percent(comparison.deltaPercent) }}</b>
        <span v-else> · 기준액이 0원이어서 증감률 없음</span>
      </p>
      <p v-else-if="comparison">비교 {{ dateRange(report.comparisonPeriod) }} · 지출 기록 없음</p>
      <p v-else>비교 자료 없음</p>
    </div>
    <section v-if="currentCount" class="summary-report-reading">
      <h3>무엇이 달라졌나</h3>
      <template v-if="hasComparison">
        <p><b>{{ daily ? '일평균' : '총지출' }}</b><template v-if="change === 0">은 비교 기간과 같았습니다.</template><template v-else>은 비교 기간보다 <b>{{ money(Math.abs(change)) }}</b> {{ direction(change) }}.</template><template v-if="daily"> 기간 길이가 달라 총액 대신 하루 기준으로 비교했습니다.</template></p>
        <p v-if="driver?.driverLabel"><b>{{ driver.driverLabel }}</b>이 {{ change === 0 ? '금액 변동' : change > 0 ? '증가' : '감소' }} 폭이 가장 컸습니다({{ signed(driver.driverChange) }}).<template v-if="change === 0"> 다른 분류의 변화와 상쇄됐습니다.</template></p>
        <p>거래 {{ comparison.expenseCount }} → {{ currentCount }}건 · 건당 {{ money(comparison.totalExpense / comparison.expenseCount) }} → {{ money(total / currentCount) }}.</p>
        <p v-if="driver">건수 영향 <b>{{ signed(driver.countEffect) }}</b>, 건당 금액 영향 <b>{{ signed(driver.amountEffect) }}</b>. 건수 영향은 비교 기간의 건당 금액을 기준으로 계산했습니다.</p>
      </template>
      <p v-else>비교 가능한 지출 기록이 없어 증가·감소는 판단할 수 없습니다. 이번 기간에 지출이 얼마나 집중됐는지를 먼저 봅니다.</p>
    </section>
    <section class="summary-report-chart">
      <h3>지출이 어디에 모였나</h3>
      <LedgerReportBars v-if="bars.length" label="분류별 지출 비중" :rows="bars" :format-currency="formatCurrency" :scale-max="total" />
      <p v-else>집계 기간에 지출 기록이 없습니다.</p>
      <p v-if="bothTopShare != null">상위 두 분류에 지출의 <b>{{ percent(bothTopShare) }}</b>가 모였습니다. 나머지 분류 합계는 {{ money(total - Number(raw[0].amount) - Number(raw[1].amount)) }}입니다.</p>
    </section>
    <section v-if="peak || single" class="summary-report-highlights">
      <h3>큰 거래 한 건의 영향</h3>
      <p><template v-if="peak"><b>가장 큰 지출일</b> {{ peak.date }} · 하루 합계 {{ money(peak.amount) }}.</template>
        <template v-if="single">{{ peak ? ' / ' : '' }}<b>최대 단건</b> <template v-if="singleDate">{{ singleDate === peak?.date ? '같은 날' : singleDate }} · </template>{{ single.label }} {{ money(single.amount) }}<template v-if="largestShare != null"> (전체의 {{ percent(largestShare) }})</template>.</template>
      </p>
      <p v-if="netAfterLargest != null">이 한 건을 제외한 가정에서도 이번 지출은 <b>{{ money(total - Number(single.amount)) }}</b><template v-if="netAfterLargest === 0">으로, 비교 기간과 같았습니다.</template><template v-else>으로, 비교 기간보다 <b>{{ money(Math.abs(netAfterLargest)) }}</b> {{ direction(netAfterLargest) }}.</template></p>
    </section>
    <div class="summary-report-action">
      <h3>다음 행동 하나</h3>
      <p v-if="singleDate && single">{{ singleDate }}의 {{ single.label }} {{ money(single.amount) }} 거래부터 열어, 일회성인지 다음 달에도 나갈 돈인지 구분하세요.<template v-if="netAfterLargest > 0 && driver?.driverLabel"> 이 한 건을 빼도 지출이 늘었으므로 {{ driver.driverLabel }}의 나머지 거래도 확인하세요.</template></p>
      <p v-else-if="leading">{{ leading.label }}에서 금액이 큰 거래를 일회성과 반복으로 나누고, 다음 집계 때 반복 지출만 따로 비교하세요.</p>
      <p v-else>먼저 집계 기간에 누락된 거래가 있는지 확인하세요.</p>
    </div>
  </section>
  </template>
</template>

<style scoped>
.summary-report-content { display: grid; gap: .7rem; max-width: 54rem; margin-inline: auto; }
.summary-report-hero, .summary-report-action { display: grid; padding: .85rem 1rem; background: var(--ai-bg-raised, #16815d15); border: 1px solid var(--ai-border, #7f968b80); border-radius: .6rem; }
.summary-report-hero > strong { font-size: clamp(1.45rem, 5vw, 2rem); font-variant-numeric: tabular-nums; }
.summary-report-hero p, .summary-report-action p { margin-block: .25rem 0; }
.summary-report-reading, .summary-report-highlights { padding-inline-start: .85rem; border-inline-start: 3px solid var(--ai-border, #9ab7aa); }
</style>
