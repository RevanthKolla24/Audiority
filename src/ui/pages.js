// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * ui/pages.js
 * Renderer-side Settings and Statistics pages. Shares renderer helpers and asks the backend to save validated data. Guide: preferences; palette previews; page navigation; statistics; events.
 */
let currentPage = 'queue', preferencesData;
let preferencesDirty = false;
function renderThreadingCapabilities(capabilities) {
  const known = capabilities && Object.values(capabilities).every(value => typeof value === 'boolean');
  const unsupported = known && Object.values(capabilities).every(value => value === false);
  $('pref-threads').disabled = !!unsupported;
  $('threading-support').textContent = unsupported ? 'These audio encoders do not support multiple threads. Your saved limit is retained for builds that do.' : known ? 'The limit applies only to encoders that support multiple threads.' : 'Encoder support is checked when media tools are first used. This limit does not control verification scans.';
}
api.onUpdate(update => { if (update.type === 'tool-capabilities') renderThreadingCapabilities(update.encoderThreading); });
function updatePreferencesDraftState() {
  $('settings-dirty').textContent = preferencesDirty ? 'Unsaved changes' : '';
  $('settings-discard').hidden = !preferencesDirty;
}
function renderUpdateState(state) {
  const labels = { disabled: 'Automatic updates are available in installed Windows/macOS builds, not development runs.', idle: 'Ready to check.', checking: 'Checking for updates…', current: 'You are up to date.', downloading: `Downloading ${state.version || 'update'} · ${Math.floor(state.percent || 0)}%`, ready: `Version ${state.version} is ready. Installation waits until work is idle.`, available: `Version ${state.version} is available for manual download on macOS.`, installing: 'Saving queue and starting installer…', error: `Update failed: ${state.error}. You can retry below.` };
  $('update-status').textContent = labels[state.status] || 'Update status unavailable.';
  $('update-check').disabled = ['disabled', 'checking', 'downloading', 'installing'].includes(state.status);
  $('update-check').textContent = state.status === 'error' ? 'Retry update check' : 'Check for updates';
  $('update-install').hidden = !['ready', 'available'].includes(state.status) && !state.canInstall;
  $('update-install').textContent = state.status === 'available' ? 'Open release page' : 'Install and restart';
}
$('update-check').addEventListener('click', () => safe(async () => renderUpdateState(await api.checkUpdates())));
$('update-install').addEventListener('click', () => safe(async () => renderUpdateState(await api.installUpdate())));
api.onUpdate(update => { if (update.type === 'app-update') renderUpdateState(update.state); });
safe(async () => renderUpdateState(await api.getUpdateState()));
const preferenceBooleans = ['watchConvert', 'notifyFinished', 'background', 'trashOriginals', 'keepDefaultTrack', 'keepOriginal', 'normalizeVolume', 'dialogueBoost', 'clearCompletedOnRestart', 'rememberOutput', 'preserveFolders', 'preventSleep', 'compact', 'reducedMotion', 'statsEnabled', 'storeFilenames'];
// Apply preferences: receives value. Updates state or visible controls; callers use the side effect.
function applyPreferences(value) {
  document.documentElement.classList.toggle('compact', value.compact);
  document.documentElement.classList.toggle('reduced-motion', value.reducedMotion);
}
function fillPreferences(data) {
  preferencesDirty = false;
  updatePreferencesDraftState();
  preferencesData = data;
  updateWatchControls();
  $('pref-watchEnabled').checked = data.preferences.watchEnabled;
  $('settings-watch-folder').textContent = data.preferences.watchFolder || 'No watch folder selected';
  $('pref-allowedLanguages').value = (data.preferences.allowedLanguages || []).join(', ');
  for (const key of preferenceBooleans) $(`pref-${key}`).checked = data.preferences[key];
  for (const key of ['parallelJobs', 'threads', 'inspectionConcurrency', 'outputSuffix']) $(`pref-${key}`).value = data.preferences[key];
  renderThreadingCapabilities(data.encoderThreading);
  $('settings-output').textContent = data.outputDirectory || 'No output folder selected';
  $('settings-result').textContent = data.warning || '';
  applyPreferences(data.preferences);
  $('trash-warning').hidden = !data.preferences.trashOriginals;
  output = data.outputDirectory || ''; syncOutputFolder();
  if (typeof invalidateBatchPreview === 'function') invalidateBatchPreview();
  if (typeof setupData !== 'undefined' && setupData?.profile && typeof effectivePolicyText === 'function') {
    $('active-profile').textContent = profileText(setupData.profile);
    $('profile-policy-detail').textContent = effectivePolicyText(setupData.profile);
  }
  renderPresetThemes();
}
// Render preset themes: receives no explicit arguments (uses current state). Updates state or visible controls; callers use the side effect.
function renderPresetThemes() {
  if (!appearanceData) return;
  const parent = $('theme-presets'); parent.replaceChildren();
  for (const mode of ['light', 'dark']) {
    parent.append(element('h3', '', mode === 'light' ? 'Light' : 'Dark & high contrast'));
    for (const theme of appearanceData.builtins.filter(t => t.mode === mode)) {
      const button = element('button', 'theme-preset'); button.disabled = themePending; button.type = 'button';
      button.setAttribute('aria-pressed', String(theme.id === appearanceData.state.activeId));
      const palette = element('span', 'palette');
      for (const token of ['background', 'surface', 'accent', 'text']) { const swatch = element('i'); swatch.style.backgroundColor = theme.colors[token]; palette.append(swatch); }
      button.append(palette, document.createTextNode(theme.name));
      button.addEventListener('click', () => safe(async () => { await changeTheme({ type: 'select', id: theme.id }); renderPresetThemes(); })); parent.append(button);
    }
  }
}
// Show page: receives page. Updates state or visible controls; callers use the side effect.
function showPage(page) {
  // Direct transitions (native menu commands and profile entry/exit) also
  // supersede pending requests, even if a profile draft subsequently closes.
  navigationVersion++;
  if (typeof profileEditing !== 'undefined' && profileEditing) {
    if (page === 'queue') return;
    throw new Error('Save or cancel the profile first.');
  }
  currentPage = page;
  $('settings-page').hidden = page !== 'settings'; $('statistics-page').hidden = page !== 'statistics';
  $('setup').hidden = page !== 'queue' || !!savedSettings;
  $('workspace').hidden = page !== 'queue' || !savedSettings;
  for (const name of ['queue', 'settings', 'statistics']) { if (page === name) $(`nav-${name}`).setAttribute('aria-current', 'page'); else $(`nav-${name}`).removeAttribute('aria-current'); }
  $('view-title').textContent = page === 'settings' ? 'Settings' : page === 'statistics' ? 'Activity' : savedSettings ? 'Queue' : 'Create an audio profile';
  if (typeof syncListNavigation === 'function') syncListNavigation();
  if (page === 'queue') render();
}
// A slow page request must never override a newer navigation choice or profile draft.
let navigationVersion = 0;
async function navigatePage(name) {
  const version = ++navigationVersion;
  // Say why nothing happens. The menu command and the sidebar views all come through here.
  if (profileEditing) throw new Error('Save or cancel the profile first.');
  let data;
  try {
    if (name === 'settings' && !(typeof preferencesDirty !== 'undefined' && preferencesDirty)) data = await api.getAppSettings();
    if (name === 'statistics') data = await api.getStatistics();
  } catch (error) {
    if (version !== navigationVersion || profileEditing) return;
    throw error;
  }
  if (version !== navigationVersion || profileEditing) return;
  if (name === 'settings' && !(typeof preferencesDirty !== 'undefined' && preferencesDirty)) fillPreferences(data);
  if (name === 'statistics') renderStatistics(data);
  showPage(name);
}
for (const name of ['queue', 'settings', 'statistics']) $(`nav-${name}`).addEventListener('click', () => safe(() => navigatePage(name)));
let preferencesEditVersion = 0;
for (const event of ['input', 'change']) $('app-settings-form').addEventListener(event, () => {
  preferencesEditVersion++;
  preferencesDirty = true;
  updatePreferencesDraftState();
});
$('settings-discard').addEventListener('click', () => safe(async () => {
  const version = preferencesEditVersion;
  const data = await api.getAppSettings();
  if (version === preferencesEditVersion) fillPreferences(data);
}));
$('app-settings-form').addEventListener('submit', event => { event.preventDefault(); safe(async () => {
  if (!preferencesData || $('settings-save').disabled) return;
  const editVersion = preferencesEditVersion, originalData = preferencesData;
  const value = { ...preferencesData.preferences };
  value.watchEnabled = $('pref-watchEnabled').checked;
  for (const key of preferenceBooleans) value[key] = $(`pref-${key}`).checked;
  for (const key of ['parallelJobs', 'threads', 'inspectionConcurrency']) value[key] = Number($(`pref-${key}`).value);
  value.allowedLanguages = $('pref-allowedLanguages').value.split(',').map(s => s.trim()).filter(Boolean);
  value.outputSuffix = $('pref-outputSuffix').value;
  $('settings-save').disabled = true;
  $('settings-discard').disabled = true;
  updateWatchControls();
  try {
    const data = await api.saveAppSettings(value);
    // Also after leaving the page: the form must not go on calling saved values unsaved.
    if (preferencesData !== originalData) return;
    if (editVersion === preferencesEditVersion) {
      fillPreferences(data);
      $('settings-result').textContent = data.warning || 'Settings saved.';
    } else {
      $('settings-result').textContent = 'Submitted settings saved. Your newer edits are not saved yet.';
    }
  }
  catch (error) { $('settings-result').textContent = error.message; throw error; }
  finally { $('settings-save').disabled = false; $('settings-discard').disabled = false; updateWatchControls(); }
}); });
$('settings-pick-output').addEventListener('click', () => safe(chooseOutputFolder));
let pickingWatchFolder = false;
function updateWatchControls() {
  const busy = !preferencesData || startupBusy || recoveryBusy || importing || running || managingProfiles || pickingWatchFolder || $('settings-save').disabled;
  $('settings-pick-watch').disabled = busy;
  $('settings-clear-watch').disabled = busy || !preferencesData.preferences.watchFolder;
}
function editWatchFolder(folder) {
  preferencesData.preferences.watchFolder = folder;
  if (!folder) $('pref-watchEnabled').checked = false;
  $('settings-watch-folder').textContent = folder || 'No watch folder selected';
  preferencesEditVersion++;
  preferencesDirty = true;
  updatePreferencesDraftState();
  updateWatchControls();
}
$('settings-clear-watch').addEventListener('click', () => editWatchFolder(''));
$('settings-pick-watch').addEventListener('click', () => safe(async () => {
  if (!preferencesData || pickingWatchFolder) return;
  const original = preferencesData;
  pickingWatchFolder = true;
  updateWatchControls();
  try {
    const folder = await api.pickWatchFolder();
    if (folder && preferencesData === original) editWatchFolder(folder);
  } finally { pickingWatchFolder = false; updateWatchControls(); }
}));
$('settings-edit-profile').addEventListener('click', () => safe(async () => { if (!savedSettings) throw new Error('Create an audio profile first.'); showPage('queue'); openSetup(); }));
$('settings-diagnostics').addEventListener('click', () => safe(() => api.exportDiagnostics()));
// The unit is chosen from the rounded number, so nothing reads "1000.0 MB".
const gb = bytes => {
  const kilo = (bytes / 1e3).toFixed(1), mega = (bytes / 1e6).toFixed(1);
  return Number(kilo) < 1000 ? `${kilo} kB` : Number(mega) < 1000 ? `${mega} MB` : `${(bytes / 1e9).toFixed(2)} GB`;
};
// Render statistics: receives { stats, warning, enabled }. Updates state or visible controls; callers use the side effect.
function renderStatistics({ stats, warning, enabled }) {
  $('stats-note').textContent = `${enabled ? 'Local recording enabled' : 'Recording paused'} · Since ${new Date(stats.since).toLocaleDateString()}. Source GB means full source files producing verified outputs, not audio bytes encoded. GB is decimal. History starts with this feature; repeat exports count as separate jobs. ${warning || ''}`;
  const t = stats.totals; const cards = $('stats-cards'); cards.replaceChildren();
  for (const [label, value] of [['Files converted', t.completed], ['Source data processed', gb(t.sourceBytes)], ['Output written', gb(t.outputBytes)], ['Tracks re-encoded', t.encoded], ['DTS cores extracted', t.extracted], ['Tracks downmixed', t.downmixed], ['Source tracks copied without conversion', t.copied], ['Processing time', `${(t.processingSeconds / 3600).toFixed(2)} h`], ['Media duration', `${(t.mediaSeconds / 3600).toFixed(2)} h`], ['Failed attempts', t.failed], ['Cancelled attempts', t.cancelled]]) {
    const card = element('div', 'stat-card'); card.append(element('span', 'meta', label), element('strong', '', String(value))); cards.append(card);
  }
  const breakdown = (id, entries) => { const parent = $(id); parent.replaceChildren(); if (!entries.length) parent.append(element('p', 'meta', 'No activity yet.')); for (const [label, value] of entries) { const row = element('div', 'stats-row'); row.append(element('span', '', label), element('span', '', String(value))); parent.append(row); } };
  breakdown('stats-codecs', [...Object.entries(stats.codecs), ...Object.entries(stats.downmixes)]);
  breakdown('stats-profiles', Object.entries(stats.profiles).map(([name, n]) => [name, `${n.completed} completed · ${gb(n.sourceBytes)} · ${n.failed} failed · ${n.cancelled} cancelled`]));
  breakdown('stats-days', Object.entries(stats.days).sort(([a], [b]) => b.localeCompare(a)).slice(0, 30).map(([day, n]) => [day, `${n.completed} completed · ${gb(n.sourceBytes)} · ${n.failed} failed · ${n.cancelled} cancelled`]));
  breakdown('stats-recent', stats.recent.map(job => [`${new Date(job.at).toLocaleString()} · ${job.profile}${job.filename ? ` · ${job.filename}` : ''}`, `${job.status} · ${job.counts.processingSeconds.toFixed(1)} s · ${gb(job.counts.sourceBytes)}`]));
}
$('stats-refresh').addEventListener('click', () => safe(async () => renderStatistics(await api.getStatistics())));
for (const action of ['export', 'reset']) $(`stats-${action}`).addEventListener('click', () => safe(async () => renderStatistics(await api.statisticsOperation(action))));
api.onUpdate(update => { if (update.type === 'statistics-changed' && currentPage === 'statistics') safe(async () => renderStatistics(await api.getStatistics())); });
safe(async () => { const data = await api.getAppSettings(); fillPreferences(data); $('app-version').textContent = `Audiority ${data.version}${data.buildId ? ` · ${data.buildId}` : ''}`; render(); });

// Panels share one form so switching categories does not discard drafts.
function showSettingsCategory(category) {
  for (const panel of document.querySelectorAll('[data-settings-panel]')) panel.hidden = panel.dataset.settingsPanel !== category;
  $('appearance-panel').hidden = category !== 'appearance';
  $('about-panel').hidden = category !== 'privacy';
  for (const button of document.querySelectorAll('[data-settings]')) {
    if (button.dataset.settings === category) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
}
for (const button of document.querySelectorAll('[data-settings]')) button.addEventListener('click', () => showSettingsCategory(button.dataset.settings));
// Show the invalid field's category before native form validation focuses it.
$('app-settings-form').addEventListener('invalid', event => {
  const panel = event.target.closest('[data-settings-panel]');
  if (panel) showSettingsCategory(panel.dataset.settingsPanel);
}, true);
showSettingsCategory('files');

// Keep secondary explanations available without burying everyday settings.
const themeChoices = element('details', 'settings-explanation');
themeChoices.append(element('summary', '', 'Browse theme presets'));
$('theme-presets').before(themeChoices);
themeChoices.append($('theme-presets'));
