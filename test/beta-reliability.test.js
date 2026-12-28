// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile, sourceFormat } = require('../src/profiles');
const { checkAudioInputs } = require('../src/audio-input-check');
const { setTrackCopyOnly } = require('../src/queue-actions');
const { validateQueue, preferencesDefaults } = require('../src/app-state');
const { previewBatch } = require('../src/batch-preflight');
const { sampleWindow, cleanSample } = require('../src/sample');
const { reserveStaging } = require('../src/staging');

async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-check-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test('inspection distinguishes valid high-rate PCM from transport failures', { timeout: 60000 }, async t => {
  const root = await temp(t), tools = toolPaths(), engine = new Engine(tools);
  const file = path.join(root, 'surround.wav');
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=192000:cl=7.1', '-t', '2', '-c:a', 'pcm_s32le', file]);
  const item = await engine.inspect(file);
  assert.deepEqual(item.probe.streams[0].audiorityInput, {});
  for (const cause of [Object.assign(new Error('offline'), { code: 'EIO' }), new Error('Verification stalled: no tool activity'), new Error('Error reading input')]) {
    const probe = { streams: [{ codec_type: 'audio', codec_name: 'pcm_s32le', index: 0 }] };
    const worker = { tools, contract: engine.contract, mediaRun: async (_, args) => {
      if (args.includes('copy')) throw cause;
      return { stderr: '' };
    } };
    await assert.rejects(checkAudioInputs(worker, file, probe), cause);
    assert.equal(probe.streams[0].audiorityInput, undefined);
  }
  assert.equal(sourceFormat({}), 'unknown');
});

test('copy-only and omission approvals cannot overlap, including restored queues', async () => {
  const identity = { dev: 1, ino: 2, size: 3, mtimeMs: 4, ctimeMs: 5 };
  const item = { id: 'a', file: path.resolve('one.mkv'), inspectionSnapshot: identity, status: 'Ready',
    plan: { needsConversion: true }, probe: { streams: [{ index: 2, codec_type: 'audio' }] } };
  const options = { persist: async () => {}, replan() {} };
  await setTrackCopyOnly(item, 2, true, options);
  await setTrackCopyOnly(item, 2, true, { ...options, selection: 'replaceOriginal' });
  assert.deepEqual(item.trackSelection.copyOnly, []);
  assert.deepEqual(item.trackSelection.replaceOriginal, [2]);
  item.trackSelection.copyOnly = [2];
  const restored = validateQueue({ version: 1, items: [item] }).items[0];
  assert.deepEqual(restored.trackSelection.replaceOriginal, []);
  assert.deepEqual(restored.trackSelection.copyOnly, [2]);
});

test('sample positions clamp and unknown durations only allow the beginning', () => {
  assert.deepEqual(sampleWindow(120, 'middle'), { start: 30, seconds: 60 });
  assert.deepEqual(sampleWindow(10, 'middle'), { start: 0, seconds: 10 });
  assert.equal(sampleWindow(100, 99).start, 40);
  assert.equal(sampleWindow(0, 0).start, 0);
  for (const pos of ['middle', 20, -1, NaN]) assert.throws(() => sampleWindow(0, pos));
});

test('sample uses actual retained and converted audio without publishing or changing the queue', { timeout: 120000 }, async t => {
  const registry = await temp(t), tools = toolPaths(), engine = new Engine(tools);
  const file = path.join(registry, 'test ü.mkv');
  await run(tools.ffmpeg, ['-v','error','-f','lavfi','-i','color=s=64x64:r=5:d=2','-f','lavfi','-i','anullsrc=r=48000:cl=5.1(side)','-map','0:v','-map','1:a','-t','2','-c:v','mpeg4','-c:a','dca','-strict','experimental',file]);
  const digest = await hashFile(file);
  engine.setProfile(resolveProfile({ ...newProfileSettings(), conversionMode: 'dts-ac3', ac3Bitrate: 640 }));
  const item = await engine.inspect(file), before = structuredClone(item);
  const result = await engine.testSample(item, 0, { registry });
  assert.equal(result.tracks, 2);
  assert.deepEqual(item, before);
  const controller = new AbortController(), original = engine.mediaRun;
  engine.mediaRun = (binary, args, options) => {
    const child = original(binary, args, options);
    if (options.outputFd !== undefined) controller.abort();
    return child;
  };
  await assert.rejects(engine.testSample(item, 0, { registry, signal: controller.signal }), /cancel/i);
  assert.deepEqual(await fs.readdir(registry), [path.basename(file)]);
  assert.equal(await hashFile(file), digest);
});

