<script setup>
defineProps({ checking: Boolean, refused: { type: Array, default: () => [] } })
</script>

<template>
  <p v-if="checking" class="chosen-photos-notice__checking" role="status">사진을 확인하는 중입니다.</p>
  <section v-if="refused.length" class="chosen-photos-notice" role="alert" aria-label="추가하지 못한 파일">
    <strong>추가하지 못한 파일</strong>
    <ul>
      <li v-for="item in refused" :key="item.id"><b>{{ item.name }}</b> — {{ item.reason }}</li>
    </ul>
  </section>
</template>

<style scoped>
.chosen-photos-notice__checking { margin: 0; font-size: .85rem; line-height: 1.6; }
.chosen-photos-notice { display: grid; gap: 6px; min-width: 0; padding: 10px; border: 1px solid var(--rm-wanted, #8a5a12); font-size: .85rem; line-height: 1.5; }
.chosen-photos-notice ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.chosen-photos-notice li { list-style: none; overflow-wrap: anywhere; }
</style>
