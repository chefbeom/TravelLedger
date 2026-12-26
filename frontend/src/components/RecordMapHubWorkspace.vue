<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import './record-map/recordMapTokens.css'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import { isTripRoute } from '../lib/recordMapTripView'
import { useRecordShareNotifications } from '../lib/useRecordShareNotifications'
const RecordMapWorkspace = defineAsyncComponent(() => import('./RecordMapWorkspace.vue'))
const TravelWorkspace = defineAsyncComponent(() => import('./TravelWorkspace.vue'))
const RecordSharingWorkspace = defineAsyncComponent(() => import('./RecordSharingWorkspace.vue'))
const RecordMapHomeWorkspace = defineAsyncComponent(() => import('./RecordMapHomeWorkspace.vue'))
const props = defineProps({ route: String, currentUser: Object, recordFocusRequest: Object, placeFocusRequest: Object })
const emit = defineEmits(['open-household-travel-ledger', 'record-focus-consumed', 'place-focus-consumed'])
const { shareCounts } = useRecordShareNotifications()
const recordAction = ref('')
const recordPhotos = ref([])
const recordPlace = ref(null), travelAction = ref(''), homeRef = ref(null), travelRef = ref(null)
// The home map stays alive behind the other travel screens. It is built when a map is first needed.
const tripState = ref(null)
const onHome = computed(() => props.route === 'travel')
const tripShown = computed(() => !onHome.value
  && (tripState.value ? tripState.value.active : isTripRoute(props.route)))
const homeVisible = computed(() => onHome.value || tripShown.value)
const homeMounted = ref(homeVisible.value)
watch(homeVisible, value => { if (value) homeMounted.value = true }, { flush: 'sync' })
watch(onHome, value => { if (value) { tripState.value = null; playRequest.value = null } })
const panel = ref('')
const panelKey = ref(0)
const homePlaceFocus = ref(null), homeTravelFocus = ref(null)
const homeShareId = ref(null)
// 여정 재생 asked for on #travel; the trip view starts it once and reports it consumed.
const playRequest = ref(null)
let createTarget = null
const createTargetName = ref('')
let leaveGuard = { active: false, message: '' }
function onLeaveGuard(event) { leaveGuard = event.detail || {} }
window.addEventListener('calen-route-leave-guard', onLeaveGuard)
onBeforeUnmount(() => window.removeEventListener('calen-route-leave-guard', onLeaveGuard))
const confirmLeave = () => !leaveGuard.active || window.confirm(leaveGuard.message || '작성 중인 내용을 저장하지 않고 화면을 바꿀까요?')
function setPanel(value) { panel.value = value; createTarget = null; createTargetName.value = '' }
// The dock ('records' | 'travel' | 'shares') only exists over the map of #travel.
function openDock(value) {
  if (!onHome.value) return false
  if (value === panel.value) return true
  if (!confirmLeave()) return false
  setPanel(value)
  return true
}
function closeDock() {
  if (!confirmLeave()) return false
  if (panel.value) refreshHome()
  setPanel('')
  return true
}
// Something for the dock, asked for on another travel screen, waits for #travel.
let dockWaiting = null
function onTravelRoute(run) {
  if (onHome.value) { run(); return }
  dockWaiting = run
  window.location.hash = 'travel'
  window.setTimeout(() => { if (dockWaiting === run) dockWaiting = null }, 1000)
}
watch(() => props.route, route => {
  setPanel('')
  if (dockWaiting && route === 'travel') dockWaiting()
  dockWaiting = null
})
// Nothing of the previous user may wait in a hidden home map: it is thrown away, not reloaded.
watch(() => props.currentUser?.id, () => { tripState.value = null; playRequest.value = null; if (!homeVisible.value) homeMounted.value = false }, { flush: 'sync' })
watch(() => props.currentUser, () => { panel.value = ''; createTarget = null; createTargetName.value = ''; recordAction.value = ''; travelAction.value = ''; recordPhotos.value = []; recordPlace.value = null; homePlaceFocus.value = null; homeTravelFocus.value = null; homeShareId.value = null }, { flush: 'sync' })
// On #travel a focus request opens the dock over the map. A travel record request elsewhere is
// read by the travel screen itself.
watch(() => props.recordFocusRequest?.token, token => { if (token) openDock('travel') }, { immediate: true })
// A map request from the calendar or the ledger ends the journey a hidden trip map has kept.
watch(() => props.recordFocusRequest?.token, token => {
  if (token && ['map', 'photo-editor'].includes(props.recordFocusRequest.sourceType)) homeRef.value?.endJourney()
})
watch(() => props.placeFocusRequest?.token, token => {
  if (token) onTravelRoute(() => openDock('records'))
}, { immediate: true })
function openHomePlace(target) {
  onTravelRoute(() => {
    if (!openDock('records')) return
    const visit = String(target?.recordId || '').match(/^visit:(\d+)$/)
    if (target?.placeId) homePlaceFocus.value = { token: `home-${Date.now()}`, placeId: target.placeId, visitId: visit ? visit[1] : null }
  })
}
function openHomeTravel(target) {
  if (!openDock('travel')) return
  if (target?.planId) homeTravelFocus.value = { token: `home-${Date.now()}`, planId: target.planId,
    sourceType: ['route', 'map', 'photo-editor', 'photos', 'routes', 'import'].includes(target.kind) ? target.kind : target.recordId ? 'memory' : 'plan',
    recordId: target.recordId, routeId: target.id, routeDate: target.routeDate, files: target.files }
}
function openHomeShares(target) { if (openDock('shares')) homeShareId.value = target?.shareId || null }
function replacePanel(value) {
  if (panel.value === value && !confirmLeave()) return false
  if (!openDock(value)) return false
  panelKey.value++
  return true
}
// place: what the quick card had ({ name, latitude, longitude, country, region }); without it the form opens empty.
function openAddPlace(place = null, target = homeRef.value?.captureMapTarget()) { onTravelRoute(() => { if (replacePanel('records')) { createTarget = { kind: 'place', target }; createTargetName.value = target?.name || ''; recordPlace.value = place; recordAction.value = place ? '' : 'place'; homePlaceFocus.value = null } }) }
function openAddPhotos(files, target) { onTravelRoute(() => { if (replacePanel('records')) { createTarget = { kind: 'place', target }; createTargetName.value = target?.name || ''; recordPhotos.value = files; homePlaceFocus.value = null } }) }
function openTravelAction({ action, planId }) {
  const target = action === 'create-plan' ? homeRef.value?.captureMapTarget() : null
  if (!replacePanel('travel')) return
  createTarget = action === 'create-plan' ? { kind: 'trip', target } : null
  createTargetName.value = target?.name || ''
  travelAction.value = action === 'create-plan' ? action : ''
  homeTravelFocus.value = action !== 'create-plan' ? { token: `home-${Date.now()}`, planId: planId || '', sourceType: action } : null
}
// The trip view reads the trips by itself; the rest waits until #travel is shown.
function refreshHome() { if (homeVisible.value && onHome.value) homeRef.value?.refresh(); else homeRef.value?.markStale() }
const TRIP_ACTIONS = ['openImport', 'openRecordEditor', 'openMemories', 'openRoutes', 'openPhotoEditor',
  'openTravelManager', 'createTravel', 'selectPlan', 'dismissNotice']
