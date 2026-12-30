// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { saveQueue, loadQueue } = require('../src/app-state');

test('closing during startup drains inspection and retains unprocessed saved jobs', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-startup-recovery-'));
  try {
    const source = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
    const saved = ['first', 'second'].map(id => ({ id, file: path.join(root, `${id}.mkv`), status: 'Ready', priority: id === 'second' ? 42 : 0 }));
    const items = new Map(saved.map(item => [item.id, { ...item, plan: { tracks: [], warnings: [], needsConversion: false } }]));
    const controller = new AbortController(); let entered, active = 0;
    const started = new Promise(resolve => { entered = resolve; });
    const context = vm.createContext({ failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, recovered: { state: { items: saved }, warning: '' }, items, startupController: controller,
      recoveringIds: new Set(saved.map(item => item.id)), startupState: { completed: 0 }, initializing: true, path,
      send() {}, sendWarnings() {}, recoveryWarnings: [], window: {}, dialog: { showMessageBox: () => assert.fail('Restoring must not ask a question that could block quitting') }, cleanupInterrupted: async () => [],
      publishItem() {}, startupProgress() {}, outputState: async () => 'invalid', validOutput: async () => false,
      persistQueue: () => assert.fail('Aborted startup must preserve, rather than rewrite, pending records'),
      engine: { inspect: async (_file, { signal }) => {
        active++; entered();
        try { await new Promise((resolve, reject) => signal.addEventListener('abort', () => setTimeout(() => reject(new Error('Cancelled')), 20), { once: true })); }
        finally { active--; }
      } }
    });
    const start = source.indexOf('  async function restoreSavedQueue()');
    vm.runInContext(source.slice(start, source.indexOf('  // Isolation keeps preload', start)), context);
    const recovery = context.restoreSavedQueue(); await started; controller.abort(); await recovery;
    assert.equal(active, 0); assert.equal(context.initializing, false);
    await saveQueue(root, items);
    const restored = (await loadQueue(root)).state.items;
    assert.deepEqual(restored.map(item => [item.id, item.status, item.priority]), [['first', 'Ready', 0], ['second', 'Ready', 42]]);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a late startup getter cannot re-disable the renderer after recovery completes', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/ui/renderer.js'), 'utf8');
  const nodes = new Map(['startup-status', 'setup', 'workspace', 'settings-page', 'statistics-page'].map(id => [id, {}]));
  const context = vm.createContext({ failureMetadata: require('../src/failure-reports').failureMetadata, reconcileTemporary: require('../src/app-state').reconcileTemporary, scheduleWatchFolder() {}, queuePersistence: { idle: async () => {} }, $: id => nodes.get(id), render() {}, startupRevision: -1, startupBusy: true });
  vm.runInContext(source.slice(source.indexOf('function renderStartupState('), source.indexOf("let firstRunnableId")), context);
  context.renderStartupState({ revision: 3, busy: false });
  context.renderStartupState({ revision: 1, busy: true, total: 2, completed: 0 });
  assert.equal(context.startupBusy, false); assert.equal(nodes.get('workspace').inert, false); assert.equal(nodes.get('startup-status').hidden, true);
});
