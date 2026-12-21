package com.playdata.calen.calendar.pins;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

/** Pure place-name helpers shared by pin records and AI suggestions. Mirrors placeNameKey in the frontend. */
public final class DiaryPlaceNames {
    private static final Pattern COMPANY = Pattern.compile("\\(주\\)|㈜|주식회사");
    private static final Pattern PUNCTUATION = Pattern.compile("[\\s\\p{Z}\\p{P}\\p{S}]");
    private static final double EARTH_RADIUS_METERS = 6_371_008.8;

    private DiaryPlaceNames() { }

    public static String key(String name) {
        if (name == null) return "";
        String text = Normalizer.normalize(name, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
        text = COMPANY.matcher(text).replaceAll("");
        text = PUNCTUATION.matcher(text).replaceAll("");
        if (text.endsWith("지점") && length(text) - 2 >= 2) return text.substring(0, text.length() - 2);
        if (text.endsWith("점") && length(text) - 1 >= 2) return text.substring(0, text.length() - 1);
        return text;
    }

    public static boolean sameName(String a, String b) {
        String x = key(a), y = key(b);
        return !x.isEmpty() && x.equals(y);
    }

    public static boolean similarName(String a, String b) {
        String x = key(a), y = key(b);
        if (x.isEmpty() || y.isEmpty()) return false;
        if (x.equals(y)) return true;
        String shorter = length(x) <= length(y) ? x : y, longer = shorter == x ? y : x;
        return length(shorter) >= 4 && longer.contains(shorter);
    }

    public static double distanceMeters(double lat1, double lng1, double lat2, double lng2) {
        double p1 = Math.toRadians(lat1), p2 = Math.toRadians(lat2);
        double dp = p2 - p1, dl = Math.toRadians(lng2 - lng1);
        double h = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
        return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1.0, Math.sqrt(h)));
    }

    private static int length(String text) {
        return text.codePointCount(0, text.length());
    }
}
