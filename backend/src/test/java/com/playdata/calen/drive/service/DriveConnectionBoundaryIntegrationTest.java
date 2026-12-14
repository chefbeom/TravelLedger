package com.playdata.calen.drive.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.*;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.drive.domain.DriveItem;
import com.playdata.calen.drive.repository.DriveDownloadLinkAccessLogRepository;
import com.playdata.calen.drive.repository.DriveItemRepository;
import com.playdata.calen.drive.repository.DriveObjectDeletionRepository;
import com.playdata.calen.ledger.service.LedgerEntryService;
import com.playdata.calen.travel.dto.TravelExchangeRateResponse;
import com.playdata.calen.travel.service.ExchangeRateService;
import com.zaxxer.hikari.HikariDataSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.jdbc.core.JdbcTemplate;

@SpringBootTest(properties = {
        "app.seed.enabled=false", "app.drive.cleanup.poll-delay-ms=3600000",
        "spring.datasource.url=jdbc:h2:mem:drive-connection-boundary;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password=",
        "spring.datasource.hikari.maximum-pool-size=1", "spring.datasource.hikari.minimum-idle=1",
        "spring.datasource.hikari.connection-timeout=1000",
        "spring.jpa.hibernate.ddl-auto=create-drop", "spring.flyway.enabled=false", "app.schema.legacy-updaters.enabled=false"
})
class DriveConnectionBoundaryIntegrationTest {
    @Autowired AppUserRepository users;
    @Autowired DriveItemRepository items;
    @Autowired DriveDownloadLinkAccessLogRepository logs;
    @Autowired DriveObjectDeletionRepository deletions;
    @Autowired DriveObjectDeletionQueue queue;
    @Autowired DriveDownloadLinkService links;
    @Autowired DriveShareService shares;
    @Autowired DriveService drive;
    @Autowired LedgerEntryService ledger;
    @Autowired HikariDataSource pool;
    @Autowired PlatformTransactionManager transactions;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean DriveStorageService storage;
    @MockitoBean ExchangeRateService rates;

    @Test void auditSuccessAndRejectionArePersistedWithOnlyOneConnection() {
        DriveItem file = file();
        Long ownerId = file.getOwner().getId();
        var link = links.createLink(ownerId, file.getId(), null);
        String token = link.downloadUrl().substring(link.downloadUrl().lastIndexOf('/') + 1);

        assertThat(links.downloadByToken(token).fileName()).isEqualTo("receipt.pdf");
        links.revokeLink(ownerId, link.id());
        assertThatThrownBy(() -> links.downloadByToken(token)).isInstanceOf(BadRequestException.class);

        assertThat(logs.findTop50ByLinkIdAndOwnerIdOrderByAccessedAtDesc(link.id(), ownerId))
                .extracting(row -> row.getStatus()).containsExactlyInAnyOrder("success", "revoked");
    }

    @Test void rollbackKeepsTheFileAndCommittedDeletionRetriesOutsideTheTransaction() {
        DriveItem file = file();
        Long ownerId = file.getOwner().getId();
        String key = file.getStoragePath();
        when(storage.resolveBucket()).thenReturn("drive-fixtures");
        when(storage.supportsStorage()).thenReturn(true);

        assertThatThrownBy(() -> new TransactionTemplate(transactions).executeWithoutResult(status -> {
            drive.deletePermanently(ownerId, file.getId());
            throw new IllegalStateException("test rollback");
        })).isInstanceOf(IllegalStateException.class);
        assertThat(items.existsById(file.getId())).isTrue();
        assertThat(deletions.count()).isZero();

        drive.deletePermanently(ownerId, file.getId());
        assertThat(items.existsById(file.getId())).isFalse();
        verify(storage, never()).deleteQueuedObject(anyString(), anyString());

        doAnswer(invocation -> {
            assertNoBorrowedConnection();
            throw new IllegalStateException("temporary storage failure");
        }).doAnswer(invocation -> {
            assertNoBorrowedConnection();
            return null;
        }).when(storage).deleteQueuedObject("drive-fixtures", key);
        queue.drain();
        var retry = deletions.findAll().get(0);
        assertThat(retry.getAttempts()).isEqualTo(1);
        assertThat(retry.getNextAttemptAt()).isAfter(LocalDateTime.now());
        queue.drain();
        verify(storage, times(1)).deleteQueuedObject("drive-fixtures", key);

        // Move the queued attempt into the past without making the test sleep.
        jdbc.update("update drive_object_deletions set next_attempt_at = ? where id = ?", LocalDateTime.now().minusSeconds(1), retry.getId());
        queue.drain();
        verify(storage, times(2)).deleteQueuedObject("drive-fixtures", key);
        assertThat(deletions.count()).isZero();
    }

