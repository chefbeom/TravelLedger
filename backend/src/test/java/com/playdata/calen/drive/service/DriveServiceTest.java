package com.playdata.calen.drive.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.media.ImageThumbnailService;
import com.playdata.calen.drive.domain.DriveItem;
import com.playdata.calen.drive.domain.DriveItemType;
import com.playdata.calen.drive.domain.DriveItemVersion;
import com.playdata.calen.drive.dto.DriveDtos;
import com.playdata.calen.drive.repository.DriveDownloadLinkRepository;
import com.playdata.calen.drive.repository.DriveItemRepository;
import com.playdata.calen.drive.repository.DriveItemVersionRepository;
import com.playdata.calen.drive.repository.DriveShareRepository;
import com.playdata.calen.travel.service.TravelDriveLinkService;
import com.playdata.calen.travel.service.TravelMediaStorageService;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.data.domain.PageImpl;

@ExtendWith(MockitoExtension.class)
class DriveServiceTest {

    @Mock
    private DriveItemRepository driveItemRepository;

    @Mock
    private DriveItemVersionRepository driveItemVersionRepository;

    @Mock
    private DriveShareRepository driveShareRepository;

    @Mock
    private DriveDownloadLinkRepository driveDownloadLinkRepository;

    @Mock
    private AppUserRepository appUserRepository;

    @Mock
    private DriveStorageService driveStorageService;

    @Mock
    private TravelMediaStorageService travelMediaStorageService;

    @Mock
    private ImageThumbnailService imageThumbnailService;

    @Mock
    private DriveUploadGrantRegistry uploadGrants;

