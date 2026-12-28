// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const { quickSetups } = require('../src/quick-setup');
const { finishNotice, announceFinish } = require('../src/finish-notice');
const { attachProgress } = require('../src/windows-runtime');
const { INPUTS } = require('../src/profiles');
const { preferencesDefaults, validatePreferences, saveQueue, loadQueue } = require('../src/app-state');

test('every answer to the first question is a valid profile that keeps the original sound', () => {
  const answers = quickSetups(INPUTS);
  assert.equal(new Set(answers.map(answer => answer.id)).size, answers.length);
  for (const { id, name, settings, summary } of answers) {
    if (id === 'receiver') { assert.equal(settings, null); continue; }
    assert.ok(name && summary); assert.equal(settings.conversionMode, 'manual'); assert.equal(settings.retentionMode, 'keep'); assert.equal(settings.manualFallback, 'copy');
    assert.ok(settings.rules.some(rule => rule.source === 'dts')); assert.ok(settings.rules.every(rule => rule.target === 'ac3' && rule.source !== 'ac3'));
  }
  const sources = id => answers.find(answer => answer.id === id).settings.rules.map(rule => rule.source);
  assert.equal(sources('tv').includes('eac3'), false); assert.equal(sources('cable').includes('eac3'), true);
  assert.deepEqual(quickSetups(['dts']).find(answer => answer.id === 'tv').settings.rules.map(rule => rule.source), ['dts'], 'formats this FFmpeg cannot read are left out');
});

test('the finish notice reports results, and stays quiet when cancelled, empty, focused or turned off', () => {
  assert.equal(finishNotice({ completed: 3, cancelled: true }), null); assert.equal(finishNotice({}), null);
  assert.equal(finishNotice({ completed: 1 }).body, '1 file converted.');
  assert.match(finishNotice({ completed: 2, failed: 1 }).body, /2 files converted\. 1 file failed/); assert.match(finishNotice({ failed: 1 }).title, /could not/);
  const run = ({ focused = false, enabled = true, supported = true, platform = 'darwin' } = {}) => {
    const calls = [], listeners = {};
    class Notification { constructor(value) { calls.push(value.title); } static isSupported() { return supported; } on(name, listener) { listeners[name] = listener; } show() { calls.push('show'); } }
    const window = { isDestroyed: () => false, isFocused: () => focused, flashFrame: value => calls.push(`flash ${value}`), once: (_name, listener) => { listeners.focus = listener; } };
    const result = announceFinish({ completed: 1 }, { window, app: { dock: { bounce: () => calls.push('bounce') } }, open: () => calls.push('open'), Notification, enabled, platform });
    return { result, calls, listeners };
  };
  const mac = run(); assert.deepEqual(mac.calls, ['bounce', 'Audiority is finished', 'show']);
  mac.listeners.failed(); mac.listeners.click(); assert.deepEqual(mac.calls.slice(3), ['open']);
  const windows = run({ platform: 'win32', supported: false }); assert.deepEqual(windows.calls, ['flash true']); windows.listeners.focus(); assert.equal(windows.calls.at(-1), 'flash false');
  for (const quiet of [{ focused: true }, { enabled: false }]) assert.deepEqual(run(quiet).calls, []);
});

test('Dock progress follows the queue and only changes when needed', () => {
  const calls = [], state = { running: false }; let jobs = [];
  const progress = attachProgress({ isDestroyed: () => false, setProgressBar: value => calls.push(value) }, { jobs: () => jobs, activity: () => state, platform: 'darwin' });
  progress.refresh(); state.running = true; jobs = [{ status: 'Converting', duration: 10, progress: .5 }]; progress.refresh(); progress.refresh();
  jobs = [{ status: 'Error' }]; progress.refresh(); state.running = false; progress.refresh();
  assert.deepEqual(calls, [-1, .5, 2, -1]);
});

test('automatic conversion is off by default, and a waiting movie is remembered between launches', async t => {
  assert.equal(preferencesDefaults().watchConvert, false); assert.equal(preferencesDefaults().notifyFinished, true);
  const { watchConvert: _a, notifyFinished: _b, ...older } = preferencesDefaults(); assert.equal(validatePreferences(older).watchConvert, false);
  for (const key of ['watchConvert', 'notifyFinished']) assert.throws(() => validatePreferences({ ...preferencesDefaults(), [key]: 'yes' }), new RegExp(key));
  const directory = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'audiority-auto-')); t.after(() => require('node:fs').rmSync(directory, { recursive: true, force: true }));
  const file = require('node:path').join(directory, 'a.mkv');
  await saveQueue(directory, new Map([['a', { id: 'a', file, status: 'Ready', autoConvert: true }], ['b', { id: 'b', file, status: 'Ready' }]]));
  assert.deepEqual((await loadQueue(directory)).state.items.map(item => item.autoConvert), [true, undefined]);
});

test('sound that already has equal Dolby Digital is skipped, and anything less certain still converts', () => {
  const { planFile } = require('../src/policy'), { resolveProfile, newProfileSettings } = require('../src/profiles');
  const capabilities = { ac3: { layouts: ['mono', 'stereo', '5.1(side)'], rates: [48000] } };
  const audio = (index, codec_name, channels, language, extra = {}) => ({ index, codec_type: 'audio', codec_name, channels, channel_layout: channels === 6 ? '5.1(side)' : 'stereo', sample_rate: '48000', tags: { language, ...extra.tags }, disposition: extra.disposition || {} });
  const actions = (streams, settings = quickSetups(INPUTS)[0].settings) => { const plan = planFile({ streams }, capabilities, resolveProfile(settings)); return [plan.needsConversion, ...plan.tracks.map(track => track.action)]; };
  assert.deepEqual(actions([audio(1, 'truehd', 6, 'eng'), audio(2, 'ac3', 6, 'eng')]), [false, 'copy', 'copy']);
  assert.deepEqual(actions([audio(1, 'dts', 6, 'eng'), audio(2, 'dts', 6, 'jpn'), audio(3, 'ac3', 6, 'eng')]), [true, 'copy', 'encode', 'copy']);
  for (const other of [audio(2, 'ac3', 6, 'jpn'), audio(2, 'ac3', 2, 'eng'), audio(2, 'ac3', 6, 'eng', { tags: { title: 'Commentary' } }), audio(2, 'ac3', 6, 'eng', { disposition: { comment: 1 } }), audio(2, 'eac3', 6, 'eng')]) assert.deepEqual(actions([audio(1, 'dts', 6, 'eng'), other]), [true, 'encode', 'copy']);
  assert.deepEqual(actions([audio(1, 'dts', 6, 'und'), audio(2, 'ac3', 6, 'und')]), [true, 'encode', 'copy'], 'an unknown language is not the same language');
  assert.deepEqual(actions([audio(1, 'dts', 6, 'eng'), audio(2, 'ac3', 6, 'eng')], { ...newProfileSettings(), rules: [{ source: 'dts', scope: 'any', target: 'ac3' }] }), [true, 'encode', 'copy'], 'other profiles keep adding a track');
});