function onTripAction({ type, payload }) {
  if (TRIP_ACTIONS.includes(type)) travelRef.value?.[type]?.(payload)
}
function recordsChanged(payload) {
  linkRecord(payload)
  // A trip made for the unsaved place on the map: close the dock and give the card its new plan.
  // (On the trip view the card waits for the travel screen to come back; there is no dock.)
  if (payload?.kind === 'trip' && payload.id != null && homeRef.value?.tripCreated(payload.id) && onHome.value) closeDock()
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
  const focus = { token: `home-${Date.now()}`, planId: target.planId, sourceType: 'map' }
  homeTravelFocus.value = focus
  const request = { token: focus.token, planId: target.planId }
  playRequest.value = request
  // The address did not change (the user chose to stay): nothing is left to happen later.
  window.setTimeout(() => {
    if (!onHome.value || playRequest.value?.token !== request.token) return
    playRequest.value = null
    homeTravelFocus.value = null
  }, 1000)
  window.location.hash = 'my-map'
}
</script>
<template>
  <div class="workspace-stack record-map-hub">
    <!-- The trip view has its own way back on the map. -->
    <a v-if="!onHome && !tripShown" class="button record-map-home-link" href="#travel">기록 지도로</a>
    <!-- :active stays the first bound prop: the home map must hear that it is hidden before the dock closes. -->
    <RecordMapHomeWorkspace v-if="homeMounted" v-show="homeVisible" :key="currentUser?.id" ref="homeRef" :active="homeVisible" :view="onHome ? 'all' : 'trip'" :trip="tripState" :play-request="playRequest" @play-request-consumed="playRequest = null" :current-user="currentUser" :pending-shares="Number(shareCounts.travel) || 0" :dock-open="Boolean(panel)" @open-places="openHomePlace" @open-travel="openHomeTravel" @open-shares="openHomeShares" @add-place="openAddPlace" @add-photo="openAddPhotos" @travel-action="openTravelAction" @advanced-playback="openAdvancedPlayback" @trip-action="onTripAction">
      <template #workspace-panel>
        <aside v-if="panel" class="record-map-hub__dock" data-map-sheet role="dialog" aria-modal="true" aria-label="지도 관리 패널">
          <header class="record-map-hub__dock-header"><strong>{{ { records: '내 장소', travel: '여행 관리', shares: '공유받은 여행' }[panel] }}</strong><div class="record-map-hub__dock-actions"><AmountPrivacySlot /><button type="button" data-modal-close @click="closeDock">닫기</button></div></header>
          <p v-if="createTargetName" role="status">새로 저장한 항목을 ‘{{ createTargetName }}’ 지도에 연결할지 확인합니다.</p>
          <RecordMapWorkspace v-if="panel === 'records'" :key="panelKey" embedded :initial-action="recordAction" :initial-place="recordPlace" :initial-photos="recordPhotos" :place-focus-request="homePlaceFocus || placeFocusRequest" @initial-action-consumed="recordAction = ''; recordPlace = null; recordPhotos = []" @place-focus-consumed="homePlaceFocus = null; emit('place-focus-consumed')" @records-changed="recordsChanged" @open-travel="openDock('travel')" />
          <RecordSharingWorkspace v-else-if="panel === 'shares'" kind="TRAVEL" :initial-share-id="homeShareId" @initial-share-consumed="homeShareId = null" />
          <TravelWorkspace v-else :key="panelKey" embedded route="my-map" :initial-action="travelAction" :record-focus-request="homeTravelFocus || recordFocusRequest" @initial-action-consumed="travelAction = ''" @records-changed="recordsChanged" @open-household-travel-ledger="emit('open-household-travel-ledger')" @record-focus-consumed="homeTravelFocus = null; emit('record-focus-consumed', $event)" />
        </aside>
      </template>
    </RecordMapHomeWorkspace>
    <TravelWorkspace v-if="!onHome" :key="currentUser?.id" ref="travelRef" :route="route" external-map @map-state="tripState = $event" @records-changed="recordsChanged" :record-focus-request="homeTravelFocus || recordFocusRequest" @open-household-travel-ledger="emit('open-household-travel-ledger')" @record-focus-consumed="homeTravelFocus = null; emit('record-focus-consumed', $event)" />
  </div>
