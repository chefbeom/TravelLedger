package com.playdata.calen.drive.service;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.transaction.support.TransactionTemplate;

/** Keep audit writes independent without suspending a transaction that still owns a DB connection. */
@Component
@Slf4j
class DriveDownloadTransactions {
    private final TransactionOperations transactions;

    @Autowired
    DriveDownloadTransactions(PlatformTransactionManager manager) {
        this(new TransactionTemplate(manager));
    }

    DriveDownloadTransactions(TransactionOperations transactions) {
        this.transactions = transactions;
    }

    <T> T execute(Function<Audit, T> download) {
        Audit audit = new Audit();
        boolean committed = false;
        try {
            T result = transactions.execute(ignored -> download.apply(audit));
            committed = true;
            return result;
        } finally {
            audit.flush(committed);
        }
    }

    static final class Audit {
        private record Entry(String status, Runnable write) {}
        private final List<Entry> entries = new ArrayList<>(1);

        void add(String status, Runnable write) {
            entries.add(new Entry(status, write));
        }

        private void flush(boolean committed) {
            for (Entry entry : entries) {
                if (!committed && "success".equals(entry.status())) continue;
                try {
                    entry.write().run();
                } catch (RuntimeException failure) {
                    log.warn("Drive download audit write failed: status={}, failureType={}",
                            entry.status(), failure.getClass().getSimpleName());
                }
            }
        }
    }
}
