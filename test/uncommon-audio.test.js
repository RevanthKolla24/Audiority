// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile } = require('../src/profiles');
const { audioLayout, decoderCodecs, availableInputs } = require('../src/audio-formats');
const { setTrackCopyOnly } = require('../src/queue-actions');
const { saveQueue, loadQueue } = require('../src/app-state');
const cases = [
  ['wmav1', 'wma', 2, 48000], ['wmav2', 'wma', 2, 48000],
  ['pcm_s16le', 'wav', 1, 48000], ['pcm_mulaw', 'wav', 1, 8000],
  ['pcm_alaw', 'wav', 2, 8000], ['pcm_s24be', 'aiff', 2, 48000],
  ['pcm_f32le', 'wav', 2, 96000], ['pcm_f64le', 'wav', 2, 48000],
  ['adpcm_ima_wav', 'wav', 2, 44100], ['adpcm_ms', 'wav', 1, 22050],
  ['g722', 'g722', 1, 16000], ['libgsm', 'gsm', 1, 8000],
  ['libspeex', 'spx', 1, 16000], ['wavpack', 'wv', 2, 48000],
  ['tta', 'tta', 2, 48000], ['mp2', 'mp2', 2, 48000],
  ['mlp', 'mlp', 2, 48000], ['mp1', 'mp1', 2, 48000]
];
test('uncommon native inputs convert with retained originals or explicit source protection', { timeout: 240000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-uncommon-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()); await engine.initialize();
  for (const [encoder, ext, channels, rate] of cases) await t.test(encoder, async st => {
    if (!engine.contract.encoders.has(encoder)) { st.skip('Fixture encoder absent from the bundled tools. Decoder-only acceptance needs a reference sample.'); return; }
    const input = path.join(root, encoder + '.' + ext);
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=sample_rate=${rate}:duration=2.37`, '-ac', String(channels), '-c:a', encoder, '-strict', 'experimental', input]);
    const before = await hashFile(input);
    const codec = (await engine.probe(input)).streams.find(s => s.codec_type === 'audio').codec_name;
    for (const target of ['ac3', 'dts', 'pcm']) await st.test(target, async () => {
      engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: codec.startsWith('pcm_') ? 'pcm' : codec, scope: 'any', target }] }));
      const item = await engine.inspect(input);
      const track = item.plan.tracks[0];
      assert.equal(track.action, 'encode', track.reason);
      if (track.originalIncompatible) {
        assert.equal(item.plan.blocked, true); item.status = 'Needs attention';
        await setTrackCopyOnly(item, track.index, true, { selection: 'replaceOriginal', persist: async () => {}, replan: item => engine.replan(item) });
        assert.equal(item.plan.tracks[0].keepOriginal, false);
        await saveQueue(root, new Map([[item.id = encoder + target, item]]));
        assert.deepEqual((await loadQueue(root)).state.items[0].trackSelection.replaceOriginal, [track.index]);
      }
      assert.equal(item.plan.blocked, false, item.plan.warnings.join('\n'));
      const result = await engine.convert(item, root);
      const audio = (await engine.probe(result.output)).streams.filter(s => s.codec_type === 'audio');
      assert.equal(audio.length, track.originalIncompatible ? 1 : 2);
      assert.equal(await hashFile(input), before);
    });
  });
});
test('decoder registry maps aliases and keeps unknown surround layouts unresolved', () => {
  const codecs = decoderCodecs(' A....D dca DTS\n A....D libspeex Speex (codec speex)\n V....D h264 H264');
  assert.deepEqual([...codecs], ['dts', 'speex']);
  assert.ok(availableInputs(codecs).includes('dtshd'));
  assert.equal(audioLayout({ channels: 1 }), 'mono');
  assert.equal(audioLayout({ channels: 2 }), 'stereo');
  assert.equal(audioLayout({ channels: 6 }), undefined);
});

test('format-specific rules override any-audio rules and folder import discovers uncommon extensions', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-format-import-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const ext of ['wv', 'tta', 'mp2', 'mlp', 'tak', 'shn', 'dsf', 'amr', 'mpc']) await fs.writeFile(path.join(root, 'track.' + ext), 'discovery only');
  const { discoverMedia } = require('../src/imports');
  const files = [];
  for await (const file of discoverMedia([root])) files.push(file.file);
  assert.equal(files.length, 9);
  const engine = new Engine(toolPaths()); await engine.initialize();
  engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [
    { source: '*', scope: 'stereo', target: 'dts' },
    { source: 'opus', scope: 'any', target: 'ac3' }
  ] }));
  const probe = { streams: [{ index: 0, codec_type: 'audio', codec_name: 'opus', channels: 2, channel_layout: 'stereo', sample_rate: '48000' }] };
  assert.equal(engine.plan(probe).tracks[0].codec, 'ac3');
});

test('changed WavPack audio cannot pass canonical packet verification', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-wavpack-integrity-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = new Engine(toolPaths()), input = path.join(root, 'source.wv');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1:sample_rate=48000', '-ac', '2', '-c:a', 'wavpack', input]);
  engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: 'wavpack', scope: 'any', target: 'ac3' }] }));
  const item = await engine.inspect(input), before = await hashFile(input), normal = engine.mediaRun;
  engine.mediaRun = (binary, args, options) => {
    if (options?.outputFd !== undefined) {
      const position = args.indexOf('-progress');
      args = [...args.slice(0, position), '-c:a:0', 'wavpack', '-filter:a:0', 'volume=0', ...args.slice(position)];
    }
    return normal(binary, args, options);
  };
  await assert.rejects(engine.convert(item, root), /normalized audio content or format changed/);
  assert.equal(await hashFile(input), before);
  assert.equal((await fs.readdir(root)).filter(name => name.endsWith('.mkv')).length, 0);
});
