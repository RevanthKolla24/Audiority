// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Preview exactly one selected failure report. Saving never uploads it.
let diagnosticJobId = '', diagnosticVersion = 0, diagnosticSelection = null;
let diagnosticOpener;
async function refreshDiagnosticPreview() {
  const version = ++diagnosticVersion;
  diagnosticSelection = null; $('diagnostic-save').disabled = true;
  $('diagnostic-preview').value = ''; $('diagnostic-result').textContent = 'Loading report…';
  const options = { jobId: diagnosticJobId, reportId: $('diagnostic-attempt').value, includePaths: $('diagnostic-paths').checked };
  try {
    const result = await api.getDiagnostics(options);
    if (version !== diagnosticVersion || !$('diagnostic-dialog').open) return;
    $('diagnostic-preview').value = JSON.stringify(result.report, null, 2);
    $('diagnostic-result').textContent = '';
    diagnosticSelection = { ...options, reportId: result.reportId };
    $('diagnostic-save').disabled = false;
  } catch (error) { if (version === diagnosticVersion && $('diagnostic-dialog').open) $('diagnostic-result').textContent = error.message; }
}
function openFailureReport(item) {
  diagnosticOpener = document.activeElement;
  diagnosticJobId = item.id;
  $('diagnostic-paths').checked = false;
  $('diagnostic-preview').value = '';
  const reports = [...(item.failureReports || [])].reverse();
  if (item.hasDiagnostic) reports.push({ id: 'legacy', stage: 'Saved legacy diagnostic' });
  $('diagnostic-attempt').replaceChildren(...reports.map((report, index) => {
    const option = element('option', '', report.at ? `${index ? 'Previous' : 'Latest'} · ${new Date(report.at).toLocaleString()} · ${report.stage}` : report.stage); option.value = report.id; return option;
  }));
  $('diagnostic-dialog').showModal();
  void refreshDiagnosticPreview();
}
for (const id of ['diagnostic-paths', 'diagnostic-attempt']) $(id).addEventListener('change', () => { void refreshDiagnosticPreview(); });
$('diagnostic-close').addEventListener('click', () => $('diagnostic-dialog').close());
$('diagnostic-dialog').addEventListener('close', () => {
  diagnosticVersion++; diagnosticSelection = null;
  const target = diagnosticOpener?.isConnected ? diagnosticOpener : document.querySelector(`[data-id="${CSS.escape(diagnosticJobId)}"] .export-failure-report`);
  diagnosticOpener = null; diagnosticJobId = '';
  $('diagnostic-save').disabled = true;
  $('diagnostic-preview').value = ''; $('diagnostic-attempt').replaceChildren(); $('diagnostic-result').textContent = '';
  target?.focus();
});
function invalidateDiagnosticPreview() {
  if (diagnosticJobId && !items.has(diagnosticJobId)) {
    diagnosticVersion++; diagnosticSelection = null;
    if ($('diagnostic-dialog').open) $('diagnostic-dialog').close();
  }
}
$('diagnostic-save').addEventListener('click', async () => {
  if (!diagnosticSelection) return;
  const selection = diagnosticSelection, version = diagnosticVersion;
  $('diagnostic-save').disabled = true;
  try { const result = await api.exportDiagnostics(selection); if (version === diagnosticVersion) $('diagnostic-result').textContent = result?.saved ? 'Report saved. Nothing was uploaded.' : 'Export cancelled.'; }
  catch (error) { if (version === diagnosticVersion) $('diagnostic-result').textContent = error.message; }
  finally { if (version === diagnosticVersion && selection === diagnosticSelection) $('diagnostic-save').disabled = false; }
});
