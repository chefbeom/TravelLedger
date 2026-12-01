package com.playdata.calen.recordmap.personalmap;

import com.playdata.calen.recordmap.domain.PlaceCollection;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.route.IndependentMapRoute;
import com.playdata.calen.travel.domain.TravelPlan;
import jakarta.persistence.*;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

@Entity @Table(name = "personal_record_map_layers") @Getter @Setter
public class PersonalMapLayer {
    public enum Type { PLACE, COLLECTION, TRAVEL_PLAN, INDEPENDENT_ROUTE }
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "map_id")
    @OnDelete(action = OnDeleteAction.CASCADE) private PersonalMap map;
    @Column(name = "layer_order", nullable = false) private int layerOrder;
    @Enumerated(EnumType.STRING) @Column(name = "layer_type", nullable = false, length = 24) private Type type;
    @Column(nullable = false) private boolean visible;
    @ManyToOne(fetch = FetchType.LAZY) @JoinColumn(name = "place_id") @OnDelete(action = OnDeleteAction.CASCADE) private RecordPlace place;
    @ManyToOne(fetch = FetchType.LAZY) @JoinColumn(name = "collection_id") @OnDelete(action = OnDeleteAction.CASCADE) private PlaceCollection collection;
    @ManyToOne(fetch = FetchType.LAZY) @JoinColumn(name = "travel_plan_id") @OnDelete(action = OnDeleteAction.CASCADE) private TravelPlan travelPlan;
    @ManyToOne(fetch = FetchType.LAZY) @JoinColumn(name = "route_id") @OnDelete(action = OnDeleteAction.CASCADE) private IndependentMapRoute route;
}
