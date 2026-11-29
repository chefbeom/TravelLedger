package com.playdata.calen.account.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import java.time.LocalDate;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

public record DataPortabilityExportRequest(
        @JsonFormat(pattern = "yyyy-MM-dd")
        LocalDate from,
        @JsonFormat(pattern = "yyyy-MM-dd")
        LocalDate to,
        @NotBlank(message = "2차 비밀번호는 필수입니다.")
        @Pattern(regexp = "[0-9]{8}", message = "2차 비밀번호는 숫자 8자리여야 합니다.")
        String secondaryPin
) {
}
