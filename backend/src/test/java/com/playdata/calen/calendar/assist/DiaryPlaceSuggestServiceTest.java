package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.CalendarDiaryRepository;
import com.playdata.calen.calendar.CalendarDiaryService;
import com.playdata.calen.calendar.pins.search.DiaryPlaceSearchService;
import com.playdata.calen.calendar.pins.search.PlaceHit;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeatureSettings;
import com.playdata.calen.ledger.domain.*;
import com.playdata.calen.ledger.repository.*;
import com.playdata.calen.recordmap.application.port.in.WriteRecordMapUseCase;
import com.playdata.calen.recordmap.domain.RecordPlace;
import com.playdata.calen.recordmap.repository.PlaceVisitRepository;
import com.playdata.calen.recordmap.repository.RecordPlaceRepository;
import java.lang.reflect.Constructor;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-place-service;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
class DiaryPlaceSuggestServiceTest {
    private static final LocalDate DAY = LocalDate.of(2024, 2, 15);
    private static final String TEXT = "오후에 메가박스 홍대에서 영화를 봤다. 저녁에는 망원 한강공원을 걸었다.";
    private static final String MODEL = "{\"places\":[{\"name\":\"메가박스 홍대\",\"textQuote\":\"메가박스 홍대\",\"ledgerIds\":[%d]},"
            + "{\"name\":\"망원 한강공원\",\"textQuote\":\"망원 한강공원\",\"ledgerIds\":[]},"
            + "{\"name\":\"스타벅스 강남\",\"textQuote\":\"\",\"ledgerIds\":[]}]}";

    @Autowired DiaryPlaceSuggestService service;
    @Autowired LedgerAiAnalysisProperties properties;
    @Autowired AppUserRepository users;
    @Autowired LedgerEntryRepository ledger;
    @Autowired CategoryGroupRepository categories;
    @Autowired PaymentMethodRepository payments;
    @Autowired RecordPlaceRepository places;
    @Autowired PlatformTransactionManager transactions;
    @MockitoBean DiaryAssistAiClient client;
    @MockitoBean DiaryPlaceSearchService search;

    @BeforeEach void connect() {
        var diary = properties.getDiary();
        diary.setEnabled(true); diary.setProvider("lmstudio"); diary.setBaseUrl("http://127.0.0.1:1234"); diary.setModel("test-model");
    }

    @AfterEach void restore() {
        properties.setDiary(LedgerAiFeatureSettings.disabledByDefault());
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setEnabled(true);
    }

