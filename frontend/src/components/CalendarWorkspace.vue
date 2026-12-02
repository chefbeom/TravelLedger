<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { GridStack } from 'gridstack'
import 'gridstack/dist/gridstack.min.css'
import { formatCompactNumber } from '../lib/format'
import { resolveRange, shiftRange, summarizeEntries } from '../lib/analytics'
import { useTableSelection } from '../lib/tableSelection'
import { groupLedgerSheetEntries, rowContainsEntryId } from '../lib/ledgerSheetGroups'
import { fetchLayoutSetting, fetchHouseholdPersonalization, saveHouseholdPersonalization } from '../lib/api'
import {
  CALENDAR_DESKTOP_CELL_HEIGHT, CALENDAR_MOBILE_CELL_HEIGHT,
  clonePersonalization, personalizationChanged, moveDesktopCalendarPanel, projectDesktopCalendarPanels, resizeCalendarPanelFromGesture,
  orderedMobilePanels, reorderMobilePanels, normalizeMobileWidgetOrder, normalizeMobileWidgetRows, reorderMobileWidgets, remapMobileWidgets,
} from '../lib/calendarPersonalization'
import { widgetFrame, reorderItem } from '../lib/calendarDirectEditing'
import { widgetGridSize, widgetGridStyle, resizedWidgetGrid, resolvedWidgetGrid, packWidgetGrid } from '../lib/calendarWidgetGrid'
import { aggregateRequiredPanelRows, aggregateWidgetCellHeight } from '../lib/calendarAggregateLayout'
import { CALENDAR_QUERY_ITEM_ID, ensureCalendarQueryPalette } from '../lib/calendarQueryLayout'
import { isLegacyDefaultCalendarLayout } from '../lib/calendarDefaultLayout'
import HouseholdPersonalizationDialog from './HouseholdPersonalizationDialog.vue'
import CalendarInlineEditor from './CalendarInlineEditor.vue'
import HouseholdTransactionSheet from './HouseholdTransactionSheet.vue'
import LedgerPaymentOptions from './LedgerPaymentOptions.vue'
import ReceiptHistoryThumbnail from './ReceiptHistoryThumbnail.vue'
import { pendingReceiptReviewIds, unreadReceiptReviewIds, receiptReviewPage, selectReceiptAnalysisItems } from '../lib/receiptReview'
import { groupReceiptHistoryRequests } from '../lib/receiptHistoryGroups'
import { RECEIPT_MAX_REQUEST_BATCH_SIZE } from '../lib/receiptRequestQueue'
import { ledgerEntryCapabilities } from '../lib/ledgerEntryCapabilities'
import { formatReceiptHistoryRequestTime, normalizeReceiptHistoryView, receiptHistoryTileSummary } from '../lib/receiptHistoryView'

const CALENDAR_VIEW_PREFERENCE_STORAGE_PREFIX = 'calen-household-calendar-view:v3'
const LEGACY_CALENDAR_VIEW_PREFERENCE_STORAGE_PREFIX = 'calen-household-calendar-view:v2'
const CALENDAR_PANEL_LAYOUT_STORAGE_KEY = 'calen-household-calendar-panel-layout:v3'
const LEGACY_CALENDAR_PANEL_LAYOUT_STORAGE_KEY = 'calen-household-calendar-panel-layout:v2'
const CALENDAR_PANEL_LAYOUT_SCOPE = 'household-calendar'
const CALENDAR_VIEW_PREFERENCE_SCOPE = 'household-calendar-view'
const DEFAULT_CALENDAR_HIGHLIGHT_MODE = 'net'
const DEFAULT_CALENDAR_VIEW_PREFERENCES = Object.freeze({
  scalePreset: 'fit',
  highlightMode: DEFAULT_CALENDAR_HIGHLIGHT_MODE,
  aggregatePanelEnabled: true,
  receiptOcrPanelEnabled: true,
  transactionSheetViewMode: 'modal',
  shareAfterSaveEnabled: false,
  quickEntryPanelEnabled: true,
  defaultWeekMode: 'month',
})
const CALENDAR_LAYOUT_GRID_COLUMNS = 9
const CALENDAR_LAYOUT_GRID_MARGIN = 4
const CALENDAR_LAYOUT_GRID_GAP = CALENDAR_LAYOUT_GRID_MARGIN * 2
const CALENDAR_AGGREGATE_PANEL_ROWS = 2
const CALENDAR_RECOMMENDED_GRID_ROWS = 11
const CALENDAR_RECOMMENDED_CONTENT_ROWS = CALENDAR_RECOMMENDED_GRID_ROWS - CALENDAR_AGGREGATE_PANEL_ROWS
const CALENDAR_AGGREGATE_EDIT_PANEL_ROWS = 4
const CALENDAR_DAY_LONG_PRESS_MS = 520
const CALENDAR_DAY_CLICK_SUPPRESS_MS = 450

const calendarDisplayModes = [
  { key: 'default', label: '지금처럼 보기' },
  { key: 'fit', label: '내 화면에 맞추기' },
]

const calendarWeekModes = [
  { key: 'month', label: '이번달 보기' },
  { key: 'current', label: '이번 주 보기' },
  { key: 'previous', label: '이전 주 보기' },
]

const calendarHighlightModes = [
  { key: 'net', label: '수입-지출 보기' },
  { key: 'expense', label: '지출만 보기' },
  { key: 'income', label: '수입만 보기' },
]

const receiptDocumentTypes = [
  { value: 'AUTO', label: '자동 감지' },
  { value: 'RECEIPT', label: '영수증' },
  { value: 'PAYMENT_CAPTURE', label: '거래내역' },
]

const timeValueOptions = Array.from({ length: 24 * 60 }, (_, index) => {
  const hour = Math.floor(index / 60)
  const minute = index % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
})
const timePresetListId = 'household-time-presets'
const SELECTED_DAY_ENTRY_PAGE_SIZE = 1000
const SELECTED_DAY_VISIBLE_ROWS = 5
const transactionSheetViewModes = [
  { value: 'inline', label: '페이지에 함께 보기', description: '달력 화면 아래에서 거래 시트를 확인합니다.' },
  { value: 'modal', label: '모달창으로 보기', description: '현재 선택한 날짜의 거래 시트를 모달에서 확인합니다.' },
]

const aggregateWidgetKinds = [
  { value: 'NONE', label: '사용 안 함' },
  { value: 'TOTAL', label: '합계' },
  { value: 'PAYMENT_METHOD', label: '결제수단' },
  { value: 'MONTHLY_CUMULATIVE_CHART', label: '월 누적 그래프' },
  { value: 'MONTHLY_GOAL', label: '이번달 목표' },
]

const aggregateWidgetPeriods = [
  { value: 'YEAR', label: '올해' },
  { value: 'QUARTER', label: '이번 분기' },
  { value: 'MONTH', label: '이번 달' },
  { value: 'WEEK', label: '이번 주' },
  { value: 'DAY', label: '오늘' },
]

const aggregateWidgetAmountTypes = [
  { value: 'NET', label: '전체' },
  { value: 'INCOME', label: '수입' },
  { value: 'EXPENSE', label: '지출' },
]
const aggregateWidgetMaxCount = 6
const aggregateGridColumnCount = 8
const aggregateGridRowCount = 1
const aggregateDefaultWidgetWidth = 1
const aggregateDefaultWidgetHeight = 1

const aggregateWidgetSizeOptions = [
  { value: '1x1', label: '1칸', width: 1, height: 1 },
  { value: '2x1', label: '2칸', width: 2, height: 1 },
  { value: '3x1', label: '3칸', width: 3, height: 1 },
  { value: '4x1', label: '4칸', width: 4, height: 1 },
]

const aggregateWidgetTextSizeOptions = [
  { value: 'SMALL', label: '\uC791\uAC8C' },
  { value: 'MEDIUM', label: '\uAE30\uBCF8' },
  { value: 'LARGE', label: '\uD06C\uAC8C' },
]

const aggregateWidgetTextColorOptions = [
  { value: 'DEFAULT', label: '\uAE30\uBCF8' },
  { value: 'MINT', label: '\uBBFC\uD2B8' },
  { value: 'SKY', label: '\uD558\uB298' },
  { value: 'GOLD', label: '\uC624\uB80C\uC9C0' },
  { value: 'PINK', label: '\uD551\uD06C' },
]

const calendarPanelDefinitions = [
  {
    id: 'aggregate',
    defaultLayout: { x: 0, y: 0, w: 9, h: CALENDAR_AGGREGATE_PANEL_ROWS },
    minW: 4,
    maxW: 9,
    minH: CALENDAR_AGGREGATE_PANEL_ROWS,
    maxH: 12,
  },
  {
    id: 'calendar',
    defaultLayout: { x: 0, y: CALENDAR_AGGREGATE_PANEL_ROWS + 1, w: 6, h: CALENDAR_RECOMMENDED_CONTENT_ROWS },
    minW: 4,
    maxW: 9,
    minH: 3,
    maxH: 12,
  },
  {
    id: 'quick-entry',
    defaultLayout: { x: 6, y: CALENDAR_AGGREGATE_PANEL_ROWS + 1, w: 3, h: CALENDAR_RECOMMENDED_CONTENT_ROWS },
    minW: 2,
    maxW: 9,
    minH: 3,
    maxH: 12,
  },
  {
    id: 'sheet',
    defaultLayout: { x: 0, y: CALENDAR_RECOMMENDED_GRID_ROWS + 1, w: 9, h: 3 },
    minW: 4,
    maxW: 9,
    minH: 2,
    maxH: 12,
  },
  {
    id: CALENDAR_QUERY_ITEM_ID,
    defaultLayout: { x: 0, y: CALENDAR_AGGREGATE_PANEL_ROWS, w: 9, h: 1 },
    minW: 9, maxW: 9, minH: 1, maxH: 12,
  },
]



const props = defineProps({
  focusEntryId: { type: [String, Number], default: null },
  currentUser: {
    type: Object,
    default: null,
  },
  quickStats: {
    type: Array,
    default: () => [],
  },
  monthLabel: {
    type: String,
    required: true,
  },
  anchorDate: {
    type: String,
    required: true,
  },
  weekdayLabels: {
    type: Array,
    default: () => [],
  },
  calendarWeeks: {
    type: Array,
    default: () => [],
  },
  entries: {
    type: Array,
    default: () => [],
  },
  aggregateEntries: {
    type: Array,
    default: () => [],
  },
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
  categoryGroups: {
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
  aggregateWidgetConfigs: {
    type: Array,
    default: () => [],
  },
  aggregateSettingsReady: {
    type: Boolean,
    default: false,
  },
  aggregateSettingsSaving: {
    type: Boolean,
    default: false,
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
  formatCurrencyByCode: {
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
})

const emit = defineEmits([
  'personalization-saved',
  'preview-aggregate-widget-configs',
  'update:amountInput',
  'update:timeEnabled',
  'fill-amount',
  'add-amount',
  'open-receipt-ocr',
  'close-receipt-ocr',
  'set-receipt-document-type',
  'set-receipt-ocr-view',
  'set-receipt-request-prompt-enabled',
  'set-receipt-request-prompt',
    'set-receipt-existing-entry-style-mode',
  'set-receipt-rerun-prompt-enabled',
  'set-receipt-rerun-prompt',
  'set-receipt-prompt-rules-enabled',
  'add-receipt-prompt-rule-preset',
  'select-receipt-prompt-rule-preset',
  'set-receipt-prompt-rule-preset-name',
  'delete-receipt-prompt-rule-preset',
  'set-receipt-prompt-rules',
  'update-receipt-item-prompt',
  'select-receipt-files',
  'start-receipt-analysis',
  'retry-failed-receipt-analysis',
  'analyze-receipt',
  'update-receipt-review-entry',
  'remove-receipt-analysis',
  'apply-receipt-suggestion',
  'approve-receipt-suggestion',
  'rerun-receipt-analysis',
  'clear-receipt-analysis',
  'cancel-receipt-applied',
  'load-receipt-history',
  'refresh-receipt-results',
  'reuse-receipt-history',
  'cancel-receipt-history',
  'delete-receipt-history',
  'submit-entry',
  'submit-entry-share',
  'share-entry',
  'register-recurring',
  'undo-entry-action',
  'edit-entry',
  'delete-entry',
  'adjust-entry',
  'revert-adjustment',
  'show-adjustments',
  'ledger-changed',
  'apply-entry-suggestion',
  'apply-title-suggestion',
  'change-anchor-month',
])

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

const selectedDate = ref(props.anchorDate)
const sheetNavigationDate = ref('')
const selectedDaySort = ref('ASC')
const selectedDayEntryFilter = ref('ALL')
const selectedDayAmountMode = ref('KRW')
const selectedDayEntryPage = ref(0)
const transactionSheetViewMode = ref(DEFAULT_CALENDAR_VIEW_PREFERENCES.transactionSheetViewMode)
const isTransactionSheetModalOpen = ref(false)
const isShareAfterSaveEnabled = ref(DEFAULT_CALENDAR_VIEW_PREFERENCES.shareAfterSaveEnabled)
const calendarScalePreset = ref(DEFAULT_CALENDAR_VIEW_PREFERENCES.scalePreset)
const calendarWeekMode = ref('month')
const calendarPreviousWeekOffset = ref(1)
const calendarHighlightMode = ref(DEFAULT_CALENDAR_HIGHLIGHT_MODE)
const calendarDefaultHighlightMode = ref(DEFAULT_CALENDAR_HIGHLIGHT_MODE)
const calendarDefaultWeekMode = ref('month')
const isQuickEntryPanelEnabled = ref(true)
const isAggregateEditMode = ref(false)
const personalizationOpen = ref(false)
const personalizationSection = ref('dashboard')
const personalizationSelectedIndex = ref(0)
const personalizationLoading = ref(false)
const personalizationSaving = ref(false)
const personalizationError = ref('')
const personalizationNotice = ref('')
const personalizationConflict = ref(false)
const personalizationRevision = ref('')
const personalizationSnapshot = ref(null)
const inlineEditor = ref(null)
const directGesture = ref(null)
let stopDirectPointer = null
const paletteNames = { aggregate: '사용자 설정 집계', calendar: '달력', 'quick-entry': '빠른 거래 입력', sheet: '거래 시트', 'calendar-query': '날짜·조회' }
let personalizationLoadSequence = 0
const isAggregatePanelEnabled = ref(true)
const isReceiptOcrPanelEnabled = ref(true)
const isLayoutEditMode = ref(false)
const isMobileLayoutMode = ref(readIsMobileLayoutMode())
const quickEntryPanelRef = ref(null)
const ledgerSheetRef = ref(null)
const aggregatePanelRef = ref(null)
const aggregateGridRef = ref(null)
const aggregateGridWidth = ref(0)
const aggregatePanelChrome = ref(56)
const aggregateLayoutReady = ref(false)
const aggregateContentMinRows = ref({})
const quickEntryScrollTargetRef = ref(null)
const ledgerSheetScrollTargetRef = ref(null)
const calendarShellRef = ref(null)
const layoutGridRef = ref(null)
const quickEntryContentRef = ref(null)
const calendarQueryControlsRef = ref(null)
const calendarQueryLayoutRows = ref(1)
const calendarNavHeight = ref(0)
const desktopPreviewGuideRows = ref(0)
const quickEntryRequiredRows = ref(0)
const receiptFileInputRef = ref(null)
const receiptCameraInputRef = ref(null)
const selectedReceiptDocumentType = ref('AUTO')
const aggregateWidgetDraftConfigs = ref(createDefaultAggregateConfigs())

const calendarShellWidth = ref(0)
const layoutCellHeight = computed(() => isMobileLayoutMode.value ? CALENDAR_MOBILE_CELL_HEIGHT : CALENDAR_DESKTOP_CELL_HEIGHT)
const calendarPanelLayout = ref(createDefaultCalendarPanelLayout())
const entryTimeText = ref('00:00')
let calendarResizeObserver = null
let quickEntryResizeObserver = null
let layoutGridGesture = false
let aggregateGridResizeObserver = null
let aggregateObservedContent = new Set()
let layoutGrid = null
let layoutGridResizeObserver = null
let layoutModeObserver = null
let layoutGridRebuildTimer = 0
let layoutRemoteHydrationSequence = 0
let layoutChangedDuringRemoteHydration = false
let viewPreferenceRemoteHydrationSequence = 0
let viewPreferenceChangedDuringRemoteHydration = false
let calendarDayLongPressTimer = 0
let calendarDayClickSuppressUntil = 0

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

function openReceiptFilePicker() {
  receiptFileInputRef.value?.click()
}

function openReceiptCameraCapture() {
  receiptCameraInputRef.value?.click()
}
function handleReceiptFileChange(event) {
  const files = Array.from(event.target.files || [])
  if (files.length) {
    emit('select-receipt-files', {
      files,
      documentType: selectedReceiptDocumentType.value,
    })
  }
  event.target.value = ''
}

function openReceiptOcrModal() {
  emit('open-receipt-ocr')
}

function closeReceiptOcrModal() {
  emit('close-receipt-ocr')
}

function canScrollElementByWheel(element, deltaX, deltaY) {
  if (!(element instanceof HTMLElement)) return false
  const style = window.getComputedStyle(element)
  const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY)
    && element.scrollHeight > element.clientHeight + 1
    && ((deltaY < 0 && element.scrollTop > 0)
      || (deltaY > 0 && element.scrollTop + element.clientHeight < element.scrollHeight - 1))
  const canScrollX = /(auto|scroll|overlay)/.test(style.overflowX)
    && element.scrollWidth > element.clientWidth + 1
    && ((deltaX < 0 && element.scrollLeft > 0)
      || (deltaX > 0 && element.scrollLeft + element.clientWidth < element.scrollWidth - 1))
  return canScrollY || canScrollX
}

function handleReceiptOcrModalWheel(event) {
  event.stopPropagation()
  const modal = event.currentTarget
  let node = event.target
  while (node && node !== modal) {
    if (canScrollElementByWheel(node, event.deltaX, event.deltaY)) {
      return
    }
    node = node.parentElement
  }
  if (canScrollElementByWheel(modal, event.deltaX, event.deltaY)) {
    return
  }
  event.preventDefault()
}

function setReceiptOcrModalView(view) {
  emit('set-receipt-ocr-view', view)
}

function updateReceiptRequestPromptEnabled(event) {
  emit('set-receipt-request-prompt-enabled', event.target.checked)
}

function updateReceiptRequestPrompt(event) {
  emit('set-receipt-request-prompt', event.target.value)
}

function selectReceiptRequestPromptHistory(event) {
  if (event.target.value) {
    emit('set-receipt-request-prompt', event.target.value)
  }
}

function updateReceiptItemPromptEnabled(item, event) {
  emit('update-receipt-item-prompt', {
    itemId: item.id,
    enabled: event.target.checked,
  })
}

function updateReceiptItemPrompt(item, event) {
  emit('update-receipt-item-prompt', {
    itemId: item.id,
    prompt: event.target.value,
  })
}

function selectReceiptItemPromptHistory(item, event) {
  if (event.target.value) {
    emit('update-receipt-item-prompt', {
      itemId: item.id,
      enabled: true,
      prompt: event.target.value,
    })
  }
}

function updateReceiptExistingEntryStyleEnabled(event) {
  emit('set-receipt-existing-entry-style-enabled', event.target.checked)
}

function updateReceiptExistingEntryStyleMode(event) {
  emit('set-receipt-existing-entry-style-mode', event.target.value)
}

function startReceiptAnalysis() {
  emit('start-receipt-analysis', {
    useExistingEntryStyle: Boolean(props.receiptOcr?.useExistingEntryStyle),
    existingEntryStyleMode: props.receiptOcr?.existingEntryStyleMode || 'LATEST_OVERALL',
  })
}

function updateReceiptRerunPromptEnabled(event) {
  emit('set-receipt-rerun-prompt-enabled', event.target.checked)
}

function updateReceiptRerunPrompt(event) {
  emit('set-receipt-rerun-prompt', event.target.value)
}

function updateReceiptPromptRulesEnabled(event) {
  emit('set-receipt-prompt-rules-enabled', event.target.checked)
}

function addReceiptPromptRulePreset() {
  emit('add-receipt-prompt-rule-preset')
}

function selectReceiptPromptRulePreset(event) {
  emit('select-receipt-prompt-rule-preset', event.target.value)
}

function updateReceiptPromptRulePresetName(event) {
  emit('set-receipt-prompt-rule-preset-name', event.target.value)
}

function deleteReceiptPromptRulePreset() {
  const preset = receiptActivePromptRulePreset.value
  if (!preset || !window.confirm(`'${preset.name || '이름 없음'}' 프리셋을 삭제할까요?`)) {
    return
  }
  emit('delete-receipt-prompt-rule-preset', preset.id)
}

function updateReceiptPromptRules(event) {
  emit('set-receipt-prompt-rules', event.target.value)
}

function canRerunReceiptItem(item) {
  return !props.receiptOcr?.isAnalyzing && Boolean(item && (item.sourceFile || (item.analysisId && item.storedImageAvailable)))
}

function getReceiptRerunTitle(item) {
  if (item?.sourceFile) {
    return '현재 이미지로 다시 검수합니다.'
  }
  if (item?.analysisId && item?.storedImageAvailable) {
    return '저장된 원본 이미지로 다시 검수합니다.'
  }
  return '저장된 원본 이미지가 없어 재요청할 수 없습니다.'
}
function requestReceiptRerun(item) {
  emit('rerun-receipt-analysis', {
    item,
    prompt: props.receiptOcr?.rerunPromptEnabled ? props.receiptOcr?.rerunPrompt : '',
    useExistingEntryStyle: Boolean(props.receiptOcr?.useExistingEntryStyle),
    existingEntryStyleMode: props.receiptOcr?.existingEntryStyleMode || 'LATEST_OVERALL',
  })
}

function openReceiptHistoryDetail(history) {
  if (normalizeReceiptHistoryStatus(history?.status) === 'PROCESSING') {
    return
  }
  emit('open-receipt-history-detail', history)
}

function closeReceiptHistoryDetail() {
  emit('close-receipt-history-detail')
}

function approveReceiptSuggestion(entry, item, entryIndex) {
  emit('approve-receipt-suggestion', {
    ...entry,
    analysisId: item.analysisId,
    reviewItemId: item.id,
    reviewEntryIndex: entryIndex,
    analysisStatus: item.analysisStatus,
  })
}

function isReceiptReviewEntryApproved(item, entryIndex) {
  const normalizedIndex = Number(entryIndex)
  if (!Number.isInteger(normalizedIndex) || normalizedIndex < 0 || !Array.isArray(item?.approvedEntryIndexes)) {
    return false
  }
  return item.approvedEntryIndexes.some((value) => Number(value) === normalizedIndex)
}

function isReceiptReviewEntryAppliedToForm(item, entryIndex) {
  return props.receiptOcr?.lastAppliedMode === 'form'
    && props.receiptOcr?.lastAppliedReviewItemId === item?.id
    && props.receiptOcr?.lastAppliedReviewEntryIndex === entryIndex
}

function getReceiptReviewEntryMarkerLabel(item, entryIndex) {
  if (isReceiptReviewEntryApproved(item, entryIndex)) {
    return '승인 후 기입됨'
  }
  if (isReceiptReviewEntryAppliedToForm(item, entryIndex)) {
    return '입력칸 적용됨'
  }
  return ''
}
function canUseReceiptEntry(item, entry) {
  if (item.status === 'selected' || item.status === 'cancelled' || item.status === 'error' || item.status === 'queued' || item.status === 'analyzing') {
    return false
  }
  const amount = Number(entry?.amount)
  return Boolean(entry?.title) && Number.isFinite(amount) && amount > 0
}
function updateReceiptDocumentType(value) {
  selectedReceiptDocumentType.value = value
  emit('set-receipt-document-type', value)
}

function applyReceiptSuggestion(suggestion = receiptSuggestion.value) {
  if (suggestion) {
    emit('apply-receipt-suggestion', suggestion)
  }
}

function updateReceiptReviewEntry(itemId, entryIndex, field, value) {
  emit('update-receipt-review-entry', { itemId, entryIndex, field, value })
}

function removeReceiptAnalysis(itemId) {
  emit('remove-receipt-analysis', itemId)
}

function getReceiptDocumentLabel(documentType) {
  return receiptDocumentTypes.find((item) => item.value === documentType)?.label || '자동 감지'
}

function normalizeReceiptHistoryStatus(status) {
  return String(status || '').trim().toUpperCase()
}

function isReceiptHistoryCompleted(history) {
  return normalizeReceiptHistoryStatus(history?.status) === 'COMPLETED'
}

function isReceiptHistoryCancellable(history) {
  return normalizeReceiptHistoryStatus(history?.status) === 'PROCESSING'
}

function getReceiptHistoryActionLabel(history) {
  return isReceiptHistoryCompleted(history) ? '다시 검수' : '기록 확인'
}
function getReceiptHistoryStatusLabel(status) {
  const normalized = String(status || '').trim().toUpperCase()
  if (normalized === 'COMPLETED') return '완료'
  if (normalized === 'FAILED') return '실패'
  if (normalized === 'CANCELLED') return '취소됨'
  if (normalized === 'PROCESSING') return '처리 중'
  return '확인 필요'
}

function getReceiptHistoryRequestDateKey(history, batch = null) {
  if (batch) return getLocalIsoDate(new Date(batch.timestamp))
  const rawValue = String(history?.createdAt || history?.requestedAt || history?.updatedAt || history?.completedAt || '').trim()
  if (!rawValue) {
    return 'unknown'
  }
  const isoMatch = rawValue.match(/^(\d{4}-\d{2}-\d{2})/)
  if (isoMatch) {
    return isoMatch[1]
  }
  const parsedDate = new Date(rawValue)
  if (Number.isNaN(parsedDate.getTime())) {
    return 'unknown'
  }
  return getLocalIsoDate(parsedDate)
}

function formatReceiptHistoryRequestDateLabel(dateKey) {
  if (!dateKey || dateKey === 'unknown') {
    return '요청 날짜 없음'
  }
  return props.formatShortDate ? props.formatShortDate(dateKey) : formatIsoDate(dateKey)
}

function getReceiptHistorySuggestedEntries(history) {
  const result = history?.result || {}
  if (Array.isArray(result.suggestedEntries) && result.suggestedEntries.length) {
    return result.suggestedEntries
  }
  return result.suggestedEntry ? [result.suggestedEntry] : []
}

function getReceiptHistoryApprovedIndexes(history, totalCount) {
  const values = Array.isArray(history?.result?.approvedEntryIndexes) ? history.result.approvedEntryIndexes : []
  const maxCount = Number(totalCount)
  const seen = new Set()
  values.forEach((value) => {
    const index = Number(value)
    if (!Number.isInteger(index) || index < 0) {
      return
    }
    if (Number.isFinite(maxCount) && maxCount > 0 && index >= maxCount) {
      return
    }
    seen.add(index)
  })
  return seen
}

function getReceiptHistoryUsageState(history) {
  const entries = getReceiptHistorySuggestedEntries(history)
  const totalCount = entries.length
  const approvedIndexes = getReceiptHistoryApprovedIndexes(history, totalCount)
  const usedIndexes = new Set(approvedIndexes)
  let formAppliedCount = 0
  const persistedAppliedMarkers = Array.isArray(props.receiptOcr?.appliedEntryMarkers)
    ? props.receiptOcr.appliedEntryMarkers
    : []
  persistedAppliedMarkers.forEach((marker) => {
    const markerIndex = Number(marker?.entryIndex)
    if (String(marker?.analysisId || '') !== String(history?.id || '')) {
      return
    }
    if (!Number.isInteger(markerIndex) || markerIndex < 0 || (totalCount && markerIndex >= totalCount)) {
      return
    }
    usedIndexes.add(markerIndex)
    formAppliedCount += 1
  })
  const appliedIndex = Number(props.receiptOcr?.lastAppliedReviewEntryIndex)
  const isAppliedToThisHistory = props.receiptOcr?.lastAppliedMode === 'form'
    && String(props.receiptOcr?.lastAppliedAnalysisId || '') === String(history?.id || '')
    && Number.isInteger(appliedIndex)
    && appliedIndex >= 0
    && (!totalCount || appliedIndex < totalCount)
  if (isAppliedToThisHistory) {
    usedIndexes.add(appliedIndex)
    formAppliedCount += persistedAppliedMarkers.some((marker) => (
      String(marker?.analysisId || '') === String(history?.id || '') && Number(marker?.entryIndex) === appliedIndex
    )) ? 0 : 1
  }
  const usedCount = Math.min(totalCount || usedIndexes.size, usedIndexes.size)
  const label = totalCount > 0
    ? usedCount > 0
      ? `${usedCount}/${totalCount}건 완료`
      : `미사용 0/${totalCount}건`
    : usedCount > 0
      ? `${usedCount}건 완료`
      : '미사용'
  const details = [
    approvedIndexes.size ? `승인 ${approvedIndexes.size}건` : '',
    formAppliedCount ? `입력칸 적용 ${formAppliedCount}건` : '',
  ].filter(Boolean).join(' · ')

  return {
    totalCount,
    usedCount,
    approvedCount: approvedIndexes.size,
    formAppliedCount,
    label,
    details,
    isUsed: usedCount > 0,
    isComplete: totalCount > 0 && usedCount >= totalCount,
  }
}

function getReceiptHistoryUsageLabel(history) {
  return getReceiptHistoryUsageState(history).label
}

function getReceiptHistoryUsageTitle(history) {
  const state = getReceiptHistoryUsageState(history)
  return state.details || state.label
}

const receiptHistoryGroups = computed(() => {
  const items = Array.isArray(props.receiptOcr?.historyItems) ? props.receiptOcr.historyItems : []
  return groupReceiptHistoryRequests(items, {
    getDateKey: getReceiptHistoryRequestDateKey,
    getDateLabel: formatReceiptHistoryRequestDateLabel,
  })
})
const receiptHistoryView = ref(normalizeReceiptHistoryView())
const receiptSeenReviewIds = ref([])
const receiptHistorySizes = [
  { value: 'large', label: '크게 보기' },
  { value: 'medium', label: '보통 보기' },
  { value: 'small', label: '작게 보기' },
]
function updateReceiptHistoryView(patch) {
  receiptHistoryView.value = normalizeReceiptHistoryView({ ...receiptHistoryView.value, ...patch })
  try {
    window.localStorage.setItem(`calen-household-receipt-history-view:v1:${userStorageId.value}`, JSON.stringify(receiptHistoryView.value))
  } catch {
    // Display preferences are optional when browser storage is unavailable.
  }
}
function formatReceiptBatchTime(batch) {
  return Number.isFinite(batch.timestamp)
    ? new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(batch.timestamp))
    : '시간 정보 없음'
}
function receiptBatchStatusLabel(batch) {
  return [['COMPLETED', '완료'], ['PROCESSING', '처리 중'], ['FAILED', '실패'], ['CANCELLED', '취소']]
    .map(([status, label]) => {
      const count = batch.items.filter(item => normalizeReceiptHistoryStatus(item.status) === status).length
      return count ? `${label} ${count}건` : ''
    }).filter(Boolean).join(' · ') || '상태 확인 필요'
}

function formatReceiptOcrTiming(timing) {
  if (!timing || typeof timing !== 'object') {
    return ''
  }
  const parts = []
  if (Number.isFinite(Number(timing.ocrMs))) {
    parts.push(`이미지 ${Math.round(Number(timing.ocrMs) / 1000)}초`)
  }
  if (Number.isFinite(Number(timing.llmMs))) {
    parts.push(`AI ${Math.round(Number(timing.llmMs) / 1000)}초`)
  }
  if (Number.isFinite(Number(timing.ocrRotationDegrees)) && Number(timing.ocrRotationDegrees) !== 0) {
    parts.push(`${timing.ocrRotationDegrees}도 보정`)
  }
  return parts.join(' · ')
}

function formatReceiptLineItemSummary(lineItems) {
  if (!Array.isArray(lineItems) || !lineItems.length) {
    return ''
  }
  return lineItems
    .map((item) => item?.itemName)
    .filter(Boolean)
    .slice(0, 8)
    .join(', ')
}

function getReceiptReviewGroups(entryType) {
  const source = props.categoryGroups.length ? props.categoryGroups : props.availableGroups
  return source.filter((group) => !entryType || group.entryType === entryType)
}

function getReceiptReviewDetails(entry) {
  const group = getReceiptReviewGroups(entry.entryType).find((item) => String(item.id) === String(entry.categoryGroupId))
  return group?.details ?? []
}

function formatReceiptConfidence(value) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) {
    return '확신도 확인 중'
  }
  return `확신도 ${Math.round(Math.max(0, Math.min(1, numericValue)) * 100)}%`
}

function formatReceiptSuggestionAmount(suggestion) {
  if (!suggestion || suggestion.amount === null || suggestion.amount === undefined || suggestion.amount === '') {
    return '금액 확인 필요'
  }
  return props.formatCurrency(Number(suggestion.amount || 0))
}

function formatReceiptSuggestionDateTime(suggestion) {
  if (!suggestion) {
    return ''
  }
  return [suggestion.entryDate, suggestion.entryTime && suggestion.entryTime !== '00:00' ? suggestion.entryTime : null]
    .filter(Boolean)
    .join(' ')
}

const maxDailyExpense = computed(() => {
  const expenses = props.calendarWeeks.flat().map((day) => Number(day.summary?.expense ?? 0))
  return Math.max(...expenses, 1)
})

const maxDailyIncome = computed(() => {
  const incomes = props.calendarWeeks.flat().map((day) => Number(day.summary?.income ?? 0))
  return Math.max(...incomes, 1)
})

const maxDailyNetDifference = computed(() => {
  const differences = props.calendarWeeks.flat().map((day) => Math.abs(Number(day.summary?.income ?? 0) - Number(day.summary?.expense ?? 0)))
  return Math.max(...differences, 1)
})

const selectedDateEntries = computed(() => {
  const filtered = props.entries
    .filter((entry) => entry.entryDate === selectedDate.value)
    .filter((entry) => selectedDayEntryFilter.value === 'ALL' || entry.entryType === selectedDayEntryFilter.value)
  return filtered.slice().sort((left, right) => {
    const leftKey = `${left.entryDate} ${left.entryTime || '99:99'} ${String(left.id).padStart(10, '0')}`
    const rightKey = `${right.entryDate} ${right.entryTime || '99:99'} ${String(right.id).padStart(10, '0')}`
    return selectedDaySort.value === 'ASC' ? leftKey.localeCompare(rightKey) : rightKey.localeCompare(leftKey)
  })
})

const calendarYear = computed(() => Number(props.anchorDate.slice(0, 4)))
const calendarMonth = computed(() => Number(props.anchorDate.slice(5, 7)))
const yearOptions = computed(() => {
  const baseYear = calendarYear.value
  return Array.from({ length: 13 }, (_, index) => baseYear - 6 + index)
})

const isAmountOnlyCalendar = computed(() => false)
const isFitCalendar = computed(() => calendarScalePreset.value === 'fit')
const todayIso = getLocalIsoDate(new Date())
const currentWeekReferenceDate = computed(() => {
  if (sheetNavigationDate.value.slice(0, 7) === props.anchorDate.slice(0, 7)) {
    return sheetNavigationDate.value
  }
  return props.anchorDate.slice(0, 7) === todayIso.slice(0, 7) ? todayIso : props.anchorDate
})
const referenceWeekIndex = computed(() => {
  const byCurrentDate = props.calendarWeeks.findIndex((week) => week.some((day) => day.date === currentWeekReferenceDate.value))
  if (byCurrentDate >= 0) {
    return byCurrentDate
  }

  const byAnchorDate = props.calendarWeeks.findIndex((week) => week.some((day) => day.date === props.anchorDate))
  return byAnchorDate >= 0 ? byAnchorDate : 0
})
const displayedCalendarWeeks = computed(() => {
  if (calendarWeekMode.value === 'month') {
    return props.calendarWeeks
  }

  if (calendarWeekMode.value === 'current') {
    return props.calendarWeeks[referenceWeekIndex.value] ? [props.calendarWeeks[referenceWeekIndex.value]] : props.calendarWeeks
  }

  const startIndex = clamp(referenceWeekIndex.value - calendarPreviousWeekOffset.value, 0, Math.max(props.calendarWeeks.length - 1, 0))
  const endIndex = clamp(referenceWeekIndex.value, 0, Math.max(props.calendarWeeks.length - 1, 0))
  const weeks = props.calendarWeeks.slice(startIndex, endIndex + 1)
  return weeks.length ? weeks : props.calendarWeeks
})