test('sample recovery removes only its recorded file', async t => {
  const registry = await temp(t), dir = await fs.mkdtemp(path.join(path.resolve(os.tmpdir()), 'audiority-sample-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { file, creation, handle } = await reserveStaging(dir);
  await handle.close();
  await fs.writeFile(path.join(registry, 'audio-sample.json'), JSON.stringify({ file, creation }));
  await fs.writeFile(path.join(dir, 'unrelated'), 'keep');
  await cleanSample(registry);
  assert.deepEqual(await fs.readdir(dir), ['unrelated']);
});

test('disk forecast lists existing subtitle conflicts beside the correct numbered media', async t => {
  const dir = await temp(t);
  const conflict = path.join(dir, 'film.audiority (1).en.srt');
  await fs.writeFile(conflict, 'keep');
  await fs.writeFile(path.join(dir, 'film.audiority.mkv'), 'keep');
  const item = { id:'a', name:'film.mkv', status:'Ready', plan:{ needsConversion:true, tracks:[] }, sidecars:[{suffix:'.en.srt'}] };
  const preview = await previewBatch([item], dir, preferencesDefaults());
  assert.deepEqual(preview.rows[0].subtitleConflicts, [await fs.realpath(conflict)]);
});

test('Windows reserves space for the longest publication number on media and subtitles', () => {
  const { checkNameHeadroom } = require('../src/output-names');
  checkNameHeadroom('a'.repeat(244), [], 'win32');
  assert.throws(() => checkNameHeadroom('a'.repeat(245), [], 'win32'), /Shorten/);
  assert.throws(() => checkNameHeadroom('a'.repeat(244), [{ suffix: '.en.srt' }], 'win32'), /Shorten/);
});

test('forgetting offline output requires confirmation, preserves pending jobs and rolls back failed saves', async () => {
  const original = { id: 'one', file: 'input', output: 'offline', outputUnavailable: true, outputChanged: true, outputSnapshot: {} };
  const items = new Map([[original.id, original]]);
  const source = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  let forget, response = 0, fail = false, published;
  const context = { handle: (_, handler) => { forget = handler; }, items, window: {}, dialog: { showMessageBox: async () => ({ response }) },
    isBusy: () => context.appStateBusy, appStateBusy: false, queueQuitPending: false, publishItem: item => { published = item; },
    persistQueue: async () => { if (fail) throw new Error('Disk full'); } };
  require('node:vm').runInNewContext(source.slice(source.indexOf("  handle('forget-output'"), source.indexOf('  // One-time choices for a file')), context);
  await forget('one');
  assert.equal(items.get('one'), original);
  response = 1;
  for (const key of ['publicationPending', 'publicationIntent', 'persistencePending']) {
    items.set('one', { ...original, [key]: true });
    await assert.rejects(forget('one'), /pending/);
  }
  items.set('one', original);
  fail = true;
  await assert.rejects(forget('one'), /Disk full/);
  assert.equal(items.get('one'), original);
  assert.equal(published, undefined);
  fail = false;
  await forget('one');
  assert.equal(published.inspectionFailed, true);
  assert.equal(published.outputSnapshot, undefined);
  assert.equal(published.output, '');
  assert.equal(published.file, original.file);
  assert.equal(context.appStateBusy, false);
});

test('SWF ADPCM imports and converts only after approval to omit the unembeddable original', { timeout: 120000 }, async t => {
  const dir = await temp(t), tools = toolPaths(), engine = new Engine(tools);
  engine.setProfile(resolveProfile({ ...newProfileSettings(), retentionMode: 'keep', rules: [{ source: 'adpcm_swf', scope: 'any', target: 'ac3' }] }));
  for (const offset of [0, 2.5]) {
    const file = path.join(dir, 'movie-' + offset + '.flv');
    await run(tools.ffmpeg, ['-v','error','-f','lavfi','-i','color=s=64x64:r=5:d=4','-itsoffset',String(offset),'-f','lavfi','-i','sine=duration=1','-c:v','flv','-c:a','adpcm_swf',file]);
    const digest = await hashFile(file), item = await engine.inspect(file);
    const track = item.plan.tracks[0];
    assert.equal(track.originalIncompatible, true);
    assert.equal(item.plan.blocked, true);
    item.trackSelection = { identity: item.inspectionSnapshot, copyOnly: [], replaceOriginal: [track.index] };
    engine.replan(item);
    assert.equal(item.plan.blocked, false);
    const result = await engine.convert(item, dir);
    const output = await engine.probe(result.output);
    assert.deepEqual(output.streams.filter(s => s.codec_type === 'audio').map(s => s.codec_name), ['ac3']);
    assert.equal(await hashFile(file), digest);
  }
});

test('a stale or damaged sample receipt frees the slot without touching foreign files', async t => {
  const root = await temp(t), dir = await fs.mkdtemp(path.join(root, 'audiority-sample-'));
  const { file, creation, handle } = await reserveStaging(dir);
  await handle.close();
  const slot = path.join(root, 'audio-sample.json');
  for (const data of [JSON.stringify({ file, creation }), '{']) {
    await fs.writeFile(slot, data, { flag: 'wx' });
    await assert.rejects(cleanSample(root));
    await fs.access(file);
  }
  await fs.writeFile(slot, 'next', { flag: 'wx' });
  assert.equal((await fs.readdir(root)).filter(f => f.startsWith('audio-sample.json.unresolved-')).length, 2);
});

test('unreadable DTS-HD does not poison later core inspection', async t => {
  const dir = await temp(t), tools = toolPaths(), engine = new Engine(tools);
  const file = path.join(dir, 'reconnected.dts');
  const stream = { index: 0, codec_type: 'audio', codec_name: 'dts', profile: 'DTS-HD MA' };
  await engine.prepareDtsCores(file, { streams: [stream] });
  assert.equal(Object.hasOwn(stream, 'audiorityCore'), false);
  await run(tools.ffmpeg, ['-v','error','-f','lavfi','-i','anullsrc=r=48000:cl=5.1(side)','-t','1','-c:a','dca','-strict','experimental',file]);
  await engine.prepareDtsCores(file, { streams: [stream] });
  assert.equal(stream.audiorityCore.channels, 6);
});

test('sample reports a delayed empty audio track before checking its bitrate', { timeout: 120000 }, async t => {
  const dir = await temp(t), tools = toolPaths(), engine = new Engine(tools);
  const file = path.join(dir, 'late.mkv');
  await run(tools.ffmpeg, ['-v','error','-f','lavfi','-i','sine=duration=70','-itsoffset','65','-f','lavfi','-i','sine=duration=5','-map','0:a','-map','1:a','-c:a','flac',file]);
  engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: 'flac', scope: 'any', target: 'ac3' }] }));
  const item = await engine.inspect(file);
  await assert.rejects(engine.testSample(item, 0, { registry: dir }), /track .*no decodable audio.*different position/i);
  assert.equal((await engine.testSample(item, 10, { registry: dir })).tracks, 4);
  assert.ok((await engine.convert(item, dir)).output);
});

