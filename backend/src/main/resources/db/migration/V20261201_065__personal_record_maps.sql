CREATE TABLE personal_record_maps (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    owner_id BIGINT NOT NULL,
    name VARCHAR(100) NOT NULL,
    revision BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT fk_personal_map_owner FOREIGN KEY (owner_id) REFERENCES app_users(id) ON DELETE CASCADE,
    INDEX idx_personal_map_owner (owner_id, id)
);
CREATE TABLE personal_record_map_layers (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    map_id BIGINT NOT NULL,
    layer_order INT NOT NULL,
    layer_type VARCHAR(24) NOT NULL,
    visible BOOLEAN NOT NULL,
    place_id BIGINT NULL,
    collection_id BIGINT NULL,
    travel_plan_id BIGINT NULL,
    route_id BIGINT NULL,
    CONSTRAINT fk_personal_layer_map FOREIGN KEY (map_id) REFERENCES personal_record_maps(id) ON DELETE CASCADE,
    CONSTRAINT fk_personal_layer_place FOREIGN KEY (place_id) REFERENCES record_map_places(id) ON DELETE CASCADE,
    CONSTRAINT fk_personal_layer_collection FOREIGN KEY (collection_id) REFERENCES record_map_collections(id) ON DELETE CASCADE,
    CONSTRAINT fk_personal_layer_plan FOREIGN KEY (travel_plan_id) REFERENCES travel_plans(id) ON DELETE CASCADE,
    CONSTRAINT fk_personal_layer_route FOREIGN KEY (route_id) REFERENCES record_map_routes(id) ON DELETE CASCADE,
    INDEX idx_personal_layer_map_order (map_id, layer_order)
);
