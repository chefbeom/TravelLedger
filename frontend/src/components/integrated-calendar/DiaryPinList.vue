<script setup>
// The pin list does everything the map can do, so the diary map stays usable without the map script.
// Rows are compact: name, source, one link slot and an overflow menu. Delete is immediate (the pane offers undo).
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { PIN_COPY, nameLinkRange, pinDisplayState, pinQuote, validatePinName } from '../../lib/diaryPins.js'

const props = defineProps({
  pins: { type: Array, required: true },
  links: { type: Array, default: () => [] },
  text: { type: String, default: '' },
  mode: { type: String, default: 'edit' }, // read | edit
  layout: { type: String, default: 'column' }, // column | step
  selectedId: { type: [Number, String], default: null },
  hideAmounts: Boolean,
  selectionText: { type: String, default: '' }, // trimmed one-line editor selection, '' when none
  canLinkSelection: Boolean, // column layout && edit && the editor has a selection
})
const emit = defineEmits(['select', 'show-text', 'link', 'unlink', 'rename', 'toggle-save', 'start-move', 'remove'])
const C = PIN_COPY
const rootEl = ref(null)
const menuId = ref(null), menuUp = ref(false)
const renamingId = ref(null), renameValue = ref(''), renameError = ref('')
let popEscape = null