const calendarViewStyle = computed(() => {
  const metrics = getCalendarDisplayMetrics(calendarScalePreset.value, calendarShellWidth.value)
  if (metrics.responsive) {
    return {
      '--calendar-min-width': metrics.minWidth,
      '--calendar-gap': metrics.gap,
      '--calendar-week-gap': metrics.weekGap,
      '--calendar-day-min-height': metrics.minHeight,
      '--calendar-day-padding': metrics.padding,
      '--calendar-expense-total-size': metrics.totalSize,
      '--calendar-metric-size': metrics.metricSize,
      '--calendar-toolbar-gap': metrics.toolbarGap,
      '--calendar-day-head-size': metrics.headSize,
    }
  }

  const zoom = metrics.zoom
  return {
    '--calendar-min-width': metrics.minWidth,
    '--calendar-gap': `${Math.round(10 * zoom)}px`,
    '--calendar-week-gap': `${Math.round(8 * zoom)}px`,
    '--calendar-day-min-height': `${Math.round(metrics.minHeight)}px`,
    '--calendar-day-padding': `${Math.round(12 * zoom)}px`,
    '--calendar-expense-total-size': `${Math.max(1, 1.18 * zoom).toFixed(2)}rem`,
    '--calendar-metric-size': `${Math.max(0.72, 0.8 * zoom).toFixed(2)}rem`,
    '--calendar-toolbar-gap': `${Math.round(18 * zoom)}px`,
    '--calendar-day-head-size': `${Math.max(0.78, 0.88 * zoom).toFixed(2)}rem`,
  }
})

const calendarLayoutStyle = computed(() => calendarViewStyle.value)

const normalizedSelectedDateEntries = computed(() =>
  selectedDateEntries.value.map((entry) => ({
    ...entry,
    visibleMemo: stripImportedMemo(entry.memo),
  })),
)
const groupedSelectedDateEntries = computed(() => groupLedgerSheetEntries(normalizedSelectedDateEntries.value))
const selectedDayEntryPageCount = computed(() =>
  Math.max(Math.ceil(groupedSelectedDateEntries.value.length / SELECTED_DAY_ENTRY_PAGE_SIZE), 1),
)
const pagedSelectedDateRows = computed(() => {
  const start = selectedDayEntryPage.value * SELECTED_DAY_ENTRY_PAGE_SIZE
  return groupedSelectedDateEntries.value.slice(start, start + SELECTED_DAY_ENTRY_PAGE_SIZE)
})
let positionedCalendarFocusId = ''
watch(() => [props.focusEntryId, groupedSelectedDateEntries.value], ([id, rows]) => {
  if (!id) return
  if (String(id) === positionedCalendarFocusId) return
  const index = rows.findIndex(row => rowContainsEntryId(row, id))
  if (index >= 0) { positionedCalendarFocusId = String(id); selectedDayEntryPage.value = Math.floor(index / SELECTED_DAY_ENTRY_PAGE_SIZE) }
})
const selectableDayEntries = computed(() => pagedSelectedDateRows.value.flatMap(row => row.parts).filter(
  (entry) => ledgerEntryCapabilities(entry).bulkSelectable,
))
const selectedDayEntrySelection = useTableSelection(selectableDayEntries)
const userStorageId = computed(() => props.currentUser?.id || props.currentUser?.loginId || 'anonymous')
watch(userStorageId, userId => {
  try {
    receiptHistoryView.value = normalizeReceiptHistoryView(JSON.parse(window.localStorage.getItem(`calen-household-receipt-history-view:v1:${userId}`)))
  } catch {
    receiptHistoryView.value = normalizeReceiptHistoryView()
  }
  try {
    const stored = JSON.parse(window.localStorage.getItem(`calen-household-receipt-seen:v1:${userId}`))
    receiptSeenReviewIds.value = Array.isArray(stored) ? stored.filter(id => typeof id === 'string') : []
  } catch {
    receiptSeenReviewIds.value = []
  }
}, { immediate: true })
const calendarPanelLayoutStorageKey = computed(() => `${CALENDAR_PANEL_LAYOUT_STORAGE_KEY}:${userStorageId.value}`)
const legacyCalendarPanelLayoutStorageKey = computed(() => `${LEGACY_CALENDAR_PANEL_LAYOUT_STORAGE_KEY}:${userStorageId.value}`)
const calendarViewPreferenceStorageKey = computed(() => `${CALENDAR_VIEW_PREFERENCE_STORAGE_PREFIX}:${userStorageId.value}`)
const legacyCalendarViewPreferenceStorageKey = computed(() => `${LEGACY_CALENDAR_VIEW_PREFERENCE_STORAGE_PREFIX}:${userStorageId.value}`)

const hasSelectedMemoColumn = computed(() => normalizedSelectedDateEntries.value.some((entry) => entry.visibleMemo))
const hasSelectedForeignEntries = computed(() =>
  normalizedSelectedDateEntries.value.some((entry) => Boolean(entry.foreignCurrencyCode && entry.foreignAmount != null)),
)
const selectedDateCountLabel = computed(() => groupedSelectedDateEntries.value.length === normalizedSelectedDateEntries.value.length
  ? `${groupedSelectedDateEntries.value.length}건`
  : `${groupedSelectedDateEntries.value.length}건 · 세부 기록 ${normalizedSelectedDateEntries.value.length}건`)
const formattedAmountInput = computed(() => {
  if (!props.amountInput) {
    return ''
  }

  return formatCompactNumber(props.amountInput)
})
const isForeignCurrencyMode = computed(() => props.entryForm.currencyMode === 'FOREIGN')
const foreignAmountInput = computed(() => String(props.entryForm.foreignAmount || ''))
const foreignKrwPreview = computed(() => Number(props.entryForm.amount || 0))
const receiptSuggestion = computed(() => props.receiptOcr?.suggestedEntry ?? null)
const receiptWarnings = computed(() => (
  Array.isArray(props.receiptOcr?.warnings) ? props.receiptOcr.warnings : []
))
const receiptLineItems = computed(() => (
  Array.isArray(props.receiptOcr?.lineItems) ? props.receiptOcr.lineItems : []
))
const receiptReviewItems = computed(() => (
  Array.isArray(props.receiptOcr?.items) ? props.receiptOcr.items : []
))
const receiptOcrView = computed(() => (
  ['analyze', 'history', 'rules'].includes(props.receiptOcr?.activeView) ? props.receiptOcr.activeView : ''
))
const receiptAnalyzeItems = computed(() => selectReceiptAnalysisItems(receiptReviewItems.value, props.receiptOcr?.batchItemIds))
const receiptReviewPages = ref({})
const receiptPendingReviewIds = computed(() => pendingReceiptReviewIds(
  props.receiptOcr?.reviewSummaryRequests, props.receiptOcr?.historyItems,
  receiptReviewItems.value, props.receiptOcr?.appliedEntryMarkers,
))
const receiptUnreadReviewCount = computed(() => unreadReceiptReviewIds(receiptPendingReviewIds.value, receiptSeenReviewIds.value).length)
const receiptNotificationCount = computed(() => receiptOcrView.value === 'history' ? 0 : receiptUnreadReviewCount.value)
// Visiting history acknowledges all completed requests, including other pages.
// This changes notifications only; approval and entry usage remain untouched.
watch([() => props.receiptOcr?.isOpen, receiptOcrView, receiptPendingReviewIds], ([isOpen, view, pendingIds]) => {
  if (!isOpen || view !== 'history' || !unreadReceiptReviewIds(pendingIds, receiptSeenReviewIds.value).length) return
  receiptSeenReviewIds.value = [...new Set([...receiptSeenReviewIds.value, ...pendingIds])]
  try {
    window.localStorage.setItem(`calen-household-receipt-seen:v1:${userStorageId.value}`, JSON.stringify(receiptSeenReviewIds.value))
  } catch {
    // Keep read state in memory when browser storage is unavailable.
  }
})
function getReceiptReviewPage(item) {
  return receiptReviewPageMap.value.get(item.id) || receiptReviewPage([])
}
function setReceiptReviewPage(item, page) {
  receiptReviewPages.value[item.id] = receiptReviewPage(item.suggestedEntries || [], page).page
}
const receiptBatchSummary = computed(() => {
  const items = receiptAnalyzeItems.value
  const count = status => items.filter(item => item.status === status).length
  return `현재 목록 ${items.length}장 · 완료 ${count('done')} · 분석 중 ${count('analyzing')} · 대기 ${count('queued') + count('selected')} · 실패 ${count('error')} · 취소 ${count('cancelled')}`
})
const receiptSelectedItems = computed(() => receiptAnalyzeItems.value.filter((item) => item.status === 'selected'))
const receiptRetryableFailedItems = computed(() => receiptAnalyzeItems.value.filter(item => item.status === 'error' && item.sourceFile && !item.cancelled))
const hasReceiptSelectedItems = computed(() => receiptSelectedItems.value.length > 0)
const receiptPromptHistory = computed(() => (
  Array.isArray(props.receiptOcr?.requestPromptHistory) ? props.receiptOcr.requestPromptHistory : []
))
const receiptPromptRulePresets = computed(() => (
  Array.isArray(props.receiptOcr?.promptRulePresets) ? props.receiptOcr.promptRulePresets : []
))
const receiptActivePromptRulePreset = computed(() => (
  receiptPromptRulePresets.value.find(
    (preset) => preset.id === props.receiptOcr?.activePromptRulePresetId,
  ) || null
))
const canAddReceiptPromptRulePreset = computed(() => receiptPromptRulePresets.value.length < 5)
const receiptCompletedItems = computed(() => receiptReviewItems.value.filter((item) => item.status === 'done' || item.fromHistory))
const receiptHistoryDetailAnalysisId = computed(() => String(props.receiptOcr?.historyDetailAnalysisId || ''))
const receiptHistoryDetailHistory = computed(() => (
  Array.isArray(props.receiptOcr?.historyItems)
    ? props.receiptOcr.historyItems.find((history) => String(history.id) === receiptHistoryDetailAnalysisId.value) || null
    : null
))
const receiptHistoryDetailItem = computed(() => (
  receiptHistoryDetailAnalysisId.value
    ? receiptReviewItems.value.find((item) => String(item.analysisId) === receiptHistoryDetailAnalysisId.value) || null
    : null
))
const isReceiptHistoryDetailOpen = computed(() => receiptOcrView.value === 'history' && Boolean(receiptHistoryDetailAnalysisId.value))
const receiptVisibleReviewItems = computed(() => {
  if (receiptOcrView.value === 'analyze') return receiptAnalyzeItems.value
  if (receiptOcrView.value === 'history') return receiptHistoryDetailItem.value ? [receiptHistoryDetailItem.value] : []
  return []
})
const receiptReviewPageMap = computed(() => new Map(receiptVisibleReviewItems.value.map(item => [
  item.id, receiptReviewPage(item.suggestedEntries || [], receiptReviewPages.value[item.id]),
])))
const receiptPendingCount = computed(() => Number(props.receiptOcr?.pendingCount ?? receiptReviewItems.value.filter((item) => item.status === 'queued' || item.status === 'analyzing').length))
const receiptBatchProgress = computed(() => props.receiptOcr?.batchProgress)
const receiptTotalSuggestionCount = computed(() => receiptReviewItems.value.reduce(
  (total, item) => total + (Array.isArray(item.suggestedEntries) ? item.suggestedEntries.length : 0),
  0,
))
const hasReceiptAnalysis = computed(() => Boolean(
  receiptReviewItems.value.length || receiptSuggestion.value || props.receiptOcr?.rawText || props.receiptOcr?.error,
))

const personalizationCards = computed(() => normalizeAggregateConfigs(aggregateWidgetDraftConfigs.value).map((config, index) => buildAggregateCard(config, index)))
const mobileWidgetSettings = computed(() => calendarPanelLayout.value.find(panel => panel.id === 'aggregate') || {})
const mobileWidgetOrder = computed(() => normalizeMobileWidgetOrder(mobileWidgetSettings.value.mobileWidgetOrder) || Array.from({ length: aggregateWidgetMaxCount }, (_, index) => index))
const mobileWidgetRows = computed(() => normalizeMobileWidgetRows(mobileWidgetSettings.value.mobileWidgetRows) || Array(aggregateWidgetMaxCount).fill(0))
const aggregateCards = computed(() => {
  const cards = personalizationCards.value.filter(card => card.config.kind !== 'NONE' && !card.config.hidden)
  return isMobileLayoutMode.value ? cards.sort((a, b) => mobileWidgetOrder.value.indexOf(a.index) - mobileWidgetOrder.value.indexOf(b.index)) : cards
})
const aggregateGridFrames = computed(() => new Map(aggregateCards.value.map(card => {
  const preview = directGesture.value?.type === 'widget-resize' && directGesture.value.index === card.index ? directGesture.value.size : null
  const frame = resolvedWidgetGrid({ ...card.config, ...preview }, aggregateGridWidth.value, layoutCellHeight.value)
  if (isMobileLayoutMode.value && mobileWidgetRows.value[card.index]) frame.cardRows = mobileWidgetRows.value[card.index]
  if (isMobileLayoutMode.value && preview) frame.cardRows = preview.cardRows
  // Keep the saved size unchanged, but give an individual card enough room for
  // its configured text and details when the viewport is too narrow.
  return [card.index, { ...frame, cardRows: Math.max(frame.cardRows, aggregateContentMinRows.value[card.index] || 1) }]
})))
const aggregateGridCells = computed(() => {
  const indices = [...aggregateGridFrames.value.keys()]
  return new Map(packWidgetGrid([...aggregateGridFrames.value.values()], isMobileLayoutMode.value).map((cell, index) => [indices[index], cell]))
})
const aggregateGridGuideCellCount = computed(() => 9 * Math.max(0, ...[...aggregateGridCells.value.values()].map(cell => cell.y + cell.h)))
const aggregateContentRows = computed(() => Math.max(0, ...[...aggregateGridCells.value.values()].map(cell => cell.y + cell.h)))
const aggregateCompactCells = computed(() => !isMobileLayoutMode.value)
const aggregateCellHeight = computed(() => aggregateWidgetCellHeight(layoutCellHeight.value, aggregatePanelChrome.value, isMobileLayoutMode.value))
const aggregateVisiblePanelRows = computed(() => aggregateLayoutReady.value
  ? aggregateRequiredPanelRows(layoutCellHeight.value, aggregateCellHeight.value, aggregatePanelChrome.value, aggregateContentRows.value)
  : CALENDAR_AGGREGATE_PANEL_ROWS)
const personalizationDirty = computed(() => Boolean(personalizationSnapshot.value && personalizationChanged(personalizationSnapshot.value.baseline || personalizationSnapshot.value.settings, currentPersonalization())))
const personalizationPreferences = computed(calendarViewPreferencePayload)
const directGhostStyle = computed(() => ({
  left: `${clamp((directGesture.value?.x || 0) + 12, 8, window.innerWidth - 228)}px`,
  top: `${clamp((directGesture.value?.y || 0) + 12, 8, window.innerHeight - 64)}px`,
}))
const aggregateDisplayCardCount = computed(() => {
  const sourceConfigs = aggregateWidgetDraftConfigs.value
  return normalizeAggregateConfigs(sourceConfigs).filter((config) => config.kind !== 'NONE' && !config.hidden).length
})
const aggregateBadgeLabel = computed(() => (
  `${aggregateDisplayCardCount.value}/${aggregateWidgetMaxCount}개`
))
const mobilePanelOrder = computed(() => new Map(orderedMobilePanels(calendarPanelLayout.value).map((panel, index) => [panel.id, index])))

function calendarPanelContentRows(id) {
  if (id === CALENDAR_QUERY_ITEM_ID) return calendarQueryLayoutRows.value
  if (id === 'aggregate') return aggregateVisiblePanelRows.value
  if (id === 'quick-entry') return quickEntryRequiredRows.value
  return 1
}

const calendarLayoutPanels = computed(() => {
  const panels = calendarPanelDefinitions.map((definition) => ({
    ...definition,
    ...calendarPanelLayout.value.find((item) => item.id === definition.id),
  })).filter((panel) => (
    (panel.id !== 'aggregate' || isAggregatePanelEnabled.value)
    && (panel.id !== 'quick-entry' || isQuickEntryPanelEnabled.value)
    && (panel.id !== 'sheet' || transactionSheetViewMode.value === 'inline')
  ))

  // Fit content using display-only rows. Each palette is supported by the
  // palettes above its own columns, not by a whole row of unrelated columns.
  const projected = panels.map(panel => {
    const contentRows = calendarPanelContentRows(panel.id)
    const height = isMobileLayoutMode.value && Number.isInteger(panel.mobileHeight) ? panel.mobileHeight : panel.h
    const h = Math.max(height, contentRows)
    if (panel.id === 'quick-entry') return {
      ...panel,
      h,
      minH: Math.max(panel.minH, contentRows),
      maxH: Math.max(panel.maxH, contentRows),
    }
    return { ...panel, h }
  })
  if (isMobileLayoutMode.value) return projected
  return projectDesktopCalendarPanels(panels, projected)
})
const calendarLayoutContentPanels = computed(() => calendarLayoutPanels.value.filter(panel => panel.id !== CALENDAR_QUERY_ITEM_ID))
const calendarQueryPanel = computed(() => calendarLayoutPanels.value.find(panel => panel.id === CALENDAR_QUERY_ITEM_ID))
const calendarPanelLayoutKey = computed(() => (
  calendarLayoutPanels.value.map((panel) => `${panel.id}:${panel.x}:${panel.y}:${panel.w}:${panel.h}`).join('|')
))
const calendarQueryItemStyle = computed(() => calendarPanelLayoutItemStyle(calendarQueryPanel.value))
// Keep a reachable drop row below the last palette, including palettes pushed
// down by the active drag. Don't shrink the scrollable surface mid-gesture.
const guideRowsFor = panels => 1 + Math.max(0, ...panels.map(panel => panel.y + panel.h))
const calendarLayoutGuideRowCount = computed(() => Math.max(guideRowsFor(calendarLayoutPanels.value), desktopPreviewGuideRows.value))
const calendarLayoutGuideCellCount = computed(() => CALENDAR_LAYOUT_GRID_COLUMNS * calendarLayoutGuideRowCount.value)
const calendarLayoutGridStyle = computed(() => ({
  '--calendar-layout-grid-columns': String(CALENDAR_LAYOUT_GRID_COLUMNS),
  '--calendar-layout-cell-height': `${layoutCellHeight.value}px`,
  '--calendar-layout-grid-gap': `${CALENDAR_LAYOUT_GRID_GAP}px`,
  '--calendar-layout-grid-margin': `${CALENDAR_LAYOUT_GRID_MARGIN}px`,
  '--calendar-aggregate-panel-rows': String(CALENDAR_AGGREGATE_PANEL_ROWS),
  '--calendar-aggregate-edit-panel-rows': String(CALENDAR_AGGREGATE_EDIT_PANEL_ROWS),
}))
const isCalendarGridStackActive = computed(() => !isMobileLayoutMode.value && isLayoutEditMode.value)

const entryDateMin = computed(() => props.entryDateLimit?.min || '')
const entryDateMax = computed(() => props.entryDateLimit?.max || '')

function clampEntryDate(value) {
  const date = String(value || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return date
  }
  if (entryDateMin.value && date < entryDateMin.value) {
    return entryDateMin.value
  }
  if (entryDateMax.value && date > entryDateMax.value) {
    return entryDateMax.value
  }
  return date
}

watch(
  () => props.anchorDate,
  (value, previousValue) => {
    const nextDate = clampEntryDate(value)
    const currentMonthKey = nextDate.slice(0, 7)
    if (previousValue && previousValue.slice(0, 7) !== currentMonthKey && nextDate !== sheetNavigationDate.value) {
      sheetNavigationDate.value = ''
    }
    if (!selectedDate.value || !selectedDate.value.startsWith(currentMonthKey)) {
      selectedDate.value = nextDate
    }
  },
  { immediate: true },
)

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

watch(
  () => props.receiptOcr?.documentType,
  (value) => {
    selectedReceiptDocumentType.value = value || 'AUTO'
  },
  { immediate: true },
)

watch(selectedDate, (value) => {
  const nextDate = clampEntryDate(value)
  if (nextDate && nextDate !== value) {
    selectedDate.value = nextDate
    return
  }
  if (!props.isEditingEntry) {
    props.entryForm.entryDate = nextDate
  }
  selectedDayEntryPage.value = 0
  selectedDayEntrySelection.clearSelection()
})

watch(
  () => props.entryForm.entryDate,
  (value) => {
    const nextDate = clampEntryDate(value)
    if (nextDate && nextDate !== value) {
      props.entryForm.entryDate = nextDate
      return
    }
    if (nextDate && selectedDate.value !== nextDate) {
      selectedDate.value = nextDate
    }
    if (sheetNavigationDate.value && calendarWeekMode.value !== 'month' && nextDate) {
      sheetNavigationDate.value = nextDate
    }
  },
)

watch(
  () => [entryDateMin.value, entryDateMax.value],
  () => {
    const nextDate = clampEntryDate(props.entryForm.entryDate || selectedDate.value || props.anchorDate)
    if (!nextDate) {
      return
    }
    props.entryForm.entryDate = nextDate
    selectedDate.value = nextDate
  },
)

watch(selectedDaySort, () => {
  selectedDayEntryPage.value = 0
})

watch(selectedDayEntryFilter, () => {
  selectedDayEntryPage.value = 0
})

watch(
  () => groupedSelectedDateEntries.value.length,
  () => {
    if (selectedDayEntryPage.value >= selectedDayEntryPageCount.value) {
      selectedDayEntryPage.value = Math.max(selectedDayEntryPageCount.value - 1, 0)
    }
  },
)

// The toolbar's highlight/week filters are temporary, not the saved defaults.

watch(isAggregatePanelEnabled, () => {
  queueLayoutGridRebuild()
  refreshCalendarMeasurements()
})

watch(isReceiptOcrPanelEnabled, () => {
  refreshCalendarMeasurements()
})

watch(transactionSheetViewMode, (value) => {
  if (value !== 'modal') {
    isTransactionSheetModalOpen.value = false
  }
  queueLayoutGridRebuild()
  refreshCalendarMeasurements()
})

watch(calendarPanelLayoutKey, () => {
  queueLayoutGridRebuild()
})
watch(calendarQueryLayoutRows, () => queueLayoutGridRebuild())

watch(isCalendarGridStackActive, (value) => {
  if (!value) {
    destroyLayoutGrid()
    refreshCalendarMeasurements()
    return
  }

  if (!layoutGrid) {
    nextTick(() => initLayoutGrid())
    return
  }

  refreshCalendarMeasurements()
})

watch(calendarWeekMode, () => { sheetNavigationDate.value = '' }, { flush: 'sync' })

watch([calendarWeekMode, displayedCalendarWeeks], () => {
  if (calendarWeekMode.value === 'month') {
    return
  }

  const visibleDates = displayedCalendarWeeks.value.flat().map((day) => day.date)
  if (visibleDates.includes(selectedDate.value)) {
    return
  }

  const nextDate = displayedCalendarWeeks.value
    .flat()
    .find((day) => day.date === currentWeekReferenceDate.value)?.date
    ?? displayedCalendarWeeks.value.flat().find((day) => day.inCurrentMonth)?.date
    ?? displayedCalendarWeeks.value.flat()[0]?.date

  if (nextDate) {
    selectedDate.value = nextDate
  }
}, { immediate: true })

watch(
  () => props.paymentMethods,
  () => {
    aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(aggregateWidgetDraftConfigs.value)
  },
  { deep: true },
)

watch(
  () => props.aggregateWidgetConfigs,
  () => {
    if (!isAggregateEditMode.value) {
      syncAggregateWidgetDraft()
    }
  },
  { deep: true, immediate: true },
)

watch(() => aggregateWidgetDraftConfigs.value.map(item => `${item.kind}:${item.period}:${item.comparePreviousPeriod}`).join('|'), () => {
  if (isAggregateEditMode.value) emit('preview-aggregate-widget-configs', serializeAggregateWidgetConfigs(aggregateWidgetDraftConfigs.value))
})

watch(aggregateGridRef, (element, previous) => {
  if (previous) {
    aggregateGridResizeObserver?.disconnect()
    aggregateObservedContent.clear()
  }
  if (!element) return
  if (typeof ResizeObserver !== 'undefined') {
    aggregateGridResizeObserver ||= new ResizeObserver(updateAggregateGridMeasurements)
    aggregateGridResizeObserver.observe(element)
    const panel = element.closest('.household-aggregate-panel')
    if (panel) aggregateGridResizeObserver.observe(panel)
    const header = panel?.querySelector('.household-aggregate-header')
    if (header) aggregateGridResizeObserver.observe(header)
  }
  updateAggregateGridMeasurements()
}, { flush: 'post' })

watch(quickEntryContentRef, (element, previous) => {
  if (previous) quickEntryResizeObserver?.disconnect()
  if (!element) return
  if (typeof ResizeObserver !== 'undefined') {
    quickEntryResizeObserver ||= new ResizeObserver(updateQuickEntryRequiredRows)
    quickEntryResizeObserver.observe(element)
  }
  updateQuickEntryRequiredRows()
}, { flush: 'post' })

watch(() => aggregateLayoutReady.value ? aggregateCards.value : [], () => nextTick(updateAggregateGridMeasurements), { flush: 'post' })

onMounted(() => {
  if (typeof window === 'undefined') {
    return
  }
  aggregateLayoutReady.value = true
  window.addEventListener('beforeunload', handlePersonalizationBeforeUnload)
  window.addEventListener('calen:before-preference-navigation', handlePersonalizationNavigation)

  hydrateCalendarPanelLayout()
  isMobileLayoutMode.value = readIsMobileLayoutMode()
  if (typeof MutationObserver !== 'undefined') {
    layoutModeObserver = new MutationObserver(syncMobileLayoutMode)
    layoutModeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-layout-mode'],
    })
  }
  const viewPreferenceSequence = hydrateCalendarViewPreferencesFromLocal()
  hydrateRemoteCalendarViewPreferences(viewPreferenceSequence, calendarViewPreferencePayload())

  nextTick(() => {
    if (isCalendarGridStackActive.value) {
      initLayoutGrid()
    }
    const layoutGridElement = resolveElementRef(layoutGridRef.value)
    const topbar = layoutGridElement?.closest('.main-shell--standalone')?.querySelector(':scope > .topbar')
    const measureNavHeight = () => { calendarNavHeight.value = Math.ceil(topbar?.getBoundingClientRect().height ?? 0) }
    measureNavHeight()
    if (typeof ResizeObserver !== 'undefined') {
      layoutGridResizeObserver = new ResizeObserver(entries => {
        if (entries.some(entry => entry.target === topbar)) measureNavHeight()
        if (entries.some(entry => entry.target !== topbar)) refreshCalendarMeasurements()
      })
      if (topbar) layoutGridResizeObserver.observe(topbar)
      if (layoutGridElement?.parentElement) {
        layoutGridResizeObserver.observe(layoutGridElement.parentElement)
      }
      const queryControls = resolveElementRef(calendarQueryControlsRef.value)
      if (queryControls) layoutGridResizeObserver.observe(queryControls)
    }

    updateCalendarShellWidth()

    if (typeof ResizeObserver !== 'undefined') {
      calendarResizeObserver = new ResizeObserver(() => {
        updateCalendarShellWidth()
      })
      const calendarShellElement = resolveElementRef(calendarShellRef.value)
      if (calendarShellElement) {
        calendarResizeObserver.observe(calendarShellElement)
      }
    }
  })
})

onBeforeUnmount(() => {
  stopDirectPointer?.()
  personalizationLoadSequence++
  layoutRemoteHydrationSequence++
  viewPreferenceRemoteHydrationSequence++
  window.removeEventListener('beforeunload', handlePersonalizationBeforeUnload)
  window.removeEventListener('calen:before-preference-navigation', handlePersonalizationNavigation)
  if (layoutGridRebuildTimer) {
    window.clearTimeout(layoutGridRebuildTimer)
  }
  layoutGridResizeObserver?.disconnect()
  aggregateGridResizeObserver?.disconnect()
  quickEntryResizeObserver?.disconnect()
  aggregateObservedContent.clear()
  destroyLayoutGrid()

  if (layoutModeObserver) {
    layoutModeObserver.disconnect()
    layoutModeObserver = null
  }

  if (calendarResizeObserver) {
    calendarResizeObserver.disconnect()
    calendarResizeObserver = null
  }

  clearCalendarDayLongPress()
})

function isEditableTarget(target) {
  if (!(target instanceof HTMLElement)) {
    return false
  }

  if (target.isContentEditable) {
    return true
  }

  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
}

function handleWorkspaceKeydown(event) {
  const resize = event.target.closest?.('[data-palette-resize]')
  const move = event.target.closest?.('[data-palette-move]')
  if (isLayoutEditMode.value && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key) && (resize || move)) {
    event.preventDefault()
    if (personalizationLoading.value || personalizationSaving.value) return
    const id = (resize || move).dataset[resize ? 'paletteResize' : 'paletteMove']
    const panel = calendarPanelLayout.value.find(item => item.id === id)
    if (!panel) return
    const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key)
    const direction = ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 1
    if (isMobileLayoutMode.value) {
      if (resize && horizontal) return // Mobile palettes always fill the viewport; preserve the desktop width.
      if (move) {
        const ordered = mobileVisiblePanels()
        const from = ordered.findIndex(item => item.id === id)
        applyMobilePaletteOrder(reorderItem(ordered, from, clamp(from + direction, 0, ordered.length - 1)))
        return
      }
      const displayed = calendarLayoutPanels.value.find(item => item.id === id)
      if (id === 'aggregate' && direction < 0 && displayed.h <= aggregateVisiblePanelRows.value) return
      if (id === 'quick-entry' && direction < 0 && displayed.h <= quickEntryRequiredRows.value) return
      updateMobilePaletteHeight(id, displayed.h + direction)
      return
    }
    const displayed = calendarLayoutPanels.value.find(item => item.id === id)
    if (!displayed) return
    if (move) {
      moveDesktopPaletteByKey(displayed, horizontal, direction)
      return
    }
    const size = desktopPaletteSize(displayed, displayed, horizontal ? direction : 0, horizontal ? 0 : direction)
    const resized = resizeCalendarPanelFromGesture(panel, displayed, size)
    if (resized) updateDesktopPanelPlacement(resized)
    return
  }
  if (event.key !== 'Backspace') {
    return
  }

  if (isEditableTarget(event.target)) {
    return
  }

  event.preventDefault()
}



function normalizePresetKey(presets, value, fallbackKey) {
  if (value === 'compact' || value === 'amount-only') {
    return 'default'
  }

  if (value === 'expanded') {
    return 'fit'
  }

  const direct = presets.find((item) => item.key === value)
  if (direct) {
    return direct.key
  }

  const numeric = Number(value)
  if (Number.isFinite(numeric)) {
    if (numeric <= 82) {
      return 'amount-only'
    }
    if (numeric >= 135) {
      return 'fit'
    }
    return 'default'
  }

  return fallbackKey
}

function currentPersonalization() {
  return { preferences: calendarViewPreferencePayload(), layout: clone(calendarPanelLayout.value), widgets: serializeAggregateWidgetConfigs(aggregateWidgetDraftConfigs.value) }
}

function applyPersonalizationSettings(settings) {
  applyCalendarViewPreferences(normalizeCalendarViewPreferences(settings.preferences) || defaultCalendarViewPreferences())
  calendarPanelLayout.value = normalizeCalendarPanelLayout(settings.layout)
  aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(settings.widgets)
  refreshCalendarMeasurements()
}

async function loadPersonalizationSession() {
  const sequence = ++personalizationLoadSequence
  personalizationLoading.value = true
  personalizationError.value = ''
  personalizationNotice.value = ''
  personalizationConflict.value = false
  personalizationRevision.value = ''
  try {
    const saved = await fetchHouseholdPersonalization()
    if (sequence !== personalizationLoadSequence || !isAggregateEditMode.value) return
    if (!saved?.revision || !Array.isArray(saved.widgets)) throw new Error('개인 설정을 불러오지 못했습니다. 다시 시도해 주세요.')
    // Account settings are authoritative across devices. Only use legacy local values when the server has none.
    const fallback = currentPersonalization()
    applyPersonalizationSettings({ preferences: saved.preferences || fallback.preferences, layout: saved.layout || fallback.layout, widgets: saved.widgets })
    personalizationRevision.value = saved.revision
    const baseline = {
      ...currentPersonalization(),
      preferences: normalizeCalendarViewPreferences(saved.preferences) || defaultCalendarViewPreferences(),
      layout: normalizeCalendarPanelLayout(saved.layout),
    }
    personalizationSnapshot.value = {
      settings: clonePersonalization(currentPersonalization()),
      baseline: clonePersonalization(baseline),
      filters: personalizationSnapshot.value?.filters || { highlight: calendarHighlightMode.value, week: calendarWeekMode.value, offset: calendarPreviousWeekOffset.value },
    }
    // Restore the temporary view filters while keeping permanent defaults separate.
    calendarHighlightMode.value = personalizationSnapshot.value.filters.highlight
    calendarWeekMode.value = personalizationSnapshot.value.filters.week
    if ((!saved.layout || !saved.preferences) && personalizationChanged(baseline, currentPersonalization())) {
      personalizationNotice.value = '이 브라우저에만 보관된 설정이 있습니다. 변경사항 저장을 누르면 계정에 저장되어 다른 컴퓨터에서도 사용할 수 있습니다.'
    }
  } catch (error) {
    if (sequence === personalizationLoadSequence) personalizationError.value = error.message || '개인 설정을 불러오지 못했습니다.'
  } finally {
    if (sequence === personalizationLoadSequence) personalizationLoading.value = false
  }
}

async function openPersonalization(section = 'dashboard', showDialog = true) {
  personalizationSection.value = section
  personalizationOpen.value = showDialog
  if (isAggregateEditMode.value) return
  // Prevent late legacy hydration from overwriting a draft. All writes now require explicit Save.
  layoutChangedDuringRemoteHydration = true
  viewPreferenceChangedDuringRemoteHydration = true
  personalizationSnapshot.value = { settings: clonePersonalization(currentPersonalization()), filters: { highlight: calendarHighlightMode.value, week: calendarWeekMode.value, offset: calendarPreviousWeekOffset.value } }
  isAggregateEditMode.value = true
  await loadPersonalizationSession()
  if (!personalizationRevision.value) personalizationOpen.value = true
}

function discardPersonalization() {
  stopDirectPointer?.()
  inlineEditor.value = null
  personalizationLoadSequence++
  if (personalizationSnapshot.value) {
    applyPersonalizationSettings(personalizationSnapshot.value.settings)
    calendarHighlightMode.value = personalizationSnapshot.value.filters.highlight
    calendarWeekMode.value = personalizationSnapshot.value.filters.week
    calendarPreviousWeekOffset.value = personalizationSnapshot.value.filters.offset
  }
  personalizationOpen.value = false
  isLayoutEditMode.value = false
  isAggregateEditMode.value = false
  personalizationSnapshot.value = null
  personalizationLoading.value = false
  personalizationError.value = ''
  personalizationRevision.value = ''
}

