package com.playdata.calen.account.withdrawal;

import com.playdata.calen.common.embedding.EmbeddingProperties;
import java.util.List;
import java.util.Map;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Status of known outbox records only; this cannot prove that historical remote vectors are absent. */
@Service
public class WithdrawalEmbeddingStatus {
    private final JdbcTemplate jdbc;
    private final EmbeddingProperties embedding;

    public WithdrawalEmbeddingStatus(JdbcTemplate jdbc, EmbeddingProperties embedding) {
        this.jdbc = jdbc;
        this.embedding = embedding;
    }

    public Summary forOwner(Long ownerId) {
        if (ownerId == null || ownerId <= 0) return unavailable();
        try {
            List<Map<String, Object>> rows = jdbc.queryForList("""
                    select state, count(*) as job_count,
                           sum(case when applied_revision is null or applied_revision < revision then 1 else 0 end) as unapplied_count
                    from ledger_embedding_sync_jobs where owner_id = ? group by state
                    """, ownerId);
            long pending = 0, processing = 0, failed = 0, synced = 0, stale = 0;
            for (Map<String, Object> row : rows) {
                Object rawState = row.get("state");
                Object rawCount = row.get("job_count");
                Object rawUnapplied = row.get("unapplied_count");
                if (!(rawState instanceof String state) || !(rawCount instanceof Number count)
                        || !(rawUnapplied instanceof Number unapplied)) return unavailable();
                long n = count.longValue(), unsynced = unapplied.longValue();
                if (n < 0 || unsynced < 0 || unsynced > n) return unavailable();
                switch (state) {
                    case "PENDING" -> pending = Math.addExact(pending, n);
                    case "PROCESSING" -> processing = Math.addExact(processing, n);
                    case "FAILED" -> failed = Math.addExact(failed, n);
                    case "SUCCEEDED" -> {
                        synced = Math.addExact(synced, n - unsynced);
                        stale = Math.addExact(stale, unsynced);
                    }
                    default -> { return unavailable(); }
                }
            }
            return new Summary(true, embedding.isEnabled(), pending, processing, failed, synced, stale, false);
        } catch (DataAccessException | ArithmeticException failure) {
            // Schema absence or database failure is not an empty queue.
            return unavailable();
        }
    }

    private Summary unavailable() { return new Summary(false, embedding.isEnabled(), null, null, null, null, null, false); }

    public record Summary(boolean available, boolean workerConfigured, Long pending, Long processing, Long failed,
                          Long synchronizedJobs, Long stale, boolean historicalCoverageVerified) { }
}
