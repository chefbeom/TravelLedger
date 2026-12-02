package com.playdata.calen.ledger.domain.policy;

import com.playdata.calen.ledger.domain.EntryType;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.time.format.ResolverStyle;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

public final class LedgerWorkbookCellValues {
    private static final DateTimeFormatter COMPACT_DATE = DateTimeFormatter.ofPattern("uuuuMMdd").withResolverStyle(ResolverStyle.STRICT);
    private static final Pattern DATED = Pattern.compile("^(\\d{4})\\s*(?:[-./]|년)\\s*(\\d{1,2})\\s*(?:[-./]|월)\\s*(\\d{1,2})(?:\\s*일|\\.)?(?:[ T]+(.+))?$");
    private static final Pattern TIME = Pattern.compile("^(?:(오전|오후)\\s*)?(\\d{1,2}):(\\d{2})(?::(\\d{2})(?:\\.\\d{1,9})?)?(?:\\s*(AM|PM))?$", Pattern.CASE_INSENSITIVE);
    private static final Pattern MONEY = Pattern.compile("^(?:\\d+|\\d{1,3}(?:,\\d{3})+)(?:\\.\\d+)?$");
    private static final Pattern CURRENCY = Pattern.compile("^(?i:KRW\\s*|₩\\s*)|(?i:\\s*KRW|\\s*원)$");
    private LedgerWorkbookCellValues() {}

    public static LocalDate date(String value) {
        var text = value.strip();
        try {
            if (text.matches("\\d{8}")) return checkedDate(LocalDate.parse(text, COMPACT_DATE));
            var parts = DATED.matcher(text);
            if (parts.matches()) return checkedDate(LocalDate.of(Integer.parseInt(parts.group(1)), Integer.parseInt(parts.group(2)), Integer.parseInt(parts.group(3))));
        } catch (java.time.DateTimeException ignored) { /* A malformed date is an editable warning, not a guessed day. */ }
        return null;
    }

    private static LocalDate checkedDate(LocalDate date) { return date.getYear() >= 1900 ? date : null; }

    public static LocalTime time(String text) {
        var date = DATED.matcher(text.strip());
        var value = date.matches() ? date.group(4) : text.strip();
        if (value == null) return null;
        var parts = TIME.matcher(value);
        if (!parts.matches() || (parts.group(1) != null && parts.group(5) != null)) return null;
        try {
            int hour = Integer.parseInt(parts.group(2));
            if (parts.group(1) != null || parts.group(5) != null) {
                if (hour < 1 || hour > 12) return null;
                hour = hour % 12 + ("오후".equals(parts.group(1)) || "PM".equalsIgnoreCase(parts.group(5)) ? 12 : 0);
            }
            return LocalTime.of(hour, Integer.parseInt(parts.group(3)), parts.group(4) == null ? 0 : Integer.parseInt(parts.group(4)));
        } catch (java.time.DateTimeException ignored) { return null; }
    }

    public static BigDecimal won(String value) {
        var text = value.strip().replace('−', '-');
        if (text.isEmpty()) return null;
        boolean negative = false;
        if (text.startsWith("(") && text.endsWith(")")) {
            negative = true;
            text = text.substring(1, text.length() - 1).strip();
        }
        text = CURRENCY.matcher(text).replaceAll("").strip();
        if (text.startsWith("-") || text.startsWith("+")) {
            if (negative) return null;
            negative = text.startsWith("-");
            text = CURRENCY.matcher(text.substring(1).strip()).replaceAll("").strip();
        } else if (text.endsWith("-")) {
            if (negative) return null;
            negative = true;
            text = CURRENCY.matcher(text.substring(0, text.length() - 1).strip()).replaceAll("").strip();
        }
        if (text.length() > 30 || !MONEY.matcher(text).matches()) return null;
        var amount = new BigDecimal(text.replace(",", "")).stripTrailingZeros();
        if (amount.scale() > 2 || amount.abs().compareTo(new BigDecimal("9999999999999.99")) > 0) return null;
        return negative ? amount.negate() : amount;
    }

    public static EntryType entryType(String text) {
        var value = label(text);
        if (List.of("수입", "입금", "income", "deposit", "credit", "수입입금").contains(value)) return EntryType.INCOME;
        if (List.of("지출", "출금", "expense", "withdrawal", "debit", "지출출금").contains(value)) return EntryType.EXPENSE;
        return null;
    }

    public static String label(String text) { return text.strip().toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]", ""); }
}
