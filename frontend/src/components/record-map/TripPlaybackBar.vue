<script setup>
import { ref } from 'vue'
import MapSheet from './MapSheet.vue'
import TravelJourneyPlaybackControls from '../TravelJourneyPlaybackControls.vue'
import './recordMapTokens.css'

// 여행 보기의 `여정 재생` 시트. 상태는 부모가 갖는다.
// 아래 emits에 없는 속성은 모두 TravelJourneyPlaybackControls로 넘긴다(variant는 'sheet'로 고정).
defineOptions({ inheritAttrs: false })
const emit = defineEmits(['select-day', 'toggle', 'speed-change', 'route-follow-change', 'close'])

const content = ref(null)

function focus() {
  const button = content.value?.querySelector('.travel-journey-controls__actions button:not(:disabled)')
  if (button) button.focus({ preventScroll: true })
  else content.value?.closest('.map-sheet')?.focus({ preventScroll: true })
}

defineExpose({ focus })
</script>

<template>
  <MapSheet class="trip-playback" label="여정 재생" @close="emit('close')">
    <template #header>
      <h2 class="trip-playback__title">여정 재생</h2>
    </template>
    <div ref="content">
      <TravelJourneyPlaybackControls v-bind="$attrs" variant="sheet" @select-day="emit('select-day', $event)" @toggle="emit('toggle')"
        @speed-change="emit('speed-change', $event)" @route-follow-change="emit('route-follow-change', $event)" />
    </div>
  </MapSheet>
</template>

<style scoped>
/* 지도를 가리지 않도록 높이를 묶는다. 안내를 펼치거나 다음 날 알림이 길면 시트 안에서 스크롤한다. */
.trip-playback.map-sheet { max-height: min(240px, calc(100% - 36px)); }
html body .app-shell .trip-playback h2.trip-playback__title:not(#_) { margin: 0; font-size: 1rem; font-weight: 700; line-height: 1.4; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
.trip-playback.map-sheet :deep(.map-sheet__body) { padding: 6px 12px; }

/* 컨트롤의 글자색은 어두운 덮개용이라 시트의 색으로 바꾼다. */
html body .app-shell .trip-playback :deep(.travel-journey-controls :is(span, strong, small, output, summary, p)) { color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }

html body .app-shell .trip-playback :deep(.travel-journey-controls) { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 8px; margin: 0; }
html body .app-shell .trip-playback :deep(.travel-journey-controls > *) { grid-column: 1 / -1; min-width: 0; margin: 0; }
/* 장수는 시트 머리글 오른쪽에 둔다. 같은 제목을 두 번 보이지 않는다. */
html body .app-shell .trip-playback :deep(.travel-journey-controls__heading) { display: flex !important; position: absolute; top: 18px; right: 56px; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__heading > div) { display: none; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__day-field) { grid-column: 1; grid-row: 1; display: block; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__day-field > span) { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); }
html body .app-shell .trip-playback :deep(.travel-journey-controls__day-field select) { box-sizing: border-box; width: 100%; height: 38px; min-height: 38px !important; margin: 0; padding: 0 26px 0 8px; font-size: .875rem; text-overflow: ellipsis;
  background-color: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }

/* 안내는 날짜 선택 옆에 접어 두고, 펼치면 아래에 한 줄 전체를 쓴다. */
html body .app-shell .trip-playback :deep(details.travel-journey-controls__settings) { grid-column: 2; grid-row: 1; }
html body .app-shell .trip-playback :deep(details.travel-journey-controls__settings[open]) { grid-column: 1 / -1; grid-row: 5; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__settings > summary) { display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 38px; padding: 0 8px; font-size: .75rem; font-weight: 700; white-space: nowrap; cursor: pointer; border: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .trip-playback :deep(.travel-journey-route-controls) { border-top-color: var(--rm-line, var(--line)); }
html body .app-shell .trip-playback :deep(.travel-journey-route-toggle) { min-height: 38px; border-color: var(--rm-line, var(--line)); background: transparent; }

html body .app-shell .trip-playback :deep(.travel-journey-controls__day-note) { grid-row: 2; overflow: hidden; font-size: .75rem; line-height: 1.35; white-space: nowrap; text-overflow: ellipsis; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__actions) { grid-row: 3; display: grid; grid-template-columns: minmax(88px, auto) minmax(0, 1fr); gap: 10px; align-items: center; margin: 0; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__actions > button) { min-height: 44px; margin: 0; white-space: nowrap; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__speed) { gap: 0; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__speed-heading) { font-size: .75rem; line-height: 1.3; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__speed-ticks span) { line-height: 1.1; }
html body .app-shell .trip-playback :deep(.travel-journey-controls__speed-ticks .is-selected) { font-weight: 800; }
html:root body .app-shell .trip-playback :deep(input[type='range'].travel-journey-controls__slider::-webkit-slider-runnable-track) { background: linear-gradient(to right, var(--rm-accent, #3a5a40) var(--journey-speed-progress), var(--rm-line, var(--line)) var(--journey-speed-progress)) !important; }
html:root body .app-shell .trip-playback :deep(input[type='range'].travel-journey-controls__slider::-webkit-slider-thumb) { background: var(--rm-accent, #3a5a40) !important; border-color: var(--rm-text, var(--text)) !important; }
html:root body .app-shell .trip-playback :deep(input[type='range'].travel-journey-controls__slider::-moz-range-thumb) { background: var(--rm-accent, #3a5a40) !important; border-color: var(--rm-text, var(--text)) !important; }

/* 다음 날 알림은 옆으로 두고, 긴 여행 이름은 두 줄까지 보인다. */
html body .app-shell .trip-playback :deep(.travel-journey-transition) { grid-row: 4; display: flex; align-items: center; gap: 8px; padding: 4px 8px; border-color: var(--rm-accent, #3a5a40); background: var(--rm-accent-soft, #0001); }
html body .app-shell .trip-playback :deep(.travel-journey-transition strong) { display: -webkit-box; flex: 1 1 auto; min-width: 0; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; font-size: .75rem; line-height: 1.25; text-align: left; overflow-wrap: anywhere; }
html body .app-shell .trip-playback :deep(.travel-journey-transition span) { flex: 0 0 auto; white-space: nowrap; }

@media (max-width: 760px) {
  .trip-playback.map-sheet { max-height: min(200px, 100%); }
  .trip-playback.map-sheet :deep(.map-sheet__body) { padding-block: 4px; }
  html body .app-shell .trip-playback :deep(.travel-journey-controls) { row-gap: 2px; }
  html body .app-shell .trip-playback :deep(.travel-journey-controls__day-field select) { height: 44px; min-height: 44px !important; }
  html body .app-shell .trip-playback :deep(.travel-journey-controls__settings > summary) { min-height: 44px; }
  html body .app-shell .trip-playback :deep(.travel-journey-route-toggle) { min-height: 44px; }
  html:root body .app-shell .trip-playback :deep(input[type='range'].travel-journey-controls__slider) { height: 44px !important; min-height: 44px; }
  html body .app-shell .trip-playback :deep(.travel-journey-controls__speed-ticks) { display: none; }
  /* 다음 날 알림이 뜨는 동안에는 날짜 설명과 간격 글자의 자리를 알림이 쓴다. */
  html body .app-shell .trip-playback :deep(.travel-journey-controls:has(.travel-journey-transition) .travel-journey-controls__day-note),
  html body .app-shell .trip-playback :deep(.travel-journey-controls:has(.travel-journey-transition) .travel-journey-controls__speed-heading) { display: none; }
}
</style>