function cancelPersonalization() {
  if (personalizationSaving.value) return
  if (personalizationDirty.value && !window.confirm('저장하지 않은 개인 설정을 폐기할까요?')) return
  discardPersonalization()
}

async function reloadPersonalization() {
  if (personalizationSaving.value || (personalizationDirty.value && !window.confirm('편집 내용을 폐기하고 서버의 최신 설정을 불러올까요?'))) return
  await loadPersonalizationSession()
  if (personalizationRevision.value) {
    persistCalendarViewPreferencesLocal(true)
    persistCalendarPanelLayoutLocal(Date.now(), true)
  }
}

async function savePersonalization() {
  if (personalizationSaving.value || personalizationLoading.value || !personalizationDirty.value || !personalizationRevision.value) return
  stopDirectPointer?.()
  personalizationSaving.value = true
  personalizationError.value = ''
  personalizationConflict.value = false
  try {
    const saved = await saveHouseholdPersonalization({ revision: personalizationRevision.value, ...currentPersonalization() })
    if (!saved?.revision || !Array.isArray(saved.widgets) || !Array.isArray(saved.layout) || !saved.preferences) throw new Error('저장 응답을 확인하지 못했습니다. 최신 설정을 다시 확인해 주세요. 초안은 유지됩니다.')
    applyPersonalizationSettings(saved)
    // Cache only a confirmed server commit. Cache failures must not turn a successful save into a retry.
    try { persistCalendarViewPreferencesLocal(true); persistCalendarPanelLayoutLocal(Date.now(), true) } catch { /* Server is authoritative. */ }
    emit('personalization-saved', saved.widgets)
    await nextTick()
    personalizationSnapshot.value = null
    personalizationOpen.value = false
    inlineEditor.value = null
    isLayoutEditMode.value = false
    isAggregateEditMode.value = false
    await nextTick()
  } catch (error) {
    personalizationError.value = error.message || '설정을 저장하지 못했습니다. 편집 내용은 유지됩니다.'
    personalizationConflict.value = error.status === 409
    personalizationOpen.value = true
  } finally {
    personalizationSaving.value = false
  }
}

function handlePersonalizationBeforeUnload(event) {
  if (!personalizationDirty.value && !personalizationSaving.value) return
  event.preventDefault()
  event.returnValue = ''
}

function handlePersonalizationNavigation(event) {
  if (!isAggregateEditMode.value) return
  if (personalizationSaving.value || (personalizationDirty.value && !window.confirm('저장하지 않은 개인 설정을 폐기하고 이동할까요?'))) {
    event.preventDefault()
    return
  }
  discardPersonalization()
}

function updatePersonalizationPreference({ key, value }) {
  if (personalizationSaving.value) return
  const previous = new Set(calendarLayoutPanels.value.map(item => item.id))
  applyCalendarViewPreferences(normalizeCalendarViewPreferences({ ...calendarViewPreferencePayload(), [key]: value }))
  const revealed = calendarLayoutPanels.value.find(item => !previous.has(item.id))
  if (revealed) updatePersonalizationPanel({ id: revealed.id, field: 'y', value: revealed.y })
}

function updatePersonalizationWidget({ index, field, value }) {
  if (personalizationSaving.value) return
  if (field === 'chartSize') updateAggregateWidgetSize(index, value)
  else updateAggregateWidget(index, field, value)
}

function updateInlinePersonalizationWidget(change) {
  if (isMobileLayoutMode.value && change.field === 'cardRows') updateMobileWidgetRows(change.index, change.value)
  else if (!(isMobileLayoutMode.value && change.field === 'cardColumns')) updatePersonalizationWidget(change)
}

function setMobileWidgetSettings(patch) {
  calendarPanelLayout.value = normalizeCalendarPanelLayout(calendarPanelLayout.value.map(panel => {
    if (panel.id !== 'aggregate') return panel
    const next = { ...panel }
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key]
      else next[key] = value
    }
    return next
  }))
}

function updateMobileWidgetRows(index, value) {
  if (personalizationSaving.value || personalizationLoading.value || index < 0 || index >= aggregateWidgetMaxCount) return
  const rows = [...mobileWidgetRows.value]
  const requested = clamp(Math.round(Number(value) || 0), 0, 12)
  const desktopRows = resolvedWidgetGrid(aggregateWidgetDraftConfigs.value[index]).cardRows
  rows[index] = requested === desktopRows ? 0 : requested
  const baseline = personalizationSnapshot.value?.baseline?.layout?.find(panel => panel.id === 'aggregate')
  const empty = rows.every(row => row === 0)
  setMobileWidgetSettings({ mobileWidgetRows: empty ? (baseline?.mobileWidgetRows ? null : undefined) : rows })
  refreshCalendarMeasurements()
}

function applyMobileWidgetOrder(indices) {
  const next = reorderMobileWidgets(mobileWidgetOrder.value, indices)
  if (next.every((value, index) => value === mobileWidgetOrder.value[index])) return
  const baseline = personalizationSnapshot.value?.baseline?.layout?.find(panel => panel.id === 'aggregate')
  const defaultOrder = next.every((value, index) => value === index)
  setMobileWidgetSettings({ mobileWidgetOrder: defaultOrder ? (baseline?.mobileWidgetOrder ? null : undefined) : next })
}

function remapMobileWidgetSettings(before, after) {
  const settings = mobileWidgetSettings.value
  if (!settings.mobileWidgetOrder && !settings.mobileWidgetRows) return
  const remapped = remapMobileWidgets(before.map(widget => widget.id), after.map(widget => widget.id), settings.mobileWidgetOrder, settings.mobileWidgetRows)
  if (remapped) setMobileWidgetSettings({ mobileWidgetOrder: remapped.order, mobileWidgetRows: remapped.rows })
}

function selectPersonalizationWidget(index, event) {
  personalizationSelectedIndex.value = index
  openInlineEditor('widget', index, event)
}

function addPersonalizationWidget(duplicate = false) {
  const index = aggregateWidgetDraftConfigs.value.findIndex(item => item.kind === 'NONE')
  if (index < 0 || personalizationSaving.value) return
  const target = aggregateWidgetDraftConfigs.value[index]
  const source = duplicate ? aggregateWidgetDraftConfigs.value[personalizationSelectedIndex.value] : { ...target, kind: 'TOTAL', hidden: false, title: '', cardColumns: 2, cardRows: 1, cardWidth: 0, cardHeight: 0 }
  aggregateWidgetDraftConfigs.value[index] = { ...clone(source), id: target.id, layoutOrder: target.layoutOrder, layoutX: target.layoutX, title: duplicate ? `${source.title || personalizationCards.value[personalizationSelectedIndex.value]?.title || '집계'} 복사`.slice(0, 80) : '' }
  aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(aggregateWidgetDraftConfigs.value)
  personalizationSelectedIndex.value = index
  isAggregatePanelEnabled.value = true
}

function deletePersonalizationWidget() {
  if (!window.confirm('이 집계 위젯을 제거할까요? 거래 내역은 삭제되지 않습니다.')) return
  updateAggregateWidget(personalizationSelectedIndex.value, 'kind', 'NONE')
}

function movePersonalizationWidget(direction) {
  if (personalizationSaving.value || personalizationLoading.value) return
  const previous = personalizationSelectedIndex.value
  if (isMobileLayoutMode.value) {
    const indices = aggregateCards.value.map(card => card.index)
    const from = indices.indexOf(previous)
    const to = clamp(from + direction, 0, indices.length - 1)
    if (from >= 0) applyMobileWidgetOrder(reorderItem(indices, from, to))
    return
  }
  moveAggregateWidget(previous, direction)
  personalizationSelectedIndex.value = clamp(previous + direction, 0, aggregateWidgetMaxCount - 1)
}

function updatePersonalizationPanel({ id, field, value }) {
  const panel = calendarPanelLayout.value.find(item => item.id === id)
  if (panel) updateDesktopPanelPlacement({ ...panel, [field]: value })
}

function updateDesktopPanelPlacement(panel) {
  if (personalizationSaving.value || personalizationLoading.value) return
  applyDesktopPaletteLayout(planDesktopPanelPlacement(panel, calendarLayoutPanels.value))
}

function planDesktopPanelPlacement(panel, display) {
  const next = normalizeCalendarPanelLayout(calendarPanelLayout.value.map(item => item.id === panel.id ? panel : item))
  const before = calendarPanelLayout.value.find(item => item.id === panel.id)
  const after = next.find(item => item.id === panel.id)
  if (!before || !after || ['x', 'y', 'w', 'h'].every(key => before[key] === after[key])) return null
  const visible = new Set(display.map(item => item.id))
  // A hidden palette can still be edited in settings. Its layout is not part of
  // the visible packing, and keeps its own coordinates until it is shown again.
  return visible.has(panel.id) ? projectDesktopCalendarPanels(next.filter(item => visible.has(item.id))) : [after]
}

function visibleDesktopPaletteSettings(display) {
  const ids = new Set(display.map(panel => panel.id))
  return calendarPanelLayout.value.filter(panel => ids.has(panel.id))
}

function applyDesktopPaletteLayout(panels) {
  if (!panels || personalizationSaving.value || personalizationLoading.value) return
  const placements = new Map(panels.map(panel => [panel.id, panel]))
  calendarPanelLayout.value = calendarPanelLayout.value.map(panel => placements.get(panel.id) || panel)
  refreshCalendarMeasurements()
}

function moveDesktopPaletteByKey(panel, horizontal, direction) {
  const display = calendarLayoutPanels.value
  const target = { x: panel.x + (horizontal ? direction : 0), y: panel.y }
  if (!horizontal) {
    const neighbours = display.filter(item => item.id !== panel.id && item.x < panel.x + panel.w && panel.x < item.x + item.w)
      .sort((a, b) => a.y - b.y)
    const neighbour = direction < 0
      ? neighbours.findLast(item => item.y + item.h <= panel.y)
      : neighbours.find(item => item.y >= panel.y + panel.h)
    if (!neighbour) return
    target.y = neighbour.y + (direction < 0 ? 0 : 1)
  }
  applyDesktopPaletteLayout(moveDesktopCalendarPanel(visibleDesktopPaletteSettings(display), display, panel.id, target))
}

function updateMobilePaletteHeight(id, value) {
  if (personalizationSaving.value || personalizationLoading.value) return
  const definition = calendarPanelDefinitions.find(panel => panel.id === id)
  if (!definition || !Number.isFinite(Number(value))) return
  const mobileHeight = clamp(Math.round(Number(value)), definition.minH, definition.maxH)
  calendarPanelLayout.value = normalizeCalendarPanelLayout(calendarPanelLayout.value.map(panel => panel.id === id ? { ...panel, mobileHeight } : panel))
  refreshCalendarMeasurements()
}

function updateInlinePersonalizationPanel(change) {
  if (isMobileLayoutMode.value && change.field === 'h') updateMobilePaletteHeight(change.id, change.value)
  else updatePersonalizationPanel(change)
}

function openInlineEditor(type, id, event) {
  if (personalizationSaving.value || personalizationLoading.value) return
  if (type === 'widget') personalizationSelectedIndex.value = Number(id)
  const selector = type === 'widget' ? `[data-aggregate-index="${id}"]` : `[data-calendar-panel-id="${id}"] .calendar-dashboard-panel`
  const anchor = resolveElementRef(layoutGridRef.value)?.querySelector(selector) || event?.currentTarget
  if (anchor) {
    if (isMobileLayoutMode.value && type === 'widget') anchor.scrollIntoView({ block: 'start', behavior: 'instant' })
    inlineEditor.value = { type, index: Number(id), panelId: type === 'panel' ? id : 'aggregate', title: paletteNames[id], anchor }
  }
}

async function addDirectWidget(event) {
  addPersonalizationWidget(false)
  await nextTick()
  openInlineEditor('widget', personalizationSelectedIndex.value, event)
}

function hidePalette(id) {
  updatePersonalizationPreference({ key: id === 'aggregate' ? 'aggregatePanelEnabled' : 'quickEntryPanelEnabled', value: false })
  inlineEditor.value = null
}

function trackDirectPointer(event, handlers) {
  if (!isLayoutEditMode.value || personalizationLoading.value || personalizationSaving.value || event.button > 0) return
  stopDirectPointer?.()
  event.preventDefault()
  event.stopPropagation()
  const handle = event.currentTarget, pointerId = event.pointerId
  const start = { x: event.clientX, y: event.clientY }
  handle.setPointerCapture?.(pointerId)
  handlers.start?.()
  let point = start, moved = false, scrollFrame = 0
  const refresh = () => handlers.move(point.x - start.x, point.y - start.y, point)
  const scrolled = () => { if (moved) refresh() }
  const scroll = () => {
    if (handlers.autoScroll?.(point)) refresh()
    scrollFrame = window.requestAnimationFrame(scroll)
  }
  const move = next => {
    if (next.pointerId !== pointerId) return
    point = { x: next.clientX, y: next.clientY }
    moved ||= Math.hypot(point.x - start.x, point.y - start.y) > 4
    if (moved) {
      refresh()
      if (handlers.autoScroll && !scrollFrame) scrollFrame = window.requestAnimationFrame(scroll)
    }
  }
  const cleanup = cancelled => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', end)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    if (handlers.updateOnScroll) window.removeEventListener('scroll', scrolled, true)
    window.cancelAnimationFrame(scrollFrame)
    if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
    stopDirectPointer = null
    if (cancelled || !moved) handlers.cancel?.()
    else handlers.finish(point.x - start.x, point.y - start.y, point)
    directGesture.value = null
  }
  const end = next => {
    if (next.pointerId !== pointerId) return
    if (moved && handlers.updateOnScroll) {
      point = { x: next.clientX, y: next.clientY }
      refresh() // Include scrolling that finished between the last preview and release.
    }
    cleanup(false)
  }
  const cancel = next => { if (!next || next.pointerId === pointerId) cleanup(true) }
  const key = next => { if (next.key === 'Escape') { next.preventDefault(); next.stopPropagation(); cancel() } }
  stopDirectPointer = cancel
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', end)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
  if (handlers.updateOnScroll) window.addEventListener('scroll', scrolled, { capture: true, passive: true })
}

function resizeWidget(event, card) {
  const element = event.currentTarget.closest('.household-aggregate-card'), rect = element.getBoundingClientRect()
  const available = element.parentElement.clientWidth
  const initial = resolvedWidgetGrid(card.config, aggregateGridWidth.value, layoutCellHeight.value)
  const rowHeight = aggregateCellHeight.value
  // A mobile full-width frame cannot infer a legacy desktop column count.
  if (isMobileLayoutMode.value) {
    initial.cardColumns = widgetGridSize(card.config).cardColumns
    initial.cardRows = mobileWidgetRows.value[card.index] || initial.cardRows
  }
  const sizeFor = (dx, dy) => {
    const snapped = resizedWidgetGrid(rect, dx, dy, available, rowHeight, Boolean(card.chart))
    const minimumRows = aggregateContentMinRows.value[card.index] || 1
    const rows = snapped.cardRows <= minimumRows && initial.cardRows < minimumRows
      ? initial.cardRows : Math.max(snapped.cardRows, minimumRows)
    return { cardColumns: !isMobileLayoutMode.value && Math.abs(dx) > 4 ? snapped.cardColumns : initial.cardColumns, cardRows: Math.abs(dy) > 4 ? rows : initial.cardRows }
  }
  inlineEditor.value = null
  trackDirectPointer(event, {
    move(dx, dy, point) {
      const size = sizeFor(dx, dy)
      // Vue owns the preview styles too. Imperative style mutations were reset
      // by this gesture's next render, leaving only pointerup visibly effective.
      directGesture.value = { type: 'widget-resize', index: card.index, size, x: point.x, y: point.y, label: `${isMobileLayoutMode.value ? '화면 너비' : `${size.cardColumns}열`} × ${size.cardRows}행` }
    },
    finish(dx, dy) {
      const size = sizeFor(dx, dy)
      if (size.cardColumns !== initial.cardColumns || size.cardRows !== initial.cardRows) {
        if (isMobileLayoutMode.value) updateMobileWidgetRows(card.index, size.cardRows)
        else updateAggregateWidgetLayout(card.index, size)
      }
    },
  })
}

function resizeWidgetByKey(event, card) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
  event.preventDefault()
  const element = event.currentTarget.closest('.household-aggregate-card'), rect = element.getBoundingClientRect()
  const horizontal = ['ArrowLeft', 'ArrowRight'].includes(event.key)
  if (horizontal && isMobileLayoutMode.value) return
  const size = widgetGridSize(card.config), inferred = resizedWidgetGrid(rect, 0, 0, element.parentElement.clientWidth, aggregateCellHeight.value, Boolean(card.chart))
  const field = horizontal ? 'cardColumns' : 'cardRows', direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : -1
  const visible = aggregateGridFrames.value.get(card.index)
  const current = (!horizontal && isMobileLayoutMode.value ? mobileWidgetRows.value[card.index] : 0) || size[field] || inferred[field]
  if (!horizontal && direction < 0 && visible.cardRows <= (aggregateContentMinRows.value[card.index] || 1)) return
  const base = horizontal ? current : Math.max(current, visible.cardRows)
  if (isMobileLayoutMode.value) updateMobileWidgetRows(card.index, base + direction)
  else updateAggregateWidgetLayout(card.index, widgetGridSize({ ...card.config, [field]: Math.max(horizontal && card.chart ? 2 : 1, base + direction) }))
}

function moveWidgetDirect(event, card) {
  const grid = event.currentTarget.closest('.household-aggregate-grid')
  let target = card.index
  inlineEditor.value = null
  trackDirectPointer(event, {
    autoScroll: point => scrollDuringDirectMove(grid.closest('.household-aggregate-panel'), point),
    move(_dx, _dy, point) {
      const candidates = [...grid.querySelectorAll('.household-aggregate-card')]
      target = candidates.sort((a, b) => {
        const distance = element => { const r = element.getBoundingClientRect(); return Math.hypot(r.x + r.width / 2 - point.x, r.y + r.height / 2 - point.y) }
        return distance(a) - distance(b)
      })[0]?.dataset.aggregateIndex ?? card.index
      directGesture.value = { type: 'widget-move', index: card.index, targetIndex: Number(target), x: point.x, y: point.y, label: card.config.title || card.title }
    },
    finish() {
      if (isMobileLayoutMode.value) {
        const indices = aggregateCards.value.map(item => item.index)
        applyMobileWidgetOrder(reorderItem(indices, indices.indexOf(card.index), indices.indexOf(Number(target))))
        personalizationSelectedIndex.value = card.index
      } else {
        const previous = aggregateWidgetDraftConfigs.value
        const next = normalizeAggregateConfigs(reorderItem(previous, card.index, Number(target)).map((item, index) => ({ ...item, layoutOrder: index + 1 })))
        remapMobileWidgetSettings(previous, next)
        aggregateWidgetDraftConfigs.value = next
        personalizationSelectedIndex.value = Number(target)
      }
    },
  })
}

function resizeMobilePalette(event, panel) {
  const element = event.currentTarget.closest('[data-calendar-panel-id]')
  const original = element.style.getPropertyValue('height')
  let height = panel.h
  trackDirectPointer(event, {
    move(_dx, dy) {
      height = clamp(panel.h + Math.round(dy / layoutCellHeight.value), panel.minH, panel.maxH)
      element.style.setProperty('height', `${height * layoutCellHeight.value}px`, 'important')
      directGesture.value = { type: 'palette-resize', label: `${paletteNames[panel.id]} · ${height}칸` }
    },
    finish() { element.style.removeProperty('height'); updateMobilePaletteHeight(panel.id, height) },
    cancel() { if (original) element.style.setProperty('height', original); else element.style.removeProperty('height') },
  })
}

function moveMobilePalette(event, panel) {
  if (!isMobileLayoutMode.value) return
  const ordered = mobileVisiblePanels()
  let target = ordered.findIndex(item => item.id === panel.id)
  inlineEditor.value = null
  trackDirectPointer(event, {
    autoScroll: point => scrollDuringDirectMove(null, point),
    move(_dx, dy, point) {
      const elements = [...resolveElementRef(layoutGridRef.value).querySelectorAll(':scope > [data-calendar-panel-id]')]
      // Target the palette under the pointer, not only its distant centre. The
      // shared controls and tall palettes must not create an unresponsive gap.
      const distance = element => { const r = element.getBoundingClientRect(); return Math.max(r.top - point.y, point.y - r.bottom, 0) }
      const nearest = elements.sort((a, b) => distance(a) - distance(b))[0]
      target = ordered.findIndex(item => item.id === nearest?.dataset.calendarPanelId)
      const source = ordered.findIndex(item => item.id === panel.id)
      // A mobile palette may be taller than the screen. A deliberate long
      // swipe moves it one place even before the pointer reaches its far edge.
      if (target === source && Math.abs(dy) >= Math.min(200, window.innerHeight * 0.25)) {
        target = clamp(source + Math.sign(dy), 0, ordered.length - 1)
      }
      directGesture.value = { type: 'palette-move', targetId: ordered[target]?.id, x: point.x, y: point.y, label: paletteNames[panel.id] }
    },
    finish() {
      applyMobilePaletteOrder(reorderItem(ordered, ordered.findIndex(item => item.id === panel.id), target))
    },
  })
}

function mobileVisiblePanels() {
  return [...calendarLayoutPanels.value].sort((a, b) => mobilePanelOrder.value.get(a.id) - mobilePanelOrder.value.get(b.id))
}

function applyMobilePaletteOrder(ordered) {
  calendarPanelLayout.value = normalizeCalendarPanelLayout(reorderMobilePanels(calendarPanelLayout.value, ordered.map(item => item.id)))
}

function scrollDuringDirectMove(element, point) {
  if (element) {
    const rect = element.getBoundingClientRect(), before = element.scrollTop
    const delta = point.y < Math.max(80, rect.top) + 30 ? -16 : point.y > Math.min(window.innerHeight, rect.bottom) - 30 ? 16 : 0
    element.scrollTop += delta
    if (element.scrollTop !== before) return true
  }
  const before = window.scrollY
  const delta = point.y < 100 ? -16 : point.y > window.innerHeight - 48 ? 16 : 0
  if (delta) window.scrollBy({ top: delta, behavior: 'instant' })
  return window.scrollY !== before
}

function moveCalendarPalette(event, panel) {
  if (isMobileLayoutMode.value) moveMobilePalette(event, panel)
  else moveDesktopPalette(event, panel)
}

function handlePaletteHeaderPointer(event, panel) {
  if (!isLayoutEditMode.value) return
  if (event.target.closest('button, a, input, select, textarea, [role="button"], [contenteditable], [data-no-drag="true"]')) return
  if (event.target.closest('.panel__header, .household-calendar-panel-dragbar, .calendar-query-toolbar')) moveCalendarPalette(event, panel)
}

function editPersonalizationLayout() {
  isLayoutEditMode.value = true
  personalizationOpen.value = false
}

function resetPersonalization(scope) {
  const label = { layout: '위젯 배치만', preferences: '달력·입력 기본값만', widgets: '집계 위젯 구성만' }[scope]
  if (!label || !window.confirm(`${label} 기본값으로 복원할까요? 거래 데이터는 변경되지 않으며 저장 전까지 취소할 수 있습니다.`)) return
  if (scope === 'layout') calendarPanelLayout.value = createDefaultCalendarPanelLayout().map(panel => ({ ...panel, mobileOrder: null, mobileHeight: null, ...(panel.id === 'aggregate' ? { mobileWidgetOrder: null, mobileWidgetRows: null } : {}) }))
  if (scope === 'preferences') applyCalendarViewPreferences(defaultCalendarViewPreferences())
  if (scope === 'widgets') aggregateWidgetDraftConfigs.value = createDefaultAggregateConfigs()
  refreshCalendarMeasurements()
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function getLocalIsoDate(date) {
  const year = date.getFullYear()
  const month = `${date.getMonth() + 1}`.padStart(2, '0')
  const day = `${date.getDate()}`.padStart(2, '0')
  return `${year}-${month}-${day}`
}

function resolveElementRef(value) {
  if (Array.isArray(value)) {
    return value.map(resolveElementRef).find(Boolean) || null
  }

  if (typeof Element !== 'undefined' && value instanceof Element) {
    return value
  }

  if (typeof Element !== 'undefined' && value?.$el instanceof Element) {
    return value.$el
  }

  return null
}

function getCalendarDisplayMetrics(mode, width) {
  if (mode === 'fit') {
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1280
    const safeWidth = Math.max(width || viewportWidth || 1280, 320)
    const fitScale = clamp(safeWidth / 1440, 0.74, 1.04)
    const estimatedDayWidth = clamp(((safeWidth - 32) / 7) * fitScale, 62, 156)
    const dayHeight = clamp(Math.round(estimatedDayWidth * 1.02), 100, 148)
    const dayPadding = clamp(Math.round(estimatedDayWidth * 0.08), 7, 12)
    const gap = clamp(Math.round(estimatedDayWidth * 0.065), 4, 10)
    const weekGap = clamp(Math.round(estimatedDayWidth * 0.05), 4, 8)
    const totalSize = clamp(estimatedDayWidth / 118, 0.86, 1.14)
    const metricSize = clamp(estimatedDayWidth / 176, 0.62, 0.82)
    const headSize = clamp(estimatedDayWidth / 164, 0.7, 0.9)

    return {
      responsive: true,
      minWidth: '100%',
      gap: `${gap}px`,
      weekGap: `${weekGap}px`,
      minHeight: `${dayHeight}px`,
      padding: `${dayPadding}px`,
      totalSize: `${totalSize.toFixed(2)}rem`,
      metricSize: `${metricSize.toFixed(2)}rem`,
      toolbarGap: `${clamp(Math.round(gap * 1.8), 12, 18)}px`,
      headSize: `${headSize.toFixed(2)}rem`,
    }
  }

  return {
    zoom: 1.12,
    minHeight: 146,
    minWidth: '860px',
  }
}

function updateCalendarShellWidth() {
  const calendarShellElement = resolveElementRef(calendarShellRef.value)
  if (!calendarShellElement) {
    return
  }

  calendarShellWidth.value = calendarShellElement.clientWidth || 0
}

function calendarViewPreferencePayload() {
  return {
    scalePreset: calendarScalePreset.value,
    highlightMode: calendarDefaultHighlightMode.value,
    aggregatePanelEnabled: isAggregatePanelEnabled.value,
    receiptOcrPanelEnabled: isReceiptOcrPanelEnabled.value,
    transactionSheetViewMode: transactionSheetViewMode.value,
    shareAfterSaveEnabled: isShareAfterSaveEnabled.value,
    quickEntryPanelEnabled: isQuickEntryPanelEnabled.value,
    defaultWeekMode: calendarDefaultWeekMode.value,
  }
}

function defaultCalendarViewPreferences() {
  return { ...DEFAULT_CALENDAR_VIEW_PREFERENCES }
}

function normalizeTransactionSheetViewMode(value) {
  return transactionSheetViewModes.some((mode) => mode.value === value) ? value : DEFAULT_CALENDAR_VIEW_PREFERENCES.transactionSheetViewMode
}

function normalizeCalendarViewPreferences(payload) {
  if (!payload || typeof payload !== 'object') {
    return null
  }

  const highlightMode = calendarHighlightModes.some((item) => item.key === payload.highlightMode)
    ? payload.highlightMode
    : DEFAULT_CALENDAR_HIGHLIGHT_MODE

  return {
    scalePreset: normalizePresetKey(calendarDisplayModes, payload.scalePreset, DEFAULT_CALENDAR_VIEW_PREFERENCES.scalePreset),
    highlightMode,
    aggregatePanelEnabled: payload.aggregatePanelEnabled !== false,
    receiptOcrPanelEnabled: payload.receiptOcrPanelEnabled !== false,
    transactionSheetViewMode: normalizeTransactionSheetViewMode(payload.transactionSheetViewMode),
    shareAfterSaveEnabled: payload.shareAfterSaveEnabled === true,
    quickEntryPanelEnabled: payload.quickEntryPanelEnabled !== false,
    defaultWeekMode: calendarWeekModes.some(item => item.key === payload.defaultWeekMode) ? payload.defaultWeekMode : 'month',
  }
}



function applyCalendarViewPreferences(preferences) {
  if (!preferences) {
    return
  }

  calendarScalePreset.value = preferences.scalePreset
  calendarHighlightMode.value = preferences.highlightMode
  calendarDefaultHighlightMode.value = preferences.highlightMode
  calendarDefaultWeekMode.value = preferences.defaultWeekMode || 'month'
  calendarWeekMode.value = calendarDefaultWeekMode.value
  isAggregatePanelEnabled.value = preferences.aggregatePanelEnabled
  isReceiptOcrPanelEnabled.value = preferences.receiptOcrPanelEnabled
  transactionSheetViewMode.value = preferences.transactionSheetViewMode
  isShareAfterSaveEnabled.value = preferences.shareAfterSaveEnabled
  isQuickEntryPanelEnabled.value = preferences.quickEntryPanelEnabled !== false
}

function readLocalPreference(key) {
  try { return window.localStorage.getItem(key) } catch { return null }
}

function writeLocalPreference(key, value) {
  try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* A full or disabled cache must not prevent using server settings. */ }
}

function persistCalendarViewPreferencesLocal(force = false) {
  if (typeof window === 'undefined' || (isAggregateEditMode.value && !force)) {
    return
  }

  writeLocalPreference(calendarViewPreferenceStorageKey.value, calendarViewPreferencePayload())
}



function hydrateCalendarViewPreferencesFromLocal() {
  viewPreferenceRemoteHydrationSequence += 1
  viewPreferenceChangedDuringRemoteHydration = false

  let preferences = defaultCalendarViewPreferences()
  try {
    const raw = window.localStorage.getItem(calendarViewPreferenceStorageKey.value)
    const legacyRaw = raw ? null : window.localStorage.getItem(legacyCalendarViewPreferenceStorageKey.value)
    const parsed = raw || legacyRaw ? JSON.parse(raw ?? legacyRaw) : null
    const restoredPreferences = normalizeCalendarViewPreferences(parsed)
    preferences = restoredPreferences ?? preferences
  } catch {
    // An invalid per-user cache should never affect the first-use baseline.
  }

  applyCalendarViewPreferences(preferences)

  persistCalendarViewPreferencesLocal()

  return viewPreferenceRemoteHydrationSequence
}

async function hydrateRemoteCalendarViewPreferences(sequence, fallbackPayload) {
  try {
    const response = await fetchLayoutSetting(CALENDAR_VIEW_PREFERENCE_SCOPE)
    if (sequence !== viewPreferenceRemoteHydrationSequence || viewPreferenceChangedDuringRemoteHydration) {
      return
    }

    const preferences = normalizeCalendarViewPreferences(response?.payload)
    if (preferences) {
      applyCalendarViewPreferences(preferences)
      persistCalendarViewPreferencesLocal()
      return
    }

  } catch {
    // Remote display preferences should not block the calendar workspace.
  }
}

