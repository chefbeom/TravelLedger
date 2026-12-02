package com.playdata.calen.ledger.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.ledger.adapter.out.serialization.JacksonPreparedLedgerWorkbookAdapter;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.application.service.AnalyzeLedgerWorkbookService;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewRowResponse;
import com.playdata.calen.ledger.repository.CategoryDetailRepository;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.mock.web.MockMultipartFile;

/** Optional read-only reconciliation with an existing monthly ledger; no source records are printed or committed. */
class MonthlyLedgerWorkbookSourceTest {
    private record Cell(String sheet, int row, int column) {}

    @Test
    @EnabledIfEnvironmentVariable(named = "CALEN_EXCEL_SOURCE_AUDIT", matches = ".+")
    void uploadedWorkbookReconcilesWithItsOriginalAmountCells() throws Exception {
        var file = Path.of(System.getenv("CALEN_EXCEL_SOURCE_AUDIT"));
        var mapper = new ObjectMapper().findAndRegisterModules();
        var useCase = new AnalyzeLedgerWorkbookService(new JacksonPreparedLedgerWorkbookAdapter(mapper),
                payload -> { throw new AssertionError("This workbook must not call an AI provider"); });
        var service = new LedgerAiExcelImportService(mock(AppUserService.class), new LedgerAiAnalysisProperties(), mapper,
                mock(CategoryGroupRepository.class), mock(CategoryDetailRepository.class), mock(PaymentMethodRepository.class), useCase);
        var bytes = Files.readAllBytes(file);
        var result = service.preview(1L, new MockMultipartFile("file", file.getFileName().toString(),
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes));

        Map<Cell, BigDecimal> expected = new HashMap<>();
        Map<Cell, LocalDate> explicitDates = new HashMap<>();
        try (var input = Files.newInputStream(file); var original = WorkbookFactory.create(input)) {
            for (var sheet : original) {
                if (!sheet.getSheetName().matches("[0-9]{1,2}월")) continue;
                for (var row : sheet) {
                    if (row.getRowNum() < 3) continue;
                    for (int column : new int[]{14, 21}) {
                        var title = row.getCell(column - 2);
                        if (title != null && "합계".equals(title.toString().strip())) continue;
                        var cell = row.getCell(column - 1);
                        if (cell == null) continue;
                        var kind = cell.getCellType() == CellType.FORMULA ? cell.getCachedFormulaResultType() : cell.getCellType();
                        if (kind != CellType.NUMERIC || cell.getNumericCellValue() == 0) continue;
                        var position = new Cell(sheet.getSheetName(), row.getRowNum() + 1, column);
                        expected.put(position, BigDecimal.valueOf(cell.getNumericCellValue()).abs().stripTrailingZeros());
                        var date = row.getCell(column - 3);
                        if (date != null && date.getCellType() == CellType.NUMERIC && DateUtil.isCellDateFormatted(date)) {
                            explicitDates.put(position, date.getLocalDateTimeCellValue().toLocalDate());
                        }
                    }
                }
            }
        }
        Map<Cell, BigDecimal> actual = new HashMap<>();
        for (var row : result.rows()) {
            if (row.amount() != null) {
                assertThat(row.entryType()).isEqualTo(EntryType.EXPENSE);
                var position = new Cell(row.sourceSheetName(), row.sourceRowNumber(), row.sourceAmountColumn() == null ? 14 : row.sourceAmountColumn());
                assertThat(actual.put(position, row.amount().stripTrailingZeros()) == null).as("no duplicate amount cells").isTrue();
                if (explicitDates.containsKey(position)) {
                    assertThat(explicitDates.get(position).equals(row.entryDate())).as("typed Excel date preserved").isTrue();
                }
            }
            if (row.ready()) assertThat(row.entryDate()).isNotNull();
        }
        assertThat(expected).isNotEmpty();
        assertThat(actual.size()).isEqualTo(expected.size());
        assertThat(expected.entrySet().stream().filter(entry -> !entry.getValue().equals(actual.get(entry.getKey()))).count())
                .as("original amount cells missing or altered in the preview").isZero();
        assertThat(result.sheetCoverage()).allSatisfy(sheet -> assertThat(sheet.unprocessedRowNumbers()).isEmpty());
        if (file.getFileName().toString().matches("[0-9]{4}\\.xlsx")) {
            int year = Integer.parseInt(file.getFileName().toString().substring(0, 4));
            assertThat(result.rows().stream().allMatch(row -> row.entryDate() == null || row.entryDate().getYear() == year))
                    .as("dates stay in the workbook year").isTrue();
        }
        long ready = result.rows().stream().filter(LedgerExcelPreviewRowResponse::ready).count();
        long missingDates = result.rows().stream().filter(row -> row.amount() != null && row.entryDate() == null).count();
        var total = actual.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add);
        var readyTotal = result.rows().stream().filter(LedgerExcelPreviewRowResponse::ready).map(LedgerExcelPreviewRowResponse::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        System.out.printf("Source reconciliation: sheets=%d amountRows=%d amountSum=%s candidates=%d ready=%d readySum=%s amountRowsWithoutDate=%d%n",
                result.sheetCoverage().size(), actual.size(), total.toPlainString(), result.rows().size(), ready, readyTotal.toPlainString(), missingDates);
    }
}
