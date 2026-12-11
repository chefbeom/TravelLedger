<script setup>
const unit = defineModel('unit', { type: String, required: true })
const periods = defineModel('periods', { type: Number, required: true })
</script>

<template>
  <div class="stats-compare-fields">
    <label class="field">
      <span class="field__label">비교 단위</span>
      <select v-model="unit">
        <option value="DAY">일</option>
        <option value="WEEK">주</option>
        <option value="MONTH">월</option>
        <option value="QUARTER">분기</option>
        <option value="YEAR">년</option>
      </select>
    </label>
    <label class="field">
      <span class="field__label">비교 구간 수</span>
      <select v-model.number="periods">
        <option v-for="count in [6, 8, 12, 16]" :key="count" :value="count">{{ count }}</option>
      </select>
    </label>
  </div>
</template>

<style scoped>
.stats-compare-fields { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
</style>
