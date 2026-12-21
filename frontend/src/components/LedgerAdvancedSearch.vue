<script setup>
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ADVANCED_SEARCH_FIELDS, summarizeAdvancedSearch, validateAdvancedSearch } from '../lib/ledgerAdvancedSearch'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()
const privateKeywords = reactive({})
watch(hidden, () => {
  for (const key of Object.keys(privateKeywords)) delete privateKeywords[key]
}, { flush: 'sync' })

function updateKeyword(condition, value) {
  if (hidden.value) privateKeywords[condition.id] = value
  condition.keyword = value
}

const emit = defineEmits(['submit'])
let nextId = 3
const conditions = ref([
  { id: 1, kind: 'INCLUDE', keyword: '' },
  { id: 2, kind: 'AND', keyword: '' },
])
const fields = ref(ADVANCED_SEARCH_FIELDS.map((field) => field.value))
const error = ref('')
const summary = computed(() => summarizeAdvancedSearch(conditions.value))
const fieldSummary = computed(() => ADVANCED_SEARCH_FIELDS.filter((field) => fields.value.includes(field.value)).map((field) => field.label).join(', ') || '선택 없음')

async function addCondition() {
  if (conditions.value.length >= 5) return
  const id = nextId++
  conditions.value.push({ id, kind: 'AND', keyword: '' })
  await nextTick()
  document.getElementById(`ledger-advanced-keyword-${id}`)?.focus()
}

async function removeCondition(index) {
  if (index === 0 || conditions.value.length <= 2) return
  conditions.value.splice(index, 1)
  await nextTick()
  const target = conditions.value[Math.min(index, conditions.value.length - 1)]
  document.getElementById(`ledger-advanced-keyword-${target.id}`)?.focus()
}

function submit() {
  error.value = validateAdvancedSearch(conditions.value, fields.value)
  if (error.value) return
  emit('submit', {
    conditions: conditions.value.map(({ kind, keyword }) => ({ kind, keyword: keyword.trim() })),
    fields: [...fields.value],
  })
}

function handleEnter(event) {
  if (!event.isComposing && event.keyCode !== 229) {
    event.preventDefault()
    submit()
  }
}
</script>

<template>
  <div class="advanced-search">
    <p class="advanced-search__help">검색어를 연결해 원하는 거래를 찾으세요. 제외 검색어가 있는 거래는 모든 결과에서 빠집니다.</p>
    <p v-if="hidden" class="advanced-search__help">기존 검색어는 숨겨져 있지만 검색에 적용됩니다. 새 값을 입력하거나 지우기를 누르면 해당 조건이 변경됩니다.</p>
    <div v-for="(condition, index) in conditions" :key="condition.id" class="advanced-search__row">
      <label v-if="index > 0" class="advanced-search__connection">
        <span>조건 {{ index + 1 }} 연결</span>
        <select v-model="condition.kind" :aria-label="`조건 ${index + 1} 연결`">
          <option value="AND">그리고 (둘 다 포함)</option>
          <option value="OR">또는 (하나라도 포함)</option>
          <option value="EXCLUDE">제외 (있으면 빼기)</option>
        </select>
      </label>
      <label class="advanced-search__keyword">
        <span>조건 {{ index + 1 }} 검색어</span>
        <input :id="`ledger-advanced-keyword-${condition.id}`" :value="hidden ? (privateKeywords[condition.id] ?? '') : condition.keyword" :aria-label="`조건 ${index + 1} 검색어`" maxlength="80" type="text" placeholder="검색어 입력" @input="updateKeyword(condition, $event.target.value)" @keydown.enter="handleEnter" />
      </label>
      <button v-if="hidden" type="button" class="button button--ghost" :aria-label="`조건 ${index + 1} 검색어 지우기`" @click="updateKeyword(condition, '')">검색어 지우기</button>
      <button v-if="index > 0" type="button" class="button button--ghost" :aria-label="`조건 ${index + 1} 삭제`" :disabled="conditions.length <= 2" @click="removeCondition(index)">삭제</button>
    </div>
    <button type="button" class="button button--ghost advanced-search__add" :disabled="conditions.length >= 5" @click="addCondition">조건 추가</button>
    <fieldset class="advanced-search__fields">
      <legend>검색 범위</legend>
      <label v-for="field in ADVANCED_SEARCH_FIELDS" :key="field.value">
        <input v-model="fields" type="checkbox" :value="field.value" /> {{ field.label }}
      </label>
    </fieldset>
    <div class="advanced-search__summary" role="region" aria-label="검색 조건 미리보기">
      <p>{{ hidden ? '검색 조건 숨김' : summary }}</p>
      <p>검색 범위: {{ fieldSummary }}</p>
    </div>
    <p v-if="error" class="advanced-search__error" role="alert">{{ error }}</p>
    <button type="button" class="button button--primary" @click="submit">고급 검색 실행</button>
  </div>
</template>

<style scoped>
.advanced-search { display: grid; gap: .75rem; min-width: 0; }
.advanced-search__help, .advanced-search__summary, .advanced-search__error { margin: 0; overflow-wrap: anywhere; }
.advanced-search__row { display: flex; align-items: end; flex-wrap: wrap; gap: .5rem; }
.advanced-search__row label { display: grid; gap: .3rem; font-size: .85rem; font-weight: 700; min-width: 0; }
.advanced-search__connection { flex: 1 1 11rem; }
.advanced-search__keyword { flex: 2 1 14rem; }
.advanced-search__row select, .advanced-search__row input { width: 100%; min-width: 0; }
.advanced-search__row button { min-height: 2.75rem; }
.advanced-search__add { justify-self: start; }
.advanced-search__fields { display: flex; flex-wrap: wrap; gap: .75rem 1.25rem; min-width: 0; padding: .65rem; }
.advanced-search__fields legend { font-weight: 700; }
.advanced-search__fields label { display: inline-flex; align-items: center; gap: .25rem; min-block-size: 2rem; }
.advanced-search__fields input { width: auto; }
.advanced-search__summary { padding: .75rem; background: var(--surface-muted, rgba(100, 130, 100, .15)); }
.advanced-search__summary p { margin: 0; }
.advanced-search__summary p + p { margin-top: .25rem; }
.advanced-search__error { color: #b62934; font-weight: 700; }
.advanced-search > .button--primary { justify-self: start; }
@media (max-width: 30rem) { .advanced-search__row label { flex-basis: 100%; } }
</style>
