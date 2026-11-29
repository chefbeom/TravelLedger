package com.playdata.calen.account.web;

import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.account.service.AdminPageAccessService;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.account.withdrawal.AccountWithdrawalRequest;
import com.playdata.calen.account.withdrawal.AccountWithdrawalRequestRepository;
import com.playdata.calen.account.withdrawal.WithdrawalEmbeddingStatus;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest(properties = {
        "app.seed.enabled=false", "app.account-withdrawal.internal-workflow-enabled=true",
        "app.account-withdrawal.integration-http-enabled=true",
        "app.security.withdrawal-task-seal-key=test-withdrawal-secret-at-least-32-characters",
        "spring.datasource.url=jdbc:h2:mem:withdrawal-monitor-${random.uuid};MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="
})
@AutoConfigureMockMvc
@ActiveProfiles("withdrawal-integration")
class IntegrationWithdrawalMonitorSecurityTest {
    @Autowired MockMvc mvc;
    @Autowired AppUserService users;
    @Autowired AppUserRepository userRepository;
    @MockBean AdminPageAccessService access;
    @MockBean AccountWithdrawalRequestRepository requests;
    @MockBean WithdrawalEmbeddingStatus embeddingStatus;

    @Test void ordinaryUserIsDeniedWhileAdministratorGetsOnlyAggregateStatus() throws Exception {
        var regular = users.registerUser("wmuser" + UUID.randomUUID().toString().replace("-", ""), "일반", "test-password", "12345678");
        var admin = users.registerUser("wmadmin" + UUID.randomUUID().toString().replace("-", ""), "관리자", "test-password", "12345678");
        admin.setRole(AppUserRole.ADMIN);
        admin = userRepository.saveAndFlush(admin);
        UUID id = UUID.randomUUID();
        var request = new AccountWithdrawalRequest();
        request.setUserId(42L);
        when(requests.findById(id.toString())).thenReturn(Optional.of(request));
        when(embeddingStatus.forOwner(42L)).thenReturn(new WithdrawalEmbeddingStatus.Summary(true, false, 1L, 0L, 0L, 0L, 0L, false));
        String url = "/api/admin/withdrawal-monitor/" + id + "/embedding-status";
        mvc.perform(get(url).with(user(AppUserPrincipal.from(regular)))).andExpect(status().isForbidden());
        mvc.perform(get(url).with(user(AppUserPrincipal.from(admin))))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.pending").value(1)).andExpect(jsonPath("$.historicalCoverageVerified").value(false))
                .andExpect(jsonPath("$.ownerId").doesNotExist());
    }
}
