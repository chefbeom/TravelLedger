<script setup>
// Map area of the diary dialog. Every change goes through props.apply (the dialog's applyPinChange),
// so pins are saved, drafted and conflict-checked exactly like typed text.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import InfoTip from './InfoTip.vue'
import DiaryMapCanvas from './DiaryMapCanvas.vue'
import DiaryPinList from './DiaryPinList.vue'
import DiaryPlaceSearch from './DiaryPlaceSearch.vue'
import DiaryPlaceSuggestions from './DiaryPlaceSuggestions.vue'
import { fetchDiaryPlaceCandidates } from '../../lib/api.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { resultToPinInput, searchNear } from '../../lib/diaryPlaceSearch.js'
import {
  DIARY_PIN_LIMITS, PIN_COPY, addPins, candidateAlreadyPinned, candidateLabel, createPin, distanceMeters, linkPin, mapInitialView, nameLinkRange, parseCandidates, pinPrefillName,
  removePin, restorePin, selectionLabel, unlinkPin, updatePin, validatePinName,
} from '../../lib/diaryPins.js'

const props = defineProps({
  date: { type: String, required: true },
  userId: { type: [String, Number], required: true },
  daySources: { type: Object, required: true },
  hideAmounts: Boolean,
  privateSession: Boolean,
  mode: { type: String, default: 'edit' }, // read | edit
  layout: { type: String, default: 'column' }, // column | step
  text: { type: String, default: '' },
  links: { type: Array, default: () => [] },
  pins: { type: Array, default: () => [] },
  selection: { type: Object, default: null },
  selectionText: { type: String, default: '' }, // ellipsized one-line label of the editor selection
  suggestRequest: { type: Number, default: 0 },
  apply: { type: Function, required: true }, // ({ pins, links }) => ({ ok, message })
})
const emit = defineEmits(['close', 'show-text'])
const C = PIN_COPY
const NEARBY_METERS = 60

const editable = computed(() => props.mode === 'edit')
const canvas = ref(null), titleEl = ref(null), suggest = ref(null), searchBox = ref(null), list = ref(null), rootEl = ref(null), scrollEl = ref(null), nameInput = ref(null), undoButton = ref(null)
const selectedId = ref(null)
const interaction = ref({ kind: 'idle' }) // idle | draft { lat, lng, name, error } | move { id, name } | suggestion { key, name }
const undo = ref(null) // { kind: 'add' | 'move' | 'remove' | 'info', message, ... }
const liveMessage = ref(''), errorMessage = ref('')
const resyncKey = ref(0), fitKey = ref(0)
const aiGhosts = ref([])
const results = ref([]), activeResultKey = ref(''), mapState = ref('loading')

const atLimit = computed(() => props.pins.length >= DIARY_PIN_LIMITS.maxPins)
const countText = computed(() => editable.value ? C.countEdit(props.pins.length) : C.countRead(props.pins.length))
const canUseDayRecords = computed(() => editable.value && !props.hideAmounts)
const canLinkFromList = computed(() => editable.value && props.layout === 'column' && !props.hideAmounts)
const canLinkSelection = computed(() => editable.value && props.layout === 'column' && !props.hideAmounts && Boolean(props.selection))
const searchDisabled = computed(() => atLimit.value && !['move', 'suggestion'].includes(interaction.value.kind))
const placingText = computed(() => {
  const current = interaction.value
  if (current.kind === 'move') return C.placingMove(current.name)
  if (current.kind === 'suggestion') return C.placingNew(current.name)
  return ''
})

function live(message) { liveMessage.value = liveMessage.value === message ? `${message}\u200b` : message }
function commit(nextPins, nextLinks = null, { fromUndo = false } = {}) {
  const outcome = props.apply({ pins: nextPins, links: nextLinks })
  if (!outcome?.ok) { errorMessage.value = outcome?.message || C.refuseUnavailable; resyncKey.value++; return false }
  errorMessage.value = ''
  if (!fromUndo) undo.value = null
  return true
}
function applyFromSuggestions(payload) {
  const outcome = props.apply(payload)
  if (!outcome?.ok) resyncKey.value++
  else { errorMessage.value = ''; undo.value = null }
  return outcome
}
const pinById = id => props.pins.find(pin => String(pin.id) === String(id))

