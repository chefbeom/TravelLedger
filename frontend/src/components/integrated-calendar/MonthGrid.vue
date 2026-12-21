<script setup>
import { formatCellAmount, formatDayHeading } from '../../lib/integratedCalendarView.js'
import CalendarIcon from './CalendarIcon.vue'

const props = defineProps({
  weeks: { type: Array, required: true },
  selectedDate: { type: String, required: true },
  todayIso: { type: String, required: true },
  hideAmounts: { type: Boolean, default: false },
  initialLoading: { type: Boolean, default: false },
  revalidating: { type: Boolean, default: false },
  mini: { type: Boolean, default: false },
})
const emit = defineEmits(['select'])
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']
const MAX_CHIPS = 3, MAX_DOTS = 4

function ariaLabel(day) {
  const summary = day.summary
  const total = summary?.total || 0
  return `${formatDayHeading(day.date, props.todayIso)}${day.date === props.todayIso ? ', 오늘' : ''}${day.hasDiary ? ', 일기 있음' : ''}, ${total}개 항목${total && !props.hideAmounts ? `: ${summary.items.map(item => item.text).join(', ')}` : ''}`
}
function moneyLines(day) {
  const ledger = day.summary?.ledger
  if (!ledger) return []
  if (props.hideAmounts) return [{ tone: 'neutral', text: '•••' }]
  const options = { compact: props.mini }
  const lines = []
  if (ledger.income) lines.push({ tone: 'income', text: formatCellAmount(ledger.income, options) })
  if (ledger.expense) lines.push({ tone: 'expense', text: formatCellAmount(-ledger.expense, options) })
  return lines
}
function shownCounts(day) {
  return (day.summary?.counts || []).slice(0, props.mini ? MAX_DOTS : MAX_CHIPS)
}
function moreCount(day) {
  const counts = day.summary?.counts || []
  return (day.hiddenBars || 0) + Math.max(0, counts.length - (props.mini ? MAX_DOTS : MAX_CHIPS))
}
function onClick(event, day) {
  emit('select', day.date, { fromMore: Boolean(event.target.closest?.('.integrated-calendar__more')) })
}
</script>

<template>
  <div class="integrated-calendar__month" :class="{ 'integrated-calendar__month--mini': mini }" :aria-busy="revalidating || initialLoading ? 'true' : 'false'">
    <div v-if="revalidating" class="integrated-calendar__progress" aria-hidden="true" />
    <div class="integrated-calendar__weekdays" aria-hidden="true">
      <span v-for="(name, index) in WEEKDAYS" :key="name" :data-weekday="index">{{ name }}</span>
    </div>
    <div class="integrated-calendar__weeks">
      <div v-for="week in weeks" :key="week.key" class="integrated-calendar__week" :style="{ '--ic-lane-count': week.laneCount }">
        <div class="integrated-calendar__bars" aria-hidden="true">
          <span v-for="bar in week.bars" :key="bar.key" class="integrated-calendar__bar" :data-key="bar.key" :data-layer="bar.layer" :data-shared="bar.shared ? 'true' : 'false'"
            :data-continues-before="bar.continuesBefore ? 'true' : 'false'" :data-continues-after="bar.continuesAfter ? 'true' : 'false'"
            :style="{ gridColumn: `${bar.startCol + 1} / span ${bar.span}`, gridRow: bar.lane + 1 }">
            <template v-if="!mini">
              <CalendarIcon v-if="bar.shared" name="shared" :size="12" />
              <span class="integrated-calendar__bar-title">{{ hideAmounts ? '일정' : bar.title }}</span>
              <time v-if="bar.startTime" class="integrated-calendar__bar-time" :datetime="bar.startTime">{{ bar.startTime }}</time>
            </template>
          </span>
        </div>
        <button v-for="day in week.days" :key="day.date" type="button" class="integrated-calendar__cell"
          :class="{ 'integrated-calendar__cell--other': !day.inMonth, 'integrated-calendar__cell--selected': day.date === selectedDate, 'integrated-calendar__cell--today': day.date === todayIso }"
          :data-date="day.date" :data-weekday="day.weekday" :aria-pressed="day.date === selectedDate" :aria-current="day.date === todayIso ? 'date' : undefined" :aria-label="ariaLabel(day)" @click="onClick($event, day)">
          <span class="integrated-calendar__cell-date">
            <strong class="integrated-calendar__cell-number">{{ Number(day.date.slice(-2)) }}</strong>
            <span v-if="day.hasDiary" class="integrated-calendar__diary-dot" aria-hidden="true" title="일기 있음">●</span>
            <span v-if="day.date.endsWith('-01')" class="integrated-calendar__month-label">{{ Number(day.date.slice(5, 7)) }}월</span>
            <span v-if="day.date === todayIso && !mini" class="integrated-calendar__today-badge">오늘</span>
          </span>
          <span class="integrated-calendar__cell-lanes" aria-hidden="true" />
          <template v-if="initialLoading">
            <span class="integrated-calendar__skeleton" aria-hidden="true" /><span class="integrated-calendar__skeleton integrated-calendar__skeleton--short" aria-hidden="true" />
          </template>
          <template v-else>
            <span v-if="moneyLines(day).length" class="integrated-calendar__cell-moneys">
              <span v-for="line in moneyLines(day)" :key="line.tone" class="integrated-calendar__cell-money" :data-tone="line.tone">{{ line.text }}</span>
            </span>
            <span v-if="shownCounts(day).length" class="integrated-calendar__cell-counts" aria-hidden="true">
              <span v-for="count in shownCounts(day)" :key="count.key" class="integrated-calendar__count" :data-layer="count.layer" :data-shared="count.shared ? 'true' : 'false'"><span class="integrated-calendar__count-box" /><template v-if="!mini">{{ count.count }}</template></span>
            </span>
            <span v-if="moreCount(day)" class="integrated-calendar__more">+{{ moreCount(day) }}</span>
          </template>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.integrated-calendar__diary-dot { color: var(--ic-accent); font-size: .5rem; }
