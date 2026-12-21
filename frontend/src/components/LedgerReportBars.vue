<script setup>
import { computed } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()

const props = defineProps({
  label: { type: String, required: true },
  rows: { type: Array, required: true },
  formatCurrency: { type: Function, required: true },
  scaleMax: { type: Number, default: 0 },
})
const chart = computed(() => {
  const values = props.rows.map(row => Number(row.amount) || 0)
  const negative = Math.min(0, ...values)
  const positive = Math.max(0, props.scaleMax, ...values)
  const scale = Math.max(1, positive - negative)
  const zero = -negative / scale * 100
  return {
    zero,
    rows: props.rows.map((row, i) => ({
      ...row,
      left: zero + Math.min(0, values[i]) / scale * 100,
      width: Math.abs(values[i]) / scale * 100,
      negative: values[i] < 0,
    })),
  }
})
</script>

<template>
  <p v-if="hidden">금액 숨김 중에는 이 분석을 표시하지 않습니다.</p>
  <template v-else>
  <figure class="report-bars" role="img" :aria-label="[label, ...rows.map(row => `${row.label} ${formatCurrency(row.amount)} ${row.meta || ''}`)].join(' · ')">
    <div v-for="(row, index) in chart.rows" :key="index" class="report-bar-row">
      <div class="report-bar-label">
        <span>{{ row.label }}</span>
        <strong>{{ formatCurrency(row.amount) }}<small v-if="row.meta"> · {{ row.meta }}</small></strong>
      </div>
      <div class="report-bar-track" aria-hidden="true">
        <i v-if="chart.zero > 0" class="report-bar-zero" :style="{ left: `${chart.zero}%` }"></i>
        <i class="report-bar-fill" :class="{ 'is-negative': row.negative }" :style="{ left: `${row.left}%`, width: `${row.width}%` }"></i>
      </div>
    </div>
  </figure>
  </template>
</template>

<style scoped>
.report-bars { margin: .55rem 0 .7rem; display: grid; gap: .5rem; }
.report-bar-label { display: flex; justify-content: space-between; align-items: baseline; gap: .5rem; font-size: .94em; overflow-wrap: anywhere; }
.report-bar-label strong { flex-shrink: 0; font-variant-numeric: tabular-nums; }
.report-bar-label small { font-weight: 400; }
.report-bar-track { position: relative; height: .47rem; background: color-mix(in srgb, currentColor 11%, transparent); border-radius: .2rem; }
.report-bar-fill { position: absolute; inset-block: 0; border-radius: .2rem; background: var(--ai-mint-deep, #16815d); }
.report-bar-fill.is-negative { background: #bd6151; }
.report-bar-zero { position: absolute; inset-block: -.12rem; border-left: 1px solid currentColor; }
@media (max-width: 410px) { .report-bar-label { flex-wrap: wrap; gap: 0 .5rem; } }
</style>
