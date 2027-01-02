import { createServer } from 'node:http'
import { expect, test } from '@playwright/test'
import { serveCalendarStaticBuild } from './fixtures/calendarPersonalization.js'

const png = { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII=', 'base64') }
const heic = { name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(64)]) }
const receiptPicture = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="900"><rect width="300" height="900" fill="#fff"/><text x="40" y="80" font-size="24">TOTAL 15,000</text></svg>'
const today = (() => {
  const now = new Date()
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
})()

test.use({ viewport: { width: 390, height: 844 } })

// A small stand-in for the ledger server: photos become histories, and saved entries stay linked to them.
async function start(page, { available = true, entries = [], settings = {}, hash = '#household', signedIn = true } = {}) {
  await serveCalendarStaticBuild(page)
  const state = { available, entries: [...entries], histories: [], holdAnalysis: false, loseUpload: 0, photoServer: '', signedIn, online: true, errors: [], linked: [] }
  page.on('pageerror', error => state.errors.push(error.message))
  // The request body of a photo is not readable from the outside, so note what the page hands over.
  await page.addInitScript(() => {
    window.uploadedPhotos = []
    const send = XMLHttpRequest.prototype.send
    XMLHttpRequest.prototype.send = function (body) {
      const file = body instanceof FormData ? body.get('file') : null
      if (file instanceof Blob) {
        const note = { name: file.name, size: file.size, type: file.type }
        window.uploadedPhotos.push(note)
        createImageBitmap(file, { imageOrientation: 'none' }).then(image => Object.assign(note, { width: image.width, height: image.height }), () => {})
      }
      return send.call(this, body)
    }
  })
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  const finish = history => Object.assign(history, { status: 'COMPLETED', result: {
    analysisId: history.id, clientRequestId: history.clientRequestId, analysisStatus: 'COMPLETED', documentType: 'AUTO',
    suggestedEntries: [{ title: `점심 ${history.id}`, amount: 15000, entryType: 'EXPENSE', entryDate: today, entryTime: '12:00', categoryGroupId: 101, categoryDetailId: 102, paymentMethodId: 103 }],
  } })
  state.finish = () => state.histories.forEach(finish)
  state.receive = body => {
    const clientRequestId = /name="clientRequestId"\r\n\r\n([^\r]+)/.exec(body.toString('latin1'))?.[1]
    const history = { id: state.histories.length + 1, clientRequestId, status: 'PROCESSING', createdAt: `${today}T12:00:00`, fileName: 'photo.jpg', imageAvailable: true }
    state.histories.push(history)
    if (!state.holdAnalysis) finish(history)
    return { analysisId: history.id, clientRequestId, analysisStatus: 'PROCESSING' }
  }
  const store = (payload, receiptAnalysisId = null) => {
    const entry = { ...payload, id: 900 + state.entries.length, receiptAnalysisId, categoryGroupName: '식비', categoryDetailName: '외식', paymentMethodName: '검증용 카드' }
    state.entries.push(entry)
    return entry
  }
  await page.route('**/api/**', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const reply = json => route.fulfill({ json })
    if (!state.online) return route.abort('internetdisconnected')
    if (path === '/api/auth/me') return state.signedIn ? reply({ id: 2, loginId: 'fixture', displayName: '검증용 사용자', active: true }) : route.fulfill({ status: 401, json: { message: '로그인이 필요합니다.' } })
    if (path === '/api/auth/registration-options') return reply({ publicRegistrationEnabled: false, socialLoginProviders: [] })
    if (path === '/api/auth/csrf') return reply({ token: 'fixture-csrf' })
    if (path.endsWith('/image-analysis/settings')) return reply({ maxConcurrent: 3, minAllowed: 1, maxAllowed: 20, available: state.available })
    if (path.endsWith('/image-analysis/analyze')) {
      if (state.loseUpload-- > 0) return route.abort('connectionreset')
      if (state.photoServer) return route.continue({ url: state.photoServer })
      return reply(state.receive(request.postDataBuffer()))
    }
    if (/\/history\/\d+\/image$/.test(path)) return route.fulfill({ contentType: 'image/svg+xml', body: receiptPicture })
    if (/\/history\/client\/[^/]+$/.test(path)) {
      const history = state.histories.find(item => item.clientRequestId === decodeURIComponent(path.split('/').at(-1)))
      return history ? reply(history) : route.fulfill({ status: 404, json: { message: '기록 없음' } })
    }
    if (/\/history\/\d+\/entries\/\d+\/ledger-entry$/.test(path)) {
      const history = state.histories.find(item => item.id === Number(path.split('/').at(-4)))
      Object.assign(history.result, { approvedEntryIndexes: [0], approvedEntryIds: [900 + state.entries.length] })
      return reply({ alreadyApproved: false, entry: store(request.postDataJSON(), history.id), history })
    }
    if (/\/history\/\d+\/entries\/\d+\/approve$/.test(path)) {
      const history = state.histories.find(item => item.id === Number(path.split('/').at(-4)))
      const entryId = Number(url.searchParams.get('entryId'))
      state.linked.push([history.id, entryId])
      state.entries.find(item => item.id === entryId).receiptAnalysisId = history.id
      Object.assign(history.result, { approvedEntryIndexes: [0], approvedEntryIds: [entryId] })
      return reply(history)
    }
    if (path.endsWith('/history/review-summary')) return reply({ requests: [] })
    if (path.endsWith('/image-analysis/history')) return reply({ content: state.histories, number: 0, totalPages: 1, totalElements: state.histories.length })
    if (/\/image-analysis\/history\/\d+$/.test(path)) return reply(state.histories.find(item => item.id === Number(path.split('/').at(-1))))
    if (path.startsWith('/api/categories')) return reply([{ id: 101, name: '식비', entryType: 'EXPENSE', active: true, details: [{ id: 102, name: '외식', active: true }] }])
    if (path.startsWith('/api/payment-methods')) return reply([{ id: 103, name: '검증용 카드', active: true }])
    if (path === '/api/entries/date-range') return reply({ minDate: today, maxDate: today })
    if (path === '/api/entries' && request.method() === 'POST') return reply(store(request.postDataJSON()))
    if (path === '/api/entries') return reply(state.entries)
    if (path === '/api/dashboard') return reply({ anchorDate: today, quickStats: [], calendar: [], expenseBreakdown: [], paymentBreakdown: [], monthlyComparison: [], recentEntries: [] })
    if (path === '/api/account/preferences/household-aggregates') return reply({ widgets: [] })
    if (path === '/api/record-shares/counts') return reply({ ledger: 0, travel: 0 })
    if (path.includes('/layout') && url.search.includes('household-calendar-view')) return reply({ payload: settings })
    if (path.includes('household-calendar-view')) return reply({ payload: settings })
    return reply([])
  })
  await page.goto(`/${hash}`)
  state.shortcut = page.getByRole('button', { name: '영수증 찍기', exact: true })
  state.modal = page.getByRole('dialog', { name: '이미지 분석 및 검수', exact: true })
  state.cards = state.modal.locator('.receipt-ocr-review-card')
  state.camera = page.locator('.receipt-ocr-panel__file[capture]')
  state.request = state.modal.getByRole('button', { name: '분석 요청하기', exact: true })
  return state
}

