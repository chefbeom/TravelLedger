package com.playdata.calen.account.withdrawal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.common.embedding.EmbeddingProperties;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.mockito.Mockito.mock;

class WithdrawalEmbeddingStatusTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final EmbeddingProperties properties = new EmbeddingProperties();
    private final WithdrawalEmbeddingStatus status = new WithdrawalEmbeddingStatus(jdbc, properties);

    @Test void countsOnlyKnownOwnerJobsAndDoesNotClaimHistoricalCoverage() {
        properties.setEnabled(true);
        when(jdbc.queryForList(anyString(), eq(42L))).thenReturn(List.of(
                row("PENDING", 3, 3), row("PROCESSING", 1, 1), row("FAILED", 2, 2), row("SUCCEEDED", 5, 1)));
        var result = status.forOwner(42L);
        assertThat(result.available()).isTrue();
        assertThat(result.workerConfigured()).isTrue();
        assertThat(result.pending()).isEqualTo(3);
        assertThat(result.processing()).isEqualTo(1);
        assertThat(result.failed()).isEqualTo(2);
        assertThat(result.synchronizedJobs()).isEqualTo(4);
        assertThat(result.stale()).isEqualTo(1);
        assertThat(result.historicalCoverageVerified()).isFalse();
        verify(jdbc).queryForList(anyString(), eq(42L));
    }

    @Test void missingSchemaOrOwnerIsNotMistakenForAnEmptyQueue() {
        when(jdbc.queryForList(anyString(), eq(42L))).thenThrow(new DataAccessResourceFailureException("test"));
        var failure = status.forOwner(42L);
        assertThat(failure.available()).isFalse();
        assertThat(failure.pending()).isNull();
        assertThat(failure.historicalCoverageVerified()).isFalse();
        assertThat(status.forOwner(null).available()).isFalse();
        verify(jdbc, never()).queryForList(anyString(), eq((Long) null));
    }

    @Test void emptyQueueAndUnknownStateDoNotProveRemoteDeletion() {
        when(jdbc.queryForList(anyString(), eq(42L))).thenReturn(List.of());
        var empty = status.forOwner(42L);
        assertThat(empty.available()).isTrue();
        assertThat(empty.pending()).isZero();
        assertThat(empty.workerConfigured()).isFalse();
        assertThat(empty.historicalCoverageVerified()).isFalse();
        when(jdbc.queryForList(anyString(), eq(43L))).thenReturn(List.of(row("UNKNOWN", 1, 0)));
        assertThat(status.forOwner(43L).available()).isFalse();
    }

    @Test void realSqlIsScopedToOneOwner() {
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        var actualJdbc = new JdbcTemplate(dataSource);
        actualJdbc.execute("create table ledger_embedding_sync_jobs(owner_id bigint, state varchar(20), revision bigint, applied_revision bigint)");
        actualJdbc.update("insert into ledger_embedding_sync_jobs values (?, ?, ?, ?)", 42, "PENDING", 2, 1);
        actualJdbc.update("insert into ledger_embedding_sync_jobs values (?, ?, ?, ?)", 42, "SUCCEEDED", 4, 4);
        actualJdbc.update("insert into ledger_embedding_sync_jobs values (?, ?, ?, ?)", 43, "FAILED", 1, 0);
        var result = new WithdrawalEmbeddingStatus(actualJdbc, properties).forOwner(42L);
        assertThat(result.available()).isTrue();
        assertThat(result.pending()).isEqualTo(1);
        assertThat(result.synchronizedJobs()).isEqualTo(1);
        assertThat(result.failed()).isZero();
    }

    private Map<String, Object> row(String state, long total, long unapplied) {
        return Map.of("state", state, "job_count", total, "unapplied_count", unapplied);
    }
}
