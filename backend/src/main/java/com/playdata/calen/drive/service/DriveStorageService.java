package com.playdata.calen.drive.service;

import com.playdata.calen.common.config.MinioProperties;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.ServiceUnavailableException;
import com.playdata.calen.drive.dto.DriveDtos;
import io.minio.CopyObjectArgs;
import io.minio.CopySource;
import io.minio.GetObjectArgs;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.StatObjectArgs;
import io.minio.errors.ErrorResponseException;
import io.minio.http.Method;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

@Service
@Slf4j
public class DriveStorageService {

    private static final Map<String, List<String>> EXTENSION_CONTENT_TYPES = Map.ofEntries(
            Map.entry("jpg", List.of("image/jpeg", "image/jpg", "image/pjpeg")),
            Map.entry("jpeg", List.of("image/jpeg", "image/jpg", "image/pjpeg")),
            Map.entry("png", List.of("image/png")),
            Map.entry("gif", List.of("image/gif")),
            Map.entry("webp", List.of("image/webp")),
            Map.entry("bmp", List.of("image/bmp", "image/x-ms-bmp")),
            Map.entry("pdf", List.of("application/pdf")),
            Map.entry("txt", List.of("text/plain")),
            Map.entry("csv", List.of("text/csv", "application/csv", "text/plain")),
            Map.entry("json", List.of("application/json", "text/json", "text/plain")),
            Map.entry("zip", List.of("application/zip", "application/x-zip-compressed")),
            Map.entry("xlsx", List.of("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")),
            Map.entry("xls", List.of("application/vnd.ms-excel")),
            Map.entry("docx", List.of("application/vnd.openxmlformats-officedocument.wordprocessingml.document")),
            Map.entry("doc", List.of("application/msword")),
            Map.entry("pptx", List.of("application/vnd.openxmlformats-officedocument.presentationml.presentation")),
            Map.entry("ppt", List.of("application/vnd.ms-powerpoint")),
            Map.entry("mp4", List.of("video/mp4")),
            Map.entry("mov", List.of("video/quicktime")),
            Map.entry("mp3", List.of("audio/mpeg")),
            Map.entry("wav", List.of("audio/wav", "audio/x-wav"))
    );
    private static final List<String> GENERIC_CONTENT_TYPES = List.of("application/octet-stream", "binary/octet-stream");
    private static final Set<String> MISSING_OBJECT_ERROR_CODES = Set.of("NoSuchKey", "NoSuchObject");
    private static final String STORAGE_NOT_CONFIGURED_MESSAGE = "드라이브 저장소가 설정되지 않았습니다. 관리자 페이지에서 MinIO 환경변수를 확인해 주세요.";
    private static final String STORAGE_UNAVAILABLE_MESSAGE = "드라이브 저장소에 연결할 수 없습니다. 관리자 페이지에서 MinIO 상태와 환경변수를 확인해 주세요.";

    private final ObjectProvider<MinioClient> minioClientProvider;
    private final ObjectProvider<MinioClient> presignedMinioClientProvider;
    private final MinioProperties minioProperties;

    public DriveStorageService(
            ObjectProvider<MinioClient> minioClientProvider,
            @Qualifier("minioPresignedClient") ObjectProvider<MinioClient> presignedMinioClientProvider,
            MinioProperties minioProperties
    ) {
        this.minioClientProvider = minioClientProvider;
        this.presignedMinioClientProvider = presignedMinioClientProvider;
        this.minioProperties = minioProperties;
    }

