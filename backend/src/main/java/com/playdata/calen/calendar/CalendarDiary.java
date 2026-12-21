package com.playdata.calen.calendar;

import com.playdata.calen.account.domain.AppUser;
import jakarta.persistence.*;
import java.time.LocalDate;
import java.time.LocalDateTime;
import lombok.Getter;
import lombok.Setter;

@Entity
@Table(name = "calendar_diaries", uniqueConstraints = @UniqueConstraint(name = "uk_calendar_diaries_owner_date", columnNames = {"owner_id", "diary_date"}))
@Getter @Setter
public class CalendarDiary {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "owner_id", nullable = false) private AppUser owner;
    @Column(name = "diary_date", nullable = false) private LocalDate date;
    @Column(name = "diary_text", nullable = false, columnDefinition = "TEXT") private String text;
    @Column(name = "links_json", nullable = false, columnDefinition = "TEXT") private String linksJson;
    @Column(name = "pins_json", columnDefinition = "TEXT") private String pinsJson;
    @Column(nullable = false) private boolean deleted;
    @Version @Column(nullable = false) private Long version;
    @Column(name = "updated_at", nullable = false) private LocalDateTime updatedAt;
}
