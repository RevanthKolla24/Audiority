// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * ui/receiver.js
 * The Receiver design's front panel: a display for the current movie, one bar per speaker of its
 * new track, and a dial for its audio. Everything shown comes from the queue; list-design.js
 * supplies the wording and calls renderDeck.
 */
const speakerNames = {
  mono: ['C'], stereo: ['L', 'R'], '2.1': ['L', 'R', 'SUB'], '3.0': ['L', 'C', 'R'], '3.1': ['L', 'C', 'R', 'SUB'], quad: ['L', 'R', 'SL', 'SR'],
  '5.0': ['L', 'C', 'R', 'SL', 'SR'], '5.1': ['L', 'C', 'R', 'SL', 'SR', 'SUB'], '6.1': ['L', 'C', 'R', 'SL', 'SR', 'B', 'SUB'], '7.1': ['L', 'C', 'R', 'SL', 'SR', 'BL', 'BR', 'SUB']
};
let deckMeters = '', dialPending = false;
// The selected movie, unless another one is converting while it waits.
function deckItem() {
  const selected = items.get(listActiveId);
  return selected && activeStatuses.includes(selected.status) ? selected : [...items.values()].find(item => activeStatuses.includes(item.status)) || selected;
}
function setText(id, text) { if ($(id).textContent !== text) $(id).textContent = text; }
function renderDeck() {
  if (!usesDesign('receiver')) return;
  const item = deckItem(), tracks = item?.tracks || [], track = tracks.find(track => track.action !== 'copy') || tracks[0];
  const active = item && activeStatuses.includes(item.status), value = active ? listProgress(item) : null;
  setText('deck-title', item ? item.name.replace(/\.[^.]{2,4}$/, '') : 'No movie yet');
  $('deck-title').title = item?.name || '';
  setText('deck-audio', !track ? '' : track.action === 'copy' ? sourceAudio(track) : `${sourceAudio(track)} to ${targetAudio(track)}`);
  setText('deck-state', !item ? 'Ready' : value >= .01 ? `${Math.floor(value * 100)}%` : listStatus(item));
  setText('deck-detail', !item ? 'Add files or drop them here' : active ? listTimeLeft(item) : item.output ? 'The new file is saved' : changeCount(item));
  renderMeters(track, value ?? (item?.output ? 1 : 0));
  renderDial(item);
}
// Bars show how much of the new track is written. They are not sound levels.
function renderMeters(track, level) {
  const layout = track ? speakers(track.action === 'copy' ? track.sourceLayout || track.layout : track.layout) : '5.1';
  const names = speakerNames[layout] || Array.from({ length: Math.min(8, track.channels || 0) }, (_, index) => String(index + 1));
  const meters = $('deck-meters');
  if (deckMeters !== names.join()) {
    deckMeters = names.join();
    meters.replaceChildren(...names.map(name => { const row = element('div'); row.append(element('span', '', name), element('i')); return row; }));
  }
  const lit = String(Math.round(level * 28));
  if (meters.dataset.lit !== lit) { meters.dataset.lit = lit; meters.style.setProperty('--lit', lit); }
  meters.setAttribute('aria-label', `Speakers: ${names.join(', ')}`);
}
// The dial makes the same per-file choice as the side panel, for every track that can change.
function renderDial(item) {
  const dial = $('deck-dial'), tracks = item && !item.inspectionFailed ? (item.tracks || []).filter(isChanging) : [];
  // Failed movies, and finished ones from older versions, have no track details to describe.
  const unknown = !!item && !item.tracks?.length && !!(item.output || item.inspectionFailed);
  const choices = new Set(tracks.map(trackChoice)), choice = choices.size === 1 ? [...choices][0] : '';
  const locked = !tracks.length || !isEditable(item) || listBusy() || dialPending;
  const labels = new Set(tracks.map(profileLabel)), plan = labels.size === 1 ? [...labels][0] : 'My profile';
  dial.dataset.position = choice || (tracks.length || unknown ? 'mixed' : item ? 'keep' : 'profile');
  for (const button of dial.querySelectorAll('button')) {
    button.disabled = locked || button.dataset.choice === 'replace' && (!tracks.some(canReplace) || plan === 'Replace');
    button.setAttribute('aria-pressed', String(button.dataset.choice === choice));
    if (button.dataset.choice === 'profile' && button.textContent !== plan) button.textContent = plan;
  }
  setText('deck-note', !item || unknown ? '' : !tracks.length ? 'The audio stays as it is' : !choice ? 'Each track has its own setting'
    : choice === 'keep' ? 'The audio stays as it is' : tracks.some(track => track.blocked) ? 'Choose what to do in the panel below'
    : tracks.every(track => track.keepOriginal) ? 'Original audio stays in the file' : 'The new file leaves out the original audio');
}
for (const button of $('deck-dial').querySelectorAll('button')) button.addEventListener('click', () => safe(async () => {
  const item = deckItem(), choice = button.dataset.choice;
  if (!item || dialPending) return;
  dialPending = true;
  try {
    for (const track of item.tracks.filter(isChanging)) if (choice !== 'replace' || canReplace(track)) await chooseTrack(item, track, choice);
  } finally { dialPending = false; listSignature = ''; render(); button.focus(); }
}));
