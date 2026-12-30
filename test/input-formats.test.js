// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { mediaArguments, inputFormats } = require('../src/media-paths');
const { toolPaths } = require('../src/tools');
const { Engine } = require('../src/engine');

test('every media input is limited to self-contained formats, and other tool calls are left alone', () => {
  const limited = args => args.flatMap((value, index) => value === '-format_whitelist' ? [args[index + 2]] : []);
  assert.deepEqual(limited(mediaArguments(['-i', '/a.mkv', '-i', '/b.mkv', '/out.mkv'], 'darwin')), ['-i', '-i']);
  assert.deepEqual(limited(mediaArguments(['-v', 'error', '-show_streams', '/a.mkv'], 'darwin')), ['/a.mkv']);
  assert.deepEqual(limited(mediaArguments(['-show_packets', 'pipe:0'], 'darwin')), ['pipe:0']);
  for (const args of [['-version'], ['-hide_banner', '-h', 'encoder=dca'], ['-hide_banner', '-muxers']]) assert.deepEqual(mediaArguments(args, 'darwin'), args);
  const names = inputFormats.split(',');
  assert.equal(new Set(names).size, names.length);
  for (const name of ['concat', 'hls', 'dash', 'sdp', 'rtsp', 'imf', 'image2', 'vobsub', 'webm_dash_manifest', 'lavfi']) assert.ok(!names.includes(name), name);
});

test('a file that is not a movie is refused whatever its name says', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-formats-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const tools = toolPaths(null), clip = path.join(root, 'clip.mkv'), renamed = path.join(root, 'movie.mkv');
  await promisify(execFile)(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', '-c:a', 'ac3', clip]);
  await promisify(execFile)(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=16x16', '-frames:v', '1', '-f', 'image2', '-c:v', 'png', renamed]);
  const engine = new Engine(tools);
  assert.equal((await engine.probe(clip)).streams.length, 1);
  await assert.rejects(engine.probe(renamed), /not a movie or audio format/);
});
