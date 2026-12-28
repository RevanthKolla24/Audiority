// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const sync = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { reserveStaging, removeOwned } = require('../src/staging');
const { Engine, run, publishSidecar } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');
const { cleanupInterrupted, validateQueue, saveState, statsDefaults, validateStats } = require('../src/app-state');

test('staging collisions and replaced paths never grant cleanup ownership', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-owned-stage-'));
  try {
    const collision = path.join(root, '.audiority.collision.partial.mkv');
    await fs.writeFile(collision, 'other application');
    let attempts = 0;
    const staged = await reserveStaging(root, { name: () => attempts++ ? 'ours' : 'collision' });
    assert.equal(await fs.readFile(collision, 'utf8'), 'other application');
    const queue = validateQueue({ version: 1, items: [{ id: 'job', file: path.join(root, 'source.mkv'), status: 'Converting', temporaryOutput: staged.file, temporaryOutputCreation: staged.creation }] });
    assert.deepEqual(queue.items[0].temporaryOutputCreation, staged.creation);
    await fs.unlink(staged.file);
    await fs.writeFile(staged.file, 'replacement');
    assert.equal(await removeOwned(staged.file, staged.creation), false);
    await staged.handle.close();
    assert.equal(await fs.readFile(staged.file, 'utf8'), 'replacement');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('recovery removes a recorded interrupted write using exact creation identity', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-owned-recovery-'));
  try {
    const staged = await reserveStaging(root);
    await staged.handle.write('unfinished media');
    await staged.handle.close();
    const items = [{ id: 'job', file: path.join(root, 'source.mkv'), status: 'Converting', temporaryOutput: staged.file, temporaryOutputCreation: staged.creation }];
    await cleanupInterrupted(items);
    if (staged.creation.birthtimeNs) await assert.rejects(fs.access(staged.file), { code: 'ENOENT' });
    else assert.equal(await fs.readFile(staged.file, 'utf8'), 'unfinished media', 'Filesystems without a reliable creation time remain guarded.');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('conversion rejects replacements after verification and changes during finalization', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-publication-fence-'));
  try {
    const tools = toolPaths(), engine = new Engine(tools), source = path.join(root, 'source.mkv');
    engine.setProfile(resolveProfile({ ...defaultSettings(), conversionMode: 'dts-ac3' }));
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1:sample_rate=48000', '-c:a', 'dca', '-strict', '-2', source]);
    const item = await engine.inspect(source), original = await fs.readFile(source);
    for (const mutation of ['stage', 'intent', 'published']) {
      let temporary, output;
      const replace = file => { sync.unlinkSync(file); sync.writeFileSync(file, 'foreign replacement'); };
      await assert.rejects(engine.convert(item, root, {
        onTemporaryOutput: async file => { temporary = file; },
        onStage: stage => { if (mutation === 'stage' && stage === 'Publishing') replace(temporary); },
        onPublicationIntent: async () => { if (mutation === 'intent') replace(temporary); },
        onPublished: async record => { output = record.output; if (mutation === 'published') replace(output); }
      }), { code: 'EOUTPUT_CHANGED' });
      assert.deepEqual(await fs.readFile(source), original);
      const retained = mutation === 'published' ? output : temporary;
      assert.equal(await fs.readFile(retained, 'utf8'), 'foreign replacement');
      await fs.unlink(retained);
    }
    let published;
    const result = await engine.convert(item, root, { onPublished: async record => { published = record; } });
    const { sourceIdentity, outputState } = require('../src/source-safety');
    assert.equal(published.output, result.output);
    assert.deepEqual(published.outputSnapshot, await sourceIdentity(result.output),
      'The queue must record the final NTFS change time after the staging reader closes.');
    assert.equal(await outputState(result.output, result.outputSnapshot), 'valid');
    await assert.rejects(engine.convert(item, root, () => {}), /options object/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('sidecar replacement during hashing is retained and never published', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-subtitle-fence-'));
  try {
    const source = path.join(root, 'source.srt'), target = path.join(root, 'output.srt');
    await fs.writeFile(source, 'captions');
    let replaced;
    await assert.rejects(publishSidecar({ file: source }, target, { hash: async file => {
      if (file !== source) { await fs.unlink(file); await fs.writeFile(file, 'replacement'); replaced = file; }
      return 'same synthetic digest';
    } }), { code: 'EOUTPUT_CHANGED' });
    assert.equal(await fs.readFile(replaced, 'utf8'), 'replacement');
    await assert.rejects(fs.access(target), { code: 'ENOENT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('automatic saves preserve malformed state bytes before replacement', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-damaged-state-'));
  try {
    const damaged = Buffer.from([123, 0xff, 0, 125]);
    await fs.writeFile(path.join(root, 'statistics.json'), damaged);
    const expected = statsDefaults();
    await saveState(root, 'statistics.json', expected, validateStats);
    const archives = (await fs.readdir(root)).filter(name => name.startsWith('statistics.json.damaged-'));
    assert.equal(archives.length, 1);
    assert.deepEqual(await fs.readFile(path.join(root, archives[0])), damaged);
    assert.deepEqual(validateStats(JSON.parse(await fs.readFile(path.join(root, 'statistics.json'), 'utf8'))), expected);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
