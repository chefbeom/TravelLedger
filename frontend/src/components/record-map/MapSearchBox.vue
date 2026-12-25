<script setup>
// Home map search: ARIA 1.2 combobox with two groups, 내 장소 (own records) then 새 위치 (place search).
// Only the typed query and a coarse map center are sent, and only to our own server.
import { computed, nextTick, onBeforeUnmount, reactive, ref, useId, watch } from 'vue'
import { searchMyRecordPlaces } from '../../lib/api.js'
import { searchPlaces as defaultSearchPlaces } from '../../lib/locationSearch.js'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { SEARCH_COPY, mergeSearchGroups, mineResults, normalizeQuery, queryTooShort, searchErrorMessage } from '../../lib/diaryPlaceSearch.js'
import './recordMapTokens.css'

const props = defineProps({
  near: { type: String, default: null },
  disabled: { type: Boolean, default: false },
  searchMine: { type: Function, default: searchMyRecordPlaces },
  searchPlaces: { type: Function, default: defaultSearchPlaces },
})
const emit = defineEmits(['select-mine', 'select-location', 'results', 'focus-result', 'clear'])

const PRIVACY = '검색어와 대략적인 지도 위치만 검색에 사용합니다.'
const WIDE_LABEL = '해외·주소에서 더 찾기'
const WIDE_EMPTY = '해외·주소 검색 결과가 없습니다.'
const id = useId()
const listId = `map-search-list-${id}`
const optionId = index => `map-search-option-${id}-${index}`

const rootEl = ref(null), inputEl = ref(null)
const value = ref('')
const focused = ref(false), open = ref(false), activeKey = ref('')
const mine = reactive({ loading: false, options: [], error: '' })
// submitted: an explicit search has run for this query. widened: the server's Nominatim search has answered.
const places = reactive({ loading: false, rows: [], provider: '', error: '', note: '', submitted: false, widened: false })
let timer = null, mineSeq = 0, placesSeq = 0, mineController = null, placesController = null, popEscape = null

const query = computed(() => normalizeQuery(value.value))
const valid = computed(() => query.value !== '' && !queryTooShort(query.value))
const showShort = computed(() => query.value !== '' && !valid.value && !props.disabled)
const merged = computed(() => mergeSearchGroups({
  mine: mine.options,
  search: places.rows.map(row => ({ key: `new:${row.provider}:${row.id}`, group: 'search', name: row.name, lat: row.latitude, lng: row.longitude, secondary: [row.category, row.address].filter(Boolean).join(' · '), row })),
}))
const groups = computed(() => merged.value.groups.slice(1).map(group => ({ ...group, label: group.id === 'mine' ? '내 장소' : '새 위치' })))
const flat = computed(() => merged.value.flat)
const indexByKey = computed(() => new Map(flat.value.map((option, index) => [option.key, index])))
const activeIndex = computed(() => indexByKey.value.get(activeKey.value) ?? -1)
const newRows = computed(() => flat.value.filter(option => option.group === 'search').map(option => option.row))
const loading = computed(() => mine.loading || places.loading)
const allEmpty = computed(() => !loading.value && !flat.value.length && !mine.error && !places.error && !places.note)
const showPopup = computed(() => open.value && valid.value && !props.disabled)
const credit = computed(() => places.rows.length ? SEARCH_COPY.credit[places.provider] || '' : '')
const liveText = computed(() => {
  if (!valid.value || loading.value) return ''
  return [flat.value.length ? SEARCH_COPY.resultsLive(flat.value.length) : `‘${query.value}’ 검색 결과가 없습니다.`, mine.error, places.error, places.note].filter(Boolean).join(' ')
})