// ---- Escape closes the innermost open layer first ----
function useEscapeWhile(active, close) {
  let pop = null
  watch(active, open => {
    if (open && !pop) pop = pushEscape(close)
    else if (!open && pop) { pop(); pop = null }
  })
  onBeforeUnmount(() => pop?.())
}
useEscapeWhile(() => interaction.value.kind !== 'idle', () => cancelInteraction())
function cancelInteraction() { interaction.value = { kind: 'idle' } }

// ---- add pins: one helper for every way of adding ----
function addPin(input, { focusRow = false } = {}) {
  const pin = createPin(input, props.pins)
  const result = addPins(props.pins, [pin])
  if (!result.ok) { errorMessage.value = result.message; return null }
  if (!commit(result.pins)) return null
  selectedId.value = pin.id
  nextTick(() => { canvas.value?.focusPin(pin.id); if (focusRow) list.value?.focusName(pin.id) })
  live(C.liveAdded(pin.name))
  undo.value = { kind: 'add', pinId: pin.id, message: C.undoAdded(pin.name) }
  return pin
}

// ---- draft (a map click or Enter on the map) ----
const selectionName = computed(() => props.layout === 'column' ? selectionLabel(props.text, props.selection) : '')
function nearbyName(point) {
  const pool = [
    ...results.value.map(item => ({ name: item.name, lat: item.lat, lng: item.lng })),
    ...(dayOpen.value && canUseDayRecords.value ? candidates.value.map(item => ({ name: item.name, lat: item.lat, lng: item.lng })) : []),
    ...aiGhosts.value.map(item => ({ name: item.label, lat: item.lat, lng: item.lng })),
  ]
  let best = null, bestDistance = NEARBY_METERS + 1
  for (const item of pool) {
    const distance = distanceMeters(point, item)
    if (distance <= NEARBY_METERS && distance < bestDistance) { best = item; bestDistance = distance }
  }
  return best?.name || ''
}
async function startDraft(point) {
  if (!editable.value) return
  if (atLimit.value) { errorMessage.value = C.limit; return }
  const current = interaction.value
  const name = current.kind === 'draft' ? current.name : pinPrefillName({ nearby: nearbyName(point), query: searchBox.value?.getQuery() || '', selectionText: selectionName.value })
  interaction.value = { kind: 'draft', lat: point.lat, lng: point.lng, name, error: '' }
  await nextTick()
  const y = canvas.value?.pointToContainerY(point.lat, point.lng)
  if (y != null && y < 72) canvas.value?.panBy(0, -80)
  const input = nameInput.value
  if (input) { input.focus({ preventScroll: true }); input.select() }
}
function cancelDraft() { cancelInteraction() }
function submitDraft() {
  const draft = interaction.value
  if (draft.kind !== 'draft') return
  const problem = validatePinName(draft.name)
  if (problem) { draft.error = problem; return }
  if (atLimit.value) { draft.error = C.limit; return }
  if (addPin({ name: draft.name, lat: draft.lat, lng: draft.lng }, { focusRow: true })) cancelInteraction()
}
const composing = event => event.isComposing || event.keyCode === 229
function onDraftEnter(event) { if (composing(event)) return; event.preventDefault(); submitDraft() }
const draftGhost = computed(() => interaction.value.kind === 'draft' ? [{ key: 'new', lat: interaction.value.lat, lng: interaction.value.lng, label: C.newPinLabel, kind: 'draft' }] : [])

