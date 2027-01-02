<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import CalendarIcon from './integrated-calendar/CalendarIcon.vue'
import { createModalMutationFilter } from '../lib/modalMutationFilter.js'
import { OVERLAY_LAYOUT_EVENT } from '../lib/overlayLayout.js'

const { hidden, expiresAt, storageAvailable, hide, show } = useAmountPrivacy()
const duration = ref('timed')
const hours = ref(1)
const hoursInput = ref(null)
const error = ref('')
const control = ref(null)
const panel = ref(null)
const target = shallowRef('body')
const docked = ref(false)
const covering = ref(false)
// The phone condition of styles/mobileUsability.css. Wider screens keep the button floating as it was.
const PHONE_QUERY = '(max-width: 760px), (max-width: 1100px) and (max-height: 500px), (max-width: 1100px) and (pointer: coarse)'
const modalSelector = 'dialog:modal, [role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]'
// The admin and drive dialogs carry the shared class but no dialog role. The widget editor of the ledger
// is not modal, but on a phone it fills the bottom of the screen, where the button lay on its last button.
const phoneModalSelector = `${modalSelector}, .travel-modal__dialog, .calendar-inline-editor`
const isModalMutation = createModalMutationFilter(`dialog, ${phoneModalSelector}`)
let observer
let sizeObserver
let observedModal = null
let frame
let reopen = false

const onPhone = () => Boolean(window.matchMedia?.(PHONE_QUERY).matches)
const currentModalSelector = () => onPhone() ? phoneModalSelector : modalSelector

const visible = element => element.isConnected && element.getClientRects().length > 0
  && getComputedStyle(element).visibility !== 'hidden'
  && (!element.matches('dialog') || element.open)

// A docked panel hangs from a slot that can sit anywhere in a header, so pull it back inside
// the dialog or screen when it would stick out. Panels that already fit are not moved.
function fitPanel() {
  const element = panel.value
  if (!element) return
  element.style.right = element.style.maxWidth = ''
  if (!docked.value || !control.value?.open) return
  const viewportWidth = document.documentElement.clientWidth
  const frame = control.value.closest(currentModalSelector())?.getBoundingClientRect()
  const left = Math.max(0, frame?.left ?? 0) + 8
  const right = Math.min(viewportWidth, frame?.right ?? viewportWidth) - 8
  element.style.maxWidth = `${right - left}px`
  const rect = element.getBoundingClientRect()
  const shift = rect.left < left ? left - rect.left : rect.right > right ? right - rect.right : 0
  if (shift) element.style.right = `${-shift}px`
  // Inside a scrolling toolbar the panel opens in the flow and has to be scrolled to.
  if (getComputedStyle(element).position === 'static') element.scrollIntoView({ block: 'nearest' })
}

function onToggle() {
  if (control.value?.open) reopen = false
  fitPanel()
}

// Does the floating button lie on the dialog's card? Some dialogs are the full-screen backdrop
// with the card as their only child; lying on that empty backdrop is fine.
function coversDialog(modal) {
  const box = modal.getBoundingClientRect()
  const inside = [...modal.children].filter(element => element !== control.value)
  const backdrop = inside.length === 1 && box.width >= document.documentElement.clientWidth && box.height >= window.innerHeight
  const card = backdrop ? inside[0].getBoundingClientRect() : box
  const button = control.value.getBoundingClientRect()
  return button.left < card.right && button.right > card.left && button.top < card.bottom && button.bottom > card.top
}

// A dialog without its own slot gets one beside the close button of its title bar.
function addHeaderSlot(modal) {
  const close = [...modal.querySelectorAll('button')].find(button => {
    const header = button.closest('header, [class*="header"]')
    return header && header !== modal && modal.contains(header) && button.closest(phoneModalSelector) === modal && visible(button)
      && (button.matches('[data-modal-close]') || /(^|\s)닫기$/.test((button.getAttribute('aria-label') || button.textContent || '').trim()))
  })
  if (!close) return null
  const slot = document.createElement('span')
  slot.className = 'amount-privacy-header-slot'
  slot.dataset.amountPrivacySlot = ''
  close.before(slot)
  return slot
}

