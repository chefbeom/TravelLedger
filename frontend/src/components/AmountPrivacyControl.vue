<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import { createModalMutationFilter } from '../lib/modalMutationFilter.js'

const { hidden, expiresAt, storageAvailable, hide, show } = useAmountPrivacy()
const duration = ref('timed')
const hours = ref(1)
const hoursInput = ref(null)
const error = ref('')
const control = ref(null)
const target = shallowRef('body')
const modalSelector = 'dialog:modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'
const isModalMutation = createModalMutationFilter(`dialog, ${modalSelector}`)
let observer
let frame

function syncTarget() {
  frame = null
  const visible = element => element.isConnected && element.getClientRects().length > 0
    && getComputedStyle(element).visibility !== 'hidden'
    && (!element.matches('dialog') || element.open)
  const modals = [...document.querySelectorAll(modalSelector)].filter(visible)
  // Native modal dialogs are in the browser top layer, above every z-index.
  const native = modals.filter(element => element.matches('dialog:modal')).at(-1)
  const candidates = native ? modals.filter(element => element === native || native.contains(element)) : modals
  const stacking = element => {
    const values = []
    for (let node = element; node && node !== document.body; node = node.parentElement) {
      const style = getComputedStyle(node)
      const z = Number.parseInt(style.zIndex, 10)
      if (Number.isFinite(z)) values.unshift(z)
    }
    return values
  }
  candidates.sort((a, b) => {
    if (a.contains(b)) return -1
    if (b.contains(a)) return 1
    const left = stacking(a), right = stacking(b)
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0)
    }
    return 0
  })
  target.value = candidates.at(-1) || 'body'
}

onMounted(() => {
  syncTarget()
  observer = new MutationObserver(records => {
    if (!isModalMutation(records) && !records.some(record => record.type === 'attributes' && record.attributeName === 'open' && record.target.matches('dialog'))) return
    if (frame == null) frame = requestAnimationFrame(syncTarget)
  })
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'role', 'aria-modal', 'open'] })
})
onBeforeUnmount(() => { observer?.disconnect(); if (frame != null) cancelAnimationFrame(frame) })
const status = computed(() => !hidden.value ? '표시 중' : expiresAt.value === null
  ? '숨김 중 · 무기한'
  : `숨김 중 · ${new Date(expiresAt.value).toLocaleString('ko-KR')}까지`)

function applySetting() {
  if (duration.value === 'timed' && !hoursInput.value?.reportValidity()) return
  try {
    hide(duration.value === 'forever' ? null : Number(hours.value))
    error.value = ''
  } catch (cause) {
    error.value = cause.message
  }
}

function reveal() {
  show()
  error.value = ''
  nextTick(() => control.value?.querySelector('summary')?.focus())
}
</script>

<template>
  <Teleport :to="target">
  <details ref="control" class="amount-privacy-control">
    <summary :aria-label="`금액 숨김 설정, ${status}`">금액 {{ hidden ? '숨김 중' : '표시 중' }}</summary>
    <div class="amount-privacy-control__panel">
      <strong>금액 숨김 설정</strong>
      <p aria-live="polite">현재 상태: {{ status }}</p>
      <div class="amount-privacy-control__form">
        <label><input v-model="duration" type="radio" value="timed" /> 시간 지정</label>
        <label class="amount-privacy-control__hours">시간
          <input ref="hoursInput" v-model="hours" type="number" min="0.01" max="8760" step="any" required :disabled="duration !== 'timed'" @keydown.enter.prevent="applySetting" />
        </label>
        <label><input v-model="duration" type="radio" value="forever" /> 무기한</label>
        <div class="amount-privacy-control__actions">
          <button type="button" @click="applySetting">숨김 적용</button>
          <button type="button" :disabled="!hidden" @click="reveal">수동 해제</button>
        </div>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="!storageAvailable" role="alert">로컬 저장을 사용할 수 없어 이 탭에서만 적용됩니다. 새로고침이나 다른 탭에는 유지되지 않을 수 있습니다.</p>
      <small>화면 표시 설정이며 데이터 접근을 차단하지 않습니다.</small>
    </div>
  </details>
  </Teleport>
</template>

<style scoped>
.amount-privacy-control { position: fixed; z-index: 2147483001; right: max(12px, env(safe-area-inset-right)); bottom: max(12px, env(safe-area-inset-bottom)); color: #202938; font-size: 14px; }
summary { cursor: pointer; padding: 8px 10px; border: 1px solid #8795a8; border-radius: 8px; background: #fff; }
.amount-privacy-control__panel { position: absolute; right: 0; bottom: calc(100% + 6px); width: min(300px, 90vw); max-height: 75vh; overflow: auto; padding: 16px; border: 1px solid #8795a8; border-radius: 10px; background: #fff; color: #202938; box-shadow: 0 8px 24px #0003; }
.amount-privacy-control__panel p { margin: 8px 0; overflow-wrap: anywhere; }
.amount-privacy-control__form { display: grid; gap: 8px; }
.amount-privacy-control__hours input { width: 90px; }
.amount-privacy-control__actions { display: flex; gap: 8px; }
button { cursor: pointer; padding: 6px 10px; }
button:disabled { cursor: default; }
</style>
