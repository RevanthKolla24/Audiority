// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createQueueWriter, snapshotQueue } = require('../src/queue-writer');
const { saveState, validateStats, statsDefaults } = require('../src/app-state');
const { captureFailure, failureMetadata } = require('../src/failure-reports');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

test('advisory saves coalesce before cloning and required fences capture immutable ordered snapshots', async () => {
  let clones = 0, release;
  const item = { id: 'job', file: '/source.mkv', status: 'Ready', diagnostic: 'x'.repeat(20000) }, items = new Map([['job', item]]);
  const writes = [], gate = new Promise(resolve => { release = resolve; });
  const writer = createQueueWriter({ delay: 5, snapshot: () => { clones++; return snapshotQueue(items); }, write: async snapshot => { if (!writes.length) await gate; writes.push(snapshot.get('job').status); } });
  for (let i = 0; i < 1000; i++) void writer.save();
  assert.equal(clones, 0);
  await delay(15); assert.equal(clones, 1);
  item.status = 'Verifying';
  for (let i = 0; i < 1000; i++) void writer.save();
  await delay(15); assert.equal(clones, 1, 'A slow disk must not accumulate cloned advisory snapshots.');
  const fence = writer.save(true); item.status = 'Publishing';
  for (let i = 0; i < 1000; i++) void writer.save();
  release(); await fence; await delay(20); await writer.idle();
  assert.deepEqual(writes, ['Ready', 'Verifying', 'Publishing']);
  assert.equal(clones, 3);
});

test('a required save invalidates queued older advisory work without reordering later changes', async () => {
  let value = 0, release;
  const writes = [], gate = new Promise(resolve => { release = resolve; });
  const writer = createQueueWriter({ delay: 5, snapshot: () => value, write: async snapshot => { if (snapshot === 0) await gate; writes.push(snapshot); } });
  const first = writer.save(true);
  value = 1; void writer.save(); await delay(10);
  value = 2; const fence = writer.save(true);
  value = 3; void writer.save();
  release(); await first; await fence; await delay(20); await writer.idle();
  assert.deepEqual(writes, [0, 2, 3]);
});

test('failed preservation of damaged state blocks replacement and leaves the original bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-preserve-failure-'));
  const writeFile = fs.writeFile, open = fs.open;
  try {
    const file = path.join(root, 'statistics.json'), bytes = Buffer.from([0xff, 0, 123]);
    await writeFile(file, bytes);
    fs.open = async (file, ...args) => {
      if (String(file).includes('.damaged-')) throw Object.assign(new Error('Recovery archive is not writable'), { code: 'EACCES' });
      return open(file, ...args);
    };
    await assert.rejects(saveState(root, 'statistics.json', statsDefaults(), validateStats), /could not be preserved/);
    assert.deepEqual(await fs.readFile(file), bytes);
  } finally { fs.open = open; await fs.rm(root, { recursive: true, force: true }); }
});

test('failure IPC contains metadata only and legacy diagnostics remain available after a new failure', () => {
  const item = { file: '/private/movie.mkv', diagnostic: 'legacy body', plan: { tracks: [] } };
  captureFailure(item, new Error('private failure body'));
  const metadata = failureMetadata(item);
  assert.equal(item.diagnostic, 'legacy body'); assert.equal(metadata.hasDiagnostic, true);
  assert.deepEqual(Object.keys(metadata.failureReports[0]), ['id', 'at', 'stage']);
  assert.equal(JSON.stringify(metadata).includes('private failure body'), false);
});

test('initial page-load failure releases startup references and shutdown gates while retaining queue records', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const saved = { id: 'job', diagnostic: 'x'.repeat(20000) }, items = new Map([['job', saved]]);
  const states = [], warnings = [];
  const context = vm.createContext({ window: { loadFile: async () => { throw new Error('Page missing'); } }, page: '/page', restoreSavedQueue() { assert.fail('Cannot recover through a page that did not load.'); },
    recovered: { state: { items: [saved] } }, recoveringIds: new Set(['job']), initializing: true, items,
    startupProgress: value => states.push(value), send: (_type, value) => warnings.push(value) });
  const start = source.indexOf('  window.loadFile(page)');
  await vm.runInContext(source.slice(start, source.indexOf('  stopUpdates =', start)), context);
  assert.equal(context.initializing, false); assert.equal(context.recovered.state.items.length, 0);
  assert.equal(items.get('job'), saved); assert.equal(states.at(-1).busy, false); assert.match(warnings[0].message, /saved jobs have been retained/);
});

