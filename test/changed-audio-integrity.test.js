// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Engine, run, verifyOutput, hashFile } = require('../src/engine');
const { resolveProfile, newProfileSettings } = require('../src/profiles');
const { trashOriginal } = require('../src/trash-original');
const { toolPaths } = require('../src/tools');
const { verificationPhases } = require('../src/verification-progress');

test('changed audio verification remains a visible pending phase until payload and decode checks finish', () => {
  const progress = verificationPhases({ video: 1, changedAudio: 3 });
  assert.ok(progress('Checking video 1', { done: true }).pending.includes('Changed audio integrity'));
  progress('Checking extracted audio 1: source core', { done: true });
  progress('Checking extracted audio 1: output', { done: true });
  const complete = progress('Decoding changed audio across full duration…', { done: true });
  assert.equal(complete.phase, 'Changed audio integrity');
  assert.equal(complete.fraction, 1);
});

test('structure verification rejects lost chapters, chapter edits and global metadata changes', () => {
  const stream = { index: 0, codec_type: 'audio', codec_name: 'ac3', channels: 2,
    channel_layout: 'stereo', sample_rate: '48000' };
  const probe = { streams: [stream], format: { duration: '2', tags: { TITLE: 'Movie', encoder: 'source' } },
    chapters: [{ start_time: '0', end_time: '2', tags: { title: 'Opening' } }] };
  const item = { duration: 2, probe, plan: { tracks: [{ ...stream, action: 'copy', codec: 'ac3', layout: 'stereo' }] } };
  const output = structuredClone(probe);
  output.format.tags = { title: 'Movie', encoder: 'new muxer' };
  verifyOutput(item, output);
  for (const change of [
    value => { value.chapters = []; },
    value => { value.chapters[0].end_time = '1'; },
    value => { value.chapters[0].tags.title = 'Wrong'; },
    value => { value.format.tags.title = 'Wrong'; }
  ]) {
    const changed = structuredClone(output); change(changed);
    assert.throws(() => verifyOutput(item, changed), /Verification failed/);
  }
});

test('metadata accepts only equivalent valid creation times and recognized Matroska aliases', () => {
  const stream = { index: 0, codec_type: 'audio', codec_name: 'ac3', channels: 2, channel_layout: 'stereo' };
  const sourceTags = { creation_time: '2020-01-01T00:00:00.123456Z', performer: 'Artist', track: '03', CUSTOM: 'Keep me', constructor: 'Literal user tag' };
  const item = { probe: { streams: [stream], format: { tags: sourceTags } },
    plan: { tracks: [{ index: 0, action: 'copy', codec: 'ac3', channels: 2, layout: 'stereo' }] } };
  const output = tags => ({ streams: [stream], format: { tags } });
  const equivalent = { creation_time: '2020-01-01T01:00:00.123456000+01:00', LEAD_PERFORMER: 'Artist', PART_NUMBER: '03', custom: 'Keep me', CONSTRUCTOR: 'Literal user tag' };
  verifyOutput(item, output(equivalent));
  verifyOutput(item, output({ ...equivalent, performer: 'Artist', track: '03' }));
  const whole = structuredClone(item);
  whole.probe.format.tags.creation_time = '2020-01-01T00:00:00Z';
  verifyOutput(whole, output({ ...equivalent, creation_time: '2019-12-31T19:00:00.000000-0500' }));
  for (const change of [
    tags => { tags.creation_time = '2020-01-01T00:00:00.123457Z'; },
    tags => { delete tags.creation_time; },
    tags => { tags.LEAD_PERFORMER = 'Other artist'; },
    tags => { delete tags.PART_NUMBER; },
    tags => { tags.custom = 'Changed'; },
    tags => { tags.CONSTRUCTOR = 'Changed'; },
    tags => { tags.performer = 'Conflicting'; },
    tags => { tags.TRACK = 'Conflicting'; },
    tags => { tags.creation_time = '2020-02-30T00:00:00Z'; }
  ]) {
    const changed = { ...equivalent }; change(changed);
    assert.throws(() => verifyOutput(item, output(changed)), /Verification failed/);
  }
  // Invalid and timezone-less values remain literal, never guessed or normalized.
  for (const value of ['not a date', '2020-02-30T00:00:00Z', '2020-01-01T00:00:00', '2020-01-01T00:00:00+25:00']) {
    const invalid = structuredClone(item); invalid.probe.format.tags.creation_time = value;
    verifyOutput(invalid, output({ ...equivalent, creation_time: value }));
    assert.throws(() => verifyOutput(invalid, output(equivalent)), /metadata changed/);
  }
  const conflict = structuredClone(item); conflict.probe.format.tags.LEAD_PERFORMER = 'Conflicting';
  // MKV keeps one of two source names that share a field; anything else in it is a change.
  verifyOutput(conflict, output(equivalent));
  verifyOutput(conflict, output({ ...equivalent, LEAD_PERFORMER: 'Conflicting' }));
  assert.throws(() => verifyOutput(conflict, output({ ...equivalent, LEAD_PERFORMER: 'Neither' })), /metadata changed/);
  assert.throws(() => verifyOutput(item, output({ ...equivalent, performer: 'Conflicting' })), /conflicting metadata aliases/);
});