// ---- day records ----
const dayOpen = ref(false), candState = ref('idle'), candidates = ref([])
let candController = null
async function loadCandidates() {
  if (!canUseDayRecords.value || candState.value === 'loading') return
  candState.value = 'loading'
  candController = new AbortController()
  try {
    const parsed = parseCandidates(await fetchDiaryPlaceCandidates(props.date, { signal: candController.signal }))
    if (!parsed) throw new Error('Invalid candidates')
    candidates.value = parsed; candState.value = 'ready'
    if (!props.pins.length) fitKey.value++
  } catch (error) { if (error?.name !== 'AbortError') candState.value = 'error' }
}
watch(canUseDayRecords, usable => { if (usable && candState.value === 'idle') loadCandidates() }, { immediate: true })
const candidateRows = computed(() => candidates.value.map(item => ({ item, label: candidateLabel(item), pinned: candidateAlreadyPinned(item, props.pins) })))
const dayCount = computed(() => candState.value === 'ready' ? candidateRows.value.filter(row => !row.pinned).length : 0)
function addCandidate(item) { addPin({ name: item.name, lat: item.lat, lng: item.lng, source: 'DAY_RECORD', sourceKind: item.kind, sourceId: item.id }) }
function retryCandidates() { candState.value = 'idle'; loadCandidates() }
const candidateGhosts = computed(() => dayOpen.value && canUseDayRecords.value
  ? candidates.value.filter(item => !candidateAlreadyPinned(item, props.pins) && !results.value.some(result => result.candidateKey === item.key))
    .map(item => ({ key: item.key, lat: item.lat, lng: item.lng, label: candidateLabel(item), kind: 'candidate' })) : [])
const resultGhosts = computed(() => editable.value ? results.value.map(item => ({ key: item.key, lat: item.lat, lng: item.lng, label: item.name, kind: 'result', letter: item.letter })) : [])
const ghosts = computed(() => [...candidateGhosts.value, ...resultGhosts.value, ...aiGhosts.value.filter(() => editable.value), ...draftGhost.value])
const initialView = computed(() => mapInitialView(props.pins, candState.value === 'ready' && canUseDayRecords.value ? candidates.value : []))

// ---- search ----
const getNear = () => searchNear(canvas.value?.getCenter(), canvas.value?.getZoom())
function onResults(list) { results.value = list }
function onActive(key) {
  activeResultKey.value = key || ''
  const option = key ? results.value.find(item => item.key === key) : null
  if (option) canvas.value?.panTo(option.lat, option.lng)
}
function onFit(points) { if (canvas.value && !canvas.value.isInView(points)) canvas.value.fitPoints(points) }
function onSearchSelect(option) {
  const current = interaction.value
  if (current.kind === 'move') { cancelInteraction(); moveTo(current.id, option); return }
  if (current.kind === 'suggestion') { cancelInteraction(); suggest.value?.acceptAt(current.key, { lat: option.lat, lng: option.lng }); return }
  cancelInteraction()
  addPin(resultToPinInput(option))
}

