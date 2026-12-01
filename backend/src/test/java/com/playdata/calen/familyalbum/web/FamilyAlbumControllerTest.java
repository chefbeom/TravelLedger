package com.playdata.calen.familyalbum.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUserRole;
import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.familyalbum.service.FamilyAlbumService;
import com.playdata.calen.familyalbum.service.FamilyMediaStorageService;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.mock.web.MockHttpServletResponse;

class FamilyAlbumControllerTest {

    @Test
    void shouldNotFallbackToOriginalImageWhenThumbnailIsUnavailable() {
        FamilyAlbumService familyAlbumService = mock(FamilyAlbumService.class);
        FamilyMediaStorageService familyMediaStorageService = mock(FamilyMediaStorageService.class);
        FamilyAlbumController controller = new FamilyAlbumController(familyAlbumService, familyMediaStorageService);
        AppUserPrincipal currentUser = new AppUserPrincipal(
                1L,
                "tester",
                "Tester",
                "password",
                AppUserRole.USER,
                true
        );
        FamilyAlbumService.MediaDownload download = new FamilyAlbumService.MediaDownload(
                "family-media/1/2/photo.jpg",
                mock(org.springframework.core.io.Resource.class),
                "photo.jpg",
                "image/jpeg"
        );

        when(familyAlbumService.getMediaDownload(1L, 7L)).thenReturn(download);
        when(familyMediaStorageService.loadThumbnail(download.storagePath(), download.contentType(), 480))
                .thenReturn(null);

        ResponseEntity<?> response = controller.downloadMedia(currentUser, 7L, true, 480, new MockHttpServletResponse());

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(response.getHeaders().getCacheControl()).isEqualTo("private, no-store");
        verify(familyAlbumService).getMediaDownload(1L, 7L);
        verify(familyMediaStorageService).loadThumbnail(download.storagePath(), download.contentType(), 480);
    }

    @Test
    void originalAndThumbnailResponsesAreNeverStoredInSharedOrPrivateCaches() {
        var family = mock(FamilyAlbumService.class);
        var storage = mock(FamilyMediaStorageService.class);
        var controller = new FamilyAlbumController(family, storage);
        var user = new AppUserPrincipal(1L, "tester", "Tester", "password", AppUserRole.USER, true);
        var resource = new ByteArrayResource(new byte[] {1});
        for (String type : new String[] {"image/jpeg", "video/mp4"}) {
            var download = new FamilyAlbumService.MediaDownload("path", resource, "file", type);
            when(family.getMediaDownload(1L, 7L)).thenReturn(download);
            when(storage.loadThumbnail("path", type, 480))
                    .thenReturn(new FamilyMediaStorageService.ThumbnailContent(resource, "image/jpeg"));
            for (boolean thumbnail : new boolean[] {false, true}) {
                var response = controller.downloadMedia(user, 7L, thumbnail, 480, new MockHttpServletResponse());
                assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
                assertThat(response.getHeaders().getCacheControl()).isEqualTo("private, no-store");
                assertThat(response.getBody()).isSameAs(resource);
            }
        }
    }

    @Test
    void failedDownloadRetainsNoStoreHeaderForExceptionHandling() {
        var family = mock(FamilyAlbumService.class);
        var controller = new FamilyAlbumController(family, mock(FamilyMediaStorageService.class));
        var user = new AppUserPrincipal(1L, "tester", "Tester", "password", AppUserRole.USER, true);
        var response = new MockHttpServletResponse();
        when(family.getMediaDownload(1L, 7L)).thenThrow(new NotFoundException("사진 또는 동영상을 찾을 수 없습니다."));

        assertThatThrownBy(() -> controller.downloadMedia(user, 7L, true, 480, response))
                .isInstanceOf(NotFoundException.class);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("private, no-store");
    }
}
