package com.playdata.calen.ledger.ocr;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

class LedgerEntryReceiptMigrationTest {

    @Test
    void addsTheReceiptLinkTwiceWithoutTouchingStoredEntries() {
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:entry-receipts-migration;MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        var jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("create table ledger_entries (id bigint primary key, owner_id bigint not null, title varchar(120) not null)");
        jdbc.update("insert into ledger_entries(id, owner_id, title) values (1, 1, 'old')");

        var migration = new ResourceDatabasePopulator(new ClassPathResource("db/migration/V20270102_071__ledger_entry_receipts.sql"));
        migration.execute(dataSource);
        migration.execute(dataSource);

        assertThat(jdbc.queryForMap("select title, receipt_analysis_id from ledger_entries where id = 1"))
                .containsEntry("title", "old").containsEntry("receipt_analysis_id", null);
        // A server that is still on the previous version writes entries without the new column.
        jdbc.update("insert into ledger_entries(id, owner_id, title) values (2, 1, 'previous version')");
        jdbc.update("update ledger_entries set receipt_analysis_id = 7 where id = 2");
        assertThat(jdbc.queryForObject("select receipt_analysis_id from ledger_entries where id = 2", Long.class)).isEqualTo(7L);
    }
}
