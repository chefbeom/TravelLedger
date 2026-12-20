package com.playdata.calen.account.web;

import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.dto.AdminRestoreBackupRequest;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.account.service.AdminDataManagementService;
import com.playdata.calen.account.service.AdminPageAccessService;
import com.playdata.calen.account.service.AdminOpsControlService;
import com.playdata.calen.account.service.AdminService;
import com.playdata.calen.account.service.LoginAuditLogService;
import com.playdata.calen.account.service.RegistrationPolicyService;
import com.playdata.calen.account.service.SupportInquiryService;
import com.playdata.calen.travel.service.TravelLoginMapPreviewService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockMultipartFile;

@ExtendWith(MockitoExtension.class)
class AdminControllerAuditDetailTest {

    @Mock
    private AdminService adminService;

    @Mock
    private AdminDataManagementService adminDataManagementService;

    @Mock
    private AdminPageAccessService adminPageAccessService;

    @Mock
    private AdminOpsControlService adminOpsControlService;

    @Mock
    private SupportInquiryService supportInquiryService;

    @Mock
    private LoginAuditLogService loginAuditLogService;

    @Mock
    private RegistrationPolicyService registrationPolicyService;

    @Mock
    private TravelLoginMapPreviewService travelLoginMapPreviewService;

    @Test
    void restoreAuditDetailUsesBackupBaseFileNameOnly() {
        AdminController controller = controller();
        MockHttpServletRequest request = request();
        AppUserPrincipal principal = principal();

        controller.restoreBackup(
                principal,
                request,
                new AdminRestoreBackupRequest("C:\\ops\\restore\\calen-2026-06-30.sql.gz")
        );

        verify(loginAuditLogService).recordAdminAction(
                eq(1L),
                eq("admin"),
                eq("198.51.100.7"),
                eq("JUnit"),
                eq("DATA_RESTORE:calen-2026-06-30.sql.gz")
        );
    }

    @Test
    void uploadedRestoreAuditDetailUsesUploadedBackupBaseFileNameOnly() throws Exception {
        AdminController controller = controller();
        MockHttpServletRequest request = request();
        AppUserPrincipal principal = principal();
        MockMultipartFile file = new MockMultipartFile(
                "file",
                "/tmp/restore/uploaded-backup.sql",
                "application/sql",
                "select 1;".getBytes()
        );

        controller.restoreUploadedBackup(principal, request, file);

        verify(loginAuditLogService).recordAdminAction(
                eq(1L),
                eq("admin"),
                eq("198.51.100.7"),
                eq("JUnit"),
                eq("DATA_RESTORE_UPLOAD:uploaded-backup.sql")
        );
    }

    private AdminController controller() {
        return new AdminController(
                adminService,
                adminDataManagementService,
                adminPageAccessService,
                adminOpsControlService,
                supportInquiryService,
                loginAuditLogService,
                registrationPolicyService,
                travelLoginMapPreviewService
        );
    }

    private MockHttpServletRequest request() {
        MockHttpServletRequest request = new MockHttpServletRequest();
        request.setRemoteAddr("198.51.100.7");
        request.addHeader("User-Agent", "JUnit");
        return request;
    }

    private AppUserPrincipal principal() {
        return new AppUserPrincipal(1L, "admin", "admin", "password", AppUserRole.ADMIN, true);
    }

    @Test
    void aiConfigUpdateAuditDetailHasCountsOnly() {
        AdminController controller = controller();
        MockHttpServletRequest request = request();
        org.mockito.Mockito.when(adminOpsControlService.updateAiConfig(org.mockito.ArgumentMatchers.any())).thenReturn(3);
        var server = new com.playdata.calen.account.dto.AdminAiConfigUpdateRequest.Server(
                "key-1", "Private Name", "lmstudio", "m", "http://127.0.0.1:1234", "/v1/chat/completions", "/v1/models", null, null, "test-key", false);
        var request2 = new com.playdata.calen.account.dto.AdminAiConfigUpdateRequest(null, java.util.List.of(server, server), null);

        controller.updateAiConfig(principal(), request, request2);

        org.mockito.ArgumentCaptor<String> detail = org.mockito.ArgumentCaptor.forClass(String.class);
        verify(loginAuditLogService).recordAdminAction(eq(1L), eq("admin"), eq("198.51.100.7"), eq("JUnit"), detail.capture());
        org.assertj.core.api.Assertions.assertThat(detail.getValue()).isEqualTo("AI_CONFIG_UPDATE:servers=2,connected=3");
        org.assertj.core.api.Assertions.assertThat(detail.getValue()).doesNotContainIgnoringCase("key").doesNotContain("http").doesNotContain("Private");
    }

    @Test
    void aiProbeAuditDetailHasHostOnly() {
        AdminController controller = controller();
        MockHttpServletRequest request = request();
        var probe = new com.playdata.calen.account.dto.AdminAiProbeRequest("key-1", "openai", "https://ai.example.test:8443/v1?token=abc", "/v1/models", "test-key", null, null);

        controller.probeAiServer(principal(), request, probe);

        verify(loginAuditLogService).recordAdminAction(eq(1L), eq("admin"), eq("198.51.100.7"), eq("JUnit"), eq("AI_PROVIDER_PROBE:host=ai.example.test"));
    }
}
