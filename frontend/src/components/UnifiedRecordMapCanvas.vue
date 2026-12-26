<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import TravelMyMapClusterPanel from './TravelMyMapClusterPanel.vue'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import { pushEscape } from '../lib/integratedCalendarEscape.js'

// Data is already filtered by the parent according to layers. No source data is
// mutated here; saving preferences and opening details also belong to the parent.
const props = defineProps({
  markers: { type: Array, default: () => [] },
  photoPins: { type: Array, default: () => [] },
  photoClusters: { type: Array, default: () => [] },
  routes: { type: Array, default: () => [] },
  layers: { type: Object, default: () => ({ myPlaces: true, myTravels: true, sharedTravels: true }) },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  savingDefaults: { type: Boolean, default: false },
  active: { type: Boolean, default: true },
  displayMode: { type: String, default: 'cluster' },
  tileProvider: { type: String, default: 'osm' },
  selectedMarkerId: { type: [String, Number], default: null },
  selectedPhotoId: { type: [String, Number], default: null },
  selectedClusterId: { type: [String, Number], default: null },
  fitRequestKey: { type: [String, Number], default: 0 },
  focusTarget: { type: Object, default: null },
  enablePickLocation: { type: Boolean, default: false },
  // false: the view menu has no layer choice and no 'save this view'.
  showViewDefaults: { type: Boolean, default: true },
  // Name of the chosen personal map; null hides the personal map menu.
  mapName: { type: String, default: null },
  addOpen: { type: Boolean, default: false },
  // Keeps unsaved and search pins from starting an automatic fit.
  autoFitHold: { type: Boolean, default: false },
  // Journey playback: the photo whose popup follows it, and whether it is running.
  journeyPhotoId: { type: [String, Number], default: null },
  journeyPlaybackActive: { type: Boolean, default: false },
})

const emit = defineEmits([
  'update:layers', 'save-defaults', 'add', 'update:display-mode',
  'select-marker', 'select-photo-pin', 'select-cluster', 'select-route',
  'preview-cluster', 'clear-selection', 'pick-location', 'fullscreen-change', 'viewport-change',
  'fit-all', 'menu-open',
])

function setLayer(layers, key, checked) {
  emit('update:layers', { ...layers, [key]: checked })
}
// One menu at a time: the details menus here and the add menu the host owns.
const tools = ref(null)
const openMenus = ref(0)
const menuEscapes = new Map()
function openMenu(menu) {
  closeMenus(menu)
  emit('menu-open')
  menu.open = true
  menuEscapes.set(menu, pushEscape(() => closeMenu(menu, true)))
  openMenus.value = menuEscapes.size
}
// The toggle event comes later than the click. A menu that waited for it could take its place in
// the Escape order after a search typed in between, and Escape would close the menu first.
function onMenuClick(event) {
  const menu = event.currentTarget.parentElement
  event.preventDefault()
  if (menu.open) closeMenu(menu)
  else openMenu(menu)
}
// Opened or closed in another way, for example by the browser's find in page.
function onMenuToggle(event) {
  const menu = event.target
  if (menu.open === menuEscapes.has(menu)) return
  if (menu.open) openMenu(menu)
  else closeMenu(menu)
}
function closeMenu(menu, focus = false) {
  // The toggle event comes later; the next Escape must already reach what is under the menu.
  menuEscapes.get(menu)?.()
  menuEscapes.delete(menu)
  openMenus.value = menuEscapes.size
  menu.open = false
  if (focus) menu.querySelector('summary')?.focus({ preventScroll: true })
}
function closeMenus(except = null) {
  tools.value?.querySelectorAll('details[open]').forEach(menu => { if (menu !== except) closeMenu(menu) })
}
function hasOpenMenu() { return Boolean(tools.value?.querySelector('details[open]')) }
// On phones the navigation column starts below the tools, however many rows they take.
// A list beside the map starts below the tools and the status lines under them.
const toolsHeight = ref(96), overlays = ref(null), overlaysHeight = ref(96), toolbarRow = ref(null)
let toolsObserver = null
onMounted(() => {
  if (typeof ResizeObserver === 'undefined' || !tools.value) return
  toolsObserver = new ResizeObserver(() => {
    // A toolbar under the menus pushes the navigation down with them.
    const row = toolbarRow.value?.offsetHeight || 0
    toolsHeight.value = (tools.value?.offsetHeight || 96) + (row ? row + 6 : 0)
    overlaysHeight.value = overlays.value?.offsetHeight || toolsHeight.value
  })
  toolsObserver.observe(tools.value)
  toolsObserver.observe(toolbarRow.value)
  toolsObserver.observe(overlays.value)
})
onBeforeUnmount(() => { toolsObserver?.disconnect(); menuEscapes.forEach(pop => pop()) })
const fullscreenButton = ref(null)
const fitButton = ref(null)
const panel = ref(null)
function focusRoute(route) { panel.value?.focusRoute(route) }
defineExpose({
  focusRoute, closeMenus, hasOpenMenu,
  fitAll: () => panel.value?.fitToAll(),
  fitBounds: bounds => panel.value?.fitToAll({ bounds }),
  focusFitAll: () => fitButton.value?.focus({ preventScroll: true }),
  prepareJourneyLeg: (...args) => panel.value?.prepareJourneyLeg(...args),
  cancelJourneyLeg: () => panel.value?.cancelJourneyLeg(),
})
let fullscreenActive = false
function onFullscreenChange(value) {
  const exiting = fullscreenActive && !value
  fullscreenActive = value
  emit('fullscreen-change', value)
  if (exiting) nextTick(() => fullscreenButton.value?.focus({ preventScroll: true }))
}
</script>

