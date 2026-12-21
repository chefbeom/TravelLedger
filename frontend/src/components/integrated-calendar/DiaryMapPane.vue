<script setup>
// Map area of the diary dialog. Every change goes through props.apply (the dialog's applyPinChange),
// so pins are saved, drafted and conflict-checked exactly like typed text.
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import InfoTip from './InfoTip.vue'
import DiaryMapCanvas from './DiaryMapCanvas.vue'
import DiaryPinList from './DiaryPinList.vue'
import DiaryPlaceSuggestions from './DiaryPlaceSuggestions.vue'
import { fetchDiaryPlaceCandidates, searchMyRecordPlaces } from '../../lib/api.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import {
  DEFAULT_MAP_VIEW, DIARY_PIN_LIMITS, PIN_COPY, addPins, candidateAlreadyPinned, candidateLabel, createPin, linkPin, mapInitialView, parseCandidates, removePin,
  unlinkPin, updatePin, validatePinName,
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
  suggestRequest: { type: Number, default: 0 },
  apply: { type: Function, required: true }, // ({ pins, links }) => ({ ok, message })
})
const emit = defineEmits(['close', 'show-text'])
const C = PIN_COPY

const editable = computed(() => props.mode === 'edit')
const canvas = ref(null), titleEl = ref(null), suggest = ref(null), rootEl = ref(null), addCenterButton = ref(null), nameInput = ref(null)
const selectedId = ref(null)
const newPin = ref(null) // { lat, lng, name, error }
const placing = ref(null) // { kind: 'move' | 'suggestion', id, key, name }
const liveMessage = ref(''), errorMessage = ref(''), infoNote = ref('')
const resyncKey = ref(0), fitKey = ref(0)
const aiGhosts = ref([])

const atLimit = computed(() => props.pins.length >= DIARY_PIN_LIMITS.maxPins)
const countText = computed(() => editable.value ? C.countEdit(props.pins.length) : C.countRead(props.pins.length))
const canUseDayRecords = computed(() => editable.value && !props.hideAmounts)
const canLinkFromList = computed(() => editable.value && props.layout === 'column' && !props.hideAmounts)

function live(message) { liveMessage.value = liveMessage.value === message ? `${message}\u200b` : message }
function commit(nextPins, nextLinks = null) {
  const outcome = props.apply({ pins: nextPins, links: nextLinks })
  if (!outcome?.ok) { errorMessage.value = outcome?.message || C.refuseUnavailable; resyncKey.value++; return false }
  errorMessage.value = ''
  return true
}
function applyFromSuggestions(payload) {
  const outcome = props.apply(payload)
  if (!outcome?.ok) resyncKey.value++
  else errorMessage.value = ''
  return outcome
}
const pinById = id => props.pins.find(pin => String(pin.id) === String(id))
const centerPoint = () => canvas.value?.getCenter() || { lat: DEFAULT_MAP_VIEW.lat, lng: DEFAULT_MAP_VIEW.lng }

// ---- Escape closes the innermost open layer first ----
function useEscapeWhile(active, close) {
  let pop = null
  watch(active, open => {
    if (open && !pop) pop = pushEscape(close)
    else if (!open && pop) { pop(); pop = null }
  })
  onBeforeUnmount(() => pop?.())
}
useEscapeWhile(() => Boolean(placing.value), () => { placing.value = null })
useEscapeWhile(() => Boolean(newPin.value), () => { cancelNewPin() })

// ---- add pins ----
function addPin(input, { announce = true } = {}) {
  const pin = createPin(input, props.pins)
  const result = addPins(props.pins, [pin])
  if (!result.ok) { errorMessage.value = result.message; return null }
  if (!commit(result.pins)) return null
  selectedId.value = pin.id
  if (announce) live(C.liveAdded(pin.name))
  return pin
}
async function openNewPin(point) {
  if (!editable.value || atLimit.value) return
  placing.value = null
  newPin.value = { lat: point.lat, lng: point.lng, name: newPin.value?.name || '', error: '' }
  await nextTick()
  nameInput.value?.focus()
}
function addAtCenter() { openNewPin(centerPoint()) }
function cancelNewPin() { newPin.value = null; nextTick(() => addCenterButton.value?.focus()) }
function submitNewPin() {
  const form = newPin.value
  if (!form) return
  const problem = validatePinName(form.name)
  if (problem) { form.error = problem; return }
  if (atLimit.value) { form.error = C.limit; return }
  if (addPin({ name: form.name, lat: form.lat, lng: form.lng })) { newPin.value = null; nextTick(() => addCenterButton.value?.focus()) }
}
const composing = event => event.isComposing || event.keyCode === 229
const newPinGhost = computed(() => newPin.value ? [{ key: 'new', lat: newPin.value.lat, lng: newPin.value.lng, label: C.newPinLabel, kind: 'draft' }] : [])

