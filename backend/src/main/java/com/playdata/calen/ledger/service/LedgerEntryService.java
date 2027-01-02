package com.playdata.calen.ledger.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.service.AppUserService;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.NotFoundException;
import com.playdata.calen.ledger.adapter.support.LedgerPreparationMapper;
import com.playdata.calen.ledger.application.port.in.PrepareLedgerEntryUseCase;
import com.playdata.calen.ledger.application.port.out.LedgerReferencesPort;
import com.playdata.calen.ledger.domain.CategoryDetail;
import com.playdata.calen.ledger.domain.CategoryGroup;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.LedgerEntryChangeAction;
import com.playdata.calen.ledger.domain.LedgerEntryChangeHistory;
import com.playdata.calen.ledger.domain.LedgerEntry;
import com.playdata.calen.ledger.domain.LedgerAdjustmentType;
import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.domain.PaymentMethodKind;
import com.playdata.calen.ledger.dto.LedgerAdjustmentGroupResponse;
import com.playdata.calen.ledger.dto.LedgerEntryBulkUpdateRequest;
import com.playdata.calen.ledger.dto.LedgerEntryBulkUpdateResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeFieldResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeHistoryDetailResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeHistoryPageResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeHistorySummaryResponse;
import com.playdata.calen.ledger.dto.LedgerEntryChangeItemResponse;
import com.playdata.calen.ledger.dto.LedgerEntryDateRangeResponse;
import com.playdata.calen.ledger.dto.LedgerExchangeRateResponse;
import com.playdata.calen.ledger.dto.LedgerEntryPageResponse;
import com.playdata.calen.ledger.dto.LedgerEntrySearchPageResponse;
import com.playdata.calen.ledger.dto.LedgerAdvancedSearchRequest;
import com.playdata.calen.ledger.dto.LedgerEntrySearchSummaryResponse;
import com.playdata.calen.ledger.dto.LedgerEntryRequest;
import com.playdata.calen.ledger.dto.LedgerEntryResponse;
import com.playdata.calen.ledger.dto.LedgerSplitPaymentRequest;
import com.playdata.calen.ledger.dto.LedgerSplitPaymentUpdateRequest;
import com.playdata.calen.ledger.repository.CategoryDetailRepository;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.LedgerEntryChangeHistoryRepository;
import com.playdata.calen.ledger.repository.LedgerEntryRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import com.playdata.calen.ledger.search.LedgerSearchExpression;
import com.playdata.calen.travel.dto.TravelExchangeRateResponse;
import com.playdata.calen.travel.service.ExchangeRateService;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.persistence.Tuple;
import jakarta.persistence.TypedQuery;
import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Expression;
import jakarta.persistence.criteria.Join;
import jakarta.persistence.criteria.JoinType;
import jakarta.persistence.criteria.Order;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import net.lingala.zip4j.ZipFile;
import net.lingala.zip4j.model.ZipParameters;
import net.lingala.zip4j.model.enums.CompressionLevel;
import net.lingala.zip4j.model.enums.CompressionMethod;
import net.lingala.zip4j.model.enums.EncryptionMethod;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;