</template>
<style scoped>
:global(.main-shell--standalone:has(.record-map-home[data-active="true"])) { max-width: none; width: 100%; box-sizing: border-box; margin: 0; padding: clamp(0.5rem, 1vw, 1rem); }
.record-map-home-link { justify-self: start; align-self: flex-start; margin: 8px 0 0 clamp(8px, 1.7vw, 24px); display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 16px; text-decoration: none; }
:global(html body .app-shell .record-map-hub .record-map-home-link) { width: fit-content !important; }
.record-map-hub__dock { position: absolute; z-index: 1100; top: 0; right: 0; width: min(42rem, 48vw); height: 100%; overflow: auto; background: var(--panel-bg, #fff); color: var(--text, #17202a); box-shadow: 0 0 24px #0003; pointer-events: auto; }
.record-map-hub__dock-header { position: sticky; top: 0; z-index: 20; display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; background: var(--panel-bg, #fff); border-bottom: 1px solid #8884; }
.record-map-hub__dock-header button { min-height: 44px; }
.record-map-hub__dock-actions { display: flex; align-items: center; gap: 8px; }
@media (max-width: 760px) {
  :global(html body .app-shell .record-map-hub .record-map-home-link) { min-height: 44px !important; }
  .record-map-hub__dock { top: auto; bottom: 0; width: 100%; height: min(68dvh, 38rem); border-radius: 16px 16px 0 0; }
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
  :global(html body:has(.record-map-home[data-active="true"]) .app-shell .topbar) { flex-direction: row !important; align-items: center !important; row-gap: 2px !important; padding: 4px 8px !important; }
  :global(html body:has(.record-map-home[data-active="true"]) .app-shell .topbar > .topbar__copy) { flex: 1 1 0 !important; width: auto !important; margin: 0 !important; padding: 0 !important; }
  :global(html body:has(.record-map-home[data-active="true"]) .app-shell .topbar > .topbar__actions) { order: 1; }
  :global(html body:has(.record-map-home[data-active="true"]) .app-shell .topbar > .topbar__nav) { order: 2; flex: 1 0 100% !important; min-height: 0 !important; }
}
</style>
