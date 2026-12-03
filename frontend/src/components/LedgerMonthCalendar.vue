<script setup>
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import { buildLedgerCalendarView, calendarMoney, describeCalendarDate, moveCalendarFocus } from '../lib/ledgerCalendarView'

const props = defineProps({
  weeks: { type: Array, required: true },
  weekdayLabels: { type: Array, required: true },
  monthLabel: { type: String, required: true },
  periodMode: { type: String, default: 'month' },
  amountMode: { type: String, default: 'net' },
  density: { type: String, default: 'default' },
  selectedDate: { type: String, required: true },
  today: { type: String, required: true },
  editing: Boolean,
  quickEntryAvailable: Boolean,
})
const emit = defineEmits(['select-day', 'open-day', 'quick-entry'])
const grid = ref(null)
const monthView = computed(() => props.periodMode === 'month')
const view = computed(() => buildLedgerCalendarView(props.weeks, props.amountMode, monthView.value))
const selected = computed(() => view.value.byDate.get(props.selectedDate))
const focusDate = computed(() => selected.value?.date || view.value.dates[0])
const heading = computed(() => {
  const dates = view.value.dates
  return monthView.value || !dates.length
    ? props.monthLabel
    : `${describeCalendarDate(dates[0], 'range')} ~ ${describeCalendarDate(dates.at(-1), 'range')}`
})
const totals = computed(() => [
  { kind: 'income', label: '수입', value: view.value.totals.income },
  { kind: 'expense', label: '지출', value: view.value.totals.expense },
  { kind: 'balance', label: '수지', value: view.value.totals.balance },
].map(item => ({
  ...item,
  full: calendarMoney(item.value, { showPlus: item.kind === 'balance' }),
  compact: calendarMoney(item.value, { compact: true, showPlus: item.kind === 'balance' }),
})))

let pressTimer = 0, pressOrigin = null, suppressClick = null

function stopPress() {
  if (pressTimer) window.clearTimeout(pressTimer)
  pressTimer = 0
  pressOrigin = null
}

function startPress(day, event) {
  if (event.button !== 0 || !event.isPrimary) return
  stopPress()
  pressOrigin = { x: event.clientX, y: event.clientY }
  pressTimer = window.setTimeout(() => {
    stopPress()
    suppressClick = { date: day.date, until: Date.now() + 450 }
    emit('open-day', day)
  }, 520)
}

function movePress(event) {
  if (pressOrigin && Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > 8) stopPress()
}

function selectDay(day) {
  if (suppressClick?.date === day.date && Date.now() < suppressClick.until) {
    suppressClick = null
    return
  }
  emit('select-day', day)
}

async function handleDayKey(day, event) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  if (event.key === 'Enter') {
    event.preventDefault()
    emit('open-day', day)
    return
  }
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const target = view.value.byDate.get(moveCalendarFocus(view.value.dates, day.date, event.key))
  if (!target || target.date === day.date) return
  emit('select-day', target)
  await nextTick()
  grid.value?.querySelector(`[data-date="${target.date}"]`)?.focus()
}

onBeforeUnmount(stopPress)
</script>

