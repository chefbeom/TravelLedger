package com.playdata.calen.ledger.repository;

import com.playdata.calen.ledger.domain.LedgerAiAnalysisHistory;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisMode;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisPeriod;
import com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus;
import com.playdata.calen.ledger.domain.LedgerAiComparisonPreset;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

public interface LedgerAiAnalysisHistoryRepository extends JpaRepository<LedgerAiAnalysisHistory, Long> {

    @Query("select h from LedgerAiAnalysisHistory h where h.owner.id = :owner and h.status = :status and h.executionMatchKey = :key and (:since is null or h.createdAt >= :since) order by h.createdAt desc, h.id desc")
    Optional<LedgerAiAnalysisHistory> findByExecutionKey(@Param("owner") Long owner, @Param("status") LedgerAiAnalysisStatus status,
            @Param("key") String key, @Param("since") LocalDateTime since, Limit limit);

    @Query("select h from LedgerAiAnalysisHistory h where h.owner.id = :owner and h.status = :status and h.executionMatchKey is null and h.comparisonPreset = com.playdata.calen.ledger.domain.LedgerAiComparisonPreset.WEEKLY_DIGEST and h.provider = :provider and h.model = :model and h.fromDate = :fromDate and h.toDate = :toDate and h.compareFromDate = :compareFrom and h.compareToDate = :compareTo and (:since is null or h.createdAt >= :since) order by h.createdAt desc, h.id desc")
    Optional<LedgerAiAnalysisHistory> findDigestMatch(@Param("owner") Long owner, @Param("status") LedgerAiAnalysisStatus status,
            @Param("provider") String provider, @Param("model") String model, @Param("fromDate") LocalDate from, @Param("toDate") LocalDate to,
            @Param("compareFrom") LocalDate compareFrom, @Param("compareTo") LocalDate compareTo, @Param("since") LocalDateTime since, Limit limit);

    @org.springframework.data.jpa.repository.EntityGraph(attributePaths = "owner")
    java.util.List<LedgerAiAnalysisHistory> findAllByStatusAndCreatedAtBeforeAndIdGreaterThanOrderByIdAsc(
            LedgerAiAnalysisStatus status, LocalDateTime before, Long afterId, Pageable pageable);

    @Query("""
            select history
            from LedgerAiAnalysisHistory history
            where history.owner.id = :ownerId
              and (:mode is null or history.mode = :mode)
              and (:periodType is null or history.periodType = :periodType)
              and (:createdFrom is null or history.createdAt >= :createdFrom)
              and (:createdToExclusive is null or history.createdAt < :createdToExclusive)
              and (
                    :comparisonOnly is null
                    or (:comparisonOnly = true and history.compareFromDate is not null)
                    or (:comparisonOnly = false and history.compareFromDate is null)
              )
            order by history.createdAt desc, history.id desc
            """)
    Page<LedgerAiAnalysisHistory> searchHistories(
            @Param("ownerId") Long ownerId,
            @Param("mode") LedgerAiAnalysisMode mode,
            @Param("periodType") LedgerAiAnalysisPeriod periodType,
            @Param("createdFrom") LocalDateTime createdFrom,
            @Param("createdToExclusive") LocalDateTime createdToExclusive,
            @Param("comparisonOnly") Boolean comparisonOnly,
            Pageable pageable
    );

    Page<LedgerAiAnalysisHistory> findAllByOwnerIdOrderByCreatedAtDescIdDesc(Long ownerId, Pageable pageable);

    Page<LedgerAiAnalysisHistory> findAllByOwnerIdAndModeOrderByCreatedAtDescIdDesc(
            Long ownerId,
            LedgerAiAnalysisMode mode,
            Pageable pageable
    );

    Page<LedgerAiAnalysisHistory> findAllByOwnerIdAndPeriodTypeOrderByCreatedAtDescIdDesc(
            Long ownerId,
            LedgerAiAnalysisPeriod periodType,
            Pageable pageable
    );

    Page<LedgerAiAnalysisHistory> findAllByOwnerIdAndModeAndPeriodTypeOrderByCreatedAtDescIdDesc(
            Long ownerId,
            LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType,
            Pageable pageable
    );

    Optional<LedgerAiAnalysisHistory> findByIdAndOwnerId(Long id, Long ownerId);

    java.util.List<LedgerAiAnalysisHistory> findTop5ByOwnerIdAndStatusAndPeriodTypeAndToDateLessThanAndExecutionMatchKeyIsNotNullOrderByToDateDescCreatedAtDescIdDesc(
            Long ownerId, LedgerAiAnalysisStatus status, LedgerAiAnalysisPeriod periodType, LocalDate before);

