// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { defaultSettings, validateSettings, resolveProfile } = require('../src/profiles');
const { planFile } = require('../src/policy');
const { Engine, run, hashFile } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { preferencesDefaults } = require('../src/app-state');
const { audioOutputPreview } = require('../src/audio-output-map');
const { emptyLibrary, mutateLibrary, saveLibrary, loadLibrary } = require('../src/profile-library');

const settings = overrides => ({ ...defaultSettings(), conversionMode: 'dts-ac3', ...overrides });
const caps = { ac3: { layouts: ['mono', 'stereo', '3.1', '5.1(side)'], rates: [32000, 44100, 48000] }, dca: { layouts: ['5.1(side)'], rates: [48000] } };
const audio = (index = 0, extra = {}) => ({ index, codec_type: 'audio', codec_name: 'dts', profile: 'DTS',
  channels: 6, channel_layout: '5.1(side)', sample_rate: '48000', tags: { language: 'eng', title: 'Main audio' }, ...extra });
const plan = (streams, overrides, capabilities = caps) => planFile({ streams }, capabilities, resolveProfile(settings(overrides)));

test('simple mode works without equipment and preserves inactive profile choices across save and reload', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-dts-ac3-profile-'));
  try {
    const value = settings({ allowed: ['pcm'], retentionMode: 'replace', keepOriginal: false, extractDtsCore: true,
      excludedFormats: ['dts', 'dtshd'], rules: [{ source: 'dts', scope: 'surround', target: 'copy' }] });
    const stored = validateSettings(value), before = structuredClone(stored);
    const profile = resolveProfile(stored);
    assert.deepEqual(stored, before);
    assert.deepEqual(profile.settings, stored);
    assert.deepEqual(profile.allowed, ['ac3']);
    assert.equal(profile.retentionMode, 'keep');
    assert.equal(profile.keepOriginal, true);
    assert.equal(profile.extractDtsCore, false);
    assert.equal(profile.allowDownmix, false);
    assert.ok(profile.warnings.some(warning => /Playback compatibility is not confirmed/.test(warning)));
    assert.equal(planFile({ streams: [audio()] }, caps, profile).tracks[0].action, 'encode');
    const library = mutateLibrary(emptyLibrary(), { type: 'save', name: 'Dolby Digital TV', settings: stored });
    await saveLibrary(dir, library);
    const loaded = await loadLibrary(dir);
    assert.equal(loaded.warning, '');
    assert.deepEqual(loaded.library.profiles[0].settings, stored);
    const manual = resolveProfile({ ...loaded.library.profiles[0].settings, conversionMode: 'manual' });
    assert.deepEqual(manual.allowed, ['pcm']);
    assert.equal(manual.retentionMode, 'replace');
    assert.equal(manual.extractDtsCore, true);
    assert.deepEqual(manual.excludedFormats, ['dts', 'dtshd']);
    assert.deepEqual(manual.rules, value.rules);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('standard DTS and DTS-HD explicitly encode AC-3 regardless of stored rules or available core', () => {
  for (const profile of ['DTS', 'DTS-HD MA', 'DTS-HD HRA', 'DTS-ES', 'DTS 96/24']) {
    const result = plan([audio(0, { profile, audiorityCore: { channels: 6, layout: '5.1(side)', sampleRate: 48000 } })], {
      advanced: true, allowed: ['dts', 'pcm'], excludedFormats: ['dts', 'dtshd'],
      rules: [{ source: 'dts', scope: 'any', target: 'copy' }, { source: 'dtshd', scope: 'any', target: 'dts' }]
    });
    assert.equal(result.blocked, false);
    assert.equal(result.tracks[0].action, 'encode');
    assert.equal(result.tracks[0].codec, 'ac3');
    assert.equal(result.tracks[0].keepOriginal, true);
    assert.equal(result.tracks[0].compatibility, 'playback-unconfirmed');
    assert.match(result.tracks[0].reason, /lossy re-encoding/);
  }
});

test('non-DTS audio stays copied even when manual rules and approved downmixes would convert it', () => {
  const streams = ['ac3', 'eac3', 'truehd', 'aac', 'flac', 'pcm_s24le', 'unknown'].map((codec_name, index) => audio(index, { codec_name, channels: 8, channel_layout: '7.1' }));
  const result = plan(streams, { advanced: true, allowDownmix: true, rules: [{ source: 'flac', scope: 'any', target: 'ac3' }] });
  assert.equal(result.needsConversion, false);
  assert.equal(result.blocked, false);
  assert.ok(result.tracks.every(track => track.action === 'copy' && track.compatibility === 'unchanged'));
});

test('without automatic fitting, 7.1 requires explicit downmix approval and never substitutes a DTS core', async () => {
  const source = audio(0, { profile: 'DTS-HD MA', channels: 8, channel_layout: '7.1', audiorityCore: { channels: 6, layout: '5.1(side)', sampleRate: 48000 } });
  for (const overrides of [{ fitSurround: false }, { fitSurround: false, allowDownmix: true, downmixRules: [] }]) {
    const result = plan([source], overrides);
    assert.equal(result.blocked, true);
    assert.match(result.tracks[0].reason, /Enable an explicit downmix rule/);
    await assert.rejects(new Engine({}).convert({ plan: result }, '/not-accessed'), /Conversion blocked/);
  }
  const approved = plan([source], { allowDownmix: true }).tracks[0];
  assert.equal(approved.action, 'encode');
  assert.equal(approved.codec, 'ac3');
  assert.equal(approved.downmix, true);
  assert.equal(approved.sourceLayout, '7.1');
  assert.equal(approved.layout, '5.1(side)');
  assert.equal(approved.channels, 6);
  assert.equal(approved.keepOriginal, true);
});

test('without automatic fitting, unknown or unrepresentable speaker positions and missing AC-3 support block the whole job', () => {
  for (const source of [audio(0, { channel_layout: undefined }), audio(0, { channel_layout: '5.1' }),
    audio(0, { channels: 4, channel_layout: 'quad' }),
    audio(0, { channels: 7, channel_layout: '6.1(front)' })]) {
    const result = plan([source, audio(1)], { fitSurround: false, allowDownmix: true, downmixRules: [{ source: '6.1(front)', target: '5.1(side)' }] });
    assert.equal(result.blocked, true);
    assert.equal(result.tracks[0].action, 'copy');
  }
  for (const capabilities of [{ dca: caps.dca }, { ...caps, ac3: { layouts: ['stereo'], rates: [48000] } }, { ...caps, ac3: { layouts: ['5.1(side)'], rates: [96000] } }]) {
    const result = plan([audio()], {}, capabilities);
    assert.equal(result.blocked, true);
    assert.equal(result.tracks[0].action, 'copy');
  }
});

test('AC-3 bitrate ceilings, mono/stereo limits and supported resampling apply', () => {
  for (const [channels, channel_layout, bitrate] of [[1, 'mono', '192k'], [2, 'stereo', '384k'], [6, '5.1(side)', '640k']]) {
    const track = plan([audio(0, { channels, channel_layout, sample_rate: '96000' })]).tracks[0];
    assert.equal(track.bitrate, bitrate);
    assert.equal(track.sampleRate, 48000);
    assert.equal(track.channels, channels);
    assert.equal(track.layout, channel_layout);
  }
  assert.equal(plan([audio()], { ac3Bitrate: 448 }).tracks[0].bitrate, '448k');
  assert.equal(plan([audio(0, { sample_rate: '44100' })]).tracks[0].sampleRate, 44100);
});

test('language filtering, pending replans and audio defaults share existing output semantics', () => {
  const engine = new Engine({}); engine.capabilities = caps;
  engine.setPreferences({ ...preferencesDefaults(), keepOriginal: false, allowedLanguages: ['eng'], keepDefaultTrack: false });
  engine.setProfile(resolveProfile(settings({ retentionMode: 'replace' })));
  const item = { probe: { streams: [audio(2, { disposition: { default: 1 } }), audio(5, { tags: { language: 'jpn' } }), audio(8, { codec_name: 'ac3', disposition: { default: 0 } })] } };
  engine.replan(item);
  assert.deepEqual(item.plan.droppedStreams, [5]);
  assert.deepEqual(audioOutputPreview(item).outputs.map(track => [track.sourceIndex, track.codec, track.default]), [[2, 'dts', 0], [8, 'ac3', 0], [2, 'ac3', 1]]);
  engine.setProfile(resolveProfile(settings({ languageMode: 'all' })));
  engine.replan(item);
  assert.deepEqual(item.plan.droppedStreams, []);
  assert.deepEqual(item.plan.tracks.map(track => track.action), ['encode', 'encode', 'copy']);
  item.probe.streams[0].disposition.default = 0; item.probe.streams[2].disposition.default = 1;
  assert.deepEqual(audioOutputPreview(item).outputs.map(track => track.default), [0, 0, 1, 0, 0]);
  item.probe.streams[2].disposition.default = 0;
  assert.deepEqual(audioOutputPreview(item).outputs.map(track => track.default), [0, 0, 0, 1, 0]);
  engine.setProfile(resolveProfile(settings({ conversionMode: 'manual', advanced: true, allowed: ['ac3'], rules: [{ source: 'dts', scope: 'any', target: 'ac3' }], retentionMode: 'replace' })));
  engine.replan(item);
  assert.ok(item.plan.tracks.every(track => !track.keepOriginal));
});

test('AC-3 inspection skips core sampling and switching a pending HD job samples missing cores once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-lazy-core-'));
  try {
    const input = path.join(dir, 'mock-probe.mkv'); await fs.writeFile(input, 'Probe stub; not a genuine DTS-HD fixture.');
    const engine = new Engine({});
    engine.initialize = async () => { engine.capabilities = caps; engine.contract = { decoders: new Set(['dts']) }; };
    engine.probe = async () => ({ streams: [audio(0, { profile: 'DTS-HD MA' }), audio(1, { profile: 'DTS-HD HRA' })] });
    let sampled = [];
    engine.inspectDtsCore = async (_file, index) => { sampled.push(index); return index === 0 ? { channels: 6, layout: '5.1(side)', sampleRate: 48000 } : null; };
    engine.setProfile(resolveProfile(settings()));
    const item = await engine.inspect(input);
    assert.deepEqual(sampled, []);
    assert.ok(item.plan.tracks.every(track => track.action === 'encode'));
    engine.setProfile(resolveProfile(settings({ conversionMode: 'dts-core' })));
    await engine.prepareDtsCores(input, item.probe);
    engine.replan(item);
    assert.deepEqual(sampled, [0, 1]);
    assert.equal(item.plan.tracks[0].action, 'extract');
    assert.equal(item.plan.tracks[1].blocked, true);
    await engine.prepareDtsCores(input, item.probe);
    assert.deepEqual(sampled, [0, 1], 'Cache negative core results too.');
    engine.setProfile(resolveProfile(settings())); engine.replan(item);
    assert.equal(item.plan.blocked, false);
    assert.ok(item.plan.tracks.every(track => track.action === 'encode'));
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

for (const [layout, channels] of [['mono', 1], ['stereo', 2], ['5.1(side)', 6]]) {
  test(`real ${layout} DTS adds verified AC-3, retains original packets and preserves other streams`, { timeout: 60000 }, async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-dts-ac3-'));
    try {
      const tools = toolPaths(), engine = new Engine(tools), input = path.join(dir, 'DTS ünicode.mkv');
      const subtitles = path.join(dir, 'captions.srt'), attachment = path.join(dir, 'font.ttf');
      await fs.writeFile(subtitles, '1\n00:00:00,000 --> 00:00:01,000\nPreserved subtitle\n');
      await fs.writeFile(attachment, 'Attachment integrity fixture');
      await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=96x64:r=5:d=2', '-f', 'lavfi', '-i', `anullsrc=r=48000:cl=${layout}`,
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-i', subtitles, '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:s', '-t', '2',
        '-c:v', 'mpeg4', '-c:a:0', 'dca', '-strict', 'experimental', '-c:a:1', 'ac3', '-c:s', 'srt', '-attach', attachment,
        '-metadata:s:t:0', 'mimetype=application/x-truetype-font', '-metadata:s:t:0', 'filename=font.ttf',
        '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:0', 'title=DTS main', '-metadata:s:a:1', 'language=eng', '-metadata:s:a:1', 'title=Commentary',
        '-disposition:a:0', 'default', '-disposition:a:1', '0', input]);
      const before = await hashFile(input);
      engine.setProfile(resolveProfile(settings({ retentionMode: 'replace', languageMode: 'all' })));
      const item = await engine.inspect(input);
      assert.deepEqual(item.plan.tracks.map(track => [track.action, track.codec]), [['encode', 'ac3'], ['copy', 'ac3']]);
      assert.equal(item.plan.blocked, false);
      const result = await engine.convert(item, dir, { preferences: { ...preferencesDefaults(), keepOriginal: false } });
      const output = await engine.probe(result.output), audio = output.streams.filter(stream => stream.codec_type === 'audio');
      assert.deepEqual(audio.map(stream => stream.codec_name), ['dts', 'ac3', 'ac3']);
      assert.deepEqual(audio.map(stream => stream.disposition.default), [0, 0, 1]);
      assert.equal(audio[2].channels, channels); assert.equal(audio[2].channel_layout, layout);
      assert.equal(audio[2].tags.language, 'jpn'); assert.equal(audio[2].tags.title, 'DTS main · Compatibility (AC3)');
      assert.equal(audio[1].tags.title, 'Commentary');
      assert.deepEqual(output.streams.map(stream => stream.codec_type), ['video', 'audio', 'audio', 'audio', 'subtitle', 'attachment']);
      assert.ok(output.streams.some(stream => stream.codec_type === 'attachment' && stream.tags.filename === 'font.ttf'));
      const packets = async (file, selector) => JSON.parse((await run(tools.ffprobe, ['-v', 'error', '-select_streams', selector, '-show_packets', '-show_data_hash', 'sha256', '-show_entries', 'packet=data_hash', '-of', 'json', file])).stdout).packets;
      for (const selector of ['v:0', 'a:0', 'a:1', 's:0']) assert.deepEqual(await packets(result.output, selector), await packets(input, selector));
      assert.equal(await hashFile(input), before);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
}

test('added audio stays with the other audio when source subtitles come first', { timeout: 60000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-track-order-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const tools = toolPaths(), engine = new Engine(tools), source = path.join(dir, 'Mixed order.mkv');
  const captions = await Promise.all(['Signs', 'Dialogue', 'Notes'].map(async (text, index) => {
    const file = path.join(dir, `${index}.srt`);
    await fs.writeFile(file, `1\n00:00:00,${index}00 --> 00:00:01,000\n${text}\n`);
    return file;
  }));
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=96x64:r=5:d=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)',
    ...captions.flatMap(file => ['-i', file]), '-map', '2:s', '-map', '0:v', '-map', '1:a', '-map', '3:s', '-map', '1:a', '-map', '4:s',
    '-t', '2', '-c:v', 'mpeg4', '-c:a:0', 'dca', '-strict', 'experimental', '-c:a:1', 'ac3', '-c:s:0', 'ass', '-c:s:1', 'srt', '-c:s:2', 'srt',
    '-metadata:s:s:0', 'title=Signs', '-metadata:s:s:0', 'language=eng', '-disposition:s:0', 'forced',
    '-metadata:s:s:1', 'title=Dialogue', '-metadata:s:s:1', 'language=jpn', '-disposition:s:1', 'default',
    '-metadata:s:s:2', 'title=Notes', '-metadata:s:s:2', 'language=fra', '-disposition:s:2', '0', source]);
  engine.setProfile(resolveProfile(settings({ languageMode: 'all' })));
  const item = await engine.inspect(source), result = await engine.convert(item, dir), output = await engine.probe(result.output);
  assert.deepEqual(output.streams.map(stream => stream.codec_type), ['video', 'audio', 'audio', 'audio', 'subtitle', 'subtitle', 'subtitle']);
  const subtitles = streams => streams.filter(stream => stream.codec_type === 'subtitle')
    .map(stream => [stream.codec_name, stream.tags.title, stream.tags.language, stream.disposition.forced, stream.disposition.default]);
  assert.deepEqual(subtitles(output.streams), subtitles(item.probe.streams));
  assert.deepEqual(subtitles(output.streams), [['ass', 'Signs', 'eng', 1, 0], ['subrip', 'Dialogue', 'jpn', 0, 1], ['subrip', 'Notes', 'fra', 0, 0]]);
});

