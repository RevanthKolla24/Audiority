// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { coreLimit, driveKind, parallelLimit, hasRoom } = require('../src/parallel');
const { backgroundStatus, createBackground } = require('../src/background');
const { nextQueueItem } = require('../src/queue-priority');
const { taskbarProgress } = require('../src/windows-runtime');
const { preferencesDefaults, validatePreferences } = require('../src/app-state');

test('the automatic number follows the processor and the slowest drive, and a chosen number wins', async () => {
  assert.deepEqual([1, 2, 4, 6, 8, 10, 24].map(coreLimit), [1, 1, 1, 2, 3, 4, 4]);
  const limit = (kinds, setting = 0) => parallelLimit(setting, Object.keys(kinds), { cores: 10, stat: async directory => ({ dev: directory }), kind: async directory => kinds[directory] });
  assert.equal(await limit({ a: 'solid', b: 'solid' }), 4); assert.equal(await limit({ a: 'solid', b: 'disk' }), 1); assert.equal(await limit({ a: 'network' }), 1);
  assert.equal(await limit({ a: 'unknown', b: 'solid' }), 2); assert.equal(await limit({ a: 'disk' }, 3), 3);
  let checks = 0; await parallelLimit(0, ['/a', '/b', '/c'], { cores: 10, stat: async () => ({ dev: 7 }), kind: async () => { checks++; return 'solid'; } }); assert.equal(checks, 1, 'each drive is checked once');
  assert.throws(() => validatePreferences({ ...preferencesDefaults(), parallelJobs: 9 }), /at once/);
});

test('drive kinds are read from the system and never throw', async () => {
  const mac = (device, plist) => driveKind('/x', { platform: 'darwin', run: async file => ({ stdout: file === '/bin/df' ? `Filesystem 512-blocks\n${device} 1 1 1 1% /x\n` : plist }) });
  assert.equal(await mac('/dev/disk3s5', '<key>SolidState</key>\n\t<true/>'), 'solid'); assert.equal(await mac('/dev/disk4s1', '<key>SolidState</key><false/>'), 'disk');
  assert.equal(await mac('//user@nas/media', ''), 'network'); assert.equal(await mac('/dev/disk4s1', ''), 'unknown');
  const windows = (directory, stdout) => driveKind(directory, { platform: 'win32', run: async () => ({ stdout }) });
  assert.equal(await windows('C:\\Movies', 'SSD\r\n'), 'solid'); assert.equal(await windows('D:\\', 'HDD'), 'disk'); assert.equal(await windows('Z:\\', 'Network'), 'network'); assert.equal(await windows('E:\\', 'Unspecified'), 'unknown');
  assert.equal(await windows('\\\\nas\\media', 'SSD'), 'network'); assert.equal(await windows('\\\\?\\C:\\Movies', 'SSD'), 'solid');
  assert.equal(await driveKind('/x', { platform: 'darwin', run: async () => { throw new Error('missing'); } }), 'unknown');
  if (['darwin', 'win32'].includes(process.platform)) assert.match(await driveKind(__dirname), /^(solid|disk|network|unknown)$/);
});

test('another movie starts only when there is room for all of them', async () => {
  const items = [{ size: 1000, duration: 5, plan: { tracks: [] } }, { size: 1000, duration: 5, plan: { tracks: [] } }], need = 2 * (1000 + 64 * 1024 * 1024);
  const room = free => hasRoom('/out', items, { statfs: async () => ({ bavail: free, bsize: 1 }) });
  assert.equal(await room(need), true); assert.equal(await room(need - 1), false);
  assert.equal(await hasRoom('/out', items, { statfs: async () => { throw new Error('offline'); } }), false);
});

