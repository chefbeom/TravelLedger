package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.playdata.calen.account.domain.AppUser;
import com.playdata.calen.account.repository.AppUserRepository;
import com.playdata.calen.calendar.CalendarDiary;
import com.playdata.calen.calendar.CalendarDiaryRepository;
import com.playdata.calen.ledger.ai.LedgerAiAnalysisProperties;
import com.playdata.calen.ledger.ai.LedgerAiFeature;
import com.playdata.calen.ledger.ai.LedgerAiFeatureSettings;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(properties = {"app.seed.enabled=false", "spring.datasource.url=jdbc:h2:mem:diary-assist-service;MODE=MySQL;DB_CLOSE_DELAY=-1;DB_CLOSE_ON_EXIT=FALSE", "spring.datasource.driver-class-name=org.h2.Driver", "spring.datasource.username=sa", "spring.datasource.password="})
class DiaryAssistServiceTest {
    private static final String BODY = "아침에는 동네 빵집에 들렀다. 갓 나온 크루아상이 따뜻했다.";
    private static final LocalDate DAY = LocalDate.of(2024, 2, 15);
    private static final LedgerAiFeature BASE = LedgerAiFeature.DIARY_ASSIST;
    private static final LedgerAiFeature INTENSE = LedgerAiFeature.DIARY_ASSIST_INTENSE;

    private String allowedHosts;

    @Autowired DiaryAssistService service;
    @Autowired LedgerAiAnalysisProperties properties;
    @Autowired AppUserRepository users;
    @Autowired CalendarDiaryRepository diaries;
    @Autowired PlatformTransactionManager transactions;
    @MockitoBean DiaryAssistAiClient client;

    @BeforeEach void connect() {
        allowedHosts = properties.getAllowedProviderHosts();
        var diary = properties.getDiary();
        diary.setEnabled(true);
        diary.setProvider("lmstudio");
        diary.setBaseUrl("http://127.0.0.1:1234");
        diary.setModel("test-model");
    }

    @AfterEach void restore() {
        properties.setDiary(LedgerAiFeatureSettings.disabledByDefault());
        properties.setDiaryIntense(LedgerAiFeatureSettings.disabledByDefault());
        properties.setEnforceProviderUrlAllowlist(true);
        properties.setAllowedProviderHosts(allowedHosts);
    }

    private void dedicated(String baseUrl) {
        properties.setAllowedProviderHosts("127.0.0.1,intense.example.test");
        var intense = properties.getDiaryIntense();
        intense.setEnabled(true);
        intense.setProvider("lmstudio");
        intense.setBaseUrl(baseUrl);
        intense.setModel("intense-model");
    }

    private static DiaryAssistRequest toned(String tone) {
        return new DiaryAssistRequest(null, List.of(new DiaryAssistRequest.Keyword("동네 빵집", null)), null, tone, null, null, null, null);
    }

    private static DiaryAssistRequest valid() {
        return new DiaryAssistRequest(null, List.of(new DiaryAssistRequest.Keyword("동네 빵집", null)), null, null, null, null, null, null);
    }

    private AppUser newUser() {
        var u = new AppUser(); u.setLoginId("assist-" + UUID.randomUUID()); u.setDisplayName("test"); u.setPasswordHash("test");
        return users.saveAndFlush(u);
    }

    @Test
    void neverWritesDiary() {
        var owner = newUser();
        var diary = new CalendarDiary(); diary.setOwner(owner); diary.setDate(DAY); diary.setText("원래 일기"); diary.setLinksJson("[]"); diary.setUpdatedAt(LocalDateTime.now());
        diary = diaries.saveAndFlush(diary);
        long before = diaries.count();
        long version = diary.getVersion();
        when(client.generate(any(), any())).thenReturn(BODY);
        var response = service.generate(owner.getId(), DAY, valid());
        assertThat(response.text()).isEqualTo(BODY);
        assertThat(diaries.count()).isEqualTo(before);
        var after = diaries.findByOwnerIdAndDate(owner.getId(), DAY).orElseThrow();
        assertThat(after.getVersion()).isEqualTo(version);
        assertThat(after.getText()).isEqualTo("원래 일기");
    }

