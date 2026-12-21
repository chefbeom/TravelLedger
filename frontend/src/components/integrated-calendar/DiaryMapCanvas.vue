<script setup>
// Leaflet wrapper for the diary map. Leaflet is loaded on first draw only, and pin names never
// reach an HTML API: marker icons hold digits/letters, names go to aria-label via setAttribute.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { PIN_COPY, roundCoord } from '../../lib/diaryPins.js'

const props = defineProps({
  pins: { type: Array, default: () => [] },
  selectedId: { type: [Number, String], default: null },
  ghosts: { type: Array, default: () => [] }, // { key, lat, lng, label, kind: 'candidate' | 'suggestion' | 'draft' }
  editable: Boolean,
  placing: Boolean,
  fitKey: { type: Number, default: 0 },
  resyncKey: { type: Number, default: 0 }, // bumps when a change was refused, so a dragged marker snaps back
  initialView: { type: Object, default: () => ({}) },
})
const emit = defineEmits(['map-click', 'select-pin', 'select-ghost', 'move-pin', 'state'])

const el = ref(null)
const state = ref('loading') // loading | ready | error
let L = null, map = null, resizeObserver = null, unmounted = false, fitPending = false, pendingFocus = null, loadSeq = 0
const markers = new Map(), ghostMarkers = new Map()
const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const stateText = computed(() => state.value === 'error' ? PIN_COPY.mapFailed : PIN_COPY.mapLoading)

function setState(next) { state.value = next; emit('state', next) }
const point = latlng => ({ lat: roundCoord(latlng.lat), lng: roundCoord(latlng.lng) })

