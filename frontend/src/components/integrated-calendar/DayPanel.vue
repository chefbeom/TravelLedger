<script setup>
import { computed, ref, watch } from 'vue'
import { formatDayHeading } from '../../lib/integratedCalendarView.js'
import { diaryExcerpt, formatDiarySavedAt } from '../../lib/calendarDiary.js'
import CalendarIcon from './CalendarIcon.vue'
import DayTimelineRow from './DayTimelineRow.vue'

const props = defineProps({
  date: { type: String, required: true },
  todayIso: { type: String, required: true },
  timeline: { type: Array, required: true },
  dayTotals: { type: Object, default: null },
  initialLoading: { type: Boolean, default: false },
  revalidating: { type: Boolean, default: false },
  pendingSources: { type: Array, default: () => [] },
  hideAmounts: { type: Boolean, default: false },
  mode: { type: String, default: 'panel' }, // panel | sheet
  noLayers: { type: Boolean, default: false },
  sharedBusy: { type: Boolean, default: false },
  currency: { type: Function, required: true },
  diary: { type: Object, default: () => ({ exists: false }) }, // { exists, status, text, updatedAt }
})
const emit = defineEmits(['open', 'add-event', 'open-diary', 'prev-day', 'next-day', 'close'])
const GROUPS = [['allday', '종일·기간'], ['timed', '시간순'], ['untimed', '시간 미지정']]
const heading = computed(() => formatDayHeading(props.date, props.todayIso))
const groups = computed(() => GROUPS.map(([key, label]) => ({ key, label, items: props.timeline.filter(item => item.group === key) })).filter(group => group.items.length))
const totalsText = computed(() => {
  const totals = props.dayTotals
  if (!totals || props.hideAmounts) return ''
  return [totals.income ? `수입 ${props.currency(totals.income)}` : '', totals.expense ? `지출 ${props.currency(totals.expense)}` : ''].filter(Boolean).join(' · ')
})
const showSkeleton = computed(() => props.initialLoading && !props.timeline.length)
const showEmpty = computed(() => !props.initialLoading && !props.pendingSources.length && !props.timeline.length)
const excerpt = computed(() => props.diary.status === 'ready' ? diaryExcerpt(props.diary.text) : '')
const showDiaryCard = computed(() => props.diary.exists && (props.diary.status !== 'ready' || Boolean(excerpt.value)))
const diaryCaption = computed(() => {
  const savedAt = formatDiarySavedAt(props.diary.updatedAt, props.todayIso)
  return savedAt ? `일기 · 마지막 저장 ${savedAt}` : '일기'
})
const showDetailed = ref(false)
const dense = computed(() => props.timeline.length >= 9)
const tiles = computed(() => dense.value && !showDetailed.value)
const timelineArea = ref(null)
watch(() => props.date, () => { showDetailed.value = false; if (timelineArea.value) timelineArea.value.scrollTop = 0 })
const ICON = { ledger: 'ledger', places: 'places', travel: 'travel', routes: 'routes', events: 'events' }
function tileLabel(item) {
  return props.hideAmounts ? '숨겨진 기록' : [item.timeLabel, item.title, item.amount && item.amount.text].filter(Boolean).join(' · ')
}
</script>

