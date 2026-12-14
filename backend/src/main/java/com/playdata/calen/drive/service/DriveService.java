package com.playdata.calen.drive.service;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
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
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.ArrayDeque;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@Service
@Transactional(readOnly = true)
public class DriveService {

    private static final int DEFAULT_PHOTO_FILE_LIMIT = 1200;
    private static final int MAX_PHOTO_FILE_LIMIT = 5000;
    private static final int DEFAULT_LIST_PAGE_SIZE = 30;
    private static final int MAX_LIST_PAGE_SIZE = 100;

    @Value("${app.drive.download.max-zip-files:2000}")
    private int maxZipFiles = 2000;
    @Value("${app.drive.download.max-zip-bytes:2147483648}")
    private long maxZipBytes = 2L * 1024 * 1024 * 1024;

    private final DriveItemRepository driveItemRepository;
    private final DriveItemVersionRepository driveItemVersionRepository;
    private final DriveShareRepository driveShareRepository;
    private final DriveDownloadLinkRepository driveDownloadLinkRepository;
    private final AppUserRepository appUserRepository;
    private final DriveStorageService driveStorageService;
    private final TravelMediaStorageService travelMediaStorageService;
    private final ImageThumbnailService imageThumbnailService;
    private final DriveUploadGrantRegistry uploadGrants;
    private final DriveObjectDeletionQueue objectDeletions;

    public DriveService(
            DriveItemRepository driveItemRepository,
            DriveItemVersionRepository driveItemVersionRepository,
            DriveShareRepository driveShareRepository,
            DriveDownloadLinkRepository driveDownloadLinkRepository,
            AppUserRepository appUserRepository,
            DriveStorageService driveStorageService,
            TravelMediaStorageService travelMediaStorageService,
            ImageThumbnailService imageThumbnailService,
            DriveUploadGrantRegistry uploadGrants,
            DriveObjectDeletionQueue objectDeletions
    ) {
        this.driveItemRepository = driveItemRepository;
        this.driveItemVersionRepository = driveItemVersionRepository;
        this.driveShareRepository = driveShareRepository;
        this.driveDownloadLinkRepository = driveDownloadLinkRepository;
        this.appUserRepository = appUserRepository;
        this.driveStorageService = driveStorageService;
        this.travelMediaStorageService = travelMediaStorageService;
        this.imageThumbnailService = imageThumbnailService;
        this.uploadGrants = uploadGrants;
        this.objectDeletions = objectDeletions;
    }

    @Transactional
    public List<DriveDtos.UploadChunkResponse> initializeUpload(Long userId, List<DriveDtos.UploadInitRequest> requests) {
        getOwnerForWrite(userId);
        var responses = driveStorageService.initUpload(userId, requests);
        uploadGrants.recordIssued(userId, driveStorageService.resolveBucket(), responses);
        return responses;
    }

    @Transactional
    public DriveDtos.UploadCompleteResponse completeUpload(Long userId, DriveDtos.UploadCompleteRequest request) {
        AppUser owner = getOwnerForWrite(userId);
        ensureUploadObjectKeyOwnedBy(owner.getId(), request);
        DriveDtos.UploadCompleteResponse completed = driveStorageService.completeUpload(request);
        return driveItemRepository.findByOwner_IdAndStoragePath(owner.getId(), completed.finalObjectKey())
                .map(this::toCompleteResponse)
                .orElseGet(() -> saveUploadedItem(owner, request, completed));
    }

    @Transactional
    public DriveDtos.ActionResponse abortUpload(Long userId, DriveDtos.UploadAbortRequest request) {
        getOwnerForWrite(userId);
        List<String> targets = DriveStorageService.abortTargets(request);
        // All keys are checked before any deletion. A completed file or version may
        // also be shared, so an upload cancellation must not remove it.
        driveStorageService.ensureObjectKeysOwnedBy(userId, targets);
        if (!targets.isEmpty() && (driveItemRepository.existsByStoragePathIn(targets)
                || driveItemVersionRepository.existsByStoragePathIn(targets))) {
            throw new BadRequestException("이미 등록된 파일은 업로드 취소로 삭제할 수 없습니다.");
        }
        return driveStorageService.abortUpload(userId, request);
    }

    private void ensureUploadObjectKeyOwnedBy(Long ownerId, DriveDtos.UploadCompleteRequest request) {
        if (request == null || !StringUtils.hasText(request.finalObjectKey())) {
            return;
        }
        String expectedPrefix = "drive/" + ownerId + "/";
        if (!request.finalObjectKey().startsWith(expectedPrefix)) {
            throw new BadRequestException("Upload object key is outside the current user drive scope.");
        }
    }

    public List<DriveDtos.FileItemResponse> list(Long userId) {
        return driveItemRepository.findAllByOwner_IdOrderByLastModifiedAtDesc(getOwner(userId).getId()).stream()
                .filter(item -> !item.isTrashed())
                .filter(item -> item.getParent() == null)
                .sorted(resolveComparator("recent"))
                .map(this::toItemResponse)
                .toList();
    }

    public List<DriveDtos.FolderDestinationResponse> listFolderDestinations(Long userId) {
        AppUser owner = getOwner(userId);
        return driveItemRepository.findAllByOwner_Id(owner.getId()).stream()
                .filter(DriveItem::isFolder)
                .filter(item -> !item.isTrashed())
                .sorted(Comparator.comparing(this::buildFolderPath, String.CASE_INSENSITIVE_ORDER))
                .map(folder -> DriveDtos.FolderDestinationResponse.builder()
                        .id(folder.getId())
                        .fileOriginName(folder.getOriginalName())
                        .parentId(folder.getParent() != null ? folder.getParent().getId() : null)
                        .path(buildFolderPath(folder))
                        .lockedFile(folder.isLockedFile())
                        .systemManaged(folder.isSystemManaged())
                        .sourceType(folder.getSourceType())
                        .sourceReference(folder.getSourceReference())
                        .build())
                .toList();
    }