// ---- map events ----
function onMapPoint(point) {
  if (!editable.value) return
  const current = interaction.value
  if (current.kind === 'move') { cancelInteraction(); moveTo(current.id, point) }
  else if (current.kind === 'suggestion') { cancelInteraction(); suggest.value?.acceptAt(current.key, point) }
  else startDraft(point)
}
function onMovePin({ id, lat, lng }) { if (editable.value) moveTo(id, { lat, lng }) }
function onSelectGhost(key) {
  const result = results.value.find(item => item.key === key)
  if (result) { searchBox.value?.choose(result); return }
  const item = candidates.value.find(candidate => candidate.key === key)
  if (item && editable.value) { addCandidate(item); return }
  suggest.value?.focusCard(key)
}
function scrollRowIntoView(row) {
  const box = scrollEl.value
  if (!box || !row) return
  const sticky = box.querySelector('.diary-map__undo')?.offsetHeight || 0
  const r = row.getBoundingClientRect(), c = box.getBoundingClientRect()
  if (r.top < c.top + sticky) box.scrollTop -= c.top + sticky - r.top
  else if (r.bottom > c.bottom) box.scrollTop += r.bottom - c.bottom
}
async function onSelectPin(id) {
  selectedId.value = id
  canvas.value?.focusPin(id)
  await nextTick()
  const row = rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`)
  scrollRowIntoView(row)
  row?.querySelector('.diary-pin__name')?.focus({ preventScroll: true })
}
function startSuggestionPlacing({ key, name }) { interaction.value = { kind: 'suggestion', key, name } }
function onSearchName({ key, name }) { startSuggestionPlacing({ key, name }); searchBox.value?.runFor(name) }
function onAccepted(names) {
  names.forEach(name => live(C.liveAdded(name)))
  nextTick(() => { selectedId.value = props.pins.at(-1)?.id ?? null })
}

// ---- list actions ----
function moveTo(id, point) {
  const pin = pinById(id)
  if (!pin) return false
  const previous = { lat: pin.lat, lng: pin.lng }
  if (!commit(updatePin(props.pins, id, { lat: point.lat, lng: point.lng }))) return false
  live(C.liveMoved(pin.name))
  undo.value = { kind: 'move', pinId: id, previous, message: `${C.undoMoved(pin.name)}${pin.placeRecord === 'LINKED' ? C.undoMovedPlace : ''}` }
  return true
}
function onRename({ id, name }) {
  const pin = pinById(id)
  if (pin && commit(updatePin(props.pins, id, { name }))) live(C.liveRenamed(name))
}
function onToggleSave({ id, value }) { commit(updatePin(props.pins, id, { saveToPlace: value })) }
function onStartMove(id) {
  const pin = pinById(id)
  if (pin) interaction.value = { kind: 'move', id, name: pin.name }
}
function onLink(id) {
  const pin = pinById(id)
  if (!pin) return
  const range = canLinkSelection.value && props.selectionText ? props.selection : nameLinkRange(props.text, props.links, pin.name)
  if (!range) { errorMessage.value = C.linkDisabledHint; return }
  const result = linkPin({ text: props.text, links: props.links, range, pinId: id })
  if (result.error) { errorMessage.value = result.error === 'invalid' ? C.linkDisabledHint : result.error; return }
  if (commit(props.pins, result.links)) {
    live(C.liveLinked(pin.name))
    if (props.layout === 'column') emit('show-text', id)
  }
}
function onUnlink(id) {
  const pin = pinById(id)
  if (pin && commit(props.pins, unlinkPin(props.links, id))) live(C.liveUnlinked(pin.name))
}
async function onRemove(id) {
  const pin = pinById(id), index = props.pins.findIndex(item => String(item.id) === String(id))
  if (!pin) return
  const link = props.links.find(item => item.kind === 'DIARY_PIN' && String(item.id) === String(id)) || null
  const quote = link ? props.text.slice(link.start, link.end) : ''
  const next = removePin({ pins: props.pins, links: props.links }, id)
  if (!commit(next.pins, link ? next.links : null)) return
  if (String(selectedId.value) === String(id)) selectedId.value = null
  live(C.liveRemoved(pin.name))
  undo.value = { kind: 'remove', removed: { pin: { ...pin }, index, link: link ? { ...link } : null, quote }, message: `${C.undoRemoved(pin.name)}${pin.placeRecord === 'LINKED' ? C.undoRemovedPlace : ''}` }
  await nextTick()
  undoButton.value?.focus({ preventScroll: true })
}
function runUndo() {
  const current = undo.value
  if (!current || current.kind === 'info') return
  let ok = false, linkLost = false, focusId = null
  if (current.kind === 'add') {
    if (!pinById(current.pinId)) { undo.value = null; return }
    const next = removePin({ pins: props.pins, links: props.links }, current.pinId)
    ok = commit(next.pins, next.links.length !== props.links.length ? next.links : null, { fromUndo: true })
    if (selectedId.value === current.pinId) selectedId.value = null
  } else if (current.kind === 'move') {
    if (!pinById(current.pinId)) { undo.value = null; return }
    ok = commit(updatePin(props.pins, current.pinId, current.previous), null, { fromUndo: true })
    focusId = current.pinId
  } else if (current.kind === 'remove') {
    const restored = restorePin({ pins: props.pins, links: props.links, text: props.text }, current.removed)
    if (!restored.ok) { errorMessage.value = restored.message; return }
    ok = commit(restored.pins, restored.links !== props.links ? restored.links : null, { fromUndo: true })
    linkLost = ok && restored.linkLost
    focusId = current.removed.pin.id
    if (ok) selectedId.value = focusId
  }
  if (!ok) return
  undo.value = linkLost ? { kind: 'info', message: C.undoLinkLost } : null
  live(linkLost ? `${C.undone} ${C.undoLinkLost}` : C.undone)
  if (focusId != null) nextTick(() => { canvas.value?.focusPin(focusId); list.value?.focusName(focusId) })
  else nextTick(() => searchBox.value?.focus())
}
function onShowText(id) { emit('show-text', id) }
function onClose() { cancelInteraction(); emit('close') }

function focusStart() { titleEl.value?.focus({ preventScroll: true }) }
async function focusPin(id) {
  selectedId.value = id
  await nextTick()
  canvas.value?.focusPin(id)
  scrollRowIntoView(rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`))
}
defineExpose({ focusStart, focusPin })
watch(editable, now => { if (!now) { cancelInteraction(); undo.value = null; results.value = [] } })
watch(() => props.hideAmounts, hidden => { if (hidden) dayOpen.value = false })
onBeforeUnmount(() => { candController?.abort() })
</script>