test('automatic classification uses decoder IDs and keeps hybrid WavPack uncertain', () => {
  const { classify } = require('../src/policy');
  for (const codec_name of ['mp4als', 'tak', 'wmalossless']) assert.equal(classify({ codec_name }), 'lossless');
  for (const codec_name of ['musepack7','musepack8','speex']) assert.equal(classify({ codec_name }), 'lossy');
  assert.equal(classify({ codec_name: 'wavpack' }), 'unknown');
});

test('folder names agree in forecasts and actual output paths, and never leave the output folder', async t => {
  const { resolveOutputDirectory, outputFolderParts } = require('../src/imports');
  const root = await fs.realpath(await temp(t)), windows = process.platform === 'win32';
  const preview = relativeDirectory => previewBatch([{ id:'a', name:'film.mkv', relativeDirectory, status:'Ready', plan:{ needsConversion:true, tracks:[] } }], root, { ...preferencesDefaults(), preserveFolders:true });
  // Finder shows "A:B" as "A/B". Windows allows neither character in a name.
  const allowed = [['Show/Season 1', ['Show', 'Season 1']], ...(windows ? [['Show\\Season 1', ['Show', 'Season 1']]] : [['A:B Tests/AC\\DC', ['A:B Tests', 'AC\\DC']]])];
  for (const [relative, parts] of allowed) {
    const dir = path.join(root, ...parts);
    assert.equal(path.dirname((await preview(relative)).rows[0].destination), dir);
    assert.equal(await resolveOutputDirectory(root, relative), dir);
  }
  for (const relative of ['/outside', 'Show/../other', ...(windows ? ['C:\\outside', 'Show\\..\\other', '\\\\server\\share'] : [])]) {
    await assert.rejects(preview(relative), /Unsafe/);
    await assert.rejects(resolveOutputDirectory(root, relative), /Unsafe/);
  }
  for (const relative of ['C:\\outside', 'C:outside', 'Show\\..\\other', '\\\\server\\share']) assert.throws(() => outputFolderParts(relative, 'win32'), /Unsafe/);
  assert.deepEqual(outputFolderParts('Show\\Season 1/Extras', 'win32'), ['Show', 'Season 1', 'Extras']);
});

test('Windows namespaces attachment filenames without rewriting metadata', () => {
  const { mediaArguments } = require('../src/media-paths');
  const art = 'C:\\' + 'album\\'.repeat(55) + 'cover.jpg';
  const args = ['-attach', art, '-metadata:s:t', 'filename=' + art, 'handle:'];
  assert.deepEqual(mediaArguments(args, 'win32'), ['-attach', path.win32.toNamespacedPath(art), ...args.slice(2)]);
});
