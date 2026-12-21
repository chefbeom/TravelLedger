<script setup>
// One search box for the diary map: ARIA 1.2 combobox with a grouped listbox popup.
// Groups: 이날 기록 (loaded candidates, client side), 내 장소 (own record places), 지도 검색 (server place search).
// Only the typed query and a coarse map center are sent; never diary text.
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import { searchDiaryPlaces, searchMyRecordPlaces } from '../../lib/api.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import {
  SEARCH_COPY, dayResults, mergeSearchGroups, mineResults, normalizeQuery, parseSearchResponse, queryTooShort, searchErrorMessage, searchHitOptions,
} from '../../lib/diaryPlaceSearch.js'

const props = defineProps({
  candidates: { type: Array, default: () => [] },
  hideAmounts: Boolean,
  disabled: Boolean, // the pin limit is reached: options cannot add a pin
  getNear: { type: Function, default: () => null },
  placingLabel: { type: String, default: '' },
})
const emit = defineEmits(['results', 'active', 'select', 'fit'])

const rootEl = ref(null), inputEl = ref(null)
const value = ref('')
const focused = ref(false), open = ref(false), touched = ref(false)
const activeKey = ref('')
const mine = reactive({ state: 'idle', options: [], message: '' })
const search = reactive({ state: 'idle', provider: '', options: [], submitRequired: false, message: '' })
let timer = null, runSeq = 0, mineController = null, searchController = null, popEscape = null
const cache = new Map()

const query = computed(() => normalizeQuery(value.value))
const valid = computed(() => query.value !== '' && !queryTooShort(query.value))
const showShort = computed(() => touched.value && query.value !== '' && !valid.value)
const day = computed(() => valid.value && !props.hideAmounts ? dayResults(props.candidates, query.value) : [])
const merged = computed(() => valid.value
  ? mergeSearchGroups({ day: day.value, mine: mine.options, search: search.options })
  : { groups: [], flat: [] })
const flat = computed(() => merged.value.flat)
const indexByKey = computed(() => new Map(flat.value.map((option, index) => [option.key, index])))
const activeIndex = computed(() => flat.value.findIndex(option => option.key === activeKey.value))
const settled = computed(() => mine.state !== 'loading' && search.state !== 'loading')
const allEmpty = computed(() => valid.value && settled.value && !flat.value.length && mine.state !== 'error' && search.state !== 'error' && search.state !== 'submit')
const showPopup = computed(() => open.value && valid.value)
const liveText = computed(() => {
  if (!valid.value || !settled.value) return ''
  const errors = [mine.state === 'error' ? mine.message : '', search.state === 'error' ? search.message : ''].filter(Boolean)
  return [flat.value.length ? SEARCH_COPY.resultsLive(flat.value.length) : '', ...errors].filter(Boolean).join(' ')
})
const credit = computed(() => search.provider && ['ready', 'empty'].includes(search.state) ? SEARCH_COPY.credit[search.provider] || '' : '')
const describedBy = computed(() => ['diary-search-privacy', props.placingLabel ? 'diary-search-placing' : ''].filter(Boolean).join(' '))
const optionId = index => `diary-search-opt-${index}`
const composing = event => event.isComposing || event.keyCode === 229

// ---- cache (20 entries, most recent last) ----
function cacheGet(key) {
  if (!cache.has(key)) return undefined
  const hit = cache.get(key); cache.delete(key); cache.set(key, hit)
  return hit
}
function cacheSet(key, hit) { cache.set(key, hit); if (cache.size > 20) cache.delete(cache.keys().next().value) }

