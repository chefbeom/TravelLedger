<script setup>
import { computed, ref, watch } from 'vue'
import { useAmountPrivacy } from '../lib/amountPrivacy.js'
const { hidden } = useAmountPrivacy()
import { commitLedgerExcelImport, inspectLedgerAiExcelImport, previewLedgerAiExcelImport, previewLedgerExcelImport } from '../lib/api'

const emit = defineEmits(['imported'])

const importMode = ref('ai')
const selectedFile = ref(null)
const preview = ref(null)
const previewRows = ref([])
const isPreviewing = ref(false)
const isImporting = ref(false)
const feedback = ref('')
const errorMessage = ref('')
const sheetFilter = ref('')
const page = ref(1)
const pageSize = 50
const inspection = ref(null)
const selectedSheets = ref([])
const isInspecting = ref(false)
const inspectionError = ref('')
const fileInput = ref(null)
const manual = ref(null)
const importResult = ref(null)
let inspectionSequence = 0

const selectedCount = computed(() => previewRows.value.filter((row) => row.selected).length)
const readyCount = computed(() => previewRows.value.filter((row) => row.ready).length)
const importModeLabel = computed(() => (importMode.value === 'ai' ? 'AI로 엑셀 데이터 가져오기' : '기존 Excel 가져오기'))
const coverage = computed(() => preview.value?.sheetCoverage ?? [])
const unprocessedCount = computed(() => coverage.value.reduce((total, sheet) => total + sheet.unprocessedRowNumbers.length, 0))
const scopedRows = computed(() => sheetFilter.value ? previewRows.value.filter(row => row.sourceSheetName === sheetFilter.value) : previewRows.value)
const pageCount = computed(() => Math.max(1, Math.ceil(scopedRows.value.length / pageSize)))
const visibleRows = computed(() => scopedRows.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const canAnalyze = computed(() => selectedFile.value && !isPreviewing.value && !isImporting.value && (importMode.value === 'standard'
  || (inspection.value && selectedSheets.value.length > 0 && !isInspecting.value)))
const canRetryWithAi = computed(() => canAnalyze.value && inspection.value?.aiAvailable)
const canReviewMissing = computed(() => selectedFile.value && preview.value?.sourceFingerprint && preview.value?.analysisJobId && !isPreviewing.value && !isImporting.value)
const totalsBySheet = computed(() => {
  const totals = new Map()
  for (const row of previewRows.value) {
    const sum = totals.get(row.sourceSheetName) || { income: 0n, expense: 0n, amountCount: 0, readyCount: 0 }
    const amount = /^(\d+)(?:\.(\d{1,2}))?$/.exec(row.amount)
    if (amount && ['EXPENSE', 'INCOME'].includes(row.entryType)) {
      const cents = BigInt(amount[1]) * 100n + BigInt((amount[2] ?? '').padEnd(2, '0'))
      if (cents > 0n) {
        sum[row.entryType === 'INCOME' ? 'income' : 'expense'] += cents
        sum.amountCount++
      }
    }
    if (row.ready) sum.readyCount++
    totals.set(row.sourceSheetName, sum)
  }
  return totals
})
watch(sheetFilter, () => { page.value = 1 })

function wonText(cents = 0n) {
  const remainder = cents % 100n
  return `${(cents / 100n).toLocaleString('ko-KR')}${remainder ? `.${String(remainder).padStart(2, '0')}` : ''}원`
}

function sourceRowKey(row) {
  return JSON.stringify([row.sourceSheetName, row.sourceRowNumber, row.sourceAmountColumn ?? null])
}

function columnLabel(column) {
  let letters = ''
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + (n - 1) % 26) + letters
  }
  return letters
}

function rowRanges(numbers) {
  const ranges = []
  let start = null
  let end = null
  for (const n of numbers) {
    if (start !== null && n !== end + 1) {
      ranges.push(start === end ? String(start) : `${start}–${end}`)
      start = null
    }
    if (start === null) start = n
    end = n
  }
  if (start !== null) ranges.push(start === end ? String(start) : `${start}–${end}`)
  return ranges.join(', ')
}