    public List<DriveDtos.UploadChunkResponse> initUpload(Long ownerId, List<DriveDtos.UploadInitRequest> requests) {
        if (ownerId == null || ownerId <= 0 || requests == null || requests.isEmpty()) {
            throw new BadRequestException("업로드할 파일 정보를 확인해 주세요.");
        }

        List<PreparedUploadRequest> preparedRequests = requests.stream()
                .map(this::prepareUploadRequest)
                .toList();
        ensureStorageConfigured();

        List<DriveDtos.UploadChunkResponse> responses = new ArrayList<>();
        for (PreparedUploadRequest preparedRequest : preparedRequests) {
            String storedName = buildStoredName(preparedRequest.extension());
            String objectKey = "drive/" + ownerId + "/" + storedName;

            responses.add(DriveDtos.UploadChunkResponse.builder()
                    .fileOriginName(preparedRequest.originName())
                    .fileSaveName(storedName)
                    .fileFormat(preparedRequest.extension())
                    .fileSize(Math.max(0L, preparedRequest.request().fileSize() == null ? 0L : preparedRequest.request().fileSize()))
                    .contentType(preparedRequest.contentType())
                    .parentId(preparedRequest.request().parentId())
                    .relativePath(preparedRequest.request().relativePath())
                    .lastModified(preparedRequest.request().lastModified())
                    .presignedUploadUrl(generateUploadUrl(objectKey))
                    .presignedUrlExpiresIn(minioProperties.getPresignedUrlExpirySeconds())
                    .objectKey(objectKey)
                    .finalObjectKey(objectKey)
                    .partitionIndex(1)
                    .partitionCount(1)
                    .partitioned(false)
                    .uploaded(false)
                    .build());
        }
        return responses;
    }
    public DriveDtos.UploadCompleteResponse completeUpload(DriveDtos.UploadCompleteRequest request) {
        ensureStorageConfigured();
        if (request == null || !StringUtils.hasText(request.finalObjectKey())) {
            throw new BadRequestException("업로드 완료 정보를 확인해 주세요.");
        }
        ensureObjectExists(request.finalObjectKey());

        return DriveDtos.UploadCompleteResponse.builder()
                .fileOriginName(normalizeOriginName(request.fileOriginName()))
                .fileSaveName(extractStoredName(request.finalObjectKey()))
                .fileFormat(normalizeExtension(request.fileFormat(), request.fileOriginName()))
                .finalObjectKey(request.finalObjectKey())
                .build();
    }

    public DriveDtos.ActionResponse abortUpload(Long ownerId, DriveDtos.UploadAbortRequest request) {
        if (ownerId == null || ownerId <= 0) {
            throw new BadRequestException("Upload owner is invalid.");
        }
        List<String> targets = abortTargets(request);
        ensureObjectKeysOwnedBy(ownerId, targets);
        ensureStorageConfigured();
        deleteObjects(targets);
        return DriveDtos.ActionResponse.builder()
                .action("abort-upload")
                .affectedCount(targets.size())
                .build();
    }

    static List<String> abortTargets(DriveDtos.UploadAbortRequest request) {
        List<String> targets = new ArrayList<>();
        if (request != null) {
            if (StringUtils.hasText(request.finalObjectKey())) {
                targets.add(request.finalObjectKey());
            }
            if (request.chunkObjectKeys() != null) {
                targets.addAll(request.chunkObjectKeys().stream().filter(StringUtils::hasText).toList());
            }
        }
        return targets;
    }

    void ensureObjectKeysOwnedBy(Long ownerId, List<String> objectKeys) {
        String expectedPrefix = "drive/" + ownerId + "/";
        boolean hasForeignObject = objectKeys.stream()
                .anyMatch(objectKey -> !objectKey.startsWith(expectedPrefix));
        if (hasForeignObject) {
            throw new BadRequestException("Upload object key is outside the current user drive scope.");
        }
    }

    public byte[] loadObjectBytes(String objectKey) {
        ensureStorageConfigured();
        try (InputStream inputStream = minioClient().getObject(
                GetObjectArgs.builder()
                        .bucket(resolveBucket())
                        .object(objectKey)
                        .build())) {
            return inputStream.readAllBytes();
        } catch (Exception exception) {
            throw new BadRequestException("파일을 불러오지 못했습니다.");
        }
    }

