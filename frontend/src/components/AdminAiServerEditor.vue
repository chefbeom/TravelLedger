<script setup>
import { computed } from 'vue'
import { AI_CONFIG_COPY, AI_PROVIDERS, AI_PROVIDER_KEYS, providerChangePatch } from '../lib/adminAiConfig'

const props = defineProps({
  modelValue: { type: Object, required: true },
  // Errors keyed by field name ('title', 'baseUrl', 'apiKey', ...).
  errors: { type: Object, default: () => ({}) },
  // { tone, text, models } or null
  probe: { type: Object, default: null },
  probing: { type: Boolean, default: false },
  mobile: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue', 'done', 'cancel', 'test', 'allow-host'])

const idBase = computed(() => `ai-srv-${String(props.modelValue.presetKey).replace(/[^a-zA-Z0-9_-]/g, '')}`)
const provider = computed(() => AI_PROVIDERS[props.modelValue.provider] || AI_PROVIDERS.lmstudio)
const keyStored = computed(() => Boolean(props.modelValue.apiKeyConfigured) && props.modelValue.keyProvider === props.modelValue.provider)
const keyProviderChanged = computed(() => Boolean(props.modelValue.apiKeyConfigured) && props.modelValue.keyProvider !== props.modelValue.provider)
const keyPlaceholder = computed(() => {
  if (keyStored.value && !props.modelValue.clearApiKey) return '설정됨 · 바꾸려면 새 키 입력'
  return provider.value.keyRequired ? '키 입력 (필수)' : '키 입력 (선택)'
})
const modelSuggestions = computed(() => (props.probe?.models || []).slice(0, 50))

function update(field, value) {
  emit('update:modelValue', { ...props.modelValue, [field]: value })
}

function changeProvider(value) {
  emit('update:modelValue', { ...props.modelValue, ...providerChangePatch(props.modelValue, value) })
}

function toggleClear(checked) {
  emit('update:modelValue', { ...props.modelValue, clearApiKey: checked, apiKey: checked ? '' : props.modelValue.apiKey })
}

function fieldProps(name) {
  const error = props.errors[name]
  return {
    'data-field': name,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': error ? `${idBase.value}-${name}-error` : undefined,
  }
}
</script>

<template>
  <div class="admin-ai-editor" role="group" :aria-label="`${modelValue.title || '새 서버'} 편집`" @keydown.enter.self.prevent>
    <button v-if="mobile" type="button" class="button button--ghost admin-ai-editor__back" data-modal-back @click="emit('done', true)">← 목록으로</button>
    <div class="admin-ai-editor__grid">
      <div class="admin-ai-editor__cell">
        <label class="field">
        <span class="field__label">서버 이름</span>
        <input
          v-bind="fieldProps('title')"
          :value="modelValue.title"
          type="text"
          maxlength="120"
          autocomplete="off"
          placeholder="예: 로컬 LM Studio"
          @input="update('title', $event.target.value)"
        />
      </label>
        <small v-if="errors.title" :id="`${idBase}-title-error`" class="admin-ai-error">{{ errors.title }}</small>
      </div>
      <div class="admin-ai-editor__cell">
        <label class="field">
          <span :id="`${idBase}-provider-label`" class="field__label">제공자</span>
          <select :aria-labelledby="`${idBase}-provider-label`" :value="modelValue.provider" @change="changeProvider($event.target.value)">
            <option v-for="key in AI_PROVIDER_KEYS" :key="key" :value="key">{{ AI_PROVIDERS[key].label }}</option>
          </select>
        </label>
      </div>
      <div class="admin-ai-editor__cell admin-ai-editor__wide">
        <label class="field">
        <span class="field__label">주소</span>
        <input
          v-bind="fieldProps('baseUrl')"
          :value="modelValue.baseUrl"
          type="url"
          inputmode="url"
          autocomplete="off"
          placeholder="예: https://ai.example.test"
          @input="update('baseUrl', $event.target.value)"
        />
      </label>
        <small v-if="errors.baseUrl" :id="`${idBase}-baseUrl-error`" class="admin-ai-error">
          {{ errors.baseUrl }}
          <button
            v-if="errors.baseUrl === AI_CONFIG_COPY.allowlistMissing"
            type="button"
            class="button button--secondary admin-ai-editor__allow"
            @click.prevent="emit('allow-host')"
          >허용 목록에 추가</button>
        </small>
      </div>
      <div class="admin-ai-editor__cell">
        <label class="field">
        <span class="field__label">기본 모델</span>
        <input
          v-bind="fieldProps('model')"
          :value="modelValue.model"
          type="text"
          maxlength="200"
          autocomplete="off"
          :list="`${idBase}-models`"
          :placeholder="provider.autoModel ? 'auto 또는 모델 이름' : '모델 이름 (필수)'"
          @input="update('model', $event.target.value)"
        />
        <datalist :id="`${idBase}-models`">
          <option v-for="name in modelSuggestions" :key="name" :value="name" />
        </datalist>
      </label>
        <small v-if="errors.model" :id="`${idBase}-model-error`" class="admin-ai-error">{{ errors.model }}</small>
      </div>
      <div class="admin-ai-editor__key">
        <div class="admin-ai-editor__cell">
        <label class="field">
          <span class="field__label">API 키</span>
          <input
            v-bind="fieldProps('apiKey')"
            :value="modelValue.apiKey"
            type="password"
            autocomplete="new-password"
            :disabled="modelValue.clearApiKey"
            :placeholder="keyPlaceholder"
            @input="update('apiKey', $event.target.value)"
          />
        </label>
        <small v-if="errors.apiKey" :id="`${idBase}-apiKey-error`" class="admin-ai-error">{{ errors.apiKey }}</small>
      </div>
        <label v-if="keyStored" class="admin-ai-editor__check">
          <input type="checkbox" :checked="modelValue.clearApiKey" @change="toggleClear($event.target.checked)" />
          <span>저장된 키 삭제</span>
        </label>
        <p v-if="keyProviderChanged" class="admin-ai-editor__warn">제공자를 바꾸면 API 키를 다시 입력해야 합니다.</p>
      </div>
    </div>

    <details class="admin-ai-editor__advanced">
      <summary>고급 (채팅 경로 · 모델 목록 경로 · temperature · 최대 토큰)</summary>
      <div class="admin-ai-editor__grid">
        <div class="admin-ai-editor__cell">
        <label class="field">
          <span class="field__label">채팅 경로</span>
          <input v-bind="fieldProps('chatPath')" :value="modelValue.chatPath" type="text" autocomplete="off" @input="update('chatPath', $event.target.value)" />
        </label>
        <small v-if="errors.chatPath" :id="`${idBase}-chatPath-error`" class="admin-ai-error">{{ errors.chatPath }}</small>
      </div>
        <div class="admin-ai-editor__cell">
        <label class="field">
          <span class="field__label">모델 목록 경로</span>
          <input v-bind="fieldProps('modelsPath')" :value="modelValue.modelsPath" type="text" autocomplete="off" @input="update('modelsPath', $event.target.value)" />
        </label>
        <small v-if="errors.modelsPath" :id="`${idBase}-modelsPath-error`" class="admin-ai-error">{{ errors.modelsPath }}</small>
      </div>
        <div class="admin-ai-editor__cell">
        <label class="field">
          <span class="field__label">temperature</span>
          <input v-bind="fieldProps('temperature')" :value="modelValue.temperature" type="number" min="0" max="2" step="0.1" inputmode="decimal" @input="update('temperature', $event.target.value)" />
        </label>
        <small v-if="errors.temperature" :id="`${idBase}-temperature-error`" class="admin-ai-error">{{ errors.temperature }}</small>
      </div>
        <div class="admin-ai-editor__cell">
        <label class="field">
          <span class="field__label">최대 토큰</span>
          <input v-bind="fieldProps('maxTokens')" :value="modelValue.maxTokens" type="number" min="128" max="8192" step="1" inputmode="numeric" @input="update('maxTokens', $event.target.value)" />
        </label>
        <small v-if="errors.maxTokens" :id="`${idBase}-maxTokens-error`" class="admin-ai-error">{{ errors.maxTokens }}</small>
      </div>
      </div>
    </details>

    <p v-if="mobile && probe?.text" class="admin-ai-probe" :data-tone="probe.tone" role="status">{{ probe.text }}</p>
    <p v-else-if="mobile && probing" class="admin-ai-probe" role="status">테스트 중…</p>

    <div class="admin-ai-editor__actions">
      <button type="button" class="button button--secondary" :disabled="probing" @click="emit('test')">연결 테스트</button>
      <button type="button" class="button button--ghost" @click="emit('cancel')">편집 취소</button>
      <button type="button" class="button button--primary" @click="emit('done', false)">편집 완료</button>
    </div>
  </div>
</template>

<style scoped>
.admin-ai-editor { display: grid; gap: 0.85rem; min-width: 0; padding: 0.9rem; border-radius: 0.75rem; border: 1px solid var(--modal-border, var(--line)); background: var(--modal-surface-soft, var(--surface-soft)); }
.admin-ai-editor__grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.75rem 1rem; min-width: 0; }
.admin-ai-editor__wide { grid-column: 1 / -1; }
.admin-ai-editor .field { min-width: 0; margin: 0; }
.admin-ai-editor__cell { min-width: 0; display: grid; gap: 0.2rem; align-content: start; }
.admin-ai-editor input[type='text'],
.admin-ai-editor input[type='url'],
.admin-ai-editor input[type='password'],
.admin-ai-editor input[type='number'],
.admin-ai-editor select { width: 100%; box-sizing: border-box; min-height: 2.75rem; }
.admin-ai-editor__key { display: grid; gap: 0.4rem; align-content: start; min-width: 0; }
.admin-ai-editor__check { display: flex; align-items: center; gap: 0.5rem; min-height: 2.75rem; cursor: pointer; }
.admin-ai-editor__check input { width: 1.15rem; height: 1.15rem; flex: 0 0 auto; }
.admin-ai-editor__warn { margin: 0; font-size: 0.85rem; color: var(--modal-text-soft, var(--text-soft)); }
.admin-ai-editor__advanced summary { cursor: pointer; min-height: 2.75rem; display: flex; align-items: center; font-weight: 600; }
.admin-ai-editor__advanced[open] summary { margin-bottom: 0.5rem; }
.admin-ai-editor__actions { display: flex; flex-wrap: wrap; gap: 0.5rem; justify-content: flex-end; }
.admin-ai-editor__actions .button,
.admin-ai-editor__back,
.admin-ai-editor__allow { min-height: 2.75rem; }
.admin-ai-editor__back { justify-self: start; }
.admin-ai-editor__allow { margin-left: 0.5rem; padding: 0.3rem 0.75rem; }
.admin-ai-error { display: block; margin-top: 0.3rem; font-size: 0.85rem; font-weight: 600; }
html body .app-shell.app-shell.app-shell .admin-ai-editor .admin-ai-error { color: var(--modal-danger, #b42318) !important; -webkit-text-fill-color: var(--modal-danger, #b42318) !important; }
.admin-ai-probe { margin: 0; font-size: 0.88rem; overflow-wrap: anywhere; }
html body .app-shell.app-shell.app-shell .admin-ai-editor .admin-ai-probe[data-tone='ok'] { color: var(--modal-accent, #047857) !important; -webkit-text-fill-color: var(--modal-accent, #047857) !important; }
html body .app-shell.app-shell.app-shell .admin-ai-editor .admin-ai-probe[data-tone='warn'] { color: var(--admin-ai-warn, #b45309) !important; -webkit-text-fill-color: var(--admin-ai-warn, #b45309) !important; }
html body .app-shell.app-shell.app-shell .admin-ai-editor .admin-ai-probe[data-tone='error'] { color: var(--modal-danger, #b42318) !important; -webkit-text-fill-color: var(--modal-danger, #b42318) !important; }
@media (max-width: 47.99rem) {
  .admin-ai-editor__grid { grid-template-columns: minmax(0, 1fr); }
  .admin-ai-editor__actions .button { flex: 1 1 auto; }
}
</style>