function normalizeAmountValue(value) {
  const raw = String(value ?? '').trim()
  return /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw) ? raw.replace(/,/g, '') : raw
}

function validatePreviewRow(row) {
  const issues = []
  const amount = Number(normalizeAmountValue(row.amount))

  if (!row.entryDate) {
    issues.push('거래일 필요')
  }
  if (!String(row.title || '').trim()) {
    issues.push('내용 필요')
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    issues.push('금액 필요')
  } else if (!/^\d+(?:\.\d{1,2})?$/.test(normalizeAmountValue(row.amount)) || amount > 9_999_999_999_999.99) {
    issues.push('금액 범위와 소수점 두 자리까지 확인 필요')
  }
  if (!['EXPENSE', 'INCOME'].includes(row.entryType)) {
    issues.push('구분 필요')
  }

  return issues
}

function refreshPreviewRow(row) {
  row.amount = normalizeAmountValue(row.amount)
  row.title = String(row.title || '').trimStart()
  row.entryType = ['EXPENSE', 'INCOME'].includes(row.entryType) ? row.entryType : ''
  const validationIssues = validatePreviewRow(row)
  row.issues = [...new Set([...validationIssues, ...(row.reviewAccepted ? [] : row.sourceIssues)])]
  row.ready = validationIssues.length === 0 && (row.reviewAccepted || !row.sourceIssues.length)
  if (!row.ready) {
    row.selected = false
  }
}

function toEditablePreviewRow(row) {
  const aiPreview = importMode.value === 'ai'
  const editableRow = {
    ...row,
    entryDate: row.entryDate || '',
    entryTime: row.entryTime || '',
    title: aiPreview && row.title === '확인 필요' && row.issues?.includes('내용 확인 필요') ? '' : (row.title || ''),
    memo: row.memo || '',
    amount: normalizeAmountValue(row.amount),
    entryType: aiPreview && row.issues?.includes('수입/지출 구분 확인 필요') ? '' : (row.entryType || (aiPreview ? '' : 'EXPENSE')),
    paymentMethodName: row.paymentMethodName || '',
    categoryGroupName: row.categoryGroupName || '',
    categoryDetailName: row.categoryDetailName || '',
    sourceIssues: aiPreview ? (row.issues?.length ? row.issues : (row.ready === false ? ['원본 확인이 필요한 거래입니다.'] : [])) : [],
    reviewAccepted: false,
    selected: Boolean(row.ready),
  }
  refreshPreviewRow(editableRow)
  editableRow.selected = Boolean(editableRow.ready && row.ready !== false)
  return editableRow
}

function resetMessages() {
  feedback.value = ''
  errorMessage.value = ''
}

function clearPreview() {
  preview.value = null
  previewRows.value = []
  sheetFilter.value = ''
  page.value = 1
  manual.value = null
  importResult.value = null
}

function resetPreview() {
  selectedFile.value = null
  if (fileInput.value) fileInput.value.value = ''
  clearPreview()
  clearInspection()
  resetMessages()
}

function handleFileChange(event) {
  selectedFile.value = event.target.files?.[0] ?? null
  clearPreview()
  resetMessages()
  inspectSelection()
}

function changeImportMode(mode) {
  if (mode === importMode.value || isPreviewing.value || isImporting.value) {
    return
  }
  importMode.value = mode
  clearPreview()
  resetMessages()
  inspectSelection()
}

async function retrySheet(sheetName, correction = null) {
  const sheet = inspection.value?.sheets.find(item => item.name === sheetName)
  if (!sheet || !canReviewMissing.value || (!correction && !canRetryWithAi.value)) return
  const previous = new Map(previewRows.value.map(row => [sourceRowKey(row), row]))
  resetMessages()
  isPreviewing.value = true
  try {
    const response = await previewLedgerAiExcelImport(selectedFile.value, [sheet.index], preview.value.analysisJobId, correction)
    previewRows.value = (response.rows ?? []).map((row) => {
      const old = previous.get(sourceRowKey(row))
      return old ? { ...old, previewIndex: row.previewIndex } : toEditablePreviewRow(row)
    })
    preview.value = response
    manual.value = null
    page.value = 1
    feedback.value = `${sheetName} 미처리 범위를 ${correction ? '원본에서 확인' : '다시 분석'}했습니다. 등록 가능 ${readyCount.value}건`
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isPreviewing.value = false
  }
}

