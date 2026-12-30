// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
/*
 * main.js
 * Coordinates Electron in the invisible background process. Talks to the web UI through preload.js. Guide: queue persistence; imports; startup recovery; secure window; IPC handlers; conversion runner; shutdown.
 */
const { app, BrowserWindow, ipcMain, dialog, shell, powerSaveBlocker, nativeImage, Menu, Tray, screen, Notification, nativeTheme } = require('electron');
const { autoUpdater } = require('electron-updater');
const { startUpdates } = require('./updates');
let stopUpdates = () => {};
if (process.platform === 'win32') {
  app.setAppUserModelId('app.audiority.desktop');
  // A fixed ID lets Windows find Audiority again from a notification it kept.
  app.setToastActivatorCLSID('{EBC5C51E-A78F-4A6F-8CE5-CD4883E34B0C}');
}
// Only the owning instance may sweep temporary outputs or write queue state.
const ownsInstance = app.requestSingleInstanceLock();
const { runsFromDiskImage, offerInstall } = require('./mac-install');
if (!ownsInstance && process.platform !== 'darwin') app.exit(0);
if (!ownsInstance) app.once('ready', async () => {
  // Opening a new version while the old one runs needs a word; otherwise just show the open window.
  if (await runsFromDiskImage(app)) await dialog.showMessageBox({ type: 'info', message: 'Audiority is already open.', detail: 'To install this version, quit Audiority first, then open this one again.' });
  app.exit(0);
});
let openWindow = () => {}, background;
const windowWaiters = [];
app.on('second-instance', () => openWindow());
// Electron's main process can access the OS; the renderer is a restricted web page.
// app controls lifecycle, BrowserWindow hosts that page, and ipcMain receives bridge requests.
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { Engine } = require('./engine');
const { audioOutputPreview } = require('./audio-output-map');
const { nextQueueItem } = require('./queue-priority');
const { parallelLimit, hasRoom } = require('./parallel');
const { previewBatch } = require('./batch-preflight');
const { removeQueueItems, setTrackCopyOnly } = require('./queue-actions');
const { trashOriginal } = require('./trash-original');
const { validOutput, outputState, sourceIdentity, sameContent } = require('./source-safety');
const { finishedSummary } = require('./finished-summary');
const { toolPaths } = require('./tools');
const { publicationHelperPath, recoverPublicationIntents } = require('./publication');
const { captureFailure, sharedFailureReport, failureMetadata, redactPaths, redactNames, privateNames, mediaTitles } = require('./failure-reports');
const { announceFinish } = require('./finish-notice');
const { createBackground } = require('./background');
const { windowGeometry, loadWindowState, attachWindowsRuntime, attachProgress } = require('./windows-runtime');
const { receivers, devices } = require('./catalog');
const { defaultSettings, newProfileSettings, validateSettings, resolveProfile } = require('./profiles');
const { loadLibrary, saveLibrary, mutateLibrary, emptyLibrary } = require('./profile-library');
const fs = require('node:fs/promises');
const { discoverMedia } = require('./imports');
const { WatchFolder, validateMemory } = require('./watch-folder');
const watcher = new WatchFolder();
let watchTimer, watchBusy = false, watchStopping = false, watchWarning = '';
function scheduleWatchFolder() {
  clearInterval(watchTimer); watchTimer = undefined;
  if (!watchStopping && preferences.watchEnabled) {
    watchTimer = setInterval(() => { void pollWatchFolder(); }, 30000);
    watchTimer.unref?.();
  }
}
let savedWatchMemory = '';
async function saveWatchMemory() {
  const memory = watcher.memory(preferences.watchFolder), text = JSON.stringify(memory);
  if (text === savedWatchMemory) return;
  await saveState(app.getPath('userData'), 'watch-folder.json', memory, validateMemory);
  savedWatchMemory = text;
}
// Runs only movies the watch folder added, and only plans that need no decision.
let startQueue;
async function convertWatched() {
  const waiting = [...items.values()].filter(item => item.autoConvert && !item.output && ['Ready', 'Cancelled'].includes(item.status) && item.plan?.needsConversion && !item.plan.blocked && !item.plan.unresolved && !item.plan.videoOnly);
  if (!waiting.length || !preferences.watchConvert || !startQueue || isBusy() || sampleController || [...items.values()].some(item => item.persistencePending)) return;
  if (!outputDirectory) throw new Error('Choose an output folder, so new movies can be converted.');
  await startQueue({ jobIds: waiting.map(item => item.id) });
  // One try each: failures and anything the user cancelled wait for the user. Quitting keeps them for next time.
  if (queueQuitPending) return;
  for (const item of waiting) delete item.autoConvert;
  await persistQueue();
}
// Import only when idle; conversion waits for the user unless they turned on automatic conversion.
async function pollWatchFolder() {
  if (initializing || watchStopping || watchBusy || !preferences.watchEnabled || !settings || running || importing || profileBusy || appStateBusy) return;
  watchBusy = true;
  try {
    const folder = preferences.watchFolder;
    const ready = await watcher.scan(folder, { outputSuffix: preferences.outputSuffix });
    if (watchStopping || folder !== preferences.watchFolder || !preferences.watchEnabled || running || importing || profileBusy || appStateBusy) return;
    const before = new Set(items.keys());
    if (ready.length) await addFiles(ready.map(item => item.file), new Map(ready.map(item => [item.file, item.relativeDirectory])), new Set(ready.filter(item => item.changed).map(item => item.file)));
    const added = [...items.values()].filter(item => !before.has(item.id));
    if (preferences.watchConvert) {
      for (const item of added) item.autoConvert = true;
      if (added.length) await persistQueue(true);
    }
    watcher.mark(added.map(item => item.file));
    watcher.markQueued([...items.values()].map(item => item.file));
    await saveWatchMemory();
    watchBusy = false;
    await convertWatched();
    watchWarning = '';
    for (let i = waitingWarnings.length; i--;) if (waitingWarnings[i].startsWith('Watch folder: ')) waitingWarnings.splice(i, 1);
  } catch (error) {
    if (!watchStopping && error.message !== watchWarning) {
      watchWarning = error.message; send('queue-warning', { message: `Watch folder: ${error.message}` });
    }
  } finally { watchBusy = false; }
}
const { builtins, designThemes, tokenNames, loadThemes, saveThemes, mutateThemes, validateTheme, shownId, drawnTheme, deckAccent, fixColors, makeLook, parseLook } = require('./themes');
const { preferencesDefaults, validatePreferences, repairPreferences, statsDefaults, validateStats, recordJob, latestJob, confirmJob, loadState, saveState, inspectInOrder, loadQueue, saveQueue, cleanupInterrupted, cleanupOrphanedTempFiles, reconcileTemporary } = require('./app-state');
let preferences = preferencesDefaults(), stats = statsDefaults(), preferencesWarning = '', statsWarning = '', appStateBusy = false;

let window, engine, outputDirectory = '', running = false, importing = false, profileBusy = false, controller, settings = null, settingsWarning = '', library = emptyLibrary();
let windowsRuntime, initializing = true;
let previewController, profileController, sampleController;
const previewJobs = new Set();
function isBusy() {
  return initializing || running || importing || watchBusy || profileBusy || appStateBusy || appearanceBusy || queueQuitPending || previewJobs.size > 0;
}
const startupController = new AbortController(), recoveringIds = new Set();
let startupState = { revision: 0, busy: true, completed: 0, total: 0, phase: 'Opening Audiority…' };
function startupProgress(change) { startupState = { ...startupState, ...change, revision: startupState.revision + 1 }; send('startup-state', { state: startupState }); }
const items = new Map();
let isQueuePaused = false, queueResumeResolver = null, queuePausePromise = null;
// Pause gates the next job, not the FFmpeg process already producing an output.
function resumeQueue() {
  isQueuePaused = false;
  const resolve = queueResumeResolver;
  queueResumeResolver = null; queuePausePromise = null;
  resolve?.();
  send('paused', { value: false });
}
function pauseQueue() {
  if (!running || controller?.signal.aborted) return false;
  if (!isQueuePaused) {
    isQueuePaused = true;
    queuePausePromise = new Promise(resolve => { queueResumeResolver = resolve; });
    send('paused', { value: true });
  }
  return true;
}
function cancelQueue() {
  controller?.abort();
  // Wake a paused runner so it can observe cancellation and reach its finally block.
  resumeQueue();
}
let importController, appearance, appearanceWarning = '', appearanceBusy = false, firstRun = false;
const page = path.join(__dirname, 'ui', 'index.html');
const { createQueueWriter, snapshotQueue } = require('./queue-writer');
const queuePersistence = createQueueWriter({ snapshot: () => snapshotQueue(items), write: snapshot => saveQueue(app.getPath('userData'), snapshot),
  onError: error => send('queue-warning', { message: `Queue could not be saved: ${error.message}` }) });