// ---- requests ----
function resetGroups() {
  mineController?.abort(); searchController?.abort(); runSeq++
  mine.state = 'idle'; mine.options = []; mine.message = ''
  search.state = 'idle'; search.provider = ''; search.options = []; search.submitRequired = false; search.message = ''
}
function applySearch(parsed, q) {
  search.provider = parsed.provider
  search.options = searchHitOptions(parsed)
  search.submitRequired = parsed.submitRequired
  search.state = parsed.submitRequired ? 'submit' : search.options.length ? 'ready' : 'empty'
  if (search.options.length) {
    const points = parsed.results.map(hit => ({ lat: hit.lat, lng: hit.lng }))
    nextTick(() => { if (normalizeQuery(value.value) === q) emit('fit', points) })
  }
}
async function runMine(q, seq) {
  const key = `mine|${q}`
  const hit = cacheGet(key)
  if (hit) { mine.options = hit; mine.state = hit.length ? 'ready' : 'empty'; return }
  mine.state = 'loading'; mine.options = []
  mineController = new AbortController()
  try {
    const options = mineResults(await searchMyRecordPlaces(q, { signal: mineController.signal }))
    if (seq !== runSeq) return
    cacheSet(key, options); mine.options = options; mine.state = options.length ? 'ready' : 'empty'
  } catch (error) {
    if (seq !== runSeq || error?.name === 'AbortError') return
    mine.options = []; mine.state = 'error'; mine.message = SEARCH_COPY.mineError
  }
}
async function runSearch(q, seq, submit) {
  const near = props.getNear?.() || null
  const key = `search|${q}|${near || ''}|${submit ? 1 : 0}`
  const hit = cacheGet(key)
  if (hit) { applySearch(hit, q); return }
  search.state = 'loading'; search.options = []; search.submitRequired = false
  searchController = new AbortController()
  try {
    const parsed = parseSearchResponse(await searchDiaryPlaces(q, { near, submit }, { signal: searchController.signal }))
    if (seq !== runSeq) return
    if (!parsed) throw new Error('Invalid search response')
    cacheSet(key, parsed); applySearch(parsed, q)
  } catch (error) {
    if (seq !== runSeq || error?.name === 'AbortError') return
    search.options = []; search.state = 'error'; search.message = searchErrorMessage(error)
  }
}
function run({ submit = false } = {}) {
  const q = query.value
  if (!valid.value) return
  const seq = ++runSeq
  mineController?.abort(); searchController?.abort()
  open.value = true
  runMine(q, seq)
  runSearch(q, seq, submit)
}
function schedule(immediate = false) {
  clearTimeout(timer); timer = null
  if (!valid.value) { resetGroups(); open.value = false; return }
  // Show the loading state at once, including for the cached case, so the list never lags a syllable behind.
  open.value = true
  if (immediate) run()
  else {
    mine.state = 'loading'; search.state = 'loading'
    timer = setTimeout(() => { timer = null; run() }, 300)
  }
}
function submitSearch() {
  if (!valid.value) return
  clearTimeout(timer); timer = null
  const seq = ++runSeq
  searchController?.abort()
  open.value = true
  runSearch(query.value, seq, true)
}

// ---- events ----
function onInput(event) {
  value.value = event.target.value
  touched.value = true
  schedule()
}
function move(step) {
  const list = flat.value
  if (!list.length) return
  const index = activeIndex.value
  const next = index < 0 ? (step > 0 ? 0 : list.length - 1) : (index + step + list.length) % list.length
  activeKey.value = list[next].key
}
function onKeydown(event) {
  if (composing(event)) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!flat.value.length) return
    event.preventDefault()
    if (!open.value) open.value = true
    move(event.key === 'ArrowDown' ? 1 : -1)
  } else if ((event.key === 'Home' || event.key === 'End') && showPopup.value && activeIndex.value >= 0 && flat.value.length) {
    event.preventDefault()
    activeKey.value = flat.value[event.key === 'Home' ? 0 : flat.value.length - 1].key
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const option = flat.value[activeIndex.value]
    if (showPopup.value && option) choose(option)
    else if (search.state === 'submit') submitSearch()
    else if (valid.value && (!settled.value || timer)) schedule(true)
  }
}
function onFocus() {
  focused.value = true
  if (valid.value && (flat.value.length || mine.state !== 'idle' || search.state !== 'idle')) open.value = true
}
function onFocusout(event) {
  if (rootEl.value?.contains(event.relatedTarget)) return
  focused.value = false; open.value = false
}
function choose(option) {
  if (!option || props.disabled) return
  emit('select', option)
  clear({ keepFocus: true })
}
function clear({ keepFocus = false } = {}) {
  clearTimeout(timer); timer = null
  value.value = ''; touched.value = false; activeKey.value = ''; open.value = false
  resetGroups()
  if (keepFocus) nextTick(() => inputEl.value?.focus({ preventScroll: true }))
}
function focus() { inputEl.value?.focus({ preventScroll: true }) }
function runFor(name) {
  value.value = String(name ?? ''); touched.value = true
  nextTick(() => { inputEl.value?.focus({ preventScroll: true }); schedule(true) })
}
defineExpose({ focus, runFor, clear, choose, getQuery: () => query.value })

