package com.playdata.calen.drive.service;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.common.media.ImageThumbnailService;
import com.playdata.calen.drive.domain.DriveItem;
import com.playdata.calen.drive.domain.DriveItemType;
import com.playdata.calen.drive.domain.DriveShare;
import com.playdata.calen.drive.domain.DriveSharePermission;
import com.playdata.calen.drive.dto.DriveDtos;
import com.playdata.calen.drive.repository.DriveItemRepository;
import com.playdata.calen.drive.repository.DriveShareRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityNotFoundException;
import jakarta.persistence.LockModeType;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
@Transactional(readOnly = true)
public class DriveShareService {

    private final DriveShareRepository driveShareRepository;
    private final DriveItemRepository driveItemRepository;
    private final AppUserRepository appUserRepository;
    private final DriveStorageService driveStorageService;
    private final DriveService driveService;
    private final ImageThumbnailService imageThumbnailService;
    private final DriveDownloadLinkAccessLogService driveDownloadLinkAccessLogService;
    private final DriveShareParticipantFence participantFence;
    private final EntityManager entities;
    private final DriveDownloadTransactions downloadTransactions;

    public DriveShareService(
            DriveShareRepository driveShareRepository,
            DriveItemRepository driveItemRepository,
            AppUserRepository appUserRepository,
            DriveStorageService driveStorageService,
            DriveService driveService,
            ImageThumbnailService imageThumbnailService,
            DriveDownloadLinkAccessLogService driveDownloadLinkAccessLogService,
            DriveShareParticipantFence participantFence,
            EntityManager entities,
            DriveDownloadTransactions downloadTransactions
    ) {
        this.driveShareRepository = driveShareRepository;
        this.driveItemRepository = driveItemRepository;
        this.appUserRepository = appUserRepository;
        this.driveStorageService = driveStorageService;
        this.driveService = driveService;
        this.imageThumbnailService = imageThumbnailService;
        this.driveDownloadLinkAccessLogService = driveDownloadLinkAccessLogService;
        this.participantFence = participantFence;
        this.entities = entities;
        this.downloadTransactions = downloadTransactions;
    }

    public List<DriveDtos.SharedFileResponse> getReceivedShares(Long userId) {
        return driveShareRepository.findAllByRecipient_IdOrderByCreatedAtDesc(userId).stream()
                .filter(share -> share.getItem() != null && share.getItem().isFile())
                .filter(share -> !share.getItem().isTrashed())
                .map(this::toSharedFileResponse)
                .toList();
    }

    public List<DriveDtos.SentShareGroupResponse> getSentShares(Long userId) {
        Map<Long, List<DriveShare>> grouped = driveShareRepository.findAllByOwner_IdOrderByCreatedAtDesc(userId).stream()
                .filter(share -> share.getItem() != null && share.getItem().isFile())
                .filter(share -> !share.getItem().isTrashed())
                .collect(Collectors.groupingBy(
                        share -> share.getItem().getId(),
                        LinkedHashMap::new,
                        Collectors.toList()
                ));

        List<DriveDtos.SentShareGroupResponse> responses = new ArrayList<>();
        grouped.forEach((fileId, shares) -> {
            DriveItem item = shares.get(0).getItem();
            responses.add(DriveDtos.SentShareGroupResponse.builder()
                    .fileId(fileId)
                    .fileOriginName(item.getOriginalName())
                    .fileFormat(item.getExtension())
                    .fileSize(item.getFileSize())
                    .recipients(shares.stream()
                            .map(this::toShareInfoResponse)
                            .sorted(Comparator.comparing(DriveDtos.ShareInfoResponse::createdAt).reversed())
                            .toList())
                    .build());
        });
        return responses;
    }

    public List<DriveDtos.ShareInfoResponse> getShareInfo(Long userId, Long fileId) {
        DriveItem ownedItem = driveService.getOwnedFile(userId, fileId);
        return driveShareRepository.findAllByItem_Id(ownedItem.getId()).stream()
                .map(this::toShareInfoResponse)
                .sorted(Comparator.comparing(DriveDtos.ShareInfoResponse::createdAt).reversed())
                .toList();
    }

