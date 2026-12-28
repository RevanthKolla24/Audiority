// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { Engine, run } = require('../src/engine');
const { toolPaths } = require('../src/tools');
const { defaultSettings, resolveProfile } = require('../src/profiles');
const { preferencesDefaults } = require('../src/app-state');

function worker() {
  const engine = new Engine(toolPaths());
  engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, conversionMode: 'manual', allowed: ['ac3'] }));
  return engine;
}
async function artwork(engine, file, audio, image) {
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=0.8',
    '-f', 'lavfi', '-i', 'color=s=32x32:c=blue', '-map', '0:a', '-map', '1:v', '-c:a', audio,
    '-c:v', image, '-threads:v', '1', '-frames:v', '1', '-disposition:v', 'attached_pic', '-metadata:s:a', 'language=eng', file]);
}
async function imageHash(engine, file) {
  return (await run(engine.tools.ffmpeg, ['-v', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'hash', '-hash', 'sha256', 'pipe:1'])).stdout.trim();
}

for (const [extension, audio] of [['flac', 'flac'], ['mp3', 'libmp3lame'], ['m4a', 'aac']]) for (const image of ['mjpeg', 'png']) {
  test(`${extension} with ${image} artwork converts audio while preserving the complete image`, { timeout: 60000 }, async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-cover-art-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const engine = worker(), source = path.join(root, `artwork.${extension}`);
    await artwork(engine, source, audio, image);
    const sourceBytes = await fs.readFile(source), item = await engine.inspect(source);
    assert.equal(item.plan.blocked, false);
    const picture = item.probe.streams.find(stream => stream.codec_type === 'video');
    assert.equal(picture.disposition.attached_pic, 1);
    const result = await engine.convert(item, root), probe = await engine.probe(result.output);
    assert.equal(probe.streams.filter(stream => stream.codec_type === 'video').length, 1);
    assert.equal(probe.streams.find(stream => stream.codec_type === 'audio').codec_name, 'ac3');
    assert.equal(probe.streams.find(stream => stream.codec_type === 'video').codec_name, image);
    const cover = probe.streams.find(stream => stream.codec_type === 'video');
    assert.equal(cover.disposition.attached_pic, 1);
    assert.ok(cover.tags.filename); assert.equal(cover.tags.mimetype, image === 'png' ? 'image/png' : 'image/jpeg');
    assert.equal(await imageHash(engine, source), await imageHash(engine, result.output));
    assert.equal(result.verificationMetrics.packetScans, 2);
    if (extension === 'flac' && image === 'png') {
      // Exercise the decoded-frame fallback without a packet clock. Artwork
      // must not create a false requirement for a second playback clock.
      await engine.verifyChangedAudio(item, result.output, undefined, () => {}, {
        source: new Map(), output: new Map(), outputProbe: probe, clock: null
      });
    }
    assert.deepEqual(await fs.readFile(source), sourceBytes);
    assert.ok(!(await fs.readdir(root)).some(name => name.startsWith('.audiority.')));
  });
}

test('language filtering that leaves only cover art blocks before creating staging files', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-cover-filter-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = worker(), source = path.join(root, 'artwork.m4a');
  await artwork(engine, source, 'aac', 'mjpeg');
  engine.setPreferences({ ...preferencesDefaults(), allowedLanguages: ['jpn'], keepDefaultTrack: false });
  const item = await engine.inspect(source);
  assert.equal(item.plan.tracks.length, 0); assert.equal(item.plan.blocked, true);
  assert.match(item.plan.warnings.join(' '), /no playable audio or video/);
  await assert.rejects(engine.convert(item, root, { onTemporaryOutput: () => assert.fail('Blocked jobs must not reserve output.') }), /Conversion blocked/);
  assert.deepEqual(await fs.readdir(root), ['artwork.m4a']);
});

test('copied artwork and genuine timed video coexist in a fully verified conversion', { timeout: 60000 }, async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-video-and-cover-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const engine = worker(), source = path.join(root, 'movie.mp4');
  await run(engine.tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:r=10:d=1',
    '-f', 'lavfi', '-i', 'sine=sample_rate=48000:duration=1', '-f', 'lavfi', '-i', 'color=s=32x32:c=blue:d=0.04',
    '-map', '0:v', '-map', '1:a', '-map', '2:v', '-c:v:0', 'mpeg4', '-c:a', 'aac', '-c:v:1', 'png', '-threads:v:1', '1', '-disposition:v:1', 'attached_pic', source]);
  const item = await engine.inspect(source);
  assert.equal(item.probe.streams.filter(stream => stream.codec_type === 'video').length, 2);
  const result = await engine.convert(item, root), probe = await engine.probe(result.output);
  assert.equal(probe.streams.filter(stream => stream.codec_type === 'video').length, 2);
  assert.equal(probe.streams.find(stream => stream.codec_type === 'audio').codec_name, 'ac3');
  assert.equal(result.verificationMetrics.packetScans, 2);
});
