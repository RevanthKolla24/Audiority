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
  const input = await make('long.mkv', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '240', '-c:a', 'flac']);
  await setStatedLength(input, 5);
  const item = await engine.inspect(input);
  assert.equal(item.plan.tracks[0].codec, 'dca');
  const limit = 20 * 1024 ** 2;
  engine.outputLimit = () => limit;
  const before = await fs.readdir(directory);
  let written = 0;
  await assert.rejects(engine.convert(item, directory, { onActivity: update => { written = Math.max(written, update.bytesDone || 0); } }), error => {
    assert.equal(error.message, 'The new file grew far larger than expected, so it was stopped. The original is unchanged.');
    assert.equal(error.code, 'EOUTPUT_LIMIT');
    return true;
  });
  assert.ok(written <= limit + 8 * 1024 ** 2, `wrote ${written} bytes against a limit of ${limit}`);
  assert.deepEqual(await added(directory, before), []);
});

// Matroska can store a track zlib-compressed. FFmpeg writes it back uncompressed, so the new file is
// far bigger than the source. The bundled tools cannot write such a file, so this rewrites one.
function compressSubtitles(data) {
  const number = (at, keepMarker) => {
    let length = 1, marker = 0x80;
    while (!(data[at] & marker)) { marker >>= 1; length++; }
    let value = keepMarker ? data[at] : data[at] & (marker - 1);
    for (let i = 1; i < length; i++) value = value * 256 + data[at + i];
    return [value, at + length];
  };
  const children = (from, to) => {
    const found = [];
    for (let at = from; at < to;) {
      const [id, sizeAt] = number(at, true), [size, start] = number(sizeAt, false);
      found.push({ id, start, end: at = start + size });
    }
    return found;
  };
  const element = (id, body) => {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(body.length) | 1n << 56n);
    return Buffer.concat([Buffer.from(id.toString(16), 'hex'), length, body]);
  };
  const zlib = require('node:zlib');
  const encoding = element(0x6D80, element(0x6240, element(0x5034, element(0x4254, Buffer.from([0])))));
  // Seek positions, cues, checksums and padding would point at the old layout.
  const stale = new Set([0x114D9B74, 0x1C53BB6B, 0xBF, 0xEC]);
  let subtitle;
  const rewrite = ({ id, start, end }) => {
    let body = data.subarray(start, end);
    if ([0x18538067, 0x1654AE6B, 0x1F43B675, 0xA0, 0xAE].includes(id)) {
      const parts = children(start, end);
      body = Buffer.concat(parts.filter(part => !stale.has(part.id)).map(rewrite));
      const value = wanted => parts.find(part => part.id === wanted);
      if (id === 0xAE && data[value(0x83).start] === 0x11) { subtitle = data[value(0xD7).end - 1]; body = Buffer.concat([body, encoding]); }
    } else if (id === 0xA1 && (body[0] & 0x7f) === subtitle) body = Buffer.concat([body.subarray(0, 4), zlib.deflateSync(body.subarray(4))]);
    return element(id, body);
  };
  return Buffer.concat(children(0, data.length).map(rewrite));
}

test('a movie with compressed subtitles converts although the new file is much larger', { timeout: 120000 }, async t => {
  const { directory, engine, make } = await setup(t);
  const subtitle = path.join(directory, 'words.srt');
  const time = tenths => `00:${String(Math.floor(tenths / 600)).padStart(2, '0')}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')},${tenths % 10}00`;
  await fs.writeFile(subtitle, Array.from({ length: 900 }, (_, i) => `${i + 1}\n${time(i)} --> ${time(i + 1)}\n${'la '.repeat(33000)}\n\n`).join(''));
  const plain = await make('plain.mkv', ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-i', subtitle, '-t', '90', '-c:a', 'flac', '-c:s', 'copy']);
  const input = path.join(directory, 'compressed.mkv');
  await fs.writeFile(input, compressSubtitles(await fs.readFile(plain)));
  await fs.unlink(plain);
  const item = await engine.inspect(input);
  assert.ok(item.size < 10 * 1024 ** 2, `the source should be small, but was ${item.size}`);
  const result = await engine.convert(item, directory);
  assert.ok(result.outputBytes > 80 * 1024 ** 2, `the new file was only ${result.outputBytes}`);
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

// The other raw formats, which also store no length. Each is converted to something it is not already.
for (const [extension, format, encoder, target] of [['ac3', 'ac3', ['-c:a', 'ac3'], 'pcm'], ['eac3', 'eac3', ['-c:a', 'eac3'], 'ac3'], ['dts', 'dts', ['-c:a', 'dca', '-strict', '-2'], 'ac3'],
  ['thd', 'truehd', ['-c:a', 'truehd', '-strict', '-2'], 'ac3'], ['mlp', 'mlp', ['-c:a', 'mlp', '-strict', '-2'], 'ac3'], ['loas', 'loas', ['-c:a', 'aac', '-f', 'latm'], 'ac3']]) {
  test(`a raw ${format} file converts and is checked against its packets`, { timeout: 60000 }, async t => {
    const { directory, engine, make, use } = await setup(t);
    const input = await make(`raw.${extension}`, ['-f', 'lavfi', '-i', 'anoisesrc=r=48000:a=0.3:d=10', '-ac', '2', ...encoder]);
    use({ conversionMode: 'manual', rules: [{ source: '*', scope: 'any', target }] });
    const item = await engine.inspect(input);
    assert.equal(item.probe.format.format_name, format);
    assert.equal(item.plan.needsConversion, true);
    const result = await engine.convert(item, directory);
    assert.ok(Math.abs(Number((await engine.probe(result.output)).format.duration) - 10) < 1);
  });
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
    assert.equal(error.message, 'The new file could not be checked. The original is unchanged.');
    assert.match(error.toolOutput, /ffprobe/);
    assert.equal(error.code, undefined);
    return true;
  });
  assert.deepEqual(await added(directory, before), []);
});

test('the size limit is far above the space estimate, however large the movie', () => {
  const gigabyte = 1024 ** 3, probe = { format: { format_name: 'matroska,webm' }, streams: [] };
  const item = { size: 10 * gigabyte, duration: 7200, probe, plan: { tracks: [{ action: 'copy' }] } };
  assert.equal(outputLimit(item), storageBudget(item).requiredBytes + 2 * item.size);
  const small = { ...item, size: 1000 };
  assert.equal(outputLimit(small), storageBudget(small).requiredBytes + gigabyte);
  // Two hours of 8 kbit/s audio is 7.2 MB. A raw stream that small must still have room for two hours of DTS.
  const raw = { size: 7.2e6, duration: 60, probe: { format: { format_name: 'aac' }, streams: [] }, plan: { tracks: [{ action: 'encode', codec: 'dca', bitrate: 1536000 }] } };
  assert.ok(outputLimit(raw) > 7200 * 192000);
});