// ---- my places ----
const mineOpen = ref(false), myQuery = ref(''), myState = ref('idle'), myResults = ref([])
let mineTimer = null, mineController = null, mineSeq = 0
function toggleMine() { mineOpen.value = !mineOpen.value; if (mineOpen.value) nextTick(() => rootEl.value?.querySelector('#diary-map-mine')?.focus()) }
watch(myQuery, value => {
  clearTimeout(mineTimer)
  const q = value.trim()
  mineController?.abort(); mineSeq++
  if (!q) { myState.value = 'idle'; myResults.value = []; return }
  if (Array.from(q).length < 2) { myState.value = 'short'; myResults.value = []; return }
  myState.value = 'loading'
  mineTimer = setTimeout(() => searchMine(q), 300)
})
async function searchMine(q) {
  const seq = ++mineSeq
  mineController = new AbortController()
  try {
    const response = await searchMyRecordPlaces(q, { signal: mineController.signal })
    if (seq !== mineSeq) return
    const places = (Array.isArray(response?.places) ? response.places : []).flatMap(place => {
      const lat = Number(place?.latitude), lng = Number(place?.longitude)
      return place?.id != null && typeof place.name === 'string' && place.name.trim() && place.latitude != null && place.longitude != null && Number.isFinite(lat) && Number.isFinite(lng)
        ? [{ id: Number(place.id), name: place.name, region: typeof place.region === 'string' ? place.region : '', lat, lng }] : []
    }).slice(0, 20)
    myResults.value = places; myState.value = places.length ? 'ready' : 'empty'
  } catch (error) { if (seq === mineSeq && error?.name !== 'AbortError') { myState.value = 'error'; myResults.value = [] } }
}
function addMine(place) { addPin({ name: place.name, lat: place.lat, lng: place.lng, source: 'MY_PLACE', sourceKind: 'RECORD_PLACE', sourceId: place.id }) }

// ---- day records ----
const dayOpen = ref(false), candState = ref('idle'), candidates = ref([])
let candController = null
async function loadCandidates() {
  if (!canUseDayRecords.value || candState.value === 'loading') return
  candState.value = 'loading'
  candController = new AbortController()
  try {
    const list = parseCandidates(await fetchDiaryPlaceCandidates(props.date, { signal: candController.signal }))
    if (!list) throw new Error('Invalid candidates')
    candidates.value = list; candState.value = 'ready'
    if (!props.pins.length) fitKey.value++
  } catch (error) { if (error?.name !== 'AbortError') candState.value = 'error' }
}
watch(canUseDayRecords, usable => { if (usable && candState.value === 'idle') loadCandidates() }, { immediate: true })
const candidateRows = computed(() => candidates.value.map(item => ({ item, label: candidateLabel(item), pinned: candidateAlreadyPinned(item, props.pins) })))
function addCandidate(item) { addPin({ name: item.name, lat: item.lat, lng: item.lng, source: 'DAY_RECORD', sourceKind: item.kind, sourceId: item.id }) }
function retryCandidates() { candState.value = 'idle'; loadCandidates() }
const candidateGhosts = computed(() => dayOpen.value && canUseDayRecords.value
  ? candidates.value.filter(item => !candidateAlreadyPinned(item, props.pins)).map(item => ({ key: item.key, lat: item.lat, lng: item.lng, label: candidateLabel(item), kind: 'candidate' })) : [])
