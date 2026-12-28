// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { windowGeometry, validateWindowState, taskbarProgress } = require('../src/windows-runtime');
const { retryWindows, RETRY_DELAYS } = require('../src/fs-retry');
const { outputName, availableOutputName } = require('../src/output-names');
const { mediaArguments } = require('../src/media-paths');
const { indexSidecars, matchSidecars } = require('../src/imports');

test('Windows subtitle matching ignores case, preserves suffix spelling and rejects ambiguous movie stems', () => {
  const entries = names => names.map(name => ({ name, isFile: () => true, isDirectory: () => false }));
  const files = entries(['日本 Movie.MKV', '日本 movie.ENG.Forced.SRT']);
  const index = indexSidecars('/media', files, 'win32');
  assert.deepEqual(matchSidecars('/media/日本 Movie.MKV', files, index, 'win32').sidecars, [{ file: require('node:path').join('/media', '日本 movie.ENG.Forced.SRT'), suffix: '.ENG.Forced.SRT' }]);
  assert.equal(matchSidecars('/media/日本 Movie.MKV', files, null, 'darwin').sidecars.length, 0);
  const ambiguous = indexSidecars('/media', entries(['Movie.mkv', 'MOVIE.mp4', 'movie.srt']), 'win32').get('movie');
  assert.equal(ambiguous.sidecars.length, 0); assert.match(ambiguous.warnings[0], /Ambiguous/);
});

test('Windows bounds fit scaled desktops, disconnected monitors and negative-coordinate monitors', () => {
  const primary = { workArea: { x: 0, y: 0, width: 960, height: 500 } };
  const next = windowGeometry({ version: 1, maximized: true, bounds: { x: 3000, y: 2000, width: 1240, height: 850 } }, [primary]);
  assert.deepEqual(next, { x: 0, y: 0, width: 960, height: 500, minWidth: 960, minHeight: 500, maximized: true });
  const other = { workArea: { x: -1920, y: -100, width: 1920, height: 1040 } };
  assert.equal(windowGeometry({ version: 1, maximized: false, bounds: { x: -1800, y: 0, width: 1000, height: 700 } }, [primary, other]).x, -1800);
  assert.throws(() => validateWindowState({ version: 1, maximized: false, bounds: { x: 0, y: 0, width: NaN, height: 1 } }));
  assert.equal(windowGeometry({}, [primary]).height, 500);
});

test('taskbar follows advancing work, unknown durations and pauses between jobs', () => {
  const job = { status: 'Converting', duration: 60, progress: .5 };
  assert.deepEqual(taskbarProgress([job], { running: true, paused: true }), { value: .5, mode: 'normal' });
  assert.equal(taskbarProgress([{ ...job, duration: 0 }], { running: true }).mode, 'indeterminate');
  assert.equal(taskbarProgress([{ status: 'Ready' }], { running: true, paused: true }).mode, 'paused');
  assert.equal(taskbarProgress([{ status: 'Complete' }], { running: false }).value, -1);
  assert.equal(taskbarProgress([{ status: 'Error' }], { running: true }).mode, 'error');
  assert.equal(taskbarProgress([{ status: 'Publishing', activity: { bytesDone: 10, totalBytes: 10 } }], { running: true }).value, .99);
});

test('Windows sharing retries are bounded, cancellable and never retry disk exhaustion', async () => {
  const waits = []; let attempts = 0;
  await assert.rejects(retryWindows(async () => { attempts++; throw Object.assign(new Error('locked'), { code: 'EBUSY' }); }, { platform: 'win32', wait: async delay => waits.push(delay) }), /locked/);
  assert.equal(attempts, 5); assert.deepEqual(waits, RETRY_DELAYS);
  attempts = 0;
  await assert.rejects(retryWindows(async () => { attempts++; throw Object.assign(new Error('full'), { code: 'ENOSPC' }); }, { platform: 'win32' }), /full/);
  assert.equal(attempts, 1);
  const controller = new AbortController();
  await assert.rejects(retryWindows(async () => { controller.abort(); throw Object.assign(new Error('locked'), { code: 'EPERM' }); }, { platform: 'win32', signal: controller.signal }), { name: 'AbortError' });
});

test('Windows final-name validation accounts for collision suffixes and never silently renames media', () => {
  assert.equal(outputName('Movie.audiority', 1, '.mkv', 'win32'), 'Movie.audiority (1).mkv');
  for (const stem of ['x'.repeat(252), 'bad:name', 'CON']) assert.throws(() => outputName(stem, 0, '.mkv', 'win32'), /Windows/);
  assert.throws(() => outputName('x'.repeat(251), 1, '.mkv', 'win32'), /Shorten/);
});

test('Windows tool paths use extended names for file operands without changing metadata, filters or pipe URLs', () => {
  const source = 'C:\\Media 日本語\\movie.mkv', destination = '\\\\server\\share\\out.mkv';
  const args = ['-i', source, '-metadata', 'title=/my title', '-af', 'volume=1', '-progress', 'pipe:1', destination];
  const translated = mediaArguments(args, 'win32').slice(2);
  assert.equal(translated[1], '\\\\?\\C:\\Media 日本語\\movie.mkv');
  assert.equal(translated.at(-1), '\\\\?\\UNC\\server\\share\\out.mkv');
  assert.deepEqual(translated.slice(2, -1), args.slice(2, -1));
  assert.deepEqual(mediaArguments(args, 'darwin').slice(2), args);
});

test('an existing long-name collision is rejected during preflight, before encoding', async () => {
  let probes = 0;
  await assert.rejects(availableOutputName('/output', 'x'.repeat(251), { platform: 'win32', io: { lstat: async () => { probes++; return {}; } } }), /Shorten/);
  assert.equal(probes, 1);
});
