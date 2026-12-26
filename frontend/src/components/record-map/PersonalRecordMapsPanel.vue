<script setup>
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { searchMyRecordPlaces } from '../../lib/api.js'
import { PERSONAL_MAP_TYPES } from '../../lib/personalRecordMaps.js'

// catalog: { PLACE: [{id,name,collectionIds}], COLLECTION: [...],
// TRAVEL_PLAN: [...], INDEPENDENT_ROUTE: [...] }; owned records only.
// quickAdd: optional {type,sourceId}, selected by the host from its own catalog.
const props = defineProps({
  maps: { type: Array, default: () => [] }, selectedMapId: { type: [String, Number], default: null },
  catalog: { type: Object, default: () => ({}) }, quickAdd: { type: Object, default: null },
  busy: Boolean, error: { type: String, default: '' }, notice: { type: String, default: '' },
  // The picked records, a reactive Map the host keeps so that they outlive this panel.
  ticked: { type: Map, default: () => reactive(new Map()) },
})
const emit = defineEmits(['select', 'create', 'rename', 'remove-map', 'add-layer', 'add-layers', 'catalog-places', 'remove-layer', 'set-visible', 'move-layer'])
const names = { PLACE: '장소', COLLECTION: '모음', TRAVEL_PLAN: '여행', INDEPENDENT_ROUTE: '내 경로' }
const selected = computed(() => props.maps.find(map => String(map.id) === String(props.selectedMapId)) || null)
const newName = ref(''), editName = ref(''), confirming = ref(false)
const quickAllowed = computed(() => PERSONAL_MAP_TYPES.includes(props.quickAdd?.type) && (props.catalog[props.quickAdd.type] || []).some(item => String(item.id) === String(props.quickAdd.sourceId)))
watch(selected, map => { editName.value = map?.name || ''; confirming.value = false }, { immediate: true })
const newNameInput = ref(null)
defineExpose({ focusCreate: () => newNameInput.value?.focus() })
// Save results of adding are shown next to the add button, everything else at the top.
const fromAdd = ref(false)
const reportAtFoot = computed(() => fromAdd.value && Boolean(selected.value))
function act(event, ...values) { fromAdd.value = event === 'add-layer' || event === 'add-layers'; emit(event, ...values) }
function create() { if (newName.value.trim()) act('create', newName.value.trim()) }

// ---- picking several records at once ----
const PAGE = 50, SEARCH_DELAY = 300
const type = ref('PLACE'), query = ref(''), limit = ref(PAGE), list = ref(null)
const ticked = props.ticked
const found = ref({ query: '', places: [] }), searching = ref(false), searchFailed = ref(false)
const itemKey = (kind, id) => JSON.stringify([kind, String(id)])
const itemName = item => item.name || item.title || String(item.id)
const fold = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase()
const inMap = computed(() => new Set((selected.value?.layers || []).map(layer => itemKey(layer.type, layer.sourceId))))
const catalogRows = kind => Array.isArray(props.catalog[kind]) ? props.catalog[kind] : []
const matches = computed(() => {
  const needle = fold(query.value), all = catalogRows(type.value)
  if (!needle) return all
  const result = all.filter(item => fold(itemName(item)).includes(needle))
  if (type.value !== 'PLACE' || found.value.query !== query.value.trim()) return result
  // The server also finds places this screen has not received, or matches other than the name.
  const known = new Map(all.map(item => [String(item.id), item])), shown = new Set(result.map(item => String(item.id)))
  for (const place of found.value.places) {
    const id = String(place.id)
    if (!shown.has(id)) { shown.add(id); result.push(known.get(id) || place) }
  }
  return result
})
const visible = computed(() => matches.value.slice(0, limit.value))
const hiddenNote = computed(() => {
  const shown = new Set(matches.value.map(item => itemKey(type.value, item.id)))
  let other = 0, filtered = 0
  for (const [key, entry] of ticked) {
    if (entry.type !== type.value) other++
    else if (!shown.has(key)) filtered++
  }
  return [other ? `다른 종류 ${other}개` : '', filtered ? `검색에 가려진 ${filtered}개` : ''].filter(Boolean).join(' · ')
})
function tick(item, checked) {
  const key = itemKey(type.value, item.id)
  if (checked) ticked.set(key, { type: type.value, sourceId: String(item.id), item })
  else ticked.delete(key)
}
// A tick goes away only once its record really is in the map, so a failed or conflicting save keeps it.
watch(inMap, keys => { for (const key of [...ticked.keys()]) if (keys.has(key)) ticked.delete(key) }, { immediate: true })
watch(() => String(props.selectedMapId ?? ''), () => { fromAdd.value = false })
// A trip, collection or route that was deleted meanwhile. Places are only partly in the catalog.
watch(() => props.catalog, () => {
  for (const [key, entry] of [...ticked]) {
    const rows = entry.type === 'PLACE' ? [] : catalogRows(entry.type)
    if (rows.length && !rows.some(item => String(item.id) === entry.sourceId)) ticked.delete(key)
  }
}, { immediate: true })
function addChecked() {
  if (!selected.value || !ticked.size || props.busy) return
  const entries = [...ticked.values()]
  // The host accepts only places in its catalog; hand over any it does not hold (any more).
  const known = new Set(catalogRows('PLACE').map(item => String(item.id)))
  const places = entries.filter(entry => entry.type === 'PLACE' && !known.has(entry.sourceId)).map(entry => entry.item)
  if (places.length) emit('catalog-places', places)
  act('add-layers', selected.value.id, entries.map(({ type: kind, sourceId }) => ({ type: kind, sourceId })))
}

