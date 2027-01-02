<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import BaseDialog from './BaseDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import InfoTip from './InfoTip.vue'
import CalendarIcon from './CalendarIcon.vue'
import DiaryEditorMirror from './DiaryEditorMirror.vue'
import DiaryLinkPicker from './DiaryLinkPicker.vue'
import DiaryLinkChips from './DiaryLinkChips.vue'
import DiaryReadView from './DiaryReadView.vue'
import DiaryAssistPanel from './DiaryAssistPanel.vue'
import DiaryMapPane from './DiaryMapPane.vue'
import { deleteCalendarDiary, fetchCalendarDiary, saveCalendarDiary } from '../../lib/api.js'
import { useMediaQuery } from '../../lib/useMediaQuery.js'
import {
  DIARY_MAX_LENGTH, DIARY_MAX_LINKS, adjustDiaryLinks, diaryDraftPrefix, diaryExcerpt, diaryInitialMode, diaryLinkOptions, diaryStatusLabel, diaryTitle,
  formatClockTime, formatDiarySavedAt, shouldAnnounceDiaryStatus, validateDiaryLink,
} from '../../lib/calendarDiary.js'
import { ASSIST_COPY, appendDiaryText } from '../../lib/diaryAssist.js'
import { PIN_COPY, diaryWorkspaceLayout, linkedPinIds, mapOpenKey, mergePinServerFields, parsePins, pinLinkOptions, pinsForSave } from '../../lib/diaryPins.js'

const NOTICE = '저장 전 초안은 이 브라우저에 암호화 없이 임시 보관되고, 서버에 저장되면 지워집니다. 같은 브라우저를 쓰는 사람이나 확장 프로그램이 읽을 수 있습니다.'
const props = defineProps({ date: { type: String, required: true }, todayIso: { type: String, required: true }, userId: { type: [String, Number], required: true }, daySources: { type: Object, required: true }, hideAmounts: Boolean })
const emit = defineEmits(['close', 'changed'])
const text = ref(''), links = ref([]), previews = ref([]), version = ref(null)
const pins = ref([])
const loading = ref(true), loaded = ref(false), busy = ref(false), error = ref(''), conflict = ref(false), storageError = ref(false)
const saveState = ref('loading'), savedClock = ref(''), mode = ref('edit'), onlineNow = ref(typeof navigator === 'undefined' ? true : navigator.onLine !== false)
const drafts = ref([]), editor = ref(null), selection = ref(null), rootEl = ref(null), editButton = ref(null)
// This exception belongs only to this open dialog, never to a saved diary or recovered draft.
const privateNewSession = ref(false)
const privacyBlocked = computed(() => props.hideAmounts && !privateNewSession.value)
const closing = ref(false), confirmDelete = ref(false), confirmState = ref(null), linkError = ref(''), menuOpen = ref(false), activeKey = ref(null)
let timer = null, maxTimer = null, dirty = false, revision = 0, composing = false, stopped = false, inFlight = null
let pendingEdit = null
let releaseDraftLock = null, recoveredDraft = null
const prefix = diaryDraftPrefix(props.userId, props.date)
const draftKey = `${prefix}${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`

// ---- presentation state ----
const title = computed(() => diaryTitle(props.date, props.todayIso))
const dateLabel = computed(() => { const [, m, d] = props.date.split('-').map(Number); return `${m}월 ${d}일` })
const optionData = computed(() => diaryLinkOptions(props.daySources, { hideAmounts: props.hideAmounts }))
// Only the current user's day sources are offered; shared sources are excluded.
const options = computed(() => [...optionData.value.options, ...pinLinkOptions(pins.value)])
const linkedKeys = computed(() => links.value.map(link => `${link.kind}:${link.id}`))
function preview(link) { return previews.value.find(p => p.kind === link.kind && String(p.id) === String(link.id)) }
const chipTitles = computed(() => Object.fromEntries(links.value.map(link => {
  const key = `${link.kind}:${link.id}`, p = preview(link)
  if (link.kind === 'DIARY_PIN') return [key, pins.value.find(pin => String(pin.id) === String(link.id))?.name || '핀']
  return [key, p ? (p.available ? (p.title || '기록') : '사용할 수 없는 기록') : options.value.find(option => option.key === key)?.title || '기록']
})))
// The editor is shown once the diary loaded, or once the user restored a local draft after a failed load.
const showBody = computed(() => !loading.value && (loaded.value || !['loading', 'idle'].includes(saveState.value)))
const statusLabel = computed(() => {
  if (saveState.value === 'loading') return diaryStatusLabel('loading')
  if (!showBody.value) return ''
  return diaryStatusLabel(saveState.value, { savedAt: savedClock.value, isNew: version.value == null, online: onlineNow.value })
})
const statusTone = computed(() => ['failed', 'conflict', 'recovered'].includes(saveState.value) ? 'warn' : undefined)
const announced = ref('')
let lastAnnounced = ''
watch(saveState, next => {
  if (shouldAnnounceDiaryStatus(next, lastAnnounced)) { announced.value = statusLabel.value; lastAnnounced = next }
}, { flush: 'post' })
const countText = computed(() => `${text.value.length.toLocaleString('ko-KR')} / ${DIARY_MAX_LENGTH.toLocaleString('ko-KR')}`)
const selectionText = computed(() => {
  const range = selection.value
  if (!range || range.end > text.value.length) return ''
  const chars = Array.from(text.value.slice(range.start, range.end).replace(/\s+/g, ' ').trim())
  return chars.length > 20 ? `${chars.slice(0, 20).join('')}…` : chars.join('')
})