test('stdout and stderr read errors terminate and drain the subprocess', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/engine.js'), 'utf8');
  for (const pipe of ['stdout', 'stderr']) {
    const child = new EventEmitter(); let kills = 0;
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding = () => {};
    child.kill = () => { kills++; queueMicrotask(() => child.emit('close', -1)); };
    const context = vm.createContext({ spawn: () => child, watchParent() {}, Buffer, setTimeout, clearTimeout, path });
    vm.runInContext(source.slice(source.indexOf('function run('), source.indexOf('// Accepts encoder help text;')), context);
    const running = context.run('fake-tool', []);
    child[pipe].emit('error', Object.assign(new Error(`${pipe} read failed`), { code: 'EIO' }));
    await assert.rejects(running, { code: 'EIO' }); assert.equal(kills, 1);
  }
});

test('disabled watching schedules no polling and an in-flight read-only scan cannot delay quit', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  let polls = 0, cleared = 0, quit, quits = 0;
  const context = vm.createContext({ preferences: { watchEnabled: false }, watchStopping: false, watchTimer: undefined,
    clearInterval: () => cleared++, setInterval: () => { polls++; return 1; }, pollWatchFolder() {} });
  vm.runInContext(source.slice(source.indexOf('function scheduleWatchFolder('), source.indexOf('// Runs only movies the watch folder added')), context);
  context.scheduleWatchFolder(); assert.equal(polls, 0);
  context.preferences.watchEnabled = true; context.scheduleWatchFolder(); assert.equal(polls, 1);
  context.watchStopping = true; context.scheduleWatchFolder(); assert.equal(polls, 1); assert.equal(cleared, 3);
  Object.assign(context, { app: { on: (name, handler) => { if (name === 'before-quit') quit = handler; }, quit: () => quits++ },
    running: false, importing: false, watchBusy: true, profileBusy: false, appStateBusy: false, appearanceBusy: false,
    cancelQueue() {}, importController: null, persistQueue: async () => {}, stopUpdates() {} });
  Object.assign(context, { sampleController: null, previewController: null, profileController: null, previewJobs: new Set() });
  vm.runInContext(source.slice(source.indexOf('let queueQuitReady = false')), context);
  quit({ preventDefault() {} }); await new Promise(setImmediate); assert.equal(quits, 1);
});


test('legacy JSON duplicates migrate without discarding the structured report', () => {
  const item = { id: 'job', file: '/source.mkv', status: 'Error', plan: { tracks: [] } };
  const report = captureFailure(item, new Error('Original report'));
  item.diagnostic = JSON.stringify(report, null, 2);
  const restored = require('../src/app-state').validateQueue({ version: 1, items: [item] }).items[0];
  assert.equal(restored.diagnostic, undefined);
  assert.deepEqual(restored.failureReports[0], report);
  captureFailure(item, new Error('Next attempt'));
  assert.equal(item.diagnostic, undefined);
  assert.equal(item.failureReports[0].message, 'Original report');
});

test('tool discovery rejects LFS pointers with only a small header read', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-tool-header-'));
  try {
    const file = path.join(root, 'tool');
    await fs.writeFile(file, 'version https://git-lfs.github.com/spec/v1\noid sha256:test\n');
    const { executableHeader } = require('../src/tools');
    assert.equal(executableHeader(file), false);
    await fs.writeFile(file, Buffer.from('cffaedfe00000000', 'hex'));
    assert.equal(executableHeader(file), true);
    await fs.writeFile(file, 'MZ native header'); assert.equal(executableHeader(file), true);
    assert.equal(executableHeader(path.join(root, 'missing')), false);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
