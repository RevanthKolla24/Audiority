/*
 * ui/list-design.js
 * The New design: one row per movie and a side panel for the selected one. The Classic
 * design keeps its cards in renderer.js. Both read the same queue and share its actions.
 */
let listView = 'queue', listActiveId = '', listAnchor = '', listPage = 0, listSignature = '';
let listTestOpen = false, listMoreOpen = false;
const listPageSize = 200;
const listRows = new Map();
const activeStatuses = ['Converting', 'Verifying', 'Publishing'];
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
const listDesignActive = () => document.documentElement.dataset.design === 'list';

// Shared controls move between the two layouts, keeping their handlers and state.
const classicHomes = new Map();
function moveControl(node, target) {
  if (!classicHomes.has(node)) { const home = document.createComment(''); node.before(home); classicHomes.set(node, home); }
  target.append(node);
}
function applyDesign(design) {
  const root = document.documentElement, changed = root.dataset.design !== design;
  root.dataset.design = design;
  for (const button of $('design-choice').querySelectorAll('button')) button.setAttribute('aria-pressed', String(button.dataset.design === design));
  if (design === 'list' && !classicHomes.size) {
    $('queue').replaceChildren();
    if (selectingJobs) { selectingJobs = false; selectedJobs.clear(); }
    queueFilter = 'all'; $('queue-filter').value = 'all'; $('filter-indicator').textContent = '';
    moveControl(document.querySelector('.workspace-profile'), $('sidebar-profile'));
    moveControl(document.querySelector('.import-controls'), $('list-tools'));
    const menu = $('list-menu').querySelector('div');
    moveControl(document.querySelector('.queue-tools'), menu);
    moveControl($('warning-panel'), menu);
  } else if (design === 'classic' && classicHomes.size) {
    for (const [node, home] of classicHomes) home.replaceWith(node);
    classicHomes.clear();
    selectedJobs.clear(); $('queue-options').open = false; $('list-menu').open = false;
    document.querySelector('main').classList.remove('with-inspector');
  }
  if (changed) { if (currentPage === 'queue' && $('setup').hidden) $('view-title').textContent = 'Convert'; syncOutputFolder(); render(); }
}
for (const button of $('design-choice').querySelectorAll('button')) button.addEventListener('click', () => changeTheme({ type: 'design', design: button.dataset.design }));

// Which sidebar views a job belongs to. A job that needs attention also stays in the queue.
const isBlocked = item => !item.output && !!(item.blocked || item.outputPreview?.blocked);
const needsAttention = item => isBlocked(item) || item.inspectionFailed || item.outputUnavailable || !!item.publicationIntent || ['Error', 'Needs attention'].includes(item.status);
const listViews = {
  queue: item => !item.output,
  converting: item => activeStatuses.includes(item.status),
  finished: item => !!item.output,
  attention: needsAttention
};
const codecNames = { truehd: 'TrueHD', opus: 'Opus', vorbis: 'Vorbis', dtshd: 'DTS-HD' };
const audioName = codec => codecNames[codec] || label(codec);
const speakers = (layout, channels) => layout ? layout.replace(/\(.*\)$/, '') : channels ? `${channels} channels` : '';
const sourceAudio = track => [audioName(track.sourceFormat || track.sourceCodec), speakers(track.sourceLayout || track.layout, track.sourceChannels || track.channels)].filter(Boolean).join(' ');
const targetAudio = track => [audioName(track.codec), speakers(track.layout, track.channels), track.action === 'extract' ? 'core' : ''].filter(Boolean).join(' ');
function shortList(names) {
  const unique = [...new Set(names)];
  return unique.length > 2 ? `${unique.slice(0, 2).join(', ')} +${unique.length - 2}` : unique.join(', ');
}
function audioNow(item) {
  const tracks = item.tracks || [], changing = tracks.filter(track => track.blocked || track.action !== 'copy');
  return shortList((changing.length ? changing : tracks).map(sourceAudio));
}
function newAudio(item) {
  if (item.inspectionFailed) return '';
  if (isBlocked(item)) return 'Needs a choice';
  const changing = (item.tracks || []).filter(track => track.action !== 'copy');
  return changing.length ? shortList(changing.map(targetAudio)) : item.needsConversion ? 'Removes tracks' : 'None needed';
}
function listProgress(item) {
  if (item.status === 'Converting') return item.activity?.durationKnown === false || item.duration === 0 ? null : Math.min(.99, progressValue(item));
  if (item.status === 'Verifying') return item.verification?.fraction > 0 ? Math.min(.99, item.verification.fraction) : null;
  if (item.status === 'Publishing') return item.activity?.totalBytes > 0 ? Math.min(.99, item.activity.bytesDone / item.activity.totalBytes) : null;
}
function listStatus(item) {
  const value = listProgress(item), percent = value >= .01 ? ` ${Math.floor(value * 100)}%` : '';
  return isBlocked(item) ? 'Can’t convert' : { Converting: `Converting${percent}`, Verifying: `Checking${percent}`, Publishing: 'Saving', Unchanged: 'Skipped', Complete: 'Done', Error: 'Failed' }[item.status] || item.status;
}
function listTimeLeft(item) {
  const value = listProgress(item), elapsed = item.activity?.elapsedSeconds ?? (item.progressStart ? (Date.now() - item.progressStart) / 1000 : 0);
  if (item.activity?.lastActivitySecondsAgo >= 30) return 'Waiting for the drive or FFmpeg';
  if (item.status === 'Publishing') return 'Saving the new file';
  if (item.status === 'Verifying') return item.verification?.remainingHigh > 0 ? `Checking the new file, up to ${remainingText(item.verification.remainingHigh)} left` : 'Checking the new file';
  if (!value || elapsed < 3) return 'Working out the time left';
  return `About ${remainingText(elapsed / value - elapsed)} left, then the new file is checked`;
}
const fileSize = bytes => !bytes ? '' : bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

