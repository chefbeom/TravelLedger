import { widgetFrame } from './calendarDirectEditing.js'
import { widgetGridSize } from './calendarWidgetGrid.js'

export const AGGREGATE_WIDGET_COUNT = 6
export const AGGREGATE_WIDGET_PERIODS = [
  { value: 'YEAR', label: '올해' }, { value: 'QUARTER', label: '이번 분기' },
  { value: 'MONTH', label: '이번 달' }, { value: 'WEEK', label: '이번 주' }, { value: 'DAY', label: '오늘' },
]
export const AGGREGATE_WIDGET_AMOUNT_TYPES = [
  { value: 'NET', label: '전체' }, { value: 'INCOME', label: '수입' }, { value: 'EXPENSE', label: '지출' },
]
const KINDS = new Set(['NONE', 'TOTAL', 'PAYMENT_METHOD', 'MONTHLY_CUMULATIVE_CHART', 'MONTHLY_GOAL'])
const TEXT_SIZES = new Set(['SMALL', 'MEDIUM', 'LARGE'])
const TEXT_COLORS = new Set(['DEFAULT', 'MINT', 'SKY', 'GOLD', 'PINK'])
const CHART = 'MONTHLY_CUMULATIVE_CHART'
const LEGACY_COLUMNS = 8

function integerInRange(value, fallback, min, max) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback
}
const chartWidth = width => integerInRange(width, 2, 2, 4)
const lastLegacyColumn = width => LEGACY_COLUMNS - width + 1
const flag = (value, fallback) => value === true || value === 'true' ? true : value === false || value === 'false' ? false : Boolean(fallback)

function widgetSettingsContext(paymentMethods) {
  const firstPaymentId = paymentMethods[0] ? String(paymentMethods[0].id) : ''
  const base = {
    period: 'MONTH', paymentMethodId: '', amountType: 'EXPENSE', monthlyExpenseTarget: 0, singleExpenseLimit: 0,
    showIncomeCumulative: true, showExpenseCumulative: true, comparePreviousPeriod: false, chartMaxAmount: 0,
    textSize: 'MEDIUM', textColor: 'DEFAULT', layoutW: 1,
  }
  const defaults = [
    { kind: 'PAYMENT_METHOD', paymentMethodId: firstPaymentId, layoutX: 1, cardColumns: 2, cardRows: 1 },
    { kind: 'MONTHLY_GOAL', layoutX: 2, cardColumns: 2, cardRows: 1 },
    { kind: 'TOTAL', layoutX: 3, cardColumns: 2, cardRows: 1 },
    { kind: CHART, amountType: 'NET', layoutW: 2, layoutX: 4, cardColumns: 3, cardRows: 1 },
    { kind: 'NONE', layoutX: 6 },
    { kind: 'NONE', layoutX: 7 },
  ].map((config, index) => ({ ...base, ...config, id: `aggregate-${index + 1}`, layoutOrder: index + 1 }))
  return { defaults, firstPaymentId, paymentIds: new Set(paymentMethods.map(item => String(item.id))) }
}

function positiveAmount(value, cap = Infinity) {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? Math.min(cap, Math.round(number)) : 0
}

export const normalizeAggregateTargetAmount = value => positiveAmount(value)
export const normalizeAggregateChartMaxAmount = value => positiveAmount(value, Number.MAX_SAFE_INTEGER)

function normalizeWidget(input, settings, index) {
  const base = settings.defaults[index], value = input ?? {}
  const kind = KINDS.has(value.kind) ? value.kind : base.kind
  const isChart = kind === CHART, isGoal = kind === 'MONTHLY_GOAL'
  const isInactive = kind === 'NONE'
  const paymentId = String(value.paymentMethodId ?? '')
  const period = AGGREGATE_WIDGET_PERIODS.some(item => item.value === value.period) ? value.period : base.period
  const amountType = AGGREGATE_WIDGET_AMOUNT_TYPES.some(item => item.value === value.amountType) ? value.amountType : base.amountType
  const showIncomeCumulative = !isChart || flag(value.showIncomeCumulative, base.showIncomeCumulative)
  const baseWidth = integerInRange(value.layoutW ?? base.layoutW, base.layoutW, 1, LEGACY_COLUMNS)
  const layoutW = isChart ? chartWidth(baseWidth) : 1
  const beforeX = integerInRange(value.layoutX ?? base.layoutX, base.layoutX, 1, lastLegacyColumn(baseWidth))
  return {
    id: value.id || base.id, kind,
    period: isInactive || isGoal ? 'MONTH' : period,
    paymentMethodId: kind !== 'PAYMENT_METHOD' ? '' : settings.paymentIds.has(paymentId) ? paymentId : base.paymentMethodId || settings.firstPaymentId,
    amountType: isChart ? 'NET' : isInactive || isGoal ? 'EXPENSE' : amountType,
    monthlyExpenseTarget: isGoal ? normalizeAggregateTargetAmount(value.monthlyExpenseTarget ?? base.monthlyExpenseTarget) : 0,
    singleExpenseLimit: isGoal ? normalizeAggregateTargetAmount(value.singleExpenseLimit ?? base.singleExpenseLimit) : 0,
    showIncomeCumulative,
    showExpenseCumulative: !isChart || !showIncomeCumulative || flag(value.showExpenseCumulative, base.showExpenseCumulative),
    comparePreviousPeriod: isChart && flag(value.comparePreviousPeriod, base.comparePreviousPeriod),
    chartMaxAmount: isChart ? normalizeAggregateChartMaxAmount(value.chartMaxAmount ?? base.chartMaxAmount) : 0,
    textSize: TEXT_SIZES.has(value.textSize) ? value.textSize : base.textSize,
    textColor: TEXT_COLORS.has(value.textColor) ? value.textColor : base.textColor,
    layoutX: integerInRange(beforeX, base.layoutX, 1, lastLegacyColumn(layoutW)), layoutY: 1, layoutW, layoutH: 1,
    layoutOrder: integerInRange(value.layoutOrder ?? base.layoutOrder, base.layoutOrder, 1, 99),
    title: String(value.title || '').slice(0, 80), hidden: value.hidden === true,
    displaySize: TEXT_SIZES.has(value.displaySize) ? value.displaySize : 'MEDIUM',
    ...widgetFrame(value), ...widgetGridSize({ ...(input ? value : base), kind }),
  }
}

