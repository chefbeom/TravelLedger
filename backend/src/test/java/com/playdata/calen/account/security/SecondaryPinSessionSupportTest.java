package com.playdata.calen.account.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

class SecondaryPinSessionSupportTest {
    private final SecondaryPinSessionSupport support = new SecondaryPinSessionSupport("test-fixture-seal-key");

    @Test
    void privacyVerificationIsBoundToTheSessionAndUserAndCanBeCleared() {
        var request = new MockHttpServletRequest();
        assertThat(support.isPrivacyVerified(request, 7L)).isFalse();
        assertThat(request.getSession(false)).isNull();

        support.markPrivacyVerified(request, 7L);
        assertThat(support.isPrivacyVerified(request, 7L)).isTrue();
        assertThat(support.isPrivacyVerified(request, 8L)).isFalse();
        assertThat(support.isPrivacyVerified(new MockHttpServletRequest(), 7L)).isFalse();

        support.clearPrivacyVerification(request);
        assertThat(support.isPrivacyVerified(request, 7L)).isFalse();
    }

    @Test
    void expiredAndInvalidProofsDoNotAuthorizePrivacyActions() {
        var request = new MockHttpServletRequest();
        var session = request.getSession();
        session.setAttribute(SecondaryPinSessionSupport.PRIVACY_PROOF_KEY, "7:" + Instant.now().minusSeconds(1).toEpochMilli());
        assertThat(support.isPrivacyVerified(request, 7L)).isFalse();

        session.setAttribute(SecondaryPinSessionSupport.PRIVACY_PROOF_KEY, "7:invalid");
        assertThat(support.isPrivacyVerified(request, 7L)).isFalse();
    }
}
