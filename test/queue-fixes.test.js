// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { captureFailure } = require('../src/failure-reports');
const { inspectInOrder, saveQueue, loadQueue } = require('../src/app-state');
const { audioOutputPreview } = require('../src/audio-output-map');
const { removeQueueItems } = require('../src/queue-actions');
const { createQueueWriter, snapshotQueue } = require('../src/queue-writer');

test('failed imports persist, can be removed, and retry inspection with the same ID without starting conversion', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-import-retry-'));
  try {
    const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
    const source = path.join(root, 'unreadable.mkv'), items = new Map(), events = [], handlers = {};
    let fail = true, conversions = 0, replans = 0;
    const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, queueQuitPending: false, running: false, importing: false, profileBusy: false, appStateBusy: false,
      settings: {}, items, outputDirectory: root, preferences: { outputSuffix: '.audiority', inspectionConcurrency: 2 },
      AbortController, process, path, crypto: require('node:crypto'), captureFailure, inspectInOrder, audioOutputPreview,
      discoverMedia: async function* () { yield { file: source, relativeDirectory: '', sidecars: [], warnings: [] }; },
      engine: { replan: item => { replans++; return item; }, inspect: async () => {
        if (fail) throw new Error('Probe failed');
        return { file: source, name: 'unreadable.mkv', probe: { streams: [] }, plan: { tracks: [], warnings: [], needsConversion: true } };
      }, convert: async () => { conversions++; } },
      send: (type, data) => events.push({ type, ...data }), persistQueue: () => saveQueue(root, items), handle: (name, handler) => { handlers[name] = handler; }
    });
    vm.runInContext(main.slice(main.indexOf('async function addFiles('), main.indexOf('app.whenReady()')), context);
    vm.runInContext(main.slice(main.indexOf("  handle('retry-inspection',"), main.indexOf("  handle('pick-watch-folder',")), context);
    await context.addFiles([source]);
    assert.equal(items.size, 1);
    const [id, failed] = [...items][0];
    assert.equal(failed.inspectionFailed, true); assert.equal(failed.plan.needsConversion, false);
    assert.equal((await loadQueue(root)).state.items[0].failureReports[0].stage, 'Inspection');
    await removeQueueItems(items, { type: 'selected', ids: [id] }, () => saveQueue(root, items));
    assert.equal(items.size, 0);
    items.set(id, failed);
    await handlers['retry-inspection'](id);
    assert.equal(failed.failureReports.length, 2); assert.equal(failed.inspectionFailed, true);
    fail = false;
    await handlers['retry-inspection'](id);
    assert.equal(items.size, 1); assert.equal(items.get(id), failed);
    assert.equal(failed.status, 'Ready'); assert.equal(failed.inspectionFailed, false);
    assert.equal(failed.failureReports.length, 2); assert.equal(conversions, 0); assert.equal(replans, 1);
    assert.equal(context.importing, false);
    assert.equal((await loadQueue(root)).state.items[0].status, 'Ready');
    assert.ok(events.some(event => event.type === 'item' && event.item.inspectionFailed));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('pending jobs can be prioritized while conversion runs; uninspected and publication-recovery jobs are not runnable', async () => {
  const renderer = await fs.readFile(path.join(__dirname, '../src/ui/renderer.js'), 'utf8');
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const button = {};
  vm.runInNewContext(renderer.split('\n').find(line => line.includes('prioritize.disabled = importing')), { prioritize: button, running: true, importing: false, recoveryBusy: false, priorityRequestPending: false });
  assert.equal(button.disabled, false);
  const pending = { id: 'pending', status: 'Ready', plan: { needsConversion: true } };
  let handler;
  const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, items: new Map([[pending.id, pending]]), running: true, importing: false, profileBusy: false, appStateBusy: false, handle: (_name, fn) => { handler = fn; }, publishItem() {}, send() {}, persistQueue: async () => {} });
  vm.runInContext(main.slice(main.indexOf("  handle('prioritize-item',"), main.indexOf("  handle('reveal',")), context);
  await handler(pending.id); assert.ok(pending.priority > 0);
  vm.runInContext(renderer.slice(renderer.indexOf('function isRunnable('), renderer.indexOf('function audioPlanSummary(')), context);
  assert.equal(context.isRunnable({ status: 'Error', needsConversion: true, inspectionFailed: true }), false);
  assert.equal(context.isRunnable({ status: 'Error', needsConversion: true, publicationIntent: {} }), false);
});

