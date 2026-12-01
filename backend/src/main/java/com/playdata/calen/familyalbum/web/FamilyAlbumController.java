package com.playdata.calen.familyalbum.web;

import com.playdata.calen.account.security.AppUserPrincipal;
import com.playdata.calen.familyalbum.dto.FamilyAlbumBootstrapResponse;
import com.playdata.calen.familyalbum.dto.FamilyAlbumCreateRequest;
import com.playdata.calen.familyalbum.dto.FamilyMediaPageResponse;
import com.playdata.calen.familyalbum.dto.FamilyAlbumResponse;
import com.playdata.calen.familyalbum.dto.FamilyCategoryCreateRequest;
import com.playdata.calen.familyalbum.dto.FamilyCategoryResponse;
import com.playdata.calen.familyalbum.dto.FamilyMediaResponse;
import com.playdata.calen.familyalbum.dto.FamilyMediaUploadAbortRequest;
import com.playdata.calen.familyalbum.dto.FamilyMediaUploadCompleteRequest;
import com.playdata.calen.familyalbum.dto.FamilyMediaUploadPrepareRequest;
import com.playdata.calen.familyalbum.dto.FamilyMediaUploadPrepareResponse;
import com.playdata.calen.familyalbum.dto.FamilyUserSearchResponse;
import com.playdata.calen.familyalbum.service.FamilyAlbumService;
import com.playdata.calen.familyalbum.service.FamilyMediaStorageService;
import jakarta.validation.Valid;
import jakarta.servlet.http.HttpServletResponse;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/family-album")
@RequiredArgsConstructor
public class FamilyAlbumController {

    private static final String PRIVATE_NO_STORE = "private, no-store";

    private final FamilyAlbumService familyAlbumService;
    private final FamilyMediaStorageService familyMediaStorageService;

    @GetMapping("/bootstrap")
    public FamilyAlbumBootstrapResponse getBootstrap(@AuthenticationPrincipal AppUserPrincipal currentUser) {
        return familyAlbumService.getBootstrap(currentUser.userId());
    }

    @GetMapping("/categories/{categoryId}/media")
    public FamilyMediaPageResponse getCategoryMediaPage(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long categoryId,
            @RequestParam(name = "page", required = false) Integer page,
            @RequestParam(name = "size", required = false) Integer size
    ) {
        return familyAlbumService.getCategoryMediaPage(currentUser.userId(), categoryId, page, size);
    }

    @GetMapping("/albums/{albumId}/media")
    public FamilyMediaPageResponse getAlbumMediaPage(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long albumId,
            @RequestParam(name = "page", required = false) Integer page,
            @RequestParam(name = "size", required = false) Integer size
    ) {
        return familyAlbumService.getAlbumMediaPage(currentUser.userId(), albumId, page, size);
    }

    @GetMapping("/users/search")
    public List<FamilyUserSearchResponse> searchUsers(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam String q
    ) {
        return familyAlbumService.searchUsers(currentUser.userId(), q);
    }

    @PostMapping("/categories")
    public FamilyCategoryResponse createCategory(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody FamilyCategoryCreateRequest request
    ) {
        return familyAlbumService.createCategory(currentUser.userId(), request);
    }

    @PostMapping(value = "/media", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public List<FamilyMediaResponse> uploadMedia(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam Long categoryId,
            @RequestParam(required = false) String caption,
            @RequestParam("files") List<MultipartFile> files
    ) {
        return familyAlbumService.uploadMedia(currentUser.userId(), categoryId, caption, files);
    }

    @PostMapping("/media/presign")
    public FamilyMediaUploadPrepareResponse prepareMediaUpload(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam Long categoryId,
            @Valid @RequestBody FamilyMediaUploadPrepareRequest request
    ) {
        return familyAlbumService.prepareMediaUpload(currentUser.userId(), categoryId, request);
    }

    @PostMapping("/media/complete")
    public List<FamilyMediaResponse> completeMediaUpload(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam Long categoryId,
            @Valid @RequestBody FamilyMediaUploadCompleteRequest request
    ) {
        return familyAlbumService.completeMediaUpload(currentUser.userId(), categoryId, request);
    }

    @PostMapping("/media/abort")
    public void abortMediaUpload(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @RequestParam Long categoryId,
            @Valid @RequestBody FamilyMediaUploadAbortRequest request
    ) {
        familyAlbumService.abortMediaUpload(currentUser.userId(), categoryId, request);
    }


    @PostMapping("/albums")
    public FamilyAlbumResponse createAlbum(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @Valid @RequestBody FamilyAlbumCreateRequest request
    ) {
        return familyAlbumService.createAlbum(currentUser.userId(), request);
    }

    @GetMapping("/media/{mediaId}/content")
    public ResponseEntity<?> downloadMedia(
            @AuthenticationPrincipal AppUserPrincipal currentUser,
            @PathVariable Long mediaId,
            @RequestParam(name = "thumbnail", defaultValue = "false") boolean thumbnail,
            @RequestParam(name = "w", required = false) Integer width,
            HttpServletResponse response
    ) {
        response.setHeader(HttpHeaders.CACHE_CONTROL, PRIVATE_NO_STORE);
        FamilyAlbumService.MediaDownload download = familyAlbumService.getMediaDownload(currentUser.userId(), mediaId);
        String encodedFileName = URLEncoder.encode(download.fileName(), StandardCharsets.UTF_8).replace("+", "%20");

        if (thumbnail) {
            FamilyMediaStorageService.ThumbnailContent thumbnailContent = familyMediaStorageService.loadThumbnail(
                    download.storagePath(),
                    download.contentType(),
                    width
            );
            if (thumbnailContent == null) {
                return ResponseEntity.notFound().header(HttpHeaders.CACHE_CONTROL, PRIVATE_NO_STORE).build();
            }
            return ResponseEntity.ok()
                    .contentType(MediaType.parseMediaType(thumbnailContent.contentType()))
                    .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(encodedFileName).build().toString())
                    .header(HttpHeaders.CACHE_CONTROL, PRIVATE_NO_STORE)
                    .header("X-Content-Type-Options", "nosniff")
                    .body(thumbnailContent.resource());
        }

        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(download.contentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(encodedFileName).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, PRIVATE_NO_STORE)
                .header("X-Content-Type-Options", "nosniff")
                .body(download.resource());
    }
}
