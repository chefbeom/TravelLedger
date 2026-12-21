package com.playdata.calen.calendar.pins.search;

import com.playdata.calen.calendar.pins.DiaryPinPolicy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Small text helpers shared by the place-search classes. */
final class PlaceText {
    private PlaceText() { }

    static String clip(String value, int maxCodePoints) {
        if (value == null) return "";
        String text = value.strip();
        if (text.codePointCount(0, text.length()) <= maxCodePoints) return text;
        return text.substring(0, text.offsetByCodePoints(0, maxCodePoints)).strip();
    }

    static int length(String value) {
        return value.codePointCount(0, value.length());
    }

    /** ISO control, bidi and zero-width characters. */
    static boolean forbidden(String value) {
        return DiaryPinPolicy.hasForbiddenCharacter(value)
                || value.codePoints().anyMatch(cp -> (cp >= 0x200B && cp <= 0x200D) || cp == 0x2060);
    }

    static String sha256Hex(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    static String sha16(String value) {
        return sha256Hex(value).substring(0, 16);
    }
}
