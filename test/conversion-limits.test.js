// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Engine, run } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');
const { storageBudget, outputLimit } = require('../src/batch-preflight');

async function setup(t, settings) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-limits-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const tools = toolPaths(null), engine = new Engine(tools);
  await engine.initialize();
  const use = extra => engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, pathConfirmed: true, passthrough: 'enabled', ...extra }));
  if (settings) use(settings);
  const make = async (name, args) => {
    const file = path.join(directory, name);
    await run(tools.ffmpeg, ['-v', 'error', ...args, file]);
    return file;
  };
  return { directory, engine, make, use };
}
const added = async (directory, before) => (await fs.readdir(directory)).filter(name => !before.includes(name));

// Matroska stores the length once, as a float in the header. A wrong one stays wrong for the reader.
async function setStatedLength(file, seconds) {
  const data = await fs.readFile(file);
  const at = data.indexOf(Buffer.from([0x44, 0x89, 0x88]));
  assert.ok(at > 0, 'duration element not found');
  data.writeDoubleBE(seconds * 1000, at + 3);
  await fs.writeFile(file, data);
}

test('writing stops at the size limit and nothing is published', { timeout: 120000 }, async t => {
  const { directory, engine, make } = await setup(t);
  const input = await make('long.mkv', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '720', '-c:a', 'flac']);
  await setStatedLength(input, 5);
  const item = await engine.inspect(input);
  assert.equal(item.plan.tracks[0].codec, 'dca');
  const limit = storageBudget(item).requiredBytes;
  const before = await fs.readdir(directory);
  let written = 0;
  await assert.rejects(engine.convert(item, directory, { onActivity: update => { written = Math.max(written, update.bytesDone || 0); } }), error => {
    assert.match(error.message, /size limit/);
    assert.equal(error.code, 'EOUTPUT_LIMIT');
    return true;
  });
  assert.ok(written <= limit + 8 * 1024 ** 2, `wrote ${written} bytes against a limit of ${limit}`);
  assert.deepEqual(await added(directory, before), []);
});

test('a silent video with several subtitles and no default converts', { timeout: 60000 }, async t => {
  const { directory, engine, make, use } = await setup(t);
  const subtitle = path.join(directory, 'words.srt');
  await fs.writeFile(subtitle, '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
  const input = await make('silent.mkv', ['-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=2', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-i', subtitle, '-i', subtitle,
    '-map', '0:v', '-map', '1:a', '-map', '2:s', '-map', '3:s', '-t', '2', '-c:v', 'mpeg4', '-c:a', 'ac3', '-c:s', 'srt', '-metadata:s:a:0', 'language=jpn',
    '-metadata:s:s:0', 'language=eng', '-metadata:s:s:1', 'language=eng', '-disposition:s:0', '0', '-disposition:s:1', 'hearing_impaired']);
  use({ languageMode: 'custom', allowedLanguages: ['eng'], keepDefaultTrack: false });
  const item = await engine.inspect(input);
  assert.equal(item.plan.videoOnly, true);
  const flags = probe => probe.streams.filter(stream => stream.codec_type === 'subtitle').map(stream => [stream.disposition.default, stream.disposition.hearing_impaired]);
  assert.deepEqual(flags(item.probe), [[0, 0], [0, 1]]);
  const result = await engine.convert(item, directory);
  assert.deepEqual(flags(await engine.probe(result.output)), flags(item.probe));
});

for (const [extension, codec, options] of [['aac', 'aac', ['-b:a', '160k']], ['mp3', 'libmp3lame', ['-q:a', '2', '-write_xing', '0']]]) {
  for (const order of ['quiet first', 'loud first']) {
    test(`a raw .${extension} file whose estimated length is wrong converts (${order})`, { timeout: 60000 }, async t => {
      const { directory, engine, make } = await setup(t, { allowed: ['ac3'], pathCodecs: ['ac3'], stereo: 'ac3' });
      const inputs = ['anullsrc=r=48000:cl=stereo:d=20', 'anoisesrc=r=48000:a=0.8:d=20'];
      if (order === 'loud first') inputs.reverse();
      const input = await make(`estimated.${extension}`, [...inputs.flatMap(source => ['-f', 'lavfi', '-i', source]),
        '-filter_complex', '[0:a]aformat=channel_layouts=stereo[a0];[1:a]aformat=channel_layouts=stereo[a1];[a0][a1]concat=n=2:v=0:a=1[a]', '-map', '[a]', '-c:a', codec, ...options]);
      const item = await engine.inspect(input);
      assert.ok(Math.abs(item.duration - 40) > 5, `the estimate should be wrong, but was ${item.duration}`);
      assert.equal(item.plan.tracks[0].codec, 'ac3');
      const result = await engine.convert(item, directory);
      assert.ok(Math.abs(Number((await engine.probe(result.output)).format.duration) - 40) < 1);
    });
  }
}

test('a new file that cannot be read back is not blamed on the original', { timeout: 60000 }, async t => {
  const { directory, engine, make } = await setup(t);
  const input = await make('fine.mkv', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '2', '-c:a', 'flac']);
  const item = await engine.inspect(input);
  const broken = path.join(directory, 'broken.mkv');
  await fs.writeFile(broken, 'not media');
  const real = engine.mediaRun;
  engine.mediaRun = (binary, args, options) => real(binary, binary === engine.tools.ffprobe ? args.map(value => String(value).endsWith('.partial.mkv') ? broken : value) : args, options);
  const before = await fs.readdir(directory);
  await assert.rejects(engine.convert(item, directory), error => {
    assert.match(error.message, /^The new file could not be checked\. The original is unchanged\./);
    assert.match(error.toolOutput, /ffprobe/);
    assert.equal(error.code, undefined);
    return true;
  });
  assert.deepEqual(await added(directory, before), []);
});

test('the size limit leaves room for what the space estimate does not count', () => {
  const gigabyte = 1024 ** 3, probe = { format: { format_name: 'matroska,webm' }, streams: [] };
  const item = { size: 10 * gigabyte, duration: 7200, probe, plan: { tracks: [{ action: 'copy' }] } };
  const budget = storageBudget(item).requiredBytes;
  assert.equal(outputLimit(item), budget);
  assert.equal(outputLimit({ ...item, plan: { tracks: [{ action: 'extract', keepOriginal: true }] } }), budget + item.size);
  // Two hours of 8 kbit/s audio is 7.2 MB. A raw stream that small must still have room for two hours of DTS.
  const raw = { size: 7.2e6, duration: 60, probe: { format: { format_name: 'aac' }, streams: [] }, plan: { tracks: [{ action: 'encode', codec: 'dca', bitrate: 1536000 }] } };
  assert.ok(outputLimit(raw) > 7200 * 192000);
});