    public InputStream openObjectStream(String objectKey) {
        ensureStorageConfigured();
        try {
            return minioClient().getObject(GetObjectArgs.builder()
                    .bucket(resolveBucket()).object(objectKey).build());
        } catch (Exception exception) {
            throw new BadRequestException("파일을 불러오지 못했습니다.");
        }
    }

    public long resolveObjectSize(String objectKey) {
        ensureStorageConfigured();
        try {
            return minioClient().statObject(
                    StatObjectArgs.builder()
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .build()
            ).size();
        } catch (Exception exception) {
            throw new BadRequestException("저장된 파일 정보를 찾지 못했습니다.");
        }
    }

    public boolean objectExists(String objectKey) {
        ensureStorageConfigured();
        try {
            minioClient().statObject(
                    StatObjectArgs.builder()
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .build()
            );
            return true;
        } catch (ErrorResponseException exception) {
            if (isMissingObject(exception)) {
                return false;
            }
            log.error("Failed to verify drive object. bucket={}, objectKey={}, code={}", resolveBucket(), objectKey, minioErrorCode(exception), exception);
            throw new ServiceUnavailableException(STORAGE_UNAVAILABLE_MESSAGE);
        } catch (Exception exception) {
            log.error("Failed to verify drive object. bucket={}, objectKey={}", resolveBucket(), objectKey, exception);
            throw new ServiceUnavailableException(STORAGE_UNAVAILABLE_MESSAGE);
        }
    }

    public void ensureObjectExists(String objectKey) {
        if (!objectExists(objectKey)) {
            throw new BadRequestException("업로드된 파일을 찾지 못했습니다.");
        }
    }

    public void deleteObject(String objectKey) {
        if (!StringUtils.hasText(objectKey) || !supportsStorage()) {
            return;
        }
        try {
            minioClient().removeObject(
                    RemoveObjectArgs.builder()
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .build()
            );
        } catch (Exception ignored) {
            // Deleting a missing object should not break the flow.
        }
    }

    // Used by the durable cleanup worker: missing is success, other failures must be retried.
    void deleteQueuedObject(String bucket, String objectKey) {
        try {
            minioClient().removeObject(RemoveObjectArgs.builder().bucket(bucket).object(objectKey).build());
        } catch (ErrorResponseException failure) {
            if (!"NoSuchKey".equals(minioErrorCode(failure))) {
                throw new IllegalStateException("Drive storage cleanup failed.", failure);
            }
        } catch (Exception failure) {
            throw new IllegalStateException("Drive storage cleanup failed.", failure);
        }
    }

    public void deleteObjects(List<String> objectKeys) {
        if (objectKeys == null) {
            return;
        }
        objectKeys.stream()
                .filter(StringUtils::hasText)
                .distinct()
                .forEach(this::deleteObject);
    }

    public void uploadObject(String objectKey, byte[] bytes, String contentType) {
        ensureStorageConfigured();
        try (ByteArrayInputStream inputStream = new ByteArrayInputStream(bytes)) {
            minioClient().putObject(
                    PutObjectArgs.builder()
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .stream(inputStream, bytes.length, -1)
                            .contentType(contentType)
                            .build()
            );
        } catch (Exception exception) {
            throw new BadRequestException("파일을 저장하지 못했습니다.");
        }
    }

    public void copyObject(String sourceObjectKey, String targetObjectKey) {
        ensureStorageConfigured();
        try {
            minioClient().copyObject(
                    CopyObjectArgs.builder()
                            .bucket(resolveBucket())
                            .object(targetObjectKey)
                            .source(CopySource.builder()
                                    .bucket(resolveBucket())
                                    .object(sourceObjectKey)
                                    .build())
                            .build()
            );
        } catch (Exception exception) {
            throw new BadRequestException("공유 파일을 내 드라이브로 복사하지 못했습니다.");
        }
    }