<template>
  <div id="diary-map" ref="rootEl" class="diary-map" :data-layout="layout" :data-mode="mode" role="region" aria-labelledby="diary-map-title">
    <div class="diary-map__block">
      <div class="diary-map__head">
        <button v-if="layout === 'step'" type="button" class="diary-map__btn diary-map__btn--small" data-modal-back @click="onClose"><CalendarIcon name="chevron-left" :size="16" />{{ C.closeStep }}</button>
        <h3 id="diary-map-title" ref="titleEl" class="diary-map__title" tabindex="-1">{{ C.title }}</h3>
        <InfoTip :text="C.notice" />
        <span class="diary-map__count">{{ countText }}</span>
        <button v-if="layout === 'column'" type="button" class="diary-map__btn diary-map__btn--icon" :aria-label="C.closeColumn" @click="onClose"><CalendarIcon name="close" :size="18" /></button>
      </div>
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>
      <p v-if="privateSession && editable" class="diary-map__note">{{ C.amountHidden }}</p>

      <DiaryPlaceSearch v-if="editable" ref="searchBox" :candidates="candidates" :hide-amounts="hideAmounts" :disabled="searchDisabled" :get-near="getNear" :placing-label="placingText"
        @results="onResults" @active="onActive" @select="onSearchSelect" @fit="onFit" />

      <div class="diary-map__frame-wrap">
        <DiaryMapCanvas ref="canvas" :pins="pins" :selected-id="selectedId" :ghosts="ghosts" :result-active-key="activeResultKey" :editable="editable" :placing="interaction.kind === 'move' || interaction.kind === 'suggestion'"
          :fit-key="fitKey" :resync-key="resyncKey" :initial-view="initialView"
          @map-click="onMapPoint" @map-enter="onMapPoint" @select-pin="onSelectPin" @select-ghost="onSelectGhost" @move-pin="onMovePin" @state="mapState = $event">
          <div v-if="interaction.kind === 'draft'" class="diary-map__draft" role="group" :aria-label="C.draftGroup">
            <label class="sr-only" for="diary-map-new-name">{{ C.newPinLabel }}</label>
            <input id="diary-map-new-name" ref="nameInput" v-model="interaction.name" type="text" class="diary-map__input" maxlength="60" autocomplete="off" enterkeyhint="done" :placeholder="C.newPinPlaceholder"
              :aria-invalid="interaction.error ? 'true' : undefined" :aria-describedby="interaction.error ? 'diary-map-new-error' : undefined" @keydown.enter="onDraftEnter">
            <button type="button" class="diary-map__btn diary-map__btn--primary" :disabled="atLimit" @click="submitDraft">{{ C.newPinSubmit }}</button>
            <button type="button" class="diary-map__btn diary-map__btn--icon" :aria-label="C.cancel" @click="cancelDraft"><CalendarIcon name="close" :size="18" /></button>
            <p v-if="interaction.error" id="diary-map-new-error" class="diary-map__error diary-map__draft-error">{{ interaction.error }}</p>
          </div>
          <p v-else-if="placingText" class="diary-map__placing" role="status">
            <span>{{ placingText }}</span>
            <button type="button" class="diary-map__btn diary-map__btn--small" @click="cancelInteraction">{{ C.cancel }}</button>
          </p>
        </DiaryMapCanvas>
      </div>
      <p v-if="editable && mapState === 'ready'" class="diary-map__hint diary-map__hint-line">{{ C.mapHint }}</p>
    </div>

    <div ref="scrollEl" class="diary-map__scroll">
      <div v-if="undo" class="diary-map__undo" role="status">
        <span class="diary-map__undo-text">{{ undo.message }}</span>
        <button v-if="undo.kind !== 'info'" ref="undoButton" type="button" class="diary-map__btn diary-map__btn--small" @click="runUndo">{{ C.undo }}</button>
        <button type="button" class="diary-map__btn diary-map__btn--icon" :aria-label="C.undoDismiss" @click="undo = null"><CalendarIcon name="close" :size="16" /></button>
      </div>
      <p v-if="errorMessage" class="diary-map__alert" role="alert">{{ errorMessage }}</p>
      <p v-else-if="atLimit && editable" class="diary-map__note">{{ C.limit }}</p>

      <DiaryPlaceSuggestions v-if="editable" ref="suggest" :date="date" :user-id="userId" :day-sources="daySources" :hide-amounts="hideAmounts" :text="text" :pins="pins" :links="links"
        :can-link="canLinkFromList" :suggest-request="suggestRequest" :apply="applyFromSuggestions"
        @place-on-map="startSuggestionPlacing" @search-name="onSearchName" @ghosts="aiGhosts = $event" @accepted="onAccepted">
        <template #lead>
          <button v-if="canUseDayRecords" type="button" class="diary-map__btn" :aria-expanded="dayOpen ? 'true' : 'false'" aria-controls="diary-map-day-panel" aria-label="이날 기록에서 추가" @click="dayOpen = !dayOpen">
            이날 기록<span v-if="dayCount" class="diary-map__count-badge" aria-hidden="true">{{ dayCount }}</span>
          </button>
        </template>
        <template #after-row>
          <div v-if="dayOpen && canUseDayRecords" id="diary-map-day-panel" class="diary-map__panel">
            <p v-if="candState === 'loading' || candState === 'idle'" class="diary-map__hint" role="status">{{ C.dayLoading }}</p>
            <template v-else-if="candState === 'error'">
              <p class="diary-map__error" role="alert">{{ C.dayError }}</p>
              <button type="button" class="diary-map__btn diary-map__btn--small" @click="retryCandidates">{{ C.retry }}</button>
            </template>
            <p v-else-if="!candidateRows.length" class="diary-map__hint">{{ C.dayEmpty }}</p>
            <ul v-else class="diary-map__results">
              <li v-for="row in candidateRows" :key="row.item.key"><button type="button" class="diary-map__btn diary-map__btn--wide" :disabled="row.pinned || atLimit" @click="addCandidate(row.item)">{{ row.label }}<span v-if="row.pinned" class="diary-map__tag"> · {{ C.pinned }}</span></button></li>
            </ul>
          </div>
        </template>
      </DiaryPlaceSuggestions>

      <DiaryPinList ref="list" :pins="pins" :links="links" :text="text" :mode="mode" :layout="layout" :selected-id="selectedId" :hide-amounts="hideAmounts" :selection-text="selectionText" :can-link-selection="canLinkSelection"
        @select="onSelectPin" @show-text="onShowText" @link="onLink" @unlink="onUnlink" @rename="onRename" @toggle-save="onToggleSave" @start-move="onStartMove" @remove="onRemove" />
    </div>
  </div>