import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class LedgerEntryService {
    private static final String MSG_RECORD_IMMUTABLE = "취소·환불 처리 기록은 직접 수정하거나 삭제할 수 없습니다. 원거래의 '거래 관리'에서 처리해 주세요.";
    private static final String MSG_LOCKED = "결제 취소·환불이 적용 중인 거래는 %s을(를) 바꿀 수 없습니다. 결제 취소 취소 또는 환불 취소 후 수정해 주세요.";
    private static final String MSG_DATE = "결제 취소·환불 처리일(%s)보다 늦은 날짜로 옮길 수 없습니다.";
    private static final String MSG_DELETE_ACTIVE = "결제 취소·환불이 적용 중인 거래는 삭제할 수 없습니다. 결제 취소 취소 또는 환불 취소 후 삭제해 주세요.";
    private static final String MSG_RECORD_RESTORE = "취소·환불 처리 기록은 원거래를 복구하면 함께 복구됩니다.";
    private static final String MSG_STRICT = "취소·환불 이력이 있는 거래는 일괄 수정·분할 묶음 수정·변경 이력 복구에서 제외됩니다. 거래 관리에서 개별로 수정해 주세요.";


    private final AppUserService appUserService;
    private final LedgerEntryRepository ledgerEntryRepository;
    private final LedgerEntryChangeHistoryRepository ledgerEntryChangeHistoryRepository;
    private final CategoryGroupRepository categoryGroupRepository;
    private final CategoryDetailRepository categoryDetailRepository;
    private final PaymentMethodRepository paymentMethodRepository;
    private final ExchangeRateService exchangeRateService;
    private final ObjectMapper objectMapper;
    private final PrepareLedgerEntryUseCase preparation;
    private final LedgerReferencesPort references;

    @PersistenceContext
    private EntityManager entityManager;

    private static final String INCOME_PAYMENT_METHOD_NAME = "-";
    private static final int MAX_SEARCH_PAGE_SIZE = 100;
    private static final int MAX_TRASH_PAGE_SIZE = 100;
    private static final int MAX_HISTORY_PAGE_SIZE = 50;
    private static final String EMPTY_HISTORY_SNAPSHOT_JSON = "[]";
    private static final String FIELD_ENTRY_DATE = "entryDate";
    private static final String FIELD_ENTRY_TIME = "entryTime";
    private static final String FIELD_TITLE = "title";
    private static final String FIELD_MEMO = "memo";
    private static final String FIELD_AMOUNT = "amount";
    private static final String FIELD_FOREIGN_CURRENCY = "foreignCurrency";
    private static final String FIELD_FOREIGN_AMOUNT = "foreignAmount";
    private static final String FIELD_EXCHANGE_RATE = "exchangeRate";
    private static final String FIELD_EXCHANGE_RATE_DATE = "exchangeRateDate";
    private static final String FIELD_EXCHANGE_RATE_PROVIDER = "exchangeRateProvider";
    private static final String FIELD_ENTRY_TYPE = "entryType";
    private static final String FIELD_CATEGORY_GROUP = "categoryGroup";
    private static final String FIELD_CATEGORY_DETAIL = "categoryDetail";
    private static final String FIELD_PAYMENT_METHOD = "paymentMethod";
    private static final String FIELD_TRAVEL_PLAN_ID = "travelPlanId";
    private static final String FIELD_TRAVEL_RECORD_ID = "travelRecordId";

    public List<LedgerEntryResponse> getEntries(Long userId, LocalDate from, LocalDate to) {
        appUserService.getRequiredUser(userId);
        DateRange range = normalizeRange(from, to);
        return ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(userId, range.from(), range.to()).stream()
                .map(this::toResponse)
                .toList();
    }

    public LedgerEntryPageResponse getDeletedEntries(Long userId, int page, int size) {
        appUserService.getRequiredUser(userId);
        int safePage = Math.max(page, 0);
        int safeSize = Math.min(Math.max(size, 1), MAX_TRASH_PAGE_SIZE);

        Page<LedgerEntry> resultPage = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNotNullAndAdjustmentTypeIsNullOrderByDeletedAtDescEntryDateDescIdDesc(
                userId,
                PageRequest.of(safePage, safeSize)
        );

        return new LedgerEntryPageResponse(
                resultPage.getContent().stream()
                        .map(this::toResponse)
                        .toList(),
                resultPage.getNumber(),
                resultPage.getSize(),
                resultPage.getTotalElements(),
                resultPage.getTotalPages()
        );
    }

    public LedgerEntrySearchPageResponse searchEntries(
            Long userId,
            LocalDate from,
            LocalDate to,
            String keyword,
            EntryType entryType,
            Long paymentMethodId,
            Long categoryGroupId,
            Long categoryDetailId,
            boolean paymentMethodOther,
            boolean categoryGroupOther,
            boolean categoryDetailOther,
            BigDecimal minAmount,
            BigDecimal maxAmount,
            boolean keywordSpaceAnd,
            String sortBy,
            int page,
            int size
    ) {
        return searchEntriesWithExpression(userId, from, to, LedgerSearchExpression.parse(keyword, keywordSpaceAnd), entryType,
                paymentMethodId, categoryGroupId, categoryDetailId, paymentMethodOther, categoryGroupOther,
                categoryDetailOther, minAmount, maxAmount, sortBy, page, size);
    }

    public LedgerEntrySearchPageResponse advancedSearchEntries(Long userId, LedgerAdvancedSearchRequest request) {
        if (request == null) throw new com.playdata.calen.common.exception.BadRequestException("검색 조건을 입력해 주세요.");
        return searchEntriesWithExpression(userId, request.from(), request.to(),
                LedgerSearchExpression.advanced(request.conditions(), request.fields()), request.entryType(),
                request.paymentMethodId(), request.categoryGroupId(), request.categoryDetailId(),
                request.paymentMethodOther(), request.categoryGroupOther(), request.categoryDetailOther(),
                request.minAmount(), request.maxAmount(), request.sortBy() == null ? "DATE_DESC" : request.sortBy(),
                request.page() == null ? 0 : request.page(), request.size() == null ? 100 : request.size());
    }

    private LedgerEntrySearchPageResponse searchEntriesWithExpression(Long userId, LocalDate from, LocalDate to,
            LedgerSearchExpression searchExpression, EntryType entryType, Long paymentMethodId, Long categoryGroupId,
            Long categoryDetailId, boolean paymentMethodOther, boolean categoryGroupOther, boolean categoryDetailOther,
            BigDecimal minAmount, BigDecimal maxAmount, String sortBy, int page, int size) {
        appUserService.getRequiredUser(userId);
        DateRange range = normalizeRange(from, to);
        int safePage = Math.max(page, 0);
        int safeSize = Math.min(Math.max(size, 1), MAX_SEARCH_PAGE_SIZE);
        Pageable pageable = PageRequest.of(safePage, safeSize, resolveSearchSort(sortBy));

        List<LedgerEntry> resultContent = searchEntriesByCriteria(
                userId,
                range,
                searchExpression,
                entryType,
                paymentMethodId,
                categoryGroupId,
                categoryDetailId,
                paymentMethodOther,
                categoryGroupOther,
                categoryDetailOther,
                minAmount,
                maxAmount,
                sortBy,
                pageable
        );

        SearchSummaryValues summaryAggregate = summarizeEntriesByCriteria(
                userId,
                range,
                searchExpression,
                entryType,
                paymentMethodId,
                categoryGroupId,
                categoryDetailId,
                paymentMethodOther,
                categoryGroupOther,
                categoryDetailOther,
                minAmount,
                maxAmount
        );
        BigDecimal income = summaryAggregate == null ? BigDecimal.ZERO : nullToZero(summaryAggregate.income());
        BigDecimal expense = summaryAggregate == null ? BigDecimal.ZERO : nullToZero(summaryAggregate.expense());
        long totalElements = summaryAggregate == null ? 0L : summaryAggregate.entryCount();
        int totalPages = totalElements == 0L ? 0 : (int) Math.ceil((double) totalElements / safeSize);
        LedgerEntrySearchSummaryResponse summary = new LedgerEntrySearchSummaryResponse(
                income,
                expense,
                income.subtract(expense),
                totalElements
        );

        return new LedgerEntrySearchPageResponse(
                resultContent.stream()
                        .map(this::toResponse)
                        .toList(),
                safePage,
                safeSize,
                totalElements,
                totalPages,
                summary
        );
    }

    private List<LedgerEntry> searchEntriesByCriteria(
            Long userId,
            DateRange range,
            LedgerSearchExpression searchExpression,
            EntryType entryType,
            Long paymentMethodId,
            Long categoryGroupId,
            Long categoryDetailId,
            boolean paymentMethodOther,
            boolean categoryGroupOther,
            boolean categoryDetailOther,
            BigDecimal minAmount,
            BigDecimal maxAmount,
            String sortBy,
            Pageable pageable
    ) {
        CriteriaBuilder criteriaBuilder = entityManager.getCriteriaBuilder();
        CriteriaQuery<LedgerEntry> criteriaQuery = criteriaBuilder.createQuery(LedgerEntry.class);
        Root<LedgerEntry> entry = criteriaQuery.from(LedgerEntry.class);
        entry.fetch(FIELD_CATEGORY_GROUP, JoinType.INNER);
        entry.fetch(FIELD_CATEGORY_DETAIL, JoinType.LEFT);
        entry.fetch(FIELD_PAYMENT_METHOD, JoinType.INNER);
        LedgerSearchJoins joins = joinSearchFields(entry);

        criteriaQuery.select(entry)
                .where(buildSearchWherePredicate(
                        criteriaBuilder,
                        entry,
                        joins,
                        userId,
                        range,
                        searchExpression,
                        entryType,
                        paymentMethodId,
                        categoryGroupId,
                        categoryDetailId,
                        paymentMethodOther,
                        categoryGroupOther,
                        categoryDetailOther,
                        minAmount,
                        maxAmount
                ))
                .orderBy(resolveSearchCriteriaOrders(criteriaBuilder, entry, sortBy));

        TypedQuery<LedgerEntry> contentQuery = entityManager.createQuery(criteriaQuery);
        contentQuery.setFirstResult((int) pageable.getOffset());
        contentQuery.setMaxResults(pageable.getPageSize());
        return contentQuery.getResultList();
    }

    private SearchSummaryValues summarizeEntriesByCriteria(
            Long userId,
            DateRange range,
            LedgerSearchExpression searchExpression,
            EntryType entryType,
            Long paymentMethodId,
            Long categoryGroupId,
            Long categoryDetailId,
            boolean paymentMethodOther,
            boolean categoryGroupOther,
            boolean categoryDetailOther,
            BigDecimal minAmount,
            BigDecimal maxAmount
    ) {
        CriteriaBuilder criteriaBuilder = entityManager.getCriteriaBuilder();
        CriteriaQuery<Tuple> criteriaQuery = criteriaBuilder.createTupleQuery();
        Root<LedgerEntry> entry = criteriaQuery.from(LedgerEntry.class);
        LedgerSearchJoins joins = joinSearchFields(entry);
        Expression<BigDecimal> incomeAmount = criteriaBuilder.<BigDecimal>selectCase()
                .when(criteriaBuilder.and(criteriaBuilder.isFalse(entry.get("financiallyExcluded")),
                        criteriaBuilder.equal(entry.<EntryType>get(FIELD_ENTRY_TYPE), EntryType.INCOME)), entry.<BigDecimal>get(FIELD_AMOUNT))
                .otherwise(BigDecimal.ZERO);
        Expression<BigDecimal> expenseAmount = criteriaBuilder.<BigDecimal>selectCase()
                .when(criteriaBuilder.and(criteriaBuilder.isFalse(entry.get("financiallyExcluded")),
                        criteriaBuilder.equal(entry.<EntryType>get(FIELD_ENTRY_TYPE), EntryType.EXPENSE)), entry.<BigDecimal>get(FIELD_AMOUNT))
                .otherwise(BigDecimal.ZERO);

        criteriaQuery.multiselect(
                        criteriaBuilder.coalesce(criteriaBuilder.sum(incomeAmount), BigDecimal.ZERO).alias("income"),
                        criteriaBuilder.coalesce(criteriaBuilder.sum(expenseAmount), BigDecimal.ZERO).alias("expense"),
                        criteriaBuilder.count(entry).alias("entryCount")
                )
                .where(buildSearchWherePredicate(
                        criteriaBuilder,
                        entry,
                        joins,
                        userId,
                        range,
                        searchExpression,
                        entryType,
                        paymentMethodId,
                        categoryGroupId,
                        categoryDetailId,
                        paymentMethodOther,
                        categoryGroupOther,
                        categoryDetailOther,
                        minAmount,
                        maxAmount
                ));

        Tuple tuple = entityManager.createQuery(criteriaQuery).getSingleResult();
        return new SearchSummaryValues(
                tuple.get("income", BigDecimal.class),
                tuple.get("expense", BigDecimal.class),
                tuple.get("entryCount", Long.class)
        );
    }

    private Predicate buildSearchWherePredicate(
            CriteriaBuilder criteriaBuilder,
            Root<LedgerEntry> entry,
            LedgerSearchJoins joins,
            Long userId,
            DateRange range,
            LedgerSearchExpression searchExpression,
            EntryType entryType,
            Long paymentMethodId,
            Long categoryGroupId,
            Long categoryDetailId,
            boolean paymentMethodOther,
            boolean categoryGroupOther,
            boolean categoryDetailOther,
            BigDecimal minAmount,
            BigDecimal maxAmount
    ) {
        List<Predicate> predicates = new ArrayList<>();
        predicates.add(criteriaBuilder.equal(entry.get("owner").get("id"), userId));
        predicates.add(criteriaBuilder.isNull(entry.get("deletedAt")));
        predicates.add(criteriaBuilder.between(entry.<LocalDate>get(FIELD_ENTRY_DATE), range.from(), range.to()));
        if (!searchExpression.isEmpty()) {
            predicates.add(buildSearchExpressionPredicate(criteriaBuilder, entry, joins, searchExpression.root(), searchExpression.fields()));
        }
        if (entryType != null) {
            predicates.add(criteriaBuilder.equal(entry.<EntryType>get(FIELD_ENTRY_TYPE), entryType));
        }
        if (paymentMethodOther) {
            predicates.add(criteriaBuilder.isFalse(joins.paymentMethod().get("active")));
        } else if (paymentMethodId != null) {
            predicates.add(criteriaBuilder.equal(joins.paymentMethod().get("id"), paymentMethodId));
        }
        if (categoryGroupOther) {
            predicates.add(criteriaBuilder.isFalse(joins.categoryGroup().get("active")));
        } else if (categoryGroupId != null) {
            predicates.add(criteriaBuilder.equal(joins.categoryGroup().get("id"), categoryGroupId));
        }
        if (categoryDetailOther) {
            predicates.add(criteriaBuilder.or(
                    criteriaBuilder.isNull(joins.categoryDetail().get("id")),
                    criteriaBuilder.isFalse(joins.categoryDetail().get("active"))
            ));
        } else if (categoryDetailId != null) {
            predicates.add(criteriaBuilder.equal(joins.categoryDetail().get("id"), categoryDetailId));
        }
        if (minAmount != null) {
            predicates.add(criteriaBuilder.greaterThanOrEqualTo(entry.<BigDecimal>get(FIELD_AMOUNT), minAmount));
        }
        if (maxAmount != null) {
            predicates.add(criteriaBuilder.lessThanOrEqualTo(entry.<BigDecimal>get(FIELD_AMOUNT), maxAmount));
        }
        return criteriaBuilder.and(predicates.toArray(Predicate[]::new));
    }

    private Predicate buildSearchExpressionPredicate(
            CriteriaBuilder criteriaBuilder,
            Root<LedgerEntry> entry,
            LedgerSearchJoins joins,
            LedgerSearchExpression.Node node,
            java.util.Set<LedgerSearchExpression.SearchField> fields
    ) {
        if (node instanceof LedgerSearchExpression.TermNode termNode) {
            return buildSearchTermPredicate(criteriaBuilder, entry, joins, termNode.term(), fields);
        }
        if (node instanceof LedgerSearchExpression.AndNode andNode) {
            return criteriaBuilder.and(andNode.children().stream()
                    .map(child -> buildSearchExpressionPredicate(criteriaBuilder, entry, joins, child, fields))
                    .toArray(Predicate[]::new));
        }
        if (node instanceof LedgerSearchExpression.OrNode orNode) {
            return criteriaBuilder.or(orNode.children().stream()
                    .map(child -> buildSearchExpressionPredicate(criteriaBuilder, entry, joins, child, fields))
                    .toArray(Predicate[]::new));
        }
        if (node instanceof LedgerSearchExpression.NotNode notNode) {
            return criteriaBuilder.not(buildSearchExpressionPredicate(criteriaBuilder, entry, joins, notNode.child(), fields));
        }
        return criteriaBuilder.conjunction();
    }

    private Predicate buildSearchTermPredicate(
            CriteriaBuilder criteriaBuilder,
            Root<LedgerEntry> entry,
            LedgerSearchJoins joins,
            String term,
            java.util.Set<LedgerSearchExpression.SearchField> fields
    ) {
        String pattern = "%" + escapeLikePattern(term.toLowerCase(Locale.ROOT)) + "%";
        List<Predicate> terms = new ArrayList<>();
        if (fields.contains(LedgerSearchExpression.SearchField.TITLE)) terms.add(buildLikePredicate(criteriaBuilder, entry.get(FIELD_TITLE), pattern));
        if (fields.contains(LedgerSearchExpression.SearchField.MEMO)) terms.add(buildLikePredicate(criteriaBuilder, entry.get(FIELD_MEMO), pattern));
        if (fields.contains(LedgerSearchExpression.SearchField.CATEGORY_GROUP)) terms.add(buildLikePredicate(criteriaBuilder, joins.categoryGroup().get("name"), pattern));
        if (fields.contains(LedgerSearchExpression.SearchField.CATEGORY_DETAIL)) terms.add(buildLikePredicate(criteriaBuilder, joins.categoryDetail().get("name"), pattern));
        if (fields.contains(LedgerSearchExpression.SearchField.PAYMENT_METHOD)) terms.add(buildLikePredicate(criteriaBuilder, joins.paymentMethod().get("name"), pattern));
        return criteriaBuilder.or(terms.toArray(Predicate[]::new));
    }

    private Predicate buildLikePredicate(CriteriaBuilder criteriaBuilder, Expression<String> expression, String pattern) {
        return criteriaBuilder.like(
                criteriaBuilder.lower(criteriaBuilder.coalesce(expression, "")),
                pattern,
                '\\'
        );
    }

    private String escapeLikePattern(String value) {
        StringBuilder builder = new StringBuilder(value.length());
        for (int index = 0; index < value.length(); index++) {
            char ch = value.charAt(index);
            if (ch == '\\' || ch == '%' || ch == '_') {
                builder.append('\\');
            }
            builder.append(ch);
        }
        return builder.toString();
    }

    private List<Order> resolveSearchCriteriaOrders(CriteriaBuilder criteriaBuilder, Root<LedgerEntry> entry, String sortBy) {
        return switch (sortBy) {
            case "AMOUNT_DESC" -> List.of(
                    criteriaBuilder.desc(entry.<BigDecimal>get(FIELD_AMOUNT)),
                    criteriaBuilder.desc(entry.<LocalDate>get(FIELD_ENTRY_DATE)),
                    criteriaBuilder.desc(entry.get("id"))
            );
            case "AMOUNT_ASC" -> List.of(
                    criteriaBuilder.asc(entry.<BigDecimal>get(FIELD_AMOUNT)),
                    criteriaBuilder.desc(entry.<LocalDate>get(FIELD_ENTRY_DATE)),
                    criteriaBuilder.desc(entry.get("id"))
            );
            case "DATE_ASC" -> List.of(
                    criteriaBuilder.asc(entry.<LocalDate>get(FIELD_ENTRY_DATE)),
                    criteriaBuilder.asc(entry.<LocalTime>get(FIELD_ENTRY_TIME)),
                    criteriaBuilder.asc(entry.get("id"))
            );
            case "DATE_DESC" -> List.of(
                    criteriaBuilder.desc(entry.<LocalDate>get(FIELD_ENTRY_DATE)),
                    criteriaBuilder.desc(entry.<LocalTime>get(FIELD_ENTRY_TIME)),
                    criteriaBuilder.desc(entry.get("id"))
            );
            default -> List.of(
                    criteriaBuilder.desc(entry.<LocalDate>get(FIELD_ENTRY_DATE)),
                    criteriaBuilder.desc(entry.<LocalTime>get(FIELD_ENTRY_TIME)),
                    criteriaBuilder.desc(entry.get("id"))
            );
        };
    }

    private LedgerSearchJoins joinSearchFields(Root<LedgerEntry> entry) {
        return new LedgerSearchJoins(
                entry.join(FIELD_CATEGORY_GROUP, JoinType.INNER),
                entry.join(FIELD_CATEGORY_DETAIL, JoinType.LEFT),
                entry.join(FIELD_PAYMENT_METHOD, JoinType.INNER)
        );
    }
    public LedgerCsvExport exportEntriesCsv(Long userId, LocalDate from, LocalDate to) {
        appUserService.getRequiredUser(userId);
        if (from == null && to == null) {
            List<LedgerEntryResponse> entries = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(userId).stream()
                    .map(this::toResponse)
                    .toList();
            return new LedgerCsvExport(
                    LedgerCsvFormatter.buildAllFileName(),
                    LedgerCsvFormatter.format(entries),
                    StandardCharsets.UTF_8.name()
            );
        }

        DateRange range = normalizeRange(from, to);
        List<LedgerEntryResponse> entries = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(userId, range.from(), range.to()).stream()
                .map(this::toResponse)
                .toList();
        return new LedgerCsvExport(
                LedgerCsvFormatter.buildFileName(range.from(), range.to()),
                LedgerCsvFormatter.format(entries),
                StandardCharsets.UTF_8.name()
        );
    }

    public LedgerProtectedExport exportEntriesCsvProtected(Long userId, LocalDate from, LocalDate to, String secondaryPin) {
        AppUser user = appUserService.getRequiredUser(userId);
        appUserService.ensureSecondaryPinMatches(user, secondaryPin);

        LedgerCsvExport export = exportEntriesCsv(userId, from, to);
        return new LedgerProtectedExport(
                export.fileName() + ".zip",
                createPasswordProtectedZip(export.fileName(), export.content(), secondaryPin),
                "application/zip"
        );
    }

    public List<LedgerEntryResponse> getRecentEntries(Long userId) {
        appUserService.getRequiredUser(userId);
        return ledgerEntryRepository.findTop8ByOwnerIdAndDeletedAtIsNullOrderByEntryDateDescIdDesc(userId).stream()
                .map(this::toResponse)
                .toList();
    }

    public LedgerEntryDateRangeResponse getEntryDateRange(Long userId) {
        appUserService.getRequiredUser(userId);
        LocalDate earliestDate = ledgerEntryRepository.findTop1ByOwnerIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(userId)
                .map(LedgerEntry::getEntryDate)
                .orElse(null);
        LocalDate latestDate = ledgerEntryRepository.findTop1ByOwnerIdAndDeletedAtIsNullOrderByEntryDateDescIdDesc(userId)
                .map(LedgerEntry::getEntryDate)
                .orElse(null);
        return new LedgerEntryDateRangeResponse(earliestDate, latestDate);
    }

    // The account lookup owns a short read transaction; the rate provider must not hold its connection.
    @Transactional(propagation = Propagation.NEVER)
    public LedgerExchangeRateResponse getExchangeRate(Long userId, String currencyCode, LocalDate entryDate, LocalDateTime entryDateTime) {
        appUserService.getRequiredUser(userId);
        LocalDate rateDate = resolveExchangeRateDate(entryDate, entryDateTime);
        TravelExchangeRateResponse quote = exchangeRateService.getRateToKrw(currencyCode, rateDate);
        return new LedgerExchangeRateResponse(
                quote.currencyCode(),
                quote.rateToKrw(),
                quote.fetchedDate(),
                quote.available(),
                quote.provider()
        );
    }

    private LocalDate resolveExchangeRateDate(LocalDate entryDate, LocalDateTime entryDateTime) {
        if (entryDateTime != null) {
            return entryDateTime.toLocalDate();
        }
        return entryDate;
    }

    public LedgerEntryChangeHistoryPageResponse getChangeHistories(Long userId, int page, int size) {
        appUserService.getRequiredUser(userId);
        int safePage = Math.max(page, 0);
        int safeSize = Math.min(Math.max(size, 1), MAX_HISTORY_PAGE_SIZE);
        Page<LedgerEntryChangeHistory> resultPage = ledgerEntryChangeHistoryRepository.findAllByOwnerIdOrderByCreatedAtDescIdDesc(
                userId,
                PageRequest.of(safePage, safeSize)
        );

        return new LedgerEntryChangeHistoryPageResponse(
                resultPage.getContent().stream()
                        .map(this::toChangeHistorySummary)
                        .toList(),
                resultPage.getNumber(),
                resultPage.getSize(),
                resultPage.getTotalElements(),
                resultPage.getTotalPages()
        );
    }

    public LedgerEntryChangeHistoryDetailResponse getChangeHistory(Long userId, Long historyId) {
        appUserService.getRequiredUser(userId);
        LedgerEntryChangeHistory history = ledgerEntryChangeHistoryRepository.findByIdAndOwnerId(historyId, userId)
                .orElseThrow(() -> new NotFoundException("변경 이력을 찾을 수 없습니다."));
        return toChangeHistoryDetail(history);
    }

    @Transactional
    public LedgerEntryChangeHistoryDetailResponse restoreChangeHistory(Long userId, Long historyId) {
        AppUser owner = appUserService.getRequiredUserForWrite(userId);
        LedgerEntryChangeHistory history = ledgerEntryChangeHistoryRepository.findByIdAndOwnerId(historyId, userId)
                .orElseThrow(() -> new NotFoundException("변경 이력을 찾을 수 없습니다."));
        if (hasPatchHistory(history)) {
            return restorePatchChangeHistory(userId, owner, history);
        }

        List<LedgerEntrySnapshot> targetSnapshots = readSnapshots(history.getBeforeSnapshotJson());
        if (targetSnapshots.isEmpty()) {
            throw new BadRequestException("복구할 변경 이력이 비어 있습니다.");
        }

        Set<Long> targetIds = targetSnapshots.stream()
                .map(LedgerEntrySnapshot::id)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, LedgerEntry> entriesById = ledgerEntryRepository.findAllByOwnerIdAndIdIn(userId, targetIds).stream()
                .collect(Collectors.toMap(LedgerEntry::getId, entry -> entry));
        if (entriesById.size() != targetIds.size()) {
            throw new NotFoundException("복구할 거래 중 찾을 수 없는 거래가 있습니다.");
        }

        List<LedgerEntrySnapshot> beforeRestoreSnapshots = targetSnapshots.stream()
                .map(snapshot -> toSnapshot(entriesById.get(snapshot.id())))
                .toList();
        for (LedgerEntrySnapshot targetSnapshot : targetSnapshots) {
            applySnapshot(userId, entriesById.get(targetSnapshot.id()), targetSnapshot);
        }
        List<LedgerEntrySnapshot> afterRestoreSnapshots = targetSnapshots.stream()
                .map(snapshot -> toSnapshot(entriesById.get(snapshot.id())))
                .toList();

        LedgerEntryChangeHistory restoreHistory = recordChangeHistory(
                owner,
                LedgerEntryChangeAction.RESTORE,
                beforeRestoreSnapshots,
                afterRestoreSnapshots,
                "이력 #" + history.getId() + " 변경 전 상태로 복구"
        );
        return toChangeHistoryDetail(restoreHistory != null ? restoreHistory : history);
    }

    public LedgerEntryResponse getEntry(Long userId, Long entryId) {
        return ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .map(this::toResponse)
                .orElseThrow(() -> new NotFoundException("거래를 찾을 수 없습니다."));
    }

    public LedgerEntryResponse getEntryForSharing(Long userId, Long entryId) {
        LedgerEntry entry = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("거래를 찾을 수 없습니다."));
        if (entry.isFinanciallyExcluded() || entry.getAdjustmentType() != null) {
            throw new BadRequestException("취소·환불 처리 기록은 개별 공유할 수 없습니다.");
        }
        return toResponse(entry);
    }

    public List<LedgerEntryResponse> getAdjustmentHistory(Long userId, Long entryId) {
        appUserService.getRequiredUser(userId);
        LedgerEntry original = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("원거래를 찾을 수 없습니다."));
        if (original.getAdjustmentType() != null) throw new BadRequestException("원거래에서 처리 내역을 확인해 주세요.");
        return ledgerEntryRepository.findAllByOwnerIdAndAdjustmentOriginIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(userId, entryId)
                .stream().map(this::toResponse).toList();
    }

    /** Read-only: resolves any group member (original or adjustment record) to the original plus its full history. */
    public LedgerAdjustmentGroupResponse getAdjustmentGroup(Long userId, Long entryId) {
        appUserService.getRequiredUser(userId);
        LedgerEntry entry = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("거래를 찾을 수 없습니다."));
        LedgerEntry origin = entry.getAdjustmentType() == null ? entry
                : ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entry.getAdjustmentOriginId(), userId)
                    .orElseThrow(() -> new NotFoundException("원거래를 찾을 수 없습니다."));
        var items = ledgerEntryRepository
                .findAllByOwnerIdAndAdjustmentOriginIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(userId, origin.getId())
                .stream().map(this::toResponse).toList();
        return new LedgerAdjustmentGroupResponse(toResponse(origin), items);
    }

    /** Validate a sender's edited share without modifying a managed ledger entity. */
    public LedgerEntryResponse prepareEntryForSharing(Long userId, Long entryId, LedgerEntryRequest request) {
        LedgerEntryResponse original = getEntryForSharing(userId, entryId);
        LedgerEntry preview = new LedgerEntry(); // Not managed, persisted or merged.
        preview.setId(original.id());
        applyRequest(userId, preview, request, true);
        return toResponse(preview);
    }

    @Transactional
    public LedgerEntryResponse create(Long userId, LedgerEntryRequest request) {
        AppUser owner = appUserService.getRequiredUserForWrite(userId);
        LedgerEntry ledgerEntry = new LedgerEntry();
        ledgerEntry.setOwner(owner);
        applyRequest(userId, ledgerEntry, request);
        return toResponse(ledgerEntryRepository.save(ledgerEntry));
    }

    /** Each part is a real expense, so existing payment and category aggregates remain accurate. */
    @Transactional
    public List<LedgerEntryResponse> createSplitPayment(Long userId, LedgerSplitPaymentRequest request) {
        AppUser owner = appUserService.getRequiredUserForWrite(userId);
        if (request == null || request.requestId() == null || request.entry() == null
                || request.parts() == null || request.parts().size() < 2 || request.parts().size() > 10) {
            throw new BadRequestException("분할 결제는 2~10개의 결제수단을 입력해 주세요.");
        }
        LedgerEntryRequest base = request.entry();
        if (base.entryType() != EntryType.EXPENSE || base.entryDate() == null || base.categoryGroupId() == null
                || base.title() == null || base.title().isBlank() || base.travelRecordId() != null
                || (base.installmentMonths() != null && base.installmentMonths() != 0)
                || base.installmentInterestType() != null
                || (base.foreignCurrencyCode() != null && !base.foreignCurrencyCode().isBlank()
                    && !"KRW".equalsIgnoreCase(base.foreignCurrencyCode()))
                || base.foreignAmount() != null || base.exchangeRateToKrw() != null) {
            throw new BadRequestException("분할 결제는 원화 지출에서 사용할 수 있으며 여행 기록과 직접 연결할 수 없습니다.");
        }
        BigDecimal total = splitMoney(base.amount());
        BigDecimal sum = BigDecimal.ZERO;
        for (var part : request.parts()) {
            if (part == null || part.paymentMethodId() == null) throw new BadRequestException("각 결제수단을 선택해 주세요.");
            sum = sum.add(splitMoney(part.amount()));
        }
        if (sum.compareTo(total) != 0) throw new BadRequestException("결제수단별 금액의 합계가 전체 거래 금액과 일치해야 합니다.");

        String groupId = request.requestId().toString();
        String fingerprint = splitRequestHash(request);
        List<LedgerEntry> existing = ledgerEntryRepository.findAllByOwnerIdAndSplitPaymentGroupIdOrderBySplitPaymentIndexAsc(userId, groupId);
        if (!existing.isEmpty()) {
            if (existing.size() != request.parts().size() || existing.stream().anyMatch(item ->
                    item.getDeletedAt() != null || !fingerprint.equals(item.getSplitPaymentRequestHash()))) {
                throw new BadRequestException("이미 처리된 분할 결제 요청입니다. 내역을 확인해 주세요.");
            }
            return existing.stream().map(this::toResponse).toList();
        }

        List<LedgerEntryResponse> result = new ArrayList<>();
        for (int index = 0; index < request.parts().size(); index++) {
            var part = request.parts().get(index);
            var partial = new LedgerEntryRequest(base.entryDate(), base.entryTime(), base.title(), base.memo(),
                    part.amount(), null, null, null, EntryType.EXPENSE, base.categoryGroupId(), base.categoryDetailId(),
                    part.paymentMethodId(), base.travelPlanId(), null, part.installmentMonths(), part.installmentInterestType());
            LedgerEntry entry = new LedgerEntry();
            entry.setOwner(owner);
            applyRequest(userId, entry, partial);
            entry.setSplitPaymentGroupId(groupId);
            entry.setSplitPaymentIndex(index + 1);
            entry.setSplitPaymentCount(request.parts().size());
            entry.setSplitPaymentRequestHash(fingerprint);
            result.add(toResponse(ledgerEntryRepository.save(entry)));
        }
        return result;
    }

    private BigDecimal splitMoney(BigDecimal amount) {
        if (amount == null || amount.signum() <= 0 || amount.stripTrailingZeros().scale() > 2
                || amount.compareTo(new BigDecimal("9999999999999.99")) > 0) {
            throw new BadRequestException("금액은 0보다 크고 소수 둘째 자리 이하여야 합니다.");
        }
        return amount;
    }

    public record SplitPaymentGroup(String revision, List<LedgerEntryResponse> parts) { }

    @Transactional(readOnly = true)
    public SplitPaymentGroup getSplitPayment(Long userId, String groupId) {
        List<LedgerEntry> entries = splitGroup(userId, groupId);
        validateSplitEditable(entries);
        return new SplitPaymentGroup(splitRevision(entries), entries.stream().map(this::toResponse).toList());
    }

    private List<LedgerEntry> splitGroup(Long userId, String groupId) {
        List<LedgerEntry> entries = ledgerEntryRepository.findAllByOwnerIdAndSplitPaymentGroupIdOrderBySplitPaymentIndexAsc(userId, groupId);
        if (entries.isEmpty()) throw new NotFoundException("분할 결제를 찾을 수 없습니다.");
        return entries;
    }

    private String splitRevision(List<LedgerEntry> entries) {
        try {
            var state = entries.stream().map(entry -> java.util.Arrays.asList(toSnapshot(entry), entry.isHasAdjustmentHistory(), entry.getAdjustmentType())).toList();
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(objectMapper.writeValueAsBytes(state)));
        } catch (JsonProcessingException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException("분할 결제 상태를 확인할 수 없습니다.", exception);
        }
    }

    private void validateSplitEditable(List<LedgerEntry> entries) {
        if (entries.size() < 2 || entries.size() > 10) throw new BadRequestException("완전한 분할 결제 묶음만 수정할 수 있습니다.");
        LedgerEntry first = entries.get(0);
        for (int index = 0; index < entries.size(); index++) {
            LedgerEntry entry = entries.get(index);
            if (entry.getDeletedAt() != null) throw new BadRequestException("삭제된 결제수단이 있어 묶음 수정이 불가능합니다.");
            requireOrdinaryEditableEntry(entry);
            if (!Objects.equals(entry.getSplitPaymentCount(), entries.size()) || !Objects.equals(entry.getSplitPaymentIndex(), index + 1)
                    || !Objects.equals(entry.getEntryDate(), first.getEntryDate()) || !Objects.equals(entry.getEntryTime(), first.getEntryTime())
                    || !Objects.equals(entry.getTitle(), first.getTitle()) || !Objects.equals(entry.getMemo(), first.getMemo())
                    || entry.getEntryType() != EntryType.EXPENSE || !Objects.equals(entry.getCategoryGroup().getId(), first.getCategoryGroup().getId())
                    || !Objects.equals(entry.getCategoryDetail() == null ? null : entry.getCategoryDetail().getId(), first.getCategoryDetail() == null ? null : first.getCategoryDetail().getId())
                    || !Objects.equals(entry.getTravelPlanId(), first.getTravelPlanId()) || entry.getTravelRecordId() != null
                    || entry.getForeignAmount() != null || entry.getExchangeRateToKrw() != null
                    || (entry.getForeignCurrencyCode() != null && !entry.getForeignCurrencyCode().isBlank() && !"KRW".equalsIgnoreCase(entry.getForeignCurrencyCode()))) {
                throw new BadRequestException("결제수단별 내용이 다르거나 누락되어 묶음으로 수정할 수 없습니다. 각 수단을 확인해 주세요.");
            }
        }
    }

    @Transactional
    public List<LedgerEntryResponse> updateSplitPayment(Long userId, String groupId, LedgerSplitPaymentUpdateRequest update) {
        AppUser owner = appUserService.getRequiredUserForWrite(userId);
        List<LedgerEntry> entries = splitGroup(userId, groupId);
        if (!splitRevision(entries).equals(update.revision())) throw new BadRequestException("다른 곳에서 거래가 변경되었습니다. 다시 열어 확인해 주세요.");
        validateSplitEditable(entries);
        LedgerSplitPaymentRequest request = update.payment();
        LedgerEntryRequest base = request.entry();
        if (!groupId.equals(request.requestId().toString()) || request.parts().size() != entries.size()
                || base.entryType() != EntryType.EXPENSE || base.travelRecordId() != null
                || (base.foreignCurrencyCode() != null && !base.foreignCurrencyCode().isBlank() && !"KRW".equalsIgnoreCase(base.foreignCurrencyCode()))
                || base.foreignAmount() != null || base.exchangeRateToKrw() != null || base.installmentInterestType() != null
                || (base.installmentMonths() != null && base.installmentMonths() != 0)) {
            throw new BadRequestException("기존 결제수단 수를 유지하고 원화 지출로 수정해 주세요.");
        }
        BigDecimal sum = request.parts().stream().map(part -> splitMoney(part.amount())).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (splitMoney(base.amount()).compareTo(sum) != 0) throw new BadRequestException("결제수단별 금액 합계가 전체 금액과 일치해야 합니다.");
        List<LedgerEntrySnapshot> before = entries.stream().map(this::toSnapshot).toList();
        String fingerprint = splitRequestHash(request);
        for (int index = 0; index < entries.size(); index++) {
            var part = request.parts().get(index);
            var partial = new LedgerEntryRequest(base.entryDate(), base.entryTime(), base.title(), base.memo(), part.amount(), null, null, null,
                    EntryType.EXPENSE, base.categoryGroupId(), base.categoryDetailId(), part.paymentMethodId(), base.travelPlanId(), null,
                    part.installmentMonths(), part.installmentInterestType());
            applyRequest(userId, entries.get(index), partial);
            entries.get(index).setSplitPaymentRequestHash(fingerprint);
        }
        recordChangeHistory(owner, LedgerEntryChangeAction.UPDATE, before, entries.stream().map(this::toSnapshot).toList(), "분할 결제 수정");
        return entries.stream().map(this::toResponse).toList();
    }

    private String splitRequestHash(LedgerSplitPaymentRequest request) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(objectMapper.writeValueAsBytes(request)));
        } catch (JsonProcessingException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException("분할 결제 요청을 확인할 수 없습니다.", exception);
        }
    }

    @Transactional
    public LedgerEntryResponse update(Long userId, Long entryId, LedgerEntryRequest request) {
        appUserService.getRequiredUserForWrite(userId);
        LedgerEntry ledgerEntry = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("거래를 찾을 수 없습니다."));
        if (ledgerEntry.getAdjustmentType() != null) throw new BadRequestException(MSG_RECORD_IMMUTABLE);
        List<LedgerEntry> records = adjustmentRecordsOf(userId, ledgerEntry);
        boolean limited = LedgerEntryEditPolicy.hasActiveAdjustment(ledgerEntry, records);
        if (limited) {
            List<String> changed = LedgerEntryEditPolicy.lockedFieldChanges(ledgerEntry, request);
            if (!changed.isEmpty()) {
                throw new BadRequestException(MSG_LOCKED.formatted(String.join("·", changed)));
            }
            var limit = LedgerEntryEditPolicy.earliestActiveRecordDate(records);
            if (limit.isPresent() && request.entryDate().isAfter(limit.get())) {
                throw new BadRequestException(MSG_DATE.formatted(limit.get()));
            }
        }
        LedgerEntrySnapshot beforeSnapshot = toSnapshot(ledgerEntry);
        applyRequest(userId, ledgerEntry, request);
        if (limited) {
            // applyRequest recomputes the KRW amount and exchange metadata; the request was verified to match stored values.
            ledgerEntry.setAmount(beforeSnapshot.amount());
            ledgerEntry.setForeignCurrencyCode(beforeSnapshot.foreignCurrencyCode());
            ledgerEntry.setForeignAmount(beforeSnapshot.foreignAmount());
            ledgerEntry.setExchangeRateToKrw(beforeSnapshot.exchangeRateToKrw());
            ledgerEntry.setExchangeRateDate(beforeSnapshot.exchangeRateDate());
            ledgerEntry.setExchangeRateProvider(beforeSnapshot.exchangeRateProvider());
        }
        LedgerEntrySnapshot afterSnapshot = toSnapshot(ledgerEntry);
        recordChangeHistory(
                ledgerEntry.getOwner(),
                LedgerEntryChangeAction.UPDATE,
                List.of(beforeSnapshot),
                List.of(afterSnapshot),
                buildUpdateSummary(beforeSnapshot, afterSnapshot)
        );
        return toResponse(ledgerEntry);
    }

    private List<LedgerEntry> adjustmentRecordsOf(Long userId, LedgerEntry origin) {
        if (!origin.isHasAdjustmentHistory()) return List.of();
        return ledgerEntryRepository.findAllByOwnerIdAndAdjustmentOriginIdAndDeletedAtIsNullOrderByEntryDateAscIdAsc(userId, origin.getId());
    }

    @Transactional
    public LedgerEntryBulkUpdateResponse bulkUpdate(Long userId, LedgerEntryBulkUpdateRequest request) {
        AppUser owner = appUserService.getRequiredUserForWrite(userId);
        Set<Long> targetIds = new LinkedHashSet<>(request.entryIds());
        if (targetIds.isEmpty()) {
            throw new BadRequestException("변경할 거래를 선택해 주세요.");
        }
        if (request.categoryGroupId() == null && request.paymentMethodId() == null) {
            throw new BadRequestException("변경할 대분류나 결제수단을 선택해 주세요.");
        }
        if (request.categoryGroupId() == null && request.categoryDetailId() != null) {
            throw new BadRequestException("소분류를 변경하려면 대분류도 함께 선택해 주세요.");
        }

        List<LedgerEntry> entries = ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndIdIn(userId, targetIds);
        if (entries.size() != targetIds.size()) {
            throw new NotFoundException("선택한 거래 중 변경할 수 없는 거래가 있습니다.");
        }
        entries.forEach(this::requireOrdinaryEditableEntry);

        List<LedgerEntrySnapshot> beforeSnapshots = entries.stream()
                .map(this::toSnapshot)
                .toList();

        CategoryGroup targetGroup = null;
        CategoryDetail targetDetail = null;
        if (request.categoryGroupId() != null) {
            targetGroup = categoryGroupRepository.findByIdAndOwnerId(request.categoryGroupId(), userId)
                    .orElseThrow(() -> new NotFoundException("대분류를 찾을 수 없습니다."));

            if (request.categoryDetailId() != null) {
                targetDetail = categoryDetailRepository.findByIdAndGroupOwnerId(request.categoryDetailId(), userId)
                        .orElseThrow(() -> new NotFoundException("소분류를 찾을 수 없습니다."));
                if (!targetDetail.getGroup().getId().equals(targetGroup.getId())) {
                    throw new BadRequestException("소분류가 선택한 대분류에 속하지 않습니다.");
                }
            }
        }

        PaymentMethod targetPaymentMethod = null;
        if (request.paymentMethodId() != null) {
            targetPaymentMethod = paymentMethodRepository.findByIdAndOwnerId(request.paymentMethodId(), userId)
                    .orElseThrow(() -> new NotFoundException("결제수단을 찾을 수 없습니다."));
        }

        for (LedgerEntry entry : entries) {
            EntryType finalEntryType = targetGroup != null ? targetGroup.getEntryType() : entry.getEntryType();
            if (entry.getSplitPaymentGroupId() != null && finalEntryType != EntryType.EXPENSE) {
                throw new BadRequestException("분할 결제 내역은 지출로만 관리할 수 있습니다.");
            }
            PaymentMethod finalPayment = targetPaymentMethod != null ? targetPaymentMethod : entry.getPaymentMethod();
            if (entry.getInstallmentMonths() != null && (finalEntryType != EntryType.EXPENSE
                    || finalPayment.getKind() != PaymentMethodKind.CARD)) {
                throw new BadRequestException("할부 정보가 있는 거래는 개별 수정에서 할부를 해제한 뒤 결제수단을 변경해 주세요.");
            }
            entry.setEntryType(finalEntryType);

            if (targetGroup != null) {
                entry.setCategoryGroup(targetGroup);
                entry.setCategoryDetail(targetDetail);
            }

            if (finalEntryType == EntryType.INCOME) {
                entry.setPaymentMethod(resolvePaymentMethod(userId, EntryType.INCOME, null));
            } else if (targetPaymentMethod != null) {
                entry.setPaymentMethod(targetPaymentMethod);
            }
            if (finalEntryType != EntryType.EXPENSE || entry.getPaymentMethod().getKind() != PaymentMethodKind.CARD) {
                entry.setInstallmentMonths(null);
            }
        }

        List<LedgerEntrySnapshot> afterSnapshots = entries.stream()
                .map(this::toSnapshot)
                .toList();
        recordChangeHistory(
                owner,
                LedgerEntryChangeAction.BULK_UPDATE,
                beforeSnapshots,
                afterSnapshots,
                entries.size() + "건 일괄 수정"
        );

        return new LedgerEntryBulkUpdateResponse(entries.size());
    }

    @Transactional
    public void delete(Long userId, Long entryId, boolean permanent) {
        appUserService.getRequiredUserForWrite(userId);
        LedgerEntry ledgerEntry = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("거래를 찾을 수 없습니다."));
        if (ledgerEntry.getAdjustmentType() != null) throw new BadRequestException(MSG_RECORD_IMMUTABLE);
        List<LedgerEntry> records = adjustmentRecordsOf(userId, ledgerEntry);
        if (LedgerEntryEditPolicy.hasActiveAdjustment(ledgerEntry, records)) {
            throw new BadRequestException(MSG_DELETE_ACTIVE);
        }
        if (permanent) {
            ledgerEntryRepository.deleteAll(records);
            ledgerEntryRepository.delete(ledgerEntry);
            return;
        }
        // The same whole-second timestamp lets restore identify the reverted history trashed together with the original.
        LocalDateTime now = LocalDateTime.now().withNano(0);
        records.forEach(record -> record.setDeletedAt(now));
        ledgerEntry.setDeletedAt(now);
    }

    @Transactional
    public LedgerEntryResponse restore(Long userId, Long entryId) {
        appUserService.getRequiredUserForWrite(userId);
        LedgerEntry ledgerEntry = ledgerEntryRepository.findByIdAndOwnerIdAndDeletedAtIsNotNull(entryId, userId)
                .orElseThrow(() -> new NotFoundException("복구할 내역을 찾을 수 없습니다."));
        if (ledgerEntry.getAdjustmentType() != null) throw new BadRequestException(MSG_RECORD_RESTORE);
        if (ledgerEntry.isHasAdjustmentHistory()) {
            ledgerEntryRepository.findAllByOwnerIdAndAdjustmentOriginIdAndDeletedAt(userId, ledgerEntry.getId(), ledgerEntry.getDeletedAt())
                    .forEach(record -> record.setDeletedAt(null));
        }
        ledgerEntry.setDeletedAt(null);
        return toResponse(ledgerEntry);
    }

    @Transactional
    public int emptyTrash(Long userId) {
        appUserService.getRequiredUserForWrite(userId);
        return ledgerEntryRepository.deleteAllDeletedByOwnerId(userId);
    }

    public List<LedgerEntry> loadRawEntries(Long userId, LocalDate from, LocalDate to) {
        appUserService.getRequiredUser(userId);
        DateRange range = normalizeRange(from, to);
        return ledgerEntryRepository.findAllByOwnerIdAndDeletedAtIsNullAndEntryDateBetweenOrderByEntryDateAscIdAsc(userId, range.from(), range.to());
    }

    private LedgerEntryChangeHistory recordChangeHistory(
            AppUser owner,
            LedgerEntryChangeAction action,
            List<LedgerEntrySnapshot> beforeSnapshots,
            List<LedgerEntrySnapshot> afterSnapshots,
            String summary
    ) {
        Map<Long, LedgerEntrySnapshot> afterById = afterSnapshots.stream()
                .collect(Collectors.toMap(LedgerEntrySnapshot::id, snapshot -> snapshot, (left, right) -> right, LinkedHashMap::new));
        List<LedgerEntrySnapshot> changedBeforeSnapshots = new ArrayList<>();
        List<LedgerEntrySnapshot> changedAfterSnapshots = new ArrayList<>();

        for (LedgerEntrySnapshot beforeSnapshot : beforeSnapshots) {
            LedgerEntrySnapshot afterSnapshot = afterById.get(beforeSnapshot.id());
            if (afterSnapshot != null && hasSnapshotChanges(beforeSnapshot, afterSnapshot)) {
                changedBeforeSnapshots.add(beforeSnapshot);
                changedAfterSnapshots.add(afterSnapshot);
            }
        }

        if (changedBeforeSnapshots.isEmpty()) {
            return null;
        }

        List<LedgerEntryChangePatch> patches = buildChangePatches(changedBeforeSnapshots, changedAfterSnapshots);
        if (patches.isEmpty()) {
            return null;
        }

        LedgerEntryChangeHistory history = new LedgerEntryChangeHistory();
        history.setOwner(owner);
        history.setAction(action);
        history.setCreatedAt(LocalDateTime.now());
        history.setEntryCount(patches.size());
        history.setSummary(summary);
        history.setBeforeSnapshotJson(EMPTY_HISTORY_SNAPSHOT_JSON);
        history.setAfterSnapshotJson(EMPTY_HISTORY_SNAPSHOT_JSON);
        history.setChangesJson(writePatches(patches));
        return ledgerEntryChangeHistoryRepository.save(history);
    }

    private LedgerEntryChangeHistorySummaryResponse toChangeHistorySummary(LedgerEntryChangeHistory history) {
        return new LedgerEntryChangeHistorySummaryResponse(
                history.getId(),
                history.getCreatedAt(),
                history.getAction().name(),
                toActionLabel(history.getAction()),
                history.getEntryCount(),
                history.getSummary()
        );
    }

    private LedgerEntryChangeHistoryDetailResponse toChangeHistoryDetail(LedgerEntryChangeHistory history) {
        if (hasPatchHistory(history)) {
            List<LedgerEntryChangeItemResponse> changes = readPatches(history.getChangesJson()).stream()
                    .map(this::toPatchChangeItemResponse)
                    .toList();
            return new LedgerEntryChangeHistoryDetailResponse(
                    history.getId(),
                    history.getCreatedAt(),
                    history.getAction().name(),
                    toActionLabel(history.getAction()),
                    history.getEntryCount(),
                    history.getSummary(),
                    changes
            );
        }

        List<LedgerEntrySnapshot> beforeSnapshots = readSnapshots(history.getBeforeSnapshotJson());
        Map<Long, LedgerEntrySnapshot> afterById = readSnapshots(history.getAfterSnapshotJson()).stream()
                .collect(Collectors.toMap(LedgerEntrySnapshot::id, snapshot -> snapshot, (left, right) -> right, LinkedHashMap::new));
        List<LedgerEntryChangeItemResponse> changes = beforeSnapshots.stream()
                .map(beforeSnapshot -> {
                    LedgerEntrySnapshot afterSnapshot = afterById.get(beforeSnapshot.id());
                    return afterSnapshot == null
                            ? null
                            : new LedgerEntryChangeItemResponse(
                                    beforeSnapshot.id(),
                                    beforeSnapshot.title(),
                                    afterSnapshot.title(),
                                    describeSnapshotChanges(beforeSnapshot, afterSnapshot)
                            );
                })
                .filter(Objects::nonNull)
                .toList();

        return new LedgerEntryChangeHistoryDetailResponse(
                history.getId(),
                history.getCreatedAt(),
                history.getAction().name(),
                toActionLabel(history.getAction()),
                history.getEntryCount(),
                history.getSummary(),
                changes
        );
    }

    private LedgerEntrySnapshot toSnapshot(LedgerEntry entry) {
        return new LedgerEntrySnapshot(
                entry.getId(),
                entry.getEntryDate(),
                entry.getEntryTime(),
                entry.getTitle(),
                entry.getMemo(),
                entry.getAmount(),
                entry.getForeignCurrencyCode(),
                entry.getForeignAmount(),
                entry.getExchangeRateToKrw(),
                entry.getExchangeRateDate(),
                entry.getExchangeRateProvider(),
                entry.getEntryType(),
                entry.getCategoryGroup().getId(),
                entry.getCategoryGroup().getName(),
                entry.getCategoryDetail() != null ? entry.getCategoryDetail().getId() : null,
                entry.getCategoryDetail() != null ? entry.getCategoryDetail().getName() : null,
                entry.getPaymentMethod().getId(),
                entry.getPaymentMethod().getName(),
                entry.getTravelPlanId(),
                entry.getTravelRecordId(),
                entry.getDeletedAt(),
                entry.getInstallmentMonths(), true, entry.getInstallmentInterestType(), true
        );
    }

    private void applySnapshot(Long userId, LedgerEntry entry, LedgerEntrySnapshot snapshot) {
        requireOrdinaryEditableEntry(entry);
        CategoryGroup group = categoryGroupRepository.findByIdAndOwnerId(snapshot.categoryGroupId(), userId)
                .orElseThrow(() -> new NotFoundException("복구할 대분류를 찾을 수 없습니다."));
        CategoryDetail detail = null;
        if (snapshot.categoryDetailId() != null) {
            detail = categoryDetailRepository.findByIdAndGroupOwnerId(snapshot.categoryDetailId(), userId)
                    .orElseThrow(() -> new NotFoundException("복구할 소분류를 찾을 수 없습니다."));
            if (!detail.getGroup().getId().equals(group.getId())) {
                throw new BadRequestException("복구할 소분류가 대분류와 일치하지 않습니다.");
            }
        }
        PaymentMethod paymentMethod = paymentMethodRepository.findByIdAndOwnerId(snapshot.paymentMethodId(), userId)
                .orElseThrow(() -> new NotFoundException("복구할 결제수단을 찾을 수 없습니다."));

        entry.setEntryDate(snapshot.entryDate());
        entry.setEntryTime(snapshot.entryTime());
        entry.setTitle(snapshot.title());
        entry.setMemo(snapshot.memo());
        entry.setAmount(snapshot.amount());
        entry.setForeignCurrencyCode(snapshot.foreignCurrencyCode());
        entry.setForeignAmount(snapshot.foreignAmount());
        entry.setExchangeRateToKrw(snapshot.exchangeRateToKrw());
        entry.setExchangeRateDate(snapshot.exchangeRateDate());
        entry.setExchangeRateProvider(snapshot.exchangeRateProvider());
        entry.setEntryType(snapshot.entryType());
        entry.setCategoryGroup(group);
        entry.setCategoryDetail(detail);
        entry.setPaymentMethod(paymentMethod);
        if (Boolean.TRUE.equals(snapshot.installmentRecorded())) {
            entry.setInstallmentMonths(snapshot.installmentMonths());
        } else if (snapshot.entryType() != EntryType.EXPENSE || paymentMethod.getKind() != PaymentMethodKind.CARD) {
            entry.setInstallmentMonths(null);
        }
        if (Boolean.TRUE.equals(snapshot.installmentInterestRecorded())) {
            entry.setInstallmentInterestType(snapshot.installmentInterestType());
        } else if (entry.getInstallmentMonths() == null) {
            entry.setInstallmentInterestType(null);
        }
        entry.setTravelPlanId(snapshot.travelPlanId());
        entry.setTravelRecordId(snapshot.travelRecordId());
        entry.setDeletedAt(snapshot.deletedAt());
    }

    private LedgerEntryChangeHistoryDetailResponse restorePatchChangeHistory(Long userId, AppUser owner, LedgerEntryChangeHistory history) {
        List<LedgerEntryChangePatch> patches = readPatches(history.getChangesJson());
        if (patches.isEmpty()) {
            throw new BadRequestException("복구할 변경 이력이 비어 있습니다.");
        }

        Set<Long> targetIds = patches.stream()
                .map(LedgerEntryChangePatch::entryId)
                .collect(Collectors.toCollection(LinkedHashSet::new));
        Map<Long, LedgerEntry> entriesById = ledgerEntryRepository.findAllByOwnerIdAndIdIn(userId, targetIds).stream()
                .collect(Collectors.toMap(LedgerEntry::getId, entry -> entry));
        if (entriesById.size() != targetIds.size()) {
            throw new NotFoundException("복구할 거래 중 찾을 수 없는 거래가 있습니다.");
        }

        List<LedgerEntrySnapshot> beforeRestoreSnapshots = patches.stream()
                .map(patch -> toSnapshot(entriesById.get(patch.entryId())))
                .toList();
        for (LedgerEntryChangePatch patch : patches) {
            LedgerEntry entry = entriesById.get(patch.entryId());
            LedgerEntrySnapshot targetSnapshot = applyPatchToSnapshot(toSnapshot(entry), patch, true);
            applySnapshot(userId, entry, targetSnapshot);
        }
        List<LedgerEntrySnapshot> afterRestoreSnapshots = patches.stream()
                .map(patch -> toSnapshot(entriesById.get(patch.entryId())))
                .toList();

        LedgerEntryChangeHistory restoreHistory = recordChangeHistory(
                owner,
                LedgerEntryChangeAction.RESTORE,
                beforeRestoreSnapshots,
                afterRestoreSnapshots,
                "이력 #" + history.getId() + " 변경 전 상태로 복구"
        );
        return toChangeHistoryDetail(restoreHistory != null ? restoreHistory : history);
    }

    private LedgerEntrySnapshot applyPatchToSnapshot(LedgerEntrySnapshot base, LedgerEntryChangePatch patch, boolean useBeforeValue) {
        LocalDate entryDate = base.entryDate();
        LocalTime entryTime = base.entryTime();
        String title = base.title();
        String memo = base.memo();
        BigDecimal amount = base.amount();
        String foreignCurrencyCode = base.foreignCurrencyCode();
        BigDecimal foreignAmount = base.foreignAmount();
        BigDecimal exchangeRateToKrw = base.exchangeRateToKrw();
        LocalDate exchangeRateDate = base.exchangeRateDate();
        String exchangeRateProvider = base.exchangeRateProvider();
        EntryType entryType = base.entryType();
        Long categoryGroupId = base.categoryGroupId();
        String categoryGroupName = base.categoryGroupName();
        Long categoryDetailId = base.categoryDetailId();
        String categoryDetailName = base.categoryDetailName();
        Long paymentMethodId = base.paymentMethodId();
        String paymentMethodName = base.paymentMethodName();
        Long travelPlanId = base.travelPlanId();
        Long travelRecordId = base.travelRecordId();
        Integer installmentMonths = base.installmentMonths();
        String installmentInterestType = base.installmentInterestType();

        for (LedgerEntryChangeFieldPatch field : patch.fields()) {
            String rawValue = useBeforeValue ? field.beforeRaw() : field.afterRaw();
            String displayValue = useBeforeValue ? field.beforeValue() : field.afterValue();
            switch (field.key()) {
                case FIELD_ENTRY_DATE -> entryDate = LocalDate.parse(rawValue);
                case FIELD_ENTRY_TIME -> entryTime = parseNullableTime(rawValue);
                case FIELD_TITLE -> title = rawValue;
                case FIELD_MEMO -> memo = rawValue;
                case FIELD_AMOUNT -> amount = new BigDecimal(rawValue);
                case FIELD_FOREIGN_CURRENCY -> foreignCurrencyCode = rawValue;
                case FIELD_FOREIGN_AMOUNT -> foreignAmount = parseNullableBigDecimal(rawValue);
                case FIELD_EXCHANGE_RATE -> exchangeRateToKrw = parseNullableBigDecimal(rawValue);
                case FIELD_EXCHANGE_RATE_DATE -> exchangeRateDate = parseNullableDate(rawValue);
                case FIELD_EXCHANGE_RATE_PROVIDER -> exchangeRateProvider = rawValue;
                case FIELD_ENTRY_TYPE -> entryType = EntryType.valueOf(rawValue);
                case FIELD_CATEGORY_GROUP -> {
                    categoryGroupId = parseNullableLong(rawValue);
                    categoryGroupName = displayValue;
                }
                case FIELD_CATEGORY_DETAIL -> {
                    categoryDetailId = parseNullableLong(rawValue);
                    categoryDetailName = displayValue;
                }
                case FIELD_PAYMENT_METHOD -> {
                    paymentMethodId = parseNullableLong(rawValue);
                    paymentMethodName = displayValue;
                }
                case FIELD_TRAVEL_PLAN_ID -> travelPlanId = parseNullableLong(rawValue);
                case FIELD_TRAVEL_RECORD_ID -> travelRecordId = parseNullableLong(rawValue);
                case "installmentMonths" -> installmentMonths = rawValue == null || rawValue.isBlank() ? null : Integer.valueOf(rawValue);
                case "installmentInterestType" -> installmentInterestType = rawValue == null || rawValue.isBlank() ? null : rawValue;
                default -> {
                    // Older clients may ignore unknown fields. Restore keeps the current value for them.
                }
            }
        }

        return new LedgerEntrySnapshot(
                base.id(),
                entryDate,
                entryTime,
                title,
                memo,
                amount,
                foreignCurrencyCode,
                foreignAmount,
                exchangeRateToKrw,
                exchangeRateDate,
                exchangeRateProvider,
                entryType,
                categoryGroupId,
                categoryGroupName,
                categoryDetailId,
                categoryDetailName,
                paymentMethodId,
                paymentMethodName,
                travelPlanId,
                travelRecordId,
                base.deletedAt(), installmentMonths, base.installmentRecorded(), installmentInterestType, base.installmentInterestRecorded()
        );
    }

    private List<LedgerEntryChangeFieldResponse> describeSnapshotChanges(LedgerEntrySnapshot beforeSnapshot, LedgerEntrySnapshot afterSnapshot) {
        return buildSnapshotFieldPatches(beforeSnapshot, afterSnapshot).stream()
                .map(this::toFieldResponse)
                .toList();
    }

    private boolean hasSnapshotChanges(LedgerEntrySnapshot beforeSnapshot, LedgerEntrySnapshot afterSnapshot) {
        return !buildSnapshotFieldPatches(beforeSnapshot, afterSnapshot).isEmpty();
    }

    private List<LedgerEntryChangePatch> buildChangePatches(List<LedgerEntrySnapshot> beforeSnapshots, List<LedgerEntrySnapshot> afterSnapshots) {
        Map<Long, LedgerEntrySnapshot> afterById = afterSnapshots.stream()
                .collect(Collectors.toMap(LedgerEntrySnapshot::id, snapshot -> snapshot, (left, right) -> right, LinkedHashMap::new));
        List<LedgerEntryChangePatch> patches = new ArrayList<>();
        for (LedgerEntrySnapshot beforeSnapshot : beforeSnapshots) {
            LedgerEntrySnapshot afterSnapshot = afterById.get(beforeSnapshot.id());
            if (afterSnapshot == null) {
                continue;
            }
            List<LedgerEntryChangeFieldPatch> fields = buildSnapshotFieldPatches(beforeSnapshot, afterSnapshot);
            if (!fields.isEmpty()) {
                patches.add(new LedgerEntryChangePatch(
                        beforeSnapshot.id(),
                        beforeSnapshot.title(),
                        afterSnapshot.title(),
                        fields
                ));
            }
        }
        return patches;
    }

    private List<LedgerEntryChangeFieldPatch> buildSnapshotFieldPatches(LedgerEntrySnapshot beforeSnapshot, LedgerEntrySnapshot afterSnapshot) {
        List<LedgerEntryChangeFieldPatch> fields = new ArrayList<>();
        addPatch(fields, FIELD_ENTRY_DATE, "날짜", beforeSnapshot.entryDate(), afterSnapshot.entryDate(), toRawValue(beforeSnapshot.entryDate()), toRawValue(afterSnapshot.entryDate()));
        addPatch(fields, FIELD_ENTRY_TIME, "시간", beforeSnapshot.entryTime(), afterSnapshot.entryTime(), toRawValue(beforeSnapshot.entryTime()), toRawValue(afterSnapshot.entryTime()));
        addPatch(fields, FIELD_TITLE, "제목", beforeSnapshot.title(), afterSnapshot.title(), beforeSnapshot.title(), afterSnapshot.title());
        addPatch(fields, FIELD_MEMO, "메모", beforeSnapshot.memo(), afterSnapshot.memo(), beforeSnapshot.memo(), afterSnapshot.memo());
        addPatch(fields, FIELD_AMOUNT, "금액", formatAmount(beforeSnapshot.amount()), formatAmount(afterSnapshot.amount()), formatAmount(beforeSnapshot.amount()), formatAmount(afterSnapshot.amount()));
        addPatch(fields, FIELD_ENTRY_TYPE, "구분", toEntryTypeLabel(beforeSnapshot.entryType()), toEntryTypeLabel(afterSnapshot.entryType()), toRawValue(beforeSnapshot.entryType()), toRawValue(afterSnapshot.entryType()));
        addPatch(fields, FIELD_CATEGORY_GROUP, "대분류", beforeSnapshot.categoryGroupName(), afterSnapshot.categoryGroupName(), toRawValue(beforeSnapshot.categoryGroupId()), toRawValue(afterSnapshot.categoryGroupId()));
        addPatch(fields, FIELD_CATEGORY_DETAIL, "소분류", beforeSnapshot.categoryDetailName(), afterSnapshot.categoryDetailName(), toRawValue(beforeSnapshot.categoryDetailId()), toRawValue(afterSnapshot.categoryDetailId()));
        addPatch(fields, FIELD_PAYMENT_METHOD, "결제수단", beforeSnapshot.paymentMethodName(), afterSnapshot.paymentMethodName(), toRawValue(beforeSnapshot.paymentMethodId()), toRawValue(afterSnapshot.paymentMethodId()));
        addPatch(fields, "installmentMonths", "할부 개월", beforeSnapshot.installmentMonths(), afterSnapshot.installmentMonths(), toRawValue(beforeSnapshot.installmentMonths()), toRawValue(afterSnapshot.installmentMonths()));
        addPatch(fields, "installmentInterestType", "할부 이자", beforeSnapshot.installmentInterestType(), afterSnapshot.installmentInterestType(), beforeSnapshot.installmentInterestType(), afterSnapshot.installmentInterestType());
        addPatch(fields, FIELD_TRAVEL_PLAN_ID, "Travel plan", beforeSnapshot.travelPlanId(), afterSnapshot.travelPlanId(), toRawValue(beforeSnapshot.travelPlanId()), toRawValue(afterSnapshot.travelPlanId()));
        addPatch(fields, FIELD_TRAVEL_RECORD_ID, "Travel record", beforeSnapshot.travelRecordId(), afterSnapshot.travelRecordId(), toRawValue(beforeSnapshot.travelRecordId()), toRawValue(afterSnapshot.travelRecordId()));
        addPatch(fields, FIELD_FOREIGN_CURRENCY, "외화 통화", beforeSnapshot.foreignCurrencyCode(), afterSnapshot.foreignCurrencyCode(), beforeSnapshot.foreignCurrencyCode(), afterSnapshot.foreignCurrencyCode());
        addPatch(fields, FIELD_FOREIGN_AMOUNT, "외화 금액", formatAmount(beforeSnapshot.foreignAmount()), formatAmount(afterSnapshot.foreignAmount()), formatAmount(beforeSnapshot.foreignAmount()), formatAmount(afterSnapshot.foreignAmount()));
        addPatch(fields, FIELD_EXCHANGE_RATE, "환율", formatAmount(beforeSnapshot.exchangeRateToKrw()), formatAmount(afterSnapshot.exchangeRateToKrw()), formatAmount(beforeSnapshot.exchangeRateToKrw()), formatAmount(afterSnapshot.exchangeRateToKrw()));
        addPatch(fields, FIELD_EXCHANGE_RATE_DATE, "환율 기준일", beforeSnapshot.exchangeRateDate(), afterSnapshot.exchangeRateDate(), toRawValue(beforeSnapshot.exchangeRateDate()), toRawValue(afterSnapshot.exchangeRateDate()));
        addPatch(fields, FIELD_EXCHANGE_RATE_PROVIDER, "환율 제공자", beforeSnapshot.exchangeRateProvider(), afterSnapshot.exchangeRateProvider(), beforeSnapshot.exchangeRateProvider(), afterSnapshot.exchangeRateProvider());
        return fields;
    }

    private void addPatch(List<LedgerEntryChangeFieldPatch> fields, String key, String field, Object beforeValue, Object afterValue, String beforeRaw, String afterRaw) {
        if (Objects.equals(beforeRaw, afterRaw)) {
            return;
        }
        fields.add(new LedgerEntryChangeFieldPatch(
                key,
                field,
                formatNullableValue(beforeValue),
                formatNullableValue(afterValue),
                beforeRaw,
                afterRaw
        ));
    }

    private LedgerEntryChangeItemResponse toPatchChangeItemResponse(LedgerEntryChangePatch patch) {
        return new LedgerEntryChangeItemResponse(
                patch.entryId(),
                patch.beforeTitle(),
                patch.afterTitle(),
                patch.fields().stream()
                        .map(this::toFieldResponse)
                        .toList()
        );
    }

    private LedgerEntryChangeFieldResponse toFieldResponse(LedgerEntryChangeFieldPatch field) {
        return new LedgerEntryChangeFieldResponse(field.field(), field.beforeValue(), field.afterValue());
    }

    private boolean hasPatchHistory(LedgerEntryChangeHistory history) {
        String changesJson = history.getChangesJson();
        return changesJson != null
                && !changesJson.isBlank()
                && !EMPTY_HISTORY_SNAPSHOT_JSON.equals(changesJson.trim());
    }

    private String buildUpdateSummary(LedgerEntrySnapshot beforeSnapshot, LedgerEntrySnapshot afterSnapshot) {
        List<String> changedFields = describeSnapshotChanges(beforeSnapshot, afterSnapshot).stream()
                .map(LedgerEntryChangeFieldResponse::field)
                .limit(4)
                .toList();
        String targetTitle = afterSnapshot.title() != null ? afterSnapshot.title() : beforeSnapshot.title();
        return "'" + truncate(targetTitle, 28) + "' 수정"
                + (changedFields.isEmpty() ? "" : ": " + String.join(", ", changedFields));
    }

    private String writeSnapshots(List<LedgerEntrySnapshot> snapshots) {
        try {
            return objectMapper.writeValueAsString(snapshots);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("거래 변경 이력을 저장할 수 없습니다.", exception);
        }
    }

    private List<LedgerEntrySnapshot> readSnapshots(String snapshotJson) {
        try {
            return objectMapper.readValue(snapshotJson, new TypeReference<List<LedgerEntrySnapshot>>() {
            });
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("거래 변경 이력을 읽을 수 없습니다.", exception);
        }
    }

    private String writePatches(List<LedgerEntryChangePatch> patches) {
        try {
            return objectMapper.writeValueAsString(patches);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("거래 변경 이력을 저장할 수 없습니다.", exception);
        }
    }

    private List<LedgerEntryChangePatch> readPatches(String patchesJson) {
        try {
            return objectMapper.readValue(patchesJson, new TypeReference<List<LedgerEntryChangePatch>>() {
            });
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("거래 변경 이력을 읽을 수 없습니다.", exception);
        }
    }

    private String toActionLabel(LedgerEntryChangeAction action) {
        return switch (action) {
            case UPDATE -> "단건 수정";
            case BULK_UPDATE -> "일괄 수정";
            case RESTORE -> "복구";
        };
    }

    private String toEntryTypeLabel(EntryType entryType) {
        if (entryType == null) {
            return "-";
        }
        return entryType == EntryType.INCOME ? "수입" : "지출";
    }

    private String formatAmount(BigDecimal amount) {
        if (amount == null) {
            return null;
        }
        return amount.stripTrailingZeros().toPlainString();
    }

    private String toRawValue(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof BigDecimal decimal) {
            return formatAmount(decimal);
        }
        if (value instanceof EntryType entryType) {
            return entryType.name();
        }
        return String.valueOf(value);
    }

    private Long parseNullableLong(String rawValue) {
        if (rawValue == null || rawValue.isBlank()) {
            return null;
        }
        return Long.valueOf(rawValue);
    }

    private BigDecimal parseNullableBigDecimal(String rawValue) {
        if (rawValue == null || rawValue.isBlank()) {
            return null;
        }
        return new BigDecimal(rawValue);
    }

    private LocalDate parseNullableDate(String rawValue) {
        if (rawValue == null || rawValue.isBlank()) {
            return null;
        }
        return LocalDate.parse(rawValue);
    }

    private LocalTime parseNullableTime(String rawValue) {
        if (rawValue == null || rawValue.isBlank()) {
            return null;
        }
        return LocalTime.parse(rawValue);
    }

    private String formatNullableValue(Object value) {
        if (value == null || String.valueOf(value).isBlank()) {
            return "-";
        }
        return String.valueOf(value);
    }

    private String truncate(String value, int maxLength) {
        String text = value == null ? "" : value;
        if (text.length() <= maxLength) {
            return text;
        }
        return text.substring(0, maxLength) + "...";
    }

    private LedgerEntryResponse toResponse(LedgerEntry entry) {
        boolean hideIncomePayment = entry.getEntryType() == EntryType.INCOME && entry.getAdjustmentType() != LedgerAdjustmentType.REFUND;
        String paymentMethodName = hideIncomePayment
                ? INCOME_PAYMENT_METHOD_NAME
                : entry.getPaymentMethod().getName();
        PaymentMethodKind paymentMethodKind = hideIncomePayment
                ? PaymentMethodKind.OTHER
                : entry.getPaymentMethod().getKind();
        return new LedgerEntryResponse(
                entry.getId(),
                entry.getEntryDate(),
                entry.getEntryTime(),
                entry.getTitle(),
                LedgerEntryTextSanitizer.stripImportedMemo(entry.getMemo()),
                entry.getAmount(),
                entry.getForeignCurrencyCode(),
                entry.getForeignAmount(),
                entry.getExchangeRateToKrw(),
                entry.getExchangeRateDate(),
                entry.getExchangeRateProvider(),
                entry.getEntryType(),
                entry.getCategoryGroup().getId(),
                entry.getCategoryGroup().getName(),
                entry.getCategoryDetail() != null ? entry.getCategoryDetail().getId() : null,
                entry.getCategoryDetail() != null ? entry.getCategoryDetail().getName() : null,
                entry.getPaymentMethod().getId(),
                paymentMethodName,
                paymentMethodKind,
                entry.getTravelPlanId(),
                entry.getTravelRecordId(),
                entry.isFinanciallyExcluded(), entry.getCancelledAt(), entry.getRefundedPrincipal(),
                entry.isHasAdjustmentHistory(), entry.getAdjustmentType(), entry.getAdjustmentOriginId(),
                entry.getAdjustmentPrincipal(), entry.getAdjustmentDeduction(), entry.getAdjustmentExtra(), entry.getAdjustmentVoidedAt(),
                entry.getInstallmentMonths(), entry.getSplitPaymentGroupId(), entry.getSplitPaymentIndex(), entry.getSplitPaymentCount(), entry.getInstallmentInterestType(),
                entry.getReceiptAnalysisId()
        );
    }

    private void requireOrdinaryEditableEntry(LedgerEntry entry) {
        if (entry.getAdjustmentType() != null || entry.isHasAdjustmentHistory()) {
            throw new BadRequestException(MSG_STRICT);
        }
    }

    private void applyRequest(Long userId, LedgerEntry ledgerEntry, LedgerEntryRequest request) {
        applyRequest(userId, ledgerEntry, request, false);
    }

    private void applyRequest(Long userId, LedgerEntry ledgerEntry, LedgerEntryRequest request, boolean sharingPreview) {
        if (ledgerEntry.getSplitPaymentGroupId() != null && (request.entryType() != EntryType.EXPENSE
                || request.travelRecordId() != null || request.foreignAmount() != null || request.exchangeRateToKrw() != null
                || (request.foreignCurrencyCode() != null && !request.foreignCurrencyCode().isBlank()
                    && !"KRW".equalsIgnoreCase(request.foreignCurrencyCode())))) {
            throw new BadRequestException("분할 결제 내역은 원화 지출로 관리하며 여행 기록에 직접 연결할 수 없습니다.");
        }
        var prepared = preparation.prepare(userId, LedgerPreparationMapper.draft(request), sharingPreview);
        var draft = prepared.draft();
        var exchange = prepared.exchange();
        PaymentMethod paymentMethod;
        if (sharingPreview && draft.entryType() == EntryType.INCOME) {
            paymentMethod = new PaymentMethod();
            paymentMethod.setName(prepared.payment().name());
            paymentMethod.setKind(prepared.payment().kind());
        } else {
            paymentMethod = paymentMethodRepository.getReferenceById(prepared.payment().id());
        }
        ledgerEntry.setEntryDate(draft.entryDate());
        ledgerEntry.setEntryTime(draft.entryTime());
        ledgerEntry.setTitle(prepared.title());
        ledgerEntry.setMemo(prepared.memo());
        ledgerEntry.setAmount(exchange.krwAmount());
        ledgerEntry.setForeignCurrencyCode(exchange.currencyCode());
        ledgerEntry.setForeignAmount(exchange.foreignAmount());
        ledgerEntry.setExchangeRateToKrw(exchange.rateToKrw());
        ledgerEntry.setExchangeRateDate(exchange.rateDate());
        ledgerEntry.setExchangeRateProvider(exchange.provider());
        ledgerEntry.setEntryType(draft.entryType());
        // References were ownership-checked by the preparation port in this transaction.
        ledgerEntry.setCategoryGroup(categoryGroupRepository.getReferenceById(prepared.groupId()));
        ledgerEntry.setCategoryDetail(prepared.detailId() == null ? null : categoryDetailRepository.getReferenceById(prepared.detailId()));
        ledgerEntry.setPaymentMethod(paymentMethod);
        Integer installment = request.installmentMonths();
        String interestType = request.installmentInterestType();
        if (interestType != null && !interestType.equals("FREE") && !interestType.equals("INTEREST")) {
            throw new BadRequestException("할부 이자는 무이자 또는 유이자를 선택해 주세요.");
        }
        if (interestType != null && (installment == null || installment == 0)) {
            throw new BadRequestException("할부 개월을 입력해 주세요.");
        }
        if (installment != null) {
            if (installment == 0) {
                ledgerEntry.setInstallmentMonths(null);
                ledgerEntry.setInstallmentInterestType(null);
            } else if (installment < 2 || installment > 60 || draft.entryType() != EntryType.EXPENSE
                    || prepared.payment().kind() != PaymentMethodKind.CARD) {
                throw new BadRequestException("할부는 카드 지출에서 2~60개월로 입력해 주세요.");
            } else {
                ledgerEntry.setInstallmentMonths(installment);
                if (interestType != null) ledgerEntry.setInstallmentInterestType(interestType);
            }
        } else if (ledgerEntry.getInstallmentMonths() != null
                && (draft.entryType() != EntryType.EXPENSE || prepared.payment().kind() != PaymentMethodKind.CARD)) {
            throw new BadRequestException("할부 정보를 해제한 뒤 결제수단을 변경해 주세요.");
        }
        ledgerEntry.setTravelPlanId(draft.travelPlanId());
        ledgerEntry.setTravelRecordId(draft.travelRecordId());
    }

    private PaymentMethod resolvePaymentMethod(Long userId, EntryType entryType, Long paymentMethodId) {
        var payment = references.payment(userId, entryType, paymentMethodId);
        return paymentMethodRepository.getReferenceById(payment.id());
    }

    private DateRange normalizeRange(LocalDate from, LocalDate to) {
        if (from == null && to == null) {
            YearMonth currentMonth = YearMonth.now();
            return new DateRange(currentMonth.atDay(1), currentMonth.atEndOfMonth());
        }
        if (from == null || to == null) {
            throw new BadRequestException("from, to 날짜를 함께 전달해 주세요.");
        }
        if (from.isAfter(to)) {
            throw new BadRequestException("from 날짜는 to 날짜보다 앞서야 합니다.");
        }
        return new DateRange(from, to);
    }

    private String normalizeKeyword(String keyword) {
        if (keyword == null) {
            return null;
        }
        String trimmedKeyword = keyword.trim()
                .replace("%", "")
                .replace("_", "");
        return trimmedKeyword.isBlank() ? null : trimmedKeyword;
    }

    private BigDecimal nullToZero(BigDecimal value) {
        return value == null ? BigDecimal.ZERO : value;
    }

    private Sort resolveSearchSort(String sortBy) {
        return switch (sortBy) {
            case "AMOUNT_DESC" -> Sort.by(
                    Sort.Order.desc("amount"),
                    Sort.Order.desc("entryDate"),
                    Sort.Order.desc("id")
            );
            case "AMOUNT_ASC" -> Sort.by(
                    Sort.Order.asc("amount"),
                    Sort.Order.desc("entryDate"),
                    Sort.Order.desc("id")
            );
            case "DATE_ASC" -> Sort.by(
                    Sort.Order.asc("entryDate"),
                    Sort.Order.asc("entryTime"),
                    Sort.Order.asc("id")
            );
            case "DATE_DESC" -> Sort.by(
                    Sort.Order.desc("entryDate"),
                    Sort.Order.desc("entryTime"),
                    Sort.Order.desc("id")
            );
            default -> Sort.by(
                    Sort.Order.desc("entryDate"),
                    Sort.Order.desc("entryTime"),
                    Sort.Order.desc("id")
            );
        };
    }

    private record LedgerEntrySnapshot(
            Long id,
            LocalDate entryDate,
            LocalTime entryTime,
            String title,
            String memo,
            BigDecimal amount,
            String foreignCurrencyCode,
            BigDecimal foreignAmount,
            BigDecimal exchangeRateToKrw,
            LocalDate exchangeRateDate,
            String exchangeRateProvider,
            EntryType entryType,
            Long categoryGroupId,
            String categoryGroupName,
            Long categoryDetailId,
            String categoryDetailName,
            Long paymentMethodId,
            String paymentMethodName,
            Long travelPlanId,
            Long travelRecordId,
            LocalDateTime deletedAt,
            Integer installmentMonths,
            Boolean installmentRecorded,
            String installmentInterestType,
            Boolean installmentInterestRecorded
    ) {
    }

    private record LedgerEntryChangePatch(
            Long entryId,
            String beforeTitle,
            String afterTitle,
            List<LedgerEntryChangeFieldPatch> fields
    ) {
    }

    private record LedgerEntryChangeFieldPatch(
            String key,
            String field,
            String beforeValue,
            String afterValue,
            String beforeRaw,
            String afterRaw
    ) {
    }

    private record LedgerSearchJoins(
            Join<LedgerEntry, CategoryGroup> categoryGroup,
            Join<LedgerEntry, CategoryDetail> categoryDetail,
            Join<LedgerEntry, PaymentMethod> paymentMethod
    ) {
    }

    private record SearchSummaryValues(
            BigDecimal income,
            BigDecimal expense,
            long entryCount
    ) {
    }
    private record DateRange(LocalDate from, LocalDate to) {
    }

    public record LedgerCsvExport(
            String fileName,
            byte[] content,
            String charset
    ) {
    }

    public record LedgerProtectedExport(
            String fileName,
            byte[] content,
            String contentType
    ) {
    }

    private byte[] createPasswordProtectedZip(String fileName, byte[] content, String password) {
        Path tempZipPath = null;
        try {
            tempZipPath = Files.createTempFile("ledger-export-", ".zip");
            ZipParameters zipParameters = new ZipParameters();
            zipParameters.setFileNameInZip(fileName);
            zipParameters.setEncryptFiles(true);
            zipParameters.setEncryptionMethod(EncryptionMethod.ZIP_STANDARD);
            zipParameters.setCompressionMethod(CompressionMethod.DEFLATE);
            zipParameters.setCompressionLevel(CompressionLevel.NORMAL);
            try (ZipFile zipFile = new ZipFile(tempZipPath.toFile(), password.toCharArray());
                 ByteArrayInputStream inputStream = new ByteArrayInputStream(content)) {
                zipFile.addStream(inputStream, zipParameters);
            }
            return Files.readAllBytes(tempZipPath);
        } catch (java.io.IOException exception) {
            throw new IllegalStateException("CSV 압축 파일을 생성하지 못했습니다.", exception);
        } finally {
            if (tempZipPath != null) {
                try {
                    Files.deleteIfExists(tempZipPath);
                } catch (java.io.IOException ignored) {
                    // Ignore cleanup errors for temporary files.
                }
            }
        }
    }
}