function listItems() {
  const search = $('list-search').value.trim().toLowerCase();
  return [...items.values()].filter(item => listViews[listView](item) && (!search || item.name.toLowerCase().includes(search))).sort((a, b) => (b.priority || 0) - (a.priority || 0));
}
function syncListNavigation() {
  if (!listDesignActive()) return;
  for (const button of $('library-nav').children) {
    const count = [...items.values()].filter(listViews[button.dataset.view]).length;
    button.lastElementChild.textContent = count || '';
    button.hidden = button.dataset.view === 'attention' && !count && listView !== 'attention';
    if (currentPage === 'queue' && button.dataset.view === listView) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  }
  const browsing = currentPage === 'queue' && !$('workspace').hidden;
  $('list-tools').hidden = !browsing;
  $('sidebar-profile').hidden = !savedSettings;
  $('list-search').hidden = $('list-menu').hidden = !items.size;
  document.querySelector('main').classList.toggle('with-inspector', browsing && !$('inspector').hidden);
}
for (const button of $('library-nav').children) button.addEventListener('click', () => safe(async () => {
  if (!profileEditing) { listView = button.dataset.view; listPage = 0; }
  await navigatePage('queue');
}));

function createRow(item) {
  const row = element('tr'); row.dataset.id = item.id;
  for (let i = 0; i < 5; i++) row.append(element(i ? 'td' : 'th'));
  row.firstElementChild.scope = 'row';
  row.addEventListener('click', event => { selectRow(row.dataset.id, event); row.focus(); });
  listRows.set(item.id, row);
  return row;
}
function patchRow(row, item) {
  const cells = [item.name.replace(/\.[^.]{2,4}$/, ''), audioNow(item), newAudio(item), fileSize(item.size), listStatus(item)];
  for (const [i, text] of cells.entries()) if (row.children[i].textContent !== text) { row.children[i].textContent = text; row.children[i].title = i ? text : item.name; }
  const attention = needsAttention(item), muted = !attention && !item.output && !item.needsConversion;
  row.classList.toggle('attention', attention); row.classList.toggle('muted', muted);
  const selected = selectedJobs.has(item.id);
  if (row.getAttribute('aria-selected') !== String(selected)) row.setAttribute('aria-selected', String(selected));
  row.tabIndex = item.id === listActiveId ? 0 : -1;
}
function renderList() {
  const all = listItems(), page = all.slice(listPage * listPageSize, (listPage + 1) * listPageSize);
  if (!page.length && listPage) { listPage = 0; return renderList(); }
  // One job is always selected, so the panel never points at a row that is not listed.
  const shown = new Set(all.map(item => item.id));
  for (const id of selectedJobs) if (!shown.has(id)) selectedJobs.delete(id);
  if (!selectedJobs.has(listActiveId)) { listActiveId = [...selectedJobs][0] || page[0]?.id || ''; if (listActiveId) selectedJobs.add(listActiveId); }
  const body = $('list').tBodies[0], wanted = new Set(page.map(item => item.id));
  for (const [id, row] of listRows) if (!wanted.has(id)) { row.remove(); listRows.delete(id); }
  for (const [i, item] of page.entries()) {
    const row = listRows.get(item.id) || createRow(item);
    if (body.children[i] !== row) body.insertBefore(row, body.children[i] || null);
    patchRow(row, item);
  }
  $('workspace').classList.toggle('has-jobs', !!items.size);
  $('drop').hidden = !!items.size; $('list-view').hidden = !items.size;
  $('import-files').classList.toggle('primary', !items.size);
  $('list-empty').hidden = !!all.length;
  $('list-empty').textContent = $('list-search').value.trim() ? 'No movies match your search.' : { queue: 'Everything in the queue is finished.', converting: 'Nothing is converting right now.', finished: 'Finished movies show up here.', attention: 'Nothing needs your attention.' }[listView];
  const pages = Math.ceil(all.length / listPageSize), nav = $('list-pages');
  nav.hidden = pages < 2;
  nav.children[0].disabled = !listPage; nav.children[1].textContent = `Page ${listPage + 1} of ${pages}`; nav.children[2].disabled = listPage + 1 >= pages;
  if (currentPage === 'queue' && !$('workspace').hidden) $('view-title').textContent = { queue: 'Queue', converting: 'Converting', finished: 'Finished', attention: 'Needs attention' }[listView];
  $('count').textContent = items.size;
  renderInspector();
  syncListNavigation();
}
$('list-pages').children[0].addEventListener('click', () => { listPage--; render(); });
$('list-pages').children[2].addEventListener('click', () => { listPage++; render(); });
$('list-search').addEventListener('input', () => { listPage = 0; render(); });