<template>
  <section class="unified-map" aria-label="통합 기록 지도" :aria-busy="loading" :style="{ '--unified-tools-height': `${toolsHeight}px`, '--map-sheet-top': `${overlaysHeight + 16}px` }">
    <TravelMyMapClusterPanel
      ref="panel" :active="active" :auto-fit-ready="!loading && !autoFitHold" workspace-layout include-record-markers preserve-user-view
      :markers="markers" :photo-pins="photoPins" :photo-clusters="photoClusters" :routes="routes"
      :display-mode="displayMode" :tile-provider="tileProvider"
      :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
      :fit-request-key="fitRequestKey" :focus-target="focusTarget" :enable-pick-location="enablePickLocation"
      :journey-photo-id="journeyPhotoId" :journey-playback-active="journeyPlaybackActive"
      @select-marker="emit('select-marker', $event)" @select-photo-pin="emit('select-photo-pin', $event)"
      @select-cluster="emit('select-cluster', $event)" @preview-cluster="emit('preview-cluster', $event)"
      @select-route="emit('select-route', $event)"
      @clear-selection="emit('clear-selection')" @pick-location="emit('pick-location', $event)"
      @fullscreen-change="onFullscreenChange"
      @viewport-change="emit('viewport-change', $event)"
    >
      <template #navigation="controls">
        <nav class="unified-map__navigation" aria-label="지도 컨트롤">
          <div class="unified-map__zoom">
            <button type="button" aria-label="지도 축소" @click="controls.zoomOut">−</button>
            <span aria-label="지도 확대 수준">{{ controls.zoom }}</span>
            <button type="button" aria-label="지도 확대" @click="controls.zoomIn">+</button>
          </div>
          <button ref="fitButton" type="button" @click="emit('fit-all')">전체 보기</button>
          <button ref="fullscreenButton" type="button" :aria-pressed="controls.isFullscreen" @click="controls.toggleFullscreen">{{ controls.isFullscreen ? '전체 화면 종료' : '전체 화면' }}</button>
          <AmountPrivacySlot page />
        </nav>
      </template>
      <template #workspace-overlays>
        <div ref="overlays" class="unified-map__overlays" :class="{ 'unified-map__overlays--front': openMenus > 0 || addOpen }">
          <div ref="tools" class="unified-map__tools" data-map-overlay>
            <div v-if="$slots.search" class="unified-map__search"><slot name="search" /></div>
            <details v-if="mapName !== null" class="unified-map__menu unified-map__menu--maps" @toggle="onMenuToggle">
              <summary @click="onMenuClick" :title="mapName"><span class="unified-map__summary-text">내 지도: {{ mapName }}</span></summary>
              <div class="unified-map__menu-content"><slot name="map-select" /></div>
            </details>
            <details class="unified-map__menu unified-map__menu--view" @toggle="onMenuToggle">
              <summary @click="onMenuClick">보기</summary>
              <div class="unified-map__menu-content">
                <slot name="quick-view" />
                <fieldset v-if="showViewDefaults">
                  <legend>지도에 표시</legend>
                  <label><input type="checkbox" :checked="layers.myPlaces" @change="setLayer(layers, 'myPlaces', $event.target.checked)"> 내 장소</label>
                  <label><input type="checkbox" :checked="layers.myTravels" @change="setLayer(layers, 'myTravels', $event.target.checked)"> 내 여행</label>
                  <label><input type="checkbox" :checked="layers.sharedTravels" @change="setLayer(layers, 'sharedTravels', $event.target.checked)"> 공유받은 여행</label>
                </fieldset>
                <slot name="filters" />
                <label class="unified-map__mode">표시 모드
                  <select :value="displayMode" @change="emit('update:display-mode', $event.target.value)">
                    <option value="cluster">사진 묶음</option><option value="pin">핀</option>
                  </select>
                </label>
                <button v-if="showViewDefaults" type="button" :disabled="savingDefaults" @click="emit('save-defaults', { layers: { ...layers }, displayMode })">{{ savingDefaults ? '저장 중…' : '현재 보기 저장' }}</button>
                <slot name="view-actions" />
              </div>
            </details>
            <slot name="shares" />
            <div class="unified-map__add" data-pet-keepout>
              <button type="button" class="unified-map__add-button" :aria-expanded="addOpen" @click="closeMenus(); emit('add')"><span aria-hidden="true">＋ </span>추가</button>
              <slot name="add-menu" />
            </div>
          </div>
          <div ref="toolbarRow" class="unified-map__toolbar-row"><slot name="toolbar" /></div>
          <slot name="status" />
          <p v-if="loading" class="unified-map__message" role="status">지도를 불러오는 중입니다.</p>
          <p v-if="error" class="unified-map__message unified-map__message--error" role="alert">{{ error }}</p>
        </div>
        <div class="unified-map__empty"><slot name="empty" /></div>
        <div id="unified-map-home-controls" class="unified-map__home-controls"><slot name="home-controls" /></div>
        <slot name="sheet" />
      </template>
      <template #workspace-dialogs>
        <div id="unified-map-home-dialog" />
      </template>
    </TravelMyMapClusterPanel>
  </section>