// Fullscreen on phones; the dialog follows the visual viewport so the footer stays above the keyboard.
const compactDiary = useMediaQuery('(max-width: 47.99rem), (max-height: 30rem)')
const assistOpen = ref(false), assistMounted = ref(false)
const wideAssist = useMediaQuery('(min-width: 64rem) and (min-height: 30.01rem)')
const tripleWide = useMediaQuery('(min-width: 80rem) and (min-height: 30.01rem)')
// Column layouts remember the user's choice (mapWanted); step layouts show the map as a separate view (mapStep).
// The map never opens by itself while resizing or typing.
const mapWanted = ref(false), mapStep = ref(false), mapMounted = ref(false), mapToggle = ref(null), mapPane = ref(null), readView = ref(null), suggestRequest = ref(0)
const columnLayout = computed(() => wideAssist.value && !compactDiary.value)
const mapOpen = computed(() => columnLayout.value ? mapWanted.value : mapStep.value)
const layoutState = computed(() => diaryWorkspaceLayout({ compact: compactDiary.value, column: wideAssist.value && !compactDiary.value, triple: tripleWide.value && !compactDiary.value, mapOpen: mapOpen.value, assistOpen: assistOpen.value }))
const assistLayout = computed(() => layoutState.value.assistLayout)
const variant = computed(() => layoutState.value.variant)
const showEditorArea = computed(() => layoutState.value.showEditor)
const assistUndo = ref(null) // { text, links, applied, revisionAfter }
const assistNote = ref(''), assistToggle = ref(null), assistPanel = ref(null)
let assistNoteFor = ''
const visual = ref(null)
function readViewport() { const v = window.visualViewport; visual.value = v ? { height: v.height, offsetTop: v.offsetTop } : null }
const viewportStyle = computed(() => {
  if (!compactDiary.value || !visual.value) return {}
  return { height: `${visual.value.height}px`, ...(visual.value.offsetTop > 0 ? { transform: `translateY(${visual.value.offsetTop}px)` } : {}) }
})