test('rapid priority requests retain only one required snapshot while Pause and Cancel remain available', async () => {
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const items = new Map(Array.from({ length: 200 }, (_, index) => [`job${index}`, { id: `job${index}`, status: 'Ready', plan: { needsConversion: true }, diagnostic: 'x'.repeat(20000) }]));
  let release, clones = 0, writes = 0;
  const gate = new Promise(resolve => { release = resolve; }), handlers = {}, events = [], controller = new AbortController();
  const writer = createQueueWriter({ snapshot: () => { clones++; return snapshotQueue(items); }, write: async () => { await gate; writes++; } });
  const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), items, running: true, importing: false, profileBusy: false, appStateBusy: false,
    isQueuePaused: false, controller, publishItem() {}, send: (type, data) => events.push({ type, ...data }),
    handle: (name, fn) => { handlers[name] = fn; }, persistQueue: required => writer.save(required) });
  vm.runInContext(main.slice(main.indexOf('function resumeQueue('), main.indexOf('let importController')), context);
  vm.runInContext("handle('cancel', cancelQueue);", context);
  vm.runInContext(main.slice(main.indexOf("  handle('pause',"), main.indexOf("  handle('reveal',")), context);
  const first = handlers['prioritize-item']('job0');
  assert.equal(context.appStateBusy, true);
  const overlaps = await Promise.allSettled(Array.from({ length: 20 }, (_, index) => handlers['prioritize-item'](`job${index + 1}`)));
  assert.equal(overlaps.filter(result => result.status === 'rejected').length, 20);
  assert.equal(clones, 1); assert.equal(writes, 0);
  assert.equal(handlers.pause(), true); assert.equal(context.isQueuePaused, true);
  handlers.cancel(); assert.equal(controller.signal.aborted, true); assert.equal(context.isQueuePaused, false);
  release(); const priority = await first; await writer.idle();
  assert.equal(priority, items.get('job0').priority); assert.equal(writes, 1); assert.equal(clones, 1);
  assert.equal(context.appStateBusy, false);
  assert.deepEqual(events.filter(event => event.type === 'recovery-busy').map(event => event.value), [true, false]);
});

for (const previous of [undefined, 41]) test(`failed priority save restores ${previous === undefined ? 'an absent' : 'the existing'} priority and coalesces a correction`, async () => {
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const item = { id: 'job', status: 'Ready', plan: { needsConversion: true }, ...(previous === undefined ? {} : { priority: previous }) };
  const items = new Map([[item.id, item]]), persisted = [], published = [], handlers = {};
  const writer = createQueueWriter({ delay: 1, snapshot: () => snapshotQueue(items), write: async snapshot => {
    persisted.push(snapshot.get('job').priority); if (persisted.length === 1) throw new Error('Save failed');
  } });
  const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), items, importing: false, profileBusy: false, appStateBusy: false,
    publishItem: value => published.push(value.priority), send() {}, persistQueue: required => writer.save(required),
    handle: (name, fn) => { handlers[name] = fn; } });
  vm.runInContext(main.slice(main.indexOf("  handle('prioritize-item',"), main.indexOf("  handle('reveal',")), context);
  await assert.rejects(handlers['prioritize-item']('job'), /Save failed/);
  assert.equal(item.priority, previous); assert.equal(Object.hasOwn(item, 'priority'), previous !== undefined);
  assert.equal(context.appStateBusy, false);
  await new Promise(resolve => setTimeout(resolve, 10)); await writer.idle();
  assert.equal(persisted.length, 2); assert.equal(persisted[1], previous); assert.equal(published.at(-1), previous);
});

test('priority buttons stay disabled across rerenders until the IPC request settles', async () => {
  const renderer = await fs.readFile(path.join(__dirname, '../src/ui/renderer.js'), 'utf8');
  let release, requests = 0;
  const gate = new Promise(resolve => { release = resolve; });
  const item = { id: 'job', name: 'movie' }, target = { append(button) { button.parentNode = this; } };
  let button;
  const card = { querySelector: selector => selector === '.prioritize-item' ? button : target };
  const context = vm.createContext({ require: name => require(name.replace("./", "../src/")), item, card, runnableCount: 2, firstRunnableId: 'other', priorityRequestPending: false,
    importing: false, recoveryBusy: false, isRunnable: () => true, safe: fn => fn(),
    element: () => button = { setAttribute() {}, addEventListener(_type, fn) { this.click = fn; } },
    render: () => context.patchPriority(card, item), api: { prioritizeItem: async () => { requests++; await gate; } } });
  const start = renderer.indexOf("  let prioritize = card.querySelector('.prioritize-item');");
  vm.runInContext(`function patchPriority(card, item) { ${renderer.slice(start, renderer.indexOf("  let progress = card.querySelector", start))} }`, context);
  context.patchPriority(card, item); const clicking = button.click();
  assert.equal(requests, 1); assert.equal(button.disabled, true);
  context.patchPriority(card, item); await button.click();
  assert.equal(button.disabled, true); assert.equal(requests, 1);
  release(); await clicking;
  assert.equal(button.disabled, false); assert.equal(context.priorityRequestPending, false);
});
