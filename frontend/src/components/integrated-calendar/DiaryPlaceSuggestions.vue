<script>
// AI connection status is cached for a minute per user, across instances (same as the diary helper panel).
let statusCache = null
</script>

<script setup>
// "AI로 장소 찾기": the model names places, the server attaches coordinates from the user's own records,
// and nothing enters the diary until the user adds a card.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import InfoTip from './InfoTip.vue'
import { fetchDiaryAssistStatus, suggestDiaryPlaces } from '../../lib/api.js'
import { ASSIST_CLIENT_TIMEOUT_MS, ASSIST_COPY, ASSIST_STATUS_TTL_MS, formatRetryAfter } from '../../lib/diaryAssist.js'
import { addPins, createPin, linkPin, mapIncludeLedgerKey } from '../../lib/diaryPins.js'
import {
  PLACE_ERROR_OVERRIDES, SUGGEST_COPY, alternativeLabel, buildPlaceSuggestPayload, canSuggest, evidenceLabels, expenseCount, findQuoteRange, locationLabel, parseSuggestResponse,
  placeErrorMessage, splitSuggestions, suggestionToPin,
} from '../../lib/diaryPlaceSuggest.js'

const props = defineProps({
  date: { type: String, required: true },
  userId: { type: [String, Number], required: true },
  daySources: { type: Object, required: true },
  hideAmounts: Boolean,
  text: { type: String, default: '' },
  pins: { type: Array, default: () => [] },
  links: { type: Array, default: () => [] },
  canLink: Boolean,
  suggestRequest: { type: Number, default: 0 },
  apply: { type: Function, required: true }, // ({ pins, links }) => ({ ok, message })
})
const emit = defineEmits(['place-on-map', 'search-name', 'ghosts', 'accepted'])
const C = SUGGEST_COPY

const statusState = ref('checking') // checking | ready | unavailable | error
const statusReason = ref(''), canConfigure = ref(false)
const includeLedger = ref(readInclude())
const requesting = ref(false), errorText = ref(''), cancelledNote = ref(false), liveMessage = ref('')
const result = ref(null) // { suggestions, usedLedgerCount, textTruncated }
const hiddenKeys = ref(new Set()), hiddenCount = ref(0), dismissed = ref(new Set()), accepted = ref(new Set())
const choice = ref({}), linkChecks = ref({}), failNote = ref('')
const onlineNow = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
const retryUntil = ref(0), nowTick = ref(Date.now())
const rootEl = ref(null)
let statusSeq = 0, requestSeq = 0, controller = null, timedOut = false, privacyAborted = false, sentLedger = false, requestTimer = null, retryTimer = null, unmounted = false, pendingRun = false

function readInclude() {
  try { return localStorage.getItem(mapIncludeLedgerKey(props.userId)) !== '0' } catch { return true }
}
watch(includeLedger, value => { try { localStorage.setItem(mapIncludeLedgerKey(props.userId), value ? '1' : '0') } catch { /* storage unavailable */ } })

// ---- availability ----
const unavailableText = computed(() => statusReason.value === 'DISABLED' ? ASSIST_COPY.disabled : statusReason.value === 'MISCONFIGURED' ? ASSIST_COPY.misconfigured : ASSIST_COPY.notConnected)
function applyStatus(value) {
  canConfigure.value = value.canConfigure === true
  if (value.available === true) { statusState.value = 'ready'; statusReason.value = '' }
  else { statusState.value = 'unavailable'; statusReason.value = typeof value.reason === 'string' ? value.reason : 'NOT_CONNECTED' }
}
async function loadStatus(force = false) {
  const seq = ++statusSeq
  const cached = statusCache
  if (!force && cached && String(cached.userId) === String(props.userId) && Date.now() - cached.at < ASSIST_STATUS_TTL_MS) { applyStatus(cached.value); settleStatus(); return }
  statusState.value = 'checking'
  try {
    const value = await fetchDiaryAssistStatus()
    if (unmounted || seq !== statusSeq) return
    if (!value || typeof value.available !== 'boolean') throw new Error('Invalid status response')
    statusCache = { userId: props.userId, at: Date.now(), value }
    applyStatus(value)
  } catch { if (!unmounted && seq === statusSeq) { statusState.value = 'error' } }
  if (!unmounted && seq === statusSeq) settleStatus()
}
function settleStatus() {
  const run = pendingRun
  pendingRun = false
  if (run && statusState.value === 'ready') nextRun()
}

