package com.playdata.calen.account.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.account.service.AdminPageAccessService;
import com.playdata.calen.account.withdrawal.AccountWithdrawalRequest;
import com.playdata.calen.account.withdrawal.AccountWithdrawalRequestRepository;
import com.playdata.calen.account.withdrawal.IntegrationWithdrawalRetryService;
import com.playdata.calen.account.withdrawal.WithdrawalCleanupTaskRepository;
import com.playdata.calen.account.withdrawal.WithdrawalEmbeddingStatus;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.access.AccessDeniedException;

class IntegrationWithdrawalMonitorEmbeddingTest {
    private final AdminPageAccessService access = mock(AdminPageAccessService.class);
    private final AccountWithdrawalRequestRepository requests = mock(AccountWithdrawalRequestRepository.class);
    private final WithdrawalEmbeddingStatus status = mock(WithdrawalEmbeddingStatus.class);
    private final IntegrationWithdrawalMonitorController controller = new IntegrationWithdrawalMonitorController(
            access, requests, mock(WithdrawalCleanupTaskRepository.class), mock(IntegrationWithdrawalRetryService.class), status);
    private final AppUserPrincipal principal = new AppUserPrincipal(10L, "admin", "admin", "", AppUserRole.ADMIN, true);
    private final MockHttpServletRequest http = new MockHttpServletRequest();

    @Test void verifiedAdministratorSeesOnlyTheSelectedRequestsAggregates() {
        UUID id = UUID.randomUUID();
        var request = new AccountWithdrawalRequest();
        request.setUserId(42L);
        var summary = new WithdrawalEmbeddingStatus.Summary(true, false, 1L, 0L, 0L, 0L, 0L, false);
        when(requests.findById(id.toString())).thenReturn(Optional.of(request));
        when(status.forOwner(42L)).thenReturn(summary);
        var response = controller.embeddingStatus(principal, http, id);
        verify(access).requireVerified(http, 10L);
        verify(status).forOwner(42L);
        assertThat(response.getBody()).isEqualTo(summary);
        assertThat(response.getHeaders().getCacheControl()).contains("no-store");
    }

    @Test void unverifiedAdministratorCannotQueryTheRequestOrOwner() {
        UUID id = UUID.randomUUID();
        doThrow(new AccessDeniedException("test")).when(access).requireVerified(http, 10L);
        assertThatThrownBy(() -> controller.embeddingStatus(principal, http, id)).isInstanceOf(AccessDeniedException.class);
        verify(requests, never()).findById(id.toString());
        verify(status, never()).forOwner(42L);
    }
}
