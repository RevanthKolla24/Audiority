// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run, verifyOutput } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');

test('encoded coverage rejects a shortened individual track even when container duration and full decode are valid', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-short-track-'));
  try {
    const tools = toolPaths(), engine = new Engine(tools);
    const source = path.join(root, 'source.mkv'), shortened = path.join(root, 'shortened.mkv');
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:a', '-map', '0:a', '-t', '2', '-c:a', 'flac', source]);
    await run(tools.ffmpeg, ['-v', 'error', '-i', source, '-map', '0:a:0', '-map', '0:a:1', '-filter:a:0', 'atrim=duration=0.4', '-c:a', 'ac3', '-ar', '48000', '-disposition:a:0', 'default', '-disposition:a:1', '0', shortened]);
    const probe = await engine.probe(source), output = await engine.probe(shortened);
    const item = { file: source, duration: Number(probe.format.duration), probe, plan: { tracks: probe.streams.map(stream => ({ index: stream.index, action: 'encode', codec: 'ac3', channels: 2, layout: 'stereo', sampleRate: 48000 })) } };
    verifyOutput(item, output); // Structure alone legitimately cannot detect this corruption.
    await run(tools.ffmpeg, ['-v', 'error', '-xerror', '-err_detect', 'explode', '-i', shortened, '-map', '0:a', '-f', 'null', '-']);
    await assert.rejects(engine.verifyChangedAudio(item, shortened), /covers .*expected .*source|audio coverage.*intervals/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('coverage accepts legitimate shorter commentary and uses decoded frames when packet timing is unavailable', { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-commentary-'));
  try {
    const tools = toolPaths(), engine = new Engine(tools), source = path.join(root, 'commentary.mkv');
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:a', '-map', '0:a', '-filter:a:1', 'atrim=duration=0.6', '-t', '2', '-c:a', 'flac', source]);
    engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, conversionMode: 'manual', allowed: ['ac3'] }));
    const item = await engine.inspect(source), result = await engine.convert(item, root);
    const outputProbe = await engine.probe(result.output);
    assert.equal(outputProbe.streams.length, 2);
    assert.ok(Number(outputProbe.format.duration) > 1.9);
    const coverage = { source: new Map(item.plan.tracks.map(track => [track.index, { complete: false }])), output: new Map(outputProbe.streams.map(stream => [stream.index, { complete: false }])), outputProbe };
    await engine.verifyChangedAudio(item, result.output, undefined, () => {}, coverage);
    assert.equal((await fs.stat(source)).isFile(), true);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

for (const [sourceCodec, sourceRate, target] of [['aac', 44100, 'dca'], ['libopus', 48000, 'ac3']]) test(`coverage handles ${sourceCodec} priming, resampling and ${target} padding`, { timeout: 60000 }, async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-audio-padding-'));
  try {
    const tools = toolPaths(), engine = new Engine(tools), source = path.join(root, 'source.mkv'), output = path.join(root, 'output.mkv');
    await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=${sourceRate}`, '-t', '1.234', '-c:a', sourceCodec, source]);
    await run(tools.ffmpeg, ['-v', 'error', '-i', source, '-map', '0:a', '-c:a', target, '-strict', 'experimental', '-ar', '48000', output]);
    const probe = await engine.probe(source);
    await engine.verifyChangedAudio({ file: source, probe, plan: { tracks: [{ index: 0, action: 'encode', codec: target, sampleRate: 48000 }] } }, output);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('unsupported probe capabilities fail before source access, output creation or conversion callbacks', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-tool-contract-test-'));
  try {
    const engine = new Engine({ ...toolPaths(), ffprobe: process.execPath });
    let temporaryCreated = false;
    await assert.rejects(engine.convert({ file: path.join(root, 'nonexistent-source.mkv'), name: 'source.mkv', plan: { needsConversion: true, tracks: [{ index: 0, action: 'encode', codec: 'pcm_s16le', layout: 'stereo', channels: 2, sampleRate: 48000 }] } }, root, { onTemporaryOutput: async () => { temporaryCreated = true; } }), { code: 'ETOOL_CONTRACT' });
    assert.equal(temporaryCreated, false); assert.deepEqual(await fs.readdir(root), []);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});
