<script setup>
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { fetchLayoutSetting } from '../lib/api'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import { ledgerEntryCapabilities } from '../lib/ledgerEntryCapabilities'
import { clampIsoDate, resolveEntryKeyAction, shiftIsoDate } from '../lib/ledgerEntryLayout.js'
import AmountPrivacySlot from './AmountPrivacySlot.vue'
import LedgerEntryEditor from './LedgerEntryEditor.vue'
import ReceiptPhotoButton from './ReceiptPhotoButton.vue'

// 선언하지 않은 속성과 이벤트는 안쪽 입력 폼으로 그대로 넘긴다.
defineOptions({ inheritAttrs: false })

const props = defineProps({
  ready: { type: Boolean, default: false },
  isLoading: { type: Boolean, default: false },
  feedback: { type: String, default: '' },
  errorMessage: { type: String, default: '' },
  recentRows: { type: Array, default: () => [] },
  lastSavedEntryId: { type: [Number, String], default: null },
  undoableEntryId: { type: [Number, String], default: null },
  entryForm: { type: Object, required: true },
  entryDateLimit: { type: Object, default: () => ({ min: '', max: '' }) },
  isEditingEntry: { type: Boolean, default: false },
  isSubmitting: { type: Boolean, default: false },
  undoEntryActionLabel: { type: String, default: '등록 취소' },
  formatCurrency: { type: Function, required: true },
  formatShortDate: { type: Function, required: true },
})

const emit = defineEmits([
  'submit-entry',
  'undo-entry-action',
  'edit-recent-entry',
  'delete-recent-entry',
  'view-recent-entry',
  'cancel-edit',
  'open-calendar',
])

const { hidden } = useAmountPrivacy()
const rootRef = ref(null)
const recentTitleId = useId()
const receiptOcrEnabled = ref(true)
const shareAfterSaveEnabled = ref(false)

async function loadDisplaySettings() {
  try {
    const response = await fetchLayoutSetting('household-calendar-view')
    const payload = response?.payload
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      receiptOcrEnabled.value = payload.receiptOcrPanelEnabled !== false
      shareAfterSaveEnabled.value = payload.shareAfterSaveEnabled === true
    }
  } catch {
    // 표시 설정을 못 읽어도 입력은 기본값으로 계속한다.
  }
}

function todayIsoDate() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

// entryForm 은 부모의 reactive 객체다. 달력 기준일은 옮기지 않고 폼 날짜만 바꾼다.
function shiftEntryDate(offset) {
  const { min, max } = props.entryDateLimit || {}
  props.entryForm.entryDate = shiftIsoDate(props.entryForm.entryDate, offset, { min, max, fallback: todayIsoDate() })
}

function setEntryDateToToday() {
  const { min, max } = props.entryDateLimit || {}
  props.entryForm.entryDate = clampIsoDate(todayIsoDate(), { min, max })
}

function isMobileLayout() {
  return document.documentElement.getAttribute('data-layout-mode') === 'mobile'
}

function entryField(name) {
  return rootRef.value?.querySelector(`[data-entry-field="${name}"]`) || null
}

function amountField() {
  return entryField('amount') || entryField('foreign-amount') || entryField('title')
}

// 휴대폰에서는 폼이 화면보다 길어 'nearest' 면 아래쪽에 서게 된다. 폼의 처음을 보인다.
function focusEntryForm() {
  const block = isMobileLayout() ? 'start' : 'nearest'
  // 휴대폰에서 거래 시트·영수증 창이 막 닫힌 때에는 뒤 화면이 아직 고정돼 있고, 풀릴 때 이전 위치로
  // 되돌아간다. 고정이 풀린 뒤(두 프레임)에 스크롤해야 입력 폼에 남는다.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    rootRef.value?.querySelector('.household-entry-panel')?.scrollIntoView({ block, behavior: 'smooth' })
  }))
  if (isMobileLayout()) return
  const field = amountField()
  field?.focus({ preventScroll: true })
  field?.select?.()
}

// 휴대폰에서는 코드가 키보드를 다시 띄우지 않는다.
function afterSave() {
  if (isMobileLayout()) return
  amountField()?.focus()
}

