<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import BaseDialog from './BaseDialog.vue'
import { deleteCalendarDiary, fetchCalendarDiary, saveCalendarDiary } from '../../lib/api.js'
import { adjustDiaryLinks, diaryDraftPrefix, diarySegments } from '../../lib/calendarDiary.js'

const props = defineProps({ date: { type: String, required: true }, userId: { type: [String, Number], required: true }, daySources: { type: Object, required: true }, hideAmounts: Boolean })
const emit = defineEmits(['close', 'changed'])
const text = ref(''), links = ref([]), previews = ref([]), version = ref(null)
const loading = ref(true), loaded = ref(false), busy = ref(false), status = ref(''), error = ref(''), conflict = ref(false), storageError = ref(false)
const drafts = ref([]), editor = ref(null), selection = ref(null), selectedSource = ref(''), activePreview = ref(null)
let timer = null, maxTimer = null, dirty = false, revision = 0, composing = false, stopped = false, inFlight = null
let pendingEdit = null
let releaseDraftLock = null, recoveredDraft = null
const prefix = diaryDraftPrefix(props.userId, props.date)
const draftKey = `${prefix}${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
const segments = computed(() => diarySegments(text.value, links.value))
// Only the current user's day sources are offered; shared sources are excluded.
const options = computed(() => [
  ...(props.daySources.ledger || []).map(x => ({ kind: 'LEDGER_ENTRY', id: x.id, title: x.title || '가계부 거래' })),
  ...(props.daySources['travel-records'] || []).map(x => ({ kind: 'TRAVEL_RECORD', id: x.id, title: x.title || '여행 기록' })),
  ...(props.daySources.places || []).filter(x => x.sourceKind === 'VISIT').map(x => ({ kind: 'PLACE_VISIT', id: x.id, title: [x.placeName, x.title].filter(Boolean).join(' · ') || '위치 기록' })),
].filter(x => x.id != null))
function optionValue(option) { return `${option.kind}:${option.id}` }
function preview(link) { return previews.value.find(p => p.kind === link.kind && String(p.id) === String(link.id)) }
function amount(p) {
  if (props.hideAmounts) return '금액 숨김'
  if (p?.amount == null) return ''
  return `${new Intl.NumberFormat('ko-KR').format(Number(p.amount))} ${p.currency || ''}`.trim()
}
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
    localStorage.setItem(draftKey, JSON.stringify({ text: text.value, links: links.value, version: version.value, savedAt: Date.now() }))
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
function changed() { revision++; dirty = true; persist(); status.value = '저장 대기 중'; schedule() }
function onInput(event) {
  const next = event.target.value
  links.value = adjustDiaryLinks(text.value, next, links.value, pendingEdit)
  pendingEdit = null
  text.value = next; selection.value = null; changed()
}
function rememberSelection() {
  const node = editor.value
  if (node && node.selectionStart < node.selectionEnd) selection.value = { start: node.selectionStart, end: node.selectionEnd }
}
function addLink() {
  const option = options.value.find(x => optionValue(x) === selectedSource.value), range = selection.value
  if (!option || !range || range.end > text.value.length) return
  const splitsSurrogate = index => index > 0 && index < text.value.length && /[\uD800-\uDBFF]/.test(text.value[index - 1]) && /[\uDC00-\uDFFF]/.test(text.value[index])
  if (splitsSurrogate(range.start) || splitsSurrogate(range.end)) { error.value = '이모지 등 문자를 나누지 않도록 전체 문자를 선택해 주세요.'; return }
  if (links.value.length >= 100 || links.value.some(link => link.kind === option.kind && String(link.id) === String(option.id))) { error.value = '같은 기록은 한 번만 연결할 수 있으며 최대 100개까지 연결할 수 있습니다.'; return }
  if (links.value.some(link => range.start < link.end && range.end > link.start)) { error.value = '이미 연결된 텍스트와 겹칠 수 없습니다.'; return }
  links.value = [...links.value, { ...range, kind: option.kind, id: option.id }].sort((a, b) => a.start - b.start)
  selection.value = null; error.value = ''; changed()
}
function removeLink(link) { links.value = links.value.filter(item => item !== link); activePreview.value = null; changed() }
async function flush(keepalive = false) {
  clearTimers()
  if (!dirty || composing || conflict.value || loading.value || stopped) return inFlight
  if (inFlight) return inFlight
  const sentRevision = revision
  const payload = { version: version.value, text: text.value, links: links.value.map(link => ({ ...link })) }
  busy.value = true; status.value = '저장 중'; error.value = ''
  inFlight = (async () => {
    try {
      const result = await saveCalendarDiary(props.date, payload, keepalive === true ? { keepalive: true } : {})
      if (!result || result.version == null) throw new Error('저장 응답에 버전이 없습니다.')
      version.value = result.version
      previews.value = Array.isArray(result.previews) ? result.previews : []
      if (revision === sentRevision) {
        dirty = false; clearOwnDraft(); status.value = '저장됨'
        if (recoveredDraft) { await removeUnchangedDraft(recoveredDraft); recoveredDraft = null; scanDrafts() }
      }
      else { persist(); status.value = '추가 입력 저장 대기 중' }
      emit('changed')
    } catch (e) {
      persist()
      if (e.status === 409) { conflict.value = true; status.value = '버전 충돌'; error.value = '다른 탭 또는 기기에서 일기가 변경되었습니다. 서버 내용을 확인한 후 선택해 주세요.' }
      else { status.value = '저장 실패'; error.value = '서버에 저장하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.' }
    } finally { busy.value = false; inFlight = null }
    if (dirty && !conflict.value && revision !== sentRevision && !stopped) schedule()
  })()
  return inFlight
}
async function load() {
  loading.value = true; error.value = ''
  try {
    const result = await fetchCalendarDiary(props.date)
    if (!result || result.date !== props.date || typeof result.text !== 'string' || !Array.isArray(result.links)) throw new Error('Invalid diary response')
    if (stopped) return
    text.value = result?.text || ''; links.value = Array.isArray(result?.links) ? result.links : []
    previews.value = Array.isArray(result?.previews) ? result.previews : []; version.value = result?.version ?? null
    status.value = '불러옴'; loaded.value = true; scanDrafts()
  } catch { error.value = '일기를 불러오지 못했습니다. 다시 시도해 주세요.' }
  finally { loading.value = false }
}
function restoreDraft(draft) {
  recoveredDraft = { key: draft.key, raw: draft.raw }
  text.value = draft.text; links.value = draft.links; version.value = draft.version ?? null
  dirty = true; revision++; persist(); conflict.value = true
  status.value = '로컬 초안 복구됨'; error.value = '초안과 서버의 버전을 확인해 주세요. 서버 내용을 확인한 후 저장할 수 있습니다.'
}
async function deleteDraft(draft) {
  if (!await removeUnchangedDraft(draft)) error.value = '사용 중이거나 변경된 초안은 삭제하지 않았습니다. 다른 탭을 닫고 목록을 다시 확인해 주세요. 이 브라우저가 잠금을 지원하지 않으면 브라우저 저장소에서 직접 삭제해야 합니다.'
  scanDrafts()
}
async function resolveConflict(keepLocal) {
  try {
    const server = await fetchCalendarDiary(props.date)
    if (!server || server.date !== props.date || typeof server.text !== 'string' || !Array.isArray(server.links)) throw new Error('Invalid diary response')
    if (keepLocal) {
      version.value = server?.version ?? null; conflict.value = false; persist(); await flush()
    } else {
      if (!window.confirm('현재 편집 내용을 버리고 서버 내용을 불러올까요?')) return
      text.value = server?.text || ''; links.value = server?.links || []; previews.value = server?.previews || []; version.value = server?.version ?? null
      dirty = false; conflict.value = false; clearOwnDraft(); error.value = ''; status.value = '서버 내용을 불러옴'
    }
  } catch { error.value = '서버 내용을 확인하지 못했습니다. 초안을 유지하고 다시 시도해 주세요.' }
}
async function removeDiary() {
  if (busy.value || !window.confirm('서버의 이 날짜 일기를 삭제할까요? 연결된 원본은 삭제되지 않습니다.')) return
  clearTimers(); busy.value = true
  try {
    if (version.value != null) await deleteCalendarDiary(props.date, version.value)
    dirty = false; clearOwnDraft(); emit('changed'); emit('close')
  } catch (e) { if (e.status === 409) conflict.value = true; error.value = e.status === 409 ? '다른 곳에서 변경되어 삭제하지 않았습니다. 서버 내용을 확인해 주세요.' : '삭제하지 못했습니다.' }
  finally { busy.value = false }
}
async function close() {
  if (composing) { error.value = '입력 중인 문자를 완성한 뒤 닫아 주세요.'; return }
  await flush()
  if (dirty && !persist() && !window.confirm('로컬 초안도 저장하지 못했습니다. 저장되지 않은 내용을 버리고 닫을까요?')) return
  emit('close')
}
function pageHide() { persist(); if (!inFlight) flush(true) }
function online() { if (dirty && !conflict.value) schedule() }
onMounted(() => {
  if (navigator.locks) navigator.locks.request(draftKey, () => new Promise(resolve => { if (stopped) resolve(); else releaseDraftLock = resolve }))
  scanDrafts(); window.addEventListener('pagehide', pageHide); window.addEventListener('online', online); load()
})
onBeforeUnmount(() => { persist(); if (!inFlight && !composing) flush(true); stopped = true; releaseDraftLock?.(); clearTimers(); window.removeEventListener('pagehide', pageHide); window.removeEventListener('online', online) })
</script>

<template>
  <BaseDialog labelledby="diary-title" :close-on-backdrop="false" @close="close">
    <section class="diary">
      <header><h2 id="diary-title">{{ date }} 일기</h2><button type="button" data-modal-close @click="close">닫기</button></header>
      <p class="diary__notice">미저장 초안은 이 브라우저의 기기에 평문으로 보관됩니다. 같은 브라우저를 사용하는 사람이나 확장 프로그램이 읽을 수 있습니다. 저장 완료 시 이 편집기의 초안은 삭제되며, 아래에서 남은 초안을 직접 삭제할 수 있습니다. 브라우저 데이터 삭제 시 초안도 사라집니다. 금액 숨김은 기록 미리보기의 금액에만 적용되며 일기 본문이나 기록 제목에 직접 적힌 숫자는 가리지 않습니다.</p>
      <p v-if="storageError" role="alert">브라우저가 로컬 초안 저장을 거부했습니다. 창을 닫거나 새로고침하면 미저장 내용이 사라질 수 있습니다.</p>
      <p v-if="error" role="alert">{{ error }}</p><p role="status">{{ status }}</p>
      <button v-if="!loaded && !dirty" type="button" :disabled="loading" @click="load">다시 불러오기</button>
      <div v-if="!loading && drafts.length" class="diary__drafts"><strong>이 계정의 이 날짜에 남은 로컬 초안</strong><div v-for="draft in drafts" :key="draft.key"><span>{{ new Date(draft.savedAt).toLocaleString() }}</span> <button type="button" @click="restoreDraft(draft)">복구</button> <button type="button" @click="deleteDraft(draft)">초안 삭제</button></div></div>
      <template v-if="!loading && (loaded || dirty)">
        <div v-if="conflict" class="diary__conflict"><p>다른 내용으로 덮어쓸 수 있습니다. 현재 내용을 유지하려면 서버 최신 버전을 확인하고 저장하세요.</p><button type="button" :disabled="busy" @click="resolveConflict(true)">내 내용으로 최신 버전에 저장</button> <button type="button" :disabled="busy" @click="resolveConflict(false)">내 내용 버리고 서버 내용 불러오기</button></div>
        <label for="diary-text">일기 내용</label>
        <textarea id="diary-text" ref="editor" :value="text" rows="9" maxlength="16000" @beforeinput="pendingEdit = { start: $event.target.selectionStart, end: $event.target.selectionEnd, type: $event.inputType }" @input="onInput" @select="rememberSelection" @compositionstart="composing = true" @compositionend="composing = false; schedule()" />
        <p>텍스트를 선택한 뒤 이 날짜의 기록을 연결하세요. 연결된 텍스트를 수정하면 해당 연결이 해제됩니다.</p>
        <div class="diary__link-controls"><label for="diary-source">연결할 기록</label><select id="diary-source" v-model="selectedSource"><option value="">기록 선택</option><option v-for="option in options" :key="optionValue(option)" :value="optionValue(option)">{{ option.kind === 'LEDGER_ENTRY' ? '가계부' : option.kind === 'TRAVEL_RECORD' ? '여행' : '위치' }} · {{ option.title }}</option></select><button type="button" :disabled="!selection || !selectedSource" @click="addLink">선택 텍스트 연결</button></div>
        <div v-if="links.length" class="diary__render"><strong>연결 미리보기</strong><p class="diary__text"><template v-for="(segment, index) in segments" :key="index"><button v-if="segment.link" type="button" class="diary__linked" :aria-expanded="activePreview === index" @mouseenter="activePreview = index" @focus="activePreview = index" @click="activePreview = index">{{ segment.text }}</button><template v-else>{{ segment.text }}</template><span v-if="segment.link && activePreview === index" class="diary__preview"><template v-if="preview(segment.link)?.available"><strong>{{ preview(segment.link).title }}</strong><span v-if="preview(segment.link).category">{{ preview(segment.link).category }}</span><span v-if="preview(segment.link).amount != null">{{ amount(preview(segment.link)) }}</span></template><span v-else-if="preview(segment.link)">기록을 사용할 수 없습니다.</span><span v-else>저장 후 미리보기를 확인할 수 있습니다.</span><button type="button" @click="removeLink(segment.link)">연결 해제</button><button type="button" @click="activePreview = null">미리보기 닫기</button></span></template></p></div>
        <footer><button type="button" :disabled="busy || conflict || !dirty" @click="flush">지금 저장</button><button type="button" :disabled="busy" @click="removeDiary">일기 삭제</button></footer>
      </template>
    </section>
  </BaseDialog>
</template>

<style scoped>
.diary { display: grid; gap: .75rem; padding: 1rem; color: var(--ic-text); }
.diary header, .diary footer, .diary__link-controls { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
.diary header h2 { flex: 1; margin: 0; }
.diary textarea, .diary select { box-sizing: border-box; width: 100%; color: var(--ic-text); background: var(--ic-surface); border: 1px solid var(--ic-line); border-radius: .4rem; padding: .6rem; font: inherit; }
.diary textarea { resize: vertical; min-height: 10rem; }
.diary p { margin: 0; }
.diary__notice, .diary__drafts, .diary__conflict { padding: .65rem; border: 1px solid var(--ic-line); border-radius: .4rem; font-size: .875rem; }
.diary__text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.8; }
.diary__linked { text-decoration: underline; text-underline-offset: .2em; }
.diary__preview { display: inline-flex; flex-wrap: wrap; gap: .5rem; margin: .25rem; padding: .5rem; border: 1px solid var(--ic-line); border-radius: .4rem; background: var(--ic-surface); }
.diary button:focus-visible, .diary select:focus-visible, .diary textarea:focus-visible { outline: 3px solid var(--ic-accent); outline-offset: 2px; }
@media (max-width: 35rem) { .diary { padding: .75rem; } .diary button { min-height: 2.75rem; } }
</style>