</template>

<style scoped>
.unified-map { position: relative; width: 100%; height: 100%; min-width: 0; min-height: 0; }
.unified-map :deep(.travel-map--record-workspace) { position: relative; display: block !important; width: 100%; height: 100%; min-width: 0; margin: 0; padding: 0; overflow: hidden; box-sizing: border-box; }
.unified-map :deep(.travel-map--record-workspace.travel-map--fullscreen) { position: fixed; width: 100vw; height: 100dvh; }
.unified-map :deep(.travel-map--record-workspace > .travel-map__toolbar) { position: absolute !important; z-index: 1002 !important; top: 8px !important; right: 8px !important; bottom: auto !important; left: auto !important; width: auto !important; height: auto !important; max-width: none !important; max-height: none !important; margin: 0; padding: 0 !important; border: 0 !important; background: transparent !important; transform: none !important; overflow: visible !important; }
.unified-map :deep(.travel-map__stage), .unified-map :deep(.travel-map__canvas) { width: 100%; height: 100% !important; min-height: 0 !important; }
/* No stacking context on the stage: an open menu, a sheet and the navigation are ordered against each other. */
.unified-map :deep(.travel-map__stage) { position: relative; padding: 0; transform: none !important; z-index: auto !important; }
.unified-map__overlays { position: absolute; z-index: 500; top: 8px; left: 8px; width: min(360px, calc(100% - 132px)); max-height: calc(100% - 16px); overflow: visible; pointer-events: none; }
/* An open menu or search list sits above a sheet (z-index 1100). */
.unified-map__overlays--front, .unified-map__overlays:has(.unified-map__search:focus-within) { z-index: 1150; }
.unified-map__overlays:has(.trip-bar__menu[data-map-sheet]) { z-index: 1150; }
.unified-map__toolbar-row:not(:empty) { margin-top: 6px; }
/* With a toolbar under the menus, a menu opens right below its button and over the toolbar, so that
   it stays on the map however tall the toolbar is. */