function persistQueue(required = false) { return queuePersistence.save(required); }
// A save that fails keeps the new totals here, and the next save writes them as well.
const UNSAVED_STATS = 'Statistics could not be saved:';
async function keepStats(next) {
  stats = next;
  try {
    stats = await saveState(app.getPath('userData'), 'statistics.json', next, validateStats);
    if (statsWarning.startsWith(UNSAVED_STATS)) statsWarning = '';
  } catch (error) { statsWarning = `${UNSAVED_STATS} ${error.message}. Conversion results are unaffected.`; }
  send('statistics-changed', {});
}
async function retryUnsavedStats() {
  if (preferences.statsEnabled && statsWarning.startsWith(UNSAVED_STATS)) await keepStats(stats);
}
// A job counted as unfinished whose new file is confirmed afterwards has its own record corrected.
async function correctConfirmedJobs() {
  if (!preferences.statsEnabled) return;
  for (const item of items.values()) {
    if (item.status !== 'Complete' || !item.output || item.outputUnavailable) continue;
    const job = latestJob(stats, item, item.output);
    if (!job || job.status === 'completed') continue;
    // History is never worth stopping a recheck or startup for.
    try {
      // A job restored from the saved queue may not carry the source size.
      const size = item.size || (await fs.stat(item.file).catch(() => null))?.size || 0;
      await keepStats(confirmJob(stats, { item: { ...item, size }, destination: item.output, outputBytes: size && item.outputSnapshot?.size }));
    } catch (error) {
      // An unsaved-totals warning stays: the retry looks for it.
      if (!statsWarning.startsWith(UNSAVED_STATS)) statsWarning = `Statistics could not be corrected: ${error.message}. Conversion results are unaffected.`;
      send('statistics-changed', {});
    }
  }
}
// The page has one line for these, so several at once are sent together.
const waitingWarnings = [];
let pageLoaded = false;
function sendWarnings(messages) { if (messages.length) send('queue-warning', { message: [...new Set(messages)].join('\n') }); }
function send(type, data) {
  if (type === 'status' && items.has(data.id)) {
    const item = items.get(data.id); const changed = item.status !== data.status;
    const { failureReports: _reports, diagnostic: _diagnostic, hasDiagnostic: _hasDiagnostic, publicationIntent: _intent, ...change } = data;
    Object.assign(item, change);
    if (changed || data.output) persistQueue();
  }
  if (type === 'status') {
    const local = items.get(data.id);
    data = { ...data, ...(local ? { ...failureMetadata(local), normalizationRetry: local.failureReports?.at(-1)?.code === 'EAUDIO_NORMALIZATION_TIMING' && !local.trackSelection?.skipNormalization } : {}) };
    delete data.diagnostic;
  }
  windowsRuntime?.refresh();
  background?.refresh();
  if (data.finished) announceFinish(data.finished, { window, open: openWindow, app, Notification, enabled: preferences.notifyFinished && !queueQuitPending });
  if (window && !window.isDestroyed() && (pageLoaded || type !== 'queue-warning')) window.webContents.send('update', { type, ...data });
  // Work goes on with the window closed. Keep what went wrong until there is a window to show it in.
  else if (type === 'queue-warning' && !waitingWarnings.includes(data.message)) waitingWarnings.push(data.message);
}
function handle(channel, handler) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (event.sender !== window.webContents || event.senderFrame?.url !== pathToFileURL(page).href) throw new Error('Untrusted request');
    if (queueQuitPending) throw new Error('Application shutdown is in progress.');
    if (sampleController && !['cancel-preview', 'cancel-sample', 'get-startup-state', 'get-app-settings', 'get-setup', 'get-statistics', 'get-appearance', 'get-update-state', 'get-diagnostics'].includes(channel)) throw new Error('Wait for the sample test to finish or cancel it.');
    if (initializing && !['cancel-preview', 'get-startup-state', 'get-setup', 'preview-profile', 'get-appearance', 'get-app-settings', 'get-statistics', 'get-update-state', 'get-diagnostics', 'update-theme-icon'].includes(channel)) throw new Error('Wait for queue recovery to finish.');
    return handler(...args);
  });
  return handler;
}
// Files found inside a watched folder bring their own show and season folders. Changed ones are
// inspected again: that replaces a waiting or failed job, and never touches a finished one.
async function addFiles(paths, folders = new Map(), changed = new Set()) {
  if (queueQuitPending) throw new Error('Application shutdown is in progress.');
  if (running || importing || profileBusy || appStateBusy) throw new Error('Wait for the current operation to finish before importing.');
  if (!settings) throw new Error('Complete playback setup before importing files.');
  if (!Array.isArray(paths) || paths.some(p => typeof p !== 'string' || !path.isAbsolute(p))) throw new Error('Invalid file/folder selection.');
  importing = true;
  importController = new AbortController();
  send('importing', { value: true });
  const queueKey = file => process.platform === 'win32' ? file.toLowerCase() : file;
  const changedKeys = new Set([...changed].map(queueKey));
  const known = new Set([...items.values()].map(i => queueKey(i.file)).filter(key => !changedKeys.has(key)));
  const replaceStale = file => {
    if (!changedKeys.has(queueKey(file))) return;
    for (const [id, item] of items) if (queueKey(item.file) === queueKey(file) && !item.output && !item.publicationIntent) { items.delete(id); send('item-removed', { id }); }
  };
  const warnings = []; let inspected = 0, duplicates = 0, failures = 0, discovery = {};
  let reportedAt = 0;
  const report = () => { if (Date.now() - reportedAt < 150) return; reportedAt = Date.now(); send('import-progress', { ...discovery, inspected, duplicates, failures }); };
  const candidates = async function* () { for await (const candidate of discoverMedia([...new Set(paths)], { outputDirectory, outputSuffix: preferences.outputSuffix, signal: importController.signal, onWarning: warning => { if (warnings.length < 30) warnings.push(warning); }, onProgress: value => { discovery = value; report(); } })) {
    const { file } = candidate;
    const fileKey = queueKey(file);
    if (known.has(fileKey)) { duplicates++; continue; }
    known.add(fileKey);
    yield { ...candidate, relativeDirectory: folders.get(file) ?? candidate.relativeDirectory, id: crypto.randomUUID() };
  } };
  try { await inspectInOrder(candidates(), candidate => engine.inspect(candidate.file, { signal: importController.signal }), async ({ candidate, value: item, error }) => {
    const { id, file } = candidate;
    if (!importController.signal.aborted) replaceStale(file);
    if (!error) {
      Object.assign(item, { id, relativeDirectory: candidate.relativeDirectory, sidecars: candidate.sidecars, importWarnings: candidate.warnings });
      items.set(id, item);
      publishItem(item, id);
      await persistQueue();
    } else {
      failures++;
      const failed = { ...candidate, id, file, name: path.basename(file), status: importController.signal.aborted ? 'Cancelled' : 'Error', error: error.message, inspectionFailed: true, plan: { tracks: [], warnings: [], needsConversion: false } };
      captureFailure(failed, error, { stage: 'Inspection', tools: engine.tools, versions: error.toolVersions || engine.contract?.versions });
      items.set(id, failed); publishItem(failed);
      await persistQueue();
    }
    inspected++; report();
  }, preferences.inspectionConcurrency, importController.signal); } catch (error) { if (!importController.signal.aborted) throw error; }
  finally {
    send('import-result', { inspected, duplicates, failures, skipped: discovery.skipped || 0, cancelled: importController.signal.aborted, warnings });
    try { await persistQueue(true); }
    finally {
      importing = false; importController = null; send('importing', { value: false });
      send('tool-capabilities', { encoderThreading: engine.contract?.encoderThreading || null });
    }
  }
}
function publishItem(item, id = item.id) {
    const restoring = typeof initializing !== 'undefined' && initializing && recoveringIds.has(id);
    item.outputPreview = restoring || item.output || item.inspectionFailed || item.publicationIntent ? null : audioOutputPreview(item);
    const active = typeof running !== 'undefined' && running && ['Converting', 'Verifying', 'Publishing'].includes(item.status);
    if (!restoring) item.status = active ? item.status : item.outputUnavailable || item.publicationIntent ? 'Needs attention' : item.output ? 'Complete' : item.inspectionFailed ? (item.status === 'Cancelled' ? 'Cancelled' : 'Error') : item.plan.blocked ? 'Needs attention' : ['Error', 'Cancelled'].includes(item.status) ? item.status : item.plan.needsConversion ? 'Ready' : item.plan.unresolved ? 'Needs attention' : 'Unchanged';
    send('item', { item: { id, inspectionFailed: !!item.inspectionFailed, normalizationRetry: item.failureReports?.at(-1)?.code === 'EAUDIO_NORMALIZATION_TIMING' && !item.trackSelection?.skipNormalization, publicationIntent: item.publicationIntent, ...failureMetadata(item), verificationStage: item.verificationStage || '', verification: item.verification, activity: item.activity, progress: item.progress, outputUnavailable: !!item.outputUnavailable, publicationPending: !!item.publicationPending, persistenceWarning: item.persistenceWarning || '', persistencePending: !!item.persistencePending, blocked: !!item.plan.blocked, needsConversion: item.plan.needsConversion, droppedStreams: item.plan.droppedStreams, omittedStreams: item.plan.omittedStreams || [], canLeaveOut: !!item.plan.canLeaveOut, priority: item.priority, name: item.name, timings: item.timings, conversionReport: item.conversionReport, relativeDirectory: item.relativeDirectory, subtitleInfo: item.subtitleInfo, sidecarCount: item.sidecars?.length || 0, size: item.size, addedAudioBytes: item.plan.needsConversion ? require('./conversion-estimates').estimatedAudioBytes(item) : 0, duration: item.duration, tracks: item.plan.tracks, outputPreview: item.outputPreview, warnings: [...new Set([...item.plan.warnings, ...(item.importWarnings || []), ...(item.warnings || [])])], status: restoring ? 'Inspecting' : item.status, error: item.error || '', output: item.output || '' } });
}

