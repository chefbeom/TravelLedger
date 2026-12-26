<script setup>
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import MapSheet from './MapSheet.vue'
import { defaultTripDate, PLACE_NAME_MAX } from '../../lib/placeDraft.js'
import { toIsoDate } from '../../lib/format.js'

const props = defineProps({
  draft: { type: Object, required: true },
  // What the user had typed, when the host mounts the card again (after it was put away for another screen).
  initialName: { type: String, default: null },
  // Likewise the answer of fields() at that time. Read once, when the card is mounted.
  initialFields: { type: Object, default: null },
  plans: { type: Array, default: () => [] },
  activeMap: { type: Object, default: null },
  defaultPlanId: { type: [String, Number], default: null },
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
})
const emit = defineEmits(['save', 'details', 'create-trip', 'update:name', 'close'])

const NEW_TRIP = 'new'
const id = useId()
const nameInput = ref(null)
const dateInput = ref(null)
const title = ref(null)
const name = ref(props.initialName ?? (props.draft.name || ''))
// 초안이 채워 준 이름. 사용자가 이것과 다르게 입력했을 때만 닫기 전에 묻는다.
const baseline = ref(props.draft.name || '')
const dirty = computed(() => Boolean(name.value.trim()) && name.value.trim() !== baseline.value.trim())
const nameError = ref('')
const dateError = ref('')
const kept = props.initialFields
const linkToMap = ref(kept?.linkToMap ?? true)

const findPlan = value => props.plans.find(plan => String(plan.id) === String(value)) || null
const startPlan = kept ? kept.planId : props.defaultPlanId
const planChoice = ref(findPlan(startPlan) ? String(startPlan) : '')
// '' is also an answer: once the target was chosen, a list that arrives later must not change it.
let planChosen = Boolean(kept)
const plan = computed(() => findPlan(planChoice.value))
const today = () => toIsoDate(new Date())
const date = ref(!plan.value ? '' : kept ? kept.date : defaultTripDate(plan.value, today()))

watch(() => props.draft, draft => {
  // 호출한 쪽이 입력한 이름을 초안에 다시 담아 보낸 경우는 그대로 둔다.
  if (draft.name === name.value) return
  if (draft.name || !dirty.value) {
    name.value = draft.name || ''
    baseline.value = name.value
    nameError.value = ''
  }
})
watch(() => props.defaultPlanId, value => { if (findPlan(value)) planChoice.value = String(value) })
// 여행 목록이 늦게 오거나 선택한 여행이 사라진 경우.
watch(() => props.plans, () => {
  if (planChoice.value && !plan.value) planChoice.value = ''
  else if (!planChosen && !planChoice.value && findPlan(props.defaultPlanId)) planChoice.value = String(props.defaultPlanId)
})
watch(() => plan.value?.id, () => {
  date.value = plan.value ? defaultTripDate(plan.value, today()) : ''
  dateError.value = ''
})
watch(name, value => { if (value.trim()) nameError.value = '' })
watch(date, value => { if (value) dateError.value = '' })

