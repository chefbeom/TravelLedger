package com.playdata.calen.calendar.pins.search;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.util.UriComponentsBuilder;

/**
 * Kakao Local keyword search. Only the query (and an optional coarse map center) is sent. The REST API key is read
 * at call time and never logged or put into an exception message.
 */
@Component
public class KakaoLocalClient {

    /** Wrong key, or the 카카오맵 service is not enabled for the app. */
    public static final class KakaoRejected extends RuntimeException {
        private final int status;

        KakaoRejected(int status) {
            super("kakao rejected", null, false, false);
            this.status = status;
        }

        public int status() { return status; }
    }

    static final int MAX_BODY_BYTES = 131_072;
    private static final String PATH = "/v2/local/search/keyword.json";
    private static final ObjectMapper JSON = new ObjectMapper();

    private final PlaceSearchProperties properties;
    private volatile RestClient client;

    public KakaoLocalClient(PlaceSearchProperties properties) {
        this.properties = properties;
        if (properties.kakaoConfigured()) baseUri();
    }

    protected RestClient createClient() {
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(properties.getConnectTimeout());
        requestFactory.setReadTimeout(properties.getReadTimeout());
        return RestClient.builder().requestFactory(requestFactory).build();
    }

    private RestClient client() {
        RestClient current = client;
        if (current == null) {
            synchronized (this) {
                if (client == null) client = createClient();
                current = client;
            }
        }
        return current;
    }

    /** https, or http only for localhost / 127.0.0.1; a host; no userinfo, query or fragment. */
    private URI baseUri() {
        URI base;
        try {
            base = URI.create(properties.getKakaoBaseUrl() == null ? "" : properties.getKakaoBaseUrl().strip());
        } catch (IllegalArgumentException e) {
            throw new IllegalStateException("Invalid place search base URL");
        }
        String scheme = base.getScheme();
        String host = base.getHost();
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host);
        boolean schemeOk = "https".equalsIgnoreCase(scheme) || ("http".equalsIgnoreCase(scheme) && local);
        if (!schemeOk || host == null || base.getUserInfo() != null || base.getRawQuery() != null || base.getRawFragment() != null) {
            throw new IllegalStateException("Invalid place search base URL");
        }
        return base;
    }

    public List<PlaceHit> search(String query, PlaceNear near, int size) {
        if (!properties.kakaoConfigured()) throw PlaceSearchException.unavailable();
        int limit = Math.max(1, Math.min(15, size));
        URI uri;
        try {
            URI base = baseUri();
            String root = base.toString().replaceAll("/+$", "");
            UriComponentsBuilder builder = UriComponentsBuilder.fromUriString(root + PATH)
                    .queryParam("query", "{query}").queryParam("size", limit).queryParam("page", 1);
            Map<String, Object> variables = new java.util.HashMap<>();
            variables.put("query", query);
            if (near != null) {
                builder.queryParam("x", "{x}").queryParam("y", "{y}").queryParam("sort", "distance");
                variables.put("x", Double.toString(near.lng()));
                variables.put("y", Double.toString(near.lat()));
            } else {
                builder.queryParam("sort", "accuracy");
            }
            uri = builder.encode().buildAndExpand(variables).toUri();
        } catch (RuntimeException e) {
            throw PlaceSearchException.unavailable();
        }
        String authorization = "KakaoAK " + properties.getKakaoRestApiKey().strip();
        try {
            List<PlaceHit> hits = client().get().uri(uri)
                    .header("Authorization", authorization)
                    .header("Accept", "application/json")
                    .exchange((request, response) -> {
                        int status = response.getStatusCode().value();
                        if (status == 401 || status == 403) throw new KakaoRejected(status);
                        if (status == 400) return List.<PlaceHit>of();
                        if (status < 200 || status > 299) throw PlaceSearchException.unavailable();
                        byte[] body = response.getBody().readNBytes(MAX_BODY_BYTES + 1);
                        if (body.length > MAX_BODY_BYTES) throw PlaceSearchException.unavailable();
                        return parse(JSON.readTree(body), limit);
                    });
            return hits == null ? List.of() : hits;
        } catch (KakaoRejected | PlaceSearchException e) {
            throw e;
        } catch (RuntimeException e) {
            throw PlaceSearchException.unavailable();
        }
    }

    static List<PlaceHit> parse(JsonNode root, int limit) {
        JsonNode documents = root == null ? null : root.path("documents");
        if (documents == null || !documents.isArray()) return List.of();
        List<PlaceHit> hits = new ArrayList<>();
        for (JsonNode doc : documents) {
            if (hits.size() >= limit) break;
            String name = PlaceText.clip(doc.path("place_name").asText(""), 60);
            if (name.isEmpty()) continue;
            double lat, lng;
            try {
                lat = Double.parseDouble(doc.path("y").asText("").strip());
                lng = Double.parseDouble(doc.path("x").asText("").strip());
            } catch (NumberFormatException e) {
                continue;
            }
            if (!Double.isFinite(lat) || !Double.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
            String road = doc.path("road_address_name").asText("").strip();
            String address = PlaceText.clip(road.isEmpty() ? doc.path("address_name").asText("") : road, 120);
            String category = doc.path("category_name").asText("");
            int cut = category.lastIndexOf(" > ");
            if (cut >= 0) category = category.substring(cut + 3);
            category = PlaceText.clip(category, 40);
            String id = doc.path("id").asText("");
            String key = id.matches("[0-9]{1,20}") ? "KAKAO:" + id : "KAKAO:" + PlaceText.sha16(name + "|" + lat + "|" + lng);
            hits.add(new PlaceHit(key, name, address, category, lat, lng));
        }
        return List.copyOf(hits);
    }
}
