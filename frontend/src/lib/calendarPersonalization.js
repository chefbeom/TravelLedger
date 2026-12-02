import { firstAvailableGridRow, fitGridResize } from './gridFootprint.js'

export const PERSONALIZATION_SECTIONS = [
  { id: 'dashboard', label: '대시보드 구성', description: '표시·순서·배치와 크기' },
  { id: 'calendar', label: '달력 표시', description: '기본 보기와 거래 시트' },
  { id: 'widgets', label: '집계 위젯', description: '집계·목표·그래프·표시' },
  { id: 'input', label: '거래 입력', description: '빠른 입력과 이미지 분석' },
  { id: 'defaults', label: '기본값 관리', description: '적용 범위를 나누어 복원' },
]
export const clonePersonalization = value => JSON.parse(JSON.stringify(value))
export const personalizationChanged = (left, right) => JSON.stringify(left) !== JSON.stringify(right)

// Saved layout dimensions are in grid cells; only the row pitch is fixed.
export const CALENDAR_DESKTOP_CELL_HEIGHT = 128
export const CALENDAR_MOBILE_CELL_HEIGHT = 112
export const CALENDAR_LAYOUT_GRID_COLUMNS = 9

// Desktop coordinates remain the source for the initial mobile ordering.
// An explicit mobile reorder records ranks separately and never rewrites x/y.
export function orderedMobilePanels(panels) {
  const desktop = [...panels].sort((a, b) => (Number(a.y) || 0) - (Number(b.y) || 0) || (Number(a.x) || 0) - (Number(b.x) || 0))
  const fallback = new Map(desktop.map((panel, index) => [panel.id, index]))
  return desktop.sort((a, b) => {
    const rank = panel => Number.isInteger(panel.mobileOrder) && panel.mobileOrder >= 0 ? panel.mobileOrder : fallback.get(panel.id)
    return rank(a) - rank(b) || fallback.get(a.id) - fallback.get(b.id)
  })
}

export function reorderMobilePanels(panels, visibleIds) {
  const ordered = orderedMobilePanels(panels)
  const visibleSet = new Set(visibleIds)
  const existingVisible = ordered.filter(panel => visibleSet.has(panel.id)).map(panel => panel.id)
  if (visibleSet.size !== visibleIds.length || existingVisible.length !== visibleIds.length) return panels.map(panel => ({ ...panel }))
  if (existingVisible.every((id, index) => id === visibleIds[index])) return panels.map(panel => ({ ...panel }))
  let index = 0
  const ids = ordered.map(panel => visibleSet.has(panel.id) ? visibleIds[index++] : panel.id)
  const positions = new Map(ids.map((id, order) => [id, order]))
  return panels.map(panel => ({ ...panel, mobileOrder: positions.get(panel.id) }))
}

export const MOBILE_WIDGET_COUNT = 6
export function normalizeMobileWidgetOrder(value) {
  if (!Array.isArray(value) || value.length !== MOBILE_WIDGET_COUNT || new Set(value).size !== MOBILE_WIDGET_COUNT
      || value.some(index => !Number.isInteger(index) || index < 0 || index >= MOBILE_WIDGET_COUNT)) return null
  return [...value]
}

export function normalizeMobileWidgetRows(value) {
  if (!Array.isArray(value) || value.length !== MOBILE_WIDGET_COUNT
      || value.some(rows => !Number.isInteger(rows) || rows < 0 || rows > 12)) return null
  return [...value]
}

export function reorderMobileWidgets(order, visibleIndices) {
  const current = normalizeMobileWidgetOrder(order) || Array.from({ length: MOBILE_WIDGET_COUNT }, (_, index) => index)
  const visible = new Set(visibleIndices)
  const oldVisible = current.filter(index => visible.has(index))
  if (visible.size !== visibleIndices.length || oldVisible.length !== visibleIndices.length || oldVisible.every((value, index) => value === visibleIndices[index])) return current
  let next = 0
  return current.map(index => visible.has(index) ? visibleIndices[next++] : index)
}