    @Test void rateProviderIsCalledAfterAccountLookupReturnsItsConnection() {
        Long ownerId = saveOwner().getId();
        LocalDate date = LocalDate.of(2026, 12, 10);
        when(rates.getRateToKrw("USD", date)).thenAnswer(invocation -> {
            assertNoBorrowedConnection();
            return new TravelExchangeRateResponse("USD", new BigDecimal("1430"), date, true, "fixture");
        });
        assertThat(ledger.getExchangeRate(ownerId, "USD", date, null).available()).isTrue();
    }

    @Test void directShareSuccessAndPermissionDenialUseOneConnection() {
        DriveItem file = file();
        AppUser recipient = saveOwner();
        Long ownerId = file.getOwner().getId();
        shares.shareFiles(ownerId, List.of(file.getId()), recipient.getLoginId(), "download");
        assertThat(shares.downloadSharedFile(recipient.getId(), file.getId()).fileName()).isEqualTo("receipt.pdf");
        shares.shareFiles(ownerId, List.of(file.getId()), recipient.getLoginId(), "view");
        assertThatThrownBy(() -> shares.downloadSharedFile(recipient.getId(), file.getId())).isInstanceOf(BadRequestException.class);
        assertThat(logs.findTop50ByItemIdAndOwnerIdAndLinkIdIsNullOrderByAccessedAtDesc(file.getId(), ownerId))
                .extracting(row -> row.getStatus()).containsExactlyInAnyOrder("shared_success", "shared_permission_denied");
    }

    @Test void deletionUsesRecordedBucketAndDoesNotGuessLegacyOrTravelObjects() {
        DriveItem recorded = file();
        recorded.setStorageBucket("original-bucket");
        items.saveAndFlush(recorded);
        drive.deletePermanently(recorded.getOwner().getId(), recorded.getId());
        var job = deletions.findAll().stream().filter(row -> row.getObjectKey().equals(recorded.getStoragePath())).findFirst().orElseThrow();
        assertThat(job.getBucket()).isEqualTo("original-bucket");
        DriveItem unknown = file();
        unknown.setStorageBucket(null);
        items.saveAndFlush(unknown);
        drive.deletePermanently(unknown.getOwner().getId(), unknown.getId());
        assertThat(deletions.findAll()).noneMatch(row -> row.getObjectKey().equals(unknown.getStoragePath()));
        DriveItem external = file();
        external.setSourceType("TRAVEL_MEDIA");
        items.saveAndFlush(external);
        drive.deletePermanently(external.getOwner().getId(), external.getId());
        assertThat(deletions.findAll()).noneMatch(row -> row.getObjectKey().equals(external.getStoragePath()));
        deletions.deleteById(job.getId());
    }

    private void assertNoBorrowedConnection() {
        assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
        assertThat(pool.getHikariPoolMXBean().getActiveConnections()).isZero();
    }

    private AppUser saveOwner() {
        AppUser user = new AppUser();
        user.setLoginId("drive-boundary-" + UUID.randomUUID());
        user.setDisplayName("Drive boundary fixture");
        return users.saveAndFlush(user);
    }

    private DriveItem file() {
        AppUser owner = saveOwner();
        DriveItem file = new DriveItem();
        file.setOwner(owner);
        file.setOriginalName("receipt.pdf");
        file.setStoredName(UUID.randomUUID() + ".pdf");
        file.setStoragePath("drive/" + owner.getId() + "/" + file.getStoredName());
        file.setStorageBucket("drive-fixtures");
        file.setExtension("pdf");
        return items.saveAndFlush(file);
    }
}