// ---- requests ----
function reset() {
  clearTimeout(timer); timer = null
  mineController?.abort(); placesController?.abort()
  mineSeq++; placesSeq++
  activeKey.value = ''
  Object.assign(mine, { loading: false, options: [], error: '' })
  Object.assign(places, { loading: false, rows: [], provider: '', error: '', note: '', submitted: false, widened: false })
}
async function runMine(q) {
  const seq = ++mineSeq
  mineController?.abort(); mineController = new AbortController()
  Object.assign(mine, { loading: true, options: [], error: '' })
  try {
    const options = mineResults(await props.searchMine(q, { signal: mineController.signal }))
    if (seq !== mineSeq) return
    mine.options = options
  } catch (error) {
    if (seq !== mineSeq || error?.name === 'AbortError') return
    mine.error = SEARCH_COPY.mineError
  }
  mine.loading = false
}
async function runPlaces(q, { submit = false, wide = false } = {}) {
  const seq = ++placesSeq
  placesController?.abort(); placesController = new AbortController()
  Object.assign(places, { loading: true, error: '', note: '', submitted: submit })
  try {
    const result = await props.searchPlaces(q, { near: props.near, submit, ...(wide ? { wide } : {}), signal: placesController.signal })
    if (seq !== placesSeq) return
    const answered = submit && result.provider === 'NOMINATIM'
    // An empty second answer never wipes rows the user is already looking at.
    if (result.rows.length || !places.rows.length) Object.assign(places, { rows: result.rows, provider: result.provider })
    else if (answered) places.note = WIDE_EMPTY
    places.widened = answered
  } catch (error) {
    if (seq !== placesSeq || error?.name === 'AbortError') return
    places.error = searchErrorMessage(error)
    places.submitted = false
  }
  places.loading = false
}
function schedule() {
  reset()
  if (!valid.value) return
  // Loading from the first keystroke, so "no results" never flashes during the delay.
  mine.loading = true; places.loading = true
  timer = setTimeout(() => {
    timer = null
    const q = query.value
    runMine(q); runPlaces(q)
  }, 350)
}
function submit({ wide = false } = {}) {
  if (!valid.value || props.disabled) return
  const q = query.value
  open.value = true
  if (timer) { clearTimeout(timer); timer = null; runMine(q) }
  // Asking again would only repeat the answer on screen (Kakao) or the request in flight.
  else if (!wide && (places.submitted || (places.provider === 'KAKAO' && places.rows.length))) return
  runPlaces(q, { submit: true, wide })
}
function searchWider() {
  inputEl.value?.focus({ preventScroll: true })
  // With Kakao rows on screen a plain submit would return them again, so ask the wider search directly.
  submit({ wide: places.provider === 'KAKAO' && places.rows.length > 0 })
}

// ---- events ----
function onInput(event) {
  const before = query.value
  value.value = event.target.value
  open.value = true
  if (query.value === before) return
  schedule()
  if (value.value === '') emit('clear')
}
function move(step) {
  const list = flat.value
  const next = activeIndex.value < 0 ? (step > 0 ? 0 : list.length - 1) : (activeIndex.value + step + list.length) % list.length
  activeKey.value = list[next].key
}
function onKeydown(event) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    if (!flat.value.length) return
    event.preventDefault()
    open.value = true
    move(event.key === 'ArrowDown' ? 1 : -1)
  } else if ((event.key === 'Home' || event.key === 'End') && showPopup.value && activeIndex.value >= 0) {
    event.preventDefault()
    activeKey.value = flat.value[event.key === 'Home' ? 0 : flat.value.length - 1].key
  } else if (event.key === 'Enter') {
    event.preventDefault()
    const option = showPopup.value ? flat.value[activeIndex.value] : null
    if (option) choose(option)
    else submit()
  }
}
function onFocus() { focused.value = true; open.value = true }
function onFocusout(event) {
  if (rootEl.value?.contains(event.relatedTarget)) return
  focused.value = false; open.value = false
}
function empty() {
  value.value = ''; open.value = false
  reset()
}
// A selection empties the box without emitting `clear`, which means the user dismissed the search.
function choose(option) {
  if (option.group === 'mine') emit('select-mine', { id: option.id, name: option.name, latitude: option.lat, longitude: option.lng })
  else emit('select-location', { ...option.row })
  empty()
  // Close the on-screen keyboard so it does not cover the map; wider screens keep focus in the box.
  if (window.matchMedia('(max-width: 760px)').matches) inputEl.value?.blur()
}
function clear() { empty(); emit('clear') }
function clearByButton() {
  clear()
  nextTick(() => inputEl.value?.focus({ preventScroll: true }))
}
function focus() { inputEl.value?.focus({ preventScroll: true }) }
defineExpose({ focus, clear })

