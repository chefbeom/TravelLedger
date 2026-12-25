<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { notifyOverlayLayout } from '../../lib/overlayLayout.js'
import './recordMapTokens.css'

// 여행 보기에서 지도 검색 상자 아래에 놓는 도구 줄. 상태는 부모가 갖고 여기서는 알리기만 한다.
const props = defineProps({
  plans: { type: Array, default: () => [] },
  // 여행 하나만 볼 때의 id. 전체이거나 여러 여행을 거르는 중이면 ''.
  planId: { type: [String, Number], default: '' },
  notice: { type: String, default: '' },
  selectedRecord: { type: Object, default: null },
  playDisabled: { type: Boolean, default: false },
})
const emit = defineEmits(['select-plan', 'add-photos', 'play', 'open-import', 'open-memories', 'open-setup', 'create-travel', 'open-routes', 'share', 'dismiss-notice', 'open-record-editor'])

const id = useId()
const root = ref(null)
const menuBox = ref(null)
const menuButton = ref(null)
const fileInput = ref(null)
const menuOpen = ref(false)
let popEscape = null
let pickTarget = null

const selected = computed(() => String(props.planId ?? ''))
const recordLabel = computed(() => {
  const record = props.selectedRecord
  if (!record) return ''
  const date = record.memoryDate || record.visitedDate
  return `선택: ${record.title || record.placeName || '기록'}${date ? ` · ${date}` : ''}`
})
// 홈 지도의 id는 `myTrips:…` 합성값이라 원래 id를 넘긴다.
const recordTarget = () => ({
  planId: props.selectedRecord.planId,
  recordId: props.selectedRecord.sourceRecordId ?? props.selectedRecord.id,
})

const ITEMS = [
  { event: 'open-import', label: '＋ 사진·GPX·장소 추가', plan: true },
  { event: 'open-memories', label: '기록 목록·편집', plan: true },
  { event: 'open-setup', label: '여행 정보 수정' },
  { event: 'create-travel', label: '새 여행 만들기' },
  { event: 'open-routes', label: '경로 관리' },
  { event: 'share', label: '지도 공유' },
]

function closeMenu(refocus = false) {
  if (!menuOpen.value) return
  menuOpen.value = false
  popEscape?.()
  popEscape = null
  document.removeEventListener('pointerdown', onOutside, true)
  if (refocus) menuButton.value?.focus({ preventScroll: true })
  nextTick(notifyOverlayLayout)
}
function onOutside(event) {
  if (!menuBox.value?.contains(event.target)) closeMenu()
}
function toggleMenu() {
  if (menuOpen.value) {
    closeMenu()
    return
  }
  menuOpen.value = true
  popEscape = pushEscape(() => closeMenu(true))
  document.addEventListener('pointerdown', onOutside, true)
  nextTick(() => {
    menuBox.value?.querySelector('.trip-bar__menu button')?.focus({ preventScroll: true })
    notifyOverlayLayout()
  })
}
function onMenuFocusOut(event) {
  if (event.relatedTarget && !menuBox.value?.contains(event.relatedTarget)) closeMenu()
}
// 초점을 ⋯ 버튼에 먼저 돌려놓아야, 뒤에 열리는 대화상자가 닫힐 때 여기로 돌아온다.
function choose(item) {
  closeMenu(true)
  if (item.plan) emit(item.event, { planId: selected.value })
  else emit(item.event)
}

// 파일 선택창은 사용자 동작 안에서 열어야 한다.
function pickPhotos(target, event) {
  pickTarget = target
  event.currentTarget.focus() // Safari는 누른 버튼에 초점을 주지 않는다
  fileInput.value?.click()
}
function onPhotosPicked(event) {
  const files = Array.from(event.target.files || [])
  event.target.value = ''
  const target = pickTarget
  pickTarget = null
  if (!files.length || !target) return
  if (target.recordId != null) emit('open-record-editor', { ...target, files })
  else emit('add-photos', { planId: selected.value, mode: 'photos', files })
}

watch(() => [props.notice, props.selectedRecord], () => nextTick(notifyOverlayLayout))
onMounted(notifyOverlayLayout)
onBeforeUnmount(() => {
  closeMenu()
  nextTick(notifyOverlayLayout)
})

defineExpose({
  focus: () => menuButton.value?.focus({ preventScroll: true }),
  closeMenu: () => closeMenu(),
})
</script>

