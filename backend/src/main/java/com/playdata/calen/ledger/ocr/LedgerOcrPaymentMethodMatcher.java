package com.playdata.calen.ledger.ocr;

import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.domain.PaymentMethodKind;
import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.function.Predicate;
import java.util.regex.Pattern;

/**
 * Finds the registered payment method that the text on a receipt points to.
 * Anything ambiguous stays empty, so the user chooses instead of saving a wrong card.
 */
final class LedgerOcrPaymentMethodMatcher {

    private static final Map<String, String> ISSUER_ALIASES = issuerAliases();
    private static final Pattern WALLETS = Pattern.compile("(삼성|카카오|네이버|토스|애플|구글|쿠팡|apple|google|naver)(페이|pay)");
    private static final Pattern CARD_NUMBER = Pattern.compile("[0-9]{4,}");
    private static final List<String> GENERIC_WORDS = List.of(
            "신용카드", "체크카드", "현금카드", "계좌이체", "무통장입금", "마일리지", "적립금", "포인트", "일시불",
            "카드", "신용", "체크", "현금", "이체", "송금", "계좌", "은행", "결제", "승인", "할부", "개월",
            "transfer", "credit", "debit", "check", "point", "card", "cash", "bank");

    private LedgerOcrPaymentMethodMatcher() {
    }

    static Optional<PaymentMethod> match(String receiptText, List<PaymentMethod> methods) {
        return find(receiptText, methods)
                .filter(method -> !hasAnotherNumber(normalize(receiptText), normalize(method.getName())));
    }

    private static Optional<PaymentMethod> find(String receiptText, List<PaymentMethod> methods) {
        // A cash receipt number is issued for tax purposes and does not say how the user paid.
        String text = normalize(receiptText).replace("현금영수증", "");
        if (text.isEmpty() || methods == null || methods.isEmpty()) {
            return Optional.empty();
        }
        Optional<PaymentMethod> exact = only(methods, method -> normalize(method.getName()).equals(text));
        if (exact.isPresent()) {
            return exact;
        }
        // "삼성페이 (신한카드)" was paid with the card inside the wallet, not with a Samsung card.
        String issuer = issuer(WALLETS.matcher(text).replaceAll(""));
        PaymentMethodKind kind = kind(text);

        List<PaymentMethod> named = methods.stream()
                .filter(method -> !issuer(normalize(method.getName())).isEmpty() && text.contains(normalize(method.getName())))
                .toList();
        if (!named.isEmpty()) {
            return longestUnlessDifferent(named);
        }
        if (issuer.length() >= 2) {
            List<PaymentMethod> sameIssuer = methods.stream()
                    .filter(method -> kind == null || method.getKind() == kind)
                    .filter(method -> sameIssuer(issuer, issuer(normalize(method.getName())), kind))
                    .toList();
            if (!sameIssuer.isEmpty()) {
                return sameIssuer.size() == 1 ? Optional.of(sameIssuer.get(0)) : Optional.empty();
            }
        }
        if (kind == null) {
            return Optional.empty();
        }
        // A method simply called "카드" or "현금" covers every receipt of its kind.
        Optional<PaymentMethod> generic = only(methods,
                method -> method.getKind() == kind && issuer(normalize(method.getName())).isEmpty());
        // Cash is cash whatever the user calls it. A bare "신용카드" does not say which card it was,
        // even when only one card is registered.
        if (generic.isPresent() || kind != PaymentMethodKind.CASH) {
            return generic;
        }
        return only(methods, method -> method.getKind() == kind);
    }

    /** Without a word like "카드" the name itself has to fit: "우리동네상품권" is not the Woori card. */
    private static boolean sameIssuer(String receiptIssuer, String methodIssuer, PaymentMethodKind kind) {
        return methodIssuer.length() >= 2
                && (kind != null && receiptIssuer.contains(methodIssuer) || methodIssuer.startsWith(receiptIssuer));
    }

    /** "신한카드 5678" is another card than the "신한카드 ****1234" on the receipt. */
    private static boolean hasAnotherNumber(String text, String methodName) {
        String receiptNumber = text.replaceAll("[^0-9]", "");
        return receiptNumber.length() >= 4
                && CARD_NUMBER.matcher(methodName).results().anyMatch(number -> !receiptNumber.contains(number.group()));
    }

    /** "신한카드 법인" wins over the shorter "신한카드", but two separate cards on one receipt are ambiguous. */
    private static Optional<PaymentMethod> longestUnlessDifferent(List<PaymentMethod> named) {
        PaymentMethod longest = named.get(0);
        for (PaymentMethod method : named) {
            if (normalize(method.getName()).length() > normalize(longest.getName()).length()) {
                longest = method;
            }
        }
        String longestName = normalize(longest.getName());
        boolean sameFamily = named.stream().allMatch(method -> longestName.contains(normalize(method.getName())));
        boolean unique = named.stream().filter(method -> normalize(method.getName()).equals(longestName)).count() == 1;
        return sameFamily && unique ? Optional.of(longest) : Optional.empty();
    }

    private static Optional<PaymentMethod> only(List<PaymentMethod> methods, Predicate<PaymentMethod> condition) {
        List<PaymentMethod> found = methods.stream().filter(condition).limit(2).toList();
        return found.size() == 1 ? Optional.of(found.get(0)) : Optional.empty();
    }

    private static PaymentMethodKind kind(String text) {
        if (containsAny(text, "카드", "card", "신용", "체크", "credit", "debit")) return PaymentMethodKind.CARD;
        if (containsAny(text, "이체", "송금", "계좌", "무통장", "transfer")) return PaymentMethodKind.TRANSFER;
        if (containsAny(text, "포인트", "적립금", "마일리지", "point")) return PaymentMethodKind.POINT;
        if (containsAny(text, "현금", "cash")) return PaymentMethodKind.CASH;
        return null;
    }

    private static boolean containsAny(String text, String... words) {
        for (String word : words) {
            if (text.contains(word)) return true;
        }
        return false;
    }

    /** What is left after the kind of payment and the masked card number are removed, such as "신한". */
    private static String issuer(String normalized) {
        String result = normalized.replaceAll("[0-9]+|x{2,}", "");
        for (String word : GENERIC_WORDS) {
            result = result.replace(word, "");
        }
        return result;
    }

    private static String normalize(String value) {
        if (value == null) {
            return "";
        }
        String result = Normalizer.normalize(value, Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT)
                .replaceAll("[^\\p{L}\\p{N}]", "");
        for (Map.Entry<String, String> alias : ISSUER_ALIASES.entrySet()) {
            result = result.replace(alias.getKey(), alias.getValue());
        }
        return result;
    }

    /** Order matters: "shinhan" contains "nh" and "kbank" contains "kb". */
    private static Map<String, String> issuerAliases() {
        Map<String, String> aliases = new LinkedHashMap<>();
        aliases.put("shinhan", "신한");
        aliases.put("samsung", "삼성");
        aliases.put("hyundai", "현대");
        aliases.put("lotte", "롯데");
        aliases.put("woori", "우리");
        aliases.put("hana", "하나");
        aliases.put("kakao", "카카오");
        aliases.put("toss", "토스");
        aliases.put("kookmin", "국민");
        aliases.put("kbank", "케이뱅크");
        aliases.put("kb국민", "국민");
        aliases.put("kb", "국민");
        aliases.put("nh농협", "농협");
        aliases.put("nh", "농협");
        aliases.put("비씨", "bc");
        return aliases;
    }
}
