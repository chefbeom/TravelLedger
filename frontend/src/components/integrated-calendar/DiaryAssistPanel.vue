<script>
// Status is cached for a minute per user, across panel instances (spec 2.5).
let statusCache = null
</script>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import { fetchDiaryAssistStatus, generateDiaryAssist } from '../../lib/api.js'
import {
  ASSIST_CLIENT_TIMEOUT_MS, ASSIST_COPY, ASSIST_LENGTHS, ASSIST_MODES, ASSIST_NOTICE, ASSIST_STATUS_TTL_MS, ASSIST_TONES, DIARY_ASSIST_LIMITS,
  addKeywordRow, appendDiaryText, assistErrorMessage, assistFieldToErrorKey, assistStorageKey, buildAssistPayload, createAssistForm, diaryAssistItemOptions,
  isAssistStatePristine, moveKeywordRow, parseAssistState, pruneAssistStorage, removeKeywordRow, serializeAssistState, validateAssistForm,
} from '../../lib/diaryAssist.js'

const props = defineProps({
  date: { type: String, required: true },
  userId: { type: [String, Number], required: true },
  daySources: { type: Object, required: true },
  hideAmounts: Boolean,
  editorText: { type: String, default: '' },
  linkCount: { type: Number, default: 0 },
  layout: { type: String, default: 'split' }, // split | step
  blocked: Boolean, // save conflict / recovered draft: nothing may be inserted
  apply: { type: Function, required: true }, // async ({ action, draft }) => ({ ok, message })
})
const emit = defineEmits(['close'])
const C = ASSIST_COPY
const LIMITS = DIARY_ASSIST_LIMITS

const rootEl = ref(null), titleEl = ref(null), draftEl = ref(null)
const storageKey = assistStorageKey(props.userId, props.date)

// ---- restore (this browser only; never while amounts are hidden) ----
function restoreState() {
  if (props.hideAmounts) return null
  try {
    pruneAssistStorage(localStorage, props.userId, Date.now())
    const raw = localStorage.getItem(storageKey)
    if (raw == null) return null
    const parsed = parseAssistState(raw)
    if (!parsed) localStorage.removeItem(storageKey)
    return parsed
  } catch { return null }
}
const restored = restoreState()
const form = ref(restored?.form || createAssistForm())
const draft = ref(restored?.lastDraft || '')
const draftMode = ref(restored?.form.mode || 'NEW')
const storageFailed = ref(false)

// ---- state ----
const statusState = ref('checking') // checking | ready | unavailable | error
const statusReason = ref(''), canConfigure = ref(false)
const generating = ref(false), errorText = ref(''), cancelledNote = ref(false)
const liveMessage = ref(''), moveMessage = ref('')
const showErrors = ref(false), serverErrors = ref({})
const optionsOpen = ref(false)
const onlineNow = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
const retryUntil = ref(0), nowTick = ref(Date.now())
let statusSeq = 0, requestSeq = 0, controller = null, timedOut = false, requestTimer = null, retryTimer = null, persistTimer = null, unmounted = false
let selectionTouched = (restored?.form.selectedItemKeys.length || 0) > 0

// ---- availability ----
const unavailableText = computed(() => statusReason.value === 'DISABLED' ? C.disabled : statusReason.value === 'MISCONFIGURED' ? C.misconfigured : C.notConnected)
function applyStatus(result) {
  canConfigure.value = result.canConfigure === true
  if (result.available === true) { statusState.value = 'ready'; statusReason.value = '' }
  else { statusState.value = 'unavailable'; statusReason.value = typeof result.reason === 'string' ? result.reason : 'NOT_CONNECTED' }
}
async function loadStatus(force = false) {
  const seq = ++statusSeq
  const cached = statusCache
  if (!force && cached && String(cached.userId) === String(props.userId) && Date.now() - cached.at < ASSIST_STATUS_TTL_MS) { applyStatus(cached.value); return }
  statusState.value = 'checking'
  try {
    const result = await fetchDiaryAssistStatus()
    if (unmounted || seq !== statusSeq) return
    if (!result || typeof result.available !== 'boolean') throw new Error('Invalid status response')
    statusCache = { userId: props.userId, at: Date.now(), value: result }
    applyStatus(result)
    if (result.available !== true) liveMessage.value = unavailableText.value
  } catch { if (!unmounted && seq === statusSeq) { statusState.value = 'error'; liveMessage.value = C.statusFailed } }
}

