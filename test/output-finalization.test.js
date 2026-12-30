// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { sourceIdentity, outputState } = require('../src/source-safety');
const { nextQueueItem } = require('../src/queue-priority');
const { captureFailure } = require('../src/failure-reports');
const { recoverPublicationIntents, fileIdentity } = require('../src/publication');
const { preferencesDefaults } = require('../src/app-state');

async function fixture(t, { save = async () => {}, state = outputState, trash = async () => {} } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-output-finalization-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source.mkv'), output = path.join(root, 'verified.mkv');
  await fs.writeFile(source, 'original source'); await fs.writeFile(output, 'verified output');
  const snapshot = await sourceIdentity(output);
  const item = { id: 'job', file: source, name: 'source.mkv', status: 'Ready', plan: { needsConversion: true, tracks: [], warnings: [] } };
  const events = [], records = [], saves = [], handlers = {};
  let trashes = 0, conversions = 0;
  const context = vm.createContext({ async correctConfirmedJobs() {}, async retryUnsavedStats() {}, finishedSummary: require('../src/finished-summary').finishedSummary,
    items: new Map([[item.id, item]]), running: false, importing: false, profileBusy: false, appStateBusy: false,
    settings: {}, outputDirectory: root, isQueuePaused: false, resumeQueue() {}, AbortController, performance,
    preferences: { ...preferencesDefaults(), preventSleep: false, statsEnabled: true, trashOriginals: true }, library: { profiles: [] }, stats: {}, statsWarning: '',
    app: { getPath: () => root }, validateStats: value => value, saveState: async (_root, _name, value) => value,
    recordJob: (value, event) => { records.push(event.status); return value; }, nextQueueItem, path: require('node:path'), parallelLimit: async () => 1, hasRoom: async () => true, outputState: state,
    reconcileTemporary: async () => {}, captureFailure, recoverPublicationIntents,
    handle: (name, handler) => { handlers[name] = handler; },
    persistQueue: async required => { await save(required, item, saves); saves.push(structuredClone(item)); },
    sendWarnings() {}, send: (type, data) => { events.push({ type, ...structuredClone(data) }); if (type === 'status') Object.assign(context.items.get(data.id), data); },
    trashOriginal: async () => { trashes++; await trash(output); return []; },
    engine: { convert: async (_item, _directory, options) => {
      conversions++; await options.onPublished({ output, outputSnapshot: snapshot });
      return { output, outputSnapshot: snapshot, outputBytes: snapshot.size, warnings: [] };
    } }
  });
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  vm.runInContext(main.slice(main.indexOf('const UNSAVED_STATS'), main.indexOf('async function retryUnsavedStats')), context);
  vm.runInContext(main.slice(main.indexOf("handle('start',"), main.indexOf('  window.loadFile(page)')), context);
  return { root, source, output, snapshot, item, context, events, records, saves, start: handlers.start,
    get trashes() { return trashes; }, get conversions() { return conversions; } };
}

for (const fence of ['final save', 'failed final save', 'failed publication save']) test(`changed output during ${fence} cannot become Complete or trigger Auto-Trash`, async t => {
  let changed = false;
  const f = await fixture(t, { save: async (required, item) => {
    if (!required || changed || !item.output || !!item.publicationPending !== fence.includes('publication')) return;
    changed = true; await fs.writeFile(item.output, 'replacement');
    if (fence.startsWith('failed')) throw Object.assign(new Error('disk error'), { code: 'EIO' });
  } });
  await f.start();
  assert.equal(changed, true); assert.equal(f.item.status, 'Needs attention');
  assert.equal(f.item.outputChanged, true); assert.equal(f.item.outputUnavailable, true);
  assert.equal(f.item.persistencePending, false); assert.equal(f.item.output, f.output);
  assert.deepEqual(f.item.outputSnapshot, f.snapshot);
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
  assert.deepEqual(f.records, ['failed']); assert.equal(f.trashes, 0);
  assert.equal(await fs.readFile(f.source, 'utf8'), 'original source');
  assert.ok(f.saves.some(saved => saved.status === 'Needs attention'));
});

test('completion checks the output again after asynchronous Trash work', async t => {
  const f = await fixture(t, { trash: output => fs.writeFile(output, 'changed during source move') });
  await f.start();
  assert.equal(f.trashes, 1); assert.equal(f.item.status, 'Needs attention');
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
  assert.deepEqual(f.records, ['failed']);
});

test('inaccessible storage retains the reference and excludes completion and Auto-Trash', async t => {
  let offline = false;
  const f = await fixture(t, { state: async (...args) => offline ? 'unavailable' : outputState(...args),
    save: async (required, item) => { if (required && item.output && !item.publicationPending) offline = true; } });
  await f.start();
  assert.equal(f.item.status, 'Needs attention'); assert.equal(f.item.outputChanged, false);
  assert.equal(f.item.outputUnavailable, true); assert.equal(f.item.output, f.output);
  assert.deepEqual(f.item.outputSnapshot, f.snapshot); assert.equal(f.trashes, 0);
  assert.deepEqual(f.records, ['failed']);
});

