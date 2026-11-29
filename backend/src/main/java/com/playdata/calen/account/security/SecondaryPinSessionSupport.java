package com.playdata.calen.account.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpSession;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class SecondaryPinSessionSupport {

    static final String PRIVACY_PROOF_KEY = "CALEN_PRIVACY_STEP_UP_V1";
    private static final String LEGACY_PIN_KEY = "VERIFIED_SECONDARY_PIN";
    private static final Duration PRIVACY_PROOF_TTL = Duration.ofMinutes(5);
    private static final String CIPHER_ALGORITHM = "AES/GCM/NoPadding";
    private static final int GCM_TAG_LENGTH = 128;
    private static final int IV_LENGTH = 12;

    private final SecretKey secretKey;
    private final SecureRandom secureRandom = new SecureRandom();

    public SecondaryPinSessionSupport(
            @Value("${app.security.session-seal-key:}") String sealKey
    ) {
        this.secretKey = new SecretKeySpec(deriveKey(SecuritySecretSupport.resolve(sealKey, "secondary-pin-session")), "AES");
    }

    public void markPrivacyVerified(HttpServletRequest request, long userId) {
        HttpSession session = request.getSession(true);
        removeLegacyPin(session);
        session.setAttribute(PRIVACY_PROOF_KEY, userId + ":" + Instant.now().plus(PRIVACY_PROOF_TTL).toEpochMilli());
    }

    public boolean isPrivacyVerified(HttpServletRequest request, long userId) {
        HttpSession session = request.getSession(false);
        if (session == null) return false;
        String prefix = userId + ":";
        if (!(session.getAttribute(PRIVACY_PROOF_KEY) instanceof String proof) || !proof.startsWith(prefix)) return false;
        try {
            return Long.parseLong(proof.substring(prefix.length())) > Instant.now().toEpochMilli();
        } catch (NumberFormatException invalid) {
            return false;
        }
    }

    public void clearPrivacyVerification(HttpServletRequest request) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            session.removeAttribute(PRIVACY_PROOF_KEY);
            removeLegacyPin(session);
        }
    }

    static void removeLegacyPin(HttpSession session) {
        if (session != null && session.getAttribute(LEGACY_PIN_KEY) != null) {
            session.removeAttribute(LEGACY_PIN_KEY);
        }
    }

    public String sealKakaoLinkVersion(long userId, String version) {
        if (userId <= 0 || version == null || !version.matches("[0-9a-f]{64}")) {
            throw new IllegalArgumentException("Invalid Kakao link proof.");
        }
        return encrypt("kakao-link-v1:" + userId + ":" + version);
    }

    public String openKakaoLinkVersion(long userId, Object sealed) {
        if (userId <= 0 || !(sealed instanceof String text) || text.isBlank()) return null;
        String opened = decrypt(text);
        String prefix = "kakao-link-v1:" + userId + ":";
        if (opened == null || !opened.startsWith(prefix)) return null;
        String version = opened.substring(prefix.length());
        return version.matches("[0-9a-f]{64}") ? version : null;
    }

    private String encrypt(String plaintext) {
        try {
            byte[] iv = new byte[IV_LENGTH];
            secureRandom.nextBytes(iv);

            Cipher cipher = Cipher.getInstance(CIPHER_ALGORITHM);
            cipher.init(Cipher.ENCRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_LENGTH, iv));
            byte[] encrypted = cipher.doFinal(plaintext.getBytes(StandardCharsets.UTF_8));

            return Base64.getUrlEncoder().withoutPadding().encodeToString(iv)
                    + "."
                    + Base64.getUrlEncoder().withoutPadding().encodeToString(encrypted);
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("2차 비밀번호 세션 암호화에 실패했습니다.", exception);
        }
    }

    private String decrypt(String encryptedValue) {
        try {
            String[] parts = encryptedValue.split("\\.", 2);
            if (parts.length != 2) {
                return null;
            }

            byte[] iv = Base64.getUrlDecoder().decode(parts[0]);
            byte[] encrypted = Base64.getUrlDecoder().decode(parts[1]);

            Cipher cipher = Cipher.getInstance(CIPHER_ALGORITHM);
            cipher.init(Cipher.DECRYPT_MODE, secretKey, new GCMParameterSpec(GCM_TAG_LENGTH, iv));
            byte[] decrypted = cipher.doFinal(encrypted);
            return new String(decrypted, StandardCharsets.UTF_8);
        } catch (IllegalArgumentException | GeneralSecurityException exception) {
            return null;
        }
    }

    private byte[] deriveKey(String sealKey) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                    .digest(sealKey.getBytes(StandardCharsets.UTF_8));
            return Arrays.copyOf(digest, 32);
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("세션 암호화 키를 초기화할 수 없습니다.", exception);
        }
    }
}
