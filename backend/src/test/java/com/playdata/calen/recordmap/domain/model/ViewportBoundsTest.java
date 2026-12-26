package com.playdata.calen.recordmap.domain.model;

import static org.assertj.core.api.Assertions.*;

import com.playdata.calen.common.exception.BadRequestException;
import org.junit.jupiter.api.Test;

class ViewportBoundsTest {
    @Test void ordinaryBoundsIncludeEdgesButExcludeOutside() {
        var bounds = new ViewportBounds(30, 120, 40, 130);
        assertThat(bounds.crossesAntimeridian()).isFalse();
        assertThat(bounds.contains(30, 120)).isTrue();
        assertThat(bounds.contains(40, 130)).isTrue();
        assertThat(bounds.contains(40.1, 125)).isFalse();
        assertThat(bounds.contains(35, 131)).isFalse();
    }

    @Test void crossingAntimeridianIncludesBothSidesAndEquivalentMeridianEdges() {
        var bounds = new ViewportBounds(-10, 170, 10, -170);
        assertThat(bounds.crossesAntimeridian()).isTrue();
        assertThat(bounds.contains(0, 175)).isTrue();
        assertThat(bounds.contains(0, -175)).isTrue();
        assertThat(bounds.contains(0, 0)).isFalse();
        assertThat(new ViewportBounds(-1, 170, 1, 180).contains(0, -180)).isTrue();
        assertThat(new ViewportBounds(-1, -180, 1, -170).contains(0, 180)).isTrue();
    }

    @Test void fullWorldAndDegenerateBoundsAreWellDefined() {
        assertThat(new ViewportBounds(-90, -180, 90, 180).contains(90, 180)).isTrue();
        assertThat(new ViewportBounds(0, 0, 0, 0).contains(0, 0)).isTrue();
        assertThat(new ViewportBounds(0, 0, 0, 0).contains(0, 1)).isFalse();
    }

    @Test void rejectsInvalidAndNonFiniteBoundsAndPoints() {
        assertThatThrownBy(() -> new ViewportBounds(10, 0, -10, 1)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(-91, 0, 0, 1)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(0, 0, 91, 1)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(0, -181, 1, 1)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(0, 0, 1, 181)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(Double.NaN, 0, 1, 1)).isInstanceOf(BadRequestException.class);
        assertThatThrownBy(() -> new ViewportBounds(0, 0, 1, Double.POSITIVE_INFINITY)).isInstanceOf(BadRequestException.class);
        assertThat(new ViewportBounds(-90, -180, 90, 180).contains(Double.NaN, 0)).isFalse();
    }
}
