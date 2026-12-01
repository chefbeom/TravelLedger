package com.playdata.calen.recordmap.personalmap;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.DriverManager;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.datasource.init.ScriptUtils;

class PersonalMapMigrationTest {
    @Test void foreignKeysDeleteReferencesOnly() throws Exception {
        try (var connection = DriverManager.getConnection("jdbc:h2:mem:personal-map-migration;MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
             var sql = connection.createStatement()) {
            for (String table : new String[]{"app_users", "record_map_places", "record_map_collections", "travel_plans", "record_map_routes"}) {
                sql.execute("CREATE TABLE " + table + " (id BIGINT PRIMARY KEY)");
                sql.execute("INSERT INTO " + table + " VALUES (1)");
            }
            ScriptUtils.executeSqlScript(connection, new ClassPathResource("db/migration/V20261201_065__personal_record_maps.sql"));
            sql.execute("INSERT INTO personal_record_maps (id, owner_id, name, revision) VALUES (1, 1, 'one', 0), (2, 1, 'two', 0)");
            String[] columns = {"place_id", "collection_id", "travel_plan_id", "route_id"};
            String[] tables = {"record_map_places", "record_map_collections", "travel_plans", "record_map_routes"};
            for (int i = 0; i < columns.length; i++) {
                sql.execute("INSERT INTO personal_record_map_layers (map_id,layer_order,layer_type,visible," + columns[i] + ") VALUES (1," + i + ",'PLACE',TRUE,1)");
            }
            sql.execute("DELETE FROM personal_record_maps WHERE id=1");
            for (String table : tables) try (var rows = sql.executeQuery("SELECT COUNT(*) FROM " + table)) { rows.next(); assertThat(rows.getInt(1)).isEqualTo(1); }
            for (int i = 0; i < columns.length; i++) {
                sql.execute("INSERT INTO personal_record_map_layers (map_id,layer_order,layer_type,visible," + columns[i] + ") VALUES (2," + i + ",'PLACE',TRUE,1)");
                sql.execute("DELETE FROM " + tables[i] + " WHERE id=1");
                try (var rows = sql.executeQuery("SELECT COUNT(*) FROM personal_record_map_layers")) { rows.next(); assertThat(rows.getInt(1)).isZero(); }
            }
            sql.execute("DELETE FROM app_users WHERE id=1");
            try (var rows = sql.executeQuery("SELECT COUNT(*) FROM personal_record_maps")) { rows.next(); assertThat(rows.getInt(1)).isZero(); }
        }
    }
}