function createDefaultCalendarPanelLayout() {
  return calendarPanelDefinitions.map((definition) => ({
    id: definition.id,
    ...definition.defaultLayout,
  }))
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function parseStoredCalendarPanelLayout(raw) {
  if (!raw) {
    return null
  }

  const parsed = JSON.parse(raw)
  if (Array.isArray(parsed)) {
    return {
      layout: parsed,
      savedAt: 0,
    }
  }

  if (Array.isArray(parsed?.layout)) {
    const savedAt = Number(parsed.savedAt)
    return {
      layout: parsed.layout,
      savedAt: Number.isFinite(savedAt) ? savedAt : 0,
    }
  }

  return null
}

function parseRemoteUpdatedAt(value) {
  const timestamp = Date.parse(value ?? '')
  return Number.isFinite(timestamp) ? timestamp : 0
}

function normalizeCalendarPanelLayout(layouts) {
  const incoming = Array.isArray(layouts) && layouts.length ? layouts.filter(item => item && typeof item === 'object') : createDefaultCalendarPanelLayout()
  const source = new Map(ensureCalendarQueryPalette(incoming).map(item => [String(item.id), item]))

  const normalized = calendarPanelDefinitions.map((definition) => {
    const raw = source.get(definition.id) ?? definition.defaultLayout
    const width = clamp(Math.round(Number(raw.w) || definition.defaultLayout.w), definition.minW, definition.maxW)
    const height = clamp(Math.round(Number(raw.h) || definition.defaultLayout.h), definition.minH, definition.maxH)

    const result = {
      id: definition.id,
      x: clamp(Math.round(Number(raw.x) || 0), 0, CALENDAR_LAYOUT_GRID_COLUMNS - width),
      y: clamp(Math.round(Number(raw.y) || 0), 0, 200),
      w: width,
      h: height,
    }
    if (Object.hasOwn(raw, 'mobileOrder')) result.mobileOrder = Number.isInteger(raw.mobileOrder) && raw.mobileOrder >= 0 && raw.mobileOrder <= 200 ? raw.mobileOrder : null
    if (Object.hasOwn(raw, 'mobileHeight')) result.mobileHeight = Number.isInteger(raw.mobileHeight) && raw.mobileHeight >= definition.minH && raw.mobileHeight <= definition.maxH ? raw.mobileHeight : null
    if (definition.id === 'aggregate' && Object.hasOwn(raw, 'mobileWidgetOrder')) result.mobileWidgetOrder = normalizeMobileWidgetOrder(raw.mobileWidgetOrder)
    if (definition.id === 'aggregate' && Object.hasOwn(raw, 'mobileWidgetRows')) result.mobileWidgetRows = normalizeMobileWidgetRows(raw.mobileWidgetRows)
    return result
  })

  // Validate each panel without shifting a user's saved rows or forcing the aggregate to the top.
  return normalized
}



function hydrateCalendarPanelLayout() {
  layoutRemoteHydrationSequence += 1
  layoutChangedDuringRemoteHydration = false
  if (typeof window === 'undefined') {
    calendarPanelLayout.value = createDefaultCalendarPanelLayout()
    return
  }

  const savedLayout = readLocalPreference(calendarPanelLayoutStorageKey.value)
  const legacySavedLayout = savedLayout ? null : readLocalPreference(legacyCalendarPanelLayoutStorageKey.value)
  const storedLayout = savedLayout ?? legacySavedLayout
  if (!storedLayout) {
    const recommendedLayout = createDefaultCalendarPanelLayout()
    calendarPanelLayout.value = recommendedLayout
    persistCalendarPanelLayoutLocal()
    hydrateRemoteCalendarPanelLayout(layoutRemoteHydrationSequence)
    return
  }

  try {
    const restoredLayout = parseStoredCalendarPanelLayout(storedLayout)
    if (!restoredLayout) {
      throw new Error('Invalid calendar panel layout cache.')
    }
    calendarPanelLayout.value = normalizeCalendarPanelLayout(restoredLayout.layout)
    persistCalendarPanelLayoutLocal(restoredLayout.savedAt)
    hydrateRemoteCalendarPanelLayout(layoutRemoteHydrationSequence)
  } catch (_error) {
    const recommendedLayout = createDefaultCalendarPanelLayout()
    calendarPanelLayout.value = recommendedLayout
    persistCalendarPanelLayoutLocal()
    hydrateRemoteCalendarPanelLayout(layoutRemoteHydrationSequence)
  }
}

function persistCalendarPanelLayoutLocal(savedAt = Date.now(), force = false) {
  if (typeof window !== 'undefined' && (!isAggregateEditMode.value || force)) {
    writeLocalPreference(calendarPanelLayoutStorageKey.value, { savedAt, layout: calendarPanelLayout.value })
  }
}



async function hydrateRemoteCalendarPanelLayout(sequence) {
  try {
    const response = await fetchLayoutSetting(CALENDAR_PANEL_LAYOUT_SCOPE)
    if (sequence !== layoutRemoteHydrationSequence || layoutChangedDuringRemoteHydration) {
      return
    }

    if (Array.isArray(response?.payload)) {
      const remoteUpdatedAt = parseRemoteUpdatedAt(response.updatedAt)
      // Browser timestamps are not comparable with server time (clock skew and other-device saves).
      // A local copy is only a loading/offline fallback, never a reason to override saved account settings.
      calendarPanelLayout.value = normalizeCalendarPanelLayout(response.payload)
      persistCalendarPanelLayoutLocal(remoteUpdatedAt || Date.now())
      refreshCalendarMeasurements()
      return
    }

    // Older versions cached their automatic six-row layout before any account
    // setting existed. Upgrade only that exact default after the server has
    // confirmed there is no saved layout; never replace a customized layout.
    if (response && response.payload == null && isLegacyDefaultCalendarLayout(calendarPanelLayout.value)) {
      calendarPanelLayout.value = createDefaultCalendarPanelLayout()
      persistCalendarPanelLayoutLocal()
      refreshCalendarMeasurements()
    }

  } catch {
    // Remote layout sync should not block the calendar workspace.
  }
}



function calendarPanelAttrs(panel) {
  return {
    x: panel.x,
    y: panel.y,
    w: panel.w,
    h: panel.h,
    minW: panel.minW,
    minH: panel.id === CALENDAR_QUERY_ITEM_ID ? Math.max(panel.minH, calendarQueryLayoutRows.value) : panel.minH,
    maxW: panel.maxW,
    maxH: panel.id === 'aggregate' ? Math.max(panel.maxH, panel.h) : panel.maxH,
  }
}

function updateCalendarQueryRows() {
  if (layoutGridGesture) return
  const controlsHeight = resolveElementRef(calendarQueryControlsRef.value)?.getBoundingClientRect().height || 44
  calendarQueryLayoutRows.value = Math.max(1, Math.ceil((controlsHeight + 32) / layoutCellHeight.value))
}

function readGridPanelFrame(element) {
  const node = element?.gridstackNode
  return node ? { x: node.x, y: node.y, w: node.w, h: node.h } : null
}

function renderDesktopPalettePreview(grid, display) {
  // The dashboard decides placement. GridStack only renders those snapped,
  // non-overlapping slots; its collision solver is not a second layout policy.
  const previousRows = calendarLayoutGuideRowCount.value
  desktopPreviewGuideRows.value = Math.max(desktopPreviewGuideRows.value, guideRowsFor(display))
  if (calendarLayoutGuideRowCount.value !== previousRows) grid.updateOptions({ minRow: calendarLayoutGuideRowCount.value })
  grid.load(display.map(({ id, x, y, w, h }) => ({ id, x, y, w, h })), false)
}

function moveDesktopPalette(event, panel) {
  if (!isCalendarGridStackActive.value) return
  const grid = layoutGrid
  if (!grid) return
  const display = calendarLayoutPanels.value
  const panels = visibleDesktopPaletteSettings(display)
  const origin = grid.el.getBoundingClientRect()
  const columnWidth = grid.cellWidth(), rowHeight = layoutCellHeight.value
  let plan = null, lastTarget = null
  inlineEditor.value = null

  trackDirectPointer(event, {
    start() { layoutGridGesture = true },
    updateOnScroll: true,
    autoScroll: point => scrollDuringDirectMove(null, point),
    move(dx, dy, point) {
      if (grid !== layoutGrid) return
      const bounds = grid.el.getBoundingClientRect()
      const target = {
        x: clamp(panel.x + Math.round((dx + origin.left - bounds.left) / columnWidth), 0, CALENDAR_LAYOUT_GRID_COLUMNS - panel.w),
        y: Math.max(0, panel.y + Math.round((dy + origin.top - bounds.top) / rowHeight)),
      }
      directGesture.value = { type: 'desktop-palette-move', panelId: panel.id, x: point.x, y: point.y, label: paletteNames[panel.id] }
      if (lastTarget && target.x === lastTarget.x && target.y === lastTarget.y) return
      lastTarget = target
      plan = moveDesktopCalendarPanel(panels, display, panel.id, target)
      const preview = plan ? projectDesktopCalendarPanels(plan, display) : display
      renderDesktopPalettePreview(grid, preview)
    },
    finish() { finishLayoutGridGesture(grid, plan) },
    cancel() { finishLayoutGridGesture(grid, null) },
  })
}

function finishLayoutGridGesture(grid, plan) {
  layoutGridGesture = false
  desktopPreviewGuideRows.value = 0
  if (grid !== layoutGrid) return
  applyDesktopPaletteLayout(plan)
  queueLayoutGridRebuild()
}

function desktopPaletteSize(panel, before, columns, rows) {
  const { minW, maxW, minH, maxH } = calendarPanelAttrs(panel)
  return {
    w: clamp(before.w + columns, minW, Math.min(maxW, CALENDAR_LAYOUT_GRID_COLUMNS - before.x)),
    h: clamp(before.h + rows, Math.max(minH, calendarPanelContentRows(panel.id)), Math.max(maxH, before.h)),
  }
}

function resizeDesktopPalette(event, panel) {
  const element = event.currentTarget.closest('[data-calendar-panel-id]')
  const grid = layoutGrid, before = readGridPanelFrame(element)
  const saved = calendarPanelLayout.value.find(item => item.id === panel.id)
  if (!grid || !before || !saved) return
  const display = calendarLayoutPanels.value
  const contentRows = calendarPanelContentRows(panel.id)
  const columnWidth = grid.cellWidth(), rowHeight = layoutCellHeight.value
  let plan = null, lastSize = before
  // Resize on each axis independently and compact neighbouring palettes in the
  // preview too. A narrower form's content can be measured after the gesture.
  trackDirectPointer(event, {
    start() { layoutGridGesture = true },
    move(dx, dy) {
      if (layoutGrid !== grid) return
      const size = desktopPaletteSize(panel, before, Math.round(dx / columnWidth), Math.round(dy / rowHeight))
      if (size.w === lastSize.w && size.h === lastSize.h) return
      lastSize = size
      const update = resizeCalendarPanelFromGesture(saved, before, size)
      plan = update ? planDesktopPanelPlacement(update, display) : null
      const resized = plan?.find(item => item.id === panel.id)
      const fitted = resized && display.map(item => item.id === panel.id
        ? { ...item, h: Math.max(resized.h, contentRows) }
        : item)
      renderDesktopPalettePreview(grid, plan ? projectDesktopCalendarPanels(plan, fitted) : display)
    },
    finish() { finishLayoutGridGesture(grid, plan) },
    cancel() { finishLayoutGridGesture(grid, null) },
  })
}

function readIsMobileLayoutMode() {
  if (typeof document === 'undefined') {
    return false
  }

  return document.documentElement?.getAttribute('data-layout-mode') === 'mobile'
}

function syncMobileLayoutMode() {
  const nextIsMobile = readIsMobileLayoutMode()
  if (isMobileLayoutMode.value === nextIsMobile) {
    return
  }

  stopDirectPointer?.()
  isMobileLayoutMode.value = nextIsMobile
  if (nextIsMobile) {
    destroyLayoutGrid()
    refreshCalendarMeasurements()
    return
  }

  queueLayoutGridRebuild()
}

function calendarPanelLayoutItemStyle(panel) {
  if (isMobileLayoutMode.value) {
    return {
      '--mobile-calendar-panel-order': String(mobilePanelOrder.value.get(panel.id) ?? 0),
      '--calendar-panel-rows': String(panel.h),
    }
  }

  if (isCalendarGridStackActive.value) {
    return null
  }

  const columnStart = (Number(panel.x ?? 0) || 0) + 1
  const rowStart = (Number(panel.y ?? 0) || 0) + 1
  const columnSpan = Math.max(1, Number(panel.w ?? 1) || 1)
  const rowSpan = Math.max(1, Number(panel.h ?? 1) || 1)

  return {
    '--mobile-calendar-panel-order': String(Number(panel.y) * 9 + Number(panel.x)),
    '--calendar-panel-rows': String(panel.h),
    gridColumn: columnStart + ' / span ' + columnSpan,
    gridRow: rowStart + ' / span ' + rowSpan,
  }
}

function destroyLayoutGrid() {
  desktopPreviewGuideRows.value = 0
  if (!layoutGrid) {
    return
  }

  layoutGrid.destroy(false)
  layoutGrid = null
  layoutGridGesture = false
}

function initLayoutGrid() {
  if (!isCalendarGridStackActive.value) {
    destroyLayoutGrid()
    return
  }
  if (layoutGridGesture) return

  const layoutGridElement = resolveElementRef(layoutGridRef.value)
  if (!layoutGridElement) {
    return
  }

  destroyLayoutGrid()
  // GridStack mutates/removes its DOM attributes. Restore the canonical projection
  // before reinitializing after a breakpoint or a presentation-row height change.
  for (const panel of calendarLayoutPanels.value) {
    const element = layoutGridElement.querySelector(`[data-calendar-panel-id="${panel.id}"]`)
    if (!element) continue
    for (const [key, value] of Object.entries(calendarPanelAttrs(panel))) element.setAttribute(`gs-${key.replace(/[A-Z]/g, match => `-${match.toLowerCase()}`)}`, String(value))
  }
  layoutGrid = GridStack.init({
    column: CALENDAR_LAYOUT_GRID_COLUMNS,
    margin: CALENDAR_LAYOUT_GRID_MARGIN,
    cellHeight: layoutCellHeight.value,
    minRow: calendarLayoutGuideRowCount.value,
    disableDrag: true,
    disableResize: true,
    float: true,
    // A snapped preview should stay under the pointer and not be saved while
    // its DOM bounds are still interpolating toward the target cells.
    animate: false,
  }, layoutGridElement)
  updateCalendarQueryRows()
}

function queueLayoutGridRebuild() {
  if (typeof window === 'undefined') {
    return
  }

  if (!isCalendarGridStackActive.value) {
    destroyLayoutGrid()
    refreshCalendarMeasurements()
    return
  }

  if (layoutGridGesture) return

  if (layoutGridRebuildTimer) {
    window.clearTimeout(layoutGridRebuildTimer)
  }

  layoutGridRebuildTimer = window.setTimeout(async () => {
    await nextTick()
    layoutGridRebuildTimer = 0
    if (layoutGridGesture) return
    initLayoutGrid()
    refreshCalendarMeasurements()
  }, 0)
}

async function toggleLayoutEditMode() {
  await openPersonalization('dashboard', false)
  if (personalizationRevision.value) isLayoutEditMode.value = true
}



function refreshCalendarMeasurements() {
  nextTick(() => {
    updateCalendarQueryRows()
    updateAggregateGridMeasurements()
    updateCalendarShellWidth()
    updateQuickEntryRequiredRows()
  })
}

function setQuickEntryContentElement(element) {
  const next = resolveElementRef(element)
  if (quickEntryContentRef.value !== next) quickEntryContentRef.value = next
}

function updateQuickEntryRequiredRows() {
  // Rebuilding GridStack while its resize handle is active would interrupt the
  // gesture. Recalculate after resizestop with the final content width instead.
  if (layoutGridGesture) return
  const content = quickEntryContentRef.value
  const panel = content?.closest('.household-entry-panel')
  if (!panel || !content.getBoundingClientRect().width || !layoutCellHeight.value) return
  const style = window.getComputedStyle(panel)
  const chrome = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
    .reduce((sum, property) => sum + (parseFloat(style[property]) || 0), 0)
  const needed = Math.ceil((content.getBoundingClientRect().height + chrome + CALENDAR_LAYOUT_GRID_GAP - 0.5) / layoutCellHeight.value)
  quickEntryRequiredRows.value = Math.max(1, needed)
}

function updateAggregateGridWidth() {
  const width = resolveElementRef(aggregateGridRef.value)?.clientWidth
  if (width > 0) aggregateGridWidth.value = width
}

function updateAggregateGridMeasurements() {
  if (layoutGridGesture) return
  updateAggregateGridWidth()
  const grid = resolveElementRef(aggregateGridRef.value)
  const panel = grid?.closest('.household-aggregate-panel')
  if (!panel) return
  const style = window.getComputedStyle(panel)
  const chrome = grid.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop
    + (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderBottomWidth) || 0)
  if (chrome > 0 && Number.isFinite(chrome)) aggregatePanelChrome.value = chrome

  const minimumRows = {}, observedContent = new Set()
  for (const card of grid.querySelectorAll('.calendar-widget')) {
    const index = Number(card.dataset.aggregateIndex)
    if (!Number.isInteger(index)) continue
    const cardStyle = window.getComputedStyle(card)
    const copy = card.querySelector('.household-aggregate-card__copy')
    const meta = card.querySelector('.household-aggregate-card__meta')
    const goal = card.querySelector('.household-aggregate-goal')
    const legend = card.querySelector('.household-aggregate-chart__legend')
    for (const target of [card, copy, meta, goal, legend]) if (target) observedContent.add(target)
    const verticalPadding = ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth']
      .reduce((sum, key) => sum + (parseFloat(cardStyle[key]) || 0), 0)
    const gap = parseFloat(cardStyle.rowGap) || 0
    const naturalHeight = element => element ? Math.max(element.getBoundingClientRect().height, element.scrollHeight) : 0
    const pieces = [copy, goal, meta].filter(Boolean)
    let contentHeight = pieces.reduce((sum, element) => sum + naturalHeight(element), 0) + Math.max(0, pieces.length - 1) * gap
    if (card.classList.contains('household-aggregate-card--chart')) {
      // The chart is in the other column; its flexible preview must not drive
      // the measurement, but leave enough room for the graph and its legend.
      contentHeight = Math.max(contentHeight, naturalHeight(legend) + 32)
    }
    const rows = Math.ceil((contentHeight + verticalPadding + 8 - 0.5) / aggregateCellHeight.value)
    minimumRows[index] = Math.max(1, Math.min(12, rows))
  }
  for (const target of aggregateObservedContent) if (!observedContent.has(target)) aggregateGridResizeObserver?.unobserve(target)
  for (const target of observedContent) if (!aggregateObservedContent.has(target)) aggregateGridResizeObserver?.observe(target)
  aggregateObservedContent = observedContent
  if (JSON.stringify(aggregateContentMinRows.value) !== JSON.stringify(minimumRows)) aggregateContentMinRows.value = minimumRows
}

function setAggregateGridElement(element) {
  aggregateGridRef.value = resolveElementRef(element)
}

function getExpenseAmount(day) {
  return Number(day.summary?.expense ?? 0)
}

function getIncomeAmount(day) {
  return Number(day.summary?.income ?? 0)
}

function getNetDifference(day) {
  return getIncomeAmount(day) - getExpenseAmount(day)
}

function getCalendarSummaryLabel() {
  if (calendarHighlightMode.value === 'expense') {
    return '지출'
  }

  if (calendarHighlightMode.value === 'income') {
    return '수입'
  }

  return '증감'
}

function getCalendarSummaryAmount(day) {
  if (calendarHighlightMode.value === 'expense') {
    return getExpenseAmount(day)
  }

  if (calendarHighlightMode.value === 'income') {
    return getIncomeAmount(day)
  }

  return Math.abs(getNetDifference(day))
}

function shouldShowExpenseMetric() {
  return calendarHighlightMode.value !== 'income'
}

function shouldShowIncomeMetric() {
  return calendarHighlightMode.value !== 'expense'
}

function isExpenseHighlighted(day) {
  const expense = getExpenseAmount(day)
  const income = getIncomeAmount(day)

  if (calendarHighlightMode.value === 'expense') {
    return expense > 0
  }

  if (calendarHighlightMode.value === 'income') {
    return false
  }

  return expense > income && expense > 0
}

function isIncomeHighlighted(day) {
  const expense = getExpenseAmount(day)
  const income = getIncomeAmount(day)

  if (calendarHighlightMode.value === 'income') {
    return income > 0
  }

  if (calendarHighlightMode.value === 'expense') {
    return false
  }

  return income > expense && income > 0
}

function getCalendarBarRatio(day) {
  const expense = getExpenseAmount(day)
  const income = getIncomeAmount(day)

  if (calendarHighlightMode.value === 'expense') {
    if (!expense) {
      return 0
    }
    return Math.max(12, Math.round((expense / maxDailyExpense.value) * 100))
  }

  if (calendarHighlightMode.value === 'income') {
    if (!income) {
      return 0
    }
    return Math.max(12, Math.round((income / maxDailyIncome.value) * 100))
  }

  const difference = Math.abs(getNetDifference(day))
  if (!difference) {
    return 0
  }

  return Math.max(12, Math.round((difference / maxDailyNetDifference.value) * 100))
}

function createDefaultAggregateConfigs() {
  const defaultPaymentMethodId = props.paymentMethods[0] ? String(props.paymentMethods[0].id) : ''
  const baseConfig = {
    period: 'MONTH',
    paymentMethodId: '',
    amountType: 'EXPENSE',
    monthlyExpenseTarget: 0,
    singleExpenseLimit: 0,
    showIncomeCumulative: true,
    showExpenseCumulative: true,
    comparePreviousPeriod: false,
    chartMaxAmount: 0,
    textSize: 'MEDIUM',
    textColor: 'DEFAULT',
    title: '',
    hidden: false,
    displaySize: 'MEDIUM',
    layoutY: 1,
    layoutW: 1,
    layoutH: 1,
  }
  return [
    { ...baseConfig, id: 'aggregate-1', kind: 'PAYMENT_METHOD', paymentMethodId: defaultPaymentMethodId, amountType: 'EXPENSE', layoutX: 1, layoutOrder: 1, cardColumns: 2, cardRows: 1 },
    { ...baseConfig, id: 'aggregate-2', kind: 'MONTHLY_GOAL', amountType: 'EXPENSE', layoutX: 2, layoutOrder: 2, cardColumns: 2, cardRows: 1 },
    { ...baseConfig, id: 'aggregate-3', kind: 'TOTAL', amountType: 'EXPENSE', layoutX: 3, layoutOrder: 3, cardColumns: 2, cardRows: 1 },
    { ...baseConfig, id: 'aggregate-4', kind: 'MONTHLY_CUMULATIVE_CHART', layoutW: 2, amountType: 'NET', layoutX: 4, layoutOrder: 4, cardColumns: 3, cardRows: 1 },
    { ...baseConfig, id: 'aggregate-5', kind: 'NONE', layoutX: 6, layoutOrder: 5 },
    { ...baseConfig, id: 'aggregate-6', kind: 'NONE', layoutX: 7, layoutOrder: 6 },
  ]
}
function normalizeAggregateTargetAmount(value) {
  const numericValue = Number(value)
  return Number.isFinite(numericValue) && numericValue > 0 ? Math.round(numericValue) : 0
}

function normalizeAggregateChartMaxAmount(value, fallback = 0) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue) || numericValue <= 0) return fallback
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(numericValue))
}

function normalizeAggregateFlag(value, fallback = false) {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return Boolean(fallback)
}

function normalizeAggregateTextSize(value, fallback = 'MEDIUM') {
  return aggregateWidgetTextSizeOptions.some((item) => item.value === value) ? value : fallback
}

function normalizeAggregateTextColor(value, fallback = 'DEFAULT') {
  return aggregateWidgetTextColorOptions.some((item) => item.value === value) ? value : fallback
}

function normalizeAggregateGridSpan(value, fallback = aggregateDefaultWidgetWidth, max = aggregateGridColumnCount) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return fallback
  return Math.min(max, Math.max(1, Math.round(numericValue)))
}


function normalizeAggregateGridPosition(value, fallback = 1, max = 4) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return fallback
  return Math.min(max, Math.max(1, Math.round(numericValue)))
}

function getAggregateMaxColumnForWidth(width) {
  return Math.max(1, aggregateGridColumnCount + 1 - normalizeAggregateGridSpan(width, aggregateDefaultWidgetWidth, aggregateGridColumnCount))
}

function getAggregateMaxRowForHeight(height) {
  return Math.max(1, aggregateGridRowCount + 1 - normalizeAggregateGridSpan(height, aggregateDefaultWidgetHeight, aggregateGridRowCount))
}

function normalizeAggregateLayoutOrder(value, fallback = 1) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return fallback
  return Math.min(99, Math.max(1, Math.round(numericValue)))
}

function orderAggregateConfigs(configs) {
  return configs
    .map((config, index) => ({ config, index }))
    .sort((left, right) => {
      const leftOrder = normalizeAggregateLayoutOrder(left.config.layoutOrder, left.index + 1)
      const rightOrder = normalizeAggregateLayoutOrder(right.config.layoutOrder, right.index + 1)
      return leftOrder - rightOrder || left.index - right.index
    })
    .map(({ config }, index) => ({ ...config, layoutOrder: index + 1 }))
}

function getAggregateWidgetSizeOptions(kind) {
  if (kind === 'MONTHLY_CUMULATIVE_CHART') {
    return aggregateWidgetSizeOptions.filter((option) => option.width >= 2 && option.width <= 4)
  }
  return aggregateWidgetSizeOptions.filter((option) => option.width === 1)
}

function getAggregateWidgetSizeValue(config) {
  if (config?.kind !== 'MONTHLY_CUMULATIVE_CHART') {
    return '1x1'
  }
  const width = Math.min(4, Math.max(2, normalizeAggregateGridSpan(config?.layoutW, 2, 4)))
  return `${width}x1`
}
function parseAggregateWidgetSize(value, fallbackConfig = {}) {
  if (fallbackConfig.kind !== 'MONTHLY_CUMULATIVE_CHART') {
    return { width: 1, height: 1 }
  }
  const selected = aggregateWidgetSizeOptions.find((option) => option.value === value)
  const rawWidth = selected ? selected.width : Number(String(value || '').split('x')[0])
  return {
    width: Math.min(4, Math.max(2, normalizeAggregateGridSpan(rawWidth, fallbackConfig.layoutW || 2, 4))),
    height: 1,
  }
}
function getAggregateCardGridStyle(card) {
  const config = card?.config ?? {}
  const frame = aggregateGridFrames.value.get(card.index)
  const cell = aggregateGridCells.value.get(card.index)
  const order = normalizeAggregateLayoutOrder(config.layoutOrder, (card?.index ?? 0) + 1)
  return {
    ...widgetGridStyle(frame, aggregateCellHeight.value),
    '--aggregate-card-grid-column': `${cell.x + 1} / span ${cell.w}`,
    '--aggregate-card-grid-row': `${cell.y + 1} / span ${cell.h}`,
    '--aggregate-card-col-span': String(cell.w),
    '--aggregate-card-row-span': String(cell.h),
    gridColumn: `${cell.x + 1} / span ${cell.w}`,
    gridRow: `${cell.y + 1} / span ${cell.h}`,
    order,
  }
}
function getAggregateDropCellStyle(cell) {
  return {
    gridColumn: `${cell.column} / span 1`,
    gridRow: '1 / span 1',
  }
}
function isAggregatePeriodEditable(kind) {
  return kind !== 'NONE' && kind !== 'MONTHLY_GOAL'
}

function isAggregateAmountTypeEditable(kind) {
  return kind !== 'NONE' && kind !== 'MONTHLY_CUMULATIVE_CHART' && kind !== 'MONTHLY_GOAL'
}

function isAggregateGridSpaceFree(occupied, column, row, width, height) {
  for (let y = row; y < row + height; y += 1) {
    for (let x = column; x < column + width; x += 1) {
      if (occupied.has(`${x}:${y}`)) return false
    }
  }
  return true
}

function reserveAggregateGridSpace(occupied, column, row, width, height) {
  for (let y = row; y < row + height; y += 1) {
    for (let x = column; x < column + width; x += 1) {
      occupied.add(`${x}:${y}`)
    }
  }
}

function findAggregateGridSlot(occupied, preferredColumn, preferredRow, width, height) {
  const maxColumn = getAggregateMaxColumnForWidth(width)
  const maxRow = getAggregateMaxRowForHeight(height)
  if (isAggregateGridSpaceFree(occupied, preferredColumn, preferredRow, width, height)) {
    return { column: preferredColumn, row: preferredRow }
  }

  for (let row = 1; row <= maxRow; row += 1) {
    for (let column = 1; column <= maxColumn; column += 1) {
      if (isAggregateGridSpaceFree(occupied, column, row, width, height)) {
        return { column, row }
      }
    }
  }

  return { column: preferredColumn, row: preferredRow }
}

function packAggregateGridConfigs(configs) {
  const occupied = new Set()

  const findAvailableSlot = (preferredColumn, preferredRow, width, height) => {
    const maxColumn = getAggregateMaxColumnForWidth(width)
    const maxRow = getAggregateMaxRowForHeight(height)
    const candidates = [
      {
        column: normalizeAggregateGridPosition(preferredColumn, 1, maxColumn),
        row: normalizeAggregateGridPosition(preferredRow, 1, maxRow),
      },
    ]

    for (let row = 1; row <= maxRow; row += 1) {
      for (let column = 1; column <= maxColumn; column += 1) {
        candidates.push({ column, row })
      }
    }

    const seen = new Set()
    for (const candidate of candidates) {
      const key = String(candidate.column) + ':' + String(candidate.row)
      if (seen.has(key)) continue
      seen.add(key)
      if (isAggregateGridSpaceFree(occupied, candidate.column, candidate.row, width, height)) {
        return candidate
      }
    }
    return null
  }

  return configs.map((config, index) => {
    let width = normalizeAggregateGridSpan(config.layoutW, aggregateDefaultWidgetWidth, aggregateGridColumnCount)
    let height = normalizeAggregateGridSpan(config.layoutH, aggregateDefaultWidgetHeight, aggregateGridRowCount)
    let preferredColumn = normalizeAggregateGridPosition(config.layoutX, Math.min(index + 1, getAggregateMaxColumnForWidth(width)), getAggregateMaxColumnForWidth(width))
    let preferredRow = normalizeAggregateGridPosition(config.layoutY, 1, getAggregateMaxRowForHeight(height))
    let slot = findAvailableSlot(preferredColumn, preferredRow, width, height)

    if (!slot) {
      const sizeFallbacks = []
      for (let nextHeight = height; nextHeight >= 1; nextHeight -= 1) {
        for (let nextWidth = width; nextWidth >= 1; nextWidth -= 1) {
          sizeFallbacks.push({ width: nextWidth, height: nextHeight })
        }
      }
      for (const fallbackSize of sizeFallbacks) {
        if (fallbackSize.width === width && fallbackSize.height === height) continue
        preferredColumn = normalizeAggregateGridPosition(config.layoutX, 1, getAggregateMaxColumnForWidth(fallbackSize.width))
        preferredRow = normalizeAggregateGridPosition(config.layoutY, 1, getAggregateMaxRowForHeight(fallbackSize.height))
        slot = findAvailableSlot(preferredColumn, preferredRow, fallbackSize.width, fallbackSize.height)
        if (slot) {
          width = fallbackSize.width
          height = fallbackSize.height
          break
        }
      }
    }

    if (!slot) {
      width = 1
      height = 1
      slot = findAvailableSlot(1, 1, width, height) || { column: 1, row: 1 }
    }

    reserveAggregateGridSpace(occupied, slot.column, slot.row, width, height)
    return {
      ...config,
      layoutX: slot.column,
      layoutY: slot.row,
      layoutW: width,
      layoutH: height,
      layoutOrder: normalizeAggregateLayoutOrder(config.layoutOrder, index + 1),
    }
  })
}
function normalizeAggregateConfigs(configs) {
  const fallback = createDefaultAggregateConfigs()
  const validPaymentIds = new Set(props.paymentMethods.map((item) => String(item.id)))
  const firstPaymentMethodId = props.paymentMethods[0] ? String(props.paymentMethods[0].id) : ''

  const normalizedConfigs = fallback.map((baseConfig, index) => {
    const current = configs?.[index] ?? {}
    const kind = aggregateWidgetKinds.some((item) => item.value === current.kind) ? current.kind : baseConfig.kind
    let period = aggregateWidgetPeriods.some((item) => item.value === current.period) ? current.period : baseConfig.period
    let amountType = aggregateWidgetAmountTypes.some((item) => item.value === current.amountType) ? current.amountType : baseConfig.amountType
    let paymentMethodId = kind === 'PAYMENT_METHOD'
      ? (validPaymentIds.has(String(current.paymentMethodId ?? '')) ? String(current.paymentMethodId) : (baseConfig.paymentMethodId || firstPaymentMethodId))
      : ''
    const monthlyExpenseTarget = kind === 'MONTHLY_GOAL'
      ? normalizeAggregateTargetAmount(current.monthlyExpenseTarget ?? baseConfig.monthlyExpenseTarget)
      : 0
    const singleExpenseLimit = kind === 'MONTHLY_GOAL'
      ? normalizeAggregateTargetAmount(current.singleExpenseLimit ?? baseConfig.singleExpenseLimit)
      : 0
    let showIncomeCumulative = normalizeAggregateFlag(current.showIncomeCumulative, baseConfig.showIncomeCumulative)
    let showExpenseCumulative = normalizeAggregateFlag(current.showExpenseCumulative, baseConfig.showExpenseCumulative)
    let comparePreviousPeriod = normalizeAggregateFlag(current.comparePreviousPeriod, baseConfig.comparePreviousPeriod)
    const chartMaxAmount = kind === 'MONTHLY_CUMULATIVE_CHART'
      ? normalizeAggregateChartMaxAmount(current.chartMaxAmount ?? baseConfig.chartMaxAmount)
      : 0
    const textSize = normalizeAggregateTextSize(current.textSize, baseConfig.textSize)
    const textColor = normalizeAggregateTextColor(current.textColor, baseConfig.textColor)
    let layoutW = normalizeAggregateGridSpan(current.layoutW ?? baseConfig.layoutW, baseConfig.layoutW, aggregateGridColumnCount)
    let layoutH = normalizeAggregateGridSpan(current.layoutH ?? baseConfig.layoutH, baseConfig.layoutH, aggregateGridRowCount)
    let layoutX = normalizeAggregateGridPosition(current.layoutX ?? baseConfig.layoutX, baseConfig.layoutX, getAggregateMaxColumnForWidth(layoutW))
    let layoutY = normalizeAggregateGridPosition(current.layoutY ?? baseConfig.layoutY, baseConfig.layoutY, getAggregateMaxRowForHeight(layoutH))
    let layoutOrder = normalizeAggregateLayoutOrder(current.layoutOrder ?? baseConfig.layoutOrder, baseConfig.layoutOrder ?? index + 1)

    if (kind === 'MONTHLY_CUMULATIVE_CHART') {
      amountType = 'NET'
      paymentMethodId = ''
      if (!showIncomeCumulative && !showExpenseCumulative) {
        showExpenseCumulative = true
      }
      layoutW = Math.min(4, Math.max(2, normalizeAggregateGridSpan(layoutW, 2, 4)))
      layoutH = aggregateDefaultWidgetHeight
    } else {
      layoutW = aggregateDefaultWidgetWidth
      layoutH = aggregateDefaultWidgetHeight
      showIncomeCumulative = true
      showExpenseCumulative = true
      comparePreviousPeriod = false
    }

    if (kind === 'MONTHLY_GOAL') {
      period = 'MONTH'
      amountType = 'EXPENSE'
      paymentMethodId = ''
    }

    if (kind === 'NONE') {
      period = 'MONTH'
      amountType = 'EXPENSE'
      paymentMethodId = ''
    }

    layoutW = normalizeAggregateGridSpan(layoutW, baseConfig.layoutW, aggregateGridColumnCount)
    layoutH = normalizeAggregateGridSpan(layoutH, baseConfig.layoutH, aggregateGridRowCount)
    layoutX = normalizeAggregateGridPosition(layoutX, baseConfig.layoutX, getAggregateMaxColumnForWidth(layoutW))
    layoutY = normalizeAggregateGridPosition(layoutY, baseConfig.layoutY, getAggregateMaxRowForHeight(layoutH))
    layoutOrder = normalizeAggregateLayoutOrder(layoutOrder, baseConfig.layoutOrder ?? index + 1)

    const title = String(current.title || '').slice(0, 80)
    const hidden = current.hidden === true
    const displaySize = ['SMALL', 'MEDIUM', 'LARGE'].includes(current.displaySize) ? current.displaySize : 'MEDIUM'
    return { id: current.id || baseConfig.id, kind, period, paymentMethodId, amountType, monthlyExpenseTarget, singleExpenseLimit, showIncomeCumulative, showExpenseCumulative, comparePreviousPeriod, chartMaxAmount, textSize, textColor, layoutX, layoutY, layoutW, layoutH, layoutOrder, title, hidden, displaySize, ...widgetFrame(current), ...widgetGridSize({ ...(configs?.[index] ? current : baseConfig), kind }) }
  })

  return packAggregateGridConfigs(orderAggregateConfigs(normalizedConfigs))
}
function updateAggregateWidget(index, field, value) {
  aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(
    aggregateWidgetDraftConfigs.value.map((config, configIndex) => {
      if (configIndex !== index) return config
      const nextConfig = { ...config, [field]: value }
      if (field === 'displaySize') nextConfig.cardWidth = 0

      if (field === 'kind') {
        const nextKind = String(value || 'NONE')
        nextConfig.kind = nextKind
        nextConfig.layoutH = aggregateDefaultWidgetHeight

        if (nextKind === 'MONTHLY_CUMULATIVE_CHART') {
          nextConfig.layoutW = Math.min(4, Math.max(2, normalizeAggregateGridSpan(nextConfig.layoutW, 2, 4)))
          nextConfig.layoutX = normalizeAggregateGridPosition(nextConfig.layoutX, 1, getAggregateMaxColumnForWidth(nextConfig.layoutW))
          nextConfig.amountType = 'NET'
          nextConfig.paymentMethodId = ''
          nextConfig.showIncomeCumulative = true
          nextConfig.showExpenseCumulative = true
          nextConfig.comparePreviousPeriod = false
          return nextConfig
        }

        nextConfig.layoutW = aggregateDefaultWidgetWidth
        nextConfig.layoutX = normalizeAggregateGridPosition(nextConfig.layoutX, 1, getAggregateMaxColumnForWidth(nextConfig.layoutW))

        if (nextKind === 'PAYMENT_METHOD') {
          nextConfig.paymentMethodId = nextConfig.paymentMethodId || (props.paymentMethods[0] ? String(props.paymentMethods[0].id) : '')
          return nextConfig
        }

        nextConfig.paymentMethodId = ''

        if (nextKind === 'MONTHLY_GOAL') {
          nextConfig.period = 'MONTH'
          nextConfig.amountType = 'EXPENSE'
          return nextConfig
        }

        if (nextKind === 'NONE') {
          nextConfig.period = 'MONTH'
          nextConfig.amountType = 'EXPENSE'
          nextConfig.monthlyExpenseTarget = 0
          nextConfig.singleExpenseLimit = 0
          nextConfig.showIncomeCumulative = true
          nextConfig.showExpenseCumulative = true
          nextConfig.comparePreviousPeriod = false
        }
      }

      return nextConfig
    }),
  )
}

function updateAggregateWidgetSize(index, value) {
  const currentConfig = aggregateWidgetDraftConfigs.value[index] ?? {}
  const size = parseAggregateWidgetSize(value, currentConfig)
  updateAggregateWidgetLayout(index, {
    layoutW: size.width,
    cardWidth: 0,
    layoutH: size.height,
    layoutX: Math.min(normalizeAggregateGridPosition(currentConfig.layoutX, 1, getAggregateMaxColumnForWidth(size.width)), getAggregateMaxColumnForWidth(size.width)),
    layoutY: Math.min(normalizeAggregateGridPosition(currentConfig.layoutY, 1, getAggregateMaxRowForHeight(size.height)), getAggregateMaxRowForHeight(size.height)),
  })
}

function updateAggregateWidgetLayout(index, patch) {
  if (personalizationSaving.value || personalizationLoading.value) return
  aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(
    aggregateWidgetDraftConfigs.value.map((config, configIndex) => (
      configIndex === index ? { ...config, ...patch } : config
    )),
  )
}