    public List<DriveDtos.DownloadLinkAccessLogResponse> listSharedFileAccessLogs(Long userId, Long fileId) {
        DriveItem ownedItem = driveService.getOwnedFile(userId, fileId);
        return driveDownloadLinkAccessLogService.listRecentDirectShareLogs(userId, ownedItem.getId());
    }

    public List<DriveDtos.ShareInfoResponse> searchRecipients(Long userId, String query) {
        String normalized = query == null ? "" : query.trim();
        if (normalized.length() < 1) {
            return List.of();
        }

        return appUserRepository.searchActiveUsersForInvitation(userId, normalized, PageRequest.of(0, 10)).stream()
                .map(user -> DriveDtos.ShareInfoResponse.builder()
                        .shareId(null)
                        .recipientUserId(user.getId())
                        .recipientLoginId(user.getLoginId())
                        .recipientDisplayName(user.getDisplayName())
                        .permission(null)
                        .createdAt(null)
                        .build())
                .toList();
    }

    @Transactional
    public DriveDtos.ActionResponse shareFiles(Long userId, List<Long> fileIds, String recipientLoginId) {
        return shareFiles(userId, fileIds, recipientLoginId, null);
    }

    @Transactional
    public DriveDtos.ActionResponse shareFiles(Long userId, List<Long> fileIds, String recipientLoginId, String permissionValue) {
        AppUser owner = driveService.getOwner(userId);
        AppUser recipient = appUserRepository.findByLoginId(safeLoginId(recipientLoginId))
                .filter(AppUser::isActive)
                .orElseThrow(() -> new NotFoundException("공유할 사용자를 찾지 못했습니다."));

        if (Objects.equals(owner.getId(), recipient.getId())) {
            throw new BadRequestException("본인에게는 공유할 수 없습니다.");
        }
        participantFence.lockForCreation(owner.getId(), recipient.getId());
        if (!recipient.getLoginId().equalsIgnoreCase(safeLoginId(recipientLoginId))) {
            throw new NotFoundException("공유할 사용자를 찾지 못했습니다.");
        }

        List<Long> normalizedIds = normalizeFileIds(fileIds);
        DriveSharePermission permission = normalizePermission(permissionValue);
        int affected = 0;
        for (Long fileId : normalizedIds) {
            DriveItem item = lockOwnedFile(userId, fileId);
            if (item.isTrashed()) {
                throw new BadRequestException("휴지통에 있는 파일은 공유할 수 없습니다.");
            }

            driveService.ensureUnlocked(item);

            DriveShare existingShare = driveShareRepository.findByItem_IdAndRecipient_Id(item.getId(), recipient.getId()).orElse(null);
            if (existingShare != null) {
                if (effectivePermission(existingShare) != permission) {
                    existingShare.setPermission(permission);
                    affected += 1;
                }
                continue;
            }

            DriveShare share = new DriveShare();
            share.setItem(item);
            share.setOwner(owner);
            share.setRecipient(recipient);
            share.setPermission(permission);
            share = driveShareRepository.save(share);
            item.setSharedFile(true);
            affected += 1;
        }

        return DriveDtos.ActionResponse.builder()
                .action("share")
                .affectedCount(affected)
                .build();
    }

