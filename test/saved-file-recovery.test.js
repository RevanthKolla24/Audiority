// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { preferencesDefaults, validatePreferences, repairPreferences, loadState, saveState, saveQueue, loadQueue, statsDefaults, validateStats } = require('../src/app-state');
const { emptyLibrary, mutateLibrary, loadLibrary, saveLibrary } = require('../src/profile-library');
const { newProfileSettings } = require('../src/profiles');
const { builtins, defaults, mutateThemes, loadThemes, saveThemes } = require('../src/themes');
const { removeQueueItems } = require('../src/queue-actions');

async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-recovery-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
const edit = async (file, change) => { const value = JSON.parse(await fs.readFile(file, 'utf8')); change(value); await fs.writeFile(file, JSON.stringify(value)); };
const archives = async (root, name) => (await fs.readdir(root)).filter(file => file.startsWith(`${name}.damaged-`));

test('one bad setting resets only itself, and a broken settings file comes back from its last good copy', async t => {
  const root = await folder(t), file = path.join(root, 'app-settings.json');
  const load = () => loadState(root, 'app-settings.json', preferencesDefaults, validatePreferences, { label: 'settings', repair: repairPreferences });
  const saved = { ...preferencesDefaults(), watchEnabled: true, watchFolder: root, threads: 5, trashOriginals: true };
  await saveState(root, 'app-settings.json', saved, validatePreferences);
  await saveState(root, 'app-settings.json', { ...saved, compact: true }, validatePreferences);
  await edit(file, value => { value.outputSuffix = 'no-dot'; });
  const repaired = await load();
  assert.deepEqual(repaired.state, { ...saved, compact: true });
  assert.match(repaired.warning, /Reset to its default: output suffix\./);
  const damaged = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, damaged.slice(0, 40));
  const restored = await load();
  assert.deepEqual(restored.state, saved);
  assert.match(restored.warning, /last good copy/);
  // Saving keeps the damaged bytes, and never puts them over the good copy.
  await saveState(root, 'app-settings.json', restored.state, validatePreferences);
  assert.equal((await archives(root, 'app-settings.json')).length, 1);
  assert.deepEqual(JSON.parse(await fs.readFile(`${file}.bak`, 'utf8')), saved);
  await fs.writeFile(file, '{'); await fs.writeFile(`${file}.bak`, '{');
  const lost = await load();
  assert.deepEqual(lost.state, preferencesDefaults());
  assert.match(lost.warning, /started with the defaults/);
});

test('one bad playback profile leaves the others alone and returns from the last good copy', async t => {
  const root = await folder(t), file = path.join(root, 'playback-profiles.json');
  let library = mutateLibrary(emptyLibrary(), { type: 'save', name: 'Living room', settings: newProfileSettings() });
  const living = library.activeId;
  library = mutateLibrary(library, { type: 'save', name: 'Bedroom', settings: newProfileSettings() });
  await saveLibrary(root, library);
  library = mutateLibrary(library, { type: 'save', name: 'Office', settings: newProfileSettings() });
  await saveLibrary(root, library);
  await edit(file, value => { value.profiles[0].settings.pcmBits = 'lots'; value.profiles[2].settings = null; });
  const loaded = await loadLibrary(root);
  assert.deepEqual(loaded.library.profiles.map(profile => profile.name), ['Living room', 'Bedroom']);
  assert.equal(loaded.library.activeId, living);
  assert.match(loaded.warning, /Restored from the last good copy: “Living room”.*Left out: “Office”/);
  await saveLibrary(root, loaded.library);
  assert.equal((await archives(root, 'playback-profiles.json')).length, 1);
  assert.equal(JSON.parse(await fs.readFile(`${file}.backup`, 'utf8')).profiles.length, 2);
  await fs.writeFile(file, 'broken');
  assert.deepEqual((await loadLibrary(root)).library.profiles.map(profile => profile.name), ['Living room', 'Bedroom']);
});

