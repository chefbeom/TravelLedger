<script setup>
import { onMounted, ref } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
import { loadReceiptEntryEnabled } from '../lib/receiptEntryPreference.js'

// Shown on phones only. The full button stays in the entry form for every screen size.
const emit = defineEmits(['open'])
const { hidden } = useAmountPrivacy()
const enabled = ref(false)

onMounted(async () => { enabled.value = await loadReceiptEntryEnabled() })
</script>

<template>
  <div v-if="enabled" class="receipt-shortcut">
    <button type="button" class="button button--primary receipt-shortcut__button" :disabled="hidden" @click="emit('open')">영수증 찍기</button>
    <p v-if="hidden">금액 숨김을 해제하면 영수증을 찍을 수 있습니다.</p>
    <slot v-else />
  </div>
</template>

<style scoped>
.receipt-shortcut { display: none; }
:global(html[data-layout-mode='mobile'] .receipt-shortcut) { display: grid; gap: 6px; margin-block: 10px; }
.receipt-shortcut__button { width: 100%; min-height: 48px; font-size: 1rem; }
.receipt-shortcut p { margin: 0; font-size: .8125rem; line-height: 1.5; }
</style>