<template>
  <div ref="root" class="trip-bar" data-map-overlay @click.stop @dblclick.stop @pointerdown.stop @mousedown.stop @wheel.stop @touchstart.stop @contextmenu.stop>
    <input ref="fileInput" class="trip-bar__picker" type="file" accept="image/*" multiple tabindex="-1" aria-hidden="true" data-photo-picker="map" @change="onPhotosPicked">
    <div class="trip-bar__row">
      <h2 class="trip-bar__title">내 여행 지도</h2>
      <label class="trip-bar__select travel-map-trip-select">
        <select aria-label="여행 선택" :value="selected" @change="emit('select-plan', $event.target.value)">
          <option value="">전체 여행</option>
          <option v-for="plan in plans" :key="plan.id" :value="String(plan.id)">{{ plan.name }}{{ !plan.startDate && !plan.endDate ? ' · 기간 없음' : '' }}</option>
        </select>
      </label>
      <div class="trip-bar__actions">
        <button type="button" class="trip-bar__button trip-bar__button--main" @click="pickPhotos({}, $event)">사진 추가</button>
        <button type="button" class="trip-bar__button" :disabled="playDisabled" @click="emit('play')">여정 재생</button>
        <div ref="menuBox" class="trip-bar__more" @focusout="onMenuFocusOut">
          <button ref="menuButton" type="button" class="trip-bar__button trip-bar__button--more" aria-label="여행 메뉴" :aria-expanded="menuOpen" :aria-controls="`${id}-menu`" @click="toggleMenu">⋯</button>
          <div v-show="menuOpen" :id="`${id}-menu`" class="trip-bar__menu" role="group" aria-label="여행 메뉴 항목" :data-map-sheet="menuOpen ? '' : null">
            <button v-for="item in ITEMS" :key="item.event" type="button" class="trip-bar__button" @click="choose(item)">{{ item.label }}</button>
          </div>
        </div>
      </div>
    </div>
    <div v-if="notice" class="trip-bar__note travel-map-import-notice" role="status">
      <span class="trip-bar__text">{{ notice }}</span>
      <button type="button" class="trip-bar__button" @click="emit('dismiss-notice')">알림 닫기</button>
    </div>
    <div v-if="selectedRecord" class="trip-bar__note travel-map-selected-record" role="status">
      <span class="trip-bar__text">{{ recordLabel }}</span>
      <button type="button" class="trip-bar__button" @click="emit('open-record-editor', recordTarget())">이 기록 수정</button>
      <button type="button" class="trip-bar__button" @click="pickPhotos(recordTarget(), $event)">이 기록에 사진 추가</button>
    </div>
  </div>
</template>

<style>
/* 전역 버튼·글자색 규칙을 이기려고 .app-shell부터 적고 :not(#_)를 붙인다(RecordListPanel과 같은 방식). */
.trip-bar { position: relative; display: grid; gap: 6px; box-sizing: border-box; width: 100%; min-width: 0; padding: 6px; pointer-events: auto; text-align: left;
  background: var(--rm-surface, var(--surface-elevated)); border: 1px solid var(--rm-line, var(--line)); box-shadow: var(--rm-shadow, 0 6px 22px #0003); }
.trip-bar__picker { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
.trip-bar__row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
html body .app-shell .trip-bar h2.trip-bar__title { flex: 0 0 auto; margin: 0 2px; font-size: 1rem; font-weight: 800; line-height: 1.4; white-space: nowrap; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
.trip-bar__select { flex: 1 1 8rem; min-width: 0; margin: 0; }
html body .app-shell .trip-bar select:not(#_) { box-sizing: border-box; width: 100%; min-width: 0; height: 44px; min-height: 44px; margin: 0; padding: 0 28px 0 10px; font-size: 1rem; text-overflow: ellipsis;
  background-color: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
.trip-bar__actions { display: flex; flex: 1 1 100%; gap: 6px; }
.trip-bar__actions > .trip-bar__button { flex: 1 1 auto; }
.trip-bar__more { position: relative; flex: 0 0 auto; }
html body .app-shell .trip-bar button.trip-bar__button:not(#_) { box-sizing: border-box; width: auto; height: auto; min-width: 0; min-height: 44px; margin: 0; padding: 6px 10px; font: inherit; font-size: .875rem; line-height: 1.3; box-shadow: none !important; text-shadow: none !important; transform: none; cursor: pointer;
  border: 1px solid var(--rm-line, var(--line)) !important; background: var(--rm-panel, var(--panel-bg)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-bar button.trip-bar__button--main:not(#_) { font-weight: 700; border-color: var(--rm-accent, #3a5a40) !important; background: var(--rm-accent, #3a5a40) !important; color: var(--rm-accent-contrast, #fff) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #fff) !important; }
html body .app-shell .trip-bar button.trip-bar__button--more:not(#_) { width: 44px; padding: 0; font-size: 1.25rem; }
html body .app-shell .trip-bar button.trip-bar__button:disabled { opacity: .55; cursor: default; }
.trip-bar__menu { position: absolute; z-index: 1100; top: calc(100% + 4px); right: 0; display: grid; gap: 4px; box-sizing: border-box; width: max-content; min-width: 13rem; max-width: calc(100vw - 24px); max-height: min(60dvh, 400px); overflow: auto; overscroll-behavior: contain; padding: 6px;
  background: var(--rm-surface, var(--surface-elevated)); border: 1px solid var(--rm-text-soft, var(--text-soft)); box-shadow: var(--rm-shadow, 0 6px 22px #0003); }
html body .app-shell .trip-bar .trip-bar__menu button.trip-bar__button:not(#_) { text-align: left; white-space: nowrap; }
.trip-bar__note { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; padding-top: 6px; border-top: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .trip-bar .trip-bar__text { flex: 1 1 100%; min-width: 0; font-size: .875rem; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .trip-bar .travel-map-import-notice .trip-bar__text { flex: 1 1 10rem; }
html body .app-shell .trip-bar :is(button, select):focus-visible { outline: 3px solid var(--rm-focus, #3182f6); outline-offset: 1px; }

/* 휴대폰은 한 줄: 제목은 화면 읽기 프로그램에만 남긴다. */
@media (max-width: 760px) {
  html body .app-shell .trip-bar h2.trip-bar__title { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); }
  .trip-bar__select { flex: 1 1 7rem; }
  .trip-bar__actions { flex: 0 0 auto; }
  html body .app-shell .trip-bar .trip-bar__actions button.trip-bar__button:not(#_) { padding-inline: 8px; white-space: nowrap; }
}
</style>