function openManual(sheet) {
  const missing = sheet.unprocessedRowNumbers
  manual.value = { sheetName: sheet.sheetName, mode: 'map', first: missing[0], last: missing.at(-1),
    date: '', title: '', amount: '', income: '', expense: '', type: '', clock: '', memo: '', direction: 'TYPE_COLUMN', confirmExclude: false, error: '' }
}

function excelColumn(value) {
  const letters = String(value ?? '').trim().toUpperCase()
  if (!letters) return 0
  if (!/^[A-Z]{1,2}$/.test(letters)) return -1
  const result = [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)
  return result <= 64 ? result : -1
}

function submitManual() {
  const draft = manual.value
  const first = Number(draft.first), last = Number(draft.last)
  const missing = coverage.value.find(sheet => sheet.sheetName === draft.sheetName)?.unprocessedRowNumbers ?? []
  const targets = missing.filter(row => row >= first && row <= last)
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || !targets.length) {
    draft.error = '해당 범위에 미처리 원본 행이 없습니다.'
    return
  }
  if (draft.mode === 'exclude') {
    if (!draft.confirmExclude) { draft.error = '해당 원본 행이 거래가 아닌지 확인해 주세요.'; return }
    return retrySheet(draft.sheetName, { excludedRows: targets })
  }
  const direction = draft.direction
  const table = { firstDataRow: first, lastDataRow: last, direction,
    dateColumn: excelColumn(draft.date), titleColumn: excelColumn(draft.title), timeColumn: excelColumn(draft.clock), memoColumn: excelColumn(draft.memo),
    typeColumn: direction === 'TYPE_COLUMN' ? excelColumn(draft.type) : 0,
    amountColumn: direction === 'SPLIT_COLUMNS' ? 0 : excelColumn(draft.amount),
    incomeColumn: direction === 'SPLIT_COLUMNS' ? excelColumn(draft.income) : 0,
    expenseColumn: direction === 'SPLIT_COLUMNS' ? excelColumn(draft.expense) : 0,
    paymentColumn: 0, groupColumn: 0, detailColumn: 0 }
  const columns = Object.entries(table).filter(([key]) => key.endsWith('Column') && key !== 'timeColumn')
    .map(([, column]) => column).filter(Boolean)
  if (table.dateColumn <= 0 || table.titleColumn <= 0 || table.timeColumn < 0 || columns.some(column => column < 0)
      || new Set(columns).size !== columns.length || (table.timeColumn && table.timeColumn !== table.dateColumn && columns.includes(table.timeColumn))
      || (direction === 'SPLIT_COLUMNS' ? table.incomeColumn <= 0 || table.expenseColumn <= 0 : table.amountColumn <= 0)
      || (direction === 'TYPE_COLUMN' && table.typeColumn <= 0)) {
    draft.error = '날짜·내용·금액·구분에 쓰이는 서로 다른 열을 A~BL로 입력해 주세요.'
    return
  }
  return retrySheet(draft.sheetName, { table, excludedRows: [] })
}

function clearInspection() {
  inspectionSequence++
  inspection.value = null
  selectedSheets.value = []
  isInspecting.value = false
  inspectionError.value = ''
}

async function inspectSelection() {
  clearInspection()
  const file = selectedFile.value
  if (importMode.value !== 'ai' || !file) return
  const sequence = inspectionSequence
  isInspecting.value = true
  try {
    const result = await inspectLedgerAiExcelImport(file)
    if (sequence !== inspectionSequence) return
    inspection.value = result
    if (result.sheets.length <= result.maxSelectableSheets) selectedSheets.value = result.sheets.map(sheet => sheet.index)
  } catch (error) {
    if (sequence === inspectionSequence) inspectionError.value = error.message
  } finally {
    if (sequence === inspectionSequence) isInspecting.value = false
  }
}