// These 8×1 fields are part of the legacy account payload, not the 9-column
// canvas. Pack them on load or a widget kind/slot change, never during preview.
function legacyWidgetSlots(configs) {
  const occupied = Array(LEGACY_COLUMNS + 1).fill(false)
  const fits = (x, w) => {
    for (let column = x; column < x + w; column++) if (occupied[column]) return false
    return true
  }
  return [...configs].sort((a, b) => a.layoutOrder - b.layoutOrder).map((widget, index) => {
    for (let w = widget.layoutW; w >= 1; w--) {
      const last = lastLegacyColumn(w)
      let x = Math.min(last, widget.layoutX)
      if (!fits(x, w)) {
        for (x = 1; x <= last && !fits(x, w); x++) { /* find the first free slot */ }
      }
      if (x <= last) {
        occupied.fill(true, x, x + w)
        return { ...widget, layoutX: x, layoutW: w, layoutOrder: index + 1 }
      }
    }
    // All columns may be in use by charts. Keep the wire array complete.
    return { ...widget, layoutX: 1, layoutW: 1, layoutOrder: index + 1 }
  })
}

export function normalizeAggregateWidgetSettings(configs, paymentMethods = []) {
  const settings = widgetSettingsContext(paymentMethods)
  return legacyWidgetSlots(settings.defaults.map((_, index) => normalizeWidget(configs?.[index], settings, index)))
}

export function patchAggregateWidgetSettings(configs, index, patch, paymentMethods = []) {
  const previous = configs[index]
  if (!previous) return configs
  const next = { ...previous, ...patch }
  const draft = [...configs]
  if (['kind', 'layoutX', 'layoutW', 'layoutOrder'].some(key => Object.hasOwn(patch, key))) {
    draft[index] = next
    return normalizeAggregateWidgetSettings(draft, paymentMethods)
  }
  const { layoutX, layoutY, layoutW, layoutH, layoutOrder } = previous
  draft[index] = { ...normalizeWidget(next, widgetSettingsContext(paymentMethods), index), layoutX, layoutY, layoutW, layoutH, layoutOrder }
  return draft
}

export function aggregateWidgetKindChange(widget, kind) {
  const layoutW = kind === CHART ? chartWidth(widget.layoutW) : 1
  const layoutX = Math.min(widget.layoutX, lastLegacyColumn(layoutW))
  const placement = { kind, layoutW, layoutX }
  if (kind === CHART) return { ...placement, amountType: 'NET', paymentMethodId: '', showIncomeCumulative: true, showExpenseCumulative: true, comparePreviousPeriod: false }
  if (kind === 'PAYMENT_METHOD') return placement
  const patch = { ...placement, paymentMethodId: '' }
  if (kind === 'MONTHLY_GOAL' || kind === 'NONE') Object.assign(patch, { period: 'MONTH', amountType: 'EXPENSE' })
  return patch
}

export const legacyWidgetSizeLabel = widget => `${widget.kind === CHART ? chartWidth(widget.layoutW) : 1}x1`
export const legacyWidgetPreviewWidth = widget => integerInRange(widget?.layoutW, 2, 1, 4)

// The draft is already normalized; serializing must not re-pack the canvas
// or change inferred legacy sizes when checking for an unsaved edit.
export function serializeAggregateWidgetSettings(configs) {
  return configs.map(({ id, ...widget }, index) => {
    const { kind, paymentMethodId } = widget
    const layoutW = kind === CHART ? chartWidth(widget.layoutW) : 1
    return {
      ...widget, paymentMethodId: kind === 'PAYMENT_METHOD' && paymentMethodId ? Number(paymentMethodId) : null,
      layoutX: Math.min(widget.layoutX, lastLegacyColumn(layoutW)), layoutW, layoutOrder: index + 1,
    }
  })
}