const ghosts = computed(() => [...candidateGhosts.value, ...aiGhosts.value.filter(() => editable.value), ...newPinGhost.value])
const initialView = computed(() => mapInitialView(props.pins, candState.value === 'ready' && canUseDayRecords.value ? candidates.value : []))

// ---- map events ----
function onMapClick(point) {
  if (!editable.value) return
  const current = placing.value
  if (!current) { openNewPin(point); return }
  placing.value = null
  if (current.kind === 'move') updateAndAnnounce(current.id, { lat: point.lat, lng: point.lng })
  else if (current.kind === 'suggestion') suggest.value?.acceptAt(current.key, point)
}
function onMovePin({ id, lat, lng }) { if (editable.value) updateAndAnnounce(id, { lat, lng }) }
function onSelectGhost(key) {
  const item = candidates.value.find(candidate => candidate.key === key)
  if (item && editable.value) { addCandidate(item); return }
  suggest.value?.focusCard(key)
}
async function onSelectPin(id) {
  selectedId.value = id
  await nextTick()
  const row = rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`)
  row?.scrollIntoView?.({ block: 'nearest' })
  row?.querySelector('.diary-pin__name')?.focus()
}
function startPlacingSuggestion({ key, name }) { newPin.value = null; placing.value = { kind: 'suggestion', key, name } }
function onAccepted(names) {
  names.forEach(name => live(C.liveAdded(name)))
  nextTick(() => { selectedId.value = props.pins.at(-1)?.id ?? null })
}

// ---- list actions ----
function updateAndAnnounce(id, patch) {
  const pin = pinById(id)
  if (!pin) return false
  if (!commit(updatePin(props.pins, id, patch))) return false
  if (patch.lat !== undefined) {
    live(C.liveMoved(pin.name))
    infoNote.value = pin.placeRecord === 'LINKED' ? C.moveNote : ''
  }
  return true
}
function onRename({ id, name }) {
  const pin = pinById(id)
  if (pin && updateAndAnnounce(id, { name })) live(C.liveRenamed(name))
}
function onToggleSave({ id, value }) { updateAndAnnounce(id, { saveToPlace: value }) }
function onStartMove(id) { const pin = pinById(id); if (pin) { newPin.value = null; placing.value = { kind: 'move', id, name: pin.name } } }
function onMoveToCenter(id) { const point = centerPoint(); if (updateAndAnnounce(id, { lat: point.lat, lng: point.lng })) canvas.value?.focusPin(id) }
function onLink(id) {
  const pin = pinById(id)
  if (!pin) return
  const result = linkPin({ text: props.text, links: props.links, range: props.selection, pinId: id })
  if (result.error) { errorMessage.value = result.error === 'invalid' ? C.linkDisabledHint : result.error; return }
  if (commit(props.pins, result.links)) live(C.liveLinked(pin.name))
}
function onUnlink(id) {
  const pin = pinById(id)
  if (pin && commit(props.pins, unlinkPin(props.links, id))) live(C.liveUnlinked(pin.name))
}
async function onRemove(id) {
  const pin = pinById(id), index = props.pins.findIndex(item => String(item.id) === String(id))
  if (!pin) return
  const next = removePin({ pins: props.pins, links: props.links }, id)
  if (!commit(next.pins, next.links)) return
  if (String(selectedId.value) === String(id)) selectedId.value = null
  live(C.liveRemoved(pin.name))
  await nextTick()
  const target = next.pins[index] || next.pins[index - 1]
  const node = target ? rootEl.value?.querySelector(`.diary-pin[data-pin-id="${target.id}"] .diary-pin__name`) : null
  if (node) node.focus(); else addCenterButton.value?.focus()
}
function onShowOnMap(id) { selectedId.value = id; canvas.value?.focusPin(id) }
function onShowText(id) { emit('show-text', id) }
function onClose() { placing.value = null; emit('close') }

function focusStart() { titleEl.value?.focus({ preventScroll: true }) }
async function focusPin(id) {
  selectedId.value = id
  await nextTick()
  canvas.value?.focusPin(id)
  rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`)?.scrollIntoView?.({ block: 'nearest' })
}
defineExpose({ focusStart, focusPin })
watch(editable, now => { if (!now) { placing.value = null; newPin.value = null } })
onBeforeUnmount(() => { clearTimeout(mineTimer); mineController?.abort(); candController?.abort() })
</script>

