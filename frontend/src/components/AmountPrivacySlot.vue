<script setup>
import { onBeforeUnmount, onMounted } from 'vue'
import { notifyOverlayLayout } from '../lib/overlayLayout'

// AmountPrivacyControl이 옮겨 앉을 자리. 모달 머리글에는 그대로, 일반 화면에는 page로 둔다.
defineProps({ page: { type: Boolean, default: false } })

onMounted(notifyOverlayLayout)
onBeforeUnmount(notifyOverlayLayout)
</script>

<template>
  <span class="amount-privacy-slot" data-amount-privacy-slot :data-amount-privacy-page-slot="page ? '' : null"></span>
</template>

<style scoped>
/* 비어 있어도 크기를 유지해야 컨트롤이 이 자리를 찾는다. */
.amount-privacy-slot { display: inline-flex; flex: 0 0 auto; min-width: 2.75rem; min-height: 2.75rem; }
</style>
