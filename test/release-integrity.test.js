// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile } = require('../src/profiles');
const { publishOutput } = require('../src/publication');
const { captureFailure, sharedFailureReport, validateFailureReports } = require('../src/failure-reports');
const temporary = async fn => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-release-integrity-'));
  try { return await fn(directory, new Engine(toolPaths())); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
};
const convert = (source, target, options = {}) => resolveProfile({ ...newProfileSettings(), rules: [{ source, scope: 'any', target }], ...options });

test('damaged DTS that FFmpeg previously reported as successful cannot publish a compatibility output', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const source = path.join(directory, 'clean.mkv'), corrupt = path.join(directory, 'damaged.mkv');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '2', '-c:a', 'dca', '-strict', 'experimental', source]);
  await run(engine.tools.ffmpeg, ['-v', 'error', '-i', source, '-c', 'copy', '-bsf:a', 'noise=amount=if(between(n\\,40\\,60)\\,2\\,0)', corrupt]);
  const loose = await run(engine.tools.ffmpeg, ['-v', 'error', '-i', corrupt, '-c:a', 'ac3', '-f', 'null', '-']);
  assert.match(loose.stderr, /Error submitting packet|Not a valid DCA frame/);
  engine.setProfile(convert('dts', 'ac3'));
  const item = await engine.inspect(corrupt);
  let published = false;
  await assert.rejects(engine.convert(item, directory, { onPublished: async () => { published = true; } }), /decoder|DCA frame/);
  assert.equal(published, false);
  assert.deepEqual((await fs.readdir(directory)).sort(), ['clean.mkv', 'damaged.mkv']);
}));

test('wrong DTS bitrate is rejected before publication', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const source = path.join(directory, 'source.mkv');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '1', '-c:a', 'flac', source]);
  engine.setProfile(convert('flac', 'dts')); const item = await engine.inspect(source);
  const mediaRun = engine.mediaRun;
  engine.mediaRun = (binary, args, options) => mediaRun(binary, args.map(arg => arg === '1411200' ? '768000' : arg), options);
  await assert.rejects(engine.convert(item, directory), /DTS bitrate differs/);
  assert.deepEqual(await fs.readdir(directory), ['source.mkv']);
}));

test('copied video and audio preserve each interior packet timestamp', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const source = path.join(directory, 'source.mkv');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=10:duration=4', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4', '-c:v', 'mpeg4', '-c:a', 'dca', '-strict', 'experimental', source]);
  engine.setProfile(convert('dts', 'copy'));
  const item = await engine.inspect(source);
  for (const [type, seconds] of [['v', .15], ['a', .025]]) {
    const changed = path.join(directory, `${type}.mkv`);
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', source, '-map', '0', '-c', 'copy', `-bsf:${type}`, `setts=ts=TS+if(between(N\\,15\\,25)\\,${seconds}/TB\\,0)`, changed]);
    await assert.rejects(engine.verifyCopiedStreams(item, changed), /packet timing changed/);
  }
}));

test('retained ADTS AAC survives transport-stream to Matroska packet normalization', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const source = path.join(directory, 'source.ts');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=10:duration=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '2', '-c:v', 'libx264', '-threads:v', '1', '-c:a', 'aac', source]);
  engine.setProfile(convert('aac', 'dts'));
  const item = await engine.inspect(source), result = await engine.convert(item, directory), output = await engine.probe(result.output);
  assert.deepEqual(output.streams.filter(stream => stream.codec_type === 'audio').map(stream => stream.codec_name), ['aac', 'dts']);
  assert.ok(result.verificationMetrics.packetScans >= 3);
}));