test('complete core payload verification rejects wrong-track and truncated DTS; decode rejects invalid audio', { timeout: 60000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-core-integrity-'));
  try {
    const tools = toolPaths(), engine = new Engine(tools);
    const input = path.join(directory, 'source.mkv'), wrong = path.join(directory, 'wrong.mkv');
    const short = path.join(directory, 'short.mkv'), invalid = path.join(directory, 'invalid.mkv');
    for (const [file, frequency] of [[input, 440], [wrong, 880]]) {
      await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${frequency}:sample_rate=48000`,
        '-t', '1', '-c:a', 'dca', '-strict', 'experimental', file]);
    }
    const probe = await engine.probe(input);
    const item = { file: input, probe, plan: { tracks: [{ index: 0, action: 'extract', codec: 'dts' }] } };
    // Ordinary DTS exercises integrity mechanics, not genuine DTS-HD acceptance.
    await engine.verifyChangedAudio(item, input);
    await assert.rejects(engine.verifyChangedAudio(item, wrong), /payload differs/);
    await run(tools.ffmpeg, ['-v', 'error', '-i', input, '-t', '0.3', '-c', 'copy', short]);
    await assert.rejects(engine.verifyChangedAudio(item, short), /payload differs/);
    await fs.writeFile(invalid, 'not media');
    const encoded = { ...item, plan: { tracks: [{ index: 0, action: 'encode', codec: 'ac3' }] } };
    await assert.rejects(engine.verifyChangedAudio(encoded, invalid), error => /exited/.test(error.toolOutput || error.message));
    const controller = new AbortController(); controller.abort();
    await assert.rejects(engine.verifyChangedAudio(item, input, controller.signal), /Cancelled/);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('real conversion preserves chapters and stable global metadata', { timeout: 60000 }, async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-chapter-integrity-'));
  try {
    const engine = new Engine(toolPaths()), input = path.join(directory, 'source.mkv');
    const metadata = path.join(directory, 'chapters.txt');
    await fs.writeFile(metadata, ';FFMETADATA1\ntitle=Garden fixture\nartist=Audiority QA\nperformer=Test performer\ntrack=3\ncreation_time=2020-01-01T00:00:00Z\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=1000\ntitle=Opening\n');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-f', 'ffmetadata', '-i', metadata, '-map', '0:a', '-map_metadata', '1', '-map_chapters', '1', '-t', '1', '-c:a', 'flac', input]);
    const item = await engine.inspect(input);
    const result = await engine.convert(item, directory);
    const output = await engine.probe(result.output);
    verifyOutput(item, output);
    assert.equal(output.chapters[0].tags.title, 'Opening');
    assert.equal(output.format.tags.title, 'Garden fixture');
    // Exercise generic aliases and source timestamp spelling against a genuine
    // Matroska muxer's transformed tag names and creation-time representation.
    const source = structuredClone(item);
    source.probe.format.tags = { ...source.probe.format.tags, performer: 'Test performer', track: '3', creation_time: '2020-01-01T00:00:00Z' };
    verifyOutput(source, output);
    const remux = path.join(directory, 'remux.mkv');
    await run(engine.tools.ffmpeg, ['-v', 'error', '-i', input, '-map', '0', '-map_metadata', '0', '-map_chapters', '0', '-c', 'copy', remux]);
    const copied = { ...source, plan: { tracks: [{ ...source.plan.tracks[0], action: 'copy', codec: 'flac' }] } };
    verifyOutput(copied, await engine.probe(remux));
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

// Flip one payload bit in a complete AC-3 frame. The container stays readable
// and only the frame checksum reveals the damage.
async function damageAc3(tools, file, audioOrdinal) {
  const probe = await run(tools.ffprobe, ['-v', 'error', '-select_streams', `a:${audioOrdinal}`, '-show_packets',
    '-show_entries', 'packet=pos,size', '-of', 'json', file]);
  const packet = JSON.parse(probe.stdout).packets[12], size = Number(packet.size);
  const handle = await fs.open(file, 'r+');
  try {
    const bytes = Buffer.alloc(size + 32);
    await handle.read(bytes, 0, bytes.length, Number(packet.pos));
    const start = bytes.indexOf(Buffer.from([0x0b, 0x77]));
    assert.ok(start >= 0 && start < 32, 'AC-3 frame not found at its packet position');
    const offset = start + Math.floor(size * .6);
    await handle.write(Buffer.from([bytes[offset] ^ 1]), 0, 1, Number(packet.pos) + offset);
  } finally { await handle.close(); }
}
// Damage the staged file after FFmpeg finishes and before verification starts.
function damageStagedAc3(engine, stagedFile, audioOrdinal) {
  const original = engine.mediaRun;
  engine.mediaRun = async (binary, args, options) => {
    const result = await original(binary, args, options);
    if (options?.outputFd !== undefined) await damageAc3(engine.tools, await stagedFile(), audioOrdinal);
    return result;
  };
}
const surround = ['-f', 'lavfi', '-i', `aevalsrc=${[320, 460, 580, 60, 740, 920].map(hz => `0.05*sin(2*PI*${hz}*t)`).join('|')}:s=48000:c=5.1:d=2`];
const ac3Profile = settings => resolveProfile({ ...newProfileSettings(), allowRearToSide51: true, ...settings });

for (const { name, codec, video = true, delay, bitrate, retentionMode = 'keep', decodedCoverage } of [
  { name: 'FLAC with a copied timing reference', codec: 'flac', bitrate: 640, decodedCoverage: false },
  { name: 'delayed FLAC with a copied timing reference', codec: 'flac', delay: true, bitrate: 448, decodedCoverage: false },
  { name: 'FLAC without a copied timing reference', codec: 'flac', video: false, retentionMode: 'replace', bitrate: 640, decodedCoverage: false },
  { name: 'AAC without a copied timing reference', codec: 'aac', video: false, retentionMode: 'replace', bitrate: 640, decodedCoverage: true },
  { name: 'delayed AAC requiring decoded coverage', codec: 'aac', delay: true, bitrate: 448, decodedCoverage: true }
]) test(`damaged generated AC-3 is never published: ${name}`, { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-ac3-crc-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = toolPaths(), source = path.join(root, 'source.mkv');
  await run(tools.ffmpeg, ['-v', 'error', '-nostdin', ...(video ? ['-f', 'lavfi', '-i', 'color=size=64x64:rate=24:d=2.5'] : []),
    ...(delay ? ['-itsoffset', '0.5'] : []), ...surround, ...(video ? ['-map', '0:v', '-map', '1:a', '-c:v', 'ffv1'] : []), '-c:a', codec, source]);
  const digest = await hashFile(source);
  const convert = async (directory, damage) => {
    const trashed = [], paths = [];
    await fs.mkdir(directory);
    const engine = new Engine(tools);
    engine.setProfile(ac3Profile({ ac3Bitrate: bitrate, retentionMode, rules: [{ source: codec, scope: 'any', target: 'ac3' }] }));
    const item = await engine.inspect(source), original = engine.mediaRun;
    // Manual rules leave playback unconfirmed, which alone would keep the source.
    for (const track of item.plan.tracks) track.compatibility = 'target-supported';
    engine.mediaRun = (binary, args, options) => {
      if (args.includes('-err_detect')) paths.push(args.includes('framecrc'));
      return original(binary, args, options);
    };
    let staged;
    if (damage) damageStagedAc3(engine, () => staged, retentionMode === 'keep' ? 1 : 0);
    // Mirrors the queue: Auto-Trash is reached only once convert has succeeded.
    const job = (async () => {
      const result = await engine.convert(item, directory, { onTemporaryOutput: async file => { staged = file; } });
      const warnings = await trashOriginal(item, result, { enabled: true, trashItem: async file => { trashed.push(file); } });
      return { result, warnings };
    })();
    return { job, trashed, paths };
  };
  const clean = await convert(path.join(root, 'clean'), false);
  const { result, warnings } = await clean.job;
  assert.deepEqual(warnings, []);
  assert.deepEqual(clean.trashed, [source]);
  assert.equal(clean.paths.includes(true), decodedCoverage);
  assert.equal((await new Engine(tools).probe(result.output)).streams.at(-1).codec_name, 'ac3');

  const damaged = await convert(path.join(root, 'damaged'), true);
  await assert.rejects(damaged.job, error => {
    assert.match(error.message, /^Verification failed: a generated Dolby Digital \(AC-3\) track is damaged/);
    assert.match(error.message, /CRC mismatch/);
    assert.match(error.message, /source media was not modified/);
    return true;
  });
  assert.deepEqual(await fs.readdir(path.join(root, 'damaged')), []);
  assert.deepEqual(damaged.trashed, []);
  assert.equal(await hashFile(source), digest);
});

test('AC-3 checksum checks cover generated tracks without rejecting damaged originals', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-ac3-source-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = toolPaths(), source = path.join(root, 'source.mkv');
  await run(tools.ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'color=size=64x64:rate=24:d=2', ...surround,
    '-map', '0:v', '-map', '1:a', '-map', '1:a', '-c:v', 'ffv1', '-c:a:0', 'aac', '-c:a:1', 'ac3', source]);
  await damageAc3(tools, source, 1);
  const digest = await hashFile(source);
  // The damaged AC-3 is read as a decoded source, a retained original and a plain copy.
  for (const target of ['dts', null]) {
    const engine = new Engine(tools);
    engine.setProfile(ac3Profile({ rules: [{ source: 'aac', scope: 'any', target: 'ac3' }, ...(target ? [{ source: 'ac3', scope: 'any', target }] : [])] }));
    const item = await engine.inspect(source);
    assert.equal((await engine.testSample(item, 0, { registry: root })).tracks, target ? 4 : 3);
    const result = await engine.convert(item, root);
    const audio = (await engine.probe(result.output)).streams.filter(stream => stream.codec_type === 'audio');
    assert.deepEqual(audio.map(stream => stream.codec_name), ['aac', 'ac3', 'ac3', ...(target ? ['dts'] : [])]);
    // The generated AC-3 beside that damaged original is still checked.
    const registry = path.join(root, `sample-${target}`);
    await fs.mkdir(registry);
    const receipt = async () => JSON.parse(await fs.readFile(path.join(registry, 'audio-sample.json'), 'utf8')).file;
    damageStagedAc3(engine, receipt, 2);
    await assert.rejects(engine.testSample(item, 0, { registry }), /generated Dolby Digital \(AC-3\) track is damaged.*CRC mismatch/s);
    assert.deepEqual(await fs.readdir(registry), []);
  }
  assert.equal(await hashFile(source), digest);
});