for (const { place, hash } of [{ place: 'home page', hash: '#launcher' }, { place: 'ledger', hash: '#household' }]) {
  test(`the ${place} leads straight to taking a receipt photo`, async ({ page }, testInfo) => {
    const state = await start(page, { hash })
    await expect(state.shortcut).toBeInViewport({ ratio: 1 })
    await testInfo.attach('shortcut', { body: await page.screenshot(), contentType: 'image/png' })
    await state.shortcut.click()
    const camera = state.modal.getByRole('button', { name: '카메라로 촬영', exact: true })
    await expect(camera).toBeInViewport({ ratio: 1 })
    await testInfo.attach('camera', { body: await page.screenshot(), contentType: 'image/png' })
    const chooser = page.waitForEvent('filechooser')
    await camera.click()
    await chooser
    await state.modal.getByRole('button', { name: '닫기', exact: true }).click()
    await expect(state.modal).toHaveCount(0)
    // Going away and coming back must not open the camera step again.
    await page.evaluate(() => { window.location.hash = 'launcher' })
    await expect(page.locator('.main-dashboard')).toBeVisible()
    await page.evaluate(() => { window.location.hash = 'household' })
    await expect(state.shortcut).toBeVisible()
    await expect(state.modal).toHaveCount(0)
    expect(state.errors).toEqual([])
  })
}

