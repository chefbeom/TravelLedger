// Use the same report markup as the detail view, with a compact standalone A4 stylesheet.
export function buildStructuredAnalysisPrintHtml(title, markup) {
  const safeTitle = String(title).replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[char])
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${safeTitle}</title>
<style>
  @page { size: A4; margin: 13mm 14mm; }
  *, *::before, *::after { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; color: #15271d; background: white; }
  body { font: 10pt/1.45 "Malgun Gothic", "Noto Sans CJK KR", sans-serif; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
  main { overflow-wrap: anywhere; }
  h3, h4, table tr, li { break-inside: avoid; }
  h3, h4 { margin: 0 0 5px; break-after: avoid; }
  section { margin: 10px 0; }
  p { margin: 3px 0; orphans: 2; widows: 2; }
  ul { margin: 4px 0; }
  li { margin: 3px 0; }
  .structured-report-meta { color: #405a50; }
  .standard-metrics, .tier-detail-grid { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 7px; }
  .standard-metrics article, .tier-detail-grid article, .tier-category-changes article { padding: 5px 9px; background: #eef6f2; }
  .ai-result-card > :is(span, strong, small) { display: block; }
  .ai-result-card { break-inside: avoid; }
  svg { display: block; width: 100%; max-height: 165px; color: #126344; }
  .tier-breakdown { list-style: none; padding: 0; }
  .tier-breakdown li > div { display: flex; justify-content: space-between; gap: 8px; }
  .tier-breakdown svg { max-height: 5px; }
  a { color: #126344; text-decoration: underline; }
  .summary-report > h3 { font-size: 19pt; }
  .summary-report { font-size: 11pt; }
  .summary-report-content { margin-top: 16px; }
  .summary-report-hero, .summary-report-action { padding: 11px 13px; border: 1px solid #c8ded4; border-radius: 6px; background: #eef6f2; }
  .summary-report-hero > :is(span, strong) { display: block; }
  .summary-report-hero > strong { font-size: 26pt; color: #065f45; }
  .summary-report-chart { margin: 18px 0; }
  .summary-report-reading, .summary-report-highlights { margin: 16px 0; padding: 5px 8px 5px 11px; border-left: 3px solid #9ab7aa; break-inside: avoid; }
  .summary-report-action { break-inside: avoid; }
  .report-bars { display: grid; gap: 6px; margin: 6px 0 8px; }
  .summary-report .report-bars { gap: 12px; margin: 10px 0; }
  .report-bar-label { display: flex; justify-content: space-between; align-items: baseline; font-variant-numeric: tabular-nums; gap: 12px; }
  .report-bar-label strong { flex-shrink: 0; }
  .report-bar-label small { font-size: 8pt; font-weight: normal; }
  .report-bar-track { position: relative; height: 7px; border-radius: 2px; background: #e7f0eb; }
  .report-bar-fill { position: absolute; inset-block: 0; border-radius: 2px; background: #16815d; }
  .report-bar-fill.is-negative { background: #ad503e; }
  .report-bar-zero { position: absolute; inset-block: -1px; border-left: 1px solid #15271d; }
  .annual-yoy { display: flex; flex-wrap: wrap; align-items: baseline; gap: 3px 9px; background: #e6f4ed; padding: 5px 8px; margin: 5px 0; }
  .annual-yoy strong { color: #0a6549; font-size: 13pt; }
  .annual-periods, .annual-note, .annual-chart-legend { font-size: 9pt; color: #405a50; }
  .annual-amount { white-space: nowrap; }
  .annual-overview { border: 1px solid #c8ded4; border-radius: 6px; padding: 8px 10px; break-inside: avoid; }
  .annual-quarter-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
  .annual-quarter-table th, .annual-quarter-table td { padding: 2px 4px; border-bottom: 1px solid #d9e6df; text-align: right; }
  .annual-quarter-table :is(th, td):first-child { text-align: left; }
  .annual-signal-grid, .annual-driver-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 5px 8px; margin-top: 5px; }
  .annual-signal { border: 1px solid #d9e6df; border-radius: 5px; padding: 4px 6px; break-inside: avoid; }
  .annual-driver-section { break-inside: avoid; }
  .annual-driver-intro { break-inside: avoid; break-after: avoid; }
  .annual-driver-grid { break-before: avoid; }
  .annual-chart { break-inside: avoid; }
  .annual-chart svg text { fill: #21352d; font: 15px sans-serif; }
  .annual-axis-line { stroke: #c0d1c8; }
  .annual-chart-legend span { margin-inline-end: 8px; }
  .annual-key--current { color: #16815d; }
  .annual-key--prior { color: #485c74; }
  .general-overview, .general-monthly-chart, .general-category-section, .general-peak-section, .general-recurring-section { break-inside: avoid; }
  .general-overview-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }
  .general-overview-card { padding: 6px 8px; border: 1px solid #c8ded4; border-radius: 5px; background: #f3f8f5; }
  .general-overview-card ol { padding-inline-start: 1.3em; margin: 2px 0; }
  .general-note { color: #405a50; font-size: 9pt; }
  .general-monthly-chart svg { max-height: 165px; }
  .general-monthly-chart svg text { fill: #21352d; font: 15px sans-serif; }
  .general-axis-line { stroke: #c0d1c8; }
  .general-peak-marker { font-weight: 700 !important; }
  .general-chart-reading, .annual-chart-reading { padding: 4px 7px; border-left: 3px solid #16815d; background: #f3f8f5; }
  .general-finding-heading { margin: 7px 0 3px; padding: 3px 6px; background: #eef6f2; }
  .general-finding-heading--INFERENCE { background: #f7f0df; }
  .general-finding-heading + .tier-findings { break-before: avoid; }
  .tier-finding-group { break-inside: auto; }
  .tier-findings article { border-top: 1px solid #d9e6df; padding-top: 5px; margin-top: 6px; break-inside: avoid; }
  .tier-findings article > strong { display: block; break-after: avoid; }
  .deep-appendix { border-top: 2px solid #81a697; padding-top: 9px; margin-top: 15px; }
  .deep-appendix > h3 { font-size: 13pt; }
  .deep-appendix > p, .deep-evidence-index > p { font-size: 9pt; color: #405a50; }
  .deep-evidence-index { margin-top: 8px; }
  .deep-evidence-row { border-top: 1px solid #d9e6df; padding: 3px 0; break-inside: avoid; font-size: 9pt; }
  .deep-evidence-row > span { display: inline-block; margin-inline-start: 7px; }
  .deep-evidence-row a { margin-inline-start: 5px; }
  .deep-transaction-period { margin-top: 12px; }
  .deep-transaction-period > p { break-after: avoid; }
  .deep-transaction-table { border-collapse: collapse; width: 100%; table-layout: fixed; font-size: 8.5pt; font-variant-numeric: tabular-nums; }
  .deep-transaction-table thead { display: table-header-group; }
  .deep-transaction-table th, .deep-transaction-table td { vertical-align: top; padding: 3px 4px; border-bottom: 1px solid #d9e6df; text-align: left; }
  .deep-transaction-table thead th { background: #e6f4ed; }
  .deep-transaction-table thead th:nth-child(1) { width: 9%; }
  .deep-transaction-table thead th:nth-child(2) { width: 15%; }
  .deep-transaction-table thead th:nth-child(4) { width: 16%; text-align: right; }
  .deep-transaction-table thead th:nth-child(5) { width: 17%; }
  .deep-transaction-table td small { display: block; color: #405a50; }
  .deep-transaction-table td a { display: inline-block; margin-inline-end: .35em; }
  .deep-transaction-table .deep-transaction-amount { text-align: right; }
</style></head><body><main>${markup}</main></body></html>`
}
