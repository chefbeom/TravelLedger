<script setup>
// The pin list does everything the map can do, so the diary map stays usable without the map script.
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import CalendarIcon from './CalendarIcon.vue'
import { pushEscape } from '../../lib/integratedCalendarEscape.js'
import { PIN_COPY, pinDisplayState, pinQuote, validatePinName } from '../../lib/diaryPins.js'

const props = defineProps({
  pins: { type: Array, required: true },
  links: { type: Array, default: () => [] },
  text: { type: String, default: '' },
  mode: { type: String, default: 'edit' }, // read | edit
  layout: { type: String, default: 'column' }, // column | step
  selectedId: { type: [Number, String], default: null },
  canLink: Boolean, // the pin can be linked from here (edit mode, column layout, amounts visible)
  hasSelection: Boolean, // the editor has a selected range right now
  linkHint: { type: String, default: '' },
  hideAmounts: Boolean,
})
const emit = defineEmits(['select', 'show-on-map', 'show-text', 'link', 'unlink', 'rename', 'toggle-save', 'start-move', 'move-to-center', 'remove'])
const C = PIN_COPY
const editable = () => props.mode === 'edit'
const rootEl = ref(null)
const renamingId = ref(null), renameValue = ref(''), renameError = ref('')
const confirmId = ref(null)
let popEscape = null
const linkOf = pin => props.links.find(link => link.kind === 'DIARY_PIN' && String(link.id) === String(pin.id))
const quoteOf = pin => pinQuote(props.text, props.links, pin.id)
const stateOf = pin => pinDisplayState(pin)
const showLinkTools = () => !props.hideAmounts
const rowEl = id => rootEl.value?.querySelector(`.diary-pin[data-pin-id="${id}"]`)
const composing = event => event.isComposing || event.keyCode === 229

const inlineOpen = () => renamingId.value != null || confirmId.value != null
watch(inlineOpen, open => {
  if (open && !popEscape) popEscape = pushEscape(() => { const id = renamingId.value ?? confirmId.value; closeInline(); focusSummary(id) })
  else if (!open && popEscape) { popEscape(); popEscape = null }
})
onBeforeUnmount(() => popEscape?.())
function closeInline() { renamingId.value = null; confirmId.value = null; renameError.value = '' }
async function focusSummary(id) { await nextTick(); rowEl(id)?.querySelector('summary')?.focus() }
function closeMenu(event) { const menu = event.target.closest('details'); if (menu) menu.open = false }

async function startRename(pin, event) {
  closeMenu(event); closeInline()
  renamingId.value = pin.id; renameValue.value = pin.name
  await nextTick()
  rowEl(pin.id)?.querySelector('.diary-pin__rename-input')?.focus()
}
function saveRename(pin) {
  const problem = validatePinName(renameValue.value)
  if (problem) { renameError.value = problem; return }
  const name = renameValue.value.trim()
  closeInline()
  if (name !== pin.name) emit('rename', { id: pin.id, name })
  focusSummary(pin.id)
}
function cancelRename(pin) { closeInline(); focusSummary(pin.id) }
async function startConfirm(pin, event) {
  closeMenu(event); closeInline()
  confirmId.value = pin.id
  await nextTick()
  rowEl(pin.id)?.querySelector('.diary-pin__confirm-cancel')?.focus()
}
function cancelConfirm(pin) { closeInline(); focusSummary(pin.id) }
function confirmRemove(pin) { closeInline(); emit('remove', pin.id) }
function menuAction(event, name, id) { closeMenu(event); emit(name, id) }
</script>

