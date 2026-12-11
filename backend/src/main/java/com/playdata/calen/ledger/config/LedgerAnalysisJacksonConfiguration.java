package com.playdata.calen.ledger.config;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Request;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisData.ExpenseEntryPayload;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.Dataset;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.DailySpend;
import com.playdata.calen.ledger.domain.model.LedgerAnalysisPreparationData.PriorReview;
import com.playdata.calen.ledger.domain.policy.LedgerDeepAnalysisPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerDeepEvidencePolicy;
import com.playdata.calen.ledger.domain.policy.LedgerStandardBriefPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerSummaryInsightPolicy;
import com.playdata.calen.ledger.domain.policy.StandardAnalysisSnapshot;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Preserve existing wire shapes without making the ledger core depend on JSON. */
@Configuration(proxyBeanMethods = false)
public class LedgerAnalysisJacksonConfiguration {
    public static ObjectWriter webhookWriter(ObjectMapper mapper) {
        return mapper.copy().addMixIn(Request.class, RequestJson.class).writerFor(Request.class);
    }

    @Bean
    public static Jackson2ObjectMapperBuilderCustomizer ledgerAnalysisWireShapes() {
        return builder -> builder
                .mixIn(Request.class, RequestJson.class)
                .mixIn(Dataset.class, DatasetJson.class)
                .mixIn(StandardAnalysisSnapshot.Snapshot.class, SnapshotJson.class)
                .mixIn(StandardAnalysisSnapshot.Highlights.class, OmitNulls.class)
                .mixIn(StandardAnalysisSnapshot.StandardReport.class, ReportJson.class)
                .mixIn(LedgerStandardBriefPolicy.Brief.class, OmitNulls.class)
                .mixIn(StandardAnalysisSnapshot.Finding.class, FindingJson.class)
                .mixIn(LedgerDeepAnalysisPolicy.Context.class, OmitNulls.class)
                .mixIn(LedgerDeepAnalysisPolicy.Previous.class, OmitNulls.class);
    }
    private interface RequestJson {
        @JsonInclude(JsonInclude.Include.NON_NULL) StandardAnalysisSnapshot.Snapshot standardSnapshot();
    }
    private interface DatasetJson {
        @JsonInclude(JsonInclude.Include.NON_EMPTY) java.util.List<DailySpend> historyDays();
        @JsonInclude(JsonInclude.Include.NON_NULL) PriorReview priorReview();
        @JsonInclude(JsonInclude.Include.NON_NULL) java.util.List<ExpenseEntryPayload> annualPriorExpenses();
    }
    private interface ReportJson {
        @JsonInclude(JsonInclude.Include.NON_NULL) StandardAnalysisSnapshot.Highlights highlights();
        @JsonInclude(JsonInclude.Include.NON_NULL) LedgerDeepAnalysisPolicy.Context deepContext();
        @JsonInclude(JsonInclude.Include.NON_NULL) LedgerStandardBriefPolicy.Brief standardBrief();
        @JsonInclude(JsonInclude.Include.NON_NULL) LedgerDeepEvidencePolicy.Appendix transactionAppendix();
        @JsonInclude(JsonInclude.Include.NON_NULL) LedgerSummaryInsightPolicy.Change summaryChange();
    }
    private interface SnapshotJson extends ReportJson {
        @JsonInclude(JsonInclude.Include.NON_NULL) String analysisLevel();
    }
    private interface FindingJson {
        @JsonInclude(JsonInclude.Include.NON_NULL) String horizon();
    }
    @JsonInclude(JsonInclude.Include.NON_NULL)
    private interface OmitNulls {}
}