    @Test
    void providerCallRunsOutsideTransaction() {
        var active = new AtomicBoolean(true);
        when(client.generate(any(), any())).thenAnswer(invocation -> {
            active.set(TransactionSynchronizationManager.isActualTransactionActive());
            return BODY;
        });
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isTrue();
            service.generate(990_001L, DAY, valid());
        });
        assertThat(active).isFalse();
    }

    @Test
    void notConnectedWhenHostNotAllowed() {
        properties.getDiary().setBaseUrl("http://not-allowed.example.test");
        properties.setEnforceProviderUrlAllowlist(true);
        assertThat(service.status(false).reason()).isEqualTo("MISCONFIGURED");
        assertThat(service.status(false).available()).isFalse();
        assertThatThrownBy(() -> service.generate(990_002L, DAY, valid()))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo("DIARY_ASSIST_NOT_CONNECTED"));
        verify(client, never()).generate(any(), any());
    }

    @Test
    void statusReflectsDisabledAndReady() {
        assertThat(service.status(true).reason()).isEqualTo("READY");
        assertThat(service.status(true).canConfigure()).isTrue();
        properties.getDiary().setEnabled(false);
        assertThat(service.status(false).reason()).isEqualTo("DISABLED");
        properties.getDiary().setEnabled(true);
        properties.setEnabled(false);
        try {
            assertThat(service.status(false).reason()).isEqualTo("DISABLED");
        } finally {
            properties.setEnabled(true);
        }
    }

    @Test
    void rejectsOversizedInputs() {
        var tooLong = new DiaryAssistRequest(null, List.of(new DiaryAssistRequest.Keyword("a", null)), "n".repeat(4001), null, null, null, null, null);
        assertThatThrownBy(() -> service.generate(990_003L, DAY, tooLong))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.field()).isEqualTo("notes"));
        verify(client, never()).generate(any(), any());
    }

    @Test
    void rateLimitCountsOnlyAfterValidation() {
        long owner = 990_004L;
        when(client.generate(any(), any())).thenReturn(BODY);
        var invalid = new DiaryAssistRequest(null, List.of(), null, null, null, null, null, null);
        for (int i = 0; i < 10; i++) {
            assertThatThrownBy(() -> service.generate(owner, DAY, invalid)).isInstanceOf(DiaryAssistException.class);
        }
        for (int i = 0; i < 5; i++) {
            service.generate(owner, DAY, valid());
        }
        assertThatThrownBy(() -> service.generate(owner, DAY, valid()))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo("DIARY_ASSIST_RATE_LIMITED"));
    }

    @Test
    void intenseToneReachesClientWithDiaryContentRule() {
        when(client.generate(any(), any())).thenReturn(BODY);
        var request = new DiaryAssistRequest(null, List.of(new DiaryAssistRequest.Keyword("동네 빵집", null)), null, "INTENSE", null, null, null, null);
        service.generate(990_005L, DAY, request);
        var prompt = ArgumentCaptor.forClass(DiaryAssistPromptBuilder.Prompt.class);
        verify(client).generate(eq(BASE), prompt.capture());
        assertThat(prompt.getValue().user()).contains("분위기: 진하게");
        assertThat(prompt.getValue().system())
                .contains("사용자의 개인 비공개 일기이므로, 재료에 포함된 감정·친밀한 연애·성인 표현도 임의로 순화하거나 생략하지 말고 적은 수위 그대로 반영한다.");
    }

    @Test
    void intenseToneUsesDedicatedConnectionWhenEnabled() {
        dedicated("https://intense.example.test");
        when(client.generate(any(), any())).thenReturn(BODY);
        assertThat(service.status(false).unavailableTones()).isEmpty();
        service.generate(990_006L, DAY, toned("INTENSE"));
        var prompt = ArgumentCaptor.forClass(DiaryAssistPromptBuilder.Prompt.class);
        verify(client).generate(eq(INTENSE), prompt.capture());
        verify(client, times(1)).generate(any(), any());
        assertThat(prompt.getValue().system())
                .isEqualTo(DiaryAssistPromptBuilder.SYSTEM_PROMPT)
                .contains("단, 미성년자가 관련된 성적인 내용이 재료에 있으면 쓰지 않고")
                .contains("적힌 것보다 수위를 높이거나 재료에 없는 장면을 더하지 않는다.");
    }

    @Test
    void intenseToneUsesBaseConnectionWhenDedicatedIsOff() {
        dedicated("https://intense.example.test");
        properties.getDiaryIntense().setEnabled(false);
        when(client.generate(any(), any())).thenReturn(BODY);
        service.generate(990_007L, DAY, toned("INTENSE"));
        verify(client).generate(eq(BASE), any());
        verify(client, never()).generate(eq(INTENSE), any());
        assertThat(service.status(false).unavailableTones()).isEmpty();
    }

    @Test
    void otherTonesNeverUseDedicatedConnection() {
        dedicated("https://intense.example.test");
        when(client.generate(any(), any())).thenReturn(BODY);
        for (String tone : List.of("PLAIN", "WARM", "REFLECTIVE")) {
            service.generate(990_008L, DAY, toned(tone));
        }
        verify(client, times(3)).generate(eq(BASE), any());
        verify(client, never()).generate(eq(INTENSE), any());
    }

    @Test
    void misconfiguredDedicatedConnectionRefusesOnlyIntense() {
        dedicated("http://not-allowed.example.test");
        when(client.generate(any(), any())).thenReturn(BODY);
        var status = service.status(false);
        assertThat(status.available()).isTrue();
        assertThat(status.reason()).isEqualTo("READY");
        assertThat(status.unavailableTones()).containsExactly("INTENSE");
        long owner = 990_009L;
        for (int i = 0; i < 10; i++) {
            assertThatThrownBy(() -> service.generate(owner, DAY, toned("INTENSE")))
                    .isInstanceOfSatisfying(DiaryAssistException.class, e -> {
                        assertThat(e.code()).isEqualTo("DIARY_ASSIST_NOT_CONNECTED");
                        assertThat(e.field()).isEqualTo("tone");
                        assertThat(e.status().value()).isEqualTo(503);
                        assertThat(e.getMessage()).isEqualTo("고른 분위기는 지금 쓸 수 없습니다. 다른 분위기를 골라 주세요.");
                    });
        }
        verify(client, never()).generate(any(), any());
        for (int i = 0; i < 5; i++) {
            service.generate(owner, DAY, toned("PLAIN"));
        }
        verify(client, times(5)).generate(eq(BASE), any());
    }

    @Test
    void dedicatedConnectionIsIgnoredWhenDiaryAssistIsOff() {
        dedicated("https://intense.example.test");
        properties.getDiary().setEnabled(false);
        var off = service.status(false);
        assertThat(off.available()).isFalse();
        assertThat(off.unavailableTones()).isEmpty();
        assertThatThrownBy(() -> service.generate(990_010L, DAY, toned("INTENSE")))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo("DIARY_ASSIST_DISABLED"));

        properties.getDiary().setEnabled(true);
        properties.getDiary().setBaseUrl("http://not-allowed.example.test");
        assertThat(service.status(false).reason()).isEqualTo("MISCONFIGURED");
        assertThat(service.status(false).unavailableTones()).isEmpty();
        assertThatThrownBy(() -> service.generate(990_010L, DAY, toned("INTENSE")))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> {
                    assertThat(e.code()).isEqualTo("DIARY_ASSIST_NOT_CONNECTED");
                    assertThat(e.field()).isNull();
                });
        verify(client, never()).generate(any(), any());
    }

    @Test
    void refusalIsReturnedWithoutSecondCall() {
        dedicated("https://intense.example.test");
        when(client.generate(any(), any())).thenThrow(DiaryAssistException.badOutput());
        assertThatThrownBy(() -> service.generate(990_011L, DAY, toned("INTENSE")))
                .isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo("DIARY_ASSIST_BAD_OUTPUT"));
        verify(client).generate(eq(INTENSE), any());
        verify(client, times(1)).generate(any(), any());
    }
}
