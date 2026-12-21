package com.playdata.calen.calendar.pins.search;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.playdata.calen.calendar.pins.search.PlaceSearchRateLimiterTest.MutableClock;
import com.playdata.calen.common.exception.BadRequestException;
import com.playdata.calen.common.exception.ServiceUnavailableException;
import com.playdata.calen.recordmap.dto.RecordMapDtos.LocationView;
import com.playdata.calen.recordmap.service.RecordMapLocationSearchService;
import java.lang.reflect.Method;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.transaction.annotation.Transactional;

@ExtendWith(OutputCaptureExtension.class)
class DiaryPlaceSearchServiceTest {
    private static final String KEY = "test-key-not-real";
    private static final PlaceHit HIT = new PlaceHit("KAKAO:1001", "메가박스 홍대", "서울 마포구 양화로 147", "영화관", 37.556812, 126.922401);

    private final PlaceSearchProperties properties = new PlaceSearchProperties();
    private final KakaoLocalClient kakao = mock(KakaoLocalClient.class);
    private final RecordMapLocationSearchService nominatim = mock(RecordMapLocationSearchService.class);
    private final PlaceSearchRateLimiter limiter = mock(PlaceSearchRateLimiter.class);
    private final MutableClock clock = new MutableClock(Instant.parse("2024-03-05T03:00:00Z"));

    private DiaryPlaceSearchService service(boolean withKey) {
        if (withKey) properties.setKakaoRestApiKey(KEY);
        return new DiaryPlaceSearchService(properties, kakao, nominatim, limiter, null, clock);
    }

    @Test void blankKeyUsesNominatimOnlyOnSubmit() {
        var service = service(false);
        var response = service.search(1L, "메가박스 홍대점", null, false);
        assertThat(response.provider()).isEqualTo("NOMINATIM");
        assertThat(response.submitRequired()).isTrue();
        assertThat(response.results()).isEmpty();
        verifyNoInteractions(kakao, nominatim, limiter);
    }

    @Test void submitUsesRecordMapSearch() {
        when(nominatim.search("메가박스 홍대점")).thenReturn(List.of(new LocationView("메가박스 홍대", "메가박스 홍대, 마포구, 서울, 대한민국", "대한민국", "서울", 37.5568, 126.9224)));
        var response = service(false).search(1L, " 메가박스 홍대점 ", "37.57,126.98", true);
        assertThat(response.provider()).isEqualTo("NOMINATIM");
        assertThat(response.submitRequired()).isFalse();
        assertThat(response.results()).hasSize(1);
        var hit = response.results().get(0);
        assertThat(hit.key()).startsWith("OSM:").hasSize(4 + 16);
        assertThat(hit.name()).isEqualTo("메가박스 홍대");
        assertThat(hit.address()).startsWith("메가박스 홍대, 마포구");
        assertThat(hit.category()).isEmpty();
        verify(limiter).check(1L);
        verifyNoInteractions(kakao);
    }