async function handlePreview() {
  if (!selectedFile.value) {
    errorMessage.value = '가져올 엑셀 파일을 먼저 선택해 주세요.'
    return
  }
  if (!canAnalyze.value) return

  isPreviewing.value = true
  clearPreview()
  resetMessages()
  try {
    const response = importMode.value === 'ai' ? await previewLedgerAiExcelImport(selectedFile.value, selectedSheets.value)
      : await previewLedgerExcelImport(selectedFile.value)
    preview.value = response
    previewRows.value = (response.rows ?? []).map(toEditablePreviewRow)
    feedback.value = `미리보기 ${previewRows.value.length}건 · 등록 가능 ${readyCount.value}건`
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isPreviewing.value = false
  }
}

async function handleImport() {
  if (unprocessedCount.value > 0 || isPreviewing.value || isImporting.value) return
  previewRows.value.forEach(refreshPreviewRow)
  const rows = previewRows.value
    .filter((row) => row.selected && row.ready)
    .map((row) => ({
      selected: true,
      sourceSheetName: row.sourceSheetName || null,
      entryDate: row.entryDate,
      entryTime: row.entryTime || null,
      title: String(row.title || '').trim(),
      memo: String(row.memo || '').trim() || null,
      amount: Number(normalizeAmountValue(row.amount)),
      entryType: row.entryType,
      paymentMethodName: String(row.paymentMethodName || '').trim() || null,
      categoryGroupName: String(row.categoryGroupName || '').trim() || null,
      categoryDetailName: String(row.categoryDetailName || '').trim() || null,
      sourceRowNumber: row.sourceRowNumber || null,
      sourceAmountColumn: row.sourceAmountColumn ?? null,
      reviewConfirmed: row.reviewAccepted,
    }))

  if (!rows.length) {
    errorMessage.value = '가져올 거래가 없습니다. 준비 완료된 행을 선택해 주세요.'
    return
  }

  isImporting.value = true
  resetMessages()
  try {
    const result = await commitLedgerExcelImport(rows, preview.value?.analysisJobId)
    clearPreview()
    importResult.value = result
    feedback.value = `가계부에 ${result.importedCount}개 거래를 가져왔습니다.${result.skippedCount ? ` 건너뜀 ${result.skippedCount}건.` : ''}`
    selectedFile.value = null
    if (fileInput.value) fileInput.value.value = ''
    clearInspection()
    emit('imported', result)
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isImporting.value = false
  }
}
</script>

