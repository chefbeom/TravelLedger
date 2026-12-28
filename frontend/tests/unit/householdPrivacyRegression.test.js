import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compile, createSSRApp, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'

const entryEditorSource = await readFile(new URL('../../src/components/LedgerEntryEditor.vue', import.meta.url), 'utf8')
const householdSource = await readFile(new URL('../../src/components/HouseholdWorkspace.vue', import.meta.url), 'utf8')

function renderTemplate(template, state) {
  const render = compile(template)
  return renderToString(createSSRApp({ setup: () => state, render }))
}

test('privacy disables recurring conversion for a new draft and reenables it when shown', async () => {
  const button = entryEditorSource.match(/<button\b[^>]*class="button button--secondary entry-recurring-inline-button"[^>]*>[^<]*<\/button>/)?.[0]
  assert.ok(button, 'recurring conversion button exists')
  const hidden = ref(true)
  const state = { hidden, blockQuickEntry: false, isSubmitting: false, requestRecurringLedgerRegistration() { throw new Error('unexpected conversion') } }
  const hiddenHtml = await renderTemplate(button, state)
  assert.match(hiddenHtml, /\sdisabled(?:="")?/)
  hidden.value = false
  const visibleHtml = await renderTemplate(button, state)
  assert.doesNotMatch(visibleHtml, /\sdisabled(?:="")?/)
})

test('classification deletion list masks existing title and amount when privacy changes', async () => {
  const article = householdSource.match(/<article\s+v-for="entry in classificationDeleteModal\.usage\.entries"[\s\S]*?<\/article>/)?.[0]
  assert.ok(article, 'classification usage list exists')
  const hidden = ref(false)
  const state = {
    hidden,
    classificationDeleteModal: { usage: { entries: [{ id: 1, title: '비밀 12345원', amount: 12345, entryDate: '2026-01-02', entryType: 'EXPENSE', categoryGroupName: '식비', paymentMethodName: '카드' }] } },
    formatShortDate: value => value,
    formatCurrency: value => `${value}원`,
  }
  const visibleHtml = await renderTemplate(`<div>${article}</div>`, state)
  assert.match(visibleHtml, /비밀 12345원/)
  hidden.value = true
  const hiddenHtml = await renderTemplate(`<div>${article}</div>`, state)
  assert.doesNotMatch(hiddenHtml, /12345|비밀/)
  assert.match(hiddenHtml, /•••/)
  assert.match(hiddenHtml, /거래/)
  hidden.value = false
  assert.match(await renderTemplate(`<div>${article}</div>`, state), /비밀 12345원/)
})
