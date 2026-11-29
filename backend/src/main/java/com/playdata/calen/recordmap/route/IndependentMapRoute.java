package com.playdata.calen.recordmap.route;

import com.playdata.calen.account.domain.AppUser;
import jakarta.persistence.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

@Entity
@Table(name = "record_map_routes", indexes = @Index(name = "idx_record_map_route_owner_id", columnList = "owner_id,id"))
@Getter @Setter
public class IndependentMapRoute {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "owner_id", nullable = false)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private AppUser owner;
    @Column(nullable = false, length = 120) private String title;
    @Column(name = "record_date") private LocalDate recordDate;
    @Column(name = "line_color", nullable = false, length = 7) private String lineColor;
    @Column(length = 500) private String memo;
    @Lob @Column(name = "points_json", nullable = false, columnDefinition = "TEXT") private String pointsJson;
    @Column(name = "created_at", nullable = false) private LocalDateTime createdAt;
    @Column(name = "updated_at", nullable = false) private LocalDateTime updatedAt;
    @PrePersist void create() { createdAt = LocalDateTime.now(); updatedAt = createdAt; }
    @PreUpdate void update() { updatedAt = LocalDateTime.now(); }
}
