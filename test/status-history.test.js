// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const appState = require('../src/app-state');
const { statsDefaults, validateStats, preferencesDefaults, validatePreferences, loadState, saveState, saveQueue, loadQueue } = appState;
const { nextQueueItem } = require('../src/queue-priority');
const { WatchFolder, validateMemory } = require('../src/watch-folder');
const { sourceIdentity } = require('../src/source-safety');

const main = fsSync.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
const between = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `missing source between ${from} and ${to}`);
  return source.slice(start, end);
};
const load = (context, from, to) => vm.runInContext(between(main, from, to), context);
const exists = file => fs.access(file).then(() => true, () => false);

async function temporary(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-status-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
const job = (root, id) => ({ id, file: path.join(root, `${id}.mkv`), name: `${id}.mkv`, size: 1000, duration: 60, status: 'Ready',
  plan: { needsConversion: true, warnings: [], tracks: [{ index: 0, action: 'encode', sourceCodec: 'flac', codec: 'dca' }] } });
const published = async (item, options, root) => {
  const output = path.join(root, `${item.id}.out.mkv`);
  await fs.writeFile(output, 'converted');
  const outputSnapshot = await sourceIdentity(output);
  await options.onPublished({ output, outputSnapshot });
  return { output, outputSnapshot, outputBytes: 9, warnings: [] };
};

// The queue runner from main.js, with real statistics saved in a folder of its own.
async function runner(t, { root, ids = ['one'], convert = published, preferences = {}, failStats = 0, recover = async () => [] } = {}) {
  root ??= await temporary(t);
  const items = new Map(ids.map(id => [id, job(root, id)]));
  const events = [], blockers = [], handlers = {};
  let failures = failStats;
  const context = vm.createContext({ items, running: false, importing: false, profileBusy: false, appStateBusy: false, initializing: false,
    settings: {}, outputDirectory: root, preferences: { ...preferencesDefaults(), preventSleep: false, statsEnabled: true, ...preferences },
    library: { profiles: [] }, stats: (await loadState(root, 'statistics.json', statsDefaults, validateStats)).state, statsWarning: '',
    app: { getPath: () => root }, validateStats, recordJob: appState.recordJob, latestJob: appState.latestJob, confirmJob: appState.confirmJob,
    saveState: async (...args) => { if (args[1] === 'statistics.json' && failures-- > 0) throw new Error('drive not ready'); return saveState(...args); },
    fs, path, AbortController, performance, nextQueueItem, parallelLimit: async () => 1, hasRoom: async () => true,
    outputState: async file => await exists(file) ? 'valid' : 'unavailable', reconcileTemporary: async () => {}, captureFailure() {},
    failureMetadata: () => ({}), recoverPublicationIntents: recover, trashOriginal: async () => [], finishedSummary: require('../src/finished-summary').finishedSummary,
    powerSaveBlocker: { start: () => { blockers.push('awake'); return blockers.length; }, stop: () => blockers.push('sleep') },
    handle: (name, handler) => { handlers[name] = handler; }, persistQueue: async () => {}, sendWarnings() {}, publishItem() {},
    send: (type, data) => { events.push({ type, ...data }); // As in main.js, a status message never replaces the saved publication intent.
      const { publicationIntent: _intent, ...change } = data;
      if (type === 'status') Object.assign(items.get(data.id), change); },
    engine: { convert: (item, _directory, options) => convert(item, options, root) } });
  load(context, 'let isQueuePaused', 'let importController');
  if (main.includes('const UNSAVED_STATS')) load(context, 'const UNSAVED_STATS', '// The page has one line for these');
  load(context, "handle('start',", '  window.loadFile(page)');
  return { root, items, events, blockers, context, start: handlers.start,
    pause: () => vm.runInContext('pauseQueue()', context), resume: () => vm.runInContext('resumeQueue()', context),
    saved: async () => (await loadState(root, 'statistics.json', statsDefaults, validateStats)).state };
}

// The next launch: what startup does with the saved queue and history.
async function relaunch(t, previous) {
  await saveQueue(previous.root, previous.items);
  const next = await runner(t, { root: previous.root, ids: [] });
  const recovered = await loadQueue(previous.root, preferencesDefaults());
  Object.assign(next.context, { recovered, recoveryWarnings: [], recoveringIds: new Set(), startupState: { completed: 0 }, initializing: true,
    startupController: new AbortController(), cleanupInterrupted: async () => [], startupProgress() {}, validOutput: async () => true });
  load(next.context, '  async function restoreSavedQueue()', '  // Isolation keeps preload');
  await next.context.restoreSavedQueue();
  return next;
}
const counted = stats => ({ completed: stats.totals.completed, failed: stats.totals.failed, records: stats.recent.map(entry => entry.status) });

// The output drive disappears just after publication, so the job is counted as failed.
const unplugged = async (item, options, root) => {
  const result = await published(item, options, root);
  await fs.rename(result.output, `${result.output}.away`);
  return result;
};
const reconnect = f => fs.rename(path.join(f.root, 'one.out.mkv.away'), path.join(f.root, 'one.out.mkv'));

test('a conversion confirmed by Recheck outputs corrects its own record', async t => {
  const f = await runner(t, { convert: unplugged });
  await f.start();
  assert.deepEqual(counted(await f.saved()), { completed: 0, failed: 1, records: ['failed'] });
  const { id } = (await f.saved()).recent[0];
  await reconnect(f);
  await f.start();
  const stats = await f.saved();
  assert.deepEqual(counted(stats), { completed: 1, failed: 0, records: ['completed'] });
  assert.equal(stats.recent[0].id, id);
  assert.deepEqual([stats.totals.sourceBytes, stats.totals.outputBytes, stats.totals.mediaSeconds, stats.totals.encoded], [1000, 9, 60, 1]);
  assert.deepEqual(stats.codecs, { 'flac → dts': 1 });
  assert.equal(stats.profiles['Unnamed profile'].completed, 1);
  assert.equal(stats.profiles['Unnamed profile'].failed, 0);
});

test('a conversion confirmed at the next launch corrects its record once', async t => {
  const f = await runner(t, { convert: unplugged });
  await f.start();
  await reconnect(f);
  const next = await relaunch(t, f);
  assert.equal(next.items.get('one').status, 'Complete');
  const stats = await next.saved();
  assert.deepEqual(counted(stats), { completed: 1, failed: 0, records: ['completed'] });
  assert.deepEqual([stats.totals.sourceBytes, stats.totals.outputBytes], [1000, 9]);
  const again = await relaunch(t, next);
  assert.deepEqual(await again.saved(), stats);
});

test('a publication that could not be confirmed is corrected when it is', async t => {
  let found = false;
  const destination = root => path.join(root, 'one.out.mkv');
  const f = await runner(t, {
    convert: async (_item, options, root) => { await options.onPublicationIntent({ destination: destination(root) }); throw new Error('drive gone'); },
    recover: async list => { for (const item of list) if (found && item.publicationIntent) { item.output = item.publicationIntent.destination; item.outputSnapshot = await sourceIdentity(item.output); item.status = 'Complete'; delete item.publicationIntent; } return []; }
  });
  await f.start();
  assert.deepEqual(counted(await f.saved()), { completed: 0, failed: 1, records: ['failed'] });
  found = true;
  await fs.writeFile(destination(f.root), 'converted');
  await f.start();
  assert.deepEqual(counted(await f.saved()), { completed: 1, failed: 0, records: ['completed'] });
});

test('a record that failed before a successful retry stays failed', async t => {
  let attempt = 0;
  const f = await runner(t, { convert: async (item, options, root) => { if (++attempt === 1) throw new Error('bad file'); return published(item, options, root); } });
  await f.start(); await f.start();
  const next = await relaunch(t, f);
  assert.deepEqual(counted(await next.saved()), { completed: 1, failed: 1, records: ['completed', 'failed'] });
});

test('a statistics save that fails is written by the next one, once', async t => {
  const f = await runner(t, { ids: ['one', 'two'], failStats: 1 });
  await f.start();
  assert.deepEqual(counted(await f.saved()), { completed: 2, failed: 0, records: ['completed', 'completed'] });
  assert.equal(f.context.statsWarning, '');
  const next = await relaunch(t, f);
  assert.equal((await next.saved()).totals.completed, 2);
});

test('the only job of a run gets one more try at the end of it', async t => {
  const f = await runner(t, { failStats: 1 });
  await f.start();
  assert.equal((await f.saved()).totals.completed, 1);
  assert.equal(f.context.statsWarning, '');
  const stuck = await runner(t, { failStats: 9 });
  await stuck.start();
  assert.match(stuck.context.statsWarning, /Statistics could not be saved: drive not ready/);
});

test('a paused queue with nothing converting lets the computer sleep', async t => {
  let f, whileConverting;
  f = await runner(t, { ids: ['one', 'two'], preferences: { preventSleep: true }, convert: async (item, options, root) => {
    if (item.id === 'one') { f.pause(); whileConverting = [...f.blockers]; }
    return published(item, options, root);
  } });
  const run = f.start();
  while (f.items.get('one').status !== 'Complete') await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(whileConverting, ['awake']);
  assert.deepEqual(f.blockers, ['awake', 'sleep']);
  f.resume();
  await run;
  assert.deepEqual(f.blockers, ['awake', 'sleep', 'awake', 'sleep']);
});

test('a full drive is named: the one being saved to, or the system drive', async t => {
  for (const [systemDrive, expected] of [[false, /the drive you are saving to is full/], [true, /the system drive is full/]]) {
    const f = await runner(t, { convert: async () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC', systemDrive }); } });
    await f.start();
    assert.match(f.events.find(event => event.type === 'queue-warning').message, expected);
    assert.equal(/system drive/.test(f.items.get('one').error), systemDrive);
  }
});

test('running out of room for temporary files is marked as the system drive', async t => {
  t.mock.method(fs, 'mkdtemp', async () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); });
  const { verificationTimelines } = require('../src/verification-timelines');
  await assert.rejects(verificationTimelines(), { systemDrive: true });
  const { prepareArtwork } = require('../src/artwork');
  await assert.rejects(prepareArtwork({ probe: { streams: [{ index: 1, codec_type: 'video', codec_name: 'png', disposition: { attached_pic: 1 } }] }, plan: {} }, {}), { systemDrive: true });
});

test('a correction that fails stops neither a recheck nor startup, nor hides a queue save error', async t => {
  const broken = () => { throw new Error('unexpected history'); };
  const f = await runner(t, { convert: unplugged });
  await f.start();
  await reconnect(f);
  f.context.confirmJob = broken;
  await f.start();
  assert.equal(f.items.get('one').status, 'Complete');
  assert.match(f.context.statsWarning, /Statistics could not be corrected: unexpected history/);

  // Totals still waiting to be saved keep their own warning, which is what brings the retry.
  f.context.statsWarning = 'Statistics could not be saved: disk busy.';
  await f.context.correctConfirmedJobs();
  assert.match(f.context.statsWarning, /^Statistics could not be saved:/);

  const next = await runner(t, { root: f.root, ids: [] });
  next.context.confirmJob = broken;
  await saveQueue(f.root, f.items);
  const recovered = await loadQueue(f.root, preferencesDefaults());
  Object.assign(next.context, { recovered, recoveryWarnings: [], recoveringIds: new Set(), startupState: { completed: 0 }, initializing: true,
    startupController: new AbortController(), cleanupInterrupted: async () => [], startupProgress() {}, validOutput: async () => true });
  load(next.context, '  async function restoreSavedQueue()', '  // Isolation keeps preload');
  await next.context.restoreSavedQueue();
  assert.equal(next.context.initializing, false);
  assert.match(next.context.statsWarning, /could not be corrected/);

  const stuck = await runner(t, { convert: unplugged });
  await stuck.start();
  await reconnect(stuck);
  stuck.context.confirmJob = broken;
  stuck.context.persistQueue = async () => { throw new Error('queue drive gone'); };
  await assert.rejects(stuck.start(), /queue drive gone/);
});

test('a full system drive is still recognised when the queue backup cannot be written', async t => {
  const root = await temporary(t);
  await saveQueue(root, new Map());
  const write = fs.writeFile;
  t.mock.method(fs, 'writeFile', async (file, ...rest) => {
    if (String(file).endsWith('.bak')) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    return write(file, ...rest);
  });
  await assert.rejects(saveQueue(root, new Map()), { code: 'ENOSPC', systemDrive: true, message: /backup failed/ });
});

test('a job known only from the saved queue is counted with its source size', async t => {
  const f = await runner(t, { convert: unplugged });
  await f.start();
  await reconnect(f);
  await fs.writeFile(f.items.get('one').file, 'original');
  delete f.items.get('one').finished;
  const next = await relaunch(t, f);
  const stats = await next.saved();
  assert.deepEqual(counted(stats), { completed: 1, failed: 0, records: ['completed'] });
  assert.deepEqual([stats.totals.sourceBytes, stats.totals.outputBytes], [8, 9]);
});

test('a failed settings save keeps what the watch folder has already seen', async t => {
  const root = await temporary(t), watcher = new WatchFolder();
  const preferences = { ...preferencesDefaults(), watchFolder: root, watchEnabled: true };
  watcher.added.set('/seen.mkv', '1:1');
  let save;
  const context = vm.createContext({ preferences, watcher, savedWatchMemory: 'saved', running: false, importing: false, profileBusy: false, appStateBusy: false,
    outputDirectory: '', validatePreferences, app: { getPath: () => root }, handle: (_name, fn) => { save = fn; },
    saveState: async () => { throw new Error('drive not ready'); } });
  load(context, "  handle('save-app-settings'", "  handle('get-statistics'");
  await assert.rejects(save({ ...preferences, watchEnabled: false }), /drive not ready/);
  assert.equal(watcher.added.size, 1);
  assert.equal(context.savedWatchMemory, 'saved');
});

test('a damaged watch folder record is reported with the other startup warnings', async t => {
  const root = await temporary(t);
  await fs.writeFile(path.join(root, 'watch-folder.json'), '{ broken');
  const context = vm.createContext({ app: { getPath: () => root }, path, fs, loadState, preferencesDefaults, validatePreferences,
    repairPreferences: appState.repairPreferences, statsDefaults, validateStats, saveState, validateMemory, watcher: new WatchFolder(),
    engine: { setPreferences() {}, setProfile() {} }, loadLibrary: async () => ({ library: { profiles: [] }, warning: '' }),
    loadThemes: async () => ({ state: {}, warning: '' }), loadQueue: async () => ({ state: { items: [] }, warning: '' }),
    recoverPublicationIntents: async () => [], cleanupOrphanedTempFiles: async () => {}, resolveProfile() {},
    preferences: {}, stats: {}, preferencesWarning: '', statsWarning: '', settingsWarning: '', appearanceWarning: '', outputDirectory: '' });
  const block = between(main, '  const loadedPreferences = await loadState', '  // Keep every saved record in memory');
  const warnings = await vm.runInContext(`(async () => {\n${block}\nreturn recoveryWarnings; })()`, context);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /watch folder record could not be read/);
});