    // A fresh transaction also allows recovery to finalize jobs from a read-only scan.
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update LedgerAiAnalysisHistory history
            set history.requestPayloadJson = :payload, history.version = history.version + 1
            where history.id = :id and history.owner.id = :ownerId
              and history.status = com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus.PROCESSING
            """)
    int saveProcessingPayload(@Param("id") Long id, @Param("ownerId") Long ownerId, @Param("payload") String payload);

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update LedgerAiAnalysisHistory history
            set history.status = com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus.COMPLETED,
                history.version = history.version + 1, history.summary = :summary,
                history.resultJson = :resultJson, history.errorMessage = null
            where history.id = :id and history.owner.id = :ownerId
              and history.status = com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus.PROCESSING
            """)
    int completeProcessing(@Param("id") Long id, @Param("ownerId") Long ownerId,
            @Param("summary") String summary, @Param("resultJson") String resultJson);

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("""
            update LedgerAiAnalysisHistory history
            set history.status = com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus.FAILED,
                history.version = history.version + 1, history.summary = 'AI analysis failed.',
                history.errorMessage = :errorMessage
            where history.id = :id and history.owner.id = :ownerId
              and history.status = com.playdata.calen.ledger.domain.LedgerAiAnalysisStatus.PROCESSING
            """)
    int failProcessing(@Param("id") Long id, @Param("ownerId") Long ownerId, @Param("errorMessage") String errorMessage);

    Optional<LedgerAiAnalysisHistory> findTopByOwnerIdAndModeAndPeriodTypeAndComparisonPresetAndFromDateAndToDateAndCompareFromDateAndCompareToDateOrderByCreatedAtDescIdDesc(
            Long ownerId,
            LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType,
            LedgerAiComparisonPreset comparisonPreset,
            LocalDate fromDate,
            LocalDate toDate,
            LocalDate compareFromDate,
            LocalDate compareToDate
    );

    long countByOwnerId(Long ownerId);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from LedgerAiAnalysisHistory history where history.createdAt < :cutoff")
    int deleteByCreatedAtBefore(@Param("cutoff") LocalDateTime cutoff);

    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from LedgerAiAnalysisHistory history where history.id = :id and history.owner.id = :ownerId")
    int deleteByIdAndOwnerId(@Param("id") Long id, @Param("ownerId") Long ownerId);

    Optional<LedgerAiAnalysisHistory> findTop1ByOwnerIdAndStatusAndModeAndPeriodTypeAndFromDateAndToDateAndCompareFromDateAndCompareToDateOrderByCreatedAtDescIdDesc(
            Long ownerId,
            LedgerAiAnalysisStatus status,
            LedgerAiAnalysisMode mode,
            LedgerAiAnalysisPeriod periodType,
            LocalDate fromDate,
            LocalDate toDate,
            LocalDate compareFromDate,
            LocalDate compareToDate
    );

    @Query("""
            select history
            from LedgerAiAnalysisHistory history
            where history.owner.id = :ownerId
              and history.status = :status
              and history.executionMatchKey is null
              and history.provider = :provider
              and history.model = :model
              and history.mode = :mode
              and history.periodType = :periodType
              and history.fromDate = :fromDate
              and history.toDate = :toDate
              and ((:compareFromDate is null and history.compareFromDate is null) or history.compareFromDate = :compareFromDate)
              and ((:compareToDate is null and history.compareToDate is null) or history.compareToDate = :compareToDate)
              and (:createdAfter is null or history.createdAt >= :createdAfter)
            order by history.createdAt desc, history.id desc
            """)
    Optional<LedgerAiAnalysisHistory> findLatestMatchingProcessingAnalysis(
            @Param("ownerId") Long ownerId,
            @Param("status") LedgerAiAnalysisStatus status,
            @Param("provider") String provider,
            @Param("model") String model,
            @Param("mode") LedgerAiAnalysisMode mode,
            @Param("periodType") LedgerAiAnalysisPeriod periodType,
            @Param("fromDate") LocalDate fromDate,
            @Param("toDate") LocalDate toDate,
            @Param("compareFromDate") LocalDate compareFromDate,
            @Param("compareToDate") LocalDate compareToDate,
            @Param("createdAfter") LocalDateTime createdAfter,
            Limit limit
    );


    @Query("""
            select history
            from LedgerAiAnalysisHistory history
            where history.owner.id = :ownerId
              and history.status = :status
              and history.executionMatchKey is null
              and history.provider = :provider
              and history.model = :model
              and history.mode = :mode
              and history.periodType = :periodType
              and history.fromDate = :fromDate
              and history.toDate = :toDate
              and ((:compareFromDate is null and history.compareFromDate is null) or history.compareFromDate = :compareFromDate)
              and ((:compareToDate is null and history.compareToDate is null) or history.compareToDate = :compareToDate)
              and (:createdAfter is null or history.createdAt >= :createdAfter)
            order by history.createdAt desc, history.id desc
            """)
    Optional<LedgerAiAnalysisHistory> findLatestMatchingCompletedAnalysis(
            @Param("ownerId") Long ownerId,
            @Param("status") LedgerAiAnalysisStatus status,
            @Param("provider") String provider,
            @Param("model") String model,
            @Param("mode") LedgerAiAnalysisMode mode,
            @Param("periodType") LedgerAiAnalysisPeriod periodType,
            @Param("fromDate") LocalDate fromDate,
            @Param("toDate") LocalDate toDate,
            @Param("compareFromDate") LocalDate compareFromDate,
            @Param("compareToDate") LocalDate compareToDate,
            @Param("createdAfter") LocalDateTime createdAfter,
            Limit limit
    );
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query("delete from LedgerAiAnalysisHistory history where history.owner.id = :ownerId")
    int deleteAllByOwnerId(@Param("ownerId") Long ownerId);

    @Modifying
    @Query("delete from LedgerAiAnalysisHistory history where history.owner.id = :ownerId")
    int removeForWithdrawal(@Param("ownerId") Long ownerId);
}
