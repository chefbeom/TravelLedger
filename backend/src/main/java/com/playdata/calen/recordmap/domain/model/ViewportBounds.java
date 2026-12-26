package com.playdata.calen.recordmap.domain.model;

import com.playdata.calen.common.exception.BadRequestException;

/** Geographic bounds in degrees; both edges are inclusive. */
public record ViewportBounds(double south, double west, double north, double east) {
    public ViewportBounds {
        if (!Double.isFinite(south) || !Double.isFinite(west) || !Double.isFinite(north) || !Double.isFinite(east)
                || south < -90 || north > 90 || south > north
                || west < -180 || west > 180 || east < -180 || east > 180) {
            throw new BadRequestException("지도 범위를 확인해 주세요.");
        }
    }

    /** West greater than east denotes crossing the antimeridian. */
    public boolean crossesAntimeridian() { return west > east; }

    public boolean contains(double latitude, double longitude) {
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude)
                || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return false;
        boolean longitudeIncluded = crossesAntimeridian()
                ? longitude >= west || longitude <= east
                : longitude >= west && longitude <= east;
        // -180 and +180 name the same meridian, even at an inclusive edge.
        if (longitude == -180 && east == 180 || longitude == 180 && west == -180) longitudeIncluded = true;
        return latitude >= south && latitude <= north && longitudeIncluded;
    }
}