    private AppUser newUser() { var u = new AppUser(); u.setLoginId("ps-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test"); return users.saveAndFlush(u); }
    private LedgerEntry entry(AppUser owner, String title) {
        var category = new CategoryGroup(); category.setOwner(owner); category.setName("문화"); category.setEntryType(EntryType.EXPENSE); categories.saveAndFlush(category);
        var payment = new PaymentMethod(); payment.setOwner(owner); payment.setName("현금"); payment.setKind(PaymentMethodKind.CASH); payments.saveAndFlush(payment);
        var e = new LedgerEntry(); e.setOwner(owner); e.setTitle(title); e.setEntryDate(DAY); e.setEntryTime(LocalTime.of(14, 20)); e.setAmount(new BigDecimal("15000")); e.setEntryType(EntryType.EXPENSE);
        e.setCategoryGroup(category); e.setPaymentMethod(payment);
        return ledger.saveAndFlush(e);
    }
    @SuppressWarnings("unchecked")
    private void modelReturns(String content) {
        when(client.complete(any(), any(), any())).thenAnswer(invocation -> ((Function<String, Object>) invocation.getArgument(2)).apply(content));
    }
    private static void assertCode(Runnable action, String code) {
        assertThatThrownBy(action::run).isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @Test void suggestsGroundedNamesAndAttachesCoordinatesFromOwnRecords() {
        var owner = newUser();
        var entry = entry(owner, "메가박스 홍대점");
        var place = new RecordPlace(); place.setOwnerId(owner.getId()); place.setName("메가박스 홍대점"); place.setLatitude(37.5568); place.setLongitude(126.9224); places.saveAndFlush(place);
        modelReturns(String.format(MODEL, entry.getId()));
        var response = service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, true));
        assertThat(response.usedLedgerCount()).isEqualTo(1);
        assertThat(response.textTruncated()).isFalse();
        assertThat(response.suggestions()).hasSize(2);
        var first = response.suggestions().get(0);
        assertThat(first.key()).isEqualTo("s1");
        assertThat(first.name()).isEqualTo("메가박스 홍대");
        assertThat(first.textStart()).isEqualTo(TEXT.indexOf("메가박스 홍대"));
        assertThat(first.textEnd()).isEqualTo(TEXT.indexOf("메가박스 홍대") + "메가박스 홍대".length());
        assertThat(first.ledgerIds()).containsExactly(entry.getId());
        assertThat(first.location().matchedBy()).isEqualTo("MY_PLACE");
        assertThat(first.location().lat()).isEqualTo(37.5568);
        var second = response.suggestions().get(1);
        assertThat(second.location()).isNull();
        assertThat(second.alternatives()).isEmpty();
        assertThat(second.textStart()).isEqualTo(TEXT.indexOf("망원 한강공원"));
    }

    @Test void ledgerIsOnlyReadWhenOptedIn() {
        var owner = newUser();
        entry(owner, "메가박스 홍대점");
        modelReturns("{\"places\":[]}");
        var response = service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        assertThat(response.usedLedgerCount()).isZero();
        assertThat(response.suggestions()).isEmpty();
        var captor = org.mockito.ArgumentCaptor.forClass(DiaryAssistPromptBuilder.Prompt.class);
        verify(client).complete(captor.capture(), any(), any());
        assertThat(captor.getValue().user()).doesNotContain("결제 내역").doesNotContain("메가박스 홍대점").doesNotContain("15000");
        assertThat(captor.getValue().user()).contains("망원 한강공원");
    }

    @Test void inputErrorsStatusAndEmptyInputDoNotConsumeQuota() {
        long owner = 991_001L;
        modelReturns("{\"places\":[]}");
        for (int i = 0; i < 12; i++) {
            assertCode(() -> service.suggest(owner, DAY, new DiaryPlaceSuggestRequest("가".repeat(16001), false)), "DIARY_ASSIST_INVALID");
            assertCode(() -> service.suggest(owner, DAY, new DiaryPlaceSuggestRequest("   ", true)), "DIARY_ASSIST_INVALID");
            assertCode(() -> service.suggest(owner, DAY, null), "DIARY_ASSIST_INVALID");
        }
        properties.getDiary().setEnabled(false);
        assertCode(() -> service.suggest(owner, DAY, new DiaryPlaceSuggestRequest(TEXT, false)), "DIARY_ASSIST_DISABLED");
        properties.getDiary().setEnabled(true);
        properties.getDiary().setProvider("n8n");
        assertCode(() -> service.suggest(owner, DAY, new DiaryPlaceSuggestRequest(TEXT, false)), "DIARY_ASSIST_NOT_CONNECTED");
        properties.getDiary().setProvider("lmstudio");
        verify(client, never()).complete(any(), any(), any());
        for (int i = 0; i < 10; i++) service.suggest(owner, DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        assertCode(() -> service.suggest(owner, DAY, new DiaryPlaceSuggestRequest(TEXT, false)), "DIARY_ASSIST_RATE_LIMITED");
    }

    @Test void emptyInputMessageNamesTheTextField() {
        assertThatThrownBy(() -> service.suggest(991_002L, DAY, new DiaryPlaceSuggestRequest("", false)))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> {
                    assertThat(e.field()).isEqualTo("text");
                    assertThat(e.getMessage()).isEqualTo("일기 본문을 쓰거나 가계부 내역이 있어야 장소를 찾을 수 있습니다.");
                });
    }

    @Test void badOutputFromTheModelIsReported() {
        modelReturns("그냥 문장");
        assertCode(() -> service.suggest(991_003L, DAY, new DiaryPlaceSuggestRequest(TEXT, false)), "DIARY_ASSIST_BAD_OUTPUT");
    }

    @Test void neverWritesDiaryOrPlaces() {
        for (Constructor<?> constructor : DiaryPlaceSuggestService.class.getDeclaredConstructors()) {
            for (Class<?> type : constructor.getParameterTypes()) {
                assertThat(type).isNotIn(CalendarDiaryRepository.class, CalendarDiaryService.class, WriteRecordMapUseCase.class, RecordPlaceRepository.class, PlaceVisitRepository.class);
            }
        }
        for (Class<?> type : List.of(DiaryPlaceContextLoader.class, DiaryPlaceResolver.class, DiaryPlacePromptBuilder.class, DiaryPlaceRateLimiter.class)) {
            for (Constructor<?> constructor : type.getDeclaredConstructors()) {
                assertThat(constructor.getParameterTypes()).doesNotContain(CalendarDiaryRepository.class, CalendarDiaryService.class, WriteRecordMapUseCase.class);
            }
        }
        var owner = newUser();
        long placesBefore = places.count();
        modelReturns(String.format(MODEL, 0));
        service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, true));
        assertThat(places.count()).isEqualTo(placesBefore);
    }

    @Test void providerCallRunsOutsideTransaction() {
        var active = new AtomicBoolean(true);
        when(client.complete(any(), any(), any())).thenAnswer(invocation -> {
            active.set(TransactionSynchronizationManager.isActualTransactionActive());
            return List.of();
        });
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            service.suggest(991_004L, DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        });
        assertThat(active).isFalse();
    }

    @Test void truncationIsReported() {
        modelReturns("{\"places\":[]}");
        var response = service.suggest(991_005L, DAY, new DiaryPlaceSuggestRequest("가".repeat(6001), false));
        assertThat(response.textTruncated()).isTrue();
    }

    private static PlaceHit hit(String name, double lat) { return new PlaceHit("KAKAO:1", name, "서울 마포구", "영화관", lat, 126.9224); }

    @Test void unresolvedSuggestionsGetSearchAlternatives() {
        var owner = newUser();
        modelReturns(String.format(MODEL, 0));
        when(search.lookupNames(any())).thenReturn(List.of(List.of(hit("망원한강공원", 37.55), hit("망원한강공원 주차장", 37.56)), List.of()));
        var response = service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, true));
        var park = response.suggestions().get(0);
        // "메가박스 홍대" has a ledger id 0 that does not exist, so both names are unknown
        assertThat(park.location()).isNull();
        assertThat(park.alternatives()).hasSize(2);
        assertThat(park.alternatives().get(0).origin()).isEqualTo("SEARCH");
        assertThat(park.alternatives().get(0).sourceKind()).isNull();
        assertThat(park.alternatives().get(0).sourceId()).isNull();
        assertThat(park.alternatives().get(0).label()).isEqualTo("망원한강공원");
        assertThat(response.suggestions().get(1).alternatives()).isEmpty();
    }

    @Test void lookupsSendOnlyPlaceNames() {
        var owner = newUser();
        entry(owner, "비밀 가게 결제");
        modelReturns(String.format(MODEL, 0));
        service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, true));
        @SuppressWarnings("unchecked") var captor = org.mockito.ArgumentCaptor.forClass(List.class);
        verify(search).lookupNames(captor.capture());
        assertThat(captor.getValue()).containsExactly("메가박스 홍대", "망원 한강공원");
        for (Object name : captor.getValue()) {
            assertThat((String) name).doesNotContain("영화를 봤다").doesNotContain("비밀 가게").doesNotContain("15000");
        }
        verify(search, org.mockito.Mockito.times(1)).lookupNames(any());
        org.mockito.Mockito.verifyNoMoreInteractions(search);
    }

    @Test void lookupsAreBoundedAndBudgeted() {
        // The bound itself lives in DiaryPlaceSearchService.lookupNames (4 names, 5 s budget); the suggest service
        // makes a single call and does not retry.
        var owner = newUser();
        modelReturns(String.format(MODEL, 0));
        when(search.lookupNames(any())).thenReturn(List.of());
        service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, true));
        verify(search, org.mockito.Mockito.times(1)).lookupNames(any());
    }

    @Test void lookupsRunOutsideTransaction() {
        var active = new AtomicBoolean(true);
        when(search.lookupNames(any())).thenAnswer(invocation -> {
            active.set(TransactionSynchronizationManager.isActualTransactionActive());
            return List.of();
        });
        modelReturns(String.format(MODEL, 0));
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            service.suggest(991_006L, DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        });
        assertThat(active).isFalse();
    }

    @Test void lookupAlternativesAreNeverConfirmedLocations() {
        modelReturns(String.format(MODEL, 0));
        when(search.lookupNames(any())).thenReturn(List.of(List.of(hit("메가박스 홍대", 37.5568)), List.of(hit("망원한강공원", 37.55))));
        var response = service.suggest(991_007L, DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        assertThat(response.suggestions()).isNotEmpty().allSatisfy(suggestion -> {
            assertThat(suggestion.location()).isNull();
            assertThat(suggestion.alternatives()).isNotEmpty().allSatisfy(alternative -> assertThat(alternative.origin()).isEqualTo("SEARCH"));
        });
    }

    @Test void lookupFailureKeepsUnknownLocation() {
        modelReturns(String.format(MODEL, 0));
        when(search.lookupNames(any())).thenThrow(new IllegalStateException("provider down"));
        var response = service.suggest(991_008L, DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        assertThat(response.suggestions()).hasSize(2).allSatisfy(suggestion -> {
            assertThat(suggestion.location()).isNull();
            assertThat(suggestion.alternatives()).isEmpty();
        });
    }

    @Test void ownRecordsAreNotLookedUp() {
        var owner = newUser();
        var place = new RecordPlace(); place.setOwnerId(owner.getId()); place.setName("망원 한강공원"); place.setLatitude(37.55); place.setLongitude(126.9); places.saveAndFlush(place);
        modelReturns("{\"places\":[{\"name\":\"망원 한강공원\",\"textQuote\":\"망원 한강공원\",\"ledgerIds\":[]}]}");
        var response = service.suggest(owner.getId(), DAY, new DiaryPlaceSuggestRequest(TEXT, false));
        assertThat(response.suggestions().get(0).location().matchedBy()).isEqualTo("MY_PLACE");
        verify(search, never()).lookupNames(any());
    }

    @Test void usesSeparateSchemaSpec() {
        var spec = service.placeSpec();
        assertThat(spec.workflow()).isEqualTo("diary-places");
        assertThat(spec.schemaName()).isEqualTo("diary_places");
        assertThat(spec.temperature()).isEqualTo(0.1);
        assertThat(spec.topP()).isNull();
        assertThat(spec.minMaxTokens()).isEqualTo(512);
        assertThat(spec.maxMaxTokens()).isEqualTo(1536);
    }
}