    public String generateDownloadUrl(String objectKey) {
        ensureStorageConfigured();
        try {
            return presignedMinioClient().getPresignedObjectUrl(
                    GetPresignedObjectUrlArgs.builder()
                            .method(Method.GET)
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .expiry(minioProperties.getPresignedUrlExpirySeconds())
                            .build()
            );
        } catch (Exception exception) {
            log.error("Failed to generate drive download URL. bucket={}, objectKey={}", resolveBucket(), objectKey, exception);
            throw new BadRequestException("다운로드 링크를 만들지 못했습니다.");
        }
    }

    public String generateDownloadUrl(String objectKey, String fileName, String contentType) {
        ensureStorageConfigured();
        Map<String, String> extraQueryParams = buildDownloadResponseQueryParams(fileName, contentType);
        try {
            GetPresignedObjectUrlArgs.Builder argsBuilder = GetPresignedObjectUrlArgs.builder()
                    .method(Method.GET)
                    .bucket(resolveBucket())
                    .object(objectKey)
                    .expiry(minioProperties.getPresignedUrlExpirySeconds());
            if (!extraQueryParams.isEmpty()) {
                argsBuilder.extraQueryParams(extraQueryParams);
            }
            return presignedMinioClient().getPresignedObjectUrl(argsBuilder.build());
        } catch (Exception exception) {
            log.error("Failed to generate drive download URL. bucket={}, objectKey={}", resolveBucket(), objectKey, exception);
            throw new BadRequestException("Could not create a download link.");
        }
    }

    public String buildProfileImageObjectKey(Long userId) {
        return "drive-profile/" + userId + "/profile.png";
    }

    public String resolveBucket() {
        String driveBucket = minioProperties.getBucket_cloud();
        if (StringUtils.hasText(driveBucket)) {
            return driveBucket;
        }
        return minioProperties.getBucket_work();
    }

    public boolean supportsStorage() {
        return minioClientProvider.getIfAvailable() != null
                && StringUtils.hasText(minioProperties.getEndpoint())
                && StringUtils.hasText(minioProperties.getAccessKey())
                && StringUtils.hasText(minioProperties.getSecretKey())
                && StringUtils.hasText(resolveBucket());
    }

    private MinioClient minioClient() {
        MinioClient client = minioClientProvider.getIfAvailable();
        if (client == null) {
            throw new ServiceUnavailableException(STORAGE_NOT_CONFIGURED_MESSAGE);
        }
        return client;
    }

    private MinioClient presignedMinioClient() {
        MinioClient client = presignedMinioClientProvider.getIfAvailable();
        if (client == null || !StringUtils.hasText(minioProperties.getPublicEndpoint())) {
            throw new ServiceUnavailableException(STORAGE_NOT_CONFIGURED_MESSAGE);
        }
        return client;
    }

    private void ensureStorageConfigured() {
        if (!supportsStorage()) {
            throw new ServiceUnavailableException(STORAGE_NOT_CONFIGURED_MESSAGE);
        }
    }

    private boolean isMissingObject(ErrorResponseException exception) {
        return MISSING_OBJECT_ERROR_CODES.contains(minioErrorCode(exception));
    }

    private String minioErrorCode(ErrorResponseException exception) {
        return exception != null && exception.errorResponse() != null ? exception.errorResponse().code() : "";
    }
    private String generateUploadUrl(String objectKey) {
        try {
            return presignedMinioClient().getPresignedObjectUrl(
                    GetPresignedObjectUrlArgs.builder()
                            .method(Method.PUT)
                            .bucket(resolveBucket())
                            .object(objectKey)
                            .expiry(minioProperties.getPresignedUrlExpirySeconds())
                            .build()
            );
        } catch (Exception exception) {
            log.error("Failed to generate drive upload URL. bucket={}, objectKey={}", resolveBucket(), objectKey, exception);
            throw new ServiceUnavailableException(STORAGE_UNAVAILABLE_MESSAGE);
        }
    }

