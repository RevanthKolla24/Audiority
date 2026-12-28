// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Engine, run, verifyOutput } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile, validateSettings, defaultSettings } = require('../src/profiles');
const { setTrackCopyOnly } = require('../src/queue-actions');
const { snapshotQueue } = require('../src/queue-writer');
const { validateQueue } = require('../src/app-state');
const { compareTimeline } = require('../src/verification-timelines');

const profile = (source, target, extra = {}) => resolveProfile({ ...newProfileSettings(), rules: [{ source, scope: 'any', target }], ...extra });
const temporary = async fn => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-manual-'));
  try { return await fn(directory, toolPaths()); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
};

test('new rules copy unmatched formats and legacy profiles preserve their defaults', () => {
  const fresh = newProfileSettings(), old = validateSettings({ ...defaultSettings(), advanced: true });
  assert.equal(fresh.conversionMode, 'manual'); assert.equal(fresh.manualFallback, 'copy');
  assert.equal(fresh.retentionMode, 'keep'); assert.equal(fresh.languageMode, 'all');
  assert.equal(old.manualFallback, 'auto'); assert.equal(old.allowRearToSide51, false);
  assert.throws(() => validateSettings({ ...fresh, allowRearToSide51: 'yes' }), /mapping approval/);
});

test('supported stereo source formats complete real conversions to all three outputs', { timeout: 120000 }, async t => temporary(async (directory, tools) => {
  for (const [source, encoder] of [['opus', 'libopus'], ['aac', 'aac'], ['mp3', 'libmp3lame'], ['vorbis', 'libvorbis'], ['ac3', 'ac3'], ['eac3', 'eac3'], ['dts', 'dca'], ['truehd', 'truehd'], ['flac', 'flac'], ['alac', 'alac'], ['pcm', 'pcm_s16le']]) {
    const input = path.join(directory, `${source}.mkv`);
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-ac', '2', '-t', '1.237', '-c:a', encoder, '-strict', 'experimental', input]);
    for (const target of ['dts', 'ac3', 'pcm']) await t.test(`${source} → ${target}`, async () => {
      const engine = new Engine(tools); engine.setProfile(profile(source, target));
      const item = await engine.inspect(input);
      assert.equal(item.plan.blocked, false); assert.equal(item.plan.tracks[0].action, 'encode');
      const result = await engine.convert(item, directory), output = await engine.probe(result.output);
      assert.equal(output.streams.length, 2); verifyOutput(item, output);
      assert.equal(output.streams[0].codec_name, (await engine.probe(input)).streams[0].codec_name);
      assert.equal(output.streams[1].codec_name, target === 'dts' ? 'dts' : target === 'ac3' ? 'ac3' : item.plan.tracks[0].codec);
    });
  }
}));

test('mixed Opus/AAC keeps other audio and per-file skips survive saving without changing the profile', { timeout: 60000 }, async () => temporary(async (directory, tools) => {
  const input = path.join(directory, 'mixed.mkv'), engine = new Engine(tools);
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=10', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-map', '0:v', '-map', '1:a', '-map', '1:a', '-map', '1:a', '-t', '1.237', '-c:v', 'ffv1', '-c:a', 'libopus', '-c:a:2', 'aac', '-metadata:s:a:0', 'language=eng', '-metadata:s:a:1', 'language=jpn', '-metadata:s:a:2', 'language=eng', '-disposition:a:0', 'default', '-disposition:a:1', '0', '-disposition:a:2', '0', input]);
  for (const target of ['ac3', 'dts']) {
    const selectedProfile = profile('opus', target); engine.setProfile(selectedProfile);
    const item = { ...await engine.inspect(input), id: `mixed-${target}`, status: 'Ready' };
    assert.deepEqual(item.plan.tracks.map(track => track.action), ['encode', 'encode', 'copy']);
    const replan = item => engine.replan(item);
    await assert.rejects(setTrackCopyOnly(item, 2, true, { replan, persist: async () => { throw new Error('disk unavailable'); } }), /disk unavailable/);
    assert.equal(item.trackSelection, undefined); assert.equal(item.plan.tracks[1].action, 'encode');
    await setTrackCopyOnly(item, 2, true, { replan, persist: async () => {} });
    const saved = validateQueue({ version: 1, items: [...snapshotQueue(new Map([[item.id, item]])).values()] }).items[0];
    const restored = engine.replan({ ...await engine.inspect(input), ...saved });
    assert.equal(restored.plan.tracks[1].copyOnly, true); assert.equal(restored.plan.tracks[2].action, 'copy');
    const result = await engine.convert(restored, directory), output = await engine.probe(result.output), audio = output.streams.filter(stream => stream.codec_type === 'audio');
    assert.deepEqual(audio.map(stream => stream.codec_name), ['opus', 'opus', 'aac', target === 'dts' ? 'dts' : 'ac3']);
    assert.equal(audio[3].disposition.default, 1); assert.equal(audio[0].disposition.default, 0);
    assert.equal(selectedProfile.rules.length, 1);
    const changed = { ...restored, inspectionSnapshot: { ...restored.inspectionSnapshot, size: restored.inspectionSnapshot.size + 1 } };
    engine.replan(changed); assert.equal(changed.trackSelection, undefined);
    assert.equal(changed.plan.tracks[1].action, 'encode');
  }
}));

