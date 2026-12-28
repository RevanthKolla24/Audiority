// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile } = require('../src/profiles');
const { planTrack } = require('../src/policy');
const profile = (source, target = 'ac3', extra = {}) => resolveProfile({ ...newProfileSettings(), rules: [{ source, target, scope: 'any' }], ...extra });
async function temporary(fn) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-audit-')), engine = new Engine(toolPaths());
  try { await fn(root, engine, args => run(engine.tools.ffmpeg, ['-v', 'error', '-nostdin', ...args])); }
  finally { await fs.rm(root, { recursive: true, force: true }); }
}
test('mixed primed and lossless replacement rejects an interior missing second before publication', () => temporary(async (root, engine, make) => {
  const input = path.join(root, 'mixed.mka');
  await make(['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=5', '-map', '0:a', '-map', '0:a', '-ac', '2', '-c:a:0', 'aac', '-c:a:1', 'flac', input]);
  engine.setProfile(resolveProfile({ ...newProfileSettings(), retentionMode: 'replace', rules: ['aac', 'flac'].map(source => ({ source, target: 'ac3', scope: 'any' })) }));
  const item = await engine.inspect(input), before = await hashFile(input), normal = engine.mediaRun;
  engine.mediaRun = (binary, args, options) => {
    if (options?.outputFd !== undefined) {
      const at = args.indexOf('-progress');
      args = [...args.slice(0, at), '-filter:a:1', 'aselect=not(between(t\\,2\\,3))', ...args.slice(at)];
    }
    return normal(binary, args, options);
  };
  await assert.rejects(engine.convert(item, root), /audio.*coverage/);
  assert.equal(await hashFile(input), before);
  assert.deepEqual(await fs.readdir(root), ['mixed.mka']);
}));
test('normalization gap failures are attributable and per-file bypass completes safely', () => temporary(async (root, engine, make) => {
  const input = path.join(root, 'gap.mkv');
  await make(['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=4', '-af', 'aselect=not(between(t\\,1\\,1.5))', '-ac', '2', '-c:a', 'flac', input]);
  engine.setProfile(profile('flac', 'pcm', { normalizeVolume: true }));
  const item = await engine.inspect(input);
  await assert.rejects(engine.convert(item, root), error => error.code === 'EAUDIO_NORMALIZATION_TIMING');
  item.trackSelection = { identity: item.inspectionSnapshot, copyOnly: [], skipNormalization: true };
  engine.replan(item);
  await engine.convert(item, root);
  assert.equal(engine.profile.settings.normalizeVolume, true);
}));
for (const [ext, video, codec, fps] of [['mpg', 'mpeg2video', 'mp2', 25], ['vob', 'mpeg2video', 'mp2', 25], ['avi', 'mpeg4', 'mp3', 15], ['ogv', 'libtheora', 'vorbis', 24]]) {
  test(`${ext} copies video and retains audio with complete verification`, () => temporary(async (root, engine, make) => {
    const input = path.join(root, 'input.' + ext);
    await make(['-f', 'lavfi', '-i', `testsrc2=size=64x64:rate=${fps}:duration=2`, '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=2', '-ac', '2', '-c:v', video, ...(['mpg', 'vob', 'avi'].includes(ext) ? ['-bf', '2'] : []), '-c:a', codec === 'mp3' ? 'libmp3lame' : codec === 'vorbis' ? 'libvorbis' : codec, input]);
    engine.setProfile(profile(codec));
    const item = await engine.inspect(input), result = await engine.convert(item, root);
    assert.equal((await engine.probe(result.output)).streams.filter(s => s.codec_type === 'audio').length, 2);
  }));
}
test('delayed DTS can be inspected by frame count', () => temporary(async (root, engine, make) => {
  const input = path.join(root, 'delayed.mkv');
  await make(['-f', 'lavfi', '-i', 'color=size=32x32:duration=4', '-itsoffset', '2.5', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '4', '-c:v', 'ffv1', '-c:a', 'dca', '-strict', 'experimental', input]);
  assert.equal((await engine.inspectDtsCore(input, 1)).layout, '5.1(side)');
}));
test('explicit DTS core request and precision metadata produce the requested policy', () => {
  const caps = { dca: { layouts: ['5.1(side)'], rates: [48000] } };
  const source = { index: 0, codec_name: 'dts', profile: 'DTS-HD MA', channels: 8, channel_layout: '7.1', sample_rate: '48000', audiorityCore: { channels: 6, layout: '5.1(side)', sampleRate: 48000 } };
  assert.equal(planTrack(source, caps, profile('dtshd', 'dts', { allowed: ['ac3'], extractDtsCore: true })).action, 'extract');
  const { audioPrecision } = require('../src/audio-properties');
  assert.equal(audioPrecision({ codec_name: 'flac', bits_per_raw_sample: 'N/A', bits_per_sample: 16 }), 16);
  assert.equal(audioPrecision({ codec_name: 'pcm_s16le', bits_per_raw_sample: '0' }), 16);
});
test('retained multichannel PCM warns and cannot trigger Auto-Trash', () => temporary(async (root, engine, make) => {
  const input = path.join(root, 'surround.wav');
  await make(['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '1', '-c:a', 'pcm_s24le', input]);
  engine.setProfile(profile('pcm'));
  const item = await engine.inspect(input), result = await engine.convert(item, root);
  assert.equal(result.protectSource, true);
  assert.match(result.warnings.join(' '), /speaker layout/);
  let trashed = false;
  await require('../src/trash-original').trashOriginal(item, result, { enabled: true, trashItem: () => { trashed = true; } });
  assert.equal(trashed, false);
}));
test('four converted Opus tracks use two decoded passes while preserving source timing', () => temporary(async (root, engine, make) => {
  const input = path.join(root, 'four.mkv');
  await make(['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=2.37',
    ...Array(4).fill(['-map', '0:a']).flat(), '-ac', '2', '-c:a', 'libopus', input]);
  engine.setProfile(profile('opus'));
  const item = await engine.inspect(input), normal = engine.mediaRun;
  let decodes = 0;
  engine.mediaRun = (binary, args, options) => { if (args.includes('framecrc')) decodes++; return normal(binary, args, options); };
  const result = await engine.convert(item, root);
  assert.equal(decodes, 2);
  assert.equal((await engine.probe(result.output)).streams.length, 8);
}));
test('additional validated lossless inputs and MP2 convert to all three outputs', () => temporary(async (root, engine, make) => {
  for (const codec of ['mp2', 'wavpack', 'tta', 'mlp']) {
    const input = path.join(root, codec + '.mka');
    await make(['-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1.2', '-ac', '2', '-c:a', codec, '-strict', 'experimental', input]);
    for (const target of ['ac3', 'dts', 'pcm']) {
      engine.setProfile(profile(codec, target));
      const result = await engine.convert(await engine.inspect(input), root);
      assert.equal((await engine.probe(result.output)).streams.length, 2);
    }
  }
}));

test('format registry and UI preview share additional formats', () => {
  const { INPUTS, validateSettings } = require('../src/profiles');
  for (const source of ['mp2', 'wmav1', 'wmav2', 'wavpack', 'tta', 'mlp']) {
    assert.ok(INPUTS.includes(source));
    assert.equal(validateSettings({ ...newProfileSettings(), rules: [{ source, scope: 'any', target: 'ac3' }] }).rules[0].source, source);
  }
});
