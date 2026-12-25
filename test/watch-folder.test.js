const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { WatchFolder, validateMemory } = require('../src/watch-folder');
const { preferencesDefaults, validatePreferences } = require('../src/app-state');

test('watch preferences default off and validate paths and boolean types', () => {
  assert.equal(preferencesDefaults().watchEnabled, false);
  assert.equal(preferencesDefaults().watchFolder, '');
  for (const extra of [{ watchEnabled: 'true' }, { watchFolder: '../relative' }, { watchEnabled: true }]) {
    assert.throws(() => validatePreferences({ ...preferencesDefaults(), ...extra }));
  }
  assert.equal(validatePreferences({ ...preferencesDefaults(), watchEnabled: true, watchFolder: os.tmpdir() }).watchEnabled, true);
});

test('watch scans wait for stable MKVs, skip outputs, deduplicate and reset', async () => {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-watch-')));
  try {
    await fs.mkdir(path.join(folder, 'Season'));
    const file = path.join(folder, 'Season', 'episode.mkv');
    for (const name of ['output.audiority.mkv', 'output.fixed (1).mkv', '.episode.uuid.partial.mkv', 'not-video.mp4']) await fs.writeFile(path.join(folder, name), 'data');
    await fs.writeFile(file, 'first');
    const found = { file, relativeDirectory: 'Season' };
    const watch = new WatchFolder(), options = { outputSuffix: '.fixed' };
    // Converted files are remembered as well; count only the download here.
    const added = () => [...watch.added.keys()].filter(key => path.basename(key) === 'episode.mkv').length;
    assert.deepEqual(await watch.scan(folder, options), []);
    await fs.appendFile(file, 'more');
    assert.deepEqual(await watch.scan(folder, options), []);
    assert.deepEqual(await watch.scan(folder, options), [found]);
    watch.mark([file]);
    assert.deepEqual(await watch.scan(folder, options), []);
    assert.equal(added(), 1);
    await assert.rejects(watch.scan(path.join(folder, 'missing')));
    assert.equal(added(), 1);
    await fs.unlink(file);
    assert.deepEqual(await watch.scan(folder, options), []);
    assert.equal(added(), 0);
    await fs.writeFile(file, 'returned');
    assert.deepEqual(await watch.scan(folder, options), []);
    assert.deepEqual(await watch.scan(folder, options), [found]);
    watch.reset();
    assert.deepEqual(await watch.scan(folder, options), []);
    assert.deepEqual(await watch.scan(folder, options), [found]);
    // Same length but changed modification time must not be considered stable.
    await fs.utimes(file, new Date(), new Date(Date.now() + 10000));
    assert.deepEqual(await watch.scan(folder, options), []);
    await assert.rejects(watch.scan(path.join(folder, 'missing')));
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});

test('changing the output suffix does not bring older converted files back as new movies', async () => {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-watch-')));
  try {
    const converted = path.join(folder, 'Movie.old.mkv'); await fs.writeFile(converted, 'converted');
    const watch = new WatchFolder(); assert.deepEqual(await watch.scan(folder, { outputSuffix: '.old' }), []);
    // The memory survives a restart, and a real download with the same ending still counts.
    const after = new WatchFolder(); after.restore(validateMemory(JSON.parse(JSON.stringify(watch.memory(folder)))), folder);
    const fresh = path.join(folder, 'Download.old.mkv'); await fs.writeFile(fresh, 'new');
    assert.deepEqual(await after.scan(folder, { outputSuffix: '.new' }), []);
    assert.deepEqual(await after.scan(folder, { outputSuffix: '.new' }), [{ file: fresh, relativeDirectory: '' }]);
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});

test('a watched folder remembers what it added after a restart, until a file changes', async () => {
  const folder = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-watch-')));
  try {
    const file = path.join(folder, 'movie.mkv'); await fs.writeFile(file, 'first');
    const before = new WatchFolder(); await before.scan(folder); await before.scan(folder); before.mark([file, path.join(folder, 'elsewhere.mkv')]);
    const memory = validateMemory(JSON.parse(JSON.stringify(before.memory(folder)))); assert.equal(Object.keys(memory.added).length, 1);
    const after = new WatchFolder(); after.restore(memory, folder);
    assert.deepEqual(await after.scan(folder), []); assert.deepEqual(await after.scan(folder), []);
    await fs.writeFile(file, 'replaced by a better copy'); assert.deepEqual(await after.scan(folder), []);
    assert.deepEqual(await after.scan(folder), [{ file, relativeDirectory: '' }]);
    // Memory of another folder is ignored, and damaged memory is refused.
    const other = new WatchFolder(); other.restore(memory, `${folder}-other`); assert.equal(other.added.size, 0);
    for (const bad of [null, { version: 1, folder }, { version: 1, folder, added: { a: 1 } }]) assert.throws(() => validateMemory(bad));
    await assert.rejects(after.scan(path.join(folder, 'missing')), /Reconnect its drive/);
  } finally { await fs.rm(folder, { recursive: true, force: true }); }
});
