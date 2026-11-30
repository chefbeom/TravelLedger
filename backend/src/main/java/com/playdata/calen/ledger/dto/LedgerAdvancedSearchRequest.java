package com.playdata.calen.ledger.dto;

import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.search.LedgerSearchExpression;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

public record LedgerAdvancedSearchRequest(
        List<LedgerSearchExpression.AdvancedCondition> conditions,
        List<String> fields,
        LocalDate from, LocalDate to, EntryType entryType,
        Long paymentMethodId, Long categoryGroupId, Long categoryDetailId,
        boolean paymentMethodOther, boolean categoryGroupOther, boolean categoryDetailOther,
        BigDecimal minAmount, BigDecimal maxAmount, String sortBy, Integer page, Integer size
) {}