// ---- day items ----
const itemData = computed(() => diaryAssistItemOptions(props.daySources, { hideAmounts: props.hideAmounts, date: props.date }))
const options = computed(() => itemData.value.options)
const selectedSet = computed(() => new Set(form.value.selectedItemKeys))
const hasMoneyItem = computed(() => options.value.some(o => selectedSet.value.has(o.key) && (o.kind === 'LEDGER_ENTRY' || o.kind === 'TRAVEL_RECORD')))
const showAmountToggle = computed(() => !props.hideAmounts && form.value.includeItems && hasMoneyItem.value)
function selectAllItems() { form.value.selectedItemKeys = options.value.map(o => o.key) }
watch(() => form.value.includeItems, on => {
  selectionTouched = false
  if (on && !options.value.some(o => selectedSet.value.has(o.key))) selectAllItems()
  if (!on) form.value.includeAmounts = false
})
function onToggleItem(key, checked) {
  selectionTouched = true
  const set = new Set(form.value.selectedItemKeys)
  if (checked) set.add(key); else set.delete(key)
  form.value.selectedItemKeys = [...set]
  if (!hasMoneyItem.value) form.value.includeAmounts = false
}
// Sources can arrive after the box was ticked: select what appeared, unless the user chose.
watch(() => options.value.map(o => o.key).join('|'), () => {
  if (form.value.includeItems && !selectionTouched && !options.value.some(o => selectedSet.value.has(o.key))) selectAllItems()
})
watch(() => props.hideAmounts, hidden => { if (hidden) form.value.includeAmounts = false })

// ---- form ----
const editorHasText = computed(() => props.editorText.trim() !== '')
const editorEmpty = computed(() => !editorHasText.value && props.linkCount === 0)
const rows = computed(() => form.value.keywords)
const atMaxRows = computed(() => rows.value.length >= LIMITS.maxRows)
const atMinRows = computed(() => rows.value.length <= LIMITS.minRows)
const optionsSummary = computed(() => [ASSIST_MODES, ASSIST_TONES].map((list, i) => list.find(x => x.value === form.value[i ? 'tone' : 'mode'])?.label)
  .concat(ASSIST_LENGTHS.find(x => x.value === form.value.length)?.short).join(' · '))
const errors = computed(() => ({
  ...(showErrors.value ? validateAssistForm(form.value, { editorText: props.editorText }).errors : {}),
  ...serverErrors.value,
}))
const errorId = key => `diary-assist-error-${key.replace(/\./g, '-')}`
const describedBy = key => errors.value[key] ? errorId(key) : undefined
watch(form, () => { serverErrors.value = {} }, { deep: true })

