// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run, verifyOutput } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, newProfileSettings, resolveProfile } = require('../src/profiles');
const { preferencesDefaults } = require('../src/app-state');

function worker() {
  const engine = new Engine(toolPaths());
  engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, conversionMode: 'manual', allowed: ['ac3'] }));
  return engine;
}
for (const codec of ['h264', 'hevc']) test(`${codec} transport-stream conversion verifies a streaming Matroska reference`, { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-normalized-video-'));
  try {
    const engine = worker(), source = path.join(root, 'source.ts');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=1', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1', '-c:v', codec === 'h264' ? 'libx264' : 'libx265', '-threads:v', '1', '-c:a', 'aac', '-t', '1', source]);
    const item = await engine.inspect(source), result = await engine.convert(item, root);
    assert.equal(result.verificationMetrics.packetScans, 3);
    verifyOutput(item, await engine.probe(result.output));
    assert.ok(!(await fs.readdir(root)).some(name => name.startsWith('.audiority.')));
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('MP4 text subtitles become SRT, preserve dialogue, language and timing, and retain the original', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-text-subtitles-'));
  try {
    const engine = worker(), source = path.join(root, 'source.mp4'), subtitles = path.join(root, 'dialogue.srt');
    await fs.writeFile(subtitles, '1\n00:00:00,100 --> 00:00:00,800\n日本語 dialogue\n\n2\n00:00:01,100 --> 00:00:01,700\nSecond cue\n');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=2', '-i', subtitles, '-map', '0:v', '-map', '1:a', '-map', '2:s', '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s', 'language=jpn', '-disposition:s', 'forced', '-t', '2', source]);
    // Nothing to convert means no new file is needed, so subtitles alone never start a job.
    engine.setProfile(resolveProfile(newProfileSettings()));
    const idle = await engine.inspect(source);
    assert.deepEqual([idle.plan.blocked, idle.plan.needsConversion, idle.plan.subtitleConversions.length], [false, false, 0]);
    engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: 'aac', scope: 'any', target: 'ac3' }] }));
    const item = await engine.inspect(source), result = await engine.convert(item, root);
    assert.equal(item.plan.blocked, false);
    assert.equal(item.plan.subtitleConversions.length, 1);
    const output = await engine.probe(result.output), subtitle = output.streams.find(stream => stream.codec_type === 'subtitle');
    assert.equal(subtitle.codec_name, 'subrip'); assert.equal(subtitle.tags.language, 'jpn'); assert.equal(subtitle.disposition.forced, 1);
    let trashed = false;
    const warnings = await require('../src/trash-original').trashOriginal(item, result, { enabled: true, trashItem: async () => { trashed = true; } });
    assert.equal(trashed, false); assert.match(warnings.join(' '), /styling/);
    assert.ok((await fs.stat(source)).size > 0);
    const changed = path.join(root, 'changed.srt'), bad = path.join(root, 'changed-cue.mkv');
    await fs.writeFile(changed, (await fs.readFile(subtitles, 'utf8')).replace('00:00:01,100', '00:00:01,300'));
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', result.output, '-i', changed, '-map', '0', '-map', '-0:s', '-map', '1:s', '-c', 'copy', '-metadata:s:s', 'language=jpn', '-disposition:s', `${subtitle.disposition.default ? 'default+' : ''}forced`, bad]);
    await assert.rejects(engine.verifyCopiedStreams(item, bad), /subtitle cue timing changed/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('individual encoded audio delay fails even when structure, duration, payload copies and decoding pass', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-relative-timing-'));
  try {
    const engine = worker(), source = path.join(root, 'source.mkv'), changed = path.join(root, 'delayed.mkv');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1', '-c:v', 'mpeg4', '-c:a', 'flac', source]);
    const item = await engine.inspect(source);
    const defaultFlag = require('../src/audio-output-map').audioOutputMap(item)[0].default;
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', source, '-c:v', 'copy', '-c:a', 'ac3', '-b:a', item.plan.tracks[0].bitrate, '-af', 'asetpts=PTS+0.5/TB', '-ar', '48000', '-disposition:a', String(defaultFlag), changed]);
    const output = await engine.probe(changed); verifyOutput(item, output);
    await assert.rejects(engine.verifyCopiedStreams(item, changed, undefined, () => {}, undefined, output), /audio coverage.*intervals/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('language filtering blocks an empty output but permits an intentional video-only output', async () => {
  const engine = worker(); await engine.initialize();
  engine.setPreferences({ ...preferencesDefaults(), allowedLanguages: ['jpn'], keepDefaultTrack: false });
  const audio = { index: 0, codec_type: 'audio', codec_name: 'flac', channel_layout: 'stereo', channels: 2, sample_rate: '48000', tags: { language: 'eng' }, disposition: {} };
  assert.equal(engine.plan({ streams: [audio] }).blocked, true);
  const video = { index: 1, codec_type: 'video', codec_name: 'h264' };
  assert.equal(engine.plan({ streams: [audio, video] }).blocked, false);
  assert.equal(engine.plan({ streams: [audio, video] }).videoOnly, true);
  assert.equal(engine.plan({ streams: [audio, { ...video, disposition: { attached_pic: 1 } }] }).blocked, true);
  assert.equal(engine.plan({ streams: [audio, video] }).tracks.length, 0);
});

test('removing the longest audio stream permits a verified shorter video-only output', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-video-only-'));
  try {
    const engine = worker(), source = path.join(root, 'source.mkv');
    engine.setPreferences({ ...preferencesDefaults(), allowedLanguages: ['jpn'], keepDefaultTrack: false });
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=1', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=2', '-c:v', 'mpeg4', '-c:a', 'flac', '-metadata:s:a', 'language=eng', source]);
    const item = await engine.inspect(source); assert.equal(item.plan.tracks.length, 0); assert.equal(item.plan.blocked, false);
    const result = await engine.convert(item, root), output = await engine.probe(result.output);
    assert.deepEqual(output.streams.map(stream => stream.codec_type), ['video']);
    assert.ok(Number(output.format.duration) < item.duration);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('a shared container clock shift passes while an individually delayed DTS core fails', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-clock-shifts-'));
  try {
    const engine = worker(), source = path.join(root, 'source.mkv'), shifted = path.join(root, 'shifted.mkv');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1', '-c:v', 'mpeg4', '-c:a', 'flac', source]);
    const item = await engine.inspect(source), flag = require('../src/audio-output-map').audioOutputMap(item)[0].default;
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', source, '-c:v', 'copy', '-c:a', 'ac3', '-b:a', item.plan.tracks[0].bitrate, '-disposition:a', String(flag), '-output_ts_offset', '2', shifted]);
    const output = await engine.probe(shifted); verifyOutput(item, output);
    const coverage = await engine.verifyCopiedStreams(item, shifted);
    await engine.verifyChangedAudio(item, shifted, undefined, () => {}, coverage);
    const dts = path.join(root, 'core-source.mkv'), delayed = path.join(root, 'delayed-core.mkv');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', source, '-c:v', 'copy', '-c:a', 'dca', '-strict', '-2', dts]);
    const probe = await engine.probe(dts), audio = probe.streams.find(stream => stream.codec_type === 'audio');
    const coreItem = { file: dts, probe, duration: Number(probe.format.duration), plan: { tracks: [{ index: audio.index, action: 'extract', codec: 'dts', channels: audio.channels, layout: audio.channel_layout, sampleRate: Number(audio.sample_rate) }] } };
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', dts, '-itsoffset', '0.5', '-i', dts, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-disposition:a', String(require('../src/audio-output-map').audioOutputMap(coreItem)[0].default), delayed]);
    verifyOutput(coreItem, await engine.probe(delayed));
    await assert.rejects(engine.verifyCopiedStreams(coreItem, delayed), /audio coverage.*intervals/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