// ---- input ----
const ledgerCount = computed(() => expenseCount(props.daySources))
const ledgerSent = computed(() => !props.hideAmounts && includeLedger.value)
const hasInput = computed(() => canSuggest({ text: props.text, includeLedger: includeLedger.value, hideAmounts: props.hideAmounts, ledgerCount: ledgerCount.value }))
const retryRemaining = computed(() => Math.max(0, Math.ceil((retryUntil.value - nowTick.value) / 1000)))
const canRun = computed(() => statusState.value === 'ready' && onlineNow.value && !requesting.value && hasInput.value && retryRemaining.value <= 0)
const sendSummary = computed(() => ledgerSent.value && ledgerCount.value > 0 ? C.sendWithLedger(ledgerCount.value) : C.sendTextOnly)
const buttonLabel = computed(() => requesting.value ? C.busy : result.value ? C.again : C.button)
function startRetryTimer(seconds) {
  clearInterval(retryTimer)
  nowTick.value = Date.now(); retryUntil.value = nowTick.value + seconds * 1000
  retryTimer = setInterval(() => { nowTick.value = Date.now(); if (nowTick.value >= retryUntil.value) { clearInterval(retryTimer); retryTimer = null } }, 1000)
}

// ---- request ----
function nextRun() { if (canRun.value) run() }
async function run() {
  if (!canRun.value) return
  const seq = ++requestSeq
  const payload = buildPlaceSuggestPayload({ text: props.text, includeLedger: includeLedger.value, hideAmounts: props.hideAmounts })
  sentLedger = payload.includeLedger; privacyAborted = false; timedOut = false
  errorText.value = ''; cancelledNote.value = false; failNote.value = ''
  controller = new AbortController()
  const own = controller
  requestTimer = setTimeout(() => { timedOut = true; own.abort() }, ASSIST_CLIENT_TIMEOUT_MS)
  requesting.value = true; liveMessage.value = C.busy
  try {
    const raw = await suggestDiaryPlaces(props.date, payload, { signal: own.signal })
    if (unmounted || seq !== requestSeq) return
    const parsed = parseSuggestResponse(raw)
    if (!parsed) throw new Error('Invalid suggest response')
    const split = splitSuggestions(parsed.suggestions, props.pins)
    result.value = parsed
    hiddenKeys.value = new Set(parsed.suggestions.filter(item => !split.visible.includes(item)).map(item => item.key)); hiddenCount.value = split.hiddenCount
    dismissed.value = new Set(); accepted.value = new Set(); choice.value = {}; linkChecks.value = {}
    liveMessage.value = split.visible.length ? C.foundLive(split.visible.length) : C.none
  } catch (error) {
    if (unmounted || seq !== requestSeq) return
    if (privacyAborted) { errorText.value = C.privacyCancelled; liveMessage.value = C.privacyCancelled; return }
    const info = placeErrorMessage(error, { timedOut })
    if (info.code === 'CANCELLED') { cancelledNote.value = true; liveMessage.value = info.message; return }
    errorText.value = info.message; liveMessage.value = info.message
    if (info.retryAfterSeconds && (error?.status === 429 || info.code === 'DIARY_ASSIST_RATE_LIMITED')) startRetryTimer(info.retryAfterSeconds)
    if (info.code === 'DIARY_ASSIST_DISABLED' || info.code === 'DIARY_ASSIST_NOT_CONNECTED') {
      statusCache = null
      statusReason.value = info.code === 'DIARY_ASSIST_DISABLED' ? 'DISABLED' : 'NOT_CONNECTED'; statusState.value = 'unavailable'
    }
  } finally {
    clearTimeout(requestTimer); requestTimer = null
    if (seq === requestSeq) { requesting.value = false; controller = null }
  }
}
function cancel() { controller?.abort() }
watch(() => props.suggestRequest, value => {
  if (!value) return
  if (statusState.value === 'checking') pendingRun = true
  else nextRun()
})
// Amounts turned on while a ledger-carrying request is in flight: stop it.
watch(() => props.hideAmounts, hidden => { if (hidden && requesting.value && sentLedger) { privacyAborted = true; controller?.abort() } })

// ---- cards ----
const cards = computed(() => (result.value?.suggestions || []).filter(item => !hiddenKeys.value.has(item.key) && !dismissed.value.has(item.key) && !accepted.value.has(item.key)))
const linkAllowed = computed(() => props.canLink && !props.hideAmounts)
const wantsLink = item => linkAllowed.value && Boolean(item.textQuote) && linkChecks.value[item.key] !== false
const altIndex = item => Math.min(choice.value[item.key] ?? 0, Math.max(item.alternatives.length - 1, 0))
const hasSpot = item => Boolean(item.location) || item.alternatives.length > 0
const knownCards = computed(() => cards.value.filter(item => item.location && !item.alternatives.length))
const ghosts = computed(() => cards.value.flatMap(item => {
  const spot = item.location || item.alternatives[altIndex(item)]
  return spot ? [{ key: item.key, lat: spot.lat, lng: spot.lng, label: item.name, kind: 'suggestion' }] : []
}))
watch(ghosts, list => emit('ghosts', list), { immediate: true, deep: true })
const showResultHead = computed(() => Boolean(result.value))
function dismiss(item) { failNote.value = ''; dismissed.value = new Set([...dismissed.value, item.key]) }