test('the shortcut stays away on a computer, without receipt entry and with hidden amounts', async ({ page }) => {
  const state = await start(page)
  await expect(state.shortcut).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(state.shortcut).toBeHidden()

  const turnedOff = await page.context().newPage()
  const off = await start(turnedOff, { settings: { receiptOcrPanelEnabled: false } })
  await expect(turnedOff.getByRole('button', { name: '달력 가계부', exact: true })).toBeVisible()
  await turnedOff.waitForTimeout(300)
  await expect(off.shortcut).toHaveCount(0)
})

test('the dialog says beforehand that photo analysis is off and leads to typing', async ({ page }, testInfo) => {
  const state = await start(page, { available: false })
  await state.shortcut.click()
  const notice = state.modal.locator('.receipt-ocr-unavailable')
  await expect(notice).toBeInViewport({ ratio: 1 })
  await testInfo.attach('off', { body: await page.screenshot(), contentType: 'image/png' })
  await notice.getByRole('button', { name: '직접 입력하기', exact: true }).click()
  await expect(state.modal).toHaveCount(0)
  await expect(page.locator('[data-calendar-panel-id="quick-entry"]')).toBeInViewport()
  state.available = true
  await page.evaluate(() => window.scrollTo(0, 0))
  await state.shortcut.click()
  await expect(state.request).toBeVisible()
  await expect(notice).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('photos taken one after another are all kept and sent', async ({ page }) => {
  const state = await start(page)
  await state.shortcut.click()
  await state.camera.setInputFiles({ ...png, name: 'first.png' })
  await expect(state.cards).toHaveCount(1)
  await state.camera.setInputFiles({ ...png, name: 'second.png' })
  await expect(state.cards).toHaveCount(2)
  await state.request.click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(2)
  expect(state.histories).toHaveLength(2)
  expect(state.errors).toEqual([])
})

test('an unreadable HEIC photo is explained at once and never uploaded', async ({ page }, testInfo) => {
  const state = await start(page)
  await state.shortcut.click()
  await state.camera.setInputFiles(heic)
  await expect(state.modal.getByText('이 브라우저에서는 HEIC 사진을 열 수 없습니다.', { exact: false })).toBeVisible()
  await testInfo.attach('heic', { body: await page.screenshot(), contentType: 'image/png' })
  await expect(state.request).toBeDisabled()
  await state.camera.setInputFiles(png)
  await state.request.click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(1)
  expect(state.histories).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('a large sideways photo is turned upright and made smaller before the upload', async ({ page }) => {
  test.setTimeout(90000)
  const state = await start(page)
  // Stored lying down with the note "turn it a quarter", as phones do.
  const jpeg = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 4200
    canvas.height = 3000
    const context = canvas.getContext('2d')
    const noise = context.createImageData(canvas.width, 200)
    for (let index = 0; index < noise.data.length; index += 1) noise.data[index] = index % 4 === 3 ? 255 : Math.random() * 255
    for (let y = 0; y < canvas.height; y += 200) context.putImageData(noise, 0, y)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 1))
    return new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.readAsDataURL(blob)
    })
  }), 'base64')
  const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000000000000000', 'hex')
  exif.writeUInt16BE(exif.length - 2, 2)
  const photo = Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])
  expect(photo.length).toBeGreaterThan(10 * 1024 * 1024)

  await state.shortcut.click()
  // Some phones hand over a photo without an ending or a type.
  await state.camera.setInputFiles({ name: 'image', mimeType: '', buffer: photo })
  await expect(state.request).toBeEnabled({ timeout: 30000 })
  await state.request.click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(1, { timeout: 30000 })
  const [sent] = await page.evaluate(() => window.uploadedPhotos)
  expect(sent.name).toBe('image.jpg')
  expect(sent.type).toBe('image/jpeg')
  expect(sent.size).toBeLessThan(9.5 * 1024 * 1024)
  expect(sent.height).toBeGreaterThan(sent.width)
  expect(sent.width).toBeGreaterThanOrEqual(1500)
  expect(state.errors).toEqual([])
})