<template>
  <div id="diary-map" ref="rootEl" class="diary-map" :data-layout="layout" :data-mode="mode" role="region" aria-labelledby="diary-map-title">
    <div class="diary-map__head">
      <button v-if="layout === 'step'" type="button" class="diary-map__btn diary-map__btn--small" data-modal-back @click="onClose"><CalendarIcon name="chevron-left" :size="16" />{{ C.closeStep }}</button>
      <h3 id="diary-map-title" ref="titleEl" class="diary-map__title" tabindex="-1">{{ C.title }}</h3>
      <InfoTip :text="C.notice" />
      <span class="diary-map__count">{{ countText }}</span>
      <button v-if="layout === 'column'" type="button" class="diary-map__btn diary-map__btn--icon" :aria-label="C.closeColumn" @click="onClose"><CalendarIcon name="close" :size="18" /></button>
    </div>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>
    <p id="diary-map-center-hint" class="sr-only">{{ C.centerHint }}</p>
    <p v-if="privateSession && editable" class="diary-map__note">{{ C.amountHidden }}</p>

    <p v-if="placing" class="diary-map__placing" role="status">
      <span>{{ placing.kind === 'move' ? C.placingMove(placing.name) : C.placingNew(placing.name) }}</span>
      <button type="button" class="diary-map__btn diary-map__btn--small" @click="placing = null">{{ C.cancel }}</button>
    </p>
    <DiaryMapCanvas ref="canvas" :pins="pins" :selected-id="selectedId" :ghosts="ghosts" :editable="editable" :placing="Boolean(placing)" :fit-key="fitKey" :resync-key="resyncKey" :initial-view="initialView"
      @map-click="onMapClick" @select-pin="onSelectPin" @select-ghost="onSelectGhost" @move-pin="onMovePin" />

    <template v-if="editable">
      <div class="diary-map__tools">
        <button ref="addCenterButton" type="button" class="diary-map__btn diary-map__btn--primary" :disabled="atLimit" @click="addAtCenter"><CalendarIcon name="plus" :size="16" />{{ C.addCenter }}</button>
        <button type="button" class="diary-map__btn" :aria-expanded="mineOpen ? 'true' : 'false'" aria-controls="diary-map-mine-panel" @click="toggleMine">{{ C.findMine }}</button>
        <button v-if="canUseDayRecords" type="button" class="diary-map__btn" :aria-expanded="dayOpen ? 'true' : 'false'" aria-controls="diary-map-day-panel" @click="dayOpen = !dayOpen">{{ C.addFromDay }}</button>
      </div>
      <p v-if="atLimit" class="diary-map__note">{{ C.limit }}</p>

      <form v-if="newPin" class="diary-map__form" @submit.prevent="submitNewPin">
        <label class="diary-map__label" for="diary-map-new-name">{{ C.newPinLabel }}</label>
        <input id="diary-map-new-name" ref="nameInput" v-model="newPin.name" type="text" class="diary-map__input" maxlength="60" autocomplete="off" :placeholder="C.newPinPlaceholder"
          :aria-invalid="newPin.error ? 'true' : undefined" :aria-describedby="newPin.error ? 'diary-map-new-error' : undefined" @keydown.enter="composing($event) ? $event.preventDefault() : null">
        <p v-if="newPin.error" id="diary-map-new-error" class="diary-map__error">{{ newPin.error }}</p>
        <div class="diary-map__row">
          <button type="submit" class="diary-map__btn diary-map__btn--primary">{{ C.newPinSubmit }}</button>
          <button type="button" class="diary-map__btn" @click="cancelNewPin">{{ C.cancel }}</button>
        </div>
      </form>

      <div v-if="mineOpen" id="diary-map-mine-panel" class="diary-map__panel">
        <label class="diary-map__label" for="diary-map-mine">{{ C.myLabel }}</label>
        <input id="diary-map-mine" v-model="myQuery" type="text" class="diary-map__input" autocomplete="off" :placeholder="C.myPlaceholder">
        <p v-if="myState === 'short'" class="diary-map__hint">{{ C.myShort }}</p>
        <p v-else-if="myState === 'loading'" class="diary-map__hint" role="status">{{ C.mySearching }}</p>
        <p v-else-if="myState === 'empty'" class="diary-map__hint" role="status">{{ C.myEmpty(myQuery.trim()) }}</p>
        <p v-else-if="myState === 'error'" class="diary-map__error" role="alert">{{ C.myError }}</p>
        <ul v-else-if="myState === 'ready'" class="diary-map__results">
          <li v-for="place in myResults" :key="place.id"><button type="button" class="diary-map__btn diary-map__btn--wide" :disabled="atLimit" @click="addMine(place)">{{ place.region ? `${place.name} · ${place.region}` : place.name }}</button></li>
        </ul>
      </div>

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

      <DiaryPlaceSuggestions ref="suggest" :date="date" :user-id="userId" :day-sources="daySources" :hide-amounts="hideAmounts" :text="text" :pins="pins" :links="links"
        :can-link="canLinkFromList" :suggest-request="suggestRequest" :get-center="centerPoint" :apply="applyFromSuggestions"
        @place-on-map="startPlacingSuggestion" @ghosts="aiGhosts = $event" @accepted="onAccepted" />
    </template>

    <p v-if="errorMessage" class="diary-map__alert" role="alert">{{ errorMessage }}</p>
    <p v-if="infoNote" class="diary-map__hint" role="status">{{ infoNote }}</p>
    <DiaryPinList :pins="pins" :links="links" :text="text" :mode="mode" :layout="layout" :selected-id="selectedId" :can-link="canLinkFromList" :has-selection="Boolean(selection)" :hide-amounts="hideAmounts"
      @select="onSelectPin" @show-on-map="onShowOnMap" @show-text="onShowText" @link="onLink" @unlink="onUnlink" @rename="onRename" @toggle-save="onToggleSave" @start-move="onStartMove" @move-to-center="onMoveToCenter" @remove="onRemove" />
  </div>