function moveAggregateWidget(index, direction) {
  const configs = normalizeAggregateConfigs(aggregateWidgetDraftConfigs.value).slice(0, aggregateWidgetMaxCount)
  const nextIndex = index + direction
  if (index < 0 || nextIndex < 0 || index >= configs.length || nextIndex >= configs.length) return

  const nextConfigs = configs.slice()
  const currentConfig = nextConfigs[index]
  nextConfigs[index] = nextConfigs[nextIndex]
  nextConfigs[nextIndex] = currentConfig
  const reordered = normalizeAggregateConfigs(
    nextConfigs.map((config, configIndex) => ({
      ...config,
      layoutX: Math.min(configIndex + 1, getAggregateMaxColumnForWidth(config.layoutW)),
      layoutY: 1,
      layoutOrder: configIndex + 1,
    })),
  )
  remapMobileWidgetSettings(configs, reordered)
  aggregateWidgetDraftConfigs.value = reordered
}
function syncAggregateWidgetDraft() {
  aggregateWidgetDraftConfigs.value = normalizeAggregateConfigs(props.aggregateWidgetConfigs)
}

function serializeAggregateWidgetConfigs(configs) {
  return normalizeAggregateConfigs(configs).slice(0, aggregateWidgetMaxCount).map(({ kind, period, paymentMethodId, amountType, monthlyExpenseTarget, singleExpenseLimit, showIncomeCumulative, showExpenseCumulative, comparePreviousPeriod, chartMaxAmount, textSize, textColor, layoutX, layoutY, layoutW, title, hidden, displaySize, cardWidth, cardHeight, showPeriod, showDetails, cardColumns, cardRows }, configIndex) => {
    const normalizedWidth = kind === 'MONTHLY_CUMULATIVE_CHART'
      ? Math.min(4, Math.max(2, normalizeAggregateGridSpan(layoutW, 2, 4)))
      : aggregateDefaultWidgetWidth
    const normalizedHeight = aggregateDefaultWidgetHeight
    const normalizedPeriod = isAggregatePeriodEditable(kind) ? period : 'MONTH'
    const normalizedAmountType = isAggregateAmountTypeEditable(kind)
      ? amountType
      : (kind === 'MONTHLY_CUMULATIVE_CHART' ? 'NET' : 'EXPENSE')
    return {
      kind,
      title, hidden, displaySize,
      cardWidth, cardHeight, showPeriod, showDetails, cardColumns, cardRows,
      period: normalizedPeriod,
      paymentMethodId: kind === 'PAYMENT_METHOD' && paymentMethodId ? Number(paymentMethodId) : null,
      amountType: normalizedAmountType,
      monthlyExpenseTarget: kind === 'MONTHLY_GOAL' ? normalizeAggregateTargetAmount(monthlyExpenseTarget) : 0,
      singleExpenseLimit: kind === 'MONTHLY_GOAL' ? normalizeAggregateTargetAmount(singleExpenseLimit) : 0,
      showIncomeCumulative: kind === 'MONTHLY_CUMULATIVE_CHART' ? Boolean(showIncomeCumulative) : true,
      showExpenseCumulative: kind === 'MONTHLY_CUMULATIVE_CHART' ? Boolean(showExpenseCumulative) : true,
      comparePreviousPeriod: kind === 'MONTHLY_CUMULATIVE_CHART' ? Boolean(comparePreviousPeriod) : false,
      chartMaxAmount: kind === 'MONTHLY_CUMULATIVE_CHART' ? normalizeAggregateChartMaxAmount(chartMaxAmount) : 0,
      textSize: normalizeAggregateTextSize(textSize),
      textColor: normalizeAggregateTextColor(textColor),
      layoutX: normalizeAggregateGridPosition(layoutX, 1, getAggregateMaxColumnForWidth(normalizedWidth)),
      layoutY: normalizeAggregateGridPosition(layoutY, 1, getAggregateMaxRowForHeight(normalizedHeight)),
      layoutW: normalizedWidth,
      layoutH: normalizedHeight,
      layoutOrder: configIndex + 1,
    }
  })
}



async function restoreAggregatePanel() {
  if (isAggregatePanelEnabled.value) {
    return
  }

  await openPersonalization('dashboard')
  isAggregatePanelEnabled.value = true
  await nextTick()
  await waitForLayoutFrame()
  await scrollToPanelElement(aggregatePanelRef.value)
}

function getAggregateRange(period) {
  const anchorMonthPrefix = String(props.anchorDate || '').slice(0, 7)
  const selectedMonthPrefix = String(selectedDate.value || '').slice(0, 7)
  const baseDate = selectedMonthPrefix === anchorMonthPrefix
    ? (selectedDate.value || props.anchorDate)
    : props.anchorDate

  const range = resolveRange(baseDate, period, props.anchorDate, props.anchorDate)

  if (!anchorMonthPrefix) {
    return range
  }

  const monthStart = `${anchorMonthPrefix}-01`
  const monthEnd = resolveRange(props.anchorDate, 'MONTH', props.anchorDate, props.anchorDate).to

  if (period !== 'WEEK' && period !== 'DAY') {
    return range
  }

  const from = range.from < monthStart ? monthStart : range.from
  const to = range.to > monthEnd ? monthEnd : range.to

  return {
    ...range,
    from,
    to,
  }
}

function shiftIsoDate(value, dayOffset) {
  const parts = String(value || '').split('-').map((part) => Number(part))
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return value
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + dayOffset)).toISOString().slice(0, 10)
}

function listDateRange(from, to, maxDays = 370) {
  const dates = []
  let cursor = from
  while (/^\d{4}-\d{2}-\d{2}$/.test(cursor) && cursor <= to && dates.length < maxDays) {
    dates.push(cursor)
    cursor = shiftIsoDate(cursor, 1)
  }
  return dates
}

const aggregateChartDetailCard = ref(null)
const aggregateChartSelectedPoint = ref(null)
const aggregateChartHoveredPoint = ref(null)
const aggregateChartActivePoint = computed(() => aggregateChartSelectedPoint.value || aggregateChartHoveredPoint.value)
const aggregateChartMaxAmountDraft = ref('')

const aggregateChartSelectedExpenseEntries = computed(() => {
  const point = aggregateChartSelectedPoint.value
  const chart = aggregateChartDetailCard.value?.chart
  if (!point || !chart) return []
  const sourceEntries = point.comparisonScope === 'previous' ? chart.previousEntries : chart.currentEntries
  return (Array.isArray(sourceEntries) ? sourceEntries : [])
    .filter((entry) => (
      entry?.entryDate === point.date
      && entry?.entryType !== 'INCOME'
      && Number(summarizeEntries([entry]).expense || 0) > 0
    ))
    .slice()
    .sort((left, right) => String(left.entryTime || '99:99').localeCompare(String(right.entryTime || '99:99')))
})

const AGGREGATE_CHART_WIDTH = 448
const AGGREGATE_CHART_HEIGHT = 200
const AGGREGATE_CHART_HORIZONTAL_PADDING = 28
const AGGREGATE_CHART_RIGHT_PADDING = 10
const AGGREGATE_CHART_TOP_PADDING = 16
const AGGREGATE_CHART_BOTTOM_PADDING = 30
const AGGREGATE_CHART_BASELINE_Y = AGGREGATE_CHART_HEIGHT - AGGREGATE_CHART_BOTTOM_PADDING
const AGGREGATE_CHART_AXIS_END_X = AGGREGATE_CHART_WIDTH - AGGREGATE_CHART_RIGHT_PADDING
const AGGREGATE_CHART_VALUE_LABEL_MIN_X = AGGREGATE_CHART_HORIZONTAL_PADDING + 14
const AGGREGATE_CHART_VALUE_LABEL_MAX_X = AGGREGATE_CHART_WIDTH - AGGREGATE_CHART_HORIZONTAL_PADDING
const AGGREGATE_CHART_TIME_LABEL_X = AGGREGATE_CHART_WIDTH - 34
const AGGREGATE_CHART_TIME_LABEL_Y = AGGREGATE_CHART_HEIGHT - 6

function aggregateChartDrawableWidth() {
  return AGGREGATE_CHART_AXIS_END_X - AGGREGATE_CHART_HORIZONTAL_PADDING
}

function aggregateChartDrawableHeight() {
  return AGGREGATE_CHART_HEIGHT - AGGREGATE_CHART_TOP_PADDING - AGGREGATE_CHART_BOTTOM_PADDING
}

function chartXForIndex(index, total) {
  const drawableWidth = aggregateChartDrawableWidth()
  return total <= 1 ? AGGREGATE_CHART_HORIZONTAL_PADDING + (drawableWidth / 2) : AGGREGATE_CHART_HORIZONTAL_PADDING + (drawableWidth * index) / (total - 1)
}

function chartYForAmount(amount, maxAmount) {
  const safeMax = Math.max(1, maxAmount)
  const drawableHeight = aggregateChartDrawableHeight()
  const ratio = Math.min(1, Math.max(0, (Number(amount) || 0) / safeMax))
  return AGGREGATE_CHART_TOP_PADDING + drawableHeight - ratio * drawableHeight
}

function aggregateChartDataMax(items, showIncome, showExpense) {
  const list = Array.isArray(items) ? items : []
  const values = list.map((item) => Math.max(
    showIncome ? Number(item.income || 0) : 0,
    showExpense ? Number(item.expense || 0) : 0,
  ))
  return Math.max(0, ...values)
}

function roundAggregateChartAxisMax(value) {
  const safeValue = Math.max(1, Number(value) || 0)
  const magnitude = 10 ** Math.floor(Math.log10(safeValue))
  const normalized = safeValue / magnitude
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9, 10]
  const step = steps.find((candidate) => normalized <= candidate) || 10
  return Math.max(1, Math.ceil(step * magnitude))
}

function resolveAggregateChartMaxAmount(currentItems, previousItems, options = {}) {
  const currentMax = aggregateChartDataMax(currentItems, options.showIncome, options.showExpense)
  const previousMax = aggregateChartDataMax(previousItems, options.showIncome, options.showExpense)
  const requestedMax = normalizeAggregateChartMaxAmount(options.chartMaxAmount)
  const visibleDataMax = Math.max(currentMax, previousMax)
  if (requestedMax > 0) {
    return visibleDataMax > requestedMax
      ? roundAggregateChartAxisMax(visibleDataMax * 1.05)
      : requestedMax
  }

  return roundAggregateChartAxisMax(visibleDataMax * 1.05)
}

function aggregateChartGridY(ratio) {
  const safeRatio = Math.min(1, Math.max(0, Number(ratio) || 0))
  return Number((AGGREGATE_CHART_TOP_PADDING + aggregateChartDrawableHeight() * (1 - safeRatio)).toFixed(1))
}

function buildChartPointItems(dailyItems, key, maxAmount, seriesLabel, periodLabel = '', xDomainDates = dailyItems.chartDomainDates || dailyItems) {
  const domain = Array.isArray(xDomainDates) && xDomainDates.length ? xDomainDates : dailyItems
  const domainIndexByDate = new Map(domain.map((date, index) => [date, index]))
  return dailyItems.map((item, index) => {
    const amount = Number(item[key]) || 0
    const previousAmount = index > 0 ? Number(dailyItems[index - 1]?.[key]) || 0 : 0
    const domainIndex = domainIndexByDate.get(item.date) ?? index
    const x = chartXForIndex(domainIndex, domain.length)
    const y = chartYForAmount(amount, maxAmount)
    return { key: `${periodLabel || 'current'}-${item.date}-${key}`, date: item.date, xLabel: item.date.slice(5).replace('-', '/'), day: Number(item.date.slice(-2)), series: key, seriesLabel, amount, dailyAmount: amount - previousAmount, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
  })
}

function buildChartPoints(pointItems) {
  return pointItems.map((item) => `${item.x.toFixed(1)},${item.y.toFixed(1)}`).join(' ')
}

function buildChartAreaPoints(pointItems) {
  if (!pointItems.length) return ''
  const baseline = AGGREGATE_CHART_BASELINE_Y
  const first = pointItems[0]
  const last = pointItems[pointItems.length - 1]
  return [`${first.x.toFixed(1)},${baseline.toFixed(1)}`, ...pointItems.map((item) => `${item.x.toFixed(1)},${item.y.toFixed(1)}`), `${last.x.toFixed(1)},${baseline.toFixed(1)}`].join(' ')
}

function chartTickLabel(date, period) {
  const month = Number(date.slice(5, 7))
  const day = Number(date.slice(8, 10))
  if (period === 'YEAR') return `${month}월`
  if (period === 'QUARTER' || period === 'MONTH') return `${month}/${String(day).padStart(2, '0')}`
  if (period === 'WEEK') return `${day}일`
  return date.slice(5).replace('-', '/')
}

function estimateAggregateChartTextWidth(text, fontSize = 7.4) {
  return Math.max(12, String(text || '').length * fontSize * 0.56 + 6)
}

function resolveAggregateChartDateTickCollisions(ticks) {
  const list = Array.isArray(ticks) ? ticks : []
  const visible = []
  const lastKey = list.at(-1)?.key
  list.forEach((tick) => {
    const previous = visible.at(-1)
    if (!previous) {
      visible.push(tick)
      return
    }

    const requiredGap = (estimateAggregateChartTextWidth(previous.label, 7) + estimateAggregateChartTextWidth(tick.label, 7)) / 2 + 6
    if (tick.x - previous.x >= requiredGap) {
      visible.push(tick)
      return
    }

    if (tick.key === lastKey && visible.length > 1) {
      visible.pop()
      visible.push(tick)
    }
  })
  return visible
}

function buildChartDateTicks(dailyItems, period) {
  if (!dailyItems.length) return []
  const indexes = []
  if (period === 'YEAR') {
    const seenMonths = new Set()
    dailyItems.forEach((item, index) => {
      const monthKey = item.date.slice(0, 7)
      if (!seenMonths.has(monthKey)) { seenMonths.add(monthKey); indexes.push(index) }
    })
  } else if (period === 'QUARTER') {
    for (let index = 0; index < dailyItems.length; index += 14) indexes.push(index)
  } else if (period === 'MONTH') {
    for (let index = 0; index < dailyItems.length; index += 7) indexes.push(index)
  } else if (period === 'WEEK') {
    dailyItems.forEach((_, index) => indexes.push(index))
  } else {
    indexes.push(0)
  }
  indexes.push(dailyItems.length - 1)
  const ticks = Array.from(new Set(indexes)).filter((index) => index >= 0 && index < dailyItems.length).map((index) => {
    const item = dailyItems[index]
    return { key: item.date, label: chartTickLabel(item.date, period), x: Number(chartXForIndex(index, dailyItems.length).toFixed(1)) }
  })
  return resolveAggregateChartDateTickCollisions(ticks)
}

function buildChartAmountTicks(maxAmount) {
  const safeMax = Math.max(1, Number(maxAmount) || 0)
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const value = Math.round(safeMax * ratio)
    const y = chartYForAmount(value, safeMax)
    return { key: `${ratio}-${value}`, label: ratio === 0 ? '0' : formatCompactNumber(value), value, y: Number(y.toFixed(1)), labelY: Number(Math.max(10, y - 2).toFixed(1)) }
  })
}

function visibleAggregateChartPoints(card) {
  if (!card?.chart) return []
  const points = []
  if (card.config.showIncomeCumulative) points.push(...(card.chart.incomePointItems || []))
  if (card.config.showExpenseCumulative) points.push(...(card.chart.expensePointItems || []))
  if (card.config.comparePreviousPeriod) {
    if (card.config.showIncomeCumulative) points.push(...(card.chart.previousIncomePointItems || []))
    if (card.config.showExpenseCumulative) points.push(...(card.chart.previousExpensePointItems || []))
  }
  return points
}

function openAggregateChartDetail(card) {
  if (!card?.chart) return
  aggregateChartDetailCard.value = card
  const configuredMaxAmount = normalizeAggregateChartMaxAmount(card.config.chartMaxAmount)
  aggregateChartMaxAmountDraft.value = configuredMaxAmount > 0 ? String(configuredMaxAmount) : ''
  aggregateChartSelectedPoint.value = null
  aggregateChartHoveredPoint.value = null
}

function closeAggregateChartDetail() {
  aggregateChartDetailCard.value = null
  aggregateChartSelectedPoint.value = null
  aggregateChartHoveredPoint.value = null
  aggregateChartMaxAmountDraft.value = ''
}

async function applyAggregateChartMaxAmount() {
  const detailCard = aggregateChartDetailCard.value
  if (!detailCard?.chart) return
  const nextAmount = normalizeAggregateChartMaxAmount(aggregateChartMaxAmountDraft.value)
  closeAggregateChartDetail()
  await openPersonalization('widgets')
  personalizationSelectedIndex.value = detailCard.index
  updateAggregateWidget(detailCard.index, 'chartMaxAmount', nextAmount)
}

function selectAggregateChartPoint(point) {
  aggregateChartSelectedPoint.value = point || null
  aggregateChartHoveredPoint.value = null
}

function resolveAggregateChartNearestPoint(event, card) {
  const points = visibleAggregateChartPoints(card)
  if (!points.length || !event?.currentTarget) return null
  const rect = event.currentTarget.getBoundingClientRect()
  const clientX = Number(event.clientX)
  if (!rect.width || !Number.isFinite(clientX)) return null
  const x = clamp(((clientX - rect.left) / rect.width) * AGGREGATE_CHART_WIDTH, 0, AGGREGATE_CHART_WIDTH)
  return points.reduce((best, point) => (!best || Math.abs(point.x - x) < Math.abs(best.x - x) ? point : best), null)
}

function selectAggregateChartNearestPoint(event, card, pin = false) {
  const nearest = resolveAggregateChartNearestPoint(event, card)
  if (!nearest) return
  if (pin) {
    selectAggregateChartPoint(nearest)
    return
  }
  if (!aggregateChartSelectedPoint.value) {
    aggregateChartHoveredPoint.value = nearest
  }
}

function clearAggregateChartHover() {
  aggregateChartHoveredPoint.value = null
}

function summarizeEntriesByDate(entries, dateItems) {
  const entriesByDate = entries.reduce((map, entry) => {
    const date = entry.entryDate
    if (!map.has(date)) map.set(date, [])
    map.get(date).push(entry)
    return map
  }, new Map())
  let cumulativeIncome = 0
  let cumulativeExpense = 0
  return dateItems.map((date) => {
    const dailyOverview = summarizeEntries(entriesByDate.get(date) || [])
    cumulativeIncome += Number(dailyOverview.income || 0)
    cumulativeExpense += Number(dailyOverview.expense || 0)
    return { date, income: cumulativeIncome, expense: cumulativeExpense }
  })
}

function buildChartHeadline(showIncome, showExpense, incomeTotal, expenseTotal) {
  if (showIncome && !showExpense) return { amount: incomeTotal, caption: `수입 누적 ${props.formatCurrency(incomeTotal)}` }
  if (!showIncome && showExpense) return { amount: expenseTotal, caption: `지출 누적 ${props.formatCurrency(expenseTotal)}` }
  return { amount: expenseTotal, caption: `수입 ${props.formatCurrency(incomeTotal)} · 지출 ${props.formatCurrency(expenseTotal)}` }
}

function aggregateChartComparisonLabel(period) {
  if (period === 'YEAR') return '전년'
  if (period === 'QUARTER') return '직전 분기'
  if (period === 'MONTH') return '전월'
  if (period === 'WEEK') return '전주'
  return '이전 기간'
}

function sampleAggregateChartPointItems(items, maxPoints = 12) {
  const list = Array.isArray(items) ? items : []
  if (list.length <= maxPoints) return list
  const safeMax = Math.max(2, maxPoints)
  const selected = []
  const seen = new Set()
  for (let index = 0; index < safeMax; index += 1) {
    const sourceIndex = Math.round(index * (list.length - 1) / (safeMax - 1))
    if (!seen.has(sourceIndex) && list[sourceIndex]) {
      seen.add(sourceIndex)
      selected.push(list[sourceIndex])
    }
  }
  return selected
}

function getAggregateChartPreviewLabelCount(card) {
  const width = normalizeAggregateGridSpan(card?.config?.layoutW, 2, 4)
  if (width <= 2) return 2
  if (width === 3) return 3
  return 4
}

function sampleAggregateChartLabelPointItems(items, maxPoints = 8) {
  const sampled = sampleAggregateChartPointItems(items, maxPoints)
  if (sampled.length <= 1) return sampled
  const selected = []
  sampled.forEach((point, index) => {
    const previous = selected.at(-1)
    const isLast = index === sampled.length - 1
    if (!previous || previous.amount !== point.amount || isLast) {
      selected.push(point)
    }
  })
  return selected
}

function buildAggregateChartLabelItems(card, mode = 'detail') {
  const chart = card?.chart
  if (!chart) return []
  const isPreview = mode === 'preview'
  const maxPoints = isPreview ? getAggregateChartPreviewLabelCount(card) : 8
  const candidates = []
  const addCandidates = (items, seriesClass, amountFormatter, yOffset) => {
    sampleAggregateChartLabelPointItems(items, maxPoints).forEach((point) => {
      if (!isPreview && aggregateChartActivePoint.value?.key === point.key) return
      const text = amountFormatter(point.amount)
      candidates.push({
        key: `${mode}-${seriesClass}-${point.key}`,
        point,
        seriesClass,
        text,
        x: point.x,
        y: point.y + yOffset,
      })
    })
  }

  if (isPreview) {
    if (card.config.showIncomeCumulative) {
      addCandidates(card.chart.incomePointItems, 'income', (amount) => formatAggregateChartPreviewNumber(amount, card), -9)
    }
    if (card.config.showExpenseCumulative) {
      addCandidates(card.chart.expensePointItems, 'expense', (amount) => formatAggregateChartPreviewNumber(amount, card), 11)
    }
  } else {
    if (card.config.comparePreviousPeriod && card.config.showExpenseCumulative) {
      addCandidates(card.chart.previousExpensePointItems, 'previous', (amount) => formatCompactNumber(amount), -9)
    }
    if (card.config.showExpenseCumulative) {
      addCandidates(card.chart.expensePointItems, 'current', (amount) => formatCompactNumber(amount), 11)
    }
  }

  const fontSize = isPreview ? 10 : 7.4
  const minX = AGGREGATE_CHART_VALUE_LABEL_MIN_X
  const maxX = AGGREGATE_CHART_VALUE_LABEL_MAX_X
  const minY = AGGREGATE_CHART_TOP_PADDING + 6
  const maxY = AGGREGATE_CHART_BASELINE_Y - 6
  const placed = []
  const yOffsets = [0, -12, 12, -24, 24, -36, 36]
  candidates.sort((left, right) => left.x - right.x || left.y - right.y || left.key.localeCompare(right.key))

  return candidates.flatMap((candidate) => {
    const width = estimateAggregateChartTextWidth(candidate.text, fontSize)
    const x = clamp(candidate.x, minX, maxX)
    for (const offset of yOffsets) {
      const y = clamp(candidate.y + offset, minY, maxY)
      const rect = {
        left: x - width / 2 - 3,
        right: x + width / 2 + 3,
        top: y - 5,
        bottom: y + 5,
      }
      const overlaps = placed.some((previous) => (
        rect.left < previous.right
        && rect.right > previous.left
        && rect.top < previous.bottom
        && rect.bottom > previous.top
      ))
      if (!overlaps) {
        placed.push(rect)
        return [{ ...candidate, x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }]
      }
    }
    return []
  })
}

function resolveAggregateChartVisibleRange(range, today = todayIso) {
  if (!range?.from || !range?.to || today < range.from || today >= range.to) return range
  return { ...range, to: today }
}

function aggregateChartCrosshairLabel(point) {
  if (!point) {
    return {
      x: 0,
      y: 0,
      anchor: 'start',
      text: '',
      backgroundX: 0,
      backgroundY: 0,
      backgroundWidth: 0,
      backgroundHeight: 0,
    }
  }
  const text = `${point.xLabel} / ${formatCompactNumber(point.amount)}`
  const textWidth = estimateAggregateChartTextWidth(text, 7.8)
  const horizontalPadding = 5
  const backgroundHeight = 16
  const backgroundWidth = textWidth + (horizontalPadding * 2)
  const alignEnd = point.x >= AGGREGATE_CHART_WIDTH * 0.7
  const backgroundLeft = clamp(
    alignEnd
      ? point.x - 8 - textWidth - horizontalPadding
      : point.x + 8 - horizontalPadding,
    AGGREGATE_CHART_HORIZONTAL_PADDING + 2,
    AGGREGATE_CHART_AXIS_END_X - backgroundWidth - 2,
  )
  const x = alignEnd
    ? backgroundLeft + backgroundWidth - horizontalPadding
    : backgroundLeft + horizontalPadding
  const y = Number(clamp(point.y - 8, AGGREGATE_CHART_TOP_PADDING + 10, AGGREGATE_CHART_BASELINE_Y - 8).toFixed(1))
  return {
    x: Number(x.toFixed(1)),
    y,
    anchor: alignEnd ? 'end' : 'start',
    text,
    backgroundX: Number(backgroundLeft.toFixed(1)),
    backgroundY: Number((y - (backgroundHeight / 2)).toFixed(1)),
    backgroundWidth: Number(backgroundWidth.toFixed(1)),
    backgroundHeight,
  }
}

function formatAggregateChartCompactAmount(value) {
  const amount = Number(value || 0)
  const absoluteAmount = Math.abs(amount)
  const sign = amount < 0 ? '-' : ''
  if (absoluteAmount >= 10000) {
    const maximumFractionDigits = absoluteAmount >= 1000000 ? 0 : 1
    return `${sign}${new Intl.NumberFormat('ko-KR', { maximumFractionDigits }).format(absoluteAmount / 10000)}만`
  }
  return `${sign}${formatCompactNumber(absoluteAmount)}`
}

function formatAggregateChartHeadline(value, card) {
  const width = normalizeAggregateGridSpan(card?.config?.layoutW, 2, 4)
  return width <= 2 ? `₩${formatAggregateChartCompactAmount(value)}` : props.formatCurrency(value)
}

function formatAggregateChartPreviewNumber(value, card) {
  const width = normalizeAggregateGridSpan(card?.config?.layoutW, 2, 4)
  return width <= 3 ? formatAggregateChartCompactAmount(value) : formatCompactNumber(value)
}

function buildMonthlyCumulativeChartData(entries, range, overview, options = {}) {
  const period = options.period || 'MONTH'
  const showIncome = options.showIncome !== false
  const showExpense = options.showExpense !== false
  const currentDomainDates = listDateRange(range.from, range.to, period === 'YEAR' ? 370 : 120)
  const visibleRange = resolveAggregateChartVisibleRange(range)
  const currentDates = listDateRange(visibleRange.from, visibleRange.to, period === 'YEAR' ? 370 : 120)
  const currentItems = summarizeEntriesByDate(entries, currentDates)
  currentItems.chartDomainDates = currentDomainDates
  const previousDates = options.previousRange ? listDateRange(options.previousRange.from, options.previousRange.to, period === 'YEAR' ? 370 : 120) : []
  const previousItems = options.previousEntries ? summarizeEntriesByDate(options.previousEntries, previousDates) : []
  previousItems.chartDomainDates = previousDates
  const incomeTotal = currentItems.at(-1)?.income || 0
  const expenseTotal = currentItems.at(-1)?.expense || 0
  const currentDataMax = aggregateChartDataMax(currentItems, showIncome, showExpense)
  const comparisonItems = options.comparePreviousPeriod || currentDataMax <= 0 ? previousItems : []
  const targetAmount = normalizeAggregateChartMaxAmount(options.chartMaxAmount)
  const scaleMaxAmount = resolveAggregateChartMaxAmount(currentItems, comparisonItems, {
    showIncome,
    showExpense,
    chartMaxAmount: targetAmount,
  })
  const axisMaxAmount = scaleMaxAmount
  const visibleDataMax = Math.max(
    currentDataMax,
    aggregateChartDataMax(comparisonItems, showIncome, showExpense),
  )
  const comparisonLabel = aggregateChartComparisonLabel(period)
  const previousIncomeTotal = previousItems.at(-1)?.income || 0
  const previousExpenseTotal = previousItems.at(-1)?.expense || 0
  const previousSummaryAmount = showExpense ? previousExpenseTotal : previousIncomeTotal
  const previousSummaryLabel = comparisonLabel + ' ' + (showExpense ? '\uC9C0\uCD9C' : '\uC218\uC785')
  const incomePointItems = buildChartPointItems(currentItems, 'income', scaleMaxAmount, '현재 수입')
    .map((point) => ({ ...point, seriesLabel: '현재 수입', comparisonLabel: '현재', comparisonScope: 'current' }))
  const expensePointItems = buildChartPointItems(currentItems, 'expense', scaleMaxAmount, '현재 지출')
    .map((point) => ({ ...point, seriesLabel: '현재 지출', comparisonLabel: '현재', comparisonScope: 'current' }))
  const previousIncomePointItems = buildChartPointItems(previousItems, 'income', scaleMaxAmount, `${comparisonLabel} 수입`, 'previous')
    .map((point) => ({ ...point, seriesLabel: `${comparisonLabel} 수입`, comparisonLabel, comparisonScope: 'previous' }))
  const previousExpensePointItems = buildChartPointItems(previousItems, 'expense', scaleMaxAmount, `${comparisonLabel} 지출`, 'previous')
    .map((point) => ({ ...point, seriesLabel: `${comparisonLabel} 지출`, comparisonLabel, comparisonScope: 'previous' }))
  const headline = buildChartHeadline(showIncome, showExpense, incomeTotal, expenseTotal)
  return {
    rangeLabel: `${visibleRange.from.slice(5).replace('-', '/')} ~ ${visibleRange.to.slice(5).replace('-', '/')}`,
    previousRangeLabel: options.previousRange ? `${options.previousRange.from.slice(5).replace('-', '/')} ~ ${options.previousRange.to.slice(5).replace('-', '/')}` : '',
    hasEntries: entries.some((entry) => currentDates.includes(entry.entryDate)),
    incomeTotal,
    expenseTotal,
    previousIncomeTotal,
    previousExpenseTotal,
    previousSummaryAmount,
    previousSummaryLabel,
    maxAmount: axisMaxAmount,
    targetLineY: targetAmount > 0 && visibleDataMax > targetAmount
      ? Number(chartYForAmount(targetAmount, scaleMaxAmount).toFixed(1))
      : null,
    incomePointItems,
    expensePointItems,
    previousIncomePointItems,
    previousExpensePointItems,
    incomePoints: buildChartPoints(incomePointItems),
    expensePoints: buildChartPoints(expensePointItems),
    previousIncomePoints: buildChartPoints(previousIncomePointItems),
    previousExpensePoints: buildChartPoints(previousExpensePointItems),
    incomeAreaPoints: buildChartAreaPoints(incomePointItems),
    expenseAreaPoints: buildChartAreaPoints(expensePointItems),
    dateTicks: buildChartDateTicks(currentDomainDates.map((date) => ({ date })), period),
    amountTicks: buildChartAmountTicks(axisMaxAmount),
    maxAmountLabel: formatCompactNumber(axisMaxAmount),
    netTotal: incomeTotal - expenseTotal,
    headlineAmount: headline.amount,
    headlineCaption: headline.caption,
    comparePreviousPeriod: Boolean(options.comparePreviousPeriod),
    comparisonLabel,
    currentEntries: entries,
    previousEntries: options.previousEntries || [],
  }
}
function buildMonthlyGoalData(config, entries, overview) {
  const target = normalizeAggregateTargetAmount(config.monthlyExpenseTarget)
  const singleLimit = normalizeAggregateTargetAmount(config.singleExpenseLimit)
  const expense = Number(overview.expense || 0)
  const progress = target > 0 ? Math.round((expense / target) * 100) : 0
  const remaining = target - expense
  const overLimitCount = singleLimit > 0
    ? entries.reduce((count, entry) => count + (Number(summarizeEntries([entry]).expense || 0) >= singleLimit ? 1 : 0), 0)
    : 0
  return {
    target,
    singleLimit,
    expense,
    progress,
    progressWidth: target > 0 ? Math.min(100, Math.max(0, progress)) : 0,
    remaining,
    remainingAbs: Math.abs(remaining),
    remainingState: remaining >= 0 ? 'remaining' : 'over',
    overLimitCount,
  }
}

function buildAggregateCard(config, index) {
  if (config.kind === 'NONE') {
    return { id: config.id || ('aggregate-' + (index + 1)), index, config, title: '사용 안 함', periodLabel: '', totalAmount: 0, overview: summarizeEntries([]), chart: null, goal: null }
  }

  const aggregateRangePeriod = config.kind === 'MONTHLY_GOAL' ? 'MONTH' : config.period
  const range = getAggregateRange(aggregateRangePeriod)
  const aggregateSourceEntries = Array.isArray(props.aggregateEntries) ? props.aggregateEntries : []
  const rangeEntries = aggregateSourceEntries.filter((entry) => entry.entryDate >= range.from && entry.entryDate <= range.to)
  const filteredEntries = config.kind === 'PAYMENT_METHOD'
    ? (config.paymentMethodId ? rangeEntries.filter((entry) => String(entry.paymentMethodId) === String(config.paymentMethodId)) : [])
    : rangeEntries
  const overview = summarizeEntries(filteredEntries)

  if (config.kind === 'MONTHLY_CUMULATIVE_CHART') {
    const chartOverview = summarizeEntries(rangeEntries)
    const previousRange = shiftRange(props.anchorDate, config.period, props.anchorDate, props.anchorDate, 1)
    const previousEntries = previousRange
      ? aggregateSourceEntries.filter((entry) => entry.entryDate >= previousRange.from && entry.entryDate <= previousRange.to)
      : []
    const chart = buildMonthlyCumulativeChartData(rangeEntries, range, chartOverview, {
      period: config.period,
      showIncome: config.showIncomeCumulative,
      showExpense: config.showExpenseCumulative,
      comparePreviousPeriod: config.comparePreviousPeriod,
      chartMaxAmount: config.chartMaxAmount,
      previousRange,
      previousEntries,
    })
    const chartPeriodLabel = aggregateWidgetPeriods.find((item) => item.value === config.period)?.label || '이번 달'
    return { id: config.id || ('aggregate-' + (index + 1)), index, config, title: `${chartPeriodLabel} 누적 그래프`, periodLabel: chartPeriodLabel, totalAmount: chart.headlineAmount, overview: chartOverview, chart, goal: null }
  }
  if (config.kind === 'MONTHLY_GOAL') {
    const monthOverview = summarizeEntries(rangeEntries)
    const goal = buildMonthlyGoalData(config, rangeEntries, monthOverview)
    return { id: config.id || ('aggregate-' + (index + 1)), index, config, title: '이번달 지출 목표', periodLabel: '이번 달', totalAmount: goal.expense, overview: monthOverview, chart: null, goal }
  }

  const totalAmount = config.amountType === 'INCOME' ? Number(overview.income) : config.amountType === 'EXPENSE' ? Number(overview.expense) : Number(overview.income) + Number(overview.expense)
  const paymentMethodName = props.paymentMethods.find((item) => String(item.id) === String(config.paymentMethodId))?.name || '결제수단'
  const periodLabel = aggregateWidgetPeriods.find((item) => item.value === config.period)?.label || '이번 달'
  const amountTypeLabel = aggregateWidgetAmountTypes.find((item) => item.value === config.amountType)?.label || '전체'
  const title = config.kind === 'PAYMENT_METHOD'
    ? (periodLabel + ' ' + paymentMethodName + ' ' + amountTypeLabel + ' 합계')
    : (config.amountType === 'NET' ? (periodLabel + ' 총 합계') : (periodLabel + ' 총 ' + amountTypeLabel + ' 합계'))

  return { id: config.id || ('aggregate-' + (index + 1)), index, config, title, periodLabel, totalAmount, overview, chart: null, goal: null }
}

function stripImportedMemo(value) {
  if (!value) {
    return ''
  }

  return String(value)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('Imported from Excel'))
    .join('\n')
}

function getExpenseRatio(day) {
  const amount = Number(day.summary?.expense ?? 0)
  if (!amount) {
    return 0
  }

  return Math.max(12, Math.round((amount / maxDailyExpense.value) * 100))
}