    @Transactional
    public DriveDtos.ActionResponse cancelShare(Long userId, List<Long> fileIds, String recipientLoginId) {
        AppUser recipient = appUserRepository.findByLoginId(safeLoginId(recipientLoginId))
                .orElseThrow(() -> new NotFoundException("공유 대상을 찾지 못했습니다."));

        participantFence.lockOwnerForWrite(userId);

        int affected = 0;
        for (Long fileId : normalizeFileIds(fileIds)) {
            DriveItem item = lockOwnedFile(userId, fileId);
            driveService.ensureUnlocked(item);
            if (driveShareRepository.findByItem_IdAndRecipient_Id(item.getId(), recipient.getId()).isPresent()) {
                driveShareRepository.deleteByItem_IdAndRecipient_Id(item.getId(), recipient.getId());
                item.setSharedFile(driveShareRepository.countByItem_Id(item.getId()) > 0);
                affected += 1;
            }
        }
        refreshSharedFlags(userId, fileIds);
        return DriveDtos.ActionResponse.builder()
                .action("cancel-share")
                .affectedCount(affected)
                .build();
    }

    @Transactional
    public DriveDtos.ActionResponse cancelAllShares(Long userId, List<Long> fileIds) {
        List<Long> normalizedIds = normalizeFileIds(fileIds);
        participantFence.lockOwnerForWrite(userId);
        int affected = 0;
        for (Long fileId : normalizedIds) {
            DriveItem item = lockOwnedFile(userId, fileId);
            driveService.ensureUnlocked(item);
            List<DriveShare> shares = driveShareRepository.findAllByItem_Id(item.getId());
            if (!shares.isEmpty()) {
                affected += shares.size();
                driveShareRepository.deleteAll(shares);
            }
            item.setSharedFile(false);
        }
        return DriveDtos.ActionResponse.builder()
                .action("cancel-all-shares")
                .affectedCount(affected)
                .build();
    }

    @Transactional
    public DriveDtos.FileItemResponse saveSharedFileToDrive(Long userId, Long fileId, Long parentId) {
        AppUser recipient = appUserRepository.findById(userId).filter(AppUser::isActive)
                .orElseThrow(() -> new NotFoundException("사용자 정보를 찾지 못했습니다."));
        DriveShare share = driveShareRepository.findByItem_IdAndRecipient_Id(fileId, userId)
                .orElseThrow(() -> new NotFoundException("공유된 파일을 찾지 못했습니다."));
        share = lockCurrentShare(share, userId, fileId);

        DriveItem sourceItem = share.getItem();
        if (!sourceItem.isFile()) {
            throw new BadRequestException("파일만 내 드라이브로 저장할 수 있습니다.");
        }

        if (sourceItem.isTrashed()) {
            throw new BadRequestException("Shared file is no longer available.");
        }

        ensureDownloadAllowed(share);
        DriveItem parent = resolveOwnedFolder(userId, parentId);
        String targetObjectKey = "drive/" + userId + "/" + sourceItem.getStoredName();
        if (Objects.equals(sourceItem.getOwner().getId(), userId)) {
            targetObjectKey = "drive/" + userId + "/" + System.currentTimeMillis() + "-" + sourceItem.getStoredName();
        }
        driveStorageService.copyObject(sourceItem.getStoragePath(), targetObjectKey);

        DriveItem copiedItem = new DriveItem();
        copiedItem.setOwner(recipient);
        copiedItem.setParent(parent);
        copiedItem.setItemType(DriveItemType.FILE);
        copiedItem.setOriginalName(sourceItem.getOriginalName());
        copiedItem.setExtension(sourceItem.getExtension());
        copiedItem.setStoredName(extractStoredName(targetObjectKey));
        copiedItem.setStoragePath(targetObjectKey);
        copiedItem.setStorageBucket(driveStorageService.resolveBucket());
        copiedItem.setFileSize(sourceItem.getFileSize());
        copiedItem.setSharedFile(false);
        return driveService.toItemResponse(driveItemRepository.save(copiedItem));
    }

    @Transactional(propagation = Propagation.NEVER)
    public DriveService.DriveFilePayload downloadSharedFile(Long userId, Long fileId) {
        return downloadSharedFile(userId, fileId, null);
    }

