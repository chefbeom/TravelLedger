import { expect, test } from '@playwright/test'
import { calendarSettings, mockPersonalization } from './fixtures/calendarPersonalization.js'
import { bringPetOut } from './fixtures/screenMode.js'

// 간단 입력 화면과 입력 화면 구성(함께 보기 / 따로 보기).
// 선택자·문구·저장 계약: docs/ledger_simple_entry_workplan.md §5.1.7, §3.9, §4. 경우: §6.2.
const TODAY = '2026-10-22'
const PET_KEY = 'calen-pet-companion:v1'
const LAYOUT_URL = '**/api/account/preferences/layout-settings/household-entry-layout'
const CREATED = '가계부 내역을 등록했습니다.'
const UPDATED = '가계부 내역을 수정했습니다.'
const DELETED = '가계부 내역을 삭제했습니다.'
const UNDONE_CREATE = '방금 등록한 내역을 취소하고 입력값을 빠른 거래 입력에 복구했습니다.'
const EDIT_CANCELLED = '수정을 그만두었습니다. 새 거래를 입력할 수 있습니다.'
const EMPTY_LIST = '아직 이 화면에서 입력한 내역이 없습니다. 저장하면 여기에 바로 나타납니다.'
const SWITCHED_SEPARATE = "입력 화면을 '따로 보기'로 바꿨습니다. 거래 입력은 '간단 입력' 메뉴에서 합니다."
const SWITCHED_COMBINED = "입력 화면을 '함께 보기'로 바꿨습니다."
const LAYOUT_SAVE_FAILED = '입력 화면 구성을 저장하지 못했습니다. 다시 시도해 주세요.'
const PRIVACY_HINT = '금액 숨김 중에는 내역을 수정하거나 삭제할 수 없습니다.'
const COMBINED = /^함께 보기/
const SEPARATE = /^따로 보기/

const tabs = page => page.locator('.household-primary-tabs')
const calendarTab = page => tabs(page).getByRole('button', { name: '달력 가계부', exact: true })
const simpleTab = page => tabs(page).getByRole('button', { name: '간단 입력', exact: true })
const calendarEntryPanel = page => page.locator('[data-calendar-panel-id="quick-entry"]')
const openSimpleButtons = page => page.locator('[data-open-simple-entry]:visible')
const simple = page => page.locator('.ledger-simple-entry')
const form = page => simple(page).locator('.household-entry-panel')
const field = (page, name) => form(page).locator(`[data-entry-field="${name}"]`)
const formButton = (page, name) => form(page).getByRole('button', { name, exact: true })
const select = (page, label) => form(page).locator('label')
  .filter({ has: page.locator('.field__label', { hasText: new RegExp(`^${label}$`) }) })
  .locator('select')
const status = page => simple(page).locator('[data-simple-entry-status]')
const rows = page => simple(page).locator('[data-simple-entry-recent] [data-recent-entry-id]')
const rowById = (page, id) => simple(page).locator(`[data-recent-entry-id="${id}"]`)
const rowAction = (row, action) => row.locator(`[data-recent-action="${action}"]`)
const layoutTrigger = page => page.locator('[data-entry-layout-trigger]')
const layoutDialog = page => page.getByRole('dialog', { name: '입력 화면 구성', exact: true })
const menuButton = page => page.getByRole('button', { name: '메뉴 표시 설정', exact: true })
const menuDialog = page => page.getByRole('dialog', { name: '메뉴 표시 설정', exact: true })
const receiptDialog = page => page.getByRole('dialog', { name: '이미지 분석 및 검수', exact: true })

const decorate = entry => ({ categoryGroupName: '식비', categoryDetailName: '외식', paymentMethodName: '검증용 카드', ...entry })

// §5.6: fixture 를 먼저 부른 뒤 route 를 덧붙인다. 나중에 등록한 route 가 fixture 의 **/api/** 보다 먼저 처리된다.
async function openLedger(page, { mode = null, failLayoutSave = false, menuStore = null, saved, seed = [] } = {}) {
  await page.clock.setFixedTime(new Date(`${TODAY}T03:00:00Z`))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // 펫이 돌아다니며 버튼을 가리지 않게 고정한다 (calendar-pet-movement.spec.js 와 같은 키와 값).
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ autoWalk: false, showSpeech: false, position: { x: null, y: null } }))
  }, PET_KEY)
  // fixture 의 GET /api/entries 가 같은 배열을 읽는다.
  const entries = seed.map(decorate)
  // writes: 성공한 저장의 payload, puts: 실패를 포함한 모든 PUT 본문
  const layout = { payload: mode ? { mode } : null, writes: [], puts: [], failSave: failLayoutSave }
  const calls = { posts: [], puts: [], deletes: [] }
  const state = await mockPersonalization(page, { entries, menuStore, saved })
  await page.route(LAYOUT_URL, async route => {
    const request = route.request()
    if (request.method() === 'PUT') {
      const body = request.postDataJSON()
      layout.puts.push(body)
      if (layout.failSave) return route.fulfill({ status: 500, json: { message: '저장 실패' } })
      layout.payload = body.payload
      layout.writes.push(body.payload)
    }
    await route.fulfill({ json: { scope: 'household-entry-layout', version: 1, payload: layout.payload } })
  })
  let nextId = 9000
  await page.route('**/api/entries', async route => {
    if (route.request().method() !== 'POST') return route.fallback()
    const body = route.request().postDataJSON()
    calls.posts.push(body)
    const created = decorate({ id: ++nextId, ...body })
    entries.push(created)
    await route.fulfill({ json: created })
  })
  await page.route(/\/api\/entries\/\d+(\?.*)?$/, async route => {
    const url = new URL(route.request().url())
    const id = Number(url.pathname.split('/').pop())
    const index = entries.findIndex(entry => entry.id === id)
    if (route.request().method() === 'PUT' && index >= 0) {
      const body = route.request().postDataJSON()
      calls.puts.push({ id, body })
      entries[index] = decorate({ ...entries[index], ...body, id })
      return route.fulfill({ json: entries[index] })
    }
    if (route.request().method() === 'DELETE' && index >= 0) {
      calls.deletes.push({ id, permanent: url.searchParams.get('permanent') === 'true' })
      entries.splice(index, 1)
      return route.fulfill({ json: {} })
    }
    return route.fallback()
  })
  if (mode) {
    // fixture 가 처음 연 화면은 구성 값을 못 읽은 상태다. 다시 읽게 한다.
    const layoutRead = page.waitForResponse(response => response.url().endsWith('/layout-settings/household-entry-layout'))
    await page.reload()
    await layoutRead
    await openCalendar(page)
  }
  return { state, entries, layout, calls }
}

