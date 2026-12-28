// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
// Release bar: a file that a one-line FFmpeg command converts must never be refused by Audiority.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile } = require('../src/profiles');

const formats = ['dts', 'truehd', 'flac', 'pcm', 'eac3', 'aac', 'opus'];
const video = ['-f', 'lavfi', '-i', 'color=s=64x64:r=24:d=3'];
const tone = (channels, layout, rate = 48000) => ['-f', 'lavfi', '-i', `aevalsrc=${Array(channels).fill('0.05*sin(400*t)').join('|')}:s=${rate}:c=${layout}:d=3`];
const mpeg4 = ['-map', '0:v', '-map', '1:a', '-c:v', 'mpeg4'];
const movie = (audio, codec) => [...video, ...audio, ...mpeg4, '-c:a', codec, '-strict', '-2'];
const surround = tone(6, '5.1(side)');
const cases = {
  'dts51.mkv': movie(surround, 'dca'), 'truehd51.mkv': movie(tone(6, '5.1'), 'truehd'), 'flac71.mkv': movie(tone(8, '7.1'), 'flac'),
  'flac61.mkv': movie(tone(7, '6.1'), 'flac'), 'pcm51.mkv': movie(tone(6, '5.1'), 'pcm_s24le'), 'pcm71.mkv': movie(tone(8, '7.1'), 'pcm_s24le'),
  'dts-stereo.mkv': movie(tone(2, 'stereo'), 'dca'), 'mono.mkv': movie(tone(1, 'mono'), 'flac'), 'eac3.mkv': movie(tone(6, '5.1'), 'eac3'),
  'flac96k.mkv': movie(tone(6, '5.1', 96000), 'flac'), 'flac441.mkv': movie(tone(2, 'stereo', 44100), 'flac'), 'quad.mkv': movie(tone(4, 'quad'), 'flac'),
  'aac50.mkv': movie(tone(5, '5.0'), 'aac'), 'aac51.mp4': movie(tone(6, '5.1'), 'aac'), 'opus51.mkv': movie(tone(6, '5.1'), 'libopus'),
  'dts.ts': [...video, ...surround, '-map', '0:v', '-map', '1:a', '-c:v', 'mpeg2video', '-c:a', 'dca', '-strict', '-2'],
  'late-audio.mkv': [...video, '-itsoffset', '1', ...surround, ...mpeg4, '-c:a', 'dca', '-strict', '-2'],
  // MP4 chapters arrive as a hidden data stream; the one-line command fails on this file and on MP4 subtitles.
  'chapters-and-subtitles.mp4': dir => [...video, ...tone(6, '5.1'), '-i', path.join(dir, 'lines.srt'), '-i', path.join(dir, 'chapters.txt'), ...mpeg4, '-map', '2:s', '-map_chapters', '3', '-c:a', 'aac', '-c:s', 'mov_text']
};

test('files that a one-line command converts are converted, verified and never refused', { timeout: 180000 }, async t => {
  const tools = toolPaths(), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-compare-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, 'lines.srt'), '1\n00:00:00,500 --> 00:00:01,500\nHello\n');
  await fs.writeFile(path.join(dir, 'chapters.txt'), ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1500\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=1500\nEND=3000\ntitle=Two\n');
  const engine = new Engine(tools); engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: formats.map(source => ({ source, scope: 'any', target: 'ac3' })) }));
  for (const [name, args] of Object.entries(cases)) await t.test(name, async () => {
    const file = path.join(dir, name);
    await run(tools.ffmpeg, ['-v', 'error', '-nostdin', ...(typeof args === 'function' ? args(dir) : args), file]);
    const before = await hashFile(file), item = await engine.inspect(file);
    assert.equal(item.plan.blocked, false, item.plan.warnings.join('\n'));
    const result = await engine.convert(item, dir), streams = (await engine.probe(result.output)).streams;
    assert.deepEqual(streams.filter(stream => stream.codec_type === 'audio').map(stream => stream.codec_name), [item.probe.streams.find(stream => stream.codec_type === 'audio').codec_name, 'ac3']);
    if (args === cases['chapters-and-subtitles.mp4']) {
      assert.equal(item.plan.omittedStreams.length, 1);
      assert.deepEqual(streams.filter(stream => !['video', 'audio'].includes(stream.codec_type)).map(stream => stream.codec_name), ['subrip']);
      assert.equal((await engine.probe(result.output)).chapters.length, 2);
    }
    assert.equal(await hashFile(file), before);
  });
});

test('a damaged file stops with its own error, then converts the readable part once approved', { timeout: 60000 }, async t => {
  const tools = toolPaths(), dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-damaged-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const engine = new Engine(tools); engine.setProfile(resolveProfile({ ...newProfileSettings(), rules: [{ source: 'dts', scope: 'any', target: 'ac3' }] }));
  for (const name of ['cut.mkv', 'cut.ts']) {
    const file = path.join(dir, name);
    await run(tools.ffmpeg, ['-v', 'error', '-nostdin', ...cases[name.endsWith('ts') ? 'dts.ts' : 'dts51.mkv'], file]);
    await fs.truncate(file, Math.floor((await fs.stat(file)).size * .7));
    const item = await engine.inspect(file);
    await assert.rejects(engine.convert(item, dir), { code: 'EDAMAGED_SOURCE' });
    assert.deepEqual((await fs.readdir(dir)).filter(entry => entry.includes('audiority')), []);
    item.trackSelection = { identity: item.inspectionSnapshot, copyOnly: [], salvage: true };
    const result = await engine.convert(item, dir);
    assert.equal(result.protectSource, true); assert.match(result.warnings.at(-1), /damaged.*Keep the original/);
    assert.ok(Number((await engine.probe(result.output)).format.duration) > 1.5);
    await fs.rm(result.output);
  }
  // Failures without read errors in the source must not offer to skip verification.
  const good = path.join(dir, 'good.mkv'); await run(tools.ffmpeg, ['-v', 'error', '-nostdin', ...cases['dts51.mkv'], good]);
  const item = await engine.inspect(good); item.duration = 60;
  await assert.rejects(engine.convert(item, dir), error => /duration differs/.test(error.message) && error.code === undefined);
});

test('unsupported subtitles wait for a choice, and leaving them out keeps the source safe', async () => {
  const { matroskaPlan } = require('../src/matroska-plan');
  const probe = { streams: [{ index: 0, codec_type: 'video', codec_name: 'h264' }, { index: 1, codec_type: 'subtitle', codec_name: 'dvb_teletext' }, { index: 2, codec_type: 'data', codec_name: 'bin_data' }] };
  const asked = matroskaPlan(probe, []), agreed = matroskaPlan(probe, [], true);
  assert.deepEqual([asked.canLeaveOut, asked.problems.length, asked.omitted], [true, 1, [2]]);
  assert.deepEqual([agreed.canLeaveOut, agreed.problems.length, agreed.omitted], [false, 0, [1, 2]]);
  assert.match((await require('../src/trash-original').trashOriginal({ plan: { omittedStreams: [1] } }, {}, { enabled: true }))[0], /MKV cannot hold/);
});