test('Opus in WebM, MP4 and Ogg containers retains the original beside each requested output', { timeout: 60000 }, async () => temporary(async (directory, tools) => {
  for (const extension of ['webm', 'mp4', 'opus']) {
    const input = path.join(directory, `source.${extension}`);
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1.237', '-c:a', 'libopus', input]);
    for (const target of ['dts', 'ac3', 'pcm']) {
      const engine = new Engine(tools); engine.setProfile(profile('opus', target));
      const item = await engine.inspect(input), result = await engine.convert(item, directory);
      assert.equal((await engine.probe(result.output)).streams[0].codec_name, 'opus');
    }
  }
}));

test('automatic and approved 5.1 rear-to-side conversion preserves all six speaker signals', { timeout: 60000 }, async () => temporary(async (directory, tools) => {
  const frequencies = [320, 460, 580, 60, 740, 920], input = path.join(directory, 'surround.mkv');
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=${frequencies.map(frequency => `0.05*sin(2*PI*${frequency}*t)`).join('|')}:s=48000:c=5.1`, '-t', '1.2', '-c:a', 'libopus', input]);
  for (const target of ['dts', 'ac3']) {
    const engine = new Engine(tools); engine.setProfile(profile('opus', target, { fitSurround: false }));
    assert.equal((await engine.inspect(input)).plan.blocked, true);
    engine.setProfile(profile('opus', target, { fitSurround: false, allowRearToSide51: true }));
    assert.equal((await engine.inspect(input)).plan.tracks[0].rearToSide, true);
    engine.setProfile(profile('opus', target));
    const item = await engine.inspect(input); assert.equal(item.plan.tracks[0].rearToSide, true);
    // Nothing is combined, so this respects the profile's choice to replace the original.
    assert.equal(!!item.plan.tracks[0].keepsOriginal, false);
    const result = await engine.convert(item, directory), output = await engine.probe(result.output);
    assert.equal(output.streams[1].channel_layout, '5.1(side)');
    const pcm = execFileSync(tools.ffmpeg, ['-v', 'error', '-i', result.output, '-map', '0:a:1', '-ss', '0.1', '-t', '0.5', '-c:a', 'pcm_f32le', '-f', 'f32le', '-'], { maxBuffer: 2 * 1024 * 1024 });
    for (let channel = 0; channel < 6; channel++) {
      const amplitudes = frequencies.map(frequency => {
        let real = 0, imaginary = 0;
        for (let sample = 0; (sample * 6 + channel + 1) * 4 <= pcm.length; sample += 4) {
          const value = pcm.readFloatLE((sample * 6 + channel) * 4), phase = 2 * Math.PI * frequency * sample / 48000;
          real += value * Math.cos(phase); imaginary += value * Math.sin(phase);
        }
        return Math.hypot(real, imaginary);
      });
      assert.equal(amplitudes.indexOf(Math.max(...amplitudes)), channel, `wrong speaker ${channel}`);
    }
  }
}));

test('boundary padding allowances cannot hide repeated missing audio frames', async () => {
  async function *source() { yield [0, 6]; }
  async function *missing() { for (let start = 0; start < 6; start += .16) yield [start, Math.min(6, start + .128)]; }
  await assert.rejects(compareTimeline(source(), missing(), { audio: true, tolerance: .066 }), /coverage/);
});
