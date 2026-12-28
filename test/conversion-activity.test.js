// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { conversionActivity } = require('../src/conversion-activity');

test('activity measures elapsed time independently of known duration and ignores repeated heartbeats', () => {
  let now = 0; const updates = [];
  const activity = conversionActivity(update => updates.push(update), { duration: 0, now: () => now });
  try {
    activity.start('conversion'); now = 500;
    activity.advance({ bytesDone: 100, mediaTimeSeconds: 2 }); now = 3500;
    activity.advance({ bytesDone: 100, mediaTimeSeconds: 2 });
    assert.equal(updates.at(-1).elapsedSeconds, 3.5);
    assert.equal(updates.at(-1).lastActivitySecondsAgo, 3);
    assert.equal(updates.at(-1).durationKnown, false);
    activity.start('subtitles', 1000); activity.advance({ bytesDone: 500 });
    assert.equal(updates.at(-1).totalBytes, 1000); assert.equal(updates.at(-1).elapsedSeconds, 0);
  } finally { activity.close(); }
});

test('unknown-duration UI is indeterminate and publication byte progress remains separate from completion', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/ui/renderer.js'), 'utf8');
  const context = vm.createContext({ Date });
  vm.runInContext(source.slice(source.indexOf('function progressValue('), source.indexOf('function createProgress(')), context);
  const bar = { value: 0, removed: false, setAttribute(name, value) { this[name] = value; }, removeAttribute() { this.removed = true; } }, text = {};
  const wrap = { querySelector: selector => selector === 'progress' ? bar : text };
  const item = { status: 'Converting', progress: 0, duration: 0, activity: { durationKnown: false, elapsedSeconds: 12, mediaTimeSeconds: 8, lastActivitySecondsAgo: 2 } };
  context.updateProgressNode(wrap, item);
  assert.equal(bar.removed, true); assert.match(text.textContent, /12s elapsed/); assert.doesNotMatch(text.textContent, /0%/);
  assert.equal(bar['aria-valuetext'], text.textContent);
  item.status = 'Verifying'; item.verification = { fraction: 0, completed: 0, total: 2 };
  context.updateProgressNode(wrap, item);
  assert.match(text.textContent, /Measuring check progress/); assert.match(text.textContent, /last activity 2s ago/); assert.doesNotMatch(text.textContent, /0%/);
  item.status = 'Publishing'; item.activity = { bytesDone: 50, totalBytes: 100, elapsedSeconds: 5, lastActivitySecondsAgo: 0 };
  context.updateProgressNode(wrap, item);
  assert.equal(bar.value, .5); assert.match(text.textContent, /5s elapsed/);
  item.activity.bytesDone = 100; context.updateProgressNode(wrap, item);
  assert.ok(bar.value < 1);
  item.status = 'Complete'; context.updateProgressNode(wrap, item);
  assert.equal(bar.value, 1); assert.equal(text.textContent, 'Complete');
});

test('long writes and trailer finalization display last activity without a misleading finish estimate', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/ui/renderer.js'), 'utf8'), context = vm.createContext({ Date });
  vm.runInContext(source.slice(source.indexOf('function progressValue('), source.indexOf('function createProgress(')), context);
  const item = { status: 'Converting', progress: .97, duration: 900, activity: { durationKnown: true, elapsedSeconds: 1754, lastActivitySecondsAgo: 950 } };
  assert.match(context.progressText(item), /Waiting for FFmpeg or storage/);
  assert.match(context.progressText(item), /last progress/);
  assert.doesNotMatch(context.progressText(item), /writing remaining|~\d/);
  item.progress = .99; item.activity.lastActivitySecondsAgo = 0;
  assert.match(context.progressText(item), /Finishing MKV/);
  assert.doesNotMatch(context.progressText(item), /writing remaining/);
});