function runner({ count = 5, limit = 3, room = async () => true, convert }) {
  const source = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8').replace(/\r\n/g, '\n');
  const items = new Map(Array.from({ length: count }, (_, i) => [`${i}`, { id: `${i}`, file: `/in/${i}.mkv`, status: 'Ready', plan: { needsConversion: true } }]));
  const state = { now: 0, most: 0, order: [], finished: null, saves: [] };
  let handler;
  const context = vm.createContext({ async correctConfirmedJobs() {}, async retryUnsavedStats() {}, handle: (_name, fn) => { handler = fn; }, items, nextQueueItem, path, parallelLimit: async () => limit, hasRoom: room, AbortController, performance,
    failureMetadata: () => ({}), captureFailure() {}, reconcileTemporary: async () => {}, outputState: async () => 'valid', trashOriginal: async () => [],
    running: false, importing: false, profileBusy: false, appStateBusy: false, initializing: false, isQueuePaused: false, queuePausePromise: null, resumeQueue() {}, persistQueue: async () => {},
    settings: {}, preferences: { statsEnabled: true }, outputDirectory: '/output', library: { profiles: [] }, stats: { total: 0 }, statsWarning: '', app: { getPath: () => '/state' },
    recordJob: stats => ({ total: stats.total + 1 }), saveState: async (_directory, _name, next) => { await new Promise(resolve => setTimeout(resolve, 5)); state.saves.push(next.total); return next; }, validateStats() {},
    send: (type, data) => { if (type === 'status') Object.assign(items.get(data.id), data); if (type === 'running' && data.finished) state.finished = { ...data.finished, active: state.now }; },
    engine: { convert: async (item, _directory, options) => {
      state.now++; state.most = Math.max(state.most, state.now); state.order.push(item.id);
      try { await convert(item, options); return { output: `/output/${item.id}.mkv`, outputSnapshot: { size: 1 }, warnings: [], outputBytes: 1 }; } finally { state.now--; }
    } } });
  vm.runInContext(source.slice(source.indexOf('const UNSAVED_STATS'), source.indexOf('async function retryUnsavedStats')), context);
  vm.runInContext(source.slice(source.indexOf("handle('start',"), source.indexOf('  window.loadFile(page)')), context);
  return { state, items, context, start: options => handler(options) };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('the queue fills every place, keeps its order and loses no results', async () => {
  const { state, items, start } = runner({ count: 7, convert: item => wait(item.id === '0' ? 60 : 8) }); await start();
  assert.equal(state.most, 3); assert.deepEqual(state.order, ['0', '1', '2', '3', '4', '5', '6']);
  assert.ok([...items.values()].every(item => item.status === 'Complete'));
  assert.deepEqual({ ...state.finished }, { completed: 7, failed: 0, cancelled: false, active: 0 }); assert.deepEqual(state.saves, [1, 2, 3, 4, 5, 6, 7]);
  const single = runner({ limit: 1, convert: () => wait(1) }); await single.start(); assert.equal(single.state.most, 1);
  const full = runner({ room: async () => false, convert: () => wait(1) }); await full.start(); assert.equal(full.state.most, 1); assert.equal(full.state.finished.completed, 5, 'too little room only means waiting');
});

test('cancel stops every movie, waits for all of them and starts no more', async () => {
  const run = runner({ convert: (_item, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => setTimeout(() => reject(new Error('Cancelled')), 15))) });
  const done = run.start(); await wait(30); assert.equal(run.state.now, 3);
  vm.runInContext('controller.abort()', run.context); await done;
  assert.deepEqual([...run.items.values()].map(item => item.status), ['Cancelled', 'Cancelled', 'Cancelled', 'Ready', 'Ready']); assert.equal(run.state.finished.active, 0);
});

test('one bad movie does not stop the others, and a full drive lets running movies end', async () => {
  const bad = runner({ convert: async item => { await wait(5); if (item.id === '1') throw new Error('bad file'); } }); await bad.start();
  assert.deepEqual([...bad.items.values()].map(item => item.status), ['Complete', 'Error', 'Complete', 'Complete', 'Complete']);
  const full = runner({ convert: async item => { if (item.id === '1') { await wait(5); throw Object.assign(new Error('full'), { code: 'ENOSPC' }); } await wait(25); } }); await full.start();
  assert.deepEqual([...full.items.values()].map(item => item.status), ['Complete', 'Error', 'Complete', 'Ready', 'Ready']);
});

test('pause lets running movies end and starts nothing until it is resumed', async () => {
  const run = runner({ convert: () => wait(10) }); const done = run.start(); await wait(3);
  let resume; run.context.queuePausePromise = new Promise(resolve => { resume = resolve; }); run.context.isQueuePaused = true;
  await wait(50); assert.equal(run.state.now, 0); assert.equal(run.state.order.length, 3);
  run.context.isQueuePaused = false; resume(); await done; assert.equal(run.state.finished.completed, 5);
});

test('several movies share one progress bar', () => {
  const job = progress => ({ status: 'Converting', duration: 10, progress });
  assert.deepEqual(taskbarProgress([job(.2), job(.6), { status: 'Ready' }], { running: true }), { value: .4, mode: 'normal' });
});

test('the tray shows what is happening and offers only what works', () => {
  assert.equal(backgroundStatus({ running: true, jobs: [{ status: 'Converting' }, { status: 'Verifying' }] }), 'Converting 2 movies');
  assert.equal(backgroundStatus({ running: true, paused: true, jobs: [] }), 'Paused'); assert.equal(backgroundStatus({ watching: true, jobs: [] }), 'Watching for new movies'); assert.equal(backgroundStatus({ jobs: [] }), 'Finished');
  const state = { running: true, paused: false, watching: false, jobs: [{ status: 'Converting', duration: 10, progress: .25 }] }, calls = []; let menus = 0, menu, tray;
  class Tray { constructor() { tray = this; } on() {} setContextMenu(value) { menus++; menu = value; } setToolTip(value) { this.tip = value; } setTitle(value) { this.title = value; } destroy() { calls.push('destroy'); } }
  const background = createBackground({ Tray, Menu: { buildFromTemplate: value => value }, icon: () => 'icon', state: () => state, open: () => calls.push('open'), setPaused: value => calls.push(value), quit: () => calls.push('quit'), platform: 'darwin' });
  background.refresh(); assert.equal(background.active, false); background.start(); background.start(); assert.equal(background.active, true);
  assert.equal(tray.title, ' 25%'); state.jobs[0].progress = .3; background.refresh(); assert.equal(tray.title, ' 30%'); assert.equal(menus, 1);
  menu.find(entry => /Pause/.test(entry.label)).click(); state.running = false; background.refresh(); assert.equal(tray.tip, 'Audiority: Finished'); assert.equal(tray.title, ''); assert.equal(menu.some(entry => /Pause|Resume/.test(entry.label)), false);
  menu.find(entry => /^Open/.test(entry.label)).click(); background.stop(); assert.equal(background.active, false); assert.deepEqual(calls, [true, 'open', 'destroy']);
});

test('a missing output folder is explained in plain words', async () => {
  const { resolveOutputDirectory } = require('../src/imports');
  await assert.rejects(resolveOutputDirectory(path.join(__dirname, 'no-such-folder')), error => /output folder can’t be found/.test(error.message) && error.code === 'ENOENT');
});
