package com.playdata.calen.ledger.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.domain.CategoryDetail;
import com.playdata.calen.ledger.domain.CategoryGroup;
import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.dto.LedgerExcelPreviewResponse;
import com.playdata.calen.ledger.adapter.support.PreparedLedgerWorkbookFormat.*;
import com.playdata.calen.ledger.adapter.support.LedgerWorkbookPreviewMapper;
import com.playdata.calen.ledger.application.port.in.AnalyzeLedgerWorkbookUseCase;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.SourceReference;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookPreviewPolicy;
import com.playdata.calen.ledger.domain.policy.LedgerWorkbookCellValues;
import com.playdata.calen.ledger.repository.CategoryDetailRepository;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.ss.util.NumberToTextConverter;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.web.multipart.MultipartFile;

@Service
@RequiredArgsConstructor
public class LedgerAiExcelImportService {

    private static final long MAX_EXCEL_FILE_SIZE_BYTES = 20L * 1024L * 1024L;
    private static final int MAX_WORKBOOK_ROWS = 2000;
    private static final int MAX_CELLS_PER_ROW = 64;
    private static final int MAX_VISIBLE_SHEETS = 24;
    private static final int MAX_WORKBOOK_TEXT = 600_000;
    private static final int MAX_ROW_TEXT = 12_000;