async function openCalendar(page) {
  await calendarTab(page).click()
  await page.locator('.household-aggregate-card').first().waitFor()
}

async function openSimple(page) {
  await simpleTab(page).click()
  await expect(field(page, 'amount')).toBeVisible()
}

async function chooseLayout(page, name) {
  await layoutTrigger(page).click()
  const dialog = layoutDialog(page)
  await dialog.getByRole('radio', { name }).check()
  await dialog.getByRole('button', { name: '저장', exact: true }).click()
  await expect(dialog).toBeHidden()
}

// 저장이 끝나면 (다시 읽기 뒤에) 폼이 비워진다.
async function expectFormReset(page) {
  await expect(field(page, 'title')).toHaveValue('')
  await expect(field(page, 'amount')).toHaveValue('')
  await expect(formButton(page, '거래 등록')).toBeEnabled()
}

// 제목 제안 목록은 제목 칸에 포커스가 있는 동안 아래 버튼을 덮을 수 있다.
async function pressFormButton(page, name) {
  await field(page, 'title').blur()
  await formButton(page, name).click()
}

async function saveEntry(page, { amount, title }) {
  await field(page, 'amount').fill(String(amount))
  await field(page, 'title').fill(title)
  await pressFormButton(page, '거래 등록')
  await expectFormReset(page)
}

async function expectRowOrder(page, ids) {
  await expect(rows(page)).toHaveCount(ids.length)
  for (const [index, id] of ids.entries()) await expect(rows(page).nth(index)).toHaveAttribute('data-recent-entry-id', String(id))
}

// calendar-amount-privacy-t03.spec.js 의 setPrivacy 와 같은 조작
async function setPrivacy(page, hide) {
  const control = page.locator('.amount-privacy-control')
  if (!await control.evaluate(element => element.open)) await control.locator('summary').click()
  if (hide) {
    await control.getByLabel('무기한').check()
    await control.getByRole('button', { name: '숨김 적용' }).click()
  } else {
    await control.getByRole('button', { name: '수동 해제' }).click()
  }
  await control.locator('summary').click()
}

// 검색 화면의 조회만 흉내 낸다. 기간 조건은 보지 않고 pick 이 고른 거래를 돌려준다.
async function mockSearch(page, entries, pick = () => true) {
  await page.route('**/api/entries/search*', route => {
    const content = entries.filter(pick)
    return route.fulfill({ json: { content, page: 0, size: 20, totalElements: content.length, totalPages: content.length ? 1 : 0, summary: { income: 0, expense: 0, balance: 0, count: content.length } } })
  })
}

const searchTab = page => tabs(page).getByRole('button', { name: '검색', exact: true })
const PAST = '2026-09-10' // 달력에 불러온 달 밖의 날짜

async function box(locator) {
  const bounds = await locator.boundingBox()
  expect(bounds).not.toBeNull()
  return bounds
}

// 부드러운 스크롤 중에도 어긋나지 않게 두 요소의 위치를 한 번에 읽는다.
const topGap = async (upper, lower, edge = 'top') => lower.evaluate(
  (element, [other, side]) => element.getBoundingClientRect().top - other.getBoundingClientRect()[side],
  [await upper.elementHandle(), edge],
)
const overflowX = page => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
// 저장 막대를 붙이려고 바꾸는 두 요소의 overflow
const pageOverflow = page => page.evaluate(() => [document.body, document.querySelector('.app-shell')]
  .map(element => `${getComputedStyle(element).overflowX} ${getComputedStyle(element).overflowY}`))
const actionsPosition = page => form(page).locator('.entry-editor__actions').evaluate(element => getComputedStyle(element).position)
// 포커스를 옮기는 코드가 뒤늦게 도는 경우까지 보려고 잠깐 기다린다.
const settle = page => page.evaluate(() => new Promise(resolve => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(resolve)), 600)))
const focusedIsField = page => page.evaluate(() => Boolean(document.activeElement?.matches('input, select, textarea')))
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const isDesktop = testInfo => testInfo.project.name === 'chromium-desktop'

test('combined view is the default and keeps the calendar entry panel', async ({ page }) => {
  const { state, layout } = await openLedger(page)
  await expect(calendarEntryPanel(page).locator('.household-entry-panel')).toBeVisible()
  await expect(layoutTrigger(page)).toBeVisible()
  await expect(layoutTrigger(page)).toHaveText('입력 화면 구성')
  await expect(tabs(page).locator('[data-entry-layout-trigger]')).toHaveCount(0)
  await expect(simpleTab(page)).toHaveCount(0)
  await expect(page.locator('[data-open-simple-entry]')).toHaveCount(0)

  await menuButton(page).click()
  await expect(menuDialog(page).getByRole('checkbox', { name: '달력 가계부', exact: true })).toBeVisible()
  await expect(menuDialog(page).getByRole('checkbox', { name: '간단 입력', exact: true })).toHaveCount(0)
  expect(layout.puts).toEqual([])
  expect(state.errors).toEqual([])
})

