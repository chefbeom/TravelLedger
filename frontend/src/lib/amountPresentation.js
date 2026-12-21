import { computed } from 'vue'
import { useAmountPrivacy } from './amountPrivacy.js'

// Presentation only: callers must also remove sensitive DOM, attributes and charts.
export function useAmountPresentation() {
  const { hidden } = useAmountPrivacy()
  const canShowChart = computed(() => !hidden.value)
  const canEditExisting = computed(() => !hidden.value)
  return {
    hidden,
    money: (value, formatter) => hidden.value ? '••••' : (typeof formatter === 'function' ? formatter(value) : String(value ?? '')),
    sensitiveText: text => hidden.value ? '숨김' : String(text ?? ''),
    safeLabel: (text, fallback = '숨김') => hidden.value ? fallback : String(text ?? ''),
    canShowChart,
    canEditExisting,
  }
}