const q = selector => rootEl.value?.querySelector(selector)
function autosize(el) {
  if (!el) return
  el.style.height = 'auto'
  if (el.scrollHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
}
function resizeAll() { rootEl.value?.querySelectorAll('.diary-assist__detail').forEach(autosize) }
async function addRow() {
  if (atMaxRows.value) return
  form.value = addKeywordRow(form.value)
  await nextTick()
  q(`[data-kw="${rows.value.at(-1).id}"]`)?.focus()
}
async function removeRow(index) {
  const next = removeKeywordRow(form.value, index)
  if (next === form.value) return
  form.value = next
  moveMessage.value = C.removed(index + 1)
  await nextTick()
  const target = next.keywords[index] ?? next.keywords[index - 1]
  q(`[data-kw="${target?.id}"]`)?.focus()
}
async function moveRow(index, delta) {
  const row = form.value.keywords[index]
  const next = moveKeywordRow(form.value, index, delta)
  if (next === form.value) return
  form.value = next
  const to = index + delta
  moveMessage.value = C.moved(index + 1, to + 1)
  await nextTick()
  let which = delta < 0 ? 'up' : 'down'
  if (which === 'up' && to === 0) which = 'down'
  if (which === 'down' && to === next.keywords.length - 1) which = 'up'
  q(`[data-move-${which}="${row.id}"]`)?.focus()
}
function composingKey(event) { return event.isComposing || event.keyCode === 229 }
function onKeywordEnter(event, row) {
  if (composingKey(event)) return
  event.preventDefault()
  q(`[data-detail="${row.id}"]`)?.focus()
}
async function onDetailEnter(event, index) {
  if (composingKey(event) || event.shiftKey) return
  event.preventDefault()
  const next = rows.value[index + 1]
  if (next) { q(`[data-kw="${next.id}"]`)?.focus(); return }
  await addRow()
}

// ---- generate ----
const retryRemaining = computed(() => Math.max(0, Math.ceil((retryUntil.value - nowTick.value) / 1000)))
const canGenerate = computed(() => statusState.value === 'ready' && !generating.value && onlineNow.value && retryRemaining.value <= 0)
function startRetryTimer(seconds) {
  clearInterval(retryTimer)
  nowTick.value = Date.now(); retryUntil.value = nowTick.value + seconds * 1000
  retryTimer = setInterval(() => { nowTick.value = Date.now(); if (nowTick.value >= retryUntil.value) { clearInterval(retryTimer); retryTimer = null } }, 1000)
}
async function focusError(key) {
  if (key === 'mode') { optionsOpen.value = true; await nextTick(); q('[data-mode-first]')?.focus(); return }
  const match = /^keywords\.(\d+)\.(text|detail)$/.exec(key)
  const row = match && rows.value[Number(match[1])]
  q(`[data-${match?.[2] === 'detail' ? 'detail' : 'kw'}="${row?.id}"]`)?.focus()
}
async function generate() {
  if (!canGenerate.value) return
  showErrors.value = true
  const check = validateAssistForm(form.value, { editorText: props.editorText })
  if (!check.ok) { await focusError(check.firstErrorKey); return }
  serverErrors.value = {}; errorText.value = ''; cancelledNote.value = false
  const seq = ++requestSeq
  const payload = buildAssistPayload(form.value, { editorText: props.editorText, hideAmounts: props.hideAmounts, options: options.value })
  // Amounts are consented to for one request at a time.
  form.value.includeAmounts = false
  const sentRows = rows.value.flatMap((row, index) => row.text.trim() ? [index] : [])
  controller = new AbortController(); timedOut = false
  const own = controller
  requestTimer = setTimeout(() => { timedOut = true; own.abort() }, ASSIST_CLIENT_TIMEOUT_MS)
  generating.value = true; liveMessage.value = C.draftBusy
  try {
    const result = await generateDiaryAssist(props.date, payload, { signal: own.signal })
    if (unmounted || seq !== requestSeq) return
    if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error('Invalid assist response')
    draft.value = result.text; draftMode.value = payload.mode; showErrors.value = false
    liveMessage.value = C.draftReady
    await nextTick()
    draftEl.value?.scrollIntoView?.({ block: 'nearest' })
  } catch (error) {
    if (unmounted || seq !== requestSeq) return
    const info = assistErrorMessage(error, { timedOut })
    if (info.code === 'CANCELLED') { cancelledNote.value = true; liveMessage.value = info.message; return }
    errorText.value = info.message; liveMessage.value = info.message
    if (info.retryAfterSeconds && (error?.status === 429 || info.code === 'DIARY_ASSIST_RATE_LIMITED')) startRetryTimer(info.retryAfterSeconds)
    if (info.code === 'DIARY_ASSIST_DISABLED' || info.code === 'DIARY_ASSIST_NOT_CONNECTED') {
      statusCache = null
      statusReason.value = info.code === 'DIARY_ASSIST_DISABLED' ? 'DISABLED' : 'NOT_CONNECTED'; statusState.value = 'unavailable'
    }
    if (info.code === 'DIARY_ASSIST_INVALID') {
      const key = assistFieldToErrorKey(info.field, sentRows)
      if (key) { serverErrors.value = { [key]: info.message }; if (key === 'mode') optionsOpen.value = true; await nextTick(); focusError(key) }
    }
  } finally {
    clearTimeout(requestTimer); requestTimer = null
    if (seq === requestSeq) { generating.value = false; controller = null }
  }
}
function cancel() { controller?.abort() }
function discardDraft() { draft.value = ''; errorText.value = ''; liveMessage.value = C.draftDiscarded }

// ---- insert ----
const appendLabel = computed(() => draftMode.value === 'CONTINUE' ? C.appendContinue : C.append)
const appendTooLong = computed(() => Boolean(draft.value) && !editorEmpty.value && appendDiaryText(props.editorText, draft.value) === null)
const canReplace = computed(() => !props.hideAmounts && draftMode.value !== 'CONTINUE')
async function doApply(action) {
  if (props.blocked) { errorText.value = C.blockedByConflict; return }
  errorText.value = ''
  const result = await props.apply({ action, draft: draft.value })
  if (unmounted) return
  if (result?.ok) liveMessage.value = C.applied
  else if (result?.message) errorText.value = result.message
}

// ---- local storage ----
function persistNow() {
  clearTimeout(persistTimer); persistTimer = null
  if (props.hideAmounts) return
  try {
    if (isAssistStatePristine(form.value, draft.value)) localStorage.removeItem(storageKey)
    else localStorage.setItem(storageKey, serializeAssistState(form.value, draft.value))
  } catch { storageFailed.value = true }
}
function schedulePersist() { clearTimeout(persistTimer); persistTimer = setTimeout(persistNow, 300) }
watch([form, draft], schedulePersist, { deep: true })
const setOnline = () => { onlineNow.value = navigator.onLine !== false }

// ---- focus ----
function focusStart() {
  const first = rows.value[0]
  if (first && !first.text) q(`[data-kw="${first.id}"]`)?.focus()
  else titleEl.value?.focus({ preventScroll: true })
}
defineExpose({ focusStart })

onMounted(() => {
  loadStatus(); resizeAll()
  window.addEventListener('pagehide', persistNow); window.addEventListener('online', setOnline); window.addEventListener('offline', setOnline)
})
onBeforeUnmount(() => {
  unmounted = true; requestSeq++; controller?.abort(); clearTimeout(requestTimer); clearInterval(retryTimer)
  persistNow()
  window.removeEventListener('pagehide', persistNow); window.removeEventListener('online', setOnline); window.removeEventListener('offline', setOnline)
})
</script>

<template>
  <div id="diary-assist" ref="rootEl" class="diary-assist" :data-layout="layout" role="region" aria-labelledby="diary-assist-title">
    <div class="diary-assist__head">
      <button v-if="layout === 'step'" type="button" class="diary-assist__btn diary-assist__btn--small" data-modal-back @click="emit('close')"><CalendarIcon name="chevron-left" :size="16" />{{ C.closeStep }}</button>
      <h3 id="diary-assist-title" ref="titleEl" class="diary-assist__title" tabindex="-1">{{ C.title }}</h3>
      <button v-if="layout === 'split'" type="button" class="diary-assist__btn diary-assist__btn--icon" :aria-label="C.closeWide" data-modal-back @click="emit('close')"><CalendarIcon name="close" :size="18" /></button>
    </div>
    <p class="diary-assist__hint">{{ C.intro }}</p>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ moveMessage }}</p>

    <p v-if="statusState === 'checking'" class="diary-assist__hint">{{ C.checking }}</p>
    <div v-else-if="statusState === 'unavailable'" class="diary-assist__warn">
      <CalendarIcon name="warning" :size="16" />
      <div class="diary-assist__warn-text"><div>{{ unavailableText }}</div><div v-if="canConfigure" class="diary-assist__warn-sub">{{ C.adminHint }}</div></div>
    </div>
    <div v-else-if="statusState === 'error'" class="diary-assist__warn">
      <CalendarIcon name="warning" :size="16" />
      <div class="diary-assist__warn-text"><div>{{ C.statusFailed }}</div><button type="button" class="diary-assist__btn diary-assist__btn--small" @click="loadStatus(true)">{{ C.recheck }}</button></div>
    </div>
    <div v-if="!onlineNow" class="diary-assist__warn"><CalendarIcon name="warning" :size="16" /><div class="diary-assist__warn-text">{{ C.offline }}</div></div>

    <ol class="diary-assist__rows" :aria-label="C.keywordListLabel">
      <li v-for="(row, index) in rows" :key="row.id" class="diary-assist__row">
        <span class="diary-assist__num" aria-hidden="true">{{ index + 1 }}</span>
        <div class="diary-assist__fields">
          <label class="sr-only" :for="`diary-assist-kw-${row.id}`">키워드 {{ index + 1 }}</label>
          <input :id="`diary-assist-kw-${row.id}`" v-model="row.text" :data-kw="row.id" type="text" class="diary-assist__input" :maxlength="LIMITS.keywordMax" :placeholder="C.keywordPlaceholder" autocomplete="off"
            :aria-invalid="errors[`keywords.${index}.text`] ? 'true' : undefined" :aria-describedby="describedBy(`keywords.${index}.text`)" @keydown.enter="onKeywordEnter($event, row)">
          <p v-if="errors[`keywords.${index}.text`]" :id="errorId(`keywords.${index}.text`)" class="diary-assist__error">{{ errors[`keywords.${index}.text`] }}</p>
          <label class="sr-only" :for="`diary-assist-detail-${row.id}`">키워드 {{ index + 1 }} 세부 내용</label>
          <textarea :id="`diary-assist-detail-${row.id}`" v-model="row.detail" :data-detail="row.id" rows="1" class="diary-assist__input diary-assist__detail" :maxlength="LIMITS.detailMax" :placeholder="C.detailPlaceholder"
            :aria-invalid="errors[`keywords.${index}.detail`] ? 'true' : undefined" :aria-describedby="describedBy(`keywords.${index}.detail`)" @input="autosize($event.target)" @keydown.enter="onDetailEnter($event, index)" />
          <p v-if="errors[`keywords.${index}.detail`]" :id="errorId(`keywords.${index}.detail`)" class="diary-assist__error">{{ errors[`keywords.${index}.detail`] }}</p>
        </div>
        <div class="diary-assist__tools">
          <button type="button" class="diary-assist__btn diary-assist__btn--icon" :data-move-up="row.id" :aria-label="`키워드 ${index + 1} 위로 이동`" :disabled="index === 0" @click="moveRow(index, -1)"><CalendarIcon name="chevron-up" :size="16" /></button>
          <button type="button" class="diary-assist__btn diary-assist__btn--icon" :data-move-down="row.id" :aria-label="`키워드 ${index + 1} 아래로 이동`" :disabled="index === rows.length - 1" @click="moveRow(index, 1)"><CalendarIcon name="chevron-down" :size="16" /></button>
          <button type="button" class="diary-assist__btn diary-assist__btn--icon" :aria-label="`키워드 ${index + 1} 삭제`" :disabled="atMinRows" :title="atMinRows ? C.rowMinimum : undefined" @click="removeRow(index)"><CalendarIcon name="close" :size="16" /></button>
        </div>
      </li>
    </ol>
    <div class="diary-assist__add">
      <button type="button" class="diary-assist__btn diary-assist__btn--small" :disabled="atMaxRows" aria-describedby="diary-assist-rowcount" @click="addRow"><CalendarIcon name="plus" :size="16" />{{ C.addKeyword }}</button>
      <span id="diary-assist-rowcount" class="diary-assist__count">{{ rows.length }} / {{ LIMITS.maxRows }}</span>
    </div>
    <p v-if="atMaxRows" class="diary-assist__hint">{{ C.rowLimit }}</p>

    <div class="diary-assist__field">
      <label class="diary-assist__label" for="diary-assist-notes">{{ C.notesLabel }}</label>
      <textarea id="diary-assist-notes" v-model="form.notes" rows="2" class="diary-assist__input" :maxlength="LIMITS.notesMax" :placeholder="C.notesPlaceholder" aria-describedby="diary-assist-notes-count" />
      <span id="diary-assist-notes-count" class="diary-assist__count">{{ form.notes.length }} / {{ LIMITS.notesMax.toLocaleString('ko-KR') }}</span>
    </div>

    <details class="diary-assist__options" :open="optionsOpen" @toggle="optionsOpen = $event.target.open">
      <summary class="diary-assist__summary"><span>{{ C.optionsSummary }}</span><span class="diary-assist__summary-value">{{ optionsSummary }}</span></summary>
      <div class="diary-assist__option-body">
        <div role="radiogroup" :aria-label="C.modeLabel" class="diary-assist__radios">
          <label v-for="(item, i) in ASSIST_MODES" :key="item.value" class="diary-assist__check">
            <input v-model="form.mode" type="radio" name="diary-assist-mode" :value="item.value" :disabled="item.value === 'CONTINUE' && !editorHasText" :data-mode-first="i === 0 ? '' : undefined"
              :aria-describedby="describedBy('mode')"><span>{{ item.label }}</span>
          </label>
        </div>
        <p v-if="errors.mode" :id="errorId('mode')" class="diary-assist__error">{{ errors.mode }}</p>
        <div class="diary-assist__selects">
          <div class="diary-assist__field"><label class="diary-assist__label" for="diary-assist-tone">{{ C.toneLabel }}</label>
            <select id="diary-assist-tone" v-model="form.tone" class="diary-assist__input"><option v-for="item in ASSIST_TONES" :key="item.value" :value="item.value">{{ item.label }}</option></select></div>
          <div class="diary-assist__field"><label class="diary-assist__label" for="diary-assist-length">{{ C.lengthLabel }}</label>
            <select id="diary-assist-length" v-model="form.length" class="diary-assist__input"><option v-for="item in ASSIST_LENGTHS" :key="item.value" :value="item.value">{{ item.label }}</option></select></div>
        </div>
      </div>
    </details>

    <template v-if="!hideAmounts">
      <label class="diary-assist__check"><input v-model="form.includeItems" type="checkbox"><span>{{ C.includeItems(options.length) }}</span></label>
      <div v-if="form.includeItems" class="diary-assist__items">
        <p v-if="!itemData.sourcesReady" class="diary-assist__hint">{{ C.itemsLoading }}</p>
        <p v-if="itemData.sourcesReady && !options.length" class="diary-assist__hint">{{ C.itemsEmpty }}</p>
        <label v-for="option in options" :key="option.key" class="diary-assist__check"><input type="checkbox" :checked="selectedSet.has(option.key)" @change="onToggleItem(option.key, $event.target.checked)"><span>{{ option.label }}</span></label>
        <p v-if="itemData.truncated" class="diary-assist__hint">{{ C.itemsTruncated }}</p>
        <label v-if="showAmountToggle" class="diary-assist__check"><input v-model="form.includeAmounts" type="checkbox"><span>{{ C.includeAmounts }}</span></label>
      </div>
    </template>
    <div v-if="editorHasText" class="diary-assist__existing">
      <label class="diary-assist__check"><input type="checkbox" :checked="form.mode === 'CONTINUE' || form.includeExistingText" :disabled="form.mode === 'CONTINUE'" @change="form.includeExistingText = $event.target.checked"><span>{{ C.includeExisting }}</span></label>
      <p v-if="form.mode === 'CONTINUE'" class="diary-assist__hint">{{ C.continueNeedsText }}</p>
    </div>

    <p id="diary-assist-notice" class="diary-assist__hint">{{ ASSIST_NOTICE }}</p>
    <div class="diary-assist__actions">
      <button type="button" class="diary-assist__btn diary-assist__btn--primary" :disabled="!canGenerate" aria-describedby="diary-assist-notice" @click="generate">{{ generating ? C.generating : draft ? C.regenerate : C.generate }}</button>
      <button v-if="generating" type="button" class="diary-assist__btn" @click="cancel">{{ C.cancel }}</button>
      <span v-if="retryRemaining > 0" class="diary-assist__count">{{ C.retryWait(retryRemaining) }}</span>
    </div>
    <p v-if="errorText" class="diary-assist__alert" role="alert">{{ errorText }}</p>
    <p v-if="cancelledNote && !generating" class="diary-assist__hint">{{ C.cancelled }}</p>
    <p v-if="storageFailed" class="diary-assist__hint">{{ C.storageFailed }}</p>

    <div v-if="draft || generating" class="diary-assist__draft-wrap">
      <div class="diary-assist__draft-head"><span class="diary-assist__label">{{ C.draftLabel }}</span><span v-if="draft" class="diary-assist__count">{{ C.draftCount(Array.from(draft).length) }}</span></div>
      <div ref="draftEl" class="diary-assist__draft" role="region" :aria-label="C.draftLabel" tabindex="0" :aria-busy="generating ? 'true' : 'false'" :data-stale="generating && draft ? 'true' : undefined">{{ draft || C.draftBusy }}</div>
      <template v-if="draft">
        <p v-if="blocked" class="diary-assist__hint">{{ C.blockedByConflict }}</p>
        <p v-else-if="appendTooLong" class="diary-assist__hint">{{ C.appendTooLong }}</p>
        <div class="diary-assist__actions">
          <button v-if="editorEmpty" type="button" class="diary-assist__btn diary-assist__btn--primary" :disabled="blocked || generating" @click="doApply('insert')">{{ C.insert }}</button>
          <template v-else>
            <button type="button" class="diary-assist__btn diary-assist__btn--primary" :disabled="blocked || generating || appendTooLong" @click="doApply('append')">{{ appendLabel }}</button>
            <button v-if="canReplace" type="button" class="diary-assist__btn" :disabled="blocked || generating" @click="doApply('replace')">{{ C.replace }}</button>
          </template>
          <button type="button" class="diary-assist__btn" :disabled="generating" @click="discardDraft">{{ C.discard }}</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.diary-assist { container-type: inline-size; container-name: diary-assist; display: flex; flex-direction: column; gap: .625rem; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: .75rem 1rem 1rem; color: var(--ic-text); }
