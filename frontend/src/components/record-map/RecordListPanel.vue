<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import MapSheet from './MapSheet.vue'
import { LIST_TABS, TRIP_LIST_TABS, rowKey } from '../../lib/recordMapList.js'
import { buildThumbnailUrl, THUMBNAIL_VARIANTS } from '../../lib/mediaPreview.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'

// 지도 옆 목록. 상태(탭, 검색어, 선택, 더 보기)는 부모가 갖고 여기서는 보여 주기만 한다.
const props = defineProps({
  tab: { type: String, default: 'places', validator: value => LIST_TABS.includes(value) || TRIP_LIST_TABS.includes(value) },
  // 여행 보기는 TRIP_LIST_TABS를 넘긴다.
  tabs: { type: Array, default: () => LIST_TABS },
  // `관리` 메뉴. event는 'manage'(value를 함께 보낸다) 또는 'create-trip'.
  manageItems: { type: Array, default: () => [
    { label: '장소 전체 관리', event: 'manage', value: 'places' },
    { label: '여행 전체 관리', event: 'manage', value: 'travel' },
    { label: '새 여행 만들기', event: 'create-trip' },
  ] },
  rows: { type: Array, default: () => [] },
  counts: { type: Object, default: () => ({}) },
  query: { type: String, default: '' },
  selectedKey: { type: String, default: '' },
  loading: { type: Boolean, default: false },
  hasMore: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['update:tab', 'update:query', 'select', 'more', 'retry', 'manage', 'create-trip', 'close'])

const LABELS = { places: '장소', trips: '여행', routes: '경로', records: '기록' }
const EMPTY = {
  places: '아직 저장한 장소가 없습니다. 지도를 눌러 추가해 보세요.',
  trips: '아직 여행이 없습니다. 관리에서 새 여행을 만들 수 있습니다.',
  routes: '아직 경로가 없습니다.',
}
const TRIP_EMPTY = {
  records: '현재 보기 기준에 맞는 기록이 없습니다.',
  routes: '현재 보기 기준에 맞는 경로가 없습니다.',
}
const id = useId()
const title = ref(null), scroller = ref(null)
const manageBox = ref(null), manageButton = ref(null), manageOpen = ref(false)
let popEscape = null

const emptyText = computed(() => {
  const query = props.query.trim()
  if (query) return `‘${query}’와 맞는 기록이 없습니다.`
  return (props.tabs.includes('records') ? TRIP_EMPTY : EMPTY)[props.tab]
})

function closeManage(refocus = false) {
  if (!manageOpen.value) return
  manageOpen.value = false
  popEscape?.(); popEscape = null
  document.removeEventListener('pointerdown', onOutside, true)
  if (refocus) manageButton.value?.focus({ preventScroll: true })
}
// 시트가 pointerdown의 전파를 막으므로 캡처 단계에서 듣는다.
function onOutside(event) { if (!manageBox.value?.contains(event.target)) closeManage() }
function toggleManage() {
  if (manageOpen.value) { closeManage(); return }
  manageOpen.value = true
  popEscape = pushEscape(() => closeManage(true))
  document.addEventListener('pointerdown', onOutside, true)
  nextTick(() => manageBox.value?.querySelector('.record-list-menu button')?.focus({ preventScroll: true }))
}
function onManageFocusOut(event) { if (event.relatedTarget && !manageBox.value?.contains(event.relatedTarget)) closeManage() }
function choose(name, value) {
  closeManage(true)
  if (value === undefined) emit(name)
  else emit(name, value)
}

function onTabKey(event, index) {
  const last = props.tabs.length - 1
  const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index ? index - 1 : last, Home: 0, End: last }[event.key]
  if (next === undefined) return
  event.preventDefault()
  emit('update:tab', props.tabs[next])
  event.currentTarget.parentElement.children[next]?.focus()
}

