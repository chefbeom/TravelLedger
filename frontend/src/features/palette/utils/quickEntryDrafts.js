import { computed, reactive, ref, watch } from 'vue'

// Every transition into privacy mode starts a fresh draft. Older drafts remain
// available only after privacy mode is turned off.
export function createQuickEntryDrafts(hidden) {
  const drafts = reactive([{ title: '', amount: '' }])
  const visibleIndex = ref(0)
  const hiddenIndex = ref(null)
  function newHiddenDraft() {
    drafts.push({ title: '', amount: '' })
    hiddenIndex.value = drafts.length - 1
  }
  if (hidden.value) newHiddenDraft()
  watch(hidden, value => {
    if (value) newHiddenDraft()
    else hiddenIndex.value = null
  }, { flush: 'sync' })
  const current = computed(() => drafts[hidden.value ? hiddenIndex.value : visibleIndex.value])
  return { drafts, visibleIndex, current }
}