    private final AppUserService appUserService;
    private final LedgerAiAnalysisProperties aiProperties;
    private final ObjectMapper objectMapper;
    private final CategoryGroupRepository categoryGroupRepository;
    private final CategoryDetailRepository categoryDetailRepository;
    private final PaymentMethodRepository paymentMethodRepository;
    private final AnalyzeLedgerWorkbookUseCase workbookAnalysis;

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public LedgerExcelPreviewResponse preview(Long userId, MultipartFile file) {
        return analyzePreparedInput(prepareInput(userId, file), () -> { appUserService.getRequiredUser(userId); return true; });
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public String prepareInput(Long userId, MultipartFile file) {
        return prepareInput(userId, file, null);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public String prepareInput(Long userId, MultipartFile file, List<Integer> selectedSheets) {
        return prepareInput(userId, file, selectedSheets, true);
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public String prepareInput(Long userId, MultipartFile file, List<Integer> selectedSheets, boolean requiresAi) {
        appUserService.getRequiredUser(userId);
        validateFile(file);
        if (requiresAi) validateAiReady();

        WorkbookPayload workbookPayload;
        try (InputStream inputStream = file.getInputStream(); Workbook workbook = WorkbookFactory.create(inputStream)) {
            workbookPayload = selectedSheets == null ? buildWorkbookPayload(userId, defaultFileName(file), workbook)
                    : buildWorkbookPayload(userId, defaultFileName(file), workbook, selectedSheets);
            workbookPayload.payload().put("sourceFingerprint", fingerprint(file));
        } catch (IOException exception) {
            throw new BadRequestException("AI Excel import failed to read the Excel file.");
        }
        try { return objectMapper.writeValueAsString(workbookPayload); }
        catch (JsonProcessingException failure) { throw new BadRequestException("Excel 분석 입력을 저장할 수 없습니다."); }
    }

    private static String fingerprint(MultipartFile file) throws IOException {
        try {
            var digest = java.security.MessageDigest.getInstance("SHA-256");
            try (var stream = new java.security.DigestInputStream(file.getInputStream(), digest)) {
                stream.transferTo(java.io.OutputStream.nullOutputStream());
            }
            return java.util.HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException failure) { throw new IllegalStateException(failure); }
    }

    public record SheetOption(int index, String name) {}
    public record WorkbookInspection(List<SheetOption> sheets, int hiddenSheetCount, int maxSelectableSheets, boolean aiAvailable) {}

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public WorkbookInspection inspect(Long userId, MultipartFile file) {
        appUserService.getRequiredUser(userId);
        validateFile(file);
        try (InputStream input = file.getInputStream(); Workbook workbook = WorkbookFactory.create(input)) {
            var sheets = new ArrayList<SheetOption>();
            int hidden = 0;
            for (int i = 0; i < workbook.getNumberOfSheets(); i++) {
                if (workbook.isSheetHidden(i) || workbook.isSheetVeryHidden(i)) hidden++;
                else sheets.add(new SheetOption(i, workbook.getSheetName(i)));
            }
            return new WorkbookInspection(List.copyOf(sheets), hidden, MAX_VISIBLE_SHEETS, aiProperties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT));
        } catch (IOException | org.apache.poi.EncryptedDocumentException exception) {
            throw new BadRequestException("엑셀을 열 수 없습니다. 파일 형식과 암호 잠금을 확인해 주세요.");
        }
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public LedgerExcelPreviewResponse analyzePreparedInput(String preparedInput) {
        return LedgerWorkbookPreviewMapper.response(workbookAnalysis.analyze(preparedInput));
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public LedgerExcelPreviewResponse analyzePreparedInput(String preparedInput, java.util.function.BooleanSupplier canContinue) {
        return LedgerWorkbookPreviewMapper.response(workbookAnalysis.analyze(preparedInput, canContinue));
    }

    private void validateFile(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new BadRequestException("AI로 분석할 Excel 파일을 업로드해 주세요.");
        }
        if (file.getSize() > MAX_EXCEL_FILE_SIZE_BYTES) {
            throw new BadRequestException("Excel files must not exceed 20 MB.");
        }
        String fileName = defaultFileName(file).toLowerCase(Locale.ROOT);
        if (!(fileName.endsWith(".xlsx") || fileName.endsWith(".xls"))) {
            throw new BadRequestException("AI Excel 가져오기는 .xlsx 또는 .xls 파일만 지원합니다.");
        }
    }

    private void validateAiReady() {
        if (!aiProperties.isFeatureConfigured(LedgerAiFeature.EXCEL_IMPORT)) {
            throw new BadRequestException(aiProperties.featureStatusMessage(LedgerAiFeature.EXCEL_IMPORT));
        }
    }

    private WorkbookPayload buildWorkbookPayload(Long userId, String fileName, Workbook workbook) {
        return buildWorkbookPayload(userId, fileName, workbook, null);
    }

    private WorkbookPayload buildWorkbookPayload(Long userId, String fileName, Workbook workbook, List<Integer> selectedSheets) {
        Set<Integer> selection = selectedSheets == null ? null : new HashSet<>(selectedSheets);
        if (selection != null && (selection.isEmpty() || selection.size() > MAX_VISIBLE_SHEETS || selection.stream().anyMatch(index ->
                index == null || index < 0 || index >= workbook.getNumberOfSheets() || workbook.isSheetHidden(index) || workbook.isSheetVeryHidden(index)))) {
            throw new BadRequestException("표시 중인 시트 중에서 1개 이상, 최대 24개를 선택해 주세요.");
        }
        DataFormatter formatter = new DataFormatter(Locale.KOREA);
        formatter.setUseCachedValuesForFormulaCells(true);
        KnownLedgerChoices knownChoices = loadKnownLedgerChoices(userId);
        ObjectNode payload = objectMapper.createObjectNode();
        payload.put("contractVersion", 3);

        ArrayNode sheetsNode = payload.putArray("sheets");
        List<String> sheetNames = new ArrayList<>();
        Map<String, SourceReference> sourceReferencesById = new LinkedHashMap<>();
        Map<String, SourceReference> sourceReferencesByLocation = new LinkedHashMap<>();
        int includedRows = 0;
        int skippedRows = 0;
        int hiddenSheets = 0;
        int unselectedSheets = 0;
        int workbookText = 0;

        for (Sheet sheet : workbook) {
            int sheetIndex = workbook.getSheetIndex(sheet);
            if (workbook.isSheetHidden(sheetIndex) || workbook.isSheetVeryHidden(sheetIndex)) {
                hiddenSheets++;
                continue;
            }
            if (selection != null && !selection.contains(sheetIndex)) { unselectedSheets++; continue; }
            if (sheetNames.size() >= MAX_VISIBLE_SHEETS) {
                throw new BadRequestException("표시 중인 시트가 24개를 넘습니다. 파일을 나눠 올려 주세요.");
            }
            ObjectNode sheetNode = sheetsNode.addObject();
            sheetNode.put("sheetName", sheet.getSheetName());
            addDateMerges(sheet, sheetNode.putArray("dateMerges"), formatter);
            ArrayNode rowsNode = sheetNode.putArray("rows");
            sheetNames.add(sheet.getSheetName());

            for (Row row : sheet) {
                int rowIndex = row.getRowNum();
                List<String> cells = readRowCells(row, formatter);
                if (cells.isEmpty()) {
                    skippedRows++;
                    continue;
                }
                if (includedRows >= MAX_WORKBOOK_ROWS) {
                    throw new BadRequestException("빈 줄을 제외한 엑셀 행이 2,000개를 넘습니다. 누락을 막기 위해 파일을 나눠 올려 주세요.");
                }

                ObjectNode rowNode = rowsNode.addObject();
                String sourceId = "sheet-" + sheetIndex + "-row-" + (rowIndex + 1);
                SourceReference sourceReference = new SourceReference(sourceId, sheet.getSheetName(), rowIndex + 1);
                sourceReferencesById.put(sourceId, sourceReference);
                sourceReferencesByLocation.put(sourceLocationKey(sheet.getSheetName(), rowIndex + 1), sourceReference);
                rowNode.put("sourceId", sourceId);
                rowNode.put("rowNumber", rowIndex + 1);
                ArrayNode cellsNode = rowNode.putArray("cells");
                cells.forEach(cellsNode::add);
                int rowText = rowNode.toString().length();
                workbookText += rowText;
                if (rowText > MAX_ROW_TEXT || workbookText > MAX_WORKBOOK_TEXT) {
                    throw new BadRequestException("엑셀의 셀 내용이 분석 한도를 넘습니다. 긴 메모나 불필요한 열을 줄이거나 파일을 나눠 올려 주세요.");
                }
                includedRows++;
            }
        }
        payload.put("hiddenSheetCount", hiddenSheets);
        payload.put("unselectedSheetCount", unselectedSheets);

        if (includedRows == 0) {
            throw new BadRequestException("AI가 분석할 수 있는 Excel 행이 없습니다.");
        }

        return new WorkbookPayload(
                fileName,
                String.join(", ", sheetNames),
                includedRows,
                skippedRows,
                knownChoices,
                Map.copyOf(sourceReferencesById),
                Map.copyOf(sourceReferencesByLocation),
                payload
        );
    }
    private void addDateMerges(Sheet sheet, ArrayNode dates, DataFormatter formatter) {
        for (var region : sheet.getMergedRegions()) {
            if (region.getFirstRow() == region.getLastRow() || region.getFirstColumn() != region.getLastColumn() || region.getFirstColumn() >= MAX_CELLS_PER_ROW) continue;
            Row row = sheet.getRow(region.getFirstRow());
            String text = row == null ? "" : readCellText(row.getCell(region.getFirstColumn()), formatter);
            if (LedgerWorkbookCellValues.date(text) == null) continue;
            if (dates.size() >= MAX_WORKBOOK_ROWS) throw new BadRequestException("병합된 날짜 범위가 너무 많습니다. 시트를 나눠 주세요.");
            dates.addObject().put("firstRow", region.getFirstRow() + 1).put("lastRow", region.getLastRow() + 1)
                    .put("column", region.getFirstColumn() + 1).put("value", text);
        }
    }

    private KnownLedgerChoices loadKnownLedgerChoices(Long userId) {
        List<String> paymentMethods = paymentMethodRepository.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(userId).stream()
                .map(PaymentMethod::getName)
                .filter(this::hasText)
                .limit(80)
                .toList();
        Map<String, Set<String>> categoryDetailsByGroup = new LinkedHashMap<>();
        ArrayNode categoriesPayload = objectMapper.createArrayNode();
        var groups = categoryGroupRepository.findAllByOwnerIdAndActiveTrueOrderByDisplayOrderAscIdAsc(userId).stream()
                .filter(group -> hasText(group.getName()))
                .limit(120)
                .toList();
        Map<Long, List<CategoryDetail>> details = groups.isEmpty() ? Map.of()
                : categoryDetailRepository.findAllByGroupIdInOrderByDisplayOrderAscIdAsc(groups.stream().map(group -> group.getId()).toList())
                .stream().collect(java.util.stream.Collectors.groupingBy(detail -> detail.getGroup().getId()));
        groups.forEach(group -> {
                    ObjectNode groupNode = categoriesPayload.addObject();
                    groupNode.put("entryType", group.getEntryType() == null ? "EXPENSE" : group.getEntryType().name());
                    groupNode.put("categoryGroupName", group.getName());
                    ArrayNode detailsNode = groupNode.putArray("details");
                    Set<String> detailNames = details.getOrDefault(group.getId(), List.of()).stream()
                            .map(CategoryDetail::getName)
                            .filter(this::hasText)
                            .limit(40)
                            .collect(java.util.stream.Collectors.toCollection(java.util.LinkedHashSet::new));
                    detailNames.forEach(detailsNode::add);
                    categoryDetailsByGroup.put(group.getName(), Set.copyOf(detailNames));
                });
        ArrayNode paymentMethodsPayload = objectMapper.createArrayNode();
        paymentMethods.forEach(paymentMethodsPayload::add);
        return new KnownLedgerChoices(
                Set.copyOf(paymentMethods),
                Map.copyOf(categoryDetailsByGroup),
                paymentMethodsPayload,
                categoriesPayload
        );
    }
    private List<String> readRowCells(Row row, DataFormatter formatter) {
        if (row == null || row.getLastCellNum() < 0) {
            return List.of();
        }
        List<String> cells = new ArrayList<>();
        boolean hasText = false;
        int lastCell = Math.min(row.getLastCellNum(), MAX_CELLS_PER_ROW);
        if (row.getLastCellNum() > MAX_CELLS_PER_ROW) {
            for (Cell cell : row) {
                if (cell.getColumnIndex() >= MAX_CELLS_PER_ROW && !readCellText(cell, formatter).isBlank()) {
                    throw new BadRequestException("64번째 열 이후에도 값이 있습니다. 분석에 필요한 열을 앞쪽으로 옮겨 주세요.");
                }
            }
        }
        for (int cellIndex = 0; cellIndex < lastCell; cellIndex++) {
            String value = readCellText(row.getCell(cellIndex), formatter);
            if (!value.isBlank()) {
                hasText = true;
            }
            cells.add(value);
        }
        while (!cells.isEmpty() && cells.get(cells.size() - 1).isBlank()) {
            cells.remove(cells.size() - 1);
        }
        return hasText ? cells : List.of();
    }

    private String readCellText(Cell cell, DataFormatter formatter) {
        if (cell == null) {
            return "";
        }
        var type = cell.getCellType() == org.apache.poi.ss.usermodel.CellType.FORMULA ? cell.getCachedFormulaResultType() : cell.getCellType();
        String formatted = formatter.formatCellValue(cell).replaceAll("\\R+", " ").trim();
        if (type == org.apache.poi.ss.usermodel.CellType.NUMERIC) {
            if (DateUtil.isCellDateFormatted(cell)) {
                var dateTime = cell.getLocalDateTimeCellValue();
                if (dateTime == null) return formatted;
                if (cell.getNumericCellValue() < 1) return dateTime.toLocalTime().toString();
                return dateTime.toLocalTime().equals(java.time.LocalTime.MIDNIGHT) ? dateTime.toLocalDate().toString() : dateTime.toString();
            }
            // Unsupported currency/percentage formats are review items, not KRW amounts.
            if (formatted.matches("(?i).*[\u0024€¥£%₫₽₹].*|.*\\b(?:USD|EUR|JPY|CNY|GBP)\\b.*")) return formatted;
            return new java.math.BigDecimal(NumberToTextConverter.toText(cell.getNumericCellValue())).toPlainString();
        }
        return formatted;
    }

    private String sourceLocationKey(String sheetName, int rowNumber) {
        return LedgerWorkbookPreviewPolicy.locationKey(sheetName,rowNumber);
    }
    private String defaultFileName(MultipartFile file) {
        return Optional.ofNullable(file.getOriginalFilename()).filter(this::hasText).orElse("ai-ledger-import.xlsx");
    }

    private boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

}