    @Test void nominatimErrorsMapToOurCodes() {
        var service = service(false);
        when(nominatim.search("가나다")).thenThrow(new ServiceUnavailableException("upstream says secret-host"));
        assertThatThrownBy(() -> service.search(1L, "가나다", null, true)).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
            assertThat(e.code()).isEqualTo("PLACE_SEARCH_UNAVAILABLE");
            assertThat(e.getMessage()).doesNotContain("secret-host");
        });
        when(nominatim.search("라마바")).thenThrow(new BadRequestException("x"));
        assertThatThrownBy(() -> service.search(1L, "라마바", null, true)).isInstanceOfSatisfying(PlaceSearchException.class, e -> assertThat(e.code()).isEqualTo("PLACE_SEARCH_INVALID"));
    }

    @Test void validationRejectsShortLongAndControl() {
        var service = service(true);
        for (String bad : new String[] {null, "", " ", "가", " 가 ", "가".repeat(61), "메가\u0000박스", "메가\u202E박스", "메가\u200B박스", "메가\u2066박스"}) {
            assertThatThrownBy(() -> service.search(1L, bad, null, false)).as(String.valueOf(bad))
                    .isInstanceOfSatisfying(PlaceSearchException.class, e -> assertThat(e.code()).isEqualTo("PLACE_SEARCH_INVALID"));
        }
        assertThatThrownBy(() -> service.search(1L, "메가박스", "abc", false)).isInstanceOfSatisfying(PlaceSearchException.class, e -> assertThat(e.code()).isEqualTo("PLACE_SEARCH_INVALID"));
        assertThatThrownBy(() -> service.search(1L, "메가박스", "37.5", false)).isInstanceOf(PlaceSearchException.class);
        assertThatThrownBy(() -> service.search(1L, "메가박스", "NaN,127", false)).isInstanceOf(PlaceSearchException.class);
        assertThatThrownBy(() -> service.search(1L, "메가박스", "1,2,3", false)).isInstanceOf(PlaceSearchException.class);
        verifyNoInteractions(kakao, limiter);
        // 60 code points are fine; so is an emoji counted as one code point
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of());
        service.search(1L, "가".repeat(60), null, false);
        service.search(1L, "a\uD83D\uDE00", null, false);
    }

    @Test void nearIsRoundedAndDroppedOutsideKorea() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        service.search(1L, "메가박스 가", "37.5665,126.97849", false);
        service.search(1L, "메가박스 나", "37.565,126.975", false);
        service.search(1L, "메가박스 다", "48.85,2.35", false);
        service.search(1L, "메가박스 라", "-33.0,151.0", false);
        var near = ArgumentCaptor.forClass(PlaceNear.class);
        verify(kakao, times(4)).search(anyString(), near.capture(), eq(10));
        assertThat(near.getAllValues().get(0)).isEqualTo(new PlaceNear(37.57, 126.98));
        assertThat(near.getAllValues().get(1)).isEqualTo(new PlaceNear(37.57, 126.98)); // HALF_UP at .565 / .975
        assertThat(near.getAllValues().get(2)).isNull();
        assertThat(near.getAllValues().get(3)).isNull();
    }

    @Test void cacheHitSkipsClientAndLimiter() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        var first = service.search(1L, "메가박스 홍대점", null, false);
        var second = service.search(2L, "  메가박스 홍대점 ", null, false);
        assertThat(first.provider()).isEqualTo("KAKAO");
        assertThat(first.submitRequired()).isFalse();
        assertThat(second.results()).isEqualTo(first.results());
        verify(kakao, times(1)).search(anyString(), any(), anyInt());
        verify(limiter, times(1)).check(any());
        // different near is a different cache entry
        service.search(1L, "메가박스 홍대점", "37.57,126.98", false);
        verify(kakao, times(2)).search(anyString(), any(), anyInt());
    }

    @Test void emptyResultsAreCachedToo() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of());
        assertThat(service.search(1L, "없는 가게", null, false).results()).isEmpty();
        assertThat(service.search(1L, "없는 가게", null, false).results()).isEmpty();
        verify(kakao, times(1)).search(anyString(), any(), anyInt());
    }

    @Test void rateLimitedHasRetryAfter() {
        var service = service(true);
        org.mockito.Mockito.doThrow(PlaceSearchException.rateLimited(17)).when(limiter).check(1L);
        assertThatThrownBy(() -> service.search(1L, "메가박스", null, false)).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
            assertThat(e.code()).isEqualTo("PLACE_SEARCH_RATE_LIMITED");
            assertThat(e.retryAfterSeconds()).isEqualTo(17);
        });
        verifyNoInteractions(kakao);
    }

    @Test void rejectedKakaoFallsBackAndCoolsDown() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenThrow(new KakaoLocalClient.KakaoRejected(403));
        var first = service.search(1L, "메가박스", null, false);
        assertThat(first.provider()).isEqualTo("NOMINATIM");
        assertThat(first.submitRequired()).isTrue();
        verify(kakao, times(1)).search(anyString(), any(), anyInt());

        clock.now = clock.now.plusSeconds(4 * 60);
        assertThat(service.search(1L, "메가박스 둘", null, false).provider()).isEqualTo("NOMINATIM");
        verify(kakao, times(1)).search(anyString(), any(), anyInt());
        // the AI path is switched off during the cooldown as well
        assertThat(service.lookupNames(List.of("메가박스"))).containsExactly(List.of());
        verify(kakao, times(1)).search(anyString(), any(), anyInt());

        clock.now = clock.now.plusSeconds(2 * 60);
        org.mockito.Mockito.doReturn(List.of(HIT)).when(kakao).search(anyString(), any(), anyInt());
        var again = service.search(1L, "메가박스 셋", null, false);
        assertThat(again.provider()).isEqualTo("KAKAO");
        verify(kakao, times(2)).search(anyString(), any(), anyInt());
    }

    @Test void rejectedKakaoOnSubmitFallsBackToNominatimInTheSameRequest() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenThrow(new KakaoLocalClient.KakaoRejected(401));
        when(nominatim.search("메가박스")).thenReturn(List.of(new LocationView("메가박스", "메가박스, 서울", "대한민국", "서울", 37.5, 127.0)));
        var response = service.search(1L, "메가박스", null, true);
        assertThat(response.provider()).isEqualTo("NOMINATIM");
        assertThat(response.results()).hasSize(1);
        assertThat(response.submitRequired()).isFalse();
    }

    @Test void providerFailuresAreUnavailableWithoutDetails() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenThrow(new IllegalStateException("boom " + KEY));
        assertThatThrownBy(() -> service.search(1L, "메가박스", null, false)).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
            assertThat(e.code()).isEqualTo("PLACE_SEARCH_UNAVAILABLE");
            assertThat(e.getMessage()).doesNotContain(KEY).doesNotContain("boom");
        });
    }

    @Test void concurrencyGuardReturnsBusy() throws Exception {
        properties.setMaxConcurrent(1);
        var service = service(true);
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(kakao.search(eq("첫째 가게"), any(), anyInt())).thenAnswer(invocation -> {
            entered.countDown();
            release.await(10, TimeUnit.SECONDS);
            return List.of(HIT);
        });
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<PlaceSearchResponse> blocked = pool.submit(() -> service.search(1L, "첫째 가게", null, false));
            assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
            assertThatThrownBy(() -> service.search(2L, "둘째 가게", null, false)).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
                assertThat(e.code()).isEqualTo("PLACE_SEARCH_BUSY");
                assertThat(e.status().value()).isEqualTo(503);
            });
            release.countDown();
            assertThat(blocked.get(5, TimeUnit.SECONDS).results()).hasSize(1);
            assertThat(service.search(2L, "둘째 가게", null, false)).isNotNull();
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    @Test void logsNeverContainQueryOrKey(CapturedOutput output) {
        var service = service(true);
        when(kakao.search(eq("비밀스런 검색어"), any(), anyInt())).thenThrow(new IllegalStateException("x " + KEY));
        assertThatThrownBy(() -> service.search(1L, "비밀스런 검색어", "37.5,127.0", false)).isInstanceOf(PlaceSearchException.class);
        when(kakao.search(eq("거부될 검색어"), any(), anyInt())).thenThrow(new KakaoLocalClient.KakaoRejected(403));
        service.search(1L, "거부될 검색어", null, false);
        assertThat(output.getAll()).contains("place-search failure provider=KAKAO").contains("place-search provider=KAKAO rejected status=403")
                .doesNotContain("비밀스런").doesNotContain("거부될").doesNotContain(KEY).doesNotContain("37.5");
    }

    @Test void lookupNamesUsesKakaoOnlyWithoutNear() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        var result = service.lookupNames(List.of("메가박스 홍대", "망원 한강공원"));
        assertThat(result).hasSize(2);
        assertThat(result.get(0)).containsExactly(HIT);
        verify(kakao).search(eq("메가박스 홍대"), isNull(), eq(3));
        verify(kakao).search(eq("망원 한강공원"), isNull(), eq(3));
        verifyNoInteractions(nominatim, limiter);
    }

    @Test void lookupNamesAreEmptyWithoutKakao() {
        var service = service(false);
        assertThat(service.lookupNames(List.of("메가박스 홍대", "망원 한강공원"))).containsExactly(List.of(), List.of());
        verifyNoInteractions(kakao, nominatim);
    }

    @Test void lookupNamesSkipsInvalidNamesAndUsesCache() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        var result = service.lookupNames(List.of("가", "메가박스 홍대", "메가박스 홍대"));
        assertThat(result.get(0)).isEmpty();
        assertThat(result.get(1)).containsExactly(HIT);
        assertThat(result.get(2)).containsExactly(HIT);
        verify(kakao, times(1)).search(anyString(), any(), anyInt());
    }

    @Test void lookupNamesStopsAtFourAndBudget() {
        var service = service(true);
        when(kakao.search(anyString(), any(), anyInt())).thenReturn(List.of(HIT));
        var result = service.lookupNames(List.of("가게 일", "가게 이", "가게 삼", "가게 사", "가게 오", "가게 육"));
        assertThat(result).hasSize(6);
        verify(kakao, times(4)).search(anyString(), any(), anyInt());
        assertThat(result.get(4)).isEmpty();
        assertThat(result.get(5)).isEmpty();

        var slow = new PlaceSearchProperties();
        slow.setKakaoRestApiKey(KEY);
        slow.setAiLookupBudget(java.time.Duration.ofMillis(50));
        var slowKakao = mock(KakaoLocalClient.class);
        when(slowKakao.search(anyString(), any(), anyInt())).thenAnswer(invocation -> { Thread.sleep(120); return List.of(HIT); });
        var budgeted = new DiaryPlaceSearchService(slow, slowKakao, nominatim, limiter, null, clock);
        var out = budgeted.lookupNames(List.of("가게 일", "가게 이", "가게 삼"));
        verify(slowKakao, times(1)).search(anyString(), any(), anyInt());
        assertThat(out.get(0)).containsExactly(HIT);
        assertThat(out.get(1)).isEmpty();
        assertThat(out.get(2)).isEmpty();
    }

    @Test void lookupNamesSwallowsFailures() {
        var service = service(true);
        when(kakao.search(eq("가게 일"), any(), anyInt())).thenThrow(PlaceSearchException.unavailable());
        when(kakao.search(eq("가게 이"), any(), anyInt())).thenThrow(new IllegalStateException("x"));
        when(kakao.search(eq("가게 삼"), any(), anyInt())).thenReturn(List.of(HIT));
        var result = service.lookupNames(List.of("가게 일", "가게 이", "가게 삼"));
        assertThat(result.get(0)).isEmpty();
        assertThat(result.get(1)).isEmpty();
        assertThat(result.get(2)).containsExactly(HIT);
        verify(kakao, never()).search(eq("가게 일"), any(), eq(10));
    }

    @Test void noTransactionAnnotation() {
        assertThat(DiaryPlaceSearchService.class.isAnnotationPresent(Transactional.class)).isFalse();
        assertThat(DiaryPlaceSearchService.class.isAnnotationPresent(jakarta.transaction.Transactional.class)).isFalse();
        for (Method method : DiaryPlaceSearchService.class.getDeclaredMethods()) {
            assertThat(method.isAnnotationPresent(Transactional.class)).as(method.getName()).isFalse();
            assertThat(method.isAnnotationPresent(jakarta.transaction.Transactional.class)).as(method.getName()).isFalse();
        }
    }

    @Test void dependsOnNoDiaryLedgerOrWriteTypes() {
        for (var constructor : DiaryPlaceSearchService.class.getDeclaredConstructors()) {
            for (Class<?> type : constructor.getParameterTypes()) {
                assertThat(type.getName()).doesNotContain("Diary" + "Repository").doesNotContain("ledger").doesNotContain("WriteRecordMapUseCase");
            }
        }
    }
}
