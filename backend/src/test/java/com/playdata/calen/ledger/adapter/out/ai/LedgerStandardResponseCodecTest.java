package com.playdata.calen.ledger.adapter.out.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.*;

class LedgerStandardResponseCodecTest {
    private final LedgerAnalysisResponseCodec codec = new LedgerAnalysisResponseCodec(new ObjectMapper(), new LedgerAiAnalysisProperties());

    @Test void parsesEvidenceFindings() {
        var result = codec.parseStandard("{\"ok\":true,\"standardFindings\":[{\"kind\":\"FACT\",\"evidenceIds\":[\"total\"],\"interpretation\":\"지출을 확인하세요\",\"nextAction\":\"\"}]}", "test");
        assertThat(result.standardFindings()).hasSize(1);
        assertThat(result.standardFindings().get(0).evidenceIds()).containsExactly("total");
    }

    @Test void malformedBecomesEmptyButUnsafeIsRejected() {
        assertThat(codec.parseStandard("{\"standardFindings\":{}}", "test").standardFindings()).isEmpty();
        assertThatThrownBy(() -> codec.parseStandard("{\"standardFindings\":{},\"text\":\"api_key=abcdefgh1234\"}", "test"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> codec.parseStandard("{\"ok\":false,\"error\":\"failed\"}", "test"))
                .isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> codec.parseStandard("{\"standardFindings\":{},\"ignored\":\"I deleted the transaction\"}", "test"))
                .isInstanceOf(BadRequestException.class);
        assertThat(codec.parseStandard("not JSON", "test").standardFindings()).isEmpty();
    }

    @Test void legacyWebhookDoesNotSerializeNewNullField() {
        var request = new com.playdata.calen.ledger.domain.model.LedgerAnalysisData.Request(
                "legacy", null, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null, null, null, null, null, null, null, null, null, null);
        assertThat(codec.webhookBody(request)).doesNotContain("standardSnapshot");
    }
}