// ---- escape: closes the list first, then clears the box ----
const escapeActive = computed(() => focused.value && (showPopup.value || value.value !== ''))
watch(escapeActive, active => {
  if (active && !popEscape) popEscape = pushEscape(() => {
    inputEl.value?.focus({ preventScroll: true })
    if (showPopup.value) open.value = false
    else clear()
  })
  else if (!active && popEscape) { popEscape(); popEscape = null }
})

// ---- map link ----
watch(() => newRows.value.map(row => `${row.provider}:${row.id}:${row.latitude},${row.longitude}`).join('|'), () => emit('results', newRows.value.map(row => ({ ...row }))))
watch(activeKey, key => {
  const option = flat.value[indexByKey.value.get(key)]
  if (!option) return
  if (option.row) emit('focus-result', { ...option.row })
  nextTick(() => document.getElementById(optionId(indexByKey.value.get(key)))?.scrollIntoView({ block: 'nearest' }))
})
watch(flat, list => { if (!list.some(option => option.key === activeKey.value)) activeKey.value = '' })
onBeforeUnmount(() => { clearTimeout(timer); mineController?.abort(); placesController?.abort(); popEscape?.() })
</script>

<template>
  <div ref="rootEl" class="map-search" @focusout="onFocusout">
    <div class="map-search__field">
      <input ref="inputEl" :value="value" type="search" class="map-search__input" role="combobox" aria-label="장소·주소 검색" placeholder="장소·주소 검색"
        autocomplete="off" enterkeyhint="search" maxlength="60" aria-autocomplete="list" :disabled="disabled"
        :aria-expanded="showPopup ? 'true' : 'false'" :aria-controls="listId" :aria-activedescendant="showPopup && activeIndex >= 0 ? optionId(activeIndex) : undefined"
        @input="onInput" @keydown="onKeydown" @focus="onFocus">
      <button v-if="value && !disabled" type="button" class="map-search__clear" aria-label="검색어 지우기" @click="clearByButton"><span aria-hidden="true">×</span></button>
    </div>
    <p class="map-search__sr" role="status" aria-live="polite" aria-atomic="true">{{ liveText }}</p>
    <p v-if="showShort" class="map-search__hint">{{ SEARCH_COPY.short }}</p>

    <div v-show="showPopup" class="map-search__popup" @mousedown.prevent>
      <div class="map-search__scroll">
        <ul :id="listId" class="map-search__list" role="listbox" aria-label="장소·주소 검색 결과">
          <template v-for="group in groups" :key="group.id">
            <li v-if="group.options.length" class="map-search__group" role="presentation">
              <span :id="`${listId}-${group.id}`" class="map-search__group-label">{{ group.label }}</span>
              <ul class="map-search__options" role="group" :aria-labelledby="`${listId}-${group.id}`">
                <li v-for="option in group.options" :id="optionId(indexByKey.get(option.key))" :key="option.key" class="map-search__option" role="option" :data-group="group.id"
                  :aria-selected="option.key === activeKey ? 'true' : 'false'" @click="choose(option)" @mouseenter="activeKey = option.key">
                  <span class="map-search__name">{{ option.name }}</span>
                  <span v-if="option.secondary" class="map-search__secondary">{{ option.secondary }}</span>
                </li>
              </ul>
            </li>
          </template>
        </ul>
        <p v-if="loading" class="map-search__note">{{ SEARCH_COPY.loading }}</p>
        <p v-if="mine.error" class="map-search__note map-search__note--error">{{ mine.error }}</p>
        <p v-if="places.error" class="map-search__note map-search__note--error">{{ places.error }}</p>
        <p v-if="places.note" class="map-search__note">{{ places.note }}</p>
        <p v-if="allEmpty" class="map-search__note">‘{{ query }}’ 검색 결과가 없습니다.</p>
      </div>
      <div class="map-search__foot">
        <button v-if="!places.widened" type="button" class="map-search__more" @click="searchWider">{{ WIDE_LABEL }}</button>
        <p v-if="credit" class="map-search__credit">{{ credit }}</p>
        <p class="map-search__privacy">{{ PRIVACY }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.map-search { position: relative; z-index: 30; display: grid; gap: 4px; min-width: 0; pointer-events: auto; text-align: left; }
.map-search p { margin: 0; }
.map-search__field { position: relative; min-width: 0; }
.map-search__sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

html body .app-shell .map-search .map-search__input {
  box-sizing: border-box; width: 100% !important; height: 44px !important; min-height: 44px !important; margin: 0; padding: 8px 48px 8px 12px !important; font: inherit; font-size: 1rem;
  background: var(--rm-surface) !important; border: 1px solid var(--rm-line) !important; color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important; caret-color: var(--rm-accent);
}
html body .app-shell .map-search .map-search__input::placeholder { color: var(--rm-text-soft) !important; -webkit-text-fill-color: var(--rm-text-soft) !important; opacity: 1; }
.map-search__input::-webkit-search-cancel-button { -webkit-appearance: none; }
/* The id in :not() outranks the dark theme's !important button background, which would cover the input's focus ring. */
html body .app-shell .map-search .map-search__clear:not(#map-search-boost) {
  position: absolute; top: 0; right: 0; box-sizing: border-box; width: 44px; height: 44px; min-height: 44px; padding: 0; font-size: 1.25rem; cursor: pointer;
  border: 0 !important; background: transparent !important; box-shadow: none !important; color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important;
}
html body .app-shell .map-search .map-search__hint {
  padding: 6px 12px; font-size: .8125rem; line-height: 1.5; background: var(--rm-surface) !important; border: 1px solid var(--rm-line);
  color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important;
}

.map-search__popup { position: absolute; top: calc(100% + 4px); left: 0; right: 0; display: flex; flex-direction: column; max-height: min(26rem, 56dvh); overflow: hidden; box-shadow: var(--rm-shadow); }
html body .app-shell .map-search .map-search__popup { background: var(--rm-surface) !important; border: 1px solid var(--rm-line) !important; }
.map-search__scroll { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; }
.map-search__list, .map-search__options { margin: 0; padding: 0; list-style: none; }
.map-search__group-label { display: block; padding: 8px 12px 2px; font-size: .75rem; font-weight: 700; }
.map-search__option { display: grid; align-content: center; gap: 1px; box-sizing: border-box; min-height: 44px; padding: 6px 12px; cursor: pointer; }
.map-search__name { font-size: .9375rem; font-weight: 700; line-height: 1.35; overflow-wrap: anywhere; }
.map-search__secondary { font-size: .8125rem; line-height: 1.35; overflow-wrap: anywhere; word-break: keep-all; }
html body .app-shell .map-search .map-search__option { background: transparent !important; }
html body .app-shell .map-search .map-search__option[aria-selected='true'] { background: var(--rm-accent-soft) !important; box-shadow: inset 3px 0 0 var(--rm-accent); }
html body .app-shell .map-search .map-search__name { color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important; }
html body .app-shell .map-search :is(.map-search__group-label, .map-search__secondary, .map-search__note, .map-search__credit, .map-search__privacy) { color: var(--rm-text-soft) !important; -webkit-text-fill-color: var(--rm-text-soft) !important; }
.map-search__note { padding: 8px 12px; font-size: .8125rem; line-height: 1.5; }
html body .app-shell .map-search .map-search__note--error { color: var(--rm-danger-text) !important; -webkit-text-fill-color: var(--rm-danger-text) !important; font-weight: 700; }

.map-search__foot { display: grid; flex: none; gap: 2px; padding: 6px 12px 8px; border-top: 1px solid var(--rm-line); font-size: .75rem; line-height: 1.45; word-break: keep-all; }
.map-search__credit { font-weight: 700; }
html body .app-shell .map-search .map-search__more {
  box-sizing: border-box; width: 100%; min-height: 44px; margin: 0 0 4px; padding: 6px 12px; font: inherit; font-size: .875rem; font-weight: 700; cursor: pointer;
  border: 1px solid var(--rm-line) !important; background: var(--rm-panel) !important; box-shadow: none !important; color: var(--rm-text) !important; -webkit-text-fill-color: var(--rm-text) !important;
}
html body .app-shell .map-search :is(input, button):focus-visible { outline: 3px solid var(--rm-focus) !important; outline-offset: -3px; }
</style>