    @Transactional(propagation = Propagation.NEVER)
    public DriveService.DriveFilePayload downloadSharedFile(
            Long userId,
            Long fileId,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata
    ) {
        return downloadTransactions.execute(audit -> {
            DriveShare share = resolveDownloadShare(userId, fileId, metadata, audit);
            DriveItem item = share.getItem();
            item.setLastAccessedAt(LocalDateTime.now());
            DriveService.DriveFilePayload payload = driveService.createFilePayload(item);
            recordDirectShareAccess(share, userId, "success", metadata, audit);
            return payload;
        });
    }

    @Transactional(propagation = Propagation.NEVER)
    public String getSharedFileDownloadUrl(Long userId, Long fileId) {
        return getSharedFileDownloadUrl(userId, fileId, null);
    }

    @Transactional(propagation = Propagation.NEVER)
    public String getSharedFileDownloadUrl(
            Long userId,
            Long fileId,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata
    ) {
        return downloadTransactions.execute(audit -> {
            resolveDownloadShare(userId, fileId, metadata, audit);
            return "/api/file/share/shared/" + fileId + "/download";
        });
    }

    private DriveShare resolveDownloadShare(Long userId, Long fileId,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata, DriveDownloadTransactions.Audit audit) {
        DriveShare share = driveShareRepository.findByItem_IdAndRecipient_Id(fileId, userId).orElse(null);
        if (share == null) {
            recordDirectShareAccess(null, fileId, null, userId, "not_found", metadata, audit);
            throw new NotFoundException("Shared file not found.");
        }
        share = lockCurrentShare(share, userId, fileId);
        validateSharedFileForDownload(share, userId, metadata, audit);
        ensureDownloadAllowed(share, userId, metadata, audit);
        return share;
    }

    @Transactional
    public DriveService.ThumbnailPayload loadSharedThumbnail(Long userId, Long fileId, Integer width) {
        DriveItem item = getSharedFile(userId, fileId);
        String contentType = resolveContentType(item.getExtension());
        if (!contentType.startsWith("image/")) {
            return null;
        }

        byte[] sourceBytes = driveStorageService.loadObjectBytes(item.getStoragePath());
        return imageThumbnailService.createPreparedThumbnails(sourceBytes, contentType, List.of(width == null ? 320 : width)).stream()
                .findFirst()
                .map(thumbnail -> new DriveService.ThumbnailPayload(
                        thumbnail.bytes(),
                        thumbnail.contentType(),
                        "\"" + item.getId() + "-" + item.getLastModifiedAt() + "-" + thumbnail.width() + "\"",
                        item.getLastModifiedAt() != null
                                ? item.getLastModifiedAt().atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
                                : System.currentTimeMillis()
                ))
                .orElse(null);
    }

    private DriveItem getSharedFile(Long userId, Long fileId) {
        DriveShare share = driveShareRepository.findByItem_IdAndRecipient_Id(fileId, userId)
                .orElseThrow(() -> new NotFoundException("Shared file not found."));
        share = lockCurrentShare(share, userId, fileId);
        return validateSharedFile(share);
    }

    private DriveShare lockCurrentShare(DriveShare share, Long recipientId, Long fileId) {
        if (share.getOwner() == null || share.getOwner().getId() == null || share.getRecipient() == null
                || !Objects.equals(share.getRecipient().getId(), recipientId)) {
            throw new NotFoundException("Shared file not found.");
        }
        Long ownerId = share.getOwner().getId();
        participantFence.lockForAccess(ownerId, recipientId);
        try {
            entities.refresh(share, LockModeType.PESSIMISTIC_WRITE);
            DriveItem item = share.getItem();
            if (item == null || item.getId() == null) throw new NotFoundException("Shared file not found.");
            entities.refresh(item, LockModeType.PESSIMISTIC_WRITE);
            if (!Objects.equals(item.getId(), fileId) || item.getOwner() == null
                    || !Objects.equals(item.getOwner().getId(), ownerId)
                    || share.getOwner() == null || !Objects.equals(share.getOwner().getId(), ownerId)
                    || share.getRecipient() == null || !Objects.equals(share.getRecipient().getId(), recipientId)) {
                throw new NotFoundException("Shared file not found.");
            }
            return share;
        } catch (EntityNotFoundException missing) {
            throw new NotFoundException("Shared file not found.");
        }
    }