function focusReceiptTrigger() {
  rootRef.value?.querySelector('.household-entry-panel__receipt-button')?.focus()
}

defineExpose({ focusEntryForm, afterSave, focusReceiptTrigger })

// 화면이 뜬 직후의 자동 포커스. 연결부가 먼저 옮겨 둔 포커스(영수증 버튼 등)는 뺏지 않는다.
function focusAmountOnOpen() {
  if (!props.ready || rootRef.value?.contains(document.activeElement)) return
  afterSave()
}

onMounted(() => {
  loadDisplaySettings()
  nextTick(focusAmountOnOpen)
})

watch(() => props.ready, (ready) => {
  if (ready) nextTick(focusAmountOnOpen)
})

function handleKeydown(event) {
  const target = event.target
  if (!target?.closest?.('.household-entry-panel')) return
  const field = target.closest('[data-entry-field]')?.dataset.entryField
  const control = target.tagName === 'SELECT' ? 'select' : target.type === 'date' ? 'date' : undefined
  const action = resolveEntryKeyAction({
    key: event.key,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    isComposing: event.isComposing,
    keyCode: event.keyCode,
    field,
    control,
    editing: props.isEditingEntry,
    submitting: props.isSubmitting,
  })
  if (!action) return
  event.preventDefault()
  if (action === 'focus-title') {
    const title = entryField('title')
    title?.focus()
    title?.select?.()
  } else if (action === 'submit') {
    emit('submit-entry')
  } else if (action === 'cancel-edit') {
    emit('cancel-edit')
  }
}

// 줄마다 보일 버튼. 금액 숨김 중에는 제목·금액이 드러나는 동작(수정·삭제·되돌리기)을 그리지 않는다.
const recentItems = computed(() => props.recentRows.map((row) => {
  const entry = row.entry
  const capabilities = ledgerEntryCapabilities(entry)
  const isSplit = row.splitCount > 1
  const isFullyEditable = capabilities.editMode === 'FULL'
  const canChange = !hidden.value && isFullyEditable
  const category = [entry.categoryGroupName, entry.categoryDetailName].filter(Boolean).join('·')
  const payment = entry.entryType === 'EXPENSE' ? entry.paymentMethodName : ''
  return {
    row,
    entry,
    isSplit,
    meta: [category, payment].filter(Boolean).join(' · '),
    justSaved: String(row.id) === String(props.lastSavedEntryId),
    showEdit: canChange,
    showDelete: canChange && !isSplit && capabilities.canDelete,
    showUndo: canChange && !isSplit && String(row.id) === String(props.undoableEntryId),
    showView: isSplit || !isFullyEditable,
  }
}))

function actionLabel(entry, action) {
  return hidden.value ? null : `'${entry.title}' ${action}`
}
</script>