test('switching to separate view and back changes the screens and saves each choice', async ({ page }) => {
  const { state, layout } = await openLedger(page)
  await layoutTrigger(page).click()
  await expect(layoutDialog(page).getByRole('radio', { name: COMBINED })).toBeChecked()
  await expect(layoutDialog(page).getByRole('radio', { name: COMBINED })).toBeFocused()
  await layoutDialog(page).getByRole('radio', { name: SEPARATE }).check()
  await layoutDialog(page).getByRole('button', { name: '저장', exact: true }).click()

  await expect(layoutDialog(page)).toBeHidden()
  await expect(page.getByText(SWITCHED_SEPARATE, { exact: true })).toBeVisible()
  await expect(layoutTrigger(page)).toBeFocused()
  expect(layout.puts).toEqual([{ version: 1, payload: { mode: 'separate' } }])
  expect(layout.writes).toEqual([{ mode: 'separate' }])
  await expect(simpleTab(page)).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)
  await expect(openSimpleButtons(page)).toHaveCount(1)
  // "간단 입력" 은 "달력 가계부" 바로 뒤에 온다.
  const labels = (await tabs(page).getByRole('button').allTextContents()).map(text => text.trim())
  expect(labels.indexOf('간단 입력')).toBe(labels.indexOf('달력 가계부') + 1)

  // 간단 입력에 있는 상태에서 되돌리면 달력 가계부로 옮긴다.
  await openSimple(page)
  await layoutTrigger(page).click()
  await expect(layoutDialog(page).getByRole('radio', { name: SEPARATE })).toBeChecked()
  await expect(layoutDialog(page).getByRole('radio', { name: SEPARATE })).toBeFocused()
  await layoutDialog(page).getByRole('radio', { name: COMBINED }).check()
  await layoutDialog(page).getByRole('button', { name: '저장', exact: true }).click()

  await expect(layoutDialog(page)).toBeHidden()
  await expect(page.getByText(SWITCHED_COMBINED, { exact: true })).toBeVisible()
  await expect(calendarEntryPanel(page).locator('.household-entry-panel')).toBeVisible()
  await expect(simple(page)).toHaveCount(0)
  await expect(simpleTab(page)).toHaveCount(0)
  await expect(page.locator('[data-open-simple-entry]')).toHaveCount(0)
  expect(layout.writes).toEqual([{ mode: 'separate' }, { mode: 'combined' }])
  // 구성 전환은 개인화 설정이나 달력 배치를 저장하지 않는다.
  expect(state.writes).toEqual([])
  // 대시보드 탭의 팔레트 저장은 이 기능과 무관하므로 달력 설정 scope 만 본다.
  expect(state.reads.filter(request => request.method === 'PUT' && request.path.includes('household-calendar'))).toEqual([])
  expect(state.errors).toEqual([])
})

test('a failed layout save keeps the window open and closing it changes nothing', async ({ page }) => {
  const { state, layout } = await openLedger(page, { failLayoutSave: true })
  const dialog = layoutDialog(page)
  const save = dialog.getByRole('button', { name: '저장', exact: true })

  await layoutTrigger(page).click()
  await dialog.getByRole('radio', { name: SEPARATE }).check()
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText(LAYOUT_SAVE_FAILED)
  await expect(dialog).toBeVisible()
  await expect(calendarEntryPanel(page).locator('.household-entry-panel')).toBeVisible()
  await expect(tabs(page).locator('button', { hasText: /^\s*간단 입력\s*$/ })).toHaveCount(0)
  expect(layout.puts).toHaveLength(1)
  expect(layout.writes).toEqual([])

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(layoutTrigger(page)).toBeFocused()

  await layoutTrigger(page).click()
  await expect(dialog.getByRole('radio', { name: COMBINED })).toBeChecked()
  await dialog.getByRole('radio', { name: SEPARATE }).check()
  await dialog.getByRole('button', { name: '취소', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(layoutTrigger(page)).toBeFocused()
  expect(layout.puts).toHaveLength(1)

  layout.failSave = false
  await chooseLayout(page, SEPARATE)
  expect(layout.writes).toEqual([{ mode: 'separate' }])
  await expect(simpleTab(page)).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)

  // 값을 바꾸지 않고 저장하면 요청 없이 닫는다.
  await layoutTrigger(page).click()
  await expect(dialog.getByRole('radio', { name: SEPARATE })).toBeChecked()
  await save.click()
  await expect(dialog).toBeHidden()
  expect(layout.puts).toHaveLength(2)
  expect(layout.writes).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('entries can be typed one after another with the keyboard only', async ({ page }, testInfo) => {
  test.skip(!isDesktop(testInfo), '자동 포커스와 키보드 흐름은 PC 배치에서 확인한다')
  const { state, entries, calls } = await openLedger(page, { mode: 'separate' })
  const amount = field(page, 'amount')
  const title = field(page, 'title')

  await simpleTab(page).click() // 마우스는 여기까지
  await expect(amount).toBeFocused()
  await expect(page.locator('.household-calendar-workspace')).toHaveCount(0)
  await expect(page.locator('.household-aggregate-card')).toHaveCount(0)

  await page.keyboard.type('12000')
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await page.keyboard.type('점심')
  await page.keyboard.press('Enter')
  await expect(status(page)).toContainText(CREATED)
  await expect.poll(() => entries.length).toBe(1)
  expect(entries[0]).toMatchObject({ entryDate: TODAY, entryType: 'EXPENSE', title: '점심', amount: 12000, categoryGroupId: 101, paymentMethodId: 103 })
  await expectFormReset(page)
  await expect(amount).toBeFocused()
  // 간단 입력에서는 화면 맨 위 알림 띠를 그리지 않는다.
  await expect(page.locator('.household-workspace > .feedback')).toHaveCount(0)

  await page.keyboard.type('4500')
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await page.keyboard.type('커피')
  await page.keyboard.press('Enter')
  await expect.poll(() => entries.length).toBe(2)
  await expectFormReset(page)
  await expect(amount).toBeFocused()
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText('커피')
  await expect(rows(page).nth(0)).toContainText('4,500')
  await expect(rows(page).nth(1)).toContainText('점심')
  await expect(rows(page).nth(0)).toHaveAttribute('data-just-saved', 'true')
  await expect(simple(page).locator('[data-just-saved="true"]')).toHaveCount(1)

  await page.keyboard.type('2000')
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await page.keyboard.type('교통')
  await page.keyboard.press('Control+Enter')
  await expect.poll(() => entries.length).toBe(3)
  await expectFormReset(page)
  await expect(amount).toBeFocused()
  await expect(rows(page)).toHaveCount(3)
  await expect(rows(page).nth(0)).toContainText('교통')
  expect(calls.posts.map(body => [body.title, body.amount])).toEqual([['점심', 12000], ['커피', 4500], ['교통', 2000]])
  expect(state.errors).toEqual([])
})

test('Enter pressed while Korean text is composing does not save', async ({ page }, testInfo) => {
  test.skip(!isDesktop(testInfo), '키보드 저장은 PC 배치에서 확인한다')
  const { state, entries, calls } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  const title = field(page, 'title')
  await field(page, 'amount').fill('12000')
  await title.fill('점심')
  await title.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })
  await title.dispatchEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true })

  // 위의 keydown 이 저장했다면 첫 요청의 제목은 '점심' 이다.
  await title.fill('커피')
  await title.press('Enter')
  await expect.poll(() => entries.length).toBe(1)
  await expectFormReset(page)
  await expect(rows(page)).toHaveCount(1)
  expect(calls.posts.map(body => body.title)).toEqual(['커피'])
  expect(state.errors).toEqual([])
})

