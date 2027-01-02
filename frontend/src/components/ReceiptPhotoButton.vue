<script setup>
import { nextTick, ref, watch } from 'vue'
import { buildLedgerImageAnalysisImageUrl } from '../lib/api'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import AmountPrivacySlot from './AmountPrivacySlot.vue'

const props = defineProps({
  analysisId: { type: [Number, String], default: null },
})

const { hidden } = useAmountPrivacy()
const isOpen = ref(false)
const isLarge = ref(false)
const status = ref('loading')
const triggerRef = ref(null)
const closeRef = ref(null)

async function open() {
  status.value = 'loading'
  isLarge.value = false
  isOpen.value = true
  await nextTick()
  closeRef.value?.focus()
}

async function close() {
  isOpen.value = false
  await nextTick()
  triggerRef.value?.focus()
}

// A receipt shows its amounts, so it goes away together with them.
watch([hidden, () => props.analysisId], () => { isOpen.value = false })
</script>

<template>
  <button v-if="analysisId && !hidden" ref="triggerRef" type="button" class="button button--ghost" aria-haspopup="dialog" @click="open">영수증 보기</button>
  <Teleport to="body">
    <div v-if="isOpen && !hidden" class="receipt-photo" role="dialog" aria-modal="true" aria-label="영수증 사진" @click.self="close" @keydown.esc.stop="close">
      <section class="receipt-photo__dialog panel">
        <header class="receipt-photo__header">
          <h2>영수증 사진</h2>
          <button v-if="status === 'ready'" type="button" class="button button--ghost" @click="isLarge = !isLarge">{{ isLarge ? '화면에 맞추기' : '크게 보기' }}</button>
          <AmountPrivacySlot />
          <button ref="closeRef" type="button" class="button button--ghost" data-modal-close @click="close">닫기</button>
        </header>
        <p v-if="status === 'loading'" role="status">사진을 불러오고 있습니다.</p>
        <p v-else-if="status === 'error'" role="alert">사진을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 열어 주세요. 분석 기록을 지웠다면 사진도 함께 지워집니다.</p>
        <div v-if="status !== 'error'" class="receipt-photo__image" :class="{ 'is-large': isLarge }">
          <img :src="buildLedgerImageAnalysisImageUrl(analysisId)" alt="저장한 영수증" @load="status = 'ready'" @error="status = 'error'" />
        </div>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.receipt-photo { position: fixed; inset: 0; z-index: 2800; display: grid; place-items: center; padding: max(8px, env(safe-area-inset-top)) 8px max(8px, env(safe-area-inset-bottom)); background: rgb(0 0 0 / 70%); }
.receipt-photo__dialog { box-sizing: border-box; display: grid; grid-template-rows: auto minmax(0, 1fr); gap: 10px; width: min(100%, 44rem); max-height: 100%; padding: 12px; overflow: hidden; background: var(--panel-bg); color: var(--text); }
.receipt-photo__header { display: flex; align-items: center; gap: 8px; }
.receipt-photo__header h2 { flex: 1; min-width: 0; margin: 0; font-size: 1.05rem; }
.receipt-photo__header .button { min-height: 44px; width: auto; }
.receipt-photo__dialog p { margin: 0; line-height: 1.5; }
.receipt-photo__image { min-height: 0; overflow: auto; overscroll-behavior: contain; text-align: center; }
.receipt-photo__image img { display: block; max-width: 100%; max-height: calc(100dvh - 110px); margin: 0 auto; object-fit: contain; }
.receipt-photo__image.is-large img { max-width: none; max-height: none; width: max(200%, 60rem); }
</style>