function onName(event) {
  name.value = event.target.value
  emit('update:name', name.value)
}
function onPlan(event) {
  if (event.target.value === NEW_TRIP) {
    event.target.value = planChoice.value
    emit('create-trip')
    return
  }
  planChosen = true
  planChoice.value = event.target.value
}
function validate() {
  if (!name.value.trim()) {
    nameError.value = '이름을 입력해 주세요.'
    nameInput.value?.focus()
    return false
  }
  if (plan.value && !date.value) {
    dateError.value = '날짜를 선택해 주세요.'
    dateInput.value?.focus()
    return false
  }
  return true
}
function save() {
  if (props.saving || !validate()) return
  emit('save', {
    name: name.value.trim(),
    planId: plan.value?.id ?? null,
    date: plan.value ? date.value : null,
    linkToMap: Boolean(!plan.value && props.activeMap && linkToMap.value),
  })
}
// 내 장소는 이름 없이도 전체 입력 화면으로 갈 수 있다. 여행은 먼저 저장하므로 저장과 같이 확인한다.
function details() {
  if (props.saving || (plan.value && !validate())) return
  emit('details', {
    name: name.value.trim(),
    planId: plan.value?.id ?? null,
    date: plan.value ? date.value : null,
    linkToMap: Boolean(!plan.value && props.activeMap && linkToMap.value),
  })
}
function onEnter(event) {
  // 한글 조합을 끝내는 Enter는 저장이 아니다.
  if (event.isComposing || event.keyCode === 229) event.preventDefault()
}
// 닫았으면 true. 저장 중이거나 사용자가 취소하면 false.
function requestClose() {
  if (props.saving) return false
  if (dirty.value && !window.confirm('작성 중인 장소를 지울까요?')) return false
  emit('close')
  return true
}
function focus() {
  const phone = window.matchMedia('(max-width: 760px)').matches
  // 휴대폰에서는 키보드가 핀을 가리므로 입력에 초점을 주지 않는다.
  ;(phone ? title.value : nameInput.value)?.focus({ preventScroll: true })
}

onMounted(() => {
  // 휴대폰에서 지도를 눌러 연 경우에는 초점을 옮기지 않는다.
  if (window.matchMedia('(max-width: 760px)').matches && props.draft.source === 'tap') return
  nextTick(focus)
})

// What only the card holds, apart from the name.
const fields = () => ({ planId: planChoice.value, date: date.value, linkToMap: linkToMap.value })
defineExpose({ focus, requestClose, fields, name, dirty })
</script>

<template>
  <MapSheet class="place-card" label="새 장소" :close-disabled="saving" @close="requestClose">
    <template #header><h2 ref="title" class="place-card-title" tabindex="-1">새 장소</h2></template>

    <form :id="`${id}-form`" class="place-card-form" novalidate @submit.prevent="save">
      <label class="place-card-field">
        <span class="place-card-label">이름</span>
        <input ref="nameInput" type="text" class="place-card-input" :value="name" :maxlength="PLACE_NAME_MAX" :readonly="saving" autocomplete="off" enterkeyhint="done"
          :aria-invalid="nameError ? 'true' : null" :aria-describedby="nameError ? `${id}-name-error` : null" @input="onName" @keydown.enter="onEnter">
      </label>
      <p v-if="nameError" :id="`${id}-name-error`" class="place-card-error">{{ nameError }}</p>
      <p v-if="draft.address" class="place-card-address">{{ draft.address }}</p>
      <label class="place-card-field">
        <span class="place-card-label">저장할 곳</span>
        <select class="place-card-input" :value="planChoice" :disabled="saving" @change="onPlan">
          <option value="">내 장소</option>
          <option v-for="item in plans" :key="item.id" :value="String(item.id)">{{ item.name }}</option>
          <option :value="NEW_TRIP">＋ 새 여행 만들기</option>
        </select>
      </label>
      <label v-if="plan" class="place-card-field">
        <span class="place-card-label">날짜</span>
        <input ref="dateInput" v-model="date" type="date" class="place-card-input" :disabled="saving"
          :aria-invalid="dateError ? 'true' : null" :aria-describedby="dateError ? `${id}-date-error` : null" @keydown.enter="onEnter">
      </label>
      <p v-if="dateError" :id="`${id}-date-error`" class="place-card-error">{{ dateError }}</p>
      <label v-if="activeMap && !plan" class="place-card-link">
        <input v-model="linkToMap" type="checkbox" :disabled="saving">
        <span>‘{{ activeMap.name }}’ 지도에도 담기</span>
      </label>
    </form>

    <template #footer>
      <p v-if="error" class="place-card-error place-card-error--save" role="alert">{{ error }}</p>
      <div class="place-card-actions">
        <button type="submit" :form="`${id}-form`" class="place-card-save" :disabled="saving">{{ saving ? '저장 중…' : '저장' }}</button>
        <button type="button" class="place-card-details" :disabled="saving" @click="details">{{ plan ? '저장 후 자세히' : '자세히' }}</button>
      </div>
    </template>
  </MapSheet>