<template>
  <div class="integrated-calendar__panel" :class="`integrated-calendar__panel--${mode}`">
    <div v-if="mode === 'sheet'" class="integrated-calendar__handle" aria-hidden="true" />
    <header class="integrated-calendar__panel-head">
      <div class="integrated-calendar__panel-title">
        <button type="button" class="integrated-calendar__icon-button" aria-label="이전 날" @click="emit('prev-day')"><CalendarIcon name="chevron-left" :size="18" /></button>
        <div class="integrated-calendar__panel-date">
          <span class="integrated-calendar__panel-caption">{{ date === todayIso ? '오늘' : '선택한 날짜' }}</span>
          <h2 id="integrated-calendar-day-title" tabindex="-1">{{ heading }}</h2>
        </div>
        <button type="button" class="integrated-calendar__icon-button" aria-label="다음 날" @click="emit('next-day')"><CalendarIcon name="chevron-right" :size="18" /></button>
      </div>
      <p v-if="totalsText" class="integrated-calendar__panel-totals">{{ totalsText }}</p>
      <div class="integrated-calendar__panel-actions">
        <button type="button" class="integrated-calendar__control integrated-calendar__add" @click="emit('add-event')"><CalendarIcon name="plus" :size="16" />일정 추가</button>
        <button type="button" class="integrated-calendar__control" :aria-describedby="showDiaryCard && diary.status === 'ready' ? 'integrated-calendar-diary-excerpt' : undefined" @click="emit('open-diary')">{{ diary.exists ? '일기 보기' : '일기 쓰기' }}</button>
        <button v-if="dense" type="button" class="integrated-calendar__density" @click="showDetailed = !showDetailed">{{ tiles ? '상세 목록' : '요약 타일' }}</button>
        <button v-if="mode === 'sheet'" type="button" class="integrated-calendar__close" @click="emit('close')">닫기</button>
      </div>
      <div v-if="showDiaryCard" class="integrated-calendar__diary-card" @click="emit('open-diary')">
        <div class="integrated-calendar__diary-caption">{{ diaryCaption }}</div>
        <p v-if="diary.status === 'ready'" id="integrated-calendar-diary-excerpt" class="integrated-calendar__diary-excerpt">{{ hideAmounts ? '일기 내용 숨김' : excerpt }}</p>
        <div v-else-if="diary.status === 'error'" class="integrated-calendar__diary-note">일기 미리보기를 불러오지 못했습니다.</div>
        <div v-else class="integrated-calendar__diary-bars" aria-hidden="true"><div /><div /></div>
      </div>
    </header>
    <div ref="timelineArea" class="integrated-calendar__timeline-area">
    <ol class="integrated-calendar__timeline" :class="{ 'integrated-calendar__timeline--tiles': tiles }" aria-label="이 날의 항목" :aria-busy="initialLoading || revalidating ? 'true' : 'false'">
      <template v-if="showSkeleton">
        <li v-for="n in 3" :key="n" class="integrated-calendar__skeleton-row" aria-hidden="true" />
      </template>
      <template v-for="group in groups" :key="group.key">
        <li role="presentation" class="integrated-calendar__timeline-group">{{ group.label }}</li>
        <template v-if="tiles">
          <li v-for="item in group.items" :key="item.key" class="integrated-calendar__tile" :data-layer="item.layer">
            <button type="button" :aria-label="tileLabel(item)" :title="tileLabel(item)" :disabled="hideAmounts || sharedBusy && item.primary.action.type === 'shared-travel'" @click="emit('open', item.primary.action, item)">
              <span v-if="item.amount" class="integrated-calendar__tile-amount" :data-tone="hideAmounts ? null : item.amount.tone" :data-struck="!hideAmounts && item.amount.struck ? 'true' : null">{{ hideAmounts ? '•••' : item.amount.text }}</span>
              <img v-else-if="!hideAmounts && item.thumb?.src" :src="item.thumb.src" alt="" width="48" height="48" loading="lazy" decoding="async" />
              <template v-else><CalendarIcon :name="item.shared ? 'shared' : ICON[item.layer]" :size="14" /><span class="integrated-calendar__tile-label">{{ hideAmounts ? '숨겨진 기록' : item.title }}</span></template>
            </button>
          </li>
        </template>
        <template v-else>
          <DayTimelineRow v-for="item in group.items" :key="item.key" :item="item" :hide-amounts="hideAmounts" :busy="sharedBusy && item.primary.action.type === 'shared-travel'" :currency="hideAmounts ? () => '•••' : currency" @open="emit('open', $event, item)" />
        </template>
      </template>
    </ol>
    <p v-if="pendingSources.length && !showSkeleton" role="status" class="integrated-calendar__panel-note">나머지 자료를 불러오는 중…</p>
    <p v-if="showEmpty" class="integrated-calendar__panel-empty">
      <CalendarIcon name="events" :size="20" />
      <span>{{ noLayers ? '표시할 자료를 하나 이상 켜 주세요.' : '이 날짜에 표시할 항목이 없습니다.' }}</span>
    </p>
    </div>
  </div>
</template>