<template>
  <section v-if="hidden" class="panel" role="status">금액 숨김 중에는 가져오기 미리보기를 사용할 수 없습니다.</section>
  <section v-else class="panel ledger-import-panel">
    <div class="panel__header">
      <div>
        <h2>엑셀 가져오기</h2>
        <p>원본 셀에서 거래를 읽고, 열과 범위가 불명확한 표는 AI가 구조를 확인합니다. 미리보기에서 선택한 거래만 등록합니다.</p>
      </div>
      <span class="panel__badge">{{ preview ? `${selectedCount}개 선택` : importModeLabel }}</span>
    </div>

    <div v-if="feedback" class="feedback feedback--success">{{ feedback }}</div>
    <details v-if="importResult?.warnings?.length" class="ledger-import-notes"><summary>건너뛴 행 확인</summary><ul><li v-for="(warning, index) in importResult.warnings" :key="index">{{ warning }}</li></ul></details>
    <div v-if="errorMessage" class="feedback feedback--error">{{ errorMessage }}</div>
    <div class="ledger-import-notes">
      <p>CSV 파일은 바로 가져올 수 없습니다. ZIP으로 받았다면 압축을 먼저 풀고, Excel 등에서 CSV를 연 뒤 <strong>Excel 통합 문서(.xlsx)</strong>로 저장해 주세요.</p>
      <p v-if="importMode === 'standard'">정형 가져오기는 <strong>거래일 · 거래내용 · 금액</strong> 열이 있는 표를 사용하세요. 금액은 양수로 적고, 수입은 <strong>구분</strong> 열에 ‘수입’이라고 표시하세요. 구분이 없으면 지출로 읽습니다.</p>
      <p v-else>최대 20MB, 선택 시트 24개, 빈 행 제외 2,000행·64열을 지원합니다. 원본 날짜와 금액은 AI로 보내지 않습니다.</p>
    </div>

    <div class="ledger-import-summary">
      <button type="button" class="button" :class="importMode === 'ai' ? 'button--primary' : 'button--secondary'" :aria-pressed="importMode === 'ai'" :disabled="isPreviewing || isImporting" @click="changeImportMode('ai')">
        AI로 엑셀 데이터 가져오기
      </button>
      <button type="button" class="button" :class="importMode === 'standard' ? 'button--primary' : 'button--secondary'" :aria-pressed="importMode === 'standard'" :disabled="isPreviewing || isImporting" @click="changeImportMode('standard')">
        기존 Excel 가져오기
      </button>
      <span class="chip chip--neutral">{{ importMode === 'ai' ? '선택한 시트의 열 이름과 셀 유형만 AI에 보냅니다.' : '정형 양식만 읽으며 AI 서버를 사용하지 않습니다.' }}</span>
    </div>

    <div class="ledger-import-toolbar">
      <label class="field field--full">
        <span class="field__label">엑셀 파일</span>
        <input ref="fileInput" type="file" accept=".xlsx,.xls" :disabled="isPreviewing || isImporting" @change="handleFileChange" />
      </label>
      <div class="ledger-import-toolbar__actions">
        <button class="button button--secondary" :disabled="!canAnalyze" @click="handlePreview">
          {{ isPreviewing ? '분석 중…' : (importMode === 'standard' ? '미리보기' : inspection?.aiAvailable === false ? '원본 분석하기' : 'AI 분석하기') }}
        </button>
        <button class="button button--primary" :disabled="isPreviewing || isImporting || !selectedCount || unprocessedCount > 0" @click="handleImport">
          {{ isImporting ? '가져오는 중...' : '선택 행 가져오기' }}
        </button>
        <button class="button button--ghost" :disabled="isPreviewing || isImporting" @click="resetPreview">초기화</button>
      </div>
    </div>

    <p v-if="isInspecting" role="status">분석할 시트를 확인하는 중…</p>
    <p v-if="inspectionError" role="alert">{{ inspectionError }}</p>
    <fieldset v-if="inspection" class="ledger-import-sheet-picker" :disabled="isPreviewing || isImporting">
      <legend>분석할 시트 · {{ selectedSheets.length }}개 선택</legend>
      <p v-if="!inspection.aiAvailable" role="alert">엑셀 AI 서버가 연결되지 않았습니다. 원본에서 읽을 수 있는 행은 분석하고, 나머지는 열을 직접 지정할 수 있습니다.</p>
      <p v-if="!inspection.sheets.length">분석할 수 있는 표시 시트가 없습니다.</p>
      <p v-if="inspection.hiddenSheetCount">숨긴 시트 {{ inspection.hiddenSheetCount }}개는 분석에서 제외됩니다.</p>
      <p v-if="inspection.sheets.length > inspection.maxSelectableSheets">한 번에 최대 {{ inspection.maxSelectableSheets }}개 시트를 선택할 수 있습니다.</p>
      <label v-for="sheet in inspection.sheets" :key="sheet.index">
        <input type="checkbox" v-model="selectedSheets" :value="sheet.index" :disabled="selectedSheets.length >= inspection.maxSelectableSheets && !selectedSheets.includes(sheet.index)" @change="clearPreview" /> {{ sheet.name }}
      </label>
    </fieldset>

    <div class="ledger-import-summary">
      <span class="chip chip--neutral">지원 형식 .xlsx / .xls</span>
      <span class="chip chip--neutral">{{ importModeLabel }}</span>
      <span v-if="preview" class="chip chip--neutral">시트 {{ preview.sheetName }}</span>
      <span v-if="preview" class="chip chip--neutral">헤더 행 {{ preview.headerRowNumber }}행</span>
      <span v-if="preview" class="chip chip--neutral">준비 완료 {{ readyCount }}건</span>
      <span v-if="previewRows.length > readyCount" class="chip chip--neutral">확인 필요 {{ previewRows.length - readyCount }}건</span>
    </div>

    <div v-if="preview?.notes?.length || preview?.sourceFingerprint" class="ledger-import-notes">
      <p v-for="note in preview.notes || []" :key="note">{{ note }}</p>
      <p v-if="preview.sourceFingerprint">같은 원본 파일에서 이미 등록한 행은 건너뜁니다. 다시 저장하거나 수정한 파일은 기존 내역과 대조해 주세요.</p>
    </div>

    <section v-if="coverage.length" class="ledger-import-coverage" aria-label="시트별 분석 결과">
      <h3>시트별 분석 결과</h3>
      <p v-if="unprocessedCount" role="alert">미처리 행 {{ unprocessedCount }}개가 있어 등록할 수 없습니다. {{ inspection?.aiAvailable === false ? '원본 행을 확인하고 열을 직접 지정해 주세요.' : '원본 행을 확인하고 미처리 범위를 다시 분석하거나 열을 직접 지정해 주세요.' }}</p>
      <details v-for="sheet in coverage" :key="sheet.sheetName" :open="sheet.unprocessedRowNumbers.length > 0">
        <summary><strong>{{ sheet.sheetName }}</strong> · 읽은 행 {{ sheet.inputRowCount }} · 거래가 있는 행 {{ sheet.candidateRowCount }} · 제외 {{ sheet.excludedRowNumbers.length }} · 미처리 {{ sheet.unprocessedRowNumbers.length }}</summary>
        <p v-if="sheet.unprocessedRowNumbers.length">미처리 원본 행: {{ rowRanges(sheet.unprocessedRowNumbers) }}</p>
        <p v-if="sheet.excludedRowNumbers.length">제목·열 이름·합계·빈 양식으로 분류한 원본 행: {{ rowRanges(sheet.excludedRowNumbers) }}</p>
        <p v-if="!sheet.inputRowCount">내용이 있는 행이 없습니다.</p>
        <p v-if="sheet.candidateRowCount">
          금액이 있는 거래 {{ totalsBySheet.get(sheet.sheetName)?.amountCount || 0 }}건
          · 수입 {{ wonText(totalsBySheet.get(sheet.sheetName)?.income) }}
          · 지출 {{ wonText(totalsBySheet.get(sheet.sheetName)?.expense) }}
          · 등록 가능 {{ totalsBySheet.get(sheet.sheetName)?.readyCount || 0 }}건
        </p>
        <div v-if="sheet.unprocessedRowNumbers.length && preview.sourceFingerprint && preview.analysisJobId && inspection" class="ledger-import-pagination">
          <button class="button button--secondary" type="button" :disabled="!canRetryWithAi" @click="retrySheet(sheet.sheetName)">미처리 범위 다시 분석</button>
          <button class="button button--secondary" type="button" :disabled="!canReviewMissing" @click="openManual(sheet)">열 직접 지정 / 제외</button>
        </div>
      </details>
      <form v-if="manual" class="ledger-import-manual" @submit.prevent="submitManual">
        <fieldset :disabled="!canReviewMissing">
          <legend>{{ manual.sheetName }} · 미처리 행 직접 확인</legend>
          <p>엑셀의 원본 행 번호와 위쪽 열 글자를 확인해 입력하세요. 이미 처리한 행은 바뀌지 않습니다.</p>
          <div class="ledger-import-manual__grid">
            <label>처리 방식 <select v-model="manual.mode" aria-label="처리 방식"><option value="map">열 직접 지정</option><option value="exclude">거래가 아닌 행 제외</option></select></label>
            <label>시작 행 <input v-model.number="manual.first" type="number" min="1" required /></label>
            <label>끝 행 <input v-model.number="manual.last" type="number" min="1" required /></label>
            <template v-if="manual.mode === 'map'">
              <label>거래일 열 <input v-model.trim="manual.date" maxlength="2" placeholder="A" required /></label>
              <label>거래내용 열 <input v-model.trim="manual.title" maxlength="2" placeholder="B" required /></label>
              <label>수입·지출 구분 <select v-model="manual.direction" aria-label="수입·지출 구분">
                <option value="TYPE_COLUMN">구분 열이 따로 있음</option><option value="SPLIT_COLUMNS">입금·출금 금액 열이 따로 있음</option>
                <option value="NEGATIVE_EXPENSE">음수 지출 · 양수 수입</option><option value="NEGATIVE_INCOME">음수 수입 · 양수 지출</option>
                <option value="EXPENSE">모두 지출</option><option value="INCOME">모두 수입</option>
              </select></label>
              <template v-if="manual.direction === 'SPLIT_COLUMNS'">
                <label>입금 금액 열 <input v-model.trim="manual.income" maxlength="2" required /></label>
                <label>출금 금액 열 <input v-model.trim="manual.expense" maxlength="2" required /></label>
              </template>
              <label v-else>금액 열 <input v-model.trim="manual.amount" maxlength="2" required /></label>
              <label v-if="manual.direction === 'TYPE_COLUMN'">구분 열 <input v-model.trim="manual.type" maxlength="2" required /></label>
              <label>시각 열 (선택) <input v-model.trim="manual.clock" maxlength="2" /></label>
              <label>메모 열 (선택) <input v-model.trim="manual.memo" maxlength="2" /></label>
            </template>
            <label v-else><input v-model="manual.confirmExclude" type="checkbox" /> 이 범위의 미처리 행이 거래가 아닌 것을 확인했습니다.</label>
          </div>
          <p v-if="manual.error" role="alert">{{ manual.error }}</p>
          <div class="ledger-import-pagination"><button type="submit" class="button button--primary">원본에 적용</button><button type="button" class="button button--secondary" @click="manual = null">닫기</button></div>
        </fieldset>
      </form>
      <label v-if="coverage.length > 1 && previewRows.length" class="field">
        <span class="field__label">미리보기 시트</span>
        <select v-model="sheetFilter" aria-label="미리보기 시트"><option value="">모든 시트</option><option v-for="sheet in coverage" :key="sheet.sheetName" :value="sheet.sheetName">{{ sheet.sheetName }}</option></select>
      </label>
    </section>

    <div v-if="visibleRows.length" class="sheet-table-wrap ledger-import-table-wrap" tabindex="0" aria-label="엑셀 거래 미리보기">
      <table class="sheet-table ledger-import-table ledger-import-table--editable">
        <thead>
          <tr>
            <th>선택</th>
            <th>원본 행</th>
            <th>시트</th>
            <th>거래일</th>
            <th>시각</th>
            <th>구분</th>
            <th>내용</th>
            <th>금액</th>
            <th>결제수단</th>
            <th>대분류</th>
            <th>소분류</th>
            <th>메모</th>
            <th>상태</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in visibleRows" :key="`editable-${row.previewIndex}-${row.sourceRowNumber}`" :class="{ 'is-disabled': !row.ready }">
            <td>
              <input v-model="row.selected" type="checkbox" :disabled="!row.ready || isImporting" />
            </td>
            <td>{{ row.sourceRowNumber || '-' }}<span v-if="row.sourceAmountColumn"> · {{ columnLabel(row.sourceAmountColumn) }}열</span></td>
            <td>{{ row.sourceSheetName || '-' }}</td>
            <td>
              <input
                v-model="row.entryDate"
                class="sheet-table__input ledger-import-table__date"
                type="date"
                :disabled="isImporting"
                @change="refreshPreviewRow(row)"
              />
            </td>
            <td>
              <input
                v-model="row.entryTime"
                class="sheet-table__input ledger-import-table__time"
                type="time"
                :disabled="isImporting"
              />
            </td>
            <td>
              <select
                v-model="row.entryType"
                class="sheet-table__select-input ledger-import-table__type"
                :disabled="isImporting"
                @change="refreshPreviewRow(row)"
              >
                <option value="" disabled>구분 선택</option>
                <option value="EXPENSE">지출</option>
                <option value="INCOME">수입</option>
              </select>
            </td>
            <td class="sheet-table__title">
              <input
                v-model="row.title"
                class="sheet-table__input ledger-import-table__title"
                type="text"
                placeholder="내용 입력"
                :disabled="isImporting"
                @input="refreshPreviewRow(row)"
              />
            </td>
            <td>
              <input
                v-model="row.amount"
                class="sheet-table__input ledger-import-table__amount"
                inputmode="decimal"
                :disabled="isImporting"
                @change="refreshPreviewRow(row)"
              />
            </td>
            <td>
              <input
                v-model="row.paymentMethodName"
                class="sheet-table__input ledger-import-table__payment"
                type="text"
                :disabled="isImporting"
              />
            </td>
            <td>
              <input
                v-model="row.categoryGroupName"
                class="sheet-table__input ledger-import-table__category"
                type="text"
                :disabled="isImporting"
              />
            </td>
            <td>
              <input
                v-model="row.categoryDetailName"
                class="sheet-table__input ledger-import-table__category"
                type="text"
                :disabled="isImporting"
              />
            </td>
            <td>
              <input
                v-model="row.memo"
                class="sheet-table__input ledger-import-table__memo"
                type="text"
                :disabled="isImporting"
              />
            </td>
            <td>
              <span v-if="row.ready" class="chip chip--neutral">준비 완료</span>
              <span v-else class="chip chip--warning">{{ row.issues?.join(', ') || '확인 필요' }}</span>
              <label v-if="row.sourceIssues.length" class="ledger-import-review">
                <input v-model="row.reviewAccepted" type="checkbox" :disabled="isImporting" @change="refreshPreviewRow(row)" /> 원본 대조 확인
              </label>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="pageCount > 1" class="ledger-import-pagination" aria-label="미리보기 페이지">
      <button type="button" class="button button--secondary" :disabled="page === 1" @click="page--">이전</button>
      <span aria-live="polite">{{ page }} / {{ pageCount }} 페이지</span>
      <button type="button" class="button button--secondary" :disabled="page === pageCount" @click="page++">다음</button>
    </div>
    <p v-if="!visibleRows.length" class="panel__empty">{{ preview ? '이 시트에 표시할 거래 후보가 없습니다.' : '엑셀 파일을 올리고 미리보기를 실행해 주세요.' }}</p>
  </section>