let timer = 0, sequence = 0, controller = null
function cancelSearch() { clearTimeout(timer); sequence++; controller?.abort(); controller = null; searching.value = false }
watch([query, type], () => {
  limit.value = PAGE
  if (list.value) list.value.scrollTop = 0
  cancelSearch(); searchFailed.value = false
  const q = query.value.trim()
  if (type.value !== 'PLACE' || q.length < 2 || found.value.query === q) return
  searching.value = true
  const current = sequence
  timer = setTimeout(async () => {
    controller = new AbortController()
    try {
      const response = await searchMyRecordPlaces(q, { signal: controller.signal })
      if (current !== sequence) return
      const places = (response?.places || []).filter(place => place?.id != null)
      found.value = { query: q, places }
      const known = new Set(catalogRows('PLACE').map(item => String(item.id)))
      const fresh = places.filter(place => !known.has(String(place.id)))
      if (fresh.length) emit('catalog-places', fresh)
    } catch {
      if (current === sequence) searchFailed.value = true
    } finally {
      if (current === sequence) searching.value = false
    }
  }, SEARCH_DELAY)
})
onBeforeUnmount(cancelSearch)
function moveTab(event) {
  const index = PERSONAL_MAP_TYPES.indexOf(type.value), count = PERSONAL_MAP_TYPES.length
  const next = { ArrowRight: (index + 1) % count, ArrowLeft: (index + count - 1) % count, Home: 0, End: count - 1 }[event.key]
  if (next === undefined) return
  event.preventDefault()
  type.value = PERSONAL_MAP_TYPES[next]
  event.currentTarget.parentElement.children[next]?.focus()
}
function label(layer) {
  const match = (props.catalog[layer.type] || []).find(item => String(item.id) === String(layer.sourceId))
  return match?.name || match?.title || layer.label || '목록에서 사용할 수 없는 항목'
}
</script>

