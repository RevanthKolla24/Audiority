// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Engine, run, verifyOutput } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { newProfileSettings, resolveProfile, validateSettings } = require('../src/profiles');
const { preferencesDefaults } = require('../src/app-state');
const { withoutVideoStartup, reportsDamage } = require('../src/damaged-source');
const { trashOriginal } = require('../src/trash-original');

const tools = toolPaths(null);
const ff = (...args) => run(tools.ffmpeg, ['-v', 'error', '-y', ...args]);
const picture = seconds => ['-f', 'lavfi', '-i', `testsrc2=s=160x120:r=24:d=${seconds}`];
const tone = seconds => ['-f', 'lavfi', '-i', `aevalsrc=0.1*sin(900*t)|0.1*sin(800*t):s=48000:d=${seconds}`];
async function folder(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-sources-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}
async function convert(root, file, { rules = [{ source: '*', scope: 'any', target: 'ac3' }], change } = {}) {
  const engine = new Engine(tools), preferences = preferencesDefaults(), output = await fs.mkdtemp(path.join(root, 'out-'));
  engine.setProfile(resolveProfile(validateSettings({ ...newProfileSettings(), rules }))); engine.setPreferences(preferences);
  const item = await engine.inspect(file);
  await change?.();
  const result = await engine.convert(item, output, { preferences });
  return { item, result, probe: await engine.probe(result.output) };
}

test('tags with spaces, language endings and shared names survive as MKV stores them', async t => {
  const root = await folder(t), file = path.join(root, 'song.mp3');
  await ff(...tone(1), '-c:a', 'libmp3lame', '-metadata', 'MusicBrainz Album Id=abc', file);
  const { probe } = await convert(root, file);
  assert.equal(Object.entries(probe.format.tags).find(([key]) => key.toLowerCase() === 'musicbrainz_album_id')?.[1], 'abc');
  const stream = { index: 0, codec_type: 'audio', codec_name: 'ac3', channels: 2, channel_layout: 'stereo' };
  const item = tags => ({ probe: { streams: [stream], format: { tags } }, plan: { tracks: [{ index: 0, action: 'copy', codec: 'ac3', channels: 2, layout: 'stereo' }] } });
  verifyOutput(item({ 'comment-fra': 'Bonjour', encoding_tool: 'Lavf' }), { streams: [stream], format: { tags: { 'COMMENT-fre': 'Bonjour' } } });
  assert.throws(() => verifyOutput(item({ 'comment-fra': 'Bonjour' }), { streams: [stream], format: { tags: { 'COMMENT-fre': 'Changed' } } }), /metadata changed/);
});

test('chapters move with a file that does not start at zero, and other movement is refused', async t => {
  const root = await folder(t), base = path.join(root, 'base.mkv'), file = path.join(root, 'late.mkv'), chapters = path.join(root, 'chapters.txt');
  await fs.writeFile(chapters, ';FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=900\ntitle=One\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=900\nEND=2000\ntitle=Two\n');
  await ff(...picture(2), ...tone(2), '-i', chapters, '-map', '0', '-map', '1', '-map_chapters', '2', '-c:v', 'mpeg4', '-c:a', 'flac', base);
  await ff('-copyts', '-i', base, '-c', 'copy', '-output_ts_offset', '0.021', '-avoid_negative_ts', 'disabled', file);
  const { item, probe } = await convert(root, file);
  assert.equal(probe.chapters.length, 2);
  const moved = structuredClone(probe);
  moved.chapters[1].start_time = String(Number(moved.chapters[1].start_time) + 0.1);
  assert.throws(() => verifyOutput(item, moved), /chapter timing changed/);
});

test('ProRes in a MOV converts although MKV stores its header differently', async t => {
  const root = await folder(t), file = path.join(root, 'camera.mov');
  await ff(...picture(1), ...tone(1), '-c:v', 'prores', '-c:a', 'aac', file);
  const { probe } = await convert(root, file);
  assert.equal(probe.streams.find(stream => stream.codec_type === 'video').codec_name, 'prores');
});