function scanDrafts() {
  try {
    drafts.value = Object.keys(localStorage).filter(key => key.startsWith(prefix) && key !== draftKey).flatMap(key => {
      try { const raw = localStorage.getItem(key), value = JSON.parse(raw); return typeof value?.text === 'string' && Array.isArray(value.links) ? [{ key, raw, ...value }] : [] } catch { return [] }
    }).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
  } catch { storageError.value = true }
}
function persist() {
  if (!dirty) return true
  try {
    localStorage.setItem(draftKey, JSON.stringify({ text: text.value, links: links.value, pins: pins.value, version: version.value, savedAt: Date.now() }))
    storageError.value = false
    return true
  } catch { storageError.value = true; return false }
}
function clearOwnDraft() { try { localStorage.removeItem(draftKey) } catch { storageError.value = true } }
async function removeUnchangedDraft(draft) {
  // A live editor holds its key's exclusive lock until unmount. Without Web Locks,
  // leave the copy in place rather than risking another tab's work.
  if (!navigator.locks || !draft) return false
  try {
    return await navigator.locks.request(draft.key, { ifAvailable: true }, lock => {
      if (!lock || localStorage.getItem(draft.key) !== draft.raw) return false
      localStorage.removeItem(draft.key); return true
    })
  } catch { storageError.value = true; return false }
}
function clearTimers() { clearTimeout(timer); clearTimeout(maxTimer); timer = maxTimer = null }
function schedule() {
  if (composing || conflict.value || stopped) return
  clearTimeout(timer); timer = setTimeout(flush, 700)
  if (!maxTimer) maxTimer = setTimeout(flush, 5000)
}
watch(() => props.hideAmounts, hidden => {
  if (hidden) {
    privateNewSession.value = loaded.value && !loading.value && version.value == null && !text.value && !links.value.length && !pins.value.length && !drafts.value.length && !storageError.value && !dirty
    if (!privateNewSession.value) clearTimers()
  } else {
    privateNewSession.value = false
    if (dirty) schedule()
  }
})
function changed() { revision++; dirty = true; persist(); saveState.value = 'pending'; schedule() }
function onInput(event) {
  const next = event.target.value
  links.value = adjustDiaryLinks(text.value, next, links.value, pendingEdit)
  pendingEdit = null
  text.value = next; selection.value = null; changed()
}
function syncSelection() {
  const node = editor.value
  if (!node || document.activeElement !== node) return
  selection.value = node.selectionStart < node.selectionEnd ? { start: node.selectionStart, end: node.selectionEnd } : null
}
function focusEditor(start, end = start) {
  const node = editor.value
  if (!node) return
  node.focus({ preventScroll: true })
  const at = start ?? node.value.length
  node.setSelectionRange(at, end ?? at)
}
function addLink(option) {
  const range = selection.value
  const problem = validateDiaryLink(text.value, links.value, range, option)
  if (problem === 'invalid') return
  if (problem) { linkError.value = problem; return }
  links.value = [...links.value, { ...range, kind: option.kind, id: option.id }].sort((a, b) => a.start - b.start)
  selection.value = null; error.value = ''; linkError.value = ''; changed()
  nextTick(() => focusEditor(range.end))
}
function removeLink(link) { links.value = links.value.filter(item => item !== link); changed() }
async function onChipRemove(link) {
  const index = links.value.indexOf(link)
  removeLink(link)
  await nextTick()
  const removers = [...(rootEl.value?.querySelectorAll('.diary-link__remove') || [])]
  const target = removers[index] || removers[index - 1]
  if (target) { target.focus(); return }
  const trigger = rootEl.value?.querySelector('#diary-link-button')
  if (trigger && !trigger.disabled) trigger.focus(); else focusEditor()
}
function onChipSelect(link) { focusEditor(link.start, link.end) }
async function flush(keepalive = false) {
  if (privacyBlocked.value) return
  clearTimers()
  if (!dirty || composing || conflict.value || loading.value || stopped) return inFlight
  if (inFlight) return inFlight
  const sentRevision = revision
  const payload = { version: version.value, text: text.value, links: links.value.map(link => ({ ...link })), pins: pinsForSave(pins.value) }
  busy.value = true; saveState.value = 'saving'; error.value = ''
  inFlight = (async () => {
    try {
      const result = await saveCalendarDiary(props.date, payload, keepalive === true ? { keepalive: true } : {})
      if (!result || result.version == null) throw new Error('저장 응답에 버전이 없습니다.')
      version.value = result.version
      previews.value = Array.isArray(result.previews) ? result.previews : []
      const linkedBefore = linkedPinIds(pins.value); pins.value = mergePinServerFields(pins.value, result.pins); const placeRecordsCreated = [...linkedPinIds(pins.value)].some(id => !linkedBefore.has(id))
      if (revision === sentRevision) {
        dirty = false; clearOwnDraft(); saveState.value = 'saved'; savedClock.value = formatClockTime(new Date())
        if (recoveredDraft) { await removeUnchangedDraft(recoveredDraft); recoveredDraft = null; scanDrafts() }
      }
      else { persist(); saveState.value = 'pending' }
      emit('changed', { date: props.date, deleted: false, version: result.version, text: typeof result.text === 'string' ? result.text : payload.text, updatedAt: result.updatedAt, placeRecordsCreated })
    } catch (e) {
      persist()
      if (e.status === 409) { privateNewSession.value = false; conflict.value = true; saveState.value = 'conflict'; error.value = '다른 탭 또는 기기에서 일기가 변경되었습니다. 서버 내용을 확인한 후 선택해 주세요.' }
      else { saveState.value = 'failed'; error.value = '서버에 저장하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.' }
    } finally { busy.value = false; inFlight = null }
    if (dirty && !conflict.value && revision !== sentRevision && !stopped) schedule()
  })()
  return inFlight
}
async function load() {
  privateNewSession.value = false
  loading.value = true; error.value = ''; saveState.value = 'loading'
  try {
    const result = await fetchCalendarDiary(props.date)
    if (!result || result.date !== props.date || typeof result.text !== 'string' || !Array.isArray(result.links)) throw new Error('Invalid diary response')
    if (stopped) return
    text.value = result?.text || ''; links.value = Array.isArray(result?.links) ? result.links : []
    previews.value = Array.isArray(result?.previews) ? result.previews : []; version.value = result?.version ?? null
    pins.value = parsePins(result.pins)
    saveState.value = 'idle'; savedClock.value = version.value != null ? formatDiarySavedAt(result.updatedAt, props.todayIso) : ''
    mode.value = diaryInitialMode({ loaded: true, version: version.value, text: text.value, restored: false })
    loaded.value = true; scanDrafts()
    privateNewSession.value = props.hideAmounts && version.value == null && !text.value && !links.value.length && !pins.value.length && !drafts.value.length && !storageError.value
  } catch { error.value = '일기를 불러오지 못했습니다. 다시 시도해 주세요.'; saveState.value = 'idle'; mode.value = 'edit' }
  finally { loading.value = false }
}
function restoreDraft(draft) {
  privateNewSession.value = false
  recoveredDraft = { key: draft.key, raw: draft.raw }
  text.value = draft.text; links.value = draft.links; pins.value = parsePins(draft.pins); version.value = draft.version ?? null
  dirty = true; revision++; persist(); conflict.value = true
  saveState.value = 'recovered'; mode.value = 'edit'; error.value = '초안과 서버의 버전을 확인해 주세요. 서버 내용을 확인한 후 저장할 수 있습니다.'
}
async function deleteDraft(draft) {
  if (!await removeUnchangedDraft(draft)) error.value = '사용 중이거나 변경된 초안은 삭제하지 않았습니다. 다른 탭을 닫고 목록을 다시 확인해 주세요. 이 브라우저가 잠금을 지원하지 않으면 브라우저 저장소에서 직접 삭제해야 합니다.'
  scanDrafts()
}
function askConfirm({ title: confirmTitle, message, confirmLabel }) {
  return new Promise(resolve => {
    confirmState.value?.resolve(false)
    confirmState.value = { title: confirmTitle, message, confirmLabel, resolve }
  })
}
function settleConfirm(answer) {
  const current = confirmState.value
  if (!current) return
  confirmState.value = null
  current.resolve(answer)
}
async function resolveConflict(keepLocal) {
  try {
    const server = await fetchCalendarDiary(props.date)
    if (!server || server.date !== props.date || typeof server.text !== 'string' || !Array.isArray(server.links)) throw new Error('Invalid diary response')
    if (keepLocal) {
      version.value = server?.version ?? null; conflict.value = false; persist(); await flush()
    } else {
      if (!await askConfirm({ title: '서버 내용을 불러올까요?', message: '현재 편집 내용을 버리고 서버에 저장된 내용으로 바꿉니다. 이 작업은 되돌릴 수 없습니다.', confirmLabel: '서버 내용 불러오기' })) return
      text.value = server?.text || ''; links.value = server?.links || []; pins.value = parsePins(server?.pins); previews.value = server?.previews || []; version.value = server?.version ?? null
      dirty = false; conflict.value = false; clearOwnDraft(); error.value = ''; saveState.value = 'reloaded'
    }
  } catch { error.value = '서버 내용을 확인하지 못했습니다. 초안을 유지하고 다시 시도해 주세요.' }
}
async function removeDiary() {
  if (busy.value) return
  clearTimers(); busy.value = true
  try {
    if (version.value != null) await deleteCalendarDiary(props.date, version.value)
    dirty = false; clearOwnDraft(); emit('changed', { date: props.date, deleted: true }); emit('close')
  } catch (e) { confirmDelete.value = false; if (e.status === 409) conflict.value = true; error.value = e.status === 409 ? '다른 곳에서 변경되어 삭제하지 않았습니다. 서버 내용을 확인해 주세요.' : '삭제하지 못했습니다.' }
  finally { busy.value = false }
}
async function close() {
  if (composing) { error.value = '입력 중인 문자를 완성한 뒤 닫아 주세요.'; return }
  closing.value = true
  try {
    await flush()
    if (dirty && !persist() && !await askConfirm({ title: '저장하지 않고 닫을까요?', message: '로컬 초안도 저장하지 못했습니다. 저장되지 않은 내용을 버리고 닫습니다.', confirmLabel: '버리고 닫기' })) return
    emit('close')
  } finally { closing.value = false }
}
function pageHide() { persist(); if (!inFlight) flush(true) }
function online() { if (dirty && !conflict.value) schedule() }
const setOnline = () => { onlineNow.value = navigator.onLine !== false }