const renderer = fsSync.readFileSync(path.join(__dirname, '../src/ui/renderer.js'), 'utf8');
test('a later warning is added to the one showing, and each shows once', () => {
  const message = { textContent: '' };
  let receive;
  const context = vm.createContext({ $: () => message, render() {}, scheduleRender() {}, api: { onUpdate: fn => { receive = fn; } } });
  vm.runInContext(between(renderer, 'api.onUpdate(update => {', '\n});') + '\n});', context);
  receive({ type: 'queue-warning', message: 'Your saved settings could not be read.' });
  receive({ type: 'queue-warning', message: 'Watch folder: not found.' });
  receive({ type: 'queue-warning', message: 'Watch folder: not found.' });
  assert.equal(message.textContent, 'Your saved settings could not be read.\nWatch folder: not found.');
  // Each failed save names a different temporary file.
  for (const name of ['a1', 'b2', 'c3']) receive({ type: 'queue-warning', message: `Queue could not be saved: no space, open '${name}.tmp'` });
  receive({ type: 'queue-warning', message: 'Watch folder: drive disconnected.' });
  assert.equal(message.textContent, "Your saved settings could not be read.\nQueue could not be saved: no space, open 'c3.tmp'\nWatch folder: drive disconnected.");
});

test('a dismissed startup warning does not come back when the window is opened again', async () => {
  const onboarding = fsSync.readFileSync(path.join(__dirname, '../src/ui/onboarding.js'), 'utf8');
  const message = { textContent: '' };
  const context = vm.createContext({ $: id => id === 'message' ? message : {}, safe: action => action(), sourceNames: [],
    api: { getSetup: async () => ({ warning: 'Your profiles could not be read.', settings: {}, receivers: [] }) },
    renderProfiles() {}, refreshPreviewFiles() {}, fillDraft() {}, enterWorkspace() {} });
  const start = onboarding.indexOf('safe(async () => {\n  setupData');
  await vm.runInContext(onboarding.slice(start, onboarding.indexOf('let profileRenderSignature', start)), context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(message.textContent, '');
});
