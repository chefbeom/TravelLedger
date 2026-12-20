<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import CalendarIcon from './CalendarIcon.vue'

const props = defineProps({
  options: { type: Array, required: true },
  sourcesReady: { type: Boolean, default: true },
  selectionText: { type: String, default: '' },
  linkedKeys: { type: Array, default: () => [] },
  full: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  dateLabel: { type: String, default: '' },
})
const emit = defineEmits(['pick', 'open-change'])
const open = ref(false)
const root = ref(null), button = ref(null), menu = ref(null)
let popEscape = null

const items = () => [...(menu.value?.querySelectorAll('[role="menuitem"]') || [])]
const isLinked = option => props.linkedKeys.includes(option.key)
function onOutside(event) { if (root.value && !root.value.contains(event.target)) close(false) }
async function show() {
  open.value = true
  popEscape = pushEscape(() => close())
  document.addEventListener('pointerdown', onOutside)
  emit('open-change', true)
  await nextTick()
  const list = items()
  ;(list.find(node => node.getAttribute('aria-disabled') !== 'true') || list[0])?.focus()
}
function close(restoreFocus = true) {
  if (!open.value) return
  open.value = false
  popEscape?.(); popEscape = null
  document.removeEventListener('pointerdown', onOutside)
  emit('open-change', false)
  if (restoreFocus) button.value?.focus()
}
function toggle() { open.value ? close() : show() }
function choose(option) {
  if (isLinked(option)) return
  close(false)
  emit('pick', option)
}
function onKeydown(event) {
  const list = items(), index = list.indexOf(document.activeElement)
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
  else if (event.key === 'Tab') close(false)
  else if (event.key === 'ArrowDown') { event.preventDefault(); list[(index + 1) % list.length]?.focus() }
  else if (event.key === 'ArrowUp') { event.preventDefault(); list[(index - 1 + list.length) % list.length]?.focus() }
  else if (event.key === 'Home') { event.preventDefault(); list[0]?.focus() }
  else if (event.key === 'End') { event.preventDefault(); list.at(-1)?.focus() }
}
function itemLabel(option) {
  return [option.kindLabel, option.title, option.meta, option.amountText, isLinked(option) ? '연결됨' : ''].filter(Boolean).join(' ')
}
watch(() => props.options.length, length => { if (!length) close(false) })
onBeforeUnmount(() => { popEscape?.(); document.removeEventListener('pointerdown', onOutside) })
</script>

<template>
  <div ref="root" class="diary-picker">
    <p v-if="!options.length" id="diary-link-hint" class="diary-picker__hint">{{ sourcesReady ? '이 날짜에 연결할 수 있는 내 기록이 없습니다.' : '이 날짜의 기록을 아직 불러오지 못했습니다.' }}</p>
    <template v-else>
      <div class="diary-picker__bar">
        <p id="diary-link-hint" class="diary-picker__hint">{{ selectionText ? `‘${selectionText}’ 선택됨` : '글자를 선택하면 이 날의 기록을 연결할 수 있어요.' }}</p>
        <button id="diary-link-button" ref="button" type="button" class="diary-picker__button" aria-haspopup="menu" :aria-expanded="open" aria-controls="diary-link-menu" :disabled="!selectionText || disabled" @click="toggle"><CalendarIcon name="link" :size="16" />기록 연결</button>
      </div>
      <p v-if="open && full" class="diary-picker__hint">최대 100개까지 연결할 수 있습니다.</p>
      <div v-if="open" id="diary-link-menu" ref="menu" role="menu" class="diary-picker__menu" :aria-label="`${dateLabel}의 기록`" @keydown="onKeydown">
        <button v-for="option in options" :key="option.key" type="button" role="menuitem" class="diary-picker__item" :aria-label="itemLabel(option)" :aria-disabled="isLinked(option) ? 'true' : undefined" @click="choose(option)">
          <CalendarIcon :name="option.icon" :size="16" />
          <div class="diary-picker__main"><div class="diary-picker__title">{{ option.title }}</div><div v-if="option.meta" class="diary-picker__meta">{{ option.meta }}</div></div>
          <div class="diary-picker__side">{{ isLinked(option) ? '연결됨' : option.amountText }}</div>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.diary-picker { display: grid; gap: .375rem; min-width: 0; }
.diary-picker__bar { display: flex; align-items: center; justify-content: space-between; gap: .5rem; min-width: 0; }
.diary-picker__hint { min-width: 0; font-size: .8125rem; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-picker__hint:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
html body .app-shell .integrated-calendar .diary-picker__button:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; gap: .375rem; flex: none; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-accent) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-accent) !important; -webkit-text-fill-color: var(--ic-accent) !important; font: inherit; font-weight: 700; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-picker__button:disabled:not(#ic-diary-boost) {
  border-color: var(--ic-line) !important; color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; cursor: not-allowed; opacity: .75;
}
.diary-picker__menu { display: grid; max-height: 13rem; overflow: auto; overscroll-behavior: contain; padding: .25rem; border: 1px solid var(--ic-line); background: var(--ic-surface); }
html body .app-shell .integrated-calendar .diary-picker__menu:not(#ic-diary-boost) { border-radius: .625rem !important; background: var(--ic-surface) !important; }
html body .app-shell .integrated-calendar .diary-picker__item:not(#ic-diary-boost) {
  display: flex; align-items: center; gap: .625rem; box-sizing: border-box; width: 100%; min-height: 2.75rem; padding: .375rem .625rem; text-align: left;
  border: 0 !important; border-radius: .5rem !important; background: transparent !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-picker__item:is(:hover, :focus-visible):not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; }
html body .app-shell .integrated-calendar .diary-picker__item[aria-disabled='true']:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; cursor: default; }
.diary-picker__main { flex: 1; min-width: 0; }
.diary-picker__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 650; }
.diary-picker__meta { font-size: .75rem; opacity: .85; }
.diary-picker__side { flex: none; font-size: .8125rem; font-variant-numeric: tabular-nums; }
</style>
