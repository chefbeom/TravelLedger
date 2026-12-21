import { createApp, h, ref } from 'vue'
import DiaryDialog from './DiaryDialog.vue'

export function mountDiaryPrivacyTest(initialHidden) {
  const privacy = ref(initialHidden)
  window.setPrivacy = value => { privacy.value = value }
  createApp({ render: () => h(DiaryDialog, { date: '2024-02-15', todayIso: '2024-02-15', userId: 2, daySources: {}, hideAmounts: privacy.value }) }).mount('#app')
}
