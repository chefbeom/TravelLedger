<script setup>
import { computed, onMounted, ref, useId } from 'vue'
import { fetchLayoutSetting, saveLayoutSetting } from '../lib/api'

const props = defineProps({ separateEntryLayout: { type: Boolean, default: false } })
const emit = defineEmits(['change'])
const scope = 'household-menu-visibility'
const groups = computed(() => [
  { label: '가계부 메뉴', items: [
    ['dashboard', '대시보드'], ['calendar', '달력 가계부'],
    ...(props.separateEntryLayout ? [['simple-entry', '간단 입력']] : []),
    ['recurring-ledger', '정기결제'],
    ['record-shares', '기록 공유'], ['travel-ledger', '여행 가계부'], ['ledger-analysis', '가계부 분석'],
    ['stats-search', '검색'], ['stats-trash', '휴지통'], ['import', 'Data'], ['management', '분류 관리'],
  ] },
  { label: '빠른 이동', items: [['scroll-top', '위로'], ['scroll-bottom', '아래로'], ['history', '변경 이력']] },
])
const known = computed(() => new Set(groups.value.flatMap(group => group.items.map(([key]) => key))))
const dialog = ref(null), trigger = ref(null), titleId = useId()
const loading = ref(true), busy = ref(false), error = ref(''), loadFailed = ref(false)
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
  if (!loadFailed.value) error.value = ''
  dialog.value?.showModal()
}
function close() { if (!busy.value) dialog.value?.close() }
function setChecked(key, checked) {
  draft.value = checked ? draft.value.filter(item => item !== key) : [...new Set([...draft.value, key])]
}
function showAll() {
  draft.value = draft.value.filter(key => !known.value.has(key))
}
async function save() {
  if (busy.value || loading.value || loadFailed.value) return
  error.value = ''
  busy.value = true
  try {
    await saveLayoutSetting(scope, { hidden: draft.value })
    hidden.value = [...draft.value]
    emit('change', hidden.value)
    dialog.value?.close()
  } catch {
    error.value = '메뉴 설정을 저장하지 못했습니다. 다시 시도해 주세요.'
  } finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <div class="household-menu-settings">
    <button ref="trigger" type="button" class="button button--secondary" aria-haspopup="dialog" @click="open">메뉴 표시 설정</button>
    <dialog ref="dialog" class="household-menu-settings__panel" :aria-labelledby="titleId" @cancel.prevent.stop="close" @close="trigger?.focus({ preventScroll: true })">
      <h2 :id="titleId">메뉴 표시 설정</h2>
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
      </template>
      <footer class="household-menu-settings__actions">
        <button type="button" class="button button--ghost" :disabled="busy || loading || loadFailed" @click="showAll">모두 표시</button>
        <button type="button" class="button button--secondary" :disabled="busy" autofocus @click="close">취소</button>
        <button type="button" class="button button--primary" :disabled="busy || loading || loadFailed" @click="save">{{ busy ? '저장 중...' : '저장' }}</button>
      </footer>
    </dialog>
  </div>
</template>

<style scoped>
.household-menu-settings { margin-top: 10px; }
.household-menu-settings__panel { box-sizing: border-box; width: min(37rem, calc(100% - 24px)); max-height: calc(100dvh - 24px); margin: auto; padding: clamp(16px, 4vw, 28px); border: 1px solid var(--ledger-border); border-radius: 20px !important; background: var(--ledger-inner); color: var(--ledger-text); box-shadow: 0 20px 72px #0004; overscroll-behavior: contain; }
.household-menu-settings__panel::backdrop { background: #101e1799; }
.household-menu-settings__panel h2 { margin: 0 0 6px; font-size: 1.3rem; }
.household-menu-settings__panel p { margin: 0 0 10px; line-height: 1.55; color: var(--ledger-muted); }
.household-menu-settings__panel p[role='alert'] { color: var(--ledger-expense); }
.household-menu-settings__panel fieldset { border: 0; padding: 0; margin: 20px 0; min-width: 0; }
.household-menu-settings__panel legend { font-weight: 700; margin-bottom: 8px; }
.household-menu-settings__choices { display: flex; flex-wrap: wrap; gap: 8px; }
.household-menu-settings__choices label { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 13px; border: 1px solid var(--ledger-border); border-radius: 999px !important; cursor: pointer; }
.household-menu-settings__choices label:has(:checked) { border-color: var(--ledger-accent); background: var(--ledger-status); font-weight: 700; }
.household-menu-settings__choices input { margin: 0; width: 1.05em; height: 1.05em; accent-color: var(--ledger-accent); }
.household-menu-settings__actions { display: flex; flex-wrap: wrap; gap: 8px; border-top: 1px solid var(--ledger-border); padding-top: 16px; margin-top: 18px; }
.household-menu-settings__actions > :first-child { margin-inline-end: auto; }
html body .household-menu-settings__panel .button { border-radius: 10px !important; min-height: 44px; }
html body .household-menu-settings__panel .button--primary { background: var(--ledger-accent) !important; border-color: var(--ledger-accent) !important; color: var(--ledger-accent-text) !important; -webkit-text-fill-color: var(--ledger-accent-text) !important; }
</style>