</template>

<style scoped>
.diary-map { display: flex; flex-direction: column; gap: .625rem; min-height: 0; min-width: 0; overflow: auto; overscroll-behavior: contain; padding: .75rem 1rem 1rem; color: var(--ic-text); }
.diary-map[data-layout='column'] { border-right: 1px solid var(--ic-grid-line); }
.diary-map p { margin: 0; }
.diary-map__head { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.diary-map__title { margin: 0; min-width: 0; flex: 1 1 auto; font-size: 1rem; line-height: 1.3; }
html body .app-shell .integrated-calendar .diary-map__title:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-map__count { flex: none; font-size: .8125rem; font-variant-numeric: tabular-nums; }
.diary-map__head .diary-map__btn--icon:last-child { margin-left: auto; }
.diary-map__hint, .diary-map__note, .diary-map__error, .diary-map__alert, .diary-map__placing { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-map__count:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-map__hint:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-map__note { padding: .5rem .75rem; border-left: 3px solid var(--ic-warning); }
html body .app-shell .integrated-calendar .diary-map__note:not(#ic-diary-boost) { background: var(--ic-warning-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-map__alert { padding: .5rem .75rem; border-left: 3px solid var(--ic-expense); }
html body .app-shell .integrated-calendar .diary-map__alert:not(#ic-diary-boost) { background: var(--ic-expense-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-map__error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }
.diary-map__placing { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding: .25rem .25rem .25rem .75rem; border-left: 3px solid var(--ic-accent); }
html body .app-shell .integrated-calendar .diary-map__placing:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font-weight: 650; }
.diary-map__tools, .diary-map__row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.diary-map__form, .diary-map__panel { display: grid; gap: .375rem; min-width: 0; padding: .5rem; border: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-map__form:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-map__panel:not(#ic-diary-boost) { background: var(--ic-surface-muted) !important; border-radius: .5rem !important; }
.diary-map__label { font-size: .8125rem; font-weight: 650; }
html body .app-shell .integrated-calendar .diary-map__label:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-map__input:not(#ic-diary-boost) {
  box-sizing: border-box; width: 100%; min-height: 2.75rem; margin: 0; padding: .5rem .625rem; font: inherit; font-size: .9375rem;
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
</style>
