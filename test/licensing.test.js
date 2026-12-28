// SPDX-FileCopyrightText: 2026 Revanth Kolla
// SPDX-License-Identifier: LicenseRef-Audiority-1.0
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('license texts are plain ASCII', () => {
  // The installers show this text, and neither declares an encoding for it.
  for (const file of ['LICENSE', 'build/license.txt']) assert.ok(fs.readFileSync(path.join(root, file)).every(byte => byte < 128), file);
});

test('package metadata points at the custom license', () => {
  assert.equal(require('../package.json').license, 'SEE LICENSE IN LICENSE');
  assert.equal(require('../package-lock.json').packages[''].license, 'SEE LICENSE IN LICENSE');
});

test('every shipped npm package is named in the third-party notices', () => {
  const names = Object.entries(require('../package-lock.json').packages)
    .filter(([key, entry]) => key && !entry.dev)
    .map(([key]) => key.split('node_modules/').pop());
  assert.ok(names.length);
  const listed = new Set(read('THIRD_PARTY_NOTICES.md').split(/[\s,:]+/));
  assert.deepEqual(names.filter(name => !listed.has(name)), []);
});

test('the owner\'s source files carry the SPDX header', () => {
  const list = (directory, pattern, recursive = false) => fs.readdirSync(path.join(root, directory), { recursive })
    .map(name => `${directory}/${name.replace(/\\/g, '/')}`).filter(file => pattern.test(file));
  const files = [
    ...list('src', /\.(js|css|html)$/, true),
    ...list('scripts', /\.(js|ps1)$/),
    ...list('test', /\.js$/, true),
    'native/publication.c', 'build/installer.nsh'
  ];
  assert.ok(files.length > 150);
  const missing = files.filter(file => {
    const head = read(file).split('\n').slice(0, 5).join('\n');
    return !head.includes('SPDX-FileCopyrightText: 2026 Revanth Kolla') || !head.includes('SPDX-License-Identifier: LicenseRef-Audiority-1.0');
  });
  assert.deepEqual(missing, []);
});