<template>
  <div ref="rootEl" class="diary-pins-wrap">
    <p v-if="mode === 'edit' && layout === 'step' && !hideAmounts && pins.length" class="diary-pins__hint">{{ linkHint || C.linkStepHint }}</p>
    <p id="diary-pin-link-hint" class="sr-only">{{ C.linkDisabledHint }}</p>
    <ol v-if="pins.length" class="diary-pins" :aria-label="'핀 목록'">
      <li v-for="(pin, index) in pins" :key="pin.id" class="diary-pin" :data-pin-id="pin.id" :aria-current="String(selectedId) === String(pin.id) ? 'true' : undefined">
        <div class="diary-pin__top">
          <span class="diary-pin__num" aria-hidden="true">{{ index + 1 }}</span>
          <button type="button" class="diary-pin__name" @click="emit('select', pin.id)">{{ pin.name }}</button>
          <span class="diary-pin__source">{{ C.sources[pin.source] || C.sources.MANUAL }}</span>
        </div>

        <div v-if="showLinkTools() && (linkOf(pin) || (mode === 'edit' && canLink))" class="diary-pin__line">
          <template v-if="linkOf(pin)">
            <span class="diary-pin__quote">{{ C.quote(quoteOf(pin)) }}</span>
            <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.showText}`" @click="emit('show-text', pin.id)">{{ C.showText }}</button>
          </template>
          <button v-else type="button" class="diary-pin__btn" :disabled="!hasSelection" :title="hasSelection ? undefined : C.linkDisabledHint" :aria-describedby="hasSelection ? undefined : 'diary-pin-link-hint'" :aria-label="`${pin.name} ${C.linkToText}`" @click="emit('link', pin.id)"><CalendarIcon name="link" :size="14" />{{ C.linkToText }}</button>
        </div>

        <template v-if="mode === 'edit'">
          <div v-if="stateOf(pin) === 'none' || stateOf(pin) === 'pending' || stateOf(pin) === 'linked'" class="diary-pin__line">
            <label class="diary-pin__check">
              <input type="checkbox" :checked="stateOf(pin) !== 'none'" :disabled="stateOf(pin) === 'linked'" :aria-label="`${pin.name} ${C.saveToPlace}`" @change="emit('toggle-save', { id: pin.id, value: $event.target.checked })">
              <span>{{ C.saveToPlace }}</span>
            </label>
          </div>
          <p v-if="stateOf(pin) === 'pending'" class="diary-pin__state">{{ C.statePending }}</p>
          <p v-else-if="stateOf(pin) === 'linked'" class="diary-pin__state">{{ C.stateLinked }}</p>
          <p v-else-if="stateOf(pin) === 'missing'" class="diary-pin__state">{{ C.stateMissing }}</p>
          <p v-else-if="stateOf(pin) === 'inSource'" class="diary-pin__state">{{ C.stateInSource }}</p>
        </template>
        <p v-else-if="stateOf(pin) === 'linked' || stateOf(pin) === 'inSource'" class="diary-pin__state">{{ C.readInPlaces }}</p>

        <div class="diary-pin__line">
          <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.showOnMap}`" @click="emit('show-on-map', pin.id)"><CalendarIcon name="places" :size="14" />{{ C.showOnMap }}</button>
          <details v-if="mode === 'edit'" class="diary-pin__menu">
            <summary class="diary-pin__summary" :aria-label="`${pin.name} ${C.edit}`">{{ C.edit }}</summary>
            <div class="diary-pin__menu-body">
              <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.rename}`" @click="startRename(pin, $event)">{{ C.rename }}</button>
              <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.move}`" @click="menuAction($event, 'start-move', pin.id)">{{ C.move }}</button>
              <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.moveToCenter}`" @click="menuAction($event, 'move-to-center', pin.id)">{{ C.moveToCenter }}</button>
              <button v-if="linkOf(pin) && showLinkTools()" type="button" class="diary-pin__btn" :aria-label="`${pin.name} ${C.unlink}`" @click="menuAction($event, 'unlink', pin.id)">{{ C.unlink }}</button>
              <button type="button" class="diary-pin__btn diary-pin__btn--danger" :aria-label="`${pin.name} ${C.remove}`" @click="startConfirm(pin, $event)"><CalendarIcon name="trash" :size="14" />{{ C.remove }}</button>
            </div>
          </details>
        </div>

        <div v-if="renamingId === pin.id" class="diary-pin__inline">
          <label class="diary-pin__label" :for="`diary-pin-rename-${pin.id}`">{{ pin.name }} 새 이름</label>
          <input :id="`diary-pin-rename-${pin.id}`" v-model="renameValue" type="text" class="diary-pin__rename-input diary-pin__input" maxlength="60" autocomplete="off"
            :aria-invalid="renameError ? 'true' : undefined" :aria-describedby="`diary-pin-rename-note-${pin.id}${renameError ? ` diary-pin-rename-error-${pin.id}` : ''}`"
            @keydown.enter="!composing($event) && ($event.preventDefault(), saveRename(pin))">
          <p v-if="renameError" :id="`diary-pin-rename-error-${pin.id}`" class="diary-pin__error">{{ renameError }}</p>
          <p v-if="stateOf(pin) === 'linked'" :id="`diary-pin-rename-note-${pin.id}`" class="diary-pin__state">{{ C.renameNote }}</p>
          <span v-else :id="`diary-pin-rename-note-${pin.id}`" class="sr-only">{{ pin.name }}</span>
          <div class="diary-pin__line">
            <button type="button" class="diary-pin__btn diary-pin__btn--primary" :aria-label="`${pin.name} 이름 ${C.save}`" @click="saveRename(pin)">{{ C.save }}</button>
            <button type="button" class="diary-pin__btn" :aria-label="`${pin.name} 이름 수정 ${C.cancel}`" @click="cancelRename(pin)">{{ C.cancel }}</button>
          </div>
        </div>

        <div v-if="confirmId === pin.id" class="diary-pin__inline">
          <p class="diary-pin__confirm-text">{{ C.confirmRemove }}{{ linkOf(pin) && showLinkTools() ? C.confirmRemoveLinked : '' }}{{ pin.placeRecord === 'LINKED' ? C.confirmRemovePlace : '' }}</p>
          <div class="diary-pin__line">
            <button type="button" class="diary-pin__btn diary-pin__btn--danger" @click="confirmRemove(pin)">{{ C.remove }}</button>
            <button type="button" class="diary-pin__btn diary-pin__confirm-cancel" @click="cancelConfirm(pin)">{{ C.cancel }}</button>
          </div>
        </div>
      </li>
    </ol>
    <p v-else class="diary-pins__empty">{{ mode === 'edit' ? C.emptyEdit : C.emptyRead }}</p>
  </div>
</template>

<style scoped>
.diary-pins-wrap { display: grid; gap: .5rem; min-width: 0; }
.diary-pins-wrap p { margin: 0; }
.diary-pins { display: grid; gap: .5rem; margin: 0; padding: 0; list-style: none; }
.diary-pin { display: grid; gap: .25rem; min-width: 0; padding: .5rem .625rem; border: 1px solid var(--ic-line); }
html body .app-shell .integrated-calendar .diary-pin:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .5rem !important; color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin[aria-current='true']:not(#ic-diary-boost) { border-color: var(--ic-accent) !important; background: var(--ic-accent-soft) !important; box-shadow: inset 4px 0 0 var(--ic-accent); }
.diary-pin__top { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.diary-pin__num { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 1.5rem; height: 1.5rem; font-size: .8125rem; font-weight: 700; font-variant-numeric: tabular-nums; }
html body .app-shell .integrated-calendar .diary-pin__num:not(#ic-diary-boost) { background: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; border-radius: 50% !important; }
html body .app-shell .integrated-calendar .diary-pin__name:not(#ic-diary-boost) {
  flex: 1 1 auto; min-width: 0; min-height: 2.75rem; padding: 0 .25rem; border: 0 !important; background: transparent !important; text-align: left; font: inherit; font-weight: 700; overflow-wrap: anywhere; cursor: pointer;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important;
}
.diary-pin__source { flex: none; font-size: .75rem; }
html body .app-shell .integrated-calendar .diary-pin__source:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__state:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__quote:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pins__hint:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pins__empty:not(#ic-diary-boost) { color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
.diary-pin__state, .diary-pin__quote, .diary-pins__hint, .diary-pins__empty { font-size: .8125rem; line-height: 1.5; overflow-wrap: anywhere; }
.diary-pin__line { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .5rem; min-width: 0; }
html body .app-shell .integrated-calendar .diary-pin__btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .25rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .75rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-size: .8125rem; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary-pin__btn--primary:not(#ic-diary-boost) { background: var(--ic-accent) !important; border-color: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important; }
html body .app-shell .integrated-calendar .diary-pin__btn--danger:not(#ic-diary-boost) { border-color: var(--ic-expense) !important; color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; background: transparent !important; }
html body .app-shell .integrated-calendar .diary-pin__btn:disabled:not(#ic-diary-boost) { opacity: .6; cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-pin__btn:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__name:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__summary:focus-visible:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary-pin__input:focus-visible:not(#ic-diary-boost) { outline: 2px solid var(--ic-accent); outline-offset: 2px; }
.diary-pin__check { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.75rem; box-sizing: border-box; font-size: .875rem; cursor: pointer; }
.diary-pin__check input { flex: none; width: 1.25rem; height: 1.25rem; margin: 0; cursor: pointer; }
.diary-pin__check input:disabled { cursor: not-allowed; }
html body .app-shell .integrated-calendar .diary-pin__check:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin__check input:not(#ic-diary-boost) { accent-color: var(--ic-accent); box-sizing: border-box; width: 1.25rem !important; height: 1.25rem !important; min-width: 0; min-height: 0; padding: 0; box-shadow: none !important; }
.diary-pin__menu { display: grid; min-width: 0; }
.diary-pin__summary { display: inline-flex; align-items: center; min-height: 2.75rem; box-sizing: border-box; padding: .25rem .75rem; font-size: .8125rem; font-weight: 650; cursor: pointer; }
html body .app-shell .integrated-calendar .diary-pin__summary:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important; }
.diary-pin__menu-body { display: flex; flex-wrap: wrap; gap: .25rem .5rem; padding-top: .25rem; }
.diary-pin__inline { display: grid; gap: .375rem; padding-top: .25rem; }
.diary-pin__label { font-size: .8125rem; font-weight: 650; }
html body .app-shell .integrated-calendar .diary-pin__label:not(#ic-diary-boost) { color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; }
html body .app-shell .integrated-calendar .diary-pin__input:not(#ic-diary-boost) {
  box-sizing: border-box; width: 100%; min-height: 2.75rem; margin: 0; padding: .5rem .625rem; font: inherit; font-size: .9375rem;
  background: var(--ic-surface) !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
html body .app-shell .integrated-calendar .diary-pin__input[aria-invalid='true']:not(#ic-diary-boost) { border-color: var(--ic-expense) !important; }
.diary-pin__error { font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary-pin__error:not(#ic-diary-boost) { color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important; font-weight: 650; }
.diary-pin__confirm-text { font-size: .875rem; line-height: 1.5; }
</style>
