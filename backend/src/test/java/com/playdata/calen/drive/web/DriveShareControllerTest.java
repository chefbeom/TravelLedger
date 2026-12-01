package com.playdata.calen.drive.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.drive.service.DriveService;
import com.playdata.calen.drive.service.DriveShareService;
import org.junit.jupiter.api.Test;

class DriveShareControllerTest {
    private final DriveShareService service = mock(DriveShareService.class);
    private final DriveShareController controller = new DriveShareController(service);
    private final AppUserPrincipal principal = new AppUserPrincipal(2L, "user", "User", "hash", AppUserRole.ADMIN, true);

    @Test
    void compatibilityLinkIsPrivateAndGated() {
        when(service.getSharedFileDownloadUrl(eq(2L), eq(7L), any())).thenReturn("/api/file/share/shared/7/download");
        var response = controller.getSharedDownloadLink(principal, 7L, null, null, null);
        assertThat(response.getBody().downloadUrl()).isEqualTo("/api/file/share/shared/7/download");
        assertThat(response.getHeaders().getCacheControl()).contains("private", "no-store");
    }

    @Test
    void compatibilityLinkPropagatesAuthorizationFailure() {
        when(service.getSharedFileDownloadUrl(eq(2L), eq(7L), any())).thenThrow(new NotFoundException("Shared file not found."));
        assertThatThrownBy(() -> controller.getSharedDownloadLink(principal, 7L, null, null, null)).isInstanceOf(NotFoundException.class);
    }

    @Test
    void sharedThumbnailIgnoresValidatorsAndUsesNoStoreIncludingEmpty() {
        when(service.loadSharedThumbnail(2L, 7L, 320)).thenReturn(new DriveService.ThumbnailPayload(new byte[] {1}, "image/png", "\"old\"", 1000)).thenReturn(null);
        var response = controller.getSharedThumbnail(principal, 7L);
        assertThat(response.getStatusCode().value()).isEqualTo(200);
        assertThat(response.getHeaders().getCacheControl()).contains("private", "no-store");
        assertThat(response.getHeaders().getETag()).isNull();
        assertThat(response.getHeaders().getFirst("Last-Modified")).isNull();
        var empty = controller.getSharedThumbnail(principal, 7L);
        assertThat(empty.getStatusCode().value()).isEqualTo(204);
        assertThat(empty.getHeaders().getCacheControl()).contains("private", "no-store");
    }

    @Test
    void conditionalThumbnailHttpRequestReturnsFreshBody() throws Exception {
        when(service.loadSharedThumbnail(2L, 7L, 320)).thenReturn(new DriveService.ThumbnailPayload(new byte[] {1}, "image/png", "\"old\"", 1000));
        var authentication = new org.springframework.security.authentication.UsernamePasswordAuthenticationToken(principal, null, principal.getAuthorities());
        org.springframework.security.core.context.SecurityContextHolder.getContext().setAuthentication(authentication);
        try {
            var mvc = org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(controller)
                    .setCustomArgumentResolvers(new org.springframework.security.web.method.annotation.AuthenticationPrincipalArgumentResolver())
                    .build();
            mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get("/api/file/share/shared/7/thumbnail")
                            .header("If-None-Match", "\"old\"")
                            .header("If-Modified-Since", "Thu, 01 Jan 1970 00:00:01 GMT"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().bytes(new byte[] {1}))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().doesNotExist("ETag"))
                    .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.header().doesNotExist("Last-Modified"));
        } finally {
            org.springframework.security.core.context.SecurityContextHolder.clearContext();
        }
    }

    @Test
    void sharedStreamKeepsPreviewAndProtectsResponse() {
        when(service.downloadSharedFile(eq(2L), eq(7L), any())).thenReturn(new DriveService.DriveFilePayload(new byte[] {1}, "image/png", "photo.png", 1));
        var response = controller.downloadSharedFile(principal, 7L, null, null, null);
        assertThat(response.getHeaders().getContentDisposition().getType()).isEqualTo("inline");
        assertThat(response.getHeaders().getCacheControl()).contains("private", "no-store");
        assertThat(response.getHeaders().getFirst("X-Content-Type-Options")).isEqualTo("nosniff");
        assertThat(response.getHeaders().getFirst("Content-Security-Policy")).isEqualTo("sandbox");
    }
}