</template>

<style scoped>
.diary-map { display: flex; flex-direction: column; min-height: 0; min-width: 0; overflow: hidden; overflow: clip; overscroll-behavior: contain; color: var(--ic-text); }
.diary-map[data-layout='column'] { border-right: 1px solid var(--ic-grid-line); }
.diary-map p { margin: 0; }
.diary-map__block { flex: none; display: grid; gap: .5rem; min-width: 0; padding: .75rem 1rem .5rem; }
.diary-map__scroll { flex: 1 1 auto; display: grid; align-content: start; gap: .625rem; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain; padding: .25rem 1rem 1rem; }
@media (max-height: 44rem) {
  .diary-map { overflow: auto; }
  .diary-map__scroll { flex: none; overflow: visible; }
}
.diary-map[data-layout='step'] .diary-map__block { gap: .375rem; padding: .5rem .75rem .375rem; }
.diary-map[data-layout='step'] .diary-map__scroll { padding-inline: .75rem; }
.diary-map__head { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.diary-map__title { margin: 0; min-width: 0; flex: 1 1 auto; font-size: 1rem; line-height: 1.3; }
html body .app-shell .integrated-calendar .diary-map__title:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-map__count { flex: none; font-size: .8125rem; font-variant-numeric: tabular-nums; }
.diary-map__head .diary-map__btn--icon:last-child { margin-left: auto; }
.diary-map__hint, .diary-map__note, .diary-map__error, .diary-map__alert, .diary-map__placing { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
.diary-map__hint-line { margin-top: -.125rem; }
html body .app-shell .integrated-calendar .diary-map__count:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-map__hint:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-map__note { padding: .5rem .75rem; border-left: 3px solid var(--ic-warning); }
html body .app-shell .integrated-calendar .diary-map__note:not(#ic-diary-boost) { background: var(--ic-warning-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-map__alert { padding: .5rem .75rem; border-left: 3px solid var(--ic-expense); }
html body .app-shell .integrated-calendar .diary-map__alert:not(#ic-diary-boost) { background: var(--ic-expense-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-map__error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }
.diary-map__frame-wrap { min-width: 0; }
.diary-map__draft, .diary-map__placing { position: absolute; z-index: 650; top: .5rem; left: .5rem; right: .5rem; box-shadow: 0 4px 16px rgba(0, 0, 0, .28); }
.diary-map__draft { display: flex; flex-wrap: wrap; align-items: center; gap: .375rem; padding: .375rem; }
.diary-map__draft .diary-map__input { flex: 1 1 9rem; min-width: 0; width: auto; }
.diary-map__draft-error { flex: 1 0 100%; padding: 0 .25rem .125rem; }
html body .app-shell .integrated-calendar .diary-map__draft:not(#ic-diary-boost) { background: var(--ic-surface) !important; border: 1px solid var(--ic-accent) !important; border-radius: .625rem !important; }
.diary-map__placing { display: flex; align-items: center; justify-content: space-between; gap: .5rem; padding: .25rem .25rem .25rem .75rem; border-left: 3px solid var(--ic-accent); }
html body .app-shell .integrated-calendar .diary-map__placing:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .5rem !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font-weight: 650; }
.diary-map__undo { position: sticky; z-index: 6; top: 0; display: flex; align-items: center; gap: .375rem; padding: .125rem .125rem .125rem .75rem; border-left: 3px solid var(--ic-accent); font-size: .875rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-map__undo:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; box-shadow: 0 0 0 1px var(--ic-accent-soft); }
.diary-map__undo-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.diary-map__row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.diary-map__panel { display: grid; gap: .375rem; min-width: 0; padding: .5rem; border: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-map__panel:not(#ic-diary-boost) { background: var(--ic-surface-muted) !important; border-radius: .5rem !important; }
html body .app-shell .integrated-calendar .diary-map__input:not(#ic-diary-boost) {
  box-sizing: border-box; width: 100%; min-height: 2.75rem; margin: 0; padding: .5rem .625rem; font: inherit; font-size: 1rem;
  background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
html body .app-shell .integrated-calendar .diary-map__input[aria-invalid='true']:not(#ic-diary-boost) { border-color: var(--ic-expense) !important; }
html body .app-shell .integrated-calendar .diary-map__input:not(#ic-diary-boost)::placeholder { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; opacity: 1; }
.diary-map__results { display: grid; gap: .25rem; margin: 0; padding: 0; list-style: none; max-height: 14rem; overflow: auto; }
html body .app-shell .integrated-calendar .diary-map__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .8125rem; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-map__btn--wide:not(#ic-diary-boost) { width: 100%; justify-content: flex-start; text-align: left; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-map__btn--icon:not(#ic-diary-boost) { min-width: 2.75rem; padding: 0; border-color: transparent !important; background: transparent !important; }
html body .app-shell .integrated-calendar .diary-map__btn--primary:not(#ic-diary-boost) { background: var(--ic-accent) !important; border-color: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; }
html body .app-shell .integrated-calendar .diary-map__btn:disabled:not(#ic-diary-boost) { opacity: .6; cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-map__btn[aria-expanded='true']:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; border-color: var(--ic-accent) !important; }
html body .app-shell .integrated-calendar .diary-map__btn:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-map__input:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-map__count-badge { display: inline-flex; align-items: center; justify-content: center; min-width: 1.25rem; height: 1.25rem; padding: 0 .25rem; box-sizing: border-box; font-size: .6875rem; font-variant-numeric: tabular-nums; }
html body .app-shell .integrated-calendar .diary-map__count-badge:not(#ic-diary-boost) { background: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; border-radius: .625rem !important; }
</style>