const rowElement = key => [...(scroller.value?.querySelectorAll('[data-row-key]') || [])].find(element => element.dataset.rowKey === key) || null
// scrollIntoView는 바깥 화면까지 움직이므로 목록 안에서만 옮긴다.
function scrollToRow(key) {
  const row = rowElement(key), box = scroller.value
  if (!row || !box) return false
  const bounds = box.getBoundingClientRect(), target = row.getBoundingClientRect()
  if (target.top < bounds.top) box.scrollTop -= bounds.top - target.top
  else if (target.bottom > bounds.bottom) box.scrollTop += target.bottom - bounds.bottom
  return true
}
function focusRow(key) {
  const row = rowElement(key)
  if (!row) return false
  scrollToRow(key)
  row.focus({ preventScroll: true })
  return true
}

const visibleSelection = computed(() => props.rows.some(row => rowKey(row) === props.selectedKey) ? props.selectedKey : '')
watch(visibleSelection, key => { if (key) scrollToRow(key) }, { flush: 'post' })
watch(() => [props.tab, props.query], () => { if (scroller.value) scroller.value.scrollTop = 0 })
onMounted(() => { if (visibleSelection.value) scrollToRow(visibleSelection.value) })
onBeforeUnmount(() => closeManage())

defineExpose({
  focus: () => title.value?.focus({ preventScroll: true }),
  focusRow,
  scrollToRow,
  getScrollTop: () => scroller.value?.scrollTop ?? 0,
  setScrollTop: value => { if (scroller.value) scroller.value.scrollTop = value },
})
</script>

<template>
  <MapSheet class="record-list-panel" label="목록" side="left" size="list" @close="emit('close')">
    <template #header>
      <div class="record-list-head">
        <h2 ref="title" class="record-list-title" tabindex="-1">목록</h2>
        <div ref="manageBox" class="record-list-manage" @focusout="onManageFocusOut">
          <button ref="manageButton" type="button" class="record-list-button" :aria-expanded="manageOpen" :aria-controls="`${id}-menu`" @click="toggleManage">관리</button>
          <div v-show="manageOpen" :id="`${id}-menu`" class="record-list-menu" role="group" aria-label="관리 메뉴">
            <button v-for="item in manageItems" :key="item.label" type="button" class="record-list-button" @click="choose(item.event, item.value)">{{ item.label }}</button>
          </div>
        </div>
        <!-- 목록은 지우는 것이 아니라 접는 화면이라, 시트의 ×는 숨기고 이 버튼 하나만 둔다. -->
        <button type="button" class="record-list-button" @click="emit('close')">접기</button>
      </div>
    </template>

    <div class="record-list-tabs" role="tablist" aria-label="목록 종류">
      <button v-for="(name, index) in tabs" :id="`${id}-tab-${name}`" :key="name" type="button" class="record-list-tab" role="tab"
        :aria-selected="tab === name" :aria-controls="`${id}-panel`" :tabindex="tab === name ? 0 : -1"
        @click="emit('update:tab', name)" @keydown="onTabKey($event, index)">{{ counts[name] == null ? LABELS[name] : `${LABELS[name]} ${counts[name]}` }}</button>
    </div>
    <div class="record-list-filter">
      <input type="text" class="record-list-input" :value="query" aria-label="이름으로 거르기" placeholder="이름으로 거르기" autocomplete="off" enterkeyhint="search"
        @input="emit('update:query', $event.target.value)">
    </div>
    <div :id="`${id}-panel`" ref="scroller" class="record-list-scroll" role="tabpanel" :aria-labelledby="`${id}-tab-${tab}`" :aria-busy="loading">
      <div v-if="error" class="record-list-error" role="alert">
        <p class="record-list-error-text">{{ error }}</p>
        <button type="button" class="record-list-button" @click="emit('retry')">다시 시도</button>
      </div>
      <p v-if="loading && !rows.length" class="record-list-state" role="status">불러오는 중…</p>
      <p v-else-if="!rows.length && !error" class="record-list-state" role="status">{{ emptyText }}</p>
      <ul v-if="rows.length" class="record-list-rows">
        <li v-for="row in rows" :key="rowKey(row)">
          <h3 v-if="row.kind === 'heading'" class="record-list-heading">
            <span class="record-list-heading-name">{{ row.title }}</span>
            <span v-if="row.secondary" class="record-list-heading-summary">{{ row.secondary }}</span>
          </h3>
          <button v-else type="button" class="record-list-row" :data-row-key="rowKey(row)" :aria-pressed="selectedKey === rowKey(row)"
            :title="row.title" @click="emit('select', row)">
            <img v-if="row.thumbnail" class="record-list-thumb" :src="buildThumbnailUrl(row.thumbnail, THUMBNAIL_VARIANTS.mini)" alt="" loading="lazy">
            <span v-else class="record-list-thumb" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <template v-if="row.kind === 'trip'"><rect x="4" y="8" width="16" height="12" /><path d="M9 8V4h6v4" /></template>
                <template v-else-if="row.kind === 'route'"><path d="M6 17V9a3 3 0 0 1 6 0v6a3 3 0 0 0 6 0V7" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /></template>
                <template v-else><path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.2" /></template>
              </svg>
            </span>
            <span class="record-list-text">
              <span class="record-list-name">{{ row.title }}</span>
              <span v-if="row.secondary" class="record-list-secondary">{{ row.secondary }}</span>
            </span>
          </button>
        </li>
      </ul>
      <button v-if="hasMore && rows.length" type="button" class="record-list-button record-list-more" :disabled="loading" @click="emit('more')">{{ loading ? '불러오는 중…' : '더 보기' }}</button>
    </div>
  </MapSheet>