// ---- escape: closes the list first, then clears the box ----
const escapeActive = computed(() => focused.value && (showPopup.value || value.value !== ''))
watch(escapeActive, active => {
  if (active && !popEscape) popEscape = pushEscape(() => { if (showPopup.value) open.value = false; else clear({ keepFocus: true }) })
  else if (!active && popEscape) { popEscape(); popEscape = null }
})

// ---- map link ----
watch(flat, list => {
  emit('results', list.map(option => ({ ...option })))
  if (!list.some(option => option.key === activeKey.value)) activeKey.value = ''
})
watch(activeKey, key => emit('active', key || null))
onBeforeUnmount(() => { clearTimeout(timer); mineController?.abort(); searchController?.abort(); popEscape?.() })
</script>

<template>
  <div ref="rootEl" class="diary-search" @focusout="onFocusout">
    <label class="sr-only" for="diary-place-search">{{ SEARCH_COPY.label }}</label>
    <div class="diary-search__field">
      <span class="diary-search__icon" aria-hidden="true"><CalendarIcon name="search" :size="18" /></span>
      <input id="diary-place-search" ref="inputEl" :value="value" type="text" class="diary-search__input" role="combobox" autocomplete="off" enterkeyhint="search" maxlength="60" aria-autocomplete="list"
        :aria-expanded="showPopup ? 'true' : 'false'" aria-controls="diary-place-search-list" :aria-activedescendant="showPopup && activeIndex >= 0 ? optionId(activeIndex) : undefined" :aria-describedby="describedBy"
        :placeholder="SEARCH_COPY.placeholder" @input="onInput" @keydown="onKeydown" @focus="onFocus">
      <button v-if="value" type="button" class="diary-search__clear" :aria-label="SEARCH_COPY.clear" @click="clear({ keepFocus: true })"><CalendarIcon name="close" :size="16" /></button>
    </div>
    <p id="diary-search-privacy" class="sr-only">{{ SEARCH_COPY.privacy }}</p>
    <p v-if="placingLabel" id="diary-search-placing" class="sr-only">{{ placingLabel }}</p>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ liveText }}</p>
    <p v-if="showShort" class="diary-search__hint">{{ SEARCH_COPY.short }}</p>

    <div v-show="showPopup" class="diary-search__popup" @mousedown.prevent>
      <ul id="diary-place-search-list" class="diary-search__list" role="listbox" :aria-label="SEARCH_COPY.listLabel">
        <template v-for="group in merged.groups" :key="group.id">
          <li v-if="group.options.length || (group.id === 'search' && ['loading', 'error'].includes(search.state)) || (group.id === 'mine' && mine.state === 'error')" class="diary-search__group" role="presentation">
            <span :id="`diary-search-group-${group.id}`" class="diary-search__group-label">{{ group.label }}</span>
            <ul class="diary-search__options" role="group" :aria-labelledby="`diary-search-group-${group.id}`">
              <li v-for="option in group.options" :id="optionId(indexByKey.get(option.key) ?? 0)" :key="option.key" class="diary-search__option" role="option" :data-result-key="option.key" :data-group="group.id"
                :aria-selected="option.key === activeKey ? 'true' : 'false'" :aria-disabled="disabled ? 'true' : undefined" :data-active="option.key === activeKey ? 'true' : undefined"
                :aria-label="`${option.name}, ${option.secondary || ''}, ${group.label}`" @click="choose(option)" @mouseenter="activeKey = option.key">
                <span class="diary-search__badge" aria-hidden="true">{{ option.letter }}</span>
                <span class="diary-search__text"><span class="diary-search__name">{{ option.name }}</span><span v-if="option.secondary" class="diary-search__secondary">{{ option.secondary }}</span></span>
              </li>
              <li v-if="group.id === 'search' && search.state === 'loading' && !group.options.length" class="diary-search__note" role="presentation">{{ SEARCH_COPY.loading }}</li>
              <li v-if="group.id === 'search' && search.state === 'error'" class="diary-search__note diary-search__note--error" role="presentation">{{ search.message }}</li>
              <li v-if="group.id === 'mine' && mine.state === 'error'" class="diary-search__note diary-search__note--error" role="presentation">{{ mine.message }}</li>
            </ul>
          </li>
        </template>
      </ul>
      <p v-if="allEmpty" class="diary-search__note diary-search__note--block">{{ SEARCH_COPY.empty(query) }}</p>
      <div v-if="search.state === 'submit'" class="diary-search__submit">
        <span>{{ SEARCH_COPY.submitHint }}</span>
        <button type="button" class="diary-search__btn" @click="submitSearch">{{ SEARCH_COPY.submitButton }}</button>
      </div>
      <p class="diary-search__foot"><span v-if="credit" class="diary-search__credit">{{ credit }}</span><span class="diary-search__privacy">{{ SEARCH_COPY.privacy }}</span></p>
    </div>
  </div>