// ---- AI helper: drafts enter the editor only through changed(), exactly like typing ----
function assistRefusal() {
  if (composing) return ASSIST_COPY.applyComposing
  if (stopped || privacyBlocked.value || loading.value || !showBody.value) return ASSIST_COPY.applyUnavailable
  if (conflict.value || saveState.value === 'recovered') return ASSIST_COPY.blockedByConflict
  return ''
}
function showAssistNote(message) { assistNote.value = message; assistNoteFor = text.value }
async function applyAssist({ action, draft }) {
  let refusal = assistRefusal()
  if (refusal) return { ok: false, message: refusal }
  let next, nextLinks
  if (action === 'insert') {
    if (text.value.trim() || links.value.length) return { ok: false, message: ASSIST_COPY.applyNotEmpty }
    next = draft; nextLinks = []
  } else if (action === 'append') {
    next = appendDiaryText(text.value, draft)
    if (next == null) return { ok: false, message: ASSIST_COPY.appendTooLong }
    nextLinks = adjustDiaryLinks(text.value, next, links.value, { start: text.value.length, end: text.value.length, type: 'insertText' })
  } else if (action === 'replace') {
    if (props.hideAmounts) return { ok: false, message: ASSIST_COPY.applyUnavailable }
    const confirmed = await askConfirm({ title: ASSIST_COPY.confirmTitle, message: ASSIST_COPY.confirmMessage(text.value.length, links.value.length), confirmLabel: ASSIST_COPY.confirmLabel })
    if (!confirmed) return { ok: false, message: '' }
    // The editor may have changed while the confirmation was open.
    refusal = assistRefusal()
    if (refusal || props.hideAmounts) return { ok: false, message: refusal || ASSIST_COPY.applyUnavailable }
    next = draft; nextLinks = []
  } else return { ok: false, message: '' }
  const before = { text: text.value, links: links.value }
  pendingEdit = null; text.value = next; links.value = nextLinks; selection.value = null; error.value = ''
  changed()
  assistNote.value = ''
  assistUndo.value = { ...before, applied: next, revisionAfter: revision }
  if (assistLayout.value === 'step') assistOpen.value = false
  await nextTick()
  const caret = action === 'append' ? next.length : draft.length
  if (window.matchMedia?.('(pointer: fine)').matches) focusEditor(caret); else rootEl.value?.querySelector('.diary-assist-applied')?.focus()
  return { ok: true }
}
function undoAssist() {
  const undo = assistUndo.value
  if (!undo || revision !== undo.revisionAfter || text.value !== undo.applied) { assistUndo.value = null; showAssistNote(ASSIST_COPY.undoImpossible); return }
  pendingEdit = null; text.value = undo.text; links.value = undo.links; selection.value = null
  changed()
  assistUndo.value = null; showAssistNote(ASSIST_COPY.undone)
  nextTick(() => { if (window.matchMedia?.('(pointer: fine)').matches) focusEditor(undo.text.length) })
}
function dismissAssistNote() { assistUndo.value = null; assistNote.value = '' }
async function toggleAssist() {
  if (assistOpen.value) { assistOpen.value = false; await nextTick(); assistToggle.value?.focus(); return }
  if (mode.value === 'read') await startEditing()
  if (!columnLayout.value) mapStep.value = false
  assistMounted.value = true; assistOpen.value = true
  await nextTick()
  assistPanel.value?.focusStart()
}
async function closeAssist() { assistOpen.value = false; await nextTick(); assistToggle.value?.focus() }
watch(text, value => {
  if (assistUndo.value && value !== assistUndo.value.applied) assistUndo.value = null
  if (assistNote.value && value !== assistNoteFor) assistNote.value = ''
})
watch(privacyBlocked, blocked => { if (blocked) assistOpen.value = false })