.diary-assist[data-layout='split'] { border-left: 1px solid var(--ic-grid-line); }
.diary-assist p { margin: 0; }
.diary-assist__head { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.diary-assist__head .diary-assist__btn--icon:last-child { margin-left: auto; }
.diary-assist__title { margin: 0; min-width: 0; flex: 1 1 auto; font-size: 1rem; line-height: 1.3; }
html body .app-shell .integrated-calendar .diary-assist__title:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-assist__hint, .diary-assist__count, .diary-assist__warn-sub { font-size: .8125rem; line-height: 1.5; }
html body .app-shell .integrated-calendar .diary-assist__hint:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-assist__count:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-assist__warn-sub:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-assist__count { font-variant-numeric: tabular-nums; }
.diary-assist__label { font-size: .875rem; font-weight: 650; }
html body .app-shell .integrated-calendar .diary-assist__label:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }

.diary-assist__warn { display: flex; gap: .5rem; align-items: flex-start; padding: .5rem .75rem; border-left: 3px solid var(--ic-warning); font-size: .875rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-assist__warn:not(#ic-diary-boost) { background: var(--ic-warning-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; }
.diary-assist__warn-text { display: grid; gap: .375rem; justify-items: start; min-width: 0; overflow-wrap: anywhere; }
.diary-assist__alert { padding: .5rem .75rem; border-left: 3px solid var(--ic-expense); font-size: .875rem; line-height: 1.45; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-assist__alert:not(#ic-diary-boost) { background: var(--ic-expense-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-assist__error { font-size: .8125rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-assist__error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }

.diary-assist__rows { display: grid; gap: .625rem; margin: 0; padding: 0; list-style: none; }
.diary-assist__row { display: grid; grid-template-columns: 1.5rem minmax(0, 1fr) auto; gap: .375rem .5rem; align-items: start; }
.diary-assist__num { padding-top: .75rem; font-size: .8125rem; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; }
html body .app-shell .integrated-calendar .diary-assist__num:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-assist__fields { display: grid; gap: .375rem; min-width: 0; }
.diary-assist__tools { display: flex; gap: .125rem; }
@container diary-assist (max-width: 23.9rem) {
  .diary-assist__row { grid-template-columns: 1.5rem minmax(0, 1fr); }
  .diary-assist__tools { grid-column: 2; }
}
.diary-assist__add { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.diary-assist__field { display: grid; gap: .25rem; min-width: 0; }
.diary-assist__selects { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: .5rem; }
.diary-assist__options { display: grid; }
.diary-assist__summary { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .25rem .75rem; min-height: 2.75rem; box-sizing: border-box; padding: .25rem .5rem; cursor: pointer; font-size: .875rem; font-weight: 650; }
html body .app-shell .integrated-calendar .diary-assist__summary:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface) !important; }
.diary-assist__summary-value { font-weight: 500; font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary-assist__summary-value:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-assist__option-body { display: grid; gap: .5rem; padding: .5rem .25rem 0; }
.diary-assist__radios { display: flex; flex-wrap: wrap; gap: .25rem 1rem; }
.diary-assist__items, .diary-assist__existing { display: grid; gap: .125rem; padding-left: .25rem; }
.diary-assist__check { display: flex; align-items: center; gap: .5rem; min-height: 2.75rem; box-sizing: border-box; font-size: .875rem; line-height: 1.4; cursor: pointer; }
.diary-assist__check input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; cursor: pointer; }
.diary-assist__check input:disabled { cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-assist__check:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-assist__check input:not(#ic-diary-boost) { accent-color: var(--ic-accent); box-sizing: border-box; width: 1.25rem !important; height: 1.25rem !important; min-width: 0; min-height: 0; padding: 0; box-shadow: none !important; }
html body .app-shell .integrated-calendar .diary-assist__check input:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-assist__check span { overflow-wrap: anywhere; }

html body .app-shell .integrated-calendar .diary-assist__input:not(#ic-diary-boost) {
  box-sizing: border-box; width: 100%; min-height: 2.75rem; margin: 0; padding: .5rem .625rem; font: inherit; font-size: .9375rem; line-height: 1.5;
  background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
html body .app-shell .integrated-calendar textarea.diary-assist__input:not(#ic-diary-boost) { resize: none; display: block; }
html body .app-shell .integrated-calendar .diary-assist__detail:not(#ic-diary-boost) { max-height: 8rem; overflow-y: auto; }
html body .app-shell .integrated-calendar .diary-assist__input[aria-invalid='true']:not(#ic-diary-boost) { border-color: var(--ic-expense) !important; }
html body .app-shell .integrated-calendar .diary-assist__input:not(#ic-diary-boost)::placeholder { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; opacity: 1; }
html body .app-shell .integrated-calendar .diary-assist__input:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-assist__btn:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-assist__summary:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-assist__draft:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }

html body .app-shell .integrated-calendar .diary-assist__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .875rem; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-assist__btn--small:not(#ic-diary-boost) { font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary-assist__btn--icon:not(#ic-diary-boost) { min-width: 2.75rem; padding: 0; border-color: transparent !important; background: transparent !important; }
html body .app-shell .integrated-calendar .diary-assist__btn--primary:not(#ic-diary-boost) {
  background: var(--ic-accent) !important; border-color: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important;
}
html body .app-shell .integrated-calendar .diary-assist__btn:disabled:not(#ic-diary-boost) { opacity: .6; cursor: not-allowed; }
.diary-assist__actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.diary-assist__draft-wrap { display: grid; gap: .5rem; }
.diary-assist__draft-head { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
.diary-assist__draft { box-sizing: border-box; max-height: 16rem; overflow: auto; padding: .625rem .75rem; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .9375rem; line-height: 1.7; }
html body .app-shell .integrated-calendar .diary-assist__draft:not(#ic-diary-boost) { background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-assist__draft[data-stale] { opacity: .6; }
@container diary-assist (max-width: 23.9rem) { .diary-assist__draft { max-height: 14rem; } }
</style>
