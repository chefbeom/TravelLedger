<script setup>
// Told before a photo is taken. The server setting can change at any time, so the photo buttons stay usable.
const emit = defineEmits(['enter-manually'])
</script>

<template>
  <div class="receipt-ocr-unavailable" role="status">
    <p><strong>지금은 AI 사진 분석이 꺼져 있습니다.</strong> 사진을 올려도 내용을 읽지 못할 수 있습니다. 거래는 직접 입력할 수 있습니다.</p>
    <button type="button" class="button button--secondary" @click="emit('enter-manually')">직접 입력하기</button>
  </div>
</template>
