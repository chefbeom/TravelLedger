<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import './record-map/recordMapTokens.css'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import { hubHashForMode, hubModeForRoute } from '../lib/recordMapView'
import { useRecordShareNotifications } from '../lib/useRecordShareNotifications'
const RecordMapWorkspace = defineAsyncComponent(() => import('./RecordMapWorkspace.vue'))
const TravelWorkspace = defineAsyncComponent(() => import('./TravelWorkspace.vue'))
const RecordSharingWorkspace = defineAsyncComponent(() => import('./RecordSharingWorkspace.vue'))
const RecordMapHomeWorkspace = defineAsyncComponent(() => import('./RecordMapHomeWorkspace.vue'))
const props = defineProps({ route: String, currentUser: Object, recordFocusRequest: Object, placeFocusRequest: Object })
const emit = defineEmits(['open-household-travel-ledger', 'record-focus-consumed', 'place-focus-consumed'])
const { shareCounts } = useRecordShareNotifications()
// 'records' | 'travel' | 'shares'. 'shares' is not part of the URL.
const mode = ref(props.route === 'travel' ? 'home' : hubModeForRoute(props.route))
const recordAction = ref('')
const recordPhotos = ref([])
const recordPlace = ref(null), travelAction = ref(''), homeRef = ref(null)
const panel = ref('')
const panelKey = ref(0)
const homePlaceFocus = ref(null), homeTravelFocus = ref(null)
const homeShareId = ref(null)
let createTarget = null
const createTargetName = ref('')
let requestedMode = null
let leaveGuard = { active: false, message: '' }
function onLeaveGuard(event) { leaveGuard = event.detail || {} }
window.addEventListener('calen-route-leave-guard', onLeaveGuard)
onBeforeUnmount(() => window.removeEventListener('calen-route-leave-guard', onLeaveGuard))
function changeMode(value) {
  // Only while the home map is shown: on a full-width screen these buttons switch screens.
  if (props.route === 'travel' && mode.value === 'home') {
    if (value === panel.value) return true
    if (leaveGuard.active && !window.confirm(leaveGuard.message || '작성 중인 내용을 저장하지 않고 화면을 바꿀까요?')) return false
    if (panel.value && value === 'home') refreshHome()
    panel.value = value === 'home' ? '' : value
    createTarget = null; createTargetName.value = ''
    return true
  }
  if (value === mode.value) return
  if (value === 'home') {
    if (leaveGuard.active && !window.confirm(leaveGuard.message || '작성 중인 내용을 저장하지 않고 화면을 바꿀까요?')) return
    if (props.route !== 'travel') window.location.hash = 'travel'
    else mode.value = 'home'
    return
  }
  const targetHash = hubHashForMode(value)
  const currentHash = window.location.hash.replace(/^#/, '')
  if (targetHash && targetHash !== currentHash && hubModeForRoute(targetHash) !== hubModeForRoute(props.route)) {
    // The route changes: App's hashchange handler asks for leave confirmation (and restores the hash on cancel);
    // the route watcher below then updates the mode. Do not set the mode here.
    requestedMode = { route: targetHash, mode: value }
    window.location.hash = targetHash
    window.setTimeout(() => { requestedMode = null }, 1000)
    return
  }
  // The route stays the same (for example records <-> shares): confirm here and switch directly.
  if (leaveGuard.active && !window.confirm(leaveGuard.message || '작성 중인 내용을 저장하지 않고 화면을 바꿀까요?')) return
  mode.value = value
}
watch(() => props.route, route => {
  panel.value = ''; createTarget = null; createTargetName.value = ''
  mode.value = requestedMode?.route === route ? requestedMode.mode : route === 'travel' ? 'home' : hubModeForRoute(route)
  requestedMode = null
})
watch(() => props.currentUser, () => { panel.value = ''; createTarget = null; createTargetName.value = ''; recordAction.value = ''; travelAction.value = ''; recordPhotos.value = []; recordPlace.value = null; homePlaceFocus.value = null; homeTravelFocus.value = null; homeShareId.value = null }, { flush: 'sync' })
// On the home route a focus request opens the dock over the map.
function focusMode(value) {
  if (props.route !== 'travel') { mode.value = value; return }
  mode.value = 'home'
  changeMode(value)
}
watch(() => props.recordFocusRequest?.token, token => { if (token) focusMode('travel') }, { immediate: true })
watch(() => props.placeFocusRequest?.token, token => { if (token) focusMode('records') }, { immediate: true })
function openHomePlace(target) {
  if (!changeMode('records')) return
  const visit = String(target?.recordId || '').match(/^visit:(\d+)$/)
  if (target?.placeId) homePlaceFocus.value = { token: `home-${Date.now()}`, placeId: target.placeId, visitId: visit ? visit[1] : null }
}
function openHomeTravel(target) {
  if (!changeMode('travel')) return
  if (target?.planId) homeTravelFocus.value = { token: `home-${Date.now()}`, planId: target.planId,
    sourceType: ['route', 'map', 'photo-editor', 'photos', 'routes', 'import'].includes(target.kind) ? target.kind : target.recordId ? 'memory' : 'plan',
    recordId: target.recordId, routeId: target.id, routeDate: target.routeDate, files: target.files }
}
function openHomeShares(target) { if (changeMode('shares')) homeShareId.value = target?.shareId || null }
function replacePanel(value) {
  if (panel.value === value && leaveGuard.active && !window.confirm(leaveGuard.message || '작성 중인 내용을 저장하지 않고 화면을 바꿀까요?')) return false
  if (!changeMode(value)) return false
  panelKey.value++
  return true
}
// place: what the quick card had ({ name, latitude, longitude, country, region }); without it the form opens empty.
function openAddPlace(place = null, target = homeRef.value?.captureMapTarget()) { if (replacePanel('records')) { createTarget = { kind: 'place', target }; createTargetName.value = target?.name || ''; recordPlace.value = place; recordAction.value = place ? '' : 'place'; homePlaceFocus.value = null } }
function openAddPhotos(files, target) { if (replacePanel('records')) { createTarget = { kind: 'place', target }; createTargetName.value = target?.name || ''; recordPhotos.value = files; homePlaceFocus.value = null } }
function openTravelAction({ action, planId }) {
  const target = action === 'create-plan' ? homeRef.value?.captureMapTarget() : null
  if (!replacePanel('travel')) return
  createTarget = action === 'create-plan' ? { kind: 'trip', target } : null
  createTargetName.value = target?.name || ''
  travelAction.value = action === 'create-plan' ? action : ''
  homeTravelFocus.value = action !== 'create-plan' ? { token: `home-${Date.now()}`, planId: planId || '', sourceType: action } : null
}
function refreshHome() { homeRef.value?.refresh() }
function recordsChanged(payload) {
  linkRecord(payload)
  // A trip made for the unsaved place on the map: close the dock and give the card its new plan.
  if (payload?.kind === 'trip' && payload.id != null && homeRef.value?.tripCreated(payload.id)) changeMode('home')
}
function linkRecord(payload) {
  const pending = createTarget
  if (!payload?.id || !pending || payload.kind !== pending.kind) { refreshHome(); return }
  createTarget = null; createTargetName.value = ''
  if (!pending.target) { refreshHome(); return }
  // Embedded editors do not report draft cancellation. Confirm at save time so
  // a later, unrelated create cannot silently inherit an abandoned target.
  if (!window.confirm(`저장한 ${payload.kind === 'place' ? '장소' : '여행'}을(를) ‘${pending.target.name}’ 지도에 연결할까요? 취소해도 원본은 유지됩니다.`)) { homeRef.value?.linkSkipped(); refreshHome(); return }
  homeRef.value?.linkCreated(pending.target, payload.kind === 'place' ? 'PLACE' : 'TRAVEL_PLAN', payload.id)
}
function openAdvancedPlayback(target) {
  homeTravelFocus.value = { token: `home-${Date.now()}`, planId: target.planId, sourceType: 'map' }
  window.location.hash = 'my-map'
}
const legacyRoute = computed(() => props.route === 'travel' ? 'my-map' : props.route)
</script>
<template>
  <div class="workspace-stack record-map-hub">
    <nav v-if="mode !== 'home'" class="panel record-map-mode-switch" aria-label="기록 지도 사용 방식">
      <button class="button" type="button" @click="changeMode('home')">기록 지도</button>
      <button class="button" :class="{ 'button--primary': mode === 'records' }" :aria-pressed="mode === 'records'" type="button" @click="changeMode('records')">내 장소</button>
      <button class="button" :class="{ 'button--primary': mode === 'travel' }" :aria-pressed="mode === 'travel'" type="button" @click="changeMode('travel')">여행 · 일정 · 경로</button>
      <button class="button" :class="{ 'button--primary': mode === 'shares' }" :aria-pressed="mode === 'shares'" type="button" @click="changeMode('shares')">공유받은 여행<span v-if="shareCounts.travel" class="record-share-badge" :aria-label="`승인 대기 ${shareCounts.travel}건`">{{ shareCounts.travel }}</span></button>
    </nav>
    <RecordMapHomeWorkspace v-if="mode === 'home'" ref="homeRef" :current-user="currentUser" :pending-shares="Number(shareCounts.travel) || 0" :dock-open="Boolean(panel)" @open-places="openHomePlace" @open-travel="openHomeTravel" @open-shares="openHomeShares" @add-place="openAddPlace" @add-photo="openAddPhotos" @travel-action="openTravelAction" @advanced-playback="openAdvancedPlayback">
      <template #workspace-panel>
        <aside v-if="panel" class="record-map-hub__dock" data-map-sheet role="dialog" aria-modal="true" aria-label="지도 관리 패널">
          <header class="record-map-hub__dock-header"><strong>{{ { records: '내 장소', travel: '여행 관리', shares: '공유받은 여행' }[panel] }}</strong><div class="record-map-hub__dock-actions"><AmountPrivacySlot /><button type="button" data-modal-close @click="changeMode('home')">닫기</button></div></header>
          <p v-if="createTargetName" role="status">새로 저장한 항목을 ‘{{ createTargetName }}’ 지도에 연결할지 확인합니다.</p>
          <RecordMapWorkspace v-if="panel === 'records'" :key="panelKey" embedded :initial-action="recordAction" :initial-place="recordPlace" :initial-photos="recordPhotos" :place-focus-request="homePlaceFocus || placeFocusRequest" @initial-action-consumed="recordAction = ''; recordPlace = null; recordPhotos = []" @place-focus-consumed="homePlaceFocus = null; emit('place-focus-consumed')" @records-changed="recordsChanged" @open-travel="changeMode('travel')" />
          <RecordSharingWorkspace v-else-if="panel === 'shares'" kind="TRAVEL" :initial-share-id="homeShareId" @initial-share-consumed="homeShareId = null" />
          <TravelWorkspace v-else :key="panelKey" embedded route="my-map" :initial-action="travelAction" :record-focus-request="homeTravelFocus || recordFocusRequest" @initial-action-consumed="travelAction = ''" @records-changed="recordsChanged" @open-household-travel-ledger="emit('open-household-travel-ledger')" @record-focus-consumed="homeTravelFocus = null; emit('record-focus-consumed', $event)" />
        </aside>
      </template>
    </RecordMapHomeWorkspace>
    <RecordMapWorkspace v-else-if="mode === 'records'" :initial-action="recordAction" :initial-photos="recordPhotos" :place-focus-request="homePlaceFocus || placeFocusRequest" @initial-action-consumed="recordAction = ''; recordPhotos = []" @place-focus-consumed="homePlaceFocus = null; emit('place-focus-consumed')" @open-travel="changeMode('travel')" />
    <RecordSharingWorkspace v-else-if="mode === 'shares'" kind="TRAVEL" :initial-share-id="homeShareId" @initial-share-consumed="homeShareId = null" />
    <TravelWorkspace v-else :route="legacyRoute" :record-focus-request="homeTravelFocus || recordFocusRequest" @open-household-travel-ledger="emit('open-household-travel-ledger')" @record-focus-consumed="homeTravelFocus = null; emit('record-focus-consumed', $event)" />
  </div>
</template>
<style scoped>
:global(.main-shell--standalone:has(.record-map-home)) { max-width: none; width: 100%; box-sizing: border-box; margin: 0; padding: clamp(0.5rem, 1vw, 1rem); }
.record-map-mode-switch { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; padding: 6px 8px; min-height: 0; }
.record-map-mode-switch .button { min-height: 40px !important; }
.record-map-mode-switch .record-share-badge { margin-left: 6px; }
.record-map-hub__dock { position: absolute; z-index: 1100; top: 0; right: 0; width: min(42rem, 48vw); height: 100%; overflow: auto; background: var(--panel-bg, #fff); color: var(--text, #17202a); box-shadow: 0 0 24px #0003; pointer-events: auto; }
.record-map-hub__dock-header { position: sticky; top: 0; z-index: 20; display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; background: var(--panel-bg, #fff); border-bottom: 1px solid #8884; }
.record-map-hub__dock-header button { min-height: 44px; }
.record-map-hub__dock-actions { display: flex; align-items: center; gap: 8px; }
:global(html body .app-shell .record-map-hub .record-map-mode-switch .button[aria-pressed="true"]) { box-shadow: inset 0 -3px 0 var(--rm-accent) !important; font-weight: 700; }
@media (max-width: 760px) {
  .record-map-hub__dock { top: auto; bottom: 0; width: 100%; height: min(68dvh, 38rem); border-radius: 16px 16px 0 0; }
  .record-map-mode-switch { flex-wrap: nowrap; padding: 2px 8px !important; }
  .record-map-mode-switch .button { flex: 1 1 0; min-width: 0 !important; min-height: 44px !important; padding: 4px 6px !important; font-size: 12px !important; white-space: nowrap; width: auto !important; }
  /* Compact app header while the record map is open (moved here from RecordMapWorkspace so it only follows the hub). */
  :global(body:has(.record-map-hub) .app-shell) { padding-top: 0 !important; }
  :global(body:has(.record-map-hub) .theme-switcher) { position: static !important; padding: 4px 8px !important; margin: 0 !important; min-height: 0 !important; justify-content: flex-end; }
  :global(body:has(.record-map-hub) .theme-switcher button) { min-height: 30px !important; padding: 4px 7px !important; font-size: 11px !important; }
  :global(body:has(.record-map-hub) .topbar) { display: flex !important; flex-wrap: wrap; gap: 4px !important; padding: 6px 8px !important; min-height: 0 !important; }
  :global(body:has(.record-map-hub) .topbar__copy) { flex: 1; min-width: 0; }
  :global(body:has(.record-map-hub) .topbar__copy :is(.topbar__eyebrow,.topbar__title,.topbar__description,.topbar__context)) { display: none !important; }
  :global(body:has(.record-map-hub) .topbar__brand) { font-size: 14px !important; }
  :global(body:has(.record-map-hub) .topbar > .topbar__actions) { width: auto !important; gap: 4px !important; }
  :global(html body:has(.record-map-hub) .app-shell .topbar > .topbar__actions) { display: flex !important; flex-direction: row !important; flex-wrap: nowrap !important; }
  :global(body:has(.record-map-hub) .topbar > .topbar__actions .button) { min-height: 30px !important; min-width: 0 !important; padding: 4px 7px !important; font-size: 11px !important; }
  :global(html body:has(.record-map-hub) .app-shell .topbar > .topbar__actions .button) { width: auto !important; flex: 0 0 auto !important; }
  :global(body:has(.record-map-hub) .topbar__nav) { width: 100% !important; gap: 3px !important; padding: 0 !important; }
  :global(body:has(.record-map-hub) .topbar__nav-button) { min-height: 34px !important; padding: 5px 8px !important; font-size: 12px !important; }
  /* The map starts within 128px: the brand shares its row with the account buttons. */
  :global(html body:has(.record-map-home) .app-shell .topbar) { flex-direction: row !important; align-items: center !important; row-gap: 2px !important; padding: 4px 8px !important; }
  :global(html body:has(.record-map-home) .app-shell .topbar > .topbar__copy) { flex: 1 1 0 !important; width: auto !important; margin: 0 !important; padding: 0 !important; }
  :global(html body:has(.record-map-home) .app-shell .topbar > .topbar__actions) { order: 1; }
  :global(html body:has(.record-map-home) .app-shell .topbar > .topbar__nav) { order: 2; flex: 1 0 100% !important; min-height: 0 !important; }
}
</style>
