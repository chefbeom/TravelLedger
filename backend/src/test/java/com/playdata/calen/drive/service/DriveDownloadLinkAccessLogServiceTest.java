package com.playdata.calen.drive.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.withdrawal.PublicShareAccessGuard;
import com.playdata.calen.drive.domain.DriveDownloadLinkAccessLog;
import com.playdata.calen.drive.repository.DriveDownloadLinkAccessLogRepository;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class DriveDownloadLinkAccessLogServiceTest {

    @Mock
    private DriveDownloadLinkAccessLogRepository driveDownloadLinkAccessLogRepository;
    @Mock private PublicShareAccessGuard ownerGuard;

    private DriveDownloadLinkAccessLogService service() {
        return new DriveDownloadLinkAccessLogService(driveDownloadLinkAccessLogRepository, ownerGuard);
    }

    @Test
    void recordStoresTokenFingerprintWithoutRawToken() {
        when(ownerGuard.canRetainOwnerAudit(1L)).thenReturn(true);
        DriveDownloadLinkAccessLogService service = service();
        String rawToken = "public-token-secret";

        service.record(
                7L,
                11L,
                1L,
                rawToken,
                "success",
                new DriveDownloadLinkAccessLogService.AccessMetadata(
                        "192.0.2.10",
                        "Mozilla/5.0 " + "A".repeat(300)
                )
        );

        ArgumentCaptor<DriveDownloadLinkAccessLog> logCaptor = ArgumentCaptor.forClass(DriveDownloadLinkAccessLog.class);
        verify(driveDownloadLinkAccessLogRepository).save(logCaptor.capture());
        DriveDownloadLinkAccessLog log = logCaptor.getValue();

        assertThat(log.getLinkId()).isEqualTo(7L);
        assertThat(log.getItemId()).isEqualTo(11L);
        assertThat(log.getOwnerId()).isEqualTo(1L);
        assertThat(log.getStatus()).isEqualTo("success");
        assertThat(log.getTokenFingerprint()).hasSize(64);
        assertThat(log.getTokenFingerprint()).doesNotContain(rawToken);
        assertThat(log.getClientAddress()).isEqualTo("192.0.2.10");
        assertThat(log.getUserAgent()).hasSize(255);
    }

    @Test
    void recordDirectShareAccessDoesNotStoreRecipientOrClientIdentifiers() {
        when(ownerGuard.canRetainOwnerAudit(1L)).thenReturn(true);
        DriveDownloadLinkAccessLogService service = service();

        service.recordDirectShareAccess(
                31L,
                11L,
                1L,
                2L,
                "permission_denied",
                new DriveDownloadLinkAccessLogService.AccessMetadata("198.51.100.7", "agent")
        );

        ArgumentCaptor<DriveDownloadLinkAccessLog> logCaptor = ArgumentCaptor.forClass(DriveDownloadLinkAccessLog.class);
        verify(driveDownloadLinkAccessLogRepository).save(logCaptor.capture());
        DriveDownloadLinkAccessLog log = logCaptor.getValue();

        assertThat(log.getLinkId()).isNull();
        assertThat(log.getItemId()).isEqualTo(11L);
        assertThat(log.getOwnerId()).isEqualTo(1L);
        assertThat(log.getStatus()).isEqualTo("shared_permission_denied");
        assertThat(log.getTokenFingerprint()).isEqualTo(DriveDownloadLinkAccessLogService.ANONYMOUS_DIRECT_SHARE_FINGERPRINT);
        assertThat(log.getClientAddress()).isNull();
        assertThat(log.getUserAgent()).isNull();
        assertThat(log.isDirectShareAnonymized()).isTrue();
    }

    @Test
    void listRecentLogsDoesNotExposeTokenFingerprint() {
        DriveDownloadLinkAccessLog log = new DriveDownloadLinkAccessLog();
        log.setId(3L);
        log.setLinkId(7L);
        log.setItemId(11L);
        log.setOwnerId(1L);
        log.setStatus("invalid");
        log.setTokenFingerprint("a".repeat(64));
        log.setClientAddress("192.0.2.10");
        log.setUserAgent("agent");
        when(driveDownloadLinkAccessLogRepository.findTop50ByLinkIdAndOwnerIdOrderByAccessedAtDesc(7L, 1L))
                .thenReturn(List.of(log));

        DriveDownloadLinkAccessLogService service = service();

        var response = service.listRecentLogs(1L, 7L).get(0);

        assertThat(response.linkId()).isEqualTo(7L);
        assertThat(response.status()).isEqualTo("invalid");
        assertThat(response.clientAddress()).isEqualTo("192.0.2.10");
        assertThat(response.toString()).doesNotContain("aaaaaaaa");
    }

    @Test
    void listRecentDirectShareLogsUsesItemOwnerScope() {
        DriveDownloadLinkAccessLog log = new DriveDownloadLinkAccessLog();
        log.setId(4L);
        log.setItemId(11L);
        log.setOwnerId(1L);
        log.setStatus("shared_success");
        log.setTokenFingerprint("b".repeat(64));
        when(driveDownloadLinkAccessLogRepository.findTop50ByItemIdAndOwnerIdAndLinkIdIsNullOrderByAccessedAtDesc(11L, 1L))
                .thenReturn(List.of(log));

        DriveDownloadLinkAccessLogService service = service();

        var response = service.listRecentDirectShareLogs(1L, 11L).get(0);

        assertThat(response.linkId()).isNull();
        assertThat(response.itemId()).isEqualTo(11L);
        assertThat(response.status()).isEqualTo("shared_success");
    }

    @Test
    void lateAuditAfterWithdrawalDoesNotRestoreOwnerOrClientIdentifiers() {
        service().record(7L, 11L, 1L, "secret", "success",
                new DriveDownloadLinkAccessLogService.AccessMetadata("192.0.2.10", "agent"));
        var captor = ArgumentCaptor.forClass(DriveDownloadLinkAccessLog.class);
        verify(driveDownloadLinkAccessLogRepository).save(captor.capture());
        var row = captor.getValue();
        assertThat(row.getOwnerId()).isNull();
        assertThat(row.getItemId()).isNull();
        assertThat(row.getLinkId()).isNull();
        assertThat(row.getClientAddress()).isNull();
        assertThat(row.getUserAgent()).isNull();
        assertThat(row.getTokenFingerprint()).isEqualTo(DriveDownloadLinkAccessLogService.ANONYMOUS_DIRECT_SHARE_FINGERPRINT);
    }
}
