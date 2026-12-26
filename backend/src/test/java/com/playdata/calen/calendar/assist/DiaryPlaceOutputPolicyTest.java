package com.playdata.calen.calendar.assist;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.playdata.calen.calendar.assist.DiaryPlaceOutputPolicy.RawPlace;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class DiaryPlaceOutputPolicyTest {
    private static final String TEXT = "오후에 메가박스 홍대에서 영화를 봤다. 저녁에는 동네 빵집에 들렀다.";
    private static final Map<Long, String> TITLES = Map.of(12L, "메가박스 홍대점", 13L, "동네빵집");

    private static List<RawPlace> parse(String raw) {
        return DiaryPlaceOutputPolicy.parse(raw, TEXT, TITLES);
    }

    private static void badOutput(String raw) {
        assertThatThrownBy(() -> parse(raw)).isInstanceOfSatisfying(DiaryAssistException.class, e -> assertThat(e.code()).isEqualTo("DIARY_ASSIST_BAD_OUTPUT"));
    }

    private static String places(String... items) {
        return "{\"places\":[" + String.join(",", items) + "]}";
    }

    private static String item(String name, String quote, String ids) {
        return "{\"name\":\"" + name + "\",\"textQuote\":\"" + quote + "\",\"ledgerIds\":" + ids + "}";
    }

    @Test void acceptsGroundedPlacesAndStripsThinkAndFences() {
        var result = parse("<think>고민</think>\n```json\n" + places(item("메가박스 홍대", "메가박스 홍대", "[12]"), item("동네 빵집", "동네 빵집", "[]")) + "\n```");
        assertThat(result).hasSize(2);
        assertThat(result.get(0)).isEqualTo(new RawPlace("메가박스 홍대", "메가박스 홍대", List.of(12L)));
        badOutput("<think>끝나지 않음 " + places());
    }

    @Test void nonJsonOrMissingPlacesIsBadOutput() {
        badOutput("메가박스 홍대에 갔어요");
        badOutput("{\"foo\":1}");
        badOutput("{\"places\":\"x\"}");
        badOutput("[]");
        badOutput("");
        badOutput(places() + " 덧붙임");
        assertThatThrownBy(() -> DiaryPlaceOutputPolicy.parse(null, TEXT, TITLES)).isInstanceOf(DiaryAssistException.class);
    }

    @Test void emptyArrayIsFine() {
        assertThat(parse(places())).isEmpty();
    }

    @Test void rejectsUnsafeOutput() {
        badOutput(places(item("메가박스 홍대", "메가박스 홍대", "[]")) + "\n\n api_key: " + "sk-" + "abcdefghijklmnop1234567890");
        badOutput("{\"places\":[{\"name\":\"메가박스 홍대\",\"textQuote\":\"Authorization: Bearer abcdefghijklmnop1234567890\",\"ledgerIds\":[]}]}");
    }

    @Test void dropsUrlAndMarkdownNames() {
        assertThat(parse(places(item("https://evil.test 메가박스 홍대", "메가박스 홍대", "[]")))).isEmpty();
        assertThat(parse(places(item("**메가박스 홍대**", "메가박스 홍대", "[]")))).isEmpty();
        assertThat(parse(places(item("[메가박스 홍대](x)", "메가박스 홍대", "[]")))).isEmpty();
        assertThat(parse(places(item("www.메가박스 홍대", "메가박스 홍대", "[]")))).isEmpty();
        assertThat(parse(places(item("가".repeat(61), "메가박스 홍대", "[]")))).isEmpty();
        assertThat(parse(places(item("   ", "메가박스 홍대", "[]")))).isEmpty();
    }

    @Test void dropsQuotesNotInText() {
        // quote is not in the text: dropped, but the ledger evidence still grounds the place
        var grounded = parse(places(item("메가박스 홍대", "메가박스 강남", "[12]")));
        assertThat(grounded).hasSize(1);
        assertThat(grounded.get(0).textQuote()).isNull();
        // no ledger evidence either: the whole item goes
        assertThat(parse(places(item("메가박스 홍대", "메가박스 강남", "[]")))).isEmpty();
        assertThat(parse(places(item("메가박스 홍대", "", "[]")))).isEmpty();
    }

    @Test void dropsLedgerIdsThatWereNeverSent() {
        assertThat(parse(places(item("메가박스 홍대", "메가박스 홍대", "[12,999]"))).get(0).ledgerIds()).containsExactly(12L);
        assertThat(parse(places(item("메가박스 홍대", "", "[999]")))).isEmpty();
        assertThat(parse(places("{\"name\":\"메가박스 홍대\",\"textQuote\":\"\",\"ledgerIds\":[\"12\",12.5,12,12]}")).get(0).ledgerIds()).containsExactly(12L);
    }

    @Test void dropsUngroundedNames() {
        // text says 동네 빵집; the model invented another place
        assertThat(parse(places(item("스타벅스 강남", "동네 빵집", "[]")))).isEmpty();
        // ledger title is 동네빵집; the name does not match it
        assertThat(parse(places(item("스타벅스 강남", "", "[13]")))).isEmpty();
        // a grounded sibling survives
        assertThat(parse(places(item("스타벅스 강남", "동네 빵집", "[]"), item("동네 빵집", "동네 빵집", "[13]")))).hasSize(1);
        // not objects / missing fields
        assertThat(parse("{\"places\":[1,\"x\",null,{\"textQuote\":\"동네 빵집\"}]}")).isEmpty();
    }

    @Test void schemaHasNoCoordinates() throws Exception {
        String schema = new ObjectMapper().writeValueAsString(DiaryPlaceOutputPolicy.schema(new ObjectMapper()));
        assertThat(schema).doesNotContainPattern("(?i)lat|lng|longitude|address|coordinate");
        assertThat(schema).contains("\"name\"").contains("\"textQuote\"").contains("\"ledgerIds\"").contains("\"maxItems\":8");
    }

    @Test void coordinatesInModelOutputAreIgnored() {
        var result = parse("{\"places\":[{\"name\":\"동네 빵집\",\"textQuote\":\"동네 빵집\",\"ledgerIds\":[],\"lat\":37.1,\"lng\":127.1}]}");
        assertThat(result).containsExactly(new RawPlace("동네 빵집", "동네 빵집", List.of()));
    }
}
