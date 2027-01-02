import { expect, test } from '@playwright/test'

const transaction = { previewIndex: 1, sourceSheetName: '1월', sourceRowNumber: 2,
  entryDate: '2026-01-05', title: '테스트 점심', amount: 12000, entryType: 'EXPENSE', ready: true, issues: [] }

async function previewImport(page, { incomplete = false, flagged = false, untyped = false, parallel = false, aiAvailable = true, chooseOnlyFirst = false, autoAnalyze = true } = {}) {
  let committed = null
  const submissions = []
  const result = {
    fileName: 'fixture.xlsx', sheetName: '1월, 2월', notes: [],
    sourceFingerprint: 'fixture-source',
    rows: [{ ...transaction,
      ...(flagged ? { ready: false, issues: ['금액 원본 확인 필요'] } : {}),
      ...(untyped ? { ready: false, title: '', entryType: null, issues: ['내용 확인 필요', '수입/지출 구분 확인 필요'] } : {}),
    }, ...(parallel ? [{ ...transaction, previewIndex: 2, sourceAmountColumn: 21, title: '같은 행의 두 번째 지출', amount: 2000.05 }] : [])],
    sheetCoverage: [
      { sheetName: '1월', inputRowCount: 2, candidateRowCount: 1, excludedRowNumbers: [1], unprocessedRowNumbers: [] },
      { sheetName: '2월', inputRowCount: 4, candidateRowCount: 0, excludedRowNumbers: incomplete ? [1] : [1, 2, 3, 4], unprocessedRowNumbers: incomplete ? [2, 3, 4] : [] },
    ],
  }
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, route => route.abort())
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    let json = {}
    if (path === '/api/auth/me') json = { id: 2, loginId: 'fixture', displayName: '엑셀 검증', active: true, admin: false }
    else if (path === '/api/auth/csrf') json = { token: 'fixture' }
    else if (path === '/api/entries/imports/excel/preview-ai/inspect') json = { aiAvailable, hiddenSheetCount: 1, maxSelectableSheets: 24, sheets: [{ index: 0, name: '1월' }, { index: 1, name: '2월' }] }
    else if (path === '/api/entries/imports/excel/preview-ai/jobs') {
      const body = req.postData()
      submissions.push(body)
      json = { jobId: body.includes('name="retryOf"') ? 'retry' : 'fixture', status: 'PROCESSING' }
    }
    else if (path === '/api/entries/imports/excel/preview-ai/jobs/fixture') json = { jobId: 'fixture', status: 'COMPLETED', result }
    else if (path === '/api/entries/imports/excel/preview-ai/jobs/retry') json = { jobId: 'retry', status: 'COMPLETED', result: { ...result,
      rows: [...result.rows, { ...transaction, previewIndex: result.rows.length + 1, sourceSheetName: '2월', title: '재분석 결과' }],
      sheetCoverage: [result.sheetCoverage[0], { ...result.sheetCoverage[1], candidateRowCount: 1, excludedRowNumbers: [1, 3, 4], unprocessedRowNumbers: [] }],
    } }
    else if (path === '/api/entries/imports/excel/preview') json = { rows: [transaction], notes: [] }
    else if (path === '/api/entries/imports/excel/commit') {
      committed = req.postDataJSON()
      json = { importedCount: committed.rows.length, skippedCount: 0, createdGroupNames: [], createdDetailNames: [], createdPaymentNames: [], warnings: [] }
    } else if (path === '/api/dashboard') json = { anchorDate: '2026-01-05', recentEntries: [], quickStats: [], calendar: [] }
    else if (path === '/api/entries/date-range') json = { earliestDate: '2026-01-01', latestDate: '2026-01-31' }
    else if (path === '/api/record-shares/counts') json = { ledger: 0, travel: 0 }
    else if (/categories|payment-methods|breakdown|compare|rules|recent/.test(path) || path === '/api/entries') json = []
    return route.fulfill({ json })
  })
  await page.goto('/#household')
  await page.getByRole('button', { name: 'Data', exact: true }).click()
  await page.getByRole('button', { name: '엑셀 가져오기', exact: true }).click()
  await expect(page.getByRole('button', { name: 'AI로 엑셀 데이터 가져오기', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.locator('input[type="file"]').setInputFiles({ name: 'fixture.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('mock backend payload') })
  const sheets = page.getByRole('group', { name: /분석할 시트/ })
  await expect(sheets).toBeVisible()
  await expect(sheets.getByText('숨긴 시트 1개는 분석에서 제외됩니다.')).toBeVisible()
  if (chooseOnlyFirst) await sheets.getByRole('checkbox', { name: '2월', exact: true }).uncheck()
  const analyze = page.getByRole('button', { name: aiAvailable ? 'AI 분석하기' : '원본 분석하기', exact: true })
  if (!autoAnalyze) {
    await expect(analyze).toBeEnabled()
    return { sheets, submissions, committed: () => committed }
  }
  await analyze.click()
  const coverage = page.getByRole('region', { name: '시트별 분석 결과' })
  await expect(coverage).toBeVisible()
  return { coverage, submissions, committed: () => committed, register: page.getByRole('button', { name: '선택 행 가져오기' }) }
}

test('뒤 시트가 미처리면 원본 행 번호를 안내하고 일부 결과가 있어도 등록하지 않는다', async ({ page }) => {
  const { coverage, committed, register } = await previewImport(page, { incomplete: true })
  await expect(coverage.getByRole('alert')).toContainText('미처리 행 3개')
  await expect(coverage.getByText('미처리 원본 행: 2–4')).toBeVisible()
  await expect(register).toBeDisabled()
  await coverage.getByRole('combobox').selectOption('2월')
  await expect(page.getByText('이 시트에 표시할 거래 후보가 없습니다.')).toBeVisible()
  expect(committed()).toBeNull()
})

test('AI 경고 행은 원본 확인 후에도 사용자가 선택해야 등록한다', async ({ page }) => {
  const { committed, register } = await previewImport(page, { flagged: true })
  const row = page.locator('.ledger-import-table tbody tr')
  const select = row.getByRole('checkbox').first()
  await expect(row.getByText('금액 원본 확인 필요')).toBeVisible()
  await expect(select).toBeDisabled()
  await row.getByRole('checkbox', { name: '원본 대조 확인' }).check()
  await expect(select).toBeEnabled()
  await expect(register).toBeDisabled()
  await select.check()
  await register.click()
  await expect.poll(committed).toMatchObject({ analysisJobId: 'fixture', rows: [{ sourceSheetName: '1월', sourceRowNumber: 2, amount: 12000, reviewConfirmed: true }] })
})

test('선택한 시트만 AI 분석 요청에 보낸다', async ({ page }) => {
  const { submissions } = await previewImport(page, { chooseOnlyFirst: true })
  expect(submissions[0]).toMatch(/name="sheets"\r\n\r\n0\r\n/)
  expect(submissions[0]).not.toMatch(/name="sheets"\r\n\r\n0,1/)
})

test('원본에 없는 내용과 거래 구분을 입력하기 전에는 등록하지 않는다', async ({ page }) => {
  const { committed, register } = await previewImport(page, { untyped: true })
  const row = page.locator('.ledger-import-table tbody tr')
  const title = row.getByPlaceholder('내용 입력')
  const type = row.getByRole('combobox')
  await expect(title).toHaveValue('')
  await expect(type).toHaveValue('')
  await row.getByRole('checkbox', { name: '원본 대조 확인' }).check()
  await expect(row.getByRole('checkbox').first()).toBeDisabled()
  await title.fill('원본에서 확인한 수입')
  await type.selectOption('INCOME')
  await row.getByRole('checkbox').first().check()
  await register.click()
  await expect.poll(committed).toMatchObject({ rows: [{ title: '원본에서 확인한 수입', entryType: 'INCOME', reviewConfirmed: true }] })
})

test('미처리 시트만 다시 분석하고 기존 미리보기 수정과 등록 대상을 보존한다', async ({ page }) => {
  const { coverage, committed, register, submissions } = await previewImport(page, { incomplete: true })
  const title = page.locator('.ledger-import-table tbody tr').first().locator('input.ledger-import-table__title')
  await title.fill('확인한 원래 거래')
  await coverage.getByRole('button', { name: '미처리 범위 다시 분석' }).click()
  await expect(coverage.getByRole('alert')).toHaveCount(0)
  await expect(title).toHaveValue('확인한 원래 거래')
  await expect(page.locator('.ledger-import-table tbody tr')).toHaveCount(2)
  expect(submissions[1]).toMatch(/name="sheets"\r\n\r\n1\r\n/)
  expect(submissions[1]).toMatch(/name="retryOf"\r\n\r\nfixture\r\n/)
  await register.click()
  await expect.poll(committed).toMatchObject({ analysisJobId: 'retry', rows: [{ title: '확인한 원래 거래' }, { title: '재분석 결과' }] })
})

test('나란한 지출표는 원본 행이 같아도 각각 집계하고 수정 내용을 따로 보존한다', async ({ page }) => {
  const { coverage, committed, register } = await previewImport(page, { incomplete: true, parallel: true })
  await coverage.locator('summary').filter({ hasText: '1월' }).click()
  await expect(coverage.getByText(/금액이 있는 거래 2건 .*지출 14,000\.05원/)).toBeVisible()
  const table = page.locator('.ledger-import-table tbody tr')
  await expect(table.nth(1).locator('td').nth(1)).toHaveText('2 · U열')
  await table.first().getByPlaceholder('내용 입력').fill('첫 번째 거래 수정')
  await coverage.getByRole('button', { name: '미처리 범위 다시 분석' }).click()
  await expect(table).toHaveCount(3)
  await expect(table.first().getByPlaceholder('내용 입력')).toHaveValue('첫 번째 거래 수정')
  await expect(table.nth(1).getByPlaceholder('내용 입력')).toHaveValue('같은 행의 두 번째 지출')
  await register.click()
  await expect.poll(committed).toMatchObject({ rows: [
    { sourceRowNumber: 2, sourceAmountColumn: null, title: '첫 번째 거래 수정', amount: 12000 },
    { sourceRowNumber: 2, sourceAmountColumn: 21, title: '같은 행의 두 번째 지출', amount: 2000.05 },
    { sourceSheetName: '2월' },
  ] })
})

test('AI 서버가 없어도 같은 파일을 정형 모드로 가져올 수 있다', async ({ page }) => {
  const { sheets, submissions, committed } = await previewImport(page, { aiAvailable: false, autoAnalyze: false })
  await expect(sheets.getByRole('alert')).toContainText('엑셀 AI 서버가 연결되지 않았습니다')
  await page.getByRole('button', { name: '기존 Excel 가져오기', exact: true }).click()
  await page.getByRole('button', { name: '미리보기', exact: true }).click()
  await expect(page.locator('.ledger-import-table tbody tr')).toHaveCount(1)
  await page.getByRole('button', { name: '선택 행 가져오기' }).click()
  await expect.poll(committed).toMatchObject({ rows: [{ title: '테스트 점심' }] })
  expect(committed()).not.toHaveProperty('analysisJobId')
  expect(submissions).toHaveLength(0)
})

test('AI 연결이 없으면 읽을 수 있는 시트부터 표시하고 직접 열 지정을 허용한다', async ({ page }) => {
  const { coverage, register, submissions } = await previewImport(page, { aiAvailable: false, incomplete: true })
  await expect(page.locator('.ledger-import-table tbody tr')).toHaveCount(1)
  await expect(coverage.getByRole('alert')).toContainText('열을 직접 지정해 주세요')
  await expect(coverage.getByRole('button', { name: '미처리 범위 다시 분석' })).toBeDisabled()
  await expect(coverage.getByRole('button', { name: '열 직접 지정 / 제외' })).toBeEnabled()
  await expect(register).toBeDisabled()
  expect(submissions).toHaveLength(1)
})

test('미처리 범위를 원본의 열 글자로 직접 지정할 수 있다', async ({ page }) => {
  const { coverage, submissions } = await previewImport(page, { incomplete: true })
  await coverage.getByRole('button', { name: '열 직접 지정 / 제외' }).click()
  const form = coverage.locator('form')
  await form.getByLabel('거래일 열', { exact: true }).fill('B')
  await form.getByLabel('거래내용 열', { exact: true }).fill('C')
  await form.getByRole('combobox', { name: '수입·지출 구분', exact: true }).selectOption('SPLIT_COLUMNS')
  await form.getByLabel('입금 금액 열', { exact: true }).fill('F')
  await form.getByLabel('출금 금액 열', { exact: true }).fill('E')
  await form.getByRole('button', { name: '원본에 적용' }).click()
  await expect(coverage.getByText('미처리 원본 행: 2–4')).toHaveCount(0)
  expect(submissions[1]).toContain('name="correction"')
  expect(submissions[1]).toContain('"firstDataRow":2,"lastDataRow":4,"direction":"SPLIT_COLUMNS"')
  expect(submissions[1]).toContain('"incomeColumn":6,"expenseColumn":5')
})

test('좁은 화면에서 가져오기 표가 보이는 동안 펫은 물러나고 금액 버튼은 그대로 쓸 수 있다', async ({ page }, info) => {
  await previewImport(page, { flagged: true })
  const pet = page.locator('.pet-companion__dock')
  const review = page.locator('.ledger-import-table').getByRole('checkbox', { name: '원본 대조 확인' })
  await expect(pet).toHaveCount(1)
  if (info.project.name === 'chromium-mobile') await expect(pet).toBeHidden()
  else await expect(pet).toBeVisible()

  // Scroll the table and the page to their ends, as a user would, and look at what a tap would hit.
  const hit = await review.evaluate(async box => {
    const wrap = box.closest('.ledger-import-table-wrap')
    wrap.scrollLeft = wrap.scrollWidth
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
    await new Promise(resolve => requestAnimationFrame(resolve))
    const { left, top, width, height } = box.getBoundingClientRect()
    const side = Math.min(width, height) * .4
    return [[-side, -side], [side, -side], [0, 0], [-side, side], [side, side]].every(([x, y]) =>
      document.elementFromPoint(left + width / 2 + x, top + height / 2 + y) === box)
  })
  expect(hit).toBe(true)

  const privacy = page.locator('details.amount-privacy-control')
  await privacy.locator('summary').click()
  await expect(privacy.getByText('금액 숨김 설정', { exact: true })).toBeVisible()
  await privacy.locator('summary').click()

  await page.getByRole('button', { name: '초기화', exact: true }).click()
  if (info.project.name === 'chromium-mobile') await page.getByRole('button', { name: '모모 펫 꺼내기', exact: true }).click()
  await expect(pet).toBeVisible()
})