function moveTo(next, dock) {
  // Moving to another place closes an open panel so it never lands on top of the new surface's controls.
  // It is reopened when the control returns to the page body.
  if (next !== target.value && control.value) {
    if (next !== 'body' && control.value.open) { control.value.open = false; reopen = true }
    else if (next === 'body' && reopen) { control.value.open = true; reopen = false }
  }
  docked.value = dock
  target.value = next
}

async function syncTarget() {
  frame = null
  const phone = onPhone()
  const selector = currentModalSelector()
  const modals = [...document.querySelectorAll(selector)].filter(visible)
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
  const modal = candidates.at(-1)
  // A modal may offer a docking slot so the control does not cover its own buttons.
  const slot = modal && [...modal.querySelectorAll('[data-amount-privacy-slot]')]
    .find(element => element.closest(selector) === modal && visible(element) && (phone || !element.matches('.amount-privacy-header-slot')))
  // Without a modal, a page may reserve a place so the control does not float over its map buttons.
  const pageSlot = !modal && [...document.querySelectorAll('[data-amount-privacy-page-slot]')].find(visible)
  covering.value = false
  moveTo(slot || modal || pageSlot || 'body', Boolean(slot || pageSlot))
  const floatsIn = phone && modal && !slot ? modal : null
  if (observedModal !== floatsIn) {
    sizeObserver?.disconnect()
    observedModal = floatsIn
    if (floatsIn) sizeObserver?.observe(floatsIn)
  }
  await nextTick()
  // A window widened with a dialog open gives the title bar back.
  if (!phone) document.querySelectorAll('.amount-privacy-header-slot').forEach(element => element.remove())
  // Measured before the next paint. With no title bar to sit in, the button waits until the dialog closes.
  if (floatsIn && target.value === floatsIn && control.value && coversDialog(floatsIn)) {
    const headerSlot = addHeaderSlot(floatsIn)
    if (headerSlot) moveTo(headerSlot, true)
    else {
      if (control.value.open) { control.value.open = false; reopen = true }
      covering.value = true
    }
    await nextTick()
  }
  fitPanel()
}

// Slots appear and disappear without touching any modal attribute, so they announce themselves.
function scheduleSync() {
  if (frame == null) frame = requestAnimationFrame(syncTarget)
}

onMounted(() => {
  if (typeof ResizeObserver === 'function') sizeObserver = new ResizeObserver(scheduleSync)
  syncTarget()
  window.addEventListener(OVERLAY_LAYOUT_EVENT, scheduleSync)
  window.addEventListener('resize', scheduleSync)
  observer = new MutationObserver(records => {
    // A title bar that is redrawn takes its slot, and the control in it, out of the page.
    if (control.value?.isConnected !== false && !isModalMutation(records) && !records.some(record => record.type === 'attributes' && record.attributeName === 'open' && record.target.matches('dialog'))) return
    scheduleSync()
  })
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true, attributeFilter: ['class', 'role', 'aria-modal', 'open'] })
})
onBeforeUnmount(() => { window.removeEventListener(OVERLAY_LAYOUT_EVENT, scheduleSync); window.removeEventListener('resize', scheduleSync); observer?.disconnect(); sizeObserver?.disconnect(); if (frame != null) cancelAnimationFrame(frame) })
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
  <details v-show="!covering" ref="control" class="amount-privacy-control" @toggle="onToggle" :class="{ 'amount-privacy-control--docked': docked, 'amount-privacy-control--hidden': hidden }">
    <summary :aria-label="`금액 숨김 설정, ${status}`"><CalendarIcon v-if="docked" class="amount-privacy-control__icon" :name="hidden ? 'eye-off' : 'eye'" :size="18" /><span :class="{ 'amount-privacy-control__label': docked }">금액 {{ hidden ? '숨김 중' : '표시 중' }}</span></summary>
    <div ref="panel" class="amount-privacy-control__panel">
      <strong>금액 숨김 설정</strong>
      <p aria-live="polite">현재 상태: {{ status }}</p>
      <div class="amount-privacy-control__form">
        <label class="amount-privacy-control__radio"><input v-model="duration" type="radio" value="timed" /> 시간 지정</label>
        <label class="amount-privacy-control__hours">시간
          <input ref="hoursInput" v-model="hours" type="number" min="0.01" max="8760" step="any" required :disabled="duration !== 'timed'" @keydown.enter.prevent="applySetting" />
        </label>
        <label class="amount-privacy-control__radio"><input v-model="duration" type="radio" value="forever" /> 무기한</label>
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
.amount-privacy-control:not([open]) > .amount-privacy-control__panel { display: none; }
.amount-privacy-control__panel { box-sizing: border-box; }
.amount-privacy-control__panel p { margin: 8px 0; overflow-wrap: anywhere; }
.amount-privacy-control__form { display: grid; gap: 8px; }
.amount-privacy-control__hours input { width: 90px; }
.amount-privacy-control__actions { display: flex; gap: 8px; }
button { cursor: pointer; padding: 6px 10px; }
button:disabled { cursor: default; }

