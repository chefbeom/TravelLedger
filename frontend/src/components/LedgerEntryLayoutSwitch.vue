<script setup>
import { nextTick, onMounted, ref, useId } from 'vue'
import { fetchLayoutSetting, saveLayoutSetting } from '../lib/api'
import {
  DEFAULT_LEDGER_ENTRY_LAYOUT, LEDGER_ENTRY_LAYOUT_SCOPE, cacheLedgerEntryLayout,
  ledgerEntryLayoutPayload, normalizeLedgerEntryLayout, readCachedLedgerEntryLayout,
} from '../lib/ledgerEntryLayout.js'

const props = defineProps({ userId: { type: [Number, String], default: null } })
const emit = defineEmits(['change'])
const dialog = ref(null), trigger = ref(null), titleId = useId(), groupName = useId()
const mode = ref(readCachedLedgerEntryLayout(props.userId) ?? DEFAULT_LEDGER_ENTRY_LAYOUT)
const draft = ref(mode.value)
const loading = ref(true), busy = ref(false), error = ref(''), loadFailed = ref(false)

async function load() {
  loading.value = true
  error.value = ''
  loadFailed.value = false
  try {
    const result = await fetchLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE)
    mode.value = normalizeLedgerEntryLayout(result?.payload)
    draft.value = mode.value
    cacheLedgerEntryLayout(props.userId, mode.value)
    emit('change', { mode: mode.value, saved: false })
  } catch {
    loadFailed.value = true
    error.value = '입력 화면 구성을 불러오지 못했습니다. 다시 시도해 주세요.'
  } finally { loading.value = false }
}
function open() {
  draft.value = mode.value
  if (!loadFailed.value) error.value = ''
  dialog.value?.showModal()
  // 창의 첫 포커스는 첫 번째 선택지에 간다. 지금 고른 쪽으로 옮긴다.
  nextTick(() => dialog.value?.querySelector('input[type="radio"]:checked')?.focus())
}
function close() { if (!busy.value) dialog.value?.close() }
async function save() {
  if (busy.value || loading.value || loadFailed.value) return
  if (draft.value === mode.value) {
    dialog.value?.close()
    return
  }
  error.value = ''
  busy.value = true
  try {
    await saveLayoutSetting(LEDGER_ENTRY_LAYOUT_SCOPE, ledgerEntryLayoutPayload(draft.value))
    mode.value = draft.value
    cacheLedgerEntryLayout(props.userId, mode.value)
    emit('change', { mode: mode.value, saved: true })
    dialog.value?.close()
  } catch {
    error.value = '입력 화면 구성을 저장하지 못했습니다. 다시 시도해 주세요.'
  } finally { busy.value = false }
}
onMounted(load)
</script>

<template>
  <div class="ledger-entry-layout-switch">
    <button ref="trigger" type="button" class="button button--secondary" aria-haspopup="dialog" data-entry-layout-trigger @click="open">입력 화면 구성</button>
    <dialog ref="dialog" class="ledger-entry-layout-switch__panel" :aria-labelledby="titleId" @cancel.prevent.stop="close" @close="trigger?.focus({ preventScroll: true })">
      <h2 :id="titleId">입력 화면 구성</h2>
      <p>달력과 거래 입력을 한 화면에서 볼지, 따로 볼지 고릅니다. 이 계정으로 쓰는 모든 기기에 적용됩니다.</p>
      <p v-if="loading" role="status">설정을 불러오는 중입니다.</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <button v-if="loadFailed" type="button" class="button button--secondary" :disabled="busy" @click="load">설정 다시 불러오기</button>
      <fieldset v-if="!loading && !loadFailed" :disabled="busy">
        <legend>보기 방식</legend>
        <label class="ledger-entry-layout-switch__option">
          <input v-model="draft" type="radio" :name="groupName" value="combined" />
          <span><strong>함께 보기</strong> <small>달력 가계부 화면에 달력과 거래 입력을 함께 표시합니다.</small></span>
        </label>
        <label class="ledger-entry-layout-switch__option">
          <input v-model="draft" type="radio" :name="groupName" value="separate" />
          <span><strong>따로 보기</strong> <small>달력 가계부에는 달력만 표시하고, 거래 입력은 '간단 입력' 메뉴에서 합니다. 달력 옆 빈자리는 '대시보드 편집'에서 달력을 넓혀 채울 수 있습니다.</small></span>
        </label>
      </fieldset>
      <footer class="ledger-entry-layout-switch__actions">
        <button type="button" class="button button--secondary" :disabled="busy" @click="close">취소</button>
        <button type="button" class="button button--primary" :disabled="busy || loading || loadFailed" @click="save">{{ busy ? '저장 중...' : '저장' }}</button>
      </footer>
    </dialog>
  </div>
</template>

<style scoped>
.ledger-entry-layout-switch { margin-top: 10px; }
.ledger-entry-layout-switch__panel { box-sizing: border-box; width: min(34rem, calc(100% - 24px)); max-height: calc(100dvh - 24px); overflow: auto; margin: auto; padding: clamp(16px, 4vw, 28px); border: 1px solid var(--ledger-border); border-radius: 20px !important; background: var(--ledger-inner); color: var(--ledger-text); box-shadow: 0 20px 72px #0004; overscroll-behavior: contain; }
.ledger-entry-layout-switch__panel::backdrop { background: #101e1799; }
.ledger-entry-layout-switch__panel h2 { margin: 0 0 6px; font-size: 1.3rem; }
.ledger-entry-layout-switch__panel p { margin: 0 0 10px; line-height: 1.55; color: var(--ledger-muted); }
/* 전역 문단 색 규칙이 !important 라서 오류 색은 같은 접두로 다시 정한다. */
html body .app-shell.app-shell .ledger-entry-layout-switch__panel p[role='alert'] { color: var(--ledger-expense) !important; -webkit-text-fill-color: var(--ledger-expense) !important; }
.ledger-entry-layout-switch__panel fieldset { border: 0; padding: 0; margin: 20px 0; min-width: 0; }
.ledger-entry-layout-switch__panel legend { font-weight: 700; margin-bottom: 8px; }
.ledger-entry-layout-switch__option { display: flex; align-items: flex-start; gap: 10px; min-height: 44px; padding: 12px 14px; border: 1px solid var(--ledger-border); border-radius: 12px !important; cursor: pointer; }
.ledger-entry-layout-switch__option + .ledger-entry-layout-switch__option { margin-top: 8px; }
.ledger-entry-layout-switch__option:has(:checked) { border-color: var(--ledger-accent); background: var(--ledger-status); }
.ledger-entry-layout-switch__option input { flex: none; margin: 0.2em 0 0; padding: 0; width: 1.15em; height: 1.15em; min-height: 0; accent-color: var(--ledger-accent); }
.ledger-entry-layout-switch__option small { display: block; margin-top: 4px; line-height: 1.55; }
.ledger-entry-layout-switch__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; border-top: 1px solid var(--ledger-border); padding-top: 16px; margin-top: 18px; }
html body .ledger-entry-layout-switch__panel .button { border-radius: 10px !important; min-height: 44px; }
html body .ledger-entry-layout-switch__panel .button--primary { background: var(--ledger-accent) !important; border-color: var(--ledger-accent) !important; color: var(--ledger-accent-text) !important; -webkit-text-fill-color: var(--ledger-accent-text) !important; }
</style>
