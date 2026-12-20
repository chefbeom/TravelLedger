package com.playdata.calen.calendar;

import static org.assertj.core.api.Assertions.*;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

class CalendarDiaryMigrationTest {
    @Test void migrationIsAdditiveAndEnforcesOwnerDateUniqueness() {
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:diary-migration;MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        var jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("create table app_users (id bigint primary key)"); jdbc.update("insert into app_users(id) values (1), (2)");
        var migration = new ResourceDatabasePopulator(new ClassPathResource("db/migration/V20261218_069__calendar_diaries.sql"));
        migration.execute(dataSource); migration.execute(dataSource);
        String insert = "insert into calendar_diaries(owner_id,diary_date,diary_text,links_json,version,updated_at) values (?, '2024-03-01', '', '[]', 0, CURRENT_TIMESTAMP)";
        jdbc.update(insert, 1); jdbc.update(insert, 2);
        assertThatThrownBy(() -> jdbc.update(insert, 1)).isInstanceOf(org.springframework.dao.DataIntegrityViolationException.class);
        assertThat(jdbc.queryForObject("select count(*) from app_users", Integer.class)).isEqualTo(2);
    }
}
