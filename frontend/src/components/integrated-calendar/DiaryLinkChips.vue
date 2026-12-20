<script setup>
import { diaryKindMeta } from '../../lib/calendarDiary.js'
import CalendarIcon from './CalendarIcon.vue'

const props = defineProps({
  links: { type: Array, required: true },
  text: { type: String, default: '' },
  titles: { type: Object, default: () => ({}) },
  scroll: { type: Boolean, default: false },
})
const emit = defineEmits(['focus-link', 'select-link', 'remove'])
const keyOf = link => `${link.kind}:${link.id}`
function quote(link) {
  const chars = Array.from(props.text.slice(link.start, link.end).replace(/\s+/g, ' ').trim())
  return `‘${chars.length > 12 ? `${chars.slice(0, 12).join('')}…` : chars.join('')}’`
}
</script>

<template>
  <div v-if="links.length" class="diary-links-wrap" :data-scroll="scroll ? 'true' : undefined">
    <div class="diary-links__label" aria-hidden="true">연결된 기록</div>
    <ul aria-label="연결된 기록" class="diary-links">
      <li v-for="link in links" :key="keyOf(link)" class="diary-link">
        <button type="button" class="diary-link__body" @mouseenter="emit('focus-link', keyOf(link))" @mouseleave="emit('focus-link', null)" @focus="emit('focus-link', keyOf(link))" @blur="emit('focus-link', null)" @click="emit('select-link', link)"><CalendarIcon :name="diaryKindMeta(link.kind).icon" :size="14" />{{ quote(link) }} → {{ titles[keyOf(link)] || '기록' }}</button>
        <button type="button" class="diary-link__remove" :aria-label="`${quote(link)} 연결 해제`" @click="emit('remove', link)"><CalendarIcon name="close" :size="14" /></button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.diary-links-wrap { display: grid; gap: .25rem; min-width: 0; }
html body .app-shell .integrated-calendar .diary-links__label:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; font-size: .8125rem; font-weight: 700; }
.diary-links { display: flex; flex-wrap: wrap; gap: .375rem; margin: 0; padding: 0; list-style: none; max-height: 6.5rem; overflow: auto; }
.diary-links-wrap[data-scroll] .diary-links { flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden; }
.diary-link { display: inline-flex; flex: none; max-width: 100%; border: 1px solid var(--ic-line); background: var(--ic-surface); }
html body .app-shell .integrated-calendar .diary-link:not(#ic-diary-boost) { border-radius: .625rem !important; background: var(--ic-surface) !important; overflow: hidden; }
html body .app-shell .integrated-calendar .diary-link__body:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-link__remove:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; border: 0 !important; border-radius: 0 !important;
  background: transparent !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-link__body:not(#ic-diary-boost) { padding: .25rem .5rem .25rem .625rem; min-width: 0; max-width: 20rem; text-align: left; }
html body .app-shell .integrated-calendar .diary-link__remove:not(#ic-diary-boost) { justify-content: center; min-width: 2.75rem; padding: 0; }
html body .app-shell .integrated-calendar .diary-link__body:is(:hover, :focus-visible):not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-link__remove:is(:hover, :focus-visible):not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; }
</style>