test('valid media remains Complete with a pending-save warning when only persistence fails', async t => {
  const f = await fixture(t, { save: async (required, item) => {
    if (required && item.output && !item.publicationPending) throw new Error('disk full');
  } });
  await f.start();
  assert.equal(f.item.status, 'Complete'); assert.equal(f.item.persistencePending, true);
  assert.match(f.item.persistenceWarning, /queue recovery could not be saved/);
  assert.deepEqual(f.records, ['completed']); assert.equal(f.trashes, 0);
});

for (const fail of [false, true]) test(`deleted output stays Needs attention on retry even when recovery save ${fail ? 'fails' : 'succeeds'}`, async t => {
  const f = await fixture(t, { save: async () => { if (fail) throw new Error('disk full'); } });
  Object.assign(f.item, { output: f.output, outputSnapshot: f.snapshot, status: 'Complete', persistencePending: true });
  await fs.unlink(f.output);
  if (fail) await assert.rejects(f.start(), /disk full/); else await f.start();
  assert.equal(f.item.status, 'Needs attention'); assert.equal(f.item.outputChanged, true);
  assert.equal(f.item.persistencePending, false); assert.equal(f.item.output, f.output);
  assert.equal(f.conversions, 0); assert.equal(f.trashes, 0); assert.deepEqual(f.records, []);
  assert.equal(f.context.appStateBusy, false);
});

for (const retry of ['save', 'recheck']) test(`${retry} revalidates after persistence and keeps safer state if its corrective save fails`, async t => {
  let writes = 0;
  const f = await fixture(t, { save: async required => {
    if (!required) return;
    if (++writes === 1) await fs.writeFile(f.output, 'changed during retry');
    else throw new Error('recovery save blocked');
  } });
  Object.assign(f.item, { output: f.output, outputSnapshot: f.snapshot, status: retry === 'save' ? 'Complete' : 'Needs attention',
    persistencePending: retry === 'save', outputUnavailable: retry === 'recheck' });
  await assert.rejects(f.start(), /recovery save blocked/);
  assert.equal(writes, 2); assert.equal(f.item.status, 'Needs attention');
  assert.equal(f.item.outputChanged, true); assert.equal(f.item.outputUnavailable, true);
  assert.equal(f.item.persistencePending, false); assert.match(f.item.persistenceWarning, /could not be saved/);
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
  assert.deepEqual(f.records, []); assert.equal(f.trashes, 0);
});

test('recovered publication is revalidated after its save before Complete is announced', async t => {
  let changed = false;
  const f = await fixture(t, { save: async required => {
    if (required && !changed) { changed = true; await fs.writeFile(f.output, 'changed during publication recovery'); }
  } });
  f.item.status = 'Needs attention';
  f.item.publicationIntent = { temporaryOutput: path.join(f.root, 'old.partial.mkv'), destination: f.output, identity: f.snapshot, fileId: await fileIdentity(f.output) };
  await f.start();
  assert.equal(changed, true); assert.equal(f.item.status, 'Needs attention');
  assert.equal(f.item.outputChanged, true); assert.equal(f.item.output, f.output);
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
  assert.equal(f.trashes, 0); assert.equal(f.conversions, 0); assert.deepEqual(f.records, []);
});

test('correcting one recovered output cannot hide a second output changing during that correction save', async t => {
  let writes = 0;
  const f = await fixture(t, { save: async required => {
    if (!required) return;
    if (++writes === 1) await fs.writeFile(f.output, 'first output changed');
    if (writes === 2) await fs.writeFile(secondOutput, 'second output changed');
  } });
  const secondOutput = path.join(f.root, 'second.mkv'); await fs.writeFile(secondOutput, 'second verified output');
  const second = { ...structuredClone(f.item), id: 'second', output: secondOutput, outputSnapshot: await sourceIdentity(secondOutput), status: 'Complete', persistencePending: true };
  Object.assign(f.item, { output: f.output, outputSnapshot: f.snapshot, status: 'Complete', persistencePending: true });
  f.context.items.set(second.id, second);
  await f.start();
  assert.equal(f.item.status, 'Needs attention'); assert.equal(second.status, 'Needs attention');
  assert.equal(second.outputChanged, true); assert.equal(writes, 3);
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
});

test('the production engine plus main runner rejects a replacement during the final successful save', { timeout: 60000 }, async t => {
  const { Engine, run } = require('../src/engine');
  const { toolPaths } = require('../src/tools');
  const { defaultSettings, resolveProfile } = require('../src/profiles');
  let changed = false;
  const f = await fixture(t, { save: async (required, item) => {
    if (required && item.output && !item.publicationPending && !changed) {
      changed = true; await fs.writeFile(item.output, 'replacement after real conversion');
    }
  } });
  const source = path.join(f.root, 'real.flac'), engine = new Engine(toolPaths());
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=0.8', '-c:a', 'flac', source]);
  engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, conversionMode: 'manual', allowed: ['ac3'] }));
  Object.assign(f.item, await engine.inspect(source)); f.context.engine = engine;
  const original = await fs.readFile(source);
  await f.start();
  assert.equal(changed, true); assert.equal(f.item.status, 'Needs attention');
  assert.equal(await outputState(f.item.output, f.item.outputSnapshot), 'invalid');
  assert.equal(f.trashes, 0); assert.deepEqual(f.records, ['failed']);
  assert.equal(f.events.some(event => event.status === 'Complete'), false);
  assert.deepEqual(await fs.readFile(source), original);
});