</template>

<style scoped>
.ledger-import-panel, .ledger-import-table-wrap { min-width: 0; }
.ledger-import-table-wrap { max-height: min(62dvh, 42rem); }
.ledger-import-table th { position: sticky; top: 0; z-index: 1; }
.ledger-import-table td:last-child { min-width: 12rem; white-space: normal; }
.ledger-import-table td:last-child .chip { white-space: normal; }
.ledger-import-coverage { display: grid; gap: .5rem; padding: .75rem; border: 1px solid var(--line); }
.ledger-import-coverage :is(h3, p) { margin: 0; }
.ledger-import-coverage summary { cursor: pointer; }
.ledger-import-coverage details p { margin: .35rem .65rem; overflow-wrap: anywhere; }
.ledger-import-coverage .field { max-width: 24rem; }
.ledger-import-review { display: block; margin-top: .35rem; }
.ledger-import-pagination { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.ledger-import-sheet-picker { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem; min-width: 0; }
.ledger-import-sheet-picker p { width: 100%; margin: 0; }
.ledger-import-sheet-picker label { display: inline-flex; align-items: center; gap: .3rem; min-height: 2.5rem; overflow-wrap: anywhere; }
.ledger-import-manual fieldset { padding: .65rem; min-width: 0; }
.ledger-import-manual__grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr)); gap: .5rem; margin: .6rem 0; }
.ledger-import-manual__grid label { display: flex; flex-direction: column; gap: .25rem; min-width: 0; }
.ledger-import-manual :is(input:not([type='checkbox']), select) { width: 100%; min-width: 0; }
</style>
