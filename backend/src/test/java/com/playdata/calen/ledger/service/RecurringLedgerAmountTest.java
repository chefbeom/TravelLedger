package com.playdata.calen.ledger.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.ledger.domain.CategoryGroup;
import com.playdata.calen.ledger.domain.EntryType;
import com.playdata.calen.ledger.domain.PaymentMethod;
import com.playdata.calen.ledger.domain.PaymentMethodKind;
import com.playdata.calen.ledger.domain.RecurringLedgerMode;
import com.playdata.calen.ledger.domain.RecurringLedgerScheduleType;
import com.playdata.calen.ledger.dto.RecurringLedgerRuleRequest;
import com.playdata.calen.ledger.repository.CategoryGroupRepository;
import com.playdata.calen.ledger.repository.PaymentMethodRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

@SpringBootTest(properties = {
        "app.seed.enabled=false", "app.ledger.recurring.enabled=false",
        "spring.datasource.url=jdbc:h2:mem:recurring-amount-${random.uuid};MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE",
        "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="
})
class RecurringLedgerAmountTest {

    @Autowired AppUserRepository users;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository paymentMethods;
    @Autowired RecurringLedgerService recurring;
    @Autowired LedgerEntryService entries;
    @Autowired StatisticsService statistics;

    @ParameterizedTest
    @CsvSource({"AUTO,4900", "CONFIRM,4900", "AUTO,4899.99", "CONFIRM,4899.99"})
    void savedRecurringAmountMatchesTransactionAndCalendar(RecurringLedgerMode mode, String value) {
        BigDecimal amount = new BigDecimal(value);
        LocalDate due = LocalDate.of(2040, 12, 4);
        AppUser owner = new AppUser();
        owner.setLoginId("recurring_" + UUID.randomUUID());
        owner.setDisplayName("정기 거래 테스트");
        users.saveAndFlush(owner);
        Long userId = owner.getId();

        CategoryGroup category = new CategoryGroup();
        category.setOwner(owner);
        category.setName("정기 지출");
        category.setEntryType(EntryType.EXPENSE);
        categories.saveAndFlush(category);

        PaymentMethod payment = new PaymentMethod();
        payment.setOwner(owner);
        payment.setName("테스트 카드");
        payment.setKind(PaymentMethodKind.CARD);
        paymentMethods.saveAndFlush(payment);

        recurring.createRule(userId, new RecurringLedgerRuleRequest(
                "정기 결제", null, amount, EntryType.EXPENSE, due.getDayOfMonth(),
                RecurringLedgerScheduleType.MONTHLY_DATE, 1, null, due, due, mode,
                category.getId(), null, payment.getId(), true
        ));
        assertThat(recurring.listRules(userId)).singleElement()
                .satisfies(rule -> assertThat(rule.amount()).isEqualByComparingTo(amount));

        assertThat(recurring.processDueDate(due)).isEqualTo(1);
        if (mode == RecurringLedgerMode.CONFIRM) {
            assertThat(entries.getEntries(userId, due, due)).isEmpty();
            var occurrence = recurring.listPendingOccurrences(userId).get(0);
            assertThat(occurrence.amount()).isEqualByComparingTo(amount);
            recurring.approveOccurrence(userId, occurrence.id());
        }

        assertThat(recurring.processDueDate(due)).isZero();
        assertThat(entries.getEntries(userId, due, due)).singleElement()
                .satisfies(entry -> assertThat(entry.amount()).isEqualByComparingTo(amount));
        assertThat(statistics.getDashboard(userId, due).calendar()).filteredOn(day -> day.date().equals(due))
                .singleElement().satisfies(day -> {
                    assertThat(day.entryCount()).isEqualTo(1L);
                    assertThat(day.expense()).isEqualByComparingTo(amount);
                });
    }
}