    private DriveItem lockOwnedFile(Long userId, Long fileId) {
        DriveItem item = driveService.getOwnedFile(userId, fileId);
        try {
            entities.refresh(item, LockModeType.PESSIMISTIC_WRITE);
        } catch (EntityNotFoundException missing) {
            throw new NotFoundException("드라이브 항목을 찾지 못했습니다.");
        }
        if (item.getOwner() == null || !Objects.equals(item.getOwner().getId(), userId)) {
            throw new NotFoundException("드라이브 항목을 찾지 못했습니다.");
        }
        if (!item.isFile()) throw new BadRequestException("파일만 사용할 수 있습니다.");
        return item;
    }

    private DriveItem getDownloadableSharedFile(Long userId, Long fileId) {
        DriveShare share = driveShareRepository.findByItem_IdAndRecipient_Id(fileId, userId)
                .orElseThrow(() -> new NotFoundException("Shared file not found."));
        DriveItem item = validateSharedFile(share);
        ensureDownloadAllowed(share);
        return item;
    }

    private DriveItem validateSharedFile(DriveShare share) {
        DriveItem item = share.getItem();
        if (item == null || !item.isFile()) {
            throw new BadRequestException("Only shared files can be accessed.");
        }
        if (item.isTrashed()) {
            throw new BadRequestException("Shared file is no longer available.");
        }
        return item;
    }

    private void ensureDownloadAllowed(DriveShare share) {
        if (!effectivePermission(share).canDownload()) {
            throw new BadRequestException("Shared file permission does not allow download.");
        }
    }

    private DriveItem validateSharedFileForDownload(
            DriveShare share,
            Long recipientId,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata,
            DriveDownloadTransactions.Audit audit
    ) {
        try {
            return validateSharedFile(share);
        } catch (RuntimeException exception) {
            recordDirectShareAccess(share, recipientId, "unavailable", metadata, audit);
            throw exception;
        }
    }

    private void ensureDownloadAllowed(
            DriveShare share,
            Long recipientId,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata,
            DriveDownloadTransactions.Audit audit
    ) {
        if (!effectivePermission(share).canDownload()) {
            recordDirectShareAccess(share, recipientId, "permission_denied", metadata, audit);
            throw new BadRequestException("Shared file permission does not allow download.");
        }
    }

    private void recordDirectShareAccess(
            DriveShare share,
            Long recipientId,
            String status,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata,
            DriveDownloadTransactions.Audit audit
    ) {
        Long shareId = share != null ? share.getId() : null;
        DriveItem item = share != null ? share.getItem() : null;
        Long itemId = item != null ? item.getId() : null;
        Long ownerId = item != null && item.getOwner() != null ? item.getOwner().getId() : null;
        recordDirectShareAccess(shareId, itemId, ownerId, recipientId, status, metadata, audit);
    }

    private void recordDirectShareAccess(
            Long shareId,
            Long itemId,
            Long ownerId,
            Long recipientId,
            String status,
            DriveDownloadLinkAccessLogService.AccessMetadata metadata,
            DriveDownloadTransactions.Audit audit
    ) {
        audit.add(status, () -> driveDownloadLinkAccessLogService.recordDirectShareAccess(
                shareId, itemId, ownerId, recipientId, status, metadata));
    }
    private void refreshSharedFlags(Long userId, List<Long> fileIds) {
        for (Long fileId : normalizeFileIds(fileIds)) {
            DriveItem item = driveService.getOwnedFile(userId, fileId);
            item.setSharedFile(driveShareRepository.countByItem_Id(item.getId()) > 0);
        }
    }