// Builds one pin (and, if wanted, its text link) on top of the working copies.
function build(item, working, input) {
  if (!input) return { error: true }
  const pin = createPin(input, working.pins)
  const added = addPins(working.pins, [pin])
  if (!added.ok) return { message: added.message }
  working.pins = added.pins
  let linkFailed = false
  if (wantsLink(item)) {
    const range = findQuoteRange(props.text, item.textQuote, item.textStart)
    const linked = range ? linkPin({ text: props.text, links: working.links, range, pinId: pin.id }) : { error: 'x' }
    if (linked.links) working.links = linked.links; else linkFailed = true
  }
  return { pin, linkFailed }
}
function submit(items, inputs) {
  const working = { pins: props.pins, links: props.links }
  const failed = []
  const done = []
  items.forEach((item, index) => {
    const built = build(item, working, inputs[index])
    if (built.message) { errorText.value = built.message; return }
    if (built.error) return
    done.push(item)
    if (built.linkFailed) failed.push(item)
  })
  if (!done.length) return false
  const outcome = props.apply({ pins: working.pins, links: working.links === props.links ? null : working.links })
  if (!outcome?.ok) { errorText.value = outcome?.message || ''; return false }
  errorText.value = ''
  accepted.value = new Set([...accepted.value, ...done.map(item => item.key)])
  failNote.value = failed.length ? failed.map(item => C.linkFailed(item.textQuote)).join(' ') : ''
  emit('accepted', done.map(item => item.name))
  return true
}
function accept(item) { failNote.value = ''; submit([item], [suggestionToPin(item, { alternativeIndex: altIndex(item) })]) }
function acceptAt(key, center) {
  const item = (result.value?.suggestions || []).find(candidate => candidate.key === key)
  if (!item || !center) return false
  failNote.value = ''
  return submit([item], [suggestionToPin(item, { center })])
}
function acceptAllKnown() {
  const items = knownCards.value
  failNote.value = ''
  submit(items, items.map(item => suggestionToPin(item)))
}
function focusCard(key) {
  const node = rootEl.value?.querySelector(`.diary-suggestion[data-key="${key}"]`)
  node?.scrollIntoView?.({ block: 'nearest' })
  node?.querySelector('button, input')?.focus()
}
function startPlace(item) { failNote.value = ''; emit('place-on-map', { key: item.key, name: item.name }) }
function searchName(item) { failNote.value = ''; emit('search-name', { key: item.key, name: item.name }) }
function cardLinkLabel(item) { return C.linkTo(item.textQuote) }
function setChoice(item, index) { choice.value = { ...choice.value, [item.key]: index } }
function setLinkCheck(item, value) { linkChecks.value = { ...linkChecks.value, [item.key]: value } }
const setOnline = () => { onlineNow.value = navigator.onLine !== false }
defineExpose({ acceptAt, focusCard })

onMounted(() => { loadStatus(); window.addEventListener('online', setOnline); window.addEventListener('offline', setOnline) })
onBeforeUnmount(() => {
  unmounted = true; requestSeq++; controller?.abort(); clearTimeout(requestTimer); clearInterval(retryTimer)
  window.removeEventListener('online', setOnline); window.removeEventListener('offline', setOnline)
})
</script>

