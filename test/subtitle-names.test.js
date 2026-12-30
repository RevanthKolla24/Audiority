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
const { saveQueue, loadQueue, validateQueue, preferencesDefaults } = require('../src/app-state');
const { matchSidecars } = require('../src/imports');

const queueWith = (directory, suffix) => ({ version: 1, items: [{ id: 'one', file: path.join(directory, 'Movie.mkv'), status: 'Ready',
  sidecars: [{ file: path.join(directory, `Movie${suffix}`), suffix }] }] });

function onPlatform(t, platform) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: platform });
  t.after(() => Object.defineProperty(process, 'platform', real));
}

test('a subtitle name may contain a backslash on a Mac, never a slash', t => {
  onPlatform(t, 'darwin');
  const directory = os.tmpdir();
  assert.equal(validateQueue(queueWith(directory, '.en\\sdh.srt')).items[0].sidecars[0].suffix, '.en\\sdh.srt');
  assert.throws(() => validateQueue(queueWith(directory, '.en/sdh.srt')), /Invalid queue subtitles/);
});

test('Windows refuses both separators in a subtitle name', t => {
  onPlatform(t, 'win32');
  const directory = os.tmpdir();
  for (const suffix of ['.en\\sdh.srt', '.en/sdh.srt']) assert.throws(() => validateQueue(queueWith(directory, suffix)), /Invalid queue subtitles/);
});

test('a subtitle with a backslash in its name is saved, reloaded and copied', { skip: process.platform === 'win32' && 'Windows cannot name such a file', timeout: 120000 }, async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'audiority-names-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const tools = toolPaths(null), engine = new Engine(tools);
  await engine.initialize();
  engine.setProfile(resolveProfile({ ...defaultSettings(), advanced: true, pathConfirmed: true, passthrough: 'enabled' }));
  // Both the movie and the part that names the language hold a backslash.
  const input = path.join(directory, 'Show\\Movie.mkv'), subtitle = path.join(directory, 'Show\\Movie.en\\sdh.srt');
  await run(tools.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1(side)', '-t', '2', '-c:a', 'flac', input]);
  const text = '1\n00:00:00,100 --> 00:00:01,000\nHello\n';
  await fs.writeFile(subtitle, text);
  const { sidecars } = matchSidecars(input, await fs.readdir(directory, { withFileTypes: true }));
  assert.deepEqual(sidecars.map(sidecar => sidecar.suffix), ['.en\\sdh.srt']);

  await saveQueue(directory, new Map([['one', { id: 'one', file: input, status: 'Ready', sidecars }]]));
  const loaded = await loadQueue(directory, preferencesDefaults());
  assert.equal(loaded.warning, '');
  assert.deepEqual(loaded.state.items[0].sidecars, sidecars);

  const item = Object.assign(await engine.inspect(input), { sidecars: loaded.state.items[0].sidecars });
  const output = path.join(directory, 'out');
  await fs.mkdir(output);
  const result = await engine.convert(item, output);
  assert.deepEqual(result.warnings.filter(warning => /subtitle/i.test(warning)), []);
  const copied = path.join(output, `${path.parse(result.output).name}.en\\sdh.srt`);
  assert.equal(await fs.readFile(copied, 'utf8'), text);
});
