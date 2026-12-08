<script setup>
import { onMounted, ref } from 'vue'
import { fetchLayoutSetting, saveLayoutSetting } from '../lib/api'

const emit = defineEmits(['change'])
const scope = 'household-menu-visibility'
const groups = [
  { label: '가계부 메뉴', items: [
    ['dashboard', '대시보드'], ['calendar', '달력 가계부'], ['recurring-ledger', '정기결제'],
    ['record-shares', '기록 공유'], ['travel-ledger', '여행 가계부'], ['ledger-analysis', '가계부 분석'],
    ['stats-search', '검색'], ['stats-trash', '휴지통'], ['import', 'Data'], ['management', '분류 관리'],
  ] },
  { label: '빠른 이동', items: [['scroll-top', '위로'], ['scroll-bottom', '아래로'], ['history', '변경 이력']] },
]
const known = new Set(groups.flatMap(group => group.items.map(([key]) => key)))
const visible = ref(false), loading = ref(true), busy = ref(false), error = ref(''), loadFailed = ref(false)
const hidden = ref([]), draft = ref([])

function normalize(value) {
  // Preserve unknown keys so an older client does not erase newer preferences.
  return Array.isArray(value) ? [...new Set(value.filter(key => typeof key === 'string' && key.length <= 80))] : []
}
async function load() {
  loading.value = true
  error.value = ''
  loadFailed.value = false
  try {
    const result = await fetchLayoutSetting(scope)
    hidden.value = normalize(result?.payload?.hidden)
    draft.value = [...hidden.value]
    emit('change', hidden.value)
  } catch {
    loadFailed.value = true
    error.value = '메뉴 설정을 불러오지 못했습니다. 다시 시도해 주세요.'
  } finally { loading.value = false }
}
function open() {
  draft.value = [...hidden.value]
  visible.value = true
}
function setChecked(key, checked) {
  draft.value = checked ? draft.value.filter(item => item !== key) : [...new Set([...draft.value, key])]
}
function showAll() {
  draft.value = draft.value.filter(key => !known.has(key))
}
async function save() {
  if (busy.value || loading.value || loadFailed.value) return
  error.value = ''
  busy.value = true
  try {
    await saveLayoutSetting(scope, { hidden: draft.value })
    hidden.value = [...draft.value]
    emit('change', hidden.value)
    visible.value = false
  } catch {
    error.value = '메뉴 설정을 저장하지 못했습니다. 다시 시도해 주세요.'
  } finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <div class="household-menu-settings">
    <button type="button" class="button button--secondary" :aria-expanded="visible" aria-controls="household-menu-settings" @click="visible ? visible = false : open()">메뉴 표시 설정</button>
    <section v-if="visible" id="household-menu-settings" class="household-menu-settings__panel" aria-label="메뉴 표시 설정" @keydown.esc.stop="visible = false">
      <p>상단에 표시할 메뉴와 빠른 이동 버튼을 선택하세요. 숨긴 기능은 언제든 다시 표시할 수 있습니다.</p>
      <p v-if="loading" role="status">설정을 불러오는 중입니다.</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <button v-if="loadFailed" type="button" class="button button--secondary" :disabled="busy" @click="load">설정 다시 불러오기</button>
      <template v-if="!loading && !loadFailed">
        <fieldset v-for="group in groups" :key="group.label" :disabled="busy">
          <legend>{{ group.label }}</legend>
          <div class="household-menu-settings__choices">
            <label v-for="[key, label] in group.items" :key="key"><input type="checkbox" :checked="!draft.includes(key)" @change="setChecked(key, $event.target.checked)" /> {{ label }}</label>
          </div>
        </fieldset>
        <div class="household-menu-settings__actions">
          <button type="button" class="button button--ghost" :disabled="busy" @click="showAll">모두 표시</button>
          <button type="button" class="button button--secondary" :disabled="busy" @click="visible = false">취소</button>
          <button type="button" class="button button--primary" :disabled="busy" @click="save">{{ busy ? '저장 중...' : '저장' }}</button>
        </div>
      </template>
    </section>
  </div>
</template>

<style scoped>
.household-menu-settings { margin-top: 10px; }
.household-menu-settings__panel { margin-top: 8px; padding: 14px; border: 1px solid var(--line); background: var(--surface-soft); }
.household-menu-settings__panel p { margin: 0 0 10px; line-height: 1.5; }
.household-menu-settings__panel fieldset { border: 0; padding: 0; margin: 12px 0; min-width: 0; }
.household-menu-settings__panel legend { font-weight: 700; margin-bottom: 6px; }
.household-menu-settings__choices { display: flex; flex-wrap: wrap; gap: 6px 14px; }
.household-menu-settings__choices label { display: inline-flex; align-items: center; gap: 5px; min-height: 36px; }
.household-menu-settings__choices input { accent-color: var(--brand-readable-strong); }
.household-menu-settings__actions { display: flex; flex-wrap: wrap; gap: 6px; }
</style>