const editable = computed(() => props.mode === 'edit')
const linkOf = pin => props.links.find(link => link.kind === 'DIARY_PIN' && String(link.id) === String(pin.id))
const quoteOf = pin => pinQuote(props.text, props.links, pin.id)
const stateOf = pin => pinDisplayState(pin)
const showLinkTools = computed(() => !props.hideAmounts)
const short = value => { const chars = Array.from(String(value ?? '')); return chars.length > 12 ? `${chars.slice(0, 12).join('')}…` : chars.join('') }
const selectionLink = computed(() => editable.value && props.canLinkSelection && Boolean(props.selectionText))
// 'selection' | 'name' | '' for an unlinked pin
function linkKind(pin) {
  if (!editable.value || !showLinkTools.value || linkOf(pin)) return ''
  if (selectionLink.value) return 'selection'
  return nameLinkRange(props.text, props.links, pin.name) ? 'name' : ''
}
const nothingLinkable = computed(() => editable.value && props.layout === 'step' && showLinkTools.value && props.pins.length > 0 && props.pins.every(pin => !linkOf(pin) && !linkKind(pin)))
const composing = event => event.isComposing || event.keyCode === 229
const rowEl = id => rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`)
const sel = (id, part) => rowEl(id)?.querySelector(part)

function menuItems(pin) {
  const items = [{ key: 'rename', label: C.menuRename }, { key: 'move', label: C.menuMove }]
  if (showLinkTools.value) {
    if (linkOf(pin)) items.push({ key: 'show-text', label: C.menuShowText }, { key: 'unlink', label: C.menuUnlink })
    else {
      const kind = linkKind(pin)
      if (kind === 'selection') items.push({ key: 'link', label: C.menuLinkSelection(short(props.selectionText)) })
      else if (kind === 'name') items.push({ key: 'link', label: C.menuLinkName(short(pin.name)) })
    }
  }
  items.push({ key: 'remove', label: C.menuRemove, danger: true })
  return items
}

// ---- escape closes the open menu or the rename box ----
const layerOpen = computed(() => menuId.value != null || renamingId.value != null)
watch(layerOpen, open => {
  if (open && !popEscape) popEscape = pushEscape(() => { if (menuId.value != null) closeMenu({ focus: true }); else cancelRename(renamingId.value) })
  else if (!open && popEscape) { popEscape(); popEscape = null }
})
function onDocumentPointer(event) { if (menuId.value != null && !event.target.closest?.('.diary-pin__menu, .diary-pin__more')) closeMenu() }
watch(menuId, id => {
  if (id != null) document.addEventListener('pointerdown', onDocumentPointer, true)
  else document.removeEventListener('pointerdown', onDocumentPointer, true)
})
onBeforeUnmount(() => { popEscape?.(); document.removeEventListener('pointerdown', onDocumentPointer, true) })

async function openMenu(pin) {
  if (menuId.value === pin.id) { closeMenu({ focus: true }); return }
  renamingId.value = null; renameError.value = ''
  menuUp.value = false
  menuId.value = pin.id
  await nextTick()
  // Opens downward; flips upward when it would run past the visible bottom and there is room above.
  const trigger = sel(pin.id, '.diary-pin__more'), menu = sel(pin.id, '.diary-pin__menu')
  const container = trigger?.closest('.diary-map__scroll')
  if (trigger && menu) {
    const limit = Math.min(container?.getBoundingClientRect().bottom ?? window.innerHeight, window.visualViewport?.height ?? window.innerHeight)
    const rect = menu.getBoundingClientRect()
    const roomAbove = trigger.getBoundingClientRect().top - (container?.getBoundingClientRect().top ?? 0)
    if (rect.bottom > limit && roomAbove >= rect.height) { menuUp.value = true; await nextTick() }
    menu.scrollIntoView?.({ block: 'nearest' })
  }
  sel(pin.id, '.diary-pin__menu [role="menuitem"]')?.focus({ preventScroll: true })
}
function closeMenu({ focus = false } = {}) {
  const id = menuId.value
  menuId.value = null
  if (focus && id != null) nextTick(() => sel(id, '.diary-pin__more')?.focus({ preventScroll: true }))
}
function onMenuKeydown(event, pin) {
  const items = [...(rowEl(pin.id)?.querySelectorAll('.diary-pin__menu [role="menuitem"]') || [])]
  const index = items.indexOf(document.activeElement)
  const go = target => { event.preventDefault(); items[(target + items.length) % items.length]?.focus() }
  if (event.key === 'ArrowDown') go(index + 1)
  else if (event.key === 'ArrowUp') go(index - 1)
  else if (event.key === 'Home') go(0)
  else if (event.key === 'End') go(items.length - 1)
  else if (event.key === 'Tab') closeMenu()
}
function runItem(pin, item) {
  if (item.key === 'rename') { menuId.value = null; startRename(pin); return }
  const keepFocus = !['remove', 'show-text'].includes(item.key)
  closeMenu({ focus: keepFocus })
  if (item.key === 'move') emit('start-move', pin.id)
  else if (item.key === 'link') emit('link', pin.id)
  else if (item.key === 'unlink') emit('unlink', pin.id)
  else if (item.key === 'show-text') emit('show-text', pin.id)
  else if (item.key === 'remove') emit('remove', pin.id)
}

// ---- inline rename ----
async function startRename(pin) {
  renamingId.value = pin.id; renameValue.value = pin.name; renameError.value = ''
  await nextTick()
  const input = sel(pin.id, '.diary-pin__rename-input')
  input?.focus(); input?.select()
}
function finishRename(id) { renamingId.value = null; renameError.value = ''; nextTick(() => sel(id, '.diary-pin__name')?.focus()) }
function saveRename(pin) {
  const problem = validatePinName(renameValue.value)
  if (problem) { renameError.value = problem; return }
  const name = renameValue.value.trim()
  if (name !== pin.name) emit('rename', { id: pin.id, name })
  finishRename(pin.id)
}
function cancelRename(id) { finishRename(id) }

defineExpose({
  focusName: id => nextTick(() => sel(id, '.diary-pin__name')?.focus({ preventScroll: true })),
  focusMenuButton: id => nextTick(() => sel(id, '.diary-pin__more')?.focus({ preventScroll: true })),
})
</script>

<template>
  <div ref="rootEl" class="diary-pins-wrap">
    <p v-if="nothingLinkable" class="diary-pins__hint">{{ C.linkStepHint }}</p>
    <ol v-if="pins.length" class="diary-pins" aria-label="핀 목록">
      <li v-for="(pin, index) in pins" :key="pin.id" class="diary-pin" :data-pin-id="pin.id" :aria-current="String(selectedId) === String(pin.id) ? 'true' : undefined">
        <div class="diary-pin__top">
          <span class="diary-pin__num" aria-hidden="true">{{ index + 1 }}</span>
          <template v-if="renamingId === pin.id">
            <label class="sr-only" :for="`diary-pin-rename-${pin.id}`">{{ C.renameInput(pin.name) }}</label>
            <input :id="`diary-pin-rename-${pin.id}`" v-model="renameValue" type="text" class="diary-pin__rename-input diary-pin__input" maxlength="60" autocomplete="off"
              :aria-invalid="renameError ? 'true' : undefined" :aria-describedby="`diary-pin-rename-note-${pin.id}${renameError ? ` diary-pin-rename-error-${pin.id}` : ''}`"
              @keydown.enter="!composing($event) && ($event.preventDefault(), saveRename(pin))">
            <button type="button" class="diary-pin__icon" :aria-label="C.renameSave" @click="saveRename(pin)"><CalendarIcon name="check" :size="18" /></button>
            <button type="button" class="diary-pin__icon" :aria-label="C.renameCancel" @click="cancelRename(pin.id)"><CalendarIcon name="close" :size="18" /></button>
          </template>
          <template v-else>
            <button type="button" class="diary-pin__name" @click="emit('select', pin.id)">{{ pin.name }}</button>
            <span class="diary-pin__source">{{ C.sources[pin.source] || C.sources.MANUAL }}</span>
            <button v-if="showLinkTools && linkOf(pin)" type="button" class="diary-pin__icon diary-pin__link" :aria-label="C.showTextAria(pin.name)" :title="C.quote(quoteOf(pin))" @click="emit('show-text', pin.id)"><CalendarIcon name="link" :size="18" /></button>
            <button v-else-if="linkKind(pin)" type="button" class="diary-pin__text-btn diary-pin__link" :aria-label="C.linkAria(pin.name)" @click="emit('link', pin.id)">{{ C.linkShort }}</button>
            <button v-if="editable" type="button" class="diary-pin__icon diary-pin__more" aria-haspopup="menu" :aria-expanded="menuId === pin.id ? 'true' : 'false'" :aria-label="C.more(pin.name)" @click="openMenu(pin)"><CalendarIcon name="more" :size="18" /></button>
          </template>
          <ul v-if="menuId === pin.id" class="diary-pin__menu" :class="{ 'diary-pin__menu--up': menuUp }" role="menu" :aria-label="C.menuLabel(pin.name)" @keydown="onMenuKeydown($event, pin)">
            <li v-for="item in menuItems(pin)" :key="item.key" role="none"><button type="button" role="menuitem" class="diary-pin__menuitem" :class="{ 'diary-pin__menuitem--danger': item.danger }" tabindex="-1" @click="runItem(pin, item)">{{ item.label }}</button></li>
          </ul>
        </div>
        <p v-if="renamingId === pin.id && renameError" :id="`diary-pin-rename-error-${pin.id}`" class="diary-pin__error">{{ renameError }}</p>
        <p v-if="renamingId === pin.id" :id="`diary-pin-rename-note-${pin.id}`" class="sr-only">{{ stateOf(pin) === 'linked' ? C.renameNote : pin.name }}</p>

        <div v-if="editable" class="diary-pin__sub">
          <label v-if="['none', 'pending', 'linked'].includes(stateOf(pin))" class="diary-pin__check">
            <input type="checkbox" :checked="stateOf(pin) !== 'none'" :disabled="stateOf(pin) === 'linked'" :aria-label="`${pin.name} ${C.saveToPlace}`" :aria-describedby="stateOf(pin) === 'linked' ? `diary-pin-help-${pin.id}` : undefined"
              @change="emit('toggle-save', { id: pin.id, value: $event.target.checked })">
            <span>{{ C.saveToPlace }}</span>
          </label>
          <span v-if="stateOf(pin) === 'pending'" class="diary-pin__state">{{ C.statePending }}</span>
          <span v-else-if="stateOf(pin) === 'linked'" class="diary-pin__state">{{ C.stateLinked }}</span>
          <span v-else-if="stateOf(pin) === 'missing'" class="diary-pin__state">{{ C.stateMissing }}</span>
          <span v-else-if="stateOf(pin) === 'inSource'" class="diary-pin__state">{{ C.stateInSource }}</span>
          <span v-if="stateOf(pin) === 'linked'" :id="`diary-pin-help-${pin.id}`" class="sr-only">{{ C.stateLinkedHelp }}</span>
        </div>
        <p v-else-if="stateOf(pin) === 'linked' || stateOf(pin) === 'inSource'" class="diary-pin__state">{{ C.readInPlaces }}</p>
      </li>
    </ol>
    <p v-else class="diary-pins__empty">{{ editable ? C.emptyEdit : C.emptyRead }}</p>
  </div>
</template>

<style scoped>
.diary-pins-wrap { display: grid; gap: .5rem; min-width: 0; }
.diary-pins-wrap p { margin: 0; }
.diary-pins { display: grid; gap: .375rem; margin: 0; padding: 0; list-style: none; }
.diary-pin { position: relative; display: grid; gap: 0; min-width: 0; padding: .125rem .5rem .25rem .625rem; border: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-pin:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .5rem !important; color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin[aria-current='true']:not(#ic-diary-boost) { border-color: var(--ic-accent) !important; background: var(--ic-accent-soft) !important; box-shadow: inset 4px 0 0 var(--ic-accent); }
.diary-pin__top { position: relative; display: flex; align-items: center; gap: .375rem; min-width: 0; }
.diary-pin__num { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem; font-size: .8125rem; font-weight: 700; font-variant-numeric: tabular-nums; }
html body .app-shell .integrated-calendar .diary-pin__num:not(#ic-diary-boost) { background: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; border-radius: 50% !important; }
html body .app-shell .integrated-calendar .diary-pin__name:not(#ic-diary-boost) {
  flex: 1 1 auto; min-width: 0; min-height: 2.75rem; padding: 0 .25rem; border: 0 !important; background: transparent !important; text-align: left; font: inherit; font-weight: 700; overflow-wrap: anywhere; cursor: pointer;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important;
}
.diary-pin__source { flex: none; font-size: .75rem; white-space: nowrap; }
html body .app-shell .integrated-calendar .diary-pin__source:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__state:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pins__hint:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pins__empty:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-pin__state, .diary-pins__hint, .diary-pins__empty { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
html body .app-shell .integrated-calendar .diary-pin__icon:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__text-btn:not(#ic-diary-boost) {
  flex: none; display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-width: 2.75rem; min-height: 2.75rem; padding: 0; cursor: pointer;
  border: 0 !important; border-radius: .625rem !important; background: transparent !important; color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit;
}
html body .app-shell .integrated-calendar .diary-pin__text-btn:not(#ic-diary-boost) { padding: 0 .5rem; font-size: .8125rem; font-weight: 700; color: var(--ic-accent) !important; -webkit-text-fill-color: var(--ic-accent) !important; }
html body .app-shell .integrated-calendar .diary-pin__more[aria-expanded='true']:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; }
html body .app-shell .integrated-calendar .diary-pin__name:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__icon:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__text-btn:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__menuitem:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__input:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: -2px; }
.diary-pin__sub { display: flex; flex-wrap: wrap; align-items: center; gap: 0 .5rem; min-width: 0; padding-left: 1.875rem; }
.diary-pin__check { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.75rem; box-sizing: border-box; font-size: .8125rem; cursor: pointer; }
.diary-pin__check input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; cursor: pointer; }
.diary-pin__check input:disabled { cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-pin__check:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin__check input:not(#ic-diary-boost) { accent-color: var(--ic-accent); box-sizing: border-box; width: 1.25rem !important; height: 1.25rem !important; min-width: 0; min-height: 0; padding: 0; box-shadow: none !important; }
.diary-pin__menu { position: absolute; z-index: 5; top: 100%; right: 0; display: grid; min-width: 11rem; max-width: calc(100vw - 2rem); margin: .125rem 0 0; padding: .25rem; list-style: none; border: 1px solid var(--ic-line); box-shadow: 0 8px 24px rgba(0, 0, 0, .25); }
.diary-pin__menu--up { top: auto; bottom: 100%; margin: 0 0 .125rem; }
html body .app-shell .integrated-calendar .diary-pin__menu:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .625rem !important; color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin__menuitem:not(#ic-diary-boost) {
  display: flex; align-items: center; width: 100%; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .75rem; border: 0 !important; border-radius: .5rem !important; background: transparent !important; cursor: pointer; text-align: left;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .875rem; font-weight: 600;
}
html body .app-shell .integrated-calendar .diary-pin__menuitem:hover:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; }
html body .app-shell .integrated-calendar .diary-pin__menuitem--danger:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; }
html body .app-shell .integrated-calendar .diary-pin__input:not(#ic-diary-boost) {
  flex: 1 1 auto; box-sizing: border-box; min-width: 0; min-height: 2.75rem; margin: 0; padding: .5rem .625rem; font: inherit; font-size: 1rem;
  background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
html body .app-shell .integrated-calendar .diary-pin__input[aria-invalid='true']:not(#ic-diary-boost) { border-color: var(--ic-expense) !important; }
.diary-pin__error { padding-left: 1.875rem; font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary-pin__error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }
</style>