    private Map<String, String> buildDownloadResponseQueryParams(String fileName, String contentType) {
        Map<String, String> queryParams = new LinkedHashMap<>();
        if (StringUtils.hasText(fileName)) {
            queryParams.put("response-content-disposition", buildAttachmentDisposition(fileName.trim()));
        }
        if (StringUtils.hasText(contentType)) {
            queryParams.put("response-content-type", contentType.trim());
        }
        return queryParams;
    }

    private String buildAttachmentDisposition(String fileName) {
        String asciiName = fileName
                .replace('\\', '_')
                .replace('/', '_')
                .replace('"', '\'')
                .replaceAll("\\p{Cntrl}+", "_")
                .replaceAll("[^\\x20-\\x7E]", "_")
                .trim();
        if (!StringUtils.hasText(asciiName)) {
            asciiName = "download";
        }
        String encodedName = URLEncoder.encode(fileName, StandardCharsets.UTF_8).replace("+", "%20");
        return "attachment; filename=\"" + asciiName + "\"; filename*=UTF-8''" + encodedName;
    }

    private String normalizeOriginName(String value) {
        String normalized = value == null ? "" : value.trim();
        if (!StringUtils.hasText(normalized)) {
            throw new BadRequestException("파일 이름을 확인해 주세요.");
        }
        if (normalized.length() > 255 || normalized.contains("..") || normalized.contains("/") || normalized.contains("\\")) {
            throw new BadRequestException("허용되지 않는 파일 이름입니다.");
        }
        return normalized;
    }

    private String normalizeExtension(String fileFormat, String originName) {
        String normalized = StringUtils.hasText(fileFormat) ? fileFormat.trim().toLowerCase(Locale.ROOT) : "";
        if (!normalized.isEmpty()) {
            return normalized.replaceAll("^\\.+", "");
        }
        int dotIndex = originName.lastIndexOf('.');
        if (dotIndex >= 0 && dotIndex < originName.length() - 1) {
            return originName.substring(dotIndex + 1).toLowerCase(Locale.ROOT);
        }
        return "bin";
    }

    private PreparedUploadRequest prepareUploadRequest(DriveDtos.UploadInitRequest request) {
        if (request == null) {
            throw new BadRequestException("업로드할 파일 정보를 확인해 주세요.");
        }
        String originName = normalizeOriginName(request.fileOriginName());
        String extension = normalizeExtension(request.fileFormat(), originName);
        String contentType = normalizeContentType(request.contentType());
        validateContentTypeMatchesExtension(extension, contentType);
        return new PreparedUploadRequest(request, originName, extension, contentType);
    }

    private String normalizeContentType(String contentType) {
        if (!StringUtils.hasText(contentType)) {
            return "application/octet-stream";
        }
        return contentType.trim().toLowerCase(Locale.ROOT).split(";", 2)[0].trim();
    }

    private void validateContentTypeMatchesExtension(String extension, String contentType) {
        if (!StringUtils.hasText(extension) || !StringUtils.hasText(contentType) || GENERIC_CONTENT_TYPES.contains(contentType)) {
            return;
        }
        List<String> allowedContentTypes = EXTENSION_CONTENT_TYPES.get(extension.toLowerCase(Locale.ROOT));
        if (allowedContentTypes != null && !allowedContentTypes.contains(contentType)) {
            throw new BadRequestException("File extension and content type do not match.");
        }
    }
    private String buildStoredName(String extension) {
        String safeExtension = StringUtils.hasText(extension) ? extension : "bin";
        return UUID.randomUUID() + "." + safeExtension;
    }

    private String extractStoredName(String objectKey) {
        int separatorIndex = objectKey.lastIndexOf('/');
        return separatorIndex >= 0 ? objectKey.substring(separatorIndex + 1) : objectKey;
    }

    private record PreparedUploadRequest(
            DriveDtos.UploadInitRequest request,
            String originName,
            String extension,
            String contentType
    ) {
    }
}
