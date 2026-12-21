import test from 'node:test'
import assert from 'node:assert/strict'
import { ref } from 'vue'
import { createQuickEntryDrafts } from './quickEntryDrafts.js'

test('privacy starts a new blank draft on every hide and preserves all prior drafts', () => {
  const hidden = ref(false)
  const state = createQuickEntryDrafts(hidden)
  state.current.value.title = '기존 123456원'
  state.current.value.amount = '123456'
  hidden.value = true
  assert.deepEqual({ ...state.current.value }, { title: '', amount: '' })
  state.current.value.title = '새 입력'
  state.current.value.amount = '7000'
  const submitted = state.current.value
  hidden.value = false
  assert.deepEqual({ ...state.current.value }, { title: '기존 123456원', amount: '123456' })
  submitted.title = ''
  submitted.amount = ''
  assert.equal(state.current.value.amount, '123456')
  state.visibleIndex.value = 1
  state.current.value.title = '숨김 중 남긴 입력'
  state.current.value.amount = '8000'
  hidden.value = true
  assert.deepEqual({ ...state.current.value }, { title: '', amount: '' })
  hidden.value = false
  assert.deepEqual({ ...state.current.value }, { title: '숨김 중 남긴 입력', amount: '8000' })
  state.visibleIndex.value = 0
  assert.equal(state.current.value.amount, '123456')
})

test('starting in privacy mode does not expose the visible draft', () => {
  const hidden = ref(true)
  const state = createQuickEntryDrafts(hidden)
  state.drafts[0].title = '기존 제목'
  state.drafts[0].amount = '123456'
  assert.deepEqual({ ...state.current.value }, { title: '', amount: '' })
  hidden.value = false
  assert.equal(state.current.value.title, '기존 제목')
})
