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

const rootEl = ref(null), titleEl = ref(null)
const frameEl = ref(null), scrollEl = ref(null), draftWrapEl = ref(null)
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
const unavailableTones = ref([])
const generating = ref(false), errorText = ref(''), cancelledNote = ref(false)
const liveMessage = ref(''), moveMessage = ref('')
const showErrors = ref(false), serverErrors = ref({})
const optionsOpen = ref(false)
const keywordsOpen = ref((restored?.form.keywords.length || 0) > 0) // saved keywords are shown right away
const onlineNow = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
const retryUntil = ref(0), nowTick = ref(Date.now())
let statusSeq = 0, requestSeq = 0, controller = null, timedOut = false, requestTimer = null, retryTimer = null, persistTimer = null, unmounted = false
let resizeObserver = null, lastWidth = 0
let selectionTouched = (restored?.form.selectedItemKeys.length || 0) > 0

// ---- availability ----
const unavailableText = computed(() => statusReason.value === 'DISABLED' ? C.disabled : statusReason.value === 'MISCONFIGURED' ? C.misconfigured : C.notConnected)
function applyStatus(result) {
  canConfigure.value = result.canConfigure === true
  unavailableTones.value = Array.isArray(result.unavailableTones) ? result.unavailableTones.filter(tone => typeof tone === 'string') : []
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
const toneLabel = computed(() => ASSIST_TONES.find(item => item.value === form.value.tone)?.label || '')
const toneBlocked = computed(() => statusState.value === 'ready' && unavailableTones.value.includes(form.value.tone))
const toneBlockedText = computed(() => C.toneUnavailable(toneLabel.value))
watch(toneBlocked, blocked => { if (blocked) liveMessage.value = toneBlockedText.value })
watch(() => form.value.tone, () => { errorText.value = '' })
const filledKeywords = computed(() => rows.value.filter(row => row.text.trim()).length)
const keywordsSummaryValue = computed(() => filledKeywords.value ? C.keywordsCount(filledKeywords.value) : C.keywordsEmpty)
const optionsSummary = computed(() => [ASSIST_MODES.find(x => x.value === form.value.mode)?.label, ASSIST_LENGTHS.find(x => x.value === form.value.length)?.short].join(' · '))
const errors = computed(() => ({
  ...(showErrors.value ? validateAssistForm(form.value, { editorText: props.editorText }).errors : {}),
  ...serverErrors.value,
}))
const errorId = key => `diary-assist-error-${key.replace(/\./g, '-')}`
const describedBy = key => errors.value[key] ? errorId(key) : undefined
watch(form, () => { serverErrors.value = {} }, { deep: true })

const q = selector => rootEl.value?.querySelector(selector)
// Measuring shrinks the field for a moment, which would move whatever is scrolled around it.
function autosize(el) {
  if (!el) return
  const boxes = [frameEl.value, scrollEl.value].map(box => [box, box?.scrollTop])
  el.style.height = 'auto'
  if (el.scrollHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  for (const [box, top] of boxes) if (box) box.scrollTop = top
}
function resizeAll() { rootEl.value?.querySelectorAll('[data-autosize]').forEach(autosize) }
async function onKeywordsToggle(event) {
  keywordsOpen.value = event.target.open
  if (!event.target.open) return
  if (!rows.value.length) await addRow() // an empty section starts with one row, focused
  else { await nextTick(); resizeAll() }
}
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
  q(target ? `[data-kw="${target.id}"]` : '[data-add-row]')?.focus()
}
async function moveRowUp(index) {
  const row = form.value.keywords[index]
  const next = moveKeywordRow(form.value, index, -1)
  if (next === form.value) return
  form.value = next
  const to = index - 1
  moveMessage.value = C.moved(index + 1, to + 1)
  await nextTick()
  q(to ? `[data-move-up="${row.id}"]` : `[data-kw="${row.id}"]`)?.focus()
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
const canGenerate = computed(() => statusState.value === 'ready' && !toneBlocked.value && !generating.value && onlineNow.value && retryRemaining.value <= 0)
function startRetryTimer(seconds) {
  clearInterval(retryTimer)
  nowTick.value = Date.now(); retryUntil.value = nowTick.value + seconds * 1000
  retryTimer = setInterval(() => { nowTick.value = Date.now(); if (nowTick.value >= retryUntil.value) { clearInterval(retryTimer); retryTimer = null } }, 1000)
}
async function focusError(key) {
  if (key === 'notes') { await nextTick(); q('#diary-assist-notes')?.focus(); return }
  if (key === 'mode') { optionsOpen.value = true; await nextTick(); q('[data-mode-first]')?.focus(); return }
  const match = /^keywords\.(\d+)\.(text|detail)$/.exec(key)
  const row = match && rows.value[Number(match[1])]
  if (!row) return
  keywordsOpen.value = true
  await nextTick()
  q(`[data-${match[2] === 'detail' ? 'detail' : 'kw'}="${row.id}"]`)?.focus()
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
    draftWrapEl.value?.scrollIntoView?.({ block: 'start' })
  } catch (error) {
    if (unmounted || seq !== requestSeq) return
    const info = assistErrorMessage(error, { timedOut })
    if (info.code === 'CANCELLED') { cancelledNote.value = true; liveMessage.value = info.message; return }
    errorText.value = info.message; liveMessage.value = info.message
    if (info.retryAfterSeconds && (error?.status === 429 || info.code === 'DIARY_ASSIST_RATE_LIMITED')) startRetryTimer(info.retryAfterSeconds)
    if (info.code === 'DIARY_ASSIST_NOT_CONNECTED' && info.field === 'tone') {
      statusCache = null // the chosen tone alone is refused; the rest of the panel stays usable
      if (!unavailableTones.value.includes(payload.tone)) unavailableTones.value = [...unavailableTones.value, payload.tone]
    } else if (info.code === 'DIARY_ASSIST_DISABLED' || info.code === 'DIARY_ASSIST_NOT_CONNECTED') {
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
  resizeAll()
  if (!form.value.notes) q('#diary-assist-notes')?.focus()
  else titleEl.value?.focus({ preventScroll: true })
}
defineExpose({ focusStart })

onMounted(() => {
  loadStatus(); resizeAll()
  // The panel is hidden with v-show: measure again once it has a width, also when that width changed.
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width
      if (width === lastWidth) return
      lastWidth = width
      if (width) resizeAll()
    })
    resizeObserver.observe(rootEl.value)
  }
  window.addEventListener('pagehide', persistNow); window.addEventListener('online', setOnline); window.addEventListener('offline', setOnline)
})
onBeforeUnmount(() => {
  unmounted = true; requestSeq++; controller?.abort(); clearTimeout(requestTimer); clearInterval(retryTimer); resizeObserver?.disconnect()
  persistNow()
  window.removeEventListener('pagehide', persistNow); window.removeEventListener('online', setOnline); window.removeEventListener('offline', setOnline)
})
</script>