function formatCompactCurrency(value) {
  const amount = Number(value ?? 0)
  if (!Number.isFinite(amount) || amount === 0) {
    return '0'
  }

  const sign = amount < 0 ? '-' : ''
  const absoluteAmount = Math.abs(amount)
  if (absoluteAmount >= 1000000000) {
    return `${sign}${(absoluteAmount / 1000000000).toFixed(absoluteAmount >= 10000000000 ? 0 : 1).replace(/\.0$/, '')}B`
  }
  if (absoluteAmount >= 1000000) {
    return `${sign}${(absoluteAmount / 1000000).toFixed(absoluteAmount >= 10000000 ? 0 : 1).replace(/\.0$/, '')}M`
  }
  if (absoluteAmount >= 1000) {
    return `${sign}${(absoluteAmount / 1000).toFixed(absoluteAmount >= 10000 ? 0 : 1).replace(/\.0$/, '')}k`
  }

  return `${sign}${absoluteAmount.toLocaleString('ko-KR')}`
}

function updateAnchorMonth(year, month) {
  const safeMonth = `${Math.min(12, Math.max(1, Number(month) || 1))}`.padStart(2, '0')
  emit('change-anchor-month', `${Number(year)}-${safeMonth}-01`)
}

function handleChangeYear(event) {
  updateAnchorMonth(event.target.value, calendarMonth.value)
}

function handleChangeMonth(event) {
  updateAnchorMonth(calendarYear.value, event.target.value)
}

function shiftAnchorYear(offset) {
  updateAnchorMonth(calendarYear.value + Number(offset || 0), calendarMonth.value)
}

function shiftAnchorMonth(offset) {
  const nextDate = new Date(calendarYear.value, calendarMonth.value - 1 + Number(offset || 0), 1)
  updateAnchorMonth(nextDate.getFullYear(), nextDate.getMonth() + 1)
}

function parseIsoDate(value) {
  const parts = String(value || '').split('-').map((part) => Number(part))
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) {
    return null
  }

  const [year, month, day] = parts
  const date = new Date(year, month - 1, day)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null
  }

  return date
}

function shiftEntryDate(offset) {
  const baseDate =
    parseIsoDate(props.entryForm.entryDate) ||
    parseIsoDate(selectedDate.value) ||
    parseIsoDate(props.anchorDate) ||
    new Date()

  baseDate.setDate(baseDate.getDate() + Number(offset || 0))
  const nextDate = clampEntryDate(getLocalIsoDate(baseDate))

  props.entryForm.entryDate = nextDate
  selectedDate.value = nextDate

  if (nextDate.slice(0, 7) !== String(props.anchorDate || '').slice(0, 7)) {
    emit('change-anchor-month', nextDate)
  }
}

function setEntryDateToToday() {
  const nextDate = clampEntryDate(getLocalIsoDate(new Date()))

  props.entryForm.entryDate = nextDate
  selectedDate.value = nextDate

  if (nextDate.slice(0, 7) !== String(props.anchorDate || '').slice(0, 7)) {
    emit('change-anchor-month', nextDate)
  }
}

function waitForLayoutFrame() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(resolve)
    })
  })
}

async function scrollToPanelElement(element) {
  const targetElement = resolveElementRef(element)
  if (!targetElement) {
    return
  }

  await nextTick()
  await waitForLayoutFrame()

  const targetTop = targetElement.getBoundingClientRect().top + window.scrollY - 18
  window.scrollTo({
    top: Math.max(0, targetTop),
    behavior: 'smooth',
  })

  if (typeof targetElement.focus === 'function') {
    targetElement.focus({ preventScroll: true })
  }
}

function focusEntryEditorControl() {
  const quickEntryPanelElement = resolveElementRef(quickEntryPanelRef.value)
  const target = quickEntryPanelElement?.querySelector(
    '.amount-input input, input[type="text"], input[type="date"], input[type="time"], select',
  )

  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true })
    target.select?.()
  }
}

function selectCalendarDay(day) {
  const nextDate = clampEntryDate(day.date)
  selectedDate.value = nextDate

  if (!props.isEditingEntry) {
    props.entryForm.entryDate = nextDate
  }

  if (nextDate.slice(0, 7) !== String(props.anchorDate || '').slice(0, 7)) {
    emit('change-anchor-month', nextDate)
  }
}

function shiftSheetDate(offset) {
  const date = parseIsoDate(selectedDate.value)
  if (!date) return
  date.setDate(date.getDate() + offset)
  const nextDate = clampEntryDate(getLocalIsoDate(date))
  if (nextDate === selectedDate.value) return
  if (calendarWeekMode.value !== 'month') sheetNavigationDate.value = nextDate
  selectCalendarDay({ date: nextDate })
}

function handleSelectDay(day) {
  selectCalendarDay(day)
}

async function handleSelectDayAndScroll(day) {
  selectCalendarDay(day)
  await nextTick()
  await openTransactionSheet()
}

function clearCalendarDayLongPress() {
  if (!calendarDayLongPressTimer || typeof window === 'undefined') {
    calendarDayLongPressTimer = 0
    return
  }

  window.clearTimeout(calendarDayLongPressTimer)
  calendarDayLongPressTimer = 0
}

function suppressNextCalendarDayClick() {
  calendarDayClickSuppressUntil = Date.now() + CALENDAR_DAY_CLICK_SUPPRESS_MS
}

function handleCalendarDayPressStart(day, event) {
  if (typeof window === 'undefined') {
    return
  }

  if (event?.button != null && event.button !== 0) {
    return
  }

  clearCalendarDayLongPress()
  calendarDayLongPressTimer = window.setTimeout(() => {
    calendarDayLongPressTimer = 0
    suppressNextCalendarDayClick()
    handleSelectDayAndScroll(day)
  }, CALENDAR_DAY_LONG_PRESS_MS)
}

function handleCalendarDayClick(day) {
  if (Date.now() < calendarDayClickSuppressUntil) {
    calendarDayClickSuppressUntil = 0
    return
  }

  handleSelectDay(day)
}

function formatPaymentMethodForSheet(entry) {
  return entry.entryType === 'INCOME' && entry.adjustmentType !== 'REFUND' ? '-' : entry.paymentMethodName
}

function hasForeignEntry(entry) {
  return Boolean(entry?.foreignCurrencyCode && entry.foreignAmount !== null && entry.foreignAmount !== undefined)
}

function formatForeignEntryAmount(entry) {
  if (!hasForeignEntry(entry)) {
    return ''
  }
  return props.formatCurrencyByCode(Number(entry.foreignAmount || 0), entry.foreignCurrencyCode)
}

function formatSheetAmountMain(entry) {
  if (selectedDayAmountMode.value === 'FOREIGN' && hasForeignEntry(entry)) {
    return formatForeignEntryAmount(entry)
  }
  return props.formatCurrency(entry.amount)
}

function formatSheetAmountSub(entry) {
  if (!hasForeignEntry(entry)) {
    return ''
  }
  if (selectedDayAmountMode.value === 'FOREIGN') {
    return props.formatCurrency(entry.amount)
  }
  return formatForeignEntryAmount(entry)
}

function handleForeignAmountInput(value) {
  const text = String(value ?? '').replace(/[^\d.]/g, '')
  const parts = text.split('.')
  props.entryForm.foreignAmount = parts.length <= 1
    ? parts[0]
    : `${parts[0]}.${parts.slice(1).join('').slice(0, 4)}`
}

function getMonthTag(day) {
  if (day.showMonthTag) {
    return `${day.monthNumber}월`
  }
  return ''
}

async function scrollToEntryEditor() {
  await scrollToPanelElement(quickEntryScrollTargetRef.value || quickEntryPanelRef.value)
  await waitForLayoutFrame()
  focusEntryEditorControl()
}

function openTransactionSheetSettings() {
  openPersonalization('calendar')
}



function closeTransactionSheetModal() {
  isTransactionSheetModalOpen.value = false
}

async function openTransactionSheet() {
  if (transactionSheetViewMode.value === 'modal') {
    isTransactionSheetModalOpen.value = true
    await nextTick()
    return
  }
  await scrollToPanelElement(ledgerSheetScrollTargetRef.value || ledgerSheetRef.value)
}

async function scrollToLedgerSheet() {
  await openTransactionSheet()
}

async function handleSheetEditEntry(entry) {
  closeTransactionSheetModal()
  emit('edit-entry', entry)
  await nextTick()
  await scrollToEntryEditor()
}

function handleSheetShareEntry(entry) {
  emit('share-entry', entry)
}

function setSelectedDate(value) {
  selectedDate.value = value
}