test('a recent entry can be edited, the edit abandoned, and a saved edit undone', async ({ page }, testInfo) => {
  test.setTimeout(90_000)
  const desktop = isDesktop(testInfo)
  const { state, entries, calls } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  await saveEntry(page, { amount: 12000, title: '점심' })
  await saveEntry(page, { amount: 4500, title: '커피' })
  const [lunch, coffee] = entries.map(entry => entry.id)
  await expectRowOrder(page, [coffee, lunch])

  const lunchRow = rowById(page, lunch)
  const editing = form(page).getByText('거래 수정 중', { exact: true })
  const cancelEdit = simple(page).locator('[data-simple-entry-cancel-edit]')
  const expectEditing = async () => {
    await expect(editing).toBeVisible()
    await expect(field(page, 'title')).toHaveValue('점심')
    await expect(field(page, 'amount')).toHaveValue('12,000')
    await expect(formButton(page, '거래 수정')).toBeVisible()
    await expect(cancelEdit).toHaveText('수정 그만두기')
    if (desktop) await expect(field(page, 'amount')).toBeFocused()
    else {
      await expect(field(page, 'amount')).not.toBeFocused()
      // 폼이 화면보다 길다. 아래쪽이 아니라 처음(머리글)이 화면 위에 보여야 한다.
      await expect.poll(() => form(page).evaluate(element => Math.round(element.getBoundingClientRect().top))).toBeLessThanOrEqual(24)
      expect((await box(form(page))).y).toBeGreaterThanOrEqual(-0.5)
    }
  }
  const expectAbandoned = async () => {
    await expect(editing).toHaveCount(0)
    await expect(field(page, 'title')).toHaveValue('')
    await expect(field(page, 'date')).toHaveValue(TODAY)
    await expect(formButton(page, '거래 등록')).toBeVisible()
    await expect(cancelEdit).toHaveCount(0)
    await expect(status(page)).toContainText(EDIT_CANCELLED)
  }

  await expect(cancelEdit).toHaveCount(0)
  await rowAction(lunchRow, 'edit').click()
  await expectEditing()
  await cancelEdit.click()
  await expectAbandoned()

  if (desktop) {
    await rowAction(lunchRow, 'edit').click()
    await expectEditing()
    await field(page, 'title').focus()
    await page.keyboard.press('Escape')
    await expectAbandoned()
    await expect(field(page, 'amount')).toBeFocused()
  }
  expect(calls.puts).toEqual([])

  await rowAction(lunchRow, 'edit').click()
  await expectEditing()
  await field(page, 'title').fill('저녁 식사')
  await pressFormButton(page, '거래 수정')
  await expect(status(page)).toContainText(UPDATED)
  await expectFormReset(page)
  expect(calls.puts).toHaveLength(1)
  expect(calls.puts[0]).toMatchObject({ id: lunch, body: { title: '저녁 식사', amount: 12000 } })
  await expect(lunchRow).toContainText('저녁 식사')
  await expectRowOrder(page, [lunch, coffee])

  await expect(rowAction(lunchRow, 'undo')).toHaveText('수정 취소')
  await expect(rowAction(rowById(page, coffee), 'undo')).toHaveCount(0)
  await rowAction(lunchRow, 'undo').click()
  await expect.poll(() => calls.puts.length).toBe(2)
  expect(calls.puts[1]).toMatchObject({ id: lunch, body: { title: '점심', amount: 12000 } })
  await expect(lunchRow).toContainText('점심')
  await expect(lunchRow).not.toContainText('저녁 식사')
  await expectRowOrder(page, [lunch, coffee])
  expect(state.errors).toEqual([])
})

test('a recent entry can be undone and deleted from the list', async ({ page }) => {
  const { state, entries, calls } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  await expect(simple(page).getByText(EMPTY_LIST, { exact: true })).toBeVisible()
  await expect(simple(page).locator('[data-simple-entry-recent]')).toHaveCount(0)

  await saveEntry(page, { amount: 12000, title: '점심' })
  const first = entries[0].id
  await expect(rowAction(rowById(page, first), 'undo')).toHaveText('등록 취소')
  await rowAction(rowById(page, first), 'undo').click()
  await expect(rows(page)).toHaveCount(0)
  await expect(status(page)).toContainText(UNDONE_CREATE)
  await expect(field(page, 'title')).toHaveValue('점심')
  await expect(field(page, 'amount')).toHaveValue('12,000')
  expect(entries).toHaveLength(0)
  expect(calls.deletes).toEqual([{ id: first, permanent: true }])

  // 복구된 입력값 그대로 다시 저장한다.
  await pressFormButton(page, '거래 등록')
  await expectFormReset(page)
  await expect(rows(page)).toHaveCount(1)
  const second = entries[0].id
  let confirmText = ''
  page.once('dialog', dialog => { confirmText = dialog.message(); dialog.accept() })
  await rowAction(rowById(page, second), 'delete').click()
  await expect(rows(page)).toHaveCount(0)
  await expect(status(page)).toContainText(DELETED)
  await expect(simple(page).getByText(EMPTY_LIST, { exact: true })).toBeVisible()
  expect(confirmText).toContain('점심')
  expect(entries).toHaveLength(0)
  expect(calls.deletes[1]).toEqual({ id: second, permanent: false })
  expect(state.errors).toEqual([])
})

test('the chosen layout survives a reload and the recent list does not', async ({ page }) => {
  const { state, entries, layout } = await openLedger(page)
  await chooseLayout(page, SEPARATE)
  await openSimple(page)
  await saveEntry(page, { amount: 12000, title: '점심' })
  await expect(rows(page)).toHaveCount(1)

  await page.reload()
  await openCalendar(page)
  await expect(simpleTab(page)).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)
  await openSimple(page)
  await expect(rows(page)).toHaveCount(0)
  await expect(simple(page).getByText(EMPTY_LIST, { exact: true })).toBeVisible()
  expect(entries).toHaveLength(1)
  expect(layout.writes).toEqual([{ mode: 'separate' }])
  expect(state.errors).toEqual([])
})