.integrated-calendar__month {
  --ic-date-row-h: 1.875rem;
  --ic-bar-h: 1.5rem;
  --ic-bar-gap: .1875rem;
  --ic-grid-gap: 1px;
  position: relative; min-width: 0; display: grid; gap: .4375rem; align-content: start;
}
.integrated-calendar__progress { position: absolute; top: 0; inset-inline: 1rem; height: 2px; border-radius: 999px; background: var(--ic-accent); z-index: 2; }
@media (prefers-reduced-motion: no-preference) { .integrated-calendar__progress { animation: ic-progress 1s ease-in-out infinite alternate; transform-origin: left; } }
@keyframes ic-progress { from { transform: scaleX(.15); } to { transform: scaleX(1); } }
.integrated-calendar__weekdays, .integrated-calendar__week, .integrated-calendar__bars {
  display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); column-gap: var(--ic-grid-gap);
}
.integrated-calendar__weekdays { padding-inline: 1px; border-radius: 999px !important; background: var(--ic-surface-muted); }
.integrated-calendar__weekdays span { padding: .4375rem 0; color: var(--ic-text-soft); text-align: center; font-size: .8125rem; font-weight: 750; }
.integrated-calendar__weekdays span[data-weekday='0'] { color: var(--ic-sunday); }
.integrated-calendar__weekdays span[data-weekday='6'] { color: var(--ic-saturday); }
.integrated-calendar__weeks { display: grid; gap: var(--ic-grid-gap); border: 1px solid var(--ic-grid-line); border-radius: .9375rem !important; background: var(--ic-grid-line); overflow: hidden; }
.integrated-calendar[data-day-depth='true'] .integrated-calendar__weeks { box-shadow: 0 .3125rem .875rem var(--ic-lift-shadow); }
.integrated-calendar__week { position: relative; }
.integrated-calendar__bars { position: absolute; z-index: 1; inset: var(--ic-date-row-h) 0 auto 0; grid-auto-rows: var(--ic-bar-h); row-gap: var(--ic-bar-gap); pointer-events: none; }
.integrated-calendar__bar {
  display: flex; align-items: center; gap: .3125rem; min-width: 0; box-sizing: border-box; margin-inline: 2px; padding-inline: .4375rem;
  overflow: hidden; border-block-start: 2px solid var(--ic-layer); border-radius: .375rem !important; background: var(--ic-layer-soft);
  color: var(--ic-text); font-size: .75rem; font-weight: 700; line-height: 1.2;
  container: ic-calendar-card / inline-size;
}
.integrated-calendar[data-day-depth='true'] .integrated-calendar__bar { box-shadow: 0 1px 2px var(--ic-lift-shadow); }
.integrated-calendar__bar[data-continues-before='true'] { margin-inline-start: 0; border-start-start-radius: 0 !important; border-end-start-radius: 0 !important; }
.integrated-calendar__bar[data-continues-after='true'] { margin-inline-end: 0; border-start-end-radius: 0 !important; border-end-end-radius: 0 !important; }
.integrated-calendar__bar[data-continues-before='true']::before { content: '‹'; flex: none; color: var(--ic-layer); }
.integrated-calendar__bar[data-continues-after='true']::after { content: '›'; flex: none; color: var(--ic-layer); }
.integrated-calendar__bar[data-shared='true'] { outline: 1px dashed var(--ic-layer); outline-offset: -1px; }
.integrated-calendar__bar-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.integrated-calendar__bar-time { flex: none; color: var(--ic-text-soft); font-size: .6875rem; font-weight: 600; font-variant-numeric: tabular-nums; }
@container ic-calendar-card (max-width: 100px) { .integrated-calendar__bar-time { display: none; } }

