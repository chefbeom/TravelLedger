<script setup>
// Leaflet wrapper for the diary map. Leaflet is loaded on first draw only, and pin names never
// reach an HTML API: marker icons hold digits/letters, names go to aria-label via setAttribute.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PIN_COPY, roundCoord } from '../../lib/diaryPins.js'
import { SEARCH_COPY } from '../../lib/diaryPlaceSearch.js'

const props = defineProps({
  pins: { type: Array, default: () => [] },
  selectedId: { type: [Number, String], default: null },
  // { key, lat, lng, label, kind: 'candidate' | 'suggestion' | 'draft' | 'result', letter? }
  ghosts: { type: Array, default: () => [] },
  resultActiveKey: { type: String, default: '' },
  editable: Boolean,
  placing: Boolean,
  fitKey: { type: Number, default: 0 },
  resyncKey: { type: Number, default: 0 }, // bumps when a change was refused, so a dragged marker snaps back
  initialView: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['map-click', 'map-enter', 'select-pin', 'select-ghost', 'move-pin', 'state'])

const el = ref(null)
const state = ref('loading') // loading | ready | error
let L = null, map = null, resizeObserver = null, unmounted = false, fitPending = false, pendingFocus = null, loadSeq = 0
const markers = new Map(), ghostMarkers = new Map()
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const stateText = computed(() => state.value === 'error' ? PIN_COPY.mapFailed : PIN_COPY.mapLoading)

function setState(next) { state.value = next; emit('state', next) }
const point = latlng => ({ lat: roundCoord(latlng.lat), lng: roundCoord(latlng.lng) })

// Hit area sizes; the visual circle is drawn smaller by CSS. The html only ever holds digits, A-O, AI or +.
const HIT = { pin: 36, pinSelected: 40, ghost: 36, candidate: 28 }
function makeIcon(text, size) {
  return L.divIcon({ className: 'diary-map__marker', html: `<span>${text}</span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
}
const pinIcon = (number, selected) => makeIcon(String(Number(number)), selected ? HIT.pinSelected : HIT.pin)
function ghostText(ghost) {
  if (ghost.kind === 'result') return /^[A-O]$/.test(ghost.letter || '') ? ghost.letter : ''
  if (ghost.kind === 'suggestion') return 'AI'
  if (ghost.kind === 'draft') return '+'
  return ''
}
const ghostSize = ghost => ghost.kind === 'candidate' ? HIT.candidate : HIT.ghost

function syncMarkers() {
  if (!map) return
  const seen = new Set()
  props.pins.forEach((pin, index) => {
    const id = String(pin.id), number = index + 1, selected = String(props.selectedId) === id
    seen.add(id)
    let marker = markers.get(id)
    if (!marker) {
      marker = L.marker([pin.lat, pin.lng], { icon: pinIcon(number, selected), keyboard: true, draggable: props.editable, autoPan: true })
      marker._dm = { number, selected }
      marker.on('click', () => emit('select-pin', pin.id))
      marker.on('dragend', () => emit('move-pin', { id: pin.id, ...point(marker.getLatLng()) }))
      marker.addTo(map)
      markers.set(id, marker)
    } else {
      const here = marker.getLatLng()
      if (here.lat !== pin.lat || here.lng !== pin.lng) marker.setLatLng([pin.lat, pin.lng])
      if (marker._dm.number !== number || marker._dm.selected !== selected) { marker.setIcon(pinIcon(number, selected)); marker._dm = { number, selected } }
      if (props.editable && !marker.dragging?.enabled()) marker.dragging?.enable()
      if (!props.editable && marker.dragging?.enabled()) marker.dragging.disable()
    }
    const node = marker.getElement()
    if (node) {
      node.setAttribute('data-pin-id', String(pin.id))
      node.setAttribute('aria-label', PIN_COPY.marker(number, pin.name))
      if (selected) node.setAttribute('data-selected', 'true'); else node.removeAttribute('data-selected')
      marker.setZIndexOffset(selected ? 1000 : 0)
    }
  })
  for (const [id, marker] of markers) if (!seen.has(id)) { marker.remove(); markers.delete(id) }
}
function syncGhosts() {
  if (!map) return
  const seen = new Set()
  props.ghosts.forEach(ghost => {
    const text = ghostText(ghost)
    const id = `${ghost.kind}:${ghost.key}`
    seen.add(id)
    let marker = ghostMarkers.get(id)
    const interactive = ghost.kind !== 'draft'
    if (!marker) {
      marker = L.marker([ghost.lat, ghost.lng], { icon: makeIcon(text, ghostSize(ghost)), keyboard: interactive, interactive, draggable: false })
      marker._dm = { text }
      if (interactive) marker.on('click', () => emit('select-ghost', ghost.key))
      marker.addTo(map)
      ghostMarkers.set(id, marker)
    } else {
      const here = marker.getLatLng()
      if (here.lat !== ghost.lat || here.lng !== ghost.lng) marker.setLatLng([ghost.lat, ghost.lng])
      if (marker._dm.text !== text) { marker.setIcon(makeIcon(text, ghostSize(ghost))); marker._dm = { text } }
    }
    const node = marker.getElement()
    const active = ghost.kind === 'result' && ghost.key === props.resultActiveKey
    if (node) {
      node.setAttribute('data-ghost', ghost.kind); node.setAttribute('data-ghost-key', ghost.key)
      if (active) node.setAttribute('data-active', 'true'); else node.removeAttribute('data-active')
      if (interactive) node.setAttribute('aria-label', ghost.kind === 'result' ? SEARCH_COPY.markerLabel(text, ghost.label || '') : ghost.kind === 'suggestion' ? `AI 추천: ${ghost.label || ''}` : ghost.label || '')
      else node.setAttribute('aria-hidden', 'true')
    }
    marker.setZIndexOffset(active ? 900 : ghost.kind === 'draft' ? 800 : 0)
  })
  for (const [id, marker] of ghostMarkers) if (!seen.has(id)) { marker.remove(); ghostMarkers.delete(id) }
}

function fit() {
  if (!map) return
  // Measure the element itself: Leaflet caches getSize() (and ignores invalidateSize) until the first view is set,
  // so a map created while hidden would otherwise stay at 0x0 and never place its markers.
  if (!el.value?.clientWidth || !el.value?.clientHeight) { fitPending = true; return }
  fitPending = false
  if (map._size) map._size = null
  map.invalidateSize(false)
  const view = props.initialView || {}
  if (Array.isArray(view.bounds) && view.bounds.length) {
    map.fitBounds(L.latLngBounds(view.bounds), { padding: [32, 32], maxZoom: 16, animate: false })
  } else if (Array.isArray(view.center)) map.setView(view.center, view.zoom ?? 11, { animate: false })
}
function runPendingFocus() { if (map && pendingFocus != null) { const id = pendingFocus; pendingFocus = null; focusPin(id) } }
function onKeydown(event) {
  if (!props.editable || !map || event.target !== el.value || (event.key !== 'Enter' && event.key !== ' ')) return
  event.preventDefault()
  emit('map-enter', point(map.getCenter()))
}

async function init() {
  const seq = ++loadSeq
  setState('loading')
  try {
    const [module] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
    if (unmounted || seq !== loadSeq || !el.value) return
    L = module.default || module
    map = L.map(el.value, { zoomControl: false, keyboard: true, scrollWheelZoom: true, doubleClickZoom: !props.editable, minZoom: 3, maxZoom: 18, attributionControl: true })
    L.control.zoom({ position: 'bottomleft' }).addTo(map)
    map.attributionControl.setPrefix(false)
    L.tileLayer(TILE_URL, { detectRetina: true, updateWhenIdle: true, keepBuffer: 2, subdomains: ['a', 'b', 'c'], attribution: '&copy; OpenStreetMap contributors' }).addTo(map)
    map.on('click', event => emit('map-click', point(event.latlng)))
    fit()
    syncMarkers(); syncGhosts()
    resizeObserver = new ResizeObserver(() => { if (!map) return; map.invalidateSize(false); if (fitPending) fit() })
    resizeObserver.observe(el.value)
    setState('ready')
    runPendingFocus()
  } catch {
    destroy()
    if (!unmounted && seq === loadSeq) setState('error')
  }
}
function destroy() {
  resizeObserver?.disconnect(); resizeObserver = null
  markers.clear(); ghostMarkers.clear()
  if (map) { try { map.remove() } catch { /* already gone */ } map = null }
}
function reload() { destroy(); init() }

const latLngOf = item => L.latLng(item.lat, item.lng)
function getCenter() { return map ? point(map.getCenter()) : null }
function getZoom() { return map ? map.getZoom() : null }
function focusPin(id) {
  const pin = props.pins.find(item => String(item.id) === String(id))
  if (!pin) return
  if (!map) { pendingFocus = id; return }
  map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), 14), { animate: !reducedMotion() })
}
function panTo(lat, lng) { if (map) map.panInside(L.latLng(lat, lng), { padding: [24, 24], animate: !reducedMotion() }) }
function fitPoints(points) {
  if (!map || !points?.length) return
  map.fitBounds(L.latLngBounds(points.map(item => [item.lat, item.lng])), { padding: [32, 32], maxZoom: 15, animate: !reducedMotion() })
}
function panBy(dx, dy) { if (map) map.panBy([dx, dy], { animate: !reducedMotion() }) }
function isInView(points) { return Boolean(map) && (points || []).some(item => map.getBounds().contains(latLngOf(item))) }
function pointToContainerY(lat, lng) { return map ? map.latLngToContainerPoint([lat, lng]).y : null }
defineExpose({ getCenter, getZoom, focusPin, panTo, fitPoints, panBy, isInView, pointToContainerY, reload })

watch(() => [props.pins, props.selectedId, props.editable, props.resyncKey], syncMarkers, { deep: true })
watch(() => [props.ghosts, props.resultActiveKey], syncGhosts, { deep: true })
watch(() => props.editable, now => { if (!map) return; if (now) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable() })
watch(() => props.fitKey, () => fit())
onMounted(init)
onBeforeUnmount(() => { unmounted = true; destroy() })
</script>

<template>
  <div class="diary-map__frame" :data-state="state">
    <div ref="el" class="diary-map__canvas" :class="{ 'diary-map__canvas--placing': placing }" role="group" :aria-label="PIN_COPY.canvasLabel" @keydown="onKeydown" />
    <span v-if="editable && state === 'ready'" class="diary-map__cross" :class="{ 'diary-map__cross--on': placing }" aria-hidden="true" />
    <div v-if="state !== 'ready'" class="diary-map__overlay" :role="state === 'error' ? 'alert' : 'status'">
      <p class="diary-map__overlay-text">{{ stateText }}</p>
      <button v-if="state === 'error'" type="button" class="diary-map__btn diary-map__btn--small" @click="reload">{{ PIN_COPY.retry }}</button>
      <span v-else class="diary-map__skeleton" aria-hidden="true" />
    </div>
    <slot />
  </div>
</template>

<style scoped>
.diary-map__frame { position: relative; flex: none; height: clamp(11rem, 28dvh, 20rem); overflow: hidden; isolation: isolate; }
:global(.diary-map[data-layout='step'] .diary-map__frame) { height: clamp(11rem, 32dvh, 19rem); }
@media (max-height: 44rem) {
  .diary-map__frame { height: 12rem; }
  :global(.diary-map[data-layout='step'] .diary-map__frame) { height: 12rem; }
}
.diary-map__canvas { position: absolute; inset: 0; z-index: 0; }
html body .app-shell .integrated-calendar .diary-map__frame:not(#ic-diary-boost) { border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface-muted) !important; }
.diary-map__canvas--placing, .diary-map__canvas--placing :deep(.leaflet-grab), .diary-map__canvas--placing :deep(.leaflet-interactive) { cursor: crosshair !important; }
.diary-map__cross { position: absolute; z-index: 500; left: 50%; top: 50%; width: 1.5rem; height: 1.5rem; margin: -.75rem 0 0 -.75rem; pointer-events: none; display: none; }
.diary-map__cross--on, .diary-map__canvas:focus-visible ~ .diary-map__cross { display: block; }
.diary-map__cross::before, .diary-map__cross::after { content: ''; position: absolute; background: #1f2937; box-shadow: 0 0 0 1px #fff; }
.diary-map__cross::before { left: 50%; top: 0; bottom: 0; width: 2px; margin-left: -1px; }
.diary-map__cross::after { top: 50%; left: 0; right: 0; height: 2px; margin-top: -1px; }
.diary-map__canvas:focus-visible { outline: 2px solid var(--ic-accent); outline-offset: -2px; }
.diary-map__overlay { position: absolute; inset: 0; z-index: 600; display: grid; align-content: center; justify-items: center; gap: .5rem; padding: 1rem; text-align: center; font-size: .875rem; line-height: 1.5; }
html body .app-shell .integrated-calendar .diary-map__overlay:not(#ic-diary-boost) { background: var(--ic-surface-muted) !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-map__overlay-text { margin: 0; }
.diary-map__skeleton { width: 60%; height: .75rem; opacity: .5; }
html body .app-shell .integrated-calendar .diary-map__skeleton:not(#ic-diary-boost) { background: var(--ic-line) !important; border-radius: .375rem !important; }
html body .app-shell .integrated-calendar .diary-map__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .8125rem; font-weight: 650; cursor: pointer;
}
</style>

<!-- Leaflet builds the marker nodes itself and the app resets every radius, so these rules are unscoped and boosted. -->
<style>
html body .app-shell .integrated-calendar .diary-map__marker:not(#ic-diary-boost) { display: flex; align-items: center; justify-content: center; background: transparent !important; border: 0 !important; border-radius: 0 !important; }
html body .app-shell .integrated-calendar .diary-map__marker:not(#ic-diary-boost) span {
  display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 28px; height: 28px; border-radius: 50% !important;
  background: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important;
  border: 2px solid var(--ic-surface) !important; box-shadow: 0 1px 4px rgba(0, 0, 0, .45); font: 700 13px/1 system-ui, sans-serif;
}
html body .app-shell .integrated-calendar .diary-map__marker[data-selected='true']:not(#ic-diary-boost) span { width: 34px; height: 34px; font-size: 15px; box-shadow: 0 0 0 3px var(--ic-surface), 0 0 0 5px var(--ic-text), 0 2px 6px rgba(0, 0, 0, .45); }
html body .app-shell .integrated-calendar .diary-map__marker[data-ghost='result']:not(#ic-diary-boost) span { width: 26px; height: 26px; background: var(--ic-surface) !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 2px solid var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-map__marker[data-ghost='result'][data-active='true']:not(#ic-diary-boost) span { width: 32px; height: 32px; background: var(--ic-text) !important; color: var(--ic-surface) !important; -webkit-text-fill-color: var(--ic-surface) !important; border-color: var(--ic-surface) !important; box-shadow: 0 0 0 2px var(--ic-text), 0 2px 6px rgba(0, 0, 0, .45); }
html body .app-shell .integrated-calendar .diary-map__marker[data-ghost='suggestion']:not(#ic-diary-boost) span { width: 26px; height: 26px; background: var(--ic-surface) !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 2px dashed var(--ic-accent) !important; font-size: 10px; }
html body .app-shell .integrated-calendar .diary-map__marker[data-ghost='candidate']:not(#ic-diary-boost) span { width: 16px; height: 16px; background: transparent !important; border: 2px solid var(--ic-text-soft) !important; box-shadow: none; }
html body .app-shell .integrated-calendar .diary-map__marker[data-ghost='draft']:not(#ic-diary-boost) span { width: 30px; height: 30px; background: var(--ic-accent-soft) !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 2px dashed var(--ic-accent) !important; font-size: 16px; }
html body .app-shell .integrated-calendar .diary-map__marker:focus-visible:not(#ic-diary-boost) { outline: 3px solid var(--ic-text); outline-offset: 2px; border-radius: 50% !important; }
html body .app-shell .integrated-calendar .diary-map__frame .leaflet-control-attribution:not(#ic-diary-boost) { font-size: .625rem; bottom: 0; right: 0; }
</style>
