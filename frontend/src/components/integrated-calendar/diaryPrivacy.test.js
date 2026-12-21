import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from '@playwright/test'

let server, browser, base
before(async () => {
  server = await createServer({ server: { host: '127.0.0.1', port: 0, strictPort: false }, logLevel: 'error' })
  await server.listen()
  base = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ headless: true, ...(process.env.DIARY_TEST_BROWSER ? { executablePath: process.env.DIARY_TEST_BROWSER } : {}) })
})
after(async () => { await browser?.close(); await server?.close() })

async function fixture({ initial = null, hidden = true, draft = null, conflict = false } = {}) {
  const page = await browser.newPage()
  const state = { diary: initial, writes: [], conflict }
  await page.route('**/privacy-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="app"></div>' }))
  await page.route('**/api/**', async route => {
    const request = route.request()
    if (request.url().endsWith('/auth/csrf')) return route.fulfill({ json: { token: 'test' } })
    if (request.method() === 'GET') return route.fulfill({ json: state.diary || { date: '2024-02-15', version: null, text: '', links: [], previews: [] } })
    const body = request.postDataJSON()
    state.writes.push(body)
    if (state.conflict) return route.fulfill({ status: 409, json: {} })
    state.diary = { ...body, date: '2024-02-15', version: (state.diary?.version ?? -1) + 1, previews: [], updatedAt: '2024-02-15T12:00:00' }
    return route.fulfill({ json: state.diary })
  })
  await page.goto(`${base}/privacy-test`)
  if (draft) await page.evaluate(value => localStorage.setItem('calen:diary-draft:2:2024-02-15:old', JSON.stringify(value)), draft)
  await page.evaluate(async initialHidden => {
    const { mountDiaryPrivacyTest } = await import('/src/components/integrated-calendar/diaryPrivacyTestHarness.js')
    mountDiaryPrivacyTest(initialHidden)
  }, hidden)
  return { page, state }
}

test('new private diary remains editable and saves again after the first autosave', async () => {
  const { page, state } = await fixture()
  try {
    const editor = page.getByLabel('일기 내용')
    await editor.fill('직접 입력 12345원')
    await page.waitForFunction(() => document.querySelector('.diary-status')?.textContent.includes('저장됨'))
    assert.equal(state.writes[0].version, null)
    await editor.fill('직접 입력 12345원 이어쓰기')
    await page.waitForFunction(() => document.querySelector('.diary-status')?.textContent.includes('저장됨'))
    assert.equal(state.writes.length, 2)
    assert.equal(state.writes[1].version, 0)
    assert.equal(state.diary.text, '직접 입력 12345원 이어쓰기')
    assert.equal(await page.getByRole('button', { name: '일기 삭제' }).count(), 0)
    await page.evaluate(() => window.setPrivacy(false))
    await page.evaluate(() => window.setPrivacy(true))
    await page.getByText('금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.').waitFor()
    assert.equal(await editor.count(), 0)
  } finally { await page.close() }
  const reopened = await fixture({ initial: state.diary })
  try {
    await reopened.page.getByText('금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.').waitFor()
    assert.equal(await reopened.page.getByLabel('일기 내용').count(), 0)
    assert.doesNotMatch(await reopened.page.locator('body').innerText(), /12345/)
  } finally { await reopened.page.close() }
})

test('existing diary and local recovery draft stay hidden', async () => {
  for (const options of [
    { initial: { date: '2024-02-15', version: 0, text: '기존 비밀 54321원', links: [], previews: [] } },
    { draft: { text: '기존 초안 54321원', links: [], version: null, savedAt: 1 } },
  ]) {
    const { page, state } = await fixture(options)
    try {
      await page.getByText('금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.').waitFor()
      await page.waitForTimeout(200)
      assert.equal(await page.getByLabel('일기 내용').count(), 0)
      assert.doesNotMatch(await page.locator('body').innerText(), /54321/)
      assert.equal(state.writes.length, 0)
    } finally { await page.close() }
  }
})

test('existing edit becomes hidden without saving when privacy is enabled', async () => {
  const { page, state } = await fixture({ hidden: false, initial: { date: '2024-02-15', version: 0, text: '기존 비밀', links: [], previews: [] } })
  try {
    await page.getByRole('button', { name: '수정', exact: true }).click()
    await page.getByLabel('일기 내용').fill('기존 수정 비밀')
    await page.evaluate(() => window.setPrivacy(true))
    await page.getByText('금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.').waitFor()
    await page.waitForTimeout(900)
    assert.equal(await page.getByLabel('일기 내용').count(), 0)
    assert.equal(state.writes.length, 0)
    await page.evaluate(() => window.setPrivacy(false))
    assert.equal(await page.getByLabel('일기 내용').inputValue(), '기존 수정 비밀')
  } finally { await page.close() }
})

test('a new private diary conflict hides the editor and keeps the draft', async () => {
  const { page } = await fixture({ conflict: true })
  try {
    await page.getByLabel('일기 내용').fill('충돌 전 직접 입력')
    await page.getByText('금액 숨김 중에는 저장된 일기와 초안을 볼 수 없습니다.').waitFor()
    assert.equal(await page.getByLabel('일기 내용').count(), 0)
    assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('calen:diary-draft:2:2024-02-15:'))), true)
  } finally { await page.close() }
})
