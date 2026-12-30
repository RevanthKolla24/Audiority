// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * ui/onboarding.js
 * Renderer-side format rules, equipment setup and profile management. The same draft drives editing, preview and saving.
 */
// Shares the narrow bridge and UI helpers from renderer.js; no Node access.
let setupData, savedSettings, draft, selectedReceiver = '', previewVersion = 0, activeOption = -1, editingId = null, managingProfiles = false, dialogAction = null, setupStep = 1;
const defaultDownmixHelp = $('downmix-help').textContent;
const formatNames = { dca: 'DTS', dts: 'DTS', ac3: 'Dolby Digital (AC-3)', pcm: 'PCM stereo', eac3: 'Dolby Digital Plus', dtshd: 'DTS-HD', truehd: 'Dolby TrueHD' };
let sourceNames = ['ac3', 'eac3', 'dts', 'dtshd', 'truehd', 'pcm', 'flac', 'alac', 'aac', 'mp3', 'opus', 'vorbis'];
function selectOptions(node, options, value) {
  node.replaceChildren();
  for (const [id, text] of options) { const option = element('option', '', text); option.value = id; node.append(option); }
  node.value = value;
}
function checkboxes(id, formats, selected) {
  const parent = $(id); parent.replaceChildren();
  for (const format of formats) {
    const label = element('label', 'check'); const input = element('input'); input.type = 'checkbox'; input.value = format; input.checked = selected.includes(format);
    label.append(input, document.createTextNode(formatNames[format] || format.toUpperCase())); parent.append(label);
  }
}
function checked(id) { return [...$(id).querySelectorAll('input:checked')].map(input => input.value); }
// Show sources: receives parent, sources. Updates state or visible controls; callers use the side effect.
function showSources(parent, sources) {
  for (const [index, source] of (sources || []).entries()) {
    if (!/^https?:\/\//i.test(source)) continue;
    const button = element('button', 'quiet catalog-reference', sources.length === 1 ? 'View manual / reference' : `View reference ${index + 1}`);
    button.type = 'button';
    button.addEventListener('click', () => safe(() => api.openCatalogReference(source)));
    parent.append(button);
  }
}
function receiverDetail() {
  const receiver = setupData.receivers.find(r => r.id === selectedReceiver);
  const detail = $('avr-detail'); detail.replaceChildren();
  if (receiver) {
    detail.append(element('p', 'receiver-summary', `${receiver.status === 'documented' ? 'Documented preset' : receiver.status === 'user-reported' ? 'User-reported preset · confirm on your system' : 'Directory entry · confirm capabilities in Audio rules'}${receiver.codecs.length ? ` · ${receiver.codecs.map(c => formatNames[c] || c).join(', ')}` : ''}`));
    const reference = element('details', 'receiver-reference');
    reference.append(element('summary', '', 'Preset notes'), element('p', '', receiver.note));
    showSources(reference, receiver.sources);
    detail.append(reference);
  } else detail.textContent = 'Custom receiver: open Audio rules… and confirm your receiver’s supported formats.';
  const playback = $('conversion-mode').value === 'playback';
  $('receiver-next').disabled = playback && ((!selectedReceiver || receiver?.status === 'directory-only') && !$('advanced-enabled').checked);
  $('receiver-help').textContent = $('receiver-next').disabled ? 'Choose a supported preset or confirm capabilities in Audio rules.' : '';
}
function searchReceivers() {
  const tokens = $('avr-search').value.toLowerCase().split(/\s+/).map(token => token.replace(/[^a-z0-9]/g, '')).filter(Boolean);
  const matches = setupData.receivers.filter(r => {
    const haystack = [r.name, ...r.aliases].join(' ').toLowerCase().replace(/[^a-z0-9]/g, '');
    return tokens.every(token => haystack.includes(token));
  });
  const results = $('avr-results'); results.replaceChildren(); activeOption = -1;
  for (const receiver of matches) {
    const button = element('button', 'avr-option', `${receiver.name} · ${receiver.status === 'directory-only' ? 'custom confirmation' : receiver.status}`);
    button.type = 'button'; button.id = `option-${receiver.id}`; button.setAttribute('role', 'option'); button.setAttribute('aria-selected', 'false');
    button.addEventListener('click', () => chooseReceiver(receiver)); results.append(button);
  }
  if (!matches.length) results.append(element('p', 'meta', 'No matching model. Use Custom setup below.'));
  results.hidden = false; $('avr-search').setAttribute('aria-expanded', 'true'); $('avr-search').removeAttribute('aria-activedescendant');
}
function chooseReceiver(receiver) {
  selectedReceiver = receiver.id; $('avr-search').value = receiver.name;
  $('avr-results').hidden = true; $('avr-search').setAttribute('aria-expanded', 'false'); $('avr-search').removeAttribute('aria-activedescendant'); receiverDetail();
}
// Add one independently editable source-format rule.
function ruleRow(rule) {
  if (!rule) {
    const used = new Set([...$('rule-list').querySelectorAll('[data-field=source]')].map(control => control.value));
    rule = { source: ['opus', ...sourceNames].find(source => !used.has(source)) || 'opus', scope: 'any', target: 'ac3' };
  }
  const row = element('div', 'rule-row');
  for (const [key, options] of [['source', []], ['scope', [['any', 'All channels'], ['stereo', 'Stereo'], ['surround', 'Mono / surround']]], ['target', [['auto', 'Automatic'], ['copy', 'Copy unchanged'], ...['dts', 'ac3', 'pcm'].map(f => [f, formatNames[f]])]]]) {
    const select = element('select'); select.dataset.field = key; select.setAttribute('aria-label', `Rule ${key}`);
    if (key === 'source') populateSourceSelect(select, matchingSources(), rule.source);
    else selectOptions(select, options, rule[key]);
    row.append(select);
  }
  const remove = element('button', 'quiet', 'Remove'); remove.addEventListener('click', () => { row.remove(); updatePolicyControls(); scheduleProfilePreview(); }); row.append(remove); $('rule-list').append(row); updateFormatCount(matchingSources());
}
function matchingSources() {
  const normalize = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const query = normalize($('audio-format-search').value);
  return sourceNames.filter(id => [id, formatNames[id], id.startsWith('wma') && 'Windows Media Audio', id === 'ac3' && 'DD'].some(name => name && normalize(name).includes(query)));
}
function populateSourceSelect(select, available, selected) {
  const common = new Set(setupData.commonFormats || sourceNames.slice(0, 12));
  const extra = element('optgroup'); extra.label = 'Additional formats';
  select.replaceChildren(new Option('Any supported audio', '*'));
  for (const id of new Set([...available, selected])) {
    if (!id || id === '*') continue;
    const text = id === 'pcm' ? 'PCM' : formatNames[id] || id.toUpperCase();
    (common.has(id) ? select : extra).append(new Option(text, id));
  }
  if (extra.children.length) select.append(extra);
  select.value = selected;
}
function updateFormatCount(available) {
  $('audio-format-count').textContent = $('audio-format-search').value.trim() ? available.length + ' matching formats. Current rules remain selected.' : 'Decoder availability is checked on import. Some originals cannot be embedded in MKV.';
}
function filterAudioFormats() {
  const available = matchingSources();
  for (const select of $('rule-list').querySelectorAll('[data-field=source]')) populateSourceSelect(select, available, select.value);
  updateFormatCount(available);
}
$('audio-format-search').addEventListener('input', filterAudioFormats);
const downmixLayouts = ['7.1', '7.1(wide)', '7.1(wide-side)', '6.1', '6.1(back)', '6.1(front)', '5.1', '5.1(side)'];
function downmixRow(rule) {
  if (!rule) {
    const used = new Set([...$('downmix-list').querySelectorAll('[data-field=source]')].map(s => s.value));
    const source = downmixLayouts.find(layout => !used.has(layout));
    if (!source) return;
    rule = { source, target: source.startsWith('5.1') || source === '6.1(front)' ? 'stereo' : '5.1(side)' };
  }
  const row = element('div', 'rule-row');
  for (const [key, values] of [['source', downmixLayouts], ['target', ['5.1(side)', '3.1', 'stereo']]]) {
    const select = element('select'); select.dataset.field = key; select.setAttribute('aria-label', `Downmix ${key}`);
    selectOptions(select, values.map(v => [v, v]), rule[key]);
    row.append(select);
  }
  const remove = element('button', 'quiet', 'Remove'); remove.addEventListener('click', () => { row.remove(); updatePolicyControls(); previewProfile(); }); row.append(remove); $('downmix-list').append(row);
}
$('add-downmix').addEventListener('click', () => { downmixRow(); updatePolicyControls(); previewProfile(); });

// Accepts settings; fills the single rules editor without discarding saved overrides.
function fillDraft(value) {
  $('audio-format-search').value = '';
  draft = structuredClone(value); selectedReceiver = draft.receiverId;
  $('conversion-mode').value = value.conversionMode || 'playback';
  $('retention-mode').value = value.retentionMode || 'inherit';
  $('language-mode').value = value.languageMode || 'inherit';
  $('avr-search').value = setupData.receivers.find(r => r.id === selectedReceiver)?.name || '';
  $('advanced-enabled').checked = draft.advanced;
  $('manual-fallback').value = draft.manualFallback || 'auto';
  $('allow-rear-to-side').checked = draft.allowRearToSide51 || false;
  $('fit-surround').checked = draft.fitSurround ?? true;
  $('skip-covered').checked = draft.skipCovered ?? false;
  checkboxes('allowed-formats', ['dts', 'ac3', 'pcm'], draft.allowed);
  $('preserve-supported').checked = draft.preserve;
  $('extract-dts-core').checked = draft.extractDtsCore ?? true;
  $('allow-downmix').checked = draft.allowDownmix ?? false;
  $('speaker-layout').value = draft.speakerLayout || 'unknown';
  $('layout-policy').value = draft.layoutPolicy || 'legacy';
  $('profile-allowedLanguages').value = (draft.allowedLanguages || []).join(', ');
  $('profile-keepDefaultTrack').checked = draft.keepDefaultTrack ?? true;
  $('profile-normalize').checked = draft.normalizeVolume ?? false;
  $('profile-dialogue-boost').checked = draft.dialogueBoost ?? false;
  $('profile-keep-original').checked = draft.keepOriginal ?? false;
  checkboxes('excluded-formats', sourceNames, draft.excludedFormats || []);
  $('downmix-list').replaceChildren(); (draft.downmixRules || [{ source: '7.1', target: '5.1(side)' }]).forEach(downmixRow);
  for (const key of ['lossless', 'lossy', 'stereo']) selectOptions($(`${key}-target`), ['dts', 'ac3', 'pcm'].map(f => [f, formatNames[f]]), draft[key]);
  for (const [id, key] of [['ac3-bitrate', 'ac3Bitrate'], ['dts-bitrate', 'dtsBitrate'], ['pcm-bits', 'pcmBits'], ['pcm-rate', 'pcmRate'], ['media-platform', 'platform'], ['audio-connection', 'connection'], ['passthrough', 'passthrough']]) $(id).value = draft[key];
  $('rule-list').replaceChildren(); draft.rules.forEach(ruleRow);
  $('legacy-exclusions').hidden = !draft.excludedFormats?.length;
  $('device-search').value = '';
  selectOptions($('playback-device'), setupData.devices.map(d => [d.id, d.name]), draft.deviceId);
  $('player-app').value = draft.player; $('tv-model').value = draft.tv; $('path-confirmed').checked = draft.pathConfirmed;
  checkboxes('path-formats', ['ac3', 'dts', 'pcm', 'eac3', 'dtshd', 'truehd'], draft.pathCodecs);
  receiverDetail(); deviceDetail();
  updateWorkflowControls();
}
// Disable only inactive controls; their stored values survive policy switching.
function updatePolicyControls() {
  const dtsAc3 = $('conversion-mode').value === 'dts-ac3';
  const retention = $('retention-mode').value;
  const mode = $('conversion-mode').value;
  $('rules-editor').hidden = !['manual', 'playback'].includes(mode);
  $('manual-fallback-control').hidden = mode !== 'manual';
  $('rules-empty').hidden = mode !== 'manual' || $('manual-fallback').value !== 'copy' || $('rule-list').children.length > 0;
  $('rules-help').textContent = mode === 'playback' ? 'Equipment rules require custom capabilities above. Receiver and connection limits apply. More specific channel rules take priority.' : 'Each format has its own rule. Specific channel rules take priority. DTS and Dolby Digital are lossy. PCM is stereo.';
  for (const control of $('rules-editor').querySelectorAll('select, button, input')) control.disabled = mode === 'playback' && !$('advanced-enabled').checked;
  $('legacy-retention-control').hidden = retention !== 'inherit';
  $('quality-options').hidden = mode === 'dts-core';
  const targets = new Set([...$('rule-list').querySelectorAll('[data-field=target]')].map(control => control.value));
  const automatic = mode === 'playback' || mode === 'manual' && ($('manual-fallback').value === 'auto' || targets.has('auto'));
  $('automatic-preferences').hidden = !automatic;
  for (const [id, target] of [['ac3-bitrate-control', 'ac3'], ['dts-bitrate-control', 'dts'], ['pcm-bits-control', 'pcm'], ['pcm-rate-control', 'pcm']]) $(id).hidden = mode === 'dts-ac3' ? target !== 'ac3' : !automatic && !targets.has(target);
  const mappingActive = ['manual', 'dts-ac3'].includes(mode), fits = mappingActive && $('fit-surround').checked;
  $('allow-rear-to-side').disabled = !mappingActive;
  $('fit-surround-control').hidden = $('skip-covered-control').hidden = $('fit-surround-help').hidden = !mappingActive;
  // Automatic fitting already covers this, so it matters only when that is off.
  $('rear-to-side-control').hidden = $('rear-to-side-help').hidden = !mappingActive || $('fit-surround').checked;
  $('retention-mode').disabled = dtsAc3;
  $('profile-keep-original').disabled = dtsAc3 || retention !== 'inherit';
  $('extract-dts-core').disabled = dtsAc3;
  $('retention-help').textContent = dtsAc3 ? 'This preset always retains original DTS alongside Dolby Digital audio.' : retention === 'inherit' ? 'Uses the saved profile retention preference and app default.' : retention === 'keep' ? 'Adds converted tracks alongside originals. Output files will be larger.' : 'Uses converted tracks in the new MKV. This does not delete the source file.';
  const active = dtsAc3 || $('conversion-mode').value === 'manual' || ($('conversion-mode').value === 'playback' && $('layout-policy').value === 'legacy');
  $('allow-downmix').disabled = !active;
  $('add-downmix').disabled = !active || $('downmix-list').childElementCount >= downmixLayouts.length;
  for (const control of $('downmix-list').querySelectorAll('select, button')) control.disabled = !active;
  $('layout-rules-help').textContent = dtsAc3 && fits ? 'Bigger layouts already get a 5.1 version. Add a rule only to choose a different result, such as stereo. Original DTS is also retained.' : dtsAc3 ? 'Dolby Digital supports up to 5.1. Enable only the mappings you approve; 7.1 cannot convert without an approved downmix. Original DTS is also retained.' : active ? 'Explicit layout rules are active when enabled below.' : 'These explicit rules are stored but inactive. The selected system-aware policy or DTS-core-only workflow controls layout handling.';
  $('downmix-help').textContent = dtsAc3 ? 'Rules apply only to DTS in this mode. ' + (fits ? '' : 'Unsupported or unknown layouts block conversion; speaker positions are never guessed. ') + 'Downmixing combines channels and changes the sound. Stereo omits the dedicated LFE channel. For 6.1(front), only stereo downmix is supported because there is no discrete center.' : defaultDownmixHelp;
}
for (const id of ['retention-mode', 'layout-policy', 'conversion-mode', 'fit-surround']) $(id).addEventListener('change', updatePolicyControls);
// Reads schema-backed form controls; returns settings preserving manual rules and layout mappings.
function readDraft() {
  draft.conversionMode = $('conversion-mode').value;
  draft.retentionMode = $('retention-mode').value;
  draft.languageMode = $('language-mode').value;
  draft.manualFallback = $('manual-fallback').value;
  draft.allowRearToSide51 = $('allow-rear-to-side').checked;
  draft.fitSurround = $('fit-surround').checked;
  draft.skipCovered = $('skip-covered').checked;
  draft.extractDtsCore = $('extract-dts-core').checked;
  draft.allowDownmix = $('allow-downmix').checked;
  draft.speakerLayout = $('speaker-layout').value;
  draft.layoutPolicy = $('layout-policy').value;
  draft.allowedLanguages = $('profile-allowedLanguages').value.split(',').map(s => s.trim()).filter(Boolean);
  draft.keepDefaultTrack = $('profile-keepDefaultTrack').checked;
  draft.normalizeVolume = $('profile-normalize').checked;
  draft.dialogueBoost = $('profile-dialogue-boost').checked;
  draft.keepOriginal = $('profile-keep-original').checked;
  draft.excludedFormats = checked('excluded-formats');
  draft.downmixRules = [...$('downmix-list').children].map(row => Object.fromEntries([...row.querySelectorAll('select')].map(select => [select.dataset.field, select.value])));
  return { ...draft, receiverId: selectedReceiver, advanced: $('advanced-enabled').checked, allowed: checked('allowed-formats'), preserve: $('preserve-supported').checked, lossless: $('lossless-target').value, lossy: $('lossy-target').value, stereo: $('stereo-target').value, ac3Bitrate: Number($('ac3-bitrate').value), dtsBitrate: Number($('dts-bitrate').value), pcmBits: Number($('pcm-bits').value), pcmRate: Number($('pcm-rate').value), rules: [...$('rule-list').children].map(row => Object.fromEntries([...row.querySelectorAll('select')].map(select => [select.dataset.field, select.value]))), platform: $('media-platform').value, deviceId: $('playback-device').value, player: $('player-app').value, connection: $('audio-connection').value, tv: $('tv-model').value, passthrough: $('passthrough').value, pathConfirmed: $('path-confirmed').checked, pathCodecs: checked('path-formats') };
}
function deviceDetail() {
  const device = setupData.devices.find(d => d.id === $('playback-device').value);
  if (!device) { $('device-detail').textContent = 'Choose a playback device.'; return; }
  $('device-detail').replaceChildren(element('strong', '', device.name), element('p', '', device.note)); showSources($('device-detail'), device.sources);
  for (const input of $('path-formats').querySelectorAll('input')) input.disabled = !$('path-confirmed').checked;
}
function profileText(profile) {
  if (profile.conversionMode === 'dts-ac3') return 'DTS → Dolby Digital (AC-3) · original DTS retained · playback unconfirmed';
  if (profile.conversionMode === 'dts-core') return 'DTS-core only · other audio copied unchanged · playback unconfirmed';
  if (profile.conversionMode === 'manual') return `Audio rules · ${[...new Set(profile.rules.filter(rule => !['auto', 'copy'].includes(rule.target)).map(rule => formatNames[rule.target]))].join(' / ') || 'Copy audio'} · ${profile.manualFallback === 'copy' ? 'other audio copied' : 'automatic preferences'}`;
  return `${profile.name} · ${profile.allowed.map(c => formatNames[c]).join(' / ') || 'No safe target enabled'} · PCM ≤ ${profile.pcmBits}-bit / ${profile.pcmRate / 1000} kHz`;
}
function effectivePolicyText(profile) {
  const global = typeof preferencesData !== 'undefined' ? preferencesData?.preferences : null;
  const retain = profile.retentionMode === 'replace' ? 'replace converted tracks (profile overrides global)' : profile.retentionMode === 'keep' ? 'retain originals (profile)' : profile.keepOriginal ? 'retain originals (legacy profile)' : global?.keepOriginal ? 'retain originals (global)' : 'replace converted tracks (inherited defaults)';
  const languages = profile.languageMode === 'all' ? 'all languages (profile overrides global)' : profile.languageMode === 'custom' ? `${profile.allowedLanguages.join(', ') || 'all languages'} (profile)` : profile.allowedLanguages.length ? `${profile.allowedLanguages.join(', ')} (legacy profile)` : `${global?.allowedLanguages?.join(', ') || 'all languages'} (global/default)`;
  const system = profile.layoutPolicy && profile.layoutPolicy !== 'legacy' ? ` Installed speakers: ${profile.speakerLayout}. ${profile.systemExplanation || 'System layout policy inactive in explicit conversion mode.'}` : '';
  return `Effective policy: ${retain}; ${languages}. Normalization: ${profile.settings?.normalizeVolume || global?.normalizeVolume ? 'enabled for encoded audio only' : 'off'}. Dialogue boost: ${profile.settings?.dialogueBoost || global?.dialogueBoost ? 'enabled for 7.1 to 5.1 downmixes' : 'off'}.${system}`;
}
async function previewProfile() {
  const version = ++previewVersion;
  const region = $('profile-track-preview');
  region.replaceChildren();
  void api.cancelPreview?.().catch(() => {});
  $('setup-save').disabled = true;
  try {
    const settings = readDraft();
    const profile = await api.previewProfile(settings); if (version !== previewVersion) return;
    $('profile-preview').replaceChildren(element('strong', '', profileText(profile)), element('p', 'notice', effectivePolicyText(profile)), ...profile.warnings.map(w => element('p', 'warning-text', w)));
    const file = $('profile-preview-file').value;
    $('setup-save').disabled = false;
    try {
      if (file) {
        const result = await api.previewProfileTracks(settings, file); if (version !== previewVersion) return;
        region.append(element('h3', '', 'Planned audio output'));
        if (result.outputPreview.blocked) region.append(element('p', 'warning-text', 'Conversion is blocked. Review the track warnings.'));
        region.append(...planElements(result.outputPreview));
        for (const output of result.outputPreview.outputs) region.append(element('p', 'meta', `${output.ordinal + 1}. ${output.role} · ${formatNames[output.codec] || (output.codec.startsWith('pcm_') ? `PCM ${output.codec.includes('24') ? '24-bit' : output.codec.includes('16') ? '16-bit' : output.codec.slice(4)}` : output.codec.toUpperCase())} · ${output.layout} · ${output.language}${output.title ? ` · ${output.title}` : ''}${output.bitrate ? ` · ${Math.round(output.bitrate / 1000)} kbit/s` : ''}${output.default ? ' · Default' : ''}`));
        for (const warning of result.warnings || []) if (!profile.warnings.includes(warning) && !result.tracks.some(track => track.reason === warning)) region.append(element('p', 'warning-text', warning));
        for (const track of result.tracks) region.append(element('p', track.blocked ? 'warning-text' : 'meta', `${formatNames[track.sourceFormat] || label(track.sourceFormat)} · ${track.language} · ${track.reason}`));
      } else region.append(element('p', 'meta', 'Add a media file to the queue to preview its exact audio tracks.'));
    } catch (error) {
      if (version === previewVersion) region.textContent = 'File preview unavailable. You can still save this profile. ' + error.message;
    }
  } catch (error) { if (version === previewVersion) { $('profile-preview').textContent = error.message; $('setup-save').disabled = true; } }
}
// Show step: receives step. Updates state or visible controls; callers use the side effect.
function showStep(step, focus = true) {
  setupStep = step;
  const mode = $('conversion-mode').value, explicit = mode !== 'playback';
  $('manual-page').hidden = mode !== 'manual';
  $('dts-ac3-page').hidden = mode !== 'dts-ac3';
  $('dts-core-page').hidden = mode !== 'dts-core';
  $('explicit-options').hidden = !explicit;
  document.querySelector('.steps').hidden = explicit;
  $('receiver-page').hidden = explicit || step !== 1;
  $('playback-page').hidden = explicit || step !== 2;
  for (const id of ['receiver-next', 'receiver-help']) $(id).hidden = explicit || step !== 1;
  $('playback-back').hidden = explicit || step !== 2;
  $('setup-save').hidden = $('profile-preview').hidden = !explicit && step !== 2;
  $('preview-file-control').hidden = !explicit && step !== 2 || $('profile-preview-file').options.length < 2;
  $('profile-track-preview').hidden = !explicit && step !== 2;
  document.querySelector('.setup-scroll').scrollTop = 0;
  $('step-one').classList.toggle('active', step === 1); $('step-two').classList.toggle('active', step === 2);
  if (!explicit && step === 2) deviceDetail();
  if (explicit || step === 2) scheduleProfilePreview();
  if (focus && !$('setup').hidden) $(explicit ? 'profile-name' : step === 2 ? 'media-platform' : 'avr-search').focus();
}
function updateWorkflowControls() {
  const mode = $('conversion-mode').value;
  $(mode === 'playback' ? 'advanced-rules-body' : 'explicit-options').append($('profile-options'));
  $('workflow-help').textContent = mode === 'manual' ? 'Convert matching formats and copy other audio. Review a queued file before starting.' : mode === 'dts-ac3' ? 'Add Dolby Digital audio for devices that cannot play DTS. Originals are retained.' : mode === 'dts-core' ? 'Extract a verified DTS core without re-encoding. Other audio is copied.' : 'Use your receiver, device and connection to choose compatible audio.';
  updatePolicyControls();
  showStep(setupStep, false);
}
function refreshPreviewFiles() {
  const selected = $('profile-preview-file').value;
  const candidates = [...items.values()].filter(item => item.tracks?.length && !item.inspectionFailed && !item.output);
  selectOptions($('profile-preview-file'), [['', 'Choose a queued file'], ...candidates.map(item => [item.id, item.name])], candidates.some(item => item.id === selected) ? selected : candidates[0]?.id || '');
}
let profilePreviewTimer;
function scheduleProfilePreview() {
  clearTimeout(profilePreviewTimer);
  ++previewVersion;
  $('setup-save').disabled = true;
  profilePreviewTimer = setTimeout(() => { if (!$('setup').hidden) void previewProfile(); }, 120);
}
$('profile-preview-file').addEventListener('change', scheduleProfilePreview);
$('profile-options').addEventListener('change', () => { updatePolicyControls(); scheduleProfilePreview(); });
$('profile-options').addEventListener('input', scheduleProfilePreview);
let profileEditing = false;
function enterWorkspace(profile) {
  profileEditing = false;
  // Picking a look is for the very first start; with a profile made, that is over.
  $('pick-look').hidden = true;
  clearTimeout(profilePreviewTimer); ++previewVersion;
  void api.cancelPreview?.().catch(() => {});
  if ($('advanced-rules-dialog').open) $('advanced-rules-dialog').close();
  if (typeof showPage === 'function') showPage('queue');
  $('setup').hidden = true; $('workspace').hidden = false;
  $('view-title').textContent = 'Queue';
  $('active-profile').textContent = profileText(profile);
  $('profile-policy-detail').textContent = effectivePolicyText(profile);
  profileWarningSet = new Set(profile.warnings);
  $('profile-warning-label').textContent = profile.warnings.length === 1 ? 'Playback compatibility · 1 note' : `Playback compatibility · ${profile.warnings.length} notes`;
  $('active-warnings').replaceChildren(...profile.warnings.map(w => element('p', 'warning-text', w)));
  $('active-warnings').hidden = !profile.warnings.length;
  $('warning-panel').hidden = !profile.warnings.length;
  renderProfiles();
  $('change-setup').disabled = running || importing || managingProfiles;
  render();
}
// The first question hides the full form until it is answered with "Set it up myself" or a receiver.
function quickSetup(state = '') {
  if (state && !setupData.quickSetups?.length) state = '';
  if (state) $('setup').dataset.quick = state; else delete $('setup').dataset.quick;
  $('quick-setup').hidden = !state; $('quick-summary').hidden = state !== 'ready';
  if (state !== 'ask') return;
  $('quick-answers').replaceChildren(...setupData.quickSetups.map(answer => {
    const button = element('button', 'quick-answer'); button.type = 'button'; button.dataset.answer = answer.id; button.setAttribute('aria-pressed', 'false');
    button.append(element('strong', '', answer.label), element('span', 'meta', answer.hint));
    button.addEventListener('click', () => chooseQuick(answer));
    return button;
  }));
  if (!$('setup').hidden) $('quick-answers').firstElementChild.focus();
}
function chooseQuick(answer) {
  if (!answer.settings) { quickSetup(); $('conversion-mode').value = 'playback'; receiverDetail(); updateWorkflowControls(); $('avr-search').focus(); return; }
  for (const button of $('quick-answers').children) button.setAttribute('aria-pressed', String(button.dataset.answer === answer.id));
  fillDraft(answer.settings);
  let name = answer.name;
  for (let n = 2; setupData.library.profiles.some(p => p.name.toLowerCase() === name.toLowerCase()); n++) name = `${answer.name} ${n}`;
  $('profile-name').value = name;
  $('quick-summary').textContent = answer.summary;
  quickSetup('ready');
}
$('quick-manual').addEventListener('click', () => { quickSetup(); showStep(1); });
// Open setup: receives newProfile = false. Updates state or visible controls; callers use the side effect.
let setupOpener = 'change-setup';
function openSetup(newProfile = false) {
  if ($('advanced-rules-dialog').open) $('advanced-rules-dialog').close();
  if (running || importing || recoveryBusy || managingProfiles || profileEditing || !setupData) return;
  if (typeof showPage === 'function') showPage('queue');
  setupOpener = newProfile ? 'new-profile' : 'change-setup';
  editingId = newProfile ? null : setupData.library.activeId;
  profileEditing = true;
  const record = setupData.library.profiles.find(p => p.id === editingId);
  $('profile-name').value = record?.name || '';
  $('view-title').textContent = record ? 'Edit audio profile' : 'Create an audio profile';
  refreshPreviewFiles();
  fillDraft(record?.settings || setupData.newProfileDefaults || setupData.defaults); $('workspace').hidden = true; $('setup').hidden = false;
  $('setup-cancel').hidden = !savedSettings; showStep(1); quickSetup(record ? '' : 'ask'); renderProfiles();
  if (typeof syncListNavigation === 'function') syncListNavigation();
  updateControls();
}
$('avr-search').addEventListener('input', () => { selectedReceiver = ''; receiverDetail(); searchReceivers(); });
$('avr-search').addEventListener('focus', () => { if (setupData) searchReceivers(); });
$('avr-search').addEventListener('keydown', event => {
  const options = [...$('avr-results').querySelectorAll('button')];
  if (event.key === 'Escape') { $('avr-results').hidden = true; $('avr-search').setAttribute('aria-expanded', 'false'); }
  if (['ArrowDown', 'ArrowUp'].includes(event.key) && options.length) {
    event.preventDefault(); activeOption = activeOption < 0 ? (event.key === 'ArrowDown' ? 0 : options.length - 1) : (activeOption + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    options.forEach((option, i) => option.setAttribute('aria-selected', String(i === activeOption)));
    $('avr-search').setAttribute('aria-activedescendant', options[activeOption].id); options[activeOption].scrollIntoView({ block: 'nearest' });
  }
  if (event.key === 'Enter' && activeOption >= 0 && !$('avr-results').hidden) { event.preventDefault(); options[activeOption].click(); }
});
document.addEventListener('click', event => { if (!event.target.closest('.combobox')) { $('avr-results').hidden = true; $('avr-search').setAttribute('aria-expanded', 'false'); } });
$('advanced-rules-open').addEventListener('click', () => $('advanced-rules-dialog').showModal());
$('advanced-rules-done').addEventListener('click', () => $('advanced-rules-dialog').close());
$('advanced-rules-dialog').addEventListener('close', () => {
  receiverDetail();
  if (!$('setup').hidden) $('advanced-rules-open').focus();
});
$('custom-receiver').addEventListener('click', () => { selectedReceiver = ''; $('avr-search').value = ''; $('advanced-enabled').checked = true; receiverDetail(); $('advanced-rules-dialog').showModal(); });
$('advanced-enabled').addEventListener('change', () => { receiverDetail(); updatePolicyControls(); scheduleProfilePreview(); });
$('add-rule').addEventListener('click', () => { if ($('rule-list').children.length < 40) { ruleRow(); updatePolicyControls(); scheduleProfilePreview(); } });
$('reset-advanced').addEventListener('click', () => {
  const current = readDraft();
  const preserve = ['speakerLayout', 'layoutPolicy', 'manualFallback', 'allowRearToSide51', 'fitSurround', 'skipCovered', 'conversionMode', 'retentionMode', 'languageMode', 'allowedLanguages', 'keepDefaultTrack', 'keepOriginal', 'normalizeVolume', 'dialogueBoost', 'receiverId', 'advanced', 'platform', 'deviceId', 'player', 'connection', 'tv', 'passthrough', 'pathConfirmed', 'pathCodecs'];
  fillDraft({ ...setupData.defaults, ...Object.fromEntries(preserve.map(key => [key, current[key]])) });
  previewProfile();
});
$('receiver-next').addEventListener('click', () => showStep(2));
$('conversion-mode').addEventListener('change', () => {
  quickSetup();
  receiverDetail();
  updateWorkflowControls();
});
$('playback-back').addEventListener('click', () => showStep(1));
$('playback-page').addEventListener('change', () => { deviceDetail(); previewProfile(); });
$('playback-page').addEventListener('input', event => { if (event.target.id !== 'device-search') previewProfile(); });
// Keep the selected device visible so filtering never silently changes a profile.
$('device-search').addEventListener('input', () => {
  const normalize = text => text.toLowerCase().replace(/fire\s*(?:tv\s*)?stick/g, 'firetvstick').replace(/[^a-z0-9]/g, '');
  const query = normalize($('device-search').value), selected = $('playback-device').value;
  const matches = setupData.devices.filter(device => device.id === selected || device.id === 'custom' || normalize(device.name).includes(query));
  selectOptions($('playback-device'), matches.map(device => [device.id, device.name]), selected);
});
$('setup-save').addEventListener('click', () => safe(async () => {
  $('setup-save').disabled = true;
  try { await performProfile({ type: 'save', id: editingId, name: $('profile-name').value, settings: readDraft() }); }
  catch (error) { if (/profile name|called “/.test(error.message)) $('profile-name').focus(); throw error; }
  finally { $('setup-save').disabled = false; }
}));
$('change-setup').addEventListener('click', () => openSetup());
$('setup-cancel').addEventListener('click', () => { $('message').textContent = ''; enterWorkspace(setupData.profile); $(setupOpener).focus(); });
safe(async () => {
  setupData = await api.getSetup(); sourceNames = setupData.inputFormats || sourceNames; savedSettings = setupData.settings;
  renderProfiles();
  $('profile-name').value = '';
  $('catalog-count').textContent = `${setupData.receivers.length} models · alphabetical directory · documented and unverified entries clearly labeled`;
  refreshPreviewFiles();
  fillDraft(savedSettings || setupData.newProfileDefaults || setupData.defaults);
  if (savedSettings) enterWorkspace(setupData.profile); else { showStep(1); quickSetup('ask'); }
});
let profileRenderSignature = '';
// Render profiles: receives no explicit arguments (uses current state). Updates state or visible controls; callers use the side effect.
function renderProfiles() {
  if (!setupData) return;
  const picker = $('profile-picker');
  const disabled = running || importing || recoveryBusy || (typeof startupBusy !== 'undefined' && startupBusy) || managingProfiles || !$('setup').hidden;
  picker.disabled = $('new-profile').disabled = disabled;
  const signature = JSON.stringify(setupData.library.profiles.map(({ id, name }) => [id, name]));
  picker.value = setupData.library.activeId || '';
  if (signature === profileRenderSignature) return;
  profileRenderSignature = signature;
  picker.replaceChildren(...setupData.library.profiles.map(({ id, name }) => new Option(name, id)));
  picker.value = setupData.library.activeId || '';
}
async function performProfile(action) {
  if (running || importing || managingProfiles) throw new Error('Wait until the current operation finishes.');
  managingProfiles = true; $('message').textContent = ''; render(); renderProfiles();
  try {
    setupData = await api.profileOperation(action); savedSettings = setupData.settings;
    if (savedSettings) enterWorkspace(setupData.profile);
    else {
      profileEditing = false;
      editingId = null; $('profile-name').value = '';
      refreshPreviewFiles(); fillDraft(setupData.newProfileDefaults || setupData.defaults); $('workspace').hidden = true; $('setup').hidden = false;
      $('setup-cancel').hidden = true; $('view-title').textContent = 'Create an audio profile'; showStep(1); quickSetup('ask');
    }
  } finally { managingProfiles = false; render(); renderProfiles(); invalidateBatchPreview(); }
}
// Open profile dialog: receives type. Updates state or visible controls; callers use the side effect.
function openProfileDialog(type) {
  $('profile-actions-menu').open = false;
  if (running || importing || managingProfiles) return;
  const record = setupData.library.profiles.find(p => p.id === setupData.library.activeId);
  if (!record) return;
  dialogAction = { type, id: record.id };
  $('dialog-title').textContent = type === 'delete' ? 'Delete this profile?' : type === 'duplicate' ? 'Duplicate profile' : 'Rename profile';
  $('dialog-description').textContent = type === 'delete' ? `Remove “${record.name}”? Generated media files will not be deleted.` : 'Use a name that identifies the room or playback setup.';
  let copy = `${record.name.slice(0, 90)} copy`;
  for (let n = 2; setupData.library.profiles.some(p => p.name.toLowerCase() === copy.toLowerCase()); n++) copy = `${record.name.slice(0, 90)} copy ${n}`;
  $('dialog-name').value = type === 'duplicate' ? copy : record.name;
  $('dialog-name').hidden = type === 'delete'; $('dialog-name-label').hidden = type === 'delete';
  $('dialog-name').required = type !== 'delete';
  $('dialog-error').textContent = ''; $('dialog-confirm').textContent = type === 'delete' ? 'Delete profile' : 'Save';
  $('profile-dialog').showModal();
}
$('new-profile').addEventListener('click', () => openSetup(true));
$('profile-picker').addEventListener('change', () => {
  const picker = $('profile-picker');
  if (!picker.disabled && picker.value !== setupData.library.activeId) safe(() => performProfile({ type: 'switch', id: picker.value }));
});
for (const type of ['rename', 'duplicate', 'delete']) $(`${type}-profile`).addEventListener('click', () => openProfileDialog(type));
$('profile-actions-menu').addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    $('profile-actions-menu').open = false;
    $('profile-actions-menu').querySelector('summary').focus();
  }
});
document.addEventListener('click', event => {
  if (!$('profile-actions-menu').contains(event.target)) $('profile-actions-menu').open = false;
});
$('dialog-cancel').addEventListener('click', () => $('profile-dialog').close());
$('profile-dialog-form').addEventListener('submit', async event => {
  event.preventDefault(); $('dialog-confirm').disabled = true;
  try { await performProfile({ ...dialogAction, name: $('dialog-name').value }); $('profile-dialog').close(); }
  catch (error) { $('dialog-error').textContent = error.message; }
  finally { $('dialog-confirm').disabled = false; }
});
