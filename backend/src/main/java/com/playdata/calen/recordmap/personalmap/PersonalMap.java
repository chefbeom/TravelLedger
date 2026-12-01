package com.playdata.calen.recordmap.personalmap;

import com.playdata.calen.account.domain.AppUser;
import jakarta.persistence.*;
import java.util.ArrayList;
import java.util.List;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;
import org.hibernate.annotations.BatchSize;

@Entity @Table(name = "personal_record_maps") @Getter @Setter
public class PersonalMap {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "owner_id")
    @OnDelete(action = OnDeleteAction.CASCADE) private AppUser owner;
    @Column(nullable = false, length = 100) private String name;
    @Column(nullable = false) private long revision;
    @OneToMany(mappedBy = "map", cascade = CascadeType.ALL, orphanRemoval = true)
    @BatchSize(size = 100)
    @OrderBy("layerOrder ASC, id ASC") private List<PersonalMapLayer> layers = new ArrayList<>();
}