    public List<DriveDtos.FolderDestinationResponse> listTravelFolderDestinations(Long userId) {
        AppUser owner = getOwner(userId);
        return driveItemRepository.findAllByOwner_Id(owner.getId()).stream()
                .filter(DriveItem::isFolder)
                .filter(item -> !item.isTrashed())
                .filter(DriveItem::isSystemManaged)
                .filter(item -> item.getSourceType() != null && item.getSourceType().startsWith("TRAVEL_"))
                .sorted(Comparator.comparing(this::buildFolderPath, String.CASE_INSENSITIVE_ORDER))
                .map(folder -> DriveDtos.FolderDestinationResponse.builder()
                        .id(folder.getId())
                        .fileOriginName(folder.getOriginalName())
                        .parentId(folder.getParent() != null ? folder.getParent().getId() : null)
                        .path(buildFolderPath(folder))
                        .lockedFile(folder.isLockedFile())
                        .systemManaged(folder.isSystemManaged())
                        .sourceType(folder.getSourceType())
                        .sourceReference(folder.getSourceReference())
                        .build())
                .toList();
    }
    public DriveDtos.FileListPageResponse listPage(Long userId, DriveDtos.ListPageRequest request) {
        AppUser owner = getOwner(userId);
        Long parentId = request != null ? request.parentId() : null;
        int page = Math.max(0, request != null && request.page() != null ? request.page() : 0);
        int size = Math.min(MAX_LIST_PAGE_SIZE, Math.max(1,
                request != null && request.size() != null ? request.size() : DEFAULT_LIST_PAGE_SIZE));
        String searchQuery = request != null ? request.searchQuery() : null;
        String extensionFilter = request != null ? request.extensionFilter() : null;
        String statusFilter = request != null ? request.statusFilter() : null;
        String sortOption = request != null ? request.sortOption() : null;
        boolean hasSearchQuery = StringUtils.hasText(searchQuery);

        Pageable pageable = PageRequest.of(page, size, resolvePageSort(sortOption));
        Page<DriveItem> resultPage = driveItemRepository.findAll(
                buildListSpecification(owner.getId(), parentId, searchQuery, extensionFilter, statusFilter),
                pageable
        );

        return DriveDtos.FileListPageResponse.builder()
                .fileList(resultPage.getContent().stream().map(this::toItemResponse).toList())
                .breadcrumbs(hasSearchQuery ? List.of() : buildBreadcrumbs(resolveParentFolder(owner.getId(), parentId)))
                .availableExtensions(driveItemRepository.findAvailableExtensionsByOwnerId(owner.getId(), DriveItemType.FILE))
                .totalPage(resultPage.getTotalPages())
                .totalCount(resultPage.getTotalElements())
                .currentPage(page)
                .currentSize(size)
                .build();
    }

    public DriveDtos.HomeSummaryResponse getHomeSummary(Long userId) {
        AppUser owner = getOwner(userId);
        DriveItemRepository.HomeAggregate summary = driveItemRepository.aggregateHome(owner.getId());
        List<DriveItem> recent = driveItemRepository.findAllByOwner_IdOrderByLastModifiedAtDescIdDesc(owner.getId(), PageRequest.of(0, 8));
        return DriveDtos.HomeSummaryResponse.builder()
                .driveItemCount(summary == null ? 0L : zeroIfNull(summary.getItemCount()))
                .fileCount(summary == null ? 0L : zeroIfNull(summary.getFileCount()))
                .folderCount(summary == null ? 0L : zeroIfNull(summary.getFolderCount()))
                .sharedCount(summary == null ? 0L : zeroIfNull(summary.getSharedCount()))
                .trashCount(summary == null ? 0L : zeroIfNull(summary.getTrashCount()))
                .usedBytes(summary == null ? 0L : zeroIfNull(summary.getUsedBytes()))
                .recentFiles(recent.stream().map(this::toItemResponse).toList())
                .build();
    }

    public List<DriveDtos.FileItemResponse> getRecentFiles(Long userId) {
        return driveItemRepository.findAllByOwner_IdAndItemTypeAndTrashedFalseOrderByLastModifiedAtDescIdDesc(
                getOwner(userId).getId(), DriveItemType.FILE, PageRequest.of(0, 30)).stream()
                .map(this::toItemResponse)
                .toList();
    }

    public List<DriveDtos.FileItemResponse> getPhotoFiles(Long userId, Long parentId, String sortOption, Integer size) {
        return getPhotoFiles(userId, parentId, sortOption, size, true);
    }

