<script setup>
import { computed, ref, watch } from 'vue'
import { formatCompactNumber } from '../lib/format'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import LedgerPaymentOptions from './LedgerPaymentOptions.vue'

const timeValueOptions = Array.from({ length: 24 * 60 }, (_, index) => {
  const hour = Math.floor(index / 60)
  const minute = index % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
})
const timePresetListId = 'household-time-presets'

const props = defineProps({
  entryForm: {
    type: Object,
    required: true,
  },
  entryDateLimit: {
    type: Object,
    default: () => ({ min: '', max: '' }),
  },
  isEditingEntry: {
    type: Boolean,
    default: false,
  },
  isSubmitting: {
    type: Boolean,
    default: false,
  },
  canUndoLastEntryAction: {
    type: Boolean,
    default: false,
  },
  undoEntryActionLabel: {
    type: String,
    default: '등록 취소',
  },
  activeSubmit: {
    type: String,
    default: '',
  },
  availableGroups: {
    type: Array,
    default: () => [],
  },
  availableDetails: {
    type: Array,
    default: () => [],
  },
  paymentMethods: {
    type: Array,
    default: () => [],
  },
  entrySuggestions: {
    type: Array,
    default: () => [],
  },
  amountInput: {
    type: String,
    default: '',
  },
  amountPreview: {
    type: Number,
    default: 0,
  },
  isTimeEnabled: {
    type: Boolean,
    default: false,
  },
  quickAmountButtons: {
    type: Array,
    default: () => [],
  },
  foreignCurrencyOptions: {
    type: Array,
    default: () => [],
  },
  foreignExchangeState: {
    type: Object,
    default: () => ({}),
  },
  receiptOcr: {
    type: Object,
    default: () => ({}),
  },
  formatAmountShortcut: {
    type: Function,
    required: true,
  },
  formatCurrency: {
    type: Function,
    required: true,
  },
  formatShortDate: {
    type: Function,
    required: true,
  },
  formatTime: {
    type: Function,
    required: true,
  },
  receiptOcrEnabled: {
    type: Boolean,
    default: true,
  },
  shareAfterSaveEnabled: {
    type: Boolean,
    default: false,
  },
  contentRef: {
    type: Function,
    default: undefined,
  },
})

const emit = defineEmits([
  'update:amountInput',
  'update:timeEnabled',
  'fill-amount',
  'add-amount',
  'open-receipt-ocr',
  'submit-entry',
  'submit-entry-share',
  'register-recurring',
  'undo-entry-action',
  'apply-title-suggestion',
  'shift-entry-date',
  'entry-date-today',
])

const { hidden } = useAmountPrivacy()
// A draft present before privacy was enabled may contain a previously applied suggestion.
// Keep it intact, but do not expose it until amounts are shown again.
const preexistingDraftHidden = ref(false)
watch(hidden, value => {
  preexistingDraftHidden.value = value && Boolean(
    props.isEditingEntry || props.receiptOcr?.lastAppliedMode === 'form' ||
    props.entryForm?.title || props.entryForm?.memo || props.amountInput || props.entryForm?.amount || props.entryForm?.foreignAmount,
  )
}, { immediate: true, flush: 'sync' })
const blockQuickEntry = computed(() => hidden.value && (preexistingDraftHidden.value || props.isEditingEntry || props.receiptOcr?.lastAppliedMode === 'form'))

function requestRecurringLedgerRegistration() {
  const entry = props.entryForm || {}
  emit('register-recurring', {
    entryDate: entry.entryDate,
    title: entry.title,
    memo: entry.memo,
    amount: entry.amount,
    entryType: entry.entryType,
    categoryGroupId: entry.categoryGroupId,
    categoryDetailId: entry.categoryDetailId,
    paymentMethodId: entry.paymentMethodId,
  })
}
const entryTimeText = ref('00:00')

function clampTimePart(value, max) {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) {
    return '00'
  }
  return String(Math.max(0, Math.min(max, numeric))).padStart(2, '0')
}

function parseEntryTimeParts(value) {
  const [hour = '00', minute = '00'] = String(value || '00:00').split(':')
  return {
    hour: clampTimePart(hour, 23),
    minute: clampTimePart(minute, 59),
  }
}

function formatEntryTimeValue(value) {
  const parts = parseEntryTimeParts(value)
  return `${parts.hour}:${parts.minute}`
}