// ---- map pins: pins enter the diary only through changed(), exactly like typing ----
function applyPinChange({ pins: nextPins, links: nextLinks = null }) {
  if (composing) return { ok: false, message: PIN_COPY.refuseComposing }
  if (stopped || privacyBlocked.value || loading.value || !showBody.value || mode.value !== 'edit') return { ok: false, message: PIN_COPY.refuseUnavailable }
  pendingEdit = null
  pins.value = nextPins
  if (nextLinks) { links.value = nextLinks; selection.value = null }
  error.value = ''
  changed()
  return { ok: true }
}
function readMapPref() { try { return localStorage.getItem(mapOpenKey(props.userId)) } catch { return null } }
function writeMapPref(open) { try { localStorage.setItem(mapOpenKey(props.userId), open ? '1' : '0') } catch { /* storage unavailable */ } }
let mapDecided = false
// Decided once, when the diary has loaded: the remembered choice, otherwise open only for a diary that already has pins.
watch(loading, (now, before) => {
  if (!before || now || mapDecided) return
  mapDecided = true
  const pref = readMapPref()
  mapWanted.value = pref === '1' || (pref !== '0' && pins.value.length > 0)
  if (mapWanted.value) mapMounted.value = true
})
async function openMap({ persist = false } = {}) {
  if (layoutState.value.exclusive && assistOpen.value) assistOpen.value = false
  if (columnLayout.value) { mapWanted.value = true; if (persist) writeMapPref(true) } else mapStep.value = true
  mapMounted.value = true
  await nextTick()
}
function hideMap() {
  if (columnLayout.value) { mapWanted.value = false; writeMapPref(false) } else mapStep.value = false
}
async function toggleMap() {
  if (layoutState.value.showMap) { hideMap(); await nextTick(); mapToggle.value?.focus(); return }
  await openMap({ persist: true }); mapPane.value?.focusStart()
}
async function closeMap() { hideMap(); await nextTick(); mapToggle.value?.focus() }
async function showPin(id) { await openMap({ persist: false }); mapPane.value?.focusPin(id) }
async function showPinText(id) {
  const link = links.value.find(l => l.kind === 'DIARY_PIN' && String(l.id) === String(id))
  if (!link) return
  if (layoutState.value.mapLayout === 'step') mapStep.value = false
  await nextTick()
  if (mode.value === 'edit') focusEditor(link.start, link.end); else readView.value?.openPreviewFor(`DIARY_PIN:${id}`)
}
async function findPlacesAfterDraft() { await openMap({ persist: false }); suggestRequest.value++ }
watch([compactDiary, wideAssist, tripleWide], () => { if (!columnLayout.value) mapStep.value = false })
watch(privacyBlocked, blocked => { if (blocked) mapStep.value = false })

// ---- focus helpers (presentation only) ----
async function startEditing() {
  mode.value = 'edit'
  await nextTick()
  focusEditor()
}
function focusInitial() {
  const closeButton = rootEl.value?.querySelector('.diary__close')
  if (!closeButton || document.activeElement !== closeButton) return
  if (mode.value === 'read') editButton.value?.focus()
  else if (editor.value && window.matchMedia?.('(pointer: fine)').matches) focusEditor()
}
watch(loading, async value => { if (value) return; await nextTick(); focusInitial() })

onMounted(() => {
  if (navigator.locks) navigator.locks.request(draftKey, () => new Promise(resolve => { if (stopped) resolve(); else releaseDraftLock = resolve }))
  scanDrafts(); window.addEventListener('pagehide', pageHide); window.addEventListener('online', online); load()
  window.addEventListener('online', setOnline); window.addEventListener('offline', setOnline)
  document.addEventListener('selectionchange', syncSelection)
  if (window.visualViewport) { readViewport(); window.visualViewport.addEventListener('resize', readViewport); window.visualViewport.addEventListener('scroll', readViewport) }
})
onBeforeUnmount(() => {
  persist(); if (!inFlight && !composing) flush(true); stopped = true; releaseDraftLock?.(); clearTimers(); window.removeEventListener('pagehide', pageHide); window.removeEventListener('online', online)
  window.removeEventListener('online', setOnline); window.removeEventListener('offline', setOnline)
  document.removeEventListener('selectionchange', syncSelection)
  window.visualViewport?.removeEventListener('resize', readViewport); window.visualViewport?.removeEventListener('scroll', readViewport)
})
</script>

