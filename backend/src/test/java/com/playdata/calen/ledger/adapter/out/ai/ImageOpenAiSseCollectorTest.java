package com.playdata.calen.ledger.adapter.out.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.common.exception.BadRequestException;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;

class ImageOpenAiSseCollectorTest {
    private final ObjectMapper json = new ObjectMapper();

    private String collect(String sse) throws IOException {
        byte[] bytes = sse.getBytes(StandardCharsets.UTF_8);
        InputStream fragmented = new FilterInputStream(new ByteArrayInputStream(bytes)) {
            @Override public int read(byte[] buffer, int offset, int length) throws IOException {
                return super.read(buffer, offset, Math.min(1, length));
            }
        };
        return new ImageOpenAiSseCollector(json).collect(fragmented);
    }

    @Test void handlesBomCommentsCrLfAndSplitUtf8() throws Exception {
        String sse = "\uFEFF: hello\r\n\r\n"
                + "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"안녕\"}}]}\r\n\r\n"
                + "data: {\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]}\r\n\r\n"
                + "data: [DONE]\r\n\r\n";
        assertThat(json.readTree(collect(sse)).at("/choices/0/message/content").asText()).isEqualTo("안녕");
    }

    @Test void combinesMultipleDataLinesAndIgnoresUsageChunks() throws Exception {
        String sse = "data: {\"choices\":\n" + "data: [{\"index\":0,\"delta\":{\"content\":\"ok\"}}]}\n\n"
                + "data: {\"choices\":[],\"usage\":{\"total_tokens\":3}}\n\n" + "data: [DONE]\n\n";
        assertThat(json.readTree(collect(sse)).at("/choices/0/message/content").asText()).isEqualTo("ok");
    }

    @Test void rejectsTruncationMissingDoneAndEmptyAnswers() {
        String partial = "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"partial\"},\"finish_reason\":\"length\"}]}\n\n";
        assertThatThrownBy(() -> collect(partial + "data: [DONE]\n\n")).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> collect("data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> collect("data: [DONE]\n\n")).isInstanceOf(BadRequestException.class);
    }

    @Test void rejectsOversizedLineAndProviderErrorWithoutExposingMessage() {
        assertThatThrownBy(() -> collect("data: " + "x".repeat(262_145))).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> collect("data: {\"error\":{\"message\":\"private-fixture\"}}\n\n"))
                .isInstanceOf(BadRequestException.class).hasMessageNotContaining("private-fixture");
    }
}