function pinIcon(number, selected) {
  const size = selected ? 38 : 30
  return L.divIcon({ className: 'diary-map__marker', html: `<span>${number}</span>`, iconSize: [size, size], iconAnchor: [size / 2, size / 2] })
}
function ghostIcon(text) { return L.divIcon({ className: 'diary-map__marker', html: `<span>${text}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }) }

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
  let letter = 0
  props.ghosts.forEach(ghost => {
    const text = ghost.kind === 'suggestion' ? String.fromCharCode(65 + (letter++ % 26)) : ''
    const id = `${ghost.kind}:${ghost.key}`
    seen.add(id)
    let marker = ghostMarkers.get(id)
    const interactive = ghost.kind !== 'draft'
    if (!marker) {
      marker = L.marker([ghost.lat, ghost.lng], { icon: ghostIcon(text), keyboard: interactive, interactive, draggable: false })
      if (interactive) marker.on('click', () => emit('select-ghost', ghost.key))
      marker.addTo(map)
      ghostMarkers.set(id, marker)
    } else {
      const here = marker.getLatLng()
      if (here.lat !== ghost.lat || here.lng !== ghost.lng) marker.setLatLng([ghost.lat, ghost.lng])
    }
    const node = marker.getElement()
    if (node) {
      node.setAttribute('data-ghost', ghost.kind); node.setAttribute('data-ghost-key', ghost.key)
      if (interactive) node.setAttribute('aria-label', ghost.label || ''); else node.setAttribute('aria-hidden', 'true')
    }
  })
  for (const [id, marker] of ghostMarkers) if (!seen.has(id)) { marker.remove(); ghostMarkers.delete(id) }
}

function fit() {
  if (!map) return
  map.invalidateSize(false)
  const size = map.getSize()
  if (!size.x || !size.y) { fitPending = true; return }
  fitPending = false
  const view = props.initialView || {}
  if (Array.isArray(view.bounds) && view.bounds.length) {
    map.fitBounds(L.latLngBounds(view.bounds), { padding: [24, 24], maxZoom: 16, animate: false })
  } else if (Array.isArray(view.center)) map.setView(view.center, view.zoom ?? 11, { animate: false })
}
function runPendingFocus() { if (map && pendingFocus != null) { const id = pendingFocus; pendingFocus = null; focusPin(id) } }

async function init() {
  const seq = ++loadSeq
  setState('loading')
  try {
    const [module] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')])
    if (unmounted || seq !== loadSeq || !el.value) return
    L = module.default || module
    map = L.map(el.value, { zoomControl: true, keyboard: true, scrollWheelZoom: true, doubleClickZoom: true, minZoom: 3, maxZoom: 18, attributionControl: true })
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

function getCenter() { return map ? point(map.getCenter()) : null }
function focusPin(id) {
  const pin = props.pins.find(item => String(item.id) === String(id))
  if (!pin) return
  if (!map) { pendingFocus = id; return }
  map.setView([pin.lat, pin.lng], Math.max(map.getZoom(), 14), { animate: !reducedMotion() })
}
defineExpose({ getCenter, focusPin, reload })

watch(() => [props.pins, props.selectedId, props.editable, props.resyncKey], syncMarkers, { deep: true })
watch(() => props.ghosts, syncGhosts, { deep: true })
watch(() => props.fitKey, () => fit())
onMounted(init)
onBeforeUnmount(() => { unmounted = true; destroy() })
</script>

<template>
  <div class="diary-map__frame" :data-state="state">
    <div ref="el" class="diary-map__canvas" :class="{ 'diary-map__canvas--placing': placing }" role="group" :aria-label="PIN_COPY.canvasLabel" aria-describedby="diary-map-center-hint" />
    <span v-if="editable && state === 'ready'" class="diary-map__cross" aria-hidden="true" />
    <div v-if="state !== 'ready'" class="diary-map__overlay" :role="state === 'error' ? 'alert' : 'status'">
      <p class="diary-map__overlay-text">{{ stateText }}</p>
      <button v-if="state === 'error'" type="button" class="diary-map__btn diary-map__btn--small" @click="reload">{{ PIN_COPY.retry }}</button>
      <span v-else class="diary-map__skeleton" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.diary-map__frame { position: relative; height: clamp(12rem, 38dvh, 20rem); min-height: 12rem; overflow: hidden; isolation: isolate; }
:global(.diary-map[data-layout='step']) .diary-map__frame { height: clamp(14rem, 45dvh, 24rem); }
.diary-map__canvas { position: absolute; inset: 0; z-index: 0; }
html body .app-shell .integrated-calendar .diary-map__frame:not(#ic-diary-boost) { border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface-muted) !important; }
.diary-map__canvas--placing, .diary-map__canvas--placing :deep(.leaflet-grab), .diary-map__canvas--placing :deep(.leaflet-interactive) { cursor: crosshair !important; }
.diary-map__cross { position: absolute; z-index: 500; left: 50%; top: 50%; width: 1.5rem; height: 1.5rem; margin: -.75rem 0 0 -.75rem; pointer-events: none; }
.diary-map__cross::before, .diary-map__cross::after { content: ''; position: absolute; background: #1f2937; box-shadow: 0 0 0 1px #fff; }
.diary-map__cross::before { left: 50%; top: 0; bottom: 0; width: 2px; margin-left: -1px; }
.diary-map__cross::after { top: 50%; left: 0; right: 0; height: 2px; margin-top: -1px; }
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
/* Leaflet builds these nodes itself, so they carry no scope attribute. */
.diary-map__frame :deep(.diary-map__marker) { background: transparent; border: 0; }
.diary-map__frame :deep(.diary-map__marker span) {
  display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 100%; height: 100%; border-radius: 50%;
  background: #2c634c !important; color: #fff !important; -webkit-text-fill-color: #fff !important; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, .5); font: 700 13px/1 system-ui, sans-serif;
}
.diary-map__frame :deep(.diary-map__marker[data-selected='true'] span) { background: #7a1fa2 !important; border: 3px solid #fff; box-shadow: 0 0 0 2px #1f2937, 0 2px 6px rgba(0, 0, 0, .5); font-size: 15px; }
.diary-map__frame :deep(.diary-map__marker[data-ghost] span) { border-radius: 50%; transform: none; background: #fff !important; color: #1f2937 !important; -webkit-text-fill-color: #1f2937 !important; border: 2px dashed #1f2937; box-shadow: 0 1px 3px rgba(0, 0, 0, .35); }
.diary-map__frame :deep(.diary-map__marker[data-ghost='candidate'] span) { border-style: solid; border-color: #3182f6; }
.diary-map__frame :deep(.diary-map__marker[data-ghost='draft'] span) { border-color: #8a2be2; }
.diary-map__frame :deep(.diary-map__marker:focus-visible) { outline: 3px solid #1f2937; outline-offset: 2px; border-radius: 50%; }
.diary-map__frame :deep(.leaflet-control-attribution) { font-size: .625rem; }
</style>