<template>
  <BaseDialog :variant="variant" labelledby="diary-title" :close-on-backdrop="false" initial-focus=".diary__close" :style="viewportStyle" class="diary-dialog" @close="close">
    <div ref="rootEl" class="diary">
      <header class="diary__head">
        <div class="diary__head-row">
          <h2 id="diary-title">{{ title }}</h2>
          <InfoTip :text="NOTICE" />
          <button v-if="showBody && !privacyBlocked" ref="assistToggle" type="button" class="diary__btn diary__btn--small diary__assist-toggle" :aria-expanded="assistOpen ? 'true' : 'false'" aria-controls="diary-assist" :aria-label="compactDiary ? ASSIST_COPY.toggle : undefined" @click="toggleAssist"><CalendarIcon name="sparkle" :size="16" /><span v-if="!compactDiary">{{ ASSIST_COPY.toggle }}</span></button>
          <button v-if="showBody && !privacyBlocked" ref="mapToggle" type="button" class="diary__btn diary__btn--small diary__map-toggle" :aria-expanded="layoutState.showMap ? 'true' : 'false'" aria-controls="diary-map" :aria-label="compactDiary ? PIN_COPY.toggle : undefined" @click="toggleMap"><CalendarIcon name="map" :size="16" /><span v-if="!compactDiary">{{ PIN_COPY.toggle }}</span></button>
          <span class="diary__privacy-slot" data-amount-privacy-slot></span>
          <button type="button" class="diary__close diary__icon-btn" aria-label="닫기" data-modal-close @click="close"><CalendarIcon name="close" :size="18" /></button>
        </div>
        <div class="diary-status" :data-tone="statusTone" aria-hidden="true">{{ statusLabel }}</div>
        <p class="sr-only diary-status-live" role="status" aria-live="polite" aria-atomic="true">{{ announced }}</p>
      </header>

      <div v-if="!hideAmounts" class="diary__banners" :class="{ 'diary__banners--conflict': conflict && showBody }">
        <div v-if="storageError" class="diary-banner" role="alert">브라우저가 로컬 초안 저장을 거부했습니다. 창을 닫거나 새로고침하면 미저장 내용이 사라질 수 있습니다.</div>
        <div v-if="error" class="diary-banner" role="alert">
          <div class="diary-banner__msg">{{ error }}</div>
          <div v-if="!loading && !loaded && saveState === 'idle'" class="diary-banner__actions"><button type="button" class="diary__btn diary__btn--small" @click="load">일기 다시 불러오기</button></div>
        </div>
        <div v-if="conflict && showBody" class="diary-banner diary__conflict">
          <div class="diary-banner__msg">다른 내용으로 덮어쓸 수 있습니다. 현재 내용을 유지하려면 서버 최신 버전을 확인하고 저장하세요.</div>
          <div class="diary-banner__actions"><button type="button" class="diary__btn diary__btn--small" :disabled="busy" @click="resolveConflict(true)">내 내용으로 최신 버전에 저장</button><button type="button" class="diary__btn diary__btn--small" :disabled="busy" @click="resolveConflict(false)">내 내용 버리고 서버 내용 불러오기</button></div>
        </div>
        <div v-if="!loading && drafts.length" class="diary-banner diary__drafts">
          <div class="diary-banner__msg">이 브라우저에 저장되지 않은 초안이 있습니다.</div>
          <div v-for="draft in drafts" :key="draft.key" class="diary__draft">
            <div class="diary__draft-text">{{ new Date(draft.savedAt).toLocaleString() }} “{{ diaryExcerpt(draft.text, 30) }}”</div>
            <div class="diary-banner__actions"><button type="button" class="diary__btn diary__btn--small" @click="restoreDraft(draft)">복구</button><button type="button" class="diary__btn diary__btn--small" @click="deleteDraft(draft)">초안 삭제</button></div>
          </div>
        </div>
      </div>

      <div class="diary__workspace" :data-layout="layoutState.layout">
      <div v-show="showEditorArea" class="diary__body">
        <p v-if="privacyBlocked" role="status">금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.</p>
        <div v-else-if="loading" class="diary__skeleton" aria-hidden="true"><div /><div /><div /></div>
        <template v-else-if="showBody">
          <DiaryReadView v-if="mode === 'read'" ref="readView" @show-pin="showPin" :text="text" :links="links" :previews="previews" :hide-amounts="hideAmounts" />
          <template v-else>
            <div class="diary-editor">
              <DiaryEditorMirror :target="editor" :text="text" :links="links" :active-key="activeKey" :pending="menuOpen ? selection : null" />
              <label for="diary-text" class="sr-only">일기 내용</label>
              <textarea id="diary-text" ref="editor" class="diary-editor__input" :value="text" :maxlength="DIARY_MAX_LENGTH" placeholder="오늘 있었던 일을 적어 보세요." aria-describedby="diary-count diary-link-hint"
                @beforeinput="pendingEdit = { start: $event.target.selectionStart, end: $event.target.selectionEnd, type: $event.inputType }" @input="onInput" @select="syncSelection" @keyup="syncSelection" @mouseup="syncSelection" @touchend="syncSelection"
                @compositionstart="composing = true" @compositionend="composing = false; schedule()" />
            </div>
            <DiaryLinkPicker v-if="!hideAmounts" :options="options" :sources-ready="optionData.sourcesReady" :selection-text="selectionText" :linked-keys="linkedKeys" :full="links.length >= DIARY_MAX_LINKS" :date-label="dateLabel" @pick="addLink" @open-change="menuOpen = $event" />
            <div v-if="linkError" class="diary-banner" role="alert">{{ linkError }}</div>
            <DiaryLinkChips v-if="!hideAmounts" :links="links" :text="text" :titles="chipTitles" :scroll="compactDiary" @focus-link="activeKey = $event" @select-link="onChipSelect" @remove="onChipRemove" />
          </template>
        </template>
        <div v-if="assistUndo || assistNote" class="diary-assist-applied" role="status" tabindex="-1">
          <span>{{ assistUndo ? ASSIST_COPY.applied : assistNote }}</span>
          <button v-if="assistUndo" type="button" class="diary__btn diary__btn--small" @click="undoAssist">{{ ASSIST_COPY.undo }}</button>
          <button v-if="assistUndo && !privacyBlocked" type="button" class="diary__btn diary__btn--small" @click="findPlacesAfterDraft">{{ PIN_COPY.findAfterDraft }}</button>
          <button type="button" class="diary__icon-btn diary-assist-applied__close" :aria-label="ASSIST_COPY.dismiss" @click="dismissAssistNote"><CalendarIcon name="close" :size="16" /></button>
        </div>
      </div>
      <DiaryMapPane v-if="mapMounted && showBody && !privacyBlocked" v-show="layoutState.showMap" ref="mapPane" :date="date" :user-id="userId" :day-sources="daySources" :hide-amounts="hideAmounts" :private-session="privateNewSession" :mode="mode" :layout="layoutState.mapLayout" :text="text" :links="links" :pins="pins" :selection="selection" :selection-text="selectionText" :suggest-request="suggestRequest" :apply="applyPinChange" @close="closeMap" @show-text="showPinText" />
      <DiaryAssistPanel v-if="assistMounted && !privacyBlocked" v-show="layoutState.showAssist" ref="assistPanel" :date="date" :user-id="userId" :day-sources="daySources" :hide-amounts="hideAmounts"
        :editor-text="text" :link-count="links.length" :layout="assistLayout" :blocked="conflict || saveState === 'recovered'" :apply="applyAssist" @close="closeAssist" />
      </div>

      <footer v-if="!privacyBlocked" class="diary__foot">
        <div class="diary__foot-start"><button v-if="!hideAmounts && version != null && showBody" type="button" class="diary__btn diary__btn--danger" aria-label="일기 삭제" :disabled="busy" @click="confirmDelete = true"><CalendarIcon name="trash" :size="16" /><span class="diary__btn-label">일기 삭제</span></button></div>
        <div class="diary__foot-mid"><div v-if="showBody && mode === 'edit'" id="diary-count" class="diary-count" :data-near-limit="text.length >= 15000 ? 'true' : undefined">{{ countText }}</div></div>
        <div class="diary__foot-end">
          <template v-if="!showBody"><button type="button" class="diary__btn" :disabled="closing" @click="close">닫기</button></template>
          <template v-else-if="mode === 'read'"><button ref="editButton" type="button" class="diary__btn diary__btn--primary" @click="startEditing"><CalendarIcon name="edit" :size="16" />수정</button></template>
          <template v-else>
            <button v-if="saveState === 'failed'" type="button" class="diary__btn" @click="flush()">다시 시도</button>
            <button type="button" class="diary__btn diary__btn--primary" :disabled="closing" @click="close">완료</button>
          </template>
        </div>
      </footer>
    </div>
  </BaseDialog>
  <ConfirmDialog v-if="confirmState && !hideAmounts" :title="confirmState.title" :message="confirmState.message" :confirm-label="confirmState.confirmLabel" @confirm="settleConfirm(true)" @close="settleConfirm(false)" />
  <ConfirmDialog v-if="confirmDelete && !hideAmounts" title="일기를 삭제할까요?" message="이 날짜의 일기 본문과 연결이 삭제되며 되돌릴 수 없습니다. 연결된 원본 기록은 삭제되지 않습니다." confirm-label="삭제" :busy="busy" @confirm="removeDiary" @close="confirmDelete = false" />