/* Panel rows: beat global input/label styles (including diary boosts) with specificity. */
html body details.amount-privacy-control .amount-privacy-control__panel label { display: flex !important; flex-direction: row !important; align-items: center !important; justify-content: flex-start !important; gap: 8px !important; width: auto !important; margin: 0 !important; text-align: left !important; }
html body details.amount-privacy-control .amount-privacy-control__panel input[type='radio'] { flex: 0 0 auto !important; width: 1rem !important; height: 1rem !important; min-width: 0 !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; }
html body details.amount-privacy-control .amount-privacy-control__panel input[type='number'] { flex: 0 0 auto !important; width: 90px !important; min-height: 0 !important; }
html body details.amount-privacy-control .amount-privacy-control__panel .amount-privacy-control__actions button { width: auto !important; min-height: 0 !important; }

/* The panel stays light in the dark theme too, so its text must not take that theme's light colours. */
:global(:root[data-theme='toss'] body details.amount-privacy-control .amount-privacy-control__panel :is(strong, p, label, small)) { color: #202938 !important; -webkit-text-fill-color: #202938 !important; text-shadow: none !important; }
:global(:root[data-theme='toss'] body details.amount-privacy-control .amount-privacy-control__panel :is(button, input[type='number'])) { background: #fff !important; border: 1px solid #8795a8 !important; color: #202938 !important; -webkit-text-fill-color: #202938 !important; text-shadow: none !important; }
:global(:root[data-theme='toss'] body details.amount-privacy-control .amount-privacy-control__panel button:disabled) { background: #eef1f5 !important; color: #55606e !important; -webkit-text-fill-color: #55606e !important; opacity: 1 !important; }

/* Docked: lives in a modal header slot, in normal flow. */
:global(.amount-privacy-header-slot) { display: inline-flex; flex: 0 0 auto; align-self: center; min-width: 2.75rem; min-height: 2.75rem; margin-inline-start: auto; }
html body details.amount-privacy-control.amount-privacy-control--docked { position: relative; right: auto; bottom: auto; z-index: 5; display: inline-block; flex: 0 0 auto; }
html body details.amount-privacy-control--docked > summary { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; width: 2.75rem; min-width: 2.75rem; height: 2.75rem; padding: 0; list-style: none; border-radius: .625rem !important; }
html body details.amount-privacy-control--docked > summary::-webkit-details-marker { display: none; }
html body details.amount-privacy-control--docked > summary::marker { content: ''; }
html body details.amount-privacy-control--docked.amount-privacy-control--hidden > summary { border-color: #b4540a; background: #fff3e6; color: #8a3f00; }
.amount-privacy-control__label { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
html body details.amount-privacy-control--docked > .amount-privacy-control__panel { top: calc(100% + 6px); bottom: auto; right: 0; max-height: min(70dvh, 32rem); z-index: 10; }
</style>