test('the simple entry screen works on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-mobile', '휴대폰 배치 전용')
  test.setTimeout(90_000)
  const { state, entries } = await openLedger(page, { mode: 'separate' })
  await expect(page.locator('html')).toHaveAttribute('data-layout-mode', 'mobile')
  const mobileActions = page.locator('nav.household-mobile-calendar-actions')
  const pet = page.locator('.pet-companion__dock')
  await expect(mobileActions.locator('[data-open-simple-entry]')).toBeVisible()
  await expect(mobileActions.getByRole('button', { name: '빠른 거래 입력', exact: true })).toHaveCount(0)
  await expect(openSimpleButtons(page)).toHaveCount(1)
  await expect(pet).toBeHidden()
  await bringPetOut(page)
  await expect(pet).toBeVisible()

  const overflowBefore = await pageOverflow(page)
  await mobileActions.locator('[data-open-simple-entry]').click()
  await expect(simple(page)).toBeVisible()
  const amount = field(page, 'amount')
  const title = field(page, 'title')
  const submit = formButton(page, '거래 등록')
  await expect(amount).toBeVisible()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  expect(await page.evaluate(() => Boolean(document.activeElement?.matches('input, select, textarea'))), '휴대폰에서는 자동 포커스하지 않는다').toBe(false)
  await expect.poll(() => overflowX(page)).toBeLessThanOrEqual(0)

  // 한 열
  expect(await topGap(field(page, 'date'), field(page, 'time'))).toBeGreaterThan(0)
  expect(await topGap(select(page, '결제수단'), select(page, '대분류'))).toBeGreaterThan(0)
  expect(await topGap(form(page), simple(page).locator('.ledger-simple-entry__recent'), 'bottom')).toBeGreaterThanOrEqual(-0.5)

  // 누르는 크기
  const previousDay = formButton(page, '전날')
  const nextDay = formButton(page, '다음날')
  const targets = {
    금액: amount, 제목: title, 결제수단: select(page, '결제수단'), 대분류: select(page, '대분류'), 분류: select(page, '분류'),
    전날: previousDay, 다음날: nextDay, '거래 등록': submit,
  }
  for (const [name, target] of Object.entries(targets)) {
    expect((await box(target)).height, `${name} 높이`).toBeGreaterThanOrEqual(43.5)
  }
  for (const step of [previousDay, nextDay]) expect((await box(step)).width).toBeGreaterThanOrEqual(43.5)

  // 저장 막대: 폼의 위쪽을 보고 있어도 저장 버튼이 화면 안에 있고 다른 것에 덮이지 않는다.
  await form(page).evaluate(element => element.scrollIntoView({ block: 'start' }))
  const viewportHeight = page.viewportSize().height
  expect((await box(form(page))).height, '저장 막대를 확인하려면 폼이 화면보다 길어야 한다').toBeGreaterThan(viewportHeight)
  await expect(submit).toBeInViewport()
  await expect.poll(() => submit.evaluate(button => {
    const bounds = button.getBoundingClientRect()
    return button.contains(document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2))
  })).toBe(true)
  const submitBounds = await box(submit)
  expect(submitBounds.y + submitBounds.height).toBeLessThanOrEqual(viewportHeight + 0.5)

  // 저장 막대를 붙인 상태에서도 화면은 휠로 그대로 스크롤되고, 상단 바는 다른 화면처럼 함께 올라간다.
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.mouse.move(195, 420)
  await page.mouse.wheel(0, 600)
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(400)
  await expect.poll(() => page.locator('header.topbar').evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0)
  await form(page).evaluate(element => element.scrollIntoView({ block: 'start' }))

  await expect(pet).toBeHidden()
  const privacy = page.locator('.amount-privacy-control--docked')
  await expect(privacy).toHaveCount(1)
  expect(overlaps(await box(privacy), await box(submit))).toBe(false)

  await amount.fill('12000')
  await title.fill('점심')
  await pressFormButton(page, '거래 등록')
  await expect(status(page)).toContainText(CREATED)
  await expect(status(page)).toBeInViewport()
  await expectFormReset(page)
  await expect(amount).not.toBeFocused()
  await expect(rows(page)).toHaveCount(1)
  expect(entries).toHaveLength(1)

  await openCalendar(page)
  await expect(pet).toBeVisible()
  expect(await pageOverflow(page), '탭을 떠나면 overflow 가 원래대로').toEqual(overflowBefore)
  await openSimple(page)
  expect(await actionsPosition(page)).toBe('sticky')

  for (const size of [{ width: 320, height: 640 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size)
    await expect.poll(() => overflowX(page), { message: `${size.width}x${size.height} 가로 넘침` }).toBeLessThanOrEqual(0)
    await submit.scrollIntoViewIfNeeded()
    await expect(submit).toBeInViewport()
  }
  // 높이 520px 이하에서는 막대를 붙이지 않고 overflow 도 건드리지 않는다.
  expect(await actionsPosition(page)).toBe('static')
  expect(await pageOverflow(page)).toEqual(overflowBefore)

  // 가계부를 벗어나도 overflow 는 원래대로다.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => actionsPosition(page)).toBe('sticky')
  await page.evaluate(() => { window.location.hash = '#launcher' })
  await expect(simple(page)).toHaveCount(0)
  expect(await pageOverflow(page)).toEqual(overflowBefore)
  expect(state.errors).toEqual([])
})

test('the menu display setting can hide the simple entry tab', async ({ page }) => {
  const menuStore = { payload: null }
  const { state } = await openLedger(page, { mode: 'separate', menuStore })
  const menu = menuDialog(page)
  const simpleChoice = menu.getByRole('checkbox', { name: '간단 입력', exact: true })
  const save = menu.getByRole('button', { name: '저장', exact: true })

  await expect(simpleTab(page)).toBeVisible()
  await menuButton(page).click()
  await expect(simpleChoice).toBeChecked()
  const choices = (await menu.locator('label').allTextContents()).map(text => text.trim())
  expect(choices.indexOf('간단 입력')).toBe(choices.indexOf('달력 가계부') + 1)
  await simpleChoice.uncheck()
  await save.click()
  await expect(menu).toBeHidden()
  await expect(simpleTab(page)).toHaveCount(0)
  expect(menuStore.payload.hidden).toContain('simple-entry')

  // 탭을 숨겨도 달력 화면의 버튼으로 들어갈 수 있다.
  await expect(openSimpleButtons(page)).toHaveCount(1)
  await openSimpleButtons(page).click()
  await expect(simple(page)).toBeVisible()

  await chooseLayout(page, COMBINED)
  await expect(calendarEntryPanel(page).locator('.household-entry-panel')).toBeVisible()
  await menuButton(page).click()
  await expect(menu.getByRole('checkbox', { name: '달력 가계부', exact: true })).toBeVisible()
  await expect(simpleChoice).toHaveCount(0)
  await menu.getByRole('checkbox', { name: '검색', exact: true }).uncheck()
  await save.click()
  await expect(menu).toBeHidden()
  expect(menuStore.payload.hidden).toContain('stats-search')
  expect(menuStore.payload.hidden).toContain('simple-entry')
  expect(state.errors).toEqual([])
})

