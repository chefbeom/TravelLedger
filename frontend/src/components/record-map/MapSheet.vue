<script>
// 지도 하나에 시트가 둘 이상 겹치는 순간(목록 → 카드 전환)에도 가장 높은 값이 남도록 모아 둔다.
const openSheets = new WeakMap()

function writeSheetHeight(host) {
  const height = Math.max(0, ...(openSheets.get(host)?.values() ?? []))
  if (height) host.style.setProperty('--map-sheet-height', `${height}px`)
  else host.style.removeProperty('--map-sheet-height')
}
</script>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { notifyOverlayLayout } from '../../lib/overlayLayout.js'
import './recordMapTokens.css'

// 저장 카드·장소 카드·목록이 함께 쓰는 껍데기. 모달이 아니다(role="region").
const props = defineProps({
  label: { type: String, required: true },
  side: { type: String, default: 'bottom-right', validator: value => ['left', 'bottom-right'].includes(value) },
  size: { type: String, default: 'card', validator: value => ['card', 'list'].includes(value) },
  closeDisabled: { type: Boolean, default: false },
})
const emit = defineEmits(['close'])

// 자식이 초점을 옮기기 전(setup 시점)의 초점이 이 시트를 연 버튼이다.
const opener = typeof document === 'undefined' ? null : document.activeElement
const root = ref(null)
let observer = null
let popEscape = null
let host = null
let lastHeight = -1

function release() {
  if (!host) return
  openSheets.get(host)?.delete(root)
  writeSheetHeight(host)
  host = null
}

function measure() {
  const element = root.value
  if (!element) return
  const nextHost = element.closest('.unified-map')
  const height = element.offsetHeight
  if (nextHost === host && height === lastHeight) return
  if (nextHost !== host) release()
  host = nextHost
  lastHeight = height
  if (host) {
    if (!openSheets.has(host)) openSheets.set(host, new Map())
    openSheets.get(host).set(root, height)
    writeSheetHeight(host)
  }
  notifyOverlayLayout()
}

onMounted(() => {
  popEscape = pushEscape(() => { if (!props.closeDisabled) emit('close') }, { element: () => root.value })
  measure()
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(measure)
    observer.observe(root.value)
  }
})
onUpdated(measure)
onBeforeUnmount(() => {
  popEscape?.()
  observer?.disconnect()
  const hadFocus = root.value?.contains(document.activeElement)
  release()
  nextTick(() => {
    notifyOverlayLayout()
    const focusLost = !document.activeElement || document.activeElement === document.body
    if (hadFocus && focusLost && opener?.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
  })
})

defineExpose({ focus: () => root.value?.focus({ preventScroll: true }) })
</script>

<template>
  <section ref="root" class="map-sheet" :class="[`map-sheet--${side}`, `map-sheet--${size}`]" role="region" :aria-label="label"
    tabindex="-1" data-map-overlay data-map-sheet
    @click.stop @dblclick.stop @pointerdown.stop @wheel.stop @touchstart.stop @contextmenu.stop>
    <header class="map-sheet__head">
      <div class="map-sheet__title"><slot name="header" /></div>
      <button type="button" class="map-sheet__close" aria-label="닫기" :disabled="closeDisabled" @click="emit('close')">×</button>
    </header>
    <div class="map-sheet__body"><slot /></div>
    <footer v-if="$slots.footer" class="map-sheet__foot"><slot name="footer" /></footer>
  </section>
</template>

<style>
.map-sheet { position: absolute; z-index: 1100; display: flex; flex-direction: column; box-sizing: border-box; overflow: hidden; pointer-events: auto; text-align: left;
  background: var(--rm-surface, var(--surface-elevated)); border: 1px solid var(--rm-line, var(--line)); box-shadow: var(--rm-shadow, 0 6px 22px #0003); }
html body .app-shell .map-sheet { color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; }
/* A fullscreen map is a dialog, and the theme makes every section in a dialog transparent. */
html body .app-shell .map-sheet:not(#_) { background: var(--rm-surface, var(--surface-elevated)) !important; }
.map-sheet--bottom-right { right: 8px; bottom: 28px; width: min(360px, calc(100% - 16px)); max-height: calc(100% - 36px); }
.map-sheet--left { left: 8px; top: var(--map-sheet-top, 72px); bottom: 8px; width: min(360px, calc(100% - 16px)); }
.map-sheet__head { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; border-bottom: 1px solid var(--rm-line, var(--line)); }
.map-sheet__title { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
html body .app-shell .map-sheet button.map-sheet__close:not(#_) { flex: 0 0 44px; width: 44px; height: 44px; min-height: 44px; margin: 0; padding: 0; border: 0 !important; background: transparent !important; box-shadow: none !important; font-size: 1.5rem; line-height: 1; cursor: pointer;
  color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .map-sheet button.map-sheet__close:disabled { opacity: .5; cursor: wait; }
.map-sheet__body { flex: 1 1 auto; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: 10px 12px; }
.map-sheet__foot { flex: 0 0 auto; padding: 8px 12px 10px; border-top: 1px solid var(--rm-line, var(--line)); }
.map-sheet:focus-visible, .map-sheet :is(button, input, select, summary, a):focus-visible { outline: 3px solid var(--rm-focus, #3182f6); outline-offset: 1px; }

@media (max-width: 760px) {
  .map-sheet--left, .map-sheet--bottom-right { left: 0; right: 0; top: auto; bottom: 0; width: 100%; padding-bottom: env(safe-area-inset-bottom); }
  .map-sheet--card { max-height: min(45dvh, 100%); }
  .map-sheet--list { max-height: min(55dvh, 100%); }
  /* 시트 높이만큼 지도 출처를 올려 가려지지 않게 한다. */
  .unified-map .leaflet-bottom { bottom: var(--map-sheet-height, 0px); }
}
</style>
