// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * ui/renderer.js
 * Renderer-side queue workspace with no Node.js access. Uses window.audiority for privileged operations. Guide: DOM helpers; ETA; incremental cards; pagination/actions; backend updates.
 */
const api = window.audiority;
const $ = id => document.getElementById(id);
const items = new Map();
// Map keeps jobs addressable by ID; the DOM is only a visible projection of this state.
const expandedTracks = new Set();
let profileWarningSet = new Set();
let running = false, importing = false, output = '', queuePage = 0, renderScheduled = false;
let queuePaused = false, pauseRequestPending = false;
let recoveryBusy = false;
let priorityRequestPending = false;
let startupBusy = false;
let startupRevision = -1;
function renderStartupState(state) {
  if (state.revision < startupRevision) return;
  startupRevision = state.revision;
  startupBusy = !!state.busy;
  const status = $('startup-status');
  status.hidden = !startupBusy;
  status.textContent = startupBusy ? `${state.phase || 'Restoring queue…'}${state.total ? ` ${state.completed} / ${state.total} checked` : ''}` : '';
  for (const id of ['setup', 'workspace', 'settings-page', 'statistics-page']) $(id).inert = startupBusy;
  render();
}
let firstRunnableId = '', runnableCount = 0;
const queuePageSize = 50;
function scheduleRender() { if (renderScheduled) return; renderScheduled = true; requestAnimationFrame(() => { renderScheduled = false; render(); }); }
function syncOutputFolder() {
  // The list has room for the folder's name only; the full path stays in the tooltip.
  $('destination').textContent = output ? listDesign() ? `Saving to ${output.split(/[\\/]/).filter(Boolean).at(-1) || output}` : output : 'Choose output folder…';
  $('folder').setAttribute('aria-label', output ? `Change output folder: ${output}` : 'Choose output folder');
  $('folder').title = output || 'Choose output folder';
  $('settings-output').textContent = output || 'No output folder selected';
}
async function chooseOutputFolder() {
  const selected = await api.pickOutput();
  if (selected) output = selected;
  syncOutputFolder(); render();
  if (typeof invalidateBatchPreview === 'function') invalidateBatchPreview();
}
const label = codec => !codec ? 'Unknown' : codec === 'dtshd' ? 'DTS-HD' : codec === 'dca' || codec === 'dts' ? 'DTS' : codec === 'ac3' ? 'Dolby Digital' : codec === 'eac3' ? 'Dolby Digital Plus' : codec.startsWith('pcm_') ? 'PCM' : codec.toUpperCase();
function element(tag, className, text) { const node = document.createElement(tag); if (className) node.className = className; if (text !== undefined) node.textContent = text; return node; }
function progressValue(item) { return Number.isFinite(item.progress) ? Math.min(1, Math.max(0, item.progress)) : 0; }
function remainingText(seconds) {
  const rounded = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(rounded / 3600), minutes = Math.floor(rounded % 3600 / 60);
  return `${hours ? `${hours}h ` : ''}${hours || minutes ? `${minutes}m ` : ''}${rounded % 60}s`;
}
function progressText(item) {
  if (item.status === 'Complete') return 'Complete';
  if (item.status === 'Verifying') {
    const check = item.verification;
    const activity = item.activity ? ` · ${remainingText(item.activity.elapsedSeconds)} checks elapsed · last activity ${remainingText(item.activity.lastActivitySecondsAgo)} ago` : '';
    if (!check) return `${item.verificationStage || 'Checking output structure…'} · Estimating check time; publishing follows${activity}`;
    const estimate = Number.isFinite(check.remainingLow) && Number.isFinite(check.remainingHigh) ? `~${remainingText(check.remainingLow)}–${remainingText(check.remainingHigh)} in this phase` : 'Estimating check time';
    const stage = (item.verificationStage || 'Verifying output').split(': source')[0].split(': output')[0].split(' · ')[0];
    const measured = check.fraction > 0 || check.completed > 0 ? `${Math.floor(check.fraction * 100)}% of checks` : 'Measuring check progress';
    return `${check.phase || stage} · ${measured} · ${estimate} · ${check.completed}/${check.total} scans done · ${check.pending?.length ? `${check.pending.join(', ')}; ` : ''}publishing follows${activity}`;
  }
  if (item.status === 'Publishing') {
    const activity = item.activity;
    const bytes = activity?.totalBytes > 0 ? ` · ${(activity.bytesDone / 1024 ** 2).toFixed(1)} / ${(activity.totalBytes / 1024 ** 2).toFixed(1)} MiB` : '';
    return `${item.verificationStage || 'Publishing verified output…'}${bytes}${activity ? ` · ${remainingText(activity.elapsedSeconds)} elapsed · last activity ${remainingText(activity.lastActivitySecondsAgo)} ago` : ' · Finishing file and external subtitles; time remaining unavailable'}`;
  }
  if (item.status !== 'Converting') return item.status;
  const value = progressValue(item);
  const elapsed = item.activity?.elapsedSeconds ?? (item.progressStart ? (Date.now() - item.progressStart) / 1000 : 0);
  const inactive = item.activity?.lastActivitySecondsAgo || 0;
  if (item.activity?.phase === 'artwork') return `Preserving embedded artwork · ${remainingText(elapsed)} elapsed`;
  if (inactive >= 30 && (item.activity?.durationKnown === false || item.duration === 0)) return `Waiting for FFmpeg or storage · ${remainingText(elapsed)} elapsed · last activity ${remainingText(inactive)} ago · checks follow`;
  if (inactive >= 30) return `${Math.floor(value * 100)}% · Waiting for FFmpeg or storage · ${remainingText(elapsed)} elapsed · last progress ${remainingText(inactive)} ago · checks follow`;
  if (value >= .99) return `Finishing MKV · ${remainingText(elapsed)} elapsed · last progress ${remainingText(inactive)} ago · checks follow`;
  if (item.activity?.durationKnown === false || item.duration === 0) return `${remainingText(elapsed)} elapsed · ${remainingText(item.activity?.mediaTimeSeconds || 0)} of media processed · last activity ${remainingText(item.activity?.lastActivitySecondsAgo || 0)} ago · writing only; checks follow`;
  const percent = `${Math.floor(value * 100)}%`;
  // The estimate is for writing/conversion only, not subsequent verification.
  if (elapsed < 3 || value <= 0 || value >= 1) return `${percent} · Estimating… · writing only; checks follow`;
  const remaining = elapsed / value - elapsed;
  return Number.isFinite(remaining) ? `${percent} · ~${remainingText(remaining)} writing remaining · checks follow` : `${percent} · Estimating… · writing only; checks follow`;
}
// Update progress node: receives wrap, item. Updates state or visible controls; callers use the side effect.
function updateProgressNode(wrap, item) {
  wrap.title = item.status === 'Verifying' ? item.verificationStage || '' : '';
  const bar = wrap.querySelector('progress');
  if (item.status === 'Publishing' && item.activity?.totalBytes > 0) bar.value = Math.min(.99, item.activity.bytesDone / item.activity.totalBytes);
  else if (item.status === 'Publishing' || item.status === 'Verifying' && (!item.verification || !(item.verification.fraction > 0 || item.verification.completed > 0)) || item.status === 'Converting' && (item.activity?.durationKnown === false || item.duration === 0 || item.activity?.lastActivitySecondsAgo >= 30 || progressValue(item) >= .99)) bar.removeAttribute('value');
  else bar.value = item.status === 'Complete' ? 1 : item.status === 'Verifying' ? Math.min(0.99, item.verification.fraction) : progressValue(item);
  const text = progressText(item);
  bar.setAttribute('aria-label', `${item.name || 'Media'}: ${item.status}`);
  bar.setAttribute('aria-valuetext', text);
  wrap.querySelector('.progress-text').textContent = text;
}
function createProgress(item) {
  if (item.status === 'Converting' && !item.progressStart && progressValue(item) > 0) item.progressStart = Date.now();
  const wrap = element('div', 'progress-wrap');
  const progress = element('progress'); progress.max = 1;
  progress.setAttribute('aria-label', `${item.name} progress`);
  wrap.append(progress, element('span', 'progress-text'));
  updateProgressNode(wrap, item);
  return wrap;
}
function patchProgress(update) {
  const item = items.get(update.id);
  if (!item) return;
  // Track even off-screen jobs so navigation does not restart the ETA clock.
  if (update.status === 'Converting' && update.progress === 0) delete item.progressStart;
  if (update.status === 'Converting' && !item.progressStart && progressValue(item) > 0) item.progressStart = Date.now();
  if (typeof currentPage !== 'undefined' && currentPage !== 'queue') return;
  if (listDesign()) { patchListProgress(item); return; }
  const card = findCard(update.id);
  if (!card) return;
  if (Object.hasOwn(update, 'error') || Object.hasOwn(update, 'failureReports')) { patchCardState(card, item); return; }
  const status = card.querySelector('.status'); status.textContent = update.status; status.className = `status ${update.status.toLowerCase()}`;
  let wrap = card.querySelector('.progress-wrap');
  if (!wrap) { wrap = createProgress(item); card.append(wrap); }
  updateProgressNode(wrap, item);
}
// A queue card may be destroyed by pagination or filtering while its test runs.
function findCard(id) { if (listDesign()) return listActiveId === id ? $('inspector') : undefined; return [...$('queue').children].find(node => node.dataset.id === id); }
const sampleMessages = new WeakMap();
$('cancel-sample').addEventListener('click', () => safe(() => api.cancelSample()));
function sampleControls(item) {
  const region = element('div', 'sample-test');
  const options = element('fieldset', 'sample-options');
  const position = element('select');
  position.setAttribute('aria-label', 'Test position');
  position.append(new Option('Beginning', 'start'), new Option('Middle', 'middle'), new Option('Custom start', 'custom'));
  position.options[1].disabled = position.options[2].disabled = !(item.duration > 60);
  const seconds = element('input');
  seconds.type = 'number'; seconds.min = 0; seconds.step = 'any'; seconds.value = 0;
  seconds.max = Math.max(0, item.duration - 60);
  seconds.setAttribute('aria-label', 'Start in seconds');
  const custom = element('label', '', 'Seconds ');
  custom.append(seconds); custom.hidden = true;
  position.addEventListener('change', () => { custom.hidden = position.value !== 'custom'; });
  const start = element('button', 'quiet test-sample', 'Test conversion');
  const banner = $('sample-banner');
  const status = element('p', 'meta', sampleMessages.get(item) || 'Optional check of up to 60 seconds. It saves no file. Convert processes and verifies the whole file.');
  status.setAttribute('role', 'status');
  start.addEventListener('click', async () => {
    if (position.value === 'custom' && (!seconds.value || !seconds.reportValidity())) return;
    if (!banner.hidden) return;
    options.disabled = true;
    banner.querySelector('span').textContent = 'Testing audio in ' + item.name;
    banner.hidden = false;
    const report = message => {
      sampleMessages.set(item, message);
      const current = findCard(item.id)?.querySelector('.sample-test .meta');
      if (current) current.textContent = message;
    };
    report('Testing audio and checking the temporary MKV…');
    try {
      const result = await api.testSample(item.id, position.value === 'custom' ? seconds.valueAsNumber : position.value === 'middle' ? 'middle' : 0);
      report('Sample passed at ' + remainingText(result.start) + '. Decoded ' + result.tracks + ' audio track(s). Full conversion and verification are still required.');
    } catch (error) { report(/cancel|abort/i.test(error.message) ? 'Test cancelled.' : 'Test failed. ' + error.message); }
    finally { banner.hidden = true; render(); }
  });
  options.append(position, custom, start);
  region.append(options, status);
  return region;
}
const cardSnapshots = new WeakMap();
// Match backend eligibility: blocked plans must never advertise runnable work.
function isRunnable(item) {
  return !item.output && !item.inspectionFailed && !item.publicationIntent && !item.blocked && !item.outputPreview?.blocked && !!item.needsConversion && ['Ready', 'Error', 'Cancelled'].includes(item.status);
}
// True only when list-design.js is loaded and selected.
function listDesign() { return typeof listDesignActive === 'function' && listDesignActive(); }
function audioPlanSummary(tracks = []) {
  if (!tracks.length) return '';
  const cores = tracks.filter(track => !track.blocked && track.action === 'extract').length;
  const encodes = tracks.filter(track => !track.blocked && track.action === 'encode').length;
  const kept = tracks.filter(track => !track.blocked && (track.action === 'copy' || track.keepOriginal)).length;
  return [cores && `Extract ${cores} DTS ${cores === 1 ? 'core' : 'cores'}`, encodes && `Convert ${encodes} audio ${encodes === 1 ? 'track' : 'tracks'}`, kept && `Keep ${kept} original ${kept === 1 ? 'track' : 'tracks'}`].filter(Boolean).join(' · ');
}
// Plan elements: receives an output preview. Returns the plain-language plan shown before Start.
function planElements({ blocked, summary }) {
  const { steps, notes, addedAudioBytes } = summary;
  const size = addedAudioBytes > 0 ? `About ${gb(addedAudioBytes)} of new audio. Copied video and kept originals take space too.`
    : addedAudioBytes === null ? 'Added size unknown because the file has no duration.' : '';
  return [steps.length && element('p', 'job-plan', steps.join(' ')),
    ...notes.map(note => element('p', blocked ? 'warning-text' : 'meta plan-note', note)),
    size && element('p', 'meta', size)].filter(Boolean);
}
function createItemCard(item) {
    const card = element('article', 'item');
    card.dataset.id = item.id;
    patchCardState(card, item);
    return card;
}
// The plan already explains blocked and unconverted tracks.
function itemWarnings(item) {
  const planned = new Set(item.outputPreview ? (item.tracks || []).filter(t => t.blocked || t.warning && t.action === 'copy').map(t => t.reason) : []);
  return (item.warnings || []).filter(warning => !profileWarningSet.has(warning) && !planned.has(warning));
}
// Errors, recovery actions and warnings for one job, shared by every design.
function messageNodes(item, warnings) {
  const region = document.createDocumentFragment();
  const choice = (text, name, retry) => {
    const button = element('button', 'quiet file-choice', text);
    button.addEventListener('click', () => safe(async () => {
      await api.chooseForFile(item.id, name);
      if (retry) await api.retryItem(item.id);
    }));
    region.append(button);
  };
  if (item.damagedSource) {
    region.append(element('p', 'error', 'This file is damaged or incomplete, so Audiority stopped. A fresh copy is best. If you don’t have one, you can still convert the part that can be read. It may skip or glitch.'));
    choice('Convert what can be read', 'convert-damaged', true);
  } else if (item.error) region.append(element('p', 'error', item.error));
  if (item.normalizationRetry && item.status === 'Error' && !item.output) choice('Retry without normalization', 'skip-normalization', true);
  if (item.canLeaveOut && !item.output) choice('Convert without those subtitles', 'leave-out-unsupported');
  if (item.inspectionFailed) {
    region.append(element('p', 'meta', 'Inspection did not finish. Retry inspection to review the conversion plan before running.'));
    const retry = element('button', 'quiet retry-inspection', 'Retry inspection');
    retry.addEventListener('click', () => safe(() => api.retryInspection(item.id))); region.append(retry);
  }
  if (item.hasDiagnostic || item.failureReports?.length) {
    const exportReport = element('button', 'quiet export-failure-report', 'Preview / export failure report…');
    exportReport.addEventListener('click', () => openFailureReport(item)); region.append(exportReport);
  }
  if (item.conversionReport) {
    const diagnostics = element('details'); diagnostics.append(element('summary', '', 'Verified audio mapping — select and copy to share'));
    const report = element('textarea', '', item.conversionReport); report.value = item.conversionReport; report.readOnly = true; report.rows = 8;
    report.setAttribute('aria-label', 'Verified audio mapping'); report.style.width = '100%';
    report.addEventListener('focus', () => report.select()); diagnostics.append(report); region.append(diagnostics);
  }
  if (item.persistenceWarning) region.append(element('p', 'warning-text', item.persistenceWarning));
  for (const warning of warnings) region.append(element('p', 'warning-text', warning));
  return [...region.children];
}
// Accepts existing card/job; updates changed regions while retaining the card and expanded details.
function patchCardState(card, item) {
  const previous = cardSnapshots.get(card) || {};
  const content = JSON.stringify([item.name, item.size, item.addedAudioBytes, item.duration, item.relativeDirectory, item.subtitleInfo, item.sidecarCount, item.droppedStreams, item.omittedStreams, item.tracks, item.outputPreview, item.output, item.outputUnavailable, item.inspectionFailed, !!item.publicationIntent, !!item.publicationPending, !!item.persistencePending]);
  if (content !== previous.content) {
    // Rebuild only the changed plan region, retaining the card and runtime nodes.
    let body = card.querySelector('.item-content');
    if (!body) { body = element('div', 'item-content'); card.prepend(body); }
    body.replaceChildren();
    const head = element('div', 'item-head');
    const info = element('div'); const name = element('div', 'name', item.name); name.title = item.name; info.append(name);
    const plan = audioPlanSummary(item.tracks);
    if (item.outputPreview) info.append(...planElements(item.outputPreview));
    else if (plan && !item.output) info.append(element('div', 'job-plan', plan));
    head.append(info, element('span', 'status')); body.append(head);
    if (typeof selectedJobs !== 'undefined') {
      const selection = element('label', 'check select-job');
      const checkbox = element('input'); checkbox.type = 'checkbox'; checkbox.checked = selectedJobs.has(item.id);
      checkbox.setAttribute('aria-label', `Select ${item.name}`);
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selectedJobs.add(item.id); else selectedJobs.delete(item.id);
        updateBatchControls(); syncSelectionMode();
      });
      selection.append(checkbox); head.prepend(selection);
    }
    const details = element('details', 'job-details'); details.open = expandedTracks.has(item.id);
    details.append(element('summary', '', 'Details'));
    details.addEventListener('toggle', () => { if (!details.isConnected) return; if (details.open) expandedTracks.add(item.id); else expandedTracks.delete(item.id); });
    if (item.size) details.append(element('p', 'meta', `${(item.size / 1024 ** 3).toFixed(2)} GiB · ${remainingText(item.duration)} · ${item.tracks?.length || 0} audio track(s)`));
    if (item.output || item.relativeDirectory) details.append(element('p', 'meta', `Output: ${item.output || item.relativeDirectory}`));
    if (item.subtitleInfo?.ass) details.append(element('p', 'meta', `${item.subtitleInfo.ass} source ASS/SSA track(s) · ${item.subtitleInfo.fonts} embedded font(s). Retained subtitles and attachments are checked before publication; player rendering is not confirmed.`));
    const filtered = (item.droppedStreams || []).filter(index => !item.omittedStreams?.includes(index));
    if (filtered.length) body.append(element('p', 'warning-text', `Language filter removes source stream(s): ${filtered.join(', ')}. Review language policy before starting.`));
    if (item.sidecarCount) details.append(element('p', 'meta', `${item.sidecarCount} external subtitle(s) will be copied alongside converted output.`));
    if (item.outputPreview) {
      const preview = element('section', 'audio-output-preview');
      preview.setAttribute('aria-label', 'Planned audio output');
      if (!item.outputPreview.blocked) preview.append(element('p', 'meta', `Planned audio output: ${item.outputPreview.outputs.length} track(s).`));
      const extra = element('div', 'audio-output-extra');
      for (const output of item.outputPreview.outputs) {
        extra.append(element('p', 'meta', `${output.ordinal + 1}. ${output.role} · ${label(output.codec)} · ${output.layout}${output.channels ? ` (${output.channels} channels)` : ''} · ${output.language}${output.title ? ` · ${output.title}` : ''}${output.bitrate ? ` · ${Math.round(output.bitrate / 1000)} kbit/s` : ''}${output.default ? ' · DEFAULT flag' : ''}`));
      }
      preview.append(extra);
      if (!item.outputPreview.blocked) {
        if (!item.outputPreview.outputs.some(output => output.default)) preview.append(element('p', 'meta', 'No default audio flag is planned; player selection may vary.'));
        preview.append(element('p', 'meta', 'Planned flags are not a guarantee of player selection. Retained originals may have a different layout; playback-system handling may still be required.'));
      }
      if (item.outputPreview.blocked) body.append(element('p', 'warning-text', item.outputPreview.summary.notes.length ? 'This file is blocked until you change the profile or its track choices in Details.' : 'Output blocked: resolve the conversion plan before starting.'));
      details.append(preview);
    }
    for (const [index, track] of (item.tracks || []).entries()) {
      const row = element('div', `track${track.warning ? ' warning' : ''}`);
      row.append(element('span', '', `${index + 1}. ${track.sourceProfile || label(track.sourceFormat || track.sourceCodec)} · ${track.sourceLayout || track.layout || `${track.channels || '?'} channels`} · ${track.language}`), element('span', '', `${track.blocked ? 'BLOCKED' : track.action === 'copy' ? 'Keep original' : `${track.keepOriginal ? 'Keep original + additional track ' : ''}${track.action === 'extract' ? 'Extract core →' : '→'} ${label(track.codec)}${track.sourceLayout ? ` · ${track.layout}` : ''}`} — ${track.reason}`));
      const editable = !item.output && !item.inspectionFailed && !item.publicationIntent && !item.persistencePending && !item.publicationPending;
      if (editable && api.setTrackCopyOnly) {
        const control = element('label', 'check copy-only-control'), input = element('input');
        input.type = 'checkbox'; input.checked = !!track.copyOnly; input.className = 'copy-only';
        input.setAttribute('aria-label', `Copy only audio ${index + 1}, ${track.language}. Keep it in the MKV.`);
        control.append(input, document.createTextNode('Copy only for this file'));
        input.addEventListener('change', () => safe(async () => {
          input.disabled = true;
          try { await api.setTrackCopyOnly(item.id, track.index, input.checked); }
          catch (error) { input.checked = !!track.copyOnly; throw error; }
          finally { render(); }
        }));
        row.append(control);
      }
      if ((track.originalIncompatible || track.replaceOriginal) && api.setTrackReplaceOriginal && editable) {
        const control = element('label', 'check copy-only-control'), input = element('input');
        input.type = 'checkbox'; input.className = 'copy-only'; input.checked = !!track.replaceOriginal;
        input.setAttribute('aria-label', `Convert audio ${index + 1}, ${track.language}, without embedding its original. Keep the source file.`);
        control.append(input, document.createTextNode('Convert without embedding this original for this file. Keep the source file.'));
        input.addEventListener('change', () => safe(async () => {
          input.disabled = true;
          try { await api.setTrackReplaceOriginal(item.id, track.index, input.checked); }
          catch (error) { input.checked = !!track.replaceOriginal;
        input.setAttribute('aria-label', `Convert audio ${index + 1}, ${track.language}, without embedding its original. Keep the source file.`); throw error; }
          finally { render(); }
        }));
        row.append(control);
      }
      details.append(row);
    }
    if (!item.output && item.needsConversion && item.tracks?.length && !item.blocked && api.testSample) details.append(sampleControls(item));
    if (details.childElementCount > 1) {
      const toggle = element('button', 'quiet job-details-toggle', 'Details');
      head.append(toggle);
      details.firstElementChild.hidden = true;
      toggle.setAttribute('aria-expanded', String(details.open));
      toggle.addEventListener('click', () => {
        details.open = !details.open;
        if (details.open) expandedTracks.add(item.id); else expandedTracks.delete(item.id);
        toggle.setAttribute('aria-expanded', String(details.open));
      });
      details.addEventListener('toggle', () => toggle.setAttribute('aria-expanded', String(details.open)));
      body.append(details);
    }
  }
  for (const control of card.querySelectorAll('.copy-only')) control.disabled = running || importing || recoveryBusy || (typeof managingProfiles !== 'undefined' && managingProfiles) || item.persistencePending || ['Converting', 'Verifying', 'Publishing'].includes(item.status);
  const status = card.querySelector('.status');
  const displayStatus = !item.output && (item.blocked || item.outputPreview?.blocked) ? 'Blocked' : item.status;
  if (status.textContent !== displayStatus) status.textContent = displayStatus;
  const statusClass = `status ${displayStatus.toLowerCase().replaceAll(' ', '-')}`;
  if (status.className !== statusClass) status.className = statusClass;
  let prioritize = card.querySelector('.prioritize-item');
  if (isRunnable(item) && runnableCount > 1 && firstRunnableId !== item.id) {
    if (!prioritize) {
      prioritize = element('button', 'quiet prioritize-item', '↑ Move to Top');
      prioritize.setAttribute('aria-label', `Move ${item.name} to top of queue`);
      prioritize.addEventListener('click', () => safe(async () => {
        if (priorityRequestPending) return;
        priorityRequestPending = true; render();
        try { await api.prioritizeItem(item.id); queuePage = 0; if (typeof invalidateBatchPreview === 'function') invalidateBatchPreview(); render(); }
        finally { priorityRequestPending = false; render(); }
      }));
    }
    const target = card.querySelector('.job-details') || card.querySelector('.item-head');
    if (prioritize.parentNode !== target) target.append(prioritize);
    prioritize.disabled = importing || recoveryBusy || priorityRequestPending || (typeof managingProfiles !== 'undefined' && managingProfiles);
  } else prioritize?.remove();
  let progress = card.querySelector('.progress-wrap');
  if (item.progress !== undefined || ['Converting', 'Verifying', 'Publishing', 'Complete'].includes(item.status)) {
    if (!progress) { progress = createProgress(item); card.append(progress); }
    updateProgressNode(progress, item);
  } else if (progress) progress.remove();
  const busy = running || importing || recoveryBusy || (typeof managingProfiles !== 'undefined' && managingProfiles);
  for (const control of card.querySelectorAll('.sample-options')) control.disabled = busy || !isRunnable(item);
  let forget = card.querySelector('.forget-output');
  if (item.output && item.outputUnavailable && !item.publicationIntent && !item.persistencePending && !item.publicationPending) {
    if (!forget) {
      forget = element('button', 'quiet forget-output', 'Forget output reference…');
      forget.addEventListener('click', () => safe(() => api.forgetOutput(item.id)));
      card.append(forget);
    }
    forget.disabled = busy;
  } else forget?.remove();
  const visibleWarnings = itemWarnings(item);
  const unresolvedTracks = !item.outputPreview?.blocked && !!item.tracks?.some(t => t.compatibility === 'unresolved');
  const messages = JSON.stringify([item.status, item.error, item.hasDiagnostic, item.failureReports, item.inspectionFailed, item.normalizationRetry, item.damagedSource, item.canLeaveOut, item.conversionReport, visibleWarnings, item.persistenceWarning, unresolvedTracks]);
  if (messages !== previous.messages) {
    let region = card.querySelector('.item-messages');
    if (!region) { region = element('div', 'item-messages'); card.append(region); }
    region.replaceChildren();
    region.append(...messageNodes(item, visibleWarnings));
    if (unresolvedTracks) region.append(element('p', 'warning-text', 'Some tracks remain incompatible or unconfirmed. Converting this file does not resolve those tracks.'));
  }
  for (const button of card.querySelectorAll('.file-choice')) button.disabled = running || importing || recoveryBusy || (typeof managingProfiles !== 'undefined' && managingProfiles);
  const retryInspection = card.querySelector('.retry-inspection');
  if (retryInspection) retryInspection.disabled = running || importing || recoveryBusy || (typeof managingProfiles !== 'undefined' && managingProfiles);
  let reveal = card.querySelector('.reveal-output');
  if (item.output && !item.outputUnavailable && !reveal) {
    reveal = element('button', 'quiet reveal-output', 'Show converted file');
    reveal.addEventListener('click', () => safe(() => api.reveal(item.id))); card.append(reveal);
  } else if ((!item.output || item.outputUnavailable) && reveal) reveal.remove();
  cardSnapshots.set(card, { content, messages });
}
// Reads queue state; patches the visible priority-sorted page and controls without wiping all cards.
function render() {
  const candidates = [...items.values()].filter(isRunnable).sort((a, b) => (b.priority || 0) - (a.priority || 0));
  runnableCount = candidates.length; firstRunnableId = candidates[0]?.id || '';
  // The sidebar counts stay current while Settings or Activity is open.
  if (typeof currentPage !== 'undefined' && currentPage !== 'queue') { if (typeof syncListNavigation === 'function') syncListNavigation(); updateControls(); return; }
  if (listDesign()) { renderList(); updateControls(); return; }
  const queue = $('queue');
  $('workspace').classList.toggle('has-jobs', !!items.size);
  $('queue-section').hidden = !items.size;
  $('drop').hidden = !!items.size;
  $('import-files').classList.toggle('primary', !items.size);
  const all = [...items.values()].filter(item => typeof matchesQueueFilter !== 'function' || matchesQueueFilter(item)).sort((a, b) => (b.priority || 0) - (a.priority || 0));
  queuePage = Math.max(0, Math.min(queuePage, Math.ceil(all.length / queuePageSize) - 1));
  const pageItems = all.slice(queuePage * queuePageSize, (queuePage + 1) * queuePageSize);
  const existing = new Map([...queue.children].filter(node => node.dataset.id).map(node => [node.dataset.id, node]));
  const expected = pageItems.map(item => {
    const card = existing.get(item.id);
    if (!card) return createItemCard(item);
    existing.delete(item.id); patchCardState(card, item); return card;
  });
  for (const orphan of existing.values()) orphan.remove();
  const empty = queue.querySelector('.queue-empty') || queue.querySelector('#empty');
  if (all.length) empty?.remove();
  else if (!empty) {
    const state = element('div', 'queue-empty');
    state.append(element('h2', '', 'No jobs match this filter'), element('p', '', 'Change the filter in Queue options to see your other jobs.'));
    queue.append(state);
  }
  for (let i = 0; i < expected.length; i++) if (queue.children[i] !== expected[i]) queue.insertBefore(expected[i], queue.children[i] || null);
  let nav = queue.querySelector('.queue-pagination');
  if (all.length > queuePageSize) {
    if (!nav) {
    nav = element('div', 'queue-pagination');
    const previous = element('button', 'quiet', '← Previous'); previous.disabled = queuePage === 0;
    previous.addEventListener('click', () => { queuePage--; render(); });
    const next = element('button', 'quiet', 'Next →'); next.disabled = (queuePage + 1) * queuePageSize >= all.length;
    next.addEventListener('click', () => { queuePage++; render(); });
    nav.append(previous, element('span', 'meta', `Page ${queuePage + 1} of ${Math.ceil(all.length / queuePageSize)}`), next); queue.append(nav);
    }
    nav.firstElementChild.disabled = queuePage === 0;
    nav.lastElementChild.disabled = (queuePage + 1) * queuePageSize >= all.length;
    const text = `Page ${queuePage + 1} of ${Math.ceil(all.length / queuePageSize)}`;
    if (nav.querySelector('.meta').textContent !== text) nav.querySelector('.meta').textContent = text;
    if (queue.lastElementChild !== nav) queue.append(nav);
  } else nav?.remove();
  $('count').textContent = all.length === items.size ? items.size : `${all.length} / ${items.size}`;
  updateControls();
  if (typeof syncSelectionMode === 'function') syncSelectionMode();
}
// Busy-state controls must stay current even when queue cards are offscreen.
function updateControls() {
  if (typeof updateBatchControls === 'function') updateBatchControls();
  const profileOperationPending = typeof managingProfiles !== 'undefined' && managingProfiles;
  const persistencePending = [...items.values()].some(i => i.persistencePending);
  const outputUnavailable = [...items.values()].some(i => i.outputUnavailable);
  const publicationUnconfirmed = [...items.values()].some(i => i.publicationIntent);
  const ready = [...items.values()].some(isRunnable);
  const blocked = [...items.values()].some(i => !i.output && (i.blocked || i.outputPreview?.blocked));
  const recoveryAction = persistencePending || (outputUnavailable || publicationUnconfirmed) && !ready;
  $('start').textContent = persistencePending ? 'Retry queue save' : (outputUnavailable || publicationUnconfirmed) && !ready ? 'Recheck outputs' : listDesign() && runnableCount > 1 ? `Convert ${runnableCount}` : 'Convert';
  $('start').hidden = running || !(recoveryAction || (output && ready));
  $('convert-bar').hidden = !items.size && !running;
  $('start').disabled = recoveryBusy || running || importing || profileOperationPending || (!outputUnavailable && !publicationUnconfirmed && !persistencePending && (!output || !ready));
  $('cancel').disabled = !running;
  $('cancel').hidden = !running;
  $('pause').hidden = !running;
  $('pause').disabled = !running || pauseRequestPending;
  $('pause').textContent = queuePaused ? 'Resume' : 'Pause';
  $('pause').setAttribute('aria-pressed', String(queuePaused));
  $('clear').disabled = recoveryBusy || profileOperationPending || running || importing;
  // While the saved queue is being checked, adding files or changing profiles would be refused.
  const checking = recoveryBusy || (typeof startupBusy !== 'undefined' && startupBusy);
  $('folder').disabled = recoveryBusy || running || importing;
  $('folder').classList.toggle('primary', !output && ready && !recoveryAction && !running);
  $('settings-pick-output').disabled = recoveryBusy || running || importing;
  if (typeof updateWatchControls === 'function') updateWatchControls();
  $('import-folder').disabled = checking || running || importing || profileOperationPending;
  $('import-files').disabled = $('import-folder').disabled;
  $('cancel-import').hidden = !importing;
  // The profile editor is already open, so Edit would have nothing to do.
  $('change-setup').disabled = checking || running || importing || profileOperationPending || (typeof profileEditing !== 'undefined' && profileEditing);
  const editWait = running ? 'You can edit the profile when the conversion finishes.' : importing ? 'You can edit the profile when the files are added.'
    : checking || profileOperationPending ? 'You can edit the profile in a moment.' : '';
  $('settings-edit-profile').disabled = !!editWait;
  // A screen reader announces each write, and this runs many times during a conversion.
  if ($('settings-edit-profile-note').textContent !== editWait) $('settings-edit-profile-note').textContent = editWait;
  for (const id of ['rename-profile', 'duplicate-profile', 'delete-profile']) $(id).disabled = recoveryBusy || running || importing || profileOperationPending;
  if (typeof renderProfiles === 'function') renderProfiles();
  $('summary').textContent = running && queuePaused ? 'Queue Paused. Movies already converting will finish.' : running ? listDesign() ? '' : 'Processing locally' : blocked ? listDesign() ? 'Some movies need a choice before they can convert.' : 'Some jobs are blocked. Review their warnings.' : '';
}
$('dismiss-message').addEventListener('click', () => { $('message').textContent = ''; });
async function safe(action) { try { await action(); } catch (error) { $('message').textContent = error.message; } }
async function importFiles(action) { if (running || importing || recoveryBusy || $('workspace').hidden || $('import-folder').disabled) return; importing = true; render(); await safe(action); importing = false; render(); }
$('import-files').addEventListener('click', () => importFiles(() => api.pickFiles()));
$('import-folder').addEventListener('click', () => importFiles(() => api.pickImportFolder()));
$('cancel-import').addEventListener('click', () => safe(() => api.cancelImport()));
document.addEventListener('dragover', event => event.preventDefault());
document.addEventListener('drop', event => event.preventDefault());
// Receiver and Glass keep parts of the queue page outside #workspace, so the whole window takes files.
const acceptsDrop = event => !$('workspace').hidden && !document.querySelector('dialog[open]') && event.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', event => { $('workspace').classList.toggle('drag', acceptsDrop(event) && !$('import-folder').disabled); });
document.addEventListener('dragleave', event => { if (!event.relatedTarget) $('workspace').classList.remove('drag'); });
document.addEventListener('drop', event => {
  $('workspace').classList.remove('drag');
  if (!acceptsDrop(event) || !event.dataTransfer.files.length) return;
  if ($('import-folder').disabled) { $('message').textContent = 'Wait for the current work to finish, then add those files.'; return; }
  importFiles(() => api.addFiles(Array.from(event.dataTransfer.files)));
});
$('folder').addEventListener('click', () => safe(chooseOutputFolder));
$('clear').addEventListener('click', () => safe(async () => { if ([...items.values()].some(item => !['Complete', 'Unchanged'].includes(item.status)) && !window.confirm('Clear the unfinished queue? Media files will stay on disk.')) return; await api.clear(); items.clear(); expandedTracks.clear(); if (typeof selectedJobs !== 'undefined') selectedJobs.clear(); if (typeof invalidateDiagnosticPreview === 'function') invalidateDiagnosticPreview(); if (typeof invalidateBatchPreview === 'function') invalidateBatchPreview(); render(); }));
$('start').addEventListener('click', () => safe(() => api.start()));
$('cancel').addEventListener('click', () => safe(() => api.cancel()));
$('pause').addEventListener('click', () => safe(async () => {
  if (!running || pauseRequestPending) return;
  pauseRequestPending = true; render();
  try { await (queuePaused ? api.resume() : api.pause()); }
  finally { pauseRequestPending = false; render(); }
}));
api.onUpdate(update => {
  if (update.type === 'startup-state') { renderStartupState(update.state); return; }
  if (update.type === 'recovery-busy') {
    recoveryBusy = update.value;
    const banner = $('sample-banner');
    if (update.sampling) {
      banner.querySelector('span').textContent = 'Testing audio…';
      banner.hidden = false;
    } else if (!recoveryBusy) banner.hidden = true;
    render();
    return;
  }
  // A new warning is added to those still showing. Dismissing clears them all.
  if (update.type === 'queue-warning') {
    // These two repeat with changing details, so only the latest of each is kept.
    const repeat = /^(Queue could not be saved|Watch folder): /.exec(update.message)?.[0];
    const kept = $('message').textContent.split('\n').filter(line => line && !(repeat && line.startsWith(repeat)));
    $('message').textContent = [...new Set([...kept, ...update.message.split('\n')])].join('\n');
  }
  if (update.type === 'item') items.set(update.item.id, update.item);
  if (update.type === 'item-removed') { items.delete(update.id); selectedJobs.delete(update.id); expandedTracks.delete(update.id); }
  if (update.type === 'status' && items.has(update.id)) Object.assign(items.get(update.id), update);
  if (update.type === 'status' && ['Converting', 'Verifying', 'Publishing'].includes(update.status)) {
    patchProgress(update);
    if (typeof queueFilter !== 'undefined' && queueFilter !== 'all') scheduleRender();
    return;
  }
  if (update.type === 'running') { running = update.value; if (!running) queuePaused = false; }
  if (update.type === 'paused') queuePaused = update.value;
  if (update.type === 'importing') importing = update.value;
  if (update.type === 'import-progress') $('import-progress').textContent = `${update.found || 0} found · ${update.inspected || 0} inspected · ${update.skipped || 0} skipped`;
  if (update.type === 'import-result') {
    $('import-progress').textContent = '';
    $('import-report').hidden = false;
    $('import-result').textContent = `${update.cancelled ? 'Import cancelled. ' : ''}${update.inspected} inspected · ${update.duplicates} already queued · ${update.failures} failed · ${update.skipped} skipped.\n${update.warnings.join('\n')}`;
  }
  // Queue controls must not wait for a frame: background windows can throttle rAF.
  if (['running', 'paused', 'importing'].includes(update.type)) render();
  else if (!['import-progress', 'statistics-changed'].includes(update.type)) scheduleRender();
});
render();
if (api.getStartupState) void api.getStartupState().then(renderStartupState).catch(error => { $('message').textContent = error.message; });