</template>

<style scoped>
.diary-search { position: relative; z-index: 20; display: grid; gap: .25rem; min-width: 0; }
.diary-search p { margin: 0; }
.diary-search__field { position: relative; display: flex; align-items: center; min-width: 0; }
.diary-search__icon { position: absolute; left: .75rem; z-index: 1; display: inline-flex; pointer-events: none; }
html body .app-shell .integrated-calendar .diary-search__icon:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; }
html body .app-shell .integrated-calendar .diary-search__input:not(#ic-diary-boost) {
  box-sizing: border-box; width: 100%; min-height: 2.75rem; margin: 0; padding: .5rem 2.75rem .5rem 2.5rem; font: inherit; font-size: 1rem;
  background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .625rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
html body .app-shell .integrated-calendar .diary-search__input:not(#ic-diary-boost)::placeholder { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; opacity: 1; }
html body .app-shell .integrated-calendar .diary-search__input:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 1px; border-color: var(--ic-accent) !important; }
html body .app-shell .integrated-calendar .diary-search__clear:not(#ic-diary-boost) {
  position: absolute; right: 0; display: inline-flex; align-items: center; justify-content: center; width: 2.75rem; height: 2.75rem; padding: 0; cursor: pointer;
  border: 0 !important; background: transparent !important; color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important;
}
html body .app-shell .integrated-calendar .diary-search__clear:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: -4px; border-radius: .625rem !important; }
.diary-search__hint { font-size: .8125rem; line-height: 1.5; }
html body .app-shell .integrated-calendar .diary-search__hint:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-search__popup {
  position: absolute; z-index: 30; left: 0; right: 0; top: 100%; display: grid; grid-template-rows: minmax(0, 1fr) auto; max-height: min(24rem, 50dvh); margin-top: .125rem; overflow: hidden;
  border: 1px solid var(--ic-line); box-shadow: 0 8px 24px rgba(0, 0, 0, .22);
}
html body .app-shell .integrated-calendar .diary-search__popup:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .625rem !important; color: var(--ic-text) !important; }
.diary-search__list { margin: 0; padding: 0; list-style: none; overflow: auto; overscroll-behavior: contain; min-height: 0; }
.diary-search__group { display: block; padding: 0; }
.diary-search__group-label { display: block; padding: .375rem .75rem .125rem; font-size: .75rem; font-weight: 700; }
html body .app-shell .integrated-calendar .diary-search__group-label:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-search__options { margin: 0; padding: 0; list-style: none; }
.diary-search__option { display: flex; align-items: center; gap: .625rem; min-height: 2.75rem; box-sizing: border-box; padding: .375rem .75rem; cursor: pointer; }
html body .app-shell .integrated-calendar .diary-search__option:not(#ic-diary-boost) { background: transparent !important; color: var(--ic-text) !important; border-radius: 0 !important; }
html body .app-shell .integrated-calendar .diary-search__option[data-active='true']:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; box-shadow: inset 3px 0 0 var(--ic-accent); }
html body .app-shell .integrated-calendar .diary-search__option[aria-disabled='true']:not(#ic-diary-boost) { opacity: .55; cursor: not-allowed; }
.diary-search__badge { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem; box-sizing: border-box; font-size: .75rem; font-weight: 700; }
html body .app-shell .integrated-calendar .diary-search__badge:not(#ic-diary-boost) { border: 2px solid var(--ic-text) !important; border-radius: 50% !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; background: var(--ic-surface) !important; }
.diary-search__text { display: grid; min-width: 0; gap: .0625rem; }
.diary-search__name { font-size: .9375rem; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.diary-search__secondary { font-size: .8125rem; line-height: 1.35; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-search__secondary:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-search__note { padding: .5rem .75rem; font-size: .8125rem; line-height: 1.5; list-style: none; }
html body .app-shell .integrated-calendar .diary-search__note:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
html body .app-shell .integrated-calendar .diary-search__note--error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }
.diary-search__submit { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding: .25rem .75rem; font-size: .8125rem; border-top: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-search__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .8125rem; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-search__btn:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-search__foot { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .125rem .75rem; padding: .375rem .75rem; font-size: .6875rem; line-height: 1.4; border-top: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-search__foot:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-search__credit { font-weight: 700; }
</style>