test('a broken upload can be sent again', async ({ page }) => {
  const state = await start(page)
  state.loseUpload = 1
  await state.shortcut.click()
  await state.camera.setInputFiles(png)
  await state.request.click()
  await expect(state.modal.getByText('사진을 올리는 중에 연결이 끊겼습니다.', { exact: false }).first()).toBeVisible()
  await state.modal.getByRole('button', { name: '실패 건만 재시도 (1건)', exact: true }).click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(1, { timeout: 30000 })
  expect(state.histories).toHaveLength(1)
  expect(state.errors).toEqual([])
})

test('a failed photo stays and can be sent again after another photo is taken', async ({ page }) => {
  const state = await start(page)
  state.loseUpload = 1
  await state.shortcut.click()
  await state.camera.setInputFiles({ ...png, name: 'first.png' })
  await state.request.click()
  const retry = state.modal.getByRole('button', { name: '실패 건만 재시도 (1건)', exact: true })
  await expect(retry).toBeVisible()
  await state.camera.setInputFiles({ ...png, name: 'second.png' })
  await expect(state.cards).toHaveCount(2)
  await state.request.click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(1)
  await retry.click()
  await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(2)
  expect(state.histories).toHaveLength(2)
  expect(state.errors).toEqual([])
})

test('a slow upload shows its progress, and a lost answer is picked up without sending the photo twice', async ({ page }) => {
  test.setTimeout(60000)
  const state = await start(page)
  // Mocked requests never leave the browser, so the upload itself goes to a real local server that hangs up instead of answering.
  const server = createServer((request, response) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => { state.receive(Buffer.concat(chunks)); response.socket.destroy() })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    state.photoServer = `http://127.0.0.1:${server.address().port}/`
    await state.shortcut.click()
    await state.camera.setInputFiles({ ...png, buffer: Buffer.concat([png.buffer, Buffer.alloc(1_200_000, 7)]) })
    const network = await page.context().newCDPSession(page)
    await network.send('Network.enable')
    await network.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 300_000 })
    await state.request.click()
    await expect(state.modal.getByText(/올리는 중 [1-9]\d?%/).first()).toBeVisible({ timeout: 15000 })
    await expect(state.modal.locator('.receipt-ocr-review-card--done')).toHaveCount(1, { timeout: 30000 })
    expect(state.histories).toHaveLength(1)
    expect(state.errors).toEqual([])
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  }
})

