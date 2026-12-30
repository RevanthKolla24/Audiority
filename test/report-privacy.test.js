// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { captureFailure, sharedFailureReport, validateFailureReports } = require('../src/failure-reports');

const secrets = ['Marmalade Voyage', 'Quillfeather', 'Zanzibar Vault', 'Ottoline', 'Lighthouse Picnic', 'Bramblewick'];
const kept = ['Error while encoding: Invalid argument', 'Error closing file', 'DTS-HD MA 5.1', 'English'];

test('a redacted report names no movie, track title or folder, and keeps the error text', () => {
  const file = '/Volumes/Zanzibar Vault/Quillfeather/Marmalade Voyage (2019).mkv';
  const item = { file, status: 'Error', relativeDirectory: 'Quillfeather',
    probe: { format: { tags: { title: 'Lighthouse Picnic' } }, chapters: [{ tags: { title: 'Bramblewick arrives' } }],
      streams: [{ index: 1, codec_type: 'audio', tags: { title: 'Ottoline remembers', language: 'eng' } }, { index: 2, codec_type: 'audio', tags: { title: 'DTS-HD MA 5.1' } }, { index: 3, codec_type: 'subtitle', tags: { title: 'English' } }] },
    plan: { tracks: [] } };
  const error = Object.assign(new Error('Tool ffmpeg exited with 1. [aost#0:1/ac3 @ 0x1] Error while encoding: Invalid argument\n' +
    '  title           : Ottoline remembers\n  title           : Lighthouse Picnic\n  title           : Bramblewick arrives\n' +
    '  DTS-HD MA 5.1 (English)\nMarmalade Voyage (2019): Error closing file\nSkipping Marmalade Voyage (2019).en in Quillfeather on Zanzibar Vault'), {
    toolInvocation: { binary: '/opt/tools/ffmpeg', args: ['-i', file, '-metadata:s:a:0', 'title=Ottoline remembers (Dolby Digital)', '-metadata', 'title=Lighthouse Picnic'] }
  });
  item.verificationStage = 'Checking Marmalade Voyage (2019)';
  const report = captureFailure(item, error);
  const text = JSON.stringify(sharedFailureReport(report));
  for (const secret of secrets) assert.equal(text.includes(secret), false, secret);
  for (const words of kept) assert.ok(text.includes(words), words);
  assert.equal(sharedFailureReport(report, { includePaths: true }).message, report.message);
  // Saved reports keep what is needed to redact them after a restart.
  const reloaded = validateFailureReports(JSON.parse(JSON.stringify([report])))[0];
  assert.equal(JSON.stringify(sharedFailureReport(reloaded)), text);
});

test('very short and common names are left alone so the report stays readable', () => {
  const item = { file: '/Users/someone-else/Movies/Up.mkv', status: 'Error', probe: { streams: [{ tags: { title: 'Surround 5.1' } }] }, plan: { tracks: [] } };
  const report = captureFailure(item, new Error('Up to 5.1 Surround channels; Movies could not be opened'));
  assert.match(sharedFailureReport(report).message, /^Up to 5\.1 Surround channels; Movies could not be opened$/);
});

test('the window loads no spelling dictionary', async () => {
  const main = await fs.readFile(path.join(__dirname, '../src/main.js'), 'utf8');
  assert.match(main, /webPreferences: \{.*spellcheck: false/);
});
