<script setup>
import { computed, nextTick, ref } from 'vue'
import TravelMyMapClusterPanel from './TravelMyMapClusterPanel.vue'
import { travelMapRouteSummary } from '../lib/travelMapDetails.js'
import { formatDate } from '../lib/uiFormat.js'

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
})

const emit = defineEmits([
  'update:layers', 'save-defaults', 'add', 'update:display-mode',
  'select-marker', 'select-photo-pin', 'select-cluster', 'select-route',
  'preview-cluster', 'clear-selection', 'pick-location', 'fullscreen-change', 'viewport-change',
  'fit-all',
])

function setLayer(layers, key, checked) {
  emit('update:layers', { ...layers, [key]: checked })
}
function closeOtherMenus(event) {
  if (!event.target.open) return
  event.target.parentElement?.querySelectorAll('details[open]').forEach(menu => {
    if (menu !== event.target) menu.open = false
  })
}
const fullscreenButton = ref(null)
const panel = ref(null)
const routeGroups = computed(() => {
  const groups = new Map()
  for (const route of props.routes) {
    const key = JSON.stringify([route.sourceLayer, route.shareId, route.planId ?? route.planName])
    if (!groups.has(key)) groups.set(key, { key, title: route.planName || (route.sourceLayer === 'independent' ? '독립 경로' : '여행 미지정'), routes: [] })
    groups.get(key).routes.push(route)
  }
  return [...groups.values()]
})
function focusRoute(route) { panel.value?.focusRoute(route) }
async function chooseRoute(route, event) {
  emit('select-route', route)
  const menu = event.currentTarget?.closest('details')
  if (menu) { menu.open = false; menu.querySelector('summary')?.focus({ preventScroll: true }) }
  await nextTick()
  focusRoute(route)
}
defineExpose({ focusRoute, fitAll: () => panel.value?.fitToAll() })
let fullscreenActive = false
function onFullscreenChange(value) {
  const exiting = fullscreenActive && !value
  fullscreenActive = value
  emit('fullscreen-change', value)
  if (exiting) nextTick(() => fullscreenButton.value?.focus({ preventScroll: true }))
}
</script>