<template>
  <div id="diary-assist" ref="rootEl" class="diary-assist" :data-layout="layout" role="region" aria-labelledby="diary-assist-title">
    <div ref="frameEl" class="diary-assist__frame">
      <div class="diary-assist__head">
        <button v-if="layout === 'step'" type="button" class="diary-assist__btn diary-assist__btn--small" data-modal-back @click="emit('close')"><CalendarIcon name="chevron-left" :size="16" />{{ C.closeStep }}</button>
        <h3 id="diary-assist-title" ref="titleEl" class="diary-assist__title" tabindex="-1">{{ C.title }}</h3>
        <button v-if="layout === 'split'" type="button" class="diary-assist__btn diary-assist__btn--icon" :aria-label="C.closeWide" data-modal-back @click="emit('close')"><CalendarIcon name="close" :size="18" /></button>
      </div>
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveMessage }}</p>
      <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ moveMessage }}</p>

      <div ref="scrollEl" class="diary-assist__scroll">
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

        <div class="diary-assist__field">
          <div class="diary-assist__label-row">
            <label class="diary-assist__label" for="diary-assist-notes">{{ C.notesLabel }}</label>
            <span id="diary-assist-notes-count" class="diary-assist__count">{{ form.notes.length.toLocaleString('ko-KR') }} / {{ LIMITS.notesMax.toLocaleString('ko-KR') }}</span>
          </div>
          <p id="diary-assist-notes-hint" class="diary-assist__hint">{{ C.notesHint }}</p>
          <textarea id="diary-assist-notes" v-model="form.notes" data-autosize rows="6" class="diary-assist__input diary-assist__memo"
            :maxlength="LIMITS.notesMax" :placeholder="C.notesPlaceholder" :aria-invalid="errors.notes ? 'true' : undefined"
            :aria-describedby="[errors.notes && errorId('notes'), 'diary-assist-notes-hint', 'diary-assist-notes-count'].filter(Boolean).join(' ')"
            @input="autosize($event.target)" />
          <p v-if="errors.notes" :id="errorId('notes')" class="diary-assist__error">{{ errors.notes }}</p>
        </div>

        <div class="diary-assist__field">
          <span id="diary-assist-tone-label" class="diary-assist__label">{{ C.toneLabel }}</span>
          <div role="radiogroup" aria-labelledby="diary-assist-tone-label" :aria-describedby="toneBlocked ? 'diary-assist-tone-note' : undefined" class="diary-assist__tones">
            <label v-for="item in ASSIST_TONES" :key="item.value" class="diary-assist__tone">
              <input v-model="form.tone" type="radio" name="diary-assist-tone" :value="item.value" class="diary-assist__tone-input"><span class="diary-assist__tone-text">{{ item.label }}</span>
            </label>
          </div>
          <div v-if="toneBlocked" id="diary-assist-tone-note" class="diary-assist__warn">
            <CalendarIcon name="warning" :size="16" />
            <div class="diary-assist__warn-text"><div>{{ toneBlockedText }}</div><div v-if="canConfigure" class="diary-assist__warn-sub">{{ C.toneAdminHint }}</div></div>
          </div>
        </div>

        <details class="diary-assist__fold diary-assist__keywords" :open="keywordsOpen" @toggle="onKeywordsToggle">
          <summary class="diary-assist__summary"><span>{{ C.keywordsSummary }}</span><span class="diary-assist__summary-value">{{ keywordsSummaryValue }}</span><CalendarIcon name="chevron-down" :size="16" class="diary-assist__summary-icon" /></summary>
          <div class="diary-assist__fold-body">
            <ol class="diary-assist__rows" :aria-label="C.keywordListLabel">
              <li v-for="(row, index) in rows" :key="row.id" class="diary-assist__row">
                <span class="diary-assist__num" aria-hidden="true">{{ index + 1 }}</span>
                <div class="diary-assist__fields">
                  <label class="sr-only" :for="`diary-assist-kw-${row.id}`">키워드 {{ index + 1 }}</label>
                  <input :id="`diary-assist-kw-${row.id}`" v-model="row.text" :data-kw="row.id" type="text" class="diary-assist__input" :maxlength="LIMITS.keywordMax" :placeholder="C.keywordPlaceholder" autocomplete="off"
                    :aria-invalid="errors[`keywords.${index}.text`] ? 'true' : undefined" :aria-describedby="describedBy(`keywords.${index}.text`)" @keydown.enter="onKeywordEnter($event, row)">
                  <p v-if="errors[`keywords.${index}.text`]" :id="errorId(`keywords.${index}.text`)" class="diary-assist__error">{{ errors[`keywords.${index}.text`] }}</p>
                </div>
                <div class="diary-assist__tools">
                  <button type="button" class="diary-assist__btn diary-assist__btn--icon" :data-move-up="row.id" :aria-label="`키워드 ${index + 1} 위로 이동`" :disabled="index === 0" @click="moveRowUp(index)"><CalendarIcon name="chevron-up" :size="16" /></button>
                  <button type="button" class="diary-assist__btn diary-assist__btn--icon" :aria-label="`키워드 ${index + 1} 삭제`" @click="removeRow(index)"><CalendarIcon name="close" :size="16" /></button>
                </div>
                <div class="diary-assist__fields diary-assist__fields--detail">
                  <label class="sr-only" :for="`diary-assist-detail-${row.id}`">키워드 {{ index + 1 }} 세부 내용</label>
                  <textarea :id="`diary-assist-detail-${row.id}`" v-model="row.detail" :data-detail="row.id" data-autosize rows="1" class="diary-assist__input diary-assist__detail" :maxlength="LIMITS.detailMax" :placeholder="C.detailPlaceholder"
                    :aria-invalid="errors[`keywords.${index}.detail`] ? 'true' : undefined" :aria-describedby="describedBy(`keywords.${index}.detail`)" @input="autosize($event.target)" @keydown.enter="onDetailEnter($event, index)" />
                  <p v-if="errors[`keywords.${index}.detail`]" :id="errorId(`keywords.${index}.detail`)" class="diary-assist__error">{{ errors[`keywords.${index}.detail`] }}</p>
                </div>
              </li>
            </ol>
            <div class="diary-assist__add">
              <button type="button" class="diary-assist__btn diary-assist__btn--small" data-add-row :disabled="atMaxRows" aria-describedby="diary-assist-rowcount" @click="addRow"><CalendarIcon name="plus" :size="16" />{{ C.addKeyword }}</button>
              <span id="diary-assist-rowcount" class="diary-assist__count">{{ rows.length }} / {{ LIMITS.maxRows }}</span>
            </div>
            <p v-if="atMaxRows" class="diary-assist__hint">{{ C.rowLimit }}</p>
          </div>
        </details>

        <details class="diary-assist__fold diary-assist__options" :open="optionsOpen" @toggle="optionsOpen = $event.target.open">
          <summary class="diary-assist__summary"><span>{{ C.optionsSummary }}</span><span class="diary-assist__summary-value">{{ optionsSummary }}</span><CalendarIcon name="chevron-down" :size="16" class="diary-assist__summary-icon" /></summary>
          <div class="diary-assist__fold-body">
            <div role="radiogroup" :aria-label="C.modeLabel" class="diary-assist__radios">
              <label v-for="(item, i) in ASSIST_MODES" :key="item.value" class="diary-assist__check">
                <input v-model="form.mode" type="radio" name="diary-assist-mode" :value="item.value" :disabled="item.value === 'CONTINUE' && !editorHasText" :data-mode-first="i === 0 ? '' : undefined"
                  :aria-describedby="describedBy('mode')"><span>{{ item.label }}</span>
              </label>
            </div>
            <p v-if="errors.mode" :id="errorId('mode')" class="diary-assist__error">{{ errors.mode }}</p>
            <div class="diary-assist__field"><label class="diary-assist__label" for="diary-assist-length">{{ C.lengthLabel }}</label>
              <select id="diary-assist-length" v-model="form.length" class="diary-assist__input"><option v-for="item in ASSIST_LENGTHS" :key="item.value" :value="item.value">{{ item.label }}</option></select></div>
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

        <p class="diary-assist__hint">{{ C.keepNotice }}</p>
        <p v-if="storageFailed" class="diary-assist__hint">{{ C.storageFailed }}</p>

        <div v-if="draft || generating" ref="draftWrapEl" class="diary-assist__draft-wrap">
          <div class="diary-assist__draft-head"><span class="diary-assist__label">{{ C.draftLabel }}</span><span v-if="draft" class="diary-assist__count">{{ C.draftCount(Array.from(draft).length) }}</span></div>
          <div class="diary-assist__draft" role="region" :aria-label="C.draftLabel" tabindex="0" :aria-busy="generating ? 'true' : 'false'" :data-stale="generating && draft ? 'true' : undefined">{{ draft || C.draftBusy }}</div>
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

      <div class="diary-assist__foot">
        <p v-if="errorText" class="diary-assist__alert" role="alert">{{ errorText }}</p>
        <p v-if="cancelledNote && !generating" class="diary-assist__hint">{{ C.cancelled }}</p>
        <p id="diary-assist-notice" class="diary-assist__hint">{{ ASSIST_NOTICE }}</p>
        <div class="diary-assist__actions">
          <button type="button" class="diary-assist__btn diary-assist__btn--primary" :disabled="!canGenerate" aria-describedby="diary-assist-notice" @click="generate">{{ generating ? C.generating : draft ? C.regenerate : C.generate }}</button>
          <button v-if="generating" type="button" class="diary-assist__btn" @click="cancel">{{ C.cancel }}</button>
          <span v-if="retryRemaining > 0" class="diary-assist__count">{{ C.retryWait(retryRemaining) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Three parts: fixed head, scrolling middle, fixed foot. The root never scrolls, so the generate button stays in view. */
.diary-assist { container: diary-assist / size; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); min-width: 0; min-height: 0; color: var(--ic-text); }
.diary-assist[data-layout='split'] { border-left: 1px solid var(--ic-grid-line); }
.diary-assist p { margin: 0; }
.diary-assist__frame { position: relative; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
/* position: relative keeps the screen-reader-only labels inside the area that scrolls. */
.diary-assist__scroll { position: relative; flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; scrollbar-gutter: stable; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: .75rem; padding: .25rem 1rem 1rem; }
.diary-assist__foot { flex: none; display: grid; grid-template-columns: minmax(0, 1fr); gap: .5rem; padding: .625rem 1rem .75rem; border-top: 1px solid var(--ic-grid-line); }
.diary-assist__foot .diary-assist__btn--primary { flex: 1 1 10rem; }
.diary-assist__head { flex: none; display: flex; align-items: center; gap: .5rem; min-width: 0; padding: .5rem 1rem .25rem; }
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

.diary-assist__rows { display: grid; grid-template-columns: minmax(0, 1fr); gap: .625rem; margin: 0; padding: 0; list-style: none; }
.diary-assist__row { display: grid; grid-template-columns: 1.25rem minmax(0, 1fr) auto; gap: .375rem; align-items: start; }
.diary-assist__num { padding-top: .75rem; font-size: .8125rem; font-weight: 700; text-align: center; font-variant-numeric: tabular-nums; }
html body .app-shell .integrated-calendar .diary-assist__num:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-assist__fields { display: grid; grid-template-columns: minmax(0, 1fr); gap: .375rem; min-width: 0; }
.diary-assist__fields--detail { grid-column: 2 / -1; }
.diary-assist__tools { display: flex; gap: .125rem; }
.diary-assist__add { display: flex; align-items: center; justify-content: space-between; gap: .5rem; }
.diary-assist__field { display: grid; grid-template-columns: minmax(0, 1fr); gap: .25rem; min-width: 0; }
.diary-assist__label-row { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
/* Keeps the hint clear of the memo focus ring. */
.diary-assist #diary-assist-notes-hint { margin-bottom: .25rem; }

.diary-assist__tones { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .375rem; }
.diary-assist__tone { position: relative; display: grid; cursor: pointer; }
/* The radio covers its label invisibly; the boost selectors beat the global input styles. */
html body .app-shell .integrated-calendar .diary-assist__tone-input:not(#ic-diary-boost) { position: absolute; inset: 0; width: 100% !important; height: 100% !important; min-height: 0; margin: 0; opacity: 0; cursor: pointer; }
html body .app-shell .integrated-calendar .diary-assist__tone-text:not(#ic-diary-boost) {
  display: flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 2.75rem; padding: .25rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font-size: .875rem; font-weight: 600; white-space: nowrap;
}
html body .app-shell .integrated-calendar .diary-assist__tone-input:checked + .diary-assist__tone-text:not(#ic-diary-boost) { border: 2px solid var(--ic-accent) !important; background: var(--ic-accent-soft) !important; font-weight: 800; }
html body .app-shell .integrated-calendar .diary-assist__tone-input:focus-visible + .diary-assist__tone-text:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }

.diary-assist__fold { display: grid; grid-template-columns: minmax(0, 1fr); min-width: 0; }
.diary-assist__fold-body { display: grid; grid-template-columns: minmax(0, 1fr); gap: .625rem; padding-top: .625rem; }
.diary-assist__summary { display: flex; align-items: center; gap: .25rem .75rem; min-height: 2.75rem; box-sizing: border-box; padding: .25rem .5rem; cursor: pointer; font-size: .875rem; font-weight: 650; }
.diary-assist__summary > span:first-child { flex: none; }
.diary-assist__summary-icon { flex: none; }
.diary-assist__fold[open] > .diary-assist__summary .diary-assist__summary-icon { transform: rotate(180deg); }
html body .app-shell .integrated-calendar .diary-assist__summary:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; background: var(--ic-surface) !important; }
.diary-assist__summary-value { min-width: 0; margin-left: auto; text-align: right; font-weight: 500; font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary-assist__summary-value:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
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
/* The memo is the main input: tall from the start, grows with the text, then scrolls inside. 1rem keeps iOS from zooming. */
html body .app-shell .integrated-calendar textarea.diary-assist__memo:not(#ic-diary-boost) { min-height: clamp(11rem, 34cqh, 16rem); max-height: max(11rem, 52cqh); padding: .75rem; overflow-y: auto; font-size: 1rem; line-height: 1.65; }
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
html body .app-shell .integrated-calendar .diary-assist__btn:disabled:not(#ic-diary-boost) { opacity: .6 !important; cursor: not-allowed; }
.diary-assist__actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.diary-assist__draft-wrap { display: grid; gap: .5rem; }
.diary-assist__draft-head { display: flex; align-items: baseline; justify-content: space-between; gap: .5rem; }
.diary-assist__draft { box-sizing: border-box; max-height: max(12rem, 55cqh); overflow: auto; padding: .625rem .75rem; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .9375rem; line-height: 1.7; }
html body .app-shell .integrated-calendar .diary-assist__draft:not(#ic-diary-boost) { background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
.diary-assist__draft[data-stale] { opacity: .6; }
@container diary-assist (max-width: 21rem) { .diary-assist__tones { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
/* A short panel (on-screen keyboard, phone held sideways): one scroll area instead of three parts. */
@container diary-assist (max-height: 24rem) {
  .diary-assist__frame { display: block; overflow: auto; overscroll-behavior: contain; }
  .diary-assist__scroll { overflow: visible; }
  html body .app-shell .integrated-calendar textarea.diary-assist__memo:not(#ic-diary-boost) { min-height: 7rem; max-height: max(7rem, 70cqh); }
  .diary-assist__draft { max-height: none; }
}
</style>