app.whenReady().then(async () => {
  if (!ownsInstance) return;
  if (await runsFromDiskImage(app) && await offerInstall({ app, dialog, beforeMove: () => { queueQuitReady = true; } })) return;
  queueQuitReady = false;
  const appIcon = path.join(__dirname, 'assets', 'logo.png');
  if (process.platform === 'darwin' && app.dock) app.dock.setIcon(appIcon);
  engine = new Engine(toolPaths(app.isPackaged ? process.resourcesPath : null), { helperPath: publicationHelperPath(app.isPackaged ? process.resourcesPath : null) });
  await require('./sample').cleanSample(app.getPath('userData')).catch(error => { console.warn('Sample cleanup failed', error.message); });
  // A true first start: nothing of ours has been saved here yet. Someone who updated always has something.
  firstRun = !(await fs.readdir(app.getPath('userData')).catch(() => [])).some(name => /^(appearance|app-settings|playback-profiles?|queue|statistics|watch-folder)\.json/.test(name));
  const loadedPreferences = await loadState(app.getPath('userData'), 'app-settings.json', preferencesDefaults, validatePreferences, { label: 'settings', repair: repairPreferences });
  preferences = loadedPreferences.state; preferencesWarning = loadedPreferences.warning;
  engine.setPreferences(preferences);
  const loadedWatchMemory = await loadState(app.getPath('userData'), 'watch-folder.json', () => watcher.memory(''), validateMemory, { label: 'watch folder record' });
  watcher.restore(loadedWatchMemory.state, preferences.watchFolder);
  outputDirectory = preferences.rememberOutput ? preferences.outputDirectory : '';
  const loadedStats = await loadState(app.getPath('userData'), 'statistics.json', statsDefaults, validateStats, { label: 'activity' });
  stats = loadedStats.state; statsWarning = loadedStats.warning;
  async function purgeStatisticsNames() {
    // If startup fell back to empty defaults, don't replace unreadable history.
    // A later successful conversion can create fresh history in this session.
    const hasNames = stats.recent.some(job => job.filename);
    for (const job of stats.recent) delete job.filename;
    try {
      if (hasNames) stats = await saveState(app.getPath('userData'), 'statistics.json', stats, validateStats);
      await fs.unlink(path.join(app.getPath('userData'), 'statistics.json.bak')).catch(error => { if (error.code !== 'ENOENT') throw error; });
      if (hasNames) statsWarning = '';
    } catch (error) {
      statsWarning = 'Settings saved, but old filenames may remain on disk. Reset statistics after fixing storage. ' + error.message;
    }
  }
  if (!preferences.storeFilenames && stats.recent.some(job => job.filename)) await purgeStatisticsNames();
  const loaded = await loadLibrary(app.getPath('userData'));
  library = loaded.library; settings = library.profiles.find(p => p.id === library.activeId)?.settings || null; settingsWarning = loaded.warning;
  if (settings) engine.setProfile(resolveProfile(settings));
  const loadedAppearance = await loadThemes(app.getPath('userData'));
  appearance = loadedAppearance.state; appearanceWarning = loadedAppearance.warning;
  const recovered = await loadQueue(app.getPath('userData'), preferences);
  const publicationWarnings = await recoverPublicationIntents(recovered.state.items);
  // Await the one-time sweep before creating a window, registering job IPC or polling.
  // Queue paths also cover previous destinations when the global destination changed.
  const cleanupDirectories = [outputDirectory, ...recovered.state.items.flatMap(item =>
    [item.temporaryOutput, item.output].filter(Boolean).map(file => path.dirname(file)))];
  await cleanupOrphanedTempFiles(cleanupDirectories, { items: recovered.state.items });
  const recoveryWarnings = [preferencesWarning, loadedWatchMemory.warning, settingsWarning, appearanceWarning, statsWarning, recovered.warning, ...publicationWarnings].filter(Boolean);
  // Keep every saved record in memory before exposing the window. A cancelled
  // startup must never replace the queue with just the jobs inspected so far.
  for (const saved of recovered.state.items) {
    recoveringIds.add(saved.id);
    items.set(saved.id, { ...saved, name: path.basename(saved.file), size: 0, duration: 0, plan: { tracks: [], warnings: [], needsConversion: false } });
  }
  startupState = { revision: 0, busy: true, completed: 0, total: recovered.state.items.length, phase: 'Restoring queue…' };
  async function restoreSavedQueue() {
    try {
      if (startupController.signal.aborted) return;
      // Unfinished work always comes back. Clear removes it, so there is nothing to ask at launch.
      recoveryWarnings.push(...await cleanupInterrupted(recovered.state.items));
      for (const saved of recovered.state.items) {
        if (typeof startupController !== 'undefined' && startupController.signal.aborted) break;
        try {
          if (saved.inspectionFailed || saved.publicationIntent) {
            const item = { ...saved, name: path.basename(saved.file), size: 0, duration: 0, plan: { tracks: [], warnings: [], needsConversion: false } };
            items.set(item.id, item); continue;
          }
          if (saved.outputChanged && saved.output) {
            items.set(saved.id, { ...saved, status: 'Needs attention', outputUnavailable: true, name: path.basename(saved.file), size: 0, duration: 0, plan: { tracks: [], warnings: [], needsConversion: false } });
            continue;
          }
          // Published outputs are useful independently of the original source or its probe.
          const state = saved.output ? await outputState(saved.output, saved.outputSnapshot) : 'invalid';
          if (saved.output && state !== 'invalid') {
            const item = { ...saved, name: path.basename(saved.file), size: saved.finished?.size || 0, duration: saved.finished?.duration || 0,
              status: 'Complete', outputUnavailable: state === 'unavailable',
              error: state === 'unavailable' ? 'Published output is inaccessible. Reconnect storage and use Recheck outputs; the saved reference has been retained.' : '',
              warnings: [...new Set([...(saved.warnings || []), ...(saved.publicationPending ? ['Media was published, but subtitle processing or finalization was interrupted. Original retained; external subtitles may be incomplete.'] : [])])],
              publicationPending: state === 'unavailable' && !!saved.publicationPending,
              plan: { tracks: saved.finished?.tracks || [], warnings: [], needsConversion: false } };
            items.set(item.id, item);
            continue;
          }
          try {
            const item = await engine.inspect(saved.file, { signal: typeof startupController !== 'undefined' ? startupController.signal : undefined });
            Object.assign(item, saved);
            engine.replan(item);
            if (item.output || item.outputUnavailable || item.publicationPending || item.persistencePending) {
              item.output = ''; delete item.outputSnapshot;
              item.outputUnavailable = false; item.publicationPending = false;
              item.persistencePending = false; item.persistenceWarning = '';
              item.status = item.plan.needsConversion ? 'Ready' : item.plan.unresolved ? 'Needs attention' : 'Unchanged';
              item.error = '';
            }
            if (['Converting', 'Verifying', 'Publishing', 'Complete'].includes(item.status) && !item.output) { item.status = item.plan.blocked ? 'Needs attention' : 'Ready'; item.error = ''; }
            items.set(item.id, item);
          } catch (error) {
            if (typeof startupController !== 'undefined' && startupController.signal.aborted) break;
            let completed = false;
            if (saved.output) completed = await validOutput(saved.output, saved.outputSnapshot);
            items.set(saved.id, { ...saved, inspectionFailed: !completed, outputUnavailable: false, publicationPending: false, persistencePending: false, persistenceWarning: '', name: path.basename(saved.file), size: 0, duration: 0, output: completed ? saved.output : '', status: completed ? 'Complete' : 'Error', error: completed ? '' : `Recovery: ${error.message}`, plan: { tracks: [], warnings: [completed ? 'Original source unavailable (it may have been moved to Trash); completed output is retained.' : 'Source unavailable; reconnect storage and retry inspection.'], needsConversion: false } });
          }
        } finally {
          if (typeof recoveringIds !== 'undefined') recoveringIds.delete(saved.id);
          if (typeof startupController === 'undefined' || !startupController.signal.aborted) {
            const current = items.get(saved.id); if (current) publishItem(current);
          }
          if (typeof startupProgress === 'function') startupProgress({ completed: startupState.completed + 1 });
        }
      }
      if (!recovered.warning) {
        if (!startupController.signal.aborted) await persistQueue();
      }
      if (!startupController.signal.aborted) await correctConfirmedJobs();
    } finally {
      recovered.state.items = [];
      initializing = false;
      startupProgress({ busy: false, phase: startupController.signal.aborted ? 'Queue recovery stopped.' : '' });
      if (!startupController.signal.aborted) for (const item of items.values()) publishItem(item);
      sendWarnings(recoveryWarnings);
      recoveringIds.clear();
      send('tool-capabilities', { encoderThreading: engine.contract?.encoderThreading || null });
    }
  }
  // Isolation keeps preload privileges separate; sandbox and no Node integration restrict UI code.
  // Glass floats its sidebar inside the window, so the window buttons move in with it.
  let insetWindow = false;
  const windowButtons = () => appearance.design === 'glass' ? { x: 30, y: 30 } : { x: 18, y: 19 };
  // The colors on screen now: the theme in use with the chosen accent.
  const shownTheme = () => drawnTheme([...builtins, ...appearance.custom].find(theme => theme.id === shownId(appearance, nativeTheme.shouldUseDarkColors)) || builtins[0], appearance.accent);
  async function createWindow() {
    const savedWindow = process.platform === 'win32' ? await loadWindowState(app.getPath('userData')) : null;
    const geometry = process.platform === 'win32' ? windowGeometry(savedWindow, [screen.getPrimaryDisplay(), ...screen.getAllDisplays().filter(display => display.id !== screen.getPrimaryDisplay().id)]) : { width: 1240, height: 850, minWidth: 960, minHeight: 680 };
    const { maximized: _maximized, ...windowOptions } = geometry;
    // The window frame is fixed at creation; every design lays out correctly in either frame.
    const insetTitle = insetWindow = process.platform === 'darwin' && appearance.design !== 'classic';
    // The window and the page start in the colors in use, so a dark theme never opens on white.
    const { id, mode, colors, field } = shownTheme();
    const startColors = `--audiority-theme=${encodeURIComponent(JSON.stringify({ id: id || '', mode, colors, field, textSize: appearance.textSize, deckAccent: deckAccent(appearance.accent) }))}`;
    // Windows takes the app's own icon, which has a sharp version for each size.
    window = new BrowserWindow({ ...(process.platform === 'win32' && app.isPackaged ? {} : { icon: appIcon }), ...windowOptions, backgroundColor: colors.background, title: 'Audiority', ...(insetTitle ? { titleBarStyle: 'hiddenInset', trafficLightPosition: windowButtons() } : {}), webPreferences: { additionalArguments: [`--audiority-design=${appearance.design}`, startColors, ...(insetTitle ? ['--audiority-inset-title'] : [])], preload: path.join(__dirname, 'preload.js'), spellcheck: false, contextIsolation: true, nodeIntegration: false, sandbox: true } });
    if (process.platform === 'win32') {
      const runtime = windowsRuntime = attachWindowsRuntime(window, { screen, directory: app.getPath('userData'), state: savedWindow, jobs: () => items.values(), activity: () => ({ running, paused: isQueuePaused, importing, initializing }) });
      window.on('closed', () => runtime.dispose());
    } else if (process.platform === 'darwin') windowsRuntime = attachProgress(window, { jobs: () => items.values(), activity: () => ({ running, paused: isQueuePaused }) });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    pageLoaded = false;
    window.webContents.on('did-start-loading', () => { pageLoaded = false; });
    window.webContents.on('did-finish-load', () => {
      send('startup-state', { state: startupState });
      send('recovery-busy', { value: appStateBusy, sampling: !!sampleController });
      // A reloaded window must still offer Pause and Cancel for work already under way.
      for (const [type, value] of Object.entries({ running, paused: isQueuePaused, importing })) if (value) send(type, { value });
      for (const item of items.values()) publishItem(item);
      pageLoaded = true;
      sendWarnings(waitingWarnings.splice(0));
    });
    window.on('close', event => {
      // Keep the window alive until before-quit has successfully saved the queue.
      if (queueQuitReady) return;
      event.preventDefault();
      if (queueQuitPending) return;
      if (!keepsWorking()) { app.quit(); return; }
      background.start();
      if (!toldAboutBackground && Notification.isSupported()) {
        toldAboutBackground = new Notification({ title: 'Audiority is still working', body: process.platform === 'darwin' ? 'Find it in the menu bar.' : 'Find it in the system tray.' });
        toldAboutBackground.on('click', openWindow); toldAboutBackground.on('failed', () => {}); toldAboutBackground.show();
      }
      const closing = window;
      Promise.resolve(windowsRuntime?.flush?.()).finally(() => { if (!closing.isDestroyed()) closing.destroy(); });
    });
  }
  // With nothing left to do, closing the window quits as it always has.
  const keepsWorking = () => preferences.background && !initializing && !sampleController && (running || importing || preferences.watchEnabled && !!preferences.watchFolder);
  let toldAboutBackground, opening;
  openWindow = () => {
    if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.show(); window.focus(); return; }
    if (queueQuitPending || opening) return;
    opening = createWindow().then(() => window.loadFile(page)).then(() => { background.stop(); window.focus(); for (const ready of windowWaiters.splice(0)) ready(); })
      .catch(error => dialog.showErrorBox('Audiority could not open its window', error.message)).finally(() => { opening = undefined; });
  };
  background = createBackground({ Tray, Menu, open: openWindow, quit: () => app.quit(), setPaused: value => value ? pauseQueue() : resumeQueue(),
    icon: () => process.platform === 'darwin' ? path.join(__dirname, 'assets', 'trayTemplate.png') : nativeImage.createFromPath(appIcon).resize({ width: 32, height: 32, quality: 'best' }),
    state: () => ({ running, importing, paused: isQueuePaused, watching: preferences.watchEnabled, jobs: items.values() }) });
  app.on('activate', () => { if (!window || window.isDestroyed()) openWindow(); });
  await createWindow();
  // Clicks in the Windows notification list arrive here, after the notification itself is gone.
  if (process.platform === 'win32') Notification.handleActivation(() => openWindow());
  Menu.setApplicationMenu(Menu.buildFromTemplate(require('./app-menu').appMenu(command => window.isDestroyed() ? openWindow() : send('desktop-command', { command }))));
  handle('get-startup-state', () => startupState);
  handle('pick-files', async () => {
    const selection = await dialog.showOpenDialog(window, { properties: ['openFile', 'multiSelections'], title: 'Import video or audio files' });
    if (!selection.canceled) await addFiles(selection.filePaths);
  });
  handle('add-files', paths => addFiles(paths));
  handle('pick-import-folder', async () => {
    const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'multiSelections'], title: 'Import show or media folders (includes subfolders)' });
    if (!selection.canceled) await addFiles(selection.filePaths);
  });
  handle('cancel-import', () => importController?.abort());
  handle('retry-inspection', async id => {
    if (typeof id !== 'string' || !items.get(id)?.inspectionFailed) throw new Error('This job does not need inspection retry.');
    if (running || importing || profileBusy || appStateBusy) throw new Error('Wait for the current operation to finish.');
    const item = items.get(id);
    importing = true; importController = new AbortController(); send('importing', { value: true });
    try {
      const inspected = await engine.inspect(item.file, { signal: importController.signal });
      Object.assign(item, inspected, { inspectionFailed: false, status: 'Ready', error: '', verificationStage: '' });
      engine.replan(item);
      publishItem(item);
    } catch (error) {
      item.status = importController.signal.aborted ? 'Cancelled' : 'Error'; item.error = error.message;
      captureFailure(item, error, { stage: 'Inspection', tools: engine.tools, versions: error.toolVersions || engine.contract?.versions });
      publishItem(item);
    } finally {
      try { await persistQueue(true); }
      finally { importing = false; importController = null; send('importing', { value: false }); }
    }
  });
  handle('pick-watch-folder', async () => {
    if (isBusy()) throw new Error('Wait until the current operation finishes.');
    const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory'], title: 'Choose watch folder' });
    return selection.canceled ? '' : selection.filePaths[0];
  });
  handle('update-theme-icon', dataURL => {
    // Accept only a small, fixed-size PNG from our trusted renderer, not paths or arbitrary images.
    if (typeof dataURL !== 'string' || dataURL.length > 350000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(dataURL)) throw new Error('Invalid theme icon.');
    const bytes = Buffer.from(dataURL.slice('data:image/png;base64,'.length), 'base64');
    if (bytes.length < 24 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== 256 || bytes.readUInt32BE(20) !== 256) throw new Error('Theme icon must be a 256 × 256 PNG.');
    const icon = nativeImage.createFromDataURL(dataURL);
    if (icon.isEmpty() || icon.getSize().width !== 256 || icon.getSize().height !== 256) throw new Error('Invalid theme icon image.');
    if (process.platform === 'darwin') { if (app.dock) app.dock.setIcon(icon); }
    // Installed Windows shortcuts use the packaged ICO. Keep the window/taskbar
    // artwork consistent rather than recoloring only one of the two icons.
    else if (process.platform !== 'win32') for (const activeWindow of BrowserWindow.getAllWindows()) if (!activeWindow.isDestroyed()) activeWindow.setIcon(icon);
    return true;
  });
  handle('get-app-settings', () => ({ preferences, warning: preferencesWarning, outputDirectory, version: app.getVersion(), buildId: require('../package.json').buildId || '', encoderThreading: engine.contract?.encoderThreading || null }));
  handle('get-update-state', () => stopUpdates.getState?.() || { status: 'idle' });
  handle('check-updates', () => stopUpdates.check?.());
  handle('install-update', () => stopUpdates.install?.());
  handle('save-app-settings', async value => {
    if (running || importing || profileBusy || appStateBusy) throw new Error('Wait for the current operation to finish before saving settings.');
    appStateBusy = true;
    try {
      const next = validatePreferences({ ...value, outputDirectory });
      if (next.trashOriginals && !preferences.trashOriginals) {
        const confirmation = await dialog.showMessageBox(window, { type: 'warning', title: 'Enable Auto-Trash?',
          message: 'The source may contain higher-quality audio than the converted output.',
          detail: 'Verification checks preserved media content, not listening quality or player selection. Lossy replacement can discard your only lossless audio copy. External subtitle sources stay untouched. Sources with unresolved compatibility, removed streams or incomplete recovery saves are retained. Auto-Trash applies to future successful jobs while enabled.',
          buttons: ['Keep Auto-Trash off', 'Enable Auto-Trash'], defaultId: 0, cancelId: 0 });
        if (confirmation.response !== 1) throw new Error('Auto-Trash was not enabled. Settings were not saved.');
        if (queueQuitPending) throw new Error('Application shutdown is in progress.');
      }
      const watchChanged = next.watchFolder !== preferences.watchFolder || next.watchEnabled !== preferences.watchEnabled;
      const previousSuffix = preferences.outputSuffix;
      const purgeFilenames = preferences.storeFilenames && !next.storeFilenames;
      const planningChanged = ['allowedLanguages', 'keepDefaultTrack', 'keepOriginal'].some(key => JSON.stringify(next[key]) !== JSON.stringify(preferences[key]));
      preferences = await saveState(app.getPath('userData'), 'app-settings.json', next, validatePreferences);
      // The watch folder forgets what it has seen only once the change is saved.
      if (watchChanged) { watcher.reset(); savedWatchMemory = ''; }
      // One last look under the old name, so files converted a moment ago are remembered too.
      if (preferences.watchEnabled && preferences.outputSuffix !== previousSuffix) await watcher.scan(preferences.watchFolder, { outputSuffix: previousSuffix }).catch(() => {});
      scheduleWatchFolder();
      preferencesWarning = '';
      engine.setPreferences(preferences);
      if (planningChanged) for (const item of items.values()) if (item.probe && !item.output) { engine.replan(item); publishItem(item); }
      await persistQueue();
      if (purgeFilenames) {
        await purgeStatisticsNames();
        send('statistics-changed', {});
      }
      return { preferences, outputDirectory, warning: purgeFilenames ? statsWarning : preferencesWarning, encoderThreading: engine.contract?.encoderThreading || null };
    } finally { appStateBusy = false; }
  });
  handle('get-statistics', () => ({ stats, warning: statsWarning, enabled: preferences.statsEnabled }));
  handle('statistics-operation', async action => {
    if (running || appStateBusy) throw new Error('Wait until conversion/settings finish.');
    appStateBusy = true;
    try {
      if (action === 'reset') {
        const choice = await dialog.showMessageBox(window, { type: 'question', buttons: ['Cancel', 'Reset statistics'], defaultId: 0, cancelId: 0, message: 'Reset all local conversion statistics? Media files will not be touched.' });
        if (choice.response === 1) { stats = await saveState(app.getPath('userData'), 'statistics.json', statsDefaults(), validateStats); await fs.unlink(path.join(app.getPath('userData'), 'statistics.json.bak')).catch(() => {}); statsWarning = ''; }
      } else if (action === 'export') {
        const selection = await dialog.showSaveDialog(window, { title: 'Export statistics', defaultPath: 'audiority-statistics.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
        if (!selection.canceled) await fs.writeFile(selection.filePath, JSON.stringify(stats, null, 2));
      } else throw new Error('Invalid statistics operation.');
      return { stats, warning: statsWarning, enabled: preferences.statsEnabled };
    } finally { appStateBusy = false; }
  });
  const diagnosticReport = async (options = {}) => {
    if (!options || typeof options !== 'object' || Array.isArray(options) || Object.keys(options).some(key => !['jobId', 'reportId', 'includePaths'].includes(key)) || options.includePaths !== undefined && typeof options.includePaths !== 'boolean') throw new Error('Invalid diagnostic selection.');
    if (options.jobId !== undefined) {
      if (typeof options.jobId !== 'string' || options.reportId !== undefined && typeof options.reportId !== 'string') throw new Error('Invalid job report.');
      const item = items.get(options.jobId);
      const reports = item?.failureReports || [];
      if (item?.diagnostic && (options.reportId === 'legacy' || !options.reportId && !reports.length)) {
        const paths = [item.file, item.output, item.temporaryOutput, ...(item.sidecars || []).map(sidecar => sidecar.file)].filter(Boolean);
        const text = options.includePaths === true ? item.diagnostic : redactNames(redactPaths(item.diagnostic, paths), privateNames(paths, mediaTitles(item)));
        return { reportId: 'legacy', report: { legacy: true, text, pathsRedacted: options.includePaths !== true } };
      }
      const report = options.reportId ? reports.find(report => report.id === options.reportId) : reports[reports.length - 1];
      if (!report) throw new Error('Failure report is no longer available. Reopen the preview.');
      return { reportId: report.id, report: sharedFailureReport(report, { includePaths: options.includePaths === true }) };
    }
    return { report: { version: app.getVersion(), buildId: require('../package.json').buildId || '', platform: process.platform, arch: process.arch, electron: process.versions.electron, encoders: engine.capabilities, tools: await engine.toolVersions(), limitations: ['MKV only', 'Playback compatibility does not guarantee direct play'] } };
  };
  handle('get-diagnostics', diagnosticReport);
  handle('export-diagnostics', async (options = {}) => {
    const snapshot = await diagnosticReport(options);
    const selection = await dialog.showSaveDialog(window, { defaultPath: 'audiority-diagnostics.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (!selection.canceled) await fs.writeFile(selection.filePath, JSON.stringify(snapshot.report, null, 2), { mode: 0o600 });
    return { saved: !selection.canceled };
  });
  const appearanceState = () => ({ state: appearance, builtins, designThemes, tokenNames, warning: appearanceWarning, shown: shownTheme(), dark: nativeTheme.shouldUseDarkColors, deckAccent: deckAccent(appearance.accent), compact: preferences.compact, reducedMotion: preferences.reducedMotion, firstRun });
  handle('get-appearance', appearanceState);
  // The system is listened to only while the app follows it.
  let followingSystem = false;
  const paintWindow = () => { if (window && !window.isDestroyed()) window.setBackgroundColor(shownTheme().colors.background); };
  const systemChanged = () => { paintWindow(); send('appearance-changed', { appearance: appearanceState() }); };
  const followSystem = () => {
    if (!!appearance.system === followingSystem) return;
    followingSystem = !!appearance.system;
    nativeTheme[followingSystem ? 'on' : 'removeListener']('updated', systemChanged);
  };
  followSystem();
  app.once('will-quit', () => nativeTheme.removeListener('updated', systemChanged));
  // Spacing and motion stay with the other settings, where they have always been saved.
  async function saveLookPreferences(change) {
    if (appStateBusy) throw new Error('Wait for the current operation to finish.');
    appStateBusy = true;
    try {
      preferences = await saveState(app.getPath('userData'), 'app-settings.json', validatePreferences({ ...preferences, ...change }), validatePreferences);
      engine.setPreferences(preferences);
    } finally { appStateBusy = false; }
  }
  const lookFile = [{ name: 'Audiority look or theme', extensions: ['json'] }];
  handle('theme-operation', async action => {
    if (action?.type === 'readable') return { colors: fixColors(action.colors) };
    if (appearanceBusy) throw new Error('Wait for the previous appearance change.');
    appearanceBusy = true;
    try {
      const dark = nativeTheme.shouldUseDarkColors;
      if (action?.type === 'open') {
        const selection = await dialog.showOpenDialog(window, { properties: ['openFile'], filters: lookFile });
        if (selection.canceled) return appearanceState();
        const file = selection.filePaths[0];
        if ((await fs.stat(file)).size > 65536) throw new Error('Look and theme files must be smaller than 64 KB.');
        const value = JSON.parse(await fs.readFile(file, 'utf8'));
        // Theme files saved by earlier versions still open, as a new theme.
        action = value?.audiorityLook === undefined ? { type: 'save', theme: validateTheme(value) } : { type: 'look', look: value };
      }
      if (action?.type === 'share') {
        const selection = await dialog.showSaveDialog(window, { defaultPath: 'my-audiority-look.json', filters: lookFile });
        if (!selection.canceled) await fs.writeFile(selection.filePath, JSON.stringify(makeLook(appearance, shownId(appearance, dark), preferences.compact), null, 2));
        return appearanceState();
      }
      if (action?.type === 'preferences') {
        const change = Object.fromEntries(['compact', 'reducedMotion'].filter(key => typeof action[key] === 'boolean').map(key => [key, action[key]]));
        await saveLookPreferences(change);
        return appearanceState();
      }
      // The whole look is checked before anything is changed.
      const compact = action?.type === 'look' ? parseLook(action.look).compact : action?.type === 'reset' ? false : undefined;
      const next = mutateThemes(appearance, { ...action, dark });
      if (compact !== undefined) await saveLookPreferences({ compact, ...(action.type === 'reset' && { reducedMotion: false }) });
      appearance = await saveThemes(app.getPath('userData'), next);
      followSystem(); paintWindow();
      if (process.platform === 'darwin' && insetWindow) window.setWindowButtonPosition(windowButtons());
      return appearanceState();
    } finally { appearanceBusy = false; }
  });
  const setupState = () => ({ receivers, devices, commonFormats: require('./audio-formats').common, inputFormats: engine.contract ? require('./audio-formats').availableInputs(engine.contract.decoders) : require('./profiles').INPUTS, defaults: defaultSettings(), newProfileDefaults: newProfileSettings(), quickSetups: require('./quick-setup').quickSetups(engine.contract ? require('./audio-formats').availableInputs(engine.contract.decoders) : require('./profiles').INPUTS), library, settings, profile: settings ? resolveProfile(settings) : null, warning: settingsWarning });
  handle('open-catalog-reference', async source => {
    if (typeof source !== 'string' || ![...receivers, ...devices].some(entry => entry.sources?.includes(source))) throw new Error('Unknown catalog reference.');
    const url = new URL(source);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Unsupported catalog reference.');
    await shell.openExternal(url.href);
  });
  handle('get-setup', async () => { await engine.initialize(); return setupState(); });
  handle('preview-profile', value => resolveProfile(validateSettings(value)));
  handle('cancel-preview', () => previewController?.abort());
  handle('preview-profile-tracks', async (value, id) => {
    if (running || importing || profileBusy || appStateBusy) throw new Error('Preview unavailable while busy.');
    const profile = resolveProfile(validateSettings(value)), item = items.get(id);
    if (typeof id !== 'string' || !item?.probe || item.inspectionFailed) throw new Error('Choose an inspected queued file for the preview.');
    previewController?.abort();
    const current = previewController = new AbortController();
    const { signal } = current;
    previewJobs.add(current);
    try {
      if (!sameContent(item.inspectionSnapshot, await sourceIdentity(item.file))) throw new Error('Source changed. Retry inspection before previewing.');
      signal.throwIfAborted();
      const probe = structuredClone(item.probe);
      await engine.prepareDtsCores(item.file, probe, { profile, signal });
      signal.throwIfAborted();
      const preview = engine.replan({ ...item, probe, trackSelection: item.trackSelection && structuredClone(item.trackSelection) }, profile);
      return { tracks: preview.plan.tracks, warnings: preview.plan.warnings, outputPreview: audioOutputPreview(preview), needsConversion: preview.plan.needsConversion, addedAudioBytes: require('./conversion-estimates').estimatedAudioBytes(preview) };
    } finally {
      previewJobs.delete(current);
      if (previewController === current) previewController = null;
    }
  });
  handle('cancel-sample', () => sampleController?.abort());
  handle('test-sample', async (id, position) => {
    if (isBusy()) throw new Error('Wait until the current operation finishes.');
    const item = items.get(id);
    if (!item?.probe || item.inspectionFailed || item.output || item.publicationIntent || item.persistencePending || item.publicationPending ||
        !['Ready', 'Error', 'Cancelled'].includes(item.status)) throw new Error('Choose a runnable job.');
    sampleController = new AbortController();
    appStateBusy = true;
    try {
      send('recovery-busy', { value: true });
      return await engine.testSample(item, position, { signal: sampleController.signal, preferences, registry: app.getPath('userData') });
    } finally {
      sampleController = null;
      appStateBusy = false;
      send('recovery-busy', { value: false });
    }
  });
  handle('forget-output', async id => {
    if (isBusy()) throw new Error('Wait until the current operation finishes.');
    const item = items.get(id);
    if (!item?.output || !item.outputUnavailable || item.persistencePending || item.publicationIntent || item.publicationPending) throw new Error('Resolve pending publication and saves first.');
    appStateBusy = true;
    try {
      const choice = await dialog.showMessageBox(window, { type: 'warning', buttons: ['Cancel', 'Forget output reference'], defaultId: 0, cancelId: 0,
        message: 'Forget this output and retry inspection?', detail: item.output + '\nNo media files will be deleted. You can inspect the source again or remove this job.' });
      if (choice.response !== 1 || queueQuitPending) return;
      const next = { ...item, output: '', outputUnavailable: false, outputChanged: false, inspectionFailed: true, status: 'Error',
        error: 'Output reference forgotten. Retry inspection to use the source again.', plan: { tracks: [], warnings: [], needsConversion: false } };
      for (const key of ['probe','outputSnapshot','finished','conversionReport','progress','verification','activity','timings','warnings','verificationStage']) delete next[key];
      items.set(id, next);
      try { await persistQueue(true); }
      catch (error) { items.set(id, item); throw error; }
      publishItem(next);
    } finally { appStateBusy = false; }
  });
  // One-time choices for a file that cannot convert as planned. Each needs its own evidence.
  const fileChoices = {
    'skip-normalization': { option: 'skipNormalization', offered: item => item.status === 'Error' && item.failureReports?.at(-1)?.code === 'EAUDIO_NORMALIZATION_TIMING' },
    'convert-damaged': { option: 'salvage', offered: item => failureMetadata(item).damagedSource },
    'leave-out-unsupported': { option: 'leaveOut', offered: item => !!item.plan.canLeaveOut }
  };
  handle('choose-for-file', async (id, choice) => {
    if (running || importing || profileBusy || appStateBusy) throw new Error('Wait for the current operation to finish.');
    const item = items.get(id), { option, offered } = Object.hasOwn(fileChoices, choice) ? fileChoices[choice] : {};
    if (!item || !option || item.output || !offered(item)) throw new Error('This choice is not available for this file.');
    appStateBusy = true;
    const previous = { trackSelection: item.trackSelection, plan: item.plan, status: item.status, error: item.error };
    try {
      if (!sameContent(item.inspectionSnapshot, await sourceIdentity(item.file))) throw new Error('Source changed. Retry inspection first.');
      item.trackSelection = { ...item.trackSelection, identity: item.inspectionSnapshot, copyOnly: item.trackSelection?.copyOnly || [], [option]: true };
      engine.replan(item); item.status = item.plan.blocked ? 'Needs attention' : item.plan.needsConversion ? 'Ready' : 'Unchanged'; item.error = '';
      await persistQueue(true); publishItem(item);
    } catch (error) { Object.assign(item, previous); throw error; }
    finally { appStateBusy = false; }
    return true;
  });
  for (const [channel, selection] of [['set-track-copy-only', 'copyOnly'], ['set-track-replace-original', 'replaceOriginal']]) handle(channel, async (id, index, selected) => {
    if (running || importing || profileBusy || appStateBusy) throw new Error('Wait for the current operation to finish before changing tracks.');
    if (typeof id !== 'string') throw new Error('Unknown queued file.');
    appStateBusy = true;
    try {
      const item = await setTrackCopyOnly(items.get(id), index, selected, { persist: () => persistQueue(true), replan: item => engine.replan(item), selection });
      publishItem(item);
      return true;
    } finally { appStateBusy = false; }
  });
  handle('profile-operation', async action => {
    if (running || importing || profileBusy || appStateBusy) throw new Error('Wait until the current operation finishes before changing profiles.');
    profileBusy = true;
    previewController?.abort();
    profileController = new AbortController();
    try {
      if (!action || typeof action !== 'object') throw new Error('Invalid profile operation.');
      const next = mutateLibrary(library, action);
      const nextSettings = next.profiles.find(p => p.id === next.activeId)?.settings || null;
      const profile = nextSettings ? resolveProfile(nextSettings) : null;
      const { signal } = profileController;
      const prepared = new Map();
      // Finish cancellable work before committing either the library or the displayed plans.
      if (library.activeId !== next.activeId || JSON.stringify(settings) !== JSON.stringify(nextSettings)) {
        for (const item of items.values()) {
          if (item.output || !item.probe || item.inspectionFailed || item.publicationIntent || item.publicationPending || item.persistencePending) continue;
          signal.throwIfAborted();
          if (profile) await engine.prepareDtsCores(item.file, item.probe, { profile, signal });
          signal.throwIfAborted();
          const draft = { ...item };
          engine.replan(draft, profile);
          if (['Error', 'Cancelled'].includes(item.status) && JSON.stringify(draft.plan) !== JSON.stringify(item.plan)) {
            draft.status = 'Ready';
            draft.error = '';
          }
          prepared.set(item, draft);
        }
      }
      signal.throwIfAborted();
      library = await saveLibrary(app.getPath('userData'), next);
      settings = nextSettings;
      engine.setProfile(profile);
      for (const [item, draft] of prepared) Object.assign(item, draft);
      for (const item of prepared.keys()) publishItem(item);
      settingsWarning = '';
      await persistQueue();
      return setupState();
    } finally { profileController = null; profileBusy = false; }
  });
  handle('pick-output', async () => {
    if (running || importing || appStateBusy) throw new Error('Wait until the current operation finishes before changing output folder.');
    const selection = await dialog.showOpenDialog(window, { properties: ['openDirectory', 'createDirectory'], title: 'Choose output folder' });
    if (queueQuitPending) throw new Error('Application shutdown is in progress.');
    if (running || importing || appStateBusy) throw new Error('Wait until the current operation finishes before changing output folder.');
    if (!selection.canceled) {
      appStateBusy = true;
      try {
        if (preferences.rememberOutput) preferences = await saveState(app.getPath('userData'), 'app-settings.json', { ...preferences, outputDirectory: selection.filePaths[0] }, validatePreferences);
        outputDirectory = selection.filePaths[0];
      } finally { appStateBusy = false; }
    }
    return outputDirectory;
  });
  handle('clear', async () => {
    if (running || importing || appStateBusy || profileBusy) throw new Error('Queue is busy.');
    appStateBusy = true;
    send('recovery-busy', { value: true });
    const previous = new Map(items);
    try {
      if ([...items.values()].some(item => item.persistencePending || item.publicationPending || item.publicationIntent || item.outputUnavailable)) throw new Error('Resolve output recovery and pending saves before clearing the queue.');
      items.clear();
      try { await persistQueue(true); }
      catch (error) { for (const [id, item] of previous) items.set(id, item); throw error; }
    } finally { appStateBusy = false; send('recovery-busy', { value: false }); }
  });
  handle('cancel', cancelQueue);
  handle('preview-batch', async () => {
    if (running || importing || appStateBusy || profileBusy) throw new Error('Wait until the current operation finishes.');
    const snapshot = JSON.stringify([preferences, outputDirectory, [...items.values()].map(item => [item.id, item.plan, item.status])]);
    const result = await previewBatch([...items.values()].sort((a, b) => (b.priority || 0) - (a.priority || 0)), outputDirectory, preferences);
    if (snapshot !== JSON.stringify([preferences, outputDirectory, [...items.values()].map(item => [item.id, item.plan, item.status])])) throw new Error('Queue changed. Refresh the preview.');
    return result;
  });
  handle('queue-operation', async action => {
    if (running || importing || appStateBusy || profileBusy) throw new Error('Queue is busy.');
    appStateBusy = true; send('recovery-busy', { value: true });
    try { return await removeQueueItems(items, action, () => persistQueue(true)); }
    finally { appStateBusy = false; send('recovery-busy', { value: false }); }
  });
  handle('pause', pauseQueue);
  handle('resume', () => { resumeQueue(); return false; });
  handle('prioritize-item', async id => {
    if (typeof id !== 'string' || !items.has(id)) throw new Error('Unknown queue item.');
    const item = items.get(id);
    if (!['Ready', 'Error', 'Cancelled'].includes(item.status) || item.output || item.plan?.blocked || !item.plan?.needsConversion) throw new Error('Only runnable items can be prioritized.');
    if (importing || profileBusy || appStateBusy) throw new Error('Wait for import or settings to finish.');
    // Monotonic even for multiple clicks within the same millisecond.
    let priority = Date.now();
    for (const candidate of items.values()) priority = Math.max(priority, (candidate.priority || 0) + 1);
    if (!Number.isSafeInteger(priority)) throw new Error('Queue priority limit exceeded.');
    const previous = item.priority;
    appStateBusy = true; send('recovery-busy', { value: true });
    try {
      item.priority = priority;
      publishItem(item);
      await persistQueue(true);
      return priority;
    } catch (error) {
      if (previous === undefined) delete item.priority;
      else item.priority = previous;
      publishItem(item);
      // A later fence may already include the tentative priority. Coalesce a
      // corrective snapshot behind it without accumulating more queue copies.
      void persistQueue();
      throw error;
    } finally { appStateBusy = false; send('recovery-busy', { value: false }); }
  });
  handle('reveal', id => { const item = items.get(id); if (item?.output) shell.showItemInFolder(item.output); });
  startQueue = handle('start', async (options = {}) => {
    if (!options || typeof options !== 'object' || Object.keys(options).some(key => !['failedOnly', 'jobId', 'jobIds'].includes(key)) || options.failedOnly !== undefined && typeof options.failedOnly !== 'boolean') throw new Error('Invalid start options.');
    if (options.jobIds !== undefined && (!Array.isArray(options.jobIds) || options.jobIds.some(id => typeof id !== 'string' || !items.has(id)))) throw new Error('Unknown job.');
    // Unattended jobs are chosen because they need no answer, so they never reach the questions below.
    const chosen = item => (!options.jobId || item.id === options.jobId) && (!options.jobIds || options.jobIds.includes(item.id) && !item.plan?.unresolved && !item.plan?.videoOnly);
    if (options.jobId !== undefined && (typeof options.jobId !== 'string' || !items.has(options.jobId))) throw new Error('Unknown job.');
    if (running || profileBusy || appStateBusy) throw new Error('Queue or settings operation is already running.');
    if (importing) throw new Error('Finish import first.');
    // Every route to Complete checks the published file, including recovery
    // retries and failures after publication. Keep references to offline media.
    const revalidateOutput = async (item, changed = false) => {
      const state = changed ? 'invalid' : await outputState(item.output, item.outputSnapshot);
      item.outputUnavailable = state !== 'valid'; item.outputChanged = state === 'invalid';
      item.error = state === 'valid' ? '' : state === 'unavailable'
        ? 'Output remains inaccessible. Saved reference retained; reconnect storage and recheck.'
        : 'Output is missing or changed. Saved reference retained; restore the verified output or forget the reference to retry inspection.';
      if (state !== 'valid') {
        item.status = 'Needs attention';
        if (state === 'invalid') item.publicationPending = false;
        item.persistencePending = false; item.persistenceWarning = '';
      }
      return state === 'valid';
    };
    const notifyOutput = item => send('status', { id: item.id, status: item.status, output: item.output,
      outputUnavailable: !!item.outputUnavailable, outputChanged: !!item.outputChanged, error: item.error || '',
      persistencePending: !!item.persistencePending, persistenceWarning: item.persistenceWarning || '',
      publicationPending: !!item.publicationPending, publicationIntent: item.publicationIntent || null, warnings: item.warnings || [] });
    const retryOutputSave = async candidates => {
      const pending = [];
      for (const item of candidates) {
        const before = Object.fromEntries(['status', 'outputUnavailable', 'outputChanged', 'error', 'persistencePending', 'persistenceWarning', 'publicationPending', 'warnings'].map(key => [key, item[key]]));
        const valid = await revalidateOutput(item);
        if (valid) {
          item.status = 'Complete'; item.persistencePending = false; item.persistenceWarning = '';
          if (item.publicationPending) {
            item.warnings = [...new Set([...(item.warnings || []), 'Media was published, but subtitle processing or finalization was interrupted. Original retained; external subtitles may be incomplete.'])];
            item.publicationPending = false;
          }
          if (before.persistencePending) item.warnings = [...(item.warnings || []), 'Queue recovery save retried successfully. Original retained; Auto-Trash was not retried.'];
        }
        pending.push({ item, before, valid });
      }
      let saveError, corrected = false;
      try { await persistQueue(true); } catch (error) { saveError = error; }
      for (const entry of pending) if (entry.valid) {
        const { item, before } = entry;
        if (!await revalidateOutput(item)) corrected = true;
        else if (saveError) {
          entry.restored = true;
          for (const [key, value] of Object.entries(before)) {
            if (value === undefined) delete item[key]; else item[key] = value;
          }
        }
      }
      if (corrected && !saveError) {
        try { await persistQueue(true); } catch (error) { saveError = error; }
      }
      let lateCorrection = false;
      for (const { item, valid, restored } of pending) {
        // Saving another row's correction is another asynchronous boundary.
        // Check each Complete candidate immediately before its notification.
        if (valid && !restored && item.status === 'Complete' && !await revalidateOutput(item)) lateCorrection = true;
        if (saveError && !item.outputUnavailable) continue;
        if (saveError && item.outputUnavailable) item.persistenceWarning = `Output recovery state could not be saved: ${saveError.message}. Saved reference retained; recheck after fixing storage.`;
        notifyOutput(item);
      }
      if (lateCorrection) {
        try { await persistQueue(true); }
        catch (error) {
          saveError ||= error;
          for (const { item } of pending) if (item.outputUnavailable) {
            item.persistenceWarning = `Output recovery state could not be saved: ${error.message}. Saved reference retained; recheck after fixing storage.`;
            notifyOutput(item);
          }
        }
      }
      await correctConfirmedJobs();
      if (saveError) throw saveError;
    };
    if ([...items.values()].some(item => item.publicationIntent) && !nextQueueItem(items, new Set())) {
      appStateBusy = true; send('recovery-busy', { value: true });
      try {
        const candidates = [...items.values()].filter(item => item.publicationIntent);
        const warnings = await recoverPublicationIntents(candidates);
        const published = candidates.filter(item => item.output && !item.publicationIntent);
        for (const item of candidates) if (!published.includes(item)) publishItem(item);
        sendWarnings(warnings);
        if (published.length) await retryOutputSave(published);
        else await persistQueue(true);
      } finally { appStateBusy = false; send('recovery-busy', { value: false }); }
      return;
    }
    if ([...items.values()].some(item => item.outputUnavailable) && !nextQueueItem(items, new Set())) {
      appStateBusy = true;
      send('recovery-busy', { value: true });
      try {
        await retryOutputSave([...items.values()].filter(item => item.outputUnavailable));
      } finally { appStateBusy = false; send('recovery-busy', { value: false }); }
      return;
    }
    // A previous conversion may be complete even though its recovery save failed.
    if ([...items.values()].some(item => item.persistencePending)) {
      appStateBusy = true;
      send('recovery-busy', { value: true });
      try {
        await retryOutputSave([...items.values()].filter(item => item.persistencePending));
      } finally { appStateBusy = false; send('recovery-busy', { value: false }); }
      return;
    }
    if (!settings) throw new Error('Finish playback setup first.');
    if (!outputDirectory) throw new Error('Choose an output folder first.');
    const eligible = [...items.values()].filter(item => !item.output && chosen(item) && item.plan?.needsConversion && !item.plan.blocked && (options.failedOnly ? item.status === 'Error' : ['Ready', 'Error', 'Cancelled'].includes(item.status)));
    if (!eligible.length) throw new Error('No runnable jobs. Review blocked or unresolved track plans before starting.');
    const preflightSnapshot = JSON.stringify([settings, preferences, outputDirectory, eligible.map(item => [item.id, item.plan])]);
    const unresolved = eligible.filter(item => item.plan.unresolved);
    const silent = eligible.filter(item => item.plan.videoOnly);
    if (unresolved.length || silent.length) {
      appStateBusy = true;
      try {
        if (silent.length) {
          const confirmation = await dialog.showMessageBox(window, { type: 'warning', buttons: ['Review languages', 'Create silent video'], defaultId: 0, cancelId: 0,
            message: 'The language filter removes every audio track from ' + silent.length + ' video(s).',
            detail: silent.map(item => item.name).join('\n') + '\nThese files will have no sound. The sources will be retained.' });
          if (confirmation.response !== 1 || queueQuitPending) return;
        }
        if (unresolved.length) {
          const confirmation = await dialog.showMessageBox(window, { type: 'warning', title: 'Some audio will remain unresolved',
            message: `${unresolved.length} job(s) will NOT resolve all audio compatibility problems.`,
            detail: `${unresolved.slice(0, 5).map(item => `${item.name}\n${item.plan.tracks.filter(track => track.compatibility === 'unresolved').map(track => `Track ${track.index}: ${track.reason}`).join('\n')}`).join('\n\n')}\n\nOnly the other planned changes will run. Review the conversion plan before continuing.`,
            buttons: ['Review plan', 'Proceed with partial conversion'], defaultId: 0, cancelId: 0 });
          if (confirmation.response !== 1) return;
        }
        if (running || importing || profileBusy || queueQuitPending) throw new Error('Queue changed while reviewing. Try again.');
        // Reconfirm if an asynchronous settings/import operation changed the plan.
        if (eligible.some(item => items.get(item.id) !== item || item.plan.blocked)) throw new Error('Queue plan changed. Review it before starting again.');
        const currentEligible = [...items.values()].filter(item => !item.output && chosen(item) && item.plan?.needsConversion && !item.plan.blocked && (options.failedOnly ? item.status === 'Error' : ['Ready', 'Error', 'Cancelled'].includes(item.status)));
        if (JSON.stringify([settings, preferences, outputDirectory, currentEligible.map(item => [item.id, item.plan])]) !== preflightSnapshot) throw new Error('Queue or settings changed while reviewing. Review the new plan before starting.');
      } finally { appStateBusy = false; }
    }
    running = true;
    resumeQueue();
    controller = new AbortController();
    send('running', { value: true });
    let sleepBlocker = null;
    const stayAwake = () => { if (preferences.preventSleep && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension'); };
    const allowSleep = () => { if (sleepBlocker !== null) powerSaveBlocker.stop(sleepBlocker); sleepBlocker = null; };
    const finished = { completed: 0, failed: 0, cancelled: false };
    // Movies can finish together; each result must build on the one saved before it.
    let recording = Promise.resolve();
    const record = (status, item, started, outputBytes = 0) => {
      if (status !== 'cancelled') finished[status]++;
      const destination = item.output || item.publicationIntent?.destination;
      return recording = recording.then(() => recordResult(status, item, started, outputBytes, destination));
    };
    const recordResult = async (status, item, started, outputBytes, destination) => {
      if (!preferences.statsEnabled) return;
      try {
        await keepStats(recordJob(stats, { status, item, destination, outputBytes, seconds: (performance.now() - started) / 1000, profile: library.profiles.find(p => p.id === library.activeId)?.name || '', storeFilenames: preferences.storeFilenames }));
      } catch (error) { statsWarning = `Statistics could not be saved: ${error.message}. Conversion results are unaffected.`; send('statistics-changed', {}); }
    };
    try {
      stayAwake();
      const attempted = new Set(options.failedOnly || options.jobId || options.jobIds ? [...items.values()].filter(item => !eligible.includes(item)).map(item => item.id) : []);
      const active = new Map();
      let stopped = false, failure, limit;
      const convertItem = async item => {
        send('status', { id: item.id, status: 'Converting', progress: 0, error: '', verificationStage: '', verification: null, activity: null, diagnostic: item.diagnostic || '', failureReports: item.failureReports || [] });
        const started = performance.now(); let lastProgressAt = 0;
        try {
          await reconcileTemporary(item, [...items.values()]);
          const result = await engine.convert(item, outputDirectory, { signal: controller.signal, preferences,
            onActivity: activity => send('status', { id: item.id, status: item.status, activity }),
            onStage: (status, verificationStage) => send('status', { id: item.id, status, progress: status === 'Converting' ? 0 : 0.99, verificationStage }),
            onVerification: (verificationStage, verification) => send('status', { id: item.id, status: 'Verifying', progress: 0.99, verificationStage, verification }),
            onPublished: async publication => {
              Object.assign(item, publication, { publicationPending: true, finished: finishedSummary(item) });
              delete item.publicationIntent;
              // Record media publication before any external subtitle work begins.
              await persistQueue(true);
            },
            onPublicationIntent: async intent => { item.publicationIntent = intent; await persistQueue(true); },
            onTemporaryOutput: async (temp, snapshot, creation) => { item.temporaryOutput = temp; item.temporaryOutputSnapshot = snapshot; item.temporaryOutputCreation = creation; await persistQueue(true); }, onProgress: progress => { if (progress >= 1) return; if (Date.now() - lastProgressAt < 150) return; lastProgressAt = Date.now(); send('status', { id: item.id, status: item.status, progress }); } });
          item.output = result.output;
          item.outputSnapshot = result.outputSnapshot;
          item.timings = result.timings;
          item.conversionReport = result.conversionReport;
          item.publicationPending = false;
          item.persistencePending = false; item.persistenceWarning = '';
          item.warnings = result.warnings;
          // Persist the verified output before an optional source move, so a crash during
          // Trash cannot make recovery lose the successfully published destination.
          let saved = false;
          try { await persistQueue(true); saved = true; }
          catch (error) {
            item.persistencePending = true;
            item.persistenceWarning = `Conversion complete, but queue recovery could not be saved: ${error.message}. Original retained. Use Retry queue save after fixing storage.`;
          }
          if (!await revalidateOutput(item)) throw Object.assign(new Error(item.error), { code: item.outputChanged ? 'EOUTPUT_CHANGED' : 'EOUTPUT_UNAVAILABLE' });
          if (saved) result.warnings.push(...await trashOriginal(item, result, {
            enabled: preferences.trashOriginals, signal: controller.signal,
            trashItem: file => shell.trashItem(file)
          }));
          if (!await revalidateOutput(item)) throw Object.assign(new Error(item.error), { code: item.outputChanged ? 'EOUTPUT_CHANGED' : 'EOUTPUT_UNAVAILABLE' });
          send('status', { id: item.id, status: 'Complete', progress: 1, output: result.output, timings: result.timings, conversionReport: result.conversionReport, persistenceWarning: item.persistenceWarning || '', persistencePending: !!item.persistencePending, warnings: result.warnings });
          await record('completed', item, started, result.outputBytes);
        } catch (error) {
          captureFailure(item, error, { tools: engine.tools, versions: error.toolVersions || engine.contract?.versions });
          if (error.publicationUnpublished === true) delete item.publicationIntent;
          else if (item.publicationIntent) await recoverPublicationIntents([item]);
          if (item.output && !await revalidateOutput(item, error.code === 'EOUTPUT_CHANGED')) {
            notifyOutput(item);
            try { await persistQueue(true); }
            catch (saveError) {
              item.persistenceWarning = `Output recovery state could not be saved: ${saveError.message}. Saved reference retained; recheck after fixing storage.`;
              notifyOutput(item);
            }
            await record('failed', item, started);
          } else if (item.output) {
            item.persistencePending = true;
            item.persistenceWarning = `Media published, but finalization stopped: ${error.message}. Original retained. Retry queue save; external subtitles may be incomplete.`;
            send('status', { id: item.id, status: 'Complete', output: item.output, persistencePending: true, persistenceWarning: item.persistenceWarning, warnings: item.warnings || [], diagnostic: item.diagnostic, failureReports: item.failureReports });
            await record('completed', item, started, item.outputSnapshot?.size || 0);
          } else {
            const diagnostic = item.diagnostic;
            const message = error.systemDrive ? `The system drive is full. ${error.message}` : error.message;
            send('status', { id: item.id, status: item.publicationIntent ? 'Needs attention' : controller.signal.aborted ? 'Cancelled' : 'Error', error: item.publicationIntent ? item.error : message, publicationIntent: item.publicationIntent || null, diagnostic, failureReports: item.failureReports });
            await record(controller.signal.aborted ? 'cancelled' : 'failed', item, started);
            if (error.code === 'ENOSPC') {
              if (!stopped) send('queue-warning', { message: error.systemDrive
                ? 'Queue stopped because the system drive is full. Audiority keeps temporary files and its queue there. Free space on it before retrying.'
                : 'Queue stopped because the drive you are saving to is full. Free space on it or choose another output folder before retrying.' });
              stopped = true;
            }
          }
        }
      };
      try {
        while (!stopped && !controller.signal.aborted) {
          const item = nextQueueItem(items, attempted);
          // A running job can change what is next, so look again after each one ends.
          if (!item && active.size) { await Promise.race(active.values()); continue; }
          // No work means completion, even if Pause was clicked during the final job.
          if (!item) break;
          // After waking, rescan: priorities may have changed while we were waiting.
          if (isQueuePaused) {
            // Pausing lets the running movies finish. Once nothing is converting, the computer may sleep.
            if (active.size) await Promise.race([queuePausePromise, ...active.values()]);
            else { allowSleep(); await queuePausePromise; stayAwake(); }
            continue;
          }
          if (active.size) {
            limit ??= await parallelLimit(preferences.parallelJobs, [outputDirectory, ...eligible.map(job => path.dirname(job.file))]);
            if (active.size >= limit || active.size && !await hasRoom(outputDirectory, [...active.keys(), item])) { if (active.size) await Promise.race(active.values()); continue; }
            // The queue may have changed during those checks.
            if (stopped || controller.signal.aborted || isQueuePaused || nextQueueItem(items, attempted) !== item) continue;
          }
          attempted.add(item.id);
          active.set(item, convertItem(item).catch(error => { failure ??= error; stopped = true; }).finally(() => active.delete(item)));
        }
      } finally { await Promise.all(active.values()); }
      if (failure) throw failure;
    } finally {
      try {
        resumeQueue();
        try {
          allowSleep();
          // One more try for totals that could not be saved while the queue ran.
          await recording;
          await retryUnsavedStats();
        } finally { await persistQueue(); }
      } finally {
        finished.cancelled = controller.signal.aborted;
        running = false; controller = null; send('running', { value: false, finished });
      }
    }
  });
  window.loadFile(page).then(restoreSavedQueue).catch(error => {
    recovered.state.items = []; recoveringIds.clear(); initializing = false;
    startupProgress({ busy: false, phase: 'Queue recovery stopped.' });
    send('queue-warning', { message: `Queue recovery stopped: ${error.message}. Your saved jobs have been retained.` });
  });
  // Attached to the window: on macOS a free-standing question would freeze the whole app.
  stopUpdates = startUpdates({ app, updater: autoUpdater, dialog: { showMessageBox: async options => {
    // In the background, the question waits until the window is open again.
    if (window.isDestroyed()) await new Promise(resolve => windowWaiters.push(resolve));
    return dialog.showMessageBox(window, options);
  } }, shell,
    onState: state => send('app-update', { state }),
    rollbackInstall: () => {
      queueQuitPending = false; queueQuitReady = false;
      watchStopping = false; clearInterval(watchTimer);
      scheduleWatchFolder();
    },
    isBusy,
    prepareInstall: async () => {
      if (isBusy()) return false;
      queueQuitPending = true;
      watchStopping = true; clearInterval(watchTimer);
      try { await persistQueue(true); await queuePersistence.idle(); }
      catch (error) {
        queueQuitPending = false; watchStopping = false;
        scheduleWatchFolder();
        throw error;
      }
      queueQuitReady = true;
      return true;
    }
  });
  scheduleWatchFolder();
});
let queueQuitReady = false, queueQuitPending = false;
app.on('before-quit', event => {
  if (queueQuitReady) return;
  event.preventDefault();
  if (queueQuitPending) return;
  if (running || importing || sampleController) {
    const choice = dialog.showMessageBoxSync({ title: 'Audiority', type: 'question', buttons: ['Keep working', 'Cancel and quit'], defaultId: 0, cancelId: 0, message: 'Work is in progress. Cancel and quit?', detail: 'The queue will be saved. Interrupted conversions restart from the beginning.' });
    if (choice !== 1) return;
  }
  queueQuitPending = true;
  watchStopping = true; clearInterval(watchTimer);
  cancelQueue(); importController?.abort();
  sampleController?.abort(); profileController?.abort(); previewController?.abort();
  if (typeof startupController !== 'undefined') startupController.abort();
  (async () => {
    while ((typeof initializing !== 'undefined' && initializing) || running || importing || profileBusy || appStateBusy || appearanceBusy || previewJobs.size) await new Promise(resolve => setTimeout(resolve, 50));
    try {
      // queueWrites handles errors for autosaves; force a new save that rejects.
      await persistQueue(true);
      stopUpdates();
      if (typeof windowsRuntime !== 'undefined') await windowsRuntime?.flush?.();
      queueQuitReady = true;
      app.quit();
    } catch (error) {
      queueQuitPending = false;
      watchStopping = false;
      scheduleWatchFolder();
      dialog.showMessageBoxSync({ title: 'Audiority', type: 'error', message: 'Queue Save Failed', detail: 'Could not save your queue before quitting! Check your disk space or permissions.\n\nError: ' + error.message });
    }
  })();
});
app.on('window-all-closed', () => { if (!background?.active) app.quit(); });