<template>
  <section class="panel household-calendar-panel ledger-calendar" :data-period="monthView ? 'month' : 'week'" :data-density="density" aria-labelledby="ledger-calendar-heading">
    <header class="ledger-calendar__header">
      <div class="ledger-calendar__heading">
        <span class="ledger-calendar__eyebrow">{{ monthView ? '월간 가계부' : '주간 가계부' }}</span>
        <h2 id="ledger-calendar-heading">{{ heading }}</h2>
        <div v-if="editing" class="household-calendar-panel-dragbar ledger-calendar__dragbar" aria-hidden="true">달력 영역 이동</div>
      </div>
      <dl class="ledger-calendar__totals" :aria-label="monthView ? '월간 합계' : '주간 합계'">
        <div v-for="item in totals" :key="item.kind" class="ledger-calendar__total" :data-kind="item.kind" :data-negative="item.value < 0">
          <dt>{{ item.label }}</dt>
          <dd :aria-label="`${item.full}원`" :title="`${item.full}원`" :data-long="Math.abs(item.value) >= 1e9">
            <span class="ledger-calendar__money-full">{{ item.full }}원</span>
            <span class="ledger-calendar__money-compact" aria-hidden="true">{{ item.compact }}원</span>
          </dd>
        </div>
      </dl>
    </header>

    <div class="ledger-calendar__selection">
      <div class="ledger-calendar__selected-day" aria-live="polite">
        <div class="ledger-calendar__selected-label">
          <strong>{{ describeCalendarDate(selectedDate) }}</strong>
          <span v-if="selected" class="ledger-calendar__count">{{ selected.count ? `거래 ${selected.count}건` : '거래 없음' }}</span>
        </div>
        <div v-if="selected && (selected.expense !== 0 || selected.income !== 0)" class="ledger-calendar__selected-amounts">
          <span v-if="selected.expense !== 0">지출 <b data-kind="expense">{{ calendarMoney(selected.expense) }}원</b></span>
          <span v-if="selected.income !== 0">수입 <b data-kind="income">{{ calendarMoney(selected.income) }}원</b></span>
        </div>
      </div>
      <div class="ledger-calendar__selection-actions">
        <button type="button" class="button button--secondary ledger-calendar__open-day" @click="emit('open-day', { date: selectedDate })">
          내역 보기
        </button>
        <button v-if="quickEntryAvailable" type="button" class="button button--primary ledger-calendar__new-entry" @click="emit('quick-entry')">
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
          거래 입력
        </button>
      </div>
    </div>

    <div ref="grid" class="ledger-calendar__viewport" role="group" aria-label="날짜 선택">
      <div class="ledger-calendar__weekdays" aria-hidden="true">
        <span v-for="(weekday, index) in weekdayLabels" :key="weekday" :data-weekday="index">{{ weekday }}</span>
      </div>
      <div class="ledger-calendar__weeks" :style="{ '--ledger-displayed-weeks': view.weeks.length || 1 }">
        <div v-for="(week, weekIndex) in view.weeks" :key="week[0]?.date ?? weekIndex" class="ledger-calendar__week">
          <button
            v-for="day in week" :key="day.date" type="button" class="ledger-calendar__day"
            :data-date="day.date" :data-weekday="day.weekday" :data-outside="!day.inCurrentMonth"
            :data-selected="selectedDate === day.date" :data-has-entries="day.count > 0"
            :aria-label="day.description" :title="day.description" :aria-current="today === day.date ? 'date' : undefined"
            :aria-pressed="selectedDate === day.date" :tabindex="focusDate === day.date ? 0 : -1"
            @click="selectDay(day)" @dblclick.prevent="emit('open-day', day)" @keydown="handleDayKey(day, $event)"
            @pointerdown="startPress(day, $event)" @pointermove="movePress" @pointerup="stopPress"
            @pointerleave="stopPress" @pointercancel="stopPress" @contextmenu.prevent
          >
            <span class="ledger-calendar__day-head" aria-hidden="true">
              <span class="ledger-calendar__day-stamp">
                <span class="ledger-calendar__day-number">{{ day.dayNumber }}</span>
                <span v-if="day.showMonthTag" class="ledger-calendar__month-tag">{{ day.monthNumber }}월</span>
              </span>
              <span v-if="day.count" class="ledger-calendar__day-count">{{ day.count }}<span>건</span></span>
            </span>
            <span v-if="day.amounts.length" class="ledger-calendar__metrics" aria-hidden="true">
              <span v-for="amount in day.amounts" :key="amount.kind" class="ledger-calendar__amount" :data-kind="amount.kind" :data-long="amount.long">
                <span class="ledger-calendar__amount-label">{{ amount.label }}</span>
                <strong class="ledger-calendar__money-full">{{ amount.full }}</strong>
                <strong class="ledger-calendar__money-compact">{{ amount.compact }}</strong>
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  </section>
</template>
