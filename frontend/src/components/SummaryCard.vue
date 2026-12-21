<script setup>
import { formatCurrency } from '../lib/format'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'

const { hidden } = useAmountPrivacy()

defineProps({
  card: {
    type: Object,
    required: true,
  },
})
</script>

<template>
  <article class="summary-card" :class="{ 'summary-card--selected': card.key === 'selected' }">
    <div class="summary-card__heading">
      <span class="summary-card__label">{{ card.label }}</span>
      <span class="summary-card__count">{{ card.overview.entryCount }}건</span>
    </div>
    <div class="summary-card__balance">{{ hidden ? '•••' : formatCurrency(card.overview.balance) }}</div>
    <div class="summary-card__meta">
      <span>수입 {{ hidden ? '•••' : formatCurrency(card.overview.income) }}</span>
      <span>지출 {{ hidden ? '•••' : formatCurrency(card.overview.expense) }}</span>
    </div>
  </article>
</template>