    private DriveDtos.SharedFileResponse toSharedFileResponse(DriveShare share) {
        DriveItem item = share.getItem();
        return DriveDtos.SharedFileResponse.builder()
                .id(share.getId())
                .fileId(item.getId())
                .fileOriginName(item.getOriginalName())
                .fileFormat(item.getExtension())
                .fileSize(item.getFileSize())
                .ownerLoginId(share.getOwner().getLoginId())
                .ownerDisplayName(share.getOwner().getDisplayName())
                .permission(effectivePermission(share).name())
                .sharedAt(share.getCreatedAt())
                .downloadUrl("/api/file/share/shared/" + item.getId() + "/download")
                .thumbnailUrl("/api/file/share/shared/" + item.getId() + "/thumbnail?cache=private-v2")
                .build();
    }

    private DriveDtos.ShareInfoResponse toShareInfoResponse(DriveShare share) {
        return DriveDtos.ShareInfoResponse.builder()
                .shareId(share.getId())
                .recipientUserId(share.getRecipient().getId())
                .recipientLoginId(share.getRecipient().getLoginId())
                .recipientDisplayName(share.getRecipient().getDisplayName())
                .permission(effectivePermission(share).name())
                .createdAt(share.getCreatedAt())
                .build();
    }

    private DriveSharePermission normalizePermission(String permissionValue) {
        if (!StringUtils.hasText(permissionValue)) {
            return DriveSharePermission.DOWNLOAD;
        }
        try {
            return DriveSharePermission.valueOf(permissionValue.trim().toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw new BadRequestException("Unsupported share permission. Use VIEW, DOWNLOAD, or EDIT.");
        }
    }

    private DriveSharePermission effectivePermission(DriveShare share) {
        return share.getPermission() == null ? DriveSharePermission.DOWNLOAD : share.getPermission();
    }

    private DriveItem resolveOwnedFolder(Long ownerId, Long parentId) {
        if (parentId == null) {
            return null;
        }
        DriveItem parent = driveItemRepository.findByIdAndOwner_Id(parentId, ownerId)
                .orElseThrow(() -> new NotFoundException("대상 폴더를 찾지 못했습니다."));
        if (!parent.isFolder()) {
            throw new BadRequestException("폴더만 상위 위치로 선택할 수 있습니다.");
        }
        driveService.ensureUnlocked(parent);
        return parent;
    }

    private List<Long> normalizeFileIds(List<Long> fileIds) {
        if (fileIds == null || fileIds.isEmpty()) {
            throw new BadRequestException("파일을 선택해 주세요.");
        }
        // Withdrawal cleanup also locks items in ascending order. Keeping the same
        // order for multi-file share mutations avoids cyclic item-lock waits.
        return fileIds.stream().filter(Objects::nonNull).distinct().sorted().toList();
    }

    private String safeLoginId(String loginId) {
        String normalized = loginId == null ? "" : loginId.trim();
        if (!StringUtils.hasText(normalized)) {
            throw new BadRequestException("공유 대상 로그인 ID를 입력해 주세요.");
        }
        return normalized;
    }

    private String extractStoredName(String objectKey) {
        int separatorIndex = objectKey.lastIndexOf('/');
        return separatorIndex >= 0 ? objectKey.substring(separatorIndex + 1) : objectKey;
    }

    private String resolveContentType(String extension) {
        String normalized = extension == null ? "" : extension.trim().toLowerCase(Locale.ROOT);
        return switch (normalized) {
            case "jpg", "jpeg" -> MediaType.IMAGE_JPEG_VALUE;
            case "png" -> MediaType.IMAGE_PNG_VALUE;
            case "gif" -> MediaType.IMAGE_GIF_VALUE;
            case "webp" -> "image/webp";
            case "bmp" -> "image/bmp";
            case "svg" -> "image/svg+xml";
            case "pdf" -> MediaType.APPLICATION_PDF_VALUE;
            case "gpx", "xml" -> "application/gpx+xml";
            case "txt", "md", "csv", "json" -> MediaType.TEXT_PLAIN_VALUE;
            default -> MediaType.APPLICATION_OCTET_STREAM_VALUE;
        };
    }
}