    @Test
    void uploadInitializationRecordsGrantsBeforeReturningUrls() {
        var owner = owner();
        var requests = List.of(DriveDtos.UploadInitRequest.builder().fileOriginName("report.pdf").build());
        var response = DriveDtos.UploadChunkResponse.builder().objectKey("drive/1/file.pdf")
                .finalObjectKey("drive/1/file.pdf").presignedUploadUrl("signed-url").build();
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveStorageService.initUpload(1L, requests)).thenReturn(List.of(response));
        when(driveStorageService.resolveBucket()).thenReturn("drive-bucket");
        assertThat(newService().initializeUpload(1L, requests)).containsExactly(response);
        verify(uploadGrants).recordIssued(1L, "drive-bucket", List.of(response));
    }

    @Test
    void completeUploadRejectsObjectKeyOutsideOwnerScopeBeforeStorageLookup() {
        AppUser owner = owner();
        DriveDtos.UploadCompleteRequest request = DriveDtos.UploadCompleteRequest.builder()
                .fileOriginName("foreign.txt")
                .fileFormat("txt")
                .fileSize(12L)
                .finalObjectKey("drive/2/foreign.txt")
                .build();

        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));

        DriveService service = newService();

        assertThatThrownBy(() -> service.completeUpload(1L, request))
                .isInstanceOf(BadRequestException.class)
                .hasMessage("Upload object key is outside the current user drive scope.");

        verify(driveStorageService, never()).completeUpload(request);
    }

    @Test
    void completeUploadRecordsInitialFileVersionMetadata() {
        AppUser owner = owner();
        DriveDtos.UploadCompleteRequest request = DriveDtos.UploadCompleteRequest.builder()
                .fileOriginName("report.pdf")
                .fileFormat("pdf")
                .fileSize(12L)
                .finalObjectKey("drive/1/report.pdf")
                .build();
        DriveDtos.UploadCompleteResponse completed = DriveDtos.UploadCompleteResponse.builder()
                .fileOriginName("report.pdf")
                .fileSaveName("report-saved.pdf")
                .fileFormat("pdf")
                .finalObjectKey("drive/1/report.pdf")
                .build();

        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveStorageService.completeUpload(request)).thenReturn(completed);
        when(driveItemRepository.findByOwner_IdAndStoragePath(1L, "drive/1/report.pdf")).thenReturn(Optional.empty());
        when(driveStorageService.resolveObjectSize("drive/1/report.pdf")).thenReturn(1200L);
        when(driveStorageService.resolveBucket()).thenReturn("drive-bucket");
        when(driveItemRepository.save(any(DriveItem.class))).thenAnswer(invocation -> {
            DriveItem item = invocation.getArgument(0);
            item.setId(10L);
            return item;
        });
        when(driveItemVersionRepository.countByItem_IdAndOwner_Id(10L, 1L)).thenReturn(0L);

        DriveService service = newService();

        DriveDtos.UploadCompleteResponse response = service.completeUpload(1L, request);

        assertThat(response.fileOriginName()).isEqualTo("report.pdf");
        ArgumentCaptor<DriveItemVersion> versionCaptor = ArgumentCaptor.forClass(DriveItemVersion.class);
        verify(driveItemVersionRepository).save(versionCaptor.capture());
        DriveItemVersion version = versionCaptor.getValue();
        assertThat(version.getItem().getId()).isEqualTo(10L);
        assertThat(version.getOwner().getId()).isEqualTo(1L);
        assertThat(version.getVersionNumber()).isEqualTo(1);
        assertThat(version.getOriginalName()).isEqualTo("report.pdf");
        assertThat(version.getExtension()).isEqualTo("pdf");
        assertThat(version.getStoredName()).isEqualTo("report-saved.pdf");
        assertThat(version.getStoragePath()).isEqualTo("drive/1/report.pdf");
        assertThat(version.getStorageBucket()).isEqualTo("drive-bucket");
        assertThat(version.getItem().getStorageBucket()).isEqualTo("drive-bucket");
        assertThat(version.getContentType()).isEqualTo("application/pdf");
        assertThat(version.getFileSize()).isEqualTo(1200L);
        assertThat(version.getSource()).isEqualTo("UPLOAD");
        assertThat(version.getCreatedAt()).isNotNull();
    }

    @Test
    void abortUploadRejectsAnyBatchContainingARegisteredFile() {
        AppUser owner = owner();
        var request = DriveDtos.UploadAbortRequest.builder()
                .finalObjectKey("drive/1/completed.pdf")
                .chunkObjectKeys(List.of("drive/1/pending.pdf")).build();
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.existsByStoragePathIn(List.of("drive/1/completed.pdf", "drive/1/pending.pdf")))
                .thenReturn(true);
        assertThatThrownBy(() -> newService().abortUpload(1L, request))
                .isInstanceOf(BadRequestException.class).hasMessageContaining("이미 등록된 파일");
        verify(driveStorageService, never()).abortUpload(1L, request);
    }

    @Test
    void abortUploadRejectsAnObjectReferencedByAFileVersion() {
        AppUser owner = owner();
        var request = DriveDtos.UploadAbortRequest.builder().finalObjectKey("drive/1/old.pdf").build();
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemVersionRepository.existsByStoragePathIn(List.of("drive/1/old.pdf"))).thenReturn(true);
        assertThatThrownBy(() -> newService().abortUpload(1L, request))
                .isInstanceOf(BadRequestException.class).hasMessageContaining("이미 등록된 파일");
        verify(driveStorageService, never()).abortUpload(1L, request);
    }
    @Test
    void restoreFileVersionSwapsActiveMetadataAndRecordsRestoreVersion() {
        AppUser owner = owner();
        DriveItem current = item(10L, owner, DriveItemType.FILE, "current.pdf", 100L, 10);
        DriveItemVersion oldVersion = new DriveItemVersion();
        oldVersion.setId(55L);
        oldVersion.setItem(current);
        oldVersion.setOwner(owner);
        oldVersion.setVersionNumber(1);
        oldVersion.setOriginalName("old-report.pdf");
        oldVersion.setExtension("pdf");
        oldVersion.setStoredName("old-report-stored.pdf");
        oldVersion.setStoragePath("drive/1/old-report.pdf");
        oldVersion.setStorageBucket("older-bucket");
        oldVersion.setContentType("application/pdf");
        oldVersion.setFileSize(500L);
        oldVersion.setSource("UPLOAD");
        oldVersion.setCreatedAt(LocalDateTime.of(2026, 6, 1, 9, 0));

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findByIdAndOwner_Id(10L, 1L)).thenReturn(Optional.of(current));
        when(driveItemVersionRepository.findByIdAndItem_IdAndOwner_Id(55L, 10L, 1L)).thenReturn(Optional.of(oldVersion));
        when(driveItemVersionRepository.countByItem_IdAndOwner_Id(10L, 1L)).thenReturn(1L);

        DriveService service = newService();

        DriveDtos.FileItemResponse response = service.restoreFileVersion(1L, 10L, 55L);

        assertThat(response.fileOriginName()).isEqualTo("old-report.pdf");
        assertThat(current.getOriginalName()).isEqualTo("old-report.pdf");
        assertThat(current.getStoredName()).isEqualTo("old-report-stored.pdf");
        assertThat(current.getStoragePath()).isEqualTo("drive/1/old-report.pdf");
        assertThat(current.getStorageBucket()).isEqualTo("older-bucket");
        assertThat(current.getFileSize()).isEqualTo(500L);

        ArgumentCaptor<DriveItemVersion> versionCaptor = ArgumentCaptor.forClass(DriveItemVersion.class);
        verify(driveItemVersionRepository).save(versionCaptor.capture());
        DriveItemVersion restoreVersion = versionCaptor.getValue();
        assertThat(restoreVersion.getItem().getId()).isEqualTo(10L);
        assertThat(restoreVersion.getOwner().getId()).isEqualTo(1L);
        assertThat(restoreVersion.getVersionNumber()).isEqualTo(2);
        assertThat(restoreVersion.getOriginalName()).isEqualTo("old-report.pdf");
        assertThat(restoreVersion.getStoragePath()).isEqualTo("drive/1/old-report.pdf");
        assertThat(restoreVersion.getStorageBucket()).isEqualTo("older-bucket");
        assertThat(restoreVersion.getSource()).isEqualTo("RESTORE");
    }
    @Test
    void listPageKeepsFoldersBeforeFilesWhenSortedByRecent() {
        AppUser owner = owner();
        DriveItem oldFolder = item(2L, owner, DriveItemType.FOLDER, "Project Folder", 0L, 10);
        DriveItem newerFile = item(1L, owner, DriveItemType.FILE, "z-latest.pdf", 200L, 20);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findAll(org.mockito.ArgumentMatchers.<org.springframework.data.jpa.domain.Specification<DriveItem>>any(), org.mockito.ArgumentMatchers.<org.springframework.data.domain.Pageable>any())).thenReturn(new PageImpl<>(List.of(oldFolder, newerFile)));
        when(driveItemRepository.findAvailableExtensionsByOwnerId(1L, DriveItemType.FILE)).thenReturn(List.of("pdf"));

        DriveService service = newService();

        DriveDtos.FileListPageResponse response = service.listPage(
                1L,
                DriveDtos.ListPageRequest.builder()
                        .page(0)
                        .size(20)
                        .sortOption("recent")
                        .build()
        );

        assertThat(response.fileList())
                .extracting(DriveDtos.FileItemResponse::nodeType)
                .containsExactly("FOLDER", "FILE");
        assertThat(response.fileList())
                .extracting(DriveDtos.FileItemResponse::fileOriginName)
                .containsExactly("Project Folder", "z-latest.pdf");
    }

    @Test
    void listPageSortsFoldersByNameBeforeFilesByDefault() {
        AppUser owner = owner();
        DriveItem file = item(1L, owner, DriveItemType.FILE, "alpha.txt", 100L, 10);
        DriveItem zFolder = item(2L, owner, DriveItemType.FOLDER, "Zeta", 0L, 10);
        DriveItem aFolder = item(3L, owner, DriveItemType.FOLDER, "Archive", 0L, 10);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findAll(org.mockito.ArgumentMatchers.<org.springframework.data.jpa.domain.Specification<DriveItem>>any(), org.mockito.ArgumentMatchers.<org.springframework.data.domain.Pageable>any())).thenReturn(new PageImpl<>(List.of(aFolder, zFolder, file)));
        when(driveItemRepository.findAvailableExtensionsByOwnerId(1L, DriveItemType.FILE)).thenReturn(List.of("txt"));

        DriveService service = newService();

        DriveDtos.FileListPageResponse response = service.listPage(
                1L,
                DriveDtos.ListPageRequest.builder()
                        .page(0)
                        .size(20)
                        .build()
        );

        assertThat(response.fileList())
                .extracting(DriveDtos.FileItemResponse::fileOriginName)
                .containsExactly("Archive", "Zeta", "alpha.txt");
    }

    @Test
    void listPageSearchesAcrossDriveAndReturnsFolderPath() {
        AppUser owner = owner();
        DriveItem tripsFolder = item(2L, owner, DriveItemType.FOLDER, "Trips", 0L, 10);
        DriveItem nestedFile = item(3L, owner, DriveItemType.FILE, "tokyo-ticket.pdf", 100L, 20);
        nestedFile.setParent(tripsFolder);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findAll(org.mockito.ArgumentMatchers.<org.springframework.data.jpa.domain.Specification<DriveItem>>any(), org.mockito.ArgumentMatchers.<org.springframework.data.domain.Pageable>any())).thenReturn(new PageImpl<>(List.of(nestedFile)));
        when(driveItemRepository.findAvailableExtensionsByOwnerId(1L, DriveItemType.FILE)).thenReturn(List.of("pdf"));

        DriveService service = newService();

        DriveDtos.FileListPageResponse response = service.listPage(
                1L,
                DriveDtos.ListPageRequest.builder()
                        .page(0)
                        .size(20)
                        .searchQuery("ticket")
                        .build()
        );

        assertThat(response.breadcrumbs()).isEmpty();
        assertThat(response.fileList())
                .extracting(DriveDtos.FileItemResponse::fileOriginName)
                .containsExactly("tokyo-ticket.pdf");
        assertThat(response.fileList().get(0).folderPath()).isEqualTo("내 드라이브 / Trips");
    }

    @Test
    void listPageCapsRequestedPageSizeAndUsesRepositoryPaging() {
        AppUser owner = owner();
        DriveItem file = item(1L, owner, DriveItemType.FILE, "report.pdf", 100L, 10);
        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findAll(org.mockito.ArgumentMatchers.<org.springframework.data.jpa.domain.Specification<DriveItem>>any(), org.mockito.ArgumentMatchers.<org.springframework.data.domain.Pageable>any())).thenReturn(new PageImpl<>(List.of(file)));
        when(driveItemRepository.findAvailableExtensionsByOwnerId(1L, DriveItemType.FILE)).thenReturn(List.of("pdf"));

        DriveDtos.FileListPageResponse response = newService().listPage(
                1L,
                DriveDtos.ListPageRequest.builder().page(0).size(1000).build()
        );

        ArgumentCaptor<org.springframework.data.domain.Pageable> pageableCaptor =
                ArgumentCaptor.forClass(org.springframework.data.domain.Pageable.class);
        verify(driveItemRepository).findAll(org.mockito.ArgumentMatchers.<org.springframework.data.jpa.domain.Specification<DriveItem>>any(), pageableCaptor.capture());
        assertThat(pageableCaptor.getValue().getPageSize()).isEqualTo(100);
        assertThat(response.currentSize()).isEqualTo(100);
    }
    @Test
    void renameRejectsFileInsideLockedFolder() {
        AppUser owner = owner();
        DriveItem lockedFolder = item(2L, owner, DriveItemType.FOLDER, "Private", 0L, 10);
        lockedFolder.setLockedFile(true);
        DriveItem file = item(3L, owner, DriveItemType.FILE, "note.txt", 100L, 20);
        file.setParent(lockedFolder);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findByIdAndOwner_Id(3L, 1L)).thenReturn(Optional.of(file));

        DriveService service = newService();

        assertThatThrownBy(() -> service.renameItem(1L, 3L, "renamed.txt"))
                .isInstanceOf(BadRequestException.class)
                .hasMessage("Locked drive items cannot be changed. Unlock the item first.");
        assertThat(file.getOriginalName()).isEqualTo("note.txt");
    }

    @Test
    void moveToTrashRejectsFileInsideLockedFolder() {
        AppUser owner = owner();
        DriveItem lockedFolder = item(2L, owner, DriveItemType.FOLDER, "Private", 0L, 10);
        lockedFolder.setLockedFile(true);
        DriveItem file = item(3L, owner, DriveItemType.FILE, "note.txt", 100L, 20);
        file.setParent(lockedFolder);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findByIdAndOwner_Id(3L, 1L)).thenReturn(Optional.of(file));

        DriveService service = newService();

        assertThatThrownBy(() -> service.moveToTrash(1L, 3L))
                .isInstanceOf(BadRequestException.class)
                .hasMessage("Locked drive items cannot be changed. Unlock the item first.");
        assertThat(file.isTrashed()).isFalse();
    }

    @Test
    void downloadTravelLinkedFileUsesTravelStorage() {
        AppUser owner = owner();
        DriveItem file = item(5L, owner, DriveItemType.FILE, "trip.jpg", 6L, 10);
        file.setStoragePath("travel/1/photo.jpg");
        file.setSourceType(TravelDriveLinkService.SOURCE_TRAVEL_MEDIA);

        when(appUserRepository.findById(1L)).thenReturn(Optional.of(owner));
        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findByIdAndOwner_Id(5L, 1L)).thenReturn(Optional.of(file));
        when(travelMediaStorageService.loadAsResource("travel/1/photo.jpg"))
                .thenReturn(new ByteArrayResource("travel".getBytes(StandardCharsets.UTF_8)));

        DriveService service = newService();

        DriveService.DriveFilePayload payload = service.downloadFile(1L, 5L);

        assertThat(new String(payload.bytes(), StandardCharsets.UTF_8)).isEqualTo("travel");
        verify(driveStorageService, never()).loadObjectBytes(any());
    }

    @Test
    void downloadItemsAsZipKeepsFolderPaths() throws Exception {
        AppUser owner = owner();
        DriveItem folder = item(2L, owner, DriveItemType.FOLDER, "Trips", 0L, 10);
        DriveItem nestedFile = item(3L, owner, DriveItemType.FILE, "tokyo.txt", 100L, 20);
        nestedFile.setParent(folder);
        DriveItem rootFile = item(4L, owner, DriveItemType.FILE, "root.txt", 50L, 30);

        when(appUserRepository.findActiveForPreferenceUpdate(1L)).thenReturn(Optional.of(owner));
        when(driveItemRepository.findByIdAndOwner_Id(2L, 1L)).thenReturn(Optional.of(folder));
        when(driveItemRepository.findByIdAndOwner_Id(4L, 1L)).thenReturn(Optional.of(rootFile));
        when(driveItemRepository.findAllByOwner_IdAndParent_Id(1L, 2L)).thenReturn(List.of(nestedFile));
        when(driveStorageService.openObjectStream("drive/tokyo.txt")).thenReturn(new ByteArrayInputStream("nested".getBytes(StandardCharsets.UTF_8)));
        when(driveStorageService.openObjectStream("drive/root.txt")).thenReturn(new ByteArrayInputStream("root".getBytes(StandardCharsets.UTF_8)));

        DriveService service = newService();

        DriveService.DriveFilePayload payload = service.downloadItemsAsZip(1L, List.of(2L, 4L));

        assertThat(payload.contentType()).isEqualTo("application/zip");
        assertThat(payload.fileName()).isEqualTo("calendrive-selection.zip");
        verify(driveStorageService, never()).openObjectStream(any());
        verify(driveItemRepository, never()).findAllByOwner_Id(any());
        assertThat(readZipEntries(payload.bytes()))
                .containsEntry("Trips/tokyo.txt", "nested")
                .containsEntry("root.txt", "root");
    }

    private DriveService newService() {
        return new DriveService(
                driveItemRepository,
                driveItemVersionRepository,
                driveShareRepository,
                driveDownloadLinkRepository,
                appUserRepository,
                driveStorageService,
                travelMediaStorageService,
                imageThumbnailService,
                uploadGrants,
                org.mockito.Mockito.mock(DriveObjectDeletionQueue.class)
        );
    }

    private AppUser owner() {
        AppUser owner = new AppUser();
        owner.setId(1L);
        owner.setLoginId("drive-user");
        owner.setDisplayName("Drive User");
        owner.setActive(true);
        return owner;
    }

    private DriveItem item(Long id, AppUser owner, DriveItemType type, String name, long size, int modifiedOffsetMinutes) {
        LocalDateTime baseTime = LocalDateTime.of(2026, 6, 1, 12, 0);
        DriveItem item = new DriveItem();
        item.setId(id);
        item.setOwner(owner);
        item.setItemType(type);
        item.setOriginalName(name);
        item.setStoredName(name);
        item.setExtension(type == DriveItemType.FILE ? name.substring(name.lastIndexOf('.') + 1) : "");
        item.setStoragePath(type == DriveItemType.FILE ? "drive/" + name : null);
        item.setFileSize(size);
        item.setUploadedAt(baseTime.plusMinutes(modifiedOffsetMinutes));
        item.setLastModifiedAt(baseTime.plusMinutes(modifiedOffsetMinutes));
        return item;
    }

    private Map<String, String> readZipEntries(byte[] bytes) throws Exception {
        Map<String, String> entries = new LinkedHashMap<>();
        try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            java.util.zip.ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                entries.put(entry.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8));
                zip.closeEntry();
            }
        }
        return entries;
    }
}