.integrated-calendar .integrated-calendar__cell {
  display: flex; flex-direction: column; align-items: stretch; gap: .125rem; box-sizing: border-box;
  min-width: 0; min-height: 6.5rem; padding: 0 .5rem .375rem; overflow: hidden; text-align: left; cursor: pointer;
  border: 0 !important; border-radius: 0 !important;
  color: var(--ic-cell-ink, var(--ic-text)) !important; -webkit-text-fill-color: currentColor !important;
}
html body .app-shell.app-shell .integrated-calendar button.integrated-calendar__cell[data-date] {
  background: var(--ic-hover-fill, var(--ic-cell-fill, var(--ic-surface))) !important;
  box-shadow: var(--ic-cell-depth, var(--ic-cell-ring, none)) !important;
}
.integrated-calendar .integrated-calendar__cell--other { --ic-cell-fill: var(--ic-month-adjacent); --ic-cell-ink: var(--ic-text-soft); }
.integrated-calendar .integrated-calendar__cell--selected { --ic-cell-fill: var(--ic-accent-soft); --ic-cell-ring: inset 0 0 0 2px var(--ic-accent); }
/* Inset shading does not change the grid tracks or the hit area of adjacent dates. */
.integrated-calendar[data-day-depth='true'] .integrated-calendar__cell {
  --ic-cell-depth: var(--ic-cell-ring, inset 0 0 0 transparent), inset 1px 1px 0 var(--ic-edge-light), inset -1px -3px 5px var(--ic-edge-shade);
}
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__cell:focus-visible { outline: 2px dashed var(--ic-accent) !important; outline-offset: -4px; }
@media (hover: hover) {
  .integrated-calendar .integrated-calendar__cell:not(.integrated-calendar__cell--selected):hover {
    --ic-hover-fill: color-mix(in srgb, var(--ic-cell-fill, var(--ic-surface)), var(--ic-accent) 7%);
  }
}
.integrated-calendar__cell-date { display: flex; align-items: center; gap: .25rem; height: var(--ic-date-row-h); flex: none; }
.integrated-calendar__month-label { color: var(--ic-text-soft); font-size: .6875rem; font-weight: 700; white-space: nowrap; }
.integrated-calendar .integrated-calendar__cell-number {
  display: inline-grid; place-items: center; flex: none; box-sizing: border-box; min-width: 1.5rem; height: 1.5rem; padding: 0 .1875rem;
  border: 1px solid transparent; border-radius: 999px !important; font-size: .875rem; line-height: 1; font-variant-numeric: tabular-nums;
  color: var(--ic-text) !important; -webkit-text-fill-color: currentColor !important;
}
.integrated-calendar .integrated-calendar__cell[data-weekday='0'] .integrated-calendar__cell-number { color: var(--ic-sunday) !important; -webkit-text-fill-color: var(--ic-sunday) !important; }
.integrated-calendar .integrated-calendar__cell[data-weekday='6'] .integrated-calendar__cell-number { color: var(--ic-saturday) !important; -webkit-text-fill-color: var(--ic-saturday) !important; }
.integrated-calendar .integrated-calendar__cell--other[data-date] .integrated-calendar__cell-number { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.integrated-calendar .integrated-calendar__cell--today .integrated-calendar__cell-number { border-color: var(--ic-today); }
.integrated-calendar .integrated-calendar__cell--selected[data-date] .integrated-calendar__cell-number { background: var(--ic-accent); border-color: var(--ic-accent); color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; }
.integrated-calendar .integrated-calendar__today-badge { padding: 0 .375rem; border-radius: 999px !important; background: var(--ic-accent-soft); color: var(--ic-accent) !important; -webkit-text-fill-color: currentColor !important; font-size: .625rem; line-height: 1rem; font-weight: 700; }
.integrated-calendar__cell-lanes { flex: none; height: calc(var(--ic-lane-count, 0) * (var(--ic-bar-h) + var(--ic-bar-gap))); }
.integrated-calendar__cell-moneys { display: grid; gap: .125rem; min-width: 0; }
.integrated-calendar .integrated-calendar__cell-money {
  box-sizing: border-box; width: fit-content; max-width: 100%; padding: .0625rem .3125rem; border-radius: .3125rem !important;
  background: var(--ic-money-fill, var(--ic-surface-muted)); color: var(--ic-money-ink, var(--ic-text-soft)) !important;
  -webkit-text-fill-color: currentColor !important; font-size: .75rem; font-weight: 750; line-height: 1.2;
  font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.integrated-calendar__cell-money[data-tone='income'] { --ic-money-ink: var(--ic-income); --ic-money-fill: var(--ic-income-soft); }
.integrated-calendar__cell-money[data-tone='expense'] { --ic-money-ink: var(--ic-expense); --ic-money-fill: var(--ic-expense-soft); }
.integrated-calendar__cell-counts { display: flex; flex-wrap: wrap; gap: .125rem; }
.integrated-calendar__count { display: inline-flex; align-items: center; gap: .1875rem; padding: .0625rem .25rem; border-radius: .3125rem !important; background: var(--ic-layer-soft); font-size: .6875rem; font-weight: 700; line-height: 1.2; }
.integrated-calendar__count-box { width: .4375rem; height: .4375rem; border-radius: .125rem !important; background: var(--ic-layer); }
.integrated-calendar__count[data-shared='true'] .integrated-calendar__count-box { background: transparent; outline: 1px dashed var(--ic-layer); outline-offset: -1px; }
.integrated-calendar__more { padding-inline: .25rem; color: var(--ic-text-soft); font-size: .75rem; font-weight: 700; line-height: 1.2; }
.integrated-calendar__skeleton { display: block; height: .5rem; width: 70%; border-radius: 999px; background: var(--ic-surface-muted); }
.integrated-calendar__skeleton--short { width: 40%; }

@media (max-width: 35rem) {
  .integrated-calendar__month { --ic-date-row-h: 1.4375rem; --ic-bar-h: .375rem; --ic-bar-gap: .125rem; }
  .integrated-calendar__weekdays span { padding-block: .3125rem; }
  .integrated-calendar__weeks { border-radius: .625rem !important; }
  .integrated-calendar .integrated-calendar__cell { height: 4.75rem; min-height: 0; padding: 0 .125rem .125rem; gap: 0; }
  .integrated-calendar__cell-date { gap: .125rem; }
  .integrated-calendar .integrated-calendar__cell-number { min-width: 1.125rem; height: 1.125rem; padding: 0 .125rem; font-size: .75rem; }
  .integrated-calendar__month-label { font-size: .5625rem; }
  .integrated-calendar__bar { padding: 0; background: var(--ic-layer); border: 0; }
  .integrated-calendar__bar::before, .integrated-calendar__bar::after { display: none; }
  .integrated-calendar__bar[data-shared='true'] { outline: 0; background: repeating-linear-gradient(135deg, var(--ic-layer) 0 3px, transparent 3px 6px); }
  .integrated-calendar .integrated-calendar__cell-money { padding-inline: .125rem; font-size: .6875rem; line-height: 1.1; }
  .integrated-calendar__cell-counts { padding-block: .125rem; }
  .integrated-calendar__count { padding: 0; background: none; }
  .integrated-calendar__count-box { width: .375rem; height: .375rem; }
  .integrated-calendar__more { padding-inline: 0; font-size: .6875rem; }
}
</style>