function selectRow(id, { shiftKey = false, metaKey = false, ctrlKey = false } = {}) {
  const ids = [...$('list').tBodies[0].children].map(row => row.dataset.id);
  if (shiftKey && ids.includes(listAnchor)) {
    const [from, to] = [ids.indexOf(listAnchor), ids.indexOf(id)].sort((a, b) => a - b);
    selectedJobs.clear(); for (const each of ids.slice(from, to + 1)) selectedJobs.add(each);
  } else if (metaKey || ctrlKey) {
    listAnchor = id;
    if (selectedJobs.has(id) && selectedJobs.size > 1) { selectedJobs.delete(id); id = [...selectedJobs].at(-1); } else selectedJobs.add(id);
  } else { selectedJobs.clear(); selectedJobs.add(id); listAnchor = id; }
  listActiveId = id;
  render();
}
$('list').addEventListener('keydown', event => {
  const rows = [...$('list').tBodies[0].children], at = rows.findIndex(row => row.dataset.id === listActiveId);
  const command = event.metaKey || event.ctrlKey;
  const target = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[event.key];
  if (target !== undefined) {
    event.preventDefault();
    const row = rows[Math.max(0, Math.min(rows.length - 1, target))];
    if (row) { selectRow(row.dataset.id, { shiftKey: event.shiftKey }); row.focus(); row.scrollIntoView({ block: 'nearest' }); }
  } else if (command && event.key.toLowerCase() === 'a') {
    event.preventDefault(); for (const row of rows) selectedJobs.add(row.dataset.id); render();
  } else if (['Delete', 'Backspace'].includes(event.key) && !listBusy()) {
    event.preventDefault(); removeSelected();
  }
});
const listBusy = () => running || importing || recoveryBusy || managingProfiles;
const removeSelected = () => safe(async () => {
  await removeJobs({ type: 'selected', ids: [...selectedJobs] });
  $('list').tBodies[0].querySelector('[tabindex="0"]')?.focus();
});