function setCalendarPanelScrollTarget(panelId, element) {
  if (panelId === 'quick-entry') {
    quickEntryScrollTargetRef.value = element
    return
  }

  if (panelId === 'sheet') {
    ledgerSheetScrollTargetRef.value = element
  }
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

defineExpose({
  scrollToLedgerSheet,
  scrollToEntryEditor,
  setSelectedDate,
})
</script>

<template>
  <div class="workspace-stack household-calendar-workspace" :style="{ '--calendar-nav-height': `${calendarNavHeight}px` }" @keydown.capture="handleWorkspaceKeydown">
    <HouseholdPersonalizationDialog
      :open="personalizationOpen" :section="personalizationSection" :busy="personalizationSaving"
      :loading="personalizationLoading" :dirty="personalizationDirty" :error="personalizationError"
      :notice="personalizationNotice"
      :conflict="personalizationConflict" :can-save="Boolean(personalizationRevision)" :mobile="isMobileLayoutMode"
      :preferences="personalizationPreferences" :widgets="isMobileLayoutMode ? aggregateWidgetDraftConfigs.map((widget, index) => ({ ...widget, cardRows: mobileWidgetRows[index] })) : aggregateWidgetDraftConfigs" :cards="personalizationCards" :mobile-widget-order="aggregateCards.map(card => card.index)"
      :selected-index="personalizationSelectedIndex" :panels="calendarPanelDefinitions.filter(item => item.id !== 'sheet' || transactionSheetViewMode === 'inline').map(item => ({ ...item, ...calendarPanelLayout.find(panel => panel.id === item.id) }))" :payment-methods="paymentMethods"
      @section="personalizationSection = $event" @close="cancelPersonalization" @save="savePersonalization"
      @reload="reloadPersonalization" @preference="updatePersonalizationPreference" @widget="updateInlinePersonalizationWidget"
      @select-widget="personalizationSelectedIndex = $event" @add-widget="addPersonalizationWidget(false)"
      @duplicate-widget="addPersonalizationWidget(true)" @delete-widget="deletePersonalizationWidget"
      @move-widget="movePersonalizationWidget" @panel="updatePersonalizationPanel" @edit-layout="editPersonalizationLayout" @reset="resetPersonalization"
    />
    <CalendarInlineEditor :editor="inlineEditor" :widget="{ ...(aggregateWidgetDraftConfigs[inlineEditor?.index] || {}), ...(isMobileLayoutMode ? { cardRows: mobileWidgetRows[inlineEditor?.index] || 0 } : {}) }"
      :panel="{ ...calendarPanelDefinitions.find(item => item.id === inlineEditor?.panelId), ...calendarPanelLayout.find(item => item.id === inlineEditor?.panelId), ...(isMobileLayoutMode ? { h: calendarLayoutPanels.find(item => item.id === inlineEditor?.panelId)?.h } : {}) }"
      :preferences="personalizationPreferences" :payment-methods="paymentMethods" :busy="personalizationSaving || personalizationLoading"
      :can-duplicate="aggregateWidgetDraftConfigs.some(item => item.kind === 'NONE')"
      :mobile="isMobileLayoutMode" :mobile-widget-order="aggregateCards.map(card => card.index)"
      @close="inlineEditor = null" @widget="updateInlinePersonalizationWidget" @preference="updatePersonalizationPreference" @panel="updateInlinePersonalizationPanel" @hide="hidePalette"
      @duplicate="addPersonalizationWidget(true); inlineEditor = null" @delete="deletePersonalizationWidget(); inlineEditor = null"
      @move="movePersonalizationWidget($event); inlineEditor = null" />
    <Teleport to="body">
      <div v-if="directGesture?.type?.endsWith('move')" class="calendar-direct-ghost" :style="directGhostStyle" aria-hidden="true">{{ directGesture.label }}</div>
      <div v-if="directGesture?.type === 'widget-resize'" class="calendar-widget-resize-hint" :style="directGhostStyle" role="status"><strong>{{ directGesture.label }}</strong><small>놓으면 적용 · Esc 취소</small></div>
    </Teleport>

    <section class="calendar-overview-toolbar" aria-label="대시보드 설정">
      <div class="calendar-overview-toolbar__intro">
        <strong>나의 대시보드</strong><span>팔레트 배치와 위젯 설정</span>
      </div>
      <div class="calendar-overview-toolbar__settings">
        <button type="button" class="button button--secondary" @click="openPersonalization('dashboard')">개인화 설정</button>
        <button type="button" class="button button--primary" @click="toggleLayoutEditMode">대시보드 편집</button>
      </div>
    </section>
    <nav class="household-mobile-calendar-actions" aria-label="모바일 가계부 빠른 작업">
      <button v-if="isQuickEntryPanelEnabled" type="button" class="button button--primary" @click="scrollToEntryEditor">빠른 거래 입력</button>
      <button type="button" class="button button--secondary" aria-label="거래 시트 바로 가기" @click="openTransactionSheet">거래 시트</button>
    </nav>

    <section v-if="isAggregateEditMode" id="household-calendar-layout-editor" class="calendar-draft-toolbar" aria-label="개인 설정 편집" aria-live="polite">
      <div><strong>대시보드 편집 중</strong><span>{{ personalizationDirty ? '저장하지 않은 변경사항' : '변경사항 없음' }} · 윗부분을 잡아 이동 · 모서리로 크기 조절 · 카드 옆에서 내용 편집</span><span v-if="directGesture?.label" role="status">{{ directGesture.label }}</span></div>
      <div><button v-if="!isAggregatePanelEnabled" type="button" class="button button--secondary" @click="updatePersonalizationPreference({ key: 'aggregatePanelEnabled', value: true })">집계 팔레트 추가</button><button v-if="!isQuickEntryPanelEnabled" type="button" class="button button--secondary" @click="updatePersonalizationPreference({ key: 'quickEntryPanelEnabled', value: true })">입력 팔레트 추가</button><button v-for="card in personalizationCards.filter(item => item.config.hidden && item.config.kind !== 'NONE')" :key="card.id" type="button" class="button button--secondary" @click="updatePersonalizationWidget({ index: card.index, field: 'hidden', value: false })">{{ card.config.title || card.title }} 다시 표시</button><button type="button" class="button button--ghost" @click="openPersonalization('dashboard')">전체 설정</button><button type="button" class="button button--secondary" :disabled="personalizationSaving" @click="cancelPersonalization">취소</button><button type="button" class="button button--primary" :disabled="!personalizationDirty || personalizationLoading || personalizationSaving || !personalizationRevision" @click="savePersonalization">{{ personalizationSaving ? '저장 중…' : '변경사항 저장' }}</button></div>
    </section>

    <section
      v-if="!isAggregatePanelEnabled"
      class="panel household-calendar-aggregate-recovery"
      aria-live="polite"
    >
      <div>
        <strong>사용자 설정 집계가 숨겨져 있습니다.</strong>
        <span>저장한 집계 카드와 설정은 유지됩니다.</span>
      </div>
      <button type="button" class="button button--secondary" @click="restoreAggregatePanel">
        집계 다시 보이기
      </button>
    </section>

    <section
      class="calendar-dashboard"
      :class="{
        'calendar-dashboard--editing': isLayoutEditMode,
        'household-calendar-layout-board--editing': isLayoutEditMode && !isMobileLayoutMode,
        'household-calendar-layout-board--mobile-flow': isMobileLayoutMode,
      }"
      :style="calendarLayoutGridStyle"
    >
      <div
        ref="layoutGridRef"
        class="calendar-dashboard-grid"
        :class="{
          'grid-stack': isCalendarGridStackActive,
          'household-calendar-layout-grid--editing': isLayoutEditMode && !isMobileLayoutMode,
          'calendar-dashboard-grid--static': !isCalendarGridStackActive && !isMobileLayoutMode,
          'household-calendar-layout-grid--mobile-flow': isMobileLayoutMode,
        }"
      >
        <div v-if="isCalendarGridStackActive" class="household-calendar-layout-guide" aria-hidden="true">
          <span v-for="index in calendarLayoutGuideCellCount" :key="index"></span>
        </div>
        <div class="calendar-query-item household-calendar-layout-item--calendar-query" :class="isCalendarGridStackActive ? 'grid-stack-item' : 'calendar-dashboard-item'" :style="calendarQueryItemStyle"
          :gs-id="CALENDAR_QUERY_ITEM_ID" :data-calendar-panel-id="CALENDAR_QUERY_ITEM_ID"
          :data-palette-drop-target="directGesture?.type === 'palette-move' && directGesture.targetId === CALENDAR_QUERY_ITEM_ID"
          :data-desktop-palette-moving="directGesture?.type === 'desktop-palette-move' && directGesture.panelId === CALENDAR_QUERY_ITEM_ID"
          :gs-x="calendarQueryPanel.x" :gs-y="calendarQueryPanel.y" :gs-w="calendarQueryPanel.w" :gs-h="calendarQueryPanel.h" :gs-min-h="Math.max(calendarQueryPanel.minH, calendarQueryLayoutRows)" gs-max-h="12" gs-min-w="9" gs-max-w="9" gs-no-move="false" gs-no-resize="false" gs-locked="false" tabindex="-1">
          <span v-if="isLayoutEditMode && isMobileLayoutMode" class="calendar-mobile-resize" role="button" tabindex="0" :data-palette-resize="CALENDAR_QUERY_ITEM_ID" aria-label="날짜·조회 팔레트 크기 조절" @pointerdown="resizeMobilePalette($event, calendarQueryPanel)"></span>
          <span v-else-if="isCalendarGridStackActive" class="calendar-desktop-resize" role="button" tabindex="0" :data-palette-resize="CALENDAR_QUERY_ITEM_ID" aria-label="날짜·조회 팔레트 크기 조절" title="모서리를 끌거나 방향키로 크기 조절" @pointerdown="resizeDesktopPalette($event, calendarQueryPanel)"></span>
          <div class="calendar-query-item__content" :class="isCalendarGridStackActive ? 'grid-stack-item-content' : 'calendar-dashboard-content'">
            <div class="calendar-dashboard-panel" @pointerdown="handlePaletteHeaderPointer($event, calendarQueryPanel)">
              <span v-if="isLayoutEditMode" class="calendar-palette-move-handle" role="button" tabindex="0" :data-palette-move="CALENDAR_QUERY_ITEM_ID" aria-label="날짜·조회 팔레트 이동" title="잡아 끌거나 방향키로 이동" @pointerdown="moveCalendarPalette($event, calendarQueryPanel)">⠿</span>
            <section class="panel calendar-query-toolbar" aria-label="달력 조회">
              <div ref="calendarQueryControlsRef" class="calendar-query-toolbar__controls" data-no-drag="true">
                <div class="calendar-query-toolbar__date">
                  <button type="button" class="button button--secondary" aria-label="이전 월" @click="shiftAnchorMonth(-1)">‹</button>
                  <label><span class="sr-only">연도</span><select :value="calendarYear" aria-label="연도" @change="handleChangeYear"><option v-for="year in yearOptions" :key="year" :value="year">{{ year }}년</option></select></label>
                  <label><span class="sr-only">월</span><select :value="calendarMonth" aria-label="월" @change="handleChangeMonth"><option v-for="month in 12" :key="month" :value="month">{{ month }}월</option></select></label>
                  <button type="button" class="button button--secondary" aria-label="다음 월" @click="shiftAnchorMonth(1)">›</button>
                  <button type="button" class="button button--ghost" @click="emit('change-anchor-month', todayIso); selectedDate = todayIso">오늘</button>
                </div>
                <div class="calendar-query-toolbar__filters">
                  <label><span class="sr-only">달력 보기</span><select v-model="calendarWeekMode" aria-label="달력 보기"><option v-for="mode in calendarWeekModes" :key="mode.key" :value="mode.key">{{ mode.label }}</option></select></label>
                  <label v-if="calendarWeekMode === 'previous'"><span class="sr-only">이전 주 범위</span><select v-model.number="calendarPreviousWeekOffset" aria-label="이전 주 범위"><option :value="1">1주 전</option><option :value="2">2주 전</option></select></label>
                  <label><span class="sr-only">표시 기준</span><select v-model="calendarHighlightMode" aria-label="표시 기준"><option v-for="mode in calendarHighlightModes" :key="mode.key" :value="mode.key">{{ mode.label }}</option></select></label>
                  <button type="button" class="button button--secondary" @click="openTransactionSheet">거래 시트 열기</button>
                </div>
              </div>
            </section>
            </div>
          </div>
        </div>
        <div
          v-for="panel in calendarLayoutContentPanels"
          :key="panel.id"
          :class="[
            isCalendarGridStackActive ? 'grid-stack-item' : 'calendar-dashboard-item',
            `household-calendar-layout-item--${panel.id}`,
          ]"
          :style="calendarPanelLayoutItemStyle(panel)"
          :gs-id="panel.id"
          :data-calendar-panel-id="panel.id"
          :data-palette-drop-target="directGesture?.type === 'palette-move' && directGesture.targetId === panel.id"
          :data-desktop-palette-moving="directGesture?.type === 'desktop-palette-move' && directGesture.panelId === panel.id"
          :data-palette-selected="inlineEditor?.type === 'panel' && inlineEditor.panelId === panel.id"
          :gs-x="isCalendarGridStackActive ? calendarPanelAttrs(panel).x : null"
          :gs-y="isCalendarGridStackActive ? calendarPanelAttrs(panel).y : null"
          :gs-w="isCalendarGridStackActive ? calendarPanelAttrs(panel).w : null"
          :gs-h="isCalendarGridStackActive ? calendarPanelAttrs(panel).h : null"
          :gs-min-w="isCalendarGridStackActive ? calendarPanelAttrs(panel).minW : null"
          :gs-min-h="isCalendarGridStackActive ? calendarPanelAttrs(panel).minH : null"
          :gs-max-w="isCalendarGridStackActive ? calendarPanelAttrs(panel).maxW : null"
          :gs-max-h="isCalendarGridStackActive ? calendarPanelAttrs(panel).maxH : null"
          :id="panel.id === 'quick-entry'
            ? 'household-calendar-entry-editor-target'
            : panel.id === 'sheet'
              ? 'household-calendar-transaction-sheet-target'
              : null"
          :ref="(element) => setCalendarPanelScrollTarget(panel.id, element)"
          tabindex="-1"
        >
          <span v-if="isLayoutEditMode && isMobileLayoutMode" class="calendar-mobile-resize" role="button" tabindex="0" :data-palette-resize="panel.id" :aria-label="`${paletteNames[panel.id]} 팔레트 크기 조절`" @pointerdown="resizeMobilePalette($event, panel)"></span>
          <span v-else-if="isCalendarGridStackActive" class="calendar-desktop-resize" role="button" tabindex="0" :data-palette-resize="panel.id" :aria-label="`${paletteNames[panel.id]} 팔레트 크기 조절`" title="모서리를 끌거나 방향키로 크기 조절" @pointerdown="resizeDesktopPalette($event, panel)"></span>
          <div :class="isCalendarGridStackActive ? 'grid-stack-item-content' : 'calendar-dashboard-content'">
            <div
              class="calendar-dashboard-panel"
              @pointerdown="handlePaletteHeaderPointer($event, panel)"
            >
              <span v-if="isLayoutEditMode" class="calendar-palette-move-handle" role="button" tabindex="0" :data-palette-move="panel.id" :aria-label="`${paletteNames[panel.id]} 팔레트 이동`" title="잡아 끌거나 방향키로 이동" @pointerdown="moveCalendarPalette($event, panel)">⠿</span>
              <div v-if="isLayoutEditMode && panel.id !== 'aggregate'" class="calendar-palette-tools" data-no-drag="true">
                <button type="button" class="button button--secondary" data-inline-editor-trigger :aria-label="panel.id === 'quick-entry' ? '입력 설정' : undefined" :disabled="personalizationSaving || personalizationLoading" @click="openInlineEditor('panel', panel.id, $event)">{{ panel.id === 'quick-entry' ? '입력 설정' : panel.id === 'calendar' ? '달력 설정' : '크기·설정' }}</button>
              </div>
              <template v-if="panel.id === 'quick-entry'">
                <section ref="quickEntryPanelRef" class="panel household-entry-panel">
        <div :ref="setQuickEntryContentElement" class="household-entry-panel__content">
        <div class="panel__header household-entry-panel__header">
          <div class="household-entry-panel__heading">
            <span class="panel__badge household-entry-panel__date-badge">{{ formatIsoDate(entryForm.entryDate) }}</span>
          </div>
          <button v-if="isReceiptOcrPanelEnabled" type="button" class="button button--secondary household-entry-panel__receipt-button" data-no-drag="true" @click="openReceiptOcrModal">영수증·거래내역 인식</button>
        </div>
        <p v-if="isEditingEntry" class="household-entry-panel__editing" role="status">거래 수정 중</p>
        <p v-if="isReceiptOcrPanelEnabled && receiptOcr?.isAnalyzing" class="household-entry-panel__receipt-status" role="status">
          <template v-if="receiptBatchProgress?.phase === 'refreshing'">분석 결과와 검수 대기 건수를 자동 새로고침 중입니다.</template>
          <template v-else>요청 처리 {{ receiptBatchProgress?.settled || 0 }} / {{ receiptBatchProgress?.total || receiptPendingCount }}건 · 남은 {{ receiptBatchProgress?.remaining ?? receiptPendingCount }}건 · 완료된 결과는 모달에서 수정할 수 있습니다.</template>
        </p>
        <p v-else-if="isReceiptOcrPanelEnabled && receiptTotalSuggestionCount" class="household-entry-panel__receipt-status" role="status">
          검토 가능한 거래 제안 {{ receiptTotalSuggestionCount }}건이 있습니다.
        </p>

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

              <button
                type="button"
                class="button button--secondary entry-recurring-inline-button"
                :disabled="isSubmitting"
                @click="requestRecurringLedgerRegistration"
              >
                정기결제로 등록
              </button>
            </div>

            <template v-if="!isForeignCurrencyMode">
              <label class="field field--amount">
                <span class="field__label">{{ entryForm.splitMode ? '총 금액' : '금액' }}</span>
                <div class="amount-input">
                  <span>₩</span>
                  <input
                    :value="formattedAmountInput"
                    type="text"
                    inputmode="numeric"
                    placeholder="예: 48,000"
                    @input="emit('update:amountInput', $event.target.value)"
                  />
                </div>
                <small class="field__hint">현재 입력 금액 {{ formatCurrency(amountPreview) }}</small>
              </label>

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
                <button type="button" class="button button--secondary amount-shortcuts__button" @click="emit('add-amount', 5000)">
                  +5천
                </button>
                <button type="button" class="button button--secondary amount-shortcuts__button" @click="emit('add-amount', 10000)">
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
                  <span class="field__label">외화 금액</span>
                  <input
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
                    @click="setEntryDateToToday"
                  >
                    오늘
                  </button>
                </div>
                <div class="entry-date-control" data-no-drag="true">
                  <button
                    type="button"
                    class="entry-date-control__step"
                    aria-label="전날"
                    @click="shiftEntryDate(-1)"
                  >
                    &lt;
                  </button>
                  <input v-model="entryForm.entryDate" type="date" aria-label="거래 날짜" :min="entryDateMin" :max="entryDateMax" />
                  <button
                    type="button"
                    class="entry-date-control__step"
                    aria-label="다음날"
                    @click="shiftEntryDate(1)"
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
                autocomplete="off"
                type="text"
                placeholder="예: 식사, 택시, 급여"
              />
              <div
                v-if="entrySuggestions.length"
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
              <input v-model="entryForm.memo" type="text" placeholder="상세 메모를 남기고 싶다면 입력해 주세요." />
            </label>
          </div>
        </div>

        <div class="entry-editor__actions">
          <button type="button" class="button button--primary" :disabled="isSubmitting" @click="emit('submit-entry')">
            {{
              isSubmitting && activeSubmit === 'entry'
                ? '저장 중...'
                : isEditingEntry
                  ? '거래 수정'
                  : '거래 등록'
            }}
          </button>
          <button v-if="isShareAfterSaveEnabled && !entryForm.splitMode" type="button" class="button button--ghost" :disabled="isSubmitting" @click="emit('submit-entry-share')">{{ isEditingEntry ? '수정 후 공유' : '등록 후 공유' }}</button>

          <button
            v-if="canUndoLastEntryAction"
            type="button"
            class="button button--secondary"
            :disabled="isSubmitting"
            @click="emit('undo-entry-action')"
          >
            {{ undoEntryActionLabel }}
          </button>
        </div>
        </div>
      </section>

              </template>

              <template v-else-if="panel.id === 'aggregate'">
                <section
                  ref="aggregatePanelRef"
                  class="panel household-quickstats-panel household-aggregate-panel"
                  :class="{ 'calendar-aggregate-results--editing': isAggregateEditMode }"
                  :data-aggregate-compact="aggregateCompactCells"
                >
        <div class="panel__header household-aggregate-header">
          <div>
            <h2>사용자 설정 집계</h2>
          </div>
          <div class="household-aggregate-header__actions">
            <span v-if="isAggregatePanelEnabled && aggregateSettingsReady" class="panel__badge">{{ aggregateBadgeLabel }}</span>
            <!-- Keep the header footprint identical in view/edit; controls never cover the count badge. -->
            <div class="calendar-palette-tools calendar-aggregate-tools" :class="{ 'calendar-aggregate-tools--hidden': !isLayoutEditMode }" :aria-hidden="!isLayoutEditMode" :inert="!isLayoutEditMode" data-no-drag="true">
              <button type="button" class="button button--secondary" :disabled="!isLayoutEditMode || !aggregateWidgetDraftConfigs.some(item => item.kind === 'NONE') || personalizationSaving || personalizationLoading" @click="addDirectWidget($event)">+ 위젯</button>
              <button type="button" class="button button--secondary calendar-aggregate-settings" aria-label="집계 영역 설정" title="집계 영역 크기·설정" data-inline-editor-trigger :disabled="!isLayoutEditMode || personalizationSaving || personalizationLoading" @click="openInlineEditor('panel', 'aggregate', $event)"><span class="calendar-aggregate-settings__label">집계 영역 설정</span><svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18"><path d="M3 6h14M3 14h14M7 3v6M13 11v6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg></button>
            </div>
          </div>
        </div>
        <div v-if="!isAggregatePanelEnabled" class="household-aggregate-empty household-aggregate-empty--off">
          <strong>사용자 설정 집계가 꺼져 있습니다.</strong>
          <span>저장된 집계 구성은 유지되며, 다시 켜면 같은 항목을 바로 볼 수 있습니다.</span>
          <button type="button" class="button button--secondary" @click="restoreAggregatePanel">집계 보이기</button>
        </div>
        <div v-else-if="!aggregateSettingsReady" class="household-aggregate-empty">
          <strong>집계 설정을 불러오는 중입니다.</strong>
          <span>저장된 카드 구성을 불러온 뒤 현재 달력 데이터로 집계를 보여줍니다.</span>
        </div>
        <div
          v-else-if="aggregateCards.length"
          :ref="setAggregateGridElement"
          class="household-aggregate-grid"
          :style="{ '--calendar-widget-cell-height': `${aggregateCellHeight}px` }"
        >
          <div v-if="isLayoutEditMode" class="calendar-widget-grid-guide" aria-hidden="true"><span v-for="cell in aggregateGridGuideCellCount" :key="cell"></span></div>
          <article
            v-for="card in aggregateCards"
            :key="card.id"
            class="household-aggregate-card calendar-widget"
            :class="{
              'household-aggregate-card--chart': card.config.kind === 'MONTHLY_CUMULATIVE_CHART',
              'household-aggregate-card--goal': card.config.kind === 'MONTHLY_GOAL',
              'household-aggregate-card--payment': card.config.kind === 'PAYMENT_METHOD',
              'household-aggregate-card--empty': card.config.kind === 'NONE',
            }"
            :style="getAggregateCardGridStyle(card)"
            :data-aggregate-size="getAggregateWidgetSizeValue(card.config)"
            :data-aggregate-x="card.config.layoutX"
            :data-aggregate-y="card.config.layoutY"
            :data-aggregate-width="card.config.layoutW"
            :data-aggregate-height="card.config.layoutH"
            :data-aggregate-text-size="normalizeAggregateTextSize(card.config.textSize)"
            :data-aggregate-text-color="normalizeAggregateTextColor(card.config.textColor)"
            :data-aggregate-index="card.index"
            :data-aggregate-selected="isAggregateEditMode && ((inlineEditor?.type === 'widget' && inlineEditor.index === card.index) || directGesture?.index === card.index || (personalizationOpen && personalizationSection === 'widgets' && personalizationSelectedIndex === card.index))"
            :data-aggregate-display-size="card.config.displaySize"
            :data-widget-columns="card.config.cardColumns"
            :data-widget-rows="isMobileLayoutMode && mobileWidgetRows[card.index] ? mobileWidgetRows[card.index] : card.config.cardRows"
            :data-widget-grid-columns="isMobileLayoutMode ? 9 : aggregateGridFrames.get(card.index).cardColumns"
            :data-widget-grid-rows="aggregateGridFrames.get(card.index).cardRows"
            :data-widget-grid-x="aggregateGridCells.get(card.index).x"
            :data-widget-grid-y="aggregateGridCells.get(card.index).y"
            :data-widget-resizing="directGesture?.type === 'widget-resize' && directGesture.index === card.index"
            :data-widget-drop-target="directGesture?.type === 'widget-move' && directGesture.targetIndex === card.index"
          >
            <span v-if="isLayoutEditMode" class="calendar-widget-move-handle" role="button" tabindex="0" :aria-label="`${card.config.title || card.title} 위젯 이동`" data-no-drag="true" @pointerdown="moveWidgetDirect($event, card)" @keydown.left.prevent="personalizationSelectedIndex = card.index; movePersonalizationWidget(-1)" @keydown.up.prevent="personalizationSelectedIndex = card.index; movePersonalizationWidget(-1)" @keydown.right.prevent="personalizationSelectedIndex = card.index; movePersonalizationWidget(1)" @keydown.down.prevent="personalizationSelectedIndex = card.index; movePersonalizationWidget(1)">⠿</span>
            <button v-if="isAggregateEditMode" type="button" class="button button--secondary calendar-widget-edit" data-no-drag="true" data-inline-editor-trigger :aria-label="`${card.config.title || card.title} 위젯 설정`" @click="selectPersonalizationWidget(card.index, $event)">설정</button>
            <button v-if="isLayoutEditMode" type="button" class="calendar-widget-resize" data-no-drag="true" :aria-label="`${card.config.title || card.title} 위젯 크기 조절`" title="모서리를 끌거나 방향키로 한 칸씩 크기 조절" @pointerdown="resizeWidget($event, card)" @keydown="resizeWidgetByKey($event, card)"></button>
            <div class="household-aggregate-card__copy">
              <span class="household-aggregate-card__eyebrow" :contenteditable="isLayoutEditMode ? 'plaintext-only' : 'false'" :role="isLayoutEditMode ? 'textbox' : null" :aria-label="isLayoutEditMode ? '위젯 제목 직접 수정' : null" data-no-drag="true" @blur="isLayoutEditMode && $event.target.textContent !== (card.config.title || card.title) && updatePersonalizationWidget({ index: card.index, field: 'title', value: $event.target.textContent })" @keydown.enter.prevent="$event.target.blur()" @keydown.esc.stop.prevent="$event.target.textContent = card.config.title || card.title; $event.target.blur()">{{ card.config.title || card.title }}</span>
              <template v-if="card.config.kind === 'NONE'">
                <strong>-</strong>
                <small>이 슬롯은 저장 후 화면에서 숨김 처리됩니다.</small>
              </template>
              <template v-else-if="card.chart">
                <strong>{{ formatAggregateChartHeadline(card.chart.headlineAmount, card) }}</strong>
                <small v-if="card.config.showPeriod || card.config.showDetails" class="household-aggregate-card__chart-caption"><span v-if="card.config.showPeriod">{{ card.chart.rangeLabel }}</span><span v-if="card.config.showDetails">{{ card.chart.headlineCaption }}</span></small>
              </template>
              <template v-else-if="card.goal">
                <strong>{{ formatCurrency(card.goal.expense) }}</strong>
                <small v-if="card.config.showPeriod || card.config.showDetails"><span v-if="card.config.showPeriod">{{ card.periodLabel }} 기준 </span><span v-if="card.config.showDetails">{{ card.goal.target ? `월 목표 ${formatCurrency(card.goal.target)} 중 ${card.goal.progress}%` : '목표 설정 후 진행률 표시' }}</span></small>
              </template>
              <template v-else>
                <strong>{{ formatCurrency(card.totalAmount) }}</strong>
                <small v-if="card.config.showPeriod || card.config.showDetails"><span v-if="card.config.showPeriod">{{ card.periodLabel }} 기준 </span><span v-if="card.config.showDetails">{{ card.overview.count }}건</span></small>
              </template>
            </div>

            <button
              v-if="card.chart"
              type="button"
              class="household-aggregate-chart-preview-button"
              :aria-label="`${card.title} 상세 보기`"
              @click="openAggregateChartDetail(card)"
            >
              <span class="household-aggregate-chart-preview-button__hint">그래프를 눌러 상세 보기</span>
              <div class="household-aggregate-chart household-aggregate-chart--preview" :class="{ 'is-empty': !card.chart.hasEntries }">
                <svg :viewBox="`0 0 ${AGGREGATE_CHART_WIDTH} ${AGGREGATE_CHART_HEIGHT}`" preserveAspectRatio="xMidYMid meet" role="img" aria-label="누적 수입과 지출 미리보기 그래프">
                  <g class="household-aggregate-chart__preview-grid" aria-hidden="true">
                    <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="aggregateChartGridY(0.75)" :y2="aggregateChartGridY(0.75)" />
                    <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="aggregateChartGridY(0.5)" :y2="aggregateChartGridY(0.5)" />
                    <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="aggregateChartGridY(0.25)" :y2="aggregateChartGridY(0.25)" />
                  </g>
                  <polygon v-if="card.config.showIncomeCumulative && card.chart.incomeAreaPoints" :points="card.chart.incomeAreaPoints" class="household-aggregate-chart__area household-aggregate-chart__area--income" />
                  <polygon v-if="card.config.showExpenseCumulative && card.chart.expenseAreaPoints" :points="card.chart.expenseAreaPoints" class="household-aggregate-chart__area household-aggregate-chart__area--expense" />
                  <polyline v-if="card.config.comparePreviousPeriod && card.config.showIncomeCumulative" :points="card.chart.previousIncomePoints" class="household-aggregate-chart__line household-aggregate-chart__line--income household-aggregate-chart__line--previous" />
                  <polyline v-if="card.config.comparePreviousPeriod && card.config.showExpenseCumulative" :points="card.chart.previousExpensePoints" class="household-aggregate-chart__line household-aggregate-chart__line--expense household-aggregate-chart__line--previous" />
                  <polyline v-if="card.config.showIncomeCumulative" :points="card.chart.incomePoints" class="household-aggregate-chart__line household-aggregate-chart__line--income" />
                  <polyline v-if="card.config.showExpenseCumulative" :points="card.chart.expensePoints" class="household-aggregate-chart__line household-aggregate-chart__line--expense" />
                  <line v-if="card.chart.targetLineY" :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="card.chart.targetLineY" :y2="card.chart.targetLineY" class="household-aggregate-chart__target-line" />
                  <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(card.config.showIncomeCumulative ? card.chart.incomePointItems : [], 8)" :key="`preview-current-income-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="3.7" class="household-aggregate-chart__point household-aggregate-chart__point--income household-aggregate-chart__point--current" />
                  <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(card.config.showExpenseCumulative ? card.chart.expensePointItems : [], 8)" :key="`preview-current-expense-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="3.7" class="household-aggregate-chart__point household-aggregate-chart__point--expense household-aggregate-chart__point--current" />
                  <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(card.config.comparePreviousPeriod && card.config.showIncomeCumulative ? card.chart.previousIncomePointItems : [], 8)" :key="`preview-previous-income-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="3.5" class="household-aggregate-chart__point household-aggregate-chart__point--previous" />
                  <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(card.config.comparePreviousPeriod && card.config.showExpenseCumulative ? card.chart.previousExpensePointItems : [], 8)" :key="`preview-previous-expense-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="3.5" class="household-aggregate-chart__point household-aggregate-chart__point--previous" />
                  <text v-for="(label, labelIndex) in buildAggregateChartLabelItems(card, 'preview')" :key="label.key || labelIndex" :x="label.x" :y="label.y" text-anchor="middle" :class="['household-aggregate-chart__value-label', 'household-aggregate-chart__value-label--preview', `household-aggregate-chart__value-label--${label.seriesClass}`]">{{ label.text }}</text>
                </svg>
              </div>
              <div v-if="card.config.showDetails" class="household-aggregate-chart__legend household-aggregate-chart__legend--preview">
                <span v-if="card.config.showIncomeCumulative"><i class="income"></i>수입 누적</span>
                <span v-if="card.config.showExpenseCumulative"><i class="expense"></i>지출 누적</span>
                <span v-if="card.config.comparePreviousPeriod"><i class="previous"></i>지난 기간</span>
              </div>
            </button>
            <div v-if="card.goal" class="household-aggregate-goal">
              <div class="household-aggregate-goal__bar" :aria-label="`월 목표 사용률 ${card.goal.progress}%`">
                <span :style="{ width: `${card.goal.progressWidth}%` }"></span>
              </div>
              <div v-if="card.config.showDetails && (card.goal.target || card.goal.singleLimit)" class="household-aggregate-goal__stats">
                <span v-if="card.goal.target">{{ card.goal.remainingState === 'over' ? '목표 초과' : '남은 목표' }} {{ formatCurrency(card.goal.remainingAbs) }}</span>
                <span v-else>월 목표 미설정</span>
                <span v-if="card.goal.singleLimit">1회 기준 초과 {{ card.goal.overLimitCount }}건</span>
                <span v-else>1회 지출 기준 미설정</span>
              </div>
            </div>

            <div v-if="card.config.kind !== 'NONE' && card.config.showDetails" class="household-aggregate-card__meta">
              <span>수입 {{ formatCurrency(card.overview.income) }}</span>
              <span>지출 {{ formatCurrency(card.overview.expense) }}</span>
            </div>
          </article>
        </div>
        <div v-else class="household-aggregate-empty">
          <strong>표시 중인 집계가 없습니다.</strong>
          <span>개인화 설정의 ‘집계 위젯’에서 필요한 집계를 추가하거나 다시 표시할 수 있습니다.</span>
        </div>
      </section>

      <Teleport to="body"><div
        v-if="aggregateChartDetailCard"
        class="household-aggregate-chart-modal"
        role="dialog"
        aria-modal="true"
        aria-label="누적 그래프 상세 보기" @keydown.esc="closeAggregateChartDetail"
      >
        <section class="household-aggregate-chart-modal__panel">
          <header class="household-aggregate-chart-modal__header">
            <div>
              <span class="household-aggregate-chart-modal__eyebrow">CUMULATIVE FLOW</span>
              <h3>{{ aggregateChartDetailCard.title }}</h3>
            </div>
            <button type="button" class="button button--secondary" @click="closeAggregateChartDetail">닫기</button>
          </header>

          <div class="household-aggregate-chart-modal__summary">
            <span v-if="aggregateChartDetailCard.config.showIncomeCumulative" class="household-aggregate-chart-modal__metric household-aggregate-chart-modal__metric--income">수입 누적 <strong>{{ formatCurrency(aggregateChartDetailCard.chart.incomeTotal) }}</strong></span>
            <span v-if="aggregateChartDetailCard.config.showExpenseCumulative" class="household-aggregate-chart-modal__metric household-aggregate-chart-modal__metric--expense">지출 누적 <strong>{{ formatCurrency(aggregateChartDetailCard.chart.expenseTotal) }}</strong></span>
            <span class="household-aggregate-chart-modal__metric">최대 축 금액 <strong>{{ aggregateChartDetailCard.chart.maxAmountLabel }}</strong></span>
            <span class="household-aggregate-chart-modal__metric">순흐름 <strong>{{ formatCurrency(aggregateChartDetailCard.chart.netTotal) }}</strong></span>
            <span class="household-aggregate-chart-modal__metric household-aggregate-chart-modal__metric--previous">지난달 사용금액 <strong>{{ formatCurrency(aggregateChartDetailCard.chart.previousExpenseTotal) }}</strong></span>
          </div>

          <div class="household-aggregate-chart-modal__controls">
            <label class="field household-aggregate-chart-modal__max-field">
              <span class="field__label">&#51060;&#48264;&#45804; &#47785;&#54364; &#44552;&#50529;</span>
              <input v-model="aggregateChartMaxAmountDraft" type="number" min="0" step="10000" inputmode="numeric" placeholder="&#51088;&#46041;" @keydown.enter.prevent="applyAggregateChartMaxAmount">
            </label>
            <small class="household-aggregate-chart-modal__controls-hint">&#48708;&#50864;&#47732; &#45572;&#51201; &#45936;&#51060;&#53552;&#47484; &#44592;&#51456;&#51004;&#47196; &#52629;&#51060; &#51088;&#46041; &#44228;&#49328;&#46104;&#47728;, &#47785;&#54364;&#47484; &#52488;&#44284;&#54616;&#47732; &#44552;&#50529; &#52629;&#51060; &#54869;&#51109;&#46104;&#44256; &#51216;&#49440;&#51060; &#45208;&#53440;&#45225;&#45768;&#45796;.</small>
            <button type="button" class="button button--secondary" @click="applyAggregateChartMaxAmount">&#51201;&#50857;</button>
          </div>

          <div class="household-aggregate-chart-modal__canvas">
            <svg :viewBox="`0 0 ${AGGREGATE_CHART_WIDTH} ${AGGREGATE_CHART_HEIGHT}`" preserveAspectRatio="xMidYMid meet" role="img" aria-label="누적 수입과 지출 상세 그래프" @mousemove="selectAggregateChartNearestPoint($event, aggregateChartDetailCard)" @mouseleave="clearAggregateChartHover" @click="selectAggregateChartNearestPoint($event, aggregateChartDetailCard, true)">
              <g class="household-aggregate-chart__grid" aria-hidden="true">
                <line v-for="tick in aggregateChartDetailCard.chart.amountTicks" :key="`detail-amount-${tick.key}`" :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="tick.y" :y2="tick.y" />
              </g>
              <g class="household-aggregate-chart__axis-labels" aria-hidden="true">
                <text x="6" :y="AGGREGATE_CHART_TOP_PADDING - 4">금액</text>
                <text :x="AGGREGATE_CHART_TIME_LABEL_X" :y="AGGREGATE_CHART_TIME_LABEL_Y">시간</text>
                <text v-for="tick in aggregateChartDetailCard.chart.amountTicks" :key="`detail-amount-label-${tick.key}`" x="6" :y="tick.labelY">{{ tick.label }}</text>
                <text v-for="tick in aggregateChartDetailCard.chart.dateTicks" :key="`detail-date-label-${tick.key}`" :x="tick.x" :y="AGGREGATE_CHART_TIME_LABEL_Y" text-anchor="middle">{{ tick.label }}</text>
              </g>
              <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :y1="AGGREGATE_CHART_TOP_PADDING" :x2="AGGREGATE_CHART_HORIZONTAL_PADDING" :y2="AGGREGATE_CHART_BASELINE_Y" class="household-aggregate-chart__axis household-aggregate-chart__axis--y" />
              <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :y1="AGGREGATE_CHART_BASELINE_Y" :x2="AGGREGATE_CHART_AXIS_END_X" :y2="AGGREGATE_CHART_BASELINE_Y" class="household-aggregate-chart__axis household-aggregate-chart__axis--x" />
              <polyline v-if="aggregateChartDetailCard.config.comparePreviousPeriod && aggregateChartDetailCard.config.showIncomeCumulative" :points="aggregateChartDetailCard.chart.previousIncomePoints" class="household-aggregate-chart__line household-aggregate-chart__line--income household-aggregate-chart__line--previous" />
              <polyline v-if="aggregateChartDetailCard.config.comparePreviousPeriod && aggregateChartDetailCard.config.showExpenseCumulative" :points="aggregateChartDetailCard.chart.previousExpensePoints" class="household-aggregate-chart__line household-aggregate-chart__line--expense household-aggregate-chart__line--previous" />
              <polygon v-if="aggregateChartDetailCard.config.showIncomeCumulative && aggregateChartDetailCard.chart.incomeAreaPoints" :points="aggregateChartDetailCard.chart.incomeAreaPoints" class="household-aggregate-chart__area household-aggregate-chart__area--income" />
              <polygon v-if="aggregateChartDetailCard.config.showExpenseCumulative && aggregateChartDetailCard.chart.expenseAreaPoints" :points="aggregateChartDetailCard.chart.expenseAreaPoints" class="household-aggregate-chart__area household-aggregate-chart__area--expense" />
              <polyline v-if="aggregateChartDetailCard.config.showIncomeCumulative" :points="aggregateChartDetailCard.chart.incomePoints" class="household-aggregate-chart__line household-aggregate-chart__line--income" />
              <polyline v-if="aggregateChartDetailCard.config.showExpenseCumulative" :points="aggregateChartDetailCard.chart.expensePoints" class="household-aggregate-chart__line household-aggregate-chart__line--expense" />
              <line v-if="aggregateChartDetailCard.chart.targetLineY" :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="aggregateChartDetailCard.chart.targetLineY" :y2="aggregateChartDetailCard.chart.targetLineY" class="household-aggregate-chart__target-line" />
              <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(aggregateChartDetailCard.config.comparePreviousPeriod && aggregateChartDetailCard.config.showIncomeCumulative ? aggregateChartDetailCard.chart.previousIncomePointItems : [], 14)" :key="`detail-previous-income-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="4.4" class="household-aggregate-chart__point household-aggregate-chart__point--previous household-aggregate-chart__point--interactive" tabindex="0" @click.stop="selectAggregateChartPoint(point)" @keydown.enter.prevent="selectAggregateChartPoint(point)" @keydown.space.prevent="selectAggregateChartPoint(point)" />
              <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(aggregateChartDetailCard.config.comparePreviousPeriod && aggregateChartDetailCard.config.showExpenseCumulative ? aggregateChartDetailCard.chart.previousExpensePointItems : [], 14)" :key="`detail-previous-expense-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="4.4" class="household-aggregate-chart__point household-aggregate-chart__point--previous household-aggregate-chart__point--interactive" tabindex="0" @click.stop="selectAggregateChartPoint(point)" @keydown.enter.prevent="selectAggregateChartPoint(point)" @keydown.space.prevent="selectAggregateChartPoint(point)" />
              <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(aggregateChartDetailCard.config.showIncomeCumulative ? aggregateChartDetailCard.chart.incomePointItems : [], 14)" :key="`detail-current-income-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="4.8" class="household-aggregate-chart__point household-aggregate-chart__point--income household-aggregate-chart__point--current household-aggregate-chart__point--interactive" tabindex="0" @click.stop="selectAggregateChartPoint(point)" @keydown.enter.prevent="selectAggregateChartPoint(point)" @keydown.space.prevent="selectAggregateChartPoint(point)" />
              <circle v-for="(point, pointIndex) in sampleAggregateChartPointItems(aggregateChartDetailCard.config.showExpenseCumulative ? aggregateChartDetailCard.chart.expensePointItems : [], 14)" :key="`detail-current-expense-${point.date}-${pointIndex}`" :cx="point.x" :cy="point.y" r="4.8" class="household-aggregate-chart__point household-aggregate-chart__point--expense household-aggregate-chart__point--current household-aggregate-chart__point--interactive" tabindex="0" @click.stop="selectAggregateChartPoint(point)" @keydown.enter.prevent="selectAggregateChartPoint(point)" @keydown.space.prevent="selectAggregateChartPoint(point)" />
              <text v-for="(label, labelIndex) in buildAggregateChartLabelItems(aggregateChartDetailCard, 'detail')" :key="label.key || labelIndex" :x="label.x" :y="label.y" text-anchor="middle" :class="['household-aggregate-chart__value-label', `household-aggregate-chart__value-label--${label.seriesClass}`]">{{ label.text }}</text>
              <g v-if="aggregateChartActivePoint" class="household-aggregate-chart__crosshair" aria-hidden="true">
                <line :x1="aggregateChartActivePoint.x" :x2="aggregateChartActivePoint.x" :y1="AGGREGATE_CHART_TOP_PADDING" :y2="AGGREGATE_CHART_BASELINE_Y" />
                <line :x1="AGGREGATE_CHART_HORIZONTAL_PADDING" :x2="AGGREGATE_CHART_AXIS_END_X" :y1="aggregateChartActivePoint.y" :y2="aggregateChartActivePoint.y" />
                <circle :cx="aggregateChartActivePoint.x" :cy="aggregateChartActivePoint.y" r="7" />
                <rect :x="aggregateChartCrosshairLabel(aggregateChartActivePoint).backgroundX" :y="aggregateChartCrosshairLabel(aggregateChartActivePoint).backgroundY" :width="aggregateChartCrosshairLabel(aggregateChartActivePoint).backgroundWidth" :height="aggregateChartCrosshairLabel(aggregateChartActivePoint).backgroundHeight" rx="4" class="household-aggregate-chart__crosshair-label-bg" />
                <text :x="aggregateChartCrosshairLabel(aggregateChartActivePoint).x" :y="aggregateChartCrosshairLabel(aggregateChartActivePoint).y" :text-anchor="aggregateChartCrosshairLabel(aggregateChartActivePoint).anchor" dominant-baseline="middle">{{ aggregateChartCrosshairLabel(aggregateChartActivePoint).text }}</text>
              </g>
            </svg>
          </div>

          <div class="household-aggregate-chart__legend household-aggregate-chart-modal__legend">
            <span v-if="aggregateChartDetailCard.config.showIncomeCumulative"><i class="income"></i>수입 누적</span>
            <span v-if="aggregateChartDetailCard.config.showExpenseCumulative"><i class="expense"></i>지출 누적</span>
            <span v-if="aggregateChartDetailCard.config.comparePreviousPeriod"><i class="previous"></i>지난 기간 비교 {{ aggregateChartDetailCard.chart.previousRangeLabel }}</span>
          </div>

          <aside v-if="aggregateChartActivePoint" class="household-aggregate-chart-modal__selected">
            <span>{{ aggregateChartActivePoint.date }} · {{ aggregateChartActivePoint.seriesLabel }}</span>
            <strong>{{ formatCurrency(aggregateChartActivePoint.amount) }}</strong>
            <p>마우스가 가리키는 X축 시간과 Y축 금액의 교차점입니다. 해당 시점의 누적 {{ aggregateChartActivePoint.seriesLabel }} 금액은 {{ formatCurrency(aggregateChartActivePoint.amount) }}이고, 직전 날짜 대비 증가분은 {{ formatCurrency(aggregateChartActivePoint.dailyAmount) }}입니다.</p>
          </aside>
          <section v-if="aggregateChartSelectedPoint" class="household-aggregate-chart-modal__transactions">
            <header class="household-aggregate-chart-modal__transactions-header">
              <div>
                <span class="household-aggregate-chart-modal__eyebrow">EXPENSES</span>
                <strong>{{ formatShortDate(aggregateChartSelectedPoint.date) }} · 지출 내역</strong>
              </div>
              <span class="household-aggregate-chart-modal__transactions-count">{{ aggregateChartSelectedExpenseEntries.length }}건</span>
            </header>
            <ul v-if="aggregateChartSelectedExpenseEntries.length" class="household-aggregate-chart-modal__transactions-list">
              <li v-for="(entry, entryIndex) in aggregateChartSelectedExpenseEntries" :key="entry.id || entryIndex">
                <div>
                  <strong>{{ entry.title || '지출' }}</strong>
                  <small>
                    <template v-if="entry.entryTime && entry.entryTime !== '00:00'">{{ formatTime(entry.entryTime) }}</template>
                    <template v-if="entry.categoryGroupName || entry.categoryDetailName">
                      <span v-if="entry.entryTime && entry.entryTime !== '00:00'"> · </span>
                      {{ entry.categoryGroupName || '' }}<template v-if="entry.categoryDetailName"> / {{ entry.categoryDetailName }}</template>
                    </template>
                  </small>
                </div>
                <strong class="household-aggregate-chart-modal__transaction-amount">{{ formatCurrency(Math.abs(Number(entry.amount || 0))) }}</strong>
              </li>
            </ul>
            <p v-else class="household-aggregate-chart-modal__transactions-empty">해당 날짜에 지출 내역이 없습니다.</p>
          </section>
        </section>
      </div></Teleport>

              </template>

              <template v-else-if="panel.id === 'calendar'">
                <section
      :class="[
        'panel household-calendar-panel household-calendar-layout household-calendar-panel--content-only',
        { 'household-calendar-layout--amount-only': isAmountOnlyCalendar },
        { 'household-calendar-layout--fit': isFitCalendar },
        { 'household-calendar-layout--week-view': calendarWeekMode !== 'month' },
      ]"
      :style="calendarLayoutStyle"
    >
        <div class="calendar-query-toolbar__heading">
          <h2 :class="{ 'calendar-query-toolbar__title--editing': isLayoutEditMode }">{{ monthLabel }}</h2>
          <div v-if="isLayoutEditMode" class="household-calendar-panel-dragbar">달력 영역</div>
        </div>
      <div ref="calendarShellRef" class="calendar-shell">
        <div class="calendar-scale-frame">
          <div class="calendar-scale-content">
            <div class="calendar">
              <div class="calendar__weekdays">
                <span v-for="weekday in weekdayLabels" :key="weekday">{{ weekday }}</span>
              </div>

              <div class="calendar__weeks">
                <div v-for="(week, weekIndex) in displayedCalendarWeeks" :key="`week-${weekIndex}`" class="calendar__week">
              <article
                v-for="day in week"
                :key="day.date"
                :class="[
                  'calendar__day',
                  {
                    'calendar__day--muted': !day.inCurrentMonth,
                    'calendar__day--active': isExpenseHighlighted(day),
                    'calendar__day--income': isIncomeHighlighted(day),
                    'calendar__day--selected': selectedDate === day.date,
                    'calendar__day--today': day.date === todayIso,
                  },
                ]"
                role="button"
                tabindex="0"
                @click="handleCalendarDayClick(day)"
                @dblclick.prevent="handleSelectDayAndScroll(day)"
                @pointerdown="handleCalendarDayPressStart(day, $event)"
                @pointerup="clearCalendarDayLongPress"
                @pointerleave="clearCalendarDayLongPress"
                @pointercancel="clearCalendarDayLongPress"
                @contextmenu.prevent
                @keydown.enter.prevent="handleSelectDayAndScroll(day)"
              >
                <div class="calendar__day-head">
                  <div class="calendar__day-stamp">
                    <span v-if="getMonthTag(day)" class="calendar__month-tag">{{ getMonthTag(day) }}</span>
                    <strong>{{ day.dayNumber }}</strong>
                  </div>
                  <span v-if="!isAmountOnlyCalendar">{{ day.summary.entryCount }}건</span>
                </div>
                <div class="calendar__expense-block">
                  <span v-if="!isAmountOnlyCalendar" class="calendar__label">{{ getCalendarSummaryLabel() }}</span>
                  <strong class="calendar__expense-total">
                    {{ formatCompactCurrency(getCalendarSummaryAmount(day)) }}
                  </strong>
                </div>
                <div v-if="!isAmountOnlyCalendar" class="calendar__metrics">
                  <div v-if="shouldShowExpenseMetric()" class="calendar__metric calendar__metric--expense">
                    <span>지출</span>
                    <strong class="is-expense">{{ formatCurrency(day.summary.expense) }}</strong>
                  </div>
                  <div v-if="shouldShowIncomeMetric()" class="calendar__metric calendar__metric--income">
                    <span>수입</span>
                    <strong class="is-income">{{ formatCurrency(day.summary.income) }}</strong>
                  </div>
                </div>
                <div
                  :class="[
                    'calendar__bar',
                    {
                      'calendar__bar--income': isIncomeHighlighted(day),
                    },
                  ]"
                >
                  <span :style="{ width: `${getCalendarBarRatio(day)}%` }" />
                </div>
              </article>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

    </section>

              </template>

              <template v-else-if="panel.id === 'sheet'">
                <HouseholdTransactionSheet
                  ref="ledgerSheetRef"
                  :selected-date-label="formatShortDate(selectedDate)"
                  :can-move-to-previous-day="!entryDateMin || selectedDate > entryDateMin"
                  :can-move-to-next-day="!entryDateMax || selectedDate < entryDateMax"
                  :count-label="selectedDateCountLabel"
                  :entries="pagedSelectedDateRows"
                  :focus-entry-id="focusEntryId"
                  :total-entry-count="groupedSelectedDateEntries.length"
                  :has-memo-column="hasSelectedMemoColumn"
                  :has-foreign-entries="hasSelectedForeignEntries"
                  :amount-mode="selectedDayAmountMode"
                  :entry-filter="selectedDayEntryFilter"
                  :sort="selectedDaySort"
                  :selection="selectedDayEntrySelection"
                  :page="selectedDayEntryPage"
                  :page-count="selectedDayEntryPageCount"
                  :format-time="formatTime"
                  :format-payment-method="formatPaymentMethodForSheet"
                  :format-amount-main="formatSheetAmountMain"
                  :format-amount-sub="formatSheetAmountSub"
                  @update:amount-mode="selectedDayAmountMode = $event"
                  @update:entry-filter="selectedDayEntryFilter = $event"
                  @update:sort="selectedDaySort = $event"
                  @update:page="selectedDayEntryPage = $event"
                  @move-day="shiftSheetDate"
                  @edit-entry="handleSheetEditEntry"
                  @share-entry="handleSheetShareEntry"
                  @delete-entry="emit('delete-entry', $event)"
                  @adjust-entry="emit('adjust-entry', $event)"
                  @revert-adjustment="emit('revert-adjustment', $event)"
                  @show-adjustments="emit('show-adjustments', $event)"
                  :category-groups="categoryGroups"
                  :payment-methods="paymentMethods"
                  @ledger-changed="emit('ledger-changed', $event)"
                  @open-settings="openTransactionSheetSettings"
                />
              </template>
            </div>
          </div>
        </div>
      </div>
    </section>

        <Teleport to="body">
          <div
            v-if="isTransactionSheetModalOpen"
            class="transaction-sheet-modal"
            data-no-drag="true" @keydown.esc="closeTransactionSheetModal"
          >
            <HouseholdTransactionSheet
              class="transaction-sheet-modal__dialog"
              role="dialog"
              aria-modal="true"
              aria-label="거래 시트"
              :selected-date-label="formatShortDate(selectedDate)"
              :can-move-to-previous-day="!entryDateMin || selectedDate > entryDateMin"
              :can-move-to-next-day="!entryDateMax || selectedDate < entryDateMax"
              :count-label="selectedDateCountLabel"
              :entries="pagedSelectedDateRows"
              :focus-entry-id="focusEntryId"
              :total-entry-count="groupedSelectedDateEntries.length"
              :has-memo-column="hasSelectedMemoColumn"
              :has-foreign-entries="hasSelectedForeignEntries"
              :amount-mode="selectedDayAmountMode"
              :entry-filter="selectedDayEntryFilter"
              :sort="selectedDaySort"
              :selection="selectedDayEntrySelection"
              :page="selectedDayEntryPage"
              :page-count="selectedDayEntryPageCount"
              :format-time="formatTime"
              :format-payment-method="formatPaymentMethodForSheet"
              :format-amount-main="formatSheetAmountMain"
              :format-amount-sub="formatSheetAmountSub"
              modal
              @update:amount-mode="selectedDayAmountMode = $event"
              @update:entry-filter="selectedDayEntryFilter = $event"
              @update:sort="selectedDaySort = $event"
              @update:page="selectedDayEntryPage = $event"
              @move-day="shiftSheetDate"
              @edit-entry="handleSheetEditEntry"
              @share-entry="handleSheetShareEntry"
              @delete-entry="emit('delete-entry', $event)"
              @adjust-entry="emit('adjust-entry', $event)"
              @revert-adjustment="emit('revert-adjustment', $event)"
              @show-adjustments="emit('show-adjustments', $event)"
              :category-groups="categoryGroups"
              :payment-methods="paymentMethods"
              @ledger-changed="emit('ledger-changed', $event)"
              @open-settings="openTransactionSheetSettings"
              @close="closeTransactionSheetModal"
            />
          </div>
        </Teleport>


        <Teleport to=".app-shell">
        <div
      v-if="receiptOcr?.isOpen"
      class="receipt-ocr-modal"
      data-no-drag="true" @keydown.esc="closeReceiptOcrModal"
      @wheel="handleReceiptOcrModalWheel"
    >
      <section :class="['receipt-ocr-modal__dialog', { 'receipt-ocr-modal__dialog--batch-progress': receiptBatchProgress?.total, 'receipt-ocr-modal__dialog--review-list': receiptOcrView !== 'rules' && receiptVisibleReviewItems.length, 'receipt-ocr-modal__dialog--history-detail': isReceiptHistoryDetailOpen }]" role="dialog" aria-modal="true" aria-labelledby="receipt-ocr-modal-title">
        <header class="receipt-ocr-modal__header">
          <div>
            <p class="receipt-ocr-modal__eyebrow">거래 이미지 AI 분석</p>
            <h2 id="receipt-ocr-modal-title">이미지 분석 및 검수</h2>
          </div>
          <button type="button" class="button button--ghost" data-modal-close @click="closeReceiptOcrModal">닫기</button>
        </header>

        <nav class="receipt-ocr-modal__nav" aria-label="이미지 분석 메뉴">
          <button
            type="button"
            :class="['receipt-ocr-modal__nav-button', { 'is-active': receiptOcrView === 'analyze' }]"
            @click="setReceiptOcrModalView('analyze')"
          >
            이미지 분석하기
          </button>
          <button
            type="button"
            :class="['receipt-ocr-modal__nav-button', { 'is-active': receiptOcrView === 'history' }]"
            aria-label="분석 내용 확인 및 불러오기"
            :aria-describedby="receiptNotificationCount ? 'receipt-review-pending-badge' : undefined"
            @click="setReceiptOcrModalView('history')"
          >
            분석 내용 확인 및 불러오기
            <span v-if="receiptNotificationCount" id="receipt-review-pending-badge" class="receipt-ocr-review-badge" role="status" :aria-label="`새 분석 완료 요청 ${receiptNotificationCount}건`">{{ receiptNotificationCount }}</span>
          </button>
          <button
            type="button"
            :class="['receipt-ocr-modal__nav-button', { 'is-active': receiptOcrView === 'rules' }]"
            @click="setReceiptOcrModalView('rules')"
          >
            나만의 프롬프트 규칙 정하기
          </button>
        </nav>

        <section v-if="receiptBatchProgress?.total" class="receipt-ocr-batch-progress" aria-label="이미지 분석 요청 진행 상태">
          <div class="receipt-ocr-batch-progress__heading" role="status" aria-live="polite" aria-atomic="true">
            <strong>요청 처리 {{ receiptBatchProgress.settled }} / {{ receiptBatchProgress.total }}건</strong>
            <b>{{ receiptBatchProgress.percent }}%</b>
          </div>
          <progress :value="receiptBatchProgress.settled" :max="receiptBatchProgress.total" aria-label="이미지 분석 요청 처리 진행률"></progress>
          <p>완료 {{ receiptBatchProgress.done }}건 · 실패 {{ receiptBatchProgress.failed }}건 · 취소 {{ receiptBatchProgress.cancelled }}건 · 남은 {{ receiptBatchProgress.remaining }}건</p>
          <div class="receipt-ocr-batch-progress__refresh" role="status">
            <small v-if="receiptBatchProgress.phase === 'processing'">
              <template v-if="receiptBatchProgress.currentBatch">{{ receiptBatchProgress.currentBatch }} / {{ receiptBatchProgress.totalBatches }}묶음 · 이번 묶음 {{ receiptBatchProgress.batchSize }}건 · </template>
              관리자 설정에 따라 최대 {{ receiptOcr.concurrency }}건을 동시에 분석합니다. 최대 {{ RECEIPT_MAX_REQUEST_BATCH_SIZE }}건씩 나누어 현재 묶음 처리가 끝나면 다음 묶음을 요청합니다.
            </small>
            <small v-else-if="receiptBatchProgress.phase === 'refreshing'">분석 이력과 검수 대기 건수를 새로고침하고 있습니다.</small>
            <small v-else-if="receiptBatchProgress.phase === 'completed'">분석 이력과 검수 대기 건수를 새로고침했습니다.</small>
            <template v-else-if="receiptBatchProgress.phase === 'refresh-error'">
              <small>요청 처리는 끝났지만 결과 새로고침에 실패했습니다. 현재 분석 결과는 유지됩니다.</small>
              <button type="button" class="button button--secondary" @click="emit('refresh-receipt-results')">새로고침 재시도</button>
            </template>
          </div>
        </section>

        <section v-if="!receiptOcrView" class="receipt-ocr-welcome" aria-label="이미지 분석 시작 안내">
          <div class="receipt-ocr-welcome__intro">
            <p class="receipt-ocr-modal__eyebrow">이미지 선택 · AI 분석 · 검수 후 입력</p>
            <h3>이미지에서 거래 내역을 간편하게 정리하세요.</h3>
            <p>영수증이나 결제 내역을 선택해 분석하고, 내용을 확인한 뒤 가계부에 반영할 수 있습니다.</p>
          </div>
          <div v-if="receiptNotificationCount" class="receipt-ocr-welcome__pending" role="status">
            <span class="receipt-ocr-review-dot" aria-hidden="true"></span>
            <div><strong>새로 완료된 분석 {{ receiptNotificationCount }}건이 있습니다.</strong><p>분석 기록에서 거래 후보를 확인할 수 있습니다.</p></div>
            <button type="button" class="button button--primary" @click="setReceiptOcrModalView('history')">대기 결과 확인</button>
          </div>
          <p v-else-if="receiptOcr?.isReviewSummaryLoading" role="status">검수 대기 내역을 확인하고 있습니다.</p>
          <p v-if="receiptOcr?.reviewSummaryError" class="receipt-ocr-welcome__error" role="alert">{{ receiptOcr.reviewSummaryError }}</p>
          <div class="receipt-ocr-welcome__steps">
            <article><span>01</span><h4>이미지 선택</h4><p>여러 장을 선택하고 이미지마다 요청사항을 추가할 수 있습니다.</p><button type="button" class="button button--secondary" @click="setReceiptOcrModalView('analyze')">이미지 분석 시작</button></article>
            <article><span>02</span><h4>분석 결과 검수</h4><p>완료된 요청을 확인하고 날짜·금액·분류를 수정하세요.</p><button type="button" class="button button--secondary" @click="setReceiptOcrModalView('history')">분석 내역 보기</button></article>
            <article><span>03</span><h4>나만의 입력 규칙</h4><p>자주 쓰는 요청사항과 정리 방식을 미리 설정하세요.</p><button type="button" class="button button--secondary" @click="setReceiptOcrModalView('rules')">프롬프트 규칙 설정</button></article>
          </div>
          <small>가계부 거래는 자동으로 등록되지 않습니다. 분석 결과를 검수한 뒤 ‘승인 후 기입’ 또는 ‘입력칸에 적용’을 선택해 주세요.</small>
        </section>

        <input
          ref="receiptFileInputRef"
          class="receipt-ocr-panel__file"
          type="file"
          accept="image/*"
          multiple
          @change="handleReceiptFileChange"
        />
        <input
          ref="receiptCameraInputRef"
          class="receipt-ocr-panel__file"
          type="file"
          accept="image/*"
          capture="environment"
          @change="handleReceiptFileChange"
        />

        <section v-if="receiptOcrView === 'analyze'" class="receipt-ocr-workspace receipt-ocr-workspace--analyze">
          <p v-if="receiptOcr?.concurrencyError" class="receipt-ocr-history__error" role="alert">{{ receiptOcr.concurrencyError }}</p>
          <div class="receipt-ocr-modal__toolbar receipt-ocr-modal__toolbar--analyze">
            <div class="receipt-ocr-modal__type-group" role="group" aria-label="이미지 유형">
              <span class="receipt-ocr-control-label">분석 유형</span>
              <button
                v-for="option in receiptDocumentTypes"
                :key="option.value"
                type="button"
                :class="['receipt-ocr-modal__type-button', { 'is-active': selectedReceiptDocumentType === option.value }]"
                @click="updateReceiptDocumentType(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
            <div class="receipt-ocr-modal__upload">
              <span class="receipt-ocr-concurrency">최대 동시 분석 {{ receiptOcr?.concurrency || 3 }}건 · 관리자 설정</span>
              <span class="receipt-ocr-control-label receipt-ocr-control-label--upload">이미지 입력</span>
              <label class="receipt-ocr-toggle receipt-ocr-toggle--compact receipt-ocr-existing-style-toggle" title="기존 가계부 입력 형식을 참고합니다. 정확하지 않으면 끄세요.">
                <input
                  type="checkbox"
                  :checked="receiptOcr?.useExistingEntryStyle"
                  @change="updateReceiptExistingEntryStyleEnabled"
                />
                <span>기존 입력 보정</span>
              </label>
              <label v-if="receiptOcr?.useExistingEntryStyle" class="receipt-ocr-existing-style-mode">
                <span>보정 기준</span>
                <select :value="receiptOcr?.existingEntryStyleMode || 'LATEST_OVERALL'" @change="updateReceiptExistingEntryStyleMode">
                  <option value="LATEST_OVERALL">전체 최신 기록</option>
                  <option value="WORKING_DATE">현재 작업 날짜 이전</option>
                </select>
              </label>
              <button type="button" class="button button--secondary" title="저장된 이미지 파일을 선택합니다." @click="openReceiptFilePicker">
                파일에서 선택
              </button>
              <button type="button" class="button button--secondary receipt-ocr-camera-button" title="모바일 기기 카메라로 새 사진을 촬영합니다." @click="openReceiptCameraCapture">
                카메라로 촬영
              </button>
              <button
                type="button"
                class="button button--primary"
                :disabled="!hasReceiptSelectedItems || receiptOcr?.isAnalyzing"
                @click="startReceiptAnalysis"
              >
                {{ receiptOcr?.isAnalyzing ? '분석 중' : '분석 요청하기' }}
              </button>

            </div>
          </div>

          <p v-if="receiptAnalyzeItems.length" class="receipt-ocr-modal__batch-summary" role="status">{{ receiptBatchSummary }}</p>
          <p class="receipt-ocr-modal__empty receipt-ocr-modal__empty--compact">이미지는 최대 {{ RECEIPT_MAX_REQUEST_BATCH_SIZE }}건씩 나누어 요청합니다. {{ RECEIPT_MAX_REQUEST_BATCH_SIZE }}건을 초과하면 다음 묶음으로 자동으로 이어집니다.</p>
          <button v-if="receiptRetryableFailedItems.length" type="button" class="button button--secondary receipt-ocr-retry-failed" :disabled="receiptOcr?.isAnalyzing" @click="emit('retry-failed-receipt-analysis')">실패 건만 재시도 ({{ receiptRetryableFailedItems.length }}건)</button>
          <p v-if="!receiptAnalyzeItems.length" class="receipt-ocr-modal__empty">
            이미지를 선택하면 이곳에 미리보기가 표시됩니다. 분석은 분석 요청하기를 눌러야 시작됩니다.
          </p>
          <p v-else-if="hasReceiptSelectedItems && !receiptOcr?.isAnalyzing" class="receipt-ocr-modal__empty receipt-ocr-modal__empty--compact">
            선택된 이미지 {{ receiptSelectedItems.length }}개가 분석 요청을 기다리고 있습니다.
          </p>
        </section>

        <section
          v-else-if="receiptOcrView === 'history'"
          :class="['receipt-ocr-workspace receipt-ocr-workspace--history', { 'receipt-ocr-workspace--history-detail': isReceiptHistoryDetailOpen }]"
        >
          <template v-if="isReceiptHistoryDetailOpen">
            <div class="receipt-ocr-history-detail__header">
              <button type="button" class="button button--ghost" data-modal-back @click="closeReceiptHistoryDetail">
                &lt; 뒤로가기
              </button>
              <div>
                <strong>{{ receiptHistoryDetailItem?.fileName || receiptHistoryDetailHistory?.fileName || '분석 내용' }}</strong>
                <span>
                  {{ getReceiptDocumentLabel(receiptHistoryDetailItem?.documentType || receiptHistoryDetailHistory?.documentType) }}
                  / {{ getReceiptHistoryStatusLabel(receiptHistoryDetailItem?.analysisStatus || receiptHistoryDetailHistory?.status) }}
                </span>
              </div>
            </div>

            <p v-if="receiptOcr?.historyError" class="receipt-ocr-history__error">{{ receiptOcr.historyError }}</p>
            <p v-if="receiptOcr?.isHistoryDetailLoading" class="receipt-ocr-modal__empty">
              분석 내용을 불러오는 중입니다.
            </p>
            <p v-else-if="!receiptHistoryDetailItem" class="receipt-ocr-modal__empty">
              불러온 상세 내용이 없습니다. 목록으로 돌아가 다시 선택해 주세요.
            </p>

            <div v-else class="receipt-ocr-detail-tools">
              <div class="receipt-ocr-detail-tools__copy">
                <strong>재요청 검수</strong>
                <span>같은 이미지로 다시 검수하며, 기존 요청 묶음과 항목은 유지하고 분석 결과만 갱신합니다.</span>
              </div>
              <div class="receipt-ocr-detail-tools__controls" aria-label="재요청 옵션">
                <label class="receipt-ocr-toggle receipt-ocr-toggle--compact receipt-ocr-existing-style-toggle" title="기존 가계부 입력 형식을 참고합니다. 정확하지 않으면 끄세요.">
                  <input
                    type="checkbox"
                    :checked="receiptOcr?.useExistingEntryStyle"
                    @change="updateReceiptExistingEntryStyleEnabled"
                  />
                  <span>기존 입력 보정</span>
                </label>
                <label v-if="receiptOcr?.useExistingEntryStyle" class="receipt-ocr-existing-style-mode">
                  <span>보정 기준</span>
                  <select :value="receiptOcr?.existingEntryStyleMode || 'LATEST_OVERALL'" @change="updateReceiptExistingEntryStyleMode">
                    <option value="LATEST_OVERALL">전체 최신 기록</option>
                    <option value="WORKING_DATE">현재 작업 날짜 이전</option>
                  </select>
                </label>
                <label class="receipt-ocr-toggle receipt-ocr-toggle--compact">
                  <input
                    type="checkbox"
                    :checked="receiptOcr?.rerunPromptEnabled"
                    @change="updateReceiptRerunPromptEnabled"
                  />
                  <span>재요청 요청사항</span>
                </label>
              </div>
              <textarea
                v-if="receiptOcr?.rerunPromptEnabled"
                class="receipt-ocr-detail-tools__prompt"
                :value="receiptOcr?.rerunPrompt || ''"
                rows="2"
                placeholder="재검수할 때 반영할 요청사항을 입력하세요."
                @input="updateReceiptRerunPrompt"
              ></textarea>
              <button
                type="button"
                class="button button--secondary receipt-ocr-detail-tools__action"
                :disabled="!canRerunReceiptItem(receiptHistoryDetailItem) || receiptOcr?.isAnalyzing"
                :title="getReceiptRerunTitle(receiptHistoryDetailItem)"
                @click="requestReceiptRerun(receiptHistoryDetailItem)"
              >
                재요청 검수
              </button>
            </div>
          </template>

          <template v-else>
            <section class="receipt-ocr-history" aria-label="이미지 분석 기록">
              <div class="receipt-ocr-history__header receipt-history-view-toolbar">
                <strong>분석 내역</strong>
                <button
                  type="button"
                  class="button button--ghost"
                  :disabled="receiptOcr?.isHistoryLoading"
                  @click="emit('load-receipt-history', 0)"
                >
                  {{ receiptOcr?.isHistoryLoading ? '불러오는 중...' : '기록 새로고침' }}
                </button>
                <div class="receipt-history-view-toolbar__modes" role="group" aria-label="분석 내역 보기 방식">
                  <button type="button" :class="['button', { 'button--primary': receiptHistoryView.mode === 'list' }]" :aria-pressed="receiptHistoryView.mode === 'list'" @click="updateReceiptHistoryView({ mode: 'list' })">리스트로 보기</button>
                  <button type="button" :class="['button', { 'button--primary': receiptHistoryView.mode === 'blocks' }]" :aria-pressed="receiptHistoryView.mode === 'blocks'" @click="updateReceiptHistoryView({ mode: 'blocks' })">블록으로 보기</button>
                </div>
                <div v-if="receiptHistoryView.mode === 'blocks'" class="receipt-history-view-toolbar__sizes" role="group" aria-label="분석 이미지 블록 크기">
                  <button v-for="size in receiptHistorySizes" :key="size.value" type="button" :class="['button', { 'button--primary': receiptHistoryView.size === size.value }]" :aria-pressed="receiptHistoryView.size === size.value" @click="updateReceiptHistoryView({ size: size.value })">{{ size.label }}</button>
                </div>
              </div>
              <p v-if="receiptOcr?.historyError" class="receipt-ocr-history__error">{{ receiptOcr.historyError }}</p>
              <div v-if="receiptHistoryGroups.length" class="receipt-ocr-history__groups receipt-ocr-history__list--index">
                <section v-for="group in receiptHistoryGroups" :key="group.key" :class="['receipt-ocr-history__date-group', { 'receipt-history-album': receiptHistoryView.mode === 'blocks' }, `receipt-history-size--${receiptHistoryView.size}`]">
                  <header class="receipt-ocr-history__date-header">
                    <strong>{{ group.label }}</strong>
                    <span>이 페이지 {{ group.batches.length }}묶음 · {{ group.items.length }}건 표시</span>
                  </header>
                  <section v-for="batch in group.batches" :key="batch.key" :class="['receipt-ocr-history__request-group', { 'receipt-ocr-history__request-group--single': batch.totalCount === 1 }]" :data-request-count="batch.totalCount" :aria-label="batch.isLegacy ? '개별 요청 1건' : `${batch.totalCount}건 요청 묶음`">
                    <header class="receipt-ocr-history__request-header">
                      <div><strong>{{ batch.isLegacy ? '개별 요청 1건' : `${batch.totalCount}건 요청 묶음` }}</strong><time>{{ formatReceiptBatchTime(batch) }}</time></div>
                      <span>{{ batch.items.length < batch.totalCount ? '현재 페이지 · ' : '' }}{{ receiptBatchStatusLabel(batch) }}</span>
                    </header>
                    <p v-if="batch.isLegacy" class="receipt-ocr-history__request-note">묶음 정보가 없는 이전 내역 또는 개별 요청입니다.</p>
                    <p v-else-if="batch.items.length < batch.totalCount" class="receipt-ocr-history__request-note">이 페이지에 {{ batch.items.length }}/{{ batch.totalCount }}건 표시 · 나머지는 요청 대기·다른 페이지·삭제/취소 내역일 수 있습니다.</p>
                  <template v-if="receiptHistoryView.mode === 'list'">
                  <article
                    v-for="history in batch.items"
                    :key="history.id"
                    :class="['receipt-ocr-history__item', { 'is-disabled': normalizeReceiptHistoryStatus(history.status) === 'PROCESSING' }]"
                    @click="openReceiptHistoryDetail(history)"
                  >
                    <div>
                      <strong class="receipt-history-row__file"><b>{{ history.fileName || ('분석 기록 #' + history.id) }}</b><time>요청 {{ formatReceiptHistoryRequestTime(history) }}</time></strong>
                      <span>{{ getReceiptDocumentLabel(history.documentType) }} / {{ getReceiptHistoryStatusLabel(history.status) }}</span>
                      <span
                        :class="['receipt-ocr-history__usage-badge', { 'is-used': getReceiptHistoryUsageState(history).isUsed, 'is-complete': getReceiptHistoryUsageState(history).isComplete }]"
                        :title="getReceiptHistoryUsageTitle(history)"
                      >
                        {{ getReceiptHistoryUsageLabel(history) }}
                      </span>
                      <small>{{ history.summary || history.errorMessage || '저장된 분석 요청' }}</small>
                    </div>
                    <div class="receipt-ocr-history__actions">
                      <button
                        type="button"
                        class="button button--secondary"
                        :disabled="normalizeReceiptHistoryStatus(history.status) === 'PROCESSING'"
                        @click.stop="openReceiptHistoryDetail(history)"
                      >
                        {{ normalizeReceiptHistoryStatus(history.status) === 'PROCESSING' ? '처리 중' : '내용 보기' }}
                      </button>
                      <button
                        v-if="isReceiptHistoryCancellable(history)"
                        type="button"
                        class="button button--ghost"
                        @click.stop="emit('cancel-receipt-history', history.id)"
                      >
                        요청 취소
                      </button>
                      <button
                        v-if="!isReceiptHistoryCancellable(history)"
                        type="button"
                        class="button button--danger"
                        @click.stop="emit('delete-receipt-history', history)"
                      >
                        삭제
                      </button>
                    </div>
                  </article>
                  </template>
                  <div v-else :class="['receipt-history-blocks', `receipt-history-blocks--${receiptHistoryView.size}`]">
                    <article v-for="history in batch.items" :key="history.id" class="receipt-history-tile" :data-history-id="history.id">
                      <button type="button" class="receipt-history-tile__open" :aria-label="`${history.fileName || ('분석 기록 #' + history.id)} 내용 보기`" :disabled="isReceiptHistoryCancellable(history)" @click="openReceiptHistoryDetail(history)">
                        <ReceiptHistoryThumbnail :history="history" />
                        <div class="receipt-history-tile__caption">
                          <strong :title="history.summary || history.fileName || ('분석 기록 #' + history.id)">{{ receiptHistoryTileSummary(history) }}</strong>
                          <div><b>{{ getReceiptHistoryStatusLabel(history.status) }}</b><time>{{ formatReceiptHistoryRequestTime(history) }}</time></div>
                        </div>
                      </button>
                      <footer class="receipt-history-tile__footer">
                        <small :title="getReceiptHistoryUsageTitle(history)">{{ getReceiptHistoryUsageLabel(history) }}</small>
                        <button v-if="isReceiptHistoryCancellable(history)" type="button" class="button button--ghost" @click="emit('cancel-receipt-history', history.id)">요청 취소</button>
                        <button v-else type="button" class="button button--danger" @click="emit('delete-receipt-history', history)">삭제</button>
                      </footer>
                    </article>
                  </div>
                  </section>
                </section>
              </div>
              <p v-else-if="!receiptOcr?.isHistoryLoading" class="receipt-ocr-history__empty">
                아직 저장된 이미지 분석 기록이 없습니다.
              </p>
              <div v-if="receiptOcr?.historyTotalPages > 1" class="receipt-ocr-history__pagination">
                <button
                  type="button"
                  class="button button--ghost"
                  :disabled="receiptOcr?.isHistoryLoading || receiptOcr?.historyPage <= 0"
                  @click="emit('load-receipt-history', Math.max(0, (receiptOcr?.historyPage || 0) - 1))"
                >
                  이전
                </button>
                <span>{{ (receiptOcr?.historyPage || 0) + 1 }} / {{ receiptOcr?.historyTotalPages || 1 }}</span>
                <button
                  type="button"
                  class="button button--ghost"
                  :disabled="receiptOcr?.isHistoryLoading || (receiptOcr?.historyPage || 0) >= (receiptOcr?.historyTotalPages || 1) - 1"
                  @click="emit('load-receipt-history', (receiptOcr?.historyPage || 0) + 1)"
                >
                  다음
                </button>
              </div>
            </section>
          </template>
        </section>
        <section v-else-if="receiptOcrView === 'rules'" class="receipt-ocr-workspace receipt-ocr-workspace--rules">
          <div class="receipt-ocr-prompt-box receipt-ocr-prompt-box--rules">
            <div class="receipt-ocr-rule-presets__header">
              <label class="receipt-ocr-toggle">
                <input
                  type="checkbox"
                  :checked="receiptOcr?.promptRulesEnabled"
                  :disabled="!receiptActivePromptRulePreset"
                  @change="updateReceiptPromptRulesEnabled"
                />
                <span>선택한 프롬프트 규칙 사용</span>
              </label>
              <span class="receipt-ocr-rule-presets__count">{{ receiptPromptRulePresets.length }}/5개</span>
            </div>

            <div class="receipt-ocr-rule-presets__toolbar">
              <label class="receipt-ocr-rule-presets__select">
                <span>사용할 프리셋</span>
                <select
                  :value="receiptOcr?.activePromptRulePresetId || ''"
                  :disabled="!receiptPromptRulePresets.length"
                  @change="selectReceiptPromptRulePreset"
                >
                  <option v-if="!receiptPromptRulePresets.length" value="">저장된 프리셋 없음</option>
                  <option v-for="preset in receiptPromptRulePresets" :key="preset.id" :value="preset.id">
                    {{ preset.name || '이름 없음' }}
                  </option>
                </select>
              </label>
              <button
                class="button"
                type="button"
                :disabled="!canAddReceiptPromptRulePreset"
                @click="addReceiptPromptRulePreset"
              >
                새 프리셋
              </button>
            </div>

            <template v-if="receiptActivePromptRulePreset">
              <div class="receipt-ocr-rule-presets__editor-header">
                <label class="receipt-ocr-rule-presets__name">
                  <span>프리셋 이름</span>
                  <input
                    :value="receiptActivePromptRulePreset.name"
                    maxlength="40"
                    placeholder="프리셋 이름"
                    @input="updateReceiptPromptRulePresetName"
                  />
                </label>
                <button class="button button--danger" type="button" @click="deleteReceiptPromptRulePreset">삭제</button>
              </div>
              <label class="receipt-ocr-rule-presets__content">
                <span>프롬프트 규칙</span>
                <textarea
                  :value="receiptActivePromptRulePreset.prompt || ''"
                  rows="12"
                  maxlength="3000"
                  placeholder="예: 네이버페이 결제 내역은 제목을 '네이버페이 : 상품명' 형식으로 정리한다. 메모에는 원문 상태, 상품명, 상세 금액, 날짜/시간을 보이는 그대로 남긴다. 결제수단은 카드/계좌가 명시된 경우에만 채운다."
                  @input="updateReceiptPromptRules"
                ></textarea>
              </label>
              <p class="receipt-ocr-prompt-box__hint">
                현재 선택한 프리셋 하나만 새 분석과 재요청에 적용됩니다.
              </p>
            </template>
            <div v-else class="receipt-ocr-rule-presets__empty">
              <strong>저장된 프리셋이 없습니다.</strong>
              <span>새 프리셋을 추가해 규칙을 작성하세요.</span>
            </div>
            <p v-if="!canAddReceiptPromptRulePreset" class="receipt-ocr-prompt-box__hint">
              최대 5개까지 저장할 수 있습니다. 새로 추가하려면 기존 프리셋을 수정하거나 삭제하세요.
            </p>
          </div>
        </section>

        <div v-if="receiptOcrView !== 'rules' && receiptVisibleReviewItems.length" :class="['receipt-ocr-modal__list', { 'receipt-ocr-modal__list--detail': isReceiptHistoryDetailOpen }]">
          <article
            v-for="item in receiptVisibleReviewItems"
            :key="item.id"
            :class="['receipt-ocr-review-card', `receipt-ocr-review-card--${item.status}`, { 'receipt-ocr-review-card--detail': isReceiptHistoryDetailOpen }]"
          >
            <div class="receipt-ocr-review-card__header">
              <div>
                <strong>{{ item.fileName }}</strong>
                <span>{{ getReceiptDocumentLabel(item.documentType) }}<template v-if="item.fromHistory"> / 저장 기록</template></span>
              </div>
              <div class="receipt-ocr-review-card__actions">
                <span v-if="item.status === 'selected'" class="receipt-ocr-review-card__status">분석 요청 전</span>
                <span v-else-if="item.status === 'queued'" class="receipt-ocr-review-card__status">대기 중</span>
                <span v-else-if="item.status === 'analyzing'" class="receipt-ocr-review-card__status">분석 중</span>
                <span v-else-if="item.status === 'cancelled'" class="receipt-ocr-review-card__status receipt-ocr-review-card__status--error">취소됨</span>
                <span v-else-if="item.status === 'error'" class="receipt-ocr-review-card__status receipt-ocr-review-card__status--error">실패</span>
                <span v-else class="receipt-ocr-review-card__status">{{ item.suggestedEntries.length ? '완료 ' + item.suggestedEntries.length + '건' : '후보 없음' }}</span>
                <button
                  v-if="item.status === 'done'"
                  type="button"
                  class="button button--secondary"
                  :disabled="!canRerunReceiptItem(item)"
                  :title="getReceiptRerunTitle(item)"
                  @click="requestReceiptRerun(item)"
                >
                  재요청
                </button>
                <button type="button" class="button button--ghost" @click="removeReceiptAnalysis(item.id)">제거</button>
                <button v-if="item.status === 'error' && item.sourceFile" type="button" class="button button--secondary" :disabled="receiptOcr?.isAnalyzing" @click="emit('retry-failed-receipt-analysis', { itemIds: [item.id] })">실패 재시도</button>
              </div>
            </div>

            <div class="receipt-ocr-review-card__body">
              <aside class="receipt-ocr-review-card__preview">
                <img v-if="item.previewUrl" :src="item.previewUrl" :alt="item.fileName" loading="lazy" decoding="async" />
                <div v-else class="receipt-ocr-review-card__preview-empty">이미지 없음</div>
                <div class="receipt-ocr-review-card__steps">
                  <span class="is-complete">이미지 업로드</span>
                  <span :class="{ 'is-complete': item.rawText, 'is-active': item.status === 'analyzing' }">이미지 내용 추출</span>
                  <span :class="{ 'is-complete': item.status === 'done', 'is-active': item.status === 'analyzing' }">AI 항목 분석</span>
                </div>
                <section v-if="item.status === 'done' && !item.error" class="receipt-ocr-text-panel receipt-ocr-text-panel--preview">
                  <div class="receipt-ocr-text-panel__header">
                    <strong>AI 추출 내용</strong>
                    <span>{{ formatReceiptOcrTiming(item.timing) }}</span>
                  </div>
                  <pre>{{ item.rawText || '추출된 내용이 없습니다.' }}</pre>
                </section>
              </aside>

              <div class="receipt-ocr-review-card__analysis">
                <div v-if="item.status === 'selected'" class="receipt-ocr-selected-prompt">
                  <p class="receipt-ocr-review-card__message">
                    이미지가 선택되었습니다. 이 이미지에만 적용할 요청사항을 설정한 뒤 분석 요청하기를 눌러 주세요.
                  </p>
                  <div class="receipt-ocr-prompt-box receipt-ocr-prompt-box--item">
                    <label class="receipt-ocr-toggle receipt-ocr-toggle--compact receipt-ocr-toggle--item">
                      <input
                        type="checkbox"
                        :checked="item.requestPromptEnabled"
                        @change="updateReceiptItemPromptEnabled(item, $event)"
                      />
                      <span>이 이미지 요청사항</span>
                    </label>
                    <div v-if="item.requestPromptEnabled" class="receipt-ocr-prompt-box__body receipt-ocr-prompt-box__body--inline">
                      <label v-if="receiptPromptHistory.length" class="field receipt-ocr-prompt-history">
                        <span class="field__label">지난 요청사항</span>
                        <select @change="selectReceiptItemPromptHistory(item, $event)">
                          <option value="">최근 요청사항 선택</option>
                          <option v-for="prompt in receiptPromptHistory" :key="prompt" :value="prompt">
                            {{ prompt }}
                          </option>
                        </select>
                      </label>
                      <textarea
                        :value="item.requestPrompt || ''"
                        rows="4"
                        placeholder="예: 이 이미지는 네이버페이 형식으로 제목을 정리하고, 메모에는 원문 상태와 상세 금액을 남겨줘."
                        @input="updateReceiptItemPrompt(item, $event)"
                      ></textarea>
                    </div>
                  </div>
                </div>
                <p v-else-if="item.status === 'queued'" class="receipt-ocr-review-card__message">
                  동시 요청 자리가 생기면 이 이미지를 AI 서버로 보냅니다.
                </p>
                <p v-else-if="item.status === 'analyzing'" class="receipt-ocr-review-card__message">
                  AI가 이미지에서 거래 항목을 추출하고 있습니다.
                </p>
                <p v-else-if="item.status === 'cancelled'" class="receipt-ocr-review-card__message receipt-ocr-review-card__message--error">
                  취소된 이미지 분석 요청입니다. 기록 확인만 가능하고 입력칸 적용은 막혀 있습니다.
                </p>
                <p v-else-if="item.error" class="receipt-ocr-review-card__message receipt-ocr-review-card__message--error">
                  {{ item.error }}
                </p>
                <div v-else class="receipt-ocr-review-card__columns">
                  <section class="receipt-ocr-review-card__entries">
                    <p v-if="!item.suggestedEntries?.length" class="receipt-ocr-review-card__message">
                      AI가 입력 가능한 거래 후보를 찾지 못했습니다. 이미지가 선명한지 확인하고 다시 요청해 주세요.
                    </p>
                    <div v-if="formatReceiptLineItemSummary(item.lineItems)" class="receipt-ocr-line-items">
                      <strong>구매 항목</strong>
                      <span>{{ formatReceiptLineItemSummary(item.lineItems) }}</span>
                    </div>

                    <nav v-if="getReceiptReviewPage(item).totalPages > 1" class="receipt-ocr-review-pagination" aria-label="거래 후보 페이지">
                      <button type="button" class="button button--ghost" :disabled="getReceiptReviewPage(item).page === 0" @click="setReceiptReviewPage(item, getReceiptReviewPage(item).page - 1)">이전 거래</button>
                      <span>{{ getReceiptReviewPage(item).start + 1 }}–{{ getReceiptReviewPage(item).end }} / {{ getReceiptReviewPage(item).total }}건</span>
                      <button type="button" class="button button--ghost" :disabled="getReceiptReviewPage(item).page + 1 >= getReceiptReviewPage(item).totalPages" @click="setReceiptReviewPage(item, getReceiptReviewPage(item).page + 1)">다음 거래</button>
                    </nav>
                    <section
                      v-for="{ entry, entryIndex } in getReceiptReviewPage(item).entries"
                      :key="`${item.id}-${entryIndex}`"
                      :class="['receipt-ocr-review-entry', { 'is-applied': isReceiptReviewEntryAppliedToForm(item, entryIndex), 'is-approved': isReceiptReviewEntryApproved(item, entryIndex) }]"
                    >
                      <div class="receipt-ocr-review-entry__title">
                        <span>검수 거래 {{ entryIndex + 1 }}</span>
                        <span v-if="getReceiptReviewEntryMarkerLabel(item, entryIndex)" class="receipt-ocr-review-entry__applied">{{ getReceiptReviewEntryMarkerLabel(item, entryIndex) }}</span>
                        <div class="receipt-ocr-review-entry__actions">
                          <button
                            type="button"
                            class="button button--primary"
                            :disabled="!canUseReceiptEntry(item, entry) || isSubmitting"
                            @click="approveReceiptSuggestion(entry, item, entryIndex)"
                          >
                            승인 후 기입
                          </button>
                          <button
                            type="button"
                            class="button button--secondary"
                            :disabled="!canUseReceiptEntry(item, entry)"
                            @click="applyReceiptSuggestion({ ...entry, analysisId: item.analysisId, reviewItemId: item.id, reviewEntryIndex: entryIndex, analysisStatus: item.analysisStatus })"
                          >
                            입력칸에 적용
                          </button>
                        </div>
                      </div>
                      <p v-if="!canUseReceiptEntry(item, entry)" class="receipt-ocr-review-entry__guard">
                        제목과 금액을 확인해야 거래 내역에 기입할 수 있습니다.
                      </p>
                      <div class="receipt-ocr-review-entry__grid">
                        <label class="field receipt-ocr-review-entry__field--type">
                          <span class="field__label">구분</span>
                          <select
                            :value="entry.entryType"
                            @change="updateReceiptReviewEntry(item.id, entryIndex, 'entryType', $event.target.value)"
                          >
                            <option value="EXPENSE">지출</option>
                            <option value="INCOME">수입</option>
                          </select>
                        </label>
                        <label class="field receipt-ocr-review-entry__field--date">
                          <span class="field__label">날짜</span>
                          <input
                            :value="entry.entryDate"
                            type="date"
                            @input="updateReceiptReviewEntry(item.id, entryIndex, 'entryDate', $event.target.value)"
                          />
                        </label>
                        <label class="field receipt-ocr-review-entry__field--time">
                          <span class="field__label">시간</span>
                          <input
                            :value="entry.entryTime"
                            type="text"
                            inputmode="numeric"
                            placeholder="15:34"
                            @input="updateReceiptReviewEntry(item.id, entryIndex, 'entryTime', $event.target.value)"
                          />
                        </label>
                        <div v-if="entry.foreignCurrencyCode && Number(entry.foreignAmount || entry.amount) > 0" class="receipt-ocr-review-entry__storage field field--full">
                          <span class="field__label">&#51200;&#51109; &#48169;&#49885;</span>
                          <div class="receipt-ocr-review-entry__storage-options">
                            <label>
                              <input type="checkbox" :checked="entry.storageMode === 'KRW'" @change="updateReceiptReviewEntry(item.id, entryIndex, 'storageMode', 'KRW')" />
                              <span>&#50896;&#54868;&#47196; &#51200;&#51109;</span>
                            </label>
                            <label>
                              <input type="checkbox" :checked="entry.storageMode === 'FOREIGN'" @change="updateReceiptReviewEntry(item.id, entryIndex, 'storageMode', 'FOREIGN')" />
                              <span>&#50808;&#54868;&#47196; &#51200;&#51109;</span>
                            </label>
                          </div>
                          <small>&#50808;&#54868;&#47196; &#51200;&#51109;&#54616;&#47732; &#50896;&#44552;&#50529;&#44284; &#54872;&#50984; &#44592;&#51456; &#50896;&#54868; &#54872;&#49328;&#50529;&#51012; &#54632;&#44760; &#51200;&#51109;&#54633;&#45768;&#45796;&#46;</small>
                        </div>
                        <label v-if="entry.storageMode === 'FOREIGN'" class="field receipt-ocr-review-entry__field--currency">
                          <span class="field__label">&#50808;&#54868; &#53685;&#54868;</span>
                          <select :value="entry.foreignCurrencyCode" @change="updateReceiptReviewEntry(item.id, entryIndex, 'foreignCurrencyCode', $event.target.value)">
                            <option v-if="!foreignCurrencyOptions.includes(entry.foreignCurrencyCode)" :value="entry.foreignCurrencyCode">{{ entry.foreignCurrencyCode }}</option>
                            <option v-for="currency in foreignCurrencyOptions" :key="currency" :value="currency">{{ currency }}</option>
                          </select>
                        </label>
                        <label class="field receipt-ocr-review-entry__field--amount">
                          <span class="field__label">금액</span>
                          <input
                            :value="entry.storageMode === 'FOREIGN' ? entry.foreignAmount : entry.amount"
                            type="number"
                            min="0"
                            step="100"
                            @input="updateReceiptReviewEntry(item.id, entryIndex, entry.storageMode === 'FOREIGN' ? 'foreignAmount' : 'amount', $event.target.value)"
                          />
                        </label>
                        <label class="field receipt-ocr-review-entry__field--category">
                          <span class="field__label">대분류</span>
                          <select
                            :value="entry.categoryGroupId"
                            @change="updateReceiptReviewEntry(item.id, entryIndex, 'categoryGroupId', $event.target.value)"
                          >
                            <option value="">대분류 선택</option>
                            <option v-for="group in getReceiptReviewGroups(entry.entryType)" :key="group.id" :value="String(group.id)">
                              {{ group.name }}
                            </option>
                          </select>
                        </label>
                        <label class="field receipt-ocr-review-entry__field--category">
                          <span class="field__label">분류</span>
                          <select
                            :value="entry.categoryDetailId"
                            @change="updateReceiptReviewEntry(item.id, entryIndex, 'categoryDetailId', $event.target.value)"
                          >
                            <option value="">분류 없음</option>
                            <option v-for="detail in getReceiptReviewDetails(entry)" :key="detail.id" :value="String(detail.id)">
                              {{ detail.name }}
                            </option>
                          </select>
                        </label>
                        <label v-if="entry.entryType !== 'INCOME'" class="field receipt-ocr-review-entry__field--payment">
                          <span class="field__label">결제수단</span>
                          <select
                            :value="entry.paymentMethodId"
                            @change="updateReceiptReviewEntry(item.id, entryIndex, 'paymentMethodId', $event.target.value)"
                          >
                            <option value="">결제수단 선택</option>
                            <option v-for="method in paymentMethods" :key="method.id" :value="String(method.id)">
                              {{ method.name }}
                            </option>
                          </select>
                        </label>
                        <label class="field field--full">
                          <span class="field__label">제목</span>
                          <input
                            :value="entry.title"
                            type="text"
                            @input="updateReceiptReviewEntry(item.id, entryIndex, 'title', $event.target.value)"
                          />
                        </label>
                        <label class="field field--full">
                          <span class="field__label">메모</span>
                          <textarea
                            :value="entry.memo"
                            rows="4"
                            @input="updateReceiptReviewEntry(item.id, entryIndex, 'memo', $event.target.value)"
                          ></textarea>
                        </label>
                      </div>
                    </section>

                    <div v-if="item.warnings?.length" class="receipt-ocr-result__warnings">
                      <span v-for="warning in item.warnings" :key="warning">{{ warning }}</span>
                    </div>
                  </section>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>
    </div>
        </Teleport>
  </div>
</template>

<style scoped>
.receipt-ocr-review-entry.is-applied,
.receipt-ocr-review-entry.is-approved {
  border-color: #6dff9d;
  box-shadow: 0 0 0 2px rgba(109, 255, 157, 0.52), 0 0 24px rgba(109, 255, 157, 0.26), 0 16px 34px rgba(35, 160, 95, 0.18);
}

.receipt-ocr-review-entry__applied {
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  padding: 0.25rem 0.6rem;
  background: rgba(109, 255, 157, 0.2);
  color: #b8ffd0;
  font-size: 0.78rem;
  font-weight: 800;
  white-space: nowrap;
}

.receipt-ocr-review-entry__guard {
  margin: 0.35rem 0 0;
  color: #f7c56b;
  font-size: 0.82rem;
  font-weight: 700;
}
.receipt-ocr-review-entry__storage {
  display: grid;
  gap: 0.45rem;
}

.receipt-ocr-review-entry__storage-options {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 0.9rem;
}

.receipt-ocr-review-entry__storage-options label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  color: var(--text);
  font-size: 0.86rem;
  font-weight: 800;
}

.receipt-ocr-review-entry__storage input {
  width: auto;
  min-height: auto;
  margin: 0;
}

.receipt-ocr-review-entry__storage small {
  color: var(--text-soft);
  font-size: 0.78rem;
}
</style>
