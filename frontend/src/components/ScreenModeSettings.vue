<script setup>
// Where phones keep the view and theme buttons: in 프로필, and below the sign-in screens.
// Wider screens keep them at the top of the page and hide this one (styles/mobileUsability.css).
defineProps({
  options: { type: Array, required: true },
  layoutPreference: { type: String, required: true },
  darkTheme: { type: Boolean, default: false },
})
defineEmits(['layout-change', 'theme-toggle'])
</script>

<template>
  <section class="screen-mode-settings" aria-label="화면 설정">
    <h2 class="screen-mode-settings__title">화면 설정</h2>
    <div class="screen-mode-settings__choices" role="group" aria-label="보기 환경 전환">
      <button
        v-for="option in options"
        :key="option.value"
        class="button button--ghost"
        :class="{ 'is-active': layoutPreference === option.value }"
        type="button"
        :aria-pressed="layoutPreference === option.value"
        @click="$emit('layout-change', option.value)"
      >
        {{ option.label }}
      </button>
    </div>
    <button class="button button--ghost screen-mode-settings__theme" type="button" @click="$emit('theme-toggle')">
      {{ darkTheme ? '기본 테마' : '다크 테마' }}
    </button>
  </section>
</template>