.unified-map__overlays:has(.unified-map__toolbar-row:not(:empty)) .unified-map__tools { position: relative; z-index: 1; }
/* Nothing of the toolbar may show through it. */
.unified-map__overlays:has(.unified-map__toolbar-row:not(:empty)) .unified-map__menu-content { background: var(--surface-elevated, #fff); }
.unified-map__tools, .unified-map__navigation { box-sizing: border-box; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-bg); box-shadow: 0 4px 18px #0002; }
.unified-map__tools { display: flex; flex-wrap: wrap; align-items: stretch; gap: 6px; padding: 8px; }
.unified-map__search { flex: 1 0 100%; min-width: 0; pointer-events: auto; }
.unified-map__navigation { display: grid; min-width: 96px; padding: 4px; gap: 0; justify-items: stretch; }
.unified-map__zoom { display: flex; align-items: center; justify-content: center; gap: 2px; color: var(--text); }
.unified-map button, .unified-map summary, .unified-map select { min-height: 44px; font: inherit; color: var(--text, #17202a); background: var(--panel-bg, #fff); border: 1px solid var(--line, #cbd5e1); border-radius: 9px; cursor: pointer; }
.unified-map button, .unified-map summary { padding: 8px 10px; }
.unified-map__navigation button { border: 0; background: transparent; white-space: nowrap; }
.unified-map__navigation > button { border-top: 1px solid var(--line); border-radius: 0; }
.unified-map__zoom button { min-width: 40px; font-size: 1.1rem; }
.unified-map__zoom span { font-size: .76rem; }
.unified-map__navigation button:hover, .unified-map__tools summary:hover, .unified-map__menu[open] > summary { background: var(--surface-soft-strong); }
.unified-map .unified-map__add-button { background: #176e48; border-color: #176e48; color: white; font-weight: 700; }
:global(html[data-theme='toss']) .unified-map .unified-map__add-button { background: #85dea6; border-color: #85dea6; color: #10251a; }
.unified-map__menu, .unified-map__add, .unified-map__message { pointer-events: auto; }
.unified-map__menu-content :deep(.unified-map__quick-view) { width: 100%; max-width: 100%; min-height: 44px; padding: 4px 8px; color: var(--text); background: var(--panel-bg); border: 1px solid var(--line); border-radius: 9px; }
.unified-map__menu { position: static; flex: 0 0 auto; }
.unified-map__menu--maps { flex: 1 1 0; min-width: 96px; }
.unified-map__menu--view > summary { padding-inline: 8px; }
.unified-map__menu--maps > summary { width: 100%; box-sizing: border-box; }
.unified-map__summary-text { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.unified-map__menu--view > summary::after, .unified-map__menu--maps > summary::after { content: '▾'; content: '▾' / ''; margin-left: 4px; }
.unified-map__add { position: relative; flex: 0 0 auto; }
.unified-map__add-button { white-space: nowrap; }
.unified-map summary { display: flex; align-items: center; justify-content: center; text-align: center; list-style: none; }
.unified-map summary::-webkit-details-marker { display: none; }
.unified-map__menu-content { position: absolute; top: calc(100% + 4px); left: 0; display: grid; gap: 8px; width: 100%; max-height: min(60dvh, 400px); overflow: auto; overscroll-behavior: contain; padding: 10px; box-sizing: border-box; background: var(--panel-bg, #fff); color: var(--text, #17202a); border: 1px solid var(--line, #cbd5e1); border-radius: 6px; box-shadow: 0 4px 16px #0003; }
.unified-map__navigation .amount-privacy-slot { justify-self: center; }
.unified-map__empty { position: absolute; z-index: 440; top: 58%; left: 50%; width: max-content; max-width: calc(100% - 16px); transform: translateX(-50%); pointer-events: none; }
.unified-map__home-controls { position: absolute; z-index: 450; bottom: 8px; left: 8px; width: min(440px, calc(100% - 16px)); max-height: 40%; overflow: auto; overscroll-behavior: contain; pointer-events: none; }
.unified-map__menu-content :deep(label) { display: grid; gap: 4px; }
.unified-map__menu-content :deep(select) { width: 100%; min-width: 0; }
.unified-map fieldset { display: grid; margin: 0; padding: 0; border: 0; }
.unified-map fieldset label { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.unified-map input { width: 20px; height: 20px; }
.unified-map__mode { display: grid; gap: 4px; }
/* Short enough to share the row with the three menus; the name stays whole. */
.unified-map__tools :deep(.record-map-home__shares) { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center; gap: 4px; width: 64px; min-height: 44px; margin: 0; padding: 4px 2px; font: inherit; font-size: .8125rem; line-height: 1.2; text-align: center; word-break: keep-all; pointer-events: auto; cursor: pointer; color: var(--text, #17202a); background: var(--panel-bg, #fff); border: 1px solid var(--line, #cbd5e1); border-radius: 9px; }
.unified-map__message { width: fit-content; max-width: 100%; margin: 6px 0 0; padding: 8px; background: var(--panel-bg, #fff); color: var(--text, #17202a); border-radius: 6px; overflow-wrap: anywhere; }
.unified-map__message--error { color: #b42318; }
.unified-map :is(button, summary, input, select):focus-visible { outline: 3px solid #3182f6; outline-offset: 2px; }
.unified-map button:disabled { cursor: wait; opacity: .65; }
/* Desktop: the three menus and the add button stay on one row above the list. */
@media (min-width: 761px) {
  .unified-map__tools { gap: 4px; padding: 6px; }
  .unified-map__tools summary, .unified-map__add-button { padding-inline: 6px; font-size: .875rem; }
}
/* The narrowest phones: the map name takes two lines instead of being cut to an ellipsis. */
@media (max-width: 360px) {
  .unified-map .unified-map__menu--maps > summary { padding-inline: 4px; }
  .unified-map__menu--maps .unified-map__summary-text { white-space: normal; word-break: keep-all; line-height: 1.2; max-height: 2.4em; }
}
/* The list is a panel on the left: the bottom-left controls move beside it. */
@media (min-width: 761px) { .unified-map:has(.record-list-panel) .unified-map__home-controls { left: 376px; width: min(440px, calc(100% - 384px)); } }
/* The bottom-left controls can span the whole width; keep them off the map credit. */
@media (max-width: 760px) { .unified-map__home-controls { bottom: 1.5rem; } }
/* Phones: search across the top, one row of menus under it, and the navigation as one column below on the right. */
@media (max-width: 760px) {
  .unified-map__overlays { width: calc(100% - 16px); }
  .unified-map__tools { gap: 4px; padding: 0; border: 0; border-radius: 0; background: transparent; box-shadow: none; }
  .unified-map__tools summary, .unified-map__add-button { padding: 4px 8px; font-size: .875rem; }
  /* The closed controls cover as little map as they can: the map name takes only its own width. */
  .unified-map__menu--maps { flex: 1 1 72px; min-width: 0; max-width: max-content; }
  .unified-map__menu-content { width: calc(100% - 60px); max-height: min(52dvh, 400px); }
  /* The add button goes last so that its right-aligned menu stays on a 320px screen. */
  .unified-map__add { order: 1; margin-left: auto; }
  .unified-map :deep(.travel-map--record-workspace > .travel-map__toolbar) { top: calc(var(--unified-tools-height, 96px) + 12px) !important; }
  .unified-map__navigation { min-width: 0; width: 48px; padding: 1px; font-size: .75rem; }
  .unified-map__zoom { flex-direction: column-reverse; gap: 0; }
  .unified-map__zoom span { line-height: 1.2; }
  .unified-map .unified-map__navigation button { min-width: 44px; width: 100%; padding: 4px 2px; white-space: normal; word-break: keep-all; line-height: 1.25; }
  .unified-map__zoom button { font-size: 1.1rem !important; }
  /* A sheet takes the bottom of the map; the bottom-left controls would only peek out from behind it. */
  .unified-map:has([data-map-sheet].map-sheet) .unified-map__home-controls { display: none; }
  /* With a sheet open the map is short: the navigation becomes one row under the tools. */
  .unified-map:has([data-map-sheet].map-sheet) .unified-map__navigation { display: flex; align-items: center; width: auto; }
  /* The row goes below the status lines too, whatever they are, and returns when they are gone.
     The sheet gives up the height the row and the map credit need under those lines. */
  .unified-map:has([data-map-sheet].map-sheet) :deep(.map-sheet:is(.map-sheet--list, .map-sheet--left, .map-sheet--bottom-right)) { max-height: min(55dvh, max(180px, calc(100% - var(--map-sheet-top) - 72px))); }
  .unified-map:has([data-map-sheet].map-sheet) :deep(.map-sheet.map-sheet--card) { max-height: min(45dvh, max(180px, calc(100% - var(--map-sheet-top) - 72px))); }
  .unified-map:has([data-map-sheet].map-sheet) :deep(.travel-map--record-workspace > .travel-map__toolbar) { top: calc(var(--map-sheet-top) - 4px) !important; }
  .unified-map:has([data-map-sheet].map-sheet) .unified-map__navigation > button { border-top: 0; border-left: 1px solid var(--line); width: 46px; }
  .unified-map:has([data-map-sheet].map-sheet) .unified-map__zoom { flex-direction: row; }
  .unified-map:has([data-map-sheet].map-sheet) .unified-map__zoom span { display: none; }
}
/* A short phone: the pet stands above 목록 on the right, so the navigation is two columns and ends above it. */
@media (max-width: 760px) and (max-height: 700px) {
  .unified-map .unified-map__navigation { grid-template-columns: 1fr 1fr; width: 96px; }
  .unified-map__zoom { grid-column: 1 / -1; flex-direction: row; }
  .unified-map__zoom span { display: none; }
  .unified-map__navigation .amount-privacy-slot { grid-column: 1 / -1; }
  .unified-map__menu-content { width: calc(100% - 108px); }
}
</style>

<style>
/* The dialog host must sit above the sibling toolbar without blocking the map. */
#unified-map-home-dialog { position: absolute; inset: 0; z-index: 1100; pointer-events: none; }
#unified-map-home-dialog > * { pointer-events: auto; }
/* The app chrome sits outside the map's stacking context. Hide only while
   this workspace owns fullscreen; it returns unchanged on exit. */
.app-shell:has(.unified-map .travel-map--fullscreen) > .theme-switcher,
.app-shell:has(.unified-map .travel-map--fullscreen) .pet-companion { display: none !important; }
/* On phones the menu buttons sit on the map itself: the theme's see-through summary colour lets pins shine through. */
@media (max-width: 760px) {
  html body .app-shell .unified-map .unified-map__tools .unified-map__menu > summary:not(#_) { background: #edf8f1 !important; }
  html[data-theme='toss'] body .app-shell .unified-map .unified-map__tools .unified-map__menu > summary:not(#_) { background: #14231b !important; }
}
/* The pet never sits on an open map menu or search list. */
@media (max-width: 760px) { body:has(.unified-map__menu[open], .unified-map__search:focus-within, .unified-map .record-list-panel, .unified-map .map-item-card) .pet-companion__dock { display: none; } }
/* The new place card is taller than the pet can step over, so the pet waits while it is open. */
body:has(.unified-map .map-sheet--card:not(.map-item-card)) .pet-companion__dock { display: none; }
</style>
