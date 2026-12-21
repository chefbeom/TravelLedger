package com.playdata.calen.calendar.pins;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;

class CalendarDiaryPinsMigrationTest {
    @Test void pinsColumnIsAdditiveAndIdempotent() {
        var dataSource = new DriverManagerDataSource("jdbc:h2:mem:diary-pins-migration;MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        var jdbc = new JdbcTemplate(dataSource);
        jdbc.execute("create table app_users (id bigint primary key)"); jdbc.update("insert into app_users(id) values (1)");
        new ResourceDatabasePopulator(new ClassPathResource("db/migration/V20261218_069__calendar_diaries.sql")).execute(dataSource);
        jdbc.update("insert into calendar_diaries(owner_id,diary_date,diary_text,links_json,version,updated_at) values (1, '2024-03-01', 'old', '[]', 0, CURRENT_TIMESTAMP)");
        var pins = new ResourceDatabasePopulator(new ClassPathResource("db/migration/V20261221_070__calendar_diary_pins.sql"));
        pins.execute(dataSource); pins.execute(dataSource);
        assertThat(jdbc.queryForObject("select pins_json from calendar_diaries where diary_date = '2024-03-01'", String.class)).isNull();
        jdbc.update("insert into calendar_diaries(owner_id,diary_date,diary_text,links_json,pins_json,version,updated_at) values (1, '2024-03-02', '', '[]', null, 0, CURRENT_TIMESTAMP)");
        jdbc.update("update calendar_diaries set pins_json = '[]' where diary_date = '2024-03-02'");
        assertThat(jdbc.queryForObject("select pins_json from calendar_diaries where diary_date = '2024-03-02'", String.class)).isEqualTo("[]");
    }
}
