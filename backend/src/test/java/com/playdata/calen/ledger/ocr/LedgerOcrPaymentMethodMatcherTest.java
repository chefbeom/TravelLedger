package com.playdata.calen.ledger.ocr;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.domain.PaymentMethodKind;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class LedgerOcrPaymentMethodMatcherTest {

    private static final List<PaymentMethod> DEFAULTS = methods(
            "신한카드", PaymentMethodKind.CARD, "우리카드", PaymentMethodKind.CARD, "현금", PaymentMethodKind.CASH,
            "포인트", PaymentMethodKind.POINT, "계좌이체", PaymentMethodKind.TRANSFER);

    @ParameterizedTest
    @CsvSource({
            "신한카드, 신한카드",
            "신한 체크카드 1234-56**-****-7890, 신한카드",
            "SHINHAN CARD, 신한카드",
            "우리카드(일시불), 우리카드",
            "현금, 현금",
            "CASH, 현금",
            "신한은행 계좌이체, 계좌이체",
            "포인트 결제, 포인트",
            "네이버페이 신한카드, 신한카드"
    })
    void findsTheMethodPrintedOnTheReceipt(String receipt, String expected) {
        assertThat(name(receipt, DEFAULTS)).isEqualTo(expected);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  ", "삼성카드", "신용카드", "현금영수증", "네이버페이", "신한카드 / 우리카드", "1234-****"})
    void leavesUnknownOrAmbiguousTextForTheUser(String receipt) {
        assertThat(name(receipt, DEFAULTS)).isNull();
    }

    @Test
    void twoCardsFromTheSameIssuerAreNotGuessed() {
        var cards = methods("신한 체크카드", PaymentMethodKind.CARD, "신한 신용카드", PaymentMethodKind.CARD);
        assertThat(name("신한카드", cards)).isNull();
        assertThat(name("신한 체크카드", cards)).isEqualTo("신한 체크카드");
    }

    @Test
    void longerRegisteredNameWinsOverTheShorterOneItContains() {
        var cards = methods("현대카드", PaymentMethodKind.CARD, "현대카드 M", PaymentMethodKind.CARD);
        assertThat(name("현대카드 M 1234", cards)).isEqualTo("현대카드 M");
        assertThat(name("현대카드", cards)).isEqualTo("현대카드");
    }

    @Test
    void issuerNamesAreNotMixedWithOtherKindsOfPayment() {
        var mixed = methods("롯데상품권", PaymentMethodKind.OTHER, "국민은행 통장", PaymentMethodKind.TRANSFER);
        assertThat(name("롯데카드", mixed)).isNull();
        assertThat(name("KB국민카드", mixed)).isNull();
    }

    @Test
    void aSingleGeneralMethodCoversItsKind() {
        var simple = methods("카드", PaymentMethodKind.CARD, "현금", PaymentMethodKind.CASH);
        assertThat(name("신한카드", simple)).isEqualTo("카드");
        assertThat(name("삼성카드", methods("KB국민카드", PaymentMethodKind.CARD))).isNull();
        assertThat(name("현금 결제", methods("지갑", PaymentMethodKind.CASH, "KB국민카드", PaymentMethodKind.CARD))).isEqualTo("지갑");
    }

    @Test
    void aReceiptThatDoesNotNameTheCardIsNotGuessedEvenWithOneCard() {
        assertThat(name("신용카드", methods("KB국민카드", PaymentMethodKind.CARD, "현금", PaymentMethodKind.CASH))).isNull();
        assertThat(name("계좌이체", methods("국민은행 통장", PaymentMethodKind.TRANSFER))).isNull();
        assertThat(name("우리동네상품권", DEFAULTS)).isNull();
    }

    @Test
    void theCardInsideAWalletCountsAndNotTheWalletBrand() {
        var cards = methods("삼성카드", PaymentMethodKind.CARD, "카카오카드", PaymentMethodKind.CARD);
        assertThat(name("삼성페이 (신한카드)", cards)).isNull();
        assertThat(name("카카오페이 국민카드", cards)).isNull();
        assertThat(name("Samsung Pay", cards)).isNull();
        assertThat(name("삼성페이 (신한카드)", DEFAULTS)).isEqualTo("신한카드");
        assertThat(name("카카오페이 결제", methods("카카오페이", PaymentMethodKind.OTHER))).isEqualTo("카카오페이");
    }

    @Test
    void aDifferentCardNumberIsAnotherCard() {
        var card = methods("신한카드 5678", PaymentMethodKind.CARD);
        assertThat(name("신한카드 9410-12**-****-1234", card)).isNull();
        assertThat(name("신한카드 9410-12**-****-5678", card)).isEqualTo("신한카드 5678");
        assertThat(name("신한카드 3개월", card)).isEqualTo("신한카드 5678");
    }

    private static String name(String receipt, List<PaymentMethod> methods) {
        return LedgerOcrPaymentMethodMatcher.match(receipt, methods).map(PaymentMethod::getName).orElse(null);
    }

    private static List<PaymentMethod> methods(Object... namesAndKinds) {
        List<PaymentMethod> result = new ArrayList<>();
        for (int index = 0; index < namesAndKinds.length; index += 2) {
            PaymentMethod method = new PaymentMethod();
            method.setId((long) index + 1);
            method.setName((String) namesAndKinds[index]);
            method.setKind((PaymentMethodKind) namesAndKinds[index + 1]);
            result.add(method);
        }
        return result;
    }
}
