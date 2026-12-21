<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { diarySegments } from '../../lib/calendarDiary.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'

const props = defineProps({ text: { type: String, required: true }, links: { type: Array, required: true }, previews: { type: Array, default: () => [] }, hideAmounts: Boolean })
const emit = defineEmits(['show-pin'])
const activePreview = ref(null)
const rootEl = ref(null)
const segments = computed(() => diarySegments(props.text, props.links))
let popEscape = null
function preview(link) { return props.previews.find(p => p.kind === link.kind && String(p.id) === String(link.id)) }
function amount(p) {
  if (props.hideAmounts) return '금액 숨김'
  if (p?.amount == null) return ''
  return `${new Intl.NumberFormat('ko-KR').format(Number(p.amount))} ${p.currency || ''}`.trim()
}
watch(activePreview, value => {
  if (value != null && !popEscape) popEscape = pushEscape(() => { activePreview.value = null })
  else if (value == null && popEscape) { popEscape(); popEscape = null }
})
onBeforeUnmount(() => popEscape?.())
// Focusing the phrase button opens its preview through the existing @focus handler.
async function openPreviewFor(key) {
  await nextTick()
  const node = [...(rootEl.value?.querySelectorAll('.diary__linked') || [])].find(item => item.getAttribute('data-link-key') === key)
  node?.focus()
}
defineExpose({ openPreviewFor })
</script>

<template>
  <div ref="rootEl" class="diary__read" tabindex="-1" aria-label="일기 본문">
    <p class="diary__text"><template v-for="(segment, index) in segments" :key="index"><button v-if="segment.link" type="button" class="diary__linked" :data-link-key="`${segment.link.kind}:${segment.link.id}`" :aria-expanded="activePreview === index" :aria-controls="`diary-preview-${index}`" @focus="activePreview = index" @click="activePreview = index">{{ segment.text }}</button><template v-else>{{ segment.text }}</template><span v-if="segment.link && activePreview === index" :id="`diary-preview-${index}`" class="diary__preview"><template v-if="preview(segment.link)?.available"><strong>{{ preview(segment.link).title }}</strong><span v-if="preview(segment.link).category">{{ preview(segment.link).category }}</span><span v-if="preview(segment.link).amount != null">{{ amount(preview(segment.link)) }}</span></template><span v-else-if="preview(segment.link)">기록을 사용할 수 없습니다.</span><span v-else>저장 후 미리보기를 확인할 수 있습니다.</span><button v-if="segment.link.kind === 'DIARY_PIN'" type="button" class="diary__preview-close" @click="emit('show-pin', segment.link.id)">지도에서 보기</button><button type="button" class="diary__preview-close" @click="activePreview = null">미리보기 닫기</button></span></template></p>
  </div>
</template>

<style scoped>
.diary__read { min-height: 0; }
.diary__read:focus { outline: none; }
.diary__text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; }
html body .app-shell .integrated-calendar .diary__linked:not(#ic-diary-boost) {
  display: inline; margin: 0; padding: 0; border: 0 !important; border-radius: .2rem !important; background: transparent !important; font: inherit; cursor: pointer;
  color: var(--ic-accent) !important; -webkit-text-fill-color: var(--ic-accent) !important; text-decoration: underline; text-underline-offset: .2em; min-height: 0;
}
.diary__preview { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin: .25rem; padding: .5rem; border: 1px solid var(--ic-line); border-radius: .4rem; background: var(--ic-surface); font-size: .875rem; line-height: 1.4; }
html body .app-shell .integrated-calendar .diary__preview-close:not(#ic-diary-boost) {
  min-height: 2.75rem; padding: .25rem .75rem; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; cursor: pointer;
}
</style>