test('one bad job is left out of the queue instead of emptying it', async t => {
  const root = await folder(t), file = path.join(root, 'queue.json');
  const job = id => ({ id, file: path.join(root, `${id}.mkv`), status: 'Ready' });
  await saveQueue(root, new Map(['a', 'b', 'c'].map(id => [id, job(id)])));
  await saveQueue(root, new Map(['a', 'b', 'c', 'd'].map(id => [id, job(id)])));
  await edit(file, value => { value.items[1].status = 'Unknown'; });
  const loaded = await loadQueue(root);
  assert.deepEqual(loaded.state.items.map(item => item.id), ['a', 'c', 'd']);
  assert.match(loaded.warning, /1 job was left out/);
  await fs.writeFile(file, '[');
  assert.deepEqual((await loadQueue(root)).state.items.map(item => item.id), ['a', 'b', 'c']);
});

test('a damaged appearance file keeps its good themes and no longer blocks saving', async t => {
  const root = await folder(t), file = path.join(root, 'appearance.json');
  let state = mutateThemes(defaults(), { type: 'design', design: 'glass' });
  state = mutateThemes(state, { type: 'save', theme: { ...builtins[0], version: 1, name: 'Broken' } });
  state = mutateThemes(state, { type: 'save', theme: { ...builtins[1], version: 1, name: 'Mine' } });
  await saveThemes(root, state);
  await edit(file, value => { value.custom[0].colors.text = 'url(evil)'; });
  const loaded = await loadThemes(root);
  assert.equal(loaded.state.design, 'glass');
  assert.deepEqual(loaded.state.custom.map(theme => theme.name), ['Mine']);
  assert.equal(loaded.state.activeId, state.activeId);
  assert.match(loaded.warning, /1 custom theme was left out/);
  await saveThemes(root, loaded.state);
  assert.equal((await loadThemes(root)).warning, '');
  assert.equal((await archives(root, 'appearance.json')).length, 1);
});

test('activity history comes back from its last good copy', async t => {
  const root = await folder(t), history = { ...statsDefaults(), codecs: { 'dts → ac3': 4 } };
  await saveState(root, 'statistics.json', history, validateStats);
  await saveState(root, 'statistics.json', history, validateStats);
  await fs.writeFile(path.join(root, 'statistics.json'), '');
  const loaded = await loadState(root, 'statistics.json', statsDefaults, validateStats, { label: 'activity' });
  assert.deepEqual(loaded.state, history); assert.match(loaded.warning, /activity/);
});

test('warnings raised while no window is open wait for the next one', async () => {
  const source = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  const start = source.indexOf('const waitingWarnings = [];'), sent = [];
  const context = vm.createContext({ items: new Map([['job', { id: 'job', status: 'Publishing', publicationIntent: { destination: '/out.mkv' } }]]), window: null, persistQueue() {}, failureMetadata: () => ({}), windowsRuntime: null, background: null });
  vm.runInContext(source.slice(start, source.indexOf('function handle(channel', start)), context);
  const run = code => vm.runInContext(code, context);
  run(`send('queue-warning', { message: 'Watch folder: gone' }); send('queue-warning', { message: 'Watch folder: gone' }); send('running', { value: true })`);
  assert.equal(run('waitingWarnings.join()'), 'Watch folder: gone');
  context.window = { isDestroyed: () => false, webContents: { send: (_channel, data) => sent.push(data) } };
  run(`send('queue-warning', { message: 'Second' })`);
  assert.equal(sent.length, 0);
  run('pageLoaded = true; sendWarnings(waitingWarnings.splice(0))');
  assert.equal(sent[0].message, 'Watch folder: gone\nSecond');
  // The page learns that an output is unconfirmed; the saved record itself is left as it was.
  run(`send('status', { id: 'job', status: 'Needs attention', publicationIntent: null })`);
  assert.equal(sent.at(-1).publicationIntent, null);
  assert.deepEqual({ ...context.items.get('job').publicationIntent }, { destination: '/out.mkv' });
});

test('a job whose output cannot be confirmed can be removed by choosing it, and by nothing else', async () => {
  const job = { id: 'a', status: 'Needs attention', publicationIntent: {} }, items = new Map([['a', job]]);
  for (const change of [{ status: 'Publishing' }, { output: '/out.mkv' }, { persistencePending: true }, { outputUnavailable: true }]) {
    await assert.rejects(removeQueueItems(new Map([['a', { ...job, ...change }]]), { type: 'selected', ids: ['a'] }, async () => {}), /Resolve output recovery/);
  }
  assert.deepEqual(await removeQueueItems(items, { type: 'selected', ids: ['a'] }, async () => {}), ['a']);
});