<template>
  <div ref="rootEl" class="diary-map__ai-root">
    <div class="diary-suggest__row">
      <slot name="lead" />
      <button type="button" class="diary-suggest__btn diary-suggest__btn--primary" :disabled="!canRun" aria-describedby="diary-suggest-notice" @click="run"><CalendarIcon name="sparkle" :size="16" />{{ buttonLabel }}</button>
      <button v-if="requesting" type="button" class="diary-suggest__btn" @click="cancel">{{ C.cancel }}</button>
      <InfoTip :text="C.notice" />
      <details class="diary-suggest__send">
        <summary class="diary-suggest__summary"><span>{{ C.sendSummary }}</span><span class="diary-suggest__summary-value">{{ sendSummary }}</span></summary>
        <label v-if="!hideAmounts" class="diary-suggest__check"><input v-model="includeLedger" type="checkbox"><span>{{ C.includeLedger(ledgerCount) }}</span></label>
      </details>
    </div>
    <p id="diary-suggest-notice" class="sr-only">{{ C.notice }}</p>
    <slot name="after-row" />
  <div class="diary-map__ai" role="region" aria-labelledby="diary-suggest-title" :aria-busy="requesting ? 'true' : 'false'">
    <h4 id="diary-suggest-title" :class="showResultHead ? 'diary-suggest__title' : 'sr-only'">{{ C.title }}<span v-if="showResultHead && cards.length" class="diary-suggest__count"> · {{ C.found(cards.length) }}</span></h4>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>

    <p v-if="statusState === 'checking'" class="diary-suggest__hint">{{ C.checking }}</p>
    <div v-else-if="statusState === 'unavailable'" class="diary-suggest__warn">
      <CalendarIcon name="warning" :size="16" />
      <div class="diary-suggest__warn-text"><div>{{ unavailableText }}</div><div v-if="canConfigure" class="diary-suggest__hint">{{ ASSIST_COPY.adminHint }}</div><div>{{ C.manualStillWorks }}</div></div>
    </div>
    <div v-else-if="statusState === 'error'" class="diary-suggest__warn">
      <CalendarIcon name="warning" :size="16" />
      <div class="diary-suggest__warn-text"><div>{{ ASSIST_COPY.statusFailed }}</div><button type="button" class="diary-suggest__btn diary-suggest__btn--small" @click="loadStatus(true)">{{ ASSIST_COPY.recheck }}</button></div>
    </div>
    <div v-if="!onlineNow" class="diary-suggest__warn"><CalendarIcon name="warning" :size="16" /><div class="diary-suggest__warn-text">{{ ASSIST_COPY.offline }}</div></div>

    <p v-if="statusState === 'ready' && !hasInput && !requesting" class="diary-suggest__hint">{{ C.noInput }}</p>
    <p v-if="retryRemaining > 0" class="diary-suggest__hint">{{ ASSIST_COPY.retryWait(retryRemaining) }}</p>
    <p v-if="errorText" class="diary-suggest__alert" role="alert">{{ errorText }}</p>
    <p v-if="cancelledNote && !requesting" class="diary-suggest__hint">{{ PLACE_ERROR_OVERRIDES.CANCELLED }}</p>

    <template v-if="result">
      <p v-if="result.textTruncated" class="diary-suggest__hint">{{ C.truncated }}</p>
      <p v-if="hiddenCount > 0" class="diary-suggest__hint">{{ C.hiddenCount(hiddenCount) }}</p>
      <p v-if="!result.suggestions.length" class="diary-suggest__hint">{{ C.none }}</p>
    </template>
    <p v-if="failNote" class="diary-suggest__hint diary-suggest__note" role="status">{{ failNote }}</p>

    <ul v-if="cards.length" class="diary-suggestions">
      <li v-for="item in cards" :key="item.key" class="diary-suggestion" :data-key="item.key">
        <div class="diary-suggestion__top">
          <strong class="diary-suggestion__name">{{ item.name }}</strong>
          <button type="button" class="diary-suggest__btn diary-suggest__btn--icon" :aria-label="`${item.name} ${C.dismiss}`" @click="dismiss(item)"><CalendarIcon name="close" :size="16" /></button>
        </div>
        <p class="diary-suggestion__evidence">{{ evidenceLabels(item, daySources, { hideAmounts }).join(' · ') }}</p>
        <p class="diary-suggestion__where" :data-known="hasSpot(item) ? 'true' : 'false'"><template v-if="!hasSpot(item)">⚠ </template><template v-else-if="item.location"><CalendarIcon name="places" :size="14" /> </template>{{ locationLabel(item) }}</p>
        <fieldset v-if="item.alternatives.length && !item.location" class="diary-suggestion__alts">
          <legend class="sr-only">{{ item.name }} {{ C.locationChoose }}</legend>
          <label v-for="(alt, index) in item.alternatives" :key="index" class="diary-suggest__check"><input type="radio" :name="`diary-suggest-alt-${item.key}`" :checked="altIndex(item) === index" @change="setChoice(item, index)"><span>{{ alternativeLabel(alt) }}</span></label>
        </fieldset>
        <label v-if="linkAllowed && item.textQuote" class="diary-suggest__check"><input type="checkbox" :checked="linkChecks[item.key] !== false" :aria-label="cardLinkLabel(item)" @change="setLinkCheck(item, $event.target.checked)"><span>{{ cardLinkLabel(item) }}</span></label>
        <div class="diary-suggest__actions">
          <button v-if="hasSpot(item)" type="button" class="diary-suggest__btn diary-suggest__btn--primary" :aria-label="`${item.name} ${C.addPin}`" @click="accept(item)">{{ C.addPin }}</button>
          <template v-else>
            <button type="button" class="diary-suggest__btn" :aria-label="`${item.name} ${C.placeOnMap}`" @click="startPlace(item)"><CalendarIcon name="crosshair" :size="14" />{{ C.placeOnMap }}</button>
            <button type="button" class="diary-suggest__btn" :aria-label="`${item.name} ${C.searchByName}`" @click="searchName(item)"><CalendarIcon name="search" :size="14" />{{ C.searchByName }}</button>
          </template>
        </div>
      </li>
    </ul>
    <div v-if="knownCards.length" class="diary-suggest__actions">
      <button type="button" class="diary-suggest__btn" @click="acceptAllKnown">{{ C.addAllKnown(knownCards.length) }}</button>
    </div>
  </div>
  </div>