<template>
  <section class="personal-maps" aria-label="내 지도 관리" :aria-busy="busy">
    <h2>내 지도</h2>
    <p>기존 기록을 모아 비공개 지도로 관리합니다.</p>
    <label>지도 선택
      <select :value="selectedMapId ?? ''" :disabled="busy" @change="act('select', $event.target.value || null)">
        <option value="">전체 기록</option>
        <option v-for="map in maps" :key="map.id" :value="map.id">{{ map.name }}</option>
      </select>
    </label>
    <form class="row" @submit.prevent="create">
      <label class="grow">새 지도 이름<input ref="newNameInput" v-model="newName" maxlength="100" :disabled="busy" required></label>
      <button :disabled="busy || !newName.trim()">만들기</button>
    </form>
    <p v-if="error && !reportAtFoot" class="error" role="alert">{{ error }}</p>
    <p v-if="notice && !reportAtFoot" role="status">{{ notice }}</p>
    <template v-if="selected">
      <form class="row" @submit.prevent="act('rename', selected.id, editName)">
        <label class="grow">지도 이름<input v-model="editName" maxlength="100" :disabled="busy" required></label>
        <button :disabled="busy || !editName.trim()">이름 변경</button>
      </form>
      <button v-if="!confirming" type="button" :disabled="busy" @click="confirming = true">지도 삭제</button>
      <div v-else class="confirmation" role="group" aria-label="지도 삭제 확인">
        <p>이 지도만 삭제합니다. 장소, 여행, 경로 원본은 삭제되지 않습니다.</p>
        <button type="button" :disabled="busy" @click="act('remove-map', selected.id); confirming = false">삭제 확인</button>
        <button type="button" :disabled="busy" @click="confirming = false">취소</button>
      </div>
      <div class="personal-maps-add">
        <h3>기록 추가</h3>
        <p>내 기록만 추가할 수 있습니다. 공유 여행은 제외됩니다.</p>
        <input class="personal-maps-add__search" type="search" aria-label="기록 검색" placeholder="이름으로 검색" maxlength="100" autocomplete="off" :value="query" @input="query = $event.target.value">
        <div class="personal-maps-add__tabs" role="tablist" aria-label="기록 종류">
          <button v-for="item in PERSONAL_MAP_TYPES" :id="`personal-maps-tab-${item}`" :key="item" type="button" role="tab" class="personal-maps-add__tab" :aria-selected="type === item" aria-controls="personal-maps-tabpanel" :tabindex="type === item ? 0 : -1" @click="type = item" @keydown="moveTab">{{ names[item] }}</button>
        </div>
        <div id="personal-maps-tabpanel" role="tabpanel" :aria-labelledby="`personal-maps-tab-${type}`">
          <p v-if="searching" role="status">장소를 찾는 중…</p>
          <p v-if="searchFailed" class="error" role="alert">장소를 검색하지 못해 받은 목록에서만 보여 줍니다.</p>
          <p v-if="!matches.length && !searching">{{ query.trim() ? '검색 결과가 없습니다.' : `담을 수 있는 ${names[type]} 기록이 없습니다.` }}</p>
          <div v-show="matches.length" ref="list" class="personal-maps-add__list" role="group" :aria-label="`담을 ${names[type]}`">
            <label v-for="item in visible" :key="itemKey(type, item.id)" class="personal-maps-add__row">
              <input type="checkbox" :checked="inMap.has(itemKey(type, item.id)) || ticked.has(itemKey(type, item.id))" :disabled="busy || inMap.has(itemKey(type, item.id))" @change="tick(item, $event.target.checked)">
              <span class="personal-maps-add__name">{{ itemName(item) }}</span>
              <span v-if="inMap.has(itemKey(type, item.id))" class="personal-maps-add__done">담김</span>
            </label>
            <button v-if="matches.length > limit" type="button" class="personal-maps-add__more" @click="limit += 50">더 보기</button>
          </div>
        </div>
        <div class="personal-maps-add__foot">
          <p v-if="error && reportAtFoot" class="error" role="alert">{{ error }}</p>
          <p v-if="notice && reportAtFoot" role="status">{{ notice }}</p>
          <p v-if="hiddenNote" class="personal-maps-add__note">{{ hiddenNote }} 포함</p>
          <div class="personal-maps-add__actions">
            <button type="button" class="personal-maps-add__submit" :disabled="busy || !ticked.size" @click="addChecked">선택한 {{ ticked.size }}개 담기</button>
            <button v-if="ticked.size" type="button" :disabled="busy" @click="ticked.clear()">선택 해제</button>
          </div>
        </div>
      </div>
      <button v-if="quickAllowed" type="button" :disabled="busy" @click="act('add-layer', selected.id, quickAdd.type, String(quickAdd.sourceId))">현재 선택 항목 추가</button>
      <h3>지도 레이어</h3>
      <p v-if="!selected.layers?.length">추가된 항목이 없습니다.</p>
      <ul v-else>
        <li v-for="(layer, index) in selected.layers" :key="JSON.stringify([layer.type, layer.sourceId])">
          <label class="layer-label"><input type="checkbox" :checked="layer.visible !== false" :disabled="busy" @change="act('set-visible', selected.id, layer.type, layer.sourceId, $event.target.checked)"><span>{{ names[layer.type] || layer.type }}: {{ label(layer) }}</span></label>
          <button type="button" :disabled="busy || index === 0" :aria-label="`${label(layer)} 위로 이동`" @click="act('move-layer', selected.id, layer.type, layer.sourceId, -1)">↑</button>
          <button type="button" :disabled="busy || index === selected.layers.length - 1" :aria-label="`${label(layer)} 아래로 이동`" @click="act('move-layer', selected.id, layer.type, layer.sourceId, 1)">↓</button>
          <button type="button" :disabled="busy" :aria-label="`${label(layer)} 지도에서 제거`" @click="act('remove-layer', selected.id, layer.type, layer.sourceId)">제거</button>
        </li>
      </ul>
      <p>제거해도 원본 기록은 삭제되지 않습니다.</p>
    </template>
  </section>
</template>

