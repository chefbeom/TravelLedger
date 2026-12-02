package com.playdata.calen.ledger.adapter.out.ai;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiRequestQueue;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SourceReference;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.SourceRow;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookLayout.Window;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookLayoutPolicy;
import java.net.URI;
import java.time.Duration;
import java.util.Map;
import java.util.List;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Opt-in actual gateway checks. Sends only a synthetic table and uses a dedicated test key. */
@EnabledIfEnvironmentVariable(named = "CALEN_EXCEL_SMOKE_RUN", matches = "1")
class ExcelWorkbookGatewaySmokeTest {
    @ParameterizedTest(name = "Excel gateway route: {0}")
    @ValueSource(strings = {"GPT", "CLAUDE", "GEMINI"})
    void gatewayExtractsTheExpectedSourceRowAndAccountsForTheHeader(String provider) {
        URI gateway = URI.create(required("CALEN_EXCEL_SMOKE_GATEWAY_URL"));
        if (!"https".equalsIgnoreCase(gateway.getScheme()) || gateway.getHost() == null || gateway.getUserInfo() != null
                || gateway.getQuery() != null || gateway.getFragment() != null) {
            throw new IllegalArgumentException("CALEN_EXCEL_SMOKE_GATEWAY_URL must be an HTTPS gateway base URL.");
        }
        var properties = new LedgerAiAnalysisProperties();
        properties.setEnabled(true);
        properties.setAllowedProviderHosts(gateway.getHost());
        properties.setConnectTimeout(Duration.ofSeconds(5));
        properties.setReadTimeout(Duration.ofSeconds(90));
        var excel = properties.getExcel();
        excel.setEnabled(true);
        excel.setProvider("openai");
        excel.setBaseUrl(gateway.toString());
        excel.setChatPath("/v1/chat/completions");
        excel.setModelsPath("/v1/models");
        excel.setApiKey(required("CALEN_EXCEL_SMOKE_GATEWAY_KEY"));
        excel.setModel(required("CALEN_EXCEL_SMOKE_" + provider + "_MODEL"));
        assertThat(properties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT)).isTrue();

        var mapper = new ObjectMapper();
        var adapter = new ExcelWorkbookExtractionHttpAdapter(properties, new LedgerAiRequestQueue(), mapper, new LedgerWorkbookResponseCodec(mapper));
        String shape = """
                {"task":"ledger_excel_layout","contractVersion":3,"firstRow":1,"lastRow":3,"maxColumn":5,
                 "samples":[{"row":1,"cells":["거래일","적요","출금","입금","잔액"]},
                            {"row":2,"cells":["<DATE>","<TEXT>","<POSITIVE_MONEY>","","<POSITIVE_MONEY>"]},
                            {"row":3,"cells":["<DATE>","<TEXT>","","<POSITIVE_MONEY>","<POSITIVE_MONEY>"]}]}
                """;
        var extraction = adapter.forWorkbook().extract(shape);
        var original = new Window("검증", 5, List.of(row(1, "거래일", "적요", "출금", "입금", "잔액"),
                row(2, "2026-01-05", "검증용 지출", "1200", "", "8800"),
                row(3, "2026-01-06", "검증용 수입", "", "700.15", "9500.15")), shape);
        var result = LedgerWorkbookLayoutPolicy.read(original, extraction.layouts());
        assertThat(result.rows()).hasSize(2);
        assertThat(result.rows().get(0).amount().number()).isEqualByComparingTo("1200");
        assertThat(result.rows().get(0).entryType()).isEqualTo("EXPENSE");
        assertThat(result.rows().get(1).amount().number()).isEqualByComparingTo("700.15");
        assertThat(result.rows().get(1).entryType()).isEqualTo("INCOME");
        assertThat(result.excludedRows()).singleElement().satisfies(row -> assertThat(row.reason()).isEqualTo("HEADER"));
    }

    private static SourceRow row(int number, String... cells) {
        return new SourceRow(new SourceReference("row-" + number, "검증", number), List.of(cells), Map.of());
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException("Missing environment variable: " + name);
        return value.trim();
    }
}