    public List<DriveDtos.FileItemResponse> getPhotoFiles(
            Long userId,
            Long parentId,
            String sortOption,
            Integer size,
            boolean includeUnlinked
    ) {
        AppUser owner = getOwner(userId);
        DriveItem parent = parentId == null ? null : resolveParentFolder(owner.getId(), parentId);
        int limit = Math.min(Math.max(size == null ? DEFAULT_PHOTO_FILE_LIMIT : size, 1), MAX_PHOTO_FILE_LIMIT);
        Set<Long> folderIds = parent == null ? Set.of() : descendantFolderIds(owner.getId(), parent.getId());
        Specification<DriveItem> photos = (root, query, criteria) -> {
            List<jakarta.persistence.criteria.Predicate> predicates = new ArrayList<>();
            predicates.add(criteria.equal(root.get("owner").get("id"), owner.getId()));
            predicates.add(criteria.equal(root.get("itemType"), DriveItemType.FILE));
            predicates.add(criteria.isFalse(root.get("trashed")));
            predicates.add(criteria.lower(root.get("extension")).in("jpg", "jpeg", "png", "gif", "webp", "bmp"));
            if (!includeUnlinked) predicates.add(root.get("sourceType").in(
                    TravelDriveLinkService.SOURCE_TRAVEL_MEDIA, TravelDriveLinkService.SOURCE_TRAVEL_GPX));
            if (parent != null) predicates.add(root.get("parent").get("id").in(folderIds));
            return criteria.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
        return driveItemRepository.findAll(photos, PageRequest.of(0, limit, resolvePageSort(sortOption)))
                .getContent().stream()
                .map(this::toItemResponse)
                .toList();
    }

    private Set<Long> descendantFolderIds(Long ownerId, Long rootFolderId) {
        Set<Long> folderIds = new HashSet<>();
        ArrayDeque<Long> pending = new ArrayDeque<>();
        folderIds.add(rootFolderId);
        pending.add(rootFolderId);
        while (!pending.isEmpty()) {
            List<Long> parents = new ArrayList<>();
            while (!pending.isEmpty() && parents.size() < 256) parents.add(pending.removeFirst());
            for (DriveItem folder : driveItemRepository.findAllByOwner_IdAndParent_IdInAndItemType(ownerId, parents, DriveItemType.FOLDER)) {
                if (folderIds.add(folder.getId())) pending.addLast(folder.getId());
            }
        }
        return folderIds;
    }
    public List<DriveDtos.FileItemResponse> getTrashItems(Long userId) {
        return driveItemRepository.findAllByOwner_IdAndTrashedTrueOrderByDeletedAtDesc(getOwner(userId).getId()).stream()
                .map(this::toItemResponse)
                .toList();
    }

    @Transactional
    public DriveDtos.FileItemResponse createFolder(Long userId, DriveDtos.FolderRequest request) {
        AppUser owner = getOwnerForWrite(userId);
        if (request == null || !StringUtils.hasText(request.folderName())) {
            throw new BadRequestException("폴더 이름을 입력해 주세요.");
        }

        DriveItem folder = new DriveItem();
        DriveItem parent = resolveParentFolder(owner.getId(), request.parentId());
        ensureUnlocked(parent);
        folder.setOwner(owner);
        folder.setParent(parent);
        folder.setItemType(DriveItemType.FOLDER);
        folder.setOriginalName(request.folderName().trim());
        folder.setExtension("");
        folder.setStoredName(request.folderName().trim());
        folder.setStoragePath(null);
        folder.setFileSize(0L);
        return toItemResponse(driveItemRepository.save(folder));
    }

    @Transactional
    public DriveDtos.ActionResponse moveToTrash(Long userId, Long fileId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedItem(userId, fileId);
        ensureUnlockedTree(item);
        markRecursivelyTrashed(item);
        return DriveDtos.ActionResponse.builder().action("trash").affectedCount(1).build();
    }

    @Transactional
    public DriveDtos.ActionResponse restoreFromTrash(Long userId, Long fileId) {
        getOwnerForWrite(userId);
        restoreRecursively(getOwnedItem(userId, fileId));
        return DriveDtos.ActionResponse.builder().action("restore").affectedCount(1).build();
    }

    @Transactional
    public DriveDtos.ActionResponse deletePermanently(Long userId, Long fileId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedItem(userId, fileId);
        ensureUnlockedTree(item);
        List<DriveItem> descendants = collectDescendants(item);
        deleteDownloadLinks(descendants);
        deleteFileVersions(descendants);
        enqueueObjectDeletion(descendants);
        driveItemRepository.deleteAll(descendants);
        return DriveDtos.ActionResponse.builder().action("delete").affectedCount(descendants.size()).build();
    }

    @Transactional
    public DriveDtos.ActionResponse clearTrash(Long userId) {
        List<DriveItem> trashItems = driveItemRepository.findAllByOwner_IdAndTrashedTrueOrderByDeletedAtDesc(getOwnerForWrite(userId).getId());
        List<DriveItem> targets = new ArrayList<>();
        for (DriveItem item : trashItems) {
            ensureUnlockedTree(item);
            if (targets.stream().noneMatch(existing -> Objects.equals(existing.getId(), item.getId()))) {
                targets.addAll(collectDescendants(item));
            }
        }
        deleteDownloadLinks(targets);
        deleteFileVersions(targets);
        enqueueObjectDeletion(targets);
        driveItemRepository.deleteAll(targets);
        return DriveDtos.ActionResponse.builder().action("clear-trash").affectedCount(targets.size()).build();
    }

    @Transactional
    public DriveDtos.ActionResponse moveToFolder(Long userId, Long fileId, Long targetParentId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedItem(userId, fileId);
        ensureUnlockedTree(item);
        DriveItem targetParent = resolveParentFolder(userId, targetParentId);
        ensureUnlocked(targetParent);
        ensureNotDescendant(item, targetParent);
        item.setParent(targetParent);
        return DriveDtos.ActionResponse.builder().action("move").affectedCount(1).build();
    }

    @Transactional
    public DriveDtos.FileItemResponse renameItem(Long userId, Long fileId, String nextName) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedItem(userId, fileId);
        ensureUnlocked(item);
        if (!StringUtils.hasText(nextName)) {
            throw new BadRequestException("이름을 입력해 주세요.");
        }
        item.setOriginalName(nextName.trim());
        return toItemResponse(item);
    }