<style scoped>
.personal-maps { min-width: 0; padding: .85rem; color: var(--rm-text, #26332a); background: var(--rm-panel, #f4f1e8); border: 1px solid var(--rm-line, #a3b18a); border-radius: .7rem; }
h2, h3 { margin: .5rem 0; } h2 { font-size: 1.05rem; } h3 { font-size: .95rem; } p { margin: .45rem 0; font-size: .85rem; }
label { display: block; min-width: 0; font-size: .85rem; } select, input:not([type=checkbox]) { display: block; box-sizing: border-box; width: 100%; min-width: 0; margin: .25rem 0 .5rem; padding: .5rem; color: inherit; background: var(--rm-surface, #faf8f2); border: 1px solid var(--rm-line, #a3b18a); border-radius: .35rem; }
button { min-height: 2.5rem; padding: .4rem .65rem; color: inherit; background: var(--rm-surface, #faf8f2); border: 1px solid var(--rm-line, #a3b18a); border-radius: .35rem; cursor: pointer; }
button:disabled { opacity: .55; cursor: default; } :is(button, input, select):focus-visible { outline: 3px solid var(--rm-focus, #588157); outline-offset: 2px; }
.row { display: flex; align-items: end; gap: .4rem; flex-wrap: wrap; margin: .5rem 0; } .grow { flex: 1 1 9rem; } .row button { margin-bottom: .5rem; }
ul { list-style: none; margin: 0; padding: 0; } li { display: flex; align-items: center; gap: .5rem; padding: .3rem 0; } .layer-label { display: flex; align-items: center; gap: .4rem; flex: 1; overflow-wrap: anywhere; } .error { color: var(--rm-danger-text, #a3402c); } .confirmation { border: 1px solid var(--rm-line, #a3b18a); padding: .5rem; }
/* The list scrolls on its own and the button sticks to the bottom of the sheet while this block is in view. */
.layer-label input { flex: 0 0 auto; width: 1.15rem; height: 1.15rem; min-height: 0; margin: 0; }
.personal-maps-add__tabs { display: flex; gap: .25rem; margin-bottom: .25rem; }
.personal-maps-add__tabs button { flex: 1 1 0; min-width: 0; padding-inline: .25rem; white-space: nowrap; }
.personal-maps-add__list { max-height: min(18rem, 36vh); overflow-y: auto; overscroll-behavior: contain; border: 1px solid var(--rm-line, #a3b18a); border-radius: .35rem; }
.personal-maps-add__row { display: flex; align-items: center; gap: .5rem; min-height: 44px; padding: .25rem .5rem; box-sizing: border-box; cursor: pointer; }
.personal-maps-add__row + .personal-maps-add__row { border-top: 1px solid var(--rm-line, #a3b18a); }
.personal-maps-add__row:has(input:disabled) { cursor: default; }
.personal-maps-add__row input { flex: 0 0 auto; width: 1.15rem; height: 1.15rem; margin: 0; }
.personal-maps-add__name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.personal-maps-add__done { flex: 0 0 auto; font-weight: 700; }
.personal-maps-add__more { display: block; width: calc(100% - 1rem); margin: .5rem; }
.personal-maps-add__foot { position: sticky; bottom: 0; z-index: 1; padding: .4rem 0; background: var(--rm-panel, #f4f1e8); }
.personal-maps-add__foot p { margin: 0 0 .35rem; }
.personal-maps-add__actions { display: flex; gap: .4rem; }
.personal-maps-add__submit { flex: 1; font-weight: 700; }
html body .app-shell .personal-maps .personal-maps-add :is(.personal-maps-add__name, .personal-maps-add__done, .personal-maps-add__tab, .personal-maps-add__more):not(#_) { color: var(--rm-text, #26332a) !important; -webkit-text-fill-color: var(--rm-text, #26332a) !important; }
html body .app-shell .personal-maps button.personal-maps-add__tab:not(#_) { background: var(--rm-surface, #faf8f2) !important; box-shadow: none !important; text-shadow: none !important; }
html body .app-shell .personal-maps button.personal-maps-add__tab[aria-selected='true']:not(#_) { font-weight: 800; border-color: var(--rm-text, #26332a) !important; box-shadow: inset 0 -3px 0 var(--rm-text, #26332a) !important; }
html body .app-shell .personal-maps button.personal-maps-add__submit:not(#_) { background: var(--rm-accent, #3a5a40) !important; border-color: var(--rm-accent, #3a5a40) !important; color: var(--rm-accent-contrast, #fff) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #fff) !important; }
@media (max-width: 760px) {
  .personal-maps button, .personal-maps select, .personal-maps input:not([type=checkbox]) { min-height: 44px; }
  /* Three rows: search, tabs, list and button fit the 40dvh bottom sheet together. */
  .personal-maps-add__list { max-height: 8.5rem; }
}
</style>
