// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Batch controls operate on queue membership only; they never delete media.
const selectedJobs = new Set();
let queueFilter = 'all', batchVersion = 0;
let selectingJobs = false;
function matchesQueueFilter(item) {
  return queueFilter === 'all' || queueFilter === 'runnable' && isRunnable(item) ||
    queueFilter === 'complete' && item.status === 'Complete' ||
    queueFilter === 'failed' && item.status === 'Error' ||
    queueFilter === 'blocked' && !item.output && !!(item.blocked || item.outputPreview?.blocked);
}
function updateBatchControls() {
  const busy = running || importing || recoveryBusy || (typeof managingProfiles !== 'undefined' && managingProfiles);
  for (const id of selectedJobs) if (!items.has(id)) selectedJobs.delete(id);
  $('retry-failed').disabled = busy || ![...items.values()].some(item => item.status === 'Error' && isRunnable(item));
  $('clear-completed').disabled = busy || ![...items.values()].some(item => item.status === 'Complete');
  $('remove-selected').disabled = busy || !selectedJobs.size;
  const hiddenSelections = [...selectedJobs].filter(id => !matchesQueueFilter(items.get(id))).length;
  $('remove-selected').textContent = selectedJobs.size ? `Remove selected (${selectedJobs.size}${hiddenSelections ? `; ${hiddenSelections} hidden` : ''})` : 'Remove selected';
  $('refresh-preview').disabled = busy || !output;
  for (const input of document.querySelectorAll('.select-job input')) input.disabled = busy;
}
function syncSelectionMode() {
  if (!items.size) { selectingJobs = false; selectedJobs.clear(); }
  $('queue').classList.toggle('selecting-jobs', selectingJobs);
  $('select-jobs').setAttribute('aria-pressed', String(selectingJobs));
  $('clear-selection').hidden = !selectingJobs;
  $('remove-selected').hidden = !selectedJobs.size;
}
$('select-jobs').addEventListener('click', () => {
  selectingJobs = true;
  $('queue-options').open = false;
  syncSelectionMode();
  ($('queue').querySelector('.select-job input:not(:disabled)') || $('clear-selection')).focus();
});
$('clear-selection').addEventListener('click', () => {
  selectingJobs = false; selectedJobs.clear();
  for (const input of $('queue').querySelectorAll('.select-job input')) input.checked = false;
  syncSelectionMode(); updateBatchControls();
  $('queue-options').querySelector('summary').focus();
});
async function removeJobs(action) {
  const removed = await api.queueOperation(action);
  for (const id of removed) { items.delete(id); selectedJobs.delete(id); expandedTracks.delete(id); }
  if (typeof invalidateDiagnosticPreview === 'function') invalidateDiagnosticPreview();
  invalidateBatchPreview(); render();
}
let forecastTimer;
function canForecast() {
  return output && items.size && !startupBusy && !running && !importing && !recoveryBusy && !managingProfiles;
}
function invalidateBatchPreview() {
  clearTimeout(forecastTimer);
  forecastTimer = setTimeout(() => { if (canForecast()) void refreshForecast(); }, 250);
  batchVersion++;
  $('batch-space').textContent = 'Preview needs refreshing after queue or destination changes.';
  $('batch-paths').replaceChildren();
}
$('queue-filter').addEventListener('change', () => {
  const filter = $('queue-filter');
  queueFilter = filter.value; queuePage = 0;
  $('filter-indicator').textContent = queueFilter === 'all' ? '' : ` · ${filter.selectedOptions[0].textContent}`;
  render();
});
for (const id of ['queue-options']) {
  const disclosure = $(id);
  document.addEventListener('click', event => { if (!disclosure.contains(event.target)) disclosure.open = false; });
}
$('queue-options').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !$('queue-options').open) return;
  $('queue-options').open = false;
  $('queue-options').querySelector('summary').focus();
});
$('retry-failed').addEventListener('click', () => safe(() => api.retryFailed()));
$('clear-completed').addEventListener('click', () => safe(() => removeJobs({ type: 'completed' })));
$('remove-selected').addEventListener('click', () => safe(() => removeJobs({ type: 'selected', ids: [...selectedJobs] })));
$('refresh-preview').addEventListener('click', () => safe(refreshForecast));
async function refreshForecast() {
  clearTimeout(forecastTimer);
  const version = ++batchVersion;
  $('batch-space').textContent = 'Checking destinations and free space…';
  try {
    const result = await api.previewBatch();
    if (version !== batchVersion) return;
    const gb = value => `${(value / 1e9).toFixed(2)} GB`;
    $('batch-space').textContent = `${gb(result.freeBytes)} free · ${gb(result.outputBytes)} output budget · ${gb(result.requiredBytes)} peak space budget · ${result.sufficient ? 'Budget fits' : 'Not enough space for the batch budget; reduce the queue or change destination'}.`;
    $('batch-paths').replaceChildren();
    for (const row of result.rows) {
      const p = element('p', 'meta', `${row.name} → ${row.destination}${row.conflicts ? ` · ${row.conflicts} name conflict(s); numbered alternative` : ''}`);
      $('batch-paths').append(p);
      for (const conflict of row.subtitleConflicts || []) $('batch-paths').append(element('p', 'warning-text', 'Subtitle already exists and will be left unchanged. ' + conflict));
    }
    if (!result.rows.length) $('batch-paths').append(element('p', 'meta', 'No runnable jobs to preview.'));
  } catch (error) {
    if (version === batchVersion && canForecast() && !/current operation finishes/.test(error.message)) $('batch-space').textContent = `Preview unavailable: ${error.message}`;
  }
}
api.onUpdate(update => {
  if (['item', 'status', 'running', 'importing', 'recovery-busy', 'startup-state'].includes(update.type)) {
    if (update.type !== 'status' || !['Converting', 'Verifying', 'Publishing'].includes(update.status)) invalidateBatchPreview();
  }
});
updateBatchControls();
render();
