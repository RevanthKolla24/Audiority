// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('the profile dialog is named by its own heading', () => {
  const html = read('src/ui/index.html');
  assert.match(html, /<dialog id="profile-dialog" aria-labelledby="dialog-title">/);
  assert.match(html, /<h2 id="dialog-title">/);
});

test('a size just under a unit moves up to it', () => {
  const source = read('src/ui/pages.js'), start = source.indexOf('const gb = ');
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, source.indexOf('// Render statistics', start)), context);
  const shown = bytes => vm.runInContext(`gb(${bytes})`, context);
  for (const [bytes, text] of [[0, '0.0 kB'], [999, '1.0 kB'], [999900, '999.9 kB'], [999999, '1.0 MB'], [1000000, '1.0 MB'],
    [999900000, '999.9 MB'], [999999999, '1.00 GB'], [1000000000, '1.00 GB'], [52e9, '52.00 GB']]) assert.equal(shown(bytes), text, `${bytes} bytes`);
  // Every size around both limits.
  for (const limit of [1e6, 1e9]) for (let bytes = limit - limit / 1000; bytes <= limit; bytes += limit / 1e6) assert.doesNotMatch(shown(bytes), /^1000\./, `${bytes} bytes`);
});
