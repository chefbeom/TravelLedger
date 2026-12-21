package com.playdata.calen.calendar.pins.search;

/** One place candidate. Carries no provider URL or phone number. */
public record PlaceHit(String key, String name, String address, String category, double lat, double lng) {}
