package com.playdata.calen.ledger.application.port.in;
import com.playdata.calen.ledger.domain.model.LedgerWorkbookData.Preview;
import java.util.function.BooleanSupplier;

public interface AnalyzeLedgerWorkbookUseCase {
    default Preview analyze(String preparedInput) { return analyze(preparedInput, () -> true); }
    Preview analyze(String preparedInput, BooleanSupplier canContinue);
}