test('M2TS PGS display packets survive Matroska frame merging', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const segment = (time, type, hex) => {
    const body = Buffer.from(hex, 'hex'), header = Buffer.alloc(13);
    header.write('PG'); header.writeUInt32BE(time * 90000, 2); header.writeUInt32BE(time * 90000, 6);
    header.writeUInt8(type, 10); header.writeUInt16BE(body.length, 11); return Buffer.concat([header, body]);
  };
  const cue = time => [segment(time, 22, '07800438100000800000010000000000640064'), segment(time, 23, '01000064006400020002'), segment(time, 20, '000001eb8080ff'), segment(time, 21, '000000c000000c000200020101000001010000'), segment(time, 128, ''), segment(time + 1, 22, '0780043810000100000000'), segment(time + 1, 128, '')];
  const subtitles = path.join(directory, 'captions.sup'), source = path.join(directory, 'source.m2ts');
  await fs.writeFile(subtitles, Buffer.concat([...cue(1), ...cue(3)]));
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=10:duration=5', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-i', subtitles, '-map', '0:v', '-map', '1:a', '-map', '2:s', '-t', '5', '-c:v', 'libx264', '-threads:v', '1', '-c:a', 'ac3', '-c:s', 'copy', '-mpegts_m2ts_mode', '1', source]);
  engine.setProfile(convert('ac3', 'dts'));
  const item = await engine.inspect(source), result = await engine.convert(item, directory), output = await engine.probe(result.output);
  assert.equal(output.streams.find(stream => stream.codec_type === 'subtitle').codec_name, 'hdmv_pgs_subtitle');
}));

test('untagged MP4 originals and opt-in SRT accept equivalent unspecified languages', { timeout: 60000 }, async () => temporary(async (directory, engine) => {
  const source = path.join(directory, 'source.mp4'), subtitles = path.join(directory, 'captions.srt');
  await fs.writeFile(subtitles, '1\n00:00:00,100 --> 00:00:00,800\nDialogue\n');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32:rate=10:duration=1', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-i', subtitles, '-map', '0:v', '-map', '1:a', '-map', '2:s', '-t', '1', '-c:v', 'mpeg4', '-c:a', 'aac', '-c:s', 'mov_text', source]);
  engine.setPreferences({ ...require('../src/app-state').preferencesDefaults() });
  engine.setProfile(convert('aac', 'ac3'));
  const item = await engine.inspect(source), result = await engine.convert(item, directory);
  assert.ok(result.output); assert.equal((await engine.probe(result.output)).streams.find(stream => stream.codec_type === 'subtitle').codec_name, 'subrip');
}));

test('cancellation during persisted publication intent cannot expose a final output', async () => temporary(async (directory) => {
  const staged = path.join(directory, 'staged.mkv'), controller = new AbortController();
  await fs.writeFile(staged, 'verified bytes');
  await assert.rejects(publishOutput(staged, directory, 'final', { signal: controller.signal, onIntent: async () => { await Promise.resolve(); controller.abort(); } }), /Cancelled/);
  assert.deepEqual(await fs.readdir(directory), ['staged.mkv']);
}));

test('executed argument arrays round-trip locally and sharing redacts forward-slash UNC paths', () => {
  const item = { file: 'C:\\Movies\\Source.mkv' };
  const error = Object.assign(new Error('[in#0/matroska,webm @ x] Error reading //NAS/share/Private Movie.mkv: Invalid argument'), {
    toolInvocation: { binary: 'C:\\Tools\\ffmpeg.exe', args: ['-xerror', '-i', item.file, '-map', '0:a', '//NAS/share/Private Movie.mkv'] }
  });
  const report = captureFailure(item, error, { tools: { ffmpeg: error.toolInvocation.binary } });
  assert.deepEqual(validateFailureReports([report])[0].invocation.args, error.toolInvocation.args);
  assert.match(sharedFailureReport(report).message, /\[in#0\/matroska,webm @ x\]/);
  const shared = JSON.stringify(sharedFailureReport(report));
  assert.doesNotMatch(shared, /NAS|Private Movie|Source\.mkv|C:\\\\/);
  assert.equal(sharedFailureReport(report, { includePaths: true }).invocation.args.at(-1), '//NAS/share/Private Movie.mkv');
});
