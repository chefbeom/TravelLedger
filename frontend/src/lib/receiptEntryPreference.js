import { fetchLayoutSetting } from './api.js'

// People can turn off receipt entry in the calendar settings; the shortcuts follow that choice.
export async function loadReceiptEntryEnabled() {
  try {
    const response = await fetchLayoutSetting('household-calendar-view')
    return response?.payload?.receiptOcrPanelEnabled !== false
  } catch {
    return true
  }
}
