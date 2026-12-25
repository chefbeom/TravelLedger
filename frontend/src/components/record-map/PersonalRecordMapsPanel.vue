<script setup>
import { computed, ref, watch } from 'vue'
import { PERSONAL_MAP_TYPES } from '../../lib/personalRecordMaps.js'

// catalog: { PLACE: [{id,name,collectionIds}], COLLECTION: [...],
// TRAVEL_PLAN: [...], INDEPENDENT_ROUTE: [...] }; owned records only.
// quickAdd: optional {type,sourceId}, selected by the host from its own catalog.
const props = defineProps({
  maps: { type: Array, default: () => [] }, selectedMapId: { type: [String, Number], default: null },
  catalog: { type: Object, default: () => ({}) }, quickAdd: { type: Object, default: null },
  busy: Boolean, error: { type: String, default: '' }, notice: { type: String, default: '' },
})
const emit = defineEmits(['select', 'create', 'rename', 'remove-map', 'add-layer', 'remove-layer', 'set-visible', 'move-layer'])
const names = { PLACE: '장소', COLLECTION: '모음', TRAVEL_PLAN: '여행', INDEPENDENT_ROUTE: '내 경로' }
const selected = computed(() => props.maps.find(map => String(map.id) === String(props.selectedMapId)) || null)
const newName = ref(''), editName = ref(''), type = ref('PLACE'), sourceId = ref(''), confirming = ref(false)
const choices = computed(() => Array.isArray(props.catalog[type.value]) ? props.catalog[type.value] : [])
const quickAllowed = computed(() => PERSONAL_MAP_TYPES.includes(props.quickAdd?.type) && (props.catalog[props.quickAdd.type] || []).some(item => String(item.id) === String(props.quickAdd.sourceId)))
watch(selected, map => { editName.value = map?.name || ''; confirming.value = false }, { immediate: true })
watch(type, () => { sourceId.value = '' })
const newNameInput = ref(null)
defineExpose({ focusCreate: () => newNameInput.value?.focus() })
function create() { if (newName.value.trim()) emit('create', newName.value.trim()) }
function add() { if (selected.value && sourceId.value) emit('add-layer', selected.value.id, type.value, sourceId.value) }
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
      <select :value="selectedMapId ?? ''" :disabled="busy" @change="emit('select', $event.target.value || null)">
        <option value="">전체 기록</option>
        <option v-for="map in maps" :key="map.id" :value="map.id">{{ map.name }}</option>
      </select>
    </label>
    <form class="row" @submit.prevent="create">
      <label class="grow">새 지도 이름<input ref="newNameInput" v-model="newName" maxlength="100" :disabled="busy" required></label>
      <button :disabled="busy || !newName.trim()">만들기</button>
    </form>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <template v-if="selected">
      <form class="row" @submit.prevent="emit('rename', selected.id, editName)">
        <label class="grow">지도 이름<input v-model="editName" maxlength="100" :disabled="busy" required></label>
        <button :disabled="busy || !editName.trim()">이름 변경</button>
      </form>
      <button v-if="!confirming" type="button" :disabled="busy" @click="confirming = true">지도 삭제</button>
      <div v-else class="confirmation" role="group" aria-label="지도 삭제 확인">
        <p>이 지도만 삭제합니다. 장소, 여행, 경로 원본은 삭제되지 않습니다.</p>
        <button type="button" :disabled="busy" @click="emit('remove-map', selected.id); confirming = false">삭제 확인</button>
        <button type="button" :disabled="busy" @click="confirming = false">취소</button>
      </div>
      <h3>기록 추가</h3>
      <p>내 기록만 추가할 수 있습니다. 공유 여행은 제외됩니다.</p>
      <form @submit.prevent="add">
        <label>종류<select v-model="type" :disabled="busy"><option v-for="item in PERSONAL_MAP_TYPES" :key="item" :value="item">{{ names[item] }}</option></select></label>
        <label>내 기록<select v-model="sourceId" :disabled="busy"><option value="">항목 선택</option><option v-for="item in choices" :key="item.id" :value="String(item.id)">{{ item.name || item.title || item.id }}</option></select></label>
        <button :disabled="busy || !sourceId">추가</button>
      </form>
      <button v-if="quickAllowed" type="button" :disabled="busy" @click="emit('add-layer', selected.id, quickAdd.type, String(quickAdd.sourceId))">현재 선택 항목 추가</button>
      <h3>지도 레이어</h3>
      <p v-if="!selected.layers?.length">추가된 항목이 없습니다.</p>
      <ul v-else>
        <li v-for="(layer, index) in selected.layers" :key="JSON.stringify([layer.type, layer.sourceId])">
          <label class="layer-label"><input type="checkbox" :checked="layer.visible !== false" :disabled="busy" @change="emit('set-visible', selected.id, layer.type, layer.sourceId, $event.target.checked)"><span>{{ names[layer.type] || layer.type }}: {{ label(layer) }}</span></label>
          <button type="button" :disabled="busy || index === 0" :aria-label="`${label(layer)} 위로 이동`" @click="emit('move-layer', selected.id, layer.type, layer.sourceId, -1)">↑</button>
          <button type="button" :disabled="busy || index === selected.layers.length - 1" :aria-label="`${label(layer)} 아래로 이동`" @click="emit('move-layer', selected.id, layer.type, layer.sourceId, 1)">↓</button>
          <button type="button" :disabled="busy" :aria-label="`${label(layer)} 지도에서 제거`" @click="emit('remove-layer', selected.id, layer.type, layer.sourceId)">제거</button>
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
</style>
