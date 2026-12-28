import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import './styles/mobileUsability.css'
import './styles/receiptReview.css'
import './styles/calendarPersonalization.css'
import './styles/calendarWysiwyg.css'
import './styles/calendarAggregateCharts.css'
import './styles/loginExperience.css'
import './styles/quickEntry.css'
import './styles/ledgerCalendar.css'
import './styles/householdDesign.css'
import './styles/periodStatistics.css'
import './styles/analysisDialogs.css'
import './styles/recordSharingDesign.css'
import './styles/ledgerSimpleEntry.css'
import App from './App.vue'

createApp(App).use(createPinia()).mount('#app')

function scheduleServiceWorkerRegistration() {
  const register = () => {
    import('./registerServiceWorker')
      .then(({ registerServiceWorker }) => registerServiceWorker())
      .catch((error) => {
        console.warn('TravelLedger service worker module failed to load.', error)
      })
  }

  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(register, { timeout: 2000 })
    return
  }
  window.setTimeout(register, 0)
}

if (document.readyState === 'complete') {
  scheduleServiceWorkerRegistration()
} else {
  window.addEventListener('load', scheduleServiceWorkerRegistration, { once: true })
}
