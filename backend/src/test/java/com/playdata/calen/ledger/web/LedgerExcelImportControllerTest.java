package com.playdata.calen.ledger.web;

import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Direction;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Table;
import com.playdata.calen.ledger.dto.LedgerExcelRetryCorrection;
import com.playdata.calen.ledger.service.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.core.MethodParameter;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.support.WebDataBinderFactory;
import org.springframework.web.context.request.NativeWebRequest;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.method.support.ModelAndViewContainer;

class LedgerExcelImportControllerTest {
    private final LedgerAiExcelImportService importer = mock(LedgerAiExcelImportService.class);
    private final LedgerAiExcelJobService jobs = mock(LedgerAiExcelJobService.class);
    private final MockMultipartFile file = new MockMultipartFile("file", "upload.xlsx", "application/octet-stream", new byte[]{1, 2, 3});

    @Test void browsersCanPostSelectedSheetsAndOptionalManualCorrectionAsMultipart() throws Exception {
        var controller = new LedgerExcelImportController(mock(LedgerExcelImportService.class), importer);
        ReflectionTestUtils.setField(controller, "excelJobs", jobs);
        var mvc = MockMvcBuilders.standaloneSetup(controller).setCustomArgumentResolvers(new HandlerMethodArgumentResolver() {
            @Override public boolean supportsParameter(MethodParameter parameter) { return parameter.getParameterType() == AppUserPrincipal.class; }
            @Override public Object resolveArgument(MethodParameter parameter, ModelAndViewContainer container, NativeWebRequest request, WebDataBinderFactory binder) {
                return new AppUserPrincipal(7L, "fixture", "Fixture", "", AppUserRole.USER, true);
            }
        }).build();
        when(importer.inspect(eq(7L), any())).thenReturn(new LedgerAiExcelImportService.WorkbookInspection(
                List.of(new LedgerAiExcelImportService.SheetOption(0, "1월")), 1, 24, true));
        when(jobs.start(eq(7L), any(), any(), any(), any())).thenReturn(new LedgerAiExcelJobService.JobResponse("job", "PROCESSING", null, null));

        mvc.perform(multipart("/api/entries/imports/excel/preview-ai/inspect").file(file))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sheets[0].name").value("1월"));
        mvc.perform(multipart("/api/entries/imports/excel/preview-ai/jobs").file(file).param("sheets", "0,2"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.jobId").value("job"));
        verify(jobs).start(eq(7L), any(), eq(List.of(0, 2)), isNull(), isNull());

        var correction = new MockMultipartFile("correction", "columns.json", "application/json", """
                {"table":{"firstDataRow":3,"lastDataRow":5,"dateColumn":2,"titleColumn":3,
                 "direction":"SPLIT_COLUMNS","incomeColumn":6,"expenseColumn":5},"excludedRows":[9]}
                """.getBytes(java.nio.charset.StandardCharsets.UTF_8));
        mvc.perform(multipart("/api/entries/imports/excel/preview-ai/jobs").file(file).file(correction)
                        .param("sheets", "2").param("retryOf", "old-job"))
                .andExpect(status().isAccepted());
        verify(jobs).start(eq(7L), any(), eq(List.of(2)), eq("old-job"),
                eq(new LedgerExcelRetryCorrection(new Table(3, 5, 2, 0, 3, 0, 5, 6, 0,
                        Direction.SPLIT_COLUMNS, 0, 0, 0, 0), List.of(9))));
    }
}