</template>

<style>
/* A heading that only receives focus from code is not a control. */
html body .app-shell .record-list-panel h2.record-list-title:focus { outline: none !important; box-shadow: none !important; }
/* 전역 버튼·글자색 규칙을 이기려고 .app-shell부터 적고 :not(#_)를 붙인다(PlaceQuickCard와 같은 방식). */
html body .app-shell .record-list-panel.map-sheet button.map-sheet__close:not(#_) { display: none; }
html body .app-shell .record-list-panel .map-sheet__head { padding-right: 8px; }
html body .app-shell .record-list-panel .map-sheet__body { display: flex; flex-direction: column; overflow: hidden; padding: 0; }
.record-list-head { display: flex; align-items: center; gap: 8px; }
html body .app-shell .record-list-panel h2.record-list-title { flex: 1 1 auto; min-width: 0; margin: 0; font-size: 1rem; font-weight: 700; line-height: 1.4; }
.record-list-manage { position: relative; }
.record-list-menu { position: absolute; z-index: 2; top: calc(100% + 2px); right: 0; display: grid; width: max-content; min-width: 11rem; background: var(--rm-surface, var(--surface-elevated)); border: 1px solid var(--rm-text-soft, var(--text-soft)); box-shadow: var(--rm-shadow, 0 6px 22px #0003); }
html body .app-shell .record-list-panel.map-sheet button:is(.record-list-button, .record-list-tab, .record-list-row):not(#_) { box-sizing: border-box; min-height: 44px; margin: 0; font: inherit; box-shadow: none !important; text-shadow: none !important; transform: none; cursor: pointer;
  background: transparent !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .record-list-panel.map-sheet button.record-list-button:not(#_) { flex: 0 0 auto; min-width: 56px; padding: 6px 12px; font-size: .875rem; white-space: nowrap; border: 1px solid var(--rm-line, var(--line)) !important; }
html body .app-shell .record-list-panel.map-sheet .record-list-menu button.record-list-button:not(#_) { text-align: left; border: 0 !important; }
html body .app-shell .record-list-panel.map-sheet .record-list-menu button.record-list-button:hover:not(#_),
html body .app-shell .record-list-panel.map-sheet button.record-list-row:hover:not(#_) { background: var(--rm-accent-soft, #0001) !important; }
.record-list-tabs { display: flex; flex: 0 0 auto; border-bottom: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .record-list-panel.map-sheet button.record-list-tab:not(#_) { flex: 1 1 0; min-width: 0; padding: 6px 4px; border: 0 !important; border-bottom: 3px solid transparent !important;
  color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
html body .app-shell .record-list-panel.map-sheet button.record-list-tab[aria-selected='true']:not(#_) { font-weight: 800; border-bottom-color: var(--rm-accent, #3a5a40) !important;
  color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
.record-list-filter { flex: 0 0 auto; padding: 4px 8px; border-bottom: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .record-list-panel input.record-list-input:not(#_) { box-sizing: border-box; width: 100%; min-width: 0; height: 44px; min-height: 44px; margin: 0; padding: 0 10px; font-size: 1rem;
  background: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .record-list-panel input.record-list-input::placeholder { color: var(--rm-text-soft, var(--text-soft)); -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)); opacity: 1; }
.record-list-scroll { flex: 1 1 auto; min-height: 0; overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain; }
html body .app-shell .record-list-panel ul.record-list-rows { margin: 0; padding: 0; list-style: none; }
.record-list-rows li { margin: 0; padding: 0; }
html body .app-shell .record-list-panel.map-sheet button.record-list-row:not(#_) { display: flex; align-items: center; gap: 10px; width: 100%; height: 56px; min-height: 56px; padding: 0 12px 0 9px; text-align: left;
  border: 0 !important; border-bottom: 1px solid var(--rm-line, var(--line)) !important; border-left: 3px solid transparent !important; }
html body .app-shell .record-list-panel.map-sheet button.record-list-row[aria-pressed='true']:not(#_) { border-left-color: var(--rm-accent, #3a5a40) !important; background: var(--rm-accent-soft, #0001) !important; }
.record-list-panel .record-list-row:focus-visible, .record-list-panel .record-list-tab:focus-visible { outline-offset: -3px !important; }
.record-list-thumb { display: flex; flex: 0 0 40px; align-items: center; justify-content: center; width: 40px; height: 40px; object-fit: cover; border: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .record-list-panel span.record-list-thumb:not(#_) { color: var(--rm-text-soft, var(--text-soft)); }
/* 누를 수 없는 머리 줄. 긴 이름과 합계는 자르지 않고 줄을 바꾼다. */
html body .app-shell .record-list-panel h3.record-list-heading:not(#_) { display: grid; gap: 2px; margin: 0; padding: 10px 12px 6px; line-height: 1.4; overflow-wrap: anywhere; word-break: keep-all;
  background: var(--rm-panel, var(--panel-bg)); border-bottom: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .record-list-panel span.record-list-heading-name:not(#_) { font-size: .875rem; font-weight: 800; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .record-list-panel span.record-list-heading-summary:not(#_) { font-size: .8125rem; font-weight: 500; color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
.record-list-text { display: grid; flex: 1 1 auto; min-width: 0; gap: 2px; }
.record-list-name, .record-list-secondary { overflow: hidden; line-height: 1.35; text-overflow: ellipsis; white-space: nowrap; }
html body .app-shell .record-list-panel span.record-list-name:not(#_) { font-size: .9375rem; font-weight: 500; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .record-list-panel .record-list-row[aria-pressed='true'] span.record-list-name:not(#_) { font-weight: 800; }
html body .app-shell .record-list-panel span.record-list-secondary:not(#_) { font-size: .8125rem; font-weight: 400; color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
html body .app-shell .record-list-panel p.record-list-state { margin: 0; padding: 20px 16px; font-size: .875rem; line-height: 1.6; text-align: center; overflow-wrap: anywhere; word-break: keep-all;
  color: var(--rm-text-soft, var(--text-soft)) !important; -webkit-text-fill-color: var(--rm-text-soft, var(--text-soft)) !important; }
.record-list-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--rm-line, var(--line)); }
html body .app-shell .record-list-panel p.record-list-error-text { flex: 1 1 10rem; margin: 0; font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; color: var(--rm-danger-text, #a3402c) !important; -webkit-text-fill-color: var(--rm-danger-text, #a3402c) !important; }
:root[data-theme='toss'] body .app-shell .record-list-panel p.record-list-error-text { color: #f09a8b !important; -webkit-text-fill-color: #f09a8b !important; }
html body .app-shell .record-list-panel.map-sheet button.record-list-more:not(#_) { display: block; width: calc(100% - 16px); margin: 8px; }
html body .app-shell .record-list-panel.map-sheet button.record-list-more:disabled { cursor: wait; opacity: .8; }

/* 휴대폰에서는 탭을 바꿔도 시트 높이가 널뛰지 않게 고정한다. */
@media (max-width: 760px) { .record-list-panel.map-sheet--list { height: min(55dvh, 100%); } }
</style>