function normalizeCompleteEntryTimeInput(value) {
  const raw = String(value || '').trim()
  const colonMatch = /^(\d{1,2}):(\d{2})$/.exec(raw)
  if (colonMatch) {
    return `${clampTimePart(colonMatch[1], 23)}:${clampTimePart(colonMatch[2], 59)}`
  }

  const compactMatch = /^(\d{2})(\d{2})$/.exec(raw.replace(/\D/g, ''))
  if (compactMatch) {
    return `${clampTimePart(compactMatch[1], 23)}:${clampTimePart(compactMatch[2], 59)}`
  }

  return ''
}

function formatForeignExchangeBasisDateTime(value) {
  const text = String(value || '').trim()
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(text)
  if (!match) {
    return ''
  }
  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`
}

function normalizeLooseEntryTimeInput(value) {
  const raw = String(value || '').trim()
  const colonMatch = /^(\d{1,2})(?::(\d{1,2}))?$/.exec(raw)
  if (colonMatch) {
    return `${clampTimePart(colonMatch[1], 23)}:${clampTimePart(colonMatch[2] ?? '00', 59)}`
  }

  const compact = raw.replace(/\D/g, '')
  if (compact.length === 3) {
    return `${clampTimePart(compact.slice(0, 1), 23)}:${clampTimePart(compact.slice(1), 59)}`
  }
  if (compact.length === 4) {
    return `${clampTimePart(compact.slice(0, 2), 23)}:${clampTimePart(compact.slice(2), 59)}`
  }

  return formatEntryTimeValue(props.entryForm.entryTime)
}

function handleEntryTimeTextInput(event) {
  const value = event.target.value
  entryTimeText.value = value
  const normalized = normalizeCompleteEntryTimeInput(value)
  if (normalized) {
    props.entryForm.entryTime = normalized
  }
}

function commitEntryTimeText() {
  const normalized = normalizeLooseEntryTimeInput(entryTimeText.value)
  props.entryForm.entryTime = normalized
  entryTimeText.value = normalized
}

const formattedAmountInput = computed(() => {
  if (!props.amountInput) {
    return ''
  }

  return formatCompactNumber(props.amountInput)
})
const isForeignCurrencyMode = computed(() => props.entryForm.currencyMode === 'FOREIGN')
const foreignAmountInput = computed(() => String(props.entryForm.foreignAmount || ''))
const foreignKrwPreview = computed(() => Number(props.entryForm.amount || 0))
const receiptReviewItems = computed(() => (
  Array.isArray(props.receiptOcr?.items) ? props.receiptOcr.items : []
))
const receiptPendingCount = computed(() => Number(props.receiptOcr?.pendingCount ?? receiptReviewItems.value.filter((item) => item.status === 'queued' || item.status === 'analyzing').length))
const receiptBatchProgress = computed(() => props.receiptOcr?.batchProgress)
const receiptTotalSuggestionCount = computed(() => receiptReviewItems.value.reduce(
  (total, item) => total + (Array.isArray(item.suggestedEntries) ? item.suggestedEntries.length : 0),
  0,
))

const entryDateMin = computed(() => props.entryDateLimit?.min || '')
const entryDateMax = computed(() => props.entryDateLimit?.max || '')

watch(
  () => props.entryForm.entryTime,
  (value) => {
    const nextValue = formatEntryTimeValue(value)
    if (entryTimeText.value !== nextValue) {
      entryTimeText.value = nextValue
    }
  },
  { immediate: true },
)

function handleForeignAmountInput(value) {
  const text = String(value ?? '').replace(/[^\d.]/g, '')
  const parts = text.split('.')
  props.entryForm.foreignAmount = parts.length <= 1
    ? parts[0]
    : `${parts[0]}.${parts.slice(1).join('').slice(0, 4)}`
}

function formatIsoDate(value) {
  if (typeof value !== 'string') {
    return ''
  }

  const [year, month, day] = value.split('-')
  if (!year || !month || !day) {
    return value
  }

  return `${year}-${month}-${day}`
}
</script>

<template>
  <section class="panel household-entry-panel">
        <div :ref="contentRef" class="household-entry-panel__content">
        <div class="panel__header household-entry-panel__header">
          <h2>거래 입력</h2>
          <span class="panel__badge household-entry-panel__date-badge">{{ formatIsoDate(entryForm.entryDate) }}</span>
        </div>
        <div class="household-entry-panel__tools" data-no-drag="true">
          <button v-if="receiptOcrEnabled" type="button" class="button button--secondary household-entry-panel__receipt-button" data-no-drag="true" :disabled="hidden" @click="emit('open-receipt-ocr')">영수증·거래내역 인식</button>
          <button type="button" class="button button--secondary entry-recurring-inline-button" :disabled="isSubmitting || blockQuickEntry || hidden" @click="requestRecurringLedgerRegistration">정기결제로 등록</button>
        </div>
        <p v-if="isEditingEntry" class="household-entry-panel__editing" role="status">거래 수정 중</p>
        <p v-if="receiptOcrEnabled && receiptOcr?.isAnalyzing" class="household-entry-panel__receipt-status" role="status">
          <template v-if="receiptBatchProgress?.phase === 'refreshing'">분석 결과와 검수 대기 건수를 자동 새로고침 중입니다.</template>
          <template v-else>요청 처리 {{ receiptBatchProgress?.settled || 0 }} / {{ receiptBatchProgress?.total || receiptPendingCount }}건 · 남은 {{ receiptBatchProgress?.remaining ?? receiptPendingCount }}건 · 완료된 결과는 모달에서 수정할 수 있습니다.</template>
        </p>
        <p v-else-if="receiptOcrEnabled && receiptTotalSuggestionCount" class="household-entry-panel__receipt-status" role="status">
          검토 가능한 거래 제안 {{ receiptTotalSuggestionCount }}건이 있습니다.
        </p>

        <p v-if="blockQuickEntry" role="status">기존 입력 내용은 금액 숨김을 해제한 뒤 확인할 수 있습니다.</p>
        <template v-else>
        <div class="entry-editor">
          <div class="entry-editor__amount">
            <div class="entry-editor__amount-controls">
              <div class="entry-type-toggle" role="group" aria-label="거래 구분">
                <button
                  type="button"
                  :class="['toggle-chip', { 'toggle-chip--active': entryForm.entryType === 'EXPENSE' }]"
                  :aria-pressed="entryForm.entryType === 'EXPENSE'"
                  @click="entryForm.entryType = 'EXPENSE'"
                >
                  지출
                </button>
                <button
                  type="button"
                  :class="['toggle-chip', { 'toggle-chip--active': entryForm.entryType === 'INCOME' }]"
                  :aria-pressed="entryForm.entryType === 'INCOME'"
                  :disabled="entryForm.editingSplit"
                  @click="entryForm.entryType = 'INCOME'"
                >
                  수입
                </button>
              </div>
            </div>
            <div class="entry-editor__amount-controls entry-editor__currency-row">
              <label class="field__label" :for="isForeignCurrencyMode ? 'quick-entry-foreign-amount' : 'quick-entry-won-amount'">{{ entryForm.splitMode ? '총 금액' : '금액' }}</label>
              <div class="entry-currency-toggle" role="group" aria-label="통화 입력 방식">
                <button
                  type="button"
                  :class="['toggle-chip', { 'toggle-chip--active': entryForm.currencyMode !== 'FOREIGN' }]"
                  :aria-pressed="entryForm.currencyMode !== 'FOREIGN'"
                  @click="entryForm.currencyMode = 'KRW'"
                >
                  원화
                </button>
                <button
                  type="button"
                  :class="['toggle-chip', { 'toggle-chip--active': entryForm.currencyMode === 'FOREIGN' }]"
                  :aria-pressed="entryForm.currencyMode === 'FOREIGN'"
                  :disabled="entryForm.editingSplit"
                  @click="entryForm.currencyMode = 'FOREIGN'"
                >
                  외화
                </button>
              </div>

            </div>

            <template v-if="!isForeignCurrencyMode">
              <div class="field field--amount">
                <div class="amount-input">
                  <span>₩</span>
                  <input
                    id="quick-entry-won-amount"
                    data-entry-field="amount"
                    :value="formattedAmountInput"
                    type="text"
                    inputmode="numeric"
                    placeholder="예: 48,000"
                    @input="emit('update:amountInput', $event.target.value)"
                  />
                </div>
                <small class="field__hint">현재 입력 금액 {{ formatCurrency(amountPreview) }}</small>
              </div>

              <div class="amount-shortcuts">
                <button
                  v-for="value in quickAmountButtons"
                  :key="value"
                  type="button"
                  class="button button--secondary amount-shortcuts__button"
                  @click="emit('fill-amount', value)"
                >
                  {{ formatAmountShortcut(value) }}
                </button>
                <button type="button" class="button button--secondary amount-shortcuts__button amount-shortcuts__button--increment" @click="emit('add-amount', 5000)">
                  +5천
                </button>
                <button type="button" class="button button--secondary amount-shortcuts__button amount-shortcuts__button--increment" @click="emit('add-amount', 10000)">
                  +1만
                </button>
              </div>
            </template>

            <div v-else class="foreign-amount-panel">
              <div class="foreign-amount-panel__row">
                <label class="field">
                  <span class="field__label">통화</span>
                  <select v-model="entryForm.foreignCurrencyCode">
                    <option v-for="currency in foreignCurrencyOptions" :key="currency" :value="currency">
                      {{ currency }}
                    </option>
                  </select>
                </label>
                <label class="field field--amount">
                  <span class="field__label" aria-hidden="true">외화 금액</span>
                  <input
                    id="quick-entry-foreign-amount"
                    data-entry-field="foreign-amount"
                    aria-label="외화 금액"
                    :value="foreignAmountInput"
                    type="text"
                    inputmode="decimal"
                    placeholder="예: 180"
                    @input="handleForeignAmountInput($event.target.value)"
                  />
                </label>
              </div>
              <div class="foreign-amount-panel__preview">
                <strong>{{ formatCurrency(foreignKrwPreview) }}</strong>
                <span v-if="foreignExchangeState.isLoading">환율 확인 중</span>
                <span v-else-if="foreignExchangeState.error">{{ foreignExchangeState.error }}</span>
                <span v-else>
                  1 {{ entryForm.foreignCurrencyCode }} = {{ formatCurrency(Number(entryForm.exchangeRateToKrw || 0)) }}
                  <template v-if="entryForm.exchangeRateDate"> · {{ entryForm.exchangeRateDate }}</template>
                </span>
                <small v-if="formatForeignExchangeBasisDateTime(foreignExchangeState.basisDateTime)">
                  입력 시각 기준 {{ formatForeignExchangeBasisDateTime(foreignExchangeState.basisDateTime) }}
                </small>
              </div>
            </div>
          </div>

          <div class="entry-editor__fields">
            <div class="entry-editor__field-row entry-editor__field-row--date-time">
              <div class="field entry-date-field">
                <div class="field__label entry-date-field__label">
                  <span>날짜</span>
                  <button
                    type="button"
                    class="entry-date-field__today"
                    data-no-drag="true"
                    @click="emit('entry-date-today')"
                  >
                    오늘
                  </button>
                </div>
                <div class="entry-date-control" data-no-drag="true">
                  <button
                    type="button"
                    class="entry-date-control__step"
                    aria-label="전날"
                    @click="emit('shift-entry-date', -1)"
                  >
                    &lt;
                  </button>
                  <input v-model="entryForm.entryDate" data-entry-field="date" type="date" aria-label="거래 날짜" :min="entryDateMin" :max="entryDateMax" />
                  <button
                    type="button"
                    class="entry-date-control__step"
                    aria-label="다음날"
                    @click="emit('shift-entry-date', 1)"
                  >
                    &gt;
                  </button>
                </div>
              </div>

              <div class="field household-time-field">
                <div class="field__label household-time-field__label">
                  <span>시간</span>
                  <label class="checkbox-row household-time-toggle">
                    <input
                      :checked="isTimeEnabled"
                      type="checkbox"
                      aria-label="시간 입력 사용"
                      @change="emit('update:timeEnabled', $event.target.checked)"
                    />
                    <span>사용</span>
                  </label>
                </div>
                <div class="household-time-selectors household-time-selectors--text" data-no-drag="true">
                  <input
                    v-model="entryTimeText"
                    :disabled="!isTimeEnabled"
                    :list="timePresetListId"
                    aria-label="시간"
                    data-entry-field="time"
                    autocomplete="off"
                    inputmode="numeric"
                    maxlength="5"
                    pattern="([01][0-9]|2[0-3]):[0-5][0-9]"
                    placeholder="15:34"
                    type="text"
                    @blur="commitEntryTimeText"
                    @change="commitEntryTimeText"
                    @input="handleEntryTimeTextInput"
                    @keydown.enter.prevent="commitEntryTimeText"
                  />
                  <datalist :id="timePresetListId">
                    <option v-for="time in timeValueOptions" :key="time" :value="time" />
                  </datalist>
                </div>
              </div>
              <small class="field__hint entry-date-time-hint">24시간제로 저장되며, 시간 입력을 끄면 00:00으로 저장됩니다.</small>
            </div>

            <div class="field field--full entry-title-field">
              <span class="field__label">제목</span>
              <input
                v-model="entryForm.title"
                aria-label="거래 제목"
                data-entry-field="title"
                autocomplete="off"
                type="text"
                placeholder="예: 식사, 택시, 급여"
              />
              <div
                v-if="!hidden && entrySuggestions.length"
                class="entry-title-suggestions"
                data-no-drag="true"
                role="listbox"
                aria-label="과거 거래 제목 제안"
              >
                <button
                  v-for="suggestion in entrySuggestions"
                  :key="`${suggestion.entryType}-${suggestion.id}-${suggestion.title}`"
                  type="button"
                  class="entry-title-suggestion"
                  role="option"
                  @mousedown.prevent
                  @click="emit('apply-title-suggestion', suggestion)"
                >
                  <span class="entry-title-suggestion__head">
                    <strong>{{ suggestion.title }}</strong>
                    <time v-if="suggestion.entryDate" :datetime="suggestion.entryDate">
                      {{ formatShortDate(suggestion.entryDate) }}<template v-if="suggestion.entryTime && suggestion.entryTime !== '00:00'"> {{ formatTime(suggestion.entryTime) }}</template>
                    </time>
                  </span>
                  <small>{{ suggestion.categoryLabel }} · {{ suggestion.paymentMethodName }}</small>
                </button>
              </div>
            </div>

            <div v-if="entryForm.entryType === 'EXPENSE'" class="entry-editor__field-row entry-editor__field-row--classification">
              <label class="field">
                <span class="field__label">{{ entryForm.splitMode ? '결제수단 (아래 지정)' : '결제수단' }}</span>
                <select v-model="entryForm.paymentMethodId" :disabled="entryForm.splitMode">
                  <option v-for="payment in paymentMethods" :key="payment.id" :value="String(payment.id)">
                    {{ payment.name }}
                  </option>
                </select>
              </label>

              <label class="field">
                <span class="field__label">대분류</span>
                <select v-model="entryForm.categoryGroupId">
                  <option v-for="group in availableGroups" :key="group.id" :value="String(group.id)">
                    {{ group.name }}
                  </option>
                </select>
              </label>

              <label class="field">
                <span class="field__label">분류</span>
                <select v-model="entryForm.categoryDetailId">
                  <option value="">소분류 없음</option>
                  <option v-for="detail in availableDetails" :key="detail.id" :value="String(detail.id)">
                    {{ detail.name }}
                  </option>
                </select>
              </label>
            </div>

            <LedgerPaymentOptions v-if="entryForm.entryType === 'EXPENSE'" :form="entryForm" :methods="paymentMethods" :editing="isEditingEntry" />

<template v-if="entryForm.entryType === 'INCOME'">
  <div class="field field--full">
    <span class="field__label">분류</span>
    <div class="entry-editor__category-grid">
      <select v-model="entryForm.categoryGroupId">
        <option v-for="group in availableGroups" :key="group.id" :value="String(group.id)">
          {{ group.name }}
        </option>
      </select>
      <select v-model="entryForm.categoryDetailId">
        <option value="">소분류 없음</option>
        <option v-for="detail in availableDetails" :key="detail.id" :value="String(detail.id)">
          {{ detail.name }}
        </option>
      </select>
    </div>
  </div>
</template>

            <label class="field field--full">
              <span class="field__label">메모</span>
              <input v-model="entryForm.memo" data-entry-field="memo" type="text" placeholder="상세 메모를 남기고 싶다면 입력해 주세요." />
            </label>
          </div>
        </div>

        <div class="entry-editor__actions">
          <slot name="actions-status" />
          <button type="button" class="button button--primary" :disabled="isSubmitting" @click="emit('submit-entry')">
            {{
              isSubmitting && activeSubmit === 'entry'
                ? '저장 중...'
                : isEditingEntry
                  ? '거래 수정'
                  : '거래 등록'
            }}
          </button>
          <button v-if="shareAfterSaveEnabled && !entryForm.splitMode" type="button" class="button button--ghost" :disabled="isSubmitting" @click="emit('submit-entry-share')">{{ isEditingEntry ? '수정 후 공유' : '등록 후 공유' }}</button>

          <button
            v-if="canUndoLastEntryAction && !hidden"
            type="button"
            class="button button--secondary"
            :disabled="isSubmitting"
            @click="emit('undo-entry-action')"
          >
            {{ undoEntryActionLabel }}
          </button>
          <slot name="actions-extra" />
        </div>
        </template>
        </div>
  </section>
</template>