</template>

<style scoped>
.diary-map__ai-root { display: grid; gap: .5rem; min-width: 0; }
.diary-suggest__row { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; min-width: 0; }
.diary-suggest__row .diary-suggest__send { flex: 1 0 100%; }
.diary-map__ai { display: grid; gap: .5rem; min-width: 0; }
.diary-map__ai p { margin: 0; }
.diary-suggest__title { margin: 0; font-size: .9375rem; line-height: 1.3; }
html body .app-shell .integrated-calendar .diary-suggest__title:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-suggest__hint { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-suggest__hint:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-suggest__summary-value:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-suggestion__evidence:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-suggest__warn { display: flex; gap: .5rem; align-items: flex-start; padding: .5rem .75rem; border-left: 3px solid var(--ic-warning); font-size: .875rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-suggest__warn:not(#ic-diary-boost) { background: var(--ic-warning-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; }
.diary-suggest__warn-text { display: grid; gap: .375rem; justify-items: start; min-width: 0; overflow-wrap: anywhere; }
.diary-suggest__alert { padding: .5rem .75rem; border-left: 3px solid var(--ic-expense); font-size: .875rem; line-height: 1.45; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-suggest__alert:not(#ic-diary-boost) { background: var(--ic-expense-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-suggest__note { padding: .375rem .625rem; border-left: 3px solid var(--ic-accent); }
.diary-suggest__send { display: grid; }
.diary-suggest__summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .25rem .75rem; min-height: 2.75rem; box-sizing: border-box; padding: .25rem .5rem; cursor: pointer; font-size: .875rem; font-weight: 650; }
html body .app-shell .integrated-calendar .diary-suggest__summary:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface) !important; }
.diary-suggest__summary-value { font-weight: 500; font-size: .8125rem; }
.diary-suggest__check { display: flex; align-items: center; gap: .5rem; min-height: 2.75rem; box-sizing: border-box; font-size: .875rem; line-height: 1.4; cursor: pointer; }
.diary-suggest__check input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; cursor: pointer; }
.diary-suggest__check span { overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-suggest__check:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-suggest__check input:not(#ic-diary-boost) { accent-color: var(--ic-accent); box-sizing: border-box; width: 1.25rem !important; height: 1.25rem !important; min-width: 0; min-height: 0; padding: 0; box-shadow: none !important; }
.diary-suggest__actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
html body .app-shell .integrated-calendar .diary-suggest__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .8125rem; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-suggest__btn--icon:not(#ic-diary-boost) { min-width: 2.75rem; padding: 0; border-color: transparent !important; background: transparent !important; }
html body .app-shell .integrated-calendar .diary-suggest__btn--primary:not(#ic-diary-boost) { background: var(--ic-accent) !important; border-color: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; }
html body .app-shell .integrated-calendar .diary-suggest__btn:disabled:not(#ic-diary-boost) { opacity: .6; cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-suggest__btn:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-suggest__summary:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-suggestions { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
.diary-suggestion { display: grid; gap: .25rem; min-width: 0; padding: .5rem .625rem; border: 1px dashed var(--ic-line); }
html body .app-shell .integrated-calendar .diary-suggestion:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .5rem !important; color: var(--ic-text) !important; }
.diary-suggestion__top { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.diary-suggestion__name { min-width: 0; overflow-wrap: anywhere; }
.diary-suggestion__evidence, .diary-suggestion__where { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-suggestion__where[data-known='false']:not(#ic-diary-boost) { color: var(--ic-warning) !important; -webkit-text-fill-color: var(--ic-warning) !important; font-weight: 650; }
.diary-suggestion__alts { display: grid; margin: 0; padding: 0; border: 0; min-width: 0; }
</style>