// Track choices map onto the existing per-file options; anything else follows the profile.
function trackSelect(item, track, name) {
  const target = targetAudio(track), current = track.copyOnly ? 'keep' : track.replaceOriginal ? 'replace' : 'profile';
  const select = element('select'); select.dataset.track = track.index; select.setAttribute('aria-label', name);
  const planned = current !== 'profile' ? 'Follow my profile' : track.blocked ? 'Choose what to do…' : track.keepOriginal ? `Keep, add ${target}` : `Replace with ${target}`;
  select.append(new Option(planned, 'profile'), new Option('Keep as it is', 'keep'));
  if (track.originalIncompatible || track.replaceOriginal) select.append(new Option(track.action === 'copy' ? 'Convert without the original' : `Replace with ${target}`, 'replace'));
  select.value = current;
  select.addEventListener('change', () => safe(async () => {
    const choice = select.value;
    select.disabled = true;
    try {
      // Turning one choice on clears the other, so only going back to the profile turns one off.
      if (choice === 'replace') await api.setTrackReplaceOriginal(item.id, track.index, true);
      else if (choice === 'keep') await api.setTrackCopyOnly(item.id, track.index, true);
      else await (current === 'keep' ? api.setTrackCopyOnly : api.setTrackReplaceOriginal)(item.id, track.index, false);
    } finally { listSignature = ''; render(); }
  }));
  return select;
}
// The planner's reasons are written for reports; the panel needs the short version.
function blockedReason(track) {
  const reason = track.reason.replace(/^Unresolved compatibility: /, '').replace(/ Original retained; playback is not guaranteed\.$/, '');
  if (/^no allowed encoder can retain/.test(reason)) return `Your profile can’t turn ${speakers(track.layout, track.channels)} sound into the format it asks for. Keep the track as it is, or allow a smaller speaker layout in your profile.`;
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}
function trackNode(item, track, editable) {
  let language = '';
  try { if (track.language && track.language !== 'und') language = languageNames.of(track.language); } catch { language = track.language; }
  const name = [language, sourceAudio(track)].filter(Boolean).join(', ');
  const node = element('li'); node.append(element('strong', '', name));
  if (track.title) node.append(element('span', 'meta', track.title));
  const choice = editable && (track.blocked || track.action !== 'copy' || track.copyOnly || track.replaceOriginal);
  if (choice) node.append(trackSelect(item, track, name));
  else node.append(element('span', '', track.action === 'copy' ? 'Kept as it is' : track.keepOriginal ? `Kept, ${targetAudio(track)} added` : `Replaced with ${targetAudio(track)}`));
  if (track.blocked) node.append(element('span', 'warning-text', blockedReason(track)));
  else if (track.compatibility === 'unresolved') node.append(element('span', 'warning-text', 'May not play on your setup'));
  return node;
}
function inspectorButton(text, action, busy = true) {
  const button = element('button', '', text); button.type = 'button';
  if (busy) button.dataset.busy = '';
  button.addEventListener('click', () => safe(action));
  return button;
}
function disclosure(title, open, remember, ...content) {
  const node = element('details'); node.open = open;
  node.append(element('summary', '', title), ...content);
  node.addEventListener('toggle', () => { if (node.isConnected) remember(node.open); });
  return node;
}
function inspectorContent(item) {
  const nodes = [element('h2', '', item.name.replace(/\.[^.]{2,4}$/, ''))];
  nodes[0].title = item.name;
  nodes.push(element('p', 'meta', [fileSize(item.size), item.duration > 0 && remainingText(item.duration).replace(/(m) \d+s$/, '$1')].filter(Boolean).join(', ')));
  const progress = element('div', 'list-progress'); progress.hidden = true;
  const bar = element('progress'); bar.max = 1; progress.append(bar, element('span'));
  nodes.push(progress);
  const actions = element('div', 'inspector-actions');
  if (item.output && !item.outputUnavailable) actions.append(inspectorButton('Show in folder', () => api.reveal(item.id), false));
  if (item.output && item.outputUnavailable && !item.publicationIntent && !item.persistencePending && !item.publicationPending) actions.append(inspectorButton('Forget output reference…', () => api.forgetOutput(item.id)));
  if (isRunnable(item) && runnableCount > 1 && firstRunnableId !== item.id) actions.append(inspectorButton('Move to top', async () => { await api.prioritizeItem(item.id); render(); }));
  if (actions.childElementCount) nodes.push(actions);
  const messages = messageNodes(item, itemWarnings(item));
  const report = messages.find(node => node.localName === 'details');
  if (report) report.firstElementChild.textContent = 'Conversion report';
  if (messages.length) { const region = element('div', 'inspector-messages'); region.append(...messages); nodes.push(region); }
  const editable = !item.output && !item.inspectionFailed && !item.publicationIntent && !item.persistencePending && !item.publicationPending;
  const tracks = item.tracks || [], changing = track => track.blocked || track.action !== 'copy' || track.copyOnly || track.replaceOriginal;
  if (tracks.length) {
    const main = tracks.filter(changing), kept = tracks.filter(track => !changing(track));
    // Tracks that stay the same matter less, so long lists of them start folded away.
    const fold = kept.length > 3, listed = fold ? main : [...main, ...kept];
    nodes.push(element('h3', '', 'Audio tracks'));
    const list = element('ul'); list.append(...listed.map(track => trackNode(item, track, editable))); nodes.push(list);
    if (fold) { const rest = element('ul'); rest.append(...kept.map(track => trackNode(item, track, editable))); nodes.push(disclosure(`${kept.length} ${main.length ? 'other ' : ''}tracks kept as they are`, listMoreOpen, open => { listMoreOpen = open; }, rest)); }
  }
  const notes = item.outputPreview && !item.outputPreview.blocked ? item.outputPreview.summary.notes.filter(note => !/^(Skipped for this file|Not converted)/.test(note)) : [];
  const filtered = (item.droppedStreams?.length || 0) - (item.omittedStreams?.length || 0);
  if (filtered > 0) notes.push(`Your language filter removes ${filtered} ${filtered === 1 ? 'track' : 'tracks'}.`);
  if (item.sidecarCount) notes.push(`${item.sidecarCount} separate subtitle ${item.sidecarCount === 1 ? 'file is' : 'files are'} copied too.`);
  const added = item.outputPreview?.summary.addedAudioBytes;
  if (editable && added > 0) notes.push(`Adds about ${fileSize(added)} of audio.`);
  nodes.push(...notes.map(note => element('p', 'meta', note)));
  if (!item.output && item.needsConversion && tracks.length && !isBlocked(item)) nodes.push(disclosure('Test this movie first', listTestOpen, open => { listTestOpen = open; }, sampleControls(item)));
  const remove = inspectorButton('Remove from queue', removeSelected); remove.classList.add('inspector-remove');
  nodes.push(remove);
  return nodes;
}
function renderInspector() {
  const panel = $('inspector'), item = items.get(listActiveId), many = selectedJobs.size;
  panel.hidden = !items.size;
  const { progress: _p, activity: _a, verification: _v, verificationStage: _s, progressStart: _t, ...stable } = item || {};
  const signature = JSON.stringify(many > 1 ? ['many', many] : [stable, item && runnableCount > 1 && firstRunnableId === item.id, [...profileWarningSet]]);
  if (signature !== listSignature) {
    listSignature = signature;
    const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.track : undefined;
    const top = panel.dataset.id === listActiveId ? panel.scrollTop : 0;
    panel.dataset.id = listActiveId;
    if (many > 1) panel.replaceChildren(element('h2', '', `${many} movies selected`), element('p', 'meta', 'Removing them from the queue never deletes your files.'), inspectorButton('Remove from queue', removeSelected));
    else panel.replaceChildren(...(item ? inspectorContent(item) : [element('p', 'meta', 'Nothing selected')]));
    panel.scrollTop = top;
    if (focused !== undefined) panel.querySelector(`select[data-track="${focused}"]`)?.focus();
  }
  const busy = listBusy();
  for (const control of panel.querySelectorAll('select[data-track], [data-busy], .inspector-messages button:not(.export-failure-report)')) control.disabled = busy || !!item?.persistencePending;
  for (const control of panel.querySelectorAll('.sample-options')) control.disabled = busy || !item || !isRunnable(item);
  if (item) patchInspectorProgress(item);
}
function patchInspectorProgress(item) {
  const region = $('inspector').querySelector('.list-progress');
  if (!region) return;
  region.hidden = !activeStatuses.includes(item.status);
  if (region.hidden) return;
  const [bar, text] = region.children, value = listProgress(item);
  if (value) bar.value = value; else bar.removeAttribute('value');
  bar.setAttribute('aria-label', `${item.name}: ${listStatus(item)}`);
  text.textContent = listTimeLeft(item); text.title = progressText(item);
}
// Progress arrives several times a second, so touch only the text that changes.
function patchListProgress(item) {
  const row = listRows.get(item.id);
  if (!row || row.dataset.status !== item.status) { if (row) row.dataset.status = item.status; scheduleRender(); return; }
  patchRow(row, item);
  if (item.id === listActiveId && selectedJobs.size === 1) patchInspectorProgress(item);
}
document.addEventListener('click', event => { if (!$('list-menu').contains(event.target)) $('list-menu').open = false; });
$('list-menu').addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !$('list-menu').open) return;
  $('list-menu').open = false; $('list-menu').querySelector('summary').focus();
});
// A reloaded window still carries the design it was launched with; the saved one wins if it has arrived.
applyDesign((appearanceData?.state.design || document.documentElement.dataset.design) === 'classic' ? 'classic' : 'list');
syncOutputFolder(); render(); syncListNavigation();