    @Transactional
    public DriveDtos.FileItemResponse setItemLocked(Long userId, Long fileId, boolean locked) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedItem(userId, fileId);
        if (item.isTrashed()) {
            throw new BadRequestException("Items in trash cannot be locked or unlocked.");
        }
        if (isSystemManagedPath(item)) {
            throw new BadRequestException("Travel-linked drive items are read-only.");
        }
        item.setLockedFile(locked);
        return toItemResponse(item);
    }

    @Transactional
    public DriveDtos.ActionResponse moveItemsToFolder(Long userId, List<Long> fileIds, Long targetParentId) {
        if (fileIds == null || fileIds.isEmpty()) {
            throw new BadRequestException("이동할 파일을 선택해 주세요.");
        }
        int affected = 0;
        for (Long fileId : fileIds.stream().filter(Objects::nonNull).distinct().toList()) {
            moveToFolder(userId, fileId, targetParentId);
            affected += 1;
        }
        return DriveDtos.ActionResponse.builder().action("move").affectedCount(affected).build();
    }

    @Transactional
    public DriveDtos.ActionResponse restoreItemsFromTrash(Long userId, List<Long> fileIds) {
        if (fileIds == null || fileIds.isEmpty()) {
            throw new BadRequestException("복구할 파일을 선택해 주세요.");
        }
        int affected = 0;
        for (Long fileId : fileIds.stream().filter(Objects::nonNull).distinct().toList()) {
            restoreFromTrash(userId, fileId);
            affected += 1;
        }
        return DriveDtos.ActionResponse.builder().action("restore").affectedCount(affected).build();
    }

    @Transactional
    public DriveFilePayload downloadFile(Long userId, Long fileId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedFile(userId, fileId);
        item.setLastAccessedAt(LocalDateTime.now());
        return createFilePayload(item);
    }

    public DriveFilePayload createFilePayload(DriveItem item) {
        FileStreamSource source = fileStreamSource(item);
        return new DriveFilePayload(output -> {
            try (InputStream input = openFileStream(source)) { input.transferTo(output); }
        }, resolveContentType(item.getExtension()), item.getOriginalName(), item.getFileSize());
    }

    @Transactional
    public DriveFilePayload downloadItemsAsZip(Long userId, List<Long> fileIds) {
        if (fileIds == null || fileIds.isEmpty()) {
            throw new BadRequestException("Select at least one drive item to download.");
        }

        AppUser owner = getOwnerForWrite(userId);
        List<DriveItem> roots = fileIds.stream()
                .filter(Objects::nonNull)
                .distinct()
                .map(fileId -> driveItemRepository.findByIdAndOwner_Id(fileId, owner.getId())
                        .orElseThrow(() -> new NotFoundException("Drive item not found.")))
                .toList();

        List<ZipSource> zipSources = new ArrayList<>();
        Set<Long> includedFileIds = new HashSet<>();
        for (DriveItem root : roots) {
            if (root.isTrashed()) {
                throw new BadRequestException("Items in trash cannot be downloaded as a selection.");
            }
            collectZipSources(root, root, includedFileIds, zipSources);
        }
        if (zipSources.isEmpty()) {
            throw new BadRequestException("The selected folders do not contain downloadable files.");
        }

        long totalBytes = 0L;
        List<ZipStreamSource> streams = new ArrayList<>();
        for (ZipSource source : zipSources) {
            long size = Math.max(0L, source.item().getFileSize());
            if (size > maxZipBytes - totalBytes) throw new BadRequestException("ZIP download exceeds the allowed total size.");
            totalBytes += size;
            streams.add(new ZipStreamSource(fileStreamSource(source.item()), source.entryName()));
            source.item().setLastAccessedAt(LocalDateTime.now());
        }
        List<ZipStreamSource> immutableSources = List.copyOf(streams);
        return new DriveFilePayload(
                output -> writeZip(immutableSources, output),
                "application/zip",
                buildZipFileName(roots),
                -1L
        );
    }

    @Transactional
    public String getDownloadUrl(Long userId, Long fileId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedFile(userId, fileId);
        item.setLastAccessedAt(LocalDateTime.now());
        if (isTravelLinkedFile(item)) {
            return "/api/file/" + item.getId() + "/download";
        }
        return driveStorageService.generateDownloadUrl(
                item.getStoragePath(),
                item.getOriginalName(),
                resolveContentType(item.getExtension())
        );
    }

    public ThumbnailPayload loadOwnedThumbnail(Long userId, Long fileId, Integer width) {
        return buildThumbnailPayload(getOwnedFile(userId, fileId), width);
    }

    public List<DriveDtos.FileVersionResponse> listFileVersions(Long userId, Long fileId) {
        DriveItem item = getOwnedFile(userId, fileId);
        return driveItemVersionRepository.findAllByItem_IdAndOwner_IdOrderByVersionNumberDescIdDesc(item.getId(), item.getOwner().getId()).stream()
                .map(this::toVersionResponse)
                .toList();
    }

    @Transactional
    public DriveDtos.FileItemResponse restoreFileVersion(Long userId, Long fileId, Long versionId) {
        getOwnerForWrite(userId);
        DriveItem item = getOwnedFile(userId, fileId);
        ensureUnlocked(item);
        DriveItemVersion version = driveItemVersionRepository.findByIdAndItem_IdAndOwner_Id(
                        versionId,
                        item.getId(),
                        item.getOwner().getId()
                )
                .orElseThrow(() -> new NotFoundException("Drive file version not found."));

        item.setOriginalName(version.getOriginalName());
        item.setExtension(version.getExtension());
        item.setStoredName(version.getStoredName());
        item.setStoragePath(version.getStoragePath());
        item.setStorageBucket(version.getStorageBucket());
        item.setFileSize(version.getFileSize());
        recordFileVersion(item, "RESTORE");
        return toItemResponse(item);
    }
    public DriveItem getOwnedItem(Long userId, Long fileId) {
        return driveItemRepository.findByIdAndOwner_Id(fileId, getOwner(userId).getId())
                .orElseThrow(() -> new NotFoundException("드라이브 항목을 찾지 못했습니다."));
    }

    public void requireTravelLinkedFile(Long userId, Long fileId) {
        DriveItem item = getOwnedFile(userId, fileId);
        if (!isTravelLinkedFile(item)) {
            throw new AccessDeniedException("Only travel-linked files can be accessed.");
        }
    }
    public DriveItem getOwnedFile(Long userId, Long fileId) {
        DriveItem item = getOwnedItem(userId, fileId);
        if (!item.isFile()) {
            throw new BadRequestException("파일만 사용할 수 있습니다.");
        }
        return item;
    }

    public AppUser getOwner(Long userId) {
        return appUserRepository.findById(userId)
                .filter(AppUser::isActive)
                .orElseThrow(() -> new NotFoundException("사용자 정보를 찾지 못했습니다."));
    }

    private AppUser getOwnerForWrite(Long userId) {
        return appUserRepository.findActiveForPreferenceUpdate(userId)
                .orElseThrow(() -> new NotFoundException("사용자 정보를 찾지 못했습니다."));
    }

    public DriveDtos.FileItemResponse toItemResponse(DriveItem item) {
        return DriveDtos.FileItemResponse.builder()
                .id(item.getId())
                .fileOriginName(item.getOriginalName())
                .fileSaveName(item.getStoredName())
                .fileSavePath(item.getStoragePath())
                .fileFormat(item.getExtension())
                .fileSize(item.getFileSize())
                .nodeType(item.getItemType().name())
                .parentId(item.getParent() != null ? item.getParent().getId() : null)
                .lockedFile(item.isLockedFile())
                .systemManaged(item.isSystemManaged())
                .sourceType(item.getSourceType())
                .sourceReference(item.getSourceReference())
                .sharedFile(item.isSharedFile())
                .trashed(item.isTrashed())
                .deletedAt(item.getDeletedAt())
                .uploadDate(item.getUploadedAt())
                .lastModifyDate(item.getLastModifiedAt())
                .downloadUrl(item.isFile() && StringUtils.hasText(item.getStoragePath()) ? "/api/file/" + item.getId() + "/download" : null)
                .thumbnailUrl(item.isFile() ? "/api/file/" + item.getId() + "/thumbnail?cache=private-v2" : null)
                .presignedUrlExpiresIn(6000)
                .ownerLoginId(item.getOwner().getLoginId())
                .ownerDisplayName(item.getOwner().getDisplayName())
                .folderPath(buildParentFolderPath(item))
                .shareCount(driveShareRepository.countByItem_Id(item.getId()))
                .build();
    }

    public record DriveFilePayload(StreamingResponseBody body, String contentType, String fileName, long contentLength) {
        public DriveFilePayload(byte[] bytes, String contentType, String fileName, long contentLength) {
            this(output -> output.write(bytes == null ? new byte[0] : bytes), contentType, fileName, contentLength);
        }

        // Compatibility for small in-memory payloads and existing unit fixtures.
        // HTTP download controllers use body() directly, never this method.
        public byte[] bytes() {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try { body.writeTo(output); }
            catch (IOException exception) { throw new BadRequestException("File could not be read."); }
            return output.toByteArray();
        }
    }

    private record FileStreamSource(String storagePath, boolean travelLinked) {}
    private record ZipStreamSource(FileStreamSource source, String entryName) {}

    private DriveDtos.FileVersionResponse toVersionResponse(DriveItemVersion version) {
        return DriveDtos.FileVersionResponse.builder()
                .id(version.getId())
                .fileId(version.getItem().getId())
                .versionNumber(version.getVersionNumber())
                .fileOriginName(version.getOriginalName())
                .fileFormat(version.getExtension())
                .fileSize(version.getFileSize())
                .contentType(version.getContentType())
                .source(version.getSource())
                .createdAt(version.getCreatedAt())
                .build();
    }

    public record ThumbnailPayload(byte[] bytes, String contentType, String eTag, long lastModifiedEpochMillis) {}

    private record ZipSource(DriveItem item, String entryName) {}

    private DriveDtos.UploadCompleteResponse saveUploadedItem(AppUser owner, DriveDtos.UploadCompleteRequest request, DriveDtos.UploadCompleteResponse completed) {
        DriveItem item = new DriveItem();
        item.setOwner(owner);
        item.setParent(resolveUploadParentFolder(owner, request));
        item.setItemType(DriveItemType.FILE);
        item.setOriginalName(completed.fileOriginName());
        item.setExtension(completed.fileFormat());
        item.setStoredName(completed.fileSaveName());
        item.setStoragePath(completed.finalObjectKey());
        item.setStorageBucket(driveStorageService.resolveBucket());
        item.setFileSize(driveStorageService.resolveObjectSize(completed.finalObjectKey()));
        DriveItem savedItem = driveItemRepository.save(item);
        recordFileVersion(savedItem, "UPLOAD");
        return toCompleteResponse(savedItem);
    }

    private void recordFileVersion(DriveItem item, String source) {
        if (item == null || !item.isFile()) {
            return;
        }
        long existingVersions = driveItemVersionRepository.countByItem_IdAndOwner_Id(item.getId(), item.getOwner().getId());
        DriveItemVersion version = new DriveItemVersion();
        version.setItem(item);
        version.setOwner(item.getOwner());
        version.setVersionNumber((int) existingVersions + 1);
        version.setOriginalName(item.getOriginalName());
        version.setExtension(item.getExtension());
        version.setStoredName(item.getStoredName());
        version.setStoragePath(item.getStoragePath());
        version.setStorageBucket(item.getStorageBucket());
        version.setContentType(resolveContentType(item.getExtension()));
        version.setFileSize(item.getFileSize());
        version.setSource(source);
        version.setCreatedAt(LocalDateTime.now());
        driveItemVersionRepository.save(version);
    }

    private DriveItem resolveUploadParentFolder(AppUser owner, DriveDtos.UploadCompleteRequest request) {
        DriveItem parent = resolveParentFolder(owner.getId(), request.parentId());
        ensureUnlocked(parent);
        for (String folderName : extractRelativeFolderSegments(request.relativePath())) {
            parent = findOrCreateUploadFolder(owner, parent, folderName);
            ensureUnlocked(parent);
        }
        return parent;
    }

    private List<String> extractRelativeFolderSegments(String relativePath) {
        if (!StringUtils.hasText(relativePath)) {
            return List.of();
        }

        String normalizedPath = relativePath.replace('\\', '/').trim();
        int lastSeparatorIndex = normalizedPath.lastIndexOf('/');
        if (lastSeparatorIndex <= 0) {
            return List.of();
        }

        List<String> segments = new ArrayList<>();
        for (String rawSegment : normalizedPath.substring(0, lastSeparatorIndex).split("/")) {
            String segment = rawSegment.trim();
            if (!StringUtils.hasText(segment) || ".".equals(segment)) {
                continue;
            }
            if ("..".equals(segment) || segment.length() > 255) {
                throw new BadRequestException("Invalid folder name in upload path.");
            }
            segments.add(segment);
        }
        return segments;
    }

    private DriveItem findOrCreateUploadFolder(AppUser owner, DriveItem parent, String folderName) {
        ensureUnlocked(parent);
        Long parentId = parent != null ? parent.getId() : null;
        return driveItemRepository.findAllByOwner_Id(owner.getId()).stream()
                .filter(DriveItem::isFolder)
                .filter(item -> !item.isTrashed())
                .filter(item -> Objects.equals(item.getParent() != null ? item.getParent().getId() : null, parentId))
                .filter(item -> item.getOriginalName().equalsIgnoreCase(folderName))
                .findFirst()
                .orElseGet(() -> createUploadFolder(owner, parent, folderName));
    }

    private DriveItem createUploadFolder(AppUser owner, DriveItem parent, String folderName) {
        DriveItem folder = new DriveItem();
        folder.setOwner(owner);
        folder.setParent(parent);
        folder.setItemType(DriveItemType.FOLDER);
        folder.setOriginalName(folderName);
        folder.setExtension("");
        folder.setStoredName(folderName);
        folder.setStoragePath(null);
        folder.setFileSize(0L);
        return driveItemRepository.save(folder);
    }

    private DriveDtos.UploadCompleteResponse toCompleteResponse(DriveItem item) {
        return DriveDtos.UploadCompleteResponse.builder()
                .fileOriginName(item.getOriginalName())
                .fileSaveName(item.getStoredName())
                .fileFormat(item.getExtension())
                .finalObjectKey(item.getStoragePath())
                .build();
    }

    private boolean isImageItem(DriveItem item) {
        return item != null && item.isFile() && resolveContentType(item.getExtension()).startsWith("image/");
    }

    private boolean isInsideFolder(DriveItem item, DriveItem folder) {
        if (item == null || folder == null) {
            return false;
        }
        DriveItem cursor = item.getParent();
        while (cursor != null) {
            if (Objects.equals(cursor.getId(), folder.getId())) {
                return true;
            }
            cursor = cursor.getParent();
        }
        return false;
    }
    private Specification<DriveItem> buildListSpecification(
            Long ownerId,
            Long parentId,
            String searchQuery,
            String extensionFilter,
            String statusFilter
    ) {
        boolean hasSearchQuery = StringUtils.hasText(searchQuery);
        return (root, query, criteriaBuilder) -> {
            List<jakarta.persistence.criteria.Predicate> predicates = new ArrayList<>();
            predicates.add(criteriaBuilder.equal(root.get("owner").get("id"), ownerId));
            if (!hasSearchQuery) {
                predicates.add(parentId == null
                        ? criteriaBuilder.isNull(root.get("parent"))
                        : criteriaBuilder.equal(root.get("parent").get("id"), parentId));
            } else {
                String normalizedQuery = escapeLikePattern(searchQuery.trim().toLowerCase(Locale.ROOT));
                predicates.add(criteriaBuilder.like(
                        criteriaBuilder.lower(root.get("originalName")),
                        "%" + normalizedQuery + "%",
                        '\\'
                ));
            }
            if (StringUtils.hasText(extensionFilter)) {
                predicates.add(criteriaBuilder.or(
                        criteriaBuilder.equal(root.get("itemType"), DriveItemType.FOLDER),
                        criteriaBuilder.equal(
                                criteriaBuilder.lower(root.get("extension")),
                                extensionFilter.trim().toLowerCase(Locale.ROOT)
                        )
                ));
            }
            if (!StringUtils.hasText(statusFilter)) {
                predicates.add(criteriaBuilder.isFalse(root.get("trashed")));
            } else {
                switch (statusFilter.trim().toLowerCase(Locale.ROOT)) {
                    case "trash" -> predicates.add(criteriaBuilder.isTrue(root.get("trashed")));
                    case "shared" -> {
                        predicates.add(criteriaBuilder.isTrue(root.get("sharedFile")));
                        predicates.add(criteriaBuilder.isFalse(root.get("trashed")));
                    }
                    case "all" -> { }
                    default -> predicates.add(criteriaBuilder.isFalse(root.get("trashed")));
                }
            }
            return criteriaBuilder.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
    }

    private Sort resolvePageSort(String sortOption) {
        Sort.Order folderFirst = new Sort.Order(Sort.Direction.DESC, "itemType");
        Sort.Order nameAscending = new Sort.Order(Sort.Direction.ASC, "originalName").ignoreCase();
        if (!StringUtils.hasText(sortOption)) {
            return Sort.by(folderFirst, nameAscending, new Sort.Order(Sort.Direction.ASC, "id"));
        }
        return switch (sortOption.trim().toLowerCase(Locale.ROOT)) {
            case "recent" -> Sort.by(folderFirst, new Sort.Order(Sort.Direction.DESC, "lastModifiedAt"), nameAscending,
                    new Sort.Order(Sort.Direction.ASC, "id"));
            case "oldest" -> Sort.by(folderFirst, new Sort.Order(Sort.Direction.ASC, "uploadedAt"), nameAscending,
                    new Sort.Order(Sort.Direction.ASC, "id"));
            case "size" -> Sort.by(folderFirst, new Sort.Order(Sort.Direction.DESC, "fileSize"), nameAscending,
                    new Sort.Order(Sort.Direction.ASC, "id"));
            default -> Sort.by(folderFirst, nameAscending, new Sort.Order(Sort.Direction.ASC, "id"));
        };
    }

    private String escapeLikePattern(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }
    private Comparator<DriveItem> resolveComparator(String sortOption) {
        Comparator<DriveItem> folderFirst = Comparator.comparingInt(item -> item.isFolder() ? 0 : 1);
        Comparator<DriveItem> nameAsc = Comparator.comparing(
                item -> item.getOriginalName() == null ? "" : item.getOriginalName(),
                String.CASE_INSENSITIVE_ORDER
        );
        if (!StringUtils.hasText(sortOption)) {
            return folderFirst.thenComparing(nameAsc);
        }
        return switch (sortOption.trim().toLowerCase(Locale.ROOT)) {
            case "recent" -> folderFirst
                    .thenComparing(Comparator.comparing(DriveItem::getLastModifiedAt).reversed())
                    .thenComparing(nameAsc);
            case "oldest" -> folderFirst
                    .thenComparing(DriveItem::getUploadedAt)
                    .thenComparing(nameAsc);
            case "size" -> folderFirst
                    .thenComparing(Comparator.comparingLong(DriveItem::getFileSize).reversed())
                    .thenComparing(nameAsc);
            default -> folderFirst.thenComparing(nameAsc);
        };
    }

    private List<DriveDtos.FileBreadcrumbResponse> buildBreadcrumbs(DriveItem folder) {
        List<DriveDtos.FileBreadcrumbResponse> breadcrumbs = new ArrayList<>();
        DriveItem cursor = folder;
        while (cursor != null) {
            breadcrumbs.add(0, DriveDtos.FileBreadcrumbResponse.builder()
                    .id(cursor.getId())
                    .fileOriginName(cursor.getOriginalName())
                    .parentId(cursor.getParent() != null ? cursor.getParent().getId() : null)
                    .build());
            cursor = cursor.getParent();
        }
        return breadcrumbs;
    }

    private String buildFolderPath(DriveItem folder) {
        List<String> names = new ArrayList<>();
        DriveItem cursor = folder;
        while (cursor != null) {
            names.add(0, cursor.getOriginalName());
            cursor = cursor.getParent();
        }
        return String.join(" / ", names);
    }

    private String buildParentFolderPath(DriveItem item) {
        if (item == null || item.getParent() == null) {
            return "내 드라이브";
        }
        return "내 드라이브 / " + buildFolderPath(item.getParent());
    }

    private DriveItem resolveParentFolder(Long ownerId, Long parentId) {
        if (parentId == null) {
            return null;
        }
        DriveItem parent = getOwnedItem(ownerId, parentId);
        if (!parent.isFolder()) {
            throw new BadRequestException("폴더만 상위 위치로 선택할 수 있습니다.");
        }
        return parent;
    }

    private void ensureNotDescendant(DriveItem item, DriveItem targetParent) {
        DriveItem cursor = targetParent;
        while (cursor != null) {
            if (Objects.equals(cursor.getId(), item.getId())) {
                throw new BadRequestException("자기 자신 또는 하위 폴더로 이동할 수 없습니다.");
            }
            cursor = cursor.getParent();
        }
    }

    public void ensureUnlocked(DriveItem item) {
        DriveItem cursor = item;
        while (cursor != null) {
            if (cursor.isSystemManaged()) {
                throw new BadRequestException("Travel-linked drive items are read-only.");
            }
            if (cursor.isLockedFile()) {
                throw new BadRequestException("Locked drive items cannot be changed. Unlock the item first.");
            }
            cursor = cursor.getParent();
        }
    }

    private boolean isSystemManagedPath(DriveItem item) {
        DriveItem cursor = item;
        while (cursor != null) {
            if (cursor.isSystemManaged()) {
                return true;
            }
            cursor = cursor.getParent();
        }
        return false;
    }

    public void ensureUnlockedTree(DriveItem item) {
        ensureUnlocked(item);
        for (DriveItem candidate : collectDescendants(item)) {
            ensureUnlocked(candidate);
        }
    }

    private void markRecursivelyTrashed(DriveItem item) {
        item.markTrashed();
        childrenOf(item).forEach(this::markRecursivelyTrashed);
    }

    private void restoreRecursively(DriveItem item) {
        item.restore();
        childrenOf(item).forEach(this::restoreRecursively);
    }

    private List<DriveItem> collectDescendants(DriveItem item) {
        List<DriveItem> items = new ArrayList<>();
        items.add(item);
        for (DriveItem child : childrenOf(item)) {
            items.addAll(collectDescendants(child));
        }
        return items;
    }

    private void collectZipSources(
            DriveItem root,
            DriveItem current,
            Set<Long> includedFileIds,
            List<ZipSource> zipSources
    ) {
        if (current.isTrashed() || !includedFileIds.add(current.getId())) {
            return;
        }
        if (current.isFile()) {
            if (zipSources.size() >= maxZipFiles) throw new BadRequestException("Too many files selected for ZIP download.");
            zipSources.add(new ZipSource(current, buildZipEntryName(root, current, zipSources)));
            return;
        }
        for (DriveItem child : childrenOf(current)) {
            collectZipSources(root, child, includedFileIds, zipSources);
        }
    }

    private void writeZip(List<ZipStreamSource> zipSources, OutputStream output) throws IOException {
        long streamedBytes = 0L;
        byte[] buffer = new byte[64 * 1024];
        try (ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
            for (ZipStreamSource source : zipSources) {
                ZipEntry entry = new ZipEntry(source.entryName());
                zip.putNextEntry(entry);
                try (InputStream input = openFileStream(source.source())) {
                    int count;
                    while ((count = input.read(buffer)) != -1) {
                        if (count > maxZipBytes - streamedBytes) throw new IOException("ZIP download exceeds the allowed total size.");
                        streamedBytes += count;
                        zip.write(buffer, 0, count);
                    }
                }
                zip.closeEntry();
            }
        }
    }

    private FileStreamSource fileStreamSource(DriveItem item) {
        return new FileStreamSource(item.getStoragePath(), isTravelLinkedFile(item));
    }

    private InputStream openFileStream(FileStreamSource source) throws IOException {
        return source.travelLinked()
                ? travelMediaStorageService.loadAsResource(source.storagePath()).getInputStream()
                : driveStorageService.openObjectStream(source.storagePath());
    }

    private String buildZipEntryName(DriveItem root, DriveItem file, List<ZipSource> existingSources) {
        List<String> segments = new ArrayList<>();
        DriveItem cursor = file;
        while (cursor != null) {
            segments.add(0, sanitizeZipSegment(cursor.getOriginalName(), cursor.getId()));
            if (Objects.equals(cursor.getId(), root.getId())) {
                break;
            }
            cursor = cursor.getParent();
        }
        String candidate = String.join("/", segments);
        Set<String> usedNames = existingSources.stream()
                .map(ZipSource::entryName)
                .collect(java.util.stream.Collectors.toSet());
        return uniqueZipEntryName(candidate, usedNames);
    }

    private String uniqueZipEntryName(String candidate, Set<String> usedNames) {
        String normalized = StringUtils.hasText(candidate) ? candidate : "download";
        if (usedNames.add(normalized)) {
            return normalized;
        }

        int slashIndex = normalized.lastIndexOf('/');
        int dotIndex = normalized.lastIndexOf('.');
        boolean hasExtension = dotIndex > slashIndex;
        String prefix = hasExtension ? normalized.substring(0, dotIndex) : normalized;
        String suffix = hasExtension ? normalized.substring(dotIndex) : "";
        int copyIndex = 2;
        String nextName;
        do {
            nextName = prefix + " (" + copyIndex + ")" + suffix;
            copyIndex += 1;
        } while (!usedNames.add(nextName));
        return nextName;
    }

    private String buildZipFileName(List<DriveItem> roots) {
        if (roots.size() == 1) {
            return sanitizeZipSegment(roots.get(0).getOriginalName(), roots.get(0).getId()) + ".zip";
        }
        return "calendrive-selection.zip";
    }

    private String sanitizeZipSegment(String value, Long fallbackId) {
        String sanitized = value == null ? "" : value
                .replace('\\', '_')
                .replace('/', '_')
                .replaceAll("\\p{Cntrl}+", "_")
                .trim();
        if (!StringUtils.hasText(sanitized) || ".".equals(sanitized) || "..".equals(sanitized)) {
            return "item-" + (fallbackId != null ? fallbackId : "download");
        }
        return sanitized;
    }

    private List<DriveItem> childrenOf(DriveItem item) {
        return driveItemRepository.findAllByOwner_IdAndParent_Id(item.getOwner().getId(), item.getId());
    }

    private long zeroIfNull(Long value) {
        return value == null ? 0L : value;
    }

    private void enqueueObjectDeletion(List<DriveItem> items) {
        objectDeletions.enqueue(items.stream().filter(DriveItem::isFile)
                .filter(item -> !StringUtils.hasText(item.getSourceType()))
                .filter(item -> StringUtils.hasText(item.getStorageBucket()) && StringUtils.hasText(item.getStoragePath()))
                .map(item -> new DriveObjectDeletionQueue.ObjectLocation(item.getStorageBucket(), item.getStoragePath()))
                .distinct().toList());
    }

    private void deleteFileVersions(List<DriveItem> items) {
        List<Long> itemIds = items.stream()
                .filter(DriveItem::isFile)
                .map(DriveItem::getId)
                .filter(Objects::nonNull)
                .toList();
        if (!itemIds.isEmpty()) {
            driveItemVersionRepository.deleteAllByItem_IdIn(itemIds);
        }
    }

    private void deleteDownloadLinks(List<DriveItem> items) {
        List<Long> itemIds = items.stream()
                .map(DriveItem::getId)
                .filter(Objects::nonNull)
                .toList();
        if (!itemIds.isEmpty()) {
            driveDownloadLinkRepository.deleteAllByItem_IdIn(itemIds);
        }
    }

    private ThumbnailPayload buildThumbnailPayload(DriveItem item, Integer width) {
        String contentType = resolveContentType(item.getExtension());
        if (!contentType.startsWith("image/")) {
            return null;
        }

        ThumbnailPayload travelThumbnail = buildTravelLinkedThumbnailPayload(item, contentType, width);
        if (travelThumbnail != null) {
            return travelThumbnail;
        }

        byte[] sourceBytes = loadFileBytes(item);
        return imageThumbnailService.createPreparedThumbnails(sourceBytes, contentType, List.of(width == null ? 320 : width)).stream()
                .findFirst()
                .map(thumbnail -> new ThumbnailPayload(
                        thumbnail.bytes(),
                        thumbnail.contentType(),
                        "\"" + item.getId() + "-" + item.getLastModifiedAt() + "-" + thumbnail.width() + "\"",
                        item.getLastModifiedAt() != null ? item.getLastModifiedAt().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() : System.currentTimeMillis()
                ))
                .orElseGet(() -> new ThumbnailPayload(
                        sourceBytes,
                        contentType,
                        "\"" + item.getId() + "-" + item.getLastModifiedAt() + "-full\"",
                        item.getLastModifiedAt() != null ? item.getLastModifiedAt().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli() : System.currentTimeMillis()
                ));
    }
    private ThumbnailPayload buildTravelLinkedThumbnailPayload(DriveItem item, String contentType, Integer width) {
        if (!isTravelLinkedFile(item)) {
            return null;
        }
        TravelMediaStorageService.PreparedThumbnail preparedThumbnail = travelMediaStorageService.loadThumbnail(
                item.getStoragePath(),
                contentType,
                width
        );
        if (preparedThumbnail == null) {
            return null;
        }
        try (var inputStream = preparedThumbnail.resource().getInputStream()) {
            byte[] bytes = inputStream.readAllBytes();
            return new ThumbnailPayload(
                    bytes,
                    preparedThumbnail.contentType(),
                    "\"" + item.getId() + "-" + item.getLastModifiedAt() + "-travel-thumb-v2\"",
                    item.getLastModifiedAt() != null
                            ? item.getLastModifiedAt().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                            : System.currentTimeMillis()
            );
        } catch (IOException exception) {
            return null;
        }
    }

    byte[] loadFileBytes(DriveItem item) {
        if (isTravelLinkedFile(item)) {
            try (var inputStream = travelMediaStorageService.loadAsResource(item.getStoragePath()).getInputStream()) {
                return inputStream.readAllBytes();
            } catch (IOException exception) {
                throw new BadRequestException("Travel-linked file could not be loaded.");
            }
        }
        return driveStorageService.loadObjectBytes(item.getStoragePath());
    }

    private boolean isTravelLinkedFile(DriveItem item) {
        if (item == null || !item.isFile()) {
            return false;
        }
        return TravelDriveLinkService.SOURCE_TRAVEL_MEDIA.equals(item.getSourceType())
                || TravelDriveLinkService.SOURCE_TRAVEL_GPX.equals(item.getSourceType());
    }

    public String resolveContentType(String extension) {
        String normalized = extension == null ? "" : extension.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "jpg", "jpeg" -> MediaType.IMAGE_JPEG_VALUE;
            case "png" -> MediaType.IMAGE_PNG_VALUE;
            case "gif" -> MediaType.IMAGE_GIF_VALUE;
            case "webp" -> "image/webp";
            case "bmp" -> "image/bmp";
            case "pdf" -> MediaType.APPLICATION_PDF_VALUE;
            case "gpx", "xml" -> "application/gpx+xml";
            default -> MediaType.APPLICATION_OCTET_STREAM_VALUE;
        };
    }
}