<template>
  <section class="unified-map" aria-label="통합 기록 지도" :aria-busy="loading">
    <TravelMyMapClusterPanel
      ref="panel" :active="active" :auto-fit-ready="!loading" workspace-layout include-record-markers preserve-user-view
      :markers="markers" :photo-pins="photoPins" :photo-clusters="photoClusters" :routes="routes"
      :display-mode="displayMode" :tile-provider="tileProvider"
      :selected-marker-id="selectedMarkerId" :selected-photo-id="selectedPhotoId" :selected-cluster-id="selectedClusterId"
      :fit-request-key="fitRequestKey" :focus-target="focusTarget" :enable-pick-location="enablePickLocation"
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
          <button type="button" @click="emit('fit-all')">전체 보기</button>
          <button ref="fullscreenButton" type="button" :aria-pressed="controls.isFullscreen" @click="controls.toggleFullscreen">{{ controls.isFullscreen ? '전체 화면 종료' : '전체 화면' }}</button>
        </nav>
      </template>
      <template #workspace-overlays>
        <div class="unified-map__overlays">
          <div class="unified-map__tools" data-map-overlay>
            <slot name="quick-view" />
            <details class="unified-map__menu" @toggle="closeOtherMenus">
              <summary>레이어 및 설정</summary>
              <div class="unified-map__menu-content">
                <fieldset>
                  <legend>지도에 표시</legend>
                  <label><input type="checkbox" :checked="layers.myPlaces" @change="setLayer(layers, 'myPlaces', $event.target.checked)"> 내 장소</label>
                  <label><input type="checkbox" :checked="layers.myTravels" @change="setLayer(layers, 'myTravels', $event.target.checked)"> 내 여행</label>
                  <label><input type="checkbox" :checked="layers.sharedTravels" @change="setLayer(layers, 'sharedTravels', $event.target.checked)"> 공유받은 여행</label>
                </fieldset>
                <slot name="filters" />
                <label class="unified-map__mode">표시 모드
                  <select :value="displayMode" @change="emit('update:display-mode', $event.target.value)">
                    <option value="cluster">사진 보기</option><option value="pin">핀 보기</option>
                  </select>
                </label>
                <button type="button" :disabled="savingDefaults" @click="emit('save-defaults', { layers: { ...layers }, displayMode })">{{ savingDefaults ? '저장 중…' : '현재 보기 저장' }}</button>
              </div>
            </details>
            <button type="button" class="unified-map__add-button" @click="emit('add')">추가</button>
            <details v-if="routes.length" class="unified-map__menu unified-map__menu--routes" @toggle="closeOtherMenus">
              <summary>경로 선택</summary>
              <div class="unified-map__menu-content unified-map__routes">
                <section v-for="group in routeGroups" :key="group.key" class="unified-map__route-group">
                  <strong>{{ group.title }}</strong>
                  <button v-for="(route, index) in group.routes" :key="route.id ?? index" type="button" @click="chooseRoute(route, $event)">
                    {{ route.title || `경로 ${index + 1}` }}
                    <small v-if="route.routeDate || travelMapRouteSummary(route)">{{ [route.routeDate && formatDate(route.routeDate), travelMapRouteSummary(route)].filter(Boolean).join(' · ') }}</small>
                  </button>
                </section>
              </div>
            </details>
          </div>
          <p v-if="loading" class="unified-map__message" role="status">지도를 불러오는 중입니다.</p>
          <p v-if="error" class="unified-map__message unified-map__message--error" role="alert">{{ error }}</p>
        </div>
        <div id="unified-map-home-controls" class="unified-map__home-controls"><slot name="home-controls" /></div>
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
.unified-map :deep(.travel-map--record-workspace > .travel-map__toolbar) { position: absolute !important; z-index: 1002; top: 8px !important; right: 8px !important; bottom: auto !important; left: auto !important; width: auto !important; height: auto !important; max-width: none !important; max-height: none !important; margin: 0; padding: 0 !important; border: 0 !important; background: transparent !important; transform: none !important; overflow: visible !important; }
.unified-map :deep(.travel-map__stage), .unified-map :deep(.travel-map__canvas) { width: 100%; height: 100% !important; min-height: 0 !important; }
.unified-map :deep(.travel-map__stage) { position: relative; padding: 0; }
.unified-map__overlays { position: absolute; z-index: 500; top: 8px; left: 8px; width: min(240px, calc(100% - 132px)); max-height: calc(100% - 16px); overflow: visible; pointer-events: none; }
.unified-map__tools, .unified-map__navigation { box-sizing: border-box; border: 1px solid var(--line); border-radius: 14px; background: var(--panel-bg); box-shadow: 0 4px 18px #0002; }
.unified-map__tools { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: start; gap: 6px; padding: 9px; }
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
.unified-map__tools > button, .unified-map__menu, .unified-map__message { pointer-events: auto; }
.unified-map__tools :deep(.unified-map__quick-view) { grid-column: 1 / -1; width: 100%; max-width: 100%; min-height: 44px; padding: 4px 8px; color: var(--text); background: var(--panel-bg); border: 1px solid var(--line); border-radius: 9px; pointer-events: auto; }
.unified-map__menu { position: static; }
.unified-map__menu--routes { grid-column: 1 / -1; }
.unified-map summary { display: flex; align-items: center; justify-content: center; text-align: center; list-style: none; }
.unified-map summary::-webkit-details-marker { display: none; }
.unified-map__menu-content { position: absolute; top: calc(100% + 4px); left: 0; display: grid; gap: 8px; width: 100%; max-height: min(60dvh, 400px); overflow: auto; overscroll-behavior: contain; padding: 10px; box-sizing: border-box; background: var(--panel-bg, #fff); color: var(--text, #17202a); border: 1px solid var(--line, #cbd5e1); border-radius: 6px; box-shadow: 0 4px 16px #0003; }
.unified-map__home-controls { position: absolute; z-index: 450; bottom: 8px; left: 8px; width: min(440px, calc(100% - 16px)); max-height: 40%; overflow: auto; overscroll-behavior: contain; pointer-events: none; }
.unified-map fieldset { display: grid; margin: 0; padding: 0; border: 0; }
.unified-map fieldset label { display: flex; align-items: center; gap: 8px; min-height: 44px; }
.unified-map input { width: 20px; height: 20px; }
.unified-map__mode { display: grid; gap: 4px; }
.unified-map__routes button { text-align: left; }
.unified-map__route-group { display: grid; gap: 4px; overflow-wrap: anywhere; }
.unified-map__route-group small { display: block; }
.unified-map__message { width: fit-content; max-width: 100%; margin: 6px 0 0; padding: 8px; background: var(--panel-bg, #fff); color: var(--text, #17202a); border-radius: 6px; overflow-wrap: anywhere; }
.unified-map__message--error { color: #b42318; }
.unified-map :is(button, summary, input, select):focus-visible { outline: 3px solid #3182f6; outline-offset: 2px; }
.unified-map button:disabled { cursor: wait; opacity: .65; }
@media (max-width: 480px) { .unified-map__overlays { width: calc(100% - 132px); } .unified-map__navigation { font-size: .8rem; } }
</style>

<style>
/* The dialog host must sit above the sibling toolbar without blocking the map. */
#unified-map-home-dialog { position: absolute; inset: 0; z-index: 1100; pointer-events: none; }
#unified-map-home-dialog > * { pointer-events: auto; }
/* The app chrome sits outside the map's stacking context. Hide only while
   this workspace owns fullscreen; it returns unchanged on exit. */
.app-shell:has(.unified-map .travel-map--fullscreen) > .theme-switcher,
.app-shell:has(.unified-map .travel-map--fullscreen) .pet-companion { display: none !important; }
</style>