<style scoped>
.integrated-calendar__panel { display: grid; gap: .75rem; align-content: start; min-width: 0; }
.integrated-calendar__panel--panel { height: 100%; min-height: 0; align-content: stretch; grid-template-rows: auto minmax(0, 1fr); }
.integrated-calendar__panel--panel .integrated-calendar__timeline-area { min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; }
.integrated-calendar__handle { justify-self: center; width: 2.5rem; height: .25rem; border-radius: 999px; background: var(--ic-line); }
.integrated-calendar__panel-head { display: grid; gap: .625rem; padding-bottom: .625rem; border-bottom: 1px solid var(--ic-grid-line); }
.integrated-calendar__panel-title { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: .375rem; min-width: 0; }
.integrated-calendar__panel-date { display: grid; justify-items: center; gap: .1875rem; min-width: 0; text-align: center; }
.integrated-calendar .integrated-calendar__panel-caption { color: var(--ic-accent) !important; -webkit-text-fill-color: currentColor !important; font-size: .6875rem; font-weight: 750; }
.integrated-calendar .integrated-calendar__panel-title h2 { margin: 0; font-size: clamp(.9375rem, 1.4vw, 1.1875rem); line-height: 1.3; overflow-wrap: anywhere; }
.integrated-calendar__panel-title h2:focus { outline: none; }
.integrated-calendar__panel-title h2:focus-visible { outline: 3px solid var(--focus-ring, currentColor); outline-offset: 2px; }
.integrated-calendar .integrated-calendar__panel-title .integrated-calendar__icon-button { display: inline-flex; align-items: center; justify-content: center; min-width: 2.75rem; min-height: 2.75rem; padding: 0; }
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__panel-title .integrated-calendar__icon-button { border-radius: .625rem !important; }
.integrated-calendar .integrated-calendar__panel-totals { margin: 0; text-align: center; font-size: .875rem; font-weight: 700; }
.integrated-calendar__panel-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
.integrated-calendar .integrated-calendar__add, .integrated-calendar .integrated-calendar__close, .integrated-calendar .integrated-calendar__density { display: inline-flex; align-items: center; gap: .375rem; min-height: 2.75rem; padding: .25rem .625rem; }
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__panel-actions button { border-radius: .625rem !important; }
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__add {
  background: var(--ic-accent) !important; border-color: var(--ic-accent) !important;
  color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: currentColor !important; font-weight: 750;
}
.integrated-calendar__timeline { display: grid; gap: .375rem; margin: 0; padding: 0; list-style: none; }
.integrated-calendar__timeline--tiles { grid-template-columns: repeat(auto-fill, minmax(4.75rem, 1fr)); gap: .3rem; }
.integrated-calendar__timeline--tiles .integrated-calendar__timeline-group { grid-column: 1 / -1; }
.integrated-calendar__tile { min-width: 0; }
.integrated-calendar .integrated-calendar__tile > button { display: grid; place-content: center; justify-items: center; gap: 2px; width: 100%; min-width: 0; height: 3.15rem; min-height: 0; padding: .1rem .2rem; overflow: hidden; text-align: center; background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; }
.integrated-calendar .integrated-calendar__tile > button:is(:hover,:focus-visible) { border-color: var(--ic-accent) !important; }
.integrated-calendar__tile img { width: 2.75rem; height: 2.75rem; object-fit: cover; }
.integrated-calendar__tile-label { max-width: 100%; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden; font-size: .7rem; }
.integrated-calendar__tile-amount { max-width: 100%; font-size: .75rem; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.integrated-calendar .integrated-calendar__tile-amount[data-tone='income'] { color: var(--ic-income) !important; -webkit-text-fill-color: var(--ic-income) !important; }
.integrated-calendar .integrated-calendar__tile-amount[data-tone='expense'] { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; }
.integrated-calendar__tile-amount[data-struck='true'] { text-decoration: line-through; }
.integrated-calendar .integrated-calendar__timeline-group { margin-top: .375rem; color: var(--ic-text-soft); font-size: .8125rem; font-weight: 700; }
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__diary-card { display: grid; gap: .25rem; padding: .5rem .75rem; border: 1px solid var(--ic-line); border-left: 3px solid var(--ic-accent); border-radius: .5rem !important; background: var(--ic-surface); cursor: pointer; }
html body .app-shell.app-shell .integrated-calendar .integrated-calendar__diary-card:hover { border-color: var(--ic-accent); }
.integrated-calendar .integrated-calendar__diary-caption, .integrated-calendar .integrated-calendar__diary-note { color: var(--ic-text-soft); font-size: .75rem; font-weight: 700; }
.integrated-calendar .integrated-calendar__diary-excerpt { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; font-size: .875rem; line-height: 1.5; overflow-wrap: anywhere; }
.integrated-calendar__diary-bars { display: grid; gap: .375rem; }
.integrated-calendar__diary-bars div { height: .75rem; background: var(--ic-surface-muted); }
.integrated-calendar__diary-bars div:last-child { width: 60%; }
.integrated-calendar__skeleton-row { height: 3.25rem; background: var(--ic-surface-muted); }
.integrated-calendar .integrated-calendar__panel-note, .integrated-calendar .integrated-calendar__panel-empty { margin: 0; color: var(--ic-text-soft); }
.integrated-calendar__panel-empty { display: grid; justify-items: center; gap: .5rem; padding: 1rem .375rem; border-radius: .625rem !important; background: var(--ic-surface-muted); text-align: center; font-size: .875rem; }
</style>