test('editing from the calendar transaction sheet opens the simple entry form', async ({ page }, testInfo) => {
  const origin = {
    id: 7, entryDate: TODAY, entryTime: '12:30', entryType: 'EXPENSE', amount: 15000, title: '검증용 결제', memo: '검증용 메모',
    categoryGroupId: 101, categoryDetailId: 102, paymentMethodId: 103,
  }
  const { state, calls } = await openLedger(page, { mode: 'separate', seed: [origin] })
  // ledger-transaction-manage-flow.spec.js 의 setup 과 같은 모양의 조회 흉내
  await page.route('**/api/entries/7/adjustments', route => route.fulfill({ json: [] }))
  await page.route('**/api/entries/7/adjustment-group', route => route.fulfill({ json: { origin: decorate(origin), adjustments: [] } }))
  await expect(simpleTab(page)).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)

  await page.getByRole('region', { name: '달력 조회', exact: true }).getByRole('button', { name: '거래 시트 열기' }).click()
  const sheet = page.getByRole('dialog', { name: '거래 시트' })
  await sheet.getByRole('row').filter({ hasText: '검증용 결제' }).getByRole('button', { name: '관리', exact: true }).click()
  await page.getByRole('dialog', { name: '거래 관리' }).getByRole('button', { name: '거래 내용 수정', exact: true }).click()

  await expect(sheet).toHaveCount(0)
  await expect(simple(page)).toBeVisible()
  await expect(form(page).getByText('거래 수정 중', { exact: true })).toBeVisible()
  await expect(field(page, 'title')).toHaveValue('검증용 결제')
  await expect(field(page, 'amount')).toHaveValue('15,000')
  await expect(formButton(page, '거래 수정')).toBeVisible()
  if (isDesktop(testInfo)) await expect(field(page, 'amount')).toBeFocused()
  else {
    // 거래 시트 창이 닫힌 뒤 이전 스크롤로 되돌아가지 않고 폼의 처음에 선다.
    await settle(page)
    const formTop = await form(page).evaluate(element => element.getBoundingClientRect().top)
    expect(formTop).toBeGreaterThanOrEqual(-1)
    expect(formTop).toBeLessThanOrEqual(24)
  }

  await field(page, 'title').fill('검증용 결제 수정')
  await pressFormButton(page, '거래 수정')
  await expectFormReset(page)
  expect(calls.puts).toHaveLength(1)
  expect(calls.puts[0]).toMatchObject({ id: 7, body: { title: '검증용 결제 수정', amount: 15000 } })
  expect(calls.posts).toEqual([])
  expect(state.errors).toEqual([])
})

test('the receipt window opens from simple entry and returns there when closed', async ({ page }) => {
  const { state } = await openLedger(page, { mode: 'separate' })
  const receiptName = '영수증·거래내역 인식'
  await expect(simpleTab(page)).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: receiptName, exact: true })).toHaveCount(0)

  await openSimple(page)
  await field(page, 'title').fill('작성 중 거래')
  await field(page, 'title').blur()
  await formButton(page, receiptName).click()
  await expect(receiptDialog(page)).toBeVisible()
  await receiptDialog(page).getByRole('button', { name: '닫기', exact: true }).click()

  await expect(receiptDialog(page)).toHaveCount(0)
  await expect(simple(page)).toBeVisible()
  await expect(formButton(page, receiptName)).toBeFocused()
  await expect(field(page, 'title')).toHaveValue('작성 중 거래')
  expect(state.errors).toEqual([])
})

test('amount privacy masks the recent list and removes its edit actions', async ({ page }) => {
  const { state, entries } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  await saveEntry(page, { amount: 12000, title: '검증용 점심' })
  const row = rowById(page, entries[0].id)
  const recent = simple(page).locator('.ledger-simple-entry__recent')
  const hint = simple(page).getByText(PRIVACY_HINT, { exact: true })
  const expectShown = async () => {
    await expect(row).toContainText('검증용 점심')
    await expect(row).toContainText('12,000')
    for (const action of ['edit', 'delete', 'undo']) await expect(rowAction(row, action)).toHaveCount(1)
    await expect(row.getByRole('button', { name: "'검증용 점심' 수정", exact: true })).toBeVisible()
    await expect(hint).toHaveCount(0)
  }
  const expectNoLeak = async () => {
    const html = await recent.evaluate(element => element.outerHTML)
    for (const secret of ['점심', '커피', '12,000', '4,500']) expect(html).not.toContain(secret)
  }
  await expectShown()

  await setPrivacy(page, true)
  await expect(row.getByText('거래', { exact: true })).toBeVisible()
  await expect(row).toContainText('•••')
  for (const action of ['edit', 'delete', 'undo']) await expect(rowAction(row, action)).toHaveCount(0)
  await expect(hint).toBeVisible()
  await expectNoLeak()

  // 숨김 중에도 새 거래는 저장된다.
  await saveEntry(page, { amount: 4500, title: '커피' })
  await expect.poll(() => entries.length).toBe(2)
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page).nth(0)).toContainText('•••')
  await expect(simple(page).locator('[data-recent-action="edit"], [data-recent-action="delete"], [data-recent-action="undo"]')).toHaveCount(0)
  await expectNoLeak()

  await setPrivacy(page, false)
  await expect(row).toContainText('검증용 점심')
  await expect(row).toContainText('12,000')
  await expect(rows(page).nth(0)).toContainText('커피')
  await expect(rows(page).nth(0)).toContainText('4,500')
  await expect(rowAction(row, 'edit')).toHaveCount(1)
  await expect(rowAction(row, 'delete')).toHaveCount(1)
  await expect(rowAction(rows(page).nth(0), 'undo')).toHaveCount(1)
  await expect(hint).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('the calendar screen stays usable in separate view', async ({ page }, testInfo) => {
  test.skip(!isDesktop(testInfo), '대시보드 편집과 개인화 창은 PC 배치에서 확인한다')
  // 입력 패널을 꺼 둔 계정이면 함께 보기의 편집 모드에 "입력 팔레트 추가" 가 나온다. 따로 보기에서는 숨겨야 한다.
  const saved = calendarSettings()
  saved.preferences.quickEntryPanelEnabled = false
  const { state } = await openLedger(page, { mode: 'separate', saved })
  const addEntryPalette = page.getByRole('button', { name: '입력 팔레트 추가', exact: true })
  const draftToolbar = page.locator('.calendar-draft-toolbar')
  const personalization = page.getByRole('dialog', { name: '개인화 설정', exact: true })
  const note = page.locator('[data-entry-layout-note]')
  const editDashboard = async () => {
    await page.getByRole('button', { name: '대시보드 편집', exact: true }).click()
    await expect(draftToolbar).toBeVisible()
  }
  const openInputSettings = async () => {
    await page.getByRole('button', { name: '개인화 설정', exact: true }).click()
    await expect(personalization).toHaveAttribute('aria-busy', 'false')
    await personalization.getByRole('tab', { name: /^거래 입력/ }).click()
  }

  await expect(simpleTab(page)).toBeVisible()
  await expect(page.locator('.ledger-calendar')).toBeVisible()
  await expect(page.locator('.household-aggregate-card').first()).toBeVisible()
  await expect(page.getByRole('region', { name: '달력 조회', exact: true }).getByRole('button', { name: '거래 시트 열기' })).toBeVisible()
  await expect(calendarEntryPanel(page)).toHaveCount(0)

  await editDashboard()
  await expect(addEntryPalette).toHaveCount(0)
  await draftToolbar.getByRole('button', { name: '취소', exact: true }).click()

  await openInputSettings()
  await expect(note).toHaveText(/^\s*지금은 '따로 보기'입니다/)
  await personalization.getByRole('button', { name: '개인화 설정 닫기' }).click()

  await chooseLayout(page, COMBINED)
  await editDashboard()
  await expect(addEntryPalette).toBeVisible()
  await draftToolbar.getByRole('button', { name: '취소', exact: true }).click()
  await openInputSettings()
  await expect(note).toHaveText(/^\s*달력과 입력을 따로 보려면/)
  expect(state.writes).toEqual([])
  expect(state.errors).toEqual([])
})