test('a movie trimmed without re-encoding converts in full, says what reappears and keeps the original', async t => {
  const root = await folder(t), whole = path.join(root, 'whole.mp4');
  await ff(...picture(8), ...tone(8), '-map', '0', '-map', '1', '-map', '1', '-c:v', 'mpeg4', '-g', '48', '-bf', '2', '-c:a:0', 'ac3', '-c:a:1', 'alac', whole);
  for (const [at, hidden] of [['3.3', 1.3], ['2.4', 0.4]]) for (const target of ['ac3', 'pcm']) {
    const file = path.join(root, `trim-${at}.mp4`);
    await ff('-ss', at, '-i', whole, '-map', '0', '-c', 'copy', file);
    const { item, result } = await convert(root, file, { rules: [{ source: '*', scope: 'any', target }] });
    assert.ok(Math.abs(item.probe.audiorityHiddenStart - hidden) < 0.1, String(item.probe.audiorityHiddenStart));
    assert.equal(result.warnings.filter(text => /hidden before the cut/.test(text)).length, 1);
    let trashed = false;
    assert.match((await trashOriginal(item, result, { enabled: true, trashItem: async () => { trashed = true; } }))[0], /cut from the start/);
    assert.equal(trashed, false);
  }
  const { item } = await convert(root, whole, { rules: [{ source: 'alac', scope: 'any', target: 'pcm' }] });
  assert.equal(item.probe.audiorityHiddenStart, undefined);
});

test('a recording that starts in the middle of a scene keeps every frame', async t => {
  const root = await folder(t);
  const cases = [
    { name: 'mpeg2video', codec: ['mpeg2video'], source: picture(8), seconds: 8, at: 0.3 },
    { name: 'libx264', codec: ['libx264', '-bf', '2'], source: picture(8), seconds: 8, at: 0.3 },
    // With several reference frames, the decoder also complains that it cannot drop frames it never saw.
    { name: 'libx264-references', codec: ['libx264', '-bf', '3', '-refs', '4', '-b_strategy', '0'], source: ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=12'], seconds: 12, at: 0.15 }
  ];
  for (const { name, codec, source, seconds, at } of cases) {
    const whole = path.join(root, `${name}-whole.ts`), file = path.join(root, `${name}.ts`);
    await ff(...source, ...tone(seconds), '-c:v', ...codec, '-g', '48', '-c:a', 'mp2', whole);
    const bytes = await fs.readFile(whole);
    await fs.writeFile(file, bytes.subarray(Math.floor(bytes.length * at / 188) * 188));
    const { item, probe } = await convert(root, file);
    const frames = async (source, stream) => (await run(tools.ffprobe, ['-v', 'quiet', '-select_streams', String(stream.index), '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', source])).stdout.trim().split(/\s+/).length;
    const video = value => value.streams.find(stream => stream.codec_type === 'video');
    assert.equal(await frames(probe.format.filename, video(probe)), await frames(file, video(item.probe)));
  }
});

test('only complaints about undecoded video are set aside', () => {
  const noise = '[h264 @ 0x1] non-existing PPS 0 referenced\n    Last message repeated 1 times\n[h264 @ 0x1] no frame!\n[mpeg2video @ 000001f0] Invalid frame dimensions 0x0.';
  assert.equal(withoutVideoStartup(noise).trim(), '');
  for (const real of ['[mpegts @ 0x1] Packet corrupt (stream = 0, dts = 1).', '[matroska @ 0x1] File ended prematurely', '[ac3 @ 0x1] frame sync error\n    Last message repeated 3 times']) {
    assert.equal(withoutVideoStartup(`${noise}\n${real}`).trim(), real);
  }
  assert.ok(reportsDamage(noise));
  const references = '[h264 @ 0x1] mmco: unref short failure\n    Last message repeated 2 times';
  assert.equal(withoutVideoStartup(references).trim(), '');
  assert.ok(reportsDamage(references));
  // Only this message, from this decoder, and only as the whole line.
  for (const real of ['[hevc @ 0x1] mmco: unref short failure', '[h264 @ 0x1] mmco: unref short failure in frame 4', 'mmco: unref short failure']) {
    assert.equal(withoutVideoStartup(real), real);
  }
});

test('details that change while the movie itself does not leave its conversion alone', async t => {
  const root = await folder(t), file = path.join(root, 'tagged.mkv');
  await ff(...tone(1), '-c:a', 'flac', file);
  const { result } = await convert(root, file, { change: () => fs.chmod(file, 0o600) });
  assert.ok(result.output);
  await assert.rejects(convert(root, file, { change: () => fs.appendFile(file, Buffer.from([0])) }), /Source changed since inspection/);
});

test('copied 5.1 PCM converts with an unconfirmed speaker layout and keeps the original', async t => {
  const root = await folder(t), file = path.join(root, 'surround.mov');
  await ff(...tone(1), '-f', 'lavfi', '-i', `aevalsrc=${Array(6).fill('0.1*sin(500*t)').join('|')}:c=5.1:s=48000:d=1`, '-map', '0', '-map', '1', '-c:a:0', 'aac', '-c:a:1', 'pcm_s24le', file);
  const { result } = await convert(root, file, { rules: [{ source: 'aac', scope: 'any', target: 'ac3' }] });
  assert.equal(result.protectSource, true);
  assert.ok(result.warnings.some(text => /speaker layout cannot be confirmed/.test(text)));
});