</template>

<style>
/* A heading that only receives focus from code is not a control. */
html body .app-shell .place-card h2.place-card-title:focus { outline: none !important; box-shadow: none !important; }
/* 전역 버튼 색 규칙은 :not()을 여러 겹 써서 우선순위가 높다. 배경을 정하는 규칙에는 :not(#_)를 붙인다. */
html body .app-shell .place-card h2.place-card-title { margin: 0; font-size: 1rem; font-weight: 700; line-height: 1.4; color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; }
.place-card-form { display: grid; gap: 8px; margin: 0; }
.place-card-field { display: grid; grid-template-columns: 5rem minmax(0, 1fr); align-items: center; gap: 8px; margin: 0; }
html body .app-shell .place-card .place-card-label,
html body .app-shell .place-card .place-card-link span { color: var(--rm-text, var(--text)); -webkit-text-fill-color: currentColor; font-size: .875rem; }
html body .app-shell .place-card .place-card-input { box-sizing: border-box; width: 100%; min-width: 0; height: 44px; min-height: 44px; margin: 0; padding: 0 10px; font-size: 1rem; text-overflow: ellipsis;
  background-color: var(--rm-panel, var(--panel-bg)) !important; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .place-card .place-card-input[aria-invalid='true'] { border-color: var(--rm-danger-text, #a3402c) !important; }
html body .app-shell .place-card p.place-card-address { margin: 0; font-size: .8125rem; line-height: 1.4; overflow-wrap: anywhere; color: var(--rm-text-soft, var(--text-soft)); -webkit-text-fill-color: currentColor; }
.place-card-link { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0; overflow-wrap: anywhere; cursor: pointer; }
.place-card-link span { min-width: 0; }
html body .app-shell .place-card .place-card-link input { flex: 0 0 20px; width: 20px; height: 20px; min-height: 0; margin: 0; padding: 0; accent-color: var(--rm-accent, #3a5a40); }
html body .app-shell .place-card p.place-card-error { margin: 0; font-size: .8125rem; line-height: 1.4; overflow-wrap: anywhere; color: var(--rm-danger-text, #a3402c) !important; -webkit-text-fill-color: var(--rm-danger-text, #a3402c) !important; }
/* 어두운 테마의 공용 위험색은 이 배경에서 4.5:1에 조금 못 미친다. */
:root[data-theme='toss'] body .app-shell .place-card p.place-card-error { color: #f09a8b !important; -webkit-text-fill-color: #f09a8b !important; }
html body .app-shell .place-card p.place-card-error--save { margin-bottom: 8px; }
.place-card-actions { display: flex; gap: 8px; }
html body .app-shell .place-card.map-sheet .place-card-actions button { min-height: 44px; margin: 0; padding: 8px 14px; font: inherit; font-weight: 700; box-shadow: none !important; text-shadow: none !important; cursor: pointer; }
html body .app-shell .place-card.map-sheet .place-card-actions button.place-card-save:not(#_) { flex: 1 1 auto; border: 1px solid var(--rm-accent, #3a5a40) !important; background: var(--rm-accent, #3a5a40) !important; color: var(--rm-accent-contrast, #fff) !important; -webkit-text-fill-color: var(--rm-accent-contrast, #fff) !important; }
html body .app-shell .place-card.map-sheet .place-card-actions button.place-card-details:not(#_) { flex: 0 0 auto; border: 1px solid var(--rm-text-soft, var(--text-soft)) !important; background: transparent !important; color: var(--rm-text, var(--text)) !important; -webkit-text-fill-color: var(--rm-text, var(--text)) !important; }
html body .app-shell .place-card.map-sheet .place-card-actions button:disabled { cursor: wait; opacity: .8; }
</style>