test('an analysis goes on after a reload and its result waits to be saved', async ({ page }, testInfo) => {
  const state = await start(page)
  state.holdAnalysis = true
  await state.shortcut.click()
  await state.camera.setInputFiles(png)
  await state.request.click()
  await expect.poll(() => state.histories.length).toBe(1)
  await expect(state.modal.getByText('분석 중', { exact: false }).first()).toBeVisible()
  await page.reload()
  await expect(page.getByText('영수증을 분석하고 있습니다.', { exact: false })).toBeVisible()
  state.finish()
  await expect(page.getByText('분석이 끝난 거래 1건이 저장을 기다리고 있습니다.')).toBeVisible({ timeout: 15000 })
  await testInfo.attach('waiting', { body: await page.screenshot(), contentType: 'image/png' })
  await state.shortcut.click()
  await state.modal.getByRole('button', { name: '승인 후 기입', exact: true }).click()
  await expect(state.modal.getByRole('button', { name: '기입 완료', exact: true })).toBeDisabled()
  expect(state.histories).toHaveLength(1)
  await page.reload()
  await expect(state.shortcut).toBeVisible()
  await page.waitForTimeout(500)
  await expect(page.getByText('저장을 기다리고 있습니다.', { exact: false })).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('a saved entry shows its receipt photo', async ({ page }, testInfo) => {
  const entry = { id: 1, entryDate: today, entryTime: '12:00', title: '점심', amount: 15000, entryType: 'EXPENSE', categoryGroupId: 101, categoryGroupName: '식비', categoryDetailId: 102, categoryDetailName: '외식', paymentMethodId: 103, paymentMethodName: '검증용 카드' }
  const state = await start(page, { entries: [{ ...entry, receiptAnalysisId: 7 }, { ...entry, id: 2, title: '직접 입력', receiptAnalysisId: null }] })
  const manage = title => page.locator('.household-sheet-table-wrap tr', { hasText: title }).getByRole('button', { name: '관리', exact: true })
  const details = page.getByRole('dialog', { name: '거래 관리', exact: true })
  const open = details.getByRole('button', { name: '영수증 보기', exact: true })
  const photo = page.getByRole('dialog', { name: '영수증 사진', exact: true })
  await page.getByRole('button', { name: '달력 가계부', exact: true }).click()
  await page.getByRole('button', { name: '거래 시트 바로 가기', exact: true }).click()
  await manage('점심').click()
  await expect(open).toBeVisible()
  await testInfo.attach('entry', { body: await page.screenshot(), contentType: 'image/png' })
  await open.click()
  await expect(photo.getByRole('img', { name: '저장한 영수증' })).toBeInViewport()
  await expect(photo.getByRole('button', { name: '닫기', exact: true })).toBeInViewport({ ratio: 1 })
  await photo.getByRole('button', { name: '크게 보기', exact: true }).click()
  await expect.poll(() => photo.getByRole('img').evaluate(image => image.getBoundingClientRect().width)).toBeGreaterThan(700)
  await testInfo.attach('photo', { body: await page.screenshot(), contentType: 'image/png' })
  await page.goBack()
  await expect(photo).toHaveCount(0)
  await expect(details).toBeVisible()
  await open.click()
  await page.keyboard.press('Escape')
  await expect(photo).toHaveCount(0)
  await expect(details).toBeVisible()
  await expect(open).toBeFocused()
  await details.getByRole('button', { name: '닫기', exact: true }).click()
  await manage('직접 입력').click()
  await expect(details).toBeVisible()
  await expect(open).toHaveCount(0)
  expect(state.errors).toEqual([])
})

test('a receipt that fills in the entry form stays with the saved entry', async ({ page }) => {
  const state = await start(page)
  await state.shortcut.click()
  await state.camera.setInputFiles(png)
  await state.request.click()
  await state.modal.getByRole('button', { name: '입력칸에 적용', exact: true }).click()
  if (await state.modal.count()) await state.modal.getByRole('button', { name: '닫기', exact: true }).click()
  await page.getByRole('button', { name: '거래 등록', exact: true }).first().click()
  await expect.poll(() => state.entries.length).toBe(1)
  await expect.poll(() => state.linked).toEqual([[1, state.entries[0].id]])
  expect(state.errors).toEqual([])
})

test('opening without a connection waits for it instead of asking to sign in', async ({ page }, testInfo) => {
  const state = await start(page)
  await expect(state.shortcut).toBeVisible()
  state.online = false
  await page.reload()
  const waiting = page.getByRole('heading', { name: '연결을 기다리고 있습니다' })
  await expect(waiting).toBeVisible()
  await expect(page.locator('.app-shell--login')).toHaveCount(0)
  await testInfo.attach('waiting', { body: await page.screenshot(), contentType: 'image/png' })
  await page.getByRole('button', { name: '다시 시도', exact: true }).click()
  await expect(waiting).toBeVisible()
  state.online = true
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(state.shortcut).toBeVisible()

  state.online = false
  await page.reload()
  await expect(waiting).toBeVisible()
  // Comes back by itself, and an expired sign-in still leads to the login screen.
  state.signedIn = false
  state.online = true
  await expect(page.locator('.app-shell--login')).toBeVisible({ timeout: 15000 })
  expect(state.errors).toEqual([])
})
