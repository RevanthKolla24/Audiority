// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/ui/diagnostics.js'), 'utf8');
const tick = () => new Promise(setImmediate);
function fixture() {
  const nodes = new Map(), requests = [], exports = [];
  const $ = id => {
    if (!nodes.has(id)) nodes.set(id, { value: '', textContent: '', checked: false, disabled: false, open: false, listeners: {},
      addEventListener(type, fn) { this.listeners[type] = fn; }, replaceChildren(...children) { this.children = children; this.value = children[0]?.value || ''; },
      showModal() { this.open = true; }, close() { this.open = false; this.listeners.close?.(); } });
    return nodes.get(id);
  };
  const item = { id: 'job', failureReports: [{ id: 'first', stage: 'Inspection' }, { id: 'second', stage: 'Conversion' }] };
  const context = vm.createContext({ $, items: new Map([[item.id, item]]), element: () => ({}), CSS: { escape: value => value },
    document: { activeElement: null, querySelector: () => null }, api: {
      getDiagnostics: options => new Promise((resolve, reject) => requests.push({ options, resolve, reject })),
      exportDiagnostics: options => new Promise(resolve => exports.push({ options, resolve }))
    } });
  vm.runInContext(source, context); context.openFailureReport(item);
  return { $, context, requests, exports, item, change: id => $(id).listeners.change(), save: () => $('diagnostic-save').listeners.click() };
}

test('turning paths off clears the unredacted preview immediately and keeps it empty on error', async () => {
  const f = fixture();
  f.requests[0].resolve({ reportId: 'second', report: { pathsRedacted: true } }); await tick();
  f.$('diagnostic-paths').checked = true; f.change('diagnostic-paths');
  f.requests[1].resolve({ reportId: 'second', report: { paths: ['/Users/private/Movies/movie.mkv'] } }); await tick();
  assert.match(f.$('diagnostic-preview').value, /private/);
  f.$('diagnostic-paths').checked = false; f.change('diagnostic-paths');
  assert.equal(f.$('diagnostic-preview').value, ''); assert.equal(f.$('diagnostic-save').disabled, true);
  assert.match(f.$('diagnostic-result').textContent, /Loading/);
  f.requests[2].reject(new Error('Report unavailable')); await tick();
  assert.equal(f.$('diagnostic-preview').value, ''); assert.equal(f.$('diagnostic-save').disabled, true);
  assert.equal(f.$('diagnostic-result').textContent, 'Report unavailable');
  await f.save(); assert.equal(f.exports.length, 0);
});

test('rapid privacy and attempt changes accept only the latest preview and exact export selection', async () => {
  const f = fixture();
  f.$('diagnostic-paths').checked = true; f.change('diagnostic-paths');
  f.$('diagnostic-attempt').value = 'first'; f.change('diagnostic-attempt');
  f.$('diagnostic-paths').checked = false; f.change('diagnostic-paths');
  f.requests[3].resolve({ reportId: 'first', report: { message: 'latest redacted' } }); await tick();
  f.requests[1].resolve({ reportId: 'second', report: { paths: ['secret'] } });
  f.requests[2].reject(new Error('stale failure')); f.requests[0].resolve({ reportId: 'second', report: { message: 'old attempt' } }); await tick();
  assert.equal(JSON.parse(f.$('diagnostic-preview').value).message, 'latest redacted');
  assert.equal(f.$('diagnostic-result').textContent, ''); assert.equal(f.$('diagnostic-save').disabled, false);
  const saving = f.save();
  assert.equal(f.exports[0].options.reportId, 'first'); assert.equal(f.exports[0].options.includePaths, false);
  f.change('diagnostic-attempt');
  f.exports[0].resolve({ saved: true }); await saving;
  assert.equal(f.$('diagnostic-preview').value, ''); assert.equal(f.$('diagnostic-save').disabled, true);
});

test('closing and reopening the dialog invalidates old requests and export completion', async () => {
  const f = fixture();
  f.requests[0].resolve({ reportId: 'second', report: { message: 'first open' } }); await tick();
  const saving = f.save();
  f.change('diagnostic-paths'); f.$('diagnostic-dialog').close();
  assert.equal(f.$('diagnostic-preview').value, ''); assert.equal(f.$('diagnostic-save').disabled, true);
  f.context.openFailureReport(f.item);
  f.requests[1].resolve({ reportId: 'second', report: { paths: ['stale secret'] } });
  f.exports[0].resolve({ saved: true }); await saving; await tick();
  assert.equal(f.$('diagnostic-preview').value, ''); assert.equal(f.$('diagnostic-save').disabled, true);
  f.requests[2].resolve({ reportId: 'second', report: { message: 'new open' } }); await tick();
  assert.equal(JSON.parse(f.$('diagnostic-preview').value).message, 'new open');
  assert.equal(f.$('diagnostic-save').disabled, false);
});