test('the share-after-save button follows the display setting on simple entry', async ({ page }) => {
  const saved = calendarSettings()
  const { state } = await openLedger(page, { mode: 'separate', saved })
  await openSimple(page)
  await expect(formButton(page, '거래 등록')).toBeVisible()
  await expect(formButton(page, '등록 후 공유')).toHaveCount(0)

  saved.preferences.shareAfterSaveEnabled = true
  await openCalendar(page)
  await openSimple(page)
  await expect(formButton(page, '등록 후 공유')).toBeVisible()
  expect(state.errors).toEqual([])
})

test('the receipt button follows the display setting on simple entry', async ({ page }) => {
  const saved = calendarSettings()
  saved.preferences.receiptOcrPanelEnabled = false
  const { state } = await openLedger(page, { mode: 'separate', saved })
  await openSimple(page)
  await expect(formButton(page, '정기결제로 등록')).toBeVisible()
  await expect(formButton(page, '영수증·거래내역 인식')).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('returning to combined view from simple entry keeps focus on the layout button', async ({ page }) => {
  const { state } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  await chooseLayout(page, COMBINED)

  await expect(calendarEntryPanel(page).locator('.household-entry-panel')).toBeVisible()
  await expect(simple(page)).toHaveCount(0)
  await settle(page)
  await expect(layoutTrigger(page)).toBeFocused()
  expect(await focusedIsField(page), '입력 칸에 포커스를 두지 않는다').toBe(false)
  expect(state.errors).toEqual([])
})

test('saving with share keeps focus away from the form behind the share window', async ({ page }, testInfo) => {
  test.skip(!isDesktop(testInfo), '저장 뒤 자동 포커스는 PC 배치에만 있다')
  const saved = calendarSettings()
  saved.preferences.shareAfterSaveEnabled = true
  const { state, entries } = await openLedger(page, { mode: 'separate', saved })
  await openSimple(page)
  await field(page, 'amount').fill('12000')
  await field(page, 'title').fill('점심')
  await pressFormButton(page, '등록 후 공유')

  const share = page.getByRole('dialog', { name: '기록 공유', exact: true })
  await expect(share).toBeVisible()
  await expectFormReset(page)
  await settle(page)
  await expect(field(page, 'amount')).not.toBeFocused()
  expect(await focusedIsField(page), '창 뒤의 입력 칸에 포커스를 두지 않는다').toBe(false)
  expect(entries).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('the selected entry type and currency stay distinguishable in both themes', async ({ page }) => {
  const { state } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  const look = name => formButton(page, name).evaluate(element => {
    const style = getComputedStyle(element)
    return `${style.borderTopColor} ${style.backgroundColor} ${style.color}`
  })
  for (const theme of ['default', 'toss']) {
    await page.evaluate(value => {
      if (value === 'toss') document.documentElement.setAttribute('data-theme', 'toss')
      else document.documentElement.removeAttribute('data-theme')
    }, theme)
    await page.mouse.move(0, 0)
    // 전역 배경색 전환(180ms)이 끝난 값을 본다.
    for (const [selected, other] of [['지출', '수입'], ['원화', '외화']]) {
      await expect.poll(async () => await look(selected) !== await look(other), { message: `${theme} ${selected}/${other}` }).toBe(true)
    }
  }
  expect(state.errors).toEqual([])
})

test('starting an edit from the recent list clears the previous message', async ({ page }) => {
  const { state } = await openLedger(page, { mode: 'separate' })
  await openSimple(page)
  await saveEntry(page, { amount: 12000, title: '점심' })
  await expect(status(page)).toContainText(CREATED)
  await rowAction(rows(page).nth(0), 'edit').click()
  await expect(form(page).getByText('거래 수정 중', { exact: true })).toBeVisible()
  // 알림은 5초 뒤 저절로 지워지므로 짧게 확인한다.
  await expect(status(page)).not.toContainText(CREATED, { timeout: 1000 })
  expect(state.errors).toEqual([])
})

test('an entry changed on the search screen is up to date in the recent list', async ({ page }) => {
  const { state, entries, calls } = await openLedger(page, { mode: 'separate' })
  await mockSearch(page, entries)
  await openSimple(page)
  await field(page, 'date').fill(PAST)
  await saveEntry(page, { amount: 12000, title: '점심' })
  const id = entries[0].id

  await searchTab(page).click()
  await page.getByRole('row').filter({ hasText: '점심' }).getByRole('button', { name: '수정', exact: true }).click()
  const editingRow = page.locator('.sheet-table__row--editing')
  await editingRow.locator('.stats-search-edit__title').fill('저녁 식사')
  await editingRow.locator('.stats-search-edit__amount').fill('13000')
  await editingRow.getByRole('button', { name: '저장', exact: true }).click()
  await expect(page.getByText('검색 결과에서 가계부 내역을 수정했습니다.', { exact: true })).toBeVisible()

  await openSimple(page)
  const row = rowById(page, id)
  await expect(row).toContainText('저녁 식사')
  await expect(row).toContainText('13,000')
  await rowAction(row, 'edit').click()
  await expect(field(page, 'title')).toHaveValue('저녁 식사')
  await expect(field(page, 'amount')).toHaveValue('13,000')
  await expect(field(page, 'date')).toHaveValue(PAST)
  expect(calls.puts).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('a bulk change refreshes the recent rows it can read again and drops the others', async ({ page }) => {
  const { state, entries } = await openLedger(page, { mode: 'separate' })
  let bulk = null
  // 일괄 변경 뒤에는 '점심' 만 검색 결과에 남는다.
  await mockSearch(page, entries, entry => !bulk || entry.title === '점심')
  await page.route('**/api/entries/bulk', route => {
    bulk = route.request().postDataJSON()
    for (const entry of entries) {
      if (bulk.entryIds.includes(entry.id)) Object.assign(entry, { categoryGroupName: '변경 분류', categoryDetailName: '' })
    }
    return route.fulfill({ json: { updatedCount: bulk.entryIds.length } })
  })
  await openSimple(page)
  await field(page, 'date').fill(PAST)
  await saveEntry(page, { amount: 12000, title: '점심' })
  await saveEntry(page, { amount: 4500, title: '커피' })
  await saveEntry(page, { amount: 2000, title: '교통' })
  const [lunch, coffee, bus] = entries.map(entry => entry.id)

  await searchTab(page).click()
  await page.getByRole('button', { name: '일괄 수정하기', exact: true }).click()
  for (const title of ['점심', '커피']) await page.getByRole('row').filter({ hasText: title }).getByRole('checkbox').check()
  const toolbar = page.locator('.search-bulk-toolbar')
  await toolbar.locator('label').filter({ has: page.locator('.field__label', { hasText: /^대분류$/ }) }).locator('select').selectOption('101')
  page.once('dialog', dialog => dialog.accept())
  await toolbar.getByRole('button', { name: '적용', exact: true }).click()
  await expect(page.getByText('선택한 2건의 거래를 일괄 변경했습니다.', { exact: true })).toBeVisible()

  await openSimple(page)
  // 다시 읽지 못한 '커피' 는 빠지고, 고르지 않은 '교통' 은 그대로다.
  await expectRowOrder(page, [bus, lunch])
  await expect(rowById(page, lunch)).toContainText('변경 분류')
  await expect(rowById(page, coffee)).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('deleting any part of a split payment removes its recent row', async ({ page }) => {
  const { state, entries } = await openLedger(page, { mode: 'separate' })
  await page.route('**/api/payment-methods*', route => route.fulfill({ json: [
    { id: 103, name: '검증용 카드', kind: 'CARD', active: true },
    { id: 104, name: '검증용 현금', kind: 'CASH', active: true },
  ] }))
  await page.route('**/api/entries/split-payments', route => {
    const body = route.request().postDataJSON()
    const saved = body.parts.map((part, index) => decorate({
      ...body.entry, ...part, id: 500 + index, paymentMethodName: part.paymentMethodId === 103 ? '검증용 카드' : '검증용 현금',
      splitPaymentGroupId: body.requestId, splitPaymentIndex: index + 1, splitPaymentCount: body.parts.length,
    }))
    entries.push(...saved)
    return route.fulfill({ json: saved })
  })
  // 결제수단 두 개를 다시 읽게 한다.
  const layoutRead = page.waitForResponse(response => response.url().endsWith('/layout-settings/household-entry-layout'))
  await page.reload()
  await layoutRead
  await openCalendar(page)

  await openSimple(page)
  await saveEntry(page, { amount: 3000, title: '교통' })
  const single = entries[0].id
  await field(page, 'amount').fill('10000')
  await field(page, 'title').fill('분할 구매')
  await form(page).locator('summary').filter({ hasText: '결제 옵션' }).click()
  await form(page).getByLabel('분할 결제', { exact: true }).check()
  await form(page).getByLabel('결제수단 1', { exact: true }).selectOption('103')
  await form(page).getByLabel('수단 1 금액').fill('6000')
  await form(page).getByLabel('결제수단 2', { exact: true }).selectOption('104')
  await form(page).getByLabel('수단 2 금액').fill('4000')
  await pressFormButton(page, '거래 등록')
  await expectFormReset(page)
  await expectRowOrder(page, [500, single])
  await expect(rowById(page, 500)).toContainText('분할 2건')
  await expect(rowById(page, 500)).toContainText('10,000')

  // 첫 거래가 아닌 둘째 수단을 달력의 거래 시트에서 지운다.
  await openCalendar(page)
  await page.getByRole('region', { name: '달력 조회', exact: true }).getByRole('button', { name: '거래 시트 열기' }).click()
  const sheet = page.getByRole('dialog', { name: '거래 시트' })
  await sheet.getByRole('row').filter({ hasText: '분할 구매' }).getByRole('button', { name: '분할 결제 보기' }).click()
  const details = page.getByRole('dialog', { name: '분할 결제 상세' })
  await details.locator('.split-detail-part').filter({ hasText: '결제 2/2' }).getByRole('button', { name: '관리', exact: true }).click()
  const manager = page.getByRole('dialog', { name: '거래 관리' })
  await manager.getByRole('button', { name: '삭제', exact: true }).click()
  await manager.getByRole('button', { name: '삭제하기' }).click()
  await expect.poll(() => entries.map(entry => entry.id)).toEqual([single, 500])

  // 거래 시트가 열린 채여도 탭을 옮길 수 있게 화면을 정리한다.
  for (const dialog of [details, sheet]) {
    if (await dialog.isVisible()) await dialog.getByRole('button', { name: '닫기' }).click()
  }
  await openSimple(page)
  await expectRowOrder(page, [single])
  expect(state.errors).toEqual([])
})