</template>

<style scoped>
.diary { display: grid; grid-template-rows: auto auto minmax(0, 1fr) auto; height: 100%; min-height: 0; color: var(--ic-text); }
.diary p, .diary h2 { margin: 0; }
.diary__head { display: grid; gap: .125rem; padding: .75rem 1rem .5rem; border-bottom: 1px solid var(--ic-grid-line); }
.diary__head-row { display: flex; align-items: center; gap: .5rem; min-width: 0; }
.diary__head h2 { min-width: 0; font-size: 1.0625rem; line-height: 1.3; overflow-wrap: anywhere; }
.diary__close { margin-left: auto; }
.diary__privacy-slot { display: inline-flex; flex: 0 0 auto; margin-left: auto; }
.diary__privacy-slot:not(:empty) + .diary__close { margin-left: 0; }
html body .app-shell .integrated-calendar .diary-status:not(#ic-diary-boost) { min-height: 1.125rem; font-size: .8125rem; color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
html body .app-shell .integrated-calendar .diary-status[data-tone='warn']:not(#ic-diary-boost) { color: var(--ic-warning) !important; -webkit-text-fill-color: var(--ic-warning) !important; font-weight: 700; }
.diary__banners { display: grid; min-height: 0; max-height: 45%; overflow: auto; padding: 0 1rem; }
/* That 45% is measured against the notices themselves, not the window, so it cut off the choice buttons. */
.diary__banners--conflict { max-height: 60dvh; }
.diary__banners > .diary-banner { margin-top: .5rem; }
.diary-banner { display: grid; gap: .5rem; padding: .5rem .75rem; border-left: 3px solid var(--ic-warning); background: var(--ic-warning-soft); font-size: .875rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-banner:not(#ic-diary-boost) { background: var(--ic-warning-soft) !important; border-radius: 0 !important; }
.diary-banner__actions { display: flex; flex-wrap: wrap; gap: .5rem; }
.diary__draft { display: grid; gap: .375rem; }
.diary__draft-text { overflow-wrap: anywhere; }
.diary__workspace { grid-row: 3; display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); min-height: 0; }
.diary__workspace[data-layout='editor'] { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'main'; }
.diary__workspace[data-layout='map-editor'] { grid-template-columns: minmax(19rem, 25rem) minmax(0, 1fr); grid-template-areas: 'map main'; }
.diary__workspace[data-layout='editor-assist'] { grid-template-columns: minmax(0, 1fr) minmax(22rem, 30rem); grid-template-areas: 'main assist'; }
.diary__workspace[data-layout='map-editor-assist'] { grid-template-columns: minmax(18rem, 22rem) minmax(24rem, 1fr) minmax(20rem, 28rem); grid-template-areas: 'map main assist'; }
.diary__workspace[data-layout='step-map'] { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'map'; }
.diary__workspace[data-layout='step-assist'] { grid-template-columns: minmax(0, 1fr); grid-template-areas: 'assist'; }
.diary__body { grid-area: main; }
.diary-map { grid-area: map; }
.diary-assist { grid-area: assist; }
.diary__body { display: flex; flex-direction: column; gap: .5rem; min-height: 0; overflow: auto; overscroll-behavior: contain; padding: .75rem 1rem; }
.diary__skeleton { display: grid; gap: .625rem; }
.diary__skeleton div { height: 1rem; background: var(--ic-surface-muted); }
.diary__skeleton div:last-child { width: 60%; }
.diary-editor { position: relative; display: flex; flex: 1 1 auto; min-height: 6rem; }
html body .app-shell .integrated-calendar .diary-editor:not(#ic-diary-boost) { background: var(--ic-surface) !important; border-radius: .5rem !important; }
html body .app-shell .integrated-calendar .diary-editor__input:not(#ic-diary-boost) {
  position: relative; z-index: 1; box-sizing: border-box; flex: 1 1 auto; width: 100%; height: 100%; min-height: 6rem; margin: 0; padding: .75rem; resize: none;
  scrollbar-gutter: stable; font: inherit; line-height: 1.7;
  background: transparent !important; border: 1px solid var(--ic-line) !important; border-radius: .5rem !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; caret-color: var(--ic-accent);
}
.diary__foot { grid-row: 4; display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: .5rem; padding: .625rem 1rem calc(.75rem + env(safe-area-inset-bottom)); border-top: 1px solid var(--ic-grid-line); }
.diary__foot-mid { text-align: center; min-width: 0; }
.diary__foot-start, .diary__foot-end { display: flex; align-items: center; gap: .5rem; }
html body .app-shell .integrated-calendar .diary-count:not(#ic-diary-boost) { font-size: .8125rem; font-variant-numeric: tabular-nums; color: var(--ic-text-soft) !important; -webkit-text-fill-color: var(--ic-text-soft) !important; }
html body .app-shell .integrated-calendar .diary-count[data-near-limit]:not(#ic-diary-boost) { color: var(--ic-warning) !important; -webkit-text-fill-color: var(--ic-warning) !important; font-weight: 700; }
html body .app-shell .integrated-calendar .diary__btn:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary__icon-btn:not(#ic-diary-boost) {
  display: inline-flex; align-items: center; justify-content: center; gap: .375rem; box-sizing: border-box; min-height: 2.75rem; padding: .25rem .875rem;
  border: 1px solid var(--ic-line) !important; border-radius: .625rem !important; background: var(--ic-surface) !important;
  color: var(--ic-text) !important; -webkit-text-fill-color: var(--ic-text) !important; font: inherit; font-weight: 650; cursor: pointer;
}
html body .app-shell .integrated-calendar .diary__icon-btn:not(#ic-diary-boost) { min-width: 2.75rem; padding: 0; border-color: transparent !important; background: transparent !important; }
html body .app-shell .integrated-calendar .diary__btn--small:not(#ic-diary-boost) { min-height: 2.75rem; font-size: .8125rem; }
html body .app-shell .integrated-calendar .diary__btn--primary:not(#ic-diary-boost) {
  background: var(--ic-accent) !important; border-color: var(--ic-accent) !important; color: var(--ic-accent-contrast) !important; -webkit-text-fill-color: var(--ic-accent-contrast) !important;
}
html body .app-shell .integrated-calendar .diary__btn--danger:not(#ic-diary-boost) {
  background: transparent !important; border-color: var(--ic-expense) !important; color: var(--ic-expense) !important; -webkit-text-fill-color: var(--ic-expense) !important;
}
html body .app-shell .integrated-calendar .diary__btn--danger:is(:hover, :focus-visible):not(#ic-diary-boost) { background: var(--ic-expense-soft) !important; }
html body .app-shell .integrated-calendar .diary__btn:disabled:not(#ic-diary-boost) { opacity: .6; cursor: not-allowed; }
.diary__assist-toggle { margin-left: auto; }
.diary__assist-toggle + .diary__close { margin-left: 0; }
.diary__map-toggle { margin-left: auto; }
.diary__assist-toggle + .diary__map-toggle { margin-left: 0; }
.diary__map-toggle + .diary__close { margin-left: 0; }
html body .app-shell .integrated-calendar .diary__map-toggle[aria-expanded='true']:not(#ic-diary-boost),
html body .app-shell .integrated-calendar .diary__assist-toggle[aria-expanded='true']:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; border-color: var(--ic-accent) !important; }
.diary-assist-applied { display: flex; flex-wrap: wrap; align-items: center; gap: .25rem .5rem; padding: .125rem .25rem .125rem .75rem; border-left: 3px solid var(--ic-accent); font-size: .875rem; line-height: 1.45; }
html body .app-shell .integrated-calendar .diary-assist-applied:not(#ic-diary-boost) { background: var(--ic-accent-soft) !important; border-radius: 0 !important; color: var(--ic-text) !important; }
.diary-assist-applied__close { margin-left: auto; }
@media (max-width: 47.99rem) { .diary__head { padding-inline: .75rem; } .diary__banners, .diary__body { padding-inline: .75rem; } .diary__foot { padding-inline: .75rem; } }
@media (max-width: 47.99rem), (max-height: 30rem) { .diary__banners { max-height: 60dvh; } }
@media (max-width: 24rem) { .diary__btn-label { display: none; } }
</style>
