package com.playdata.calen.calendar;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface CalendarDiaryRepository extends JpaRepository<CalendarDiary, Long> {
    Optional<CalendarDiary> findByOwnerIdAndDate(Long ownerId, LocalDate date);
    @Query("select d.date from CalendarDiary d where d.owner.id = :owner and d.deleted = false and d.date between :from and :to order by d.date")
    List<LocalDate> dates(@Param("owner") Long owner, @Param("from") LocalDate from, @Param("to") LocalDate to);
}