<template>
  <div ref="rootRef" class="workspace-stack ledger-simple-entry" data-simple-entry @keydown="handleKeydown">
    <header class="ledger-simple-entry__header">
      <div class="ledger-simple-entry__intro">
        <h2>간단 입력</h2>
        <p>달력 없이 거래만 빠르게 입력합니다.</p>
        <p class="ledger-simple-entry__keys">Enter: 금액 → 제목 → 저장 · Ctrl+Enter: 어디서든 저장 · Esc: 수정 그만두기</p>
      </div>
      <div class="ledger-simple-entry__header-tools">
        <AmountPrivacySlot page />
        <button type="button" class="button button--secondary" data-simple-entry-open-calendar @click="emit('open-calendar')">달력에서 보기</button>
      </div>
    </header>

    <p v-if="!ready && isLoading" class="ledger-simple-entry__placeholder" role="status">입력 화면을 준비하고 있습니다.</p>
    <p v-else-if="!ready" class="ledger-simple-entry__placeholder" role="alert">가계부 기본 정보를 불러오지 못했습니다. 화면을 새로 고쳐 주세요.</p>

    <div v-else class="ledger-simple-entry__layout">
      <div class="ledger-simple-entry__form">
        <LedgerEntryEditor
          v-bind="$attrs"
          :entry-form="entryForm"
          :entry-date-limit="entryDateLimit"
          :is-editing-entry="isEditingEntry"
          :is-submitting="isSubmitting"
          :undo-entry-action-label="undoEntryActionLabel"
          :format-currency="formatCurrency"
          :format-short-date="formatShortDate"
          :receipt-ocr-enabled="receiptOcrEnabled"
          :share-after-save-enabled="shareAfterSaveEnabled"
          @submit-entry="emit('submit-entry')"
          @undo-entry-action="emit('undo-entry-action')"
          @shift-entry-date="shiftEntryDate"
          @entry-date-today="setEntryDateToToday"
        >
          <template #actions-status>
            <p class="ledger-simple-entry__status" :class="{ 'ledger-simple-entry__status--error': Boolean(errorMessage) }" aria-live="polite" data-simple-entry-status>{{ errorMessage || feedback }}</p>
          </template>
          <template #actions-extra>
            <button v-if="isEditingEntry" type="button" class="button button--ghost" :disabled="isSubmitting" data-simple-entry-cancel-edit @click="emit('cancel-edit')">수정 그만두기</button>
          </template>
        </LedgerEntryEditor>
      </div>

      <section class="panel ledger-simple-entry__recent" :aria-labelledby="recentTitleId">
        <div class="panel__header">
          <h2 :id="recentTitleId">방금 입력한 내역</h2>
          <span class="panel__badge">{{ recentRows.length }}건</span>
        </div>
        <p v-if="!recentRows.length" class="ledger-simple-entry__empty">아직 이 화면에서 입력한 내역이 없습니다. 저장하면 여기에 바로 나타납니다.</p>
        <ul v-else class="ledger-simple-entry__list" data-simple-entry-recent>
          <li
            v-for="item in recentItems"
            :key="item.row.id"
            class="ledger-simple-entry__row"
            :data-recent-entry-id="item.row.id"
            :data-entry-type="item.entry.entryType"
            :data-just-saved="item.justSaved ? 'true' : null"
          >
            <div class="ledger-simple-entry__row-main">
              <span>{{ formatShortDate(item.entry.entryDate) }}</span>
              <span>{{ item.entry.entryType === 'INCOME' ? '수입' : '지출' }}</span>
              <strong>{{ hidden ? '거래' : item.entry.title }}</strong>
              <span v-if="item.isSplit" class="ledger-simple-entry__split">분할 {{ item.row.splitCount }}건</span>
            </div>
            <div class="ledger-simple-entry__row-meta">{{ item.meta }}</div>
            <strong class="ledger-simple-entry__row-amount">{{ hidden ? '•••' : formatCurrency(item.row.amount) }}</strong>
            <div class="ledger-simple-entry__row-actions">
              <button v-if="item.showEdit" type="button" class="button button--ghost" data-recent-action="edit" :aria-label="actionLabel(item.entry, '수정')" @click="emit('edit-recent-entry', item.row)">수정</button>
              <button v-if="item.showDelete" type="button" class="button button--ghost" data-recent-action="delete" :aria-label="actionLabel(item.entry, '삭제')" @click="emit('delete-recent-entry', item.entry)">삭제</button>
              <button v-if="item.showUndo" type="button" class="button button--secondary" data-recent-action="undo" :disabled="isSubmitting" :aria-label="actionLabel(item.entry, undoEntryActionLabel)" @click="emit('undo-entry-action')">{{ undoEntryActionLabel }}</button>
              <button v-if="item.showView" type="button" class="button button--ghost" data-recent-action="view" :aria-label="actionLabel(item.entry, '달력에서 보기')" @click="emit('view-recent-entry', item.entry)">달력에서 보기</button>
              <ReceiptPhotoButton :analysis-id="item.entry.receiptAnalysisId" />
            </div>
          </li>
        </ul>
        <p v-if="hidden && recentRows.length" class="ledger-simple-entry__hint">금액 숨김 중에는 내역을 수정하거나 삭제할 수 없습니다.</p>
        <p class="ledger-simple-entry__hint">이 화면을 연 뒤 저장한 내역이 최근 순으로 최대 10건 보입니다. 전체 내역은 달력 가계부나 검색에서 확인하세요.</p>
      </section>
    </div>
  </div>
</template>
