package com.playdata.calen.calendar.pins.search;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.RecordComponent;
import java.util.Arrays;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class KakaoLocalClientTest {
    private static final String KEY = "test-key-not-real";
    private static final String BASE = "https://dapi.kakao.com/v2/local/search/keyword.json";

    private final PlaceSearchProperties properties = new PlaceSearchProperties();
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();

    private static org.springframework.test.web.client.RequestMatcher qp(String name, String expected) {
        return request -> {
            var values = org.springframework.web.util.UriComponentsBuilder.fromUri(request.getURI()).build().getQueryParams().get(name);
            assertThat(values).as(name).isNotNull().hasSize(1);
            assertThat(org.springframework.web.util.UriUtils.decode(values.get(0), java.nio.charset.StandardCharsets.UTF_8)).as(name).isEqualTo(expected);
        };
    }

    private KakaoLocalClient client() {
        properties.setKakaoRestApiKey(KEY);
        return new KakaoLocalClient(properties) {
            @Override protected RestClient createClient() { return builder.build(); }
        };
    }

    private static final String DOCS = "{\"meta\":{\"total_count\":2},\"documents\":["
            + "{\"id\":\"1001\",\"place_name\":\"메가박스 홍대\",\"category_name\":\"문화,예술 > 영화,영상 > 영화관 > 메가박스\",\"road_address_name\":\"서울 마포구 양화로 147\","
            + "\"address_name\":\"서울 마포구 동교동 1\",\"x\":\"126.922401\",\"y\":\"37.556812\",\"place_url\":\"http://place.map.kakao.com/1001\",\"phone\":\"02-000-0000\",\"distance\":\"12\"},"
            + "{\"id\":\"x-1\",\"place_name\":\"동네 빵집\",\"category_name\":\"\",\"road_address_name\":\"\",\"address_name\":\"서울 마포구 합정동 2\",\"x\":\"126.9\",\"y\":\"37.5\"}]}";

    @Test void sendsKakaoAkHeaderAndEncodedQuery() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE + "?query=%EB%A9%94%EA%B0%80")))
                .andExpect(method(HttpMethod.GET))
                .andExpect(header("Authorization", "KakaoAK " + KEY))
                .andExpect(qp("query", "메가박스 홍대점"))
                .andExpect(qp("size", "10")).andExpect(qp("page", "1")).andExpect(qp("sort", "accuracy"))
                .andExpect(request -> assertThat(org.springframework.web.util.UriComponentsBuilder.fromUri(request.getURI()).build().getQueryParams().keySet()).containsExactlyInAnyOrder("query", "size", "page", "sort"))
                .andRespond(withSuccess(DOCS, MediaType.APPLICATION_JSON));
        assertThat(client().search("메가박스 홍대점", null, 10)).hasSize(2);
        server.verify();
    }

    @Test void plusAndAmpersandInQueryAreEncoded() {
        server.expect(qp("query", "a+b&c=d")).andRespond(withSuccess("{\"documents\":[]}", MediaType.APPLICATION_JSON));
        assertThat(client().search("a+b&c=d", null, 5)).isEmpty();
        server.verify();
    }

    @Test void nearAddsXYAndDistanceSort() {
        server.expect(qp("x", "126.98")).andExpect(qp("y", "37.57")).andExpect(qp("sort", "distance"))
                .andRespond(withSuccess(DOCS, MediaType.APPLICATION_JSON));
        client().search("메가박스", new PlaceNear(37.57, 126.98), 10);
        server.verify();
    }

    @Test void parsesDocuments() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withSuccess(DOCS, MediaType.APPLICATION_JSON));
        var hits = client().search("메가박스", null, 10);
        assertThat(hits.get(0).key()).isEqualTo("KAKAO:1001");
        assertThat(hits.get(0).name()).isEqualTo("메가박스 홍대");
        assertThat(hits.get(0).address()).isEqualTo("서울 마포구 양화로 147");
        assertThat(hits.get(0).category()).isEqualTo("메가박스");
        assertThat(hits.get(0).lat()).isEqualTo(37.556812);
        assertThat(hits.get(0).lng()).isEqualTo(126.922401);
        assertThat(hits.get(1).key()).startsWith("KAKAO:").hasSize("KAKAO:".length() + 16);
        assertThat(hits.get(1).address()).isEqualTo("서울 마포구 합정동 2");
        assertThat(hits.get(1).category()).isEmpty();
    }

    @Test void truncatesNamesAndHonoursSize() throws Exception {
        String name = "가".repeat(80);
        String docs = "{\"documents\":[{\"id\":\"1\",\"place_name\":\"" + name + "\",\"x\":\"127\",\"y\":\"37\"},{\"id\":\"2\",\"place_name\":\"b\",\"x\":\"127\",\"y\":\"37\"}]}";
        assertThat(KakaoLocalClient.parse(new ObjectMapper().readTree(docs), 1)).hasSize(1);
        assertThat(KakaoLocalClient.parse(new ObjectMapper().readTree(docs), 5).get(0).name()).hasSize(60);
    }

    @Test void dropsInvalidCoordinatesAndBlankNames() throws Exception {
        String docs = "{\"documents\":[{\"id\":\"1\",\"place_name\":\"  \",\"x\":\"127\",\"y\":\"37\"},"
                + "{\"id\":\"2\",\"place_name\":\"a\",\"x\":\"abc\",\"y\":\"37\"},{\"id\":\"3\",\"place_name\":\"b\",\"x\":\"127\",\"y\":\"91\"},"
                + "{\"id\":\"4\",\"place_name\":\"c\",\"x\":\"NaN\",\"y\":\"37\"},{\"id\":\"5\",\"place_name\":\"d\",\"y\":\"37\"},"
                + "{\"id\":\"6\",\"place_name\":\"ok\",\"x\":\"127.1\",\"y\":\"37.1\"}]}";
        var hits = KakaoLocalClient.parse(new ObjectMapper().readTree(docs), 10);
        assertThat(hits).extracting(PlaceHit::name).containsExactly("ok");
    }

    @Test void neverExposesUrlOrPhone() throws Exception {
        assertThat(Arrays.stream(PlaceHit.class.getRecordComponents()).map(RecordComponent::getName))
                .containsExactly("key", "name", "address", "category", "lat", "lng");
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withSuccess(DOCS, MediaType.APPLICATION_JSON));
        String json = new ObjectMapper().writeValueAsString(client().search("메가박스", null, 10));
        assertThat(json).doesNotContain("place_url").doesNotContain("place.map.kakao").doesNotContain("02-000").doesNotContain("phone").doesNotContain("distance");
    }

    @Test void rejected401And403() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.UNAUTHORIZED));
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.FORBIDDEN).body("disabled OPEN_MAP_AND_LOCAL service").contentType(MediaType.APPLICATION_JSON));
        var client = client();
        assertThatThrownBy(() -> client.search("메가박스", null, 10)).isInstanceOfSatisfying(KakaoLocalClient.KakaoRejected.class, e -> assertThat(e.status()).isEqualTo(401));
        assertThatThrownBy(() -> client.search("메가박스", null, 10)).isInstanceOfSatisfying(KakaoLocalClient.KakaoRejected.class, e -> {
            assertThat(e.status()).isEqualTo(403);
            assertThat(e.getMessage()).doesNotContain(KEY).doesNotContain("OPEN_MAP");
        });
    }

    @Test void badRequestIsEmpty() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.BAD_REQUEST));
        assertThat(client().search("메가박스", null, 10)).isEmpty();
    }

    @Test void status429And500AreUnavailable() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS));
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR));
        var client = client();
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> client.search("메가박스", null, 10)).isInstanceOfSatisfying(PlaceSearchException.class, e -> {
                assertThat(e.code()).isEqualTo("PLACE_SEARCH_UNAVAILABLE");
                assertThat(e.getMessage()).doesNotContain(KEY).doesNotContain("kakao");
            });
        }
    }

    @Test void malformedBodyIsUnavailable() {
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withSuccess("not json", MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> client().search("메가박스", null, 10)).isInstanceOf(PlaceSearchException.class);
    }

    @Test void oversizedBodyIsUnavailable() {
        String huge = "{\"documents\":[],\"pad\":\"" + "x".repeat(KakaoLocalClient.MAX_BODY_BYTES) + "\"}";
        server.expect(requestTo(org.hamcrest.Matchers.startsWith(BASE))).andRespond(withSuccess(huge, MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> client().search("메가박스", null, 10)).isInstanceOf(PlaceSearchException.class);
    }

    @Test void invalidBaseUrlFailsOnlyWhenKeySet() {
        for (String bad : new String[] {"http://dapi.kakao.com", "https://user:pw@dapi.kakao.com", "https://dapi.kakao.com?x=1", "https://dapi.kakao.com#f", "dapi.kakao.com", "ftp://dapi.kakao.com"}) {
            var blank = new PlaceSearchProperties(); blank.setKakaoBaseUrl(bad);
            assertThatCode(() -> new KakaoLocalClient(blank)).as(bad).doesNotThrowAnyException();
            var keyed = new PlaceSearchProperties(); keyed.setKakaoBaseUrl(bad); keyed.setKakaoRestApiKey(KEY);
            assertThatThrownBy(() -> new KakaoLocalClient(keyed)).as(bad).isInstanceOf(IllegalStateException.class).hasMessageNotContaining(KEY);
        }
        var local = new PlaceSearchProperties(); local.setKakaoBaseUrl("http://localhost:9999"); local.setKakaoRestApiKey(KEY);
        assertThatCode(() -> new KakaoLocalClient(local)).doesNotThrowAnyException();
        var loopback = new PlaceSearchProperties(); loopback.setKakaoBaseUrl("http://127.0.0.1:9999"); loopback.setKakaoRestApiKey(KEY);
        assertThatCode(() -> new KakaoLocalClient(loopback)).doesNotThrowAnyException();
    }

    @Test void blankKeyIsInert() {
        var inert = new KakaoLocalClient(new PlaceSearchProperties());
        assertThatThrownBy(() -> inert.search("메가박스", null, 10)).isInstanceOf(PlaceSearchException.class);
    }
}