test('four retained DTS tracks plus four AC-3 tracks preserve subtitles, cover art and font attachments', { timeout: 60000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-four-dts-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const tools = toolPaths(), engine = new Engine(tools), source = path.join(dir, 'Four DTS ü 日本語.mkv');
  const subtitles = path.join(dir, 'captions.srt'), font = path.join(dir, 'font.ttf'), cover = path.join(dir, 'cover.jpg');
  await fs.writeFile(subtitles, '1\n00:00:00,000 --> 00:00:01,000\nRetained captions\n');
  await fs.writeFile(font, 'Font attachment integrity fixture');
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=32x32', '-frames:v', '1', '-threads:v', '1', cover]);
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=96x64:r=5:d=2',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-i', subtitles,
    '-map', '0:v', ...Array.from({ length: 4 }, () => ['-map', '1:a']).flat(), ...Array.from({ length: 5 }, () => ['-map', '2:s']).flat(),
    '-t', '2', '-c:v', 'mpeg4', '-c:a', 'dca', '-strict', 'experimental', '-c:s', 'srt',
    '-attach', cover, '-metadata:s:t:0', 'mimetype=image/jpeg', '-metadata:s:t:0', 'filename=cover.jpg',
    '-attach', font, '-metadata:s:t:1', 'mimetype=application/x-truetype-font', '-metadata:s:t:1', 'filename=font.ttf', source]);
  const before = await hashFile(source);
  engine.setProfile(resolveProfile(settings({ languageMode: 'all' })));
  const item = await engine.inspect(source);
  assert.equal(item.plan.tracks.length, 4);
  assert.equal(item.probe.streams.filter(stream => stream.disposition?.attached_pic).length, 1);
  const result = await engine.convert(item, dir), output = await engine.probe(result.output);
  const audio = output.streams.filter(stream => stream.codec_type === 'audio');
  assert.deepEqual(audio.map(stream => stream.codec_name), ['dts', 'dts', 'dts', 'dts', 'ac3', 'ac3', 'ac3', 'ac3']);
  assert.ok(audio.slice(4).every(stream => stream.channels === 6 && stream.channel_layout === '5.1(side)' && stream.sample_rate === '48000'));
  assert.equal(output.streams.filter(stream => stream.codec_type === 'subtitle').length, 5);
  assert.equal(output.streams.filter(stream => stream.codec_type === 'video').length, 2);
  const imageHash = async file => (await run(tools.ffmpeg, ['-v', 'error', '-i', file, '-map', '0:v:1', '-c', 'copy', '-f', 'hash', '-hash', 'sha256', '-'])).stdout;
  assert.equal(await imageHash(result.output), await imageHash(source));
  assert.ok(output.streams.some(stream => stream.tags?.filename === 'font.ttf'));
  assert.equal(result.verificationMetrics.packetScans, 2);
  assert.equal(await hashFile(source), before);
  assert.ok(!(await fs.readdir(dir)).some(file => file.includes('.partial.')));
});
