<script setup>
import { nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { notifyOverlayLayout } from '../../lib/overlayLayout.js'
import './recordMapTokens.css'

// 추가 버튼 바로 아래에 열린다. 버튼과 이 메뉴를 position: relative 요소로 함께 감싼다.
const props = defineProps({
  plans: { type: Array, default: () => [] },
  defaultPlanId: { type: [String, Number], default: null },
  open: { type: Boolean, default: true },
})
const emit = defineEmits(['place', 'photos', 'route', 'create-trip', 'close'])

const NEW_TRIP = 'new'
const ITEMS = [
  { key: 'place', title: '장소', description: '지도에서 고르거나 검색' },
  { key: 'photos', title: '사진', description: '사진 위치로 기록' },
  { key: 'route', title: '경로', description: '선 그리기·GPX' },
]
const id = useId()
const panel = ref(null)
const fileInput = ref(null)
const select = ref(null)
const step = ref('')
const choice = ref('')
const planId = () => props.plans.find(plan => String(plan.id) === choice.value)?.id ?? null
let popEscape = null
let opener = null

function focusItem(key = 'place') {
  panel.value?.querySelector(`[data-map-add-item="${key}"]`)?.focus({ preventScroll: true })
}
function start() {
  opener = document.activeElement
  popEscape = pushEscape(() => emit('close'))
  nextTick(() => { focusItem(); notifyOverlayLayout() })
}
function stop() {
  if (!popEscape) return
  popEscape()
  popEscape = null
  const inside = panel.value?.contains(document.activeElement) ? document.activeElement : null
  const target = opener
  nextTick(() => {
    notifyOverlayLayout()
    const active = document.activeElement
    // 숨기거나 지운 메뉴 안에 초점이 남았을 때만 연 버튼으로 돌린다.
    if (inside && (!active || active === document.body || active === inside) && target?.isConnected) target.focus({ preventScroll: true })
  })
}
// 동기 실행: 메뉴가 숨기 전에 초점이 메뉴 안에 있었는지 확인한다.
watch(() => props.open, open => {
  if (open) start()
  else { stop(); step.value = '' }
}, { immediate: true, flush: 'sync' })
onBeforeUnmount(stop)

function choose(key) {
  if (key === 'place') { emit('place'); emit('close'); return }
  choice.value = props.plans.some(plan => String(plan.id) === String(props.defaultPlanId)) ? String(props.defaultPlanId) : ''
  step.value = key
  nextTick(() => { select.value?.focus({ preventScroll: true }); notifyOverlayLayout() })
}
function back() {
  const previous = step.value
  step.value = ''
  nextTick(() => { focusItem(previous); notifyOverlayLayout() })
}
function proceed() {
  if (choice.value === NEW_TRIP) { emit('create-trip'); emit('close'); return }
  // 파일 선택창은 사용자 동작 안에서 열어야 한다. 파일을 고를 때까지 메뉴를 닫지 않는다.
  if (step.value === 'photos') { fileInput.value?.click(); return }
  emit('route', { planId: planId() })
  emit('close')
}
function onFiles(event) {
  const files = [...(event.target.files || [])]
  event.target.value = ''
  if (!files.length) return
  emit('photos', { planId: planId(), files })
  emit('close')
}
</script>

<template>
  <div class="map-add-menu-root">
    <input ref="fileInput" type="file" accept="image/*" multiple hidden data-map-photo-input @change="onFiles">
    <div v-show="open" ref="panel" class="map-add-menu" role="group" aria-label="추가 메뉴" data-map-overlay :data-map-sheet="open ? '' : null"
      @click.stop @dblclick.stop @pointerdown.stop @wheel.stop @touchstart.stop>
      <template v-if="!step">
        <button v-for="item in ITEMS" :key="item.key" type="button" class="map-add-menu__item" :data-map-add-item="item.key"
          :aria-labelledby="`${id}-${item.key}`" :aria-describedby="`${id}-${item.key}-help`" @click="choose(item.key)">
          <strong :id="`${id}-${item.key}`">{{ item.title }}</strong>
          <small :id="`${id}-${item.key}-help`">{{ item.description }}</small>
        </button>
      </template>
      <div v-else class="map-add-menu__step">
        <label class="map-add-menu__field">
          <span>어디에 넣을까요?</span>
          <select ref="select" v-model="choice">
            <option value="">{{ step === 'photos' ? '내 장소' : '내 경로' }}</option>
            <option v-for="plan in plans" :key="plan.id" :value="String(plan.id)">{{ plan.name }}</option>
            <option :value="NEW_TRIP">＋ 새 여행 만들기</option>
          </select>
        </label>
        <div class="map-add-menu__actions">
          <button type="button" class="map-add-menu__back" @click="back">뒤로</button>
          <button type="button" class="map-add-menu__next" @click="proceed">계속</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
/* 전역 버튼 색 규칙은 :not()을 여러 겹 써서 우선순위가 높다. 배경을 정하는 규칙에는 :not(#_)를 붙인다. */
.map-add-menu-root { display: contents; }
.map-add-menu { position: absolute; z-index: 1100; top: calc(100% + 4px); right: var(--map-add-menu-right, 0); left: var(--map-add-menu-left, auto); display: grid; gap: 4px; box-sizing: border-box; width: min(260px, calc(100vw - 16px)); max-height: min(60dvh, 400px); overflow: auto; overscroll-behavior: contain; padding: 6px; pointer-events: auto; text-align: left;
  background: var(--rm-surface, var(--surface-elevated)); border: 1px solid var(--rm-line, var(--line)); box-shadow: var(--rm-shadow, 0 6px 22px #0003); }
html body .app-shell .map-add-menu button:not(#_) { min-height: 44px; margin: 0; padding: 6px 10px; font: inherit; box-shadow: none !important; text-shadow: none !important; cursor: pointer;
  border: 1px solid var(--rm-line, var(--line)) !important; background: var(--rm-panel, var(--panel-bg)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .map-add-menu button.map-add-menu__item { display: grid; justify-items: start; align-content: center; gap: 2px; width: 100%; height: auto; min-height: 52px; text-align: left; }
html body .app-shell .map-add-menu .map-add-menu__item :is(strong, small) { line-height: 1.3; color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; }
html body .app-shell .map-add-menu .map-add-menu__item small { font-size: .8125rem; font-weight: 400; color: var(--rm-text-soft, var(--text-soft)); }
.map-add-menu__step { display: grid; gap: 8px; padding: 4px; }
.map-add-menu__field { display: grid; gap: 6px; margin: 0; }
html body .app-shell .map-add-menu .map-add-menu__field span { font-weight: 700; color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; }
html body .app-shell .map-add-menu select { box-sizing: border-box; width: 100%; min-width: 0; height: 44px; min-height: 44px; margin: 0; padding: 0 10px; font-size: 1rem; text-overflow: ellipsis;
  background-color: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
.map-add-menu__actions { display: flex; justify-content: space-between; gap: 8px; }
html body .app-shell .map-add-menu button.map-add-menu__next:not(#_) { flex: 1 1 auto; font-weight: 700; border-color: var(--rm-accent, #3a5a40) !important; background: var(--rm-accent, #3a5a40) !important; color: var(--rm-accent-contrast, #fff) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #fff) !important; }
html body .app-shell .map-add-menu :is(button, select):focus-visible { outline: 3px solid var(--rm-focus, #3182f6); outline-offset: 1px; }
</style>