// Widgets are stored as an ordered array. When desktop order changes, carry
// mobile overrides with the same widget rather than with its old array index.
export function remapMobileWidgets(beforeIds, afterIds, order, rows) {
  if (beforeIds.length !== MOBILE_WIDGET_COUNT || afterIds.length !== MOBILE_WIDGET_COUNT
      || new Set(beforeIds).size !== MOBILE_WIDGET_COUNT || new Set(afterIds).size !== MOBILE_WIDGET_COUNT) return null
  const newIndex = new Map(afterIds.map((id, index) => [id, index]))
  if (beforeIds.some(id => !newIndex.has(id))) return null
  const remap = index => newIndex.get(beforeIds[index])
  const savedOrder = normalizeMobileWidgetOrder(order)
  const savedRows = normalizeMobileWidgetRows(rows)
  const nextRows = savedRows ? Array(MOBILE_WIDGET_COUNT).fill(0) : null
  if (nextRows) savedRows.forEach((height, index) => { nextRows[remap(index)] = height })
  return { order: savedOrder ? savedOrder.map(remap) : null, rows: nextRows }
}

function compactCalendarPanels(panels, ordered) {
  const columnBottoms = Array(CALENDAR_LAYOUT_GRID_COLUMNS).fill(0)
  const placed = new Map()
  for (const panel of ordered) {
    const { id, x, w, h } = panel
    // A palette rests on the first support in its own columns. Never pull it
    // past a palette that it was placed below, or shift it sideways to fill a gap.
    const y = Math.max(...columnBottoms.slice(x, x + w))
    columnBottoms.fill(y + h, x, x + w)
    placed.set(id, { ...panel, y })
  }
  return panels.map(panel => placed.get(panel.id))
}

export function projectDesktopCalendarPanels(panels) {
  const ordered = [...panels].sort((a, b) => a.y - b.y || a.x - b.x)
  // Older layouts used y only as an ordering hint. After a deliberate resize,
  // keep the projected slots as exact anchors so shrinking doesn't pull neighbours in.
  if (!panels.some(panel => panel.desktopSlotPinned)) return compactCalendarPanels(panels, ordered)
  const occupied = [], placed = new Map()
  for (const panel of [...ordered.filter(panel => panel.desktopSlotPinned), ...ordered.filter(panel => !panel.desktopSlotPinned)]) {
    const rectangle = { ...panel, y: firstAvailableGridRow(panel, occupied) }
    occupied.push(rectangle)
    placed.set(panel.id, rectangle)
  }
  return panels.map(panel => placed.get(panel.id))
}

export function resizeDesktopCalendarPanel(panels, id, size) {
  const before = panels.find(panel => panel.id === id)
  if (!before || !Number.isInteger(size?.w) || !Number.isInteger(size?.h)) return null
  const requested = {
    w: Math.max(before.minW ?? 1, Math.min(before.maxW ?? CALENDAR_LAYOUT_GRID_COLUMNS, size.w)),
    h: Math.max(before.minH ?? 1, Math.min(before.maxH ?? 12, size.h)),
  }
  const fitted = fitGridResize(before, requested, panels.filter(panel => panel.id !== id), CALENDAR_LAYOUT_GRID_COLUMNS)
  if (fitted.w === before.w && fitted.h === before.h) return null
  return panels.map(panel => ({ ...(panel.id === id ? fitted : panel), desktopSlotPinned: true }))
}

export function moveDesktopCalendarPanel(panels, id, target) {
  const current = panels.find(panel => panel.id === id)
  if (!current) return null
  const x = Math.max(0, Math.min(CALENDAR_LAYOUT_GRID_COLUMNS - current.w, target.x)), y = Math.max(0, target.y)
  if (x === current.x && y === current.y) return null

  // A move is an explicit reorder; reclaim the empty rows. A content update
  // or resize doesn't enter this path.
  const order = panels.map(panel => panel.id === id ? { ...panel, x, y } : panel)
    .sort((a, b) => a.y - b.y || (a.id === id ? -1 : b.id === id ? 1 : a.x - b.x))
  const layout = compactCalendarPanels(panels, order)
  return layout.some((panel, index) => panel.x !== panels[index].x || panel.y !== panels[index].y) ? layout : null
}

export function isPreferenceNavigationAllowed() {
  if (typeof window === 'undefined') return true
  return window.dispatchEvent(new CustomEvent('calen:before-preference-navigation', { cancelable: true }))
}
